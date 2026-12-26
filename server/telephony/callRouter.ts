import crypto from 'crypto';
import type { TelephonyProviderAdapter, TelephonyProviderId } from './providerAdapter.ts';
import { TwilioAdapter } from './providers/twilioAdapter.ts';
import { TelnyxAdapter } from './providers/telnyxAdapter.ts';
import { PlivoAdapter } from './providers/plivoAdapter.ts';
import { GenericTelephonyAdapter } from './providers/genericAdapter.ts';
import { tenantStore, type DidRouteRecord, type TenantStoreAdapter } from '../tenantStore.ts';
import { getResolvedIntegrationConfig } from '../integrationsVault.ts';

export const TELEPHONY_ADAPTERS: Record<TelephonyProviderId, TelephonyProviderAdapter> = {
  twilio: new TwilioAdapter(),
  telnyx: new TelnyxAdapter(),
  plivo: new PlivoAdapter(),
  generic: new GenericTelephonyAdapter(),
};

export function getTelephonyAdapter(providerId: string): TelephonyProviderAdapter | null {
  const key = providerId.trim().toLowerCase();
  if (key === 'twilio' || key === 'telnyx' || key === 'plivo' || key === 'generic') {
    return TELEPHONY_ADAPTERS[key];
  }
  return null;
}

export function getProviderWebhookSecret(providerId: TelephonyProviderId): string {
  const vault = getResolvedIntegrationConfig('telephony');
  if (providerId === 'twilio') {
    return (process.env.TWILIO_AUTH_TOKEN || (vault.provider === 'twilio' ? vault.apiKey || vault.webhookSecret : '') || '').trim();
  }
  if (providerId === 'telnyx') {
    return (process.env.TELNYX_PUBLIC_KEY || (vault.provider === 'telnyx' ? vault.webhookSecret : '') || '').trim();
  }
  if (providerId === 'plivo') {
    return (process.env.PLIVO_AUTH_TOKEN || (vault.provider === 'plivo' ? vault.apiKey || vault.webhookSecret : '') || '').trim();
  }
  return (process.env.TELEPHONY_WEBHOOK_SECRET || vault.webhookSecret || '').trim();
}

export function getTelnyxApiKey(): string {
  const vault = getResolvedIntegrationConfig('telephony');
  return (process.env.TELNYX_API_KEY || (vault.provider === 'telnyx' ? vault.apiKey : '') || '').trim();
}

export interface SignedCallTokenPayload {
  tenantId: string;
  agentId: string;
  provider: TelephonyProviderId;
  providerCallId: string;
  callerNumber: string;
  dialedNumber: string;
  consentRecorded: boolean;
  exp: number; // epoch seconds
}

// Persistent env secret preferred; random ephemeral secret keeps single-instance startup safe without hardcoded secrets.
const fallbackEphemeralSecret = crypto.randomBytes(32).toString('hex');

function getCallTokenSecret(override?: string): string {
  return (override || process.env.CALL_SESSION_SECRET || fallbackEphemeralSecret).trim();
}

export function signCallSessionToken(
  payload: Omit<SignedCallTokenPayload, 'exp'>,
  ttlSeconds = 300,
  secretOverride?: string
): string {
  const full: SignedCallTokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + Math.max(30, Math.min(3600, ttlSeconds)),
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getCallTokenSecret(secretOverride))
    .update(encoded, 'utf8')
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyCallSessionToken(
  token: string,
  secretOverride?: string
): { ok: true; payload: SignedCallTokenPayload } | { ok: false; error: string } {
  if (!token || !token.includes('.')) {
    return { ok: false, error: 'Malformed call session token.' };
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { ok: false, error: 'Invalid token structure.' };
  }
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getCallTokenSecret(secretOverride))
    .update(encoded, 'utf8')
    .digest('base64url');
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: 'Call session token signature mismatch.' };
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedCallTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || !parsed.tenantId || !parsed.agentId) {
      return { ok: false, error: 'Incomplete call session token payload.' };
    }
    if (Math.floor(Date.now() / 1000) > parsed.exp) {
      return { ok: false, error: 'Call session token expired.' };
    }
    return { ok: true, payload: parsed };
  } catch {
    return { ok: false, error: 'Failed to decode call session token.' };
  }
}

export async function resolveInboundCallRoute(
  dialedNumber: string,
  store: TenantStoreAdapter = tenantStore
): Promise<{ ok: true; route: DidRouteRecord } | { ok: false; reason: string }> {
  if (!dialedNumber.trim()) {
    return { ok: false, reason: 'Missing dialed DID number.' };
  }
  const route = await store.resolveDidRoute(dialedNumber);
  if (!route) {
    return { ok: false, reason: 'This number is not currently assigned to an active Voxloom business.' };
  }
  if (route.status !== 'active') {
    return { ok: false, reason: 'This business line is currently paused or pending carrier activation.' };
  }
  if (!route.tenantId || !route.agentId) {
    return { ok: false, reason: 'No active AI receptionist is assigned to this phone number.' };
  }
  return { ok: true, route };
}
