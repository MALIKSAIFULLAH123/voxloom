import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import { FieldValue } from 'firebase-admin/firestore';
import {
  INTEGRATION_DEFINITIONS,
  SUPER_ADMIN_EMAIL,
  getMaskedIntegrationsList,
  getResolvedIntegrationConfig,
  initializeVaultFromFirestore,
  persistVaultSnapshot,
  saveIntegrationConfig,
  testIntegrationConnection,
  validateIntegrationUrl,
  verifyFirebaseToken,
  verifySuperAdminToken,
  type IntegrationId,
} from './server/integrationsVault.ts';
import { getAdminDb, isValidFirestoreId, normalizeE164 } from './server/firebaseAdmin.ts';
import { globalKeyPool } from './server/ai/keyManager.ts';
import { aiProviderManager } from './server/ai/AIProviderManager.ts';
import { voiceEngine } from './server/voiceEngine.ts';
import { executeBusinessTool, TOOL_NAMES } from './server/toolExecutor.ts';
import { callSessionManager } from './server/callSessionManager.ts';
import { tenantStore } from './server/tenantStore.ts';
import { assertPublicUrl, BLOCKED_HOSTS, sendSafeWebhook } from './server/security/ssrf.ts';
import {
  getProviderWebhookSecret,
  getTelnyxApiKey,
  getTelephonyAdapter,
  resolveInboundCallRoute,
  signCallSessionToken,
} from './server/telephony/callRouter.ts';
import { TelnyxAdapter } from './server/telephony/providers/telnyxAdapter.ts';
import { attachTelephonyMediaGateway } from './server/telephony/mediaGateway.ts';

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));

function resolvePort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) return parsed;
    } else if (args[i].startsWith('--port=')) {
      const parsed = Number(args[i].slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) return parsed;
    }
  }
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort !== nginxPort) {
    return envPort;
  }
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT);
  if (Number.isInteger(defaultAppPort) && defaultAppPort > 0) {
    return defaultAppPort;
  }
  return 3000;
}

const PORT = resolvePort();
const isProduction = process.env.NODE_ENV === 'production';

function isAllowedEngineUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (BLOCKED_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return true;
  } catch {
    return false;
  }
}

function getEngineConfig() {
  const izwi = getResolvedIntegrationConfig('izwi');
  const openaiRt = getResolvedIntegrationConfig('openai_realtime');
  const hf = getResolvedIntegrationConfig('hf_s2s');
  const pipecat = getResolvedIntegrationConfig('pipecat');
  const telephony = getResolvedIntegrationConfig('telephony');
  const asterisk = getResolvedIntegrationConfig('asterisk');
  const whatsapp = getResolvedIntegrationConfig('whatsapp_calling');
  const payment = getResolvedIntegrationConfig('payment');
  return {
    izwiBaseUrl: (izwi.baseUrl || '').replace(/\/+$/, ''),
    izwiWsUrl: (izwi.wsUrl || '').replace(/\/+$/, ''),
    izwiApiKey: izwi.apiKey || '',
    openaiRealtimeConfigured: Boolean(openaiRt.apiKey),
    hfS2sUrl: (hf.baseUrl || '').replace(/\/+$/, ''),
    pipecatWsUrl: (pipecat.wsUrl || '').replace(/\/+$/, ''),
    telephonyProvider: telephony.provider && telephony.provider !== 'none' ? telephony.provider : 'simulator',
    telephonyWebhookSecret: telephony.webhookSecret || '',
    asteriskConfigured: Boolean(asterisk.baseUrl && asterisk.username),
    whatsappConfigured: Boolean(whatsapp.apiKey && whatsapp.username),
    paymentProvider: payment.provider || 'none',
  };
}

// ---- Optional Self-Hosted Izwi Adapter ----
class IzwiAdapter {
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(baseUrl: string, apiKey: string) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (this.apiKey) h['Authorization'] = `Bearer ${this.apiKey}`;
    return h;
  }

  async checkHealth() {
    if (!this.baseUrl || !isAllowedEngineUrl(this.baseUrl)) {
      return {
        provider: 'izwi' as const,
        reachable: false,
        configuredUrl: '',
        apiKeySet: Boolean(this.apiKey),
        status: 'not_configured' as const,
        message: 'IZWI_BASE_URL is not configured. Optional — Gemini is active as the primary AI engine.',
      };
    }
    const start = Date.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`${this.baseUrl}/v1/models`, {
        headers: this.headers(),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        return {
          provider: 'izwi' as const,
          reachable: false,
          configuredUrl: this.baseUrl,
          apiKeySet: Boolean(this.apiKey),
          status: 'offline' as const,
          latencyMs,
          message: `Izwi endpoint responded with HTTP ${res.status}.`,
        };
      }
      const data = (await res.json()) as { data?: unknown[] };
      return {
        provider: 'izwi' as const,
        reachable: true,
        configuredUrl: this.baseUrl,
        apiKeySet: Boolean(this.apiKey),
        status: 'connected' as const,
        modelsCount: Array.isArray(data?.data) ? data.data.length : 0,
        latencyMs,
        message: 'Connected to self-hosted Izwi OpenAI-compatible runtime.',
      };
    } catch {
      return {
        provider: 'izwi' as const,
        reachable: false,
        configuredUrl: this.baseUrl,
        apiKeySet: Boolean(this.apiKey),
        status: 'offline' as const,
        message: 'Self-hosted Izwi server is not reachable from this runtime.',
      };
    }
  }

  async listModels(): Promise<{ ok: boolean; models: Array<{ id: string; owned_by?: string }>; error?: string }> {
    if (!this.baseUrl || !isAllowedEngineUrl(this.baseUrl)) return { ok: false, models: [], error: 'IZWI_BASE_URL not configured' };
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(`${this.baseUrl}/v1/models`, {
        headers: this.headers(),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) return { ok: false, models: [], error: `HTTP ${res.status}` };
      const json = (await res.json()) as { data?: Array<{ id: string; owned_by?: string }> };
      return { ok: true, models: Array.isArray(json.data) ? json.data : [] };
    } catch {
      return { ok: false, models: [], error: 'Izwi engine unreachable' };
    }
  }

  async listVoices(): Promise<{ ok: boolean; voices: Array<{ id: string; name: string; language?: string; gender?: string }>; error?: string }> {
    if (!this.baseUrl || !isAllowedEngineUrl(this.baseUrl)) return { ok: false, voices: [], error: 'IZWI_BASE_URL not configured' };
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(`${this.baseUrl}/v1/audio/voices`, {
        headers: this.headers(),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) return { ok: false, voices: [], error: `HTTP ${res.status}` };
      const json = (await res.json()) as {
        voices?: Array<{ id: string; name?: string; language?: string; gender?: string }>;
        data?: Array<{ id: string; name?: string; language?: string; gender?: string }>;
      };
      const list = Array.isArray(json.voices) ? json.voices : Array.isArray(json.data) ? json.data : [];
      return {
        ok: true,
        voices: list.map((v) => ({
          id: String(v.id),
          name: String(v.name || v.id),
          language: v.language ? String(v.language) : undefined,
          gender: v.gender ? String(v.gender) : undefined,
        })),
      };
    } catch {
      return { ok: false, voices: [], error: 'Izwi engine unreachable' };
    }
  }

  async chatCompletion(payload: {
    model?: string;
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    temperature?: number;
  }): Promise<{ ok: boolean; reply?: string; model?: string; error?: string }> {
    if (!this.baseUrl || !isAllowedEngineUrl(this.baseUrl)) return { ok: false, error: 'Invalid IZWI_BASE_URL' };
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(`${this.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          model: payload.model || 'default',
          messages: payload.messages,
          temperature: payload.temperature ?? 0.4,
          stream: false,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) return { ok: false, error: `Izwi HTTP ${res.status}` };
      const data = (await res.json()) as { model?: string; choices?: Array<{ message?: { content?: string } }> };
      const reply = data.choices?.[0]?.message?.content;
      if (!reply) return { ok: false, error: 'Empty response from Izwi chat endpoint' };
      return { ok: true, reply, model: data.model };
    } catch {
      return { ok: false, error: 'Izwi engine unreachable' };
    }
  }

  async synthesizeSpeech(payload: { model?: string; voice?: string; input: string; speed?: number }): Promise<{ ok: boolean; audioBase64?: string; contentType?: string; error?: string }> {
    if (!this.baseUrl || !isAllowedEngineUrl(this.baseUrl)) return { ok: false, error: 'Invalid IZWI_BASE_URL' };
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(`${this.baseUrl}/v1/audio/speech`, {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          model: payload.model || 'kokoro-82m',
          voice: payload.voice || 'default',
          input: payload.input,
          speed: payload.speed ?? 1.0,
          response_format: 'wav',
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) return { ok: false, error: `Izwi TTS HTTP ${res.status}` };
      const buf = Buffer.from(await res.arrayBuffer());
      return {
        ok: true,
        audioBase64: buf.toString('base64'),
        contentType: res.headers.get('content-type') || 'audio/wav',
      };
    } catch {
      return { ok: false, error: 'Izwi TTS unreachable' };
    }
  }
}

// ---- Bounded In-Memory Rate Limiter with TTL Eviction ----
const rateBucket = new Map<string, { count: number; resetAt: number }>();
const rateCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateBucket.entries()) {
    if (now > entry.resetAt) rateBucket.delete(key);
  }
}, 60_000);
rateCleanupTimer.unref?.();

function rateLimit(maxPerMinute: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'local'}:${req.path}`;
    const now = Date.now();
    const entry = rateBucket.get(key);
    if (!entry || now > entry.resetAt) {
      if (rateBucket.size > 5000) {
        for (const [k, v] of rateBucket.entries()) {
          if (now > v.resetAt) rateBucket.delete(k);
        }
      }
      rateBucket.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    if (entry.count >= maxPerMinute) {
      res.status(429).json({ ok: false, error: 'Rate limit exceeded. Please try again in a minute.' });
      return;
    }
    entry.count += 1;
    next();
  };
}

// ---- Auth Helpers ----
interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

async function requireUser(req: Request, res: Response): Promise<AuthenticatedUser | null> {
  const auth = await verifyFirebaseToken(req.headers.authorization);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
    return null;
  }
  return { uid: auth.uid, email: auth.email, emailVerified: auth.emailVerified };
}

async function verifyTenantAccess(user: AuthenticatedUser, tenantId: string): Promise<boolean> {
  if (user.emailVerified && user.email === SUPER_ADMIN_EMAIL.toLowerCase()) return true;
  if (!tenantStore.isAvailable()) return true; // Allows auth-checked preview when Admin DB creds absent
  return tenantStore.isUserTenantMember(tenantId, user.uid);
}

async function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  const authResult = await verifySuperAdminToken(req.headers.authorization);
  if (!authResult.ok) {
    res.status(authResult.status).json({ ok: false, error: authResult.error });
    return;
  }
  next();
}

// ---- Validation Schemas ----
const chatRequestSchema = z.object({
  tenantId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
  agentId: z.string().max(128).regex(/^[a-zA-Z0-9_\-]+$/).optional(),
  agentName: z.string().min(1).max(100),
  systemPrompt: z.string().max(4000).default(''),
  model: z.string().max(120).optional(),
  provider: z.enum(['gemini', 'openrouter', 'izwi']).optional(),
  stream: z.boolean().optional(),
  enableTools: z.boolean().optional(),
  sourceCallId: z.string().max(128).optional(),
  messages: z.array(
    z.object({
      role: z.enum(['system', 'user', 'assistant']),
      content: z.string().min(1).max(4000),
    })
  ).min(1).max(40),
});

const speakRequestSchema = z.object({
  input: z.string().min(1).max(1200),
  voice: z.string().max(120).optional(),
  model: z.string().max(120).optional(),
  speed: z.number().min(0.5).max(2.0).optional(),
  provider: z.enum(['gemini', 'izwi']).optional(),
  mimeType: z.enum(['audio/wav', 'audio/l16', 'audio/mulaw', 'audio/alaw']).optional(),
  sampleRate: z.number().int().min(8000).max(24000).optional(),
});

const transcribeRequestSchema = z.object({
  audioBase64: z.string().min(16).max(6_000_000),
  mimeType: z.string().min(5).max(80).default('audio/wav'),
  languageHint: z.string().max(40).optional(),
  model: z.string().max(120).optional(),
});

const toolExecuteSchema = z.object({
  tenantId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
  agentId: z.string().max(128).regex(/^[a-zA-Z0-9_\-]+$/).optional(),
  sourceCallId: z.string().max(128).optional(),
  toolName: z.enum(TOOL_NAMES),
  arguments: z.record(z.string(), z.unknown()),
});

const simulateCallSchema = z.object({
  tenantId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
  agentId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
  callerNumber: z.string().min(4).max(32),
  dialedNumber: z.string().min(4).max(32),
});

const recordCallUsageSchema = z.object({
  tenantId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
  callId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
  durationSeconds: z.number().min(0).max(86400),
});

const syncPhoneIndexSchema = z.object({
  action: z.enum(['upsert', 'delete']),
  tenantId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
  numberId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
  number: z.string().min(4).max(32),
  provider: z.string().max(40).optional(),
  agentId: z.string().max(128).optional(),
  status: z.enum(['active', 'pending_carrier', 'disabled']).optional(),
});

const integrationIdEnum = z.enum([
  'gemini',
  'openrouter',
  'izwi',
  'openai_realtime',
  'hf_s2s',
  'pipecat',
  'telephony',
  'asterisk',
  'whatsapp_calling',
  'payment',
]);

const updateIntegrationSchema = z.object({
  enabled: z.boolean().optional(),
  provider: z.string().max(80).optional(),
  baseUrl: z.string().max(400).optional(),
  wsUrl: z.string().max(400).optional(),
  username: z.string().max(120).optional(),
  apiKey: z.string().max(600).optional(),
  password: z.string().max(600).optional(),
  webhookSecret: z.string().max(600).optional(),
  clearSecrets: z.array(z.enum(['apiKey', 'password', 'webhookSecret'])).max(3).optional(),
});

const createAiKeySchema = z.object({
  provider: z.enum(['gemini', 'openrouter']),
  label: z.string().min(1).max(64),
  apiKey: z.string().min(8).max(400),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(1000).optional(),
});

const updateAiKeySchema = z.object({
  label: z.string().min(1).max(64).optional(),
  apiKey: z.string().min(8).max(400).optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(1000).optional(),
});

const testWebhookSchema = z.object({
  tenantId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
  url: z.string().min(8).max(500),
  name: z.string().max(100).optional(),
  events: z.array(z.string().max(60)).max(10).optional(),
});

const dispatchWebhookSchema = z.object({
  tenantId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
  event: z.enum([
    'call.completed',
    'order.created',
    'reservation.created',
    'appointment.scheduled',
    'customer.created',
  ]),
  urls: z.array(z.string().min(8).max(500)).min(1).max(10),
  payload: z.record(z.string(), z.unknown()),
});

type RawBodyRequest = Request & { rawBody?: string };

async function startServer() {
  // Hydrate encrypted integrations + AI key pool from Firestore when Admin DB is available
  await initializeVaultFromFirestore();

  const app = express();
  app.set('trust proxy', 1);

  const captureRawBody = (req: RawBodyRequest, _res: Response, buf: Buffer) => {
    if (buf.length > 0) {
      req.rawBody = buf.toString('utf8');
    }
  };
  app.use(express.json({ limit: '8mb', verify: captureRawBody }));
  app.use(express.urlencoded({ extended: false, verify: captureRawBody }));

  // Basic security headers (preserve iframe preview)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // ---- Public Health ----
  app.get('/api/health', (_req, res) => {
    const cfg = getEngineConfig();
    const aiHealth = aiProviderManager.getHealthSnapshot();
    res.json({
      status: 'ok',
      service: 'voxloom-api',
      timestamp: new Date().toISOString(),
      ai: {
        activePrimaryProvider: aiHealth.activePrimaryProvider,
        activeTextModel: aiHealth.activeTextModel,
        liveAudioAvailable: aiHealth.capabilities.liveAudio,
        failoverActive: aiHealth.failoverActive,
      },
      engines: {
        geminiConfigured: aiHealth.providers[0].keySummary.total > 0,
        openRouterConfigured: aiHealth.providers[1].keySummary.total > 0,
        izwiConfigured: Boolean(cfg.izwiBaseUrl),
        openaiRealtimeConfigured: cfg.openaiRealtimeConfigured,
        hfS2sConfigured: Boolean(cfg.hfS2sUrl),
        pipecatConfigured: Boolean(cfg.pipecatWsUrl),
      },
      telephony: {
        activeProvider: cfg.telephonyProvider,
        asteriskConfigured: cfg.asteriskConfigured,
        whatsappConfigured: cfg.whatsappConfigured,
        activeCallSessions: callSessionManager.getActiveCount(),
      },
      billing: {
        paymentProvider: cfg.paymentProvider,
        livePaymentsEnabled: cfg.paymentProvider !== 'none',
      },
    });
  });

  app.get('/api/ai/health', rateLimit(60), (_req, res) => {
    const cfg = getEngineConfig();
    const snapshot = aiProviderManager.getHealthSnapshot();
    res.json({
      ok: true,
      ...snapshot,
      endpoints: {
        telephonyWebhookTemplate: '/api/telephony/webhooks/:provider',
        telephonyMediaWsTemplate: '/ws/telephony/:provider',
        recordingCallbackTemplate: '/api/telephony/recording/:provider',
        realtimeProxyWs: '/ws/realtime',
      },
      telephony: {
        activeProvider: cfg.telephonyProvider,
        activeCallSessions: callSessionManager.getActiveCount(),
        adapters: ['twilio', 'telnyx', 'plivo', 'generic'].map((id) => ({
          id,
          configured: Boolean(getProviderWebhookSecret(id as 'twilio' | 'telnyx' | 'plivo' | 'generic')),
        })),
      },
    });
  });

  // ---- Voice Engine Discovery ----
  app.get('/api/voice/health', rateLimit(60), async (_req, res) => {
    const cfg = getEngineConfig();
    const aiHealth = aiProviderManager.getHealthSnapshot();
    const izwi = new IzwiAdapter(cfg.izwiBaseUrl, cfg.izwiApiKey);
    const izwiStatus = await izwi.checkHealth();
    res.json({
      primary: izwiStatus,
      ai: aiHealth,
      alternatives: [
        {
          provider: 'gemini',
          name: 'Google Gemini (Primary Cloud AI)',
          repo: 'https://ai.google.dev/gemini-api/docs',
          license: 'Google AI API',
          status: aiHealth.providers[0].status,
          note: `Text: ${aiHealth.models.geminiText}, Live Audio: ${aiHealth.models.geminiLive}, STT: ${aiHealth.models.geminiStt}, TTS: ${aiHealth.models.geminiTts}.`,
        },
        {
          provider: 'openrouter',
          name: 'OpenRouter (Text Fallback Only)',
          repo: 'https://openrouter.ai/docs',
          license: 'Commercial API',
          status: aiHealth.providers[1].status,
          note: 'Secondary text-reasoning and tool-calling fallback only. Does NOT provide live audio, STT, or TTS.',
        },
        {
          provider: 'openai_realtime',
          name: 'OpenAI Realtime API (Optional)',
          repo: 'https://platform.openai.com/docs/guides/realtime',
          license: 'Commercial API',
          status: cfg.openaiRealtimeConfigured ? 'configured' : 'not_configured',
          note: 'Optional cloud SIP/WebSocket Realtime voice adapter.',
        },
        {
          provider: 'hf_s2s',
          name: 'Hugging Face Speech-to-Speech',
          repo: 'https://github.com/huggingface/speech-to-speech',
          license: 'Apache-2.0',
          status: cfg.hfS2sUrl ? 'configured' : 'not_configured',
          note: 'Optional self-hosted cascaded speech pipeline.',
        },
        {
          provider: 'pipecat',
          name: 'Pipecat',
          repo: 'https://github.com/pipecat-ai/pipecat',
          license: 'BSD-2-Clause',
          status: cfg.pipecatWsUrl ? 'configured' : 'not_configured',
          note: 'Optional custom call workflow & WebRTC/SIP orchestration layer.',
        },
      ],
      mediaStreamPath: '/ws/telephony/:provider',
      realtimeWsPath: '/ws/realtime',
    });
  });

  app.get('/api/voice/models', rateLimit(30), async (_req, res) => {
    const cfg = getEngineConfig();
    if (cfg.izwiBaseUrl) {
      const izwi = new IzwiAdapter(cfg.izwiBaseUrl, cfg.izwiApiKey);
      const result = await izwi.listModels();
      if (result.ok) {
        res.json(result);
        return;
      }
    }
    const aiHealth = aiProviderManager.getHealthSnapshot();
    const models = [
      { id: aiHealth.models.geminiText, owned_by: 'google-gemini' },
      { id: aiHealth.models.geminiLive, owned_by: 'google-gemini-live' },
      { id: aiHealth.models.geminiStt, owned_by: 'google-gemini-stt' },
      { id: aiHealth.models.geminiTts, owned_by: 'google-gemini-tts' },
      { id: aiHealth.models.openRouterText, owned_by: 'openrouter-text-fallback' },
    ];
    res.json({ ok: aiHealth.capabilities.textChat, models });
  });

  app.get('/api/voice/voices', rateLimit(30), async (_req, res) => {
    const cfg = getEngineConfig();
    if (cfg.izwiBaseUrl) {
      const izwi = new IzwiAdapter(cfg.izwiBaseUrl, cfg.izwiApiKey);
      const result = await izwi.listVoices();
      if (result.ok) {
        res.json(result);
        return;
      }
    }
    const aiHealth = aiProviderManager.getHealthSnapshot();
    if (aiHealth.capabilities.liveAudio || aiHealth.capabilities.tts) {
      res.json({
        ok: true,
        voices: [
          { id: 'Kore', name: 'Kore (Gemini Prebuilt)', gender: 'female' },
          { id: 'Puck', name: 'Puck (Gemini Prebuilt)', gender: 'male' },
          { id: 'Charon', name: 'Charon (Gemini Prebuilt)', gender: 'male' },
          { id: 'Fenrir', name: 'Fenrir (Gemini Prebuilt)', gender: 'male' },
          { id: 'Zephyr', name: 'Zephyr (Gemini Prebuilt)', gender: 'female' },
          { id: 'Aoede', name: 'Aoede (Gemini Prebuilt)', gender: 'female' },
        ],
      });
      return;
    }
    res.json({ ok: false, voices: [], error: 'No voice synthesis engine configured.' });
  });

  // ---- Authenticated AI Voice Endpoints ----
  app.post('/api/voice/chat', rateLimit(40), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid chat request payload', issues: parsed.error.issues });
      return;
    }
    if (!(await verifyTenantAccess(user, parsed.data.tenantId))) {
      res.status(403).json({ ok: false, error: 'Access denied for this tenant workspace.' });
      return;
    }

    // Optional explicit Izwi runtime routing
    if (parsed.data.provider === 'izwi') {
      const cfg = getEngineConfig();
      const izwi = new IzwiAdapter(cfg.izwiBaseUrl, cfg.izwiApiKey);
      const messages = [
        ...(parsed.data.systemPrompt ? [{ role: 'system' as const, content: parsed.data.systemPrompt }] : []),
        ...parsed.data.messages,
      ];
      const result = await izwi.chatCompletion({ model: parsed.data.model, messages });
      if (!result.ok) {
        res.status(503).json({ ok: false, engineOffline: true, error: result.error || 'Izwi unreachable.' });
        return;
      }
      res.json({ ...result, provider: 'izwi' });
      return;
    }

    if (parsed.data.stream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      try {
        const out = await voiceEngine.runStreamingTurn(
          {
            tenantId: parsed.data.tenantId,
            agentId: parsed.data.agentId,
            agentName: parsed.data.agentName,
            systemPrompt: parsed.data.systemPrompt,
            model: parsed.data.model,
            preferredProvider: parsed.data.provider,
            messages: parsed.data.messages,
            sourceCallId: parsed.data.sourceCallId,
            actorUid: user.uid,
            enableTools: parsed.data.enableTools,
          },
          (chunk) => {
            res.write(`data: ${JSON.stringify(chunk)}\n\n`);
          }
        );
        res.write(`data: ${JSON.stringify({ type: 'final', ...out })}\n\n`);
      } catch (err) {
        res.write(
          `data: ${JSON.stringify({
            type: 'error',
            error: err instanceof Error ? err.message : 'AI streaming turn failed.',
          })}\n\n`
        );
      }
      res.end();
      return;
    }

    try {
      const result = await voiceEngine.runTurn({
        tenantId: parsed.data.tenantId,
        agentId: parsed.data.agentId,
        agentName: parsed.data.agentName,
        systemPrompt: parsed.data.systemPrompt,
        model: parsed.data.model,
        preferredProvider: parsed.data.provider,
        messages: parsed.data.messages,
        sourceCallId: parsed.data.sourceCallId,
        actorUid: user.uid,
        enableTools: parsed.data.enableTools,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(503).json({
        ok: false,
        engineOffline: true,
        error: err instanceof Error ? err.message : 'AI provider unavailable.',
      });
    }
  });

  app.post('/api/voice/speak', rateLimit(30), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const parsed = speakRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid speech synthesis payload.' });
      return;
    }

    if (parsed.data.provider === 'izwi') {
      const cfg = getEngineConfig();
      const izwi = new IzwiAdapter(cfg.izwiBaseUrl, cfg.izwiApiKey);
      const result = await izwi.synthesizeSpeech(parsed.data);
      if (!result.ok) {
        res.status(503).json({ ok: false, engineOffline: true, error: result.error });
        return;
      }
      res.json({ ...result, provider: 'izwi' });
      return;
    }

    try {
      const synth = await aiProviderManager.synthesize({
        text: parsed.data.input,
        voice: parsed.data.voice,
        model: parsed.data.model,
        speed: parsed.data.speed,
        outputMimeType: parsed.data.mimeType,
        sampleRate: parsed.data.sampleRate,
      });
      res.json({
        ok: true,
        provider: synth.provider,
        model: synth.model,
        audioBase64: synth.audioBuffer.toString('base64'),
        contentType: synth.contentType,
        sampleRate: synth.sampleRate,
        latencyMs: synth.latencyMs,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        engineOffline: true,
        error: err instanceof Error ? err.message : 'Speech synthesis unavailable.',
      });
    }
  });

  app.post('/api/voice/transcribe', rateLimit(30), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const parsed = transcribeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid transcription payload.' });
      return;
    }
    try {
      const audioBuffer = Buffer.from(parsed.data.audioBase64, 'base64');
      const result = await aiProviderManager.transcribe({
        audioBuffer,
        mimeType: parsed.data.mimeType,
        languageHint: parsed.data.languageHint,
        model: parsed.data.model,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(503).json({
        ok: false,
        engineOffline: true,
        error: err instanceof Error ? err.message : 'Speech transcription unavailable.',
      });
    }
  });

  // ---- Real Authenticated Business Tool Execution ----
  app.post('/api/tools/execute', rateLimit(60), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const parsed = toolExecuteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid tool request.', issues: parsed.error.issues });
      return;
    }
    if (!(await verifyTenantAccess(user, parsed.data.tenantId))) {
      res.status(403).json({ ok: false, error: 'Access denied for this tenant workspace.' });
      return;
    }
    const result = await executeBusinessTool(parsed.data.toolName, parsed.data.arguments, {
      tenantId: parsed.data.tenantId,
      agentId: parsed.data.agentId,
      sourceCallId: parsed.data.sourceCallId,
      actorUid: user.uid,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  // ---- Tenant Usage & DID Index Sync (Locked Server-Side) ----
  app.post('/api/tenant/record-call', rateLimit(60), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const parsed = recordCallUsageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid usage payload.' });
      return;
    }
    if (!(await verifyTenantAccess(user, parsed.data.tenantId))) {
      res.status(403).json({ ok: false, error: 'Access denied for this tenant workspace.' });
      return;
    }
    const db = getAdminDb();
    if (!db || !isValidFirestoreId(parsed.data.tenantId)) {
      res.json({ ok: false, persisted: false, message: 'Admin Firestore unavailable in this environment.' });
      return;
    }
    try {
      const minutesDelta = Math.max(0.1, Number((parsed.data.durationSeconds / 60).toFixed(2)));
      await db.doc(`tenants/${parsed.data.tenantId}`).update({
        minutesUsed: FieldValue.increment(minutesDelta),
        callsCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      });
      res.json({ ok: true, persisted: true, minutesDelta });
    } catch {
      res.status(503).json({ ok: false, persisted: false, error: 'Failed to update tenant usage counters.' });
    }
  });

  app.post('/api/tenant/sync-phone-index', rateLimit(40), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const parsed = syncPhoneIndexSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid phone index payload.' });
      return;
    }
    if (!(await verifyTenantAccess(user, parsed.data.tenantId))) {
      res.status(403).json({ ok: false, error: 'Access denied for this tenant workspace.' });
      return;
    }
    const normalized = normalizeE164(parsed.data.number);
    if (!normalized) {
      res.status(400).json({ ok: false, error: 'Phone number cannot be normalized to E.164 format.' });
      return;
    }
    if (parsed.data.action === 'delete') {
      const ok = await tenantStore.deletePhoneNumberIndexServer(normalized);
      res.json({ ok, normalizedNumber: normalized });
      return;
    }
    const existing = await tenantStore.resolveDidRoute(normalized);
    if (existing && existing.tenantId !== parsed.data.tenantId) {
      res.status(409).json({ ok: false, error: 'This phone number is already assigned to another workspace.' });
      return;
    }
    const ok = await tenantStore.syncPhoneNumberIndexServer({
      normalizedNumber: normalized,
      rawNumber: parsed.data.number,
      tenantId: parsed.data.tenantId,
      agentId: parsed.data.agentId || '',
      provider: parsed.data.provider || 'sip_trunk',
      status: parsed.data.status || 'pending_carrier',
      phoneNumberId: parsed.data.numberId,
    });
    res.json({ ok, normalizedNumber: normalized });
  });

  // ---- Cloud Telephony Provider Abstraction ----
  app.get('/api/telephony/providers', (_req, res) => {
    const cfg = getEngineConfig();
    res.json({
      active: cfg.telephonyProvider,
      providers: [
        {
          id: 'twilio',
          name: 'Twilio Media Streams',
          status: getProviderWebhookSecret('twilio') ? 'configured' : 'requires_credentials',
          requiresCredentials: true,
          description: 'Cloud DID + TwiML <Connect><Stream> bidirectional 8kHz mu-law audio with HMAC-SHA1 webhook verification.',
        },
        {
          id: 'telnyx',
          name: 'Telnyx Call Control v2',
          status: getProviderWebhookSecret('telnyx') ? 'configured' : 'requires_credentials',
          requiresCredentials: true,
          description: 'Cloud DID + Ed25519 signature-verified webhooks and bidirectional RTP/WebSocket media streams.',
        },
        {
          id: 'plivo',
          name: 'Plivo Audio Streams',
          status: getProviderWebhookSecret('plivo') ? 'configured' : 'requires_credentials',
          requiresCredentials: true,
          description: 'Cloud DID + X-Plivo-Signature-V3 HMAC-SHA256 webhooks and bidirectional Stream XML.',
        },
        {
          id: 'generic',
          name: 'Generic SIP / WebSocket Bridge',
          status: getProviderWebhookSecret('generic') ? 'configured' : 'requires_credentials',
          requiresCredentials: true,
          description: 'Provider-independent HMAC-SHA256 JSON/binary WebSocket bridge (compatible with carrier gateways or optional Asterisk).',
        },
        {
          id: 'simulator',
          name: 'Incoming Call Simulator',
          status: 'available',
          requiresCredentials: false,
          description: 'Test routing, agent prompt, tool execution, and call logs without carrier billing.',
        },
        {
          id: 'whatsapp',
          name: 'WhatsApp Business Calling',
          status: cfg.whatsappConfigured ? 'configured' : 'requires_credentials',
          requiresCredentials: true,
          description: 'Subject to official Meta WhatsApp Business Calling API eligibility and credentials.',
        },
      ],
    });
  });

  app.post('/api/telephony/simulate-call', rateLimit(30), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const parsed = simulateCallSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid simulation payload.' });
      return;
    }
    if (!(await verifyTenantAccess(user, parsed.data.tenantId))) {
      res.status(403).json({ ok: false, error: 'Access denied for this tenant workspace.' });
      return;
    }
    const [tenant, agent] = await Promise.all([
      tenantStore.getTenantConfig(parsed.data.tenantId),
      tenantStore.getAgentConfig(parsed.data.tenantId, parsed.data.agentId),
    ]);
    const session = callSessionManager.createSession({
      tenantId: parsed.data.tenantId,
      businessName: tenant?.businessName || 'Voxloom Workspace',
      agentId: parsed.data.agentId,
      agentName: agent?.name || 'AI Receptionist',
      channel: 'simulated_call',
      providerName: 'simulator',
      callerNumber: parsed.data.callerNumber,
      dialedNumber: parsed.data.dialedNumber,
      consentRecorded: true,
    });
    res.json({
      ok: true,
      sessionId: session.sessionId,
      tenantId: parsed.data.tenantId,
      agentId: parsed.data.agentId,
      callerNumber: parsed.data.callerNumber,
      dialedNumber: parsed.data.dialedNumber,
      mode: 'simulated_call',
      status: 'active',
      note: 'Isolated simulated session created. No PSTN carrier was billed or contacted.',
    });
  });

  // Real cloud telephony inbound call webhooks (Twilio, Telnyx, Plivo, Generic)
  app.post('/api/telephony/webhooks/:provider', rateLimit(120), async (req: RawBodyRequest, res) => {
    const providerParam = String(req.params.provider || '').toLowerCase();
    const adapter = getTelephonyAdapter(providerParam);
    if (!adapter) {
      res.status(404).json({ ok: false, error: `Unknown telephony provider '${providerParam}'.` });
      return;
    }

    const secret = getProviderWebhookSecret(adapter.id);
    if (!secret) {
      res.status(501).json({
        ok: false,
        error: `Telephony webhook for '${adapter.id}' requires credentials to be configured via environment variables or Super Admin → Integrations.`,
      });
      return;
    }

    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost').split(',')[0].trim();
    const fullUrl = `${proto}://${host}${req.originalUrl}`;

    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const validSig = adapter.verifyWebhookSignature(
      {
        headers: req.headers,
        rawBody: req.rawBody || JSON.stringify(bodyObj),
        body: bodyObj,
        url: fullUrl,
        method: req.method,
      },
      secret
    );

    if (!validSig) {
      res.status(401).json({ ok: false, error: 'Invalid telephony webhook signature.' });
      return;
    }

    const incoming = adapter.parseIncomingCallWebhook(bodyObj);
    if (!incoming) {
      res.status(400).json({ ok: false, error: 'Webhook payload did not contain valid call routing fields.' });
      return;
    }

    // Telnyx Call Control v2 sends multiple lifecycle events to the same webhook URL.
    // Acknowledge non-initiation events immediately without attempting to re-answer the call.
    if (adapter.id === 'telnyx' && incoming.rawEvent !== 'call.initiated') {
      res.status(200).json({ ok: true, provider: 'telnyx', acknowledgedEvent: incoming.rawEvent });
      return;
    }

    const resolved = await resolveInboundCallRoute(incoming.dialedNumber);
    if (!resolved.ok) {
      const reject = adapter.buildRejectResponse(resolved.reason);
      res.status(reject.statusCode).type(reject.contentType).send(reject.body);
      return;
    }

    const tenant = await tenantStore.getTenantConfig(resolved.route.tenantId);
    const consentRecorded = Boolean(tenant?.recordingConsentEnabled);
    const sessionToken = signCallSessionToken({
      tenantId: resolved.route.tenantId,
      agentId: resolved.route.agentId,
      provider: adapter.id,
      providerCallId: incoming.providerCallId,
      callerNumber: incoming.callerNumber,
      dialedNumber: incoming.dialedNumber,
      consentRecorded,
    });

    const wsProto = proto === 'https' ? 'wss' : 'ws';
    const streamWsUrl = `${wsProto}://${host}/ws/telephony/${adapter.id}`;
    const recordingCallbackUrl = `${proto}://${host}/api/telephony/recording/${adapter.id}`;

    if (adapter instanceof TelnyxAdapter) {
      const telnyxApiKey = getTelnyxApiKey();
      if (!telnyxApiKey) {
        res.status(501).json({
          ok: false,
          provider: 'telnyx',
          error: 'TELNYX_API_KEY is required to answer inbound Telnyx calls via Call Control v2 REST API.',
        });
        return;
      }
      const restAnswer = await adapter.answerCallViaRest({
        callControlId: incoming.providerCallId,
        apiKey: telnyxApiKey,
        streamWsUrl,
        sessionToken,
        tenantId: resolved.route.tenantId,
        agentId: resolved.route.agentId,
        callerNumber: incoming.callerNumber,
        dialedNumber: incoming.dialedNumber,
        recordingConsentEnabled: consentRecorded,
      });
      res.status(restAnswer.ok ? 200 : 502).json({
        ok: restAnswer.ok,
        provider: 'telnyx',
        action: 'answer',
        status: restAnswer.status,
        error: restAnswer.error,
      });
      return;
    }

    const answer = adapter.buildAnswerResponse({
      streamWsUrl,
      sessionToken,
      tenantId: resolved.route.tenantId,
      agentId: resolved.route.agentId,
      callerNumber: incoming.callerNumber,
      dialedNumber: incoming.dialedNumber,
      recordingConsentEnabled: consentRecorded,
      recordingCallbackUrl,
    });

    res.status(answer.statusCode).type(answer.contentType).send(answer.body);
  });

  app.post('/api/telephony/recording/:provider', rateLimit(60), (req: RawBodyRequest, res) => {
    const adapter = getTelephonyAdapter(String(req.params.provider || '').toLowerCase());
    if (!adapter) {
      res.status(404).json({ ok: false, error: 'Unknown provider.' });
      return;
    }
    const secret = getProviderWebhookSecret(adapter.id);
    if (!secret) {
      res.status(501).json({ ok: false, error: 'Recording callback requires provider credentials.' });
      return;
    }
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost').split(',')[0].trim();
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const validSig = adapter.verifyWebhookSignature(
      {
        headers: req.headers,
        rawBody: req.rawBody || JSON.stringify(bodyObj),
        body: bodyObj,
        url: `${proto}://${host}${req.originalUrl}`,
        method: req.method,
      },
      secret
    );
    if (!validSig) {
      res.status(401).json({ ok: false, error: 'Invalid recording callback signature.' });
      return;
    }
    res.json({ ok: true, receivedAt: new Date().toISOString(), provider: adapter.id });
  });

  // ---- Super Admin: Integrations Vault ----
  app.get('/api/admin/integrations', rateLimit(60), requireSuperAdmin, (_req, res) => {
    const result = getMaskedIntegrationsList();
    res.json({ ok: true, ...result });
  });

  app.put('/api/admin/integrations/:id', rateLimit(40), requireSuperAdmin, (req, res) => {
    const parsedId = integrationIdEnum.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ ok: false, error: 'Unknown integration identifier.' });
      return;
    }
    const parsedBody = updateIntegrationSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ ok: false, error: 'Invalid integration payload.', issues: parsedBody.error.issues });
      return;
    }
    const def = INTEGRATION_DEFINITIONS.find((d) => d.id === parsedId.data);
    if (!def) {
      res.status(404).json({ ok: false, error: 'Integration definition not found.' });
      return;
    }
    const body = parsedBody.data;
    if (body.baseUrl && !validateIntegrationUrl(body.baseUrl, 'http')) {
      res.status(400).json({ ok: false, error: 'Base URL must use http:// or https:// and cannot target metadata hosts.' });
      return;
    }
    if (body.wsUrl && !validateIntegrationUrl(body.wsUrl, 'ws')) {
      res.status(400).json({ ok: false, error: 'WebSocket URL must use ws:// or wss:// and cannot target metadata hosts.' });
      return;
    }
    const updated = saveIntegrationConfig(parsedId.data as IntegrationId, body);
    res.json({ ok: true, integration: updated });
  });

  app.post('/api/admin/integrations/:id/test', rateLimit(20), requireSuperAdmin, async (req, res) => {
    const parsedId = integrationIdEnum.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ ok: false, error: 'Unknown integration identifier.' });
      return;
    }
    const tested = await testIntegrationConnection(parsedId.data as IntegrationId);
    res.json({ ok: true, integration: tested });
  });

  // ---- Super Admin: Multi-Key Failover Pool (Gemini & OpenRouter) ----
  app.get('/api/admin/ai-keys', rateLimit(60), requireSuperAdmin, (_req, res) => {
    res.json({
      ok: true,
      keys: globalKeyPool.listMasked(),
      health: aiProviderManager.getHealthSnapshot(),
    });
  });

  app.post('/api/admin/ai-keys', rateLimit(30), requireSuperAdmin, async (req, res) => {
    const parsed = createAiKeySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid AI key payload.', issues: parsed.error.issues });
      return;
    }
    globalKeyPool.upsertKey({
      provider: parsed.data.provider,
      label: parsed.data.label,
      apiKey: parsed.data.apiKey,
      source: 'vault',
      enabled: parsed.data.enabled ?? true,
      priority: parsed.data.priority ?? 100,
    });
    const persisted = await persistVaultSnapshot();
    res.status(201).json({
      ok: true,
      persisted,
      keys: globalKeyPool.listMasked(),
      health: aiProviderManager.getHealthSnapshot(),
    });
  });

  app.put('/api/admin/ai-keys/:id', rateLimit(30), requireSuperAdmin, async (req, res) => {
    const keyId = String(req.params.id || '').trim();
    const parsed = updateAiKeySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid AI key update payload.', issues: parsed.error.issues });
      return;
    }
    const updated = globalKeyPool.updateKeyMeta(keyId, parsed.data);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'API key entry not found.' });
      return;
    }
    const persisted = await persistVaultSnapshot();
    res.json({
      ok: true,
      persisted,
      keys: globalKeyPool.listMasked(),
      health: aiProviderManager.getHealthSnapshot(),
    });
  });

  app.delete('/api/admin/ai-keys/:id', rateLimit(30), requireSuperAdmin, async (req, res) => {
    const keyId = String(req.params.id || '').trim();
    const existing = globalKeyPool.getRawKey(keyId);
    if (!existing) {
      res.status(404).json({ ok: false, error: 'API key entry not found.' });
      return;
    }
    if (existing.source === 'env') {
      res.status(400).json({ ok: false, error: 'Environment-managed keys cannot be deleted here. Disable it or remove the environment variable.' });
      return;
    }
    globalKeyPool.removeKey(keyId);
    const persisted = await persistVaultSnapshot();
    res.json({
      ok: true,
      persisted,
      keys: globalKeyPool.listMasked(),
      health: aiProviderManager.getHealthSnapshot(),
    });
  });

  app.post('/api/admin/ai-keys/:id/test', rateLimit(20), requireSuperAdmin, async (req, res) => {
    const keyId = String(req.params.id || '').trim();
    const result = await aiProviderManager.testStoredKey(keyId);
    res.json({
      ok: result.ok,
      result,
      keys: globalKeyPool.listMasked(),
      health: aiProviderManager.getHealthSnapshot(),
    });
  });

  // ---- Authenticated Outbound Webhooks (SSRF-Hardened) ----
  app.post('/api/tenant/test-webhook', rateLimit(20), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const parsed = testWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid webhook test payload.' });
      return;
    }
    if (!(await verifyTenantAccess(user, parsed.data.tenantId))) {
      res.status(403).json({ ok: false, error: 'Access denied for this tenant workspace.' });
      return;
    }
    const result = await sendSafeWebhook(parsed.data.url, 'webhook.test', {
      event: 'webhook.test',
      tenantId: parsed.data.tenantId,
      endpointName: parsed.data.name || 'Webhook Test',
      subscribedEvents: parsed.data.events || [],
      sentAt: new Date().toISOString(),
    });
    res.json(result);
  });

  app.post('/api/tenant/dispatch-webhook', rateLimit(30), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const parsed = dispatchWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid dispatch payload.' });
      return;
    }
    if (!(await verifyTenantAccess(user, parsed.data.tenantId))) {
      res.status(403).json({ ok: false, error: 'Access denied for this tenant workspace.' });
      return;
    }
    const body = {
      event: parsed.data.event,
      tenantId: parsed.data.tenantId,
      data: parsed.data.payload,
      sentAt: new Date().toISOString(),
    };
    const results = await Promise.all(parsed.data.urls.map((u) => sendSafeWebhook(u, parsed.data.event, body)));
    const delivered = results.filter((r) => r.ok).length;
    res.json({ ok: delivered > 0, delivered, total: results.length, results });
  });

  // ---- HTTP + Authenticated WebSocket Servers ----
  const server = http.createServer(app);

  // 1) Provider-independent Cloud Telephony Media Gateway: WS /ws/telephony/:provider
  const telephonyWss = attachTelephonyMediaGateway(server);

  // 2) Authenticated Optional Izwi Realtime Proxy: WS /ws/realtime
  const realtimeWss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });

  server.on('upgrade', (request, socket, head) => {
    let parsed: URL;
    try {
      parsed = new URL(request.url || '', 'http://localhost');
    } catch {
      return;
    }
    if (parsed.pathname !== '/ws/realtime') return;

    const token = parsed.searchParams.get('token') || '';
    void verifyFirebaseToken(`Bearer ${token}`).then((auth) => {
      if (!auth.ok) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      realtimeWss.handleUpgrade(request, socket, head, (ws) => {
        realtimeWss.emit('connection', ws, request);
      });
    });
  });

  realtimeWss.on('connection', async (clientWs) => {
    const cfg = getEngineConfig();
    const rawWs = cfg.izwiWsUrl || (cfg.izwiBaseUrl ? `${cfg.izwiBaseUrl.replace(/^http/i, 'ws')}/v1/realtime` : '');
    if (!rawWs) {
      clientWs.send(JSON.stringify({ type: 'engine_error', message: 'Izwi voice engine URL is not configured.' }));
      clientWs.close();
      return;
    }

    const ssrfCheck = await assertPublicUrl(rawWs, ['ws:', 'wss:']);
    if (!ssrfCheck.ok) {
      clientWs.send(JSON.stringify({ type: 'engine_error', message: `Izwi WebSocket blocked: ${ssrfCheck.error}` }));
      clientWs.close();
      return;
    }

    const headers: Record<string, string> = {};
    if (cfg.izwiApiKey) headers['Authorization'] = `Bearer ${cfg.izwiApiKey}`;

    const upstreamWs = new WebSocket(ssrfCheck.url.toString(), { headers, handshakeTimeout: 5000 });
    let closed = false;

    const connectTimeout = setTimeout(() => {
      if (!closed && upstreamWs.readyState === WebSocket.CONNECTING) {
        upstreamWs.terminate();
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({ type: 'engine_offline', message: 'Izwi Realtime handshake timed out.' }));
          clientWs.close();
        }
      }
    }, 6000);

    upstreamWs.on('open', () => {
      clearTimeout(connectTimeout);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'proxy_connected', upstream: 'izwi_realtime' }));
      }
    });

    upstreamWs.on('message', (data) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(data);
      }
    });

    upstreamWs.on('close', () => {
      clearTimeout(connectTimeout);
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.close();
      }
      closed = true;
    });

    upstreamWs.on('error', () => {
      clearTimeout(connectTimeout);
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'engine_offline', message: 'Unable to reach Izwi Realtime WebSocket.' }));
        clientWs.close();
      }
      closed = true;
    });

    clientWs.on('message', (msg) => {
      if (upstreamWs.readyState === WebSocket.OPEN) {
        upstreamWs.send(msg);
      }
    });

    clientWs.on('close', () => {
      closed = true;
      clearTimeout(connectTimeout);
      if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) {
        upstreamWs.close();
      }
    });
  });

  realtimeWss.on('error', (err) => {
    console.error('WebSocket proxy error:', err.message);
  });

  // ---- Static / Vite Middleware ----
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const candidateDist = path.resolve(APP_ROOT, 'dist');
    const distPath = fs.existsSync(candidateDist) ? candidateDist : path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ ok: false, error: 'API route not found.' });
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      console.warn(`Static dist directory not found at ${distPath}`);
    }
  }

  server.on('error', (err) => {
    console.error(`Server failed to bind on port ${PORT}:`, err.message);
    process.exit(1);
  });

  const gracefulShutdown = async (signal: string) => {
    console.log(`Received ${signal}; closing active sessions and server...`);
    clearInterval(rateCleanupTimer);
    await callSessionManager.shutdownAll();
    telephonyWss.close();
    realtimeWss.close();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => void gracefulShutdown('SIGINT'));

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Voxloom server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
