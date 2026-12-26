import React, { useEffect, useState } from 'react';
import { Activity, AlertCircle, CheckCircle2, Plus, RefreshCw, Trash2, Zap } from 'lucide-react';
import { auth } from '../lib/firebase';

type ManagedProvider = 'gemini' | 'openrouter';
type KeyHealthStatus = 'healthy' | 'cooldown' | 'rate_limited' | 'invalid_credentials' | 'unavailable' | 'disabled';

interface MaskedKey {
  id: string;
  provider: ManagedProvider;
  label: string;
  keyHint: string;
  source: 'env' | 'vault';
  enabled: boolean;
  priority: number;
  status: KeyHealthStatus;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  cooldownUntil: string | null;
  cooldownRemainingSec: number;
  totalSuccesses: number;
  totalFailures: number;
}

interface HealthSnapshot {
  activePrimaryProvider: string;
  activeTextModel: string;
  fallbackOrder: string[];
  failoverActive: boolean;
  capabilities: {
    textChat: boolean;
    streamingText: boolean;
    toolCalling: boolean;
    liveAudio: boolean;
    stt: boolean;
    tts: boolean;
    summarization: boolean;
  };
  models: {
    geminiText: string;
    geminiLive: string;
    geminiStt: string;
    geminiTts: string;
    openRouterText: string;
  };
  providers: Array<{
    id: ManagedProvider;
    name: string;
    role: string;
    status: string;
    keySummary: {
      total: number;
      enabled: number;
      eligible: number;
      rateLimited: number;
      cooldown: number;
      invalid: number;
      unavailable: number;
    };
  }>;
  recentEvents: Array<{
    timestamp: string;
    task: string;
    provider: string;
    kind: string;
    message: string;
  }>;
}

interface AIKeyPoolPanelProps {
  onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

function statusBadgeStyle(status: KeyHealthStatus): string {
  switch (status) {
    case 'healthy':
      return 'text-emerald-400';
    case 'rate_limited':
    case 'cooldown':
      return 'text-amber-400';
    case 'invalid_credentials':
    case 'unavailable':
      return 'text-red-400';
    default:
      return 'text-slate-500';
  }
}

export function AIKeyPoolPanel({ onToast }: AIKeyPoolPanelProps) {
  const [keys, setKeys] = useState<MaskedKey[]>([]);
  const [health, setHealth] = useState<HealthSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [newProvider, setNewProvider] = useState<ManagedProvider>('gemini');
  const [newLabel, setNewLabel] = useState('');
  const [newApiKey, setNewApiKey] = useState('');
  const [newPriority, setNewPriority] = useState('10');
  const [submitting, setSubmitting] = useState(false);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);

  async function getToken(): Promise<string> {
    const user = auth.currentUser;
    if (!user) throw new Error('Sign in as Super Admin to manage AI key pools.');
    return user.getIdToken();
  }

  async function loadPool() {
    setLoading(true);
    try {
      const token = await getToken();
      const res = await fetch('/api/admin/ai-keys', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as { ok: boolean; keys?: MaskedKey[]; health?: HealthSnapshot; error?: string };
      if (!res.ok || !json.ok) {
        return;
      }
      setKeys(json.keys || []);
      setHealth(json.health || null);
    } catch {
      // handled cleanly by empty state
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPool();
  }, []);

  async function handleAddKey(e: React.FormEvent) {
    e.preventDefault();
    if (!newLabel.trim() || !newApiKey.trim()) return;
    setSubmitting(true);
    try {
      const token = await getToken();
      const res = await fetch('/api/admin/ai-keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          provider: newProvider,
          label: newLabel.trim(),
          apiKey: newApiKey.trim(),
          priority: Math.max(0, Number(newPriority) || 10),
          enabled: true,
        }),
      });
      const json = (await res.json()) as { ok: boolean; keys?: MaskedKey[]; health?: HealthSnapshot; error?: string };
      if (!res.ok || !json.ok) {
        onToast(json.error || 'Failed to add API key.', 'error');
        return;
      }
      setKeys(json.keys || []);
      setHealth(json.health || null);
      setNewLabel('');
      setNewApiKey('');
      onToast(`${newProvider === 'gemini' ? 'Gemini' : 'OpenRouter'} key added to failover pool.`, 'success');
    } catch {
      onToast('Network error adding API key.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggle(key: MaskedKey) {
    setBusyKeyId(key.id);
    try {
      const token = await getToken();
      const res = await fetch(`/api/admin/ai-keys/${encodeURIComponent(key.id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ enabled: !key.enabled }),
      });
      const json = (await res.json()) as { ok: boolean; keys?: MaskedKey[]; health?: HealthSnapshot; error?: string };
      if (!res.ok || !json.ok) {
        onToast(json.error || 'Could not update key.', 'error');
        return;
      }
      setKeys(json.keys || []);
      setHealth(json.health || null);
      onToast(`${key.label} ${!key.enabled ? 'enabled' : 'disabled'}.`, 'info');
    } finally {
      setBusyKeyId(null);
    }
  }

  async function handleDelete(key: MaskedKey) {
    setBusyKeyId(key.id);
    try {
      const token = await getToken();
      const res = await fetch(`/api/admin/ai-keys/${encodeURIComponent(key.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as { ok: boolean; keys?: MaskedKey[]; health?: HealthSnapshot; error?: string };
      if (!res.ok || !json.ok) {
        onToast(json.error || 'Could not delete key.', 'error');
        return;
      }
      setKeys(json.keys || []);
      setHealth(json.health || null);
      onToast(`${key.label} removed from pool.`, 'success');
    } finally {
      setBusyKeyId(null);
    }
  }

  async function handleTest(key: MaskedKey) {
    setBusyKeyId(key.id);
    try {
      const token = await getToken();
      const res = await fetch(`/api/admin/ai-keys/${encodeURIComponent(key.id)}/test`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as {
        ok: boolean;
        result?: { ok: boolean; message: string; latencyMs: number };
        keys?: MaskedKey[];
        health?: HealthSnapshot;
        error?: string;
      };
      setKeys(json.keys || keys);
      setHealth(json.health || health);
      if (json.result?.ok) {
        onToast(`${key.label}: ${json.result.message} (${json.result.latencyMs}ms)`, 'success');
      } else {
        onToast(`${key.label}: ${json.result?.message || json.error || 'Key verification failed.'}`, 'error');
      }
    } finally {
      setBusyKeyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* AI Engine Health Summary */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Zap className="w-5 h-5 text-[#3B82F6] shrink-0 mt-0.5" />
            <div>
              <h3 className="text-base font-semibold text-white">AI Engine Health & Failover Pool</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Primary: Google Gemini (Live audio, STT, TTS, tools, chat). Secondary: OpenRouter (text reasoning & tools only). Raw keys never leave the server.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadPool}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-700 hover:border-slate-500 text-xs text-slate-200 rounded-lg shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="h-20 bg-[#0B0F17] rounded-lg animate-pulse" />
        ) : health ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
              <p className="text-slate-500">Active Primary</p>
              <p className="text-sm font-semibold text-white mt-1 capitalize">
                {health.activePrimaryProvider === 'none' ? 'Not Configured' : health.activePrimaryProvider}
                {health.failoverActive && <span className="ml-2 text-xs text-amber-400 font-normal">(Fallback active)</span>}
              </p>
              <p className="text-slate-400 font-mono mt-0.5 truncate">{health.activeTextModel}</p>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
              <p className="text-slate-500">Gemini Voice Pipeline</p>
              <p className={`text-sm font-semibold mt-1 ${health.capabilities.liveAudio ? 'text-emerald-400' : 'text-slate-400'}`}>
                {health.capabilities.liveAudio ? 'Live + STT + TTS Ready' : 'Key Required'}
              </p>
              <p className="text-slate-400 font-mono mt-0.5 truncate">{health.models.geminiLive}</p>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
              <p className="text-slate-500">Gemini Key Pool</p>
              <p className="text-sm font-semibold text-white mt-1 tabular-nums">
                {health.providers[0]?.keySummary.eligible ?? 0} / {health.providers[0]?.keySummary.total ?? 0} eligible
              </p>
              <p className="text-slate-400 mt-0.5 tabular-nums">
                Cooldown: {health.providers[0]?.keySummary.cooldown ?? 0} · Rate-limited: {health.providers[0]?.keySummary.rateLimited ?? 0}
              </p>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
              <p className="text-slate-500">OpenRouter (Text Fallback)</p>
              <p className="text-sm font-semibold text-white mt-1 tabular-nums">
                {health.providers[1]?.keySummary.eligible ?? 0} / {health.providers[1]?.keySummary.total ?? 0} eligible
              </p>
              <p className="text-slate-400 font-mono mt-0.5 truncate">{health.models.openRouterText}</p>
            </div>
          </div>
        ) : null}

        {/* Add Key Form */}
        <form onSubmit={handleAddKey} className="grid sm:grid-cols-12 gap-2.5 pt-2 border-t border-slate-800/80 items-end">
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-400 mb-1">Provider</label>
            <select
              value={newProvider}
              onChange={(e) => setNewProvider(e.target.value as ManagedProvider)}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
            >
              <option value="gemini">Gemini</option>
              <option value="openrouter">OpenRouter</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs text-slate-400 mb-1">Label</label>
            <input
              required
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="e.g., Gemini Prod Key 2"
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="sm:col-span-4">
            <label className="block text-xs text-slate-400 mb-1">API Key (encrypted server-side)</label>
            <input
              required
              type="password"
              autoComplete="new-password"
              value={newApiKey}
              onChange={(e) => setNewApiKey(e.target.value)}
              placeholder={newProvider === 'gemini' ? 'AIza...' : 'sk-or-...'}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="block text-xs text-slate-400 mb-1">Priority</label>
            <input
              type="number"
              min={0}
              max={1000}
              value={newPriority}
              onChange={(e) => setNewPriority(e.target.value)}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-2 text-xs text-white font-mono"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-medium rounded-lg disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {submitting ? 'Adding...' : 'Add Key'}
            </button>
          </div>
        </form>

        {/* Key Pool Table */}
        <div className="overflow-x-auto border border-slate-800 rounded-lg">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0B0F17] border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Label</th>
                <th className="px-4 py-2.5 font-medium">Provider</th>
                <th className="px-4 py-2.5 font-medium">Hint</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Cooldown</th>
                <th className="px-4 py-2.5 font-medium">Last Success</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {keys.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    No keys configured yet. Add GEMINI_API_KEY / OPENROUTER_API_KEY above or via server environment variables.
                  </td>
                </tr>
              ) : (
                keys.map((k) => (
                  <tr key={k.id} className="hover:bg-slate-800/20">
                    <td className="px-4 py-2.5 text-slate-200 font-medium">
                      {k.label}
                      <span className="ml-2 text-slate-500 font-normal">({k.source})</span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-300 capitalize">{k.provider}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-400">{k.keyHint}</td>
                    <td className={`px-4 py-2.5 font-medium ${statusBadgeStyle(k.status)}`}>
                      <span className="inline-flex items-center gap-1">
                        {k.status === 'healthy' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : k.status === 'disabled' ? (
                          <Activity className="w-3.5 h-3.5" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5" />
                        )}
                        {k.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-400">
                      {k.cooldownRemainingSec > 0 ? `${k.cooldownRemainingSec}s` : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-400">
                      {k.lastSuccessAt ? new Date(k.lastSuccessAt).toLocaleTimeString() : 'Never'}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        disabled={busyKeyId === k.id}
                        onClick={() => handleTest(k)}
                        className="text-[#60A5FA] hover:underline disabled:opacity-50"
                      >
                        Test
                      </button>
                      <button
                        type="button"
                        disabled={busyKeyId === k.id}
                        onClick={() => handleToggle(k)}
                        className="text-slate-300 hover:underline disabled:opacity-50"
                      >
                        {k.enabled ? 'Disable' : 'Enable'}
                      </button>
                      {k.source === 'vault' && (
                        <button
                          type="button"
                          disabled={busyKeyId === k.id}
                          onClick={() => handleDelete(k)}
                          className="text-red-400 hover:text-red-300 inline-flex items-center disabled:opacity-50"
                          title="Delete key"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Recent Failover Events */}
        {health && health.recentEvents.length > 0 && (
          <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 space-y-1.5">
            <p className="text-xs font-medium text-slate-300">Recent Failover Events</p>
            <div className="space-y-1 max-h-32 overflow-y-auto text-xs font-mono">
              {health.recentEvents.slice(0, 6).map((ev, idx) => (
                <p key={`${ev.timestamp}-${idx}`} className="text-slate-400">
                  [{new Date(ev.timestamp).toLocaleTimeString()}] {ev.provider}/{ev.task} ({ev.kind}): {ev.message}
                </p>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
