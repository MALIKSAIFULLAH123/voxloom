import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb, isValidFirestoreId, normalizeE164 } from './firebaseAdmin.ts';

export interface ServerTenantRecord {
  id: string;
  ownerId?: string;
  businessName: string;
  industry: string;
  country?: string;
  timezone?: string;
  address?: string;
  contactEmail?: string;
  contactPhone?: string;
  businessHours?: string;
  recordingConsentEnabled?: boolean;
  strictPrivacyMode?: boolean;
  status?: 'active' | 'suspended';
  minutesUsed?: number;
  callsCount?: number;
}

export interface ServerAgentRecord {
  id: string;
  tenantId: string;
  name: string;
  status: 'active' | 'paused' | 'draft';
  engineProvider: string;
  sttModel?: string;
  llmModel?: string;
  ttsModel?: string;
  voiceId?: string;
  voiceGender?: string;
  accent?: string;
  responseStyle?: 'short' | 'balanced' | 'detailed';
  autoLanguageSwitch?: boolean;
  language: string;
  speakingSpeed: number;
  tone?: string;
  personality: string;
  customInstructions?: string;
  greeting: string;
  fallbackResponse: string;
  escalationRule?: string;
  maxTurnCount: number;
  enabledTools: string[];
}

export interface ServerKnowledgeDoc {
  id: string;
  tenantId: string;
  title: string;
  category: string;
  content: string;
  agentId?: string;
  status: string;
}

export interface ServerWebhookEndpoint {
  id: string;
  tenantId: string;
  name: string;
  url: string;
  events: string[];
  enabled: boolean;
}

export interface DidRouteRecord {
  normalizedNumber: string;
  rawNumber: string;
  tenantId: string;
  agentId: string;
  provider: string;
  status: 'active' | 'pending_carrier' | 'disabled';
  phoneNumberId?: string;
}

export interface ServerCallRecordInput {
  id?: string;
  tenantId: string;
  agentId: string;
  agentName: string;
  phoneNumber?: string;
  callerNumber?: string;
  mode: 'izwi_realtime' | 'browser_preview' | 'simulated_call' | 'sip_inbound';
  status: 'active' | 'completed' | 'missed' | 'transferred' | 'failed';
  outcome?: string;
  durationSeconds: number;
  transcript: string;
  summary?: string;
  recordingRef?: string;
  consentRecorded: boolean;
  toolsExecuted: string[];
  aiProvider?: string;
  aiModel?: string;
  callSessionId?: string;
  errorMessage?: string;
}

export interface ServerBusinessActionInput {
  tenantId: string;
  type: 'reservation' | 'order' | 'appointment' | 'customer';
  customerName: string;
  customerContact?: string;
  summary: string;
  scheduledFor?: string;
  amount?: number;
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled';
  sourceCallId?: string;
  idempotencyKey?: string;
}

export interface ServerBusinessActionRecord extends ServerBusinessActionInput {
  id: string;
  deduplicated?: boolean;
}

export interface TenantStoreAdapter {
  isAvailable(): boolean;
  resolveDidRoute(dialedNumber: string): Promise<DidRouteRecord | null>;
  getTenantConfig(tenantId: string): Promise<ServerTenantRecord | null>;
  getAgentConfig(tenantId: string, agentId: string): Promise<ServerAgentRecord | null>;
  listTenantKnowledge(tenantId: string, agentId?: string): Promise<ServerKnowledgeDoc[]>;
  listTenantWebhooks(tenantId: string): Promise<ServerWebhookEndpoint[]>;
  isUserTenantMember(tenantId: string, uid: string): Promise<boolean>;
  saveCallRecordServer(input: ServerCallRecordInput): Promise<{ id: string; persisted: boolean }>;
  createBusinessActionServer(input: ServerBusinessActionInput): Promise<ServerBusinessActionRecord>;
  updateBusinessActionStatusServer(
    tenantId: string,
    actionId: string,
    status: ServerBusinessActionInput['status']
  ): Promise<{ updated: boolean }>;
  findActionsServer(
    tenantId: string,
    opts?: {
      type?: ServerBusinessActionInput['type'];
      customerContact?: string;
      customerName?: string;
      scheduledFor?: string;
      status?: ServerBusinessActionInput['status'];
      limit?: number;
    }
  ): Promise<ServerBusinessActionRecord[]>;
  addAuditLogServer(
    tenantId: string,
    actorUid: string,
    action: string,
    target?: string,
    details?: string
  ): Promise<void>;
  syncPhoneNumberIndexServer(route: DidRouteRecord): Promise<boolean>;
  deletePhoneNumberIndexServer(rawOrNormalizedNumber: string): Promise<boolean>;
  saveEncryptedVaultServer(envelope: { iv: string; tag: string; data: string }): Promise<boolean>;
  loadEncryptedVaultServer(): Promise<{ iv: string; tag: string; data: string } | null>;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function clamp(val: string | undefined, max: number): string {
  return (val || '').trim().slice(0, max);
}

function idempotencyDocId(key: string): string {
  return `idem_${crypto.createHash('sha256').update(key).digest('hex').slice(0, 28)}`;
}

// Track transient ADC/credential failure so we don't spam slow RPC retries in local offline envs
let firestoreTemporarilyUnavailableUntil = 0;

function markFirestoreError(err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes('Could not load the default credentials') ||
    msg.includes('UNAUTHENTICATED') ||
    msg.includes('Unable to detect a Project Id')
  ) {
    firestoreTemporarilyUnavailableUntil = Date.now() + 60_000;
  }
}

function getUsableDb() {
  if (Date.now() < firestoreTemporarilyUnavailableUntil) return null;
  return getAdminDb();
}

export class FirestoreTenantStore implements TenantStoreAdapter {
  isAvailable(): boolean {
    return Boolean(getUsableDb());
  }

  async resolveDidRoute(dialedNumber: string): Promise<DidRouteRecord | null> {
    const db = getUsableDb();
    if (!db) return null;
    const normalized = normalizeE164(dialedNumber);
    if (!normalized) return null;
    try {
      const snap = await db.doc(`phoneNumberIndex/${encodeURIComponent(normalized)}`).get();
      if (snap.exists) {
        return snap.data() as DidRouteRecord;
      }
      // Also try plain normalized key for rules/writes that don't URL-encode `+`
      const directSnap = await db.doc(`phoneNumberIndex/${normalized}`).get();
      if (directSnap.exists) {
        return directSnap.data() as DidRouteRecord;
      }
      return null;
    } catch (err) {
      markFirestoreError(err);
      return null;
    }
  }

  async getTenantConfig(tenantId: string): Promise<ServerTenantRecord | null> {
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(tenantId)) return null;
    try {
      const snap = await db.doc(`tenants/${tenantId}`).get();
      if (!snap.exists) return null;
      return { id: tenantId, ...(snap.data() as Omit<ServerTenantRecord, 'id'>) };
    } catch (err) {
      markFirestoreError(err);
      return null;
    }
  }

  async getAgentConfig(tenantId: string, agentId: string): Promise<ServerAgentRecord | null> {
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(tenantId) || !isValidFirestoreId(agentId)) return null;
    try {
      const snap = await db.doc(`tenants/${tenantId}/agents/${agentId}`).get();
      if (!snap.exists) return null;
      return { id: agentId, tenantId, ...(snap.data() as Omit<ServerAgentRecord, 'id' | 'tenantId'>) };
    } catch (err) {
      markFirestoreError(err);
      return null;
    }
  }

  async listTenantKnowledge(tenantId: string, agentId?: string): Promise<ServerKnowledgeDoc[]> {
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(tenantId)) return [];
    try {
      const snap = await db.collection(`tenants/${tenantId}/knowledgeDocs`).limit(100).get();
      const docs = snap.docs
        .map((d) => ({ id: d.id, tenantId, ...(d.data() as Omit<ServerKnowledgeDoc, 'id' | 'tenantId'>) }))
        .filter((d) => d.status !== 'archived' && (!agentId || !d.agentId || d.agentId === agentId));
      return docs;
    } catch (err) {
      markFirestoreError(err);
      return [];
    }
  }

  async listTenantWebhooks(tenantId: string): Promise<ServerWebhookEndpoint[]> {
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(tenantId)) return [];
    try {
      const snap = await db.collection(`tenants/${tenantId}/webhooks`).limit(30).get();
      return snap.docs
        .map((d) => ({ id: d.id, tenantId, ...(d.data() as Omit<ServerWebhookEndpoint, 'id' | 'tenantId'>) }))
        .filter((w) => w.enabled);
    } catch (err) {
      markFirestoreError(err);
      return [];
    }
  }

  async isUserTenantMember(tenantId: string, uid: string): Promise<boolean> {
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(tenantId) || !isValidFirestoreId(uid)) return false;
    try {
      const snap = await db.doc(`tenants/${tenantId}/members/${uid}`).get();
      if (!snap.exists) return false;
      const data = snap.data() as { status?: string };
      return data.status === 'active';
    } catch (err) {
      markFirestoreError(err);
      return false;
    }
  }

  async saveCallRecordServer(input: ServerCallRecordInput): Promise<{ id: string; persisted: boolean }> {
    const id = input.id && isValidFirestoreId(input.id) ? input.id : makeId('call');
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(input.tenantId)) {
      return { id, persisted: false };
    }
    const durationSeconds = Math.max(0, Math.min(86400, Math.round(input.durationSeconds)));
    const minutesDelta = Math.max(0.1, Number((durationSeconds / 60).toFixed(2)));
    const payload: Record<string, unknown> = {
      id,
      tenantId: input.tenantId,
      agentId: clamp(input.agentId, 128),
      agentName: clamp(input.agentName, 100),
      phoneNumber: clamp(input.phoneNumber, 32),
      callerNumber: clamp(input.callerNumber, 32),
      mode: input.mode,
      status: input.status,
      outcome: clamp(input.outcome, 120),
      durationSeconds,
      transcript: clamp(input.transcript, 16000),
      ...(input.summary ? { summary: clamp(input.summary, 2000) } : {}),
      ...(input.recordingRef ? { recordingRef: clamp(input.recordingRef, 300) } : {}),
      consentRecorded: Boolean(input.consentRecorded),
      toolsExecuted: (input.toolsExecuted || []).slice(0, 30).map((t) => clamp(t, 80)),
      ...(input.aiProvider ? { aiProvider: clamp(input.aiProvider, 60) } : {}),
      ...(input.aiModel ? { aiModel: clamp(input.aiModel, 120) } : {}),
      ...(input.callSessionId ? { callSessionId: clamp(input.callSessionId, 128) } : {}),
      ...(input.errorMessage ? { errorMessage: clamp(input.errorMessage, 400) } : {}),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    try {
      const batch = db.batch();
      batch.set(db.doc(`tenants/${input.tenantId}/calls/${id}`), payload);
      batch.update(db.doc(`tenants/${input.tenantId}`), {
        minutesUsed: FieldValue.increment(minutesDelta),
        callsCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
      return { id, persisted: true };
    } catch (err) {
      markFirestoreError(err);
      return { id, persisted: false };
    }
  }

  async createBusinessActionServer(input: ServerBusinessActionInput): Promise<ServerBusinessActionRecord> {
    const id = input.idempotencyKey ? idempotencyDocId(`${input.tenantId}:${input.type}:${input.idempotencyKey}`) : makeId('act');
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(input.tenantId)) {
      throw new Error('Persistent Firestore database is unavailable on this server instance.');
    }

    const ref = db.doc(`tenants/${input.tenantId}/actions/${id}`);
    if (input.idempotencyKey) {
      const existing = await ref.get();
      if (existing.exists) {
        return {
          id,
          ...(existing.data() as Omit<ServerBusinessActionRecord, 'id'>),
          deduplicated: true,
        };
      }
    }

    const payload: Record<string, unknown> = {
      id,
      tenantId: input.tenantId,
      type: input.type,
      customerName: clamp(input.customerName, 120),
      customerContact: clamp(input.customerContact, 100),
      summary: clamp(input.summary, 500),
      scheduledFor: clamp(input.scheduledFor, 80),
      ...(typeof input.amount === 'number' && Number.isFinite(input.amount) ? { amount: Math.max(0, input.amount) } : {}),
      status: input.status,
      sourceCallId: clamp(input.sourceCallId, 128),
      ...(input.idempotencyKey ? { idempotencyKey: clamp(input.idempotencyKey, 128) } : {}),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    try {
      await ref.set(payload);
      return {
        id,
        tenantId: input.tenantId,
        type: input.type,
        customerName: String(payload.customerName),
        customerContact: String(payload.customerContact),
        summary: String(payload.summary),
        scheduledFor: String(payload.scheduledFor),
        amount: typeof input.amount === 'number' ? Math.max(0, input.amount) : undefined,
        status: input.status,
        sourceCallId: input.sourceCallId,
        idempotencyKey: input.idempotencyKey,
      };
    } catch (err) {
      markFirestoreError(err);
      throw err;
    }
  }

  async updateBusinessActionStatusServer(
    tenantId: string,
    actionId: string,
    status: ServerBusinessActionInput['status']
  ): Promise<{ updated: boolean }> {
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(tenantId) || !isValidFirestoreId(actionId)) {
      return { updated: false };
    }
    try {
      const ref = db.doc(`tenants/${tenantId}/actions/${actionId}`);
      const snap = await ref.get();
      if (!snap.exists) return { updated: false };
      await ref.update({
        status,
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { updated: true };
    } catch (err) {
      markFirestoreError(err);
      return { updated: false };
    }
  }

  async findActionsServer(
    tenantId: string,
    opts?: {
      type?: ServerBusinessActionInput['type'];
      customerContact?: string;
      customerName?: string;
      scheduledFor?: string;
      status?: ServerBusinessActionInput['status'];
      limit?: number;
    }
  ): Promise<ServerBusinessActionRecord[]> {
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(tenantId)) return [];
    try {
      const snap = await db
        .collection(`tenants/${tenantId}/actions`)
        .limit(Math.min(100, opts?.limit ?? 50))
        .get();
      const contactFilter = opts?.customerContact?.trim().toLowerCase();
      const nameFilter = opts?.customerName?.trim().toLowerCase();
      const dateFilter = opts?.scheduledFor?.trim().toLowerCase();
      return snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ServerBusinessActionRecord, 'id'>) }))
        .filter((a) => {
          if (opts?.type && a.type !== opts.type) return false;
          if (opts?.status && a.status !== opts.status) return false;
          if (contactFilter && !(a.customerContact || '').toLowerCase().includes(contactFilter)) return false;
          if (nameFilter && !(a.customerName || '').toLowerCase().includes(nameFilter)) return false;
          if (dateFilter && !(a.scheduledFor || '').toLowerCase().includes(dateFilter)) return false;
          return true;
        });
    } catch (err) {
      markFirestoreError(err);
      return [];
    }
  }

  async addAuditLogServer(
    tenantId: string,
    actorUid: string,
    action: string,
    target?: string,
    details?: string
  ): Promise<void> {
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(tenantId)) return;
    const id = makeId('log');
    try {
      await db.doc(`tenants/${tenantId}/auditLogs/${id}`).set({
        id,
        tenantId,
        actorUid: clamp(actorUid, 128),
        action: clamp(action, 120),
        target: clamp(target, 200),
        details: clamp(details, 1000),
        createdAt: FieldValue.serverTimestamp(),
      });
    } catch (err) {
      markFirestoreError(err);
    }
  }

  async syncPhoneNumberIndexServer(route: DidRouteRecord): Promise<boolean> {
    const db = getUsableDb();
    if (!db || !isValidFirestoreId(route.tenantId)) return false;
    const normalized = normalizeE164(route.normalizedNumber || route.rawNumber);
    if (!normalized) return false;
    try {
      await db.doc(`phoneNumberIndex/${normalized}`).set({
        ...route,
        normalizedNumber: normalized,
        updatedAt: FieldValue.serverTimestamp(),
      });
      return true;
    } catch (err) {
      markFirestoreError(err);
      return false;
    }
  }

  async deletePhoneNumberIndexServer(rawOrNormalizedNumber: string): Promise<boolean> {
    const db = getUsableDb();
    if (!db) return false;
    const normalized = normalizeE164(rawOrNormalizedNumber);
    if (!normalized) return false;
    try {
      await db.doc(`phoneNumberIndex/${normalized}`).delete();
      return true;
    } catch (err) {
      markFirestoreError(err);
      return false;
    }
  }

  async saveEncryptedVaultServer(envelope: { iv: string; tag: string; data: string }): Promise<boolean> {
    const db = getUsableDb();
    if (!db) return false;
    try {
      await db.doc('platformSecrets/vault').set({
        iv: envelope.iv,
        tag: envelope.tag,
        data: envelope.data,
        updatedAt: FieldValue.serverTimestamp(),
      });
      return true;
    } catch (err) {
      markFirestoreError(err);
      return false;
    }
  }

  async loadEncryptedVaultServer(): Promise<{ iv: string; tag: string; data: string } | null> {
    const db = getUsableDb();
    if (!db) return null;
    try {
      const snap = await db.doc('platformSecrets/vault').get();
      if (!snap.exists) return null;
      const raw = snap.data() as { iv?: string; tag?: string; data?: string };
      if (!raw.iv || !raw.tag || !raw.data) return null;
      return { iv: raw.iv, tag: raw.tag, data: raw.data };
    } catch (err) {
      markFirestoreError(err);
      return null;
    }
  }
}

export const tenantStore = new FirestoreTenantStore();
