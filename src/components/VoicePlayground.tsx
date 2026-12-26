import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Square,
  Volume2,
  AlertCircle,
  CheckCircle2,
  Database,
  Wrench,
} from 'lucide-react';
import type { Agent, KnowledgeDoc, Tenant, VoiceHealthResponse, WebhookEndpoint } from '../types/saas';
import { buildAgentSystemPrompt, generateGroundedLocalReply, retrieveTenantKnowledge } from '../lib/knowledgeMatcher';
import { createBusinessAction, saveCallRecord } from '../lib/dataService';
import { dispatchTenantWebhook } from '../lib/webhookClient';
import { auth } from '../lib/firebase';

interface Turn {
  role: 'user' | 'assistant' | 'system';
  text: string;
  source?: string;
  tool?: string | null;
  kbHits?: string[];
  timestamp: string;
}

interface VoicePlaygroundProps {
  tenant: Tenant;
  agents: Agent[];
  knowledgeDocs: KnowledgeDoc[];
  voiceHealth: VoiceHealthResponse | null;
  onRefreshHealth: () => void;
  onCallSaved: () => void;
  onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  simulatedCaller?: string;
  webhooks?: WebhookEndpoint[];
}

type SpeechRecInstance = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export function VoicePlayground({
  tenant,
  agents,
  knowledgeDocs,
  voiceHealth,
  onRefreshHealth,
  onCallSaved,
  onToast,
  simulatedCaller,
  webhooks,
}: VoicePlaygroundProps) {
  const [selectedAgentId, setSelectedAgentId] = useState(agents[0]?.id || '');
  const agent = agents.find((a) => a.id === selectedAgentId) || agents[0];

  const [inCall, setInCall] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [toolsRun, setToolsRun] = useState<string[]>([]);
  const [modeUsed, setModeUsed] = useState<'izwi_realtime' | 'browser_preview' | 'simulated_call'>(
    voiceHealth?.primary.reachable ? 'izwi_realtime' : simulatedCaller ? 'simulated_call' : 'browser_preview'
  );
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);

  const timerRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecInstance | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!selectedAgentId && agents.length > 0) setSelectedAgentId(agents[0].id);
  }, [agents, selectedAgentId]);

  useEffect(() => {
    return () => {
      cleanupAudio();
    };
  }, []);

  useEffect(() => {
    if (inCall) {
      timerRef.current = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [inCall]);

  function stopSpeaking() {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  }

  function cleanupAudio() {
    stopSpeaking();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    setListening(false);
    setAudioLevel(0);
  }

  async function speakText(text: string) {
    stopSpeaking();
    if (!agent) return;
    if (auth.currentUser) {
      try {
        const token = await auth.currentUser.getIdToken();
        const res = await fetch('/api/voice/speak', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            input: text,
            voice: agent.voiceId || undefined,
            model: agent.ttsModel || undefined,
            speed: agent.speakingSpeed || 1.0,
            provider: voiceHealth?.primary.reachable ? 'izwi' : 'gemini',
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as { audioBase64?: string; contentType?: string };
          if (json.audioBase64) {
            const audio = new Audio(`data:${json.contentType || 'audio/wav'};base64,${json.audioBase64}`);
            audioElRef.current = audio;
            setSpeaking(true);
            audio.onended = () => setSpeaking(false);
            audio.onerror = () => setSpeaking(false);
            await audio.play();
            return;
          }
        }
      } catch {
        // Fall through to browser synthesis
      }
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = agent.language || 'en-US';
      utter.rate = Math.min(2.0, Math.max(0.5, agent.speakingSpeed || 1.0));
      utter.onstart = () => setSpeaking(true);
      utter.onend = () => setSpeaking(false);
      utter.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(utter);
    }
  }

  function startSession() {
    if (!agent) return;
    cleanupAudio();
    setElapsedSec(0);
    setToolsRun([]);
    const chosenMode = voiceHealth?.primary.reachable
      ? 'izwi_realtime'
      : simulatedCaller
        ? 'simulated_call'
        : 'browser_preview';
    setModeUsed(chosenMode);
    setInCall(true);
    const greet = agent.greeting || `Hello, thank you for calling ${tenant.businessName}.`;
    setTurns([
      {
        role: 'system',
        text:
          chosenMode === 'izwi_realtime'
            ? 'Connected via self-hosted Izwi OpenAI-compatible runtime.'
            : 'Browser Preview Mode — Izwi server is offline. Using local tenant knowledge retrieval and browser speech synthesis.',
        timestamp: new Date().toLocaleTimeString(),
      },
      {
        role: 'assistant',
        text: greet,
        source: chosenMode === 'izwi_realtime' ? 'Izwi' : 'Browser Preview',
        timestamp: new Date().toLocaleTimeString(),
      },
    ]);
    speakText(greet);
  }

  async function endAndSaveSession() {
    if (!agent) return;
    cleanupAudio();
    setInCall(false);
    if (turns.filter((t) => t.role !== 'system').length === 0) return;

    setSaving(true);
    try {
      const transcriptText = turns
        .filter((t) => t.role !== 'system')
        .map((t) => `[${t.role.toUpperCase()}] ${t.text}`)
        .join('\n');
      const durationSeconds = Math.max(1, elapsedSec);
      const outcome = toolsRun.includes('transfer_to_human') ? 'Transferred to human' : 'Answered';
      await saveCallRecord(tenant.id, {
        agentId: agent.id,
        agentName: agent.name,
        callerNumber: simulatedCaller || 'Browser Mic',
        phoneNumber: 'Playground',
        mode: modeUsed,
        status: 'completed',
        outcome,
        durationSeconds,
        transcript: transcriptText,
        consentRecorded: tenant.recordingConsentEnabled,
        toolsExecuted: toolsRun,
      });
      void dispatchTenantWebhook(tenant.id, 'call.completed', webhooks, {
        agentId: agent.id,
        agentName: agent.name,
        callerNumber: simulatedCaller || 'Browser Mic',
        mode: modeUsed,
        outcome,
        durationSeconds,
        toolsExecuted: toolsRun,
        transcriptPreview: transcriptText.slice(0, 600),
      });
      onToast('Call transcript and usage saved to Firestore.', 'success');
      onCallSaved();
    } catch {
      onToast('Unable to save call record. Please check permissions.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleUserMessage(rawText: string) {
    const userText = rawText.trim();
    if (!userText || !agent || sending) return;
    // Barge-in: interrupt active speech immediately
    stopSpeaking();

    const userTurn: Turn = {
      role: 'user',
      text: userText,
      timestamp: new Date().toLocaleTimeString(),
    };
    setTurns((prev) => [...prev, userTurn]);
    setDraft('');
    setSending(true);

    const hits = retrieveTenantKnowledge(userText, knowledgeDocs, agent.id, 3);
    let reply = '';
    let sourceLabel = 'Local Knowledge Grounding';
    let detectedTool: string | null = null;

    try {
      // Check safe tool validator endpoint first
      const localEval = generateGroundedLocalReply({ userMessage: userText, agent, tenant, docs: knowledgeDocs });
      detectedTool = localEval.tool;
      if (detectedTool) {
        const token = await auth.currentUser?.getIdToken().catch(() => '');
        if (token) {
          await fetch('/api/tools/execute', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              tenantId: tenant.id,
              agentId: agent.id,
              toolName: detectedTool,
              arguments: { query: userText },
            }),
          }).catch(() => undefined);
        }
        setToolsRun((prev) => (prev.includes(detectedTool!) ? prev : [...prev, detectedTool!]));

        // Automatically log booking/order requests as pending BusinessAction records
        if (detectedTool === 'create_reservation' || detectedTool === 'create_order' || detectedTool === 'schedule_appointment') {
          const actionType =
            detectedTool === 'create_reservation'
              ? 'reservation'
              : detectedTool === 'create_order'
                ? 'order'
                : 'appointment';
          const customerName = simulatedCaller ? `Caller ${simulatedCaller}` : 'Playground Caller';
          const summary = userText.slice(0, 280);
          await createBusinessAction(tenant.id, {
            type: actionType,
            customerName,
            summary,
            status: 'pending',
          }).catch(() => undefined);
          const whEvent =
            actionType === 'order'
              ? 'order.created'
              : actionType === 'reservation'
                ? 'reservation.created'
                : 'appointment.scheduled';
          void dispatchTenantWebhook(tenant.id, whEvent, webhooks, {
            type: actionType,
            agentId: agent.id,
            agentName: agent.name,
            customerName,
            summary,
            status: 'pending',
          });
        }
      }

      if (auth.currentUser) {
        const token = await auth.currentUser.getIdToken().catch(() => '');
        if (token) {
          const systemPrompt = buildAgentSystemPrompt(agent, tenant, hits);
          const history = turns
            .filter((t) => t.role === 'user' || t.role === 'assistant')
            .slice(-8)
            .map((t) => ({ role: t.role as 'user' | 'assistant', content: t.text }));
          const res = await fetch('/api/voice/chat', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              tenantId: tenant.id,
              agentId: agent.id,
              agentName: agent.name,
              systemPrompt,
              model: agent.llmModel || undefined,
              provider:
                agent.engineProvider === 'openrouter'
                  ? 'openrouter'
                  : agent.engineProvider === 'izwi' && voiceHealth?.primary.reachable
                    ? 'izwi'
                    : 'gemini',
              messages: [...history, { role: 'user', content: userText }],
            }),
          });
          if (res.ok) {
            const json = (await res.json()) as { ok: boolean; reply?: string; provider?: string; model?: string };
            if (json.ok && json.reply) {
              reply = json.reply;
              sourceLabel = json.provider ? `${json.provider}${json.model ? ` (${json.model})` : ''}` : 'AI Engine';
              setModeUsed('izwi_realtime');
            }
          }
        }
      }

      if (!reply) {
        reply = localEval.reply;
        sourceLabel = 'Browser Preview';
      }

      setTurns((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: reply,
          source: sourceLabel,
          tool: detectedTool,
          kbHits: hits.map((h) => h.doc.title),
          timestamp: new Date().toLocaleTimeString(),
        },
      ]);
      await speakText(reply);
    } finally {
      setSending(false);
    }
  }

  async function toggleMic() {
    if (listening) {
      cleanupAudio();
      return;
    }
    if (!inCall) startSession();
    // Barge-in when starting mic
    stopSpeaking();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      const src = ctx.createMediaStreamSource(stream);
      src.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(buf);
        const avg = buf.reduce((a, b) => a + b, 0) / buf.length;
        setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      onToast('Microphone access denied. You can still type messages below.', 'error');
      return;
    }

    const SpeechRecognitionCtor = (
      window as unknown as {
        SpeechRecognition?: new () => SpeechRecInstance;
        webkitSpeechRecognition?: new () => SpeechRecInstance;
      }
    ).SpeechRecognition || (
      window as unknown as {
        webkitSpeechRecognition?: new () => SpeechRecInstance;
      }
    ).webkitSpeechRecognition;

    if (!SpeechRecognitionCtor) {
      onToast('Browser speech recognition is unavailable in this browser. Use text input or connect Izwi.', 'info');
      setListening(true);
      return;
    }

    const rec = new SpeechRecognitionCtor();
    rec.lang = agent?.language === 'ur-Latn' ? 'en-PK' : (agent?.language || 'en-US');
    rec.continuous = false;
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const last = ev.results[ev.results.length - 1];
      if (last && last[0]?.transcript) {
        handleUserMessage(last[0].transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    rec.start();
    setListening(true);
  }

  if (!agent) {
    return (
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center">
        <Mic className="w-8 h-8 text-slate-500 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-white mb-1">No agents created yet</h3>
        <p className="text-sm text-slate-400">Create your first AI agent before running voice tests.</p>
      </div>
    );
  }

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const ss = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div className="space-y-6">
      {/* Honest Engine Status Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-slate-800 bg-[#111827] rounded-xl p-4">
        <div className="flex items-start gap-3">
          {voiceHealth?.primary.reachable ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          )}
          <div>
            <p className="text-sm font-medium text-white">
              {voiceHealth?.primary.reachable
                ? `Connected to Izwi (${voiceHealth.primary.configuredUrl})`
                : 'Izwi Server Offline — Browser Preview Mode Active'}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">
              {voiceHealth?.primary.reachable
                ? `Live STT/LLM/TTS enabled · ${voiceHealth.primary.modelsCount ?? 0} model(s) discovered`
                : 'Start self-hosted Izwi via Docker Compose to route live neural speech & Realtime WebSocket streams. Preview mode tests your knowledge base, tools, and barge-in locally.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRefreshHealth}
          className="px-3.5 py-2 text-xs font-medium border border-slate-700 hover:border-slate-500 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          Recheck Engine
        </button>
      </div>

      {tenant.strictPrivacyMode && (
        <div className="border border-emerald-800/70 bg-emerald-950/25 rounded-xl px-4 py-3 text-xs text-emerald-200 leading-relaxed">
          <span className="font-semibold">Strict Privacy Mode Active:</span> Do not speak or type sensitive personal, medical, or payment identifiers during preview sessions. Only authorized workspace staff can view saved transcripts, and recording consent disclosure is enforced ({tenant.recordingConsentEnabled ? 'ON' : 'OFF'}).
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        {/* Session Controls */}
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Active agent</label>
              <select
                value={agent.id}
                disabled={inCall}
                onChange={(e) => setSelectedAgentId(e.target.value)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>

            <div className="border-t border-slate-800 pt-4 space-y-2 text-xs text-slate-400">
              <div className="flex justify-between">
                <span>Provider</span>
                <span className="text-slate-200 font-mono">{agent.engineProvider}</span>
              </div>
              <div className="flex justify-between">
                <span>Voice Persona</span>
                <span className="text-slate-200 capitalize">{agent.voiceGender || 'neutral'} · {agent.tone || 'warm'}</span>
              </div>
              <div className="flex justify-between">
                <span>Personality / Accent</span>
                <span className="text-slate-200 capitalize">{agent.personality} · {agent.accent || 'neutral'}</span>
              </div>
              <div className="flex justify-between">
                <span>Language</span>
                <span className="text-slate-200 font-mono">
                  {agent.language}{agent.autoLanguageSwitch ? ' (auto)' : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Style / Speed</span>
                <span className="text-slate-200 capitalize font-mono tabular-nums">
                  {agent.responseStyle || 'balanced'} · {agent.speakingSpeed.toFixed(1)}x
                </span>
              </div>
              <div className="flex justify-between">
                <span>Knowledge Docs</span>
                <span className="text-slate-200 font-mono tabular-nums">{knowledgeDocs.filter((k) => k.status === 'ready').length} ready</span>
              </div>
              <div className="flex justify-between">
                <span>Call Timer</span>
                <span className="text-slate-200 font-mono tabular-nums">{mm}:{ss}</span>
              </div>
            </div>

            {/* Mic Level Visualizer */}
            <div className="border-t border-slate-800 pt-4">
              <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                <span>Microphone level</span>
                <span className="font-mono tabular-nums">{audioLevel}%</span>
              </div>
              <div className="h-2 bg-[#0B0F17] rounded-full overflow-hidden border border-slate-800">
                <div
                  className="h-full bg-[#3B82F6] transition-all duration-100"
                  style={{ width: `${audioLevel}%` }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2">
              {!inCall ? (
                <button
                  onClick={startSession}
                  className="col-span-2 inline-flex items-center justify-center gap-2 py-2.5 bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors"
                >
                  <Volume2 className="w-4 h-4" />
                  Start Voice Session
                </button>
              ) : (
                <>
                  <button
                    onClick={toggleMic}
                    className={`inline-flex items-center justify-center gap-2 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                      listening
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : 'border border-slate-700 hover:border-slate-500 text-slate-200'
                    }`}
                  >
                    {listening ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                    {listening ? 'Listening' : 'Speak'}
                  </button>
                  <button
                    onClick={endAndSaveSession}
                    disabled={saving}
                    className="inline-flex items-center justify-center gap-2 py-2.5 bg-red-600 hover:bg-red-500 text-white text-sm font-medium rounded-lg transition-colors"
                  >
                    <PhoneOff className="w-4 h-4" />
                    {saving ? 'Saving' : 'End & Save'}
                  </button>
                </>
              )}
              {speaking && (
                <button
                  onClick={stopSpeaking}
                  className="col-span-2 inline-flex items-center justify-center gap-2 py-2 border border-amber-700/70 text-amber-300 text-xs font-medium rounded-lg hover:bg-amber-950/30 transition-colors"
                >
                  <Square className="w-3.5 h-3.5" />
                  Interrupt Agent (Barge-In)
                </button>
              )}
            </div>
          </div>

          {toolsRun.length > 0 && (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-300 mb-3">
                <Wrench className="w-3.5 h-3.5 text-[#3B82F6]" />
                <span>Tools triggered this session</span>
              </div>
              <div className="space-y-1.5 text-xs font-mono text-slate-400">
                {toolsRun.map((t) => (
                  <p key={t}>{t}</p>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Transcript Pane */}
        <div className="lg:col-span-8 bg-[#111827] border border-slate-800 rounded-xl flex flex-col min-h-[460px]">
          <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
            <p className="text-sm font-medium text-white">Live Conversation Transcript</p>
            <span className="text-xs text-slate-400">
              {inCall ? (speaking ? 'Agent speaking' : listening ? 'Listening to mic' : 'Session active') : 'Idle'}
            </span>
          </div>

          <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[380px]">
            {turns.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-16">
                <Volume2 className="w-7 h-7 text-slate-600 mb-3" />
                <p className="text-sm text-slate-300 font-medium">Ready to test {agent.name}</p>
                <p className="text-xs text-slate-500 max-w-sm mt-1">
                  Start a voice session to speak through your microphone or send typed test turns. Try asking about business hours, menu/services, or booking a table.
                </p>
              </div>
            ) : (
              turns.map((turn, idx) => (
                <div
                  key={idx}
                  className={
                    turn.role === 'system'
                      ? 'text-xs text-slate-400 border border-slate-800 bg-[#0B0F17] rounded-lg px-3.5 py-2'
                      : turn.role === 'user'
                        ? 'ml-auto max-w-[85%] bg-[#3B82F6]/15 border border-[#3B82F6]/30 rounded-xl px-4 py-3'
                        : 'mr-auto max-w-[85%] bg-[#0B0F17] border border-slate-800 rounded-xl px-4 py-3'
                  }
                >
                  {turn.role !== 'system' && (
                    <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
                      <span className="font-medium text-slate-300">
                        {turn.role === 'user' ? 'Caller' : agent.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{turn.timestamp}</span>
                      {turn.source && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{turn.source}</span>
                        </>
                      )}
                    </div>
                  )}
                  <p className="text-sm text-slate-100 leading-relaxed">{turn.text}</p>
                  {turn.kbHits && turn.kbHits.length > 0 && (
                    <p className="mt-2 text-xs text-slate-400 flex items-center gap-1.5">
                      <Database className="w-3 h-3 text-[#3B82F6]" />
                      Sources: {turn.kbHits.join(', ')}
                    </p>
                  )}
                  {turn.tool && (
                    <p className="mt-1 text-xs text-emerald-400 flex items-center gap-1.5 font-mono">
                      <Wrench className="w-3 h-3" />
                      Executed tool: {turn.tool}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!inCall) startSession();
              handleUserMessage(draft);
            }}
            className="p-4 border-t border-slate-800 flex items-center gap-3"
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Type a caller message to test grounding, tools, or barge-in..."
              className="flex-1 bg-[#0B0F17] border border-slate-700 focus:border-[#3B82F6] focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white"
            />
            <button
              type="submit"
              disabled={!draft.trim() || sending}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-40 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              Send
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
