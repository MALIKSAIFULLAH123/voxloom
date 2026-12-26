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
 * Telnyx Call Control v2 + Media Streaming adapter.
 * Signature: Ed25519 over `${timestamp}|${rawBody}` verified with Telnyx public key.
 * Supports raw 32-byte base64 public key or PEM SPKI public key.
 */
export class TelnyxAdapter implements TelephonyProviderAdapter {
  readonly id = 'telnyx' as const;
  readonly displayName = 'Telnyx Call Control';
  readonly audioFormat: AudioFormat = { codec: 'mulaw', sampleRate: 8000, channels: 1 };

  verifyWebhookSignature(req: IncomingWebhookRequest, publicKeyInput: string): boolean {
    if (!publicKeyInput) return false;
    const signatureB64 = getHeaderValue(req.headers, 'telnyx-signature-ed25519').trim();
    const timestamp = getHeaderValue(req.headers, 'telnyx-timestamp').trim();
    if (!signatureB64 || !timestamp) return false;

    // Strictly require numeric Unix seconds timestamp and reject stale replay (> 5 minutes skew)
    const tsNum = Number(timestamp);
    if (!/^\d+$/.test(timestamp) || !Number.isFinite(tsNum)) return false;
    const skewSec = Math.abs(Date.now() / 1000 - tsNum);
    if (skewSec > 300) return false;

    try {
      let keyObj: crypto.KeyObject;
      if (publicKeyInput.includes('BEGIN PUBLIC KEY')) {
        keyObj = crypto.createPublicKey(publicKeyInput);
      } else {
        const rawKey = Buffer.from(publicKeyInput.trim(), 'base64');
        if (rawKey.length !== 32) return false;
        // Wrap raw 32-byte Ed25519 public key into DER SubjectPublicKeyInfo header
        const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
        keyObj = crypto.createPublicKey({
          key: Buffer.concat([spkiPrefix, rawKey]),
          format: 'der',
          type: 'spki',
        });
      }
      const signedPayload = Buffer.from(`${timestamp}|${req.rawBody}`, 'utf8');
      const sig = Buffer.from(signatureB64, 'base64');
      return crypto.verify(null, signedPayload, keyObj, sig);
    } catch {
      return false;
    }
  }

  parseIncomingCallWebhook(body: Record<string, unknown>): IncomingCallEvent | null {
    const data = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : body;
    const eventType = String(data.event_type || body.event_type || 'call.initiated');
    const payload =
      data.payload && typeof data.payload === 'object'
        ? (data.payload as Record<string, unknown>)
        : data;
    const callControlId = String(payload.call_control_id || payload.call_session_id || '').trim();
    const from = String(payload.from || '').trim();
    const to = String(payload.to || '').trim();
    if (!callControlId || !to) return null;
    return {
      provider: 'telnyx',
      providerCallId: callControlId,
      callerNumber: from,
      dialedNumber: to,
      direction: String(payload.direction || 'incoming').toLowerCase().includes('out') ? 'outbound' : 'inbound',
      rawEvent: eventType,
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
    return {
      statusCode: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({
        ok: true,
        provider: 'telnyx',
        actions: [
          {
            command: 'answer',
            stream_url: wsWithToken,
            stream_track: 'inbound_track',
            stream_bidirectional_mode: 'rtp',
            stream_bidirectional_codec: 'PCMU',
            client_state: Buffer.from(
              JSON.stringify({
                tenantId: params.tenantId,
                agentId: params.agentId,
                callerNumber: params.callerNumber,
                dialedNumber: params.dialedNumber,
                consent: Boolean(params.recordingConsentEnabled),
              })
            ).toString('base64'),
          },
        ],
      }),
    };
  }

  buildRejectResponse(reason: string) {
    return {
      statusCode: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ ok: false, action: 'hangup', reason }),
    };
  }

  parseMediaMessage(raw: Buffer | string): ParsedMediaEvent {
    try {
      const msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')) as {
        event?: string;
        stream_id?: string;
        start?: {
          call_control_id?: string;
          media_format?: { sample_rate?: number };
          custom_parameters?: Record<string, string>;
        };
        media?: { payload?: string; timestamp?: string; track?: string };
        mark?: { name?: string };
      };
      if (msg.event === 'start') {
        return {
          type: 'start',
          streamId: msg.stream_id || '',
          providerCallId: msg.start?.call_control_id || '',
          customParams: msg.start?.custom_parameters || {},
          format: {
            codec: 'mulaw',
            sampleRate: msg.start?.media_format?.sample_rate || 8000,
            channels: 1,
          },
        };
      }
      if (msg.event === 'media' && msg.media?.payload) {
        if (msg.media.track && msg.media.track !== 'inbound' && msg.media.track !== 'inbound_track') {
          return { type: 'ignore' };
        }
        return {
          type: 'media',
          streamId: msg.stream_id || '',
          payload: Buffer.from(msg.media.payload, 'base64'),
          timestamp: msg.media.timestamp,
        };
      }
      if (msg.event === 'mark' && msg.mark?.name) {
        return { type: 'mark', streamId: msg.stream_id || '', name: msg.mark.name };
      }
      if (msg.event === 'stop') {
        return { type: 'stop', streamId: msg.stream_id || '' };
      }
      return { type: 'ignore' };
    } catch {
      return { type: 'ignore' };
    }
  }

  formatOutboundAudio(streamId: string, encodedFrame: Buffer): string {
    return JSON.stringify({
      event: 'media',
      stream_id: streamId,
      media: {
        payload: encodedFrame.toString('base64'),
      },
    });
  }

  formatClearAudio(streamId: string): string {
    return JSON.stringify({
      event: 'clear',
      stream_id: streamId,
    });
  }

  async answerCallViaRest(params: {
    callControlId: string;
    apiKey: string;
    streamWsUrl: string;
    sessionToken: string;
    tenantId: string;
    agentId: string;
    callerNumber: string;
    dialedNumber: string;
    recordingConsentEnabled?: boolean;
    fetchImpl?: typeof fetch;
  }): Promise<{ ok: boolean; status?: number; error?: string }> {
    const f = params.fetchImpl ?? fetch;
    const wsWithToken = `${params.streamWsUrl}${params.streamWsUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(params.sessionToken)}`;
    const clientState = Buffer.from(
      JSON.stringify({
        tenantId: params.tenantId,
        agentId: params.agentId,
        callerNumber: params.callerNumber,
        dialedNumber: params.dialedNumber,
        consent: Boolean(params.recordingConsentEnabled),
      })
    ).toString('base64');
    try {
      const res = await f(
        `https://api.telnyx.com/v2/calls/${encodeURIComponent(params.callControlId)}/actions/answer`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            stream_url: wsWithToken,
            stream_track: 'inbound_track',
            stream_bidirectional_mode: 'rtp',
            stream_bidirectional_codec: 'PCMU',
            client_state: clientState,
          }),
        }
      );
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return { ok: false, status: res.status, error: `Telnyx answer HTTP ${res.status}: ${text.slice(0, 140)}` };
      }
      return { ok: true, status: res.status };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Telnyx REST answer failed.' };
    }
  }

  async hangupCallViaRest(params: {
    callControlId: string;
    apiKey: string;
    fetchImpl?: typeof fetch;
  }): Promise<{ ok: boolean; status?: number; error?: string }> {
    const f = params.fetchImpl ?? fetch;
    try {
      const res = await f(
        `https://api.telnyx.com/v2/calls/${encodeURIComponent(params.callControlId)}/actions/hangup`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        }
      );
      if (!res.ok) {
        return { ok: false, status: res.status, error: `Telnyx hangup HTTP ${res.status}` };
      }
      return { ok: true, status: res.status };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Telnyx REST hangup failed.' };
    }
  }
}
