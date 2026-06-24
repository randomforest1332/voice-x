import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface AvailableSlot {
  startTime: string;
  schedulingUrl?: string;
}

export interface BookingResult {
  uri: string;
  startTime: string;
  cancelUrl?: string;
  rescheduleUrl?: string;
}

/**
 * Thin wrapper around the Calendly v2 REST API. The Personal Access Token is
 * read from config and never leaves the server.
 *
 * Capability by plan:
 *   - Reading event types + availability and creating single-use scheduling
 *     links works on the free plan.
 *   - Creating a booking directly (POST /invitees, the "Scheduling API") needs a
 *     paid Calendly plan; callers should fall back to a scheduling link.
 *
 * See https://developer.calendly.com/
 */
@Injectable()
export class CalendlyService {
  private readonly logger = new Logger(CalendlyService.name);

  constructor(private readonly config: ConfigService) {}

  get configured(): boolean {
    return Boolean(this.config.get<string>('calendly.apiToken'));
  }

  private get token(): string {
    return this.config.get<string>('calendly.apiToken') ?? '';
  }

  private get baseUrl(): string {
    return this.config.get<string>('calendly.apiBaseUrl')!;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<{ ok: boolean; status: number; data: T }> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        ...init.headers,
      },
    });

    let data: unknown = null;
    const text = await res.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      this.logger.warn(`Calendly ${init.method ?? 'GET'} ${path} → ${res.status}`);
    }
    return { ok: res.ok, status: res.status, data: data as T };
  }

  /** Resolve which event type to book against, preferring the explicit one. */
  async resolveEventTypeUri(configured?: string): Promise<string> {
    const explicit = configured || this.config.get<string>('calendly.defaultEventTypeUri');
    if (explicit) return explicit;

    const me = await this.request<{ resource: { uri: string } }>('/users/me');
    if (!me.ok) {
      throw new Error('Could not resolve Calendly user (check CALENDLY_API_TOKEN).');
    }
    const userUri = me.data.resource.uri;

    const types = await this.request<{
      collection: { uri: string; active: boolean }[];
    }>(`/event_types?user=${encodeURIComponent(userUri)}&count=20`);
    const collection = types.data?.collection ?? [];
    const chosen = collection.find((t) => t.active) ?? collection[0];
    if (!chosen?.uri) {
      throw new Error('No Calendly event types found for this account.');
    }
    return chosen.uri;
  }

  /**
   * The location kind configured on an event type (e.g. google_conference,
   * zoom_conference, physical, ask_invitee). Booking requires sending this when
   * the event type has a location; returns null if it has none.
   */
  async getEventTypeLocationKind(eventTypeUri: string): Promise<string | null> {
    const res = await this.request<{
      resource: { locations?: { kind: string }[] };
    }>(`/event_types/${eventTypeUri.split('/').pop()}`);
    if (!res.ok) return null;
    return res.data.resource?.locations?.[0]?.kind ?? null;
  }

  /**
   * List bookable slots for an event type. Calendly caps the range at 7 days and
   * requires the window to be in the future, so we clamp accordingly.
   */
  async getAvailableTimes(
    eventTypeUri: string,
    startISO: string,
    endISO: string,
  ): Promise<AvailableSlot[]> {
    const now = Date.now();
    // Calendly rejects start times in the past; nudge to ~1 min from now.
    let start = Math.max(new Date(startISO).getTime(), now + 60_000);
    let end = new Date(endISO).getTime();
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    if (!Number.isFinite(end) || end <= start) end = start + sevenDays;
    if (end - start > sevenDays) end = start + sevenDays - 60_000;

    const qs = new URLSearchParams({
      event_type: eventTypeUri,
      start_time: new Date(start).toISOString(),
      end_time: new Date(end).toISOString(),
    });
    const res = await this.request<{
      collection: { start_time: string; scheduling_url?: string }[];
    }>(`/event_type_available_times?${qs.toString()}`);

    if (!res.ok) {
      throw new Error(`Calendly availability lookup failed (${res.status}).`);
    }
    return (res.data.collection ?? []).map((s) => ({
      startTime: s.start_time,
      schedulingUrl: s.scheduling_url,
    }));
  }

  /**
   * Book the event directly (Scheduling API). Throws on non-2xx — notably 403 on
   * free plans — so callers can fall back to a scheduling link.
   */
  async createBooking(params: {
    eventTypeUri: string;
    startTime: string;
    name: string;
    email: string;
    timezone?: string;
  }): Promise<BookingResult> {
    // Calendly requires an invitee timezone; fall back to the configured default.
    const timezone =
      params.timezone || this.config.get<string>('calendly.defaultTimezone')!;

    // Booking must echo the event type's location (e.g. google_conference);
    // omit it only when the event type has no location configured.
    const locationKind = await this.getEventTypeLocationKind(params.eventTypeUri);

    const res = await this.request<{
      resource: {
        uri: string;
        cancel_url?: string;
        reschedule_url?: string;
        event?: string;
        scheduled_event?: { start_time?: string };
      };
    }>('/invitees', {
      method: 'POST',
      body: JSON.stringify({
        event_type: params.eventTypeUri,
        start_time: params.startTime,
        invitee: {
          name: params.name,
          email: params.email,
          timezone,
        },
        ...(locationKind ? { location: { kind: locationKind } } : {}),
      }),
    });

    if (!res.ok) {
      const reason =
        res.status === 403
          ? 'direct booking requires a paid Calendly plan'
          : `status ${res.status}`;
      throw new Error(`Calendly booking failed (${reason}).`);
    }

    const r = res.data.resource;
    return {
      uri: r.uri,
      startTime: r.scheduled_event?.start_time ?? params.startTime,
      cancelUrl: r.cancel_url,
      rescheduleUrl: r.reschedule_url,
    };
  }

  /**
   * Create a single-use scheduling link the caller can open to confirm a time.
   * Works on the free plan; used as the fallback when direct booking is denied.
   */
  async createSchedulingLink(eventTypeUri: string): Promise<string> {
    const res = await this.request<{ resource: { booking_url: string } }>(
      '/scheduling_links',
      {
        method: 'POST',
        body: JSON.stringify({
          max_event_count: 1,
          owner: eventTypeUri,
          owner_type: 'EventType',
        }),
      },
    );
    if (!res.ok) {
      throw new Error(`Calendly scheduling-link creation failed (${res.status}).`);
    }
    return res.data.resource.booking_url;
  }
}
