import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  CalendarClock,
  Copy,
  CreditCard,
  Database,
  Download,
  FileCode2,
  History,
  LogOut,
  Menu,
  Mic,
  Pencil,
  Phone,
  PhoneIncoming,
  Plug,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import {
  AVAILABLE_TOOLS,
  DEFAULT_PLANS,
  INDUSTRY_OPTIONS,
  LANGUAGE_OPTIONS,
  VOICE_ACCENT_OPTIONS,
  VOICE_TONE_OPTIONS,
  WEBHOOK_EVENTS,
  formatMoney,
  getEffectiveTenantLimits,
  type ActionStatus,
  type ActionType,
  type Agent,
  type AgentPersonality,
  type AuditLog,
  type BusinessAction,
  type CallRecord,
  type EngineProvider,
  type KnowledgeCategory,
  type KnowledgeDoc,
  type PhoneNumber,
  type Plan,
  type ResponseStyle,
  type Tenant,
  type TenantMember,
  type UserProfile,
  type VoiceAccent,
  type VoiceGender,
  type VoiceHealthResponse,
  type WebhookEndpoint,
  type WebhookEvent,
} from '../types/saas';
import {
  addTenantMember,
  createAgent,
  createBusinessAction,
  createKnowledgeDoc,
  createPhoneNumber,
  deleteAgent,
  deleteKnowledgeDoc,
  deletePhoneNumber,
  deleteWebhook,
  listAgents,
  listAuditLogs,
  listBusinessActions,
  listCalls,
  listKnowledgeDocs,
  listMembers,
  listPhoneNumbers,
  listWebhooks,
  removeTenantMember,
  saveWebhook,
  submitContactInquiry,
  updateAgent,
  updateBusinessActionStatus,
  updateKnowledgeDoc,
  updatePhoneNumber,
  updateTenant,
  updateTenantMember,
  updateUserProfile,
} from '../lib/dataService';
import { auth } from '../lib/firebase';
import { retrieveTenantKnowledge } from '../lib/knowledgeMatcher';
import { dispatchTenantWebhook } from '../lib/webhookClient';
import { VoicePlayground } from './VoicePlayground';
import { SuperAdminView } from './SuperAdminView';

type SectionId =
  | 'overview'
  | 'agents'
  | 'playground'
  | 'knowledge'
  | 'numbers'
  | 'calls'
  | 'actions'
  | 'integrations'
  | 'staff'
  | 'billing'
  | 'settings'
  | 'super_admin';

interface DashboardWorkspaceProps {
  user: UserProfile;
  tenant: Tenant;
  workspaces: Array<{ id: string; businessName: string; industry: string }>;
  plans: Plan[];
  isSuperAdmin: boolean;
  onSwitchTenant: (tenantId: string) => void;
  onTenantUpdated: (tenant: Tenant) => void;
  onUserUpdated: (user: UserProfile) => void;
  onSignOut: () => void;
  onNewBusiness: () => void;
  onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

interface RealVoiceOption {
  id: string;
  name: string;
  language?: string;
  gender?: string;
}

export function DashboardWorkspace({
  user,
  tenant,
  workspaces,
  plans,
  isSuperAdmin,
  onSwitchTenant,
  onTenantUpdated,
  onUserUpdated,
  onSignOut,
  onNewBusiness,
  onToast,
}: DashboardWorkspaceProps) {
  const [section, setSection] = useState<SectionId>('overview');
  const [mobileMenu, setMobileMenu] = useState(false);

  const [agents, setAgents] = useState<Agent[]>([]);
  const [knowledgeDocs, setKnowledgeDocs] = useState<KnowledgeDoc[]>([]);
  const [phoneNumbers, setPhoneNumbers] = useState<PhoneNumber[]>([]);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [actions, setActions] = useState<BusinessAction[]>([]);
  const [members, setMembers] = useState<TenantMember[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookEndpoint[]>([]);
  const [loading, setLoading] = useState(true);

  const [voiceHealth, setVoiceHealth] = useState<VoiceHealthResponse | null>(null);
  const [realVoices, setRealVoices] = useState<RealVoiceOption[]>([]);
  const [realModels, setRealModels] = useState<Array<{ id: string }>>([]);
  const [telephonyProviders, setTelephonyProviders] = useState<Array<{ id: string; name: string; status: string; description: string }>>([]);

  const [selectedCall, setSelectedCall] = useState<CallRecord | null>(null);
  const [simulatedCaller, setSimulatedCaller] = useState<string | undefined>(undefined);

  // Agent modal
  const [editingAgent, setEditingAgent] = useState<Partial<Agent> | null>(null);
  // Knowledge form
  const [editingKbId, setEditingKbId] = useState<string | null>(null);
  const [kbTitle, setKbTitle] = useState('');
  const [kbCategory, setKbCategory] = useState<KnowledgeCategory>('faq');
  const [kbContent, setKbContent] = useState('');
  const [kbAgentId, setKbAgentId] = useState('');
  const [kbQuery, setKbQuery] = useState('');
  // Phone form
  const [numVal, setNumVal] = useState('');
  const [numLabel, setNumLabel] = useState('');
  const [numProvider, setNumProvider] = useState<PhoneNumber['provider']>('simulator');
  const [numAgentId, setNumAgentId] = useState('');
  const [setupNote, setSetupNote] = useState('');
  const [sendingSetupReq, setSendingSetupReq] = useState(false);
  const [sipConfigNumber, setSipConfigNumber] = useState<PhoneNumber | null>(null);
  // Call filters
  const [callSearch, setCallSearch] = useState('');
  const [callFilter, setCallFilter] = useState<'all' | 'completed' | 'transferred' | 'missed'>('all');
  // Action form
  const [actType, setActType] = useState<ActionType>('reservation');
  const [actName, setActName] = useState('');
  const [actContact, setActContact] = useState('');
  const [actSummary, setActSummary] = useState('');
  const [actWhen, setActWhen] = useState('');
  // Staff form
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffUid, setStaffUid] = useState('');
  const [staffRole, setStaffRole] = useState<'admin' | 'staff'>('staff');
  // Webhook form
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [whEvents, setWhEvents] = useState<WebhookEvent[]>(['call.completed', 'order.created']);
  const [testingWhId, setTestingWhId] = useState<string | null>(null);
  // Settings form
  const [bizName, setBizName] = useState(tenant.businessName);
  const [bizHours, setBizHours] = useState(tenant.businessHours || '');
  const [bizAddress, setBizAddress] = useState(tenant.address || '');
  const [bizPhone, setBizPhone] = useState(tenant.contactPhone || '');
  const [recordingConsent, setRecordingConsent] = useState(tenant.recordingConsentEnabled);
  const [strictPrivacy, setStrictPrivacy] = useState(Boolean(tenant.strictPrivacyMode));
  const [profileName, setProfileName] = useState(user.displayName);

  const effectiveLimits = useMemo(
    () => getEffectiveTenantLimits(tenant, plans.length ? plans : DEFAULT_PLANS),
    [plans, tenant]
  );
  const activePlan = effectiveLimits.basePlan;

  async function refreshEngine() {
    try {
      const [hRes, vRes, mRes, tRes] = await Promise.all([
        fetch('/api/voice/health'),
        fetch('/api/voice/voices'),
        fetch('/api/voice/models'),
        fetch('/api/telephony/providers'),
      ]);
      if (hRes.ok) setVoiceHealth((await hRes.json()) as VoiceHealthResponse);
      if (vRes.ok) {
        const vj = (await vRes.json()) as { ok: boolean; voices?: RealVoiceOption[] };
        setRealVoices(vj.ok && Array.isArray(vj.voices) ? vj.voices : []);
      }
      if (mRes.ok) {
        const mj = (await mRes.json()) as { ok: boolean; models?: Array<{ id: string }> };
        setRealModels(mj.ok && Array.isArray(mj.models) ? mj.models : []);
      }
      if (tRes.ok) {
        const tj = (await tRes.json()) as { providers?: Array<{ id: string; name: string; status: string; description: string }> };
        if (tj.providers) setTelephonyProviders(tj.providers);
      }
    } catch {
      // Backend unreachable
    }
  }

  async function loadWorkspace() {
    setLoading(true);
    try {
      const [a, kb, nums, cl, acts, mem, logs, whs] = await Promise.all([
        listAgents(tenant.id),
        listKnowledgeDocs(tenant.id),
        listPhoneNumbers(tenant.id),
        listCalls(tenant.id),
        listBusinessActions(tenant.id),
        listMembers(tenant.id),
        listAuditLogs(tenant.id).catch(() => []),
        listWebhooks(tenant.id).catch(() => []),
      ]);
      setAgents(a);
      setKnowledgeDocs(kb);
      setPhoneNumbers(nums);
      setCalls(cl);
      setActions(acts);
      setMembers(mem);
      setAuditLogs(logs);
      setWebhooks(whs);
    } catch {
      onToast('Error loading workspace data. Verify membership permissions.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setBizName(tenant.businessName);
    setBizHours(tenant.businessHours || '');
    setBizAddress(tenant.address || '');
    setBizPhone(tenant.contactPhone || '');
    setRecordingConsent(tenant.recordingConsentEnabled);
    setStrictPrivacy(Boolean(tenant.strictPrivacyMode));
    setEditingKbId(null);
    setKbTitle('');
    setKbContent('');
    setSelectedCall(null);
    loadWorkspace();
    refreshEngine();
  }, [tenant.id]);

  // Derived metrics
  const answeredCalls = calls.filter((c) => c.status === 'completed').length;
  const transferredCalls = calls.filter((c) => c.outcome?.toLowerCase().includes('transfer')).length;
  const avgDuration = calls.length
    ? Math.round(calls.reduce((s, c) => s + (c.durationSeconds || 0), 0) / calls.length)
    : 0;
  const callTrendData = useMemo(() => {
    const map = new Map<string, { day: string; calls: number; minutes: number }>();
    for (const c of calls.slice(0, 30).reverse()) {
      const day = c.createdAt ? new Date(c.createdAt.seconds * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Recent';
      const cur = map.get(day) || { day, calls: 0, minutes: 0 };
      cur.calls += 1;
      cur.minutes = Number((cur.minutes + (c.durationSeconds || 0) / 60).toFixed(1));
      map.set(day, cur);
    }
    return Array.from(map.values());
  }, [calls]);

  const filteredCalls = useMemo(() => {
    return calls.filter((c) => {
      const matchFilter =
        callFilter === 'all' ||
        (callFilter === 'transferred' ? c.outcome?.toLowerCase().includes('transfer') : c.status === callFilter);
      const q = callSearch.trim().toLowerCase();
      const matchSearch =
        !q ||
        c.agentName.toLowerCase().includes(q) ||
        (c.callerNumber || '').toLowerCase().includes(q) ||
        c.transcript.toLowerCase().includes(q);
      return matchFilter && matchSearch;
    });
  }, [calls, callFilter, callSearch]);

  const kbHits = useMemo(
    () => (kbQuery.trim() ? retrieveTenantKnowledge(kbQuery, knowledgeDocs, undefined, 5) : []),
    [kbQuery, knowledgeDocs]
  );

  // Handlers
  async function handleSaveAgent(e: React.FormEvent) {
    e.preventDefault();
    if (!editingAgent || !editingAgent.name?.trim()) {
      onToast('Agent name is required.', 'error');
      return;
    }
    try {
      if (editingAgent.id) {
        await updateAgent(tenant.id, editingAgent.id, user.uid, editingAgent);
        onToast('Agent configuration updated.', 'success');
      } else {
        if (!isSuperAdmin && agents.length >= effectiveLimits.maxAgents) {
          onToast(`Agent limit reached (${agents.length}/${effectiveLimits.maxAgents}). Contact Super Admin to upgrade your quota.`, 'error');
          return;
        }
        await createAgent(tenant.id, user.uid, {
          name: editingAgent.name.trim(),
          description: editingAgent.description || '',
          status: editingAgent.status || 'active',
          engineProvider: (editingAgent.engineProvider || 'izwi') as EngineProvider,
          sttModel: editingAgent.sttModel || '',
          llmModel: editingAgent.llmModel || '',
          ttsModel: editingAgent.ttsModel || '',
          voiceId: editingAgent.voiceId || '',
          voiceGender: (editingAgent.voiceGender || 'neutral') as VoiceGender,
          accent: (editingAgent.accent || 'pakistani') as VoiceAccent,
          responseStyle: (editingAgent.responseStyle || 'balanced') as ResponseStyle,
          autoLanguageSwitch: Boolean(editingAgent.autoLanguageSwitch),
          language: editingAgent.language || 'en-US',
          speakingSpeed: editingAgent.speakingSpeed ?? 1.0,
          tone: editingAgent.tone || 'warm',
          personality: (editingAgent.personality || 'helpful') as AgentPersonality,
          customInstructions: editingAgent.customInstructions || '',
          greeting: editingAgent.greeting || `Thank you for calling ${tenant.businessName}. How can I help you?`,
          fallbackResponse: editingAgent.fallbackResponse || 'Let me connect you with a human team member for that.',
          escalationRule: editingAgent.escalationRule || 'Transfer when requested or on urgent issues.',
          maxTurnCount: editingAgent.maxTurnCount || 25,
          enabledTools: editingAgent.enabledTools || ['check_business_hours', 'transfer_to_human'],
        });
        onToast('AI agent created.', 'success');
      }
      setEditingAgent(null);
      await loadWorkspace();
    } catch {
      onToast('Could not save agent. Ensure you are a workspace admin.', 'error');
    }
  }

  async function handleDeleteAgent(agentId: string) {
    try {
      await deleteAgent(tenant.id, agentId, user.uid);
      setAgents((prev) => prev.filter((a) => a.id !== agentId));
      onToast('Agent deleted.', 'info');
    } catch {
      onToast('Could not delete agent.', 'error');
    }
  }

  async function handleAddKnowledge(e: React.FormEvent) {
    e.preventDefault();
    if (!kbTitle.trim() || !kbContent.trim()) {
      onToast('Title and content are required.', 'error');
      return;
    }
    try {
      if (editingKbId) {
        await updateKnowledgeDoc(tenant.id, editingKbId, user.uid, {
          title: kbTitle,
          category: kbCategory,
          content: kbContent,
          agentId: kbAgentId,
          status: 'ready',
        });
        setEditingKbId(null);
        onToast('Knowledge entry updated.', 'success');
      } else {
        await createKnowledgeDoc(tenant.id, user.uid, {
          title: kbTitle,
          category: kbCategory,
          content: kbContent,
          agentId: kbAgentId,
          sourceLabel: 'Dashboard Entry',
          status: 'ready',
        });
        onToast('Knowledge entry saved.', 'success');
      }
      setKbTitle('');
      setKbContent('');
      await loadWorkspace();
    } catch {
      onToast('Could not save knowledge entry.', 'error');
    }
  }

  function handleKnowledgeFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) {
      onToast('File too large. Keep uploads under 512 KB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const raw = String(reader.result || '').trim();
      if (!raw) {
        onToast('Selected file appears empty.', 'error');
        return;
      }
      let content = raw;
      if (file.name.toLowerCase().endsWith('.json')) {
        try {
          content = JSON.stringify(JSON.parse(raw), null, 2);
        } catch {
          // keep raw text if invalid JSON
        }
      }
      try {
        await createKnowledgeDoc(tenant.id, user.uid, {
          title: file.name.replace(/\.[^/.]+$/, '').slice(0, 120) || 'Imported Document',
          category: kbCategory,
          content: content.slice(0, 8000),
          agentId: kbAgentId,
          sourceLabel: `File: ${file.name.slice(0, 100)}`,
          status: 'ready',
        });
        onToast(`Imported ${file.name} into Knowledge Base${content.length > 8000 ? ' (trimmed to 8,000 chars)' : ''}.`, 'success');
        await loadWorkspace();
      } catch {
        onToast('Could not import file.', 'error');
      }
    };
    reader.readAsText(file);
  }

  function handleExportCallsCsv() {
    if (filteredCalls.length === 0) {
      onToast('No calls to export.', 'info');
      return;
    }
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
    const header = ['Call ID', 'Agent', 'Caller', 'Mode', 'Status', 'Outcome', 'Duration (s)', 'Consent', 'Tools', 'Transcript'];
    const rows = filteredCalls.map((c) => [
      esc(c.id),
      esc(c.agentName),
      esc(c.callerNumber || ''),
      esc(c.mode),
      esc(c.status),
      esc(c.outcome || ''),
      esc(c.durationSeconds),
      esc(c.consentRecorded ? 'Yes' : 'No'),
      esc((c.toolsExecuted || []).join('; ')),
      esc(c.transcript || ''),
    ].join(','));
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${tenant.businessName.replace(/[^a-z0-9]/gi, '_')}_calls.csv`;
    link.click();
    URL.revokeObjectURL(url);
    onToast(`Exported ${filteredCalls.length} call record(s).`, 'success');
  }

  function handleDownloadTranscript(call: CallRecord) {
    const body = [
      `Business: ${tenant.businessName}`,
      `Agent: ${call.agentName}`,
      `Caller: ${call.callerNumber || 'Unknown'}`,
      `Mode: ${call.mode}`,
      `Status: ${call.status} (${call.outcome || 'N/A'})`,
      `Duration: ${call.durationSeconds}s`,
      `Consent Recorded: ${call.consentRecorded ? 'Yes' : 'No'}`,
      `Tools Executed: ${(call.toolsExecuted || []).join(', ') || 'None'}`,
      '',
      '--- TRANSCRIPT ---',
      call.transcript || '(empty)',
    ].join('\n');
    const blob = new Blob([body], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `transcript_${call.id}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function handleAddStaff(e: React.FormEvent) {
    e.preventDefault();
    if (!staffName.trim() || !staffEmail.trim()) {
      onToast('Name and email are required.', 'error');
      return;
    }
    try {
      await addTenantMember(tenant.id, user.uid, {
        displayName: staffName,
        email: staffEmail,
        uid: staffUid || undefined,
        role: staffRole,
      });
      setStaffName('');
      setStaffEmail('');
      setStaffUid('');
      setStaffRole('staff');
      onToast(staffUid ? 'Staff member activated.' : 'Staff invitation saved.', 'success');
      await loadWorkspace();
    } catch {
      onToast('Could not add member. Ensure you are a workspace admin.', 'error');
    }
  }

  async function handleAddWebhook(e: React.FormEvent) {
    e.preventDefault();
    if (!whName.trim() || !whUrl.trim().startsWith('http')) {
      onToast('Provide a valid name and http(s):// webhook URL.', 'error');
      return;
    }
    if (whEvents.length === 0) {
      onToast('Select at least one event trigger.', 'error');
      return;
    }
    try {
      await saveWebhook(tenant.id, user.uid, {
        name: whName,
        url: whUrl,
        events: whEvents,
        enabled: true,
      });
      setWhName('');
      setWhUrl('');
      onToast('Webhook endpoint saved.', 'success');
      await loadWorkspace();
    } catch {
      onToast('Could not save webhook endpoint.', 'error');
    }
  }

  async function handleTestWebhook(wh: WebhookEndpoint) {
    setTestingWhId(wh.id);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/tenant/test-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          tenantId: tenant.id,
          url: wh.url,
          name: wh.name,
          events: wh.events,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; statusCode?: number; message?: string; error?: string };
      const statusLabel = json.ok ? `HTTP ${json.statusCode || 200} OK` : (json.statusCode ? `HTTP ${json.statusCode}` : 'Failed');
      await saveWebhook(tenant.id, user.uid, {
        id: wh.id,
        name: wh.name,
        url: wh.url,
        events: wh.events,
        enabled: wh.enabled,
        lastTestStatus: statusLabel,
        lastTestedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      }).catch(() => undefined);
      onToast(json.message || json.error || statusLabel, json.ok ? 'success' : 'error');
      await loadWorkspace();
    } catch {
      onToast('Webhook test request failed.', 'error');
    } finally {
      setTestingWhId(null);
    }
  }

  async function handleAddPhone(e: React.FormEvent) {
    e.preventDefault();
    if (numVal.trim().length < 4) {
      onToast('Enter a valid phone number or SIP identifier.', 'error');
      return;
    }
    if (!isSuperAdmin && phoneNumbers.length >= effectiveLimits.maxNumbers) {
      onToast(`Phone number limit reached (${phoneNumbers.length}/${effectiveLimits.maxNumbers}). Contact Super Admin to upgrade your quota.`, 'error');
      return;
    }
    try {
      await createPhoneNumber(tenant.id, user.uid, {
        number: numVal.trim(),
        label: numLabel.trim() || 'Business Line',
        provider: numProvider,
        agentId: numAgentId,
        status: numProvider === 'simulator' ? 'active' : 'pending_carrier',
      });
      setNumVal('');
      setNumLabel('');
      onToast('Phone number added.', 'success');
      await loadWorkspace();
    } catch {
      onToast('Could not add phone number.', 'error');
    }
  }

  async function handleSimulateIncoming(num: PhoneNumber) {
    const chosenAgent = num.agentId || agents[0]?.id;
    if (!chosenAgent) {
      onToast('Create an AI agent first to answer simulated calls.', 'error');
      return;
    }
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/telephony/simulate-call', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          tenantId: tenant.id,
          agentId: chosenAgent,
          callerNumber: '+1 555 014 8892',
          dialedNumber: num.number,
        }),
      });
      if (res.ok) {
        setSimulatedCaller('+1 555 014 8892');
        setSection('playground');
        onToast(`Simulated inbound call routed from ${num.number}.`, 'info');
      }
    } catch {
      onToast('Simulator endpoint unreachable.', 'error');
    }
  }

  async function handleAddAction(e: React.FormEvent) {
    e.preventDefault();
    if (!actName.trim() || !actSummary.trim()) {
      onToast('Customer name and summary are required.', 'error');
      return;
    }
    try {
      await createBusinessAction(tenant.id, {
        type: actType,
        customerName: actName,
        customerContact: actContact,
        summary: actSummary,
        scheduledFor: actWhen,
        status: 'pending',
      });
      const whEvent: WebhookEvent =
        actType === 'order'
          ? 'order.created'
          : actType === 'reservation'
            ? 'reservation.created'
            : actType === 'appointment'
              ? 'appointment.scheduled'
              : 'customer.created';
      void dispatchTenantWebhook(tenant.id, whEvent, webhooks, {
        type: actType,
        customerName: actName,
        customerContact: actContact,
        summary: actSummary,
        scheduledFor: actWhen,
        status: 'pending',
      });
      setActName('');
      setActContact('');
      setActSummary('');
      setActWhen('');
      onToast('Record created.', 'success');
      await loadWorkspace();
    } catch {
      onToast('Could not create record.', 'error');
    }
  }

  function buildSipConfigText(n: PhoneNumber): string {
    const cleanExt = n.number.replace(/[^a-zA-Z0-9]/g, '') || 'mainline';
    const assignedAgent = n.agentId || agents[0]?.id || 'default-agent';
    const safeTenant = tenant.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const hostHint = typeof window !== 'undefined' ? window.location.hostname : 'YOUR_SERVER_HOST';
    return `; ==========================================================
; Voxloom Asterisk PJSIP / PTCL / Nayatel / GSM-SIP Template
; Workspace: ${tenant.businessName} (${safeTenant})
; Line: ${n.number} (${n.label || n.provider})
; Assigned Agent ID: ${assignedAgent}
; ==========================================================

; --- /etc/asterisk/pjsip.conf ---
[trunk-${cleanExt}]
type=registration
outbound_auth=auth-${cleanExt}
server_uri=sip:YOUR_SIP_PROVIDER_HOST
client_uri=sip:YOUR_SIP_USERNAME@YOUR_SIP_PROVIDER_HOST
retry_interval=60

[auth-${cleanExt}]
type=auth
auth_type=userpass
username=YOUR_SIP_USERNAME
password=YOUR_SIP_PASSWORD

[aor-${cleanExt}]
type=aor
contact=sip:YOUR_SIP_PROVIDER_HOST:5060

[endpoint-${cleanExt}]
type=endpoint
context=voxloom-inbound-${cleanExt}
disallow=all
allow=ulaw,alaw,opus
outbound_auth=auth-${cleanExt}
aors=aor-${cleanExt}
direct_media=no

[identify-${cleanExt}]
type=identify
endpoint=endpoint-${cleanExt}
match=YOUR_SIP_PROVIDER_IP

; --- /etc/asterisk/extensions.conf ---
[voxloom-inbound-${cleanExt}]
exten => _X.,1,NoOp(Inbound call for ${tenant.businessName} on ${n.number})
 same => n,Set(TENANT_ID=${safeTenant})
 same => n,Set(AGENT_ID=${assignedAgent})
 same => n,Answer()
 same => n,Stasis(voxloom-voice-app,${safeTenant},${assignedAgent},\${CALLERID(num)})
 same => n,Hangup()

; --- Webhook / ARI Bridge Notes ---
; ARI URL: http://YOUR_ASTERISK_HOST:8088 (configure in Super Admin -> API Keys)
; Webhook callback host: https://${hostHint}/api/telephony/webhook
; For existing SIM numbers: configure carrier call forwarding to your SIP DID
; or register a compatible GSM-to-SIP gateway as the trunk peer above.`;
  }

  function downloadUsageSummary() {
    const lines = [
      `Voxloom Usage & Billing Summary`,
      `===============================`,
      `Generated: ${new Date().toISOString()}`,
      `Business: ${tenant.businessName}`,
      `Workspace ID: ${tenant.id}`,
      `Plan: ${activePlan.name}`,
      `Price: ${formatMoney(effectiveLimits.monthlyPrice, effectiveLimits.currency)} / ${effectiveLimits.billingCycle}`,
      `Subscription Status: ${effectiveLimits.subscriptionStatus.replace(/_/g, ' ')}`,
      `Next Billing Date: ${tenant.nextBillingDate || 'Not scheduled'}`,
      `Last Payment Date: ${tenant.lastPaymentDate || 'None recorded'}`,
      ``,
      `Usage Counters`,
      `--------------`,
      `Monthly AI Minutes: ${(tenant.minutesUsed || 0).toFixed(1)} / ${effectiveLimits.monthlyMinutes} (${usagePct}%)`,
      `Agents: ${agents.length} / ${effectiveLimits.maxAgents}`,
      `Phone Numbers: ${phoneNumbers.length} / ${effectiveLimits.maxNumbers}`,
      `Knowledge Docs: ${knowledgeDocs.length} / ${activePlan.maxKnowledgeDocs}`,
      `Total Logged Calls: ${calls.length}`,
      `Total Logged Actions (Bookings/Orders): ${actions.length}`,
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `voxloom-usage-${tenant.id.slice(0, 12)}-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    try {
      await updateTenant(tenant.id, {
        businessName: bizName,
        businessHours: bizHours,
        address: bizAddress,
        contactPhone: bizPhone,
        recordingConsentEnabled: recordingConsent,
        strictPrivacyMode: strictPrivacy,
      });
      await updateUserProfile(user.uid, { displayName: profileName });
      onTenantUpdated({
        ...tenant,
        businessName: bizName,
        businessHours: bizHours,
        address: bizAddress,
        contactPhone: bizPhone,
        recordingConsentEnabled: recordingConsent,
        strictPrivacyMode: strictPrivacy,
      });
      onUserUpdated({ ...user, displayName: profileName });
      onToast('Settings saved.', 'success');
    } catch {
      onToast('Could not save settings.', 'error');
    }
  }

  const navItems: Array<{ id: SectionId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: Activity },
    { id: 'agents', label: 'AI Agents', icon: Bot },
    { id: 'playground', label: 'Voice Playground', icon: Mic },
    { id: 'knowledge', label: 'Knowledge Base', icon: Database },
    { id: 'numbers', label: 'Phone Numbers', icon: Phone },
    { id: 'calls', label: 'Call History', icon: History },
    { id: 'actions', label: 'Orders & Bookings', icon: CalendarClock },
    { id: 'integrations', label: 'Integrations', icon: Plug },
    { id: 'staff', label: 'Staff & Audit', icon: Users },
    { id: 'billing', label: 'Usage & Billing', icon: CreditCard },
    { id: 'settings', label: 'Settings', icon: Settings },
    ...(isSuperAdmin ? [{ id: 'super_admin' as SectionId, label: 'Super Admin', icon: ShieldCheck }] : []),
  ];

  const activeNav = navItems.find((n) => n.id === section);
  const usagePct = effectiveLimits.monthlyMinutes > 0
    ? Math.min(100, Math.round(((tenant.minutesUsed || 0) / effectiveLimits.monthlyMinutes) * 100))
    : 0;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#F1F5F9] flex">
      {/* Sidebar Desktop */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-800/80 bg-[#0D131F]">
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800/80">
          <span className="text-lg font-bold text-white tracking-tight">Voxloom</span>
        </div>

        <div className="px-4 py-4 border-b border-slate-800/80 space-y-2">
          <p className="text-xs text-slate-500">Workspace</p>
          {workspaces.length > 1 ? (
            <select
              value={tenant.id}
              onChange={(e) => onSwitchTenant(e.target.value)}
              aria-label="Switch workspace"
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-white truncate"
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>{w.businessName}</option>
              ))}
            </select>
          ) : (
            <p className="text-sm font-semibold text-white truncate">{tenant.businessName}</p>
          )}
          <p className="text-xs text-slate-400 capitalize">
            {tenant.industry.replace('_', ' ')} · {activePlan.name}
          </p>
        </div>

        <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#3B82F6]/15 text-white font-medium'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#3B82F6]' : 'text-slate-500'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800/80 space-y-1">
          <button
            onClick={onNewBusiness}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-slate-300 hover:text-white hover:bg-slate-800/60 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4 text-slate-500" />
            New Business Workspace
          </button>
          <button
            onClick={onSignOut}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-slate-400 hover:text-red-300 hover:bg-slate-800/60 rounded-lg transition-colors"
          >
            <LogOut className="w-4 h-4 text-slate-500" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenu && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenu(false)} />
          <div className="relative w-72 bg-[#0D131F] border-r border-slate-800 h-full flex flex-col p-4">
            <div className="flex items-center justify-between mb-4">
              <span className="text-lg font-bold text-white">Voxloom</span>
              <button onClick={() => setMobileMenu(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            {workspaces.length > 1 && (
              <div className="mb-4 pb-4 border-b border-slate-800">
                <p className="text-[11px] text-slate-500 mb-1">Workspace</p>
                <select
                  value={tenant.id}
                  onChange={(e) => {
                    onSwitchTenant(e.target.value);
                    setMobileMenu(false);
                  }}
                  aria-label="Switch workspace"
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-white truncate"
                >
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>{w.businessName}</option>
                  ))}
                </select>
              </div>
            )}
            <nav className="flex-1 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={() => { setSection(item.id); setMobileMenu(false); }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm ${
                      section === item.id ? 'bg-[#3B82F6]/15 text-white' : 'text-slate-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <button
              onClick={onSignOut}
              className="mt-4 flex items-center gap-2 px-3 py-2.5 text-sm text-slate-400 border-t border-slate-800"
            >
              <LogOut className="w-4 h-4" /> Sign Out
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-5 lg:px-8 border-b border-slate-800/80 bg-[#0B0F17] flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenu(true)}
              aria-label="Open menu"
              className="lg:hidden text-slate-300 hover:text-white"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-400 truncate">
              <span>{tenant.businessName}</span>
              <span className="mx-2 text-slate-600">/</span>
              <span className="text-white font-medium">{activeNav?.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs text-slate-400">
              {voiceHealth?.primary.reachable ? 'Izwi Connected' : 'Izwi Offline · Preview Mode'}
            </span>
            <button
              onClick={() => setSection('playground')}
              className="px-3.5 py-1.5 text-xs font-medium bg-[#3B82F6] hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap"
            >
              Test Voice
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 lg:p-8 max-w-7xl w-full mx-auto">
          {loading ? (
            <div className="space-y-4">
              <div className="h-8 w-48 bg-slate-800/60 rounded animate-pulse" />
              <div className="grid sm:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-24 bg-[#111827] border border-slate-800 rounded-xl animate-pulse" />
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* ---- OVERVIEW ---- */}
              {section === 'overview' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-bold text-white">Workspace Overview</h1>
                    <p className="text-sm text-slate-400 mt-1">
                      Isolated tenant performance for {tenant.businessName}.
                    </p>
                  </div>

                  {usagePct >= 90 && (
                    <div className="border border-amber-700/70 bg-amber-950/25 rounded-xl px-4 py-3 text-xs text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span>
                        <strong>Quota alert:</strong> This workspace has used <strong>{usagePct}%</strong> of its monthly AI minutes ({(tenant.minutesUsed || 0).toFixed(1)} / {effectiveLimits.monthlyMinutes}).
                      </span>
                      <button
                        type="button"
                        onClick={() => setSection('billing')}
                        className="text-amber-100 underline whitespace-nowrap self-start sm:self-auto"
                      >
                        View Usage
                      </button>
                    </div>
                  )}

                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {[
                      { label: 'Total Calls', value: calls.length, sub: `${answeredCalls} answered` },
                      { label: 'AI Minutes Used', value: (tenant.minutesUsed || 0).toFixed(1), sub: `of ${effectiveLimits.monthlyMinutes} monthly` },
                      { label: 'Active Agents', value: agents.filter((a) => a.status === 'active').length, sub: `${agents.length} total configured` },
                      { label: 'Avg Call Duration', value: `${avgDuration}s`, sub: `${transferredCalls} human transfers` },
                    ].map((k) => (
                      <div key={k.label} className="bg-[#111827] border border-slate-800 rounded-xl p-5">
                        <p className="text-xs text-slate-400 mb-2">{k.label}</p>
                        <p className="text-2xl font-bold text-white font-mono tabular-nums">{k.value}</p>
                        <p className="text-xs text-slate-500 mt-1">{k.sub}</p>
                      </div>
                    ))}
                  </div>

                  <div className="grid lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-8 bg-[#111827] border border-slate-800 rounded-xl p-6">
                      <h3 className="text-sm font-semibold text-white mb-4">Call Activity</h3>
                      {callTrendData.length === 0 ? (
                        <div className="h-56 flex flex-col items-center justify-center text-center">
                          <p className="text-sm text-slate-300">No calls recorded yet</p>
                          <p className="text-xs text-slate-500 mt-1 mb-4">
                            Run a test session in the Voice Playground to record your first call.
                          </p>
                          <button
                            onClick={() => setSection('playground')}
                            className="px-4 py-2 bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-medium rounded-lg"
                          >
                            Open Voice Playground
                          </button>
                        </div>
                      ) : (
                        <div className="h-56">
                          <ResponsiveContainer width="100%" height="100%">
                            <AreaChart data={callTrendData}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                              <XAxis dataKey="day" stroke="#94A3B8" fontSize={12} />
                              <YAxis stroke="#94A3B8" fontSize={12} allowDecimals={false} />
                              <Tooltip
                                contentStyle={{
                                  backgroundColor: '#0B0F17',
                                  border: '1px solid #334155',
                                  borderRadius: 8,
                                  color: '#F1F5F9',
                                }}
                              />
                              <Area type="monotone" dataKey="calls" stroke="#3B82F6" fill="#3B82F6" fillOpacity={0.18} />
                            </AreaChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-4 bg-[#111827] border border-slate-800 rounded-xl p-6 flex flex-col justify-between">
                      <div>
                        <h3 className="text-sm font-semibold text-white mb-4">Workspace Readiness</h3>
                        <ul className="space-y-3 text-xs">
                          <li className="flex justify-between text-slate-300">
                            <span>AI Agents</span>
                            <span className="font-mono">{agents.length > 0 ? 'Ready' : 'Needed'}</span>
                          </li>
                          <li className="flex justify-between text-slate-300">
                            <span>Knowledge Docs</span>
                            <span className="font-mono tabular-nums">{knowledgeDocs.length}</span>
                          </li>
                          <li className="flex justify-between text-slate-300">
                            <span>Phone Lines</span>
                            <span className="font-mono tabular-nums">{phoneNumbers.length}</span>
                          </li>
                          <li className="flex justify-between text-slate-300">
                            <span>Izwi Voice Engine</span>
                            <span className={voiceHealth?.primary.reachable ? 'text-emerald-400 font-mono' : 'text-amber-400 font-mono'}>
                              {voiceHealth?.primary.reachable ? 'Connected' : 'Offline'}
                            </span>
                          </li>
                        </ul>
                      </div>
                      <div className="pt-5 mt-5 border-t border-slate-800">
                        <div className="flex justify-between text-xs text-slate-400 mb-1.5">
                          <span>Monthly Quota</span>
                          <span className="font-mono tabular-nums">{usagePct}%</span>
                        </div>
                        <div className="h-2 bg-[#0B0F17] rounded-full overflow-hidden">
                          <div className="h-full bg-[#3B82F6]" style={{ width: `${usagePct}%` }} />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ---- AI AGENTS ---- */}
              {section === 'agents' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h1 className="text-2xl font-bold text-white">AI Agents</h1>
                      <p className="text-sm text-slate-400 mt-1">
                        Configure voice identity, personality, greeting, tools, and escalation rules.
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        const ind = INDUSTRY_OPTIONS.find((i) => i.value === tenant.industry) || INDUSTRY_OPTIONS[0];
                        setEditingAgent({
                          name: '',
                          description: '',
                          status: 'active',
                          engineProvider: 'izwi',
                          voiceGender: 'female',
                          accent: 'pakistani',
                          responseStyle: 'balanced',
                          autoLanguageSwitch: true,
                          language: 'en-US',
                          speakingSpeed: 1.0,
                          personality: 'friendly',
                          tone: 'warm',
                          greeting: ind.sampleGreeting,
                          fallbackResponse: 'I do not have that information right now. Would you like me to transfer you to a team member?',
                          escalationRule: 'Escalate immediately when caller asks for a human or reports an emergency.',
                          maxTurnCount: 25,
                          enabledTools: ind.sampleTools,
                        });
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" /> Create Agent
                    </button>
                  </div>

                  {agents.length === 0 ? (
                    <div className="bg-[#111827] border border-slate-800 rounded-xl p-12 text-center">
                      <Bot className="w-8 h-8 text-slate-500 mx-auto mb-3" />
                      <p className="text-base font-medium text-white">No AI agents configured</p>
                      <p className="text-sm text-slate-400 mt-1">Create an agent to answer inquiries, take bookings, or handle calls.</p>
                    </div>
                  ) : (
                    <div className="grid md:grid-cols-2 gap-5">
                      {agents.map((a) => (
                        <div key={a.id} className="bg-[#111827] border border-slate-800 rounded-xl p-6 flex flex-col justify-between">
                          <div>
                            <div className="flex items-start justify-between gap-4 mb-2">
                              <div>
                                <h3 className="text-base font-semibold text-white">{a.name}</h3>
                                <p className="text-xs text-slate-400 mt-0.5 capitalize">
                                  {a.voiceGender || 'neutral'} · {a.tone || 'warm'} · {a.personality} · {a.accent || 'neutral'} · {a.language}
                                  {a.autoLanguageSwitch ? ' · auto-switch' : ''}
                                </p>
                              </div>
                              <span className="text-xs font-mono text-slate-500 tabular-nums">{a.speakingSpeed.toFixed(1)}x</span>
                            </div>
                            <p className="text-sm text-slate-300 mt-3 line-clamp-2">{a.greeting}</p>
                            <p className="text-xs text-slate-500 font-mono mt-3">
                              Tools: {(a.enabledTools || []).join(', ') || 'none'}
                            </p>
                          </div>
                          <div className="flex items-center gap-3 mt-5 pt-4 border-t border-slate-800">
                            <button
                              onClick={() => setEditingAgent(a)}
                              className="px-3 py-1.5 text-xs font-medium border border-slate-700 hover:border-slate-500 text-slate-200 rounded-lg"
                            >
                              Configure
                            </button>
                            <button
                              onClick={() => setSection('playground')}
                              className="px-3 py-1.5 text-xs font-medium text-[#3B82F6] hover:underline"
                            >
                              Test in Playground
                            </button>
                            <button
                              onClick={() => handleDeleteAgent(a.id)}
                              className="ml-auto text-slate-500 hover:text-red-400"
                              aria-label="Delete agent"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Agent Editor Modal */}
                  {editingAgent && (
                    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
                      <form
                        onSubmit={handleSaveAgent}
                        className="w-full max-w-2xl bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4 my-8 max-h-[90vh] overflow-y-auto"
                      >
                        <div className="flex items-center justify-between">
                          <h2 className="text-lg font-bold text-white">
                            {editingAgent.id ? 'Edit Agent Configuration' : 'Create AI Agent'}
                          </h2>
                          <button type="button" onClick={() => setEditingAgent(null)} className="text-slate-400 hover:text-white">
                            <X className="w-5 h-5" />
                          </button>
                        </div>

                        <div className="grid sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs text-slate-400 mb-1">Agent name *</label>
                            <input
                              required
                              value={editingAgent.name || ''}
                              onChange={(e) => setEditingAgent({ ...editingAgent, name: e.target.value })}
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-slate-400 mb-1">Status</label>
                            <select
                              value={editingAgent.status || 'active'}
                              onChange={(e) => setEditingAgent({ ...editingAgent, status: e.target.value as Agent['status'] })}
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                            >
                              <option value="active">Active</option>
                              <option value="paused">Paused</option>
                              <option value="draft">Draft</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs text-slate-400 mb-1">Voice engine provider</label>
                            <select
                              value={editingAgent.engineProvider || 'gemini'}
                              onChange={(e) => setEditingAgent({ ...editingAgent, engineProvider: e.target.value as EngineProvider })}
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                            >
                              <option value="gemini">Google Gemini (Primary Live Audio + Tools)</option>
                              <option value="openrouter">OpenRouter (Text Fallback Only)</option>
                              <option value="izwi">Izwi (Optional self-hosted)</option>
                              <option value="openai_realtime">OpenAI Realtime (Optional)</option>
                              <option value="hf_s2s">Hugging Face Speech-to-Speech (Alternative)</option>
                              <option value="pipecat">Pipecat (Optional orchestrator)</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs text-slate-400 mb-1">Voice gender</label>
                            <select
                              value={editingAgent.voiceGender || 'neutral'}
                              onChange={(e) => setEditingAgent({ ...editingAgent, voiceGender: e.target.value as VoiceGender })}
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                            >
                              <option value="female">Female</option>
                              <option value="male">Male</option>
                              <option value="neutral">Neutral</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs text-slate-400 mb-1">Voice tone</label>
                            <select
                              value={editingAgent.tone || 'warm'}
                              onChange={(e) => setEditingAgent({ ...editingAgent, tone: e.target.value })}
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white capitalize"
                            >
                              {VOICE_TONE_OPTIONS.map((t) => (
                                <option key={t} value={t}>{t}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs text-slate-400 mb-1">Personality</label>
                            <select
                              value={editingAgent.personality || 'helpful'}
                              onChange={(e) => setEditingAgent({ ...editingAgent, personality: e.target.value as AgentPersonality })}
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white capitalize"
                            >
                              {['professional', 'friendly', 'funny', 'casual', 'formal', 'helpful', 'custom'].map((p) => (
                                <option key={p} value={p}>{p}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs text-slate-400 mb-1">Accent</label>
                            <select
                              value={editingAgent.accent || 'pakistani'}
                              onChange={(e) => setEditingAgent({ ...editingAgent, accent: e.target.value as VoiceAccent })}
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                            >
                              {VOICE_ACCENT_OPTIONS.map((acc) => (
                                <option key={acc.value} value={acc.value}>{acc.label}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs text-slate-400 mb-1">Primary language</label>
                            <select
                              value={editingAgent.language || 'en-US'}
                              onChange={(e) => setEditingAgent({ ...editingAgent, language: e.target.value })}
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                            >
                              {LANGUAGE_OPTIONS.map((l) => (
                                <option key={l.value} value={l.value}>{l.label}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs text-slate-400 mb-1">Response style</label>
                            <select
                              value={editingAgent.responseStyle || 'balanced'}
                              onChange={(e) => setEditingAgent({ ...editingAgent, responseStyle: e.target.value as ResponseStyle })}
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                            >
                              <option value="short">Short (Concise)</option>
                              <option value="balanced">Balanced</option>
                              <option value="detailed">Detailed</option>
                            </select>
                          </div>
                          <div className="sm:col-span-2">
                            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                              <span>Speaking speed ({(editingAgent.speakingSpeed ?? 1.0).toFixed(2)}x)</span>
                              <div className="flex gap-1.5">
                                {([['Slow', 0.8], ['Normal', 1.0], ['Fast', 1.25]] as const).map(([lbl, val]) => (
                                  <button
                                    key={lbl}
                                    type="button"
                                    onClick={() => setEditingAgent({ ...editingAgent, speakingSpeed: val })}
                                    className={`px-2 py-0.5 rounded border text-[11px] ${
                                      Math.abs((editingAgent.speakingSpeed ?? 1.0) - val) < 0.05
                                        ? 'border-[#3B82F6] text-white bg-[#3B82F6]/20'
                                        : 'border-slate-700 text-slate-400 hover:text-white'
                                    }`}
                                  >
                                    {lbl}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <input
                              type="range"
                              min={0.5}
                              max={2.0}
                              step={0.05}
                              value={editingAgent.speakingSpeed ?? 1.0}
                              onChange={(e) => setEditingAgent({ ...editingAgent, speakingSpeed: Number(e.target.value) })}
                              className="w-full mt-1 accent-[#3B82F6]"
                            />
                          </div>
                          <div className="sm:col-span-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(editingAgent.autoLanguageSwitch)}
                                onChange={(e) => setEditingAgent({ ...editingAgent, autoLanguageSwitch: e.target.checked })}
                                className="accent-[#3B82F6]"
                              />
                              Auto-switch between English, Urdu, Roman Urdu, and Hindi mid-call
                            </label>
                            <button
                              type="button"
                              onClick={async () => {
                                const sample = editingAgent.greeting || `Hello from ${tenant.businessName}. How can I help you today?`;
                                if (auth.currentUser) {
                                  try {
                                    const token = await auth.currentUser.getIdToken();
                                    const res = await fetch('/api/voice/speak', {
                                      method: 'POST',
                                      headers: {
                                        'Content-Type': 'application/json',
                                        Authorization: `Bearer ${token}`,
                                      },
                                      body: JSON.stringify({
                                        input: sample,
                                        voice: editingAgent.voiceId || undefined,
                                        speed: editingAgent.speakingSpeed || 1.0,
                                        provider: voiceHealth?.primary.reachable ? 'izwi' : 'gemini',
                                      }),
                                    });
                                    if (res.ok) {
                                      const json = (await res.json()) as { audioBase64?: string; contentType?: string; provider?: string };
                                      if (json.audioBase64) {
                                        const audio = new Audio(`data:${json.contentType || 'audio/wav'};base64,${json.audioBase64}`);
                                        await audio.play();
                                        onToast(`Playing voice preview from ${json.provider || 'AI engine'}.`, 'info');
                                        return;
                                      }
                                    }
                                  } catch {
                                    // fall through to browser preview
                                  }
                                }
                                if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                                  window.speechSynthesis.cancel();
                                  const utter = new SpeechSynthesisUtterance(sample);
                                  utter.lang = editingAgent.language === 'ur-Latn' ? 'en-PK' : (editingAgent.language || 'en-US');
                                  utter.rate = Math.min(2.0, Math.max(0.5, editingAgent.speakingSpeed || 1.0));
                                  const voices = window.speechSynthesis.getVoices();
                                  const wantFemale = editingAgent.voiceGender === 'female';
                                  const wantMale = editingAgent.voiceGender === 'male';
                                  const matched = voices.find((v) => {
                                    const n = v.name.toLowerCase();
                                    if (wantFemale) return /female|zira|samantha|victoria|karen|veena|heera/.test(n);
                                    if (wantMale) return /male|david|mark|daniel|rishi|alex/.test(n);
                                    return false;
                                  });
                                  if (matched) utter.voice = matched;
                                  window.speechSynthesis.speak(utter);
                                  onToast('Playing browser preview (Izwi offline).', 'info');
                                } else {
                                  onToast('Browser speech preview unavailable on this device.', 'error');
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#3B82F6]/40 bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 text-[#60A5FA] text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                              Preview Voice
                            </button>
                          </div>
                        </div>

                        {/* Verified Voice & Model Discovery */}
                        <div className="border border-slate-800 bg-[#0B0F17] rounded-lg p-4 space-y-3">
                          <p className="text-xs font-medium text-slate-300">
                            Voice & Model Discovery (only shows engine-reported options)
                          </p>
                          {realVoices.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              Izwi engine is offline, so no TTS voice list could be discovered. Start Izwi to populate supported voices from /v1/audio/voices.
                            </p>
                          ) : (
                            <div className="grid sm:grid-cols-2 gap-3">
                              <select
                                value={editingAgent.voiceId || ''}
                                onChange={(e) => setEditingAgent({ ...editingAgent, voiceId: e.target.value })}
                                className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                              >
                                <option value="">Default engine voice</option>
                                {realVoices.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.name} {v.language ? `(${v.language})` : ''} {v.gender ? `· ${v.gender}` : ''}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={editingAgent.llmModel || ''}
                                onChange={(e) => setEditingAgent({ ...editingAgent, llmModel: e.target.value })}
                                className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                              >
                                <option value="">Default LLM model</option>
                                {realModels.map((m) => (
                                  <option key={m.id} value={m.id}>{m.id}</option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Welcome greeting</label>
                          <textarea
                            rows={2}
                            value={editingAgent.greeting || ''}
                            onChange={(e) => setEditingAgent({ ...editingAgent, greeting: e.target.value })}
                            className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Custom instructions</label>
                          <textarea
                            rows={3}
                            value={editingAgent.customInstructions || ''}
                            onChange={(e) => setEditingAgent({ ...editingAgent, customInstructions: e.target.value })}
                            className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Fallback response</label>
                          <input
                            value={editingAgent.fallbackResponse || ''}
                            onChange={(e) => setEditingAgent({ ...editingAgent, fallbackResponse: e.target.value })}
                            className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Escalation rule (transfer to human)</label>
                          <input
                            value={editingAgent.escalationRule || ''}
                            onChange={(e) => setEditingAgent({ ...editingAgent, escalationRule: e.target.value })}
                            className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                          />
                        </div>

                        <div>
                          <p className="text-xs text-slate-400 mb-2">Authorized business tools</p>
                          <div className="grid sm:grid-cols-2 gap-2">
                            {AVAILABLE_TOOLS.map((tool) => {
                              const checked = (editingAgent.enabledTools || []).includes(tool.id);
                              return (
                                <label
                                  key={tool.id}
                                  className="flex items-start gap-2.5 text-xs border border-slate-800 bg-[#0B0F17] rounded-lg p-2.5 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      const cur = editingAgent.enabledTools || [];
                                      const next = e.target.checked
                                        ? [...cur, tool.id]
                                        : cur.filter((x) => x !== tool.id);
                                      setEditingAgent({ ...editingAgent, enabledTools: next });
                                    }}
                                    className="mt-0.5 accent-[#3B82F6]"
                                  />
                                  <span>
                                    <span className="text-slate-200 font-medium block">{tool.label}</span>
                                    <span className="text-slate-500">{tool.desc}</span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>

                        <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
                          <button
                            type="button"
                            onClick={() => setEditingAgent(null)}
                            className="px-4 py-2 text-sm text-slate-300 hover:text-white"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="px-5 py-2 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg"
                          >
                            Save Agent
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </div>
              )}

              {/* ---- VOICE PLAYGROUND ---- */}
              {section === 'playground' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-bold text-white">Voice Testing Playground</h1>
                    <p className="text-sm text-slate-400 mt-1">
                      Test your agent via microphone or text, inspect knowledge hits, interrupt speech, and save transcripts.
                    </p>
                  </div>
                  <VoicePlayground
                    tenant={tenant}
                    agents={agents}
                    knowledgeDocs={knowledgeDocs}
                    voiceHealth={voiceHealth}
                    onRefreshHealth={refreshEngine}
                    onCallSaved={() => {
                      setSimulatedCaller(undefined);
                      loadWorkspace();
                    }}
                    onToast={onToast}
                    simulatedCaller={simulatedCaller}
                    webhooks={webhooks}
                  />
                </div>
              )}

              {/* ---- KNOWLEDGE BASE ---- */}
              {section === 'knowledge' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-bold text-white">Knowledge Base</h1>
                    <p className="text-sm text-slate-400 mt-1">
                      Structured business facts, menus, pricing, and FAQs isolated strictly to {tenant.businessName}.
                    </p>
                  </div>

                  <div className="grid lg:grid-cols-12 gap-6">
                    <form
                      onSubmit={handleAddKnowledge}
                      className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4 h-fit"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-white">
                          {editingKbId ? 'Edit Knowledge Entry' : 'Add Knowledge Entry'}
                        </h3>
                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs border border-slate-700 hover:border-slate-500 text-slate-300 rounded-lg cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          Import File
                          <input
                            type="file"
                            accept=".txt,.md,.csv,.json"
                            onChange={handleKnowledgeFileUpload}
                            className="hidden"
                          />
                        </label>
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Title *</label>
                        <input
                          required
                          value={kbTitle}
                          onChange={(e) => setKbTitle(e.target.value)}
                          placeholder="Dinner Menu / Consultation Fees / Return Policy"
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Category</label>
                          <select
                            value={kbCategory}
                            onChange={(e) => setKbCategory(e.target.value as KnowledgeCategory)}
                            className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                          >
                            {['general', 'faq', 'menu', 'products', 'services', 'pricing', 'policies', 'hours', 'contact'].map((c) => (
                              <option key={c} value={c}>{c}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Assign agent</label>
                          <select
                            value={kbAgentId}
                            onChange={(e) => setKbAgentId(e.target.value)}
                            className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                          >
                            <option value="">All agents</option>
                            {agents.map((a) => (
                              <option key={a.id} value={a.id}>{a.name}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Content *</label>
                        <textarea
                          required
                          rows={6}
                          value={kbContent}
                          onChange={(e) => setKbContent(e.target.value)}
                          placeholder="Provide exact details your AI agent should quote accurately..."
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          className="flex-1 py-2.5 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg"
                        >
                          {editingKbId ? 'Update Entry' : 'Save to Knowledge Base'}
                        </button>
                        {editingKbId && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingKbId(null);
                              setKbTitle('');
                              setKbContent('');
                              setKbAgentId('');
                            }}
                            className="px-4 py-2.5 border border-slate-700 text-xs text-slate-300 hover:text-white rounded-lg"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500">Supports .txt, .md, .csv, or .json files up to 512 KB (content saved per business workspace).</p>
                    </form>

                    <div className="lg:col-span-7 space-y-4">
                      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
                        <div className="flex items-center gap-2 text-xs text-slate-400 mb-2">
                          <Search className="w-3.5 h-3.5" />
                          <span>Test scoped retrieval query</span>
                        </div>
                        <input
                          value={kbQuery}
                          onChange={(e) => setKbQuery(e.target.value)}
                          placeholder="Try searching a dish, policy, or FAQ keyword..."
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                        />
                        {kbQuery.trim() && (
                          <div className="mt-3 text-xs text-slate-400 space-y-1">
                            {kbHits.length === 0 ? (
                              <p>No matching documents in this tenant workspace.</p>
                            ) : (
                              kbHits.map((h) => (
                                <p key={h.doc.id} className="text-slate-300">
                                  Match: <span className="font-medium text-white">{h.doc.title}</span> (score {h.score})
                                </p>
                              ))
                            )}
                          </div>
                        )}
                      </div>

                      {knowledgeDocs.length === 0 ? (
                        <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center text-sm text-slate-400">
                          No knowledge documents added yet.
                        </div>
                      ) : (
                        knowledgeDocs.map((docItem) => (
                          <div key={docItem.id} className="bg-[#111827] border border-slate-800 rounded-xl p-5">
                            <div className="flex items-start justify-between gap-4">
                              <div>
                                <h4 className="text-sm font-semibold text-white">{docItem.title}</h4>
                                <p className="text-xs text-slate-500 mt-0.5 capitalize">
                                  {docItem.category} · {docItem.status} · {docItem.sourceLabel || 'Manual'}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingKbId(docItem.id);
                                    setKbTitle(docItem.title);
                                    setKbCategory(docItem.category);
                                    setKbContent(docItem.content);
                                    setKbAgentId(docItem.agentId || '');
                                  }}
                                  className="text-slate-400 hover:text-white"
                                  aria-label="Edit knowledge document"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await deleteKnowledgeDoc(tenant.id, docItem.id, user.uid);
                                    loadWorkspace();
                                  }}
                                  className="text-slate-500 hover:text-red-400"
                                  aria-label="Delete knowledge document"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                            <p className="text-sm text-slate-300 mt-3 whitespace-pre-wrap leading-relaxed line-clamp-4">
                              {docItem.content}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* ---- PHONE NUMBERS & SIMULATOR ---- */}
              {section === 'numbers' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-bold text-white">Phone Numbers & Call Routing</h1>
                    <p className="text-sm text-slate-400 mt-1">
                      Assign numbers to AI agents and test incoming call routing via the built-in simulator. Real carrier calls require SIP/Asterisk/forwarding credentials.
                    </p>
                  </div>

                  <form
                    onSubmit={handleAddPhone}
                    className="bg-[#111827] border border-slate-800 rounded-xl p-6 grid sm:grid-cols-5 gap-3 items-end"
                  >
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Number / SIP URI</label>
                      <input
                        required
                        value={numVal}
                        onChange={(e) => setNumVal(e.target.value)}
                        placeholder="+92 51 0000000"
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Label</label>
                      <input
                        value={numLabel}
                        onChange={(e) => setNumLabel(e.target.value)}
                        placeholder="Main Reception"
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Provider</label>
                      <select
                        value={numProvider}
                        onChange={(e) => setNumProvider(e.target.value as PhoneNumber['provider'])}
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                      >
                        <option value="simulator">Simulator (Test)</option>
                        <option value="asterisk">Asterisk PBX</option>
                        <option value="sip_trunk">SIP Trunk</option>
                        <option value="forwarding">Carrier Forwarding</option>
                        <option value="whatsapp">WhatsApp Calling</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Assign agent</label>
                      <select
                        value={numAgentId}
                        onChange={(e) => setNumAgentId(e.target.value)}
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                      >
                        <option value="">Default agent</option>
                        {agents.map((a) => (
                          <option key={a.id} value={a.id}>{a.name}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="submit"
                      className="py-2 px-4 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg whitespace-nowrap"
                    >
                      Add Number
                    </button>
                  </form>

                  <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-800 text-xs text-slate-400">
                        <tr>
                          <th className="px-5 py-3.5 font-medium">Number</th>
                          <th className="px-5 py-3.5 font-medium">Provider</th>
                          <th className="px-5 py-3.5 font-medium">Assigned Agent</th>
                          <th className="px-5 py-3.5 font-medium">Status</th>
                          <th className="px-5 py-3.5 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {phoneNumbers.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-500">
                              No phone lines added yet. Add a simulator number to test inbound call routing.
                            </td>
                          </tr>
                        ) : (
                          phoneNumbers.map((n) => (
                            <tr key={n.id} className="hover:bg-slate-800/30">
                              <td className="px-5 py-3.5">
                                <p className="font-mono text-white">{n.number}</p>
                                <p className="text-xs text-slate-500">{n.label}</p>
                              </td>
                              <td className="px-5 py-3.5 text-xs text-slate-300 font-mono">{n.provider}</td>
                              <td className="px-5 py-3.5">
                                <select
                                  value={n.agentId || ''}
                                  onChange={async (e) => {
                                    await updatePhoneNumber(tenant.id, n.id, { agentId: e.target.value });
                                    loadWorkspace();
                                  }}
                                  className="bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-xs text-white"
                                >
                                  <option value="">Default</option>
                                  {agents.map((a) => (
                                    <option key={a.id} value={a.id}>{a.name}</option>
                                  ))}
                                </select>
                              </td>
                              <td className="px-5 py-3.5 text-xs text-slate-400">{n.status.replace('_', ' ')}</td>
                              <td className="px-5 py-3.5 text-right space-x-3 whitespace-nowrap">
                                {n.provider !== 'whatsapp' && (
                                  <button
                                    type="button"
                                    onClick={() => setSipConfigNumber(n)}
                                    className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white"
                                  >
                                    <FileCode2 className="w-3.5 h-3.5" />
                                    SIP Config
                                  </button>
                                )}
                                <button
                                  onClick={() => handleSimulateIncoming(n)}
                                  className="inline-flex items-center gap-1.5 text-xs text-[#3B82F6] hover:underline"
                                >
                                  <PhoneIncoming className="w-3.5 h-3.5" />
                                  Simulate Call
                                </button>
                                <button
                                  onClick={async () => {
                                    await deletePhoneNumber(tenant.id, n.id);
                                    loadWorkspace();
                                  }}
                                  className="text-slate-500 hover:text-red-400 align-middle"
                                  aria-label="Delete number"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Dual Number & Managed Setup Options */}
                  <div className="grid md:grid-cols-3 gap-4">
                    <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-1.5">
                      <h3 className="text-sm font-semibold text-white">Platform-Provided DID + SIP</h3>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Request a dedicated number provisioned by our team and bound directly to your AI agent via SIP trunking.
                      </p>
                    </div>
                    <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-1.5">
                      <h3 className="text-sm font-semibold text-white">Existing SIM / PTCL / Nayatel</h3>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Connect landlines through compatible SIP trunks (e.g., Nayatel / PTCL SIP) and existing SIM numbers via carrier call forwarding or a supported GSM-to-SIP gateway.
                      </p>
                    </div>
                    <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-1.5">
                      <h3 className="text-sm font-semibold text-white">WhatsApp Business Calling</h3>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Kept separate from normal PSTN/SIP lines. Requires Meta Business eligibility, onboarding, and WhatsApp Calling API permissions.
                      </p>
                    </div>
                  </div>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (setupNote.trim().length < 5) {
                        onToast('Enter brief details about your number or agent setup request.', 'error');
                        return;
                      }
                      setSendingSetupReq(true);
                      try {
                        await submitContactInquiry({
                          name: user.displayName,
                          email: user.email,
                          company: tenant.businessName,
                          message: `[Managed Setup Request · ${tenant.id}] ${setupNote.trim()}`,
                        });
                        setSetupNote('');
                        onToast('Setup request sent to Super Admin Inquiries.', 'success');
                      } catch {
                        onToast('Could not submit setup request.', 'error');
                      } finally {
                        setSendingSetupReq(false);
                      }
                    }}
                    className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-end gap-3"
                  >
                    <div className="flex-1">
                      <label className="block text-xs font-medium text-slate-300 mb-1">
                        Want our team to configure your SIM, PTCL SIP trunk, WhatsApp line, or AI agent?
                      </label>
                      <input
                        value={setupNote}
                        onChange={(e) => setSetupNote(e.target.value)}
                        placeholder="e.g., Connect PTCL SIP +92 51 XXX and configure Urdu/English restaurant agent"
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={sendingSetupReq}
                      className="px-4 py-2 border border-slate-700 hover:border-slate-500 disabled:opacity-50 text-xs font-medium text-white rounded-lg whitespace-nowrap shrink-0"
                    >
                      {sendingSetupReq ? 'Sending...' : 'Request Managed Setup'}
                    </button>
                  </form>
                </div>
              )}

              {/* ---- CALL HISTORY ---- */}
              {section === 'calls' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h1 className="text-2xl font-bold text-white">Call History & Transcripts</h1>
                      <p className="text-sm text-slate-400 mt-1">
                        Every saved Voice Playground, simulated inbound, and SIP call for {tenant.businessName}.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={callSearch}
                        onChange={(e) => setCallSearch(e.target.value)}
                        placeholder="Search transcripts..."
                        className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white"
                      />
                      <select
                        value={callFilter}
                        onChange={(e) => setCallFilter(e.target.value as typeof callFilter)}
                        className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white"
                      >
                        <option value="all">All</option>
                        <option value="completed">Completed</option>
                        <option value="transferred">Transferred</option>
                        <option value="missed">Missed</option>
                      </select>
                      <button
                        type="button"
                        onClick={handleExportCallsCsv}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-700 hover:border-slate-500 text-xs text-slate-200 rounded-lg whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export CSV
                      </button>
                    </div>
                  </div>

                  <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-800 text-xs text-slate-400">
                        <tr>
                          <th className="px-5 py-3.5 font-medium">Agent</th>
                          <th className="px-5 py-3.5 font-medium">Caller</th>
                          <th className="px-5 py-3.5 font-medium">Mode</th>
                          <th className="px-5 py-3.5 font-medium text-right">Duration</th>
                          <th className="px-5 py-3.5 font-medium">Outcome</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {filteredCalls.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-500">
                              No calls found.
                            </td>
                          </tr>
                        ) : (
                          filteredCalls.map((c) => (
                            <tr
                              key={c.id}
                              onClick={() => setSelectedCall(c)}
                              className="hover:bg-slate-800/40 cursor-pointer"
                            >
                              <td className="px-5 py-3.5 font-medium text-white">{c.agentName}</td>
                              <td className="px-5 py-3.5 text-slate-300 font-mono text-xs">{c.callerNumber || 'Unknown'}</td>
                              <td className="px-5 py-3.5 text-xs text-slate-400">{c.mode.replace('_', ' ')}</td>
                              <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-300">{c.durationSeconds}s</td>
                              <td className="px-5 py-3.5 text-xs text-slate-300">{c.outcome || c.status}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {selectedCall && (
                    <div className="fixed inset-0 z-50 bg-black/70 flex justify-end">
                      <div className="w-full max-w-lg bg-[#111827] border-l border-slate-800 h-full p-6 overflow-y-auto flex flex-col">
                        <div className="flex items-center justify-between mb-6">
                          <div>
                            <h3 className="text-lg font-bold text-white">{selectedCall.agentName}</h3>
                            <p className="text-xs text-slate-400 font-mono">
                              {selectedCall.mode} · {selectedCall.durationSeconds}s · {selectedCall.status}
                            </p>
                          </div>
                          <button onClick={() => setSelectedCall(null)} className="text-slate-400 hover:text-white">
                            <X className="w-5 h-5" />
                          </button>
                        </div>
                        <div className="text-xs text-slate-400 space-y-1.5 border-b border-slate-800 pb-4 mb-4">
                          <p>Caller: <span className="text-slate-200 font-mono">{selectedCall.callerNumber || 'N/A'}</span></p>
                          <p>Consent logged: <span className="text-slate-200">{selectedCall.consentRecorded ? 'Yes' : 'No'}</span></p>
                          <p>Tools run: <span className="text-slate-200 font-mono">{selectedCall.toolsExecuted.join(', ') || 'None'}</span></p>
                          {(selectedCall.aiProvider || selectedCall.aiModel) && (
                            <p>AI engine: <span className="text-slate-200 font-mono">{[selectedCall.aiProvider, selectedCall.aiModel].filter(Boolean).join(' / ')}</span></p>
                          )}
                          {selectedCall.recordingRef && (
                            <p>Recording ref: <span className="text-slate-200 font-mono break-all">{selectedCall.recordingRef}</span></p>
                          )}
                        </div>
                        {selectedCall.summary && (
                          <div className="mb-4 bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                            <h4 className="text-xs font-semibold text-slate-300 mb-1">AI Call Summary</h4>
                            <p className="text-xs text-slate-200 leading-relaxed">{selectedCall.summary}</p>
                          </div>
                        )}
                        <div className="flex items-center justify-between mb-2">
                          <h4 className="text-xs font-semibold text-slate-300">Transcript</h4>
                          <button
                            type="button"
                            onClick={() => handleDownloadTranscript(selectedCall)}
                            className="inline-flex items-center gap-1.5 text-xs text-[#60A5FA] hover:underline"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download .txt
                          </button>
                        </div>
                        <pre className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed bg-[#0B0F17] border border-slate-800 rounded-lg p-4 font-sans flex-1">
                          {selectedCall.transcript || 'No transcript recorded.'}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ---- BUSINESS ACTIONS ---- */}
              {section === 'actions' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-bold text-white">Reservations, Orders & Appointments</h1>
                    <p className="text-sm text-slate-400 mt-1">
                      Structured business actions logged manually or captured during agent conversations.
                    </p>
                  </div>

                  <form
                    onSubmit={handleAddAction}
                    className="bg-[#111827] border border-slate-800 rounded-xl p-6 grid sm:grid-cols-5 gap-3 items-end"
                  >
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Type</label>
                      <select
                        value={actType}
                        onChange={(e) => setActType(e.target.value as ActionType)}
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                      >
                        <option value="reservation">Reservation</option>
                        <option value="order">Order</option>
                        <option value="appointment">Appointment</option>
                        <option value="customer">Customer Record</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Customer name *</label>
                      <input
                        required
                        value={actName}
                        onChange={(e) => setActName(e.target.value)}
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Contact</label>
                      <input
                        value={actContact}
                        onChange={(e) => setActContact(e.target.value)}
                        placeholder="Phone / email"
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Summary *</label>
                      <input
                        required
                        value={actSummary}
                        onChange={(e) => setActSummary(e.target.value)}
                        placeholder="Table for 4 at 8 PM"
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      className="py-2 px-4 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg"
                    >
                      Add Record
                    </button>
                  </form>

                  <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-800 text-xs text-slate-400">
                        <tr>
                          <th className="px-5 py-3.5 font-medium">Type</th>
                          <th className="px-5 py-3.5 font-medium">Customer</th>
                          <th className="px-5 py-3.5 font-medium">Details</th>
                          <th className="px-5 py-3.5 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {actions.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="px-5 py-10 text-center text-xs text-slate-500">
                              No reservations, orders, or appointments recorded yet.
                            </td>
                          </tr>
                        ) : (
                          actions.map((act) => (
                            <tr key={act.id} className="hover:bg-slate-800/30">
                              <td className="px-5 py-3.5 capitalize text-slate-300">{act.type}</td>
                              <td className="px-5 py-3.5">
                                <p className="text-white font-medium">{act.customerName}</p>
                                <p className="text-xs text-slate-500">{act.customerContact}</p>
                              </td>
                              <td className="px-5 py-3.5 text-slate-300 text-xs">{act.summary}</td>
                              <td className="px-5 py-3.5">
                                <select
                                  value={act.status}
                                  onChange={async (e) => {
                                    await updateBusinessActionStatus(tenant.id, act.id, e.target.value as ActionStatus);
                                    loadWorkspace();
                                  }}
                                  className="bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-xs text-white"
                                >
                                  <option value="pending">pending</option>
                                  <option value="confirmed">confirmed</option>
                                  <option value="completed">completed</option>
                                  <option value="cancelled">cancelled</option>
                                </select>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* ---- INTEGRATIONS ---- */}
              {section === 'integrations' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-bold text-white">Voice Engine & Telephony Integrations</h1>
                    <p className="text-sm text-slate-400 mt-1">
                      Live status of self-hosted engines and carrier adapters configured via server environment variables.
                    </p>
                  </div>

                  <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="text-base font-semibold text-white">Izwi — Primary Voice Engine</h3>
                        <p className="text-xs text-slate-400 mt-1">{voiceHealth?.primary.message}</p>
                      </div>
                      <span className={`text-xs font-mono ${voiceHealth?.primary.reachable ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {voiceHealth?.primary.status || 'checking'}
                      </span>
                    </div>
                    <pre className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 text-xs font-mono text-slate-300 overflow-x-auto">
{`# Run self-hosted Izwi locally (see docker-compose.yml):
docker compose --profile izwi-cpu up -d izwi

# For NVIDIA CUDA GPUs:
docker compose --profile izwi-cuda up -d izwi-cuda`}
                    </pre>
                  </div>

                  <div className="grid md:grid-cols-2 gap-4">
                    {telephonyProviders.map((tp) => (
                      <div key={tp.id} className="bg-[#111827] border border-slate-800 rounded-xl p-5">
                        <div className="flex items-center justify-between mb-2">
                          <h4 className="text-sm font-semibold text-white">{tp.name}</h4>
                          <span className="text-xs font-mono text-slate-400">{tp.status}</span>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed">{tp.description}</p>
                      </div>
                    ))}
                  </div>

                  {/* Tenant-Scoped Outbound Automation Webhooks */}
                  <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5">
                    <div>
                      <h3 className="text-base font-semibold text-white">Automation Webhooks (POS / CRM / Calendar / n8n / Zapier)</h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Register public HTTPS endpoints scoped strictly to {tenant.businessName}. Use Test Webhook to verify reachability through our server.
                      </p>
                    </div>
                    <form onSubmit={handleAddWebhook} className="grid sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-3">
                        <label className="block text-xs text-slate-400 mb-1">Label *</label>
                        <input
                          required
                          value={whName}
                          onChange={(e) => setWhName(e.target.value)}
                          placeholder="Restaurant POS"
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div className="sm:col-span-7">
                        <label className="block text-xs text-slate-400 mb-1">Endpoint URL *</label>
                        <input
                          required
                          type="url"
                          value={whUrl}
                          onChange={(e) => setWhUrl(e.target.value)}
                          placeholder="https://hooks.example.com/voxloom"
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white font-mono"
                        />
                      </div>
                      <button
                        type="submit"
                        className="sm:col-span-2 py-2 px-4 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg whitespace-nowrap"
                      >
                        Add Webhook
                      </button>
                      <div className="sm:col-span-12 flex flex-wrap gap-3 pt-1">
                        {WEBHOOK_EVENTS.map((ev) => {
                          const checked = whEvents.includes(ev.value);
                          return (
                            <label key={ev.value} className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setWhEvents((prev) =>
                                    e.target.checked ? [...prev, ev.value] : prev.filter((x) => x !== ev.value)
                                  )
                                }
                                className="accent-[#3B82F6]"
                              />
                              {ev.label}
                            </label>
                          );
                        })}
                      </div>
                    </form>

                    {webhooks.length === 0 ? (
                      <p className="text-xs text-slate-500 border-t border-slate-800 pt-4">
                        No webhooks configured for this workspace yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-800/80 border-t border-slate-800">
                        {webhooks.map((wh) => (
                          <div key={wh.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-white truncate">{wh.name}</p>
                              <p className="text-xs text-slate-400 font-mono truncate">{wh.url}</p>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Events: {wh.events.join(', ')}
                                {wh.lastTestStatus ? ` · Last test: ${wh.lastTestStatus}` : ''}
                                {wh.lastTestedAt ? ` (${wh.lastTestedAt})` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={testingWhId === wh.id}
                                onClick={() => handleTestWebhook(wh)}
                                className="px-3 py-1.5 text-xs font-medium border border-slate-700 hover:border-slate-500 disabled:opacity-50 text-slate-200 rounded-lg"
                              >
                                {testingWhId === wh.id ? 'Testing...' : 'Test'}
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteWebhook(tenant.id, wh.id, user.uid);
                                  loadWorkspace();
                                }}
                                className="text-slate-500 hover:text-red-400"
                                aria-label="Delete webhook"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ---- STAFF & AUDIT ---- */}
              {section === 'staff' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-bold text-white">Staff & Audit Logs</h1>
                    <p className="text-sm text-slate-400 mt-1">
                      Manage authorized admins/staff, roles, access status, and immutable workspace activity history.
                    </p>
                  </div>

                  <form
                    onSubmit={handleAddStaff}
                    className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-3"
                  >
                    <h3 className="text-sm font-semibold text-white">Add or Invite Staff Member</h3>
                    <div className="grid sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-3">
                        <label className="block text-xs text-slate-400 mb-1">Full name *</label>
                        <input
                          required
                          value={staffName}
                          onChange={(e) => setStaffName(e.target.value)}
                          placeholder="Ali Raza"
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-xs text-slate-400 mb-1">Email *</label>
                        <input
                          required
                          type="email"
                          value={staffEmail}
                          onChange={(e) => setStaffEmail(e.target.value)}
                          placeholder="staff@business.com"
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-xs text-slate-400 mb-1">Firebase UID (optional)</label>
                        <input
                          value={staffUid}
                          onChange={(e) => setStaffUid(e.target.value)}
                          placeholder="Activate immediately if known"
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white font-mono"
                        />
                      </div>
                      <div className="sm:col-span-1">
                        <label className="block text-xs text-slate-400 mb-1">Role</label>
                        <select
                          value={staffRole}
                          onChange={(e) => setStaffRole(e.target.value as 'admin' | 'staff')}
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-2 text-sm text-white"
                        >
                          <option value="staff">Staff</option>
                          <option value="admin">Admin</option>
                        </select>
                      </div>
                      <button
                        type="submit"
                        className="sm:col-span-2 py-2 px-4 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg whitespace-nowrap"
                      >
                        Add Member
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Invited records track role assignments immediately. To grant live dashboard login, the staff member must sign up with Firebase Auth and their UID must be linked here.
                    </p>
                  </form>

                  <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-800 text-xs text-slate-400">
                        <tr>
                          <th className="px-5 py-3.5 font-medium">Member</th>
                          <th className="px-5 py-3.5 font-medium">Email</th>
                          <th className="px-5 py-3.5 font-medium">Role</th>
                          <th className="px-5 py-3.5 font-medium">Status</th>
                          <th className="px-5 py-3.5 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {members.map((m) => (
                          <tr key={m.uid}>
                            <td className="px-5 py-3.5 text-white font-medium">{m.displayName}</td>
                            <td className="px-5 py-3.5 text-slate-300">{m.email}</td>
                            <td className="px-5 py-3.5">
                              {m.role === 'owner' ? (
                                <span className="font-mono text-xs text-slate-300">owner</span>
                              ) : (
                                <select
                                  value={m.role}
                                  onChange={async (e) => {
                                    await updateTenantMember(tenant.id, m.uid, user.uid, { role: e.target.value as 'admin' | 'staff' });
                                    onToast('Member role updated.', 'success');
                                    loadWorkspace();
                                  }}
                                  className="bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-xs text-white"
                                >
                                  <option value="staff">staff</option>
                                  <option value="admin">admin</option>
                                </select>
                              )}
                            </td>
                            <td className="px-5 py-3.5">
                              {m.role === 'owner' ? (
                                <span className="text-xs text-emerald-400">{m.status}</span>
                              ) : (
                                <select
                                  value={m.status}
                                  onChange={async (e) => {
                                    await updateTenantMember(tenant.id, m.uid, user.uid, { status: e.target.value as TenantMember['status'] });
                                    onToast('Member status updated.', 'success');
                                    loadWorkspace();
                                  }}
                                  className="bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-xs text-white"
                                >
                                  <option value="active">active</option>
                                  <option value="invited">invited</option>
                                  <option value="revoked">revoked</option>
                                </select>
                              )}
                            </td>
                            <td className="px-5 py-3.5 text-right">
                              {m.role !== 'owner' && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await removeTenantMember(tenant.id, m.uid, user.uid);
                                    onToast('Member removed.', 'info');
                                    loadWorkspace();
                                  }}
                                  className="text-slate-500 hover:text-red-400"
                                  aria-label="Remove member"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="bg-[#111827] border border-slate-800 rounded-xl p-6">
                    <h3 className="text-sm font-semibold text-white mb-4">Audit Trail</h3>
                    {auditLogs.length === 0 ? (
                      <p className="text-xs text-slate-500">No audit events recorded yet.</p>
                    ) : (
                      <div className="space-y-2.5 text-xs">
                        {auditLogs.map((log) => (
                          <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/60 pb-2">
                            <span className="font-mono text-slate-200">{log.action}</span>
                            <span className="text-slate-400">{log.details || log.target}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ---- USAGE & BILLING ---- */}
              {section === 'billing' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div>
                      <h1 className="text-2xl font-bold text-white">Usage & Subscription</h1>
                      <p className="text-sm text-slate-400 mt-1">
                        Current plan: {activePlan.name} ({formatMoney(effectiveLimits.monthlyPrice, effectiveLimits.currency)}/{effectiveLimits.billingCycle}) · Status:{' '}
                        <span className="capitalize text-slate-200">{effectiveLimits.subscriptionStatus.replace('_', ' ')}</span>
                        {tenant.nextBillingDate ? ` · Next billing: ${tenant.nextBillingDate}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={downloadUsageSummary}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Summary (.txt)
                    </button>
                  </div>
                  {usagePct >= 90 && (
                    <div className="border border-amber-700/70 bg-amber-950/25 rounded-xl px-4 py-3 text-xs text-amber-200">
                      <strong>Quota alert:</strong> This workspace has reached <strong>{usagePct}%</strong> of its monthly AI minute cap. Ask Super Admin to raise the custom quota or reset monthly usage after renewal.
                    </div>
                  )}
                  <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
                    <div className="flex justify-between text-sm">
                      <span className="text-slate-300">Monthly AI Minutes Used</span>
                      <span className="font-mono tabular-nums text-white">
                        {(tenant.minutesUsed || 0).toFixed(1)} / {effectiveLimits.monthlyMinutes}
                      </span>
                    </div>
                    <div className="h-2.5 bg-[#0B0F17] rounded-full overflow-hidden">
                      <div
                        className={`h-full ${usagePct >= 90 ? 'bg-amber-500' : 'bg-[#3B82F6]'}`}
                        style={{ width: `${usagePct}%` }}
                      />
                    </div>
                    <div className="grid sm:grid-cols-3 gap-4 pt-4 border-t border-slate-800 text-xs text-slate-400">
                      <div>Agents: <span className="text-white font-mono tabular-nums">{agents.length} / {effectiveLimits.maxAgents}</span></div>
                      <div>Phone Numbers: <span className="text-white font-mono tabular-nums">{phoneNumbers.length} / {effectiveLimits.maxNumbers}</span></div>
                      <div>Knowledge Docs: <span className="text-white font-mono tabular-nums">{knowledgeDocs.length} / {activePlan.maxKnowledgeDocs}</span></div>
                    </div>
                    {tenant.lastPaymentDate && (
                      <p className="text-xs text-slate-500 pt-2 border-t border-slate-800/60">
                        Last recorded payment: <span className="font-mono text-slate-300">{tenant.lastPaymentDate}</span>
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* ---- SETTINGS & PROFILE ---- */}
              {section === 'settings' && (
                <form onSubmit={handleSaveSettings} className="max-w-2xl space-y-6">
                  <div>
                    <h1 className="text-2xl font-bold text-white">Business Settings & Profile</h1>
                    <p className="text-sm text-slate-400 mt-1">Update workspace contact details, hours, and recording consent policy.</p>
                  </div>
                  <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Business name</label>
                      <input
                        value={bizName}
                        onChange={(e) => setBizName(e.target.value)}
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Business hours</label>
                      <textarea
                        rows={3}
                        value={bizHours}
                        onChange={(e) => setBizHours(e.target.value)}
                        className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                    </div>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Address</label>
                        <input
                          value={bizAddress}
                          onChange={(e) => setBizAddress(e.target.value)}
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Contact phone</label>
                        <input
                          value={bizPhone}
                          onChange={(e) => setBizPhone(e.target.value)}
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white font-mono"
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-2.5 text-sm text-slate-300 pt-2">
                      <input
                        type="checkbox"
                        checked={recordingConsent}
                        onChange={(e) => setRecordingConsent(e.target.checked)}
                        className="accent-[#3B82F6]"
                      />
                      Enable call recording consent disclosure by default
                    </label>
                    <label className="flex items-start gap-2.5 text-sm text-slate-300 pt-1">
                      <input
                        type="checkbox"
                        checked={strictPrivacy}
                        onChange={(e) => setStrictPrivacy(e.target.checked)}
                        className="accent-emerald-500 mt-1"
                      />
                      <span>
                        <span className="block font-medium text-white">Strict Healthcare / Clinic Privacy Mode</span>
                        <span className="block text-xs text-slate-400">
                          Displays sensitive-data reminders in the Voice Playground and emphasizes consent & role-restricted transcript handling.
                        </span>
                      </span>
                    </label>
                  </div>

                  <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
                    <h3 className="text-sm font-semibold text-white">Your Profile</h3>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Display name</label>
                        <input
                          value={profileName}
                          onChange={(e) => setProfileName(e.target.value)}
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Email</label>
                        <input
                          disabled
                          value={user.email}
                          className="w-full bg-[#0B0F17]/60 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-500"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="px-6 py-2.5 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg"
                  >
                    Save Changes
                  </button>
                </form>
              )}

              {/* ---- SUPER ADMIN ---- */}
              {section === 'super_admin' && isSuperAdmin && (
                <SuperAdminView
                  superAdminUser={{
                    uid: user.uid,
                    email: user.email,
                    displayName: user.displayName,
                  }}
                  voiceHealth={voiceHealth}
                  onRefreshHealth={refreshEngine}
                  onToast={onToast}
                />
              )}
            </>
          )}
        </main>
      </div>

      {sipConfigNumber && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-[#111827] border border-slate-800 rounded-xl overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Asterisk / SIP Trunk Config — {sipConfigNumber.number}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Template for PTCL / Nayatel SIP trunks or GSM-to-SIP gateways. Replace placeholder host and credentials with your telecom account values.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSipConfigNumber(null)}
                className="text-slate-400 hover:text-white"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5">
              <pre className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 text-xs font-mono text-slate-200 overflow-x-auto max-h-[380px] leading-relaxed">
                {buildSipConfigText(sipConfigNumber)}
              </pre>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-800 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(buildSipConfigText(sipConfigNumber));
                    onToast('SIP configuration copied to clipboard.', 'success');
                  } catch {
                    onToast('Copy failed. Please select the text manually.', 'error');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B82F6] hover:bg-blue-500 text-xs font-medium text-white rounded-lg"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Config
              </button>
              <button
                type="button"
                onClick={() => setSipConfigNumber(null)}
                className="px-3.5 py-2 border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
