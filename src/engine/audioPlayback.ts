import type { Layer, MediaItem } from '../types/editor';
import { evaluateAnimatedProperty } from './keyframes';
import { canUseAudioContext, clampAudioSchedule } from './stateGuards';

export class CompositionAudioEngine {
  private ctx: AudioContext | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private reversedBufferCache = new Map<string, AudioBuffer>();
  private activeNodes: AudioBufferSourceNode[] = [];
  private masterGain: GainNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;
  private analyserBuffer: Uint8Array | null = null;
  private currentLevels = { left: 0, right: 0, peak: 0 };

  private async ensureContext(): Promise<AudioContext | null> {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx || !canUseAudioContext(this.ctx.state, 'use')) {
        this.ctx = null;
        this.masterGain = null;
        this.masterAnalyser = null;
        const AC =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AC) {
          this.ctx = new AC();
          this.masterGain = this.ctx.createGain();
          this.masterAnalyser = this.ctx.createAnalyser();
          this.masterAnalyser.fftSize = 64;
          this.masterAnalyser.smoothingTimeConstant = 0.8;
          this.analyserBuffer = new Uint8Array(this.masterAnalyser.frequencyBinCount);
          this.masterGain.connect(this.masterAnalyser);
          this.masterAnalyser.connect(this.ctx.destination);
        }
      }
      if (this.ctx && canUseAudioContext(this.ctx.state, 'resume')) {
        await this.ctx.resume().catch(() => {});
      }
      return this.ctx && canUseAudioContext(this.ctx.state, 'use') ? this.ctx : null;
    } catch {
      return null;
    }
  }

  getAudioLevels(): { left: number; right: number; peak: number } {
    if (!this.masterAnalyser || !this.analyserBuffer || this.activeNodes.length === 0) {
      // Smooth decay when quiet or stopped
      this.currentLevels.left = Math.max(0, this.currentLevels.left * 0.85 - 0.01);
      this.currentLevels.right = Math.max(0, this.currentLevels.right * 0.85 - 0.01);
      this.currentLevels.peak = Math.max(0, this.currentLevels.peak * 0.88 - 0.01);
      return { ...this.currentLevels };
    }

    try {
      this.masterAnalyser.getByteFrequencyData(
        this.analyserBuffer as unknown as Uint8Array<ArrayBuffer>
      );
      let sum = 0;
      let peakVal = 0;
      const len = this.analyserBuffer.length;
      if (len === 0) return { ...this.currentLevels };
      for (let i = 0; i < len; i++) {
        const v = this.analyserBuffer[i] / 255;
        sum += v * v;
        if (v > peakVal) peakVal = v;
      }
      const rms = Math.min(1, Math.sqrt(sum / len) * 1.8);
      // Subtle stereo offset variation for visual interest
      const leftVal = Math.min(1, Math.max(0, rms * (0.95 + 0.1 * Math.sin(Date.now() / 80))));
      const rightVal = Math.min(1, Math.max(0, rms * (0.95 + 0.1 * Math.cos(Date.now() / 80))));

      this.currentLevels.left = Math.max(leftVal, this.currentLevels.left * 0.7);
      this.currentLevels.right = Math.max(rightVal, this.currentLevels.right * 0.7);
      this.currentLevels.peak = Math.max(peakVal, this.currentLevels.peak * 0.92);
    } catch {
      // ignore closed/unavailable analyser errors
    }

    return { ...this.currentLevels };
  }

  private getReversedBuffer(ctx: AudioContext, mediaId: string, source: AudioBuffer): AudioBuffer {
    const cached = this.reversedBufferCache.get(mediaId);
    if (cached && cached.length === source.length) return cached;
    const rev = ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
    for (let ch = 0; ch < source.numberOfChannels; ch++) {
      const srcData = source.getChannelData(ch);
      const dstData = rev.getChannelData(ch);
      const n = srcData.length;
      for (let i = 0; i < n; i++) {
        dstData[i] = srcData[n - 1 - i];
      }
    }
    this.reversedBufferCache.set(mediaId, rev);
    return rev;
  }

  async preloadMediaAudio(media: MediaItem): Promise<void> {
    const ctx = await this.ensureContext();
    if (!ctx || !canUseAudioContext(ctx.state, 'use') || this.bufferCache.has(media.id) || media.missing || !media.url) {
      return;
    }
    try {
      const res = await fetch(media.url);
      if (!res.ok) return;
      const buf = await res.arrayBuffer();
      if (!canUseAudioContext(ctx.state, 'use')) return;
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      this.bufferCache.set(media.id, decoded);
    } catch {
      // non-fatal
    }
  }

  stopAll(): void {
    for (const node of this.activeNodes) {
      try {
        node.onended = null;
        node.stop();
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeNodes = [];
  }

  async startAt(layers: Layer[], mediaMap: Map<string, MediaItem>, playheadSec: number): Promise<void> {
    this.stopAll();
    const ctx = await this.ensureContext();
    if (!ctx || !Number.isFinite(playheadSec)) return;

    const audioLayers = layers.filter(
      (l) => l.type === 'audio' && l.visible && !l.audio.muted && l.mediaId
    );
    const anySolo = audioLayers.some((l) => l.audio.solo || l.solo);

    for (const layer of audioLayers) {
      if (anySolo && !layer.audio.solo && !layer.solo) continue;
      const inPoint = Number.isFinite(layer.inPoint) ? layer.inPoint : 0;
      const outPoint = Number.isFinite(layer.outPoint) ? layer.outPoint : inPoint;
      const startTime = Number.isFinite(layer.startTime) ? layer.startTime : inPoint;
      if (playheadSec >= outPoint || outPoint <= inPoint) continue;

      const media = mediaMap.get(layer.mediaId!);
      if (!media || media.missing) continue;
      if (!this.bufferCache.has(media.id)) {
        await this.preloadMediaAudio(media);
      }
      const forwardBuffer = this.bufferCache.get(media.id);
      if (!forwardBuffer || !Number.isFinite(forwardBuffer.duration) || forwardBuffer.duration <= 0) {
        continue;
      }

      try {
        const rawSpeed = layer.timeRemap.enabled
          ? layer.properties.speed?.keyframes.length
            ? evaluateAnimatedProperty(layer.properties.speed, Math.max(inPoint, playheadSec))
            : layer.timeRemap.speed
          : 1;
        const isReversed = (rawSpeed < 0) !== Boolean(layer.timeRemap.reverse);
        const absSpeed = Math.max(
          0.25,
          Math.min(4, Number.isFinite(Math.abs(rawSpeed)) && Math.abs(rawSpeed) > 0 ? Math.abs(rawSpeed) : 1)
        );

        const buffer = isReversed
          ? this.getReversedBuffer(ctx, media.id, forwardBuffer)
          : forwardBuffer;

        const src = ctx.createBufferSource();
        src.buffer = buffer;
        if (layer.timeRemap.enabled) {
          src.playbackRate.value = absSpeed;
        }

        const gain = ctx.createGain();
        const rawVol = Number.isFinite(layer.audio.volume) ? layer.audio.volume : 100;
        const targetVol = Math.max(0, Math.min(2, rawVol / 100));
        const fadeIn = Math.max(0, Number.isFinite(layer.audio.fadeIn) ? layer.audio.fadeIn : 0);
        const fadeOut = Math.max(0, Number.isFinite(layer.audio.fadeOut) ? layer.audio.fadeOut : 0);

        const now = ctx.currentTime;
        const delay = Math.max(0, inPoint - playheadSec);
        const clipSpan = Math.max(0.05, outPoint - inPoint);
        const elapsedInClip = Math.max(0, playheadSec - startTime);
        const maxReverseOffset = Math.max(0, buffer.duration - 0.05);
        const offset = isReversed
          ? Math.max(
              0,
              Math.min(maxReverseOffset, buffer.duration - clipSpan * absSpeed + elapsedInClip * absSpeed)
            )
          : Math.max(0, elapsedInClip * absSpeed);
        const remaining = Math.max(0.05, outPoint - Math.max(playheadSec, inPoint));

        const startAtCtx = now + delay;
        const endAtCtx = startAtCtx + remaining;

        gain.gain.setValueAtTime(
          fadeIn > 0 && playheadSec <= inPoint + fadeIn ? 0 : targetVol,
          startAtCtx
        );
        if (fadeIn > 0 && playheadSec < inPoint + fadeIn) {
          const fadeInTargetTime = Math.max(startAtCtx, now + Math.max(0, inPoint + fadeIn - playheadSec));
          gain.gain.linearRampToValueAtTime(targetVol, Math.min(endAtCtx, fadeInTargetTime));
        }
        if (fadeOut > 0 && remaining > fadeOut) {
          const fadeOutStartTime = Math.max(startAtCtx, endAtCtx - fadeOut);
          gain.gain.setValueAtTime(targetVol, fadeOutStartTime);
          gain.gain.linearRampToValueAtTime(0, endAtCtx);
        }

        src.connect(gain).connect(this.masterGain || ctx.destination);
        const sched = clampAudioSchedule(startAtCtx, offset, remaining * absSpeed, buffer.duration);
        if (sched.valid && canUseAudioContext(ctx.state, 'use')) {
          src.onended = () => {
            this.activeNodes = this.activeNodes.filter((n) => n !== src);
            try {
              src.disconnect();
              gain.disconnect();
            } catch {
              // ignore
            }
          };
          src.start(sched.startAt, sched.offset, sched.duration);
          this.activeNodes.push(src);
        } else {
          src.disconnect();
          gain.disconnect();
        }
      } catch {
        // Non-fatal audio scheduling error for individual layer
      }
    }
  }
}
