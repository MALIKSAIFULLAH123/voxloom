import crypto from 'crypto';

export type ManagedAIProviderId = 'gemini' | 'openrouter';

export type KeyHealthStatus =
  | 'healthy'
  | 'cooldown'
  | 'rate_limited'
  | 'invalid_credentials'
  | 'unavailable'
  | 'disabled';

export type ErrorClassification =
  | 'rate_limit'
  | 'quota_exhausted'
  | 'auth_invalid'
  | 'transient_server'
  | 'timeout'
  | 'permanent_bad_request';

export interface StoredProviderKey {
  id: string;
  provider: ManagedAIProviderId;
  label: string;
  apiKey: string;
  source: 'env' | 'vault';
  enabled: boolean;
  priority: number;
  status: KeyHealthStatus;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  cooldownUntil: number; // epoch ms
  consecutiveFailures: number;
  totalSuccesses: number;
  totalFailures: number;
}

export interface MaskedProviderKey {
  id: string;
  provider: ManagedAIProviderId;
  label: string;
  keyHint: string;
  source: 'env' | 'vault';
  enabled: boolean;
  priority: number;
  status: KeyHealthStatus;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  cooldownUntil: string | null;
  cooldownRemainingSec: number;
  consecutiveFailures: number;
  totalSuccesses: number;
  totalFailures: number;
}

export function maskSecretHint(secret: string): string {
  const clean = secret.trim();
  if (!clean) return 'empty';
  if (clean.length <= 6) return '••••••';
  return `••••${clean.slice(-4)}`;
}

export function parseRetryAfterMs(retryAfterHeader?: string | null): number | null {
  if (!retryAfterHeader) return null;
  const trimmed = retryAfterHeader.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(30 * 60 * 1000, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    const delta = dateMs - Date.now();
    return delta > 0 ? Math.min(30 * 60 * 1000, delta) : 0;
  }
  return null;
}

export function classifyProviderError(err: unknown, httpStatus?: number): {
  kind: ErrorClassification;
  retryable: boolean;
  message: string;
} {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();
  const status =
    httpStatus ??
    (typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined);

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthorized')
  ) {
    return { kind: 'auth_invalid', retryable: false, message: 'API key rejected by provider (invalid or unauthorized).' };
  }

  if (
    status === 402 ||
    lower.includes('insufficient credits') ||
    lower.includes('payment required')
  ) {
    return { kind: 'quota_exhausted', retryable: false, message: 'Account credits or billing limit exhausted (HTTP 402). Do not rotate keys to bypass account limits.' };
  }

  if (
    status === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    if (lower.includes('quota') || lower.includes('billing') || lower.includes('credits')) {
      return { kind: 'quota_exhausted', retryable: true, message: 'Provider quota or credits exhausted for this key.' };
    }
    return { kind: 'rate_limit', retryable: true, message: 'Provider rate limit hit (HTTP 429).' };
  }

  if (
    (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  ) {
    return { kind: 'timeout', retryable: true, message: 'Request timed out waiting for provider.' };
  }

  if ((status && status >= 500) || lower.includes('econnreset') || lower.includes('fetch failed') || lower.includes('overloaded')) {
    return { kind: 'transient_server', retryable: true, message: `Temporary provider error${status ? ` (HTTP ${status})` : ''}.` };
  }

  if (status && status >= 400 && status < 500) {
    return { kind: 'permanent_bad_request', retryable: false, message: `Provider rejected request (HTTP ${status}).` };
  }

  return { kind: 'transient_server', retryable: true, message: rawMessage.slice(0, 180) || 'Provider request failed.' };
}

export function backoffWithJitterMs(attempt: number, baseMs = 350, capMs = 8000): number {
  const exp = Math.min(capMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  const jitter = Math.floor(Math.random() * Math.min(300, exp * 0.25));
  return exp + jitter;
}

/**
 * Multi-key pool supporting arbitrary numbers of keys per provider.
 * Implements legitimate availability failover, Retry-After cooldowns,
 * auth-failure quarantine, and circuit-breaker recovery.
 */
export class APIKeyPool {
  private keys = new Map<string, StoredProviderKey>();
  private roundRobinCursor: Record<ManagedAIProviderId, number> = {
    gemini: 0,
    openrouter: 0,
  };
  private readonly circuitBreakerThreshold: number;
  private readonly nowFn: () => number;

  constructor(options?: { circuitBreakerThreshold?: number; nowFn?: () => number }) {
    this.circuitBreakerThreshold = options?.circuitBreakerThreshold ?? 3;
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  upsertKey(input: {
    id?: string;
    provider: ManagedAIProviderId;
    label: string;
    apiKey: string;
    source: 'env' | 'vault';
    enabled?: boolean;
    priority?: number;
  }): StoredProviderKey {
    const id = input.id?.trim() || `${input.provider}_${crypto.randomBytes(4).toString('hex')}`;
    const existing = this.keys.get(id);
    const keyChanged = existing && existing.apiKey !== input.apiKey.trim();
    const record: StoredProviderKey = {
      id,
      provider: input.provider,
      label: input.label.trim().slice(0, 64) || `${input.provider}-key`,
      apiKey: input.apiKey.trim(),
      source: input.source,
      enabled: input.enabled ?? existing?.enabled ?? true,
      priority: input.priority ?? existing?.priority ?? 100,
      status: keyChanged || !existing ? 'healthy' : existing.status,
      lastSuccessAt: keyChanged ? null : (existing?.lastSuccessAt ?? null),
      lastFailureAt: keyChanged ? null : (existing?.lastFailureAt ?? null),
      lastError: keyChanged ? null : (existing?.lastError ?? null),
      cooldownUntil: keyChanged ? 0 : (existing?.cooldownUntil ?? 0),
      consecutiveFailures: keyChanged ? 0 : (existing?.consecutiveFailures ?? 0),
      totalSuccesses: existing?.totalSuccesses ?? 0,
      totalFailures: existing?.totalFailures ?? 0,
    };
    this.keys.set(id, record);
    return record;
  }

  updateKeyMeta(id: string, patch: { label?: string; enabled?: boolean; priority?: number; apiKey?: string }): StoredProviderKey | null {
    const existing = this.keys.get(id);
    if (!existing) return null;
    const keyChanged = typeof patch.apiKey === 'string' && patch.apiKey.trim().length > 0 && patch.apiKey.trim() !== existing.apiKey;
    const next: StoredProviderKey = {
      ...existing,
      ...(patch.label !== undefined ? { label: patch.label.trim().slice(0, 64) || existing.label } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled, status: patch.enabled ? (existing.status === 'disabled' ? 'healthy' : existing.status) : 'disabled' } : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(keyChanged ? {
        apiKey: patch.apiKey!.trim(),
        status: 'healthy',
        cooldownUntil: 0,
        consecutiveFailures: 0,
        lastError: null,
      } : {}),
    };
    this.keys.set(id, next);
    return next;
  }

  removeKey(id: string): boolean {
    return this.keys.delete(id);
  }

  getRawKey(id: string): StoredProviderKey | undefined {
    return this.keys.get(id);
  }

  getVaultKeysSnapshot(): Array<{
    id: string;
    provider: ManagedAIProviderId;
    label: string;
    apiKey: string;
    enabled: boolean;
    priority: number;
  }> {
    return Array.from(this.keys.values())
      .filter((k) => k.source === 'vault')
      .map((k) => ({
        id: k.id,
        provider: k.provider,
        label: k.label,
        apiKey: k.apiKey,
        enabled: k.enabled,
        priority: k.priority,
      }));
  }

  /**
   * Loads arbitrary numbers of keys from env (`GEMINI_API_KEY`, `GEMINI_API_KEY_1..N`,
   * `OPENROUTER_API_KEY`, `OPENROUTER_API_KEY_1..N`) without any hardcoded ceiling.
   */
  syncFromEnv(env: NodeJS.ProcessEnv = process.env): void {
    const loadProvider = (provider: ManagedAIProviderId, baseVar: string) => {
      const seenValues = new Set<string>();
      const numbered: Array<{ envName: string; value: string; priority: number }> = [];

      const baseVal = (env[baseVar] || '').trim();
      if (baseVal) {
        numbered.push({ envName: baseVar, value: baseVal, priority: 0 });
        seenValues.add(baseVal);
      }

      const pattern = new RegExp(`^${baseVar}_(\\d+)$`);
      for (const [k, v] of Object.entries(env)) {
        const match = k.match(pattern);
        if (!match) continue;
        const val = (v || '').trim();
        if (!val || seenValues.has(val)) continue;
        seenValues.add(val);
        numbered.push({ envName: k, value: val, priority: Number(match[1]) || 10 });
      }

      numbered.sort((a, b) => a.priority - b.priority);
      const activeIds = new Set<string>();
      for (const entry of numbered) {
        const id = `env_${entry.envName.toLowerCase()}`;
        activeIds.add(id);
        this.upsertKey({
          id,
          provider,
          label: entry.envName,
          apiKey: entry.value,
          source: 'env',
          priority: entry.priority,
        });
      }

      // Remove env keys that are no longer set in process.env
      for (const [id, rec] of this.keys.entries()) {
        if (rec.provider === provider && rec.source === 'env' && !activeIds.has(id)) {
          this.keys.delete(id);
        }
      }
    };

    loadProvider('gemini', 'GEMINI_API_KEY');
    loadProvider('openrouter', 'OPENROUTER_API_KEY');
  }

  /**
   * Returns eligible keys in priority + round-robin order, skipping disabled,
   * invalid-credential, and actively cooled-down keys.
   */
  getEligibleKeys(provider: ManagedAIProviderId, excludeIds?: Set<string>): StoredProviderKey[] {
    const now = this.nowFn();
    const candidates: StoredProviderKey[] = [];

    for (const key of this.keys.values()) {
      if (key.provider !== provider) continue;
      if (!key.enabled || !key.apiKey) continue;
      if (excludeIds?.has(key.id)) continue;
      if (key.status === 'invalid_credentials') continue;

      if (key.cooldownUntil > now) continue;

      // Cooldown expired — move back to healthy for probe/use
      if (key.status === 'cooldown' || key.status === 'rate_limited' || key.status === 'unavailable') {
        key.status = 'healthy';
        key.cooldownUntil = 0;
      }
      candidates.push(key);
    }

    if (candidates.length <= 1) return candidates;
    candidates.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
    const offset = this.roundRobinCursor[provider] % candidates.length;
    this.roundRobinCursor[provider] = (this.roundRobinCursor[provider] + 1) % candidates.length;
    return [...candidates.slice(offset), ...candidates.slice(0, offset)];
  }

  selectNextKey(provider: ManagedAIProviderId, excludeIds?: Set<string>): StoredProviderKey | null {
    const eligible = this.getEligibleKeys(provider, excludeIds);
    return eligible[0] ?? null;
  }

  recordSuccess(id: string): void {
    const key = this.keys.get(id);
    if (!key) return;
    key.status = key.enabled ? 'healthy' : 'disabled';
    key.lastSuccessAt = new Date(this.nowFn()).toISOString();
    key.lastError = null;
    key.cooldownUntil = 0;
    key.consecutiveFailures = 0;
    key.totalSuccesses += 1;
  }

  recordFailure(
    id: string,
    classification: ErrorClassification,
    message: string,
    retryAfterMs?: number | null
  ): void {
    const key = this.keys.get(id);
    if (!key) return;
    const now = this.nowFn();
    key.lastFailureAt = new Date(now).toISOString();
    key.lastError = message.slice(0, 220);
    key.consecutiveFailures += 1;
    key.totalFailures += 1;

    if (classification === 'auth_invalid') {
      // Quarantine invalid key until user updates/re-enables it
      key.status = 'invalid_credentials';
      key.cooldownUntil = 0;
      return;
    }

    if (classification === 'rate_limit') {
      const wait = retryAfterMs && retryAfterMs > 0 ? retryAfterMs : 30_000;
      key.status = 'rate_limited';
      key.cooldownUntil = now + wait;
      return;
    }

    if (classification === 'quota_exhausted') {
      const wait = retryAfterMs && retryAfterMs > 0 ? retryAfterMs : 5 * 60_000;
      key.status = 'cooldown';
      key.cooldownUntil = now + wait;
      return;
    }

    if (classification === 'permanent_bad_request') {
      // Do not penalize key health for caller-side bad payload
      key.consecutiveFailures = Math.max(0, key.consecutiveFailures - 1);
      return;
    }

    // Circuit breaker for repeated timeouts / 5xx errors
    if (key.consecutiveFailures >= this.circuitBreakerThreshold) {
      key.status = 'unavailable';
      key.cooldownUntil = now + Math.min(5 * 60_000, 15_000 * Math.pow(2, Math.min(4, key.consecutiveFailures - this.circuitBreakerThreshold)));
    } else {
      key.status = 'cooldown';
      key.cooldownUntil = now + 5_000;
    }
  }

  listMasked(provider?: ManagedAIProviderId): MaskedProviderKey[] {
    const now = this.nowFn();
    return Array.from(this.keys.values())
      .filter((k) => !provider || k.provider === provider)
      .sort((a, b) => a.provider.localeCompare(b.provider) || a.priority - b.priority || a.label.localeCompare(b.label))
      .map((k) => {
        let effectiveStatus: KeyHealthStatus = k.status;
        if (!k.enabled) {
          effectiveStatus = 'disabled';
        } else if (k.cooldownUntil > now && k.status === 'healthy') {
          effectiveStatus = 'cooldown';
        } else if (k.cooldownUntil > 0 && k.cooldownUntil <= now && (k.status === 'cooldown' || k.status === 'rate_limited' || k.status === 'unavailable')) {
          effectiveStatus = 'healthy';
        }
        const remaining = k.cooldownUntil > now ? Math.ceil((k.cooldownUntil - now) / 1000) : 0;
        return {
          id: k.id,
          provider: k.provider,
          label: k.label,
          keyHint: maskSecretHint(k.apiKey),
          source: k.source,
          enabled: k.enabled,
          priority: k.priority,
          status: effectiveStatus,
          lastSuccessAt: k.lastSuccessAt,
          lastFailureAt: k.lastFailureAt,
          lastError: k.lastError,
          cooldownUntil: k.cooldownUntil > now ? new Date(k.cooldownUntil).toISOString() : null,
          cooldownRemainingSec: remaining,
          consecutiveFailures: k.consecutiveFailures,
          totalSuccesses: k.totalSuccesses,
          totalFailures: k.totalFailures,
        };
      });
  }

  getProviderSummary(provider: ManagedAIProviderId): {
    total: number;
    enabled: number;
    eligible: number;
    rateLimited: number;
    cooldown: number;
    invalid: number;
    unavailable: number;
  } {
    const list = this.listMasked(provider);
    return {
      total: list.length,
      enabled: list.filter((k) => k.enabled).length,
      eligible: list.filter((k) => k.enabled && k.status === 'healthy').length,
      rateLimited: list.filter((k) => k.status === 'rate_limited').length,
      cooldown: list.filter((k) => k.status === 'cooldown').length,
      invalid: list.filter((k) => k.status === 'invalid_credentials').length,
      unavailable: list.filter((k) => k.status === 'unavailable').length,
    };
  }
}

export const globalKeyPool = new APIKeyPool();
globalKeyPool.syncFromEnv();
