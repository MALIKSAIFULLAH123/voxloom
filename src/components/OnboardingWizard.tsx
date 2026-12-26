import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Mic, Phone, Volume2 } from 'lucide-react';
import {
  INDUSTRY_OPTIONS,
  type AgentPersonality,
  type Industry,
  type Tenant,
  type UserProfile,
} from '../types/saas';
import {
  createAgent,
  createKnowledgeDoc,
  createPhoneNumber,
  createTenantWorkspace,
  updateTenant,
  updateUserProfile,
} from '../lib/dataService';

interface OnboardingWizardProps {
  user: UserProfile;
  existingTenant?: Tenant | null;
  onComplete: (tenant: Tenant) => void;
  onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const STEPS = [
  'Account',
  'Business Details',
  'Business Hours',
  'First Agent',
  'Voice & Language',
  'Knowledge Base',
  'Mic Check',
  'Phone Number',
  'Finish',
];

export function OnboardingWizard({ user, existingTenant, onComplete, onToast }: OnboardingWizardProps) {
  const [step, setStep] = useState(existingTenant ? Math.max(2, existingTenant.onboardingStep || 2) : 2);
  const [busy, setBusy] = useState(false);
  const [tenant, setTenant] = useState<Tenant | null>(existingTenant || null);

  // Step 2: Business
  const [businessName, setBusinessName] = useState(existingTenant?.businessName || '');
  const [industry, setIndustry] = useState<Industry>(existingTenant?.industry || 'restaurant');
  const [country, setCountry] = useState(existingTenant?.country || 'Pakistan');
  const [timezone, setTimezone] = useState(existingTenant?.timezone || 'Asia/Karachi');
  const [address, setAddress] = useState(existingTenant?.address || '');
  const [contactPhone, setContactPhone] = useState(existingTenant?.contactPhone || '');

  // Step 3: Hours
  const [businessHours, setBusinessHours] = useState(
    existingTenant?.businessHours || 'Mon-Sat 10:00-22:00, Sun 12:00-21:00'
  );

  // Step 4: Agent
  const industryMeta = INDUSTRY_OPTIONS.find((i) => i.value === industry) || INDUSTRY_OPTIONS[0];
  const [agentName, setAgentName] = useState('Front Desk Assistant');
  const [personality, setPersonality] = useState<AgentPersonality>('helpful');
  const [greeting, setGreeting] = useState(industryMeta.sampleGreeting);
  const [customInstructions, setCustomInstructions] = useState('');

  // Step 5: Voice
  const [language, setLanguage] = useState('en-US');
  const [speakingSpeed, setSpeakingSpeed] = useState(1.0);
  const [voiceNote] = useState('Default Izwi engine voice (auto-detected when connected)');

  // Step 6: Knowledge
  const [kbTitle, setKbTitle] = useState('Core Services & Overview');
  const [kbContent, setKbContent] = useState('');

  // Step 7: Mic test
  const [micTested, setMicTested] = useState(false);
  const [micError, setMicError] = useState('');

  // Step 8: Phone
  const [phoneNum, setPhoneNum] = useState('');
  const [createdAgentId, setCreatedAgentId] = useState<string>('');

  async function handleNext() {
    setBusy(true);
    try {
      if (step === 2) {
        if (!businessName.trim()) {
          onToast('Please enter your business name.', 'error');
          setBusy(false);
          return;
        }
        if (!tenant) {
          const created = await createTenantWorkspace({
            owner: { uid: user.uid, email: user.email, displayName: user.displayName },
            businessName,
            industry,
            country,
            timezone,
            address,
            contactPhone,
            businessHours,
            onboardingStep: 3,
            onboardingCompleted: false,
          });
          setTenant(created);
          setGreeting((INDUSTRY_OPTIONS.find((i) => i.value === industry) || INDUSTRY_OPTIONS[0]).sampleGreeting);
        } else {
          await updateTenant(tenant.id, { businessName, industry, country, timezone, address, contactPhone, onboardingStep: 3 });
          setTenant({ ...tenant, businessName, industry, country, timezone, address, contactPhone });
        }
      } else if (step === 3 && tenant) {
        await updateTenant(tenant.id, { businessHours, onboardingStep: 4 });
        setTenant({ ...tenant, businessHours });
      } else if (step === 4 && tenant) {
        if (!agentName.trim()) {
          onToast('Please give your AI agent a name.', 'error');
          setBusy(false);
          return;
        }
        await updateTenant(tenant.id, { onboardingStep: 5 });
      } else if (step === 5 && tenant) {
        if (!createdAgentId) {
          const agt = await createAgent(tenant.id, user.uid, {
            name: agentName,
            description: `${industryMeta.label} phone agent`,
            status: 'active',
            engineProvider: 'izwi',
            language,
            speakingSpeed,
            personality,
            tone: 'clear and polite',
            customInstructions,
            greeting,
            fallbackResponse: 'I do not have that exact detail right now. Would you like me to transfer you to a team member?',
            escalationRule: 'Transfer to a human staff member if the caller asks for a manager or reports an urgent issue.',
            maxTurnCount: 25,
            enabledTools: industryMeta.sampleTools,
          });
          setCreatedAgentId(agt.id);
        }
        await updateTenant(tenant.id, { onboardingStep: 6 });
      } else if (step === 6 && tenant) {
        if (kbTitle.trim() && kbContent.trim()) {
          await createKnowledgeDoc(tenant.id, user.uid, {
            title: kbTitle,
            category: 'general',
            content: kbContent,
            agentId: createdAgentId || '',
            sourceLabel: 'Onboarding',
            status: 'ready',
          });
        }
        await updateTenant(tenant.id, { onboardingStep: 7 });
      } else if (step === 8 && tenant) {
        if (phoneNum.trim().length >= 4) {
          await createPhoneNumber(tenant.id, user.uid, {
            number: phoneNum.trim(),
            label: 'Primary Line',
            provider: 'simulator',
            agentId: createdAgentId || '',
            status: 'pending_carrier',
          });
        }
        await updateTenant(tenant.id, { onboardingStep: 9 });
      } else if (step === 9 && tenant) {
        await updateTenant(tenant.id, { onboardingStep: 9, onboardingCompleted: true });
        await updateUserProfile(user.uid, { onboardingCompleted: true, activeTenantId: tenant.id });
        onToast('Workspace setup complete.', 'success');
        onComplete({ ...tenant, onboardingCompleted: true, onboardingStep: 9 });
        setBusy(false);
        return;
      }
      setStep((s) => Math.min(9, s + 1));
    } catch {
      onToast('Could not save this step. Please check permissions and retry.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function testMicrophone() {
    setMicError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setMicTested(true);
      onToast('Microphone access verified.', 'success');
    } catch {
      setMicError('Microphone permission was denied or unavailable. You can still test with typed messages inside the Voice Playground.');
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#F1F5F9] py-10 px-6">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div>
            <p className="text-xs text-slate-400 mb-1">
              Workspace Setup · Step {step} of 9
            </p>
            <h1 className="text-2xl font-bold text-white">{STEPS[step - 1]}</h1>
          </div>
          <span className="text-sm font-semibold text-white">Voxloom</span>
        </div>

        {/* Clean Progress Bar */}
        <div className="grid grid-cols-9 gap-1.5 mb-8">
          {STEPS.map((label, idx) => {
            const num = idx + 1;
            const active = num <= step;
            return (
              <div
                key={label}
                title={`${num}. ${label}`}
                className={`h-1.5 rounded-full transition-colors ${active ? 'bg-[#3B82F6]' : 'bg-slate-800'}`}
              />
            );
          })}
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 sm:p-8 space-y-5">
          {step === 2 && (
            <>
              <p className="text-sm text-slate-400">
                Create your isolated tenant workspace. Every agent, knowledge document, and call log will belong strictly to this business.
              </p>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1.5">Business name *</label>
                  <input
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="Saffron Kitchen / Crescent Clinic"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Industry</label>
                  <select
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value as Industry)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  >
                    {INDUSTRY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Country</label>
                  <input
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Time zone</label>
                  <input
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    placeholder="Asia/Karachi"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Contact phone</label>
                  <input
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="+92 300 0000000"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1.5">Business address</label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street, city, postal code"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <p className="text-sm text-slate-400">
                Define your operating schedule so agents answer availability questions accurately.
              </p>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Operating hours</label>
                <textarea
                  rows={4}
                  value={businessHours}
                  onChange={(e) => setBusinessHours(e.target.value)}
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                />
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <p className="text-sm text-slate-400">
                Configure the identity and opening greeting for your first AI phone agent.
              </p>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Agent name *</label>
                  <input
                    value={agentName}
                    onChange={(e) => setAgentName(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Personality</label>
                  <select
                    value={personality}
                    onChange={(e) => setPersonality(e.target.value as AgentPersonality)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  >
                    {['professional', 'friendly', 'casual', 'formal', 'helpful', 'custom'].map((p) => (
                      <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Welcome greeting</label>
                <textarea
                  rows={3}
                  value={greeting}
                  onChange={(e) => setGreeting(e.target.value)}
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Business-specific instructions</label>
                <textarea
                  rows={3}
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                  placeholder="Optional guidelines, e.g. always confirm guest count and phone number before booking."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                />
              </div>
            </>
          )}

          {step === 5 && (
            <>
              <div className="flex items-center gap-2 text-slate-200 text-sm">
                <Volume2 className="w-4 h-4 text-[#3B82F6]" />
                <span>Self-hosted voice engine: Izwi</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Exact TTS voice options populate dynamically from your running Izwi server (/v1/audio/voices). No placeholder voices are shown.
              </p>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Primary language</label>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  >
                    <option value="en-US">English (US)</option>
                    <option value="en-GB">English (UK)</option>
                    <option value="ur-PK">Urdu</option>
                    <option value="ar-SA">Arabic</option>
                    <option value="es-ES">Spanish</option>
                    <option value="fr-FR">French</option>
                    <option value="de-DE">German</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">
                    Speaking speed ({speakingSpeed.toFixed(1)}x)
                  </label>
                  <input
                    type="range"
                    min={0.7}
                    max={1.5}
                    step={0.1}
                    value={speakingSpeed}
                    onChange={(e) => setSpeakingSpeed(Number(e.target.value))}
                    className="w-full mt-2 accent-[#3B82F6]"
                  />
                </div>
              </div>
              <div className="border border-slate-800 bg-[#0B0F17] rounded-lg px-4 py-3 text-xs text-slate-400">
                Voice assignment: {voiceNote}
              </div>
            </>
          )}

          {step === 6 && (
            <>
              <p className="text-sm text-slate-400">
                Add a first knowledge base document so your agent can answer grounded questions immediately (you can skip and add more later).
              </p>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Document title</label>
                <input
                  value={kbTitle}
                  onChange={(e) => setKbTitle(e.target.value)}
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Content (services, menu, FAQs, pricing, policies)</label>
                <textarea
                  rows={5}
                  value={kbContent}
                  onChange={(e) => setKbContent(e.target.value)}
                  placeholder="Enter factual details your AI agent should quote to callers..."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                />
              </div>
            </>
          )}

          {step === 7 && (
            <div className="space-y-4">
              <p className="text-sm text-slate-400">
                Verify browser microphone access before opening the live Voice Testing Playground.
              </p>
              <button
                type="button"
                onClick={testMicrophone}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors"
              >
                <Mic className="w-4 h-4" />
                {micTested ? 'Microphone Ready' : 'Test Microphone Access'}
              </button>
              {micTested && (
                <p className="text-xs text-emerald-400 flex items-center gap-2">
                  <Check className="w-4 h-4" /> Microphone permission granted.
                </p>
              )}
              {micError && <p className="text-xs text-amber-300">{micError}</p>}
            </div>
          )}

          {step === 8 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm text-slate-200">
                <Phone className="w-4 h-4 text-[#3B82F6]" />
                <span>Optional Phone Number</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Enter a business number to reserve in simulator/pending-carrier state, or leave blank to skip. Real carrier calls require SIP trunking, Asterisk PBX, or carrier forwarding.
              </p>
              <input
                value={phoneNum}
                onChange={(e) => setPhoneNum(e.target.value)}
                placeholder="+1 555 019 2834 (optional)"
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white font-mono"
              />
            </div>
          )}

          {step === 9 && (
            <div className="space-y-3">
              <h2 className="text-lg font-semibold text-white">Ready to launch {tenant?.businessName}</h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Your isolated workspace, AI agent configuration, and security policies are saved in Firestore. Inside the dashboard you can test calls with the microphone, manage knowledge docs, simulate inbound carrier calls, and configure your Izwi engine.
              </p>
            </div>
          )}

          <div className="flex items-center justify-between pt-5 border-t border-slate-800">
            <button
              type="button"
              disabled={step <= 2 || busy}
              onClick={() => setStep((s) => Math.max(2, s - 1))}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm text-slate-300 hover:text-white disabled:opacity-30 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleNext}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-50"
            >
              {busy ? 'Saving...' : step === 9 ? 'Complete & Open Dashboard' : step === 8 && !phoneNum.trim() ? 'Skip & Continue' : 'Continue'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
