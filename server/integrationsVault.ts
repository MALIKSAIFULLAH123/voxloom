import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { WebSocket } from 'ws';
import { getAdminAuth } from './firebaseAdmin.ts';
import { globalKeyPool, type ManagedAIProviderId } from './ai/keyManager.ts';
import { tenantStore } from './tenantStore.ts';

export const SUPER_ADMIN_EMAIL = 'malikforbusines@gmail.com';

export async function verifySuperAdminToken(authHeader?: string): Promise<{ ok: true; uid: string; email: string } | { ok: false; status: number; error: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Missing Authorization Bearer token.' };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Empty authentication token.' };
  }
  const adminAuth = getAdminAuth();
  if (!adminAuth) {
    return { ok: false, status: 500, error: 'Server token verification is not configured (missing projectId).' };
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email || '').toLowerCase();
    if (!decoded.email_verified || email !== SUPER_ADMIN_EMAIL.toLowerCase()) {
      return { ok: false, status: 403, error: 'Super Admin access with a verified email is required.' };
    }
    return { ok: true, uid: decoded.uid, email };
  } catch {
    return { ok: false, status: 401, error: 'Invalid or expired authentication token.' };
  }
}

export async function verifyFirebaseToken(authHeader?: string): Promise<{ ok: true; uid: string; email: string; emailVerified: boolean } | { ok: false; status: number; error: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Missing Authorization Bearer token.' };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Empty authentication token.' };
  }
  const adminAuth = getAdminAuth();
  if (!adminAuth) {
    return { ok: false, status: 500, error: 'Server token verification is not configured.' };
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return {
      ok: true,
      uid: decoded.uid,
      email: (decoded.email || '').toLowerCase(),
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch {
    return { ok: false, status: 401, error: 'Invalid or expired authentication token.' };
  }
}

// ---- Provider-Independent Integration Registry ----
export type IntegrationId = 'gemini' | 'openrouter' | 'izwi' | 'openai_realtime' | 'hf_s2s' | 'pipecat' | 'telephony' | 'asterisk' | 'whatsapp_calling' | 'payment';
export type ConnectionStatus = 'connected' | 'disconnected' | 'not_configured';
export type IntegrationFieldKey = 'provider' | 'baseUrl' | 'wsUrl' | 'apiKey' | 'username' | 'password' | 'webhookSecret';

export interface IntegrationFieldDefinition {
  key: IntegrationFieldKey;
  label: string;
  envVar?: string;
  secret: boolean;
  placeholder: string;
  options?: Array<{ value: string; label: string }>;
}

export interface IntegrationDefinition {
  id: IntegrationId;
  name: string;
  category: 'Voice Engine' | 'Orchestration' | 'Telephony' | 'Billing';
  description: string;
  fields: IntegrationFieldDefinition[];
  docsRef?: string;
}

export const INTEGRATION_DEFINITIONS: IntegrationDefinition[] = [
  {
    id: 'gemini',
    name: 'Google Gemini (Primary AI Engine)',
    category: 'Voice Engine',
    description: 'Primary AI brain providing Gemini Live bidirectional audio, STT, TTS, tool calling, and post-call summaries. Supports multiple keys via the AI Key Pool.',
    docsRef: 'https://ai.google.dev/gemini-api/docs',
    fields: [
      { key: 'apiKey', label: 'Primary API Key', envVar: 'GEMINI_API_KEY', secret: true, placeholder: 'Optional override (prefer multi-key pool above)' },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter (Secondary Text LLM)',
    category: 'Voice Engine',
    description: 'Secondary text-reasoning and tool-calling fallback when Gemini is unavailable. Does NOT provide native live audio, STT, or TTS.',
    docsRef: 'https://openrouter.ai/docs',
    fields: [
      { key: 'baseUrl', label: 'Base URL', secret: false, placeholder: 'https://openrouter.ai/api/v1' },
      { key: 'apiKey', label: 'Primary API Key', envVar: 'OPENROUTER_API_KEY', secret: true, placeholder: 'sk-or-...' },
    ],
  },
  {
    id: 'izwi',
    name: 'Izwi Voice Engine',
    category: 'Voice Engine',
    description: 'Primary self-hosted Rust voice runtime providing STT, LLM, TTS, /v1/realtime, and carrier media streams.',
    docsRef: 'https://github.com/izwi-ai/izwi',
    fields: [
      { key: 'baseUrl', label: 'Base URL', envVar: 'IZWI_BASE_URL', secret: false, placeholder: 'https://voice.yourdomain.com' },
      { key: 'wsUrl', label: 'WebSocket URL', secret: false, placeholder: 'wss://voice.yourdomain.com/v1/realtime' },
      { key: 'apiKey', label: 'API Key', envVar: 'IZWI_API_KEY', secret: true, placeholder: 'Optional bearer token (IZWI_API_KEY)' },
    ],
  },
  {
    id: 'openai_realtime',
    name: 'OpenAI Realtime API (Optional)',
    category: 'Voice Engine',
    description: 'Optional cloud SIP/WebSocket Realtime voice adapter. Remains Not Configured until you supply your own OpenAI API key.',
    docsRef: 'https://platform.openai.com/docs/guides/realtime',
    fields: [
      { key: 'baseUrl', label: 'Base URL', secret: false, placeholder: 'https://api.openai.com' },
      { key: 'wsUrl', label: 'WebSocket URL', secret: false, placeholder: 'wss://api.openai.com/v1/realtime?model=gpt-4o-realtime-preview' },
      { key: 'apiKey', label: 'API Key', envVar: 'OPENAI_API_KEY', secret: true, placeholder: 'sk-...' },
    ],
  },
  {
    id: 'hf_s2s',
    name: 'Hugging Face Speech-to-Speech',
    category: 'Voice Engine',
    description: 'Optional alternative cascaded voice pipeline (Silero VAD, Parakeet/Whisper, Qwen, Qwen3-TTS) for benchmarking.',
    docsRef: 'https://github.com/huggingface/speech-to-speech',
    fields: [
      { key: 'baseUrl', label: 'Base URL', envVar: 'HF_S2S_BASE_URL', secret: false, placeholder: 'https://hf-voice.yourdomain.com' },
      { key: 'wsUrl', label: 'WebSocket URL', secret: false, placeholder: 'wss://hf-voice.yourdomain.com/ws' },
      { key: 'apiKey', label: 'API Key', secret: true, placeholder: 'Server bearer token' },
    ],
  },
  {
    id: 'pipecat',
    name: 'Pipecat',
    category: 'Orchestration',
    description: 'Optional real-time WebSocket/WebRTC workflow orchestration layer for multi-step voice calls.',
    docsRef: 'https://github.com/pipecat-ai/pipecat',
    fields: [
      {
        key: 'provider',
        label: 'Transport Mode',
        secret: false,
        placeholder: 'Select transport',
        options: [
          { value: 'websocket', label: 'WebSocket Media Stream' },
          { value: 'webrtc', label: 'WebRTC / Daily Transport' },
          { value: 'sip', label: 'SIP Bridge' },
        ],
      },
      { key: 'baseUrl', label: 'Base URL', secret: false, placeholder: 'https://pipecat.yourdomain.com' },
      { key: 'wsUrl', label: 'WebSocket URL', envVar: 'PIPECAT_WS_URL', secret: false, placeholder: 'wss://pipecat.yourdomain.com/ws' },
      { key: 'apiKey', label: 'API Key', secret: true, placeholder: 'API key for orchestration server' },
    ],
  },
  {
    id: 'telephony',
    name: 'Telephony Providers',
    category: 'Telephony',
    description: 'Carrier abstraction layer connecting SIP trunks, Twilio-compatible streams, forwarding numbers, or WhatsApp Calling.',
    fields: [
      {
        key: 'provider',
        label: 'Active Provider',
        envVar: 'TELEPHONY_PROVIDER',
        secret: false,
        placeholder: 'Select carrier',
        options: [
          { value: 'none', label: 'Simulator Only (No Carrier)' },
          { value: 'sip_trunk', label: 'Generic SIP Trunk' },
          { value: 'twilio', label: 'Twilio Media Streams' },
          { value: 'telnyx', label: 'Telnyx' },
          { value: 'plivo', label: 'Plivo' },
          { value: 'exotel', label: 'Exotel' },
          { value: 'forwarding', label: 'Carrier Forwarding (Mobile/PTCL)' },
          { value: 'whatsapp', label: 'WhatsApp Business Calling' },
        ],
      },
      { key: 'baseUrl', label: 'Base URL', secret: false, placeholder: 'https://api.provider.com' },
      { key: 'apiKey', label: 'API Key', secret: true, placeholder: 'Carrier API key or auth token' },
      { key: 'webhookSecret', label: 'Webhook Secret', envVar: 'TELEPHONY_WEBHOOK_SECRET', secret: true, placeholder: 'Signature validation secret' },
    ],
  },
  {
    id: 'asterisk',
    name: 'Asterisk',
    category: 'Telephony',
    description: 'Open-source PBX server connected via ARI and AudioSocket/media streams for inbound SIP routing.',
    fields: [
      { key: 'baseUrl', label: 'Base URL (ARI)', envVar: 'ASTERISK_ARI_URL', secret: false, placeholder: 'http://pbx.yourdomain.com:8088' },
      { key: 'wsUrl', label: 'WebSocket URL (Stasis)', secret: false, placeholder: 'wss://pbx.yourdomain.com:8089/ari/events' },
      { key: 'username', label: 'Username', envVar: 'ASTERISK_ARI_USER', secret: false, placeholder: 'ARI username' },
      { key: 'password', label: 'Password', envVar: 'ASTERISK_ARI_PASSWORD', secret: true, placeholder: 'ARI password' },
      { key: 'webhookSecret', label: 'Webhook Secret', secret: true, placeholder: 'Optional bridge verification secret' },
    ],
  },
  {
    id: 'whatsapp_calling',
    name: 'WhatsApp Business Calling (Meta)',
    category: 'Telephony',
    description: 'Separate Meta WhatsApp Business Calling API integration. Requires Meta Business verification and calling permissions.',
    docsRef: 'https://developers.facebook.com/docs/whatsapp',
    fields: [
      { key: 'baseUrl', label: 'Graph API Base URL', secret: false, placeholder: 'https://graph.facebook.com/v21.0' },
      { key: 'username', label: 'Phone Number ID', envVar: 'WHATSAPP_PHONE_NUMBER_ID', secret: false, placeholder: 'Meta Phone Number ID' },
      { key: 'apiKey', label: 'Permanent Access Token', envVar: 'WHATSAPP_ACCESS_TOKEN', secret: true, placeholder: 'Meta Graph API token' },
      { key: 'webhookSecret', label: 'Webhook Verify Secret', envVar: 'WHATSAPP_WEBHOOK_SECRET', secret: true, placeholder: 'Webhook verify token / secret' },
    ],
  },
  {
    id: 'payment',
    name: 'Payment Providers',
    category: 'Billing',
    description: 'Subscription billing gateway abstraction. Remains inactive until live credentials are saved and verified.',
    fields: [
      {
        key: 'provider',
        label: 'Active Provider',
        envVar: 'PAYMENT_PROVIDER',
        secret: false,
        placeholder: 'Select billing gateway',
        options: [
          { value: 'none', label: 'Disabled (Manual / Free)' },
          { value: 'stripe', label: 'Stripe' },
          { value: 'paddle', label: 'Paddle' },
          { value: 'lemonsqueezy', label: 'Lemon Squeezy' },
          { value: 'custom', label: 'Custom Webhook Gateway' },
        ],
      },
      { key: 'baseUrl', label: 'Base URL', secret: false, placeholder: 'https://api.stripe.com' },
      { key: 'apiKey', label: 'API Key', secret: true, placeholder: 'Secret server API key' },
      { key: 'webhookSecret', label: 'Webhook Secret', envVar: 'PAYMENT_WEBHOOK_SECRET', secret: true, placeholder: 'Webhook signing secret' },
    ],
  },
];

// ---- SSRF-Safe URL Validation ----
const BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
]);

export function validateIntegrationUrl(rawUrl: string, kind: 'http' | 'ws'): boolean {
  if (!rawUrl) return true;
  try {
    const parsed = new URL(rawUrl);
    if (kind === 'http' && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (kind === 'ws' && parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return false;
    const host = parsed.hostname.toLowerCase();
    if (BLOCKED_HOSTS.has(host)) return false;
    if (host.startsWith('169.254.')) return false;
    return true;
  } catch {
    return false;
  }
}

// ---- AES-256-GCM Server-Side Vault ----
export interface StoredIntegrationRecord {
  enabled: boolean;
  provider?: string;
  baseUrl?: string;
  wsUrl?: string;
  username?: string;
  apiKey?: string;
  password?: string;
  webhookSecret?: string;
  status: ConnectionStatus;
  lastTestedAt?: string;
  lastTestMessage?: string;
  updatedAt?: string;
}

const VAULT_DIR = path.resolve(process.cwd(), '.runtime');
const VAULT_FILE = path.join(VAULT_DIR, 'integrations.vault.json');

const envMasterKey = (process.env.INTEGRATIONS_MASTER_KEY || '').trim();
const hasPersistentKey = envMasterKey.length >= 16;
const derivedKey = crypto
  .createHash('sha256')
  .update(hasPersistentKey ? envMasterKey : crypto.randomBytes(32))
  .digest();

const memoryVault = new Map<IntegrationId, StoredIntegrationRecord>();

function encryptPayload(plain: string): { iv: string; tag: string; data: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function decryptPayload(envelope: { iv: string; tag: string; data: string }): string {
  const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]);
  return plain.toString('utf8');
}

interface PersistedVaultPayload {
  version: 2;
  integrations: Partial<Record<IntegrationId, StoredIntegrationRecord>>;
  aiKeys?: Array<{
    id: string;
    provider: ManagedAIProviderId;
    label: string;
    apiKey: string;
    enabled: boolean;
    priority: number;
  }>;
}

function buildVaultSnapshot(): PersistedVaultPayload {
  const integrations: Partial<Record<IntegrationId, StoredIntegrationRecord>> = {};
  for (const [k, v] of memoryVault.entries()) {
    integrations[k] = v;
  }
  return {
    version: 2,
    integrations,
    aiKeys: globalKeyPool.getVaultKeysSnapshot(),
  };
}

function applyVaultPayload(parsed: unknown): void {
  if (!parsed || typeof parsed !== 'object') return;
  const candidate = parsed as Partial<PersistedVaultPayload> & Partial<Record<IntegrationId, StoredIntegrationRecord>>;
  const integrationsMap =
    candidate.version === 2 && candidate.integrations && typeof candidate.integrations === 'object'
      ? candidate.integrations
      : candidate;

  for (const def of INTEGRATION_DEFINITIONS) {
    const rec = integrationsMap[def.id];
    if (rec && typeof rec === 'object') {
      memoryVault.set(def.id, rec);
    }
  }

  if (Array.isArray(candidate.aiKeys)) {
    for (const k of candidate.aiKeys) {
      if (k && (k.provider === 'gemini' || k.provider === 'openrouter') && typeof k.apiKey === 'string' && k.apiKey.trim()) {
        globalKeyPool.upsertKey({
          id: k.id,
          provider: k.provider,
          label: k.label || `${k.provider}-key`,
          apiKey: k.apiKey,
          source: 'vault',
          enabled: k.enabled ?? true,
          priority: k.priority ?? 100,
        });
      }
    }
  }
}

function loadVaultFromDisk(): void {
  if (!hasPersistentKey) return;
  try {
    if (!fs.existsSync(VAULT_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8')) as { iv: string; tag: string; data: string };
    const decrypted = JSON.parse(decryptPayload(raw)) as unknown;
    applyVaultPayload(decrypted);
  } catch {
    console.warn('Could not decrypt existing integrations vault; starting empty.');
  }
}

function saveVaultToDisk(): void {
  if (!hasPersistentKey) return;
  try {
    if (!fs.existsSync(VAULT_DIR)) {
      fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
    }
    const envelope = encryptPayload(JSON.stringify(buildVaultSnapshot()));
    fs.writeFileSync(VAULT_FILE, JSON.stringify(envelope), { mode: 0o600 });
  } catch {
    console.warn('Failed writing encrypted integrations vault to disk.');
  }
}

export async function initializeVaultFromFirestore(): Promise<boolean> {
  if (!hasPersistentKey) return false;
  try {
    const envelope = await tenantStore.loadEncryptedVaultServer();
    if (!envelope) return false;
    const decrypted = JSON.parse(decryptPayload(envelope)) as unknown;
    applyVaultPayload(decrypted);
    return true;
  } catch {
    console.warn('Could not decrypt Firestore integrations vault; retaining local/env state.');
    return false;
  }
}

export async function persistVaultSnapshot(): Promise<{ disk: boolean; firestore: boolean }> {
  saveVaultToDisk();
  let firestore = false;
  if (hasPersistentKey && tenantStore.isAvailable()) {
    const envelope = encryptPayload(JSON.stringify(buildVaultSnapshot()));
    firestore = await tenantStore.saveEncryptedVaultServer(envelope);
  }
  return { disk: hasPersistentKey, firestore };
}

loadVaultFromDisk();

const ALLOWED_TELEPHONY_PROVIDERS = new Set(['none', 'sip_trunk', 'twilio', 'telnyx', 'plivo', 'exotel', 'forwarding', 'whatsapp']);
const ALLOWED_PAYMENT_PROVIDERS = new Set(['none', 'stripe', 'paddle', 'lemonsqueezy', 'custom']);

function getEnvDefaults(id: IntegrationId): Partial<StoredIntegrationRecord> {
  switch (id) {
    case 'gemini':
      return {
        apiKey: (process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY_1 || '').trim(),
      };
    case 'openrouter':
      return {
        baseUrl: (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').trim(),
        apiKey: (process.env.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY_1 || '').trim(),
      };
    case 'izwi':
      return {
        baseUrl: (process.env.IZWI_BASE_URL || '').trim(),
        apiKey: (process.env.IZWI_API_KEY || '').trim(),
      };
    case 'openai_realtime':
      return {
        baseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com').trim(),
        wsUrl: (process.env.OPENAI_REALTIME_WS_URL || '').trim(),
        apiKey: (process.env.OPENAI_API_KEY || '').trim(),
      };
    case 'hf_s2s':
      return {
        baseUrl: (process.env.HF_S2S_BASE_URL || '').trim(),
      };
    case 'pipecat':
      return {
        wsUrl: (process.env.PIPECAT_WS_URL || '').trim(),
        provider: 'websocket',
      };
    case 'telephony': {
      const raw = (process.env.TELEPHONY_PROVIDER || 'none').trim().toLowerCase();
      return {
        provider: ALLOWED_TELEPHONY_PROVIDERS.has(raw) ? raw : 'none',
        webhookSecret: (process.env.TELEPHONY_WEBHOOK_SECRET || '').trim(),
      };
    }
    case 'asterisk':
      return {
        baseUrl: (process.env.ASTERISK_ARI_URL || '').trim(),
        username: (process.env.ASTERISK_ARI_USER || '').trim(),
        password: (process.env.ASTERISK_ARI_PASSWORD || '').trim(),
      };
    case 'whatsapp_calling':
      return {
        baseUrl: (process.env.WHATSAPP_GRAPH_URL || 'https://graph.facebook.com/v21.0').trim(),
        username: (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
        apiKey: (process.env.WHATSAPP_ACCESS_TOKEN || '').trim(),
        webhookSecret: (process.env.WHATSAPP_WEBHOOK_SECRET || '').trim(),
      };
    case 'payment': {
      const raw = (process.env.PAYMENT_PROVIDER || 'none').trim().toLowerCase();
      return {
        provider: ALLOWED_PAYMENT_PROVIDERS.has(raw) ? raw : 'none',
        webhookSecret: (process.env.PAYMENT_WEBHOOK_SECRET || '').trim(),
      };
    }
  }
}

export function getResolvedIntegrationConfig(id: IntegrationId): StoredIntegrationRecord {
  const stored = memoryVault.get(id);
  const envDef = getEnvDefaults(id);
  const merged: StoredIntegrationRecord = {
    enabled: stored?.enabled ?? false,
    provider: stored?.provider ?? envDef.provider ?? '',
    baseUrl: stored?.baseUrl ?? envDef.baseUrl ?? '',
    wsUrl: stored?.wsUrl ?? envDef.wsUrl ?? '',
    username: stored?.username ?? envDef.username ?? '',
    apiKey: stored?.apiKey ?? envDef.apiKey ?? '',
    password: stored?.password ?? envDef.password ?? '',
    webhookSecret: stored?.webhookSecret ?? envDef.webhookSecret ?? '',
    status: stored?.status ?? 'not_configured',
    lastTestedAt: stored?.lastTestedAt,
    lastTestMessage: stored?.lastTestMessage,
    updatedAt: stored?.updatedAt,
  };
  return merged;
}

export function hasAnyCredential(id: IntegrationId, cfg: StoredIntegrationRecord): boolean {
  const def = INTEGRATION_DEFINITIONS.find((d) => d.id === id);
  if (!def) return false;
  if (id === 'telephony' || id === 'payment') {
    if (cfg.provider === 'none' || !cfg.provider) return false;
    return Boolean(cfg.baseUrl || cfg.apiKey || cfg.webhookSecret);
  }
  if (id === 'gemini') {
    return Boolean(cfg.apiKey) || globalKeyPool.getProviderSummary('gemini').enabled > 0;
  }
  if (id === 'openrouter') {
    return Boolean(cfg.apiKey) || globalKeyPool.getProviderSummary('openrouter').enabled > 0;
  }
  if (id === 'openai_realtime' || id === 'whatsapp_calling') {
    return Boolean(cfg.apiKey);
  }
  return Boolean(cfg.baseUrl || cfg.wsUrl || cfg.apiKey || cfg.username || cfg.password);
}

// Mask secrets completely: NEVER send plaintext or partial secrets to client
export interface MaskedIntegrationView {
  id: IntegrationId;
  name: string;
  category: IntegrationDefinition['category'];
  description: string;
  docsRef?: string;
  fields: IntegrationFieldDefinition[];
  enabled: boolean;
  provider: string;
  baseUrl: string;
  wsUrl: string;
  username: string;
  secretsConfigured: {
    apiKey: boolean;
    password: boolean;
    webhookSecret: boolean;
  };
  status: ConnectionStatus;
  lastTestedAt: string | null;
  lastTestMessage: string | null;
  updatedAt: string | null;
}

export function getMaskedIntegrationsList(): {
  integrations: MaskedIntegrationView[];
  persistentEncryptionEnabled: boolean;
} {
  const list: MaskedIntegrationView[] = INTEGRATION_DEFINITIONS.map((def) => {
    const cfg = getResolvedIntegrationConfig(def.id);
    const configured = hasAnyCredential(def.id, cfg);
    const honestStatus: ConnectionStatus = configured ? cfg.status : 'not_configured';
    return {
      id: def.id,
      name: def.name,
      category: def.category,
      description: def.description,
      docsRef: def.docsRef,
      fields: def.fields,
      enabled: cfg.enabled,
      provider: cfg.provider || '',
      baseUrl: cfg.baseUrl || '',
      wsUrl: cfg.wsUrl || '',
      username: cfg.username || '',
      secretsConfigured: {
        apiKey: Boolean(cfg.apiKey),
        password: Boolean(cfg.password),
        webhookSecret: Boolean(cfg.webhookSecret),
      },
      status: honestStatus,
      lastTestedAt: cfg.lastTestedAt || null,
      lastTestMessage: cfg.lastTestMessage || null,
      updatedAt: cfg.updatedAt || null,
    };
  });
  return {
    integrations: list,
    persistentEncryptionEnabled: hasPersistentKey,
  };
}

export function saveIntegrationConfig(
  id: IntegrationId,
  patch: {
    enabled?: boolean;
    provider?: string;
    baseUrl?: string;
    wsUrl?: string;
    username?: string;
    apiKey?: string;
    password?: string;
    webhookSecret?: string;
    clearSecrets?: Array<'apiKey' | 'password' | 'webhookSecret'>;
  }
): MaskedIntegrationView {
  const existing = getResolvedIntegrationConfig(id);
  const clearSet = new Set(patch.clearSecrets || []);

  const next: StoredIntegrationRecord = {
    ...existing,
    enabled: patch.enabled ?? existing.enabled,
    provider: patch.provider !== undefined ? patch.provider.trim() : existing.provider,
    baseUrl: patch.baseUrl !== undefined ? patch.baseUrl.trim().replace(/\/+$/, '') : existing.baseUrl,
    wsUrl: patch.wsUrl !== undefined ? patch.wsUrl.trim().replace(/\/+$/, '') : existing.wsUrl,
    username: patch.username !== undefined ? patch.username.trim() : existing.username,
    apiKey: clearSet.has('apiKey') ? '' : patch.apiKey && patch.apiKey.trim().length > 0 ? patch.apiKey.trim() : existing.apiKey,
    password: clearSet.has('password') ? '' : patch.password && patch.password.trim().length > 0 ? patch.password.trim() : existing.password,
    webhookSecret: clearSet.has('webhookSecret') ? '' : patch.webhookSecret && patch.webhookSecret.trim().length > 0 ? patch.webhookSecret.trim() : existing.webhookSecret,
    // Reset status honestly whenever credentials or endpoints change; never claim Connected until tested!
    status: 'not_configured',
    lastTestMessage: 'Configuration updated. Run Test Connection to verify live connectivity.',
    updatedAt: new Date().toISOString(),
  };

  memoryVault.set(id, next);
  if ((id === 'gemini' || id === 'openrouter') && next.apiKey) {
    globalKeyPool.upsertKey({
      id: `vault_integration_${id}`,
      provider: id,
      label: `${id === 'gemini' ? 'Gemini' : 'OpenRouter'} Integration Key`,
      apiKey: next.apiKey,
      source: 'vault',
      enabled: true,
      priority: 1,
    });
  } else if ((id === 'gemini' || id === 'openrouter') && clearSet.has('apiKey')) {
    globalKeyPool.removeKey(`vault_integration_${id}`);
  }
  void persistVaultSnapshot();

  return getMaskedIntegrationsList().integrations.find((item) => item.id === id)!;
}

async function probeHttp(url: string, headers: Record<string, string>, timeoutMs = 4000): Promise<{ ok: boolean; status?: number; error?: string }> {
  if (!validateIntegrationUrl(url, 'http')) {
    return { ok: false, error: 'URL rejected by security policy (must be http/https and not a metadata host).' };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    clearTimeout(timer);
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error && err.name === 'AbortError' ? 'Connection timed out.' : 'Host unreachable.' };
  }
}

async function probeWebSocket(url: string, headers: Record<string, string>, timeoutMs = 4000): Promise<{ ok: boolean; error?: string }> {
  if (!validateIntegrationUrl(url, 'ws')) {
    return { ok: false, error: 'WebSocket URL rejected by security policy (must be ws/wss).' };
  }
  return new Promise((resolve) => {
    let settled = false;
    const ws = new WebSocket(url, { headers });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        ws.terminate();
        resolve({ ok: false, error: 'WebSocket handshake timed out.' });
      }
    }, timeoutMs);

    ws.on('open', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        ws.close();
        resolve({ ok: true });
      }
    });

    ws.on('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, error: 'WebSocket connection refused or unreachable.' });
      }
    });
  });
}

export async function testIntegrationConnection(id: IntegrationId): Promise<MaskedIntegrationView> {
  const cfg = getResolvedIntegrationConfig(id);
  const nowIso = new Date().toISOString();
  let status: ConnectionStatus = 'not_configured';
  let message = 'No endpoint or credentials configured yet.';

  if (!hasAnyCredential(id, cfg)) {
    status = 'not_configured';
    message = 'Not configured. Add the required endpoint or provider credentials, then save and test.';
  } else if (id === 'gemini') {
    const summary = globalKeyPool.getProviderSummary('gemini');
    status = summary.eligible > 0 ? 'connected' : 'disconnected';
    message = summary.eligible > 0
      ? `Gemini key pool ready (${summary.eligible}/${summary.total} eligible keys). Use Test on individual keys in the AI Key Pool panel for a live check.`
      : 'No eligible Gemini API keys configured.';
  } else if (id === 'openrouter') {
    const base = (cfg.baseUrl || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
    const key = cfg.apiKey || globalKeyPool.selectNextKey('openrouter')?.apiKey || '';
    const res = await probeHttp(`${base}/auth/key`, key ? { Authorization: `Bearer ${key}` } : {});
    status = res.ok ? 'connected' : 'disconnected';
    message = res.ok
      ? `Authenticated with OpenRouter /auth/key (HTTP ${res.status}).`
      : res.status
        ? `OpenRouter /auth/key returned HTTP ${res.status}. Verify API key.`
        : res.error || 'OpenRouter unreachable.';
  } else if (id === 'izwi') {
    if (cfg.baseUrl) {
      const headers: Record<string, string> = {};
      if (cfg.apiKey) headers['Authorization'] = `Bearer ${cfg.apiKey}`;
      const res = await probeHttp(`${cfg.baseUrl}/v1/models`, headers);
      if (res.ok) {
        status = 'connected';
        message = `Connected to Izwi /v1/models (HTTP ${res.status}).`;
      } else {
        status = 'disconnected';
        message = res.status ? `Izwi responded with HTTP ${res.status}. Verify API key and server.` : res.error || 'Izwi unreachable.';
      }
    } else if (cfg.wsUrl) {
      const headers: Record<string, string> = {};
      if (cfg.apiKey) headers['Authorization'] = `Bearer ${cfg.apiKey}`;
      const res = await probeWebSocket(cfg.wsUrl, headers);
      status = res.ok ? 'connected' : 'disconnected';
      message = res.ok ? 'Connected to Izwi WebSocket endpoint.' : res.error || 'WebSocket unreachable.';
    }
  } else if (id === 'openai_realtime') {
    const base = (cfg.baseUrl || 'https://api.openai.com').replace(/\/+$/, '');
    const res = await probeHttp(`${base}/v1/models`, { Authorization: `Bearer ${cfg.apiKey}` });
    status = res.ok ? 'connected' : 'disconnected';
    message = res.ok
      ? `Connected to OpenAI API (HTTP ${res.status}).`
      : res.status === 401
        ? 'OpenAI rejected the API key (HTTP 401).'
        : res.status
          ? `OpenAI API responded with HTTP ${res.status}.`
          : res.error || 'OpenAI API unreachable.';
  } else if (id === 'whatsapp_calling') {
    const base = (cfg.baseUrl || 'https://graph.facebook.com/v21.0').replace(/\/+$/, '');
    const target = cfg.username ? `${base}/${encodeURIComponent(cfg.username)}` : `${base}/me`;
    const res = await probeHttp(target, { Authorization: `Bearer ${cfg.apiKey}` });
    status = res.ok ? 'connected' : 'disconnected';
    message = res.ok
      ? `Connected to Meta WhatsApp Graph API (HTTP ${res.status}).`
      : res.status === 401 || res.status === 400
        ? `Meta Graph API rejected credentials (HTTP ${res.status}).`
        : res.status
          ? `Meta Graph API returned HTTP ${res.status}.`
          : res.error || 'Meta Graph API unreachable.';
  } else if (id === 'hf_s2s') {
    if (cfg.baseUrl) {
      const headers: Record<string, string> = {};
      if (cfg.apiKey) headers['Authorization'] = `Bearer ${cfg.apiKey}`;
      const res = await probeHttp(`${cfg.baseUrl}/health`, headers);
      if (res.ok) {
        status = 'connected';
        message = `Connected to Hugging Face Speech-to-Speech (HTTP ${res.status}).`;
      } else {
        const rootTry = await probeHttp(cfg.baseUrl, headers);
        status = rootTry.ok ? 'connected' : 'disconnected';
        message = rootTry.ok
          ? `Reached Hugging Face Speech-to-Speech host (HTTP ${rootTry.status}).`
          : res.status
            ? `Endpoint returned HTTP ${res.status}.`
            : res.error || 'Host unreachable.';
      }
    } else if (cfg.wsUrl) {
      const res = await probeWebSocket(cfg.wsUrl, cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {});
      status = res.ok ? 'connected' : 'disconnected';
      message = res.ok ? 'WebSocket handshake succeeded.' : res.error || 'WebSocket unreachable.';
    }
  } else if (id === 'pipecat') {
    if (cfg.wsUrl) {
      const res = await probeWebSocket(cfg.wsUrl, cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {});
      status = res.ok ? 'connected' : 'disconnected';
      message = res.ok ? 'Pipecat WebSocket handshake succeeded.' : res.error || 'Pipecat WebSocket unreachable.';
    } else if (cfg.baseUrl) {
      const res = await probeHttp(`${cfg.baseUrl}/health`, cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {});
      status = res.ok ? 'connected' : 'disconnected';
      message = res.ok ? `Pipecat health endpoint reachable (HTTP ${res.status}).` : res.status ? `HTTP ${res.status}` : res.error || 'Host unreachable.';
    }
  } else if (id === 'asterisk') {
    if (cfg.baseUrl) {
      const headers: Record<string, string> = {};
      if (cfg.username || cfg.password) {
        headers['Authorization'] = `Basic ${Buffer.from(`${cfg.username || ''}:${cfg.password || ''}`).toString('base64')}`;
      }
      const res = await probeHttp(`${cfg.baseUrl}/ari/asterisk/info`, headers);
      status = res.ok ? 'connected' : 'disconnected';
      message = res.ok
        ? `Connected to Asterisk ARI (HTTP ${res.status}).`
        : res.status === 401
          ? 'Asterisk rejected credentials (HTTP 401).'
          : res.status
            ? `Asterisk ARI returned HTTP ${res.status}.`
            : res.error || 'Asterisk host unreachable.';
    } else if (cfg.wsUrl) {
      const res = await probeWebSocket(cfg.wsUrl, {});
      status = res.ok ? 'connected' : 'disconnected';
      message = res.ok ? 'Asterisk WebSocket handshake succeeded.' : res.error || 'Asterisk WebSocket unreachable.';
    }
  } else if (id === 'telephony' || id === 'payment') {
    if (cfg.baseUrl) {
      const headers: Record<string, string> = {};
      if (cfg.apiKey) headers['Authorization'] = `Bearer ${cfg.apiKey}`;
      const res = await probeHttp(cfg.baseUrl, headers);
      if (res.ok) {
        status = 'connected';
        message = `Reached ${cfg.provider} API endpoint (HTTP ${res.status}).`;
      } else {
        status = 'disconnected';
        message = res.status
          ? `${cfg.provider} returned HTTP ${res.status}. Verify endpoint and API key.`
          : res.error || 'Provider endpoint unreachable.';
      }
    } else {
      status = 'disconnected';
      message = `Provider "${cfg.provider}" selected with credentials saved, but no Base URL was provided for a live connectivity probe.`;
    }
  }

  const next: StoredIntegrationRecord = {
    ...cfg,
    status,
    lastTestedAt: nowIso,
    lastTestMessage: message,
  };
  memoryVault.set(id, next);
  void persistVaultSnapshot();

  return getMaskedIntegrationsList().integrations.find((item) => item.id === id)!;
}
