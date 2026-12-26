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
 * Twilio Programmable Voice + Media Streams adapter.
 * Signature: HMAC-SHA1 over (full URL + sorted POST key/value pairs), base64 encoded.
 * Audio: G.711 mu-law, 8000 Hz, mono.
 */
export class TwilioAdapter implements TelephonyProviderAdapter {
  readonly id = 'twilio' as const;
  readonly displayName = 'Twilio Media Streams';
  readonly audioFormat: AudioFormat = { codec: 'mulaw', sampleRate: 8000, channels: 1 };

  verifyWebhookSignature(req: IncomingWebhookRequest, authToken: string): boolean {
    if (!authToken) return false;
    const provided = getHeaderValue(req.headers, 'x-twilio-signature').trim();
    if (!provided) return false;

    const params = Object.keys(req.body || {})
      .sort()
      .map((k) => `${k}${String(req.body[k] ?? '')}`)
      .join('');
    const expected = crypto
      .createHmac('sha1', authToken)
      .update(req.url + params, 'utf8')
      .digest('base64');

    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  parseIncomingCallWebhook(body: Record<string, unknown>): IncomingCallEvent | null {
    const callSid = String(body.CallSid || '').trim();
    const from = String(body.From || '').trim();
    const to = String(body.To || body.Called || '').trim();
    if (!callSid || !to) return null;
    return {
      provider: 'twilio',
      providerCallId: callSid,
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
    greetingText?: string;
    recordingConsentEnabled?: boolean;
    recordingCallbackUrl?: string;
  }) {
    const consentNotice = params.recordingConsentEnabled
      ? `<Say>This call may be recorded for quality and service confirmation.</Say>`
      : '';
    const body = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Response>',
      consentNotice,
      `<Connect>`,
      `<Stream url="${escapeXml(params.streamWsUrl)}">`,
      `<Parameter name="token" value="${escapeXml(params.sessionToken)}" />`,
      `<Parameter name="tenantId" value="${escapeXml(params.tenantId)}" />`,
      `<Parameter name="agentId" value="${escapeXml(params.agentId)}" />`,
      `<Parameter name="callerNumber" value="${escapeXml(params.callerNumber)}" />`,
      `<Parameter name="dialedNumber" value="${escapeXml(params.dialedNumber)}" />`,
      `</Stream>`,
      `</Connect>`,
      '</Response>',
    ].join('');
    return { statusCode: 200, contentType: 'text/xml; charset=utf-8', body };
  }

  buildRejectResponse(reason: string) {
    return {
      statusCode: 200,
      contentType: 'text/xml; charset=utf-8',
      body: `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${escapeXml(reason)}</Say><Hangup/></Response>`,
    };
  }

  parseMediaMessage(raw: Buffer | string): ParsedMediaEvent {
    try {
      const msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')) as {
        event?: string;
        streamSid?: string;
        start?: {
          streamSid?: string;
          callSid?: string;
          customParameters?: Record<string, string>;
          mediaFormat?: { encoding?: string; sampleRate?: number };
        };
        media?: { payload?: string; track?: string; timestamp?: string };
        mark?: { name?: string };
      };
      if (msg.event === 'start' && msg.start) {
        return {
          type: 'start',
          streamId: msg.streamSid || msg.start.streamSid || '',
          providerCallId: msg.start.callSid || '',
          customParams: msg.start.customParameters || {},
          format: {
            codec: 'mulaw',
            sampleRate: msg.start.mediaFormat?.sampleRate || 8000,
            channels: 1,
          },
        };
      }
      if (msg.event === 'media' && msg.media?.payload) {
        if (msg.media.track && msg.media.track !== 'inbound') return { type: 'ignore' };
        return {
          type: 'media',
          streamId: msg.streamSid || '',
          payload: Buffer.from(msg.media.payload, 'base64'),
          timestamp: msg.media.timestamp,
        };
      }
      if (msg.event === 'mark' && msg.mark?.name) {
        return { type: 'mark', streamId: msg.streamSid || '', name: msg.mark.name };
      }
      if (msg.event === 'stop') {
        return { type: 'stop', streamId: msg.streamSid || '' };
      }
      return { type: 'ignore' };
    } catch {
      return { type: 'ignore' };
    }
  }

  formatOutboundAudio(streamId: string, encodedFrame: Buffer): string {
    return JSON.stringify({
      event: 'media',
      streamSid: streamId,
      media: {
        payload: encodedFrame.toString('base64'),
      },
    });
  }

  formatClearAudio(streamId: string): string {
    return JSON.stringify({
      event: 'clear',
      streamSid: streamId,
    });
  }
}
