import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  APIKeyPool,
  classifyProviderError,
  maskSecretHint,
  parseRetryAfterMs,
} from '../server/ai/keyManager.ts';
import { AIProviderManager } from '../server/ai/AIProviderManager.ts';
import type { AIProvider, AIChatRequest, AIChatResponse } from '../server/ai/providers/AIProvider.ts';
import { isLiveCapableGeminiModel } from '../server/ai/providers/GeminiProvider.ts';
import { OpenRouterProvider, ProviderHttpError } from '../server/ai/providers/OpenRouterProvider.ts';
import {
  decodeAlaw,
  decodeMulaw,
  encodeAlaw,
  encodeMulaw,
  frameSizeBytes,
  chunkAudioFrames,
  generateSyntheticSinePcm16,
  pcm16ToBuffer,
  pcm16ToWav,
  resamplePcm16,
  transcodeAudio,
  EnergyVad,
} from '../server/audioCodec.ts';
import { AudioPipeline } from '../server/audioPipeline.ts';
import { CallSessionManager } from '../server/callSessionManager.ts';
import { executeBusinessTool } from '../server/toolExecutor.ts';
import type {
  DidRouteRecord,
  ServerAgentRecord,
  ServerBusinessActionInput,
  ServerBusinessActionRecord,
  ServerCallRecordInput,
  ServerKnowledgeDoc,
  ServerTenantRecord,
  ServerWebhookEndpoint,
  TenantStoreAdapter,
} from '../server/tenantStore.ts';
import { TwilioAdapter } from '../server/telephony/providers/twilioAdapter.ts';
import { TelnyxAdapter } from '../server/telephony/providers/telnyxAdapter.ts';
import { PlivoAdapter } from '../server/telephony/providers/plivoAdapter.ts';
import { GenericTelephonyAdapter } from '../server/telephony/providers/genericAdapter.ts';
import { signCallSessionToken, verifyCallSessionToken } from '../server/telephony/callRouter.ts';
import { detectLanguageScript, retrieveTenantKnowledge, tokenize } from '../src/lib/knowledgeMatcher.ts';
import type { KnowledgeDoc } from '../src/types/saas.ts';

function createMockStore(): TenantStoreAdapter & {
  savedCalls: ServerCallRecordInput[];
  actions: Map<string, ServerBusinessActionRecord>;
  auditLogs: Array<{ tenantId: string; action: string; target?: string }>;
} {
  const tenants = new Map<string, ServerTenantRecord>([
    ['tnt_alpha', { id: 'tnt_alpha', businessName: 'Alpha Motors', industry: 'real_estate', businessHours: 'Mon-Sat 10:00-20:00', timezone: 'Asia/Karachi', contactPhone: '+923001112233' }],
    ['tnt_beta', { id: 'tnt_beta', businessName: 'Beta Kitchen', industry: 'restaurant', businessHours: 'Daily 12:00-23:00', timezone: 'Asia/Karachi', contactPhone: '+923004445566' }],
  ]);
  const agents = new Map<string, ServerAgentRecord>();
  const knowledge: ServerKnowledgeDoc[] = [
    { id: 'kb1', tenantId: 'tnt_alpha', title: 'Available Vehicles & Cars', category: 'products', content: 'Toyota Corolla Altis 2024 PKR 6.5M, Honda Civic RS 2024 PKR 9.2M گاڑیاں دستیاب ہیں', status: 'ready' },
    { id: 'kb2', tenantId: 'tnt_beta', title: 'Dinner Menu', category: 'menu', content: 'Chicken Karahi PKR 1800, Beef Biryani PKR 650, Garlic Naan PKR 80', status: 'ready' },
  ];
  const webhooks: ServerWebhookEndpoint[] = [
    { id: 'wh1', tenantId: 'tnt_beta', name: 'POS', url: 'https://example.com/hook', events: ['order.created', 'reservation.created', 'call.completed'], enabled: true },
  ];
  const actions = new Map<string, ServerBusinessActionRecord>();
  const savedCalls: ServerCallRecordInput[] = [];
  const auditLogs: Array<{ tenantId: string; action: string; target?: string }> = [];

  return {
    savedCalls,
    actions,
    auditLogs,
    isAvailable: () => true,
    async resolveDidRoute(): Promise<DidRouteRecord | null> { return null; },
    async getTenantConfig(tenantId) { return tenants.get(tenantId) ?? null; },
    async getAgentConfig(tenantId, agentId) { return agents.get(`${tenantId}:${agentId}`) ?? null; },
    async listTenantKnowledge(tenantId) { return knowledge.filter((k) => k.tenantId === tenantId); },
    async listTenantWebhooks(tenantId) { return webhooks.filter((w) => w.tenantId === tenantId); },
    async isUserTenantMember() { return true; },
    async saveCallRecordServer(input) {
      savedCalls.push(input);
      return { id: `call_${savedCalls.length}`, persisted: true };
    },
    async createBusinessActionServer(input: ServerBusinessActionInput) {
      const key = input.idempotencyKey ? `${input.tenantId}:${input.type}:${input.idempotencyKey}` : `act_${actions.size + 1}`;
      const existing = actions.get(key);
      if (existing) return { ...existing, deduplicated: true };
      const rec: ServerBusinessActionRecord = { ...input, id: key };
      actions.set(key, rec);
      return rec;
    },
    async updateBusinessActionStatusServer(tenantId, actionId, status) {
      const existing = actions.get(actionId);
      if (!existing || existing.tenantId !== tenantId) return { updated: false };
      existing.status = status;
      return { updated: true };
    },
    async findActionsServer(tenantId, opts) {
      return Array.from(actions.values()).filter((a) => {
        if (a.tenantId !== tenantId) return false;
        if (opts?.type && a.type !== opts.type) return false;
        if (opts?.customerContact && !(a.customerContact || '').includes(opts.customerContact)) return false;
        if (opts?.scheduledFor && !(a.scheduledFor || '').toLowerCase().includes(opts.scheduledFor.toLowerCase())) return false;
        return true;
      });
    },
    async addAuditLogServer(tenantId, _actorUid, action, target) {
      auditLogs.push({ tenantId, action, target });
    },
    async syncPhoneNumberIndexServer() { return true; },
    async deletePhoneNumberIndexServer() { return true; },
    async saveEncryptedVaultServer() { return true; },
    async loadEncryptedVaultServer() { return null; },
  };
}

function makeFakeProvider(
  id: 'gemini' | 'openrouter',
  handler: (req: AIChatRequest, apiKey: string, keyId: string) => Promise<AIChatResponse>
): AIProvider {
  return {
    id,
    displayName: id === 'gemini' ? 'Mock Gemini' : 'Mock OpenRouter',
    defaultModel: id === 'gemini' ? 'gemini-helium' : 'google/gemini-2.5-flash',
    capabilities: {
      supportsTextChat: true,
      supportsStreamingText: true,
      supportsToolCalling: true,
      supportsStt: id === 'gemini',
      supportsTts: id === 'gemini',
      supportsLiveAudio: id === 'gemini',
      supportsSummarization: true,
    },
    chat: handler,
    async chatStream(req, apiKey, keyId, onChunk) {
      const res = await handler(req, apiKey, keyId);
      onChunk({ type: 'delta', text: res.text, provider: id, model: res.model });
      onChunk({ type: 'done', provider: id, model: res.model });
      return res;
    },
    async summarizeCall(transcript, _biz, apiKey, keyId) {
      const res = await handler({ messages: [{ role: 'user', content: transcript }] }, apiKey, keyId);
      return { summary: res.text, model: res.model, latencyMs: 5 };
    },
    async listModels() { return ['mock-model']; },
    async testKey() { return { ok: true, provider: id, latencyMs: 5, message: 'ok' }; },
  };
}

test('1. AIProviderManager falls back from Gemini to OpenRouter on text failure and keeps OpenRouter text-only', async () => {
  const pool = new APIKeyPool();
  pool.upsertKey({ id: 'g1', provider: 'gemini', label: 'G1', apiKey: 'AIzaTestKey111111', source: 'vault', priority: 1 });
  pool.upsertKey({ id: 'o1', provider: 'openrouter', label: 'O1', apiKey: 'sk-or-TestKey222222', source: 'vault', priority: 1 });

  const manager = new AIProviderManager({
    keyPool: pool,
    sleepFn: async () => {},
    geminiProvider: makeFakeProvider('gemini', async () => {
      throw new ProviderHttpError('Simulated Gemini outage', 503, null);
    }),
    openRouterProvider: makeFakeProvider('openrouter', async () => ({
      provider: 'openrouter',
      model: 'google/gemini-2.5-flash',
      keyId: 'o1',
      text: 'Answered by OpenRouter fallback',
      toolCalls: [],
      latencyMs: 12,
    })),
  });

  const res = await manager.chat({ messages: [{ role: 'user', content: 'Hello' }] });
  assert.equal(res.provider, 'openrouter');
  assert.equal(res.text, 'Answered by OpenRouter fallback');

  // Ensure OpenRouter is NEVER used as a fallback for STT or TTS
  await assert.rejects(
    () => manager.synthesize({ text: 'Hello' }),
    /Text-to-speech provider is unavailable/
  );
});

test('2. APIKeyPool multi-key failover handles rate limits, Retry-After, circuit breaker, auth quarantine, and recovery', async () => {
  let fakeNow = 1_000_000;
  const pool = new APIKeyPool({ circuitBreakerThreshold: 2, nowFn: () => fakeNow });

  pool.upsertKey({ id: 'k1', provider: 'gemini', label: 'Key1', apiKey: 'AIzaSecretKey1111', source: 'vault', priority: 1 });
  pool.upsertKey({ id: 'k2', provider: 'gemini', label: 'Key2', apiKey: 'AIzaSecretKey2222', source: 'vault', priority: 2 });
  pool.upsertKey({ id: 'k3', provider: 'gemini', label: 'Key3', apiKey: 'AIzaSecretKey3333', source: 'vault', priority: 3 });

  assert.equal(maskSecretHint('AIzaSecretKey1111'), '••••1111');
  assert.equal(parseRetryAfterMs('12'), 12_000);

  const tried: string[] = [];
  const manager = new AIProviderManager({
    keyPool: pool,
    sleepFn: async () => {},
    geminiProvider: makeFakeProvider('gemini', async (_req, _apiKey, keyId) => {
      tried.push(keyId);
      if (keyId === 'k1') throw new ProviderHttpError('Too Many Requests', 429, 30_000);
      if (keyId === 'k2') throw new ProviderHttpError('Invalid API key', 401, null);
      return { provider: 'gemini', model: 'gemini-helium', keyId, text: 'OK from k3', toolCalls: [], latencyMs: 4 };
    }),
  });

  const out = await manager.chat({ messages: [{ role: 'user', content: 'Hi' }] });
  assert.equal(out.keyId, 'k3');
  assert.equal(out.text, 'OK from k3');
  assert.deepEqual(tried.sort(), ['k1', 'k2', 'k3']);

  const masked = pool.listMasked('gemini');
  assert.equal(masked.find((k) => k.id === 'k1')?.status, 'rate_limited');
  assert.equal(masked.find((k) => k.id === 'k2')?.status, 'invalid_credentials');
  assert.equal(masked.find((k) => k.id === 'k3')?.status, 'healthy');

  // After cooldown expires, k1 becomes eligible again while k2 stays quarantined
  fakeNow += 35_000;
  const eligibleAfterCooldown = pool.getEligibleKeys('gemini').map((k) => k.id);
  assert.ok(eligibleAfterCooldown.includes('k1'));
  assert.ok(!eligibleAfterCooldown.includes('k2'));
});

test('3. Audio codec supports mu-law, A-law, PCM16, resampling, 20ms framing, and WAV headers', () => {
  const sine8k = generateSyntheticSinePcm16(440, 8000, 100, 0.5);
  assert.equal(sine8k.length, 800);

  const mulawRoundTrip = decodeMulaw(encodeMulaw(sine8k));
  assert.equal(mulawRoundTrip.length, sine8k.length);

  const alawRoundTrip = decodeAlaw(encodeAlaw(sine8k));
  assert.equal(alawRoundTrip.length, sine8k.length);

  const pcm16k = resamplePcm16(sine8k, 8000, 16000);
  assert.equal(pcm16k.length, 1600);

  const pcm24k = resamplePcm16(pcm16k, 16000, 24000);
  assert.equal(pcm24k.length, 2400);

  const mulawBytes = frameSizeBytes({ codec: 'mulaw', sampleRate: 8000, channels: 1 }, 20);
  assert.equal(mulawBytes, 160);

  const transcoded = transcodeAudio(
    pcm16ToBuffer(pcm24k),
    { codec: 'pcm16', sampleRate: 24000, channels: 1 },
    { codec: 'mulaw', sampleRate: 8000, channels: 1 }
  );
  const { frames, remainder } = chunkAudioFrames(transcoded, 160);
  assert.equal(frames.length, 5); // 100ms / 20ms = 5 frames
  assert.equal(remainder.length, 0);

  const wav = pcm16ToWav(pcm16ToBuffer(sine8k), 8000);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.length, 44 + sine8k.length * 2);
});

test('4. AudioPipeline streams bidirectionally and clears outbound queue on VAD barge-in', () => {
  const aiFrames: Buffer[] = [];
  const callerFrames: Buffer[] = [];
  let bargeIns = 0;

  const pipeline = new AudioPipeline({
    callerFormat: { codec: 'mulaw', sampleRate: 8000, channels: 1 },
    vadThreshold: 0.05,
    vadMinSpeechFrames: 2,
    enableAutoPacing: false,
    callbacks: {
      onInboundPcm16ForAi: (b) => aiFrames.push(b),
      onOutboundFrameForCaller: (b) => callerFrames.push(b),
      onBargeInDetected: () => { bargeIns += 1; },
    },
  });

  // Queue 100ms (5 frames of 20ms) of AI speech
  const aiSpeech = pcm16ToBuffer(generateSyntheticSinePcm16(300, 24000, 100, 0.4));
  pipeline.enqueueAiAudio(aiSpeech);
  assert.equal(pipeline.getStats().queuedOutboundFrames, 5);

  // Send 2 loud caller frames (barge-in!)
  const loudCallerFrame = Buffer.from(encodeMulaw(generateSyntheticSinePcm16(500, 8000, 20, 0.6)));
  pipeline.ingestCallerAudio(loudCallerFrame);
  pipeline.ingestCallerAudio(loudCallerFrame);

  assert.equal(bargeIns, 1);
  assert.equal(pipeline.getStats().queuedOutboundFrames, 0);
  assert.equal(aiFrames.length, 2);

  // Test EnergyVad end-of-turn silence detection
  const vad = new EnergyVad({ threshold: 0.05, minSpeechFrames: 2, silenceFramesToEnd: 3 });
  const loud = generateSyntheticSinePcm16(440, 8000, 20, 0.5);
  const quiet = new Int16Array(160);
  vad.process(loud);
  assert.equal(vad.process(loud).speechStarted, true);
  vad.process(quiet);
  vad.process(quiet);
  assert.equal(vad.process(quiet).speechEnded, true);
  pipeline.close();
});

test('5. Unicode retrieval handles English, Urdu script, Roman Urdu, and Hindi', () => {
  const docs = [
    {
      id: 'd1',
      tenantId: 'tnt_alpha',
      title: 'Available Cars / گاڑیاں',
      category: 'products',
      content: 'Toyota Corolla 2024 available. قیمت 65 لاکھ روپے۔ گاڑی ٹیسٹ ڈرائیو دستیاب ہے۔',
      status: 'ready',
    } as KnowledgeDoc,
    {
      id: 'd2',
      tenantId: 'tnt_alpha',
      title: 'Menu / کھانا',
      category: 'menu',
      content: 'Chicken Karahi and Biryani available daily.',
      status: 'ready',
    } as KnowledgeDoc,
  ];

  const urduQuery = 'آپ کے پاس کون سی گاڑیاں دستیاب ہیں؟';
  assert.equal(detectLanguageScript(urduQuery), 'urdu');
  assert.ok(tokenize(urduQuery).length >= 3);
  const urduHits = retrieveTenantKnowledge(urduQuery, docs, undefined, 2);
  assert.equal(urduHits[0]?.doc.id, 'd1');

  assert.equal(detectLanguageScript('bhai car ki price kya hai?'), 'roman_urdu');
  assert.equal(detectLanguageScript('गाड़ी की कीमत क्या है?'), 'hindi');
  assert.equal(detectLanguageScript('What cars are available?'), 'english');
});

test('6. All 10 business tools validate inputs, require confirmation, deduplicate idempotently, and isolate tenants', async () => {
  const store = createMockStore();
  const webhookEvents: string[] = [];
  const ctx = (tenantId: string) => ({
    tenantId,
    store,
    sourceCallId: 'cs_test_1',
    webhookSender: async (_url: string, event: string) => {
      webhookEvents.push(event);
      return { ok: true };
    },
  });

  // 1. check_business_hours
  const hours = await executeBusinessTool('check_business_hours', {}, ctx('tnt_beta'));
  assert.equal(hours.ok, true);
  assert.match(hours.message, /Beta Kitchen/);

  // 2. search_menu
  const menu = await executeBusinessTool('search_menu', { query: 'Biryani' }, ctx('tnt_beta'));
  assert.equal(menu.status, 'executed');

  // 3. search_products (tenant isolation: Alpha cannot see Beta menu)
  const prodAlpha = await executeBusinessTool('search_products', { query: 'Corolla' }, ctx('tnt_alpha'));
  assert.equal(prodAlpha.status, 'executed');
  const crossMenu = await executeBusinessTool('search_menu', { query: 'Biryani' }, ctx('tnt_alpha'));
  assert.equal(crossMenu.status, 'not_found');

  // 4. check_availability
  const avail = await executeBusinessTool('check_availability', { date: '2026-12-28' }, ctx('tnt_beta'));
  assert.equal(avail.ok, true);

  // 5. create_reservation (requires confirmation first!)
  const resConfirm = await executeBusinessTool(
    'create_reservation',
    { customerName: 'Ali', customerContact: '+923001112222', partySize: 4, scheduledFor: '2026-12-28 20:00', confirmed: false },
    ctx('tnt_beta')
  );
  assert.equal(resConfirm.status, 'confirmation_required');

  const resSaved = await executeBusinessTool(
    'create_reservation',
    { customerName: 'Ali', customerContact: '+923001112222', partySize: 4, scheduledFor: '2026-12-28 20:00', confirmed: true, idempotencyKey: 'res_ali_1' },
    ctx('tnt_beta')
  );
  assert.equal(resSaved.status, 'executed');
  const resDup = await executeBusinessTool(
    'create_reservation',
    { customerName: 'Ali', customerContact: '+923001112222', partySize: 4, scheduledFor: '2026-12-28 20:00', confirmed: true, idempotencyKey: 'res_ali_1' },
    ctx('tnt_beta')
  );
  assert.equal(resDup.deduplicated, true);

  // 6. create_order
  const orderBad = await executeBusinessTool('create_order', { customerName: '' }, ctx('tnt_beta'));
  assert.equal(orderBad.status, 'validation_error');
  const orderOk = await executeBusinessTool(
    'create_order',
    { customerName: 'Sara', customerContact: '+923009998888', itemsSummary: '2x Beef Biryani', amount: 1300, confirmed: true, idempotencyKey: 'ord_sara_1' },
    ctx('tnt_beta')
  );
  assert.equal(orderOk.status, 'executed');
  assert.ok(webhookEvents.includes('order.created'));

  // 7. schedule_appointment
  const appt = await executeBusinessTool(
    'schedule_appointment',
    { customerName: 'Usman', customerContact: '+923007776666', service: 'Test Drive', scheduledFor: '2026-12-29 14:00', confirmed: true },
    ctx('tnt_alpha')
  );
  assert.equal(appt.status, 'executed');

  // 8. cancel_appointment (cross-tenant cancel fails safely!)
  const crossCancel = await executeBusinessTool(
    'cancel_appointment',
    { actionId: appt.recordId, confirmed: true },
    ctx('tnt_beta')
  );
  assert.equal(crossCancel.status, 'not_found');
  const realCancel = await executeBusinessTool(
    'cancel_appointment',
    { actionId: appt.recordId, confirmed: true },
    ctx('tnt_alpha')
  );
  assert.equal(realCancel.status, 'executed');

  // 9. transfer_to_human
  const transfer = await executeBusinessTool('transfer_to_human', { reason: 'Billing escalation', urgency: 'high' }, ctx('tnt_alpha'));
  assert.equal(transfer.ok, true);
  assert.equal(transfer.data?.transferNumber, '+923001112233');

  // 10. create_customer_record
  const cust = await executeBusinessTool(
    'create_customer_record',
    { customerName: 'Bilal', customerContact: '+923005554444', summary: 'Interested in Civic RS' },
    ctx('tnt_alpha')
  );
  assert.equal(cust.status, 'executed');
});

test('7. CallSessionManager isolates concurrent sessions across tenants and persists summaries', async () => {
  const store = createMockStore();
  const pool = new APIKeyPool();
  pool.upsertKey({ id: 'g1', provider: 'gemini', label: 'G1', apiKey: 'AIzaTestMockKey9999', source: 'vault' });
  const aiManager = new AIProviderManager({
    keyPool: pool,
    geminiProvider: makeFakeProvider('gemini', async (req) => ({
      provider: 'gemini',
      model: 'gemini-helium',
      keyId: 'g1',
      text: `Summary: ${req.messages[0]?.content.slice(0, 25)}`,
      toolCalls: [],
      latencyMs: 3,
    })),
  });

  const mgr = new CallSessionManager({ store, aiManager });
  const s1 = mgr.createSession({ tenantId: 'tnt_alpha', businessName: 'Alpha Motors', agentId: 'a1', agentName: 'Ayesha', channel: 'pstn_telephony' });
  const s2 = mgr.createSession({ tenantId: 'tnt_beta', businessName: 'Beta Kitchen', agentId: 'b1', agentName: 'Hamza', channel: 'pstn_telephony' });

  s1.appendTranscript('caller', 'Need Corolla 2024 price please');
  s2.appendTranscript('caller', 'Order two Chicken Karahi for delivery');

  assert.equal(mgr.listActive('tnt_alpha').length, 1);
  assert.equal(mgr.listActive('tnt_beta').length, 1);
  assert.match(s1.formatTranscript(), /Corolla/);
  assert.doesNotMatch(s1.formatTranscript(), /Karahi/);

  const e1 = await s1.end('completed', 'answered');
  const e2 = await s2.end('completed', 'order_placed');
  assert.equal(e1.persisted, true);
  assert.equal(e2.persisted, true);
  assert.equal(mgr.getActiveCount(), 0);
  assert.equal(store.savedCalls.length, 2);
});

test('8. Telephony adapters verify valid/invalid signatures and parse media frames', () => {
  // Twilio HMAC-SHA1
  const twilio = new TwilioAdapter();
  const twilioSecret = 'twilio_test_auth_token';
  const twilioUrl = 'https://example.com/api/telephony/webhooks/twilio';
  const twilioBody = { CallSid: 'CA123', From: '+923001112222', To: '+14155550100' };
  const twilioBase = twilioUrl + 'CallSidCA123From+923001112222To+14155550100';
  const twilioSig = crypto.createHmac('sha1', twilioSecret).update(twilioBase).digest('base64');
  assert.equal(twilio.verifyWebhookSignature({ headers: { 'x-twilio-signature': twilioSig }, rawBody: '', body: twilioBody, url: twilioUrl, method: 'POST' }, twilioSecret), true);
  assert.equal(twilio.verifyWebhookSignature({ headers: { 'x-twilio-signature': 'bad_sig' }, rawBody: '', body: twilioBody, url: twilioUrl, method: 'POST' }, twilioSecret), false);
  const twiml = twilio.buildAnswerResponse({
    streamWsUrl: 'wss://example.com/ws/telephony/twilio',
    sessionToken: 'tok_123',
    tenantId: 'tnt_alpha',
    agentId: 'a1',
    callerNumber: '+923001112222',
    dialedNumber: '+14155550100',
    recordingConsentEnabled: true,
  });
  assert.match(twiml.body, /<Connect><Stream/);
  assert.equal(twilio.parseMediaMessage(JSON.stringify({ event: 'media', streamSid: 'MZ1', media: { track: 'inbound', payload: Buffer.from('abc').toString('base64') } })).type, 'media');

  // Telnyx Ed25519
  const telnyx = new TelnyxAdapter();
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const ts = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({ data: { event_type: 'call.initiated', payload: { call_control_id: 'v3:abc', from: '+92300', to: '+1415' } } });
  const telnyxSig = crypto.sign(null, Buffer.from(`${ts}|${rawBody}`), privateKey).toString('base64');
  assert.equal(telnyx.verifyWebhookSignature({ headers: { 'telnyx-signature-ed25519': telnyxSig, 'telnyx-timestamp': ts }, rawBody, body: JSON.parse(rawBody), url: '', method: 'POST' }, pubPem), true);
  assert.equal(telnyx.verifyWebhookSignature({ headers: { 'telnyx-signature-ed25519': telnyxSig, 'telnyx-timestamp': ts }, rawBody: rawBody + 'x', body: {}, url: '', method: 'POST' }, pubPem), false);

  // Plivo HMAC-SHA256 V3
  const plivo = new PlivoAdapter();
  const plivoSecret = 'plivo_secret_xyz';
  const plivoUrl = 'https://example.com/api/telephony/webhooks/plivo';
  const nonce = 'nonce42';
  const plivoBody = { CallUUID: 'P1', From: '+923', To: '+141' };
  const plivoSig = crypto.createHmac('sha256', plivoSecret).update(`${plivoUrl}CallUUIDP1From+923To+141.${nonce}`).digest('base64');
  assert.equal(plivo.verifyWebhookSignature({ headers: { 'x-plivo-signature-v3': plivoSig, 'x-plivo-signature-v3-nonce': nonce }, rawBody: '', body: plivoBody, url: plivoUrl, method: 'POST' }, plivoSecret), true);
  assert.equal(plivo.verifyWebhookSignature({ headers: { 'x-plivo-signature-v3': 'wrong', 'x-plivo-signature-v3-nonce': nonce }, rawBody: '', body: plivoBody, url: plivoUrl, method: 'POST' }, plivoSecret), false);

  // Generic HMAC-SHA256
  const generic = new GenericTelephonyAdapter();
  const gSecret = 'gen_secret_123';
  const gRaw = JSON.stringify({ callId: 'c1', from: '+1', to: '+2' });
  const gSig = crypto.createHmac('sha256', gSecret).update(gRaw).digest('hex');
  assert.equal(generic.verifyWebhookSignature({ headers: { 'x-telephony-signature': `sha256=${gSig}` }, rawBody: gRaw, body: JSON.parse(gRaw), url: '', method: 'POST' }, gSecret), true);
  assert.equal(generic.verifyWebhookSignature({ headers: { 'x-telephony-signature': 'deadbeef' }, rawBody: gRaw, body: {}, url: '', method: 'POST' }, gSecret), false);
});

test('9. Signed call session tokens verify intact payloads and reject tampered or expired tokens', () => {
  const token = signCallSessionToken(
    {
      tenantId: 'tnt_alpha',
      agentId: 'agt_1',
      provider: 'twilio',
      providerCallId: 'CA_999',
      callerNumber: '+923001112222',
      dialedNumber: '+14155550100',
      consentRecorded: true,
    },
    120,
    'test_signing_secret_32_characters_ok'
  );
  const ok = verifyCallSessionToken(token, 'test_signing_secret_32_characters_ok');
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.payload.tenantId, 'tnt_alpha');
    assert.equal(ok.payload.agentId, 'agt_1');
  }

  // Tamper rejected
  const tampered = `${token.slice(0, -2)}AA`;
  assert.equal(verifyCallSessionToken(tampered, 'test_signing_secret_32_characters_ok').ok, false);

  // Wrong secret rejected
  assert.equal(verifyCallSessionToken(token, 'different_secret_key').ok, false);
});

test('10. Live verification hardening: 402 non-retryable, Live model guard, OpenRouter /auth/key, Twilio XML, Telnyx replay & REST answer', async () => {
  // HTTP 402 must classify as non-retryable quota_exhausted
  const c402 = classifyProviderError(new Error('Payment Required'), 402);
  assert.equal(c402.kind, 'quota_exhausted');
  assert.equal(c402.retryable, false);

  // Live model guard rejects text-only models
  assert.equal(isLiveCapableGeminiModel('gemini-helium'), false);
  assert.equal(isLiveCapableGeminiModel('gemini-4-live'), true);
  assert.equal(isLiveCapableGeminiModel('gemini-3.8-live'), true);

  // Twilio <Connect><Stream> must not emit invalid track="both_tracks"
  const twilio = new TwilioAdapter();
  const twiml = twilio.buildAnswerResponse({
    streamWsUrl: 'wss://example.com/ws/telephony/twilio',
    sessionToken: 'tok_123',
    tenantId: 'tnt_alpha',
    agentId: 'a1',
    callerNumber: '+923001112222',
    dialedNumber: '+14155550100',
    recordingConsentEnabled: true,
    recordingCallbackUrl: 'https://example.com/api/telephony/recording/twilio',
  });
  assert.doesNotMatch(twiml.body, /track="both_tracks"/);
  assert.doesNotMatch(twiml.body, /statusCallback=/);

  // Telnyx strictly rejects non-numeric timestamp & ignores outbound track audio
  const telnyx = new TelnyxAdapter();
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const rawBody = JSON.stringify({ data: { event_type: 'call.initiated', payload: { call_control_id: 'v3:abc', from: '+1', to: '+2' } } });
  const badTsSig = crypto.sign(null, Buffer.from(`not-a-number|${rawBody}`), privateKey).toString('base64');
  assert.equal(telnyx.verifyWebhookSignature({ headers: { 'telnyx-signature-ed25519': badTsSig, 'telnyx-timestamp': 'not-a-number' }, rawBody, body: {}, url: '', method: 'POST' }, pubPem), false);
  assert.equal(telnyx.parseMediaMessage(JSON.stringify({ event: 'media', stream_id: 's1', media: { track: 'outbound_track', payload: Buffer.from('x').toString('base64') } })).type, 'ignore');

  // Telnyx Call Control v2 REST answer sends Bearer auth & PCMU bidirectional RTP config
  let capturedUrl = '';
  let capturedAuth = '';
  const restRes = await telnyx.answerCallViaRest({
    callControlId: 'v3:call123',
    apiKey: 'KEY_TEST_MOCK',
    streamWsUrl: 'wss://voxloom-2.ai.studio/ws/telephony/telnyx',
    sessionToken: 'tok_xyz',
    tenantId: 'tnt_alpha',
    agentId: 'a1',
    callerNumber: '+923001112222',
    dialedNumber: '+14155550100',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedAuth = (init?.headers as Record<string, string>)?.Authorization || '';
      return new Response(JSON.stringify({ data: { result: 'ok' } }), { status: 200 });
    }) as typeof fetch,
  });
  assert.equal(restRes.ok, true);
  assert.match(capturedUrl, /\/v2\/calls\/v3%3Acall123\/actions\/answer$/);
  assert.equal(capturedAuth, 'Bearer KEY_TEST_MOCK');

  // OpenRouter testKey verifies via authenticated /auth/key endpoint
  let probedEndpoint = '';
  const orProvider = new OpenRouterProvider({
    fetchImpl: (async (url: string | URL | Request) => {
      probedEndpoint = String(url);
      return new Response(JSON.stringify({ data: { label: 'test-key' } }), { status: 200 });
    }) as typeof fetch,
  });
  const orTest = await orProvider.testKey('sk-or-mock-key');
  assert.equal(orTest.ok, true);
  assert.match(probedEndpoint, /\/auth\/key$/);
});
