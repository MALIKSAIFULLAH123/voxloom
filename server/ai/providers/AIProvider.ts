import type { ManagedAIProviderId } from '../keyManager.ts';

export type AIChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface AIChatMessage {
  role: AIChatRole;
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: AIToolCall[];
}

export interface AIToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface AIToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AIChatRequest {
  model?: string;
  systemPrompt?: string;
  messages: AIChatMessage[];
  tools?: AIToolDeclaration[];
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface AIChatResponse {
  provider: ManagedAIProviderId;
  model: string;
  keyId: string;
  text: string;
  toolCalls: AIToolCall[];
  finishReason?: string;
  latencyMs: number;
}

export interface AIChatStreamChunk {
  type: 'delta' | 'tool_call' | 'done';
  text?: string;
  toolCall?: AIToolCall;
  model?: string;
  provider?: ManagedAIProviderId;
}

export interface AISTTRequest {
  audioBuffer: Buffer;
  mimeType: string; // e.g., audio/wav, audio/webm, audio/l16;rate=16000, audio/mulaw;rate=8000
  languageHint?: string;
  model?: string;
  timeoutMs?: number;
}

export interface AISTTResponse {
  provider: ManagedAIProviderId;
  model: string;
  keyId: string;
  transcript: string;
  language?: string;
  latencyMs: number;
}

export interface AITTSRequest {
  text: string;
  voice?: string;
  model?: string;
  speed?: number;
  outputMimeType?: 'audio/wav' | 'audio/l16' | 'audio/mulaw' | 'audio/alaw';
  sampleRate?: number;
  timeoutMs?: number;
}

export interface AITTSResponse {
  provider: ManagedAIProviderId;
  model: string;
  keyId: string;
  audioBuffer: Buffer;
  contentType: string;
  sampleRate: number;
  latencyMs: number;
}

export interface LiveVoiceSessionOptions {
  model?: string;
  systemPrompt: string;
  voiceName?: string;
  tools?: AIToolDeclaration[];
  sampleRateIn?: number;
  sampleRateOut?: number;
}

export interface LiveVoiceSessionCallbacks {
  onOpen?: () => void;
  onAudioChunk?: (pcm24kBuffer: Buffer, mimeType: string) => void;
  onInputTranscript?: (text: string, isFinal: boolean) => void;
  onOutputTranscript?: (text: string, isFinal: boolean) => void;
  onToolCall?: (calls: AIToolCall[]) => Promise<Array<{ id: string; name: string; response: Record<string, unknown> }>>;
  onInterrupted?: () => void;
  onTurnComplete?: () => void;
  onError?: (err: Error) => void;
  onClose?: (reason?: string) => void;
}

export interface LiveVoiceSessionHandle {
  sessionId: string;
  provider: ManagedAIProviderId;
  model: string;
  keyId: string;
  sendAudioPcm16(pcm16Buffer: Buffer, sampleRate?: number): void;
  sendTextTurn(text: string): void;
  sendToolResponses(responses: Array<{ id: string; name: string; response: Record<string, unknown> }>): void;
  isSetupComplete?(): boolean;
  close(): void;
}

export interface AIProviderCapabilities {
  supportsTextChat: boolean;
  supportsStreamingText: boolean;
  supportsToolCalling: boolean;
  supportsStt: boolean;
  supportsTts: boolean;
  supportsLiveAudio: boolean;
  supportsSummarization: boolean;
}

export interface AIProviderTestResult {
  ok: boolean;
  provider: ManagedAIProviderId;
  model?: string;
  latencyMs: number;
  statusCode?: number;
  message: string;
}

export interface AIProvider {
  readonly id: ManagedAIProviderId;
  readonly displayName: string;
  readonly defaultModel: string;
  readonly capabilities: AIProviderCapabilities;
  chat(request: AIChatRequest, apiKey: string, keyId: string): Promise<AIChatResponse>;
  chatStream(
    request: AIChatRequest,
    apiKey: string,
    keyId: string,
    onChunk: (chunk: AIChatStreamChunk) => void
  ): Promise<AIChatResponse>;
  transcribe?(request: AISTTRequest, apiKey: string, keyId: string): Promise<AISTTResponse>;
  synthesize?(request: AITTSRequest, apiKey: string, keyId: string): Promise<AITTSResponse>;
  summarizeCall(
    transcript: string,
    businessName: string,
    apiKey: string,
    keyId: string,
    model?: string
  ): Promise<{ summary: string; model: string; latencyMs: number }>;
  listModels(apiKey: string): Promise<string[]>;
  testKey(apiKey: string, model?: string): Promise<AIProviderTestResult>;
}
