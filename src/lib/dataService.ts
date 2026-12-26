import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, SUPER_ADMIN_EMAIL } from './firebase';
import type {
  Agent,
  AuditLog,
  BillingCycle,
  BusinessAction,
  CallRecord,
  CurrencyCode,
  Industry,
  KnowledgeDoc,
  PaymentMethod,
  PhoneNumber,
  Plan,
  PlanId,
  ServiceTemplate,
  SubscriptionPayment,
  SubscriptionStatus,
  Tenant,
  TenantMember,
  UserProfile,
  UserTenantMembership,
  WebhookEndpoint,
  WebhookEvent,
} from '../types/saas';

function makeId(prefix: string): string {
  const clean = prefix.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 12);
  const rand = Math.random().toString(36).slice(2, 10);
  return `${clean}_${Date.now().toString(36)}_${rand}`;
}

function clamp(val: string | undefined, max: number): string {
  return (val || '').trim().slice(0, max);
}

export function isSuperAdminEmail(email?: string | null, verified?: boolean): boolean {
  return Boolean(verified && email && email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase());
}

// ---- User Profile ----
export async function ensureUserProfile(user: {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
}): Promise<UserProfile> {
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const profile: Omit<UserProfile, 'createdAt' | 'updatedAt'> & {
      createdAt: ReturnType<typeof serverTimestamp>;
      updatedAt: ReturnType<typeof serverTimestamp>;
    } = {
      uid: user.uid,
      email: clamp(user.email || 'user@example.com', 160),
      displayName: clamp(user.displayName || user.email?.split('@')[0] || 'Workspace User', 100),
      ...(user.photoURL ? { photoURL: clamp(user.photoURL, 500) } : {}),
      role: 'user',
      onboardingCompleted: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, profile);
    return {
      ...profile,
      createdAt: undefined,
      updatedAt: undefined,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: Partial<Pick<UserProfile, 'displayName' | 'phone' | 'activeTenantId' | 'onboardingCompleted'>>
): Promise<void> {
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) payload.displayName = clamp(updates.displayName, 100);
    if (updates.phone !== undefined) payload.phone = clamp(updates.phone, 32);
    if (updates.activeTenantId !== undefined) payload.activeTenantId = clamp(updates.activeTenantId, 128);
    if (updates.onboardingCompleted !== undefined) payload.onboardingCompleted = updates.onboardingCompleted;
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

// ---- User Memberships & Tenant Creation ----
export async function listUserTenants(uid: string): Promise<UserTenantMembership[]> {
  const path = `userTenants/${uid}/memberships`;
  try {
    const q = query(collection(db, path), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserTenantMembership);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function getTenant(tenantId: string): Promise<Tenant | null> {
  try {
    const snap = await getDoc(doc(db, 'tenants', tenantId));
    return snap.exists() ? (snap.data() as Tenant) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `tenants/${tenantId}`);
  }
}

export async function createTenantWorkspace(params: {
  owner: { uid: string; email: string; displayName: string };
  businessName: string;
  industry: Industry;
  country: string;
  timezone: string;
  address?: string;
  contactEmail?: string;
  contactPhone?: string;
  businessHours?: string;
  onboardingStep?: number;
  onboardingCompleted?: boolean;
}): Promise<Tenant> {
  const tenantId = makeId('tnt');
  const batch = writeBatch(db);
  const now = serverTimestamp();

  const tenantData: Record<string, unknown> = {
    id: tenantId,
    ownerId: params.owner.uid,
    businessName: clamp(params.businessName, 120),
    industry: params.industry,
    country: clamp(params.country || 'United States', 80),
    timezone: clamp(params.timezone || 'UTC', 80),
    address: clamp(params.address, 240),
    contactEmail: clamp(params.contactEmail || params.owner.email, 160),
    contactPhone: clamp(params.contactPhone, 40),
    businessHours: clamp(params.businessHours || 'Mon-Fri 09:00-18:00', 500),
    recordingConsentEnabled: true,
    planId: 'free',
    status: 'active',
    onboardingStep: params.onboardingStep ?? 2,
    onboardingCompleted: params.onboardingCompleted ?? false,
    minutesUsed: 0,
    createdAt: now,
    updatedAt: now,
  };

  batch.set(doc(db, 'tenants', tenantId), tenantData);

  batch.set(doc(db, `tenants/${tenantId}/members`, params.owner.uid), {
    uid: params.owner.uid,
    tenantId,
    email: clamp(params.owner.email, 160),
    displayName: clamp(params.owner.displayName, 100),
    role: 'owner',
    status: 'active',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, `userTenants/${params.owner.uid}/memberships`, tenantId), {
    tenantId,
    businessName: clamp(params.businessName, 120),
    industry: params.industry,
    role: 'owner',
    status: 'active',
    createdAt: now,
  });

  batch.update(doc(db, 'users', params.owner.uid), {
    activeTenantId: tenantId,
    updatedAt: now,
  });

  try {
    await batch.commit();
    return {
      ...(tenantData as unknown as Tenant),
      createdAt: undefined,
      updatedAt: undefined,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tenants/${tenantId}`);
  }
}

export async function updateTenant(
  tenantId: string,
  updates: Partial<
    Pick<
      Tenant,
      | 'businessName'
      | 'industry'
      | 'country'
      | 'timezone'
      | 'address'
      | 'contactEmail'
      | 'contactPhone'
      | 'businessHours'
      | 'recordingConsentEnabled'
      | 'strictPrivacyMode'
      | 'onboardingStep'
      | 'onboardingCompleted'
    >
  >
): Promise<void> {
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.businessName !== undefined) payload.businessName = clamp(updates.businessName, 120);
    if (updates.industry !== undefined) payload.industry = updates.industry;
    if (updates.country !== undefined) payload.country = clamp(updates.country, 80);
    if (updates.timezone !== undefined) payload.timezone = clamp(updates.timezone, 80);
    if (updates.address !== undefined) payload.address = clamp(updates.address, 240);
    if (updates.contactEmail !== undefined) payload.contactEmail = clamp(updates.contactEmail, 160);
    if (updates.contactPhone !== undefined) payload.contactPhone = clamp(updates.contactPhone, 40);
    if (updates.businessHours !== undefined) payload.businessHours = clamp(updates.businessHours, 500);
    if (updates.recordingConsentEnabled !== undefined) payload.recordingConsentEnabled = updates.recordingConsentEnabled;
    if (updates.strictPrivacyMode !== undefined) payload.strictPrivacyMode = updates.strictPrivacyMode;
    if (updates.onboardingStep !== undefined) payload.onboardingStep = updates.onboardingStep;
    if (updates.onboardingCompleted !== undefined) payload.onboardingCompleted = updates.onboardingCompleted;
    await updateDoc(doc(db, 'tenants', tenantId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}`);
  }
}

export async function addAuditLog(tenantId: string, actorUid: string, action: string, target?: string, details?: string) {
  const id = makeId('log');
  try {
    await setDoc(doc(db, `tenants/${tenantId}/auditLogs`, id), {
      id,
      tenantId,
      actorUid,
      action: clamp(action, 120),
      target: clamp(target, 200),
      details: clamp(details, 1000),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Do not break user flow if audit write fails due to permissions
  }
}

// ---- Agents ----
export async function listAgents(tenantId: string): Promise<Agent[]> {
  const path = `tenants/${tenantId}/agents`;
  try {
    const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Agent);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createAgent(
  tenantId: string,
  actorUid: string,
  input: Omit<Agent, 'id' | 'tenantId' | 'createdBy' | 'createdAt' | 'updatedAt'>
): Promise<Agent> {
  const id = makeId('agt');
  const now = serverTimestamp();
  const payload = {
    id,
    tenantId,
    name: clamp(input.name, 100),
    description: clamp(input.description, 400),
    status: input.status,
    engineProvider: input.engineProvider,
    sttModel: clamp(input.sttModel, 120),
    llmModel: clamp(input.llmModel, 120),
    ttsModel: clamp(input.ttsModel, 120),
    voiceId: clamp(input.voiceId, 120),
    voiceGender: input.voiceGender || 'neutral',
    accent: input.accent || 'neutral',
    responseStyle: input.responseStyle || 'balanced',
    autoLanguageSwitch: Boolean(input.autoLanguageSwitch),
    language: clamp(input.language || 'en-US', 40),
    speakingSpeed: Math.min(2.0, Math.max(0.5, Number(input.speakingSpeed) || 1.0)),
    tone: clamp(input.tone, 60),
    personality: input.personality,
    customInstructions: clamp(input.customInstructions, 2000),
    greeting: clamp(input.greeting, 400),
    fallbackResponse: clamp(input.fallbackResponse, 400),
    escalationRule: clamp(input.escalationRule, 400),
    maxTurnCount: Math.min(100, Math.max(1, Math.round(input.maxTurnCount || 20))),
    enabledTools: (input.enabledTools || []).slice(0, 15).map((t) => clamp(t, 64)),
    createdBy: actorUid,
    createdAt: now,
    updatedAt: now,
  };
  try {
    await setDoc(doc(db, `tenants/${tenantId}/agents`, id), payload);
    await addAuditLog(tenantId, actorUid, 'agent.created', id, payload.name);
    return { ...payload, createdAt: undefined, updatedAt: undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/agents/${id}`);
  }
}

export async function updateAgent(
  tenantId: string,
  agentId: string,
  actorUid: string,
  input: Partial<Omit<Agent, 'id' | 'tenantId' | 'createdBy' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (input.name !== undefined) payload.name = clamp(input.name, 100);
  if (input.description !== undefined) payload.description = clamp(input.description, 400);
  if (input.status !== undefined) payload.status = input.status;
  if (input.engineProvider !== undefined) payload.engineProvider = input.engineProvider;
  if (input.sttModel !== undefined) payload.sttModel = clamp(input.sttModel, 120);
  if (input.llmModel !== undefined) payload.llmModel = clamp(input.llmModel, 120);
  if (input.ttsModel !== undefined) payload.ttsModel = clamp(input.ttsModel, 120);
  if (input.voiceId !== undefined) payload.voiceId = clamp(input.voiceId, 120);
  if (input.voiceGender !== undefined) payload.voiceGender = input.voiceGender;
  if (input.accent !== undefined) payload.accent = input.accent;
  if (input.responseStyle !== undefined) payload.responseStyle = input.responseStyle;
  if (input.autoLanguageSwitch !== undefined) payload.autoLanguageSwitch = Boolean(input.autoLanguageSwitch);
  if (input.language !== undefined) payload.language = clamp(input.language, 40);
  if (input.speakingSpeed !== undefined) payload.speakingSpeed = Math.min(2.0, Math.max(0.5, Number(input.speakingSpeed)));
  if (input.tone !== undefined) payload.tone = clamp(input.tone, 60);
  if (input.personality !== undefined) payload.personality = input.personality;
  if (input.customInstructions !== undefined) payload.customInstructions = clamp(input.customInstructions, 2000);
  if (input.greeting !== undefined) payload.greeting = clamp(input.greeting, 400);
  if (input.fallbackResponse !== undefined) payload.fallbackResponse = clamp(input.fallbackResponse, 400);
  if (input.escalationRule !== undefined) payload.escalationRule = clamp(input.escalationRule, 400);
  if (input.maxTurnCount !== undefined) payload.maxTurnCount = Math.min(100, Math.max(1, Math.round(input.maxTurnCount)));
  if (input.enabledTools !== undefined) payload.enabledTools = input.enabledTools.slice(0, 15).map((t) => clamp(t, 64));

  try {
    await updateDoc(doc(db, `tenants/${tenantId}/agents`, agentId), payload);
    await addAuditLog(tenantId, actorUid, 'agent.updated', agentId, String(input.name || 'config updated'));
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/agents/${agentId}`);
  }
}

export async function deleteAgent(tenantId: string, agentId: string, actorUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, `tenants/${tenantId}/agents`, agentId));
    await addAuditLog(tenantId, actorUid, 'agent.deleted', agentId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}/agents/${agentId}`);
  }
}

// ---- Knowledge Docs ----
export async function listKnowledgeDocs(tenantId: string): Promise<KnowledgeDoc[]> {
  const path = `tenants/${tenantId}/knowledgeDocs`;
  try {
    const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as KnowledgeDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createKnowledgeDoc(
  tenantId: string,
  actorUid: string,
  input: Omit<KnowledgeDoc, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>
): Promise<KnowledgeDoc> {
  const id = makeId('kb');
  const payload = {
    id,
    tenantId,
    title: clamp(input.title, 140),
    category: input.category,
    content: clamp(input.content, 8000),
    agentId: clamp(input.agentId, 128),
    sourceLabel: clamp(input.sourceLabel || 'Manual Entry', 120),
    status: input.status || 'ready',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, `tenants/${tenantId}/knowledgeDocs`, id), payload);
    await addAuditLog(tenantId, actorUid, 'knowledge.created', id, payload.title);
    return { ...payload, createdAt: undefined, updatedAt: undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/knowledgeDocs/${id}`);
  }
}

export async function updateKnowledgeDoc(
  tenantId: string,
  docId: string,
  actorUid: string,
  updates: Partial<Pick<KnowledgeDoc, 'title' | 'category' | 'content' | 'agentId' | 'sourceLabel' | 'status'>>
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.title !== undefined) payload.title = clamp(updates.title, 140);
  if (updates.category !== undefined) payload.category = updates.category;
  if (updates.content !== undefined) payload.content = clamp(updates.content, 8000);
  if (updates.agentId !== undefined) payload.agentId = clamp(updates.agentId, 128);
  if (updates.sourceLabel !== undefined) payload.sourceLabel = clamp(updates.sourceLabel, 120);
  if (updates.status !== undefined) payload.status = updates.status;
  try {
    await updateDoc(doc(db, `tenants/${tenantId}/knowledgeDocs`, docId), payload);
    await addAuditLog(tenantId, actorUid, 'knowledge.updated', docId, String(updates.title || 'entry updated'));
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/knowledgeDocs/${docId}`);
  }
}

export async function deleteKnowledgeDoc(tenantId: string, docId: string, actorUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, `tenants/${tenantId}/knowledgeDocs`, docId));
    await addAuditLog(tenantId, actorUid, 'knowledge.deleted', docId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}/knowledgeDocs/${docId}`);
  }
}

// ---- Phone Numbers ----
export async function listPhoneNumbers(tenantId: string): Promise<PhoneNumber[]> {
  const path = `tenants/${tenantId}/phoneNumbers`;
  try {
    const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as PhoneNumber);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function syncPhoneIndexServer(payload: {
  action: 'upsert' | 'delete';
  tenantId: string;
  numberId: string;
  number: string;
  provider?: string;
  agentId?: string;
  status?: string;
}): Promise<void> {
  try {
    const token = await auth.currentUser?.getIdToken();
    if (!token) return;
    await fetch('/api/tenant/sync-phone-index', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking in offline/local preview environments without Admin credentials
  }
}

export async function createPhoneNumber(
  tenantId: string,
  actorUid: string,
  input: Omit<PhoneNumber, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>
): Promise<PhoneNumber> {
  const id = makeId('num');
  const payload = {
    id,
    tenantId,
    number: clamp(input.number, 32),
    label: clamp(input.label, 80),
    provider: input.provider,
    agentId: clamp(input.agentId, 128),
    status: input.status,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, `tenants/${tenantId}/phoneNumbers`, id), payload);
    await addAuditLog(tenantId, actorUid, 'number.added', id, payload.number);
    void syncPhoneIndexServer({
      action: 'upsert',
      tenantId,
      numberId: id,
      number: payload.number,
      provider: payload.provider,
      agentId: payload.agentId,
      status: payload.status,
    });
    return { ...payload, createdAt: undefined, updatedAt: undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/phoneNumbers/${id}`);
  }
}

export async function updatePhoneNumber(
  tenantId: string,
  numberId: string,
  updates: Partial<Pick<PhoneNumber, 'label' | 'provider' | 'agentId' | 'status'>>
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.label !== undefined) payload.label = clamp(updates.label, 80);
  if (updates.provider !== undefined) payload.provider = updates.provider;
  if (updates.agentId !== undefined) payload.agentId = clamp(updates.agentId, 128);
  if (updates.status !== undefined) payload.status = updates.status;
  try {
    const numRef = doc(db, `tenants/${tenantId}/phoneNumbers`, numberId);
    await updateDoc(numRef, payload);
    const snap = await getDoc(numRef);
    if (snap.exists()) {
      const full = snap.data() as PhoneNumber;
      void syncPhoneIndexServer({
        action: 'upsert',
        tenantId,
        numberId,
        number: full.number,
        provider: full.provider,
        agentId: full.agentId,
        status: full.status,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/phoneNumbers/${numberId}`);
  }
}

export async function deletePhoneNumber(tenantId: string, numberId: string): Promise<void> {
  try {
    const numRef = doc(db, `tenants/${tenantId}/phoneNumbers`, numberId);
    const snap = await getDoc(numRef).catch(() => null);
    const numberStr = snap && snap.exists() ? (snap.data() as PhoneNumber).number : '';
    await deleteDoc(numRef);
    if (numberStr) {
      void syncPhoneIndexServer({
        action: 'delete',
        tenantId,
        numberId,
        number: numberStr,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}/phoneNumbers/${numberId}`);
  }
}

// ---- Calls ----
export async function listCalls(tenantId: string): Promise<CallRecord[]> {
  const path = `tenants/${tenantId}/calls`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CallRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveCallRecord(
  tenantId: string,
  input: Omit<CallRecord, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>
): Promise<CallRecord> {
  const id = makeId('call');
  const durationSeconds = Math.max(0, Math.min(86400, Math.round(input.durationSeconds)));
  const payload: Record<string, unknown> = {
    id,
    tenantId,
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
    recordingRef: clamp(input.recordingRef, 300),
    consentRecorded: Boolean(input.consentRecorded),
    toolsExecuted: (input.toolsExecuted || []).slice(0, 30).map((t) => clamp(t, 80)),
    ...(input.aiProvider ? { aiProvider: clamp(input.aiProvider, 60) } : {}),
    ...(input.aiModel ? { aiModel: clamp(input.aiModel, 120) } : {}),
    ...(input.callSessionId ? { callSessionId: clamp(input.callSessionId, 128) } : {}),
    errorMessage: clamp(input.errorMessage, 400),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, `tenants/${tenantId}/calls`, id), payload);
    // Usage counters (minutesUsed, callsCount) are locked to server-side Admin SDK updates.
    try {
      const token = await auth.currentUser?.getIdToken();
      if (token) {
        await fetch('/api/tenant/record-call', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            tenantId,
            callId: id,
            durationSeconds,
          }),
        });
      }
    } catch {
      // Non-blocking if backend usage endpoint is unreachable in offline mode
    }
    return { ...(payload as unknown as CallRecord), createdAt: undefined, updatedAt: undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/calls/${id}`);
  }
}

// ---- Business Actions ----
export async function listBusinessActions(tenantId: string): Promise<BusinessAction[]> {
  const path = `tenants/${tenantId}/actions`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as BusinessAction);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createBusinessAction(
  tenantId: string,
  input: Omit<BusinessAction, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>
): Promise<BusinessAction> {
  const id = makeId('act');
  const payload = {
    id,
    tenantId,
    type: input.type,
    customerName: clamp(input.customerName, 120),
    customerContact: clamp(input.customerContact, 100),
    summary: clamp(input.summary, 500),
    scheduledFor: clamp(input.scheduledFor, 80),
    ...(typeof input.amount === 'number' ? { amount: Math.max(0, input.amount) } : {}),
    status: input.status,
    sourceCallId: clamp(input.sourceCallId, 128),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, `tenants/${tenantId}/actions`, id), payload);
    return { ...payload, createdAt: undefined, updatedAt: undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/actions/${id}`);
  }
}

export async function updateBusinessActionStatus(
  tenantId: string,
  actionId: string,
  status: BusinessAction['status']
): Promise<void> {
  try {
    await updateDoc(doc(db, `tenants/${tenantId}/actions`, actionId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/actions/${actionId}`);
  }
}

// ---- Members & Audit Logs ----
export async function listMembers(tenantId: string): Promise<TenantMember[]> {
  const path = `tenants/${tenantId}/members`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs.map((d) => d.data() as TenantMember);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listAuditLogs(tenantId: string): Promise<AuditLog[]> {
  const path = `tenants/${tenantId}/auditLogs`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AuditLog);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addTenantMember(
  tenantId: string,
  actorUid: string,
  input: {
    uid?: string;
    email: string;
    displayName: string;
    role: 'admin' | 'staff';
  }
): Promise<TenantMember> {
  const cleanUid = (input.uid || '').trim().replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 128);
  const memberUid = cleanUid || makeId('inv');
  const now = serverTimestamp();
  const payload = {
    uid: memberUid,
    tenantId,
    email: clamp(input.email, 160),
    displayName: clamp(input.displayName, 100),
    role: input.role,
    status: (cleanUid ? 'active' : 'invited') as TenantMember['status'],
    createdAt: now,
    updatedAt: now,
  };
  try {
    await setDoc(doc(db, `tenants/${tenantId}/members`, memberUid), payload);
    await addAuditLog(tenantId, actorUid, 'member.added', memberUid, `${payload.email} (${payload.role})`);
    return { ...payload, createdAt: undefined, updatedAt: undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/members/${memberUid}`);
  }
}

export async function updateTenantMember(
  tenantId: string,
  memberUid: string,
  actorUid: string,
  updates: Partial<Pick<TenantMember, 'displayName' | 'role' | 'status'>>
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.displayName !== undefined) payload.displayName = clamp(updates.displayName, 100);
  if (updates.role !== undefined) payload.role = updates.role;
  if (updates.status !== undefined) payload.status = updates.status;
  try {
    await updateDoc(doc(db, `tenants/${tenantId}/members`, memberUid), payload);
    await addAuditLog(tenantId, actorUid, 'member.updated', memberUid, `${updates.role || ''} ${updates.status || ''}`.trim());
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/members/${memberUid}`);
  }
}

export async function removeTenantMember(tenantId: string, memberUid: string, actorUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, `tenants/${tenantId}/members`, memberUid));
    await addAuditLog(tenantId, actorUid, 'member.removed', memberUid);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}/members/${memberUid}`);
  }
}

// ---- Tenant Outbound Automation Webhooks ----
export async function listWebhooks(tenantId: string): Promise<WebhookEndpoint[]> {
  const path = `tenants/${tenantId}/webhooks`;
  try {
    const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as WebhookEndpoint);
  } catch {
    // Non-admin staff members cannot read admin-only webhooks; return empty gracefully.
    return [];
  }
}

export async function saveWebhook(
  tenantId: string,
  actorUid: string,
  input: {
    id?: string;
    name: string;
    url: string;
    events: WebhookEvent[];
    enabled: boolean;
    lastTestStatus?: string;
    lastTestedAt?: string;
  }
): Promise<WebhookEndpoint> {
  const id = input.id?.trim() ? clamp(input.id, 128) : makeId('whk');
  const now = serverTimestamp();
  const events = (input.events.length ? input.events : ['call.completed']).slice(0, 10) as WebhookEvent[];
  const payload: Record<string, unknown> = {
    id,
    tenantId,
    name: clamp(input.name, 100),
    url: clamp(input.url, 500),
    events,
    enabled: Boolean(input.enabled),
    ...(input.lastTestStatus !== undefined ? { lastTestStatus: clamp(input.lastTestStatus, 40) } : {}),
    ...(input.lastTestedAt !== undefined ? { lastTestedAt: clamp(input.lastTestedAt, 40) } : {}),
    updatedAt: now,
  };
  try {
    if (input.id?.trim()) {
      await updateDoc(doc(db, `tenants/${tenantId}/webhooks`, id), payload);
      await addAuditLog(tenantId, actorUid, 'webhook.updated', id, String(payload.name));
    } else {
      payload.createdAt = now;
      await setDoc(doc(db, `tenants/${tenantId}/webhooks`, id), payload);
      await addAuditLog(tenantId, actorUid, 'webhook.created', id, String(payload.name));
    }
    return { ...(payload as unknown as WebhookEndpoint), createdAt: undefined, updatedAt: undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tenants/${tenantId}/webhooks/${id}`);
  }
}

export async function deleteWebhook(tenantId: string, webhookId: string, actorUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, `tenants/${tenantId}/webhooks`, webhookId));
    await addAuditLog(tenantId, actorUid, 'webhook.deleted', webhookId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}/webhooks/${webhookId}`);
  }
}

// ---- Public Contact Inquiry ----
export async function submitContactInquiry(input: {
  name: string;
  email: string;
  company?: string;
  message: string;
}): Promise<void> {
  const id = makeId('inq');
  try {
    await setDoc(doc(db, 'contactInquiries', id), {
      id,
      name: clamp(input.name, 100),
      email: clamp(input.email, 160),
      company: clamp(input.company, 120),
      message: clamp(input.message, 2000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `contactInquiries/${id}`);
  }
}

// ---- Super Admin Operations ----
export async function superAdminListTenants(): Promise<Tenant[]> {
  try {
    const snap = await getDocs(query(collection(db, 'tenants'), orderBy('createdAt', 'desc'), limit(100)));
    return snap.docs.map((d) => d.data() as Tenant);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'tenants');
  }
}

export async function superAdminListUsers(): Promise<UserProfile[]> {
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(100)));
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function superAdminUpdateTenantStatus(tenantId: string, status: 'active' | 'suspended', planId?: PlanId): Promise<void> {
  try {
    const payload: Record<string, unknown> = { status, updatedAt: serverTimestamp() };
    if (planId) payload.planId = planId;
    await updateDoc(doc(db, 'tenants', tenantId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}`);
  }
}

export async function superAdminListInquiries(): Promise<Array<{ id: string; name: string; email: string; company?: string; message: string }>> {
  try {
    const snap = await getDocs(query(collection(db, 'contactInquiries'), orderBy('createdAt', 'desc'), limit(50)));
    return snap.docs.map((d) => d.data() as { id: string; name: string; email: string; company?: string; message: string });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'contactInquiries');
  }
}

export async function listPlans(): Promise<Plan[]> {
  try {
    const snap = await getDocs(query(collection(db, 'plans'), limit(10)));
    return snap.docs.map((d) => d.data() as Plan);
  } catch {
    return [];
  }
}

export async function superAdminSavePlan(plan: Plan): Promise<void> {
  try {
    await setDoc(doc(db, 'plans', plan.id), {
      ...plan,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `plans/${plan.id}`);
  }
}

function addCycleDate(baseDate: string, cycle: BillingCycle): string {
  const parsed = baseDate ? new Date(`${baseDate}T00:00:00Z`) : new Date();
  const safe = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const monthsToAdd = cycle === 'annual' ? 12 : cycle === 'quarterly' ? 3 : 1;
  safe.setUTCMonth(safe.getUTCMonth() + monthsToAdd);
  return safe.toISOString().slice(0, 10);
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

// ---- Super Admin Reusable Service Templates ----
export async function superAdminListTemplates(): Promise<ServiceTemplate[]> {
  try {
    const snap = await getDocs(query(collection(db, 'serviceTemplates'), orderBy('updatedAt', 'desc'), limit(50)));
    return snap.docs.map((d) => d.data() as ServiceTemplate);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'serviceTemplates');
  }
}

export async function superAdminSaveTemplate(
  input: Omit<ServiceTemplate, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<ServiceTemplate> {
  const id = input.id && input.id.trim() ? clamp(input.id, 128) : makeId('tpl');
  const now = serverTimestamp();
  const payload: Record<string, unknown> = {
    id,
    name: clamp(input.name, 100),
    industry: input.industry,
    description: clamp(input.description, 400),
    agentName: clamp(input.agentName, 100),
    engineProvider: input.engineProvider,
    language: clamp(input.language || 'en-US', 40),
    voiceGender: input.voiceGender || 'neutral',
    accent: input.accent || 'neutral',
    responseStyle: input.responseStyle || 'balanced',
    autoLanguageSwitch: Boolean(input.autoLanguageSwitch),
    personality: input.personality,
    tone: clamp(input.tone, 60),
    speakingSpeed: Math.min(2.0, Math.max(0.5, Number(input.speakingSpeed) || 1.0)),
    greeting: clamp(input.greeting, 400),
    fallbackResponse: clamp(input.fallbackResponse, 400),
    escalationRule: clamp(input.escalationRule, 400),
    customInstructions: clamp(input.customInstructions, 2000),
    enabledTools: (input.enabledTools || []).slice(0, 15).map((t) => clamp(t, 64)),
    knowledgeTitle: clamp(input.knowledgeTitle, 140),
    knowledgeCategory: input.knowledgeCategory || 'faq',
    knowledgeContent: clamp(input.knowledgeContent, 8000),
    defaultPlanId: input.defaultPlanId,
    defaultCurrency: input.defaultCurrency,
    defaultMonthlyPrice: Math.max(0, Math.min(10000000, Number(input.defaultMonthlyPrice) || 0)),
    defaultMonthlyMinutes: Math.max(0, Math.min(10000000, Math.round(Number(input.defaultMonthlyMinutes) || 0))),
    defaultMaxAgents: Math.max(1, Math.min(10000, Math.round(Number(input.defaultMaxAgents) || 1))),
    defaultMaxNumbers: Math.max(0, Math.min(10000, Math.round(Number(input.defaultMaxNumbers) || 1))),
    updatedAt: now,
  };
  try {
    if (input.id && input.id.trim()) {
      await updateDoc(doc(db, 'serviceTemplates', id), payload);
    } else {
      payload.createdAt = now;
      await setDoc(doc(db, 'serviceTemplates', id), payload);
    }
    return { ...(payload as unknown as ServiceTemplate), createdAt: undefined, updatedAt: undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `serviceTemplates/${id}`);
  }
}

export async function superAdminDeleteTemplate(templateId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'serviceTemplates', templateId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `serviceTemplates/${templateId}`);
  }
}

// ---- Super Admin Tenant Registration (Single or Bulk via Template) ----
export interface SuperAdminRegisterTenantInput {
  superAdmin: { uid: string; email: string; displayName: string };
  assignOwner?: { uid: string; email: string; displayName: string };
  businessName: string;
  industry: Industry;
  country: string;
  timezone: string;
  contactEmail?: string;
  contactPhone?: string;
  pendingOwnerEmail?: string;
  businessHours?: string;
  planId: PlanId;
  currency: CurrencyCode;
  customMonthlyPrice: number;
  customMonthlyMinutes: number;
  customMaxAgents: number;
  customMaxNumbers: number;
  billingCycle: BillingCycle;
  subscriptionStatus: SubscriptionStatus;
  billingStartDate?: string;
  nextBillingDate?: string;
  billingNotes?: string;
  template?: ServiceTemplate | null;
}

export async function superAdminRegisterTenant(input: SuperAdminRegisterTenantInput): Promise<Tenant> {
  const tenantId = makeId('tnt');
  const now = serverTimestamp();
  const batch = writeBatch(db);
  const owner = input.assignOwner || input.superAdmin;
  const startDate = input.billingStartDate || todayIsoDate();
  const nextDate = input.nextBillingDate || addCycleDate(startDate, input.billingCycle);

  const tenantPayload: Record<string, unknown> = {
    id: tenantId,
    ownerId: owner.uid,
    businessName: clamp(input.businessName, 120),
    industry: input.industry,
    country: clamp(input.country || 'Pakistan', 80),
    timezone: clamp(input.timezone || 'Asia/Karachi', 80),
    contactEmail: clamp(input.contactEmail || input.pendingOwnerEmail || owner.email, 160),
    contactPhone: clamp(input.contactPhone, 40),
    businessHours: clamp(input.businessHours || 'Mon-Sun 10:00-23:00', 500),
    recordingConsentEnabled: true,
    planId: input.planId,
    status: input.subscriptionStatus === 'paused' || input.subscriptionStatus === 'cancelled' ? 'suspended' : 'active',
    onboardingStep: 9,
    onboardingCompleted: true,
    minutesUsed: 0,
    callsCount: 0,
    currency: input.currency,
    customMonthlyPrice: Math.max(0, Math.min(10000000, Number(input.customMonthlyPrice) || 0)),
    customMonthlyMinutes: Math.max(0, Math.min(10000000, Math.round(Number(input.customMonthlyMinutes) || 0))),
    customMaxAgents: Math.max(1, Math.min(10000, Math.round(Number(input.customMaxAgents) || 1))),
    customMaxNumbers: Math.max(0, Math.min(10000, Math.round(Number(input.customMaxNumbers) || 1))),
    billingCycle: input.billingCycle,
    subscriptionStatus: input.subscriptionStatus,
    billingStartDate: clamp(startDate, 20),
    nextBillingDate: clamp(nextDate, 20),
    billingNotes: clamp(input.billingNotes, 500),
    ...(input.pendingOwnerEmail ? { pendingOwnerEmail: clamp(input.pendingOwnerEmail, 160) } : {}),
    ...(input.template ? { templateId: input.template.id, templateName: clamp(input.template.name, 120) } : {}),
    createdAt: now,
    updatedAt: now,
  };

  batch.set(doc(db, 'tenants', tenantId), tenantPayload);

  batch.set(doc(db, `tenants/${tenantId}/members`, owner.uid), {
    uid: owner.uid,
    tenantId,
    email: clamp(owner.email, 160),
    displayName: clamp(owner.displayName, 100),
    role: 'owner',
    status: 'active',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, `userTenants/${owner.uid}/memberships`, tenantId), {
    tenantId,
    businessName: clamp(input.businessName, 120),
    industry: input.industry,
    role: 'owner',
    status: 'active',
    createdAt: now,
  });

  // Clone template AI agent & starter knowledge doc into the new tenant workspace
  if (input.template) {
    const agentId = makeId('agt');
    batch.set(doc(db, `tenants/${tenantId}/agents`, agentId), {
      id: agentId,
      tenantId,
      name: clamp(input.template.agentName, 100),
      description: clamp(input.template.description || `Provisioned from ${input.template.name}`, 400),
      status: 'active',
      engineProvider: input.template.engineProvider,
      language: clamp(input.template.language || 'en-US', 40),
      voiceGender: input.template.voiceGender || 'neutral',
      accent: input.template.accent || 'neutral',
      responseStyle: input.template.responseStyle || 'balanced',
      autoLanguageSwitch: Boolean(input.template.autoLanguageSwitch),
      speakingSpeed: Math.min(2.0, Math.max(0.5, Number(input.template.speakingSpeed) || 1.0)),
      tone: clamp(input.template.tone, 60),
      personality: input.template.personality,
      customInstructions: clamp(input.template.customInstructions, 2000),
      greeting: clamp(input.template.greeting, 400),
      fallbackResponse: clamp(input.template.fallbackResponse, 400),
      escalationRule: clamp(input.template.escalationRule, 400),
      maxTurnCount: 25,
      enabledTools: (input.template.enabledTools || []).slice(0, 15).map((t) => clamp(t, 64)),
      createdBy: input.superAdmin.uid,
      createdAt: now,
      updatedAt: now,
    });

    if (input.template.knowledgeTitle?.trim() && input.template.knowledgeContent?.trim()) {
      const kbId = makeId('kb');
      batch.set(doc(db, `tenants/${tenantId}/knowledgeDocs`, kbId), {
        id: kbId,
        tenantId,
        title: clamp(input.template.knowledgeTitle, 140),
        category: input.template.knowledgeCategory || 'faq',
        content: clamp(input.template.knowledgeContent, 8000),
        agentId,
        sourceLabel: clamp(`Template: ${input.template.name}`, 120),
        status: 'ready',
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  try {
    await batch.commit();
    return { ...(tenantPayload as unknown as Tenant), createdAt: undefined, updatedAt: undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}`);
  }
}

export async function superAdminApplyTemplateToTenant(
  tenantId: string,
  template: ServiceTemplate,
  actorUid: string
): Promise<void> {
  const batch = writeBatch(db);
  const now = serverTimestamp();
  const agentId = makeId('agt');

  batch.set(doc(db, `tenants/${tenantId}/agents`, agentId), {
    id: agentId,
    tenantId,
    name: clamp(template.agentName, 100),
    description: clamp(template.description || `Cloned from ${template.name}`, 400),
    status: 'active',
    engineProvider: template.engineProvider,
    language: clamp(template.language || 'en-US', 40),
    voiceGender: template.voiceGender || 'neutral',
    accent: template.accent || 'neutral',
    responseStyle: template.responseStyle || 'balanced',
    autoLanguageSwitch: Boolean(template.autoLanguageSwitch),
    speakingSpeed: Math.min(2.0, Math.max(0.5, Number(template.speakingSpeed) || 1.0)),
    tone: clamp(template.tone, 60),
    personality: template.personality,
    customInstructions: clamp(template.customInstructions, 2000),
    greeting: clamp(template.greeting, 400),
    fallbackResponse: clamp(template.fallbackResponse, 400),
    escalationRule: clamp(template.escalationRule, 400),
    maxTurnCount: 25,
    enabledTools: (template.enabledTools || []).slice(0, 15).map((t) => clamp(t, 64)),
    createdBy: actorUid,
    createdAt: now,
    updatedAt: now,
  });

  if (template.knowledgeTitle?.trim() && template.knowledgeContent?.trim()) {
    const kbId = makeId('kb');
    batch.set(doc(db, `tenants/${tenantId}/knowledgeDocs`, kbId), {
      id: kbId,
      tenantId,
      title: clamp(template.knowledgeTitle, 140),
      category: template.knowledgeCategory || 'faq',
      content: clamp(template.knowledgeContent, 8000),
      agentId,
      sourceLabel: clamp(`Template: ${template.name}`, 120),
      status: 'ready',
      createdAt: now,
      updatedAt: now,
    });
  }

  batch.update(doc(db, 'tenants', tenantId), {
    templateId: template.id,
    templateName: clamp(template.name, 120),
    updatedAt: now,
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tenants/${tenantId}`);
  }
}

export async function superAdminUpdateTenantBilling(
  tenantId: string,
  updates: {
    planId?: PlanId;
    status?: 'active' | 'suspended';
    currency?: CurrencyCode;
    customMonthlyPrice?: number;
    customMonthlyMinutes?: number;
    customMaxAgents?: number;
    customMaxNumbers?: number;
    billingCycle?: BillingCycle;
    subscriptionStatus?: SubscriptionStatus;
    billingStartDate?: string;
    nextBillingDate?: string;
    lastPaymentDate?: string;
    billingNotes?: string;
    pendingOwnerEmail?: string;
  }
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.planId !== undefined) payload.planId = updates.planId;
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.currency !== undefined) payload.currency = updates.currency;
  if (updates.customMonthlyPrice !== undefined) payload.customMonthlyPrice = Math.max(0, Math.min(10000000, Number(updates.customMonthlyPrice)));
  if (updates.customMonthlyMinutes !== undefined) payload.customMonthlyMinutes = Math.max(0, Math.min(10000000, Math.round(Number(updates.customMonthlyMinutes))));
  if (updates.customMaxAgents !== undefined) payload.customMaxAgents = Math.max(1, Math.min(10000, Math.round(Number(updates.customMaxAgents))));
  if (updates.customMaxNumbers !== undefined) payload.customMaxNumbers = Math.max(0, Math.min(10000, Math.round(Number(updates.customMaxNumbers))));
  if (updates.billingCycle !== undefined) payload.billingCycle = updates.billingCycle;
  if (updates.subscriptionStatus !== undefined) payload.subscriptionStatus = updates.subscriptionStatus;
  if (updates.billingStartDate !== undefined) payload.billingStartDate = clamp(updates.billingStartDate, 20);
  if (updates.nextBillingDate !== undefined) payload.nextBillingDate = clamp(updates.nextBillingDate, 20);
  if (updates.lastPaymentDate !== undefined) payload.lastPaymentDate = clamp(updates.lastPaymentDate, 20);
  if (updates.billingNotes !== undefined) payload.billingNotes = clamp(updates.billingNotes, 500);
  if (updates.pendingOwnerEmail !== undefined) payload.pendingOwnerEmail = clamp(updates.pendingOwnerEmail, 160);

  try {
    await updateDoc(doc(db, 'tenants', tenantId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}`);
  }
}

export async function superAdminResetTenantUsage(tenantId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'tenants', tenantId), {
      minutesUsed: 0,
      callsCount: 0,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}`);
  }
}

export async function superAdminDeleteTenant(tenantId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'tenants', tenantId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}`);
  }
}

// ---- Super Admin Subscription Payments Ledger ----
export async function superAdminListPayments(): Promise<SubscriptionPayment[]> {
  try {
    const snap = await getDocs(query(collection(db, 'subscriptionPayments'), orderBy('createdAt', 'desc'), limit(100)));
    return snap.docs.map((d) => d.data() as SubscriptionPayment);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'subscriptionPayments');
  }
}

export async function superAdminRecordPayment(input: {
  tenantId: string;
  businessName: string;
  amount: number;
  currency: CurrencyCode;
  billingCycle: BillingCycle;
  periodLabel?: string;
  method: PaymentMethod;
  status: 'paid' | 'pending' | 'refunded';
  note?: string;
  paidAt: string;
  recordedBy: string;
  advanceBillingDate?: boolean;
  currentNextBillingDate?: string;
}): Promise<SubscriptionPayment> {
  const id = makeId('pay');
  const now = serverTimestamp();
  const batch = writeBatch(db);

  const paymentPayload: Record<string, unknown> = {
    id,
    tenantId: input.tenantId,
    businessName: clamp(input.businessName, 120),
    amount: Math.max(0, Math.min(10000000, Number(input.amount) || 0)),
    currency: input.currency,
    billingCycle: input.billingCycle,
    periodLabel: clamp(input.periodLabel, 60),
    method: input.method,
    status: input.status,
    note: clamp(input.note, 300),
    paidAt: clamp(input.paidAt || todayIsoDate(), 20),
    recordedBy: input.recordedBy,
    createdAt: now,
  };

  batch.set(doc(db, 'subscriptionPayments', id), paymentPayload);

  if (input.status === 'paid') {
    const nextDate = input.advanceBillingDate
      ? addCycleDate(input.currentNextBillingDate || input.paidAt || todayIsoDate(), input.billingCycle)
      : undefined;
    batch.update(doc(db, 'tenants', input.tenantId), {
      lastPaymentDate: clamp(input.paidAt || todayIsoDate(), 20),
      subscriptionStatus: 'active',
      status: 'active',
      ...(nextDate ? { nextBillingDate: nextDate } : {}),
      updatedAt: now,
    });
  }

  try {
    await batch.commit();
    return { ...(paymentPayload as unknown as SubscriptionPayment), createdAt: undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `subscriptionPayments/${id}`);
  }
}

export async function superAdminGetTenantUsageSnapshot(tenantId: string): Promise<{
  agents: Agent[];
  phoneNumbers: PhoneNumber[];
  knowledgeDocs: KnowledgeDoc[];
  recentCalls: CallRecord[];
}> {
  const [agents, phoneNumbers, knowledgeDocs, recentCalls] = await Promise.all([
    listAgents(tenantId),
    listPhoneNumbers(tenantId),
    listKnowledgeDocs(tenantId),
    getDocs(query(collection(db, `tenants/${tenantId}/calls`), orderBy('createdAt', 'desc'), limit(25))).then((s) =>
      s.docs.map((d) => d.data() as CallRecord)
    ),
  ]);
  return { agents, phoneNumbers, knowledgeDocs, recentCalls };
}

