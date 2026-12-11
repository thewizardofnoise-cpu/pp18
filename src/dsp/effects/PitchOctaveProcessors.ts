import { BiquadFilter } from '../filters/BiquadFilter';
import type { StereoSamplePair } from './ProcessorRegistry';

/**
 * Zero-GC dual Hann-windowed delay-line pitch shifter grain engine.
 */
class DualGrainPitchChannel {
  private readonly buf: Float32Array;
  private writeIdx = 0;
  private phase = 0;

  constructor(private readonly sampleRate: number, private readonly grainMs = 42) {
    const maxLen = Math.ceil((sampleRate * 0.14)) + 32;
    this.buf = new Float32Array(maxLen);
  }

  public reset(): void {
    this.buf.fill(0);
    this.writeIdx = 0;
    this.phase = 0;
  }

  private readLinear(delaySamp: number): number {
    const len = this.buf.length;
    let rp = this.writeIdx - delaySamp;
    while (rp < 0) rp += len;
    const f = Math.floor(rp);
    const i0 = f % len;
    const i1 = (i0 + 1) % len;
    const frac = rp - f;
    return this.buf[i0] + (this.buf[i1] - this.buf[i0]) * frac;
  }

  public processSample(input: number, pitchRatio: number): number {
    const len = this.buf.length;
    this.buf[this.writeIdx] = input;

    const grainSamples = Math.max(128, Math.min(len - 16, (this.grainMs / 1000) * this.sampleRate));
    // Rate of delay change = (1 - pitchRatio) samples per input sample
    const phaseInc = (1 - pitchRatio) / grainSamples;
    this.phase = (this.phase + phaseInc) % 1;
    if (this.phase < 0) this.phase += 1;

    const pA = this.phase;
    const pB = (pA + 0.5) % 1;

    const dA = 4 + pA * grainSamples;
    const dB = 4 + pB * grainSamples;

    const wA = 0.5 * (1 - Math.cos(2 * Math.PI * pA));
    const wB = 0.5 * (1 - Math.cos(2 * Math.PI * pB));

    const out = this.readLinear(dA) * wA + this.readLinear(dB) * wB;
    this.writeIdx = (this.writeIdx + 1) % len;
    return out;
  }
}

/**
 * 1. BOSS OC-2 Octave (1982) — Monophonic analog flip-flop -1 & -2 octave divider.
 */
export class BossOc2OctaveDsp {
  private readonly trackLpL: BiquadFilter;
  private readonly trackLpR: BiquadFilter;
  private readonly outLpL: BiquadFilter;
  private readonly outLpR: BiquadFilter;
  private prevSignL = false;
  private prevSignR = false;
  private div2L = 1;
  private div2R = 1;
  private div4CountL = 0;
  private div4CountR = 0;
  private div4L = 1;
  private div4R = 1;
  private envL = 0;
  private envR = 0;

  constructor(sampleRate: number) {
    this.trackLpL = new BiquadFilter(sampleRate);
    this.trackLpR = new BiquadFilter(sampleRate);
    this.outLpL = new BiquadFilter(sampleRate);
    this.outLpR = new BiquadFilter(sampleRate);

    this.trackLpL.setParameters('lowpass', 380, 0.707, 0, true);
    this.trackLpR.setParameters('lowpass', 380, 0.707, 0, true);
    this.outLpL.setParameters('lowpass', 240, 0.75, 0, true);
    this.outLpR.setParameters('lowpass', 240, 0.75, 0, true);
  }

  public reset(): void {
    this.trackLpL.resetState();
    this.trackLpR.resetState();
    this.outLpL.resetState();
    this.outLpR.resetState();
    this.prevSignL = false;
    this.prevSignR = false;
    this.div2L = 1;
    this.div2R = 1;
    this.div4CountL = 0;
    this.div4CountR = 0;
    this.div4L = 1;
    this.div4R = 1;
    this.envL = 0;
    this.envR = 0;
  }

  private stepChannel(sample: number, isLeft: boolean, direct: number, oct1: number, oct2: number): number {
    const tracked = isLeft ? this.trackLpL.processSample(sample) : this.trackLpR.processSample(sample);
    const absVal = Math.abs(tracked);
    const env = isLeft
      ? (this.envL += (absVal - this.envL) * 0.02)
      : (this.envR += (absVal - this.envR) * 0.02);

    const sign = tracked >= 0;
    if (isLeft) {
      if (sign && !this.prevSignL) {
        this.div2L = -this.div2L;
        this.div4CountL = (this.div4CountL + 1) % 2;
        if (this.div4CountL === 0) this.div4L = -this.div4L;
      }
      this.prevSignL = sign;
      const rawSub = (this.div2L * oct1 + this.div4L * oct2) * env * 1.45;
      const smoothSub = this.outLpL.processSample(rawSub);
      return sample * direct + smoothSub;
    } else {
      if (sign && !this.prevSignR) {
        this.div2R = -this.div2R;
        this.div4CountR = (this.div4CountR + 1) % 2;
        if (this.div4CountR === 0) this.div4R = -this.div4R;
      }
      this.prevSignR = sign;
      const rawSub = (this.div2R * oct1 + this.div4R * oct2) * env * 1.45;
      const smoothSub = this.outLpR.processSample(rawSub);
      return sample * direct + smoothSub;
    }
  }

  public processMono(sample: number, direct: number, oct1: number, oct2: number): number {
    return this.stepChannel(sample, true, direct, oct1, oct2);
  }

  public process(inL: number, inR: number, direct: number, oct1: number, oct2: number, out: StereoSamplePair): void {
    out.left = this.stepChannel(inL, true, direct, oct1, oct2);
    out.right = this.stepChannel(inR, false, direct, oct1, oct2);
  }
}

/**
 * 2. DigiTech Whammy (1989) — Expression-controlled pitch shifter.
 * Modes: 0=+1 Oct, 1=+2 Oct, 2=-1 Oct, 3=-2 Oct, 4=Dive Bomb (-3 Oct), 5=+5th, 6=Detune
 */
export class DigiTechWhammyDsp {
  private readonly shifterL: DualGrainPitchChannel;
  private readonly shifterR: DualGrainPitchChannel;

  constructor(sampleRate: number) {
    this.shifterL = new DualGrainPitchChannel(sampleRate, 38);
    this.shifterR = new DualGrainPitchChannel(sampleRate, 38);
  }

  public reset(): void {
    this.shifterL.reset();
    this.shifterR.reset();
  }

  private targetSemitones(mode: number): number {
    const m = Math.round(mode);
    switch (m) {
      case 0: return 12; // +1 Oct
      case 1: return 24; // +2 Oct
      case 2: return -12; // -1 Oct
      case 3: return -24; // -2 Oct
      case 4: return -36; // Dive Bomb
      case 5: return 7; // +5th
      default: return 0.35; // Detune ~35 cents
    }
  }

  public processMono(sample: number, mode: number, pedal: number): number {
    const st = this.targetSemitones(mode) * Math.max(0, Math.min(1, pedal));
    const ratio = Math.pow(2, st / 12);
    const shifted = this.shifterL.processSample(sample, ratio);
    const isDetuneOrHarm = Math.round(mode) >= 5;
    return isDetuneOrHarm ? 0.55 * sample + 0.55 * shifted : shifted;
  }

  public process(inL: number, inR: number, mode: number, pedal: number, out: StereoSamplePair): void {
    const st = this.targetSemitones(mode) * Math.max(0, Math.min(1, pedal));
    const ratio = Math.pow(2, st / 12);
    const sL = this.shifterL.processSample(inL, ratio);
    const sR = this.shifterR.processSample(inR, ratio);
    const isDetuneOrHarm = Math.round(mode) >= 5;
    if (isDetuneOrHarm) {
      out.left = 0.55 * inL + 0.55 * sL;
      out.right = 0.55 * inR + 0.55 * sR;
    } else {
      out.left = sL;
      out.right = sR;
    }
  }
}

/**
 * 3. EHX POG (2005) — Polyphonic Octave Generator (Dry, Sub -1 Oct, Octave +1, LP Tone).
 */
export class EhxPogDsp {
  private readonly subL: DualGrainPitchChannel;
  private readonly subR: DualGrainPitchChannel;
  private readonly upL: DualGrainPitchChannel;
  private readonly upR: DualGrainPitchChannel;
  private readonly toneL: BiquadFilter;
  private readonly toneR: BiquadFilter;
  private lastToneHz = -1;

  constructor(sampleRate: number) {
    this.subL = new DualGrainPitchChannel(sampleRate, 46);
    this.subR = new DualGrainPitchChannel(sampleRate, 46);
    this.upL = new DualGrainPitchChannel(sampleRate, 36);
    this.upR = new DualGrainPitchChannel(sampleRate, 36);
    this.toneL = new BiquadFilter(sampleRate);
    this.toneR = new BiquadFilter(sampleRate);
    this.configure(5800, true);
  }

  public configure(lpToneHz: number, immediate = false): void {
    if (!immediate && Math.abs(lpToneHz - this.lastToneHz) < 15) return;
    this.lastToneHz = lpToneHz;
    this.toneL.setParameters('lowpass', lpToneHz, 0.707, 0, immediate);
    this.toneR.setParameters('lowpass', lpToneHz, 0.707, 0, immediate);
  }

  public reset(): void {
    this.subL.reset();
    this.subR.reset();
    this.upL.reset();
    this.upR.reset();
    this.toneL.resetState();
    this.toneR.resetState();
  }

  public processMono(sample: number, dryLvl: number, subOct: number, octUp: number): number {
    const sSub = this.subL.processSample(sample, 0.5);
    const sUp = this.upL.processSample(sample, 2.0);
    const octSum = this.toneL.processSample(sSub * subOct + sUp * octUp);
    return sample * dryLvl + octSum;
  }

  public process(inL: number, inR: number, dryLvl: number, subOct: number, octUp: number, out: StereoSamplePair): void {
    const sSubL = this.subL.processSample(inL, 0.5);
    const sSubR = this.subR.processSample(inR, 0.5);
    const sUpL = this.upL.processSample(inL, 2.0);
    const sUpR = this.upR.processSample(inR, 2.0);
    out.left = inL * dryLvl + this.toneL.processSample(sSubL * subOct + sUpL * octUp);
    out.right = inR * dryLvl + this.toneR.processSample(sSubR * subOct + sUpR * octUp);
  }
}

/**
 * 4. BOSS PS-5 Super Shifter (1999) — Chosen single PS model (PS-2 & PS-3 excluded).
 * Modes: 0=Pitch Shifter (-24..+24 st), 1=Harmonist (Dry+Shifted), 2=Detune, 3=Flutter/T.Arm
 */
export class BossPs5SuperShifterDsp {
  private readonly shifterL: DualGrainPitchChannel;
  private readonly shifterR: DualGrainPitchChannel;
  private flutterPhase = 0;

  constructor(private readonly sampleRate: number) {
    this.shifterL = new DualGrainPitchChannel(sampleRate, 40);
    this.shifterR = new DualGrainPitchChannel(sampleRate, 40);
  }

  public reset(): void {
    this.shifterL.reset();
    this.shifterR.reset();
    this.flutterPhase = 0;
  }

  private computeRatios(mode: number, pitchSt: number, flutterSpeed: number): [number, number] {
    const m = Math.round(mode);
    if (m === 2) {
      // Detune ±cents
      const cents = Math.max(0.05, Math.abs(pitchSt) * 0.03 + 0.18);
      return [Math.pow(2, -cents / 12), Math.pow(2, cents / 12)];
    }
    if (m === 3) {
      // T.Arm / Flutter pitch vibrato sweep
      this.flutterPhase += (2 * Math.PI * (2.0 + flutterSpeed * 12.0)) / this.sampleRate;
      if (this.flutterPhase > 2 * Math.PI) this.flutterPhase -= 2 * Math.PI;
      const modSt = pitchSt * (0.5 + 0.5 * Math.sin(this.flutterPhase));
      const r = Math.pow(2, modSt / 12);
      return [r, r];
    }
    const r = Math.pow(2, pitchSt / 12);
    return [r, r];
  }

  public processMono(sample: number, mode: number, pitchSt: number, balance: number, flutterSpeed: number): number {
    const [rL] = this.computeRatios(mode, pitchSt, flutterSpeed);
    const shifted = this.shifterL.processSample(sample, rL);
    const m = Math.round(mode);
    const bal = Math.max(0, Math.min(1, balance));
    if (m === 1 || m === 2) {
      return sample * (1 - bal * 0.5) + shifted * bal;
    }
    return sample * (1 - bal) + shifted * bal;
  }

  public process(
    inL: number,
    inR: number,
    mode: number,
    pitchSt: number,
    balance: number,
    flutterSpeed: number,
    out: StereoSamplePair
  ): void {
    const [rL, rR] = this.computeRatios(mode, pitchSt, flutterSpeed);
    const sL = this.shifterL.processSample(inL, rL);
    const sR = this.shifterR.processSample(inR, rR);
    const m = Math.round(mode);
    const bal = Math.max(0, Math.min(1, balance));
    if (m === 1 || m === 2) {
      out.left = inL * (1 - bal * 0.5) + sL * bal;
      out.right = inR * (1 - bal * 0.5) + sR * bal;
    } else {
      out.left = inL * (1 - bal) + sL * bal;
      out.right = inR * (1 - bal) + sR * bal;
    }
  }
}
