import {
  chunkAudioFrames,
  decodeAlaw,
  decodeMulaw,
  bufferToPcm16,
  EnergyVad,
  frameSizeBytes,
  transcodeAudio,
  type AudioFormat,
} from './audioCodec.ts';

export interface AudioPipelineCallbacks {
  onInboundPcm16ForAi: (pcm16kBuffer: Buffer) => void;
  onOutboundFrameForCaller: (encodedFrame: Buffer) => void;
  onBargeInDetected?: () => void;
  onSpeechEnded?: () => void;
  onClearCallerBuffer?: () => void;
}

/**
 * Bidirectional real-time telephony audio bridge.
 * Handles codec transcoding (mu-law/A-law/PCM16 <-> PCM16 16kHz/24kHz),
 * energy-based VAD barge-in detection, 20ms outbound frame chunking, and
 * instant playback queue cancellation when the caller interrupts.
 */
export class AudioPipeline {
  private readonly callerFormat: AudioFormat;
  private readonly aiInputFormat: AudioFormat;
  private readonly aiOutputFormat: AudioFormat;
  private readonly vad: EnergyVad;
  private readonly callbacks: AudioPipelineCallbacks;
  private readonly outboundFrameBytes: number;
  private outboundRemainder: Buffer = Buffer.alloc(0);
  private outboundQueue: Buffer[] = [];
  private isAssistantSpeaking = false;
  private closed = false;
  private framePacerTimer: NodeJS.Timeout | null = null;
  private inboundFramesCount = 0;
  private outboundFramesCount = 0;
  private bargeInCount = 0;

  constructor(options: {
    callerFormat: AudioFormat;
    aiInputFormat?: AudioFormat;
    aiOutputFormat?: AudioFormat;
    vadThreshold?: number;
    vadMinSpeechFrames?: number;
    vadSilenceFramesToEnd?: number;
    frameDurationMs?: number;
    enableAutoPacing?: boolean;
    callbacks: AudioPipelineCallbacks;
  }) {
    this.callerFormat = options.callerFormat;
    this.aiInputFormat = options.aiInputFormat ?? { codec: 'pcm16', sampleRate: 16000, channels: 1 };
    this.aiOutputFormat = options.aiOutputFormat ?? { codec: 'pcm16', sampleRate: 24000, channels: 1 };
    this.callbacks = options.callbacks;
    this.outboundFrameBytes = frameSizeBytes(this.callerFormat, options.frameDurationMs ?? 20);
    this.vad = new EnergyVad({
      threshold: options.vadThreshold ?? 0.03,
      minSpeechFrames: options.vadMinSpeechFrames ?? 3,
      silenceFramesToEnd: options.vadSilenceFramesToEnd ?? 25,
    });

    if (options.enableAutoPacing) {
      this.startPacer(options.frameDurationMs ?? 20);
    }
  }

  private startPacer(intervalMs: number): void {
    if (this.framePacerTimer) return;
    this.framePacerTimer = setInterval(() => {
      if (this.closed) return;
      this.flushOneOutboundFrame();
    }, intervalMs);
  }

  ingestCallerAudio(rawFrame: Buffer): void {
    if (this.closed || rawFrame.length === 0) return;
    this.inboundFramesCount += 1;

    // Decode for VAD energy analysis at native rate
    const nativePcm =
      this.callerFormat.codec === 'mulaw'
        ? decodeMulaw(rawFrame)
        : this.callerFormat.codec === 'alaw'
          ? decodeAlaw(rawFrame)
          : bufferToPcm16(rawFrame);

    const vadState = this.vad.process(nativePcm);
    if (vadState.speechStarted && (this.isAssistantSpeaking || this.outboundQueue.length > 0)) {
      this.bargeInCount += 1;
      this.clearOutboundQueue();
      this.callbacks.onBargeInDetected?.();
    }
    if (vadState.speechEnded) {
      this.callbacks.onSpeechEnded?.();
    }

    const aiBuffer = transcodeAudio(rawFrame, this.callerFormat, this.aiInputFormat);
    this.callbacks.onInboundPcm16ForAi(aiBuffer);
  }

  enqueueAiAudio(aiBuffer: Buffer, sourceFormat?: AudioFormat): void {
    if (this.closed || aiBuffer.length === 0) return;
    const transcoded = transcodeAudio(aiBuffer, sourceFormat ?? this.aiOutputFormat, this.callerFormat);
    const combined = this.outboundRemainder.length > 0 ? Buffer.concat([this.outboundRemainder, transcoded]) : transcoded;
    const { frames, remainder } = chunkAudioFrames(combined, this.outboundFrameBytes);
    this.outboundRemainder = remainder;
    for (const frame of frames) {
      this.outboundQueue.push(frame);
    }
    this.isAssistantSpeaking = this.outboundQueue.length > 0;
  }

  flushOneOutboundFrame(): boolean {
    const next = this.outboundQueue.shift();
    if (!next) {
      this.isAssistantSpeaking = false;
      return false;
    }
    this.isAssistantSpeaking = true;
    this.outboundFramesCount += 1;
    this.callbacks.onOutboundFrameForCaller(next);
    if (this.outboundQueue.length === 0) {
      this.isAssistantSpeaking = false;
    }
    return true;
  }

  drainAllOutboundFrames(): number {
    let sent = 0;
    while (this.flushOneOutboundFrame()) {
      sent += 1;
    }
    return sent;
  }

  clearOutboundQueue(): void {
    this.outboundQueue = [];
    this.outboundRemainder = Buffer.alloc(0);
    this.isAssistantSpeaking = false;
    this.callbacks.onClearCallerBuffer?.();
  }

  getStats(): {
    inboundFrames: number;
    outboundFrames: number;
    queuedOutboundFrames: number;
    bargeInCount: number;
    isAssistantSpeaking: boolean;
  } {
    return {
      inboundFrames: this.inboundFramesCount,
      outboundFrames: this.outboundFramesCount,
      queuedOutboundFrames: this.outboundQueue.length,
      bargeInCount: this.bargeInCount,
      isAssistantSpeaking: this.isAssistantSpeaking,
    };
  }

  close(): void {
    this.closed = true;
    if (this.framePacerTimer) {
      clearInterval(this.framePacerTimer);
      this.framePacerTimer = null;
    }
    this.clearOutboundQueue();
    this.vad.reset();
  }
}
