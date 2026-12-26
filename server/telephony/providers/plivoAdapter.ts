import crypto from 'crypto';
import type { AudioFormat } from '../../audioCodec.ts';
import {
  escapeXml,
  getHeaderValue,
  type IncomingCallEvent,
  type IncomingWebhookRequest,
  type ParsedMediaEvent,
  type TelephonyProviderAdapter,
} from '../providerAdapter.ts';

/**
 * Plivo Voice + Audio Streaming adapter.
 * Signature V3: HMAC-SHA256 over URL + sorted POST params + nonce, base64 encoded.
 */
export class PlivoAdapter implements TelephonyProviderAdapter {
  readonly id = 'plivo' as const;
  readonly displayName = 'Plivo Audio Streams';
  readonly audioFormat: AudioFormat = { codec: 'mulaw', sampleRate: 8000, channels: 1 };

  verifyWebhookSignature(req: IncomingWebhookRequest, authToken: string): boolean {
    if (!authToken) return false;
    const provided = getHeaderValue(req.headers, 'x-plivo-signature-v3').trim();
    const nonce = getHeaderValue(req.headers, 'x-plivo-signature-v3-nonce').trim();
    if (!provided) return false;

    const sortedParams = Object.keys(req.body || {})
      .sort()
      .map((k) => `${k}${String(req.body[k] ?? '')}`)
      .join('');
    const baseString = `${req.url}${sortedParams}${nonce ? `.${nonce}` : ''}`;
    const expected = crypto
      .createHmac('sha256', authToken)
      .update(baseString, 'utf8')
      .digest('base64');

    const providedList = provided.split(',').map((s) => s.trim()).filter(Boolean);
    const b = Buffer.from(expected);
    return providedList.some((sig) => {
      const a = Buffer.from(sig);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    });
  }

  parseIncomingCallWebhook(body: Record<string, unknown>): IncomingCallEvent | null {
    const callUuid = String(body.CallUUID || body.call_uuid || '').trim();
    const from = String(body.From || body.from || '').trim();
    const to = String(body.To || body.to || '').trim();
    if (!callUuid || !to) return null;
    return {
      provider: 'plivo',
      providerCallId: callUuid,
      callerNumber: from,
      dialedNumber: to,
      direction: String(body.Direction || 'inbound').toLowerCase().includes('outbound') ? 'outbound' : 'inbound',
      rawEvent: String(body.CallStatus || 'ringing'),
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
    const wsWithToken = `${params.streamWsUrl}${params.streamWsUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(params.sessionToken)}`;
    const notice = params.recordingConsentEnabled
      ? '<Speak>This call may be recorded for quality and service confirmation.</Speak>'
      : '';
    const extraHeaders = `tenantId=${params.tenantId},agentId=${params.agentId}`;
    const body = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Response>',
      notice,
      `<Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000" extraHeaders="${escapeXml(extraHeaders)}">${escapeXml(wsWithToken)}</Stream>`,
      '</Response>',
    ].join('');
    return { statusCode: 200, contentType: 'text/xml; charset=utf-8', body };
  }

  buildRejectResponse(reason: string) {
    return {
      statusCode: 200,
      contentType: 'text/xml; charset=utf-8',
      body: `<?xml version="1.0" encoding="UTF-8"?><Response><Speak>${escapeXml(reason)}</Speak><Hangup/></Response>`,
    };
  }

  parseMediaMessage(raw: Buffer | string): ParsedMediaEvent {
    try {
      const msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')) as {
        event?: string;
        streamId?: string;
        start?: {
          streamId?: string;
          callId?: string;
          mediaFormat?: { sampleRate?: number };
          extra_headers?: Record<string, string>;
        };
        media?: { payload?: string; timestamp?: string };
        playedStream?: { name?: string };
      };
      if (msg.event === 'start' && msg.start) {
        return {
          type: 'start',
          streamId: msg.start.streamId || msg.streamId || '',
          providerCallId: msg.start.callId || '',
          customParams: msg.start.extra_headers || {},
          format: {
            codec: 'mulaw',
            sampleRate: msg.start.mediaFormat?.sampleRate || 8000,
            channels: 1,
          },
        };
      }
      if (msg.event === 'media' && msg.media?.payload) {
        return {
          type: 'media',
          streamId: msg.streamId || '',
          payload: Buffer.from(msg.media.payload, 'base64'),
          timestamp: msg.media.timestamp,
        };
      }
      if (msg.event === 'playedStream' && msg.playedStream?.name) {
        return { type: 'mark', streamId: msg.streamId || '', name: msg.playedStream.name };
      }
      if (msg.event === 'stop') {
        return { type: 'stop', streamId: msg.streamId || '' };
      }
      return { type: 'ignore' };
    } catch {
      return { type: 'ignore' };
    }
  }

  formatOutboundAudio(streamId: string, encodedFrame: Buffer): string {
    return JSON.stringify({
      event: 'playAudio',
      media: {
        contentType: 'audio/x-mulaw',
        sampleRate: 8000,
        payload: encodedFrame.toString('base64'),
      },
      streamId,
    });
  }

  formatClearAudio(streamId: string): string {
    return JSON.stringify({
      event: 'clearAudio',
      streamId,
    });
  }
}
