import crypto from 'crypto';
import { parseRetryAfterMs } from '../keyManager.ts';
import type {
  AIChatRequest,
  AIChatResponse,
  AIChatStreamChunk,
  AIProvider,
  AIProviderCapabilities,
  AIProviderTestResult,
  AIToolCall,
} from './AIProvider.ts';

export const OPENROUTER_DEFAULT_MODEL = 'google/gemini-2.5-flash';
const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';

interface OpenRouterToolCallRaw {
  id?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

export class ProviderHttpError extends Error {
  status: number;
  retryAfterMs: number | null;

  constructor(message: string, status: number, retryAfterMs: number | null) {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export class OpenRouterProvider implements AIProvider {
  readonly id = 'openrouter' as const;
  readonly displayName = 'OpenRouter (Text LLM Fallback)';
  readonly defaultModel = OPENROUTER_DEFAULT_MODEL;
  // Explicitly text-only: OpenRouter does NOT provide Gemini Live native audio, STT, or TTS.
  readonly capabilities: AIProviderCapabilities = {
    supportsTextChat: true,
    supportsStreamingText: true,
    supportsToolCalling: true,
    supportsStt: false,
    supportsTts: false,
    supportsLiveAudio: false,
    supportsSummarization: true,
  };

  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: { baseUrl?: string; fetchImpl?: typeof fetch }) {
    this.baseUrl = (options?.baseUrl || process.env.OPENROUTER_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  private headers(apiKey: string): Record<string, string> {
    return {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'X-Title': 'Voxloom AI Receptionist',
    };
  }

  private buildMessages(request: AIChatRequest): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = [];
    if (request.systemPrompt?.trim()) {
      out.push({ role: 'system', content: request.systemPrompt.trim() });
    }
    for (const m of request.messages) {
      if (m.role === 'tool') {
        out.push({
          role: 'tool',
          tool_call_id: m.toolCallId || `call_${crypto.randomBytes(3).toString('hex')}`,
          content: m.content,
        });
      } else if (m.role === 'assistant' && m.toolCalls?.length) {
        out.push({
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments || {}),
            },
          })),
        });
      } else {
        out.push({ role: m.role, content: m.content });
      }
    }
    return out;
  }

  async chat(request: AIChatRequest, apiKey: string, keyId: string): Promise<AIChatResponse> {
    const start = Date.now();
    const model = request.model?.trim() || OPENROUTER_DEFAULT_MODEL;
    const tools = request.tools?.length
      ? request.tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }))
      : undefined;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs ?? 20_000);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: this.headers(apiKey),
        body: JSON.stringify({
          model,
          messages: this.buildMessages(request),
          ...(tools ? { tools } : {}),
          ...(request.maxOutputTokens ? { max_tokens: request.maxOutputTokens } : {}),
          stream: false,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
        const errText = await res.text().catch(() => '');
        throw new ProviderHttpError(
          `OpenRouter HTTP ${res.status}: ${errText.slice(0, 140) || res.statusText}`,
          res.status,
          retryAfterMs
        );
      }

      const data = (await res.json()) as {
        model?: string;
        choices?: Array<{
          finish_reason?: string;
          message?: { content?: string; tool_calls?: OpenRouterToolCallRaw[] };
        }>;
      };
      const choice = data.choices?.[0];
      const text = choice?.message?.content || '';
      const toolCalls: AIToolCall[] = (choice?.message?.tool_calls || [])
        .filter((tc) => typeof tc.function?.name === 'string')
        .map((tc) => {
          let parsedArgs: Record<string, unknown> = {};
          if (tc.function?.arguments) {
            try {
              const raw = JSON.parse(tc.function.arguments) as unknown;
              if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                parsedArgs = raw as Record<string, unknown>;
              }
            } catch {
              parsedArgs = {};
            }
          }
          return {
            id: tc.id || `call_${crypto.randomBytes(4).toString('hex')}`,
            name: tc.function!.name!,
            arguments: parsedArgs,
          };
        });

      return {
        provider: 'openrouter',
        model: data.model || model,
        keyId,
        text,
        toolCalls,
        finishReason: choice?.finish_reason || 'stop',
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
    const model = request.model?.trim() || OPENROUTER_DEFAULT_MODEL;
    const tools = request.tools?.length
      ? request.tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }))
      : undefined;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs ?? 25_000);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: this.headers(apiKey),
        body: JSON.stringify({
          model,
          messages: this.buildMessages(request),
          ...(tools ? { tools } : {}),
          ...(request.maxOutputTokens ? { max_tokens: request.maxOutputTokens } : {}),
          stream: true,
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
        const errText = await res.text().catch(() => '');
        throw new ProviderHttpError(
          `OpenRouter stream HTTP ${res.status}: ${errText.slice(0, 140) || res.statusText}`,
          res.status,
          retryAfterMs
        );
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let text = '';
      const toolBuffers = new Map<number, { id: string; name: string; args: string }>();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;
          try {
            const parsed = JSON.parse(dataStr) as {
              choices?: Array<{
                delta?: {
                  content?: string;
                  tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
                };
              }>;
            };
            const delta = parsed.choices?.[0]?.delta;
            if (delta?.content) {
              text += delta.content;
              onChunk({ type: 'delta', text: delta.content, model, provider: 'openrouter' });
            }
            if (Array.isArray(delta?.tool_calls)) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index ?? 0;
                const existing = toolBuffers.get(idx) ?? {
                  id: tc.id || `call_${crypto.randomBytes(4).toString('hex')}`,
                  name: '',
                  args: '',
                };
                if (tc.id) existing.id = tc.id;
                if (tc.function?.name) existing.name += tc.function.name;
                if (tc.function?.arguments) existing.args += tc.function.arguments;
                toolBuffers.set(idx, existing);
              }
            }
          } catch {
            // Skip malformed SSE event chunks
          }
        }
      }

      const toolCalls: AIToolCall[] = [];
      for (const entry of toolBuffers.values()) {
        if (!entry.name) continue;
        let parsedArgs: Record<string, unknown> = {};
        try {
          const raw = JSON.parse(entry.args) as unknown;
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            parsedArgs = raw as Record<string, unknown>;
          }
        } catch {
          parsedArgs = {};
        }
        const call = { id: entry.id, name: entry.name, arguments: parsedArgs };
        toolCalls.push(call);
        onChunk({ type: 'tool_call', toolCall: call, model, provider: 'openrouter' });
      }

      onChunk({ type: 'done', model, provider: 'openrouter' });
      return {
        provider: 'openrouter',
        model,
        keyId,
        text,
        toolCalls,
        finishReason: 'stop',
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
        model: model || OPENROUTER_DEFAULT_MODEL,
        systemPrompt: `You summarize phone calls for "${businessName}". Write a concise 2-3 sentence summary covering caller intent, actions confirmed/pending, and follow-up required. Never invent facts not in the transcript.`,
        messages: [{ role: 'user', content: transcript.slice(0, 12000) }],
        maxOutputTokens: 220,
      },
      apiKey,
      keyId
    );
    return { summary: res.text.trim(), model: res.model, latencyMs: res.latencyMs };
  }

  async listModels(apiKey: string): Promise<string[]> {
    const res = await this.fetchImpl(`${this.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) throw new Error(`OpenRouter models HTTP ${res.status}`);
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    return (json.data || []).map((m) => String(m.id || '')).filter(Boolean).slice(0, 60);
  }

  async testKey(apiKey: string, model?: string): Promise<AIProviderTestResult> {
    const start = Date.now();
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/auth/key`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) {
        return {
          ok: false,
          provider: 'openrouter',
          model: model || OPENROUTER_DEFAULT_MODEL,
          latencyMs: Date.now() - start,
          statusCode: res.status,
          message: `OpenRouter key verification failed (HTTP ${res.status}).`,
        };
      }
      const json = (await res.json()) as { data?: { label?: string; limit_remaining?: number | null } };
      const label = json?.data?.label ? ` (${json.data.label})` : '';
      return {
        ok: true,
        provider: 'openrouter',
        model: model || OPENROUTER_DEFAULT_MODEL,
        latencyMs: Date.now() - start,
        statusCode: res.status,
        message: `Authenticated with OpenRouter /auth/key${label}. Text reasoning/tools only (no Live audio/STT/TTS).`,
      };
    } catch (err) {
      return {
        ok: false,
        provider: 'openrouter',
        model: model || OPENROUTER_DEFAULT_MODEL,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message.slice(0, 180) : 'OpenRouter key verification failed.',
      };
    }
  }
}
