import crypto from 'crypto';
import type { AudioFormat } from '../../audioCodec.ts';
import {
  getHeaderValue,
  type IncomingCallEvent,
  type IncomingWebhookRequest,
  type ParsedMediaEvent,
  type TelephonyProviderAdapter,
} from '../providerAdapter.ts';

/**
 * Generic HMAC-SHA256 cloud telephony / SIP-bridge adapter.
 * Signature header: `X-Telephony-Signature` = hex HMAC-SHA256(rawBody, secret).
 */
export class GenericTelephonyAdapter implements TelephonyProviderAdapter {
  readonly id = 'generic' as const;
  readonly displayName = 'Generic Cloud SIP / WebSocket Bridge';
  readonly audioFormat: AudioFormat = { codec: 'mulaw', sampleRate: 8000, channels: 1 };

  verifyWebhookSignature(req: IncomingWebhookRequest, secret: string): boolean {
    if (!secret) return false;
    const provided = getHeaderValue(req.headers, 'x-telephony-signature').trim().replace(/^sha256=/i, '');
    if (!provided) return false;
    const expectedHex = crypto.createHmac('sha256', secret).update(req.rawBody || JSON.stringify(req.body || {}), 'utf8').digest('hex');
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expectedHex, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    // Also support direct constant-time secret match for simple internal bridges
    const s = Buffer.from(secret, 'utf8');
    return a.length === s.length && crypto.timingSafeEqual(a, s);
  }

  parseIncomingCallWebhook(body: Record<string, unknown>): IncomingCallEvent | null {
    const callId = String(body.callId || body.call_id || body.sessionId || '').trim();
    const from = String(body.from || body.callerNumber || body.caller || '').trim();
    const to = String(body.to || body.dialedNumber || body.did || '').trim();
    if (!callId || !to) return null;
    return {
      provider: 'generic',
      providerCallId: callId,
      callerNumber: from,
      dialedNumber: to,
      direction: 'inbound',
      rawEvent: String(body.event || 'call.incoming'),
    };
  }

  buildAnswerResponse(params: {
    streamWsUrl: string;
    sessionToken: string;
    tenantId: string;
    agentId: string;
    callerNumber: string;
    dialedNumber: string;
    recordingConsentEnabled?: boolean;
  }) {
    return {
      statusCode: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({
        ok: true,
        action: 'stream',
        wsUrl: `${params.streamWsUrl}${params.streamWsUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(params.sessionToken)}`,
        codec: 'mulaw',
        sampleRate: 8000,
        tenantId: params.tenantId,
        agentId: params.agentId,
        recordingConsentEnabled: Boolean(params.recordingConsentEnabled),
      }),
    };
  }

  buildRejectResponse(reason: string) {
    return {
      statusCode: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ ok: false, action: 'reject', reason }),
    };
  }

  parseMediaMessage(raw: Buffer | string): ParsedMediaEvent {
    if (Buffer.isBuffer(raw) && raw.length > 0 && raw[0] !== 0x7b /* '{' */) {
      return { type: 'media', streamId: 'default', payload: raw };
    }
    try {
      const msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')) as {
        event?: string;
        streamId?: string;
        callId?: string;
        codec?: string;
        sampleRate?: number;
        payload?: string;
        customParams?: Record<string, string>;
      };
      if (msg.event === 'start') {
        const codec = msg.codec === 'alaw' ? 'alaw' : msg.codec === 'pcm16' ? 'pcm16' : 'mulaw';
        return {
          type: 'start',
          streamId: msg.streamId || msg.callId || 'default',
          providerCallId: msg.callId || '',
          customParams: msg.customParams || {},
          format: { codec, sampleRate: msg.sampleRate || 8000, channels: 1 },
        };
      }
      if (msg.event === 'media' && msg.payload) {
        return {
          type: 'media',
          streamId: msg.streamId || 'default',
          payload: Buffer.from(msg.payload, 'base64'),
        };
      }
      if (msg.event === 'stop') {
        return { type: 'stop', streamId: msg.streamId || 'default' };
      }
      return { type: 'ignore' };
    } catch {
      return { type: 'ignore' };
    }
  }

  formatOutboundAudio(streamId: string, encodedFrame: Buffer): string {
    return JSON.stringify({
      event: 'media',
      streamId,
      payload: encodedFrame.toString('base64'),
    });
  }

  formatClearAudio(streamId: string): string {
    return JSON.stringify({
      event: 'clear',
      streamId,
    });
  }
}
