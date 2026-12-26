import type { Agent, KnowledgeDoc, Tenant } from '../types/saas';

const STOP_WORDS = new Set([
  'the', 'is', 'are', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'for', 'on', 'with',
  'at', 'by', 'from', 'as', 'be', 'do', 'does', 'can', 'you', 'your', 'i', 'me', 'my',
  'we', 'our', 'it', 'that', 'this', 'what', 'when', 'where', 'how', 'please', 'hi', 'hello',
  'کی', 'کے', 'کا', 'میں', 'ہے', 'ہیں', 'ہو', 'اور', 'یا', 'کو', 'سے', 'پر', 'یہ', 'وہ', 'کیا',
  'का', 'की', 'के', 'में', 'है', 'हैं', 'और', 'या', 'को', 'से', 'पर', 'यह', 'वह', 'क्या',
]);

/**
 * Normalizes Urdu, Arabic, Hindi, and Latin punctuation and preserves all Unicode letters/numbers.
 * Fixes the legacy ASCII-only regex bug that stripped Urdu and Hindi script queries.
 */
export function normalizeUnicodeText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    // Normalize common Arabic/Urdu glyph variants for reliable matching
    .replace(/[\u064A\u0649\u06CC]/g, 'ی')
    .replace(/[\u0643\u06A9]/g, 'ک')
    .replace(/[\u06C1\u06C3\u06D5\u0629]/g, 'ہ')
    // Strip diacritics (Arabic/Urdu tashkeel & combining marks used optionally)
    .replace(/[\u064B-\u065F\u0670]/g, '')
    // Replace Urdu/Arabic/Devanagari/ASCII punctuation with spaces while keeping Unicode letters & digits
    .replace(/[\u060C\u061B\u061F\u06D4\u0964\u0965]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(text: string): string[] {
  const normalized = normalizeUnicodeText(text);
  if (!normalized) return [];
  return normalized
    .split(' ')
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

export interface RetrievalHit {
  doc: KnowledgeDoc;
  score: number;
}

export function retrieveTenantKnowledge(
  queryText: string,
  docs: KnowledgeDoc[],
  agentId?: string,
  topK = 3
): RetrievalHit[] {
  const queryTokens = tokenize(queryText);
  if (queryTokens.length === 0) return [];

  const eligible = docs.filter(
    (d) => d.status === 'ready' && (!d.agentId || !agentId || d.agentId === agentId)
  );

  // Also check cross-script aliases so Roman Urdu, Urdu script, and English map to common business terms
  const expandedTokens = new Set(queryTokens);
  const aliasGroups: string[][] = [
    ['hours', 'hour', 'timing', 'timings', 'open', 'close', 'waqt', 'khula', 'band', 'وقت', 'کھلا', 'بند', 'समय', 'खुला'],
    ['menu', 'food', 'dish', 'dishes', 'khana', 'biryani', 'karahi', 'مینو', 'کھانا', 'खाना', 'मेनू'],
    ['price', 'prices', 'rate', 'rates', 'cost', 'qeemat', 'kimat', 'kitna', 'kitne', 'قیمت', 'ریٹ', 'कीमत', 'दाम'],
    ['car', 'cars', 'vehicle', 'vehicles', 'gaari', 'gaariyan', 'gari', 'گاڑی', 'گاڑیاں', 'गाड़ी', 'गाड़ियां'],
    ['available', 'availability', 'slot', 'slots', 'dastiyab', 'milega', 'milegi', 'khali', 'دستیاب', 'خالی', 'उपलब्ध'],
    ['appointment', 'book', 'booking', 'schedule', 'doctor', 'checkup', 'اپائنٹمنٹ', 'ڈاکٹر', 'अपॉइंटमेंट', 'डॉक्टर'],
    ['order', 'buy', 'delivery', 'deliver', 'mangwana', 'آرڈر', 'منگوانا', 'ऑर्डर'],
    ['cancel', 'mansookh', 'کینسل', 'منسوخ', 'रद्द'],
    ['product', 'products', 'item', 'items', 'catalog', 'property', 'listing', 'listings', 'پراڈکٹ', 'پراپرٹی', 'उत्पाद'],
    ['reserve', 'reservation', 'table', 'room', 'ٹیبل', 'کمرہ', 'بکنگ', 'रिजर्वेशन'],
  ];

  for (const group of aliasGroups) {
    if (group.some((term) => expandedTokens.has(normalizeUnicodeText(term)))) {
      for (const term of group) {
        const norm = normalizeUnicodeText(term);
        if (norm) expandedTokens.add(norm);
      }
    }
  }

  const scored: RetrievalHit[] = eligible
    .map((doc) => {
      const titleTokens = tokenize(doc.title);
      const bodyTokens = tokenize(doc.content);
      const catTokens = tokenize(doc.category);
      let score = 0;

      for (const qt of expandedTokens) {
        const exactWeight = queryTokens.includes(qt) ? 1.0 : 0.6;
        if (titleTokens.includes(qt)) score += 3 * exactWeight;
        if (catTokens.includes(qt)) score += 2 * exactWeight;
        const hits = bodyTokens.filter((bt) => bt === qt || (qt.length >= 3 && bt.startsWith(qt))).length;
        score += Math.min(hits, 4) * exactWeight;
      }

      return { doc, score: Number(score.toFixed(2)) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return scored;
}

export function detectLanguageScript(text: string): 'urdu' | 'hindi' | 'roman_urdu' | 'english' {
  if (/[\u0600-\u06FF]/.test(text)) return 'urdu';
  if (/[\u0900-\u097F]/.test(text)) return 'hindi';
  if (looksLikeRomanUrdu(text)) return 'roman_urdu';
  return 'english';
}

function looksLikeRomanUrdu(text: string): boolean {
  const lower = text.toLowerCase();
  return /\b(aap|ap|kya|kia|hai|he|hain|hen|khula|band|waqt|kitna|kitne|qeemat|kimat|khana|mangwana|karna|karo|chahiye|chchye|batao|bataen|shukriya|salam|assalam|kaise|kahan|milega|milegi|hoga|booking|karwana|mujhe|hum|mera|meri|raat|subah|insaan|gaari|gaariyan|gari|kal|aaj|dastiyab)\b/.test(lower);
}

export function detectRequestedTool(text: string, enabledTools: string[]): string | null {
  const lower = text.toLowerCase();
  const has = (t: string) => enabledTools.includes(t);

  if (
    has('transfer_to_human') &&
    /(human|manager|real person|representative|operator|insaan|banda|staff se baat|بندہ|منیجر|انسان|نمائندہ|इंसान|मैनेजर)/.test(lower)
  ) {
    return 'transfer_to_human';
  }
  if (
    has('cancel_appointment') &&
    /(cancel|mansookh|کینسل|منسوخ|रद्द)/.test(lower) &&
    /(appointment|booking|reservation|slot|اپائنٹمنٹ|بکنگ|अपॉइंटमेंट|बुकिंग)/.test(lower)
  ) {
    return 'cancel_appointment';
  }
  if (
    has('check_availability') &&
    /(available|availability|slot|free time|open slot|khali|dastiyab|milegi|milega|دستیاب|خالی|स्लॉट|उपलब्ध)/.test(lower)
  ) {
    return 'check_availability';
  }
  if (
    has('create_customer_record') &&
    /(customer record|save my details|save my contact|register me|my number is|mera naam|mera number|نام لکھ|نمبر نوٹ|मेरा नंबर|नाम सेव)/.test(lower)
  ) {
    return 'create_customer_record';
  }
  if (
    has('check_business_hours') &&
    /(hour|hours|open|close|closing|opening|timing|timings|khula|band|waqt|وقت|کھلا|بند|समय|खुला|बंद)/.test(lower)
  ) {
    return 'check_business_hours';
  }
  if (
    has('search_menu') &&
    /(menu|dish|food|pizza|biryani|karahi|burger|khana|rate|qeemat|price|مینو|کھانا|قیمت|मेनू|खाना|कीमत)/.test(lower)
  ) {
    return 'search_menu';
  }
  if (
    has('search_products') &&
    /(product|products|catalog|item|items|listing|property|flat|house|car|cars|gaari|gaariyan|available stock|پراڈکٹ|پراپرٹی|گاڑی|گاڑیاں|उत्पाद|प्रॉपर्टी|गाड़ी)/.test(lower)
  ) {
    return 'search_products';
  }
  if (
    has('create_reservation') &&
    /(book a table|reserve|reservation|table for|table book|room book|بکنگ|ٹیبل|کمرہ|टेबल|रिजर्वेशन)/.test(lower)
  ) {
    return 'create_reservation';
  }
  if (
    has('create_order') &&
    /(order|buy|deliver|delivery|mangwana|takeaway|آرڈر|منگوانا|ऑर्डर)/.test(lower)
  ) {
    return 'create_order';
  }
  if (
    has('schedule_appointment') &&
    /(appointment|schedule|visit|viewing|doctor|checkup|consultation|اپائنٹمنٹ|ڈاکٹر|چیک اپ|अपॉइंटमेंट|डॉक्टर)/.test(lower)
  ) {
    return 'schedule_appointment';
  }
  return null;
}

export function generateGroundedLocalReply(params: {
  userMessage: string;
  agent: Agent;
  tenant: Tenant;
  docs: KnowledgeDoc[];
}): { reply: string; hits: RetrievalHit[]; tool: string | null } {
  const { userMessage, agent, tenant, docs } = params;
  const tool = detectRequestedTool(userMessage, agent.enabledTools || []);
  const hits = retrieveTenantKnowledge(userMessage, docs, agent.id, 3);
  const detectedLang = detectLanguageScript(userMessage);
  const replyRomanUrdu =
    Boolean(agent.autoLanguageSwitch || agent.language === 'ur-Latn') && detectedLang === 'roman_urdu';
  const replyUrduScript =
    Boolean(agent.autoLanguageSwitch || agent.language === 'ur-PK') && detectedLang === 'urdu';

  if (tool === 'transfer_to_human') {
    return {
      reply: replyUrduScript
        ? `جی بالکل، میں آپ کی کال ${tenant.businessName} کے نمائندے کو منتقل کر رہا ہوں۔`
        : replyRomanUrdu
          ? `Ji bilkul, main aap ki call ${tenant.businessName} ke team member ko transfer/flag kar raha hoon. ${agent.escalationRule || 'Koi team member jald aap se rabta karega.'}`
          : `I understand. I am flagging this conversation for a human team member at ${tenant.businessName}. ${agent.escalationRule || 'Someone will follow up shortly.'}`,
      hits,
      tool,
    };
  }

  if (tool === 'check_business_hours') {
    const hoursText = tenant.businessHours || 'Hours have not been configured yet.';
    const extra = hits.length > 0 ? ` ${hits[0].doc.title}: ${hits[0].doc.content.slice(0, 220)}` : '';
    return {
      reply: replyUrduScript
        ? `${tenant.businessName} کے اوقات کار ہیں: ${hoursText}۔${extra}`
        : replyRomanUrdu
          ? `${tenant.businessName} ke timings hain: ${hoursText}.${extra}`
          : `${tenant.businessName} operating hours are: ${hoursText}.${extra}`,
      hits,
      tool,
    };
  }

  if (hits.length > 0) {
    const top = hits[0].doc;
    const excerpt = top.content.trim().slice(0, 340);
    const suffix =
      tool === 'create_reservation' || tool === 'schedule_appointment' || tool === 'create_order'
        ? replyUrduScript
          ? ' کیا میں آپ کے نام اور وقت کے ساتھ یہ درخواست محفوظ کر لوں؟'
          : replyRomanUrdu
            ? ' Kya main aap ke naam aur waqt ke sath ye request note kar loon?'
            : ` Would you like me to log this ${tool.replace('create_', '').replace('schedule_', '')} request with your name and preferred time?`
        : '';
    return {
      reply: replyUrduScript
        ? `${top.title} کے مطابق: ${excerpt}${top.content.length > 340 ? '...' : ''}${suffix}`
        : replyRomanUrdu
          ? `${top.title} ke mutabiq: ${excerpt}${top.content.length > 340 ? '...' : ''}${suffix}`
          : `Based on ${top.title}: ${excerpt}${top.content.length > 340 ? '...' : ''}${suffix}`,
      hits,
      tool,
    };
  }

  if (tool === 'create_reservation' || tool === 'create_order' || tool === 'schedule_appointment') {
    return {
      reply: replyUrduScript
        ? `جی، میں ${tenant.businessName} پر آپ کی درخواست درج کر سکتا ہوں۔ براہ کرم اپنا نام، نمبر اور وقت بتائیں۔`
        : replyRomanUrdu
          ? `Ji, main ${tenant.businessName} par aap ki ${tool.replace('create_', '').replace('schedule_', '')} request record kar sakta hoon. Meharbani kar ke apna naam, number aur waqt bata dein.`
          : `I can help with your ${tool.replace('create_', '').replace('schedule_', '')} at ${tenant.businessName}. Please share your name, contact number, and preferred details so I can record it.`,
      hits,
      tool,
    };
  }

  return {
    reply: replyUrduScript
      ? `معذرت، فی الحال میرے پاس ${tenant.businessName} کی اس معلومات کا ریکارڈ موجود نہیں۔ کیا میں آپ کی بات نمائندے سے کروا دوں؟`
      : replyRomanUrdu
        ? `Maaf kijiye, mere paas abhi ${tenant.businessName} ki is maloomat ka record nahi hai. Kya main aap ko hamare representative se connect kar doon?`
        : agent.fallbackResponse || `I do not have that detail in ${tenant.businessName}'s knowledge base yet. Would you like me to transfer you to a human representative?`,
    hits,
    tool,
  };
}

export function buildAgentSystemPrompt(agent: Agent, tenant: Tenant, hits: RetrievalHit[]): string {
  const kbBlock = hits.length
    ? hits.map((h) => `[${h.doc.category.toUpperCase()} - ${h.doc.title}]\n${h.doc.content.slice(0, 1400)}`).join('\n\n')
    : 'No matching knowledge base documents were retrieved.';
  const styleLine =
    agent.responseStyle === 'short'
      ? 'Keep answers short and direct (1-2 brief sentences).'
      : agent.responseStyle === 'detailed'
        ? 'Provide thorough, helpful details when answering questions.'
        : 'Give balanced, clear conversational answers suited for live phone calls.';
  const switchLine = agent.autoLanguageSwitch
    ? 'Automatically detect and seamlessly switch between English, Urdu, Roman Urdu, and Hindi to match the caller.'
    : `Always reply in ${agent.language}.`;
  return [
    `You are ${agent.name}, an AI voice receptionist for ${tenant.businessName} (${tenant.industry}).`,
    `Voice persona: Gender=${agent.voiceGender || 'neutral'}, Accent=${agent.accent || 'neutral'}, Tone=${agent.tone || 'warm'}, Personality=${agent.personality}${agent.personality === 'funny' ? ' (light, tasteful humor when appropriate)' : ''}.`,
    `Language: ${agent.language}. ${switchLine}`,
    `Response style: ${styleLine}`,
    `Business hours: ${tenant.businessHours || 'Not specified'}.`,
    `Escalation rule: ${agent.escalationRule || 'Offer human transfer if unsure.'}`,
    agent.customInstructions ? `Instructions: ${agent.customInstructions}` : '',
    `Allowed tools: ${(agent.enabledTools || []).join(', ') || 'none'}.`,
    `Before committing create_reservation, create_order, schedule_appointment, or cancel_appointment, collect missing required details (name, preferred date/time, items or party size, contact info) and ask the caller to confirm. Never claim an action succeeded unless the tool returns confirmed: true.`,
    `Only answer using verified tenant knowledge below. Do not invent prices or policies.`,
    kbBlock,
  ]
    .filter(Boolean)
    .join('\n\n');
}
