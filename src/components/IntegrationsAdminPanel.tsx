import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  KeyRound,
  Lock,
  RefreshCw,
  Save,
  Trash2,
  Activity,
  ExternalLink,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { AIKeyPoolPanel } from './AIKeyPoolPanel';

type IntegrationId =
  | 'gemini'
  | 'openrouter'
  | 'izwi'
  | 'openai_realtime'
  | 'hf_s2s'
  | 'pipecat'
  | 'telephony'
  | 'asterisk'
  | 'whatsapp_calling'
  | 'payment';
type FieldKey = 'provider' | 'baseUrl' | 'wsUrl' | 'apiKey' | 'username' | 'password' | 'webhookSecret';
type ConnectionStatus = 'connected' | 'disconnected' | 'not_configured';

interface FieldDef {
  key: FieldKey;
  label: string;
  envVar?: string;
  secret: boolean;
  placeholder: string;
  options?: Array<{ value: string; label: string }>;
}

interface MaskedIntegration {
  id: IntegrationId;
  name: string;
  category: string;
  description: string;
  docsRef?: string;
  fields: FieldDef[];
  enabled: boolean;
  provider: string;
  baseUrl: string;
  wsUrl: string;
  username: string;
  secretsConfigured: {
    apiKey: boolean;
    password: boolean;
    webhookSecret: boolean;
  };
  status: ConnectionStatus;
  lastTestedAt: string | null;
  lastTestMessage: string | null;
  updatedAt: string | null;
}

interface DraftState {
  enabled: boolean;
  provider: string;
  baseUrl: string;
  wsUrl: string;
  username: string;
  apiKey: string;
  password: string;
  webhookSecret: string;
  clearSecrets: Array<'apiKey' | 'password' | 'webhookSecret'>;
}

interface IntegrationsAdminPanelProps {
  onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  onUpdated?: () => void;
}

function makeDraft(item: MaskedIntegration): DraftState {
  return {
    enabled: item.enabled,
    provider: item.provider || '',
    baseUrl: item.baseUrl || '',
    wsUrl: item.wsUrl || '',
    username: item.username || '',
    apiKey: '',
    password: '',
    webhookSecret: '',
    clearSecrets: [],
  };
}

function statusMeta(status: ConnectionStatus): { label: string; textClass: string } {
  if (status === 'connected') return { label: 'Connected', textClass: 'text-emerald-400' };
  if (status === 'disconnected') return { label: 'Disconnected', textClass: 'text-red-400' };
  return { label: 'Not Configured', textClass: 'text-slate-400' };
}

export function IntegrationsAdminPanel({ onToast, onUpdated }: IntegrationsAdminPanelProps) {
  const [items, setItems] = useState<MaskedIntegration[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});
  const [persistentKey, setPersistentKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  async function getToken(): Promise<string> {
    const user = auth.currentUser;
    if (!user) throw new Error('You must be signed in as Super Admin.');
    return user.getIdToken();
  }

  async function loadAll() {
    setLoading(true);
    setAuthError('');
    try {
      const token = await getToken();
      const res = await fetch('/api/admin/integrations', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as {
        ok: boolean;
        integrations?: MaskedIntegration[];
        persistentEncryptionEnabled?: boolean;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setAuthError(json.error || 'Access denied. Only verified Super Admins can manage global API keys.');
        return;
      }
      const list = json.integrations || [];
      setItems(list);
      setPersistentKey(Boolean(json.persistentEncryptionEnabled));
      const nextDrafts: Record<string, DraftState> = {};
      for (const it of list) nextDrafts[it.id] = makeDraft(it);
      setDrafts(nextDrafts);
    } catch {
      setAuthError('Could not load server integration settings.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function updateDraft(id: string, patch: Partial<DraftState>) {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...patch },
    }));
  }

  function markClearSecret(id: string, key: 'apiKey' | 'password' | 'webhookSecret') {
    const cur = drafts[id];
    if (!cur) return;
    const exists = cur.clearSecrets.includes(key);
    updateDraft(id, {
      [key]: '',
      clearSecrets: exists ? cur.clearSecrets.filter((k) => k !== key) : [...cur.clearSecrets, key],
    });
  }

  async function handleSave(item: MaskedIntegration) {
    const draft = drafts[item.id];
    if (!draft) return;
    setSavingId(item.id);
    try {
      const token = await getToken();
      const res = await fetch(`/api/admin/integrations/${item.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          enabled: draft.enabled,
          provider: draft.provider,
          baseUrl: draft.baseUrl,
          wsUrl: draft.wsUrl,
          username: draft.username,
          ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
          ...(draft.password.trim() ? { password: draft.password.trim() } : {}),
          ...(draft.webhookSecret.trim() ? { webhookSecret: draft.webhookSecret.trim() } : {}),
          ...(draft.clearSecrets.length ? { clearSecrets: draft.clearSecrets } : {}),
        }),
      });
      const json = (await res.json()) as { ok: boolean; integration?: MaskedIntegration; error?: string };
      if (!res.ok || !json.ok || !json.integration) {
        onToast(json.error || 'Failed to save configuration.', 'error');
        return;
      }
      setItems((prev) => prev.map((it) => (it.id === item.id ? json.integration! : it)));
      updateDraft(item.id, makeDraft(json.integration));
      onToast(`${item.name} configuration saved securely on server.`, 'success');
      onUpdated?.();
    } catch {
      onToast('Network error while saving configuration.', 'error');
    } finally {
      setSavingId(null);
    }
  }

  async function handleTest(item: MaskedIntegration) {
    setTestingId(item.id);
    try {
      const token = await getToken();
      const res = await fetch(`/api/admin/integrations/${item.id}/test`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as { ok: boolean; integration?: MaskedIntegration; error?: string };
      if (!res.ok || !json.ok || !json.integration) {
        onToast(json.error || 'Connection test failed.', 'error');
        return;
      }
      setItems((prev) => prev.map((it) => (it.id === item.id ? json.integration! : it)));
      updateDraft(item.id, makeDraft(json.integration));
      onToast(
        `${item.name}: ${statusMeta(json.integration.status).label}`,
        json.integration.status === 'connected' ? 'success' : json.integration.status === 'disconnected' ? 'error' : 'info'
      );
      onUpdated?.();
    } catch {
      onToast('Network error while testing connection.', 'error');
    } finally {
      setTestingId(null);
    }
  }

  if (loading) {
    return (
      <div className="grid md:grid-cols-2 gap-5">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <div key={i} className="h-64 bg-[#111827] border border-slate-800 rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  if (authError) {
    return (
      <div className="bg-[#111827] border border-red-900/60 rounded-xl p-6 flex items-start gap-3">
        <Lock className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
        <div>
          <h3 className="text-sm font-semibold text-white">Restricted Super Admin Vault</h3>
          <p className="text-xs text-red-300 mt-1">{authError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Vault Security Notice */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <KeyRound className="w-5 h-5 text-[#3B82F6] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-semibold text-white">API Keys & Integrations Vault</h2>
            <p className="text-xs text-slate-400 mt-1 max-w-3xl leading-relaxed">
              Platform credentials are encrypted server-side and never sent to browser JavaScript or Firestore.
              Saved secrets are masked — leave a secret field blank to keep the existing value, or enter a new value to replace it.
            </p>
            {!persistentKey && (
              <p className="text-xs text-amber-300 mt-2">
                Note: Set INTEGRATIONS_MASTER_KEY (16+ chars) in server environment secrets so saved credentials persist across server restarts.
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={loadAll}
          className="inline-flex items-center gap-2 px-3.5 py-2 border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Status
        </button>
      </div>

      {/* Multi-Key AI Failover Pool & Live Engine Health */}
      <AIKeyPoolPanel onToast={onToast} />

      {/* Compact 11-Key Environment Summary Table */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Super Admin Environment Keys</h3>
          <span className="text-xs text-slate-400">
            {items.reduce((sum, it) => sum + it.fields.filter((f) => Boolean(f.envVar)).length, 0)} platform keys · Server-side encrypted
          </span>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-5 py-2.5 font-medium">Key Name</th>
              <th className="px-5 py-2.5 font-medium">Integration</th>
              <th className="px-5 py-2.5 font-medium">Type</th>
              <th className="px-5 py-2.5 font-medium text-right">State</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {items.flatMap((it) =>
              it.fields
                .filter((f) => Boolean(f.envVar))
                .map((f) => {
                  const isSet = f.secret
                    ? it.secretsConfigured[f.key as 'apiKey' | 'password' | 'webhookSecret']
                    : Boolean(it[f.key as 'baseUrl' | 'wsUrl' | 'username' | 'provider']);
                  return (
                    <tr key={f.envVar} className="hover:bg-slate-800/20">
                      <td className="px-5 py-2.5 font-mono text-slate-200">{f.envVar}</td>
                      <td className="px-5 py-2.5 text-slate-400">{it.name}</td>
                      <td className="px-5 py-2.5 text-slate-500">{f.secret ? 'Secret (masked)' : 'Config'}</td>
                      <td className={`px-5 py-2.5 text-right font-mono ${isSet ? 'text-emerald-400' : 'text-slate-500'}`}>
                        {isSet ? (f.secret ? '••••••••' : 'Configured') : 'Not Set'}
                      </td>
                    </tr>
                  );
                })
            )}
          </tbody>
        </table>
      </div>

      {/* Integration Cards */}
      <div className="grid xl:grid-cols-2 gap-5">
        {items.map((item) => {
          const draft = drafts[item.id] || makeDraft(item);
          const meta = statusMeta(item.status);
          const isSaving = savingId === item.id;
          const isTesting = testingId === item.id;

          return (
            <div
              key={item.id}
              className="bg-[#111827] border border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-5"
            >
              <div className="space-y-4">
                {/* Card Header */}
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
                      <span>{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-medium ${meta.textClass}`}>{meta.label}</span>
                    </div>
                    <h3 className="text-base font-semibold text-white flex items-center gap-2">
                      <span>{item.name}</span>
                      {item.docsRef && (
                        <a
                          href={item.docsRef}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-500 hover:text-slate-300"
                          title="Repository documentation"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </h3>
                    <p className="text-xs text-slate-400 mt-1 leading-relaxed">{item.description}</p>
                  </div>

                  {/* Enable / Disable Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.enabled}
                    onClick={() => updateDraft(item.id, { enabled: !draft.enabled })}
                    className={`shrink-0 relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                      draft.enabled ? 'bg-[#3B82F6]' : 'bg-slate-700'
                    }`}
                    title={draft.enabled ? 'Enabled' : 'Disabled'}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        draft.enabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {/* Dynamic Provider-Relevant Fields */}
                <div className="space-y-3 border-t border-slate-800/80 pt-4">
                  {item.fields.map((field) => {
                    if (field.options) {
                      return (
                        <div key={field.key}>
                          <label className="flex items-center justify-between text-xs text-slate-400 mb-1">
                            <span>{field.label}</span>
                            {field.envVar && <span className="font-mono text-slate-500">{field.envVar}</span>}
                          </label>
                          <select
                            value={draft[field.key]}
                            onChange={(e) => updateDraft(item.id, { [field.key]: e.target.value })}
                            className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3 py-2 text-xs text-white"
                          >
                            {field.options.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    }

                    if (field.secret) {
                      const secretKey = field.key as 'apiKey' | 'password' | 'webhookSecret';
                      const isSaved = item.secretsConfigured[secretKey];
                      const markedClear = draft.clearSecrets.includes(secretKey);

                      return (
                        <div key={field.key}>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <label className="text-xs text-slate-400">
                              {field.label}
                              {field.envVar && <span className="ml-2 font-mono text-slate-500">{field.envVar}</span>}
                            </label>
                            <div className="flex items-center gap-2 text-xs">
                              {isSaved && !markedClear && (
                                <span className="text-slate-400 font-mono">Saved: ••••••••</span>
                              )}
                              {markedClear && (
                                <span className="text-amber-400">Will clear on save</span>
                              )}
                              {isSaved && (
                                <button
                                  type="button"
                                  onClick={() => markClearSecret(item.id, secretKey)}
                                  className="text-slate-500 hover:text-red-400 inline-flex items-center gap-1"
                                  title={markedClear ? 'Undo clear' : 'Remove saved secret'}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  {markedClear ? 'Undo' : 'Clear'}
                                </button>
                              )}
                            </div>
                          </div>
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={draft[secretKey]}
                            onChange={(e) =>
                              updateDraft(item.id, {
                                [secretKey]: e.target.value,
                                clearSecrets: draft.clearSecrets.filter((k) => k !== secretKey),
                              })
                            }
                            placeholder={
                              isSaved
                                ? 'Enter new value to replace saved secret (leave blank to keep)'
                                : field.placeholder
                            }
                            className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3 py-2 text-xs text-white font-mono"
                          />
                        </div>
                      );
                    }

                    return (
                      <div key={field.key}>
                        <label className="flex items-center justify-between text-xs text-slate-400 mb-1">
                          <span>{field.label}</span>
                          {field.envVar && <span className="font-mono text-slate-500">{field.envVar}</span>}
                        </label>
                        <input
                          type="text"
                          value={draft[field.key]}
                          onChange={(e) => updateDraft(item.id, { [field.key]: e.target.value })}
                          placeholder={field.placeholder}
                          className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3 py-2 text-xs text-white font-mono"
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Last Test Result & Timestamp */}
                <div className="bg-[#0B0F17] border border-slate-800/80 rounded-lg px-3.5 py-2.5 text-xs space-y-1">
                  <div className="flex items-start gap-2">
                    {item.status === 'connected' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : item.status === 'disconnected' ? (
                      <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                    ) : (
                      <Activity className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                    )}
                    <span className="text-slate-300 leading-relaxed">
                      {item.lastTestMessage || 'Not tested yet. Save credentials and click Test Connection.'}
                    </span>
                  </div>
                  <p className="text-slate-500 font-mono pl-5 tabular-nums">
                    Last tested: {item.lastTestedAt ? new Date(item.lastTestedAt).toLocaleString() : 'Never'}
                  </p>
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-800/80">
                <span className="text-xs text-slate-500">
                  {draft.enabled ? 'Enabled' : 'Disabled'}
                </span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={isTesting}
                    onClick={() => handleTest(item)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    {isTesting ? 'Testing...' : 'Test Connection'}
                  </button>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleSave(item)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {isSaving ? 'Saving...' : 'Save Configuration'}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
