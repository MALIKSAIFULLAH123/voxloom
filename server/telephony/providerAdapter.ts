import type { AudioFormat } from '../audioCodec.ts';

export type TelephonyProviderId = 'twilio' | 'telnyx' | 'plivo' | 'generic';

export interface IncomingWebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  rawBody: string;
  body: Record<string, unknown>;
  url: string;
  method: string;
}

export interface IncomingCallEvent {
  provider: TelephonyProviderId;
  providerCallId: string;
  callerNumber: string;
  dialedNumber: string;
  direction: 'inbound' | 'outbound';
  rawEvent: string;
}

export type ParsedMediaEvent =
  | { type: 'start'; streamId: string; providerCallId: string; customParams: Record<string, string>; format: AudioFormat }
  | { type: 'media'; streamId: string; payload: Buffer; timestamp?: string }
  | { type: 'mark'; streamId: string; name: string }
  | { type: 'stop'; streamId: string; reason?: string }
  | { type: 'ignore' };

export interface TelephonyProviderAdapter {
  readonly id: TelephonyProviderId;
  readonly displayName: string;
  readonly audioFormat: AudioFormat;
  verifyWebhookSignature(req: IncomingWebhookRequest, secretOrPublicKey: string): boolean;
  parseIncomingCallWebhook(body: Record<string, unknown>): IncomingCallEvent | null;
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
  }): { statusCode: number; contentType: string; body: string };
  buildRejectResponse(reason: string): { statusCode: number; contentType: string; body: string };
  parseMediaMessage(raw: Buffer | string): ParsedMediaEvent;
  formatOutboundAudio(streamId: string, encodedFrame: Buffer): string;
  formatClearAudio(streamId: string): string;
  formatHangup?(streamId: string): string;
}

export function getHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? (v[0] || '') : (v || '');
    }
  }
  return '';
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
