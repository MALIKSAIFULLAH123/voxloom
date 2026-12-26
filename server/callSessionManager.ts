import crypto from 'crypto';
import { aiProviderManager, type AIProviderManager } from './ai/AIProviderManager.ts';
import { tenantStore, type TenantStoreAdapter } from './tenantStore.ts';
import { sendSafeWebhook } from './security/ssrf.ts';
import type { AudioPipeline } from './audioPipeline.ts';
import type { LiveVoiceSessionHandle } from './ai/providers/AIProvider.ts';

export type CallChannelType = 'pstn_telephony' | 'browser_preview' | 'simulated_call' | 'future_channel';

export interface TranscriptEntry {
  speaker: 'caller' | 'agent' | 'system';
  text: string;
  timestamp: string;
}

export interface CallSessionInit {
  tenantId: string;
  businessName: string;
  agentId: string;
  agentName: string;
  channel: CallChannelType;
  providerName?: string;
  callerNumber?: string;
  dialedNumber?: string;
  consentRecorded?: boolean;
  maxDurationMs?: number;
  silenceTimeoutMs?: number;
  recordingRef?: string;
  aiProvider?: string;
  aiModel?: string;
}

export class ActiveCallSession {
  readonly sessionId: string;
  readonly tenantId: string;
  readonly businessName: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly channel: CallChannelType;
  readonly providerName: string;
  readonly callerNumber: string;
  readonly dialedNumber: string;
  readonly startedAt: number;
  consentRecorded: boolean;
  recordingRef: string;
  aiProvider: string;
  aiModel: string;
  status: 'active' | 'completed' | 'transferred' | 'failed' = 'active';
  outcome = 'completed';
  errorMessage = '';
  turnState: 'idle' | 'listening' | 'thinking' | 'speaking' = 'idle';
  transcript: TranscriptEntry[] = [];
  toolsExecuted: string[] = [];
  readonly idempotencyCache = new Set<string>();
  audioPipeline: AudioPipeline | null = null;
  liveSession: LiveVoiceSessionHandle | null = null;
  private finalized = false;
  private silenceTimer: NodeJS.Timeout | null = null;
  private maxDurationTimer: NodeJS.Timeout | null = null;
  private readonly store: TenantStoreAdapter;
  private readonly aiManager: AIProviderManager;
  private readonly onEndCallback?: (session: ActiveCallSession) => void;
  private readonly silenceTimeoutMs: number;
  private readonly webhookSender: (url: string, event: string, payload: Record<string, unknown>) => Promise<{ ok: boolean }>;

  constructor(
    init: CallSessionInit,
    deps?: {
      store?: TenantStoreAdapter;
      aiManager?: AIProviderManager;
      onEnd?: (session: ActiveCallSession) => void;
      webhookSender?: (url: string, event: string, payload: Record<string, unknown>) => Promise<{ ok: boolean }>;
    }
  ) {
    this.sessionId = `cs_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    this.tenantId = init.tenantId;
    this.businessName = init.businessName;
    this.agentId = init.agentId;
    this.agentName = init.agentName;
    this.channel = init.channel;
    this.providerName = init.providerName || 'simulator';
    this.callerNumber = init.callerNumber || '';
    this.dialedNumber = init.dialedNumber || '';
    this.consentRecorded = Boolean(init.consentRecorded);
    this.recordingRef = init.recordingRef || '';
    this.aiProvider = init.aiProvider || '';
    this.aiModel = init.aiModel || '';
    this.startedAt = Date.now();
    this.store = deps?.store ?? tenantStore;
    this.aiManager = deps?.aiManager ?? aiProviderManager;
    this.onEndCallback = deps?.onEnd;
    this.webhookSender = deps?.webhookSender ?? ((url, ev, body) => sendSafeWebhook(url, ev, body));
    this.silenceTimeoutMs = init.silenceTimeoutMs ?? 90_000;

    if (init.maxDurationMs && init.maxDurationMs > 0) {
      this.maxDurationTimer = setTimeout(() => {
        void this.end('completed', 'max_duration_reached');
      }, init.maxDurationMs);
      this.maxDurationTimer.unref?.();
    }
    this.touchActivity();
  }

  touchActivity(): void {
    if (this.finalized) return;
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    if (this.silenceTimeoutMs > 0) {
      this.silenceTimer = setTimeout(() => {
        void this.end('completed', 'silence_timeout');
      }, this.silenceTimeoutMs);
      this.silenceTimer.unref?.();
    }
  }

  appendTranscript(speaker: TranscriptEntry['speaker'], text: string): void {
    const clean = text.trim();
    if (!clean) return;
    this.touchActivity();
    const last = this.transcript[this.transcript.length - 1];
    // Coalesce consecutive streaming chunks from the same speaker within 4 seconds
    if (last && last.speaker === speaker && Date.now() - Date.parse(last.timestamp) < 4000) {
      last.text = `${last.text} ${clean}`.replace(/\s+/g, ' ').trim();
      last.timestamp = new Date().toISOString();
      return;
    }
    this.transcript.push({ speaker, text: clean, timestamp: new Date().toISOString() });
  }

  recordTool(toolName: string): void {
    this.toolsExecuted.push(toolName);
    this.touchActivity();
  }

  markIdempotency(key: string): boolean {
    if (this.idempotencyCache.has(key)) return false;
    this.idempotencyCache.add(key);
    return true;
  }

  formatTranscript(): string {
    return this.transcript
      .map((entry) => {
        const label = entry.speaker === 'caller' ? 'Caller' : entry.speaker === 'agent' ? this.agentName : 'System';
        return `${label}: ${entry.text}`;
      })
      .join('\n');
  }

  async end(
    finalStatus: 'completed' | 'transferred' | 'failed' = 'completed',
    outcome = 'completed',
    errorMessage?: string
  ): Promise<{ callId: string; persisted: boolean; summary?: string }> {
    if (this.finalized) {
      return { callId: this.sessionId, persisted: false };
    }
    this.finalized = true;
    this.status = finalStatus;
    this.outcome = outcome;
    if (errorMessage) this.errorMessage = errorMessage;

    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
    if (this.maxDurationTimer) {
      clearTimeout(this.maxDurationTimer);
      this.maxDurationTimer = null;
    }
    if (this.audioPipeline) {
      this.audioPipeline.close();
      this.audioPipeline = null;
    }
    if (this.liveSession) {
      this.liveSession.close();
      this.liveSession = null;
    }

    const durationSeconds = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));
    const fullTranscript = this.formatTranscript();
    let summary: string | undefined;

    if (fullTranscript.length > 20) {
      try {
        const sum = await this.aiManager.summarizeCall(fullTranscript, this.businessName);
        summary = sum.summary || undefined;
        if (!this.aiProvider) this.aiProvider = sum.provider;
        if (!this.aiModel) this.aiModel = sum.model;
      } catch {
        // Summary is best-effort; never fail call persistence when AI summary is unavailable
      }
    }

    const mode =
      this.channel === 'pstn_telephony'
        ? 'sip_inbound'
        : this.channel === 'browser_preview'
          ? 'browser_preview'
          : 'simulated_call';

    const saved = await this.store.saveCallRecordServer({
      tenantId: this.tenantId,
      agentId: this.agentId,
      agentName: this.agentName,
      phoneNumber: this.dialedNumber,
      callerNumber: this.callerNumber,
      mode,
      status: finalStatus,
      outcome,
      durationSeconds,
      transcript: fullTranscript,
      summary,
      recordingRef: this.recordingRef || undefined,
      consentRecorded: this.consentRecorded,
      toolsExecuted: this.toolsExecuted,
      aiProvider: this.aiProvider || undefined,
      aiModel: this.aiModel || undefined,
      callSessionId: this.sessionId,
      errorMessage: this.errorMessage || undefined,
    });

    // Fire tenant webhooks for call.completed (best-effort, SSRF-safe)
    try {
      const endpoints = await this.store.listTenantWebhooks(this.tenantId);
      const targets = endpoints.filter((w) => w.enabled && w.events.includes('call.completed'));
      if (targets.length > 0) {
        const body = {
          event: 'call.completed',
          tenantId: this.tenantId,
          data: {
            callId: saved.id,
            callSessionId: this.sessionId,
            agentId: this.agentId,
            agentName: this.agentName,
            callerNumber: this.callerNumber,
            dialedNumber: this.dialedNumber,
            durationSeconds,
            status: finalStatus,
            outcome,
            summary: summary || null,
            toolsExecuted: this.toolsExecuted,
          },
          sentAt: new Date().toISOString(),
        };
        await Promise.allSettled(targets.map((t) => this.webhookSender(t.url, 'call.completed', body)));
      }
    } catch {
      // never fail call cleanup
    }

    this.onEndCallback?.(this);
    return { callId: saved.id, persisted: saved.persisted, summary };
  }
}

export class CallSessionManager {
  private readonly sessions = new Map<string, ActiveCallSession>();
  private readonly store?: TenantStoreAdapter;
  private readonly aiManager?: AIProviderManager;
  private readonly webhookSender?: (url: string, event: string, payload: Record<string, unknown>) => Promise<{ ok: boolean }>;

  constructor(deps?: {
    store?: TenantStoreAdapter;
    aiManager?: AIProviderManager;
    webhookSender?: (url: string, event: string, payload: Record<string, unknown>) => Promise<{ ok: boolean }>;
  }) {
    this.store = deps?.store;
    this.aiManager = deps?.aiManager;
    this.webhookSender = deps?.webhookSender;
  }

  createSession(init: CallSessionInit): ActiveCallSession {
    const session = new ActiveCallSession(init, {
      store: this.store,
      aiManager: this.aiManager,
      webhookSender: this.webhookSender,
      onEnd: (ended) => {
        this.sessions.delete(ended.sessionId);
      },
    });
    this.sessions.set(session.sessionId, session);
    return session;
  }

  getSession(sessionId: string): ActiveCallSession | undefined {
    return this.sessions.get(sessionId);
  }

  listActive(tenantId?: string): Array<{
    sessionId: string;
    tenantId: string;
    agentId: string;
    channel: CallChannelType;
    callerNumber: string;
    dialedNumber: string;
    turnState: string;
    durationSec: number;
  }> {
    const out = [];
    for (const s of this.sessions.values()) {
      if (tenantId && s.tenantId !== tenantId) continue;
      out.push({
        sessionId: s.sessionId,
        tenantId: s.tenantId,
        agentId: s.agentId,
        channel: s.channel,
        callerNumber: s.callerNumber,
        dialedNumber: s.dialedNumber,
        turnState: s.turnState,
        durationSec: Math.round((Date.now() - s.startedAt) / 1000),
      });
    }
    return out;
  }

  getActiveCount(): number {
    return this.sessions.size;
  }

  async shutdownAll(): Promise<void> {
    const active = Array.from(this.sessions.values());
    await Promise.allSettled(active.map((s) => s.end('completed', 'server_shutdown')));
    this.sessions.clear();
  }
}

export const callSessionManager = new CallSessionManager();
