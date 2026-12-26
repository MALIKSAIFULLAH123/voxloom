import type http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { AudioPipeline } from '../audioPipeline.ts';
import { callSessionManager, type ActiveCallSession } from '../callSessionManager.ts';
import { voiceEngine } from '../voiceEngine.ts';
import { tenantStore } from '../tenantStore.ts';
import { getTelephonyAdapter, verifyCallSessionToken } from './callRouter.ts';
import type { TelephonyProviderId } from './providerAdapter.ts';

/**
 * Attaches `WS /ws/telephony/:provider` onto the existing HTTP server.
 * Handles authenticated bidirectional carrier media streams with real-time
 * codec transcoding, barge-in cancellation, tool calling, and session cleanup.
 */
export function attachTelephonyMediaGateway(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '';
    let parsed: URL;
    try {
      parsed = new URL(reqUrl, 'http://localhost');
    } catch {
      return;
    }

    const match = parsed.pathname.match(/^\/ws\/telephony\/([a-z0-9_\-]+)$/i);
    if (!match) return; // Leave /ws/realtime or other upgrade paths untouched

    const providerId = match[1].toLowerCase();
    const adapter = getTelephonyAdapter(providerId);
    if (!adapter) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, adapter.id, parsed.searchParams.get('token') || '');
    });
  });

  wss.on('connection', (ws: WebSocket, _req: http.IncomingMessage, providerId: TelephonyProviderId, queryToken: string) => {
    const adapter = getTelephonyAdapter(providerId);
    if (!adapter) {
      ws.close(1008, 'Unknown telephony provider');
      return;
    }

    let streamId = '';
    let activeSession: ActiveCallSession | null = null;
    let initializing = false;
    let cleanedUp = false;

    const cleanup = async (status: 'completed' | 'failed' = 'completed', outcome = 'caller_hangup', errMsg?: string) => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (activeSession) {
        await activeSession.end(status, outcome, errMsg);
        activeSession = null;
      }
    };

    const initializeSession = async (tokenStr: string, incomingStreamId: string, formatOverride?: typeof adapter.audioFormat) => {
      if (activeSession || initializing) return;
      initializing = true;
      const verified = verifyCallSessionToken(tokenStr);
      if (!verified.ok) {
        ws.close(1008, verified.error);
        initializing = false;
        return;
      }
      const claims = verified.payload;
      streamId = incomingStreamId || claims.providerCallId;

      const [tenant, agent] = await Promise.all([
        tenantStore.getTenantConfig(claims.tenantId),
        tenantStore.getAgentConfig(claims.tenantId, claims.agentId),
      ]);

      activeSession = callSessionManager.createSession({
        tenantId: claims.tenantId,
        businessName: tenant?.businessName || 'Voxloom Business',
        agentId: claims.agentId,
        agentName: agent?.name || 'AI Receptionist',
        channel: 'pstn_telephony',
        providerName: providerId,
        callerNumber: claims.callerNumber,
        dialedNumber: claims.dialedNumber,
        consentRecorded: claims.consentRecorded,
        maxDurationMs: 20 * 60_000,
        silenceTimeoutMs: 90_000,
        aiProvider: 'gemini',
        aiModel: 'gemini-4-live',
      });

      const pipeline = new AudioPipeline({
        callerFormat: formatOverride || adapter.audioFormat,
        aiInputFormat: { codec: 'pcm16', sampleRate: 16000, channels: 1 },
        aiOutputFormat: { codec: 'pcm16', sampleRate: 24000, channels: 1 },
        enableAutoPacing: true,
        frameDurationMs: 20,
        callbacks: {
          onInboundPcm16ForAi: (pcm16k) => {
            activeSession?.liveSession?.sendAudioPcm16(pcm16k, 16000);
          },
          onOutboundFrameForCaller: (encodedFrame) => {
            if (ws.readyState === WebSocket.OPEN && streamId) {
              ws.send(adapter.formatOutboundAudio(streamId, encodedFrame));
            }
          },
          onBargeInDetected: () => {
            if (ws.readyState === WebSocket.OPEN && streamId) {
              ws.send(adapter.formatClearAudio(streamId));
            }
          },
          onClearCallerBuffer: () => {
            if (ws.readyState === WebSocket.OPEN && streamId) {
              ws.send(adapter.formatClearAudio(streamId));
            }
          },
        },
      });
      activeSession.audioPipeline = pipeline;

      try {
        const liveHandle = await voiceEngine.openLiveSessionForAgent({
          tenantId: claims.tenantId,
          agentId: claims.agentId,
          sourceCallId: activeSession.sessionId,
          callbacks: {
            onAudioChunk: (audioChunk, mime) => {
              const rateMatch = mime.match(/rate=(\d+)/i);
              const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
              activeSession?.audioPipeline?.enqueueAiAudio(audioChunk, {
                codec: 'pcm16',
                sampleRate: Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 24000,
                channels: 1,
              });
              if (activeSession) activeSession.turnState = 'speaking';
            },
            onInputTranscript: (text) => {
              activeSession?.appendTranscript('caller', text);
            },
            onOutputTranscript: (text) => {
              activeSession?.appendTranscript('agent', text);
            },
            onInterrupted: () => {
              activeSession?.audioPipeline?.clearOutboundQueue();
              if (activeSession) activeSession.turnState = 'listening';
            },
            onTurnComplete: () => {
              if (activeSession) activeSession.turnState = 'listening';
            },
            onError: (err) => {
              console.error(`[Telephony WS ${providerId}] Live AI error:`, err.message);
            },
            onClose: () => {
              void cleanup('completed', 'ai_session_closed');
              if (ws.readyState === WebSocket.OPEN) ws.close();
            },
          },
          onToolExecuted: (res) => {
            activeSession?.recordTool(res.toolName);
          },
        });
        activeSession.liveSession = liveHandle;
        activeSession.turnState = 'listening';
        // Trigger initial greeting if agent has one configured
        if (agent?.greeting) {
          liveHandle.sendTextTurn(`[Call connected. Greet the caller naturally using this greeting]: ${agent.greeting}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to start Gemini Live session.';
        console.error(`[Telephony WS ${providerId}] Failed starting live session:`, msg);
        await cleanup('failed', 'ai_unavailable', msg);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1011, 'AI voice engine unavailable.');
        }
      } finally {
        initializing = false;
      }
    };

    // If token was already in query string (Telnyx/Plivo/generic), verify immediately
    if (queryToken) {
      const check = verifyCallSessionToken(queryToken);
      if (!check.ok) {
        ws.close(1008, check.error);
        return;
      }
    }

    ws.on('message', (data) => {
      const raw = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
      const parsed = adapter.parseMediaMessage(raw);
      if (parsed.type === 'start') {
        const token = parsed.customParams.token || queryToken;
        void initializeSession(token, parsed.streamId, parsed.format);
        return;
      }
      if (parsed.type === 'media') {
        if (!activeSession && queryToken && !initializing) {
          void initializeSession(queryToken, parsed.streamId);
        }
        activeSession?.audioPipeline?.ingestCallerAudio(parsed.payload);
        return;
      }
      if (parsed.type === 'stop') {
        void cleanup('completed', 'carrier_stream_stop');
        if (ws.readyState === WebSocket.OPEN) ws.close();
      }
    });

    ws.on('close', () => {
      void cleanup('completed', 'websocket_closed');
    });

    ws.on('error', () => {
      void cleanup('failed', 'websocket_error');
    });
  });

  return wss;
}
