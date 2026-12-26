import React, { useEffect, useState } from 'react';
import { RefreshCw, Trash2, X } from 'lucide-react';
import {
  formatMoney,
  getEffectiveTenantLimits,
  type Agent,
  type BillingCycle,
  type CallRecord,
  type CurrencyCode,
  type KnowledgeDoc,
  type PaymentMethod,
  type PhoneNumber,
  type Plan,
  type PlanId,
  type ServiceTemplate,
  type SubscriptionStatus,
  type Tenant,
} from '../types/saas';
import {
  superAdminApplyTemplateToTenant,
  superAdminDeleteTenant,
  superAdminGetTenantUsageSnapshot,
  superAdminRecordPayment,
  superAdminResetTenantUsage,
  superAdminUpdateTenantBilling,
  todayIsoDate,
} from '../lib/dataService';

interface SuperAdminBillingDrawerProps {
  tenant: Tenant;
  plans: Plan[];
  templates: ServiceTemplate[];
  superAdminUid: string;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export function SuperAdminBillingDrawer({
  tenant,
  plans,
  templates,
  superAdminUid,
  onClose,
  onUpdated,
  onToast,
}: SuperAdminBillingDrawerProps) {
  const effective = getEffectiveTenantLimits(tenant, plans);
  const [innerTab, setInnerTab] = useState<'billing' | 'usage' | 'template'>('billing');

  // Billing form
  const [planId, setPlanId] = useState<PlanId>(tenant.planId);
  const [currency, setCurrency] = useState<CurrencyCode>(effective.currency);
  const [customPrice, setCustomPrice] = useState<number>(effective.monthlyPrice);
  const [customMinutes, setCustomMinutes] = useState<number>(effective.monthlyMinutes);
  const [customMaxAgents, setCustomMaxAgents] = useState<number>(effective.maxAgents);
  const [customMaxNumbers, setCustomMaxNumbers] = useState<number>(effective.maxNumbers);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(effective.billingCycle);
  const [subStatus, setSubStatus] = useState<SubscriptionStatus>(effective.subscriptionStatus);
  const [nextBillingDate, setNextBillingDate] = useState(tenant.nextBillingDate || '');
  const [billingNotes, setBillingNotes] = useState(tenant.billingNotes || '');
  const [pendingOwnerEmail, setPendingOwnerEmail] = useState(tenant.pendingOwnerEmail || tenant.contactEmail || '');
  const [saving, setSaving] = useState(false);

  // Payment recorder
  const [payAmount, setPayAmount] = useState<number>(effective.monthlyPrice);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('bank_transfer');
  const [payDate, setPayDate] = useState(todayIsoDate());
  const [payPeriod, setPayPeriod] = useState(() =>
    new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
  );
  const [payNote, setPayNote] = useState('');
  const [advanceDate, setAdvanceDate] = useState(true);
  const [recordingPay, setRecordingPay] = useState(false);

  // Template clone
  const [applyTplId, setApplyTplId] = useState(templates[0]?.id || '');
  const [applyingTpl, setApplyingTpl] = useState(false);

  // Usage snapshot
  const [loadingSnap, setLoadingSnap] = useState(false);
  const [snap, setSnap] = useState<{
    agents: Agent[];
    phoneNumbers: PhoneNumber[];
    knowledgeDocs: KnowledgeDoc[];
    recentCalls: CallRecord[];
  } | null>(null);

  useEffect(() => {
    if (innerTab === 'usage' && !snap) {
      setLoadingSnap(true);
      superAdminGetTenantUsageSnapshot(tenant.id)
        .then(setSnap)
        .catch(() => onToast('Could not load workspace usage details.', 'error'))
        .finally(() => setLoadingSnap(false));
    }
  }, [innerTab, snap, tenant.id, onToast]);

  async function handleSaveBilling(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const nextTenantStatus =
        subStatus === 'paused' || subStatus === 'cancelled' ? 'suspended' : 'active';
      await superAdminUpdateTenantBilling(tenant.id, {
        planId,
        status: nextTenantStatus,
        currency,
        customMonthlyPrice: customPrice,
        customMonthlyMinutes: customMinutes,
        customMaxAgents,
        customMaxNumbers,
        billingCycle,
        subscriptionStatus: subStatus,
        nextBillingDate,
        billingNotes,
        pendingOwnerEmail,
      });
      onToast(`Saved pricing & subscription for ${tenant.businessName}.`, 'success');
      await onUpdated();
    } catch {
      onToast('Could not save customer pricing.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    setRecordingPay(true);
    try {
      await superAdminRecordPayment({
        tenantId: tenant.id,
        businessName: tenant.businessName,
        amount: payAmount,
        currency,
        billingCycle,
        periodLabel: payPeriod,
        method: payMethod,
        status: 'paid',
        note: payNote,
        paidAt: payDate,
        recordedBy: superAdminUid,
        advanceBillingDate: advanceDate,
        currentNextBillingDate: nextBillingDate || tenant.nextBillingDate,
      });
      onToast(`Recorded ${formatMoney(payAmount, currency)} payment for ${tenant.businessName}.`, 'success');
      setPayNote('');
      await onUpdated();
    } catch {
      onToast('Failed to record payment.', 'error');
    } finally {
      setRecordingPay(false);
    }
  }

  async function handleResetUsage() {
    try {
      await superAdminResetTenantUsage(tenant.id);
      onToast(`Reset monthly minutes & call counter for ${tenant.businessName}.`, 'success');
      await onUpdated();
    } catch {
      onToast('Failed to reset usage.', 'error');
    }
  }

  async function handleApplyTemplate() {
    const tpl = templates.find((t) => t.id === applyTplId);
    if (!tpl) {
      onToast('Select a template first.', 'error');
      return;
    }
    setApplyingTpl(true);
    try {
      await superAdminApplyTemplateToTenant(tenant.id, tpl, superAdminUid);
      setSnap(null);
      onToast(`Cloned "${tpl.name}" agent & KB into ${tenant.businessName}.`, 'success');
      await onUpdated();
    } catch {
      onToast('Failed to apply template.', 'error');
    } finally {
      setApplyingTpl(false);
    }
  }

  async function handleDeleteTenant() {
    try {
      await superAdminDeleteTenant(tenant.id);
      onToast(`Deleted workspace ${tenant.businessName}.`, 'info');
      await onUpdated();
      onClose();
    } catch {
      onToast('Could not delete workspace.', 'error');
    }
  }

  const pct = effective.monthlyMinutes > 0
    ? Math.min(100, Math.round(((tenant.minutesUsed || 0) / effective.monthlyMinutes) * 100))
    : 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex justify-end">
      <div className="w-full max-w-2xl bg-[#111827] border-l border-slate-800 h-full overflow-y-auto flex flex-col">
        <div className="p-6 border-b border-slate-800 flex items-start justify-between gap-4 sticky top-0 bg-[#111827] z-10">
          <div>
            <h2 className="text-lg font-bold text-white">{tenant.businessName}</h2>
            <p className="text-xs text-slate-400 mt-0.5 capitalize">
              {tenant.industry.replace('_', ' ')} · {formatMoney(effective.monthlyPrice, effective.currency)}/{effective.billingCycle}
              {tenant.templateName ? ` · Template: ${tenant.templateName}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 pt-4">
          <div className="flex gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg w-fit">
            {([
              ['billing', 'Pricing & Subscription'],
              ['usage', 'Workspace Usage'],
              ['template', 'Apply Template'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setInnerTab(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  innerTab === id ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-6 space-y-6 flex-1">
          {innerTab === 'billing' && (
            <>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Monthly Minutes Used</span>
                  <span className="font-mono tabular-nums text-white">
                    {(tenant.minutesUsed || 0).toFixed(1)} / {effective.monthlyMinutes} min ({pct}%)
                  </span>
                </div>
                <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full ${pct >= 90 ? 'bg-red-500' : pct >= 75 ? 'bg-amber-500' : 'bg-[#3B82F6]'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                  <span className="font-mono tabular-nums">Calls logged: {tenant.callsCount ?? 0}</span>
                  <button
                    type="button"
                    onClick={handleResetUsage}
                    className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                  >
                    <RefreshCw className="w-3 h-3" /> Reset Monthly Usage
                  </button>
                </div>
              </div>

              <form onSubmit={handleSaveBilling} className="space-y-4">
                <h3 className="text-sm font-semibold text-white">Custom Pricing & Quotas</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <label className="text-slate-400">
                    Plan Tier
                    <select
                      value={planId}
                      onChange={(e) => setPlanId(e.target.value as PlanId)}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                    >
                      <option value="free">free</option>
                      <option value="starter">starter</option>
                      <option value="professional">professional</option>
                      <option value="enterprise">enterprise</option>
                    </select>
                  </label>
                  <label className="text-slate-400">
                    Currency
                    <select
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                    >
                      {['USD', 'PKR', 'EUR', 'GBP', 'AED', 'SAR'].map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-slate-400">
                    Custom Price / Cycle
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={customPrice}
                      onChange={(e) => setCustomPrice(Number(e.target.value))}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                    />
                  </label>
                  <label className="text-slate-400">
                    Minutes Cap
                    <input
                      type="number"
                      min={0}
                      value={customMinutes}
                      onChange={(e) => setCustomMinutes(Number(e.target.value))}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                    />
                  </label>
                  <label className="text-slate-400">
                    Max Agents
                    <input
                      type="number"
                      min={1}
                      value={customMaxAgents}
                      onChange={(e) => setCustomMaxAgents(Number(e.target.value))}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                    />
                  </label>
                  <label className="text-slate-400">
                    Max Numbers
                    <input
                      type="number"
                      min={0}
                      value={customMaxNumbers}
                      onChange={(e) => setCustomMaxNumbers(Number(e.target.value))}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                    />
                  </label>
                  <label className="text-slate-400">
                    Billing Cycle
                    <select
                      value={billingCycle}
                      onChange={(e) => setBillingCycle(e.target.value as BillingCycle)}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                    >
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="annual">Annual</option>
                    </select>
                  </label>
                  <label className="text-slate-400">
                    Subscription Status
                    <select
                      value={subStatus}
                      onChange={(e) => setSubStatus(e.target.value as SubscriptionStatus)}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                    >
                      <option value="active">Active</option>
                      <option value="trial">Trial</option>
                      <option value="past_due">Past Due</option>
                      <option value="paused">Paused (Suspended)</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </label>
                  <label className="text-slate-400">
                    Next Billing Date
                    <input
                      type="date"
                      value={nextBillingDate}
                      onChange={(e) => setNextBillingDate(e.target.value)}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                    />
                  </label>
                </div>
                <label className="block text-xs text-slate-400">
                  Customer Contact / Owner Email
                  <input
                    type="email"
                    value={pendingOwnerEmail}
                    onChange={(e) => setPendingOwnerEmail(e.target.value)}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="block text-xs text-slate-400">
                  Internal Billing Notes
                  <textarea
                    rows={2}
                    value={billingNotes}
                    onChange={(e) => setBillingNotes(e.target.value)}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                  />
                </label>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg"
                >
                  {saving ? 'Saving...' : 'Save Pricing & Subscription'}
                </button>
              </form>

              <form onSubmit={handleRecordPayment} className="border-t border-slate-800 pt-5 space-y-3">
                <h3 className="text-sm font-semibold text-white">Record Monthly Payment</h3>
                <p className="text-xs text-slate-400">
                  Mark cash, bank transfer, EasyPaisa, JazzCash, or card payments as received. Last paid: {tenant.lastPaymentDate || 'Never'}.
                </p>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label className="text-slate-400">
                    Amount ({currency})
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      required
                      value={payAmount}
                      onChange={(e) => setPayAmount(Number(e.target.value))}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                    />
                  </label>
                  <label className="text-slate-400">
                    Method
                    <select
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                    >
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="cash">Cash</option>
                      <option value="easypaisa">EasyPaisa</option>
                      <option value="jazzcash">JazzCash</option>
                      <option value="card">Card</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label className="text-slate-400">
                    Period Label
                    <input
                      value={payPeriod}
                      onChange={(e) => setPayPeriod(e.target.value)}
                      placeholder="Jan 2027"
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                    />
                  </label>
                  <label className="text-slate-400">
                    Paid Date
                    <input
                      type="date"
                      value={payDate}
                      onChange={(e) => setPayDate(e.target.value)}
                      className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                    />
                  </label>
                </div>
                <input
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="Optional receipt / transaction reference"
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                />
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={advanceDate}
                    onChange={(e) => setAdvanceDate(e.target.checked)}
                    className="accent-[#3B82F6]"
                  />
                  Automatically advance next billing date by 1 {billingCycle} cycle & activate workspace
                </label>
                <button
                  type="submit"
                  disabled={recordingPay}
                  className="px-4 py-2 border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-medium rounded-lg"
                >
                  {recordingPay ? 'Recording...' : 'Record Payment as Paid'}
                </button>
              </form>

              <div className="border-t border-slate-800 pt-5 flex items-center justify-between">
                <p className="text-xs text-slate-500 font-mono">{tenant.id}</p>
                <button
                  type="button"
                  onClick={handleDeleteTenant}
                  className="inline-flex items-center gap-1.5 text-xs text-red-400 hover:text-red-300"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Workspace
                </button>
              </div>
            </>
          )}

          {innerTab === 'usage' && (
            <div className="space-y-5">
              {loadingSnap ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-20 bg-[#0B0F17] border border-slate-800 rounded-lg animate-pulse" />
                  ))}
                </div>
              ) : snap ? (
                <>
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                      <p className="text-[11px] text-slate-400">Agents</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-white mt-0.5">
                        {snap.agents.length} / {effective.maxAgents}
                      </p>
                    </div>
                    <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                      <p className="text-[11px] text-slate-400">Phone Lines</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-white mt-0.5">
                        {snap.phoneNumbers.length} / {effective.maxNumbers}
                      </p>
                    </div>
                    <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                      <p className="text-[11px] text-slate-400">Knowledge Docs</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-white mt-0.5">
                        {snap.knowledgeDocs.length}
                      </p>
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold text-slate-300 mb-2">AI Agents</h4>
                    {snap.agents.length === 0 ? (
                      <p className="text-xs text-slate-500">No agents created in this workspace yet.</p>
                    ) : (
                      <ul className="divide-y divide-slate-800 border border-slate-800 rounded-lg overflow-hidden">
                        {snap.agents.map((a) => (
                          <li key={a.id} className="px-4 py-2.5 bg-[#0B0F17] flex items-center justify-between text-xs">
                            <span className="text-white font-medium">{a.name}</span>
                            <span className="text-slate-400 font-mono">{a.engineProvider} · {a.status}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold text-slate-300 mb-2">Recent Calls (Last 25)</h4>
                    {snap.recentCalls.length === 0 ? (
                      <p className="text-xs text-slate-500">No calls recorded yet.</p>
                    ) : (
                      <ul className="divide-y divide-slate-800 border border-slate-800 rounded-lg overflow-hidden">
                        {snap.recentCalls.map((c) => (
                          <li key={c.id} className="px-4 py-2.5 bg-[#0B0F17] flex items-center justify-between text-xs gap-3">
                            <div>
                              <p className="text-white font-medium">{c.agentName}</p>
                              <p className="text-slate-500 font-mono">{c.mode} · {c.callerNumber || 'Direct'}</p>
                            </div>
                            <div className="text-right font-mono tabular-nums text-slate-300">
                              <p>{c.durationSeconds}s</p>
                              <p className="text-slate-500">{c.status}</p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          )}

          {innerTab === 'template' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-400 leading-relaxed">
                Push a reusable service template into <span className="text-white font-medium">{tenant.businessName}</span>. This clones a ready-made AI agent (and optional starter knowledge doc) into this workspace without deleting existing data.
              </p>
              {templates.length === 0 ? (
                <p className="text-xs text-slate-500">Create a template in the Templates tab first.</p>
              ) : (
                <>
                  <select
                    value={applyTplId}
                    onChange={(e) => setApplyTplId(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                  >
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} — {t.agentName} ({t.industry})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={applyingTpl}
                    onClick={handleApplyTemplate}
                    className="px-4 py-2 bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg"
                  >
                    {applyingTpl ? 'Cloning...' : 'Clone Template Into Workspace'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
