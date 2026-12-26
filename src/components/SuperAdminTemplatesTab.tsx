import React, { useState } from 'react';
import { Copy, Layers, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  AVAILABLE_TOOLS,
  INDUSTRY_OPTIONS,
  LANGUAGE_OPTIONS,
  VOICE_ACCENT_OPTIONS,
  VOICE_TONE_OPTIONS,
  formatMoney,
  type AgentPersonality,
  type CurrencyCode,
  type EngineProvider,
  type Industry,
  type KnowledgeCategory,
  type PlanId,
  type ResponseStyle,
  type ServiceTemplate,
  type VoiceAccent,
  type VoiceGender,
} from '../types/saas';
import { superAdminDeleteTemplate, superAdminSaveTemplate } from '../lib/dataService';

interface SuperAdminTemplatesTabProps {
  templates: ServiceTemplate[];
  onRefresh: () => Promise<void>;
  onUseTemplate: (tpl: ServiceTemplate) => void;
  onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const EMPTY_FORM: Omit<ServiceTemplate, 'id' | 'createdAt' | 'updatedAt'> & { id?: string } = {
  name: '',
  industry: 'restaurant',
  description: '',
  agentName: 'Front Desk Assistant',
  engineProvider: 'izwi',
  language: 'en-US',
  voiceGender: 'female',
  accent: 'pakistani',
  responseStyle: 'balanced',
  autoLanguageSwitch: true,
  personality: 'friendly',
  tone: 'warm',
  speakingSpeed: 1.0,
  greeting: 'Thank you for calling. I can help with our menu, takeaway orders, and table bookings.',
  fallbackResponse: 'I do not have that exact detail right now. Let me connect you with our manager.',
  escalationRule: 'Transfer immediately when caller asks for a human staff member or complaint resolution.',
  customInstructions: '',
  enabledTools: ['check_business_hours', 'search_menu', 'create_reservation', 'create_order', 'transfer_to_human'],
  knowledgeTitle: 'Starter Business FAQ & Menu Guide',
  knowledgeCategory: 'menu',
  knowledgeContent: '',
  defaultPlanId: 'starter',
  defaultCurrency: 'USD',
  defaultMonthlyPrice: 49,
  defaultMonthlyMinutes: 500,
  defaultMaxAgents: 2,
  defaultMaxNumbers: 1,
};

export function SuperAdminTemplatesTab({
  templates,
  onRefresh,
  onUseTemplate,
  onToast,
}: SuperAdminTemplatesTabProps) {
  const [editing, setEditing] = useState<(Omit<ServiceTemplate, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) | null>(null);
  const [saving, setSaving] = useState(false);

  function loadRestaurantPreset() {
    setEditing({
      ...EMPTY_FORM,
      name: 'Standard Restaurant Package',
      industry: 'restaurant',
      description: 'Reusable agent for dine-in reservations, takeaway orders, timings, and menu questions.',
      agentName: 'Restaurant Receptionist',
      knowledgeTitle: 'Restaurant Menu & Timings',
      knowledgeCategory: 'menu',
      knowledgeContent:
        'Opening Hours: Mon-Sun 12:00 PM - 11:30 PM.\nServices: Dine-in table reservations, takeaway orders, and local delivery.\nReplace this section with each restaurant menu and prices.',
    });
  }

  function loadClinicPreset() {
    setEditing({
      ...EMPTY_FORM,
      name: 'Standard Clinic Package',
      industry: 'clinic',
      description: 'Reusable appointment booking and clinic timings assistant.',
      agentName: 'Clinic Receptionist',
      greeting: 'Thank you for calling our clinic. I can share timings or help schedule an appointment.',
      enabledTools: ['check_business_hours', 'check_availability', 'schedule_appointment', 'cancel_appointment', 'transfer_to_human'],
      knowledgeTitle: 'Clinic Hours & Booking Policy',
      knowledgeCategory: 'faq',
      knowledgeContent:
        'Opening Hours: Mon-Sat 09:00 AM - 08:00 PM.\nEmergencies: Advise callers to visit the nearest emergency department immediately.',
    });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || !editing.name.trim() || !editing.agentName.trim()) {
      onToast('Template name and agent name are required.', 'error');
      return;
    }
    setSaving(true);
    try {
      await superAdminSaveTemplate(editing);
      onToast(editing.id ? 'Template updated.' : 'Template created.', 'success');
      setEditing(null);
      await onRefresh();
    } catch {
      onToast('Could not save template. Verify Super Admin permissions.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(tpl: ServiceTemplate) {
    try {
      await superAdminDeleteTemplate(tpl.id);
      onToast(`Deleted template "${tpl.name}".`, 'info');
      await onRefresh();
    } catch {
      onToast('Could not delete template.', 'error');
    }
  }

  function toggleTool(toolId: string) {
    if (!editing) return;
    const exists = editing.enabledTools.includes(toolId);
    const next = exists
      ? editing.enabledTools.filter((t) => t !== toolId)
      : [...editing.enabledTools, toolId];
    setEditing({ ...editing, enabledTools: next });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Reusable Service Templates</h2>
          <p className="text-xs text-slate-400 mt-1">
            Build once and provision identical AI agents, tools, knowledge docs, and default pricing across multiple businesses (e.g., 10 restaurants).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={loadRestaurantPreset}
            className="px-3 py-2 border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            Restaurant Preset
          </button>
          <button
            onClick={loadClinicPreset}
            className="px-3 py-2 border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            Clinic Preset
          </button>
          <button
            onClick={() => setEditing({ ...EMPTY_FORM })}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Template
          </button>
        </div>
      </div>

      {templates.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Layers className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-white">No templates saved yet</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Create a reusable template for an industry such as restaurants or clinics so you can register 10+ businesses with the same AI agent setup in one step.
          </p>
          <button
            onClick={loadRestaurantPreset}
            className="px-4 py-2 bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors"
          >
            Create Restaurant Template
          </button>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {templates.map((tpl) => (
            <div key={tpl.id} className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-white">{tpl.name}</h3>
                    <p className="text-xs text-slate-400 capitalize mt-0.5">
                      {tpl.industry.replace('_', ' ')} · {tpl.agentName} · {tpl.language}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-semibold font-mono tabular-nums text-white">
                      {formatMoney(tpl.defaultMonthlyPrice, tpl.defaultCurrency)}/mo
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-slate-400">
                      {tpl.defaultMonthlyMinutes} min · {tpl.defaultMaxAgents} agents
                    </p>
                  </div>
                </div>
                {tpl.description && <p className="text-xs text-slate-300 leading-relaxed">{tpl.description}</p>}
                <p className="text-xs text-slate-500">
                  Tools: {tpl.enabledTools.length} enabled
                  {tpl.knowledgeTitle ? ` · Starter KB: ${tpl.knowledgeTitle}` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
                <button
                  onClick={() => onUseTemplate(tpl)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Provision Businesses
                </button>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      setEditing({
                        id: tpl.id,
                        name: tpl.name,
                        industry: tpl.industry,
                        description: tpl.description || '',
                        agentName: tpl.agentName,
                        engineProvider: tpl.engineProvider,
                        language: tpl.language,
                        voiceGender: tpl.voiceGender || 'female',
                        accent: tpl.accent || 'pakistani',
                        responseStyle: tpl.responseStyle || 'balanced',
                        autoLanguageSwitch: Boolean(tpl.autoLanguageSwitch),
                        personality: tpl.personality,
                        tone: tpl.tone || 'warm',
                        speakingSpeed: tpl.speakingSpeed,
                        greeting: tpl.greeting,
                        fallbackResponse: tpl.fallbackResponse,
                        escalationRule: tpl.escalationRule || '',
                        customInstructions: tpl.customInstructions || '',
                        enabledTools: tpl.enabledTools,
                        knowledgeTitle: tpl.knowledgeTitle || '',
                        knowledgeCategory: tpl.knowledgeCategory || 'faq',
                        knowledgeContent: tpl.knowledgeContent || '',
                        defaultPlanId: tpl.defaultPlanId,
                        defaultCurrency: tpl.defaultCurrency,
                        defaultMonthlyPrice: tpl.defaultMonthlyPrice,
                        defaultMonthlyMinutes: tpl.defaultMonthlyMinutes,
                        defaultMaxAgents: tpl.defaultMaxAgents,
                        defaultMaxNumbers: tpl.defaultMaxNumbers,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-700 hover:border-slate-500 text-xs text-slate-300 hover:text-white rounded-lg"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit
                  </button>
                  <button
                    onClick={() => handleDelete(tpl)}
                    aria-label={`Delete ${tpl.name}`}
                    className="p-1.5 border border-slate-800 hover:border-red-500/40 text-slate-500 hover:text-red-400 rounded-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-white">
                {editing.id ? 'Edit Service Template' : 'Create Service Template'}
              </h3>
              <button type="button" onClick={() => setEditing(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 text-xs">
              <label className="text-slate-300">
                Template Name *
                <input
                  required
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  placeholder="Standard Restaurant Package"
                  className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="text-slate-300">
                Industry
                <select
                  value={editing.industry}
                  onChange={(e) => setEditing({ ...editing, industry: e.target.value as Industry })}
                  className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                >
                  {INDUSTRY_OPTIONS.map((i) => (
                    <option key={i.value} value={i.value}>{i.label}</option>
                  ))}
                </select>
              </label>
              <label className="sm:col-span-2 text-slate-300">
                Description
                <input
                  value={editing.description || ''}
                  onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                  placeholder="What this package includes for each customer"
                  className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                />
              </label>
            </div>

            <div className="border-t border-slate-800 pt-4 space-y-3">
              <h4 className="text-xs font-semibold text-slate-300">Default Pricing & Quotas</h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <label className="text-slate-400">
                  Base Plan Tier
                  <select
                    value={editing.defaultPlanId}
                    onChange={(e) => setEditing({ ...editing, defaultPlanId: e.target.value as PlanId })}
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
                    value={editing.defaultCurrency}
                    onChange={(e) => setEditing({ ...editing, defaultCurrency: e.target.value as CurrencyCode })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                  >
                    {['USD', 'PKR', 'EUR', 'GBP', 'AED', 'SAR'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="text-slate-400">
                  Default Price / mo
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={editing.defaultMonthlyPrice}
                    onChange={(e) => setEditing({ ...editing, defaultMonthlyPrice: Number(e.target.value) })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                  />
                </label>
                <label className="text-slate-400">
                  Monthly Minutes
                  <input
                    type="number"
                    min={0}
                    value={editing.defaultMonthlyMinutes}
                    onChange={(e) => setEditing({ ...editing, defaultMonthlyMinutes: Number(e.target.value) })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                  />
                </label>
                <label className="text-slate-400">
                  Max Agents
                  <input
                    type="number"
                    min={1}
                    value={editing.defaultMaxAgents}
                    onChange={(e) => setEditing({ ...editing, defaultMaxAgents: Number(e.target.value) })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                  />
                </label>
                <label className="text-slate-400">
                  Max Phone Lines
                  <input
                    type="number"
                    min={0}
                    value={editing.defaultMaxNumbers}
                    onChange={(e) => setEditing({ ...editing, defaultMaxNumbers: Number(e.target.value) })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white font-mono"
                  />
                </label>
              </div>
            </div>

            <div className="border-t border-slate-800 pt-4 space-y-3">
              <h4 className="text-xs font-semibold text-slate-300">Cloned AI Agent Blueprint</h4>
              <div className="grid sm:grid-cols-3 gap-3 text-xs">
                <label className="text-slate-400">
                  Agent Name *
                  <input
                    required
                    value={editing.agentName}
                    onChange={(e) => setEditing({ ...editing, agentName: e.target.value })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                  />
                </label>
                <label className="text-slate-400">
                  Engine Provider
                  <select
                    value={editing.engineProvider}
                    onChange={(e) => setEditing({ ...editing, engineProvider: e.target.value as EngineProvider })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                  >
                    <option value="izwi">izwi (Primary)</option>
                    <option value="hf_s2s">hf_s2s</option>
                    <option value="pipecat">pipecat</option>
                  </select>
                </label>
                <label className="text-slate-400">
                  Personality
                  <select
                    value={editing.personality}
                    onChange={(e) => setEditing({ ...editing, personality: e.target.value as AgentPersonality })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white capitalize"
                  >
                    {['friendly', 'professional', 'funny', 'helpful', 'formal', 'casual', 'custom'].map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid sm:grid-cols-3 gap-3 text-xs">
                <label className="text-slate-400">
                  Voice Gender
                  <select
                    value={editing.voiceGender || 'female'}
                    onChange={(e) => setEditing({ ...editing, voiceGender: e.target.value as VoiceGender })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                  >
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="neutral">Neutral</option>
                  </select>
                </label>
                <label className="text-slate-400">
                  Voice Tone
                  <select
                    value={editing.tone || 'warm'}
                    onChange={(e) => setEditing({ ...editing, tone: e.target.value })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white capitalize"
                  >
                    {VOICE_TONE_OPTIONS.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </label>
                <label className="text-slate-400">
                  Accent
                  <select
                    value={editing.accent || 'pakistani'}
                    onChange={(e) => setEditing({ ...editing, accent: e.target.value as VoiceAccent })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                  >
                    {VOICE_ACCENT_OPTIONS.map((acc) => (
                      <option key={acc.value} value={acc.value}>{acc.label}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid sm:grid-cols-3 gap-3 text-xs">
                <label className="text-slate-400">
                  Language
                  <select
                    value={editing.language}
                    onChange={(e) => setEditing({ ...editing, language: e.target.value })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                  >
                    {LANGUAGE_OPTIONS.map((l) => (
                      <option key={l.value} value={l.value}>{l.label}</option>
                    ))}
                  </select>
                </label>
                <label className="text-slate-400">
                  Response Style
                  <select
                    value={editing.responseStyle || 'balanced'}
                    onChange={(e) => setEditing({ ...editing, responseStyle: e.target.value as ResponseStyle })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                  >
                    <option value="short">Short</option>
                    <option value="balanced">Balanced</option>
                    <option value="detailed">Detailed</option>
                  </select>
                </label>
                <label className="text-slate-400">
                  Speed ({editing.speakingSpeed.toFixed(2)}x)
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={editing.speakingSpeed}
                    onChange={(e) => setEditing({ ...editing, speakingSpeed: Number(e.target.value) })}
                    className="mt-3 w-full accent-[#3B82F6]"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={Boolean(editing.autoLanguageSwitch)}
                  onChange={(e) => setEditing({ ...editing, autoLanguageSwitch: e.target.checked })}
                  className="accent-[#3B82F6]"
                />
                Auto-switch between English, Urdu, Roman Urdu, and Hindi during calls
              </label>
              <label className="block text-xs text-slate-400">
                Greeting
                <textarea
                  rows={2}
                  value={editing.greeting}
                  onChange={(e) => setEditing({ ...editing, greeting: e.target.value })}
                  className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-400">
                Custom Instructions
                <textarea
                  rows={3}
                  value={editing.customInstructions || ''}
                  onChange={(e) => setEditing({ ...editing, customInstructions: e.target.value })}
                  placeholder="Optional system guidance cloned to every business using this template"
                  className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                />
              </label>
              <div>
                <p className="text-xs text-slate-400 mb-2">Enabled Agent Tools</p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {AVAILABLE_TOOLS.map((tool) => (
                    <label key={tool.id} className="flex items-center gap-2 text-xs text-slate-300">
                      <input
                        type="checkbox"
                        checked={editing.enabledTools.includes(tool.id)}
                        onChange={() => toggleTool(tool.id)}
                        className="accent-[#3B82F6]"
                      />
                      <span>{tool.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="border-t border-slate-800 pt-4 space-y-3">
              <h4 className="text-xs font-semibold text-slate-300">Starter Knowledge Base Entry (Optional)</h4>
              <div className="grid sm:grid-cols-3 gap-3 text-xs">
                <label className="sm:col-span-2 text-slate-400">
                  Document Title
                  <input
                    value={editing.knowledgeTitle || ''}
                    onChange={(e) => setEditing({ ...editing, knowledgeTitle: e.target.value })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                  />
                </label>
                <label className="text-slate-400">
                  Category
                  <select
                    value={editing.knowledgeCategory || 'faq'}
                    onChange={(e) => setEditing({ ...editing, knowledgeCategory: e.target.value as KnowledgeCategory })}
                    className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
                  >
                    {['general', 'faq', 'menu', 'products', 'services', 'pricing', 'policies', 'hours', 'contact'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block text-xs text-slate-400">
                Content
                <textarea
                  rows={3}
                  value={editing.knowledgeContent || ''}
                  onChange={(e) => setEditing({ ...editing, knowledgeContent: e.target.value })}
                  placeholder="Default hours, policies, or starter menu structure cloned to each new workspace"
                  className="mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 border border-slate-700 hover:border-slate-500 text-xs text-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg"
              >
                {saving ? 'Saving...' : 'Save Template'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
