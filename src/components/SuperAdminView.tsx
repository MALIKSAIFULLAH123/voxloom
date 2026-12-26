import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Cpu,
  CreditCard,
  Download,
  FileText,
  Mail,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Legend,
} from 'recharts';
import {
  DEFAULT_PLANS,
  INDUSTRY_OPTIONS,
  formatMoney,
  getEffectiveTenantLimits,
  type CurrencyCode,
  type Plan,
  type ServiceTemplate,
  type SubscriptionPayment,
  type SubscriptionStatus,
  type Tenant,
  type UserProfile,
  type VoiceHealthResponse,
} from '../types/saas';
import {
  listPlans,
  superAdminListInquiries,
  superAdminListPayments,
  superAdminListTemplates,
  superAdminListTenants,
  superAdminListUsers,
  superAdminSavePlan,
  superAdminUpdateTenantStatus,
} from '../lib/dataService';
import { IntegrationsAdminPanel } from './IntegrationsAdminPanel';
import { SuperAdminTemplatesTab } from './SuperAdminTemplatesTab';
import { SuperAdminRegisterModal } from './SuperAdminRegisterModal';
import { SuperAdminBillingDrawer } from './SuperAdminBillingDrawer';

interface SuperAdminViewProps {
  superAdminUser: { uid: string; email: string; displayName: string };
  voiceHealth: VoiceHealthResponse | null;
  onRefreshHealth: () => void;
  onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

type AdminTab =
  | 'overview'
  | 'businesses'
  | 'templates'
  | 'payments'
  | 'users'
  | 'plans'
  | 'api_keys'
  | 'engines'
  | 'inquiries';

function monthlyEquivalent(amount: number, cycle: 'monthly' | 'quarterly' | 'annual'): number {
  if (cycle === 'annual') return amount / 12;
  if (cycle === 'quarterly') return amount / 3;
  return amount;
}

function subStatusColor(status: SubscriptionStatus): string {
  switch (status) {
    case 'active':
      return 'text-emerald-400';
    case 'trial':
      return 'text-blue-400';
    case 'past_due':
      return 'text-amber-400';
    default:
      return 'text-red-400';
  }
}

export function SuperAdminView({
  superAdminUser,
  voiceHealth,
  onRefreshHealth,
  onToast,
}: SuperAdminViewProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [plans, setPlans] = useState<Plan[]>(DEFAULT_PLANS);
  const [templates, setTemplates] = useState<ServiceTemplate[]>([]);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [inquiries, setInquiries] = useState<Array<{ id: string; name: string; email: string; company?: string; message: string }>>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [bizSearch, setBizSearch] = useState('');
  const [bizIndustry, setBizIndustry] = useState('all');
  const [bizSubStatus, setBizSubStatus] = useState('all');

  // Modals / Drawers
  const [showRegister, setShowRegister] = useState(false);
  const [registerInitialTpl, setRegisterInitialTpl] = useState<ServiceTemplate | null>(null);
  const [managingTenant, setManagingTenant] = useState<Tenant | null>(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [t, u, p, tpl, pay, inq] = await Promise.all([
        superAdminListTenants(),
        superAdminListUsers(),
        listPlans(),
        superAdminListTemplates().catch(() => []),
        superAdminListPayments().catch(() => []),
        superAdminListInquiries(),
      ]);
      setTenants(t);
      setUsers(u);
      if (p.length > 0) setPlans(p);
      setTemplates(tpl);
      setPayments(pay);
      setInquiries(inq);
      if (managingTenant) {
        const refreshed = t.find((row) => row.id === managingTenant.id) || null;
        setManagingTenant(refreshed);
      }
    } catch {
      onToast('Could not load Super Admin platform records. Confirm verified admin access.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function toggleTenantStatus(t: Tenant) {
    const next = t.status === 'active' ? 'suspended' : 'active';
    try {
      await superAdminUpdateTenantStatus(t.id, next);
      setTenants((prev) => prev.map((row) => (row.id === t.id ? { ...row, status: next } : row)));
      onToast(`${t.businessName} marked ${next}.`, 'success');
    } catch {
      onToast('Failed to update tenant status.', 'error');
    }
  }

  async function savePlan(plan: Plan) {
    try {
      await superAdminSavePlan(plan);
      onToast(`${plan.name} plan saved to Firestore.`, 'success');
    } catch {
      onToast('Failed to save plan definition.', 'error');
    }
  }

  function exportPaymentsCsv() {
    const header = ['Date', 'Business', 'Amount', 'Currency', 'Cycle', 'Period', 'Method', 'Status', 'Note'];
    const rows = payments.map((p) => [
      p.paidAt,
      p.businessName,
      String(p.amount),
      p.currency,
      p.billingCycle,
      p.periodLabel || '',
      p.method,
      p.status,
      p.note || '',
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `voxloom-payments-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function downloadInvoiceHtml(p: SubscriptionPayment) {
    const safeId = escapeHtml(p.id.slice(0, 12).toUpperCase());
    const safeBiz = escapeHtml(p.businessName || 'Customer');
    const safeDate = escapeHtml(p.paidAt || new Date().toISOString().slice(0, 10));
    const safePeriod = escapeHtml(p.periodLabel || 'Current billing period');
    const safeCycle = escapeHtml(p.billingCycle || 'monthly');
    const safeMethod = escapeHtml((p.method || 'manual').replace(/_/g, ' '));
    const safeStatus = escapeHtml(p.status || 'paid');
    const safeAmount = escapeHtml(formatMoney(p.amount || 0, p.currency));
    const safeNote = escapeHtml(p.note || '');
    const safeTenantId = escapeHtml(p.tenantId || '');

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Invoice ${safeId} - Voxloom</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 32px; }
    .card { max-width: 680px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 36px; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #e2e8f0; padding-bottom: 20px; margin-bottom: 24px; }
    .brand { font-size: 20px; font-weight: 700; letter-spacing: -0.02em; }
    .muted { color: #64748b; font-size: 13px; }
    .status { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; text-transform: uppercase; background: #ecfdf5; color: #047857; }
    table { width: 100%; border-collapse: collapse; margin: 20px 0; }
    th, td { text-align: left; padding: 12px 0; border-bottom: 1px solid #e2e8f0; font-size: 14px; }
    th { color: #64748b; font-weight: 500; font-size: 12px; text-transform: uppercase; }
    .right { text-align: right; }
    .total { font-size: 18px; font-weight: 700; }
    .actions { margin-top: 24px; text-align: right; }
    .btn { background: #2563eb; color: #fff; border: 0; padding: 10px 16px; border-radius: 8px; font-size: 13px; cursor: pointer; }
    @media print { body { background: #fff; padding: 0; } .card { border: 0; } .actions { display: none; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div>
        <div class="brand">Voxloom</div>
        <div class="muted">AI Voice Agent Platform — Payment Receipt</div>
      </div>
      <div style="text-align:right">
        <div style="font-family:monospace;font-size:13px;color:#334155;">INV-${safeId}</div>
        <div class="muted" style="margin-top:4px;">Date: ${safeDate}</div>
        <div style="margin-top:8px;"><span class="status">${safeStatus}</span></div>
      </div>
    </div>
    <div style="margin-bottom:20px;">
      <div class="muted" style="text-transform:uppercase;font-size:11px;font-weight:600;">Billed To</div>
      <div style="font-size:16px;font-weight:600;margin-top:4px;">${safeBiz}</div>
      <div class="muted" style="font-family:monospace;margin-top:2px;">Workspace: ${safeTenantId}</div>
    </div>
    <table>
      <thead>
        <tr>
          <th>Description</th>
          <th>Method</th>
          <th class="right">Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <div>Subscription (${safeCycle}) — ${safePeriod}</div>
            ${safeNote ? `<div class="muted" style="margin-top:4px;">${safeNote}</div>` : ''}
          </td>
          <td style="text-transform:capitalize;">${safeMethod}</td>
          <td class="right" style="font-family:monospace;">${safeAmount}</td>
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <td colspan="2" class="total" style="border-bottom:0;padding-top:16px;">Total Paid</td>
          <td class="right total" style="border-bottom:0;padding-top:16px;font-family:monospace;">${safeAmount}</td>
        </tr>
      </tfoot>
    </table>
    <div class="muted">Recorded by Super Admin in the Voxloom Billing Ledger. Use Print to save as PDF.</div>
    <div class="actions">
      <button class="btn" onclick="window.print()">Print / Save PDF</button>
    </div>
  </div>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `voxloom-invoice-${p.id.slice(0, 12).toLowerCase()}.html`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Computed metrics
  const metrics = useMemo(() => {
    let totalMinutesUsed = 0;
    let totalMinutesCap = 0;
    let activeSubs = 0;
    let attentionCount = 0;
    const mrrByCurrency: Partial<Record<CurrencyCode, number>> = {};

    for (const t of tenants) {
      const eff = getEffectiveTenantLimits(t, plans);
      totalMinutesUsed += t.minutesUsed || 0;
      totalMinutesCap += eff.monthlyMinutes || 0;
      if (eff.subscriptionStatus === 'active' && t.status === 'active') {
        activeSubs += 1;
        mrrByCurrency[eff.currency] =
          (mrrByCurrency[eff.currency] || 0) + monthlyEquivalent(eff.monthlyPrice, eff.billingCycle);
      }
      if (eff.subscriptionStatus === 'past_due' || eff.subscriptionStatus === 'trial') {
        attentionCount += 1;
      }
    }

    const mrrLabel = Object.entries(mrrByCurrency)
      .map(([cur, amt]) => formatMoney(amt || 0, cur as CurrencyCode))
      .join(' + ') || '$0';

    return { totalMinutesUsed, totalMinutesCap, activeSubs, attentionCount, mrrLabel };
  }, [tenants, plans]);

  const industryCounts = useMemo(
    () =>
      Object.entries(
        tenants.reduce<Record<string, number>>((acc, t) => {
          acc[t.industry] = (acc[t.industry] || 0) + 1;
          return acc;
        }, {})
      ).map(([industry, count]) => ({ industry: industry.replace('_', ' '), count })),
    [tenants]
  );

  const usageChartData = useMemo(
    () =>
      [...tenants]
        .sort((a, b) => (b.minutesUsed || 0) - (a.minutesUsed || 0))
        .slice(0, 10)
        .map((t) => {
          const eff = getEffectiveTenantLimits(t, plans);
          return {
            name: t.businessName.length > 14 ? `${t.businessName.slice(0, 14)}…` : t.businessName,
            used: Number((t.minutesUsed || 0).toFixed(1)),
            quota: eff.monthlyMinutes,
          };
        }),
    [tenants, plans]
  );

  const filteredTenants = useMemo(() => {
    const q = bizSearch.trim().toLowerCase();
    return tenants.filter((t) => {
      const eff = getEffectiveTenantLimits(t, plans);
      const matchSearch =
        !q ||
        t.businessName.toLowerCase().includes(q) ||
        (t.contactEmail || '').toLowerCase().includes(q) ||
        (t.pendingOwnerEmail || '').toLowerCase().includes(q) ||
        (t.templateName || '').toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q);
      const matchInd = bizIndustry === 'all' || t.industry === bizIndustry;
      const matchSub = bizSubStatus === 'all' || eff.subscriptionStatus === bizSubStatus;
      return matchSearch && matchInd && matchSub;
    });
  }, [tenants, plans, bizSearch, bizIndustry, bizSubStatus]);

  const collectedByCurrency = useMemo(() => {
    const map: Partial<Record<CurrencyCode, number>> = {};
    for (const p of payments) {
      if (p.status !== 'paid') continue;
      map[p.currency] = (map[p.currency] || 0) + (p.amount || 0);
    }
    return Object.entries(map).map(([cur, amt]) => formatMoney(amt || 0, cur as CurrencyCode)).join(' + ') || '$0';
  }, [payments]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">
            <ShieldCheck className="w-3.5 h-3.5 text-[#3B82F6]" />
            <span>Platform Administration</span>
          </div>
          <h1 className="text-2xl font-bold text-white">Super Admin Console</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setRegisterInitialTpl(null);
              setShowRegister(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Register Customer
          </button>
          <button
            onClick={loadAll}
            className="inline-flex items-center gap-2 px-3.5 py-2 border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Interactive Tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg w-fit">
        {([
          ['overview', 'Overview'],
          ['businesses', 'Businesses & Billing'],
          ['templates', 'Templates'],
          ['payments', 'Payments Ledger'],
          ['users', 'Users'],
          ['plans', 'Plans'],
          ['api_keys', 'API Keys & Integrations'],
          ['engines', 'Voice Engines'],
          ['inquiries', 'Inquiries'],
        ] as Array<[AdminTab, string]>).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === id ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid sm:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-[#111827] border border-slate-800 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    label: 'Total Businesses',
                    value: String(tenants.length),
                    sub: `${metrics.activeSubs} active subscriptions`,
                    icon: Building2,
                  },
                  {
                    label: 'Est. Monthly Revenue',
                    value: metrics.mrrLabel,
                    sub: `${metrics.attentionCount} trial / past due`,
                    icon: TrendingUp,
                  },
                  {
                    label: 'Total AI Minutes Used',
                    value: metrics.totalMinutesUsed.toFixed(1),
                    sub: `of ${metrics.totalMinutesCap.toLocaleString()} allocated`,
                    icon: Cpu,
                  },
                  {
                    label: 'Reusable Templates',
                    value: String(templates.length),
                    sub: `${users.length} registered users`,
                    icon: ShieldCheck,
                  },
                ].map((k) => {
                  const Icon = k.icon;
                  return (
                    <div key={k.label} className="bg-[#111827] border border-slate-800 rounded-xl p-5">
                      <div className="flex items-center justify-between text-xs text-slate-400 mb-3">
                        <span>{k.label}</span>
                        <Icon className="w-4 h-4 text-[#3B82F6]" />
                      </div>
                      <p className="text-xl font-bold text-white font-mono tabular-nums truncate">{k.value}</p>
                      <p className="text-xs text-slate-500 mt-1">{k.sub}</p>
                    </div>
                  );
                })}
              </div>

              <div className="grid lg:grid-cols-2 gap-6">
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-6">
                  <h3 className="text-sm font-semibold text-white mb-4">Top Customers — Minutes Used vs Quota</h3>
                  {usageChartData.length === 0 ? (
                    <p className="text-xs text-slate-500 py-8 text-center">No customer workspaces yet.</p>
                  ) : (
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={usageChartData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                          <XAxis dataKey="name" stroke="#94A3B8" fontSize={11} />
                          <YAxis stroke="#94A3B8" fontSize={11} />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#0B0F17',
                              border: '1px solid #334155',
                              borderRadius: 8,
                              color: '#F1F5F9',
                            }}
                          />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar dataKey="used" name="Used (min)" fill="#3B82F6" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="quota" name="Monthly Quota" fill="#334155" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div className="bg-[#111827] border border-slate-800 rounded-xl p-6">
                  <h3 className="text-sm font-semibold text-white mb-4">Workspaces by Industry</h3>
                  {industryCounts.length === 0 ? (
                    <p className="text-xs text-slate-500 py-8 text-center">No businesses created yet.</p>
                  ) : (
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={industryCounts}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                          <XAxis dataKey="industry" stroke="#94A3B8" fontSize={11} />
                          <YAxis stroke="#94A3B8" fontSize={11} allowDecimals={false} />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#0B0F17',
                              border: '1px solid #334155',
                              borderRadius: 8,
                              color: '#F1F5F9',
                            }}
                          />
                          <Bar dataKey="count" name="Businesses" fill="#3B82F6" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'businesses' && (
            <div className="space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={bizSearch}
                    onChange={(e) => setBizSearch(e.target.value)}
                    placeholder="Search business, email, or template..."
                    className="w-full bg-[#111827] border border-slate-700 rounded-lg pl-9 pr-3 py-2 text-xs text-white"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={bizIndustry}
                    onChange={(e) => setBizIndustry(e.target.value)}
                    className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    <option value="all">All Industries</option>
                    {INDUSTRY_OPTIONS.map((i) => (
                      <option key={i.value} value={i.value}>{i.label}</option>
                    ))}
                  </select>
                  <select
                    value={bizSubStatus}
                    onChange={(e) => setBizSubStatus(e.target.value)}
                    className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    <option value="all">All Subscriptions</option>
                    <option value="active">Active</option>
                    <option value="trial">Trial</option>
                    <option value="past_due">Past Due</option>
                    <option value="paused">Paused</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-800 text-xs text-slate-400">
                    <tr>
                      <th className="px-5 py-3.5 font-medium">Business</th>
                      <th className="px-5 py-3.5 font-medium">Industry</th>
                      <th className="px-5 py-3.5 font-medium">Custom Pricing</th>
                      <th className="px-5 py-3.5 font-medium">Usage (Min / Cap)</th>
                      <th className="px-5 py-3.5 font-medium">Subscription</th>
                      <th className="px-5 py-3.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {filteredTenants.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-500">
                          No matching customer workspaces found.
                        </td>
                      </tr>
                    ) : (
                      filteredTenants.map((t) => {
                        const eff = getEffectiveTenantLimits(t, plans);
                        const pct = eff.monthlyMinutes > 0
                          ? Math.min(100, Math.round(((t.minutesUsed || 0) / eff.monthlyMinutes) * 100))
                          : 0;
                        return (
                          <tr key={t.id} className="hover:bg-slate-800/30">
                            <td className="px-5 py-3.5">
                              <p className="font-medium text-white">{t.businessName}</p>
                              <p className="text-xs text-slate-500">
                                {t.pendingOwnerEmail || t.contactEmail || t.id}
                                {t.templateName ? ` · ${t.templateName}` : ''}
                              </p>
                            </td>
                            <td className="px-5 py-3.5 text-slate-300 capitalize text-xs">
                              {t.industry.replace('_', ' ')}
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap">
                              <p className="font-mono tabular-nums text-white text-xs font-medium">
                                {formatMoney(eff.monthlyPrice, eff.currency)} / {eff.billingCycle}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {eff.isCustomPrice ? 'Custom rate' : `${eff.basePlan.name} default`} · {eff.maxAgents} agt / {eff.maxNumbers} num
                              </p>
                            </td>
                            <td className="px-5 py-3.5 min-w-[160px]">
                              <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-300 mb-1">
                                <span>{(t.minutesUsed || 0).toFixed(1)} / {eff.monthlyMinutes}</span>
                                <span>{pct}%</span>
                              </div>
                              <div className="h-1.5 bg-[#0B0F17] rounded-full overflow-hidden">
                                <div
                                  className={`h-full ${pct >= 90 ? 'bg-red-500' : pct >= 75 ? 'bg-amber-500' : 'bg-[#3B82F6]'}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
                                Calls: {t.callsCount ?? 0}
                              </p>
                            </td>
                            <td className="px-5 py-3.5 text-xs whitespace-nowrap">
                              <p className={`capitalize font-medium ${subStatusColor(eff.subscriptionStatus)}`}>
                                {eff.subscriptionStatus.replace('_', ' ')}
                              </p>
                              <p className="text-[11px] text-slate-500 font-mono">
                                Due: {t.nextBillingDate || 'Not set'}
                              </p>
                            </td>
                            <td className="px-5 py-3.5 text-right whitespace-nowrap space-x-2">
                              <button
                                onClick={() => setManagingTenant(t)}
                                className="text-xs font-medium bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 text-[#60A5FA] border border-[#3B82F6]/30 rounded px-3 py-1 transition-colors"
                              >
                                Manage
                              </button>
                              <button
                                onClick={() => toggleTenantStatus(t)}
                                className="text-xs font-medium text-slate-300 hover:text-white border border-slate-700 hover:border-slate-500 rounded px-3 py-1 transition-colors"
                              >
                                {t.status === 'active' ? 'Suspend' : 'Activate'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'templates' && (
            <SuperAdminTemplatesTab
              templates={templates}
              onRefresh={loadAll}
              onUseTemplate={(tpl) => {
                setRegisterInitialTpl(tpl);
                setShowRegister(true);
              }}
              onToast={onToast}
            />
          )}

          {tab === 'payments' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-white">Subscription Payments Ledger</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Total collected (paid): <span className="font-mono text-white">{collectedByCurrency}</span> · {payments.length} entries
                  </p>
                </div>
                {payments.length > 0 && (
                  <button
                    onClick={exportPaymentsCsv}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 rounded-lg whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                )}
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-800 text-xs text-slate-400">
                    <tr>
                      <th className="px-5 py-3.5 font-medium">Paid Date</th>
                      <th className="px-5 py-3.5 font-medium">Business</th>
                      <th className="px-5 py-3.5 font-medium">Period / Cycle</th>
                      <th className="px-5 py-3.5 font-medium">Method</th>
                      <th className="px-5 py-3.5 font-medium text-right">Amount</th>
                      <th className="px-5 py-3.5 font-medium">Status</th>
                      <th className="px-5 py-3.5 font-medium text-right">Invoice</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {payments.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-5 py-10 text-center text-xs text-slate-500">
                          No payments recorded yet. Open any customer under Businesses & Billing → Manage → Record Monthly Payment.
                        </td>
                      </tr>
                    ) : (
                      payments.map((p) => (
                        <tr key={p.id} className="hover:bg-slate-800/30">
                          <td className="px-5 py-3.5 font-mono text-xs text-slate-300">{p.paidAt}</td>
                          <td className="px-5 py-3.5">
                            <p className="text-white font-medium">{p.businessName}</p>
                            {p.note && <p className="text-xs text-slate-500">{p.note}</p>}
                          </td>
                          <td className="px-5 py-3.5 text-xs text-slate-300 capitalize">
                            {p.periodLabel || '—'} · {p.billingCycle}
                          </td>
                          <td className="px-5 py-3.5 text-xs text-slate-400 capitalize">
                            {p.method.replace('_', ' ')}
                          </td>
                          <td className="px-5 py-3.5 text-right font-mono tabular-nums text-white text-xs font-medium">
                            {formatMoney(p.amount, p.currency)}
                          </td>
                          <td className="px-5 py-3.5 text-xs capitalize text-emerald-400">
                            {p.status}
                          </td>
                          <td className="px-5 py-3.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => downloadInvoiceHtml(p)}
                              className="inline-flex items-center gap-1.5 text-xs text-[#3B82F6] hover:underline"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Invoice
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'users' && (
            <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs text-slate-400">
                  <tr>
                    <th className="px-5 py-3.5 font-medium">Name</th>
                    <th className="px-5 py-3.5 font-medium">Email</th>
                    <th className="px-5 py-3.5 font-medium">Role</th>
                    <th className="px-5 py-3.5 font-medium">Onboarding</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {users.map((u) => (
                    <tr key={u.uid} className="hover:bg-slate-800/30">
                      <td className="px-5 py-3.5 text-white font-medium">{u.displayName}</td>
                      <td className="px-5 py-3.5 text-slate-300">{u.email}</td>
                      <td className="px-5 py-3.5 text-slate-400 font-mono text-xs">{u.role}</td>
                      <td className="px-5 py-3.5 text-xs text-slate-400">
                        {u.onboardingCompleted ? 'Completed' : 'Pending'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'plans' && (
            <div className="grid md:grid-cols-2 gap-5">
              {plans.map((p, idx) => (
                <div key={p.id} className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold text-white">{p.name}</h3>
                    <CreditCard className="w-4 h-4 text-[#3B82F6]" />
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <label className="text-slate-400">
                      Default Price (USD/mo)
                      <input
                        type="number"
                        value={p.monthlyPriceUsd}
                        onChange={(e) => {
                          const copy = [...plans];
                          copy[idx] = { ...p, monthlyPriceUsd: Number(e.target.value) };
                          setPlans(copy);
                        }}
                        className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
                      />
                    </label>
                    <label className="text-slate-400">
                      Monthly Minutes
                      <input
                        type="number"
                        value={p.monthlyMinutes}
                        onChange={(e) => {
                          const copy = [...plans];
                          copy[idx] = { ...p, monthlyMinutes: Number(e.target.value) };
                          setPlans(copy);
                        }}
                        className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
                      />
                    </label>
                    <label className="text-slate-400">
                      Max Agents
                      <input
                        type="number"
                        value={p.maxAgents}
                        onChange={(e) => {
                          const copy = [...plans];
                          copy[idx] = { ...p, maxAgents: Number(e.target.value) };
                          setPlans(copy);
                        }}
                        className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
                      />
                    </label>
                    <label className="text-slate-400">
                      Max Numbers
                      <input
                        type="number"
                        value={p.maxNumbers}
                        onChange={(e) => {
                          const copy = [...plans];
                          copy[idx] = { ...p, maxNumbers: Number(e.target.value) };
                          setPlans(copy);
                        }}
                        className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
                      />
                    </label>
                  </div>
                  <button
                    onClick={() => savePlan(plans[idx])}
                    className="px-4 py-2 bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors"
                  >
                    Save Plan
                  </button>
                </div>
              ))}
            </div>
          )}

          {tab === 'api_keys' && (
            <IntegrationsAdminPanel onToast={onToast} onUpdated={onRefreshHealth} />
          )}

          {tab === 'engines' && (
            <div className="space-y-4">
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold text-white">Izwi (Primary Voice Engine)</h3>
                  <p className="text-xs text-slate-400 mt-1">
                    URL: <span className="font-mono text-slate-300">{voiceHealth?.primary.configuredUrl || 'Not configured'}</span>
                  </p>
                  <p className="text-xs text-slate-400 mt-1">{voiceHealth?.primary.message}</p>
                </div>
                <button
                  onClick={onRefreshHealth}
                  className="px-3.5 py-2 border border-slate-700 hover:border-slate-500 text-xs text-white rounded-lg"
                >
                  Check Health
                </button>
              </div>
              {voiceHealth?.alternatives.map((alt) => (
                <div key={alt.provider} className="bg-[#111827] border border-slate-800 rounded-xl p-6">
                  <div className="flex items-center justify-between mb-1">
                    <h3 className="text-sm font-semibold text-white">{alt.name}</h3>
                    <span className="text-xs text-slate-400 font-mono">{alt.license} · {alt.status}</span>
                  </div>
                  <p className="text-xs text-slate-400">{alt.note}</p>
                </div>
              ))}
            </div>
          )}

          {tab === 'inquiries' && (
            <div className="space-y-3">
              {inquiries.length === 0 ? (
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
                  No contact inquiries submitted yet.
                </div>
              ) : (
                inquiries.map((inq) => (
                  <div key={inq.id} className="bg-[#111827] border border-slate-800 rounded-xl p-5">
                    <div className="flex items-center justify-between gap-4 mb-2">
                      <div className="flex items-center gap-2 text-sm font-semibold text-white">
                        <Mail className="w-4 h-4 text-[#3B82F6]" />
                        <span>{inq.name}</span>
                        {inq.company && <span className="text-xs text-slate-400 font-normal">· {inq.company}</span>}
                      </div>
                      <span className="text-xs text-slate-400 font-mono">{inq.email}</span>
                    </div>
                    <p className="text-sm text-slate-300 leading-relaxed">{inq.message}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      )}

      {showRegister && (
        <SuperAdminRegisterModal
          superAdminUser={superAdminUser}
          users={users}
          plans={plans}
          templates={templates}
          initialTemplate={registerInitialTpl}
          onClose={() => setShowRegister(false)}
          onRegistered={loadAll}
          onToast={onToast}
        />
      )}

      {managingTenant && (
        <SuperAdminBillingDrawer
          tenant={managingTenant}
          plans={plans}
          templates={templates}
          superAdminUid={superAdminUser.uid}
          onClose={() => setManagingTenant(null)}
          onUpdated={loadAll}
          onToast={onToast}
        />
      )}
    </div>
  );
}
