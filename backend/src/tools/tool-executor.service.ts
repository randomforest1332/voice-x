import { Injectable, Logger } from '@nestjs/common';
import { Tool } from '@prisma/client';
import { CalendlyService } from './calendly.service';
import { CALENDLY_FUNCTIONS, getCalendlyConfig } from './tool-definitions';

// Result returned to the model as a `function_call_output`. Always JSON so the
// model can read structured fields and narrate them naturally.
export type ToolResult = Record<string, unknown>;

const MAX_SLOTS_RETURNED = 6;

/**
 * Executes custom-function tool calls server-side. Server-side xAI tools
 * (web_search / x_search) never reach here — xAI runs those itself.
 *
 * The same executor serves both call paths: the browser relays function calls
 * here over HTTP, and the telephony bridge calls it directly.
 */
@Injectable()
export class ToolExecutor {
  private readonly logger = new Logger(ToolExecutor.name);

  constructor(private readonly calendly: CalendlyService) {}

  /** Function names this executor can handle (for validation / routing). */
  static handles(name: string): boolean {
    return (
      name === CALENDLY_FUNCTIONS.checkAvailability ||
      name === CALENDLY_FUNCTIONS.bookAppointment
    );
  }

  async execute(
    name: string,
    args: Record<string, unknown>,
    tools: Tool[],
  ): Promise<ToolResult> {
    const startedAt = Date.now();
    this.logger.log(
      `→ Executing "${name}" (args: ${Object.keys(args).join(', ') || 'none'})`,
    );
    try {
      let result: ToolResult;
      switch (name) {
        case CALENDLY_FUNCTIONS.checkAvailability:
          result = await this.checkAvailability(args, tools);
          break;
        case CALENDLY_FUNCTIONS.bookAppointment:
          result = await this.bookAppointment(args, tools);
          break;
        default:
          result = { error: `Unknown tool: ${name}` };
      }
      const ms = Date.now() - startedAt;
      this.logger.log(
        `← "${name}" finished in ${ms}ms → ` +
          `${'error' in result ? `error: ${String(result.error)}` : `keys: ${Object.keys(result).join(', ')}`}`,
      );
      return result;
    } catch (err) {
      const message = (err as Error).message;
      this.logger.warn(`✗ Tool "${name}" failed after ${Date.now() - startedAt}ms: ${message}`);
      return { error: message };
    }
  }

  private requireCalendly(tools: Tool[]): {
    eventTypeUri?: string;
    timezone?: string;
  } {
    if (!this.calendly.configured) {
      throw new Error(
        'Calendly is not connected. Ask the team to set CALENDLY_API_TOKEN.',
      );
    }
    const cfg = getCalendlyConfig(tools);
    if (!cfg) throw new Error('No Calendly tool is attached to this agent.');
    return cfg;
  }

  private async checkAvailability(
    args: Record<string, unknown>,
    tools: Tool[],
  ): Promise<ToolResult> {
    const cfg = this.requireCalendly(tools);
    const startDate = String(args.start_date ?? '');
    if (!startDate) return { error: 'start_date is required.' };
    const endDate = args.end_date ? String(args.end_date) : '';

    const eventTypeUri = await this.calendly.resolveEventTypeUri(cfg.eventTypeUri);
    const slots = await this.calendly.getAvailableTimes(
      eventTypeUri,
      startDate,
      endDate,
    );

    this.logger.log(
      `check_availability: ${slots.length} slot(s) found between ` +
        `${startDate} and ${endDate || '+7d'}`,
    );
    if (slots.length === 0) {
      return { available: false, message: 'No open slots in that range.' };
    }
    return {
      available: true,
      slots: slots.slice(0, MAX_SLOTS_RETURNED).map((s) => s.startTime),
      note: 'Times are ISO-8601 UTC. Offer a couple of options and confirm one before booking.',
    };
  }

  private async bookAppointment(
    args: Record<string, unknown>,
    tools: Tool[],
  ): Promise<ToolResult> {
    const cfg = this.requireCalendly(tools);
    const startTime = String(args.start_time ?? '');
    const name = String(args.name ?? '');
    const email = String(args.email ?? '');
    const timezone = String(args.timezone ?? '') || cfg.timezone;
    if (!startTime || !name || !email) {
      return { error: 'start_time, name and email are all required to book.' };
    }

    const eventTypeUri = await this.calendly.resolveEventTypeUri(cfg.eventTypeUri);

    // Try a real booking first; fall back to a single-use scheduling link if the
    // plan doesn't allow direct booking (or anything else goes wrong).
    try {
      const booking = await this.calendly.createBooking({
        eventTypeUri,
        startTime,
        name,
        email,
        timezone,
      });
      this.logger.log(`book_appointment: confirmed booking at ${booking.startTime}`);
      return {
        booked: true,
        start_time: booking.startTime,
        cancel_url: booking.cancelUrl,
        reschedule_url: booking.rescheduleUrl,
        message: 'The appointment is confirmed. A calendar invite is on its way by email.',
      };
    } catch (bookErr) {
      this.logger.log(
        `Direct booking unavailable (${(bookErr as Error).message}); creating a scheduling link.`,
      );
      const link = await this.calendly.createSchedulingLink(eventTypeUri);
      return {
        booked: false,
        scheduling_link: link,
        message:
          'I could not confirm the booking directly, but here is a link to finish booking. ' +
          'Tell the caller you will text or email it to them.',
      };
    }
  }
}
