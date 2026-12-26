/**
 * Pure TypeScript real-time telephony audio DSP utilities.
 * Supports ITU-T G.711 mu-law, G.711 A-law, PCM16 LE, resampling (8kHz/16kHz/24kHz),
 * 20ms frame chunking, WAV wrapping, and energy-based Voice Activity Detection (VAD).
 */

export type AudioCodec = 'mulaw' | 'alaw' | 'pcm16';

export interface AudioFormat {
  codec: AudioCodec;
  sampleRate: number;
  channels: 1;
}

// ---- ITU-T G.711 mu-law ----
const MULAW_BIAS = 0x84;
const MULAW_CLIP = 32635;

const MULAW_DECODE_TABLE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  const mu = ~i & 0xff;
  const sign = mu & 0x80;
  const exponent = (mu >> 4) & 0x07;
  const mantissa = mu & 0x0f;
  let sample = ((mantissa << 3) + MULAW_BIAS) << exponent;
  sample -= MULAW_BIAS;
  MULAW_DECODE_TABLE[i] = sign !== 0 ? -sample : sample;
}

export function pcm16SampleToMulaw(sample: number): number {
  let s = Math.max(-32768, Math.min(32767, Math.round(sample)));
  let sign = 0;
  if (s < 0) {
    sign = 0x80;
    s = -s;
  }
  if (s > MULAW_CLIP) s = MULAW_CLIP;
  s += MULAW_BIAS;

  let exponent = 7;
  for (let expMask = 0x4000; (s & expMask) === 0 && exponent > 0; expMask >>= 1) {
    exponent -= 1;
  }
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

export function decodeMulaw(mulawBytes: Uint8Array): Int16Array {
  const out = new Int16Array(mulawBytes.length);
  for (let i = 0; i < mulawBytes.length; i++) {
    out[i] = MULAW_DECODE_TABLE[mulawBytes[i]];
  }
  return out;
}

export function encodeMulaw(pcm: Int16Array): Uint8Array {
  const out = new Uint8Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    out[i] = pcm16SampleToMulaw(pcm[i]);
  }
  return out;
}

// ---- ITU-T G.711 A-law ----
const ALAW_DECODE_TABLE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  const a = i ^ 0x55;
  const sign = a & 0x80;
  const exponent = (a & 0x70) >> 4;
  let value = (a & 0x0f) << 4;
  value += exponent === 0 ? 8 : 0x108;
  if (exponent > 1) value <<= exponent - 1;
  ALAW_DECODE_TABLE[i] = sign !== 0 ? value : -value;
}

export function pcm16SampleToAlaw(sample: number): number {
  let s = Math.max(-32768, Math.min(32767, Math.round(sample)));
  let mask = 0xd5;
  if (s >= 0) {
    mask = 0x55;
  } else {
    s = -s - 1;
    if (s < 0) s = 0;
  }
  if (s > 32767) s = 32767;

  let seg = 0;
  if (s >= 256) {
    let val = s >> 8;
    seg = 1;
    while (val > 1 && seg < 7) {
      val >>= 1;
      seg += 1;
    }
  }
  const aval = (seg << 4) | ((s >> (seg === 0 ? 4 : seg + 3)) & 0x0f);
  return (aval ^ mask) & 0xff;
}

export function decodeAlaw(alawBytes: Uint8Array): Int16Array {
  const out = new Int16Array(alawBytes.length);
  for (let i = 0; i < alawBytes.length; i++) {
    out[i] = ALAW_DECODE_TABLE[alawBytes[i]];
  }
  return out;
}

export function encodeAlaw(pcm: Int16Array): Uint8Array {
  const out = new Uint8Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    out[i] = pcm16SampleToAlaw(pcm[i]);
  }
  return out;
}

// ---- PCM16 LE <-> Buffer helpers ----
export function bufferToPcm16(buf: Buffer | Uint8Array): Int16Array {
  const usableBytes = buf.byteLength - (buf.byteLength % 2);
  const out = new Int16Array(usableBytes / 2);
  for (let i = 0; i < out.length; i++) {
    const lo = buf[i * 2];
    const hi = buf[i * 2 + 1];
    let val = lo | (hi << 8);
    if (val & 0x8000) val -= 0x10000;
    out[i] = val;
  }
  return out;
}

export function pcm16ToBuffer(pcm: Int16Array): Buffer {
  const buf = Buffer.allocUnsafe(pcm.length * 2);
  for (let i = 0; i < pcm.length; i++) {
    buf.writeInt16LE(pcm[i], i * 2);
  }
  return buf;
}

// ---- Linear Interpolation Resampler ----
export function resamplePcm16(input: Int16Array, fromRate: number, toRate: number): Int16Array {
  if (fromRate === toRate || input.length === 0) return input;
  if (fromRate <= 0 || toRate <= 0) {
    throw new Error(`Invalid sample rates: from=${fromRate}, to=${toRate}`);
  }
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input[idx];
    const s1 = idx + 1 < input.length ? input[idx + 1] : s0;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(s0 + (s1 - s0) * frac)));
  }
  return out;
}

/**
 * Converts audio bytes from any supported source format into any target format.
 */
export function transcodeAudio(
  input: Buffer | Uint8Array,
  from: AudioFormat,
  to: AudioFormat
): Buffer {
  if (input.byteLength === 0) return Buffer.alloc(0);

  let pcm: Int16Array;
  if (from.codec === 'mulaw') {
    pcm = decodeMulaw(input);
  } else if (from.codec === 'alaw') {
    pcm = decodeAlaw(input);
  } else {
    pcm = bufferToPcm16(input);
  }

  if (from.sampleRate !== to.sampleRate) {
    pcm = resamplePcm16(pcm, from.sampleRate, to.sampleRate);
  }

  if (to.codec === 'mulaw') {
    return Buffer.from(encodeMulaw(pcm));
  }
  if (to.codec === 'alaw') {
    return Buffer.from(encodeAlaw(pcm));
  }
  return pcm16ToBuffer(pcm);
}

/**
 * Returns the byte size of one frame of given duration (default 20ms).
 */
export function frameSizeBytes(format: AudioFormat, frameDurationMs = 20): number {
  const samples = Math.round((format.sampleRate * frameDurationMs) / 1000);
  return format.codec === 'pcm16' ? samples * 2 : samples;
}

/**
 * Slices a buffer into fixed-size telephony frames (keeping leftover tail if requested).
 */
export function chunkAudioFrames(
  data: Buffer,
  frameBytes: number
): { frames: Buffer[]; remainder: Buffer } {
  if (frameBytes <= 0 || data.length === 0) {
    return { frames: [], remainder: data };
  }
  const frames: Buffer[] = [];
  let offset = 0;
  while (offset + frameBytes <= data.length) {
    frames.push(data.subarray(offset, offset + frameBytes));
    offset += frameBytes;
  }
  return {
    frames,
    remainder: offset < data.length ? data.subarray(offset) : Buffer.alloc(0),
  };
}

/**
 * Wraps headerless PCM16 LE mono samples in a standard 44-byte RIFF WAV container.
 */
export function pcm16ToWav(pcmBuffer: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

/**
 * Computes normalized RMS energy [0..1] for PCM16 audio.
 */
export function computePcm16Rms(pcm: Int16Array): number {
  if (pcm.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < pcm.length; i++) {
    const s = pcm[i] / 32768;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / pcm.length);
}

/**
 * Stateful energy-based Voice Activity Detector (VAD) for real-time barge-in
 * and end-of-turn silence detection.
 */
export class EnergyVad {
  private readonly threshold: number;
  private readonly minSpeechFrames: number;
  private readonly silenceFramesToEnd: number;
  private activeSpeechFrames = 0;
  private trailingSilenceFrames = 0;
  private speaking = false;

  constructor(options?: {
    threshold?: number;
    minSpeechFrames?: number;
    silenceFramesToEnd?: number;
  }) {
    this.threshold = options?.threshold ?? 0.025;
    this.minSpeechFrames = options?.minSpeechFrames ?? 3; // ~60ms at 20ms frames
    this.silenceFramesToEnd = options?.silenceFramesToEnd ?? 25; // ~500ms at 20ms frames
  }

  process(pcm: Int16Array): {
    rms: number;
    isSpeechFrame: boolean;
    speechStarted: boolean;
    speechEnded: boolean;
    speaking: boolean;
  } {
    const rms = computePcm16Rms(pcm);
    const isSpeechFrame = rms >= this.threshold;
    let speechStarted = false;
    let speechEnded = false;

    if (isSpeechFrame) {
      this.activeSpeechFrames += 1;
      this.trailingSilenceFrames = 0;
      if (!this.speaking && this.activeSpeechFrames >= this.minSpeechFrames) {
        this.speaking = true;
        speechStarted = true;
      }
    } else if (this.speaking) {
      this.trailingSilenceFrames += 1;
      if (this.trailingSilenceFrames >= this.silenceFramesToEnd) {
        this.speaking = false;
        this.activeSpeechFrames = 0;
        this.trailingSilenceFrames = 0;
        speechEnded = true;
      }
    } else {
      this.activeSpeechFrames = 0;
    }

    return {
      rms,
      isSpeechFrame,
      speechStarted,
      speechEnded,
      speaking: this.speaking,
    };
  }

  reset(): void {
    this.activeSpeechFrames = 0;
    this.trailingSilenceFrames = 0;
    this.speaking = false;
  }
}

export function generateSyntheticSinePcm16(
  frequencyHz: number,
  sampleRate: number,
  durationMs: number,
  amplitude = 0.4
): Int16Array {
  const samples = Math.round((sampleRate * durationMs) / 1000);
  const out = new Int16Array(samples);
  const amp = Math.max(0, Math.min(1, amplitude)) * 32767;
  for (let i = 0; i < samples; i++) {
    out[i] = Math.round(Math.sin((2 * Math.PI * frequencyHz * i) / sampleRate) * amp);
  }
  return out;
}
