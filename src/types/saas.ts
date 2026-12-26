import { Timestamp } from 'firebase/firestore';

export type Industry =
  | 'restaurant'
  | 'hotel'
  | 'clinic'
  | 'hospital'
  | 'real_estate'
  | 'ecommerce'
  | 'salon'
  | 'support'
  | 'other';

export type PlanId = 'free' | 'starter' | 'professional' | 'enterprise';
export type CurrencyCode = 'USD' | 'PKR' | 'EUR' | 'GBP' | 'AED' | 'SAR';
export type BillingCycle = 'monthly' | 'quarterly' | 'annual';
export type SubscriptionStatus = 'active' | 'trial' | 'past_due' | 'paused' | 'cancelled';
export type PaymentMethod = 'bank_transfer' | 'cash' | 'card' | 'easypaisa' | 'jazzcash' | 'other';
export type TenantRole = 'owner' | 'admin' | 'staff';
export type EngineProvider = 'gemini' | 'openrouter' | 'izwi' | 'openai_realtime' | 'hf_s2s' | 'pipecat';
export type AgentPersonality = 'professional' | 'friendly' | 'funny' | 'casual' | 'formal' | 'helpful' | 'custom';
export type VoiceGender = 'female' | 'male' | 'neutral';
export type VoiceAccent = 'pakistani' | 'british' | 'american' | 'indian' | 'arabic' | 'neutral';
export type ResponseStyle = 'short' | 'balanced' | 'detailed';

export const VOICE_TONE_OPTIONS = ['warm', 'soft', 'cold', 'friendly', 'calm', 'energetic', 'authoritative'] as const;
export const VOICE_ACCENT_OPTIONS: Array<{ value: VoiceAccent; label: string }> = [
  { value: 'pakistani', label: 'Pakistani' },
  { value: 'british', label: 'British' },
  { value: 'american', label: 'American' },
  { value: 'indian', label: 'Indian' },
  { value: 'arabic', label: 'Arabic' },
  { value: 'neutral', label: 'Neutral' },
];
export const LANGUAGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'ur-PK', label: 'Urdu (اردو)' },
  { value: 'ur-Latn', label: 'Roman Urdu' },
  { value: 'hi-IN', label: 'Hindi (हिन्दी)' },
  { value: 'ar-SA', label: 'Arabic (العربية)' },
  { value: 'es-ES', label: 'Spanish' },
  { value: 'fr-FR', label: 'French' },
  { value: 'de-DE', label: 'German' },
];
export type KnowledgeCategory =
  | 'general'
  | 'faq'
  | 'menu'
  | 'products'
  | 'services'
  | 'pricing'
  | 'policies'
  | 'hours'
  | 'contact';

export type CallMode = 'izwi_realtime' | 'browser_preview' | 'simulated_call' | 'sip_inbound';
export type CallStatus = 'active' | 'completed' | 'missed' | 'transferred' | 'failed';
export type ActionType = 'reservation' | 'order' | 'appointment' | 'customer';
export type ActionStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  phone?: string;
  role: 'user' | 'super_admin';
  activeTenantId?: string;
  onboardingCompleted: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserTenantMembership {
  tenantId: string;
  businessName: string;
  industry: Industry;
  role: TenantRole;
  status: 'active' | 'suspended';
  createdAt?: Timestamp;
}

export interface Tenant {
  id: string;
  ownerId: string;
  businessName: string;
  industry: Industry;
  country: string;
  timezone: string;
  address?: string;
  contactEmail?: string;
  contactPhone?: string;
  businessHours?: string;
  recordingConsentEnabled: boolean;
  strictPrivacyMode?: boolean;
  planId: PlanId;
  status: 'active' | 'suspended';
  onboardingStep: number;
  onboardingCompleted: boolean;
  minutesUsed: number;
  callsCount?: number;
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
  templateId?: string;
  templateName?: string;
  pendingOwnerEmail?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ServiceTemplate {
  id: string;
  name: string;
  industry: Industry;
  description?: string;
  agentName: string;
  engineProvider: EngineProvider;
  language: string;
  voiceGender?: VoiceGender;
  accent?: VoiceAccent;
  responseStyle?: ResponseStyle;
  autoLanguageSwitch?: boolean;
  personality: AgentPersonality;
  tone?: string;
  speakingSpeed: number;
  greeting: string;
  fallbackResponse: string;
  escalationRule?: string;
  customInstructions?: string;
  enabledTools: string[];
  knowledgeTitle?: string;
  knowledgeCategory?: KnowledgeCategory;
  knowledgeContent?: string;
  defaultPlanId: PlanId;
  defaultCurrency: CurrencyCode;
  defaultMonthlyPrice: number;
  defaultMonthlyMinutes: number;
  defaultMaxAgents: number;
  defaultMaxNumbers: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SubscriptionPayment {
  id: string;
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
  createdAt?: Timestamp;
}

export function formatMoney(amount: number, currency: CurrencyCode = 'USD'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const symbols: Record<CurrencyCode, string> = {
    USD: '$',
    PKR: 'PKR ',
    EUR: '€',
    GBP: '£',
    AED: 'AED ',
    SAR: 'SAR ',
  };
  return `${symbols[currency] || '$'}${safe.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

export function getEffectiveTenantLimits(tenant: Tenant, plans: Plan[]) {
  const basePlan = (plans.length ? plans : DEFAULT_PLANS).find((p) => p.id === tenant.planId) || DEFAULT_PLANS[0];
  const currency: CurrencyCode = tenant.currency || 'USD';
  const monthlyPrice =
    typeof tenant.customMonthlyPrice === 'number' ? tenant.customMonthlyPrice : basePlan.monthlyPriceUsd;
  const monthlyMinutes =
    typeof tenant.customMonthlyMinutes === 'number' ? tenant.customMonthlyMinutes : basePlan.monthlyMinutes;
  const maxAgents =
    typeof tenant.customMaxAgents === 'number' ? tenant.customMaxAgents : basePlan.maxAgents;
  const maxNumbers =
    typeof tenant.customMaxNumbers === 'number' ? tenant.customMaxNumbers : basePlan.maxNumbers;
  const billingCycle: BillingCycle = tenant.billingCycle || 'monthly';
  const subscriptionStatus: SubscriptionStatus =
    tenant.subscriptionStatus || (tenant.status === 'suspended' ? 'paused' : 'active');
  return {
    basePlan,
    currency,
    monthlyPrice,
    monthlyMinutes,
    maxAgents,
    maxNumbers,
    billingCycle,
    subscriptionStatus,
    isCustomPrice: typeof tenant.customMonthlyPrice === 'number',
  };
}

export interface TenantMember {
  uid: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: TenantRole;
  status: 'active' | 'invited' | 'revoked';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Agent {
  id: string;
  tenantId: string;
  name: string;
  description?: string;
  status: 'active' | 'paused' | 'draft';
  engineProvider: EngineProvider;
  sttModel?: string;
  llmModel?: string;
  ttsModel?: string;
  voiceId?: string;
  voiceGender?: VoiceGender;
  accent?: VoiceAccent;
  responseStyle?: ResponseStyle;
  autoLanguageSwitch?: boolean;
  language: string;
  speakingSpeed: number;
  tone?: string;
  personality: AgentPersonality;
  customInstructions?: string;
  greeting: string;
  fallbackResponse: string;
  escalationRule?: string;
  maxTurnCount: number;
  enabledTools: string[];
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PhoneNumber {
  id: string;
  tenantId: string;
  number: string;
  label?: string;
  provider: 'simulator' | 'sip_trunk' | 'asterisk' | 'forwarding' | 'whatsapp';
  agentId?: string;
  status: 'active' | 'pending_carrier' | 'disabled';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface KnowledgeDoc {
  id: string;
  tenantId: string;
  title: string;
  category: KnowledgeCategory;
  content: string;
  agentId?: string;
  sourceLabel?: string;
  status: 'ready' | 'draft' | 'archived';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CallRecord {
  id: string;
  tenantId: string;
  agentId: string;
  agentName: string;
  phoneNumber?: string;
  callerNumber?: string;
  mode: CallMode;
  status: CallStatus;
  outcome?: string;
  durationSeconds: number;
  transcript: string;
  summary?: string;
  recordingRef?: string;
  consentRecorded: boolean;
  toolsExecuted: string[];
  aiProvider?: string;
  aiModel?: string;
  callSessionId?: string;
  errorMessage?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BusinessAction {
  id: string;
  tenantId: string;
  type: ActionType;
  customerName: string;
  customerContact?: string;
  summary: string;
  scheduledFor?: string;
  amount?: number;
  status: ActionStatus;
  sourceCallId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  actorUid: string;
  action: string;
  target?: string;
  details?: string;
  createdAt?: Timestamp;
}

export type WebhookEvent =
  | 'call.completed'
  | 'order.created'
  | 'reservation.created'
  | 'appointment.scheduled'
  | 'customer.created';

export const WEBHOOK_EVENTS: Array<{ value: WebhookEvent; label: string }> = [
  { value: 'call.completed', label: 'Call Completed' },
  { value: 'order.created', label: 'Order Created' },
  { value: 'reservation.created', label: 'Reservation Created' },
  { value: 'appointment.scheduled', label: 'Appointment Scheduled' },
  { value: 'customer.created', label: 'Customer Record' },
];

export interface WebhookEndpoint {
  id: string;
  tenantId: string;
  name: string;
  url: string;
  events: WebhookEvent[];
  enabled: boolean;
  lastTestStatus?: string;
  lastTestedAt?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Plan {
  id: PlanId;
  name: string;
  monthlyPriceUsd: number;
  maxAgents: number;
  maxNumbers: number;
  monthlyMinutes: number;
  maxTeamMembers: number;
  maxKnowledgeDocs: number;
  audience?: string;
}

export interface VoiceHealthResponse {
  primary: {
    provider: 'izwi';
    reachable: boolean;
    configuredUrl: string;
    apiKeySet: boolean;
    status: 'connected' | 'offline' | 'not_configured';
    modelsCount?: number;
    latencyMs?: number;
    message: string;
  };
  alternatives: Array<{
    provider: string;
    name: string;
    repo: string;
    license: string;
    status: string;
    note: string;
  }>;
  mediaStreamPath: string;
  realtimeWsPath: string;
}

export const INDUSTRY_OPTIONS: Array<{ value: Industry; label: string; sampleGreeting: string; sampleTools: string[] }> = [
  {
    value: 'restaurant',
    label: 'Restaurant & Hospitality',
    sampleGreeting: 'Thank you for calling. I can help you explore our menu, place a takeaway order, or reserve a table.',
    sampleTools: ['check_business_hours', 'search_menu', 'create_reservation', 'create_order', 'transfer_to_human'],
  },
  {
    value: 'hotel',
    label: 'Hotel & Resorts',
    sampleGreeting: 'Welcome to guest services. I can assist with room availability, check-in details, or concierge requests.',
    sampleTools: ['check_business_hours', 'check_availability', 'create_reservation', 'transfer_to_human'],
  },
  {
    value: 'clinic',
    label: 'Medical & Dental Clinic',
    sampleGreeting: 'Thank you for calling our clinic. I can answer general questions or schedule an appointment with our team.',
    sampleTools: ['check_business_hours', 'check_availability', 'schedule_appointment', 'cancel_appointment', 'transfer_to_human'],
  },
  {
    value: 'hospital',
    label: 'Hospital & Care Center',
    sampleGreeting: 'Thank you for calling. For emergencies please dial emergency services immediately. How can I direct your call?',
    sampleTools: ['check_business_hours', 'schedule_appointment', 'transfer_to_human'],
  },
  {
    value: 'real_estate',
    label: 'Real Estate Agency',
    sampleGreeting: 'Hello, thank you for calling our property desk. I can share listing details or book a viewing.',
    sampleTools: ['search_products', 'check_availability', 'schedule_appointment', 'create_customer_record', 'transfer_to_human'],
  },
  {
    value: 'ecommerce',
    label: 'E-Commerce & Retail',
    sampleGreeting: 'Thanks for calling customer support. I can help check products, store policies, or place an order inquiry.',
    sampleTools: ['search_products', 'create_order', 'create_customer_record', 'transfer_to_human'],
  },
  {
    value: 'salon',
    label: 'Salon & Spa',
    sampleGreeting: 'Thank you for calling. I can share service pricing and book your next appointment.',
    sampleTools: ['check_business_hours', 'check_availability', 'schedule_appointment', 'cancel_appointment', 'transfer_to_human'],
  },
  {
    value: 'support',
    label: 'Customer Support',
    sampleGreeting: 'Thank you for reaching support. How may I assist you today?',
    sampleTools: ['check_business_hours', 'create_customer_record', 'transfer_to_human'],
  },
  {
    value: 'other',
    label: 'Other Service Business',
    sampleGreeting: 'Hello, thank you for calling. How can I assist you today?',
    sampleTools: ['check_business_hours', 'create_customer_record', 'transfer_to_human'],
  },
];

export const AVAILABLE_TOOLS = [
  { id: 'check_business_hours', label: 'Check Business Hours', desc: 'Read operating schedule from tenant profile.' },
  { id: 'search_menu', label: 'Search Menu', desc: 'Retrieve dishes, ingredients, and prices from knowledge base.' },
  { id: 'search_products', label: 'Search Products & Listings', desc: 'Query catalog or property entries scoped to tenant.' },
  { id: 'check_availability', label: 'Check Availability', desc: 'Check booking slots before confirming appointments.' },
  { id: 'create_reservation', label: 'Create Reservation', desc: 'Save a table or room reservation record.' },
  { id: 'create_order', label: 'Create Order', desc: 'Capture a takeaway or retail order request.' },
  { id: 'schedule_appointment', label: 'Schedule Appointment', desc: 'Book a clinic, salon, or viewing appointment.' },
  { id: 'cancel_appointment', label: 'Cancel Appointment', desc: 'Mark an existing booking as cancelled.' },
  { id: 'create_customer_record', label: 'Create Customer Record', desc: 'Save caller contact details and notes.' },
  { id: 'transfer_to_human', label: 'Transfer to Human', desc: 'Escalate active call to a live staff member.' },
];

export const DEFAULT_PLANS: Plan[] = [
  {
    id: 'free',
    name: 'Free',
    audience: 'For evaluating self-hosted voice workflows',
    monthlyPriceUsd: 0,
    maxAgents: 1,
    maxNumbers: 1,
    monthlyMinutes: 60,
    maxTeamMembers: 2,
    maxKnowledgeDocs: 15,
  },
  {
    id: 'starter',
    name: 'Starter',
    audience: 'For single-location local businesses',
    monthlyPriceUsd: 29,
    maxAgents: 3,
    maxNumbers: 2,
    monthlyMinutes: 500,
    maxTeamMembers: 5,
    maxKnowledgeDocs: 75,
  },
  {
    id: 'professional',
    name: 'Professional',
    audience: 'For growing multi-agent operations',
    monthlyPriceUsd: 99,
    maxAgents: 12,
    maxNumbers: 8,
    monthlyMinutes: 2500,
    maxTeamMembers: 20,
    maxKnowledgeDocs: 300,
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    audience: 'For high-volume dedicated clusters',
    monthlyPriceUsd: 299,
    maxAgents: 100,
    maxNumbers: 50,
    monthlyMinutes: 15000,
    maxTeamMembers: 200,
    maxKnowledgeDocs: 2000,
  },
];
