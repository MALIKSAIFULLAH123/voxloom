import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import type {
  AIChatMessage,
  AIChatRequest,
  AIChatResponse,
  AIChatStreamChunk,
  AIProvider,
  AIProviderCapabilities,
  AIProviderTestResult,
  AISTTRequest,
  AISTTResponse,
  AIToolCall,
  AITTSRequest,
  AITTSResponse,
} from './AIProvider.ts';

export const GEMINI_DEFAULT_TEXT_MODEL = 'gemini-helium';
export const GEMINI_DEFAULT_STT_MODEL = 'gemini-3.5-transcribe';
export const GEMINI_DEFAULT_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const GEMINI_DEFAULT_LIVE_MODEL = 'gemini-4-live';

const USER_AGENT_HEADER = { 'User-Agent': 'aistudio-build' };

export function isLiveCapableGeminiModel(model?: string): boolean {
  const clean = (model || '').trim().toLowerCase().replace(/^models\//, '');
  if (!clean) return false;
  return (
    clean === 'gemini-4-live' ||
    clean === 'gemini-3.8-live' ||
    clean === 'gemini-3.8-live-extended-thinking' ||
    clean === 'gemini-3.1-flash-live-preview' ||
    clean === 'gemini-live-1' ||
    clean === 'gemini-live-duplex-1' ||
    clean.startsWith('gemini-2.5-flash-native-audio')
  );
}

export function normalizeGeminiModelName(requested?: string, fallback = GEMINI_DEFAULT_TEXT_MODEL): string {
  const clean = (requested || '').trim();
  if (!clean) return fallback;
  const lower = clean.toLowerCase();
  if (lower.startsWith('gemini-1.5') || lower.startsWith('gemini-2.0') || lower === 'gemini-pro') {
    return fallback;
  }
  return clean;
}

function formatMessagesForInteraction(messages: AIChatMessage[]): string | Array<Record<string, unknown>> {
  const nonSystem = messages.filter((m) => m.role !== 'system');
  if (nonSystem.length === 1 && nonSystem[0].role === 'user') {
    return nonSystem[0].content;
  }
  const steps: Array<Record<string, unknown>> = [];
  for (const m of nonSystem) {
    if (m.role === 'user') {
      steps.push({
        type: 'user_input',
        content: [{ type: 'text', text: m.content }],
      });
    } else if (m.role === 'assistant') {
      if (m.content.trim()) {
        steps.push({
          type: 'model_output',
          content: [{ type: 'text', text: m.content }],
        });
      }
      if (Array.isArray(m.toolCalls)) {
        for (const call of m.toolCalls) {
          steps.push({
            type: 'function_call',
            id: call.id,
            name: call.name,
            arguments: call.arguments,
          });
        }
      }
    } else if (m.role === 'tool') {
      steps.push({
        type: 'function_result',
        call_id: m.toolCallId || `call_${crypto.randomBytes(3).toString('hex')}`,
        name: m.toolName || 'tool',
        result: m.content,
      });
    }
  }
  return steps;
}

function collectSystemInstruction(request: AIChatRequest): string | undefined {
  const parts: string[] = [];
  if (request.systemPrompt?.trim()) parts.push(request.systemPrompt.trim());
  for (const m of request.messages) {
    if (m.role === 'system' && m.content.trim()) parts.push(m.content.trim());
  }
  return parts.length ? parts.join('\n\n') : undefined;
}

function extractToolCallsFromInteraction(interaction: unknown): AIToolCall[] {
  const calls: AIToolCall[] = [];
  if (!interaction || typeof interaction !== 'object') return calls;
  const steps = (interaction as { steps?: unknown }).steps;
  if (Array.isArray(steps)) {
    for (const step of steps) {
      if (!step || typeof step !== 'object') continue;
      const s = step as { type?: string; id?: string; name?: string; arguments?: unknown; args?: unknown; content?: unknown };
      if (s.type === 'function_call' && typeof s.name === 'string') {
        const rawArgs = s.arguments ?? s.args;
        let argsObj: Record<string, unknown> = {};
        if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
          argsObj = rawArgs as Record<string, unknown>;
        } else if (typeof rawArgs === 'string') {
          try {
            const parsed = JSON.parse(rawArgs) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              argsObj = parsed as Record<string, unknown>;
            }
          } catch {
            argsObj = {};
          }
        }
        calls.push({
          id: s.id || `call_${crypto.randomBytes(4).toString('hex')}`,
          name: s.name,
          arguments: argsObj,
        });
      }
    }
  }
  return calls;
}

function decodeAudioOutput(interaction: unknown): { buffer: Buffer; contentType: string; sampleRate: number } | null {
  if (!interaction || typeof interaction !== 'object') return null;
  const obj = interaction as {
    outputs?: Array<{ type?: string; data?: string; mime_type?: string; mimeType?: string }>;
    output_audio?: { data?: string; mime_type?: string; mimeType?: string };
    audio?: { data?: string; mime_type?: string; mimeType?: string };
  };
  const candidates = [
    ...(Array.isArray(obj.outputs) ? obj.outputs.filter((o) => o && (o.type === 'audio' || typeof o.mime_type === 'string' && o.mime_type.startsWith('audio/'))) : []),
    ...(obj.output_audio ? [obj.output_audio] : []),
    ...(obj.audio ? [obj.audio] : []),
  ];
  for (const c of candidates) {
    if (c && typeof c.data === 'string' && c.data.length > 0) {
      const mime = c.mime_type || c.mimeType || 'audio/wav';
      const rateMatch = mime.match(/rate=(\d+)/i);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
      return {
        buffer: Buffer.from(c.data, 'base64'),
        contentType: mime,
        sampleRate,
      };
    }
  }
  return null;
}

export class GeminiProvider implements AIProvider {
  readonly id = 'gemini' as const;
  readonly displayName = 'Google Gemini';
  readonly defaultModel = GEMINI_DEFAULT_TEXT_MODEL;
  readonly capabilities: AIProviderCapabilities = {
    supportsTextChat: true,
    supportsStreamingText: true,
    supportsToolCalling: true,
    supportsStt: true,
    supportsTts: true,
    supportsLiveAudio: true,
    supportsSummarization: true,
  };

  private readonly clientFactory: (apiKey: string, apiVersion?: string) => GoogleGenAI;

  constructor(options?: { clientFactory?: (apiKey: string, apiVersion?: string) => GoogleGenAI }) {
    this.clientFactory =
      options?.clientFactory ??
      ((apiKey: string, apiVersion?: string) =>
        new GoogleGenAI({
          apiKey,
          ...(apiVersion ? { apiVersion } : {}),
          httpOptions: { headers: USER_AGENT_HEADER },
        }));
  }

  private getTextClient(apiKey: string): GoogleGenAI {
    return this.clientFactory(apiKey);
  }

  private getAudioClient(apiKey: string): GoogleGenAI {
    return this.clientFactory(apiKey, 'v1beta');
  }

  async chat(request: AIChatRequest, apiKey: string, keyId: string): Promise<AIChatResponse> {
    const start = Date.now();
    const ai = this.getTextClient(apiKey);
    const model = normalizeGeminiModelName(request.model, GEMINI_DEFAULT_TEXT_MODEL);
    const systemInstruction = collectSystemInstruction(request);
    const tools = request.tools?.length
      ? request.tools.map((t) => ({
          type: 'function' as const,
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        }))
      : undefined;

    const payload: Record<string, unknown> = {
      model,
      input: formatMessagesForInteraction(request.messages),
      ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
      ...(tools ? { tools } : {}),
      generation_config: {
        thinking_level: request.thinkingLevel || 'low',
        ...(request.maxOutputTokens ? { max_output_tokens: request.maxOutputTokens } : {}),
      },
      store: false,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs ?? 20_000);
    try {
      const createFn = ai.interactions.create as unknown as (
        params: Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => Promise<Record<string, unknown>>;
      const interaction = await createFn.call(ai.interactions, payload, { signal: controller.signal });
      const text = typeof interaction.output_text === 'string' ? interaction.output_text : '';
      const toolCalls = extractToolCallsFromInteraction(interaction);
      return {
        provider: 'gemini',
        model,
        keyId,
        text,
        toolCalls,
        finishReason: typeof interaction.status === 'string' ? interaction.status : 'completed',
        latencyMs: Date.now() - start,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async chatStream(
    request: AIChatRequest,
    apiKey: string,
    keyId: string,
    onChunk: (chunk: AIChatStreamChunk) => void
  ): Promise<AIChatResponse> {
    const start = Date.now();
    const ai = this.getTextClient(apiKey);
    const model = normalizeGeminiModelName(request.model, GEMINI_DEFAULT_TEXT_MODEL);
    const systemInstruction = collectSystemInstruction(request);
    const tools = request.tools?.length
      ? request.tools.map((t) => ({
          type: 'function' as const,
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        }))
      : undefined;

    const payload: Record<string, unknown> = {
      model,
      input: formatMessagesForInteraction(request.messages),
      ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
      ...(tools ? { tools } : {}),
      generation_config: {
        thinking_level: request.thinkingLevel || 'low',
        ...(request.maxOutputTokens ? { max_output_tokens: request.maxOutputTokens } : {}),
      },
      stream: true,
      store: false,
    };

    const createStreamFn = ai.interactions.create as unknown as (
      params: Record<string, unknown>
    ) => Promise<AsyncIterable<Record<string, unknown>>>;
    const streamResp = await createStreamFn.call(ai.interactions, payload);
    let accumulated = '';
    const toolCalls: AIToolCall[] = [];

    for await (const event of streamResp) {
      if (!event || typeof event !== 'object') continue;
      if ((event.event_type === 'step.delta' || event.event_type === 'content.delta') && event.delta && typeof event.delta === 'object') {
        const delta = event.delta as { type?: string; text?: string };
        if (delta.type === 'text' && typeof delta.text === 'string' && delta.text.length > 0) {
          accumulated += delta.text;
          onChunk({ type: 'delta', text: delta.text, model, provider: 'gemini' });
        }
      } else if (typeof event.output_text === 'string' && !accumulated) {
        accumulated = event.output_text;
        onChunk({ type: 'delta', text: event.output_text, model, provider: 'gemini' });
      }
      if (event.event_type === 'interaction.completed' && event.interaction) {
        const extracted = extractToolCallsFromInteraction(event.interaction);
        for (const call of extracted) {
          toolCalls.push(call);
          onChunk({ type: 'tool_call', toolCall: call, model, provider: 'gemini' });
        }
      }
    }

    onChunk({ type: 'done', model, provider: 'gemini' });
    return {
      provider: 'gemini',
      model,
      keyId,
      text: accumulated,
      toolCalls,
      finishReason: 'completed',
      latencyMs: Date.now() - start,
    };
  }

  async transcribe(request: AISTTRequest, apiKey: string, keyId: string): Promise<AISTTResponse> {
    const start = Date.now();
    const audioAi = this.getAudioClient(apiKey);
    const model = normalizeGeminiModelName(request.model, GEMINI_DEFAULT_STT_MODEL);
    const hint = request.languageHint ? ` Language hint: ${request.languageHint}.` : '';
    const payload: Record<string, unknown> = {
      model,
      input: [
        {
          type: 'text',
          text: `Transcribe the spoken audio accurately in its original spoken language (English, Urdu, Hindi, or mixed). Return only the transcript.${hint}`,
        },
        {
          type: 'audio',
          data: request.audioBuffer.toString('base64'),
          mime_type: request.mimeType,
        },
      ],
      store: false,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs ?? 25_000);
    try {
      const createFn = audioAi.interactions.create as unknown as (
        params: Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => Promise<Record<string, unknown>>;
      const interaction = await createFn.call(audioAi.interactions, payload, { signal: controller.signal });
      const transcript = typeof interaction.output_text === 'string' ? interaction.output_text.trim() : '';
      return {
        provider: 'gemini',
        model,
        keyId,
        transcript,
        language: request.languageHint,
        latencyMs: Date.now() - start,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async synthesize(request: AITTSRequest, apiKey: string, keyId: string): Promise<AITTSResponse> {
    const start = Date.now();
    const audioAi = this.getAudioClient(apiKey);
    const model = normalizeGeminiModelName(request.model, GEMINI_DEFAULT_TTS_MODEL);
    const responseFormat: Record<string, unknown> = {
      type: 'audio',
      ...(request.outputMimeType ? { mime_type: request.outputMimeType } : {}),
      ...(request.sampleRate ? { sample_rate: request.sampleRate } : {}),
    };
    const payload: Record<string, unknown> = {
      model,
      input: request.text,
      response_format: responseFormat,
      ...(request.voice
        ? {
            generation_config: {
              speech_config: [{ voice: request.voice }],
            },
          }
        : {}),
      store: false,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs ?? 25_000);
    try {
      const createFn = audioAi.interactions.create as unknown as (
        params: Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => Promise<Record<string, unknown>>;
      const interaction = await createFn.call(audioAi.interactions, payload, { signal: controller.signal });
      const decoded = decodeAudioOutput(interaction);
      if (!decoded) {
        throw new Error('Gemini TTS response did not include audio payload.');
      }
      return {
        provider: 'gemini',
        model,
        keyId,
        audioBuffer: decoded.buffer,
        contentType: decoded.contentType,
        sampleRate: decoded.sampleRate,
        latencyMs: Date.now() - start,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async summarizeCall(
    transcript: string,
    businessName: string,
    apiKey: string,
    keyId: string,
    model?: string
  ): Promise<{ summary: string; model: string; latencyMs: number }> {
    const res = await this.chat(
      {
        model: model || GEMINI_DEFAULT_TEXT_MODEL,
        systemPrompt: `You summarize phone calls for "${businessName}". Write a concise 2-3 sentence summary covering caller intent, actions confirmed/pending, and follow-up required. Never invent facts not in the transcript.`,
        messages: [{ role: 'user', content: transcript.slice(0, 12000) }],
        thinkingLevel: 'minimal',
        maxOutputTokens: 220,
      },
      apiKey,
      keyId
    );
    return { summary: res.text.trim(), model: res.model, latencyMs: res.latencyMs };
  }

  async listModels(apiKey: string): Promise<string[]> {
    const ai = this.getTextClient(apiKey);
    const out: string[] = [];
    const pager = await ai.models.list({ config: { pageSize: 50 } });
    for await (const m of pager) {
      if (m?.name) out.push(m.name.replace(/^models\//, ''));
      if (out.length >= 60) break;
    }
    return out;
  }

  async testKey(apiKey: string, model?: string): Promise<AIProviderTestResult> {
    const start = Date.now();
    try {
      const models = await this.listModels(apiKey);
      return {
        ok: true,
        provider: 'gemini',
        model: model || GEMINI_DEFAULT_TEXT_MODEL,
        latencyMs: Date.now() - start,
        statusCode: 200,
        message: `Connected to Gemini API (${models.length} models visible).`,
      };
    } catch (err) {
      const status =
        typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : undefined;
      return {
        ok: false,
        provider: 'gemini',
        model: model || GEMINI_DEFAULT_TEXT_MODEL,
        latencyMs: Date.now() - start,
        statusCode: status,
        message: err instanceof Error ? err.message.slice(0, 180) : 'Gemini key verification failed.',
      };
    }
  }
}
