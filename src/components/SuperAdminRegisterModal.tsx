import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  INDUSTRY_OPTIONS,
  formatMoney,
  type BillingCycle,
  type CurrencyCode,
  type Industry,
  type Plan,
  type PlanId,
  type ServiceTemplate,
  type Tenant,
  type UserProfile,
} from '../types/saas';
import { superAdminRegisterTenant, todayIsoDate } from '../lib/dataService';

interface SuperAdminRegisterModalProps {
  superAdminUser: { uid: string; email: string; displayName: string };
  users: UserProfile[];
  plans: Plan[];
  templates: ServiceTemplate[];
  initialTemplate?: ServiceTemplate | null;
  onClose: () => void;
  onRegistered: () => Promise<void>;
  onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export function SuperAdminRegisterModal({
  superAdminUser,
  users,
  plans,
  templates,
  initialTemplate,
  onClose,
  onRegistered,
  onToast,
}: SuperAdminRegisterModalProps) {
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [templateId, setTemplateId] = useState(initialTemplate?.id || '');
  const [industry, setIndustry] = useState<Industry>(initialTemplate?.industry || 'restaurant');
  const [planId, setPlanId] = useState<PlanId>(initialTemplate?.defaultPlanId || 'starter');
  const [currency, setCurrency] = useState<CurrencyCode>(initialTemplate?.defaultCurrency || 'USD');
  const [price, setPrice] = useState<number>(initialTemplate?.defaultMonthlyPrice ?? 49);
  const [minutes, setMinutes] = useState<number>(initialTemplate?.defaultMonthlyMinutes ?? 500);
  const [maxAgents, setMaxAgents] = useState<number>(initialTemplate?.defaultMaxAgents ?? 2);
  const [maxNumbers, setMaxNumbers] = useState<number>(initialTemplate?.defaultMaxNumbers ?? 1);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [subStatus, setSubStatus] = useState<'active' | 'trial'>('active');
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [country, setCountry] = useState('Pakistan');
  const [timezone, setTimezone] = useState('Asia/Karachi');
  const [assignOwnerUid, setAssignOwnerUid] = useState('');
  const [billingNotes, setBillingNotes] = useState('');

  // Single fields
  const [businessName, setBusinessName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');

  // Bulk lines: Business Name | email | phone | customPrice
  const [bulkLines, setBulkLines] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState('');

  useEffect(() => {
    if (!templateId) return;
    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl) return;
    setIndustry(tpl.industry);
    setPlanId(tpl.defaultPlanId);
    setCurrency(tpl.defaultCurrency);
    setPrice(tpl.defaultMonthlyPrice);
    setMinutes(tpl.defaultMonthlyMinutes);
    setMaxAgents(tpl.defaultMaxAgents);
    setMaxNumbers(tpl.defaultMaxNumbers);
  }, [templateId, templates]);

  function handlePlanChange(nextPlanId: PlanId) {
    setPlanId(nextPlanId);
    if (!templateId) {
      const p = plans.find((x) => x.id === nextPlanId);
      if (p) {
        setPrice(p.monthlyPriceUsd);
        setMinutes(p.monthlyMinutes);
        setMaxAgents(p.maxAgents);
        setMaxNumbers(p.maxNumbers);
      }
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const selectedTemplate = templates.find((t) => t.id === templateId) || null;
    const assignedUser = assignOwnerUid ? users.find((u) => u.uid === assignOwnerUid) : undefined;
    const assignOwner = assignedUser
      ? { uid: assignedUser.uid, email: assignedUser.email, displayName: assignedUser.displayName }
      : undefined;

    if (mode === 'single') {
      if (!businessName.trim()) {
        onToast('Business name is required.', 'error');
        return;
      }
      setSubmitting(true);
      try {
        const created: Tenant = await superAdminRegisterTenant({
          superAdmin: superAdminUser,
          assignOwner,
          businessName: businessName.trim(),
          industry,
          country,
          timezone,
          contactEmail: contactEmail.trim() || undefined,
          pendingOwnerEmail: contactEmail.trim() || undefined,
          contactPhone: contactPhone.trim() || undefined,
          planId,
          currency,
          customMonthlyPrice: price,
          customMonthlyMinutes: minutes,
          customMaxAgents: maxAgents,
          customMaxNumbers: maxNumbers,
          billingCycle,
          subscriptionStatus: subStatus,
          billingStartDate: startDate,
          billingNotes,
          template: selectedTemplate,
        });
        onToast(`Registered ${created.businessName} (${formatMoney(price, currency)}/${billingCycle}).`, 'success');
        await onRegistered();
        onClose();
      } catch {
        onToast('Failed to register business workspace.', 'error');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Bulk registration mode (max 25 at a time)
    const rows = bulkLines
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 25);

    if (rows.length === 0) {
      onToast('Enter at least one business name per line.', 'error');
      return;
    }

    setSubmitting(true);
    let successCount = 0;
    for (let i = 0; i < rows.length; i += 1) {
      const parts = rows[i].split('|').map((s) => s.trim());
      const name = parts[0];
      if (!name) continue;
      const email = parts[1] || undefined;
      const phone = parts[2] || undefined;
      const parsedPrice = parts[3] !== undefined && parts[3] !== '' && !Number.isNaN(Number(parts[3]))
        ? Number(parts[3])
        : price;
      setProgress(`Provisioning ${i + 1} of ${rows.length}: ${name}...`);
      try {
        await superAdminRegisterTenant({
          superAdmin: superAdminUser,
          assignOwner,
          businessName: name,
          industry,
          country,
          timezone,
          contactEmail: email,
          pendingOwnerEmail: email,
          contactPhone: phone,
          planId,
          currency,
          customMonthlyPrice: parsedPrice,
          customMonthlyMinutes: minutes,
          customMaxAgents: maxAgents,
          customMaxNumbers: maxNumbers,
          billingCycle,
          subscriptionStatus: subStatus,
          billingStartDate: startDate,
          billingNotes,
          template: selectedTemplate,
        });
        successCount += 1;
      } catch {
        // continue remaining lines
      }
    }

    setSubmitting(false);
    setProgress('');
    if (successCount > 0) {
      onToast(`Registered ${successCount} of ${rows.length} customer workspaces.`, 'success');
      await onRegistered();
      onClose();
    } else {
      onToast('Could not register any workspaces. Check Super Admin permissions.', 'error');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-white">Register Customer Business</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Assign a reusable template, custom per-customer price, monthly minute quota, and billing cycle.
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode toggle */}
        <div className="flex gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'single' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Single Customer
          </button>
          <button
            type="button"
            onClick={() => setMode('bulk')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'bulk' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Bulk Register (Up to 25)
          </button>
        </div>

        {/* Template selector */}
        <div className="grid sm:grid-cols-2 gap-3 text-xs">
          <label className="text-slate-300">
            Service Template (Clones Agent & Starter KB)
            <select
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
            >
              <option value="">No template (blank workspace)</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({formatMoney(t.defaultMonthlyPrice, t.defaultCurrency)}/mo)
                </option>
              ))}
            </select>
          </label>
          <label className="text-slate-300">
            Industry
            <select
              value={industry}
              onChange={(e) => setIndustry(e.target.value as Industry)}
              className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
            >
              {INDUSTRY_OPTIONS.map((i) => (
                <option key={i.value} value={i.value}>{i.label}</option>
              ))}
            </select>
          </label>
        </div>

        {mode === 'single' ? (
          <div className="grid sm:grid-cols-3 gap-3 text-xs">
            <label className="sm:col-span-3 text-slate-300">
              Business Name *
              <input
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="Spice Garden Restaurant"
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              />
            </label>
            <label className="sm:col-span-2 text-slate-400">
              Customer Email
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="owner@restaurant.com"
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              />
            </label>
            <label className="text-slate-400">
              Contact Phone
              <input
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+92 300 0000000"
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white font-mono"
              />
            </label>
          </div>
        ) : (
          <label className="block text-xs text-slate-300">
            One Business Per Line (`Name | email | phone | customPrice` — email/phone/price optional)
            <textarea
              rows={6}
              required
              value={bulkLines}
              onChange={(e) => setBulkLines(e.target.value)}
              placeholder={`Spice Garden | spice@example.com | +923001112233 | 49\nKarahi House | karahi@example.com | +923004445566 | 39\nBBQ Tonight`}
              className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono leading-relaxed"
            />
          </label>
        )}

        {/* Custom Pricing & Limits */}
        <div className="border-t border-slate-800 pt-4 space-y-3">
          <h3 className="text-xs font-semibold text-slate-300">Per-Customer Pricing & Subscription</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <label className="text-slate-400">
              Plan Tier Label
              <select
                value={planId}
                onChange={(e) => handlePlanChange(e.target.value as PlanId)}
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
                value={price}
                onChange={(e) => setPrice(Number(e.target.value))}
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
              />
            </label>
            <label className="text-slate-400">
              Monthly Minutes Cap
              <input
                type="number"
                min={0}
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value))}
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
              />
            </label>
            <label className="text-slate-400">
              Max Agents
              <input
                type="number"
                min={1}
                value={maxAgents}
                onChange={(e) => setMaxAgents(Number(e.target.value))}
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
              />
            </label>
            <label className="text-slate-400">
              Max Phone Lines
              <input
                type="number"
                min={0}
                value={maxNumbers}
                onChange={(e) => setMaxNumbers(Number(e.target.value))}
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
              Initial Status
              <select
                value={subStatus}
                onChange={(e) => setSubStatus(e.target.value as 'active' | 'trial')}
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
              >
                <option value="active">Active</option>
                <option value="trial">Trial</option>
              </select>
            </label>
            <label className="text-slate-400">
              Start Date
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
              />
            </label>
          </div>

          <div className="grid sm:grid-cols-3 gap-3 text-xs">
            <label className="text-slate-400">
              Assign Existing User (Optional)
              <select
                value={assignOwnerUid}
                onChange={(e) => setAssignOwnerUid(e.target.value)}
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
              >
                <option value="">Managed by Super Admin</option>
                {users.map((u) => (
                  <option key={u.uid} value={u.uid}>{u.displayName} ({u.email})</option>
                ))}
              </select>
            </label>
            <label className="text-slate-400">
              Country
              <input
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
              />
            </label>
            <label className="text-slate-400">
              Timezone
              <input
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
              />
            </label>
          </div>

          <label className="block text-xs text-slate-400">
            Internal Deal / Billing Notes
            <input
              value={billingNotes}
              onChange={(e) => setBillingNotes(e.target.value)}
              placeholder="e.g., Discounted rate for 10-branch group, bank transfer due on 1st"
              className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
            />
          </label>
        </div>

        {progress && <p className="text-xs text-[#3B82F6] font-mono">{progress}</p>}

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-slate-700 hover:border-slate-500 text-xs text-slate-300 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg"
          >
            {submitting
              ? 'Provisioning...'
              : mode === 'single'
                ? 'Register Customer'
                : 'Register All Businesses'}
          </button>
        </div>
      </form>
    </div>
  );
}
