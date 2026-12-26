import React, { useState } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  Database,
  Mic,
  PhoneIncoming,
  Shield,
  Volume2,
} from 'lucide-react';
import { DEFAULT_PLANS, INDUSTRY_OPTIONS, type Plan } from '../types/saas';
import { submitContactInquiry } from '../lib/dataService';

const HERO_IMG = '/src/assets/images/hero_voice_studio_1798182517747.jpg';
const ENGINE_IMG = '/src/assets/images/voice_engine_server_1798182515277.jpg';
const DESK_IMG = '/src/assets/images/telephony_workspace_1798182517874.jpg';

interface LandingPageProps {
  plans: Plan[];
  onOpenAuth: (mode: 'login' | 'register') => void;
  onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  isAuthenticated: boolean;
  onEnterWorkspace: () => void;
}

export function LandingPage({
  plans,
  onOpenAuth,
  onToast,
  isAuthenticated,
  onEnterWorkspace,
}: LandingPageProps) {
  const displayPlans = plans.length >= 4 ? plans : DEFAULT_PLANS;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  async function handleContactSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !email.includes('@') || message.trim().length < 5) {
      onToast('Please enter your name, a valid email address, and a brief message.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await submitContactInquiry({ name, email, company, message });
      setSubmitted(true);
      setName('');
      setEmail('');
      setCompany('');
      setMessage('');
      onToast('Inquiry received. Our team will follow up via email.', 'success');
    } catch {
      onToast('Unable to save inquiry right now. Please try again shortly.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#F1F5F9]">
      {/* Strictly 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-[#0B0F17]/95 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Voxloom
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-400">
            <a href="#features" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Features
            </a>
            <a href="#industries" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Industries
            </a>
            <a href="#architecture" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Architecture
            </a>
            <a href="#pricing" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Pricing
            </a>
            <a href="#contact" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Contact
            </a>
          </nav>

          <button
            onClick={() => (isAuthenticated ? onEnterWorkspace() : onOpenAuth('login'))}
            className="px-4 py-2 text-sm font-medium bg-[#3B82F6] hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isAuthenticated ? 'Open Workspace' : 'Sign In'}
          </button>
        </div>
      </header>

      {/* Hero Section */}
      <section id="top" className="max-w-7xl mx-auto px-6 pt-16 pb-20 lg:pt-24 lg:pb-24">
        <div className="grid lg:grid-cols-12 gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-sm text-slate-400 mb-5">
              Self-hosted voice AI · Multi-tenant workspaces · Open-weight ready
            </p>
            <h1
              className="font-bold text-white tracking-tight leading-[1.08] mb-6"
              style={{ fontSize: 'clamp(2.25rem, 4.2vw, 3.6rem)', textWrap: 'balance' }}
            >
              Run isolated AI phone agents on your own voice engine
            </h1>
            <p className="text-base text-slate-300 leading-relaxed max-w-xl mb-8">
              Voxloom pairs a multi-tenant operations dashboard with self-hosted Izwi speech-to-text,
              language modeling, and text-to-speech. Each business manages its own agents, knowledge
              base, phone routing, staff roles, and call logs without per-minute vendor lock-in.
            </p>

            <div className="flex flex-wrap items-center gap-4">
              <button
                onClick={() => (isAuthenticated ? onEnterWorkspace() : onOpenAuth('register'))}
                className="inline-flex items-center gap-2 px-6 py-3 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
              >
                {isAuthenticated ? 'Launch Dashboard' : 'Create Business Workspace'}
                <ArrowRight className="w-4 h-4" />
              </button>
              <a
                href="#architecture"
                className="inline-flex items-center gap-2 px-5 py-3 border border-slate-700 hover:border-slate-500 text-slate-200 text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
              >
                Review Voice Stack
              </a>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-full min-h-[320px] lg:min-h-[420px] rounded-xl overflow-hidden border border-slate-800 bg-gradient-to-br from-[#111827] to-[#0F172A]">
              <img
                src={HERO_IMG}
                alt="Minimalist dark acoustic studio configured for AI voice engineering"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0B0F17]/80 via-transparent to-transparent" />
              <div className="absolute bottom-5 left-5 right-5 flex items-end justify-between gap-4">
                <div className="text-sm text-slate-200">
                  <p className="font-semibold text-white">Primary Runtime: Izwi</p>
                  <p className="text-xs text-slate-300 mt-0.5">
                    Apache-2.0 · OpenAI-compatible /v1/realtime & media streams
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Full-width 4-column Architectural Proof Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-800/80 border border-slate-800 rounded-xl overflow-hidden mt-14">
          {[
            { label: 'Primary Voice Engine', value: 'Izwi', sub: 'Self-hosted Rust runtime' },
            { label: 'Tenant Isolation', value: 'Strict RBAC', sub: 'Firestore rules enforced' },
            { label: 'Supported Verticals', value: '9+ Templates', sub: 'Universal business schema' },
            { label: 'Vendor API Lock-in', value: 'Zero', sub: 'No required paid AI APIs' },
          ].map((item) => (
            <div key={item.label} className="bg-[#111827] p-6">
              <p className="text-xs text-slate-400 mb-2">{item.label}</p>
              <p className="text-xl font-semibold text-white tabular-nums">{item.value}</p>
              <p className="text-xs text-slate-500 mt-1">{item.sub}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Core Capabilities */}
      <section id="features" className="border-t border-slate-800/80 py-20">
        <div className="max-w-7xl mx-auto px-6">
          <div className="max-w-2xl mb-14">
            <h2 className="text-3xl font-bold text-white tracking-tight mb-4">
              End-to-end infrastructure for real business calls
            </h2>
            <p className="text-slate-400 text-base leading-relaxed">
              Every capability from onboarding and knowledge grounding to role-scoped call monitoring
              is engineered for multi-tenant operation.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {[
              {
                num: '01',
                icon: Mic,
                title: 'Provider-independent voice adapter',
                desc: 'Connect self-hosted Izwi over REST and WebSockets. Swap or benchmark Hugging Face Speech-to-Speech or Pipecat behind the same agent interface.',
              },
              {
                num: '02',
                icon: Database,
                title: 'Tenant-scoped knowledge retrieval',
                desc: 'Store menus, pricing, policies, FAQs, and hours per business. Retrieval strictly filters by tenant ID and assigned agent so data never crosses workspaces.',
              },
              {
                num: '03',
                icon: Shield,
                title: 'Role-based security & audit trail',
                desc: 'Separate Super Admin, Business Owner/Admin, and Staff permissions. Database rules validate membership, input bounds, and immutable audit logs.',
              },
              {
                num: '04',
                icon: Volume2,
                title: 'Verified voice customization',
                desc: 'Only voice models reported by your connected TTS engine appear for selection. Configure speed, tone, greeting, fallback, and human escalation rules.',
              },
              {
                num: '05',
                icon: PhoneIncoming,
                title: 'Telephony & PBX abstraction',
                desc: 'Start immediately with the incoming call simulator, then connect Asterisk ARI, SIP trunk carriers, or carrier call forwarding as credentials are ready.',
              },
              {
                num: '06',
                icon: Building2,
                title: 'Validated business actions',
                desc: 'Agents route reservations, takeaway orders, appointments, and customer records through strict Zod schemas rather than unrestricted database queries.',
              },
            ].map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.num}
                  className="bg-[#111827] border border-slate-800 rounded-xl p-6 flex flex-col"
                >
                  <div className="flex items-center justify-between mb-5">
                    <span className="font-mono text-xs text-slate-500 tabular-nums">{feat.num}.</span>
                    <Icon className="w-4 h-4 text-[#3B82F6]" />
                  </div>
                  <h3 className="text-base font-semibold text-white mb-2">{feat.title}</h3>
                  <p className="text-sm text-slate-400 leading-relaxed">{feat.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Architecture Split Showcase (Asymmetric Bento) */}
      <section id="architecture" className="border-t border-slate-800/80 py-20">
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="h-64 sm:h-72 overflow-hidden bg-slate-900">
                <img
                  src={ENGINE_IMG}
                  alt="Self-hosted matte black edge voice server chassis"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-8 flex-1 flex flex-col justify-between">
                <div>
                  <p className="text-xs text-slate-400 mb-2">
                    Open-source stack · Separate voice container
                  </p>
                  <h3 className="text-2xl font-bold text-white mb-3">
                    Deploy the web platform separately from GPU voice inference
                  </h3>
                  <p className="text-sm text-slate-400 leading-relaxed mb-6">
                    Host the React and Node.js control plane on cloud starter infrastructure while
                    running Izwi in Docker Compose (CPU or NVIDIA CUDA) on a dedicated host.
                    Optional integrations with Hugging Face Speech-to-Speech and Pipecat remain
                    cleanly decoupled.
                  </p>
                </div>
                <div className="grid sm:grid-cols-3 gap-4 border-t border-slate-800 pt-5 text-xs">
                  <div>
                    <p className="text-slate-200 font-medium">izwi-ai/izwi</p>
                    <p className="text-slate-500 mt-0.5">Primary · Apache-2.0</p>
                  </div>
                  <div>
                    <p className="text-slate-200 font-medium">huggingface/speech-to-speech</p>
                    <p className="text-slate-500 mt-0.5">Benchmark · Apache-2.0</p>
                  </div>
                  <div>
                    <p className="text-slate-200 font-medium">pipecat-ai/pipecat</p>
                    <p className="text-slate-500 mt-0.5">Orchestrator · BSD-2-Clause</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="h-64 sm:h-72 overflow-hidden bg-slate-900">
                <img
                  src={DESK_IMG}
                  alt="Calm modern telephony operations desk with headset"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-8 flex-1 flex flex-col justify-between">
                <div>
                  <p className="text-xs text-slate-400 mb-2">
                    Telephony reality · No false promises
                  </p>
                  <h3 className="text-xl font-bold text-white mb-3">
                    Clear path from browser mic test to live phone calls
                  </h3>
                  <p className="text-sm text-slate-400 leading-relaxed mb-5">
                    Test agents safely with the microphone playground and simulated inbound calls
                    first. Real SIM, landline, or WhatsApp lines require SIP trunking, Asterisk PBX,
                    or carrier-supported forwarding credentials.
                  </p>
                </div>
                <div className="border-t border-slate-800 pt-4 text-xs text-slate-400 font-mono">
                  PSTN / SIP → Asterisk / Gateway → /v1/realtime/media-stream → Agent
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Industries */}
      <section id="industries" className="border-t border-slate-800/80 py-20">
        <div className="max-w-7xl mx-auto px-6">
          <div className="max-w-2xl mb-12">
            <h2 className="text-3xl font-bold text-white tracking-tight mb-4">
              Universal schema for any service business
            </h2>
            <p className="text-slate-400 text-base">
              Pick a starting workflow during onboarding and customize instructions, knowledge docs,
              and tools for your exact operations.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {INDUSTRY_OPTIONS.map((ind) => (
              <div
                key={ind.value}
                className="border border-slate-800 bg-[#111827]/70 rounded-xl p-5"
              >
                <h3 className="text-sm font-semibold text-white mb-2">{ind.label}</h3>
                <p className="text-xs text-slate-400 leading-relaxed mb-3">{ind.sampleGreeting}</p>
                <p className="text-xs text-slate-500 font-mono">
                  {ind.sampleTools.slice(0, 3).join(' · ')}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing Matrix */}
      <section id="pricing" className="border-t border-slate-800/80 py-20">
        <div className="max-w-7xl mx-auto px-6">
          <div className="max-w-2xl mb-12">
            <h2 className="text-3xl font-bold text-white tracking-tight mb-4">
              Transparent workspace limits
            </h2>
            <p className="text-slate-400 text-base">
              Payment processing uses a provider-independent adapter and remains disabled until live
              gateway credentials are configured. Hosting and phone carrier charges remain separate.
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-5">
            {displayPlans.map((plan) => (
              <div
                key={plan.id}
                className={`border rounded-xl p-6 flex flex-col justify-between bg-[#111827] ${
                  plan.id === 'professional' ? 'border-[#3B82F6]/60' : 'border-slate-800'
                }`}
              >
                <div>
                  <h3 className="text-lg font-semibold text-white">{plan.name}</h3>
                  <p className="text-xs text-slate-400 mt-1 min-h-[32px]">
                    {plan.audience || 'Structured workspace tier'}
                  </p>
                  <div className="my-6 flex items-baseline gap-1">
                    <span className="text-3xl font-bold text-white font-mono tabular-nums">
                      ${plan.monthlyPriceUsd}
                    </span>
                    <span className="text-xs text-slate-500">/month</span>
                  </div>
                  <ul className="space-y-3 text-sm text-slate-300 border-t border-slate-800 pt-5 mb-6">
                    <li className="flex items-center gap-2.5">
                      <Check className="w-4 h-4 text-[#3B82F6] shrink-0" />
                      <span className="tabular-nums">{plan.maxAgents} AI agents</span>
                    </li>
                    <li className="flex items-center gap-2.5">
                      <Check className="w-4 h-4 text-[#3B82F6] shrink-0" />
                      <span className="tabular-nums">{plan.maxNumbers} phone numbers</span>
                    </li>
                    <li className="flex items-center gap-2.5">
                      <Check className="w-4 h-4 text-[#3B82F6] shrink-0" />
                      <span className="tabular-nums">{plan.monthlyMinutes.toLocaleString()} AI min/mo</span>
                    </li>
                    <li className="flex items-center gap-2.5">
                      <Check className="w-4 h-4 text-[#3B82F6] shrink-0" />
                      <span className="tabular-nums">{plan.maxTeamMembers} team members</span>
                    </li>
                    <li className="flex items-center gap-2.5">
                      <Check className="w-4 h-4 text-[#3B82F6] shrink-0" />
                      <span className="tabular-nums">{plan.maxKnowledgeDocs} knowledge entries</span>
                    </li>
                  </ul>
                </div>
                <button
                  onClick={() => (isAuthenticated ? onEnterWorkspace() : onOpenAuth('register'))}
                  className={`w-full py-2.5 px-4 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    plan.id === 'professional'
                      ? 'bg-[#3B82F6] hover:bg-blue-500 text-white'
                      : 'border border-slate-700 hover:border-slate-500 text-slate-200'
                  }`}
                >
                  {plan.monthlyPriceUsd === 0 ? 'Start Free' : `Select ${plan.name}`}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Contact Form */}
      <section id="contact" className="border-t border-slate-800/80 py-20">
        <div className="max-w-7xl mx-auto px-6 grid lg:grid-cols-12 gap-12">
          <div className="lg:col-span-5">
            <h2 className="text-3xl font-bold text-white tracking-tight mb-4">
              Deploy for your organization
            </h2>
            <p className="text-sm text-slate-400 leading-relaxed mb-6">
              Need guidance setting up dedicated Izwi GPU nodes, Asterisk SIP trunks, or multi-branch
              role permissions? Send a message and it is stored securely for our platform team.
            </p>
            <div className="text-xs text-slate-500 space-y-2 border-t border-slate-800 pt-5">
              <p>Documentation included in repository: ARCHITECTURE, DATABASE_SCHEMA, API_DOCUMENTATION, VOICE_ENGINE_INTEGRATION, TELEPHONY_SETUP, DEPLOYMENT, SECURITY.</p>
            </div>
          </div>

          <div className="lg:col-span-7">
            <form
              onSubmit={handleContactSubmit}
              className="bg-[#111827] border border-slate-800 rounded-xl p-6 sm:p-8 space-y-4"
            >
              {submitted && (
                <div className="text-sm text-emerald-300 border border-emerald-800/60 bg-emerald-950/30 rounded-lg px-4 py-3">
                  Your message has been submitted. Thank you for reaching out.
                </div>
              )}
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Full name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ayesha Khan"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Work email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Business name (optional)</label>
                <input
                  type="text"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="Crescent Dental Clinic"
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Message</label>
                <textarea
                  required
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Tell us about your call volume, language needs, and telephony setup..."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="px-6 py-2.5 bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
              >
                {submitting ? 'Sending...' : 'Send Inquiry'}
              </button>
            </form>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-800/80 py-10">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex items-center gap-4">
            <span className="font-semibold text-slate-300">Voxloom</span>
            <span>Multi-Tenant AI Voice Agent Platform</span>
          </div>
          <div className="flex items-center gap-6">
            <a href="#features" className="hover:text-slate-300 transition-colors">Features</a>
            <a href="#architecture" className="hover:text-slate-300 transition-colors">Architecture</a>
            <a href="#pricing" className="hover:text-slate-300 transition-colors">Pricing</a>
            <a href="#contact" className="hover:text-slate-300 transition-colors">Contact</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
