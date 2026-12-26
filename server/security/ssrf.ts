import dns from 'dns/promises';
import net from 'net';

export const BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
]);

export function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true;
    }
    if (normalized.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(normalized.slice(7));
    }
    return false;
  }
  return true;
}

export async function assertPublicUrl(rawUrl: string, allowedProtocols: string[]): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
  if (!allowedProtocols.includes(parsed.protocol)) {
    return { ok: false, error: `Protocol ${parsed.protocol} is not allowed.` };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    BLOCKED_HOSTS.has(hostname) ||
    (net.isIP(hostname) !== 0 && isPrivateOrBlockedIp(hostname))
  ) {
    return { ok: false, error: 'Target host must be a public internet host.' };
  }
  try {
    const addresses = await dns.lookup(hostname, { all: true });
    if (!addresses.length || addresses.some((a) => isPrivateOrBlockedIp(a.address))) {
      return { ok: false, error: 'Target hostname resolves to a restricted private or metadata address.' };
    }
  } catch {
    return { ok: false, error: 'Unable to resolve target hostname.' };
  }
  return { ok: true, url: parsed };
}

export async function sendSafeWebhook(
  urlStr: string,
  eventHeader: string,
  bodyPayload: Record<string, unknown>,
  timeoutMs = 5000
): Promise<{ ok: boolean; statusCode: number; latencyMs: number; message: string }> {
  const checked = await assertPublicUrl(urlStr, ['https:', 'http:']);
  if (!checked.ok) {
    return { ok: false, statusCode: 0, latencyMs: 0, message: checked.error };
  }
  const start = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetch(checked.url.toString(), {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        'X-Voxloom-Event': eventHeader,
      },
      body: JSON.stringify(bodyPayload),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - start;
    const ok = response.status >= 200 && response.status < 300;
    return {
      ok,
      statusCode: response.status,
      latencyMs,
      message: ok
        ? `Delivered (HTTP ${response.status}) in ${latencyMs}ms.`
        : `Endpoint responded with HTTP ${response.status} in ${latencyMs}ms.`,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    return {
      ok: false,
      statusCode: 0,
      latencyMs,
      message:
        err instanceof Error && err.name === 'AbortError'
          ? 'Webhook request timed out after 5 seconds.'
          : 'Unable to reach webhook endpoint.',
    };
  }
}
