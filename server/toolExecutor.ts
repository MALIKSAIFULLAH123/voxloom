import { z } from 'zod';
import type { AIToolDeclaration } from './ai/providers/AIProvider.ts';
import { tenantStore, type TenantStoreAdapter } from './tenantStore.ts';
import { sendSafeWebhook } from './security/ssrf.ts';
import { tokenize } from '../src/lib/knowledgeMatcher.ts';

export const TOOL_NAMES = [
  'check_business_hours',
  'search_menu',
  'search_products',
  'check_availability',
  'create_reservation',
  'create_order',
  'schedule_appointment',
  'cancel_appointment',
  'transfer_to_human',
  'create_customer_record',
] as const;

export type BusinessToolName = (typeof TOOL_NAMES)[number];

export interface ToolExecutionContext {
  tenantId: string;
  agentId?: string;
  sourceCallId?: string;
  actorUid?: string;
  enabledTools?: string[];
  store?: TenantStoreAdapter;
  webhookSender?: (url: string, event: string, payload: Record<string, unknown>) => Promise<{ ok: boolean }>;
}

export interface ToolExecutionResult {
  ok: boolean;
  toolName: BusinessToolName;
  status: 'executed' | 'confirmation_required' | 'not_found' | 'disabled' | 'validation_error' | 'unavailable' | 'error';
  message: string;
  data?: Record<string, unknown>;
  recordId?: string;
  deduplicated?: boolean;
  webhookEvent?: string;
}

const schemas: Record<BusinessToolName, z.ZodTypeAny> = {
  check_business_hours: z.object({}).passthrough(),
  search_menu: z.object({
    query: z.string().min(1).max(200),
    limit: z.number().int().min(1).max(10).optional(),
  }),
  search_products: z.object({
    query: z.string().min(1).max(200),
    limit: z.number().int().min(1).max(10).optional(),
  }),
  check_availability: z.object({
    date: z.string().min(4).max(40),
    time: z.string().max(40).optional(),
    partySize: z.number().int().min(1).max(200).optional(),
    service: z.string().max(120).optional(),
  }),
  create_reservation: z.object({
    customerName: z.string().min(1).max(120),
    customerContact: z.string().min(3).max(100),
    partySize: z.number().int().min(1).max(200).default(2),
    scheduledFor: z.string().min(4).max(80),
    notes: z.string().max(300).optional(),
    confirmed: z.boolean().default(false),
    idempotencyKey: z.string().min(4).max(128).optional(),
  }),
  create_order: z.object({
    customerName: z.string().min(1).max(120),
    customerContact: z.string().min(3).max(100),
    itemsSummary: z.string().min(2).max(400),
    deliveryAddress: z.string().max(240).optional(),
    amount: z.number().min(0).max(10_000_000).optional(),
    confirmed: z.boolean().default(false),
    idempotencyKey: z.string().min(4).max(128).optional(),
  }),
  schedule_appointment: z.object({
    customerName: z.string().min(1).max(120),
    customerContact: z.string().min(3).max(100),
    service: z.string().min(1).max(160),
    scheduledFor: z.string().min(4).max(80),
    notes: z.string().max(300).optional(),
    confirmed: z.boolean().default(false),
    idempotencyKey: z.string().min(4).max(128).optional(),
  }),
  cancel_appointment: z.object({
    actionId: z.string().max(128).optional(),
    customerContact: z.string().max(100).optional(),
    scheduledFor: z.string().max(80).optional(),
    reason: z.string().max(240).optional(),
    confirmed: z.boolean().default(false),
  }),
  transfer_to_human: z.object({
    reason: z.string().min(2).max(300),
    department: z.string().max(80).optional(),
    urgency: z.enum(['low', 'normal', 'high', 'emergency']).optional(),
  }),
  create_customer_record: z.object({
    customerName: z.string().min(1).max(120),
    customerContact: z.string().min(3).max(100),
    summary: z.string().min(2).max(450),
    idempotencyKey: z.string().min(4).max(128).optional(),
  }),
};

export const BUSINESS_TOOL_DECLARATIONS: AIToolDeclaration[] = [
  {
    name: 'check_business_hours',
    description: 'Return the business operating hours, timezone, address, and contact phone for the current tenant.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'search_menu',
    description: 'Search the business menu knowledge base for dishes, prices, and availability.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Dish or category keyword in English, Urdu, Hindi, or Roman Urdu.' },
        limit: { type: 'integer', description: 'Max matching items to return (1-10).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_products',
    description: 'Search products, services, or property listings in the tenant knowledge base.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Product, vehicle, property, or service keyword.' },
        limit: { type: 'integer', description: 'Max matching items to return (1-10).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'check_availability',
    description: 'Check existing reservations or appointments for a date/time before booking.',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Requested date or date phrase (e.g., 2026-12-26 or tomorrow).' },
        time: { type: 'string', description: 'Optional preferred time.' },
        partySize: { type: 'integer', description: 'Optional number of guests.' },
        service: { type: 'string', description: 'Optional service or room name.' },
      },
      required: ['date'],
    },
  },
  {
    name: 'create_reservation',
    description: 'Create a reservation after the caller explicitly confirms all details (confirmed=true).',
    parameters: {
      type: 'object',
      properties: {
        customerName: { type: 'string' },
        customerContact: { type: 'string' },
        partySize: { type: 'integer' },
        scheduledFor: { type: 'string' },
        notes: { type: 'string' },
        confirmed: { type: 'boolean', description: 'Set true ONLY after caller confirms.' },
        idempotencyKey: { type: 'string' },
      },
      required: ['customerName', 'customerContact', 'scheduledFor', 'confirmed'],
    },
  },
  {
    name: 'create_order',
    description: 'Create a takeaway or retail order after caller confirms items, total/address, and contact (confirmed=true).',
    parameters: {
      type: 'object',
      properties: {
        customerName: { type: 'string' },
        customerContact: { type: 'string' },
        itemsSummary: { type: 'string' },
        deliveryAddress: { type: 'string' },
        amount: { type: 'number' },
        confirmed: { type: 'boolean', description: 'Set true ONLY after caller confirms.' },
        idempotencyKey: { type: 'string' },
      },
      required: ['customerName', 'customerContact', 'itemsSummary', 'confirmed'],
    },
  },
  {
    name: 'schedule_appointment',
    description: 'Book an appointment after caller confirms service, date/time, name, and contact (confirmed=true).',
    parameters: {
      type: 'object',
      properties: {
        customerName: { type: 'string' },
        customerContact: { type: 'string' },
        service: { type: 'string' },
        scheduledFor: { type: 'string' },
        notes: { type: 'string' },
        confirmed: { type: 'boolean', description: 'Set true ONLY after caller confirms.' },
        idempotencyKey: { type: 'string' },
      },
      required: ['customerName', 'customerContact', 'service', 'scheduledFor', 'confirmed'],
    },
  },
  {
    name: 'cancel_appointment',
    description: 'Cancel an existing appointment by actionId or customerContact after explicit caller confirmation (confirmed=true).',
    parameters: {
      type: 'object',
      properties: {
        actionId: { type: 'string' },
        customerContact: { type: 'string' },
        scheduledFor: { type: 'string' },
        reason: { type: 'string' },
        confirmed: { type: 'boolean', description: 'Set true ONLY after caller confirms.' },
      },
      required: ['confirmed'],
    },
  },
  {
    name: 'transfer_to_human',
    description: 'Request escalation/transfer of the active call to a human staff member.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string' },
        department: { type: 'string' },
        urgency: { type: 'string', enum: ['low', 'normal', 'high', 'emergency'] },
      },
      required: ['reason'],
    },
  },
  {
    name: 'create_customer_record',
    description: 'Save caller contact information and inquiry summary for follow-up.',
    parameters: {
      type: 'object',
      properties: {
        customerName: { type: 'string' },
        customerContact: { type: 'string' },
        summary: { type: 'string' },
        idempotencyKey: { type: 'string' },
      },
      required: ['customerName', 'customerContact', 'summary'],
    },
  },
];

export function getDeclarationsForEnabledTools(enabledTools?: string[]): AIToolDeclaration[] {
  if (!enabledTools || enabledTools.length === 0) return BUSINESS_TOOL_DECLARATIONS;
  const allowed = new Set(enabledTools);
  return BUSINESS_TOOL_DECLARATIONS.filter((d) => allowed.has(d.name));
}

async function dispatchTenantWebhooks(
  store: TenantStoreAdapter,
  tenantId: string,
  event: string,
  payload: Record<string, unknown>,
  sender: (url: string, event: string, payload: Record<string, unknown>) => Promise<{ ok: boolean }>
): Promise<number> {
  try {
    const endpoints = await store.listTenantWebhooks(tenantId);
    const matching = endpoints.filter((w) => w.enabled && w.events.includes(event));
    if (!matching.length) return 0;
    const envelope = { event, tenantId, data: payload, sentAt: new Date().toISOString() };
    const results = await Promise.allSettled(matching.map((w) => sender(w.url, event, envelope)));
    return results.filter((r) => r.status === 'fulfilled' && r.value.ok).length;
  } catch {
    return 0;
  }
}

function scoreDocMatch(query: string, doc: { title: string; category: string; content: string }): number {
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return 0;
  const titleTokens = new Set(tokenize(doc.title));
  const bodyTokens = new Set(tokenize(`${doc.category} ${doc.content}`));
  let score = 0;
  for (const tok of qTokens) {
    if (titleTokens.has(tok)) score += 3;
    else if (bodyTokens.has(tok)) score += 1;
  }
  return score;
}

export async function executeBusinessTool(
  rawToolName: string,
  rawArgs: Record<string, unknown>,
  context: ToolExecutionContext
): Promise<ToolExecutionResult> {
  const store = context.store ?? tenantStore;
  const webhookSender = context.webhookSender ?? ((url, ev, body) => sendSafeWebhook(url, ev, body));
  const actorUid = context.actorUid || context.sourceCallId || 'ai_voice_agent';

  if (!(TOOL_NAMES as readonly string[]).includes(rawToolName)) {
    return {
      ok: false,
      toolName: 'check_business_hours',
      status: 'validation_error',
      message: `Unknown tool '${rawToolName}'.`,
    };
  }
  const toolName = rawToolName as BusinessToolName;

  if (context.enabledTools && context.enabledTools.length > 0 && !context.enabledTools.includes(toolName)) {
    return {
      ok: false,
      toolName,
      status: 'disabled',
      message: `Tool '${toolName}' is not enabled for this agent.`,
    };
  }

  const parsed = schemas[toolName].safeParse(rawArgs);
  if (!parsed.success) {
    return {
      ok: false,
      toolName,
      status: 'validation_error',
      message: `Invalid arguments for '${toolName}': ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    };
  }
  const args = parsed.data as Record<string, unknown>;

  try {
    if (toolName === 'check_business_hours') {
      const tenant = await store.getTenantConfig(context.tenantId);
      if (!tenant) {
        return {
          ok: false,
          toolName,
          status: 'unavailable',
          message: 'Tenant profile could not be loaded from persistent storage.',
        };
      }
      return {
        ok: true,
        toolName,
        status: 'executed',
        message: `${tenant.businessName} business hours: ${tenant.businessHours || 'Not configured'} (${tenant.timezone || 'UTC'}).`,
        data: {
          businessName: tenant.businessName,
          businessHours: tenant.businessHours || 'Not configured',
          timezone: tenant.timezone || 'UTC',
          address: tenant.address || '',
          contactPhone: tenant.contactPhone || '',
          contactEmail: tenant.contactEmail || '',
        },
      };
    }

    if (toolName === 'search_menu' || toolName === 'search_products') {
      const query = String(args.query);
      const limit = Number(args.limit ?? 5);
      const categories =
        toolName === 'search_menu'
          ? new Set(['menu', 'pricing', 'general', 'faq'])
          : new Set(['products', 'services', 'pricing', 'general', 'faq']);
      const docs = await store.listTenantKnowledge(context.tenantId, context.agentId);
      const ranked = docs
        .filter((d) => categories.has(d.category) || toolName === 'search_products')
        .map((d) => ({ doc: d, score: scoreDocMatch(query, d) }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      if (ranked.length === 0) {
        return {
          ok: true,
          toolName,
          status: 'not_found',
          message: `No matching ${toolName === 'search_menu' ? 'menu' : 'product/service'} entries found for "${query}".`,
          data: { matches: [] },
        };
      }
      return {
        ok: true,
        toolName,
        status: 'executed',
        message: `Found ${ranked.length} matching entries for "${query}".`,
        data: {
          matches: ranked.map((r) => ({
            id: r.doc.id,
            title: r.doc.title,
            category: r.doc.category,
            content: r.doc.content.slice(0, 700),
            score: r.score,
          })),
        },
      };
    }

    if (toolName === 'check_availability') {
      const date = String(args.date);
      const time = typeof args.time === 'string' ? args.time : '';
      const existing = await store.findActionsServer(context.tenantId, {
        scheduledFor: date,
        limit: 40,
      });
      const activeBookings = existing.filter(
        (a) => (a.type === 'appointment' || a.type === 'reservation') && a.status !== 'cancelled'
      );
      const conflictAtTime = time
        ? activeBookings.some((b) => (b.scheduledFor || '').toLowerCase().includes(time.toLowerCase()))
        : false;
      return {
        ok: true,
        toolName,
        status: 'executed',
        message: conflictAtTime
          ? `Slot around "${date} ${time}" already has an existing booking. Offer an alternative time.`
          : `Found ${activeBookings.length} existing booking(s) for "${date}". Confirm the caller's preferred slot before booking.`,
        data: {
          date,
          time: time || null,
          existingCount: activeBookings.length,
          conflictAtRequestedTime: conflictAtTime,
          bookedSlots: activeBookings.slice(0, 10).map((b) => ({
            type: b.type,
            scheduledFor: b.scheduledFor,
            status: b.status,
          })),
        },
      };
    }

    if (toolName === 'create_reservation') {
      const confirmed = Boolean(args.confirmed);
      const summary = `Reservation for ${args.partySize} guest(s) on ${args.scheduledFor}${args.notes ? ` — ${args.notes}` : ''}`;
      if (!confirmed) {
        return {
          ok: true,
          toolName,
          status: 'confirmation_required',
          message: `Please confirm with the caller before saving: ${args.customerName} (${args.customerContact}), ${summary}.`,
          data: { pendingArgs: { ...args, confirmed: true } },
        };
      }
      if (!store.isAvailable()) {
        return { ok: false, toolName, status: 'unavailable', message: 'Persistent database is unavailable; reservation was not saved.' };
      }
      const created = await store.createBusinessActionServer({
        tenantId: context.tenantId,
        type: 'reservation',
        customerName: String(args.customerName),
        customerContact: String(args.customerContact),
        summary,
        scheduledFor: String(args.scheduledFor),
        status: 'confirmed',
        sourceCallId: context.sourceCallId,
        idempotencyKey: typeof args.idempotencyKey === 'string' ? args.idempotencyKey : undefined,
      });
      if (!created.deduplicated) {
        await store.addAuditLogServer(context.tenantId, actorUid, 'tool.reservation_created', created.id, summary);
        await dispatchTenantWebhooks(store, context.tenantId, 'reservation.created', { ...created }, webhookSender);
      }
      return {
        ok: true,
        toolName,
        status: 'executed',
        recordId: created.id,
        deduplicated: Boolean(created.deduplicated),
        webhookEvent: 'reservation.created',
        message: created.deduplicated
          ? `Existing reservation confirmed (ref: ${created.id}).`
          : `Reservation saved and confirmed (ref: ${created.id}).`,
        data: { record: created },
      };
    }

    if (toolName === 'create_order') {
      const confirmed = Boolean(args.confirmed);
      const summary = `Order: ${args.itemsSummary}${args.deliveryAddress ? ` | Address: ${args.deliveryAddress}` : ''}`;
      if (!confirmed) {
        return {
          ok: true,
          toolName,
          status: 'confirmation_required',
          message: `Please read back and confirm with the caller before placing order: ${args.customerName} (${args.customerContact}), ${summary}${typeof args.amount === 'number' ? `, amount ${args.amount}` : ''}.`,
          data: { pendingArgs: { ...args, confirmed: true } },
        };
      }
      if (!store.isAvailable()) {
        return { ok: false, toolName, status: 'unavailable', message: 'Persistent database is unavailable; order was not saved.' };
      }
      const created = await store.createBusinessActionServer({
        tenantId: context.tenantId,
        type: 'order',
        customerName: String(args.customerName),
        customerContact: String(args.customerContact),
        summary,
        amount: typeof args.amount === 'number' ? args.amount : undefined,
        status: 'confirmed',
        sourceCallId: context.sourceCallId,
        idempotencyKey: typeof args.idempotencyKey === 'string' ? args.idempotencyKey : undefined,
      });
      if (!created.deduplicated) {
        await store.addAuditLogServer(context.tenantId, actorUid, 'tool.order_created', created.id, summary);
        await dispatchTenantWebhooks(store, context.tenantId, 'order.created', { ...created }, webhookSender);
      }
      return {
        ok: true,
        toolName,
        status: 'executed',
        recordId: created.id,
        deduplicated: Boolean(created.deduplicated),
        webhookEvent: 'order.created',
        message: created.deduplicated
          ? `Order already recorded (ref: ${created.id}).`
          : `Order saved and confirmed (ref: ${created.id}).`,
        data: { record: created },
      };
    }

    if (toolName === 'schedule_appointment') {
      const confirmed = Boolean(args.confirmed);
      const summary = `Appointment: ${args.service} on ${args.scheduledFor}${args.notes ? ` — ${args.notes}` : ''}`;
      if (!confirmed) {
        return {
          ok: true,
          toolName,
          status: 'confirmation_required',
          message: `Please confirm with the caller before booking: ${args.customerName} (${args.customerContact}), ${summary}.`,
          data: { pendingArgs: { ...args, confirmed: true } },
        };
      }
      if (!store.isAvailable()) {
        return { ok: false, toolName, status: 'unavailable', message: 'Persistent database is unavailable; appointment was not saved.' };
      }
      const created = await store.createBusinessActionServer({
        tenantId: context.tenantId,
        type: 'appointment',
        customerName: String(args.customerName),
        customerContact: String(args.customerContact),
        summary,
        scheduledFor: String(args.scheduledFor),
        status: 'confirmed',
        sourceCallId: context.sourceCallId,
        idempotencyKey: typeof args.idempotencyKey === 'string' ? args.idempotencyKey : undefined,
      });
      if (!created.deduplicated) {
        await store.addAuditLogServer(context.tenantId, actorUid, 'tool.appointment_scheduled', created.id, summary);
        await dispatchTenantWebhooks(store, context.tenantId, 'appointment.scheduled', { ...created }, webhookSender);
      }
      return {
        ok: true,
        toolName,
        status: 'executed',
        recordId: created.id,
        deduplicated: Boolean(created.deduplicated),
        webhookEvent: 'appointment.scheduled',
        message: created.deduplicated
          ? `Appointment already booked (ref: ${created.id}).`
          : `Appointment scheduled and confirmed (ref: ${created.id}).`,
        data: { record: created },
      };
    }

    if (toolName === 'cancel_appointment') {
      const confirmed = Boolean(args.confirmed);
      const actionId = typeof args.actionId === 'string' ? args.actionId.trim() : '';
      const contact = typeof args.customerContact === 'string' ? args.customerContact.trim() : '';
      if (!actionId && !contact) {
        return {
          ok: false,
          toolName,
          status: 'validation_error',
          message: 'Provide either actionId or customerContact to locate the appointment.',
        };
      }
      if (!confirmed) {
        return {
          ok: true,
          toolName,
          status: 'confirmation_required',
          message: 'Please confirm explicitly with the caller that they want to cancel this appointment.',
          data: { pendingArgs: { ...args, confirmed: true } },
        };
      }
      if (!store.isAvailable()) {
        return { ok: false, toolName, status: 'unavailable', message: 'Persistent database is unavailable; cancellation not applied.' };
      }
      let targetId = actionId;
      if (!targetId) {
        const found = await store.findActionsServer(context.tenantId, {
          type: 'appointment',
          customerContact: contact,
          scheduledFor: typeof args.scheduledFor === 'string' ? args.scheduledFor : undefined,
          limit: 10,
        });
        const match = found.find((a) => a.status !== 'cancelled');
        if (!match) {
          return {
            ok: true,
            toolName,
            status: 'not_found',
            message: `No active appointment found for contact "${contact}".`,
          };
        }
        targetId = match.id;
      }
      const res = await store.updateBusinessActionStatusServer(context.tenantId, targetId, 'cancelled');
      if (!res.updated) {
        return {
          ok: true,
          toolName,
          status: 'not_found',
          message: `Appointment '${targetId}' was not found.`,
        };
      }
      await store.addAuditLogServer(
        context.tenantId,
        actorUid,
        'tool.appointment_cancelled',
        targetId,
        typeof args.reason === 'string' ? args.reason : 'Cancelled by caller'
      );
      return {
        ok: true,
        toolName,
        status: 'executed',
        recordId: targetId,
        message: `Appointment '${targetId}' has been cancelled.`,
      };
    }

    if (toolName === 'transfer_to_human') {
      const tenant = await store.getTenantConfig(context.tenantId);
      const targetPhone = tenant?.contactPhone || '';
      await store.addAuditLogServer(
        context.tenantId,
        actorUid,
        'tool.transfer_requested',
        context.sourceCallId || context.tenantId,
        `${args.urgency || 'normal'} | ${args.department || 'general'}: ${args.reason}`
      );
      return {
        ok: true,
        toolName,
        status: 'executed',
        message: targetPhone
          ? `Transfer requested to human staff (${targetPhone}). Inform caller they are being connected or will receive a callback.`
          : 'Transfer requested, but no human contactPhone is set on the tenant profile. Take caller contact details for a callback.',
        data: {
          transferNumber: targetPhone || null,
          department: args.department || 'general',
          urgency: args.urgency || 'normal',
          reason: args.reason,
        },
      };
    }

    // create_customer_record
    if (!store.isAvailable()) {
      return { ok: false, toolName, status: 'unavailable', message: 'Persistent database is unavailable; customer record was not saved.' };
    }
    const created = await store.createBusinessActionServer({
      tenantId: context.tenantId,
      type: 'customer',
      customerName: String(args.customerName),
      customerContact: String(args.customerContact),
      summary: String(args.summary),
      status: 'pending',
      sourceCallId: context.sourceCallId,
      idempotencyKey: typeof args.idempotencyKey === 'string' ? args.idempotencyKey : undefined,
    });
    if (!created.deduplicated) {
      await store.addAuditLogServer(context.tenantId, actorUid, 'tool.customer_created', created.id, String(args.customerName));
      await dispatchTenantWebhooks(store, context.tenantId, 'customer.created', { ...created }, webhookSender);
    }
    return {
      ok: true,
      toolName,
      status: 'executed',
      recordId: created.id,
      deduplicated: Boolean(created.deduplicated),
      webhookEvent: 'customer.created',
      message: created.deduplicated
        ? `Customer record already saved (ref: ${created.id}).`
        : `Customer record saved (ref: ${created.id}).`,
      data: { record: created },
    };
  } catch (err) {
    return {
      ok: false,
      toolName,
      status: 'error',
      message: err instanceof Error ? err.message.slice(0, 200) : 'Tool execution error.',
    };
  }
}
