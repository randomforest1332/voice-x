import { useCallback, useRef, useState } from 'react';
import { api } from './api';
import {
  base64PCM16ToFloat32,
  CallRecorder,
  float32ToBase64PCM16,
  PlaybackQueue,
} from './audio';
import { supabase } from './supabase';

const SAMPLE_RATE = 24000;

export type CallStatus = 'idle' | 'connecting' | 'active' | 'ended' | 'error';

export interface LogEntry {
  time: string;
  text: string;
}

interface TranscriptTurn {
  role: 'user' | 'assistant';
  text: string;
}

export function useVoiceCall() {
  const [status, setStatus] = useState<CallStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState('');
  const [log, setLog] = useState<LogEntry[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const playbackRef = useRef<PlaybackQueue | null>(null);
  const callIdRef = useRef<string | null>(null);

  // Records the mixed conversation (mic + assistant) for upload on call end.
  const recordDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const recorderRef = useRef<CallRecorder | null>(null);

  // Transcript turns keyed by the server's item_id, in arrival order (Map keeps
  // insertion order). Keying by item_id means cumulative user updates and
  // streamed assistant deltas update the same turn instead of duplicating it.
  const turnsRef = useRef<Map<string, TranscriptTurn>>(new Map());

  const addLog = useCallback((text: string) => {
    setLog((prev) =>
      [...prev, { time: new Date().toLocaleTimeString(), text }].slice(-200),
    );
  }, []);

  const composeTranscript = useCallback((): string => {
    const lines: string[] = [];
    for (const turn of turnsRef.current.values()) {
      const text = turn.text.trim();
      if (text) lines.push(`${turn.role === 'user' ? 'You' : 'Assistant'}: ${text}`);
    }
    return lines.join('\n');
  }, []);

  const renderTranscript = useCallback(() => {
    setTranscript(composeTranscript());
  }, [composeTranscript]);

  // Replace the full text for a turn (cumulative transcripts, final transcripts).
  const setTurnText = useCallback(
    (itemId: string, role: 'user' | 'assistant', text: string) => {
      turnsRef.current.set(itemId, { role, text });
      renderTranscript();
    },
    [renderTranscript],
  );

  // Append to a turn (streamed assistant transcript deltas).
  const appendTurnText = useCallback(
    (itemId: string, role: 'user' | 'assistant', delta: string) => {
      const existing = turnsRef.current.get(itemId);
      turnsRef.current.set(itemId, {
        role,
        text: (existing?.text ?? '') + delta,
      });
      renderTranscript();
    },
    [renderTranscript],
  );

  const cleanup = useCallback(() => {
    // Best-effort stop; the awaited stop in `stop()` already grabbed the blob in
    // the normal path. This handles error/teardown paths.
    if (recorderRef.current) {
      void recorderRef.current.stop();
      recorderRef.current = null;
    }
    recordDestRef.current?.disconnect();
    recordDestRef.current = null;

    workletRef.current?.disconnect();
    workletRef.current = null;

    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;

    playbackRef.current?.clear();
    playbackRef.current = null;

    if (ctxRef.current && ctxRef.current.state !== 'closed') {
      void ctxRef.current.close();
    }
    ctxRef.current = null;

    if (wsRef.current) {
      wsRef.current.onclose = null;
      if (
        wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING
      ) {
        wsRef.current.close();
      }
      wsRef.current = null;
    }
  }, []);

  // Uploads the recording straight to Supabase Storage via a one-time signed URL
  // minted by our backend (the secret key never reaches the browser), then saves
  // the storage path onto the call.
  const uploadRecording = useCallback(
    async (callId: string, blob: Blob) => {
      const contentType = blob.type || 'audio/webm';
      const target = await api.getRecordingUploadUrl(callId, contentType);
      const { error } = await supabase.storage
        .from(target.bucket)
        .uploadToSignedUrl(target.path, target.token, blob, {
          contentType: target.contentType,
        });
      if (error) throw new Error(error.message);
      await api.attachRecording(callId, target.path, target.contentType);
    },
    [],
  );

  const stop = useCallback(async () => {
    const callId = callIdRef.current;
    callIdRef.current = null;

    // In-progress turns already live in the Map, so the transcript is current.
    const finalTranscript = composeTranscript();

    // Stop recording and grab the blob before cleanup() tears down the context.
    const recorder = recorderRef.current;
    recorderRef.current = null;
    let recordingBlob: Blob | null = null;
    if (recorder) {
      try {
        recordingBlob = await recorder.stop();
      } catch (e) {
        addLog(`Failed to finalize recording: ${(e as Error).message}`);
      }
    }

    cleanup();
    setStatus('ended');

    if (callId) {
      try {
        await api.endCall(callId, finalTranscript);
      } catch (e) {
        addLog(`Failed to record call end: ${(e as Error).message}`);
      }

      if (recordingBlob && recordingBlob.size > 0) {
        try {
          await uploadRecording(callId, recordingBlob);
          addLog('Recording saved');
        } catch (e) {
          addLog(`Failed to save recording: ${(e as Error).message}`);
        }
      }
    }
  }, [cleanup, addLog, composeTranscript, uploadRecording]);

  // A custom-function tool call: run it server-side (where Calendly creds live)
  // and feed the result back to xAI, then ask it to continue speaking. xAI's
  // server-side tools (web/X search) never reach here — it runs those itself.
  const executeToolCall = useCallback(
    async (name: string, callId: string, argsRaw: unknown) => {
      const ws = wsRef.current;
      const dbCallId = callIdRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !dbCallId) return;

      addLog(`Tool call: ${name}`);
      let output: string;
      try {
        const args = typeof argsRaw === 'string' ? argsRaw : JSON.stringify(argsRaw ?? {});
        const res = await api.executeToolCall(dbCallId, name, args);
        output = res.output;
      } catch (e) {
        output = JSON.stringify({ error: (e as Error).message });
      }

      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(
        JSON.stringify({
          type: 'conversation.item.create',
          item: { type: 'function_call_output', call_id: callId, output },
        }),
      );
      ws.send(JSON.stringify({ type: 'response.create' }));
    },
    [addLog],
  );

  const handleServerEvent = useCallback(
    (event: { type: string; [key: string]: unknown }) => {
      const itemId = (event.item_id as string) ?? event.type;

      switch (event.type) {
        case 'response.output_audio.delta': {
          const delta = event.delta as string | undefined;
          if (delta && playbackRef.current) {
            playbackRef.current.enqueue(base64PCM16ToFloat32(delta));
          }
          break;
        }
        case 'input_audio_buffer.speech_started':
          // Barge-in: user started talking, drop any queued assistant audio.
          playbackRef.current?.clear();
          addLog('You started speaking');
          break;
        case 'input_audio_buffer.speech_stopped':
          addLog('You stopped speaking');
          break;

        // Assistant transcript, streamed alongside audio (incremental deltas).
        case 'response.output_audio_transcript.delta':
        case 'response.audio_transcript.delta': {
          const delta = event.delta as string | undefined;
          if (delta) appendTurnText(itemId, 'assistant', delta);
          break;
        }
        // Assistant transcript final (authoritative full text for the turn).
        case 'response.output_audio_transcript.done':
        case 'response.audio_transcript.done': {
          const t = event.transcript as string | undefined;
          if (typeof t === 'string') setTurnText(itemId, 'assistant', t);
          break;
        }
        case 'response.done':
          addLog('Assistant finished');
          break;

        // Custom-function tool call with complete arguments.
        case 'response.function_call_arguments.done': {
          const name = event.name as string | undefined;
          const callId = event.call_id as string | undefined;
          if (name && callId) {
            void executeToolCall(name, callId, event.arguments);
          }
          break;
        }

        // User transcript (requires audio.input.transcription.model set).
        // xAI emits `.updated` with the cumulative transcript instead of deltas.
        case 'conversation.item.input_audio_transcription.updated':
        case 'conversation.item.input_audio_transcription.completed': {
          const t = event.transcript as string | undefined;
          if (typeof t === 'string') setTurnText(itemId, 'user', t);
          break;
        }

        case 'error':
          addLog(`Server error: ${JSON.stringify(event.error ?? event)}`);
          break;
        default:
          break;
      }
    },
    [addLog, appendTurnText, setTurnText, executeToolCall],
  );

  const start = useCallback(
    async (agentId: string) => {
      setError(null);
      setTranscript('');
      setLog([]);
      turnsRef.current = new Map();
      setStatus('connecting');

      try {
        const call = await api.startCall(agentId);
        callIdRef.current = call.callId;
        addLog(`Call created (${call.callId.slice(0, 8)})`);

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
        streamRef.current = stream;

        const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
        await ctx.resume();
        ctxRef.current = ctx;

        // Mixed sink for the recording: both mic and assistant audio feed it.
        const recordDest = ctx.createMediaStreamDestination();
        recordDestRef.current = recordDest;
        playbackRef.current = new PlaybackQueue(ctx, SAMPLE_RATE, recordDest);

        await ctx.audioWorklet.addModule('/pcm-recorder-processor.js');
        const source = ctx.createMediaStreamSource(stream);
        const worklet = new AudioWorkletNode(ctx, 'pcm-recorder-processor');
        workletRef.current = worklet;

        // Keep the worklet pulling without echoing the raw mic to the speakers.
        const muted = ctx.createGain();
        muted.gain.value = 0;
        source.connect(worklet);
        worklet.connect(muted);
        muted.connect(ctx.destination);

        // Capture the mic into the recording sink (separate from the muted path).
        source.connect(recordDest);

        const recorder = new CallRecorder(recordDest.stream);
        recorderRef.current = recorder;
        if (recorder.supported) {
          recorder.start();
        } else {
          addLog('Recording not supported in this browser; skipping.');
        }

        worklet.port.onmessage = (e: MessageEvent<Float32Array>) => {
          const ws = wsRef.current;
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'input_audio_buffer.append',
                audio: float32ToBase64PCM16(e.data),
              }),
            );
          }
        };

        const ws = new WebSocket(call.wsUrl, [`xai-client-secret.${call.token}`]);
        wsRef.current = ws;

        ws.onopen = () => {
          addLog('Connected to Grok realtime');
          ws.send(
            JSON.stringify({
              type: 'session.update',
              session: {
                voice: call.session.voice,
                instructions: call.session.instructions,
                turn_detection: call.session.turn_detection,
                tools: call.session.tools,
                audio: {
                  input: {
                    format: { type: 'audio/pcm', rate: SAMPLE_RATE },
                    // Enables user-side transcription events so we can store
                    // both halves of the conversation.
                    transcription: { model: 'grok-transcribe' },
                  },
                  output: { format: { type: 'audio/pcm', rate: SAMPLE_RATE } },
                },
              },
            }),
          );

          // Assistant speaks first: deliver the scripted greeting verbatim via
          // the xAI `force_message` extension (no model round-trip needed).
          // The server replays it as a normal turn, so its transcript arrives
          // through the usual transcript events (don't add it manually).
          const firstMessage = call.session.firstMessage?.trim();
          if (firstMessage) {
            ws.send(
              JSON.stringify({
                type: 'conversation.item.create',
                item: {
                  type: 'force_message',
                  role: 'assistant',
                  interruptible: true,
                  content: [{ type: 'output_text', text: firstMessage }],
                },
              }),
            );
            addLog('Assistant greeting sent');
          }

          setStatus('active');
          void api.markActive(call.callId).catch(() => undefined);
        };

        ws.onmessage = (e: MessageEvent<string>) => {
          try {
            handleServerEvent(JSON.parse(e.data));
          } catch {
            // ignore non-JSON frames
          }
        };

        ws.onerror = () => {
          addLog('WebSocket error');
        };

        ws.onclose = () => {
          addLog('Connection closed');
          if (callIdRef.current) {
            void stop();
          }
        };
      } catch (e) {
        setError((e as Error).message);
        setStatus('error');
        cleanup();
      }
    },
    [addLog, handleServerEvent, cleanup, stop],
  );

  return { status, error, transcript, log, start, stop };
}
