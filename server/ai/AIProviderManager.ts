import {
  backoffWithJitterMs,
  classifyProviderError,
  globalKeyPool,
  type APIKeyPool,
  type ManagedAIProviderId,
} from './keyManager.ts';
import type {
  AIChatRequest,
  AIChatResponse,
  AIChatStreamChunk,
  AIProvider,
  AIProviderTestResult,
  AISTTRequest,
  AISTTResponse,
  AITTSRequest,
  AITTSResponse,
  LiveVoiceSessionCallbacks,
  LiveVoiceSessionHandle,
  LiveVoiceSessionOptions,
} from './providers/AIProvider.ts';
import {
  GEMINI_DEFAULT_LIVE_MODEL,
  GEMINI_DEFAULT_STT_MODEL,
  GEMINI_DEFAULT_TEXT_MODEL,
  GEMINI_DEFAULT_TTS_MODEL,
  GeminiProvider,
} from './providers/GeminiProvider.ts';
import { GeminiLiveProvider } from './providers/GeminiLiveProvider.ts';
import { OPENROUTER_DEFAULT_MODEL, OpenRouterProvider, ProviderHttpError } from './providers/OpenRouterProvider.ts';

export interface ProviderFailoverEvent {
  timestamp: string;
  task: 'chat' | 'stream' | 'stt' | 'tts' | 'live' | 'summary';
  provider: ManagedAIProviderId;
  keyId?: string;
  kind: string;
  message: string;
}

export interface AIHealthSnapshot {
  activePrimaryProvider: ManagedAIProviderId | 'none';
  activeTextModel: string;
  fallbackOrder: ManagedAIProviderId[];
  failoverActive: boolean;
  capabilities: {
    textChat: boolean;
    streamingText: boolean;
    toolCalling: boolean;
    liveAudio: boolean;
    stt: boolean;
    tts: boolean;
    summarization: boolean;
  };
  models: {
    geminiText: string;
    geminiLive: string;
    geminiStt: string;
    geminiTts: string;
    openRouterText: string;
  };
  providers: Array<{
    id: ManagedAIProviderId;
    name: string;
    role: 'primary' | 'secondary_text_only';
    status: 'healthy' | 'degraded' | 'unavailable' | 'not_configured';
    keySummary: ReturnType<APIKeyPool['getProviderSummary']>;
    capabilities: AIProvider['capabilities'];
  }>;
  recentEvents: ProviderFailoverEvent[];
}

export class AIProviderManager {
  private readonly keyPool: APIKeyPool;
  private readonly providers: Record<ManagedAIProviderId, AIProvider>;
  private readonly liveProvider: GeminiLiveProvider;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly recentEvents: ProviderFailoverEvent[] = [];
  private lastSuccessfulTextProvider: ManagedAIProviderId | null = null;
  private lastSuccessfulTextModel: string = GEMINI_DEFAULT_TEXT_MODEL;

  constructor(options?: {
    keyPool?: APIKeyPool;
    geminiProvider?: AIProvider;
    openRouterProvider?: AIProvider;
    geminiLiveProvider?: GeminiLiveProvider;
    sleepFn?: (ms: number) => Promise<void>;
  }) {
    this.keyPool = options?.keyPool ?? globalKeyPool;
    this.providers = {
      gemini: options?.geminiProvider ?? new GeminiProvider(),
      openrouter: options?.openRouterProvider ?? new OpenRouterProvider(),
    };
    this.liveProvider = options?.geminiLiveProvider ?? new GeminiLiveProvider();
    this.sleepFn = options?.sleepFn ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private pushEvent(event: ProviderFailoverEvent): void {
    this.recentEvents.unshift(event);
    if (this.recentEvents.length > 25) {
      this.recentEvents.length = 25;
    }
  }

  private extractRetryAfter(err: unknown): number | null {
    if (err instanceof ProviderHttpError) return err.retryAfterMs;
    return null;
  }

  private extractStatus(err: unknown): number | undefined {
    if (err instanceof ProviderHttpError) return err.status;
    if (typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number') {
      return (err as { status: number }).status;
    }
    return undefined;
  }

  private resolveOrder(preferred?: ManagedAIProviderId, requireCapability?: keyof AIProvider['capabilities']): ManagedAIProviderId[] {
    const base: ManagedAIProviderId[] =
      preferred === 'openrouter' ? ['openrouter', 'gemini'] : ['gemini', 'openrouter'];
    if (!requireCapability) return base;
    return base.filter((id) => this.providers[id].capabilities[requireCapability]);
  }

  async chat(
    request: AIChatRequest,
    options?: { preferredProvider?: ManagedAIProviderId; maxAttemptsPerProvider?: number }
  ): Promise<AIChatResponse> {
    const order = this.resolveOrder(options?.preferredProvider, 'supportsTextChat');
    const errors: string[] = [];

    for (const providerId of order) {
      const provider = this.providers[providerId];
      const maxKeys = Math.max(1, Math.min(options?.maxAttemptsPerProvider ?? 8, 12));
      const triedKeyIds = new Set<string>();
      const candidateKeys = this.keyPool.getEligibleKeys(providerId);

      if (candidateKeys.length === 0) {
        errors.push(`${provider.displayName}: no eligible API keys available.`);
        continue;
      }

      for (let attempt = 0; attempt < Math.min(candidateKeys.length, maxKeys); attempt += 1) {
        const key = candidateKeys[attempt];
        if (triedKeyIds.has(key.id)) continue;
        triedKeyIds.add(key.id);

        try {
          // Do not pass a Gemini model ID to OpenRouter (or vice versa)
          const effectiveModel =
            providerId === options?.preferredProvider || (!options?.preferredProvider && providerId === 'gemini')
              ? request.model
              : undefined;
          const res = await provider.chat({ ...request, model: effectiveModel }, key.apiKey, key.id);
          this.keyPool.recordSuccess(key.id);
          this.lastSuccessfulTextProvider = providerId;
          this.lastSuccessfulTextModel = res.model;
          return res;
        } catch (err) {
          const classified = classifyProviderError(err, this.extractStatus(err));
          const retryAfterMs = this.extractRetryAfter(err);
          this.keyPool.recordFailure(key.id, classified.kind, classified.message, retryAfterMs);
          this.pushEvent({
            timestamp: new Date().toISOString(),
            task: 'chat',
            provider: providerId,
            keyId: key.id,
            kind: classified.kind,
            message: classified.message,
          });
          errors.push(`${provider.displayName} [${key.label}]: ${classified.message}`);

          if (classified.kind === 'permanent_bad_request') {
            throw err;
          }
          if (!classified.retryable && classified.kind === 'quota_exhausted') {
            break;
          }
          if (attempt + 1 < Math.min(candidateKeys.length, maxKeys)) {
            await this.sleepFn(Math.min(1200, backoffWithJitterMs(attempt, 120, 1000)));
          }
        }
      }
    }

    throw new Error(`All configured AI text providers failed. ${errors.join(' | ') || 'No API keys configured.'}`);
  }

  async chatStream(
    request: AIChatRequest,
    onChunk: (chunk: AIChatStreamChunk) => void,
    options?: { preferredProvider?: ManagedAIProviderId; maxAttemptsPerProvider?: number }
  ): Promise<AIChatResponse> {
    const order = this.resolveOrder(options?.preferredProvider, 'supportsStreamingText');
    const errors: string[] = [];

    for (const providerId of order) {
      const provider = this.providers[providerId];
      const maxKeys = Math.max(1, Math.min(options?.maxAttemptsPerProvider ?? 8, 12));
      const candidateKeys = this.keyPool.getEligibleKeys(providerId);
      if (candidateKeys.length === 0) {
        errors.push(`${provider.displayName}: no eligible API keys available.`);
        continue;
      }

      for (let attempt = 0; attempt < Math.min(candidateKeys.length, maxKeys); attempt += 1) {
        const key = candidateKeys[attempt];
        let emittedAny = false;
        try {
          const effectiveModel =
            providerId === options?.preferredProvider || (!options?.preferredProvider && providerId === 'gemini')
              ? request.model
              : undefined;
          const res = await provider.chatStream({ ...request, model: effectiveModel }, key.apiKey, key.id, (chunk) => {
            if (chunk.type === 'delta' || chunk.type === 'tool_call') emittedAny = true;
            onChunk(chunk);
          });
          this.keyPool.recordSuccess(key.id);
          this.lastSuccessfulTextProvider = providerId;
          this.lastSuccessfulTextModel = res.model;
          return res;
        } catch (err) {
          const classified = classifyProviderError(err, this.extractStatus(err));
          this.keyPool.recordFailure(key.id, classified.kind, classified.message, this.extractRetryAfter(err));
          this.pushEvent({
            timestamp: new Date().toISOString(),
            task: 'stream',
            provider: providerId,
            keyId: key.id,
            kind: classified.kind,
            message: classified.message,
          });
          errors.push(`${provider.displayName} [${key.label}]: ${classified.message}`);
          // Do not double-stream partial output onto a second provider
          if (emittedAny || classified.kind === 'permanent_bad_request') {
            throw err;
          }
          if (!classified.retryable && classified.kind === 'quota_exhausted') {
            break;
          }
          if (attempt + 1 < Math.min(candidateKeys.length, maxKeys)) {
            await this.sleepFn(Math.min(1000, backoffWithJitterMs(attempt, 120, 800)));
          }
        }
      }
    }

    throw new Error(`All configured AI streaming providers failed. ${errors.join(' | ') || 'No API keys configured.'}`);
  }

  async transcribe(request: AISTTRequest): Promise<AISTTResponse> {
    const provider = this.providers.gemini;
    if (!provider.transcribe) {
      throw new Error('Speech-to-text provider is unavailable.');
    }
    const candidates = this.keyPool.getEligibleKeys('gemini');
    if (candidates.length === 0) {
      throw new Error('No eligible Gemini API key configured for speech-to-text.');
    }
    const errors: string[] = [];
    for (let i = 0; i < Math.min(candidates.length, 6); i += 1) {
      const key = candidates[i];
      try {
        const res = await provider.transcribe(request, key.apiKey, key.id);
        this.keyPool.recordSuccess(key.id);
        return res;
      } catch (err) {
        const classified = classifyProviderError(err, this.extractStatus(err));
        this.keyPool.recordFailure(key.id, classified.kind, classified.message, this.extractRetryAfter(err));
        this.pushEvent({
          timestamp: new Date().toISOString(),
          task: 'stt',
          provider: 'gemini',
          keyId: key.id,
          kind: classified.kind,
          message: classified.message,
        });
        errors.push(`[${key.label}] ${classified.message}`);
        if (classified.kind === 'permanent_bad_request') throw err;
      }
    }
    throw new Error(`Gemini STT failed across available keys. ${errors.join(' | ')}`);
  }

  async synthesize(request: AITTSRequest): Promise<AITTSResponse> {
    const provider = this.providers.gemini;
    if (!provider.synthesize) {
      throw new Error('Text-to-speech provider is unavailable.');
    }
    const candidates = this.keyPool.getEligibleKeys('gemini');
    if (candidates.length === 0) {
      throw new Error('No eligible Gemini API key configured for text-to-speech.');
    }
    const errors: string[] = [];
    for (let i = 0; i < Math.min(candidates.length, 6); i += 1) {
      const key = candidates[i];
      try {
        const res = await provider.synthesize(request, key.apiKey, key.id);
        this.keyPool.recordSuccess(key.id);
        return res;
      } catch (err) {
        const classified = classifyProviderError(err, this.extractStatus(err));
        this.keyPool.recordFailure(key.id, classified.kind, classified.message, this.extractRetryAfter(err));
        this.pushEvent({
          timestamp: new Date().toISOString(),
          task: 'tts',
          provider: 'gemini',
          keyId: key.id,
          kind: classified.kind,
          message: classified.message,
        });
        errors.push(`[${key.label}] ${classified.message}`);
        if (classified.kind === 'permanent_bad_request') throw err;
      }
    }
    throw new Error(`Gemini TTS failed across available keys. ${errors.join(' | ')}`);
  }

  async openLiveVoiceSession(
    options: LiveVoiceSessionOptions,
    callbacks: LiveVoiceSessionCallbacks
  ): Promise<LiveVoiceSessionHandle> {
    const candidates = this.keyPool.getEligibleKeys('gemini');
    if (candidates.length === 0) {
      throw new Error('No eligible Gemini API key available for Gemini Live bidirectional audio.');
    }
    const errors: string[] = [];
    for (let i = 0; i < Math.min(candidates.length, 5); i += 1) {
      const key = candidates[i];
      try {
        const handle = await this.liveProvider.connect(key.apiKey, key.id, options, callbacks);
        this.keyPool.recordSuccess(key.id);
        return handle;
      } catch (err) {
        const classified = classifyProviderError(err, this.extractStatus(err));
        this.keyPool.recordFailure(key.id, classified.kind, classified.message, this.extractRetryAfter(err));
        this.pushEvent({
          timestamp: new Date().toISOString(),
          task: 'live',
          provider: 'gemini',
          keyId: key.id,
          kind: classified.kind,
          message: classified.message,
        });
        errors.push(`[${key.label}] ${classified.message}`);
      }
    }
    throw new Error(`Unable to open Gemini Live session. ${errors.join(' | ')}`);
  }

  async summarizeCall(
    transcript: string,
    businessName: string
  ): Promise<{ summary: string; provider: ManagedAIProviderId; model: string }> {
    const res = await this.chat({
      systemPrompt: `You summarize phone calls for "${businessName}". Write a concise 2-3 sentence summary stating caller intent, any actions confirmed or pending, and any follow-up needed. Never invent facts not in the transcript.`,
      messages: [{ role: 'user', content: transcript.slice(0, 12000) }],
      thinkingLevel: 'minimal',
      maxOutputTokens: 220,
    });
    return {
      summary: res.text.trim(),
      provider: res.provider,
      model: res.model,
    };
  }

  async testStoredKey(keyId: string, model?: string): Promise<AIProviderTestResult> {
    const key = this.keyPool.getRawKey(keyId);
    if (!key) {
      return {
        ok: false,
        provider: 'gemini',
        latencyMs: 0,
        message: 'API key record not found.',
      };
    }
    const provider = this.providers[key.provider];
    const result = await provider.testKey(key.apiKey, model);
    if (result.ok) {
      this.keyPool.recordSuccess(key.id);
    } else {
      const classified = classifyProviderError(new Error(result.message), result.statusCode);
      this.keyPool.recordFailure(key.id, classified.kind, classified.message);
    }
    return result;
  }

  getHealthSnapshot(): AIHealthSnapshot {
    const geminiSummary = this.keyPool.getProviderSummary('gemini');
    const openRouterSummary = this.keyPool.getProviderSummary('openrouter');

    const statusFor = (s: ReturnType<APIKeyPool['getProviderSummary']>): 'healthy' | 'degraded' | 'unavailable' | 'not_configured' => {
      if (s.total === 0) return 'not_configured';
      if (s.eligible === s.enabled && s.enabled > 0) return 'healthy';
      if (s.eligible > 0) return 'degraded';
      return 'unavailable';
    };

    const geminiStatus = statusFor(geminiSummary);
    const openRouterStatus = statusFor(openRouterSummary);
    const activePrimary: ManagedAIProviderId | 'none' =
      geminiSummary.eligible > 0
        ? 'gemini'
        : openRouterSummary.eligible > 0
          ? 'openrouter'
          : 'none';

    return {
      activePrimaryProvider: activePrimary,
      activeTextModel:
        activePrimary === 'openrouter'
          ? OPENROUTER_DEFAULT_MODEL
          : this.lastSuccessfulTextProvider === 'gemini'
            ? this.lastSuccessfulTextModel
            : GEMINI_DEFAULT_TEXT_MODEL,
      fallbackOrder: ['gemini', 'openrouter'],
      failoverActive: geminiSummary.eligible === 0 && openRouterSummary.eligible > 0,
      capabilities: {
        textChat: geminiSummary.eligible > 0 || openRouterSummary.eligible > 0,
        streamingText: geminiSummary.eligible > 0 || openRouterSummary.eligible > 0,
        toolCalling: geminiSummary.eligible > 0 || openRouterSummary.eligible > 0,
        liveAudio: geminiSummary.eligible > 0,
        stt: geminiSummary.eligible > 0,
        tts: geminiSummary.eligible > 0,
        summarization: geminiSummary.eligible > 0 || openRouterSummary.eligible > 0,
      },
      models: {
        geminiText: GEMINI_DEFAULT_TEXT_MODEL,
        geminiLive: GEMINI_DEFAULT_LIVE_MODEL,
        geminiStt: GEMINI_DEFAULT_STT_MODEL,
        geminiTts: GEMINI_DEFAULT_TTS_MODEL,
        openRouterText: OPENROUTER_DEFAULT_MODEL,
      },
      providers: [
        {
          id: 'gemini',
          name: 'Google Gemini',
          role: 'primary',
          status: geminiStatus,
          keySummary: geminiSummary,
          capabilities: this.providers.gemini.capabilities,
        },
        {
          id: 'openrouter',
          name: 'OpenRouter (Text Fallback Only)',
          role: 'secondary_text_only',
          status: openRouterStatus,
          keySummary: openRouterSummary,
          capabilities: this.providers.openrouter.capabilities,
        },
      ],
      recentEvents: [...this.recentEvents],
    };
  }
}

export const aiProviderManager = new AIProviderManager();
