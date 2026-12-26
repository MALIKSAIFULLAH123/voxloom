import { aiProviderManager, type AIProviderManager } from './ai/AIProviderManager.ts';
import { isLiveCapableGeminiModel } from './ai/providers/GeminiProvider.ts';
import type { AIChatMessage, AIChatStreamChunk, LiveVoiceSessionCallbacks, LiveVoiceSessionHandle } from './ai/providers/AIProvider.ts';
import { executeBusinessTool, getDeclarationsForEnabledTools, type ToolExecutionResult } from './toolExecutor.ts';
import { tenantStore, type ServerAgentRecord, type ServerKnowledgeDoc, type ServerTenantRecord, type TenantStoreAdapter } from './tenantStore.ts';
import { buildAgentSystemPrompt, retrieveTenantKnowledge, type RetrievalHit } from '../src/lib/knowledgeMatcher.ts';
import type { Agent, KnowledgeDoc, Tenant } from '../src/types/saas.ts';

export interface VoiceTurnInput {
  tenantId: string;
  agentId?: string;
  agentName?: string;
  systemPrompt?: string;
  model?: string;
  preferredProvider?: 'gemini' | 'openrouter';
  messages: AIChatMessage[];
  sourceCallId?: string;
  actorUid?: string;
  enabledTools?: string[];
  enableTools?: boolean;
  maxToolRounds?: number;
}

export interface VoiceTurnOutput {
  reply: string;
  provider: string;
  model: string;
  latencyMs: number;
  toolsExecuted: Array<{
    name: string;
    status: ToolExecutionResult['status'];
    recordId?: string;
    message: string;
  }>;
}

/**
 * Channel-agnostic Voxloom AI Voice Orchestrator.
 * Shared across PSTN cloud telephony calls, Playground test calls,
 * and future communication channels without duplicating agent or tool logic.
 */
export class VoiceEngine {
  private readonly aiManager: AIProviderManager;
  private readonly store: TenantStoreAdapter;

  constructor(deps?: { aiManager?: AIProviderManager; store?: TenantStoreAdapter }) {
    this.aiManager = deps?.aiManager ?? aiProviderManager;
    this.store = deps?.store ?? tenantStore;
  }

  async loadContext(tenantId: string, agentId?: string): Promise<{
    tenant: ServerTenantRecord | null;
    agent: ServerAgentRecord | null;
    knowledge: ServerKnowledgeDoc[];
  }> {
    const [tenant, agent, knowledge] = await Promise.all([
      this.store.getTenantConfig(tenantId),
      agentId ? this.store.getAgentConfig(tenantId, agentId) : Promise.resolve(null),
      this.store.listTenantKnowledge(tenantId, agentId),
    ]);
    return { tenant, agent, knowledge };
  }

  buildContextualSystemPrompt(params: {
    tenant: ServerTenantRecord | null;
    agent: ServerAgentRecord | null;
    knowledge: ServerKnowledgeDoc[];
    latestUserText?: string;
    fallbackPrompt?: string;
  }): string {
    if (!params.tenant || !params.agent) {
      return (
        params.fallbackPrompt ||
        'You are a helpful, concise AI phone receptionist. Reply in the caller’s language (English, Urdu, Hindi, or Roman Urdu). Never invent prices or availability. Ask for confirmation before saving any booking or order.'
      );
    }

    const docs = params.knowledge as unknown as KnowledgeDoc[];
    const hits: RetrievalHit[] =
      params.latestUserText && docs.length > 0
        ? retrieveTenantKnowledge(params.latestUserText, docs, params.agent.id, 4)
        : docs
            .filter((d) => d.status === 'ready')
            .slice(0, 6)
            .map((doc) => ({ doc, score: 1 }));

    return buildAgentSystemPrompt(
      params.agent as unknown as Agent,
      params.tenant as unknown as Tenant,
      hits
    );
  }

  async runTurn(input: VoiceTurnInput): Promise<VoiceTurnOutput> {
    const start = Date.now();
    const { tenant, agent, knowledge } = await this.loadContext(input.tenantId, input.agentId);
    const latestUserText = [...input.messages].reverse().find((m) => m.role === 'user')?.content || '';
    const systemPrompt = this.buildContextualSystemPrompt({
      tenant,
      agent,
      knowledge,
      latestUserText,
      fallbackPrompt: input.systemPrompt,
    });

    const enabledTools = input.enabledTools ?? agent?.enabledTools;
    const tools = input.enableTools !== false ? getDeclarationsForEnabledTools(enabledTools) : undefined;
    const conversation: AIChatMessage[] = [...input.messages];
    const executedTools: VoiceTurnOutput['toolsExecuted'] = [];
    const maxRounds = Math.min(4, Math.max(1, input.maxToolRounds ?? 3));

    let lastProvider = '';
    let lastModel = '';
    let finalReply = '';

    for (let round = 0; round < maxRounds; round += 1) {
      const response = await this.aiManager.chat(
        {
          model: input.model || agent?.llmModel,
          systemPrompt,
          messages: conversation,
          tools,
          thinkingLevel: 'low',
        },
        { preferredProvider: input.preferredProvider }
      );
      lastProvider = response.provider;
      lastModel = response.model;

      if (!response.toolCalls || response.toolCalls.length === 0) {
        finalReply = response.text.trim();
        break;
      }

      conversation.push({
        role: 'assistant',
        content: response.text.trim(),
        toolCalls: response.toolCalls,
      });

      for (const call of response.toolCalls) {
        const result = await executeBusinessTool(call.name, call.arguments, {
          tenantId: input.tenantId,
          agentId: input.agentId,
          sourceCallId: input.sourceCallId,
          actorUid: input.actorUid,
          enabledTools,
          store: this.store,
        });
        executedTools.push({
          name: call.name,
          status: result.status,
          recordId: result.recordId,
          message: result.message,
        });
        conversation.push({
          role: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          content: JSON.stringify({
            ok: result.ok,
            status: result.status,
            message: result.message,
            data: result.data ?? null,
          }),
        });
      }
    }

    if (!finalReply) {
      finalReply = executedTools.length
        ? executedTools.map((t) => t.message).join(' ')
        : agent?.fallbackResponse || 'I am sorry, could you please repeat that?';
    }

    return {
      reply: finalReply,
      provider: lastProvider,
      model: lastModel,
      latencyMs: Date.now() - start,
      toolsExecuted: executedTools,
    };
  }

  async runStreamingTurn(
    input: VoiceTurnInput,
    onChunk: (chunk: AIChatStreamChunk) => void
  ): Promise<VoiceTurnOutput> {
    const start = Date.now();
    const { tenant, agent, knowledge } = await this.loadContext(input.tenantId, input.agentId);
    const latestUserText = [...input.messages].reverse().find((m) => m.role === 'user')?.content || '';
    const systemPrompt = this.buildContextualSystemPrompt({
      tenant,
      agent,
      knowledge,
      latestUserText,
      fallbackPrompt: input.systemPrompt,
    });
    const enabledTools = input.enabledTools ?? agent?.enabledTools;
    const tools = input.enableTools !== false ? getDeclarationsForEnabledTools(enabledTools) : undefined;

    const response = await this.aiManager.chatStream(
      {
        model: input.model || agent?.llmModel,
        systemPrompt,
        messages: input.messages,
        tools,
        thinkingLevel: 'low',
      },
      onChunk,
      { preferredProvider: input.preferredProvider }
    );

    const executedTools: VoiceTurnOutput['toolsExecuted'] = [];
    if (response.toolCalls.length > 0) {
      for (const call of response.toolCalls) {
        const result = await executeBusinessTool(call.name, call.arguments, {
          tenantId: input.tenantId,
          agentId: input.agentId,
          sourceCallId: input.sourceCallId,
          actorUid: input.actorUid,
          enabledTools,
          store: this.store,
        });
        executedTools.push({
          name: call.name,
          status: result.status,
          recordId: result.recordId,
          message: result.message,
        });
      }
      if (!response.text.trim()) {
        const followup = await this.aiManager.chat(
          {
            model: input.model || agent?.llmModel,
            systemPrompt,
            messages: [
              ...input.messages,
              ...executedTools.map((t) => ({
                role: 'tool' as const,
                toolName: t.name,
                content: t.message,
              })),
            ],
            thinkingLevel: 'low',
          },
          { preferredProvider: input.preferredProvider }
        );
        onChunk({ type: 'delta', text: followup.text, model: followup.model, provider: followup.provider });
        return {
          reply: followup.text.trim(),
          provider: followup.provider,
          model: followup.model,
          latencyMs: Date.now() - start,
          toolsExecuted: executedTools,
        };
      }
    }

    return {
      reply: response.text.trim(),
      provider: response.provider,
      model: response.model,
      latencyMs: Date.now() - start,
      toolsExecuted: executedTools,
    };
  }

  async openLiveSessionForAgent(params: {
    tenantId: string;
    agentId: string;
    sourceCallId: string;
    callbacks: Omit<LiveVoiceSessionCallbacks, 'onToolCall'>;
    onToolExecuted?: (result: ToolExecutionResult) => void;
  }): Promise<LiveVoiceSessionHandle> {
    const { tenant, agent, knowledge } = await this.loadContext(params.tenantId, params.agentId);
    const systemPrompt = this.buildContextualSystemPrompt({ tenant, agent, knowledge });
    const tools = getDeclarationsForEnabledTools(agent?.enabledTools);

    return this.aiManager.openLiveVoiceSession(
      {
        model: isLiveCapableGeminiModel(agent?.llmModel) ? agent?.llmModel : undefined,
        systemPrompt,
        voiceName: agent?.voiceId || undefined,
        tools,
      },
      {
        ...params.callbacks,
        onToolCall: async (calls) => {
          const responses = [];
          for (const call of calls) {
            const result = await executeBusinessTool(call.name, call.arguments, {
              tenantId: params.tenantId,
              agentId: params.agentId,
              sourceCallId: params.sourceCallId,
              enabledTools: agent?.enabledTools,
              store: this.store,
            });
            params.onToolExecuted?.(result);
            responses.push({
              id: call.id,
              name: call.name,
              response: {
                ok: result.ok,
                status: result.status,
                message: result.message,
                data: result.data ?? null,
              },
            });
          }
          return responses;
        },
      }
    );
  }
}

export const voiceEngine = new VoiceEngine();
