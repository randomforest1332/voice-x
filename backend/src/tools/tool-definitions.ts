import { Tool } from '@prisma/client';

export const TOOL_KINDS = ['web_search', 'x_search', 'calendly'] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];

// Shape of an entry in the realtime session `tools` array (xAI / OpenAI realtime
// compatible). Server-side tools carry just a `type`; custom functions carry a
// JSON-schema `parameters`.
export type RealtimeTool =
  | { type: 'web_search' }
  | { type: 'x_search'; allowed_x_handles?: string[] }
  | { type: 'file_search'; vector_store_ids: string[]; max_num_results?: number }
  | {
      type: 'function';
      name: string;
      description: string;
      parameters: Record<string, unknown>;
    };

// The realtime/Responses entry for searching an agent's knowledge collection.
export function fileSearchTool(
  collectionId: string,
  maxNumResults = 8,
): RealtimeTool {
  return {
    type: 'file_search',
    vector_store_ids: [collectionId],
    max_num_results: maxNumResults,
  };
}

// Function-tool names the Calendly tool exposes to the model. The executor
// routes on these.
export const CALENDLY_FUNCTIONS = {
  checkAvailability: 'check_availability',
  bookAppointment: 'book_appointment',
} as const;

interface CalendlyConfig {
  eventTypeUri?: string;
  timezone?: string;
}
interface XSearchConfig {
  allowedXHandles?: string[];
}

function calendlyFunctionTools(): RealtimeTool[] {
  return [
    {
      type: 'function',
      name: CALENDLY_FUNCTIONS.checkAvailability,
      description:
        'Find open appointment slots on the calendar within a date range. ' +
        'Call this before booking so you can offer the caller real available times.',
      parameters: {
        type: 'object',
        properties: {
          start_date: {
            type: 'string',
            description:
              'Start of the window to search, ISO-8601 (e.g. 2026-06-24 or 2026-06-24T09:00:00Z). Must be in the future.',
          },
          end_date: {
            type: 'string',
            description:
              'Optional end of the window, ISO-8601. Range cannot exceed 7 days; defaults to 7 days after start_date.',
          },
        },
        required: ['start_date'],
      },
    },
    {
      type: 'function',
      name: CALENDLY_FUNCTIONS.bookAppointment,
      description:
        'Book an appointment at a specific available time. Confirm the time, ' +
        "name, and email with the caller before calling. If direct booking isn't " +
        'available, this returns a scheduling link to share with the caller.',
      parameters: {
        type: 'object',
        properties: {
          start_time: {
            type: 'string',
            description:
              'The exact slot start time in ISO-8601 UTC (e.g. 2026-06-24T18:30:00Z). Must match an available slot.',
          },
          name: { type: 'string', description: "The caller's full name." },
          email: { type: 'string', description: "The caller's email address." },
          timezone: {
            type: 'string',
            description:
              "The caller's IANA timezone (e.g. America/New_York). Ask if unsure; a default is used if omitted.",
          },
        },
        required: ['start_time', 'name', 'email'],
      },
    },
  ];
}

/**
 * Translate the agent's attached Tool rows into the realtime session `tools`
 * array. Calendly expands into its function tools (deduped so multiple Calendly
 * tools don't double-declare the same function names).
 */
export function buildSessionTools(tools: Tool[]): RealtimeTool[] {
  const out: RealtimeTool[] = [];
  let calendlyAdded = false;

  for (const tool of tools) {
    switch (tool.kind as ToolKind) {
      case 'web_search':
        out.push({ type: 'web_search' });
        break;
      case 'x_search': {
        const cfg = (tool.config as XSearchConfig | null) ?? {};
        out.push({
          type: 'x_search',
          ...(cfg.allowedXHandles?.length
            ? { allowed_x_handles: cfg.allowedXHandles }
            : {}),
        });
        break;
      }
      case 'calendly':
        if (!calendlyAdded) {
          out.push(...calendlyFunctionTools());
          calendlyAdded = true;
        }
        break;
      default:
        break;
    }
  }
  return out;
}

export function getCalendlyConfig(tools: Tool[]): CalendlyConfig | null {
  const calendly = tools.find((t) => t.kind === 'calendly');
  if (!calendly) return null;
  return (calendly.config as CalendlyConfig | null) ?? {};
}
