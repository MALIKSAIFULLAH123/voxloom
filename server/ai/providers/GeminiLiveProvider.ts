import { GoogleGenAI, Modality, type FunctionDeclaration, type LiveServerMessage } from '@google/genai';
import crypto from 'crypto';
import type {
  AIToolCall,
  LiveVoiceSessionCallbacks,
  LiveVoiceSessionHandle,
  LiveVoiceSessionOptions,
} from './AIProvider.ts';
import { GEMINI_DEFAULT_LIVE_MODEL, isLiveCapableGeminiModel } from './GeminiProvider.ts';

const USER_AGENT_HEADER = { 'User-Agent': 'aistudio-build' };

const ALLOWED_LIVE_VOICES = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr', 'Aoede', 'Leda', 'Orus']);

function pickVoiceName(requested?: string): string {
  if (requested && ALLOWED_LIVE_VOICES.has(requested)) return requested;
  return 'Kore';
}

export class GeminiLiveProvider {
  async connect(
    apiKey: string,
    keyId: string,
    options: LiveVoiceSessionOptions,
    callbacks: LiveVoiceSessionCallbacks
  ): Promise<LiveVoiceSessionHandle> {
    const requestedModel = options.model?.trim();
    const model = isLiveCapableGeminiModel(requestedModel) ? requestedModel! : GEMINI_DEFAULT_LIVE_MODEL;
    const sessionId = `glive_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const liveAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: USER_AGENT_HEADER },
    });

    const functionDeclarations: FunctionDeclaration[] | undefined = options.tools?.length
      ? (options.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })) as unknown as FunctionDeclaration[])
      : undefined;

    let closed = false;
    let setupComplete = false;
    const session = await liveAi.live.connect({
      model,
      config: {
        responseModalities: [Modality.AUDIO],
        systemInstruction: options.systemPrompt,
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: pickVoiceName(options.voiceName),
            },
          },
        },
        ...(functionDeclarations
          ? { tools: [{ functionDeclarations }] }
          : {}),
      },
      callbacks: {
        onopen: () => {
          callbacks.onOpen?.();
        },
        onmessage: (message: LiveServerMessage) => {
          try {
            if (message.setupComplete) {
              setupComplete = true;
            }
            if (message.goAway) {
              callbacks.onError?.(new Error('Gemini Live session received goAway signal; closing gracefully.'));
            }
            const serverContent = message.serverContent;
            if (serverContent) {
              if (serverContent.interrupted) {
                callbacks.onInterrupted?.();
              }
              if (serverContent.inputTranscription?.text) {
                callbacks.onInputTranscript?.(serverContent.inputTranscription.text, Boolean(serverContent.turnComplete));
              }
              if (serverContent.outputTranscription?.text) {
                callbacks.onOutputTranscript?.(serverContent.outputTranscription.text, Boolean(serverContent.turnComplete));
              }
              const parts = serverContent.modelTurn?.parts;
              if (Array.isArray(parts)) {
                for (const part of parts) {
                  if (part.inlineData?.data) {
                    const mime = part.inlineData.mimeType || 'audio/pcm;rate=24000';
                    callbacks.onAudioChunk?.(Buffer.from(part.inlineData.data, 'base64'), mime);
                  }
                }
              }
              if (serverContent.turnComplete) {
                callbacks.onTurnComplete?.();
              }
            }

            if (message.toolCall?.functionCalls?.length && callbacks.onToolCall) {
              const calls: AIToolCall[] = message.toolCall.functionCalls.map((fc) => ({
                id: fc.id || `call_${crypto.randomBytes(4).toString('hex')}`,
                name: fc.name || '',
                arguments:
                  fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args)
                    ? (fc.args as Record<string, unknown>)
                    : {},
              }));
              void callbacks
                .onToolCall(calls)
                .then((responses) => {
                  if (!closed && responses.length > 0) {
                    session.sendToolResponse({
                      functionResponses: responses.map((r) => ({
                        id: r.id,
                        name: r.name,
                        response: r.response,
                      })),
                    });
                  }
                })
                .catch((err) => {
                  callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
                });
            }
          } catch (err) {
            callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
          }
        },
        onerror: (err: unknown) => {
          const message =
            err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
              ? (err as { message: string }).message
              : 'Gemini Live WebSocket error.';
          callbacks.onError?.(new Error(message));
        },
        onclose: (event: unknown) => {
          closed = true;
          const reason =
            event && typeof event === 'object' && 'reason' in event && typeof (event as { reason?: unknown }).reason === 'string'
              ? (event as { reason: string }).reason
              : undefined;
          callbacks.onClose?.(reason);
        },
      },
    });

    return {
      sessionId,
      provider: 'gemini',
      model,
      keyId,
      sendAudioPcm16(pcm16Buffer: Buffer, sampleRate = 16000) {
        if (closed || pcm16Buffer.length === 0) return;
        session.sendRealtimeInput({
          audio: {
            data: pcm16Buffer.toString('base64'),
            mimeType: `audio/pcm;rate=${sampleRate}`,
          },
        });
      },
      sendTextTurn(text: string) {
        if (closed || !text.trim()) return;
        session.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: text.trim() }] }],
          turnComplete: true,
        });
      },
      sendToolResponses(responses) {
        if (closed || !responses.length) return;
        session.sendToolResponse({
          functionResponses: responses.map((r) => ({
            id: r.id,
            name: r.name,
            response: r.response,
          })),
        });
      },
      isSetupComplete() {
        return setupComplete;
      },
      close() {
        if (closed) return;
        closed = true;
        try {
          session.close();
        } catch {
          // ignore close race
        }
      },
    };
  }
}
