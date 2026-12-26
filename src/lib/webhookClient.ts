import { auth } from './firebase';
import type { WebhookEndpoint, WebhookEvent } from '../types/saas';

/**
 * Safely dispatches an event to all enabled tenant webhook endpoints subscribed
 * to that event via the SSRF-hardened server proxy (`/api/tenant/dispatch-webhook`).
 * Never throws so primary workflows (call saving, bookings, orders) always succeed.
 */
export async function dispatchTenantWebhook(
  tenantId: string,
  event: WebhookEvent,
  webhooks: WebhookEndpoint[] | undefined,
  payload: Record<string, unknown>
): Promise<{ attempted: number; delivered: number }> {
  if (!webhooks || webhooks.length === 0) return { attempted: 0, delivered: 0 };
  const matchingUrls = webhooks
    .filter((wh) => wh.enabled && Array.isArray(wh.events) && wh.events.includes(event) && wh.url.trim())
    .map((wh) => wh.url.trim())
    .slice(0, 10);

  if (matchingUrls.length === 0) return { attempted: 0, delivered: 0 };

  const user = auth.currentUser;
  if (!user) return { attempted: 0, delivered: 0 };

  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/tenant/dispatch-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        tenantId,
        event,
        urls: matchingUrls,
        payload,
      }),
    });
    if (!res.ok) return { attempted: matchingUrls.length, delivered: 0 };
    const json = (await res.json()) as { delivered?: number };
    return { attempted: matchingUrls.length, delivered: Number(json.delivered || 0) };
  } catch {
    return { attempted: matchingUrls.length, delivered: 0 };
  }
}
