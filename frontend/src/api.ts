import { supabase } from './supabase';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api';

export interface Agent {
  id: string;
  name: string;
  instructions: string;
  voice: string;
  model: string;
  firstMessage: string | null;
  createdAt: string;
  // Capability counts (present on list responses, used for at-a-glance badges).
  toolCount?: number;
  knowledgeCount?: number;
  criteriaCount?: number;
}

export interface RecordingUploadTarget {
  bucket: string;
  path: string;
  token: string;
  contentType: string;
}

export type KnowledgeStatus = 'processing' | 'processed' | 'failed';

export interface KnowledgeFile {
  id: string;
  agentId: string;
  name: string;
  contentType: string | null;
  sizeBytes: number | null;
  status: KnowledgeStatus;
  error: string | null;
  createdAt: string;
}

export type ToolKind = 'web_search' | 'x_search' | 'calendly';

export interface Tool {
  id: string;
  name: string;
  kind: ToolKind;
  config: Record<string, unknown> | null;
  createdAt: string;
}

export interface SpecTool {
  kind: ToolKind;
  reason?: string;
}

// A generated, not-yet-persisted agent blueprint from the builder.
export interface SpecCriterion {
  name: string;
  description: string;
}

export interface AgentSpec {
  name: string;
  voice: string;
  firstMessage?: string;
  instructions: string;
  tools: SpecTool[];
  successCriteria?: SpecCriterion[];
  summary?: string;
}

// An entry in the realtime session `tools` array, built server-side and passed
// straight through to xAI in session.update.
export type RealtimeTool =
  | { type: 'web_search' }
  | { type: 'x_search'; allowed_x_handles?: string[] }
  | {
      type: 'function';
      name: string;
      description: string;
      parameters: Record<string, unknown>;
    };

export type CallStatusValue = 'created' | 'active' | 'ended' | 'error';

export interface SuccessCriterion {
  id: string;
  agentId: string;
  name: string;
  description: string;
  sortOrder: number;
}

export interface CallEvaluation {
  id: string;
  criterionId: string | null;
  criterionName: string;
  score: number;
  met: boolean;
  reasoning: string | null;
}

export interface Call {
  id: string;
  agentId: string;
  agentName: string | null;
  status: CallStatusValue;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  transcript: string | null;
  summary: string | null;
  evaluations: CallEvaluation[];
  recordingPath: string | null;
  recordingMimeType: string | null;
  createdAt: string;
}

export interface CallFilters {
  agentId?: string;
  criterionId?: string;
  minScore?: number;
  met?: boolean;
  minDuration?: number;
  maxDuration?: number;
}

export interface PhoneNumber {
  id: string;
  e164: string;
  twilioSid: string | null;
  twilioAccountSid: string | null;
  agentId: string | null;
  agentName: string | null;
  createdAt: string;
}

export interface AvailableNumber {
  phoneNumber: string;
  friendlyName: string;
  locality: string | null;
  region: string | null;
}

export type SipProvider = 'twilio_sip' | 'xai_native';

export interface SipEndpoint {
  id: string;
  label: string;
  provider: SipProvider;
  sipUri: string;
  twilioDomain: string | null;
  sipUsername: string | null;
  agentId: string | null;
  agentName: string | null;
  createdAt: string;
}

// The create response also carries the one-time SIP password (Twilio path only).
export interface SipEndpointCreated extends SipEndpoint {
  sipPassword?: string;
}

export interface StartCallResult {
  callId: string;
  token: string;
  expiresAt: number;
  wsUrl: string;
  model: string;
  session: {
    voice: string;
    instructions: string;
    turn_detection: { type: string };
    firstMessage: string | null;
    tools: RealtimeTool[];
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Attach the Supabase access token so the backend can identify the user.
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      ...init?.headers,
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Request failed (${res.status}): ${body}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  listAgents: () => request<Agent[]>('/agents'),

  createAgent: (data: {
    name: string;
    instructions?: string;
    voice?: string;
    model?: string;
    firstMessage?: string;
  }) =>
    request<Agent>('/agents', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateAgent: (
    id: string,
    data: {
      name?: string;
      instructions?: string;
      voice?: string;
      model?: string;
      firstMessage?: string;
    },
  ) =>
    request<Agent>(`/agents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteAgent: (id: string) =>
    request<{ id: string }>(`/agents/${id}`, { method: 'DELETE' }),

  // Generate an agent blueprint from a plain-language description (the builder).
  generateAgent: (data: { description: string; websiteUrl?: string }) =>
    request<AgentSpec>('/agents/generate', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Persist a (possibly edited) generated spec as a real agent + its tools.
  scaffoldAgent: (spec: AgentSpec) =>
    request<Agent>('/agents/scaffold', {
      method: 'POST',
      body: JSON.stringify(spec),
    }),

  // Transcribe a recorded WAV blob via Grok Speech-to-Text (builder voice input).
  transcribeAudio: async (blob: Blob) => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const form = new FormData();
    form.append('file', blob, 'speech.wav');
    const res = await fetch(`${API_URL}/agents/transcribe`, {
      method: 'POST',
      headers: session ? { Authorization: `Bearer ${session.access_token}` } : {},
      body: form,
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Transcription failed (${res.status}): ${body}`);
    }
    return res.json() as Promise<{ text: string }>;
  },

  startCall: (agentId: string) =>
    request<StartCallResult>('/calls', {
      method: 'POST',
      body: JSON.stringify({ agentId }),
    }),

  markActive: (callId: string) =>
    request<unknown>(`/calls/${callId}/active`, { method: 'PATCH' }),

  // Relay a model function call to the backend for server-side execution; the
  // returned output is sent back to xAI over the realtime WebSocket.
  executeToolCall: (callId: string, name: string, args?: string) =>
    request<{ output: string }>(`/calls/${callId}/tool-calls`, {
      method: 'POST',
      body: JSON.stringify({ name, arguments: args }),
    }),

  endCall: (callId: string, transcript?: string) =>
    request<unknown>(`/calls/${callId}/end`, {
      method: 'PATCH',
      body: JSON.stringify({ transcript }),
    }),

  // Mint a one-time signed URL target for uploading a call recording.
  getRecordingUploadUrl: (callId: string, contentType: string) =>
    request<RecordingUploadTarget>(`/calls/${callId}/recording-upload-url`, {
      method: 'POST',
      body: JSON.stringify({ contentType }),
    }),

  // Persist the uploaded recording's storage path onto the call.
  attachRecording: (callId: string, path: string, mimeType?: string) =>
    request<unknown>(`/calls/${callId}/recording`, {
      method: 'PATCH',
      body: JSON.stringify({ path, mimeType }),
    }),

  // Short-lived playback URL (for a future call-history page).
  getRecordingUrl: (callId: string) =>
    request<{ url: string; mimeType: string | null }>(
      `/calls/${callId}/recording-url`,
    ),

  listCalls: (filters?: CallFilters) => {
    const qs = new URLSearchParams();
    if (filters?.agentId) qs.set('agentId', filters.agentId);
    if (filters?.criterionId) qs.set('criterionId', filters.criterionId);
    if (filters?.minScore != null) qs.set('minScore', String(filters.minScore));
    if (filters?.met != null) qs.set('met', String(filters.met));
    if (filters?.minDuration != null) qs.set('minDuration', String(filters.minDuration));
    if (filters?.maxDuration != null) qs.set('maxDuration', String(filters.maxDuration));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<Call[]>(`/calls${suffix}`);
  },

  listCriteria: (agentId: string) =>
    request<SuccessCriterion[]>(`/agents/${agentId}/criteria`),

  createCriterion: (
    agentId: string,
    data: { name: string; description: string },
  ) =>
    request<SuccessCriterion>(`/agents/${agentId}/criteria`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateCriterion: (
    agentId: string,
    id: string,
    data: { name?: string; description?: string },
  ) =>
    request<SuccessCriterion>(`/agents/${agentId}/criteria/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteCriterion: (agentId: string, id: string) =>
    request<{ id: string }>(`/agents/${agentId}/criteria/${id}`, {
      method: 'DELETE',
    }),

  listKnowledge: (agentId: string) =>
    request<KnowledgeFile[]>(`/agents/${agentId}/knowledge`),

  // Multipart upload — uses FormData, so we attach auth manually and let the
  // browser set the multipart Content-Type/boundary.
  uploadKnowledge: async (agentId: string, file: File) => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${API_URL}/agents/${agentId}/knowledge`, {
      method: 'POST',
      headers: session ? { Authorization: `Bearer ${session.access_token}` } : {},
      body: form,
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Upload failed (${res.status}): ${body}`);
    }
    return res.json() as Promise<KnowledgeFile>;
  },

  deleteKnowledge: (agentId: string, fileId: string) =>
    request<{ id: string }>(`/agents/${agentId}/knowledge/${fileId}`, {
      method: 'DELETE',
    }),

  listPhoneNumbers: () => request<PhoneNumber[]>('/phone-numbers'),

  searchAvailableNumbers: (params: { areaCode?: string; contains?: string }) => {
    const qs = new URLSearchParams();
    if (params.areaCode) qs.set('areaCode', params.areaCode);
    if (params.contains) qs.set('contains', params.contains);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<AvailableNumber[]>(`/phone-numbers/available${suffix}`);
  },

  buyNumber: (data: { phoneNumber: string; agentId: string }) =>
    request<PhoneNumber>('/phone-numbers/buy', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  importNumber: (data: {
    phoneNumber: string;
    agentId: string;
    accountSid: string;
    authToken: string;
  }) =>
    request<PhoneNumber>('/phone-numbers/import', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  attachNumber: (id: string, agentId: string) =>
    request<PhoneNumber>(`/phone-numbers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ agentId }),
    }),

  removeNumber: (id: string, release = false) =>
    request<{ id: string }>(
      `/phone-numbers/${id}${release ? '?release=true' : ''}`,
      { method: 'DELETE' },
    ),

  listSipEndpoints: () => request<SipEndpoint[]>('/sip'),

  createSipEndpoint: (data: {
    label: string;
    agentId: string;
    provider: SipProvider;
    accountSid?: string;
    authToken?: string;
    sipNumber?: string;
  }) =>
    request<SipEndpointCreated>('/sip', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  repairSipEndpoint: (id: string) =>
    request<SipEndpointCreated>(`/sip/${id}/repair`, { method: 'POST' }),

  attachSipEndpoint: (id: string, agentId: string) =>
    request<SipEndpoint>(`/sip/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ agentId }),
    }),

  removeSipEndpoint: (id: string) =>
    request<{ id: string }>(`/sip/${id}`, { method: 'DELETE' }),

  listTools: () => request<Tool[]>('/tools'),

  createTool: (data: {
    name: string;
    kind: ToolKind;
    config?: Record<string, unknown>;
  }) =>
    request<Tool>('/tools', { method: 'POST', body: JSON.stringify(data) }),

  updateTool: (
    id: string,
    data: { name?: string; config?: Record<string, unknown> },
  ) =>
    request<Tool>(`/tools/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteTool: (id: string) =>
    request<{ id: string }>(`/tools/${id}`, { method: 'DELETE' }),

  listAgentTools: (agentId: string) =>
    request<Tool[]>(`/agents/${agentId}/tools`),

  attachTool: (agentId: string, toolId: string) =>
    request<Tool[]>(`/agents/${agentId}/tools`, {
      method: 'POST',
      body: JSON.stringify({ toolId }),
    }),

  detachTool: (agentId: string, toolId: string) =>
    request<Tool[]>(`/agents/${agentId}/tools/${toolId}`, { method: 'DELETE' }),
};
