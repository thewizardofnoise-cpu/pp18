import { BiquadFilter } from '../filters/BiquadFilter';
import { NOMINAL_0VU_INTERNAL } from '../preamps/TascamPreamp';
import type { StereoSamplePair } from './ProcessorRegistry';

function softClip(x: number, knee = 1.0): number {
  const ax = Math.abs(x);
  if (ax < 1e-12) return 0;
  return Math.tanh(x * knee) / Math.tanh(knee);
}

function diodeAsymClip(x: number, posDrive: number, negDrive: number): number {
  return x >= 0 ? Math.tanh(x * posDrive) : Math.tanh(x * negDrive);
}

class StereoDcBlocker {
  private readonly pole: number;
  private x1L = 0;
  private y1L = 0;
  private x1R = 0;
  private y1R = 0;

  constructor(sampleRate: number, cutoffHz = 8) {
    this.pole = Math.exp((-2 * Math.PI * cutoffHz) / Math.max(1000, sampleRate));
  }

  public reset(): void {
    this.x1L = 0;
    this.y1L = 0;
    this.x1R = 0;
    this.y1R = 0;
  }

  public processL(x: number): number {
    const y = x - this.x1L + this.pole * this.y1L;
    this.x1L = x;
    this.y1L = y;
    return y;
  }

  public processR(x: number): number {
    const y = x - this.x1R + this.pole * this.y1R;
    this.x1R = x;
    this.y1R = y;
    return y;
  }
}

/**
 * 1. ProCo RAT (1979) — LM308 op-amp hard silicon distortion + reverse-acting Filter.
 */
export class ProCoRatDsp {
  private readonly hpPreL: BiquadFilter;
  private readonly hpPreR: BiquadFilter;
  private readonly midPushL: BiquadFilter;
  private readonly midPushR: BiquadFilter;
  private readonly postFilterL: BiquadFilter;
  private readonly postFilterR: BiquadFilter;
  private lastFilterTone = -1;

  constructor(private readonly sampleRate: number) {
    this.hpPreL = new BiquadFilter(sampleRate);
    this.hpPreR = new BiquadFilter(sampleRate);
    this.midPushL = new BiquadFilter(sampleRate);
    this.midPushR = new BiquadFilter(sampleRate);
    this.postFilterL = new BiquadFilter(sampleRate);
    this.postFilterR = new BiquadFilter(sampleRate);

    this.hpPreL.setParameters('highpass', 75, 0.707, 0, true);
    this.hpPreR.setParameters('highpass', 75, 0.707, 0, true);
    this.midPushL.setParameters('peaking', 980, 1.1, 4.5, true);
    this.midPushR.setParameters('peaking', 980, 1.1, 4.5, true);
    this.configure(0.38, true);
  }

  public configure(filterControl: number, immediate = false): void {
    const fc = Math.max(0, Math.min(1, filterControl));
    if (!immediate && Math.abs(fc - this.lastFilterTone) < 0.005) return;
    this.lastFilterTone = fc;
    // Classic RAT Filter: 0 = bright (~9.5 kHz), 1 = dark wooly (~580 Hz)
    const cutoffHz = 9500 * Math.pow(580 / 9500, fc);
    this.postFilterL.setParameters('lowpass', cutoffHz, 0.75, 0, immediate);
    this.postFilterR.setParameters('lowpass', cutoffHz, 0.75, 0, immediate);
  }

  public reset(): void {
    this.hpPreL.resetState();
    this.hpPreR.resetState();
    this.midPushL.resetState();
    this.midPushR.resetState();
    this.postFilterL.resetState();
    this.postFilterR.resetState();
  }

  public processMono(sample: number, dist: number, levelDb: number): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const pre = this.midPushL.processSample(this.hpPreL.processSample(sample));
    const driven = (pre / ref) * (1.5 + dist * 28.0);
    // Hard silicon diode wall + LM308 slew soft edge
    const hard = Math.max(-0.92, Math.min(0.92, driven * 0.75));
    const clipped = 0.65 * Math.tanh(driven) + 0.35 * Math.tanh(hard * 2.2);
    const filtered = this.postFilterL.processSample(clipped * ref * 0.9);
    return filtered * Math.pow(10, levelDb / 20);
  }

  public process(inL: number, inR: number, dist: number, levelDb: number, out: StereoSamplePair): void {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const gain = 1.5 + dist * 28.0;
    const trim = Math.pow(10, levelDb / 20);

    const dL = (this.midPushL.processSample(this.hpPreL.processSample(inL)) / ref) * gain;
    const hL = Math.max(-0.92, Math.min(0.92, dL * 0.75));
    out.left = this.postFilterL.processSample((0.65 * Math.tanh(dL) + 0.35 * Math.tanh(hL * 2.2)) * ref * 0.9) * trim;

    const dR = (this.midPushR.processSample(this.hpPreR.processSample(inR)) / ref) * gain;
    const hR = Math.max(-0.92, Math.min(0.92, dR * 0.75));
    out.right = this.postFilterR.processSample((0.65 * Math.tanh(dR) + 0.35 * Math.tanh(hR * 2.2)) * ref * 0.9) * trim;
  }
}

/**
 * 2. BOSS SD-1 (1981) — Asymmetric diode overdrive with focused midrange.
 */
export class BossSd1Dsp {
  private readonly preHpL: BiquadFilter;
  private readonly preHpR: BiquadFilter;
  private readonly midL: BiquadFilter;
  private readonly midR: BiquadFilter;
  private readonly toneL: BiquadFilter;
  private readonly toneR: BiquadFilter;
  private readonly dcBlocker: StereoDcBlocker;
  private lastTone = -1;

  constructor(sampleRate: number) {
    this.preHpL = new BiquadFilter(sampleRate);
    this.preHpR = new BiquadFilter(sampleRate);
    this.midL = new BiquadFilter(sampleRate);
    this.midR = new BiquadFilter(sampleRate);
    this.toneL = new BiquadFilter(sampleRate);
    this.toneR = new BiquadFilter(sampleRate);
    this.dcBlocker = new StereoDcBlocker(sampleRate);

    this.preHpL.setParameters('highpass', 110, 0.707, 0, true);
    this.preHpR.setParameters('highpass', 110, 0.707, 0, true);
    this.midL.setParameters('peaking', 780, 0.95, 5.5, true);
    this.midR.setParameters('peaking', 780, 0.95, 5.5, true);
    this.configure(0.55, true);
  }

  public configure(tone: number, immediate = false): void {
    const t = Math.max(0, Math.min(1, tone));
    if (!immediate && Math.abs(t - this.lastTone) < 0.005) return;
    this.lastTone = t;
    const hz = 1200 + t * 5600;
    this.toneL.setParameters('lowpass', hz, 0.707, 0, immediate);
    this.toneR.setParameters('lowpass', hz, 0.707, 0, immediate);
  }

  public reset(): void {
    this.preHpL.resetState();
    this.preHpR.resetState();
    this.midL.resetState();
    this.midR.resetState();
    this.toneL.resetState();
    this.toneR.resetState();
    this.dcBlocker.reset();
  }

  private shapeSample(
    s: number,
    isLeft: boolean,
    preHp: BiquadFilter,
    mid: BiquadFilter,
    tone: BiquadFilter,
    drive: number,
    trim: number
  ): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.6;
    const pre = mid.processSample(preHp.processSample(s));
    const x = (pre / ref) * (1.3 + drive * 12.0);
    // Asymmetric 2:1 diode clipping + slight clean blend inside SD-1 feedback loop
    const asym = diodeAsymClip(x + 0.06, 1.35, 0.85) - diodeAsymClip(0.06, 1.35, 0.85);
    const mixed = asym * 0.8 + Math.tanh(x * 0.3) * 0.2;
    const shaped = tone.processSample(mixed * ref) * trim;
    return isLeft ? this.dcBlocker.processL(shaped) : this.dcBlocker.processR(shaped);
  }

  public processMono(sample: number, drive: number, levelDb: number): number {
    return this.shapeSample(sample, true, this.preHpL, this.midL, this.toneL, drive, Math.pow(10, levelDb / 20));
  }

  public process(inL: number, inR: number, drive: number, levelDb: number, out: StereoSamplePair): void {
    const trim = Math.pow(10, levelDb / 20);
    out.left = this.shapeSample(inL, true, this.preHpL, this.midL, this.toneL, drive, trim);
    out.right = this.shapeSample(inR, false, this.preHpR, this.midR, this.toneR, drive, trim);
  }
}

/**
 * 3. BOSS DS-2 Turbo Distortion (1987) — Turbo I (classic) & Turbo II (fierce mid boost).
 */
export class BossDs2Dsp {
  private readonly turboMidL: BiquadFilter;
  private readonly turboMidR: BiquadFilter;
  private readonly toneL: BiquadFilter;
  private readonly toneR: BiquadFilter;
  private lastMode = -1;
  private lastTone = -1;

  constructor(sampleRate: number) {
    this.turboMidL = new BiquadFilter(sampleRate);
    this.turboMidR = new BiquadFilter(sampleRate);
    this.toneL = new BiquadFilter(sampleRate);
    this.toneR = new BiquadFilter(sampleRate);
    this.configure(0, 0.55, true);
  }

  public configure(turboMode: number, tone: number, immediate = false): void {
    const mode = turboMode >= 0.5 ? 1 : 0;
    const t = Math.max(0, Math.min(1, tone));
    if (!immediate && mode === this.lastMode && Math.abs(t - this.lastTone) < 0.005) return;
    this.lastMode = mode;
    this.lastTone = t;

    const midGain = mode === 1 ? 8.5 : 1.5;
    const midFreq = mode === 1 ? 880 : 1200;
    this.turboMidL.setParameters('peaking', midFreq, mode === 1 ? 1.3 : 0.8, midGain, immediate);
    this.turboMidR.setParameters('peaking', midFreq, mode === 1 ? 1.3 : 0.8, midGain, immediate);
    this.toneL.setParameters('lowpass', 1300 + t * 5900, 0.75, 0, immediate);
    this.toneR.setParameters('lowpass', 1300 + t * 5900, 0.75, 0, immediate);
  }

  public reset(): void {
    this.turboMidL.resetState();
    this.turboMidR.resetState();
    this.toneL.resetState();
    this.toneR.resetState();
  }

  private shapeSample(s: number, mid: BiquadFilter, tone: BiquadFilter, dist: number, mode: number, trim: number): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const pre = mid.processSample(s);
    const gain = (mode >= 0.5 ? 2.4 : 1.8) + dist * 24.0;
    const x = (pre / ref) * gain;
    const clipped = softClip(x, 1.8) * 0.7 + Math.tanh(x * 1.6) * 0.3;
    return tone.processSample(clipped * ref * 0.85) * trim;
  }

  public processMono(sample: number, turboMode: number, dist: number, levelDb: number): number {
    return this.shapeSample(sample, this.turboMidL, this.toneL, dist, turboMode, Math.pow(10, levelDb / 20));
  }

  public process(inL: number, inR: number, turboMode: number, dist: number, levelDb: number, out: StereoSamplePair): void {
    const trim = Math.pow(10, levelDb / 20);
    out.left = this.shapeSample(inL, this.turboMidL, this.toneL, dist, turboMode, trim);
    out.right = this.shapeSample(inR, this.turboMidR, this.toneR, dist, turboMode, trim);
  }
}

/**
 * 4. BOSS HM-2 Heavy Metal (1983) — Extreme clipping + signature Low/High Chainsaw EQ.
 */
export class BossHm2Dsp {
  private readonly lowEqL: BiquadFilter;
  private readonly lowEqR: BiquadFilter;
  private readonly midSawL: BiquadFilter;
  private readonly midSawR: BiquadFilter;
  private readonly highEqL: BiquadFilter;
  private readonly highEqR: BiquadFilter;
  private readonly dcBlocker: StereoDcBlocker;
  private lastLow = -1;
  private lastHigh = -1;

  constructor(sampleRate: number) {
    this.lowEqL = new BiquadFilter(sampleRate);
    this.lowEqR = new BiquadFilter(sampleRate);
    this.midSawL = new BiquadFilter(sampleRate);
    this.midSawR = new BiquadFilter(sampleRate);
    this.highEqL = new BiquadFilter(sampleRate);
    this.highEqR = new BiquadFilter(sampleRate);
    this.dcBlocker = new StereoDcBlocker(sampleRate);
    this.configure(0.85, 0.85, true);
  }

  public configure(lowEq: number, highEq: number, immediate = false): void {
    const l = Math.max(0, Math.min(1, lowEq));
    const h = Math.max(0, Math.min(1, highEq));
    if (!immediate && Math.abs(l - this.lastLow) < 0.005 && Math.abs(h - this.lastHigh) < 0.005) return;
    this.lastLow = l;
    this.lastHigh = h;

    const lowDb = -8 + l * 22; // -8 to +14 dB @ 92 Hz
    const sawDb = -4 + h * 18; // iconic 1.15 kHz HM-2 grind
    const highDb = -8 + h * 20; // high edge @ 3.1 kHz
    this.lowEqL.setParameters('peaking', 92, 0.9, lowDb, immediate);
    this.lowEqR.setParameters('peaking', 92, 0.9, lowDb, immediate);
    this.midSawL.setParameters('peaking', 1150, 1.4, sawDb, immediate);
    this.midSawR.setParameters('peaking', 1150, 1.4, sawDb, immediate);
    this.highEqL.setParameters('peaking', 3100, 1.1, highDb, immediate);
    this.highEqR.setParameters('peaking', 3100, 1.1, highDb, immediate);
  }

  public reset(): void {
    this.lowEqL.resetState();
    this.lowEqR.resetState();
    this.midSawL.resetState();
    this.midSawR.resetState();
    this.highEqL.resetState();
    this.highEqR.resetState();
    this.dcBlocker.reset();
  }

  private shapeSample(
    s: number,
    isLeft: boolean,
    lowF: BiquadFilter,
    sawF: BiquadFilter,
    highF: BiquadFilter,
    dist: number,
    trim: number
  ): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.3;
    const x = (s / ref) * (3.0 + dist * 34.0);
    // Double cascaded hard op-amp clip
    const st1 = Math.tanh(x);
    const st2 = Math.tanh(st1 * 2.4 + 0.04) - Math.tanh(0.04);
    const eq = highF.processSample(sawF.processSample(lowF.processSample(st2 * ref * 0.65)));
    const limited = Math.tanh(eq / (ref * 2.4)) * (ref * 2.4) * trim;
    return isLeft ? this.dcBlocker.processL(limited) : this.dcBlocker.processR(limited);
  }

  public processMono(sample: number, dist: number, levelDb: number): number {
    return this.shapeSample(sample, true, this.lowEqL, this.midSawL, this.highEqL, dist, Math.pow(10, levelDb / 20));
  }

  public process(inL: number, inR: number, dist: number, levelDb: number, out: StereoSamplePair): void {
    const trim = Math.pow(10, levelDb / 20);
    out.left = this.shapeSample(inL, true, this.lowEqL, this.midSawL, this.highEqL, dist, trim);
    out.right = this.shapeSample(inR, false, this.lowEqR, this.midSawR, this.highEqR, dist, trim);
  }
}

/**
 * 5. EHX Russian Big Muff (1990) — Dense green-Russian fuzz, abundant bass, long sustain, scoop Tone.
 */
export class EhxRussianBigMuffDsp {
  private readonly lowBoostL: BiquadFilter;
  private readonly lowBoostR: BiquadFilter;
  private readonly toneLpL: BiquadFilter;
  private readonly toneLpR: BiquadFilter;
  private readonly toneHpL: BiquadFilter;
  private readonly toneHpR: BiquadFilter;

  constructor(sampleRate: number) {
    this.lowBoostL = new BiquadFilter(sampleRate);
    this.lowBoostR = new BiquadFilter(sampleRate);
    this.toneLpL = new BiquadFilter(sampleRate);
    this.toneLpR = new BiquadFilter(sampleRate);
    this.toneHpL = new BiquadFilter(sampleRate);
    this.toneHpR = new BiquadFilter(sampleRate);

    this.lowBoostL.setParameters('lowshelf', 140, 0.707, 4.5, true);
    this.lowBoostR.setParameters('lowshelf', 140, 0.707, 4.5, true);
    this.toneLpL.setParameters('lowpass', 480, 0.65, 0, true);
    this.toneLpR.setParameters('lowpass', 480, 0.65, 0, true);
    this.toneHpL.setParameters('highpass', 1250, 0.65, 0, true);
    this.toneHpR.setParameters('highpass', 1250, 0.65, 0, true);
  }

  public reset(): void {
    this.lowBoostL.resetState();
    this.lowBoostR.resetState();
    this.toneLpL.resetState();
    this.toneLpR.resetState();
    this.toneHpL.resetState();
    this.toneHpR.resetState();
  }

  private shapeSample(
    s: number,
    lowB: BiquadFilter,
    lp: BiquadFilter,
    hp: BiquadFilter,
    sustain: number,
    tone: number,
    trim: number
  ): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const bassHeavy = lowB.processSample(s);
    const x1 = (bassHeavy / ref) * (2.5 + sustain * 32.0);
    // Two cascaded Muff clipping gain stages
    const stage1 = Math.tanh(x1);
    const stage2 = Math.tanh(stage1 * (2.6 + sustain * 3.5));
    const lpSig = lp.processSample(stage2);
    const hpSig = hp.processSample(stage2);
    // Passive Muff tone stack crossfade (creates natural midrange scoop at 0.5)
    const t = Math.max(0, Math.min(1, tone));
    const voiced = lpSig * (1 - t) * 1.25 + hpSig * t * 1.15;
    return voiced * ref * 0.9 * trim;
  }

  public processMono(sample: number, sustain: number, tone: number, levelDb: number): number {
    return this.shapeSample(sample, this.lowBoostL, this.toneLpL, this.toneHpL, sustain, tone, Math.pow(10, levelDb / 20));
  }

  public process(inL: number, inR: number, sustain: number, tone: number, levelDb: number, out: StereoSamplePair): void {
    const trim = Math.pow(10, levelDb / 20);
    out.left = this.shapeSample(inL, this.lowBoostL, this.toneLpL, this.toneHpL, sustain, tone, trim);
    out.right = this.shapeSample(inR, this.lowBoostR, this.toneLpR, this.toneHpR, sustain, tone, trim);
  }
}

/**
 * 6. Z.Vex Fuzz Factory (1995) — Experimental oscillating, gated & feedback fuzz.
 */
export class ZvexFuzzFactoryDsp {
  private oscPhase = 0;
  private fbStateL = 0;
  private fbStateR = 0;
  private envL = 0;
  private envR = 0;
  private readonly postToneL: BiquadFilter;
  private readonly postToneR: BiquadFilter;
  private readonly dcBlocker: StereoDcBlocker;

  constructor(private readonly sampleRate: number) {
    this.postToneL = new BiquadFilter(sampleRate);
    this.postToneR = new BiquadFilter(sampleRate);
    this.dcBlocker = new StereoDcBlocker(sampleRate);
    this.postToneL.setParameters('lowpass', 4600, 0.75, 0, true);
    this.postToneR.setParameters('lowpass', 4600, 0.75, 0, true);
  }

  public reset(): void {
    this.oscPhase = 0;
    this.fbStateL = 0;
    this.fbStateR = 0;
    this.envL = 0;
    this.envR = 0;
    this.postToneL.resetState();
    this.postToneR.resetState();
    this.dcBlocker.reset();
  }

  private processChannel(
    s: number,
    isLeft: boolean,
    gate: number,
    comp: number,
    drive: number,
    stab: number,
    trim: number
  ): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const absIn = Math.abs(s) / ref;
    const env = isLeft
      ? (this.envL += (absIn - this.envL) * 0.015)
      : (this.envR += (absIn - this.envR) * 0.015);

    // Starved voltage instability: when stab < 0.75, controllable oscillation/pitch sag appears
    const instability = Math.max(0, 0.78 - stab) / 0.78;
    if (isLeft) {
      const oscHz = 180 + stab * 950 + env * 420;
      this.oscPhase += (2 * Math.PI * oscHz) / this.sampleRate;
      if (this.oscPhase > 2 * Math.PI) this.oscPhase -= 2 * Math.PI;
    }

    const gateThresh = gate * 0.45;
    const gateFactor = gate > 0.05 ? Math.max(0, Math.min(1, (env - gateThresh * 0.5) / Math.max(0.04, gateThresh * 0.6))) : 1;

    const fb = isLeft ? this.fbStateL : this.fbStateR;
    const sag = 1.0 - comp * 0.55 * Math.min(1, env);
    const oscInject = instability * 0.22 * Math.sin(this.oscPhase) * (1 - Math.min(0.85, env * 0.9));
    const gain = 2.0 + drive * 36.0;
    const x = ((s / ref) * sag + fb * (0.35 * instability + 0.12) + oscInject) * gain;
    const fuzzed = diodeAsymClip(x + comp * 0.25, 1.4, 0.9) - diodeAsymClip(comp * 0.25, 1.4, 0.9);
    const gated = fuzzed * (gate > 0.05 ? gateFactor : 1);

    if (isLeft) {
      this.fbStateL = gated * 0.45;
      return this.dcBlocker.processL(this.postToneL.processSample(gated * ref * 0.85) * trim);
    } else {
      this.fbStateR = gated * 0.45;
      return this.dcBlocker.processR(this.postToneR.processSample(gated * ref * 0.85) * trim);
    }
  }

  public processMono(sample: number, gate: number, comp: number, drive: number, stab: number, levelDb: number): number {
    return this.processChannel(sample, true, gate, comp, drive, stab, Math.pow(10, levelDb / 20));
  }

  public process(
    inL: number,
    inR: number,
    gate: number,
    comp: number,
    drive: number,
    stab: number,
    levelDb: number,
    out: StereoSamplePair
  ): void {
    const trim = Math.pow(10, levelDb / 20);
    out.left = this.processChannel(inL, true, gate, comp, drive, stab, trim);
    out.right = this.processChannel(inR, false, gate, comp, drive, stab, trim);
  }
}

/**
 * 7. Marshall ShredMaster (1991) — High-gain British distortion with Bass, Contour, Treble.
 */
export class MarshallShredMasterDsp {
  private readonly bassL: BiquadFilter;
  private readonly bassR: BiquadFilter;
  private readonly contourL: BiquadFilter;
  private readonly contourR: BiquadFilter;
  private readonly trebleL: BiquadFilter;
  private readonly trebleR: BiquadFilter;
  private readonly dcBlocker: StereoDcBlocker;
  private lastBass = -1;
  private lastContour = -1;
  private lastTreble = -1;

  constructor(sampleRate: number) {
    this.bassL = new BiquadFilter(sampleRate);
    this.bassR = new BiquadFilter(sampleRate);
    this.contourL = new BiquadFilter(sampleRate);
    this.contourR = new BiquadFilter(sampleRate);
    this.trebleL = new BiquadFilter(sampleRate);
    this.trebleR = new BiquadFilter(sampleRate);
    this.dcBlocker = new StereoDcBlocker(sampleRate);
    this.configure(0.6, 0.5, 0.6, true);
  }

  public configure(bass: number, contour: number, treble: number, immediate = false): void {
    const b = Math.max(0, Math.min(1, bass));
    const c = Math.max(0, Math.min(1, contour));
    const t = Math.max(0, Math.min(1, treble));
    if (
      !immediate &&
      Math.abs(b - this.lastBass) < 0.005 &&
      Math.abs(c - this.lastContour) < 0.005 &&
      Math.abs(t - this.lastTreble) < 0.005
    ) {
      return;
    }
    this.lastBass = b;
    this.lastContour = c;
    this.lastTreble = t;

    this.bassL.setParameters('lowshelf', 140, 0.707, -6 + b * 14, immediate);
    this.bassR.setParameters('lowshelf', 140, 0.707, -6 + b * 14, immediate);
    // Contour sweeps midrange scoop vs punch
    const contourFreq = 350 + c * 1150;
    const contourGain = 4.5 - c * 14.5;
    this.contourL.setParameters('peaking', contourFreq, 1.1, contourGain, immediate);
    this.contourR.setParameters('peaking', contourFreq, 1.1, contourGain, immediate);
    this.trebleL.setParameters('highshelf', 2800, 0.707, -6 + t * 13, immediate);
    this.trebleR.setParameters('highshelf', 2800, 0.707, -6 + t * 13, immediate);
  }

  public reset(): void {
    this.bassL.resetState();
    this.bassR.resetState();
    this.contourL.resetState();
    this.contourR.resetState();
    this.trebleL.resetState();
    this.trebleR.resetState();
    this.dcBlocker.reset();
  }

  private shapeSample(
    s: number,
    isLeft: boolean,
    bassF: BiquadFilter,
    contF: BiquadFilter,
    trebF: BiquadFilter,
    gainCtrl: number,
    trim: number
  ): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const x = (s / ref) * (2.0 + gainCtrl * 28.0);
    const st1 = Math.tanh(x * 0.85);
    const st2 = Math.tanh(st1 * 2.2 + 0.05) - Math.tanh(0.05);
    const shaped = trebF.processSample(contF.processSample(bassF.processSample(st2 * ref * 0.85))) * trim;
    return isLeft ? this.dcBlocker.processL(shaped) : this.dcBlocker.processR(shaped);
  }

  public processMono(sample: number, gain: number, levelDb: number): number {
    return this.shapeSample(sample, true, this.bassL, this.contourL, this.trebleL, gain, Math.pow(10, levelDb / 20));
  }

  public process(inL: number, inR: number, gain: number, levelDb: number, out: StereoSamplePair): void {
    const trim = Math.pow(10, levelDb / 20);
    out.left = this.shapeSample(inL, true, this.bassL, this.contourL, this.trebleL, gain, trim);
    out.right = this.shapeSample(inR, false, this.bassR, this.contourR, this.trebleR, gain, trim);
  }
}

/**
 * 8. DOD FX69 Grunge (1993) — Compressed, hyper-saturated distortion with Butt & Face EQ.
 */
export class DodFx69GrungeDsp {
  private readonly buttL: BiquadFilter;
  private readonly buttR: BiquadFilter;
  private readonly faceL: BiquadFilter;
  private readonly faceR: BiquadFilter;
  private compEnvL = 0;
  private compEnvR = 0;
  private lastButt = -1;
  private lastFace = -1;

  constructor(sampleRate: number) {
    this.buttL = new BiquadFilter(sampleRate);
    this.buttR = new BiquadFilter(sampleRate);
    this.faceL = new BiquadFilter(sampleRate);
    this.faceR = new BiquadFilter(sampleRate);
    this.configure(0.65, 0.7, true);
  }

  public configure(butt: number, face: number, immediate = false): void {
    const b = Math.max(0, Math.min(1, butt));
    const f = Math.max(0, Math.min(1, face));
    if (!immediate && Math.abs(b - this.lastButt) < 0.005 && Math.abs(f - this.lastFace) < 0.005) return;
    this.lastButt = b;
    this.lastFace = f;

    this.buttL.setParameters('lowshelf', 120, 0.707, -6 + b * 15, immediate);
    this.buttR.setParameters('lowshelf', 120, 0.707, -6 + b * 15, immediate);
    this.faceL.setParameters('peaking', 2600, 1.1, -6 + f * 15, immediate);
    this.faceR.setParameters('peaking', 2600, 1.1, -6 + f * 15, immediate);
  }

  public reset(): void {
    this.buttL.resetState();
    this.buttR.resetState();
    this.faceL.resetState();
    this.faceR.resetState();
    this.compEnvL = 0;
    this.compEnvR = 0;
  }

  private shapeSample(s: number, isLeft: boolean, grunge: number, trim: number): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.3;
    const ax = Math.abs(s) / ref;
    const env = isLeft
      ? (this.compEnvL += (ax - this.compEnvL) * 0.02)
      : (this.compEnvR += (ax - this.compEnvR) * 0.02);
    // Strong pre-compression + harsh dual stage distortion
    const compGain = 1.0 / (0.25 + env * 1.6);
    const x = (s / ref) * compGain * (3.5 + grunge * 30.0);
    const harsh = Math.tanh(x) * 0.55 + Math.max(-0.85, Math.min(0.85, x * 0.5)) * 0.45;
    const eq = isLeft
      ? this.faceL.processSample(this.buttL.processSample(harsh * ref * 0.75))
      : this.faceR.processSample(this.buttR.processSample(harsh * ref * 0.75));
    return eq * trim;
  }

  public processMono(sample: number, grunge: number, levelDb: number): number {
    return this.shapeSample(sample, true, grunge, Math.pow(10, levelDb / 20));
  }

  public process(inL: number, inR: number, grunge: number, levelDb: number, out: StereoSamplePair): void {
    const trim = Math.pow(10, levelDb / 20);
    out.left = this.shapeSample(inL, true, grunge, trim);
    out.right = this.shapeSample(inR, false, grunge, trim);
  }
}

/**
 * 9. Z.Vex Woolly Mammoth — Sub-heavy bass fuzz with Pinch (PWM/gate) & Wool EQ.
 */
export class ZvexWoollyMammothDsp {
  private readonly subKeepL: BiquadFilter;
  private readonly subKeepR: BiquadFilter;
  private readonly eqFilterL: BiquadFilter;
  private readonly eqFilterR: BiquadFilter;
  private readonly dcBlocker: StereoDcBlocker;
  private envL = 0;
  private envR = 0;
  private lastEq = -1;

  constructor(sampleRate: number) {
    this.subKeepL = new BiquadFilter(sampleRate);
    this.subKeepR = new BiquadFilter(sampleRate);
    this.eqFilterL = new BiquadFilter(sampleRate);
    this.eqFilterR = new BiquadFilter(sampleRate);
    this.dcBlocker = new StereoDcBlocker(sampleRate);

    this.subKeepL.setParameters('lowshelf', 110, 0.707, 6.5, true);
    this.subKeepR.setParameters('lowshelf', 110, 0.707, 6.5, true);
    this.configure(0.55, true);
  }

  public configure(eqControl: number, immediate = false): void {
    const eq = Math.max(0, Math.min(1, eqControl));
    if (!immediate && Math.abs(eq - this.lastEq) < 0.005) return;
    this.lastEq = eq;
    const hz = 420 + eq * 4200;
    this.eqFilterL.setParameters('lowpass', hz, 0.8, 0, immediate);
    this.eqFilterR.setParameters('lowpass', hz, 0.8, 0, immediate);
  }

  public reset(): void {
    this.subKeepL.resetState();
    this.subKeepR.resetState();
    this.eqFilterL.resetState();
    this.eqFilterR.resetState();
    this.dcBlocker.reset();
    this.envL = 0;
    this.envR = 0;
  }

  private shapeSample(s: number, isLeft: boolean, pinch: number, wool: number, trim: number): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const sub = isLeft ? this.subKeepL.processSample(s) : this.subKeepR.processSample(s);
    const absIn = Math.abs(sub) / ref;
    const env = isLeft
      ? (this.envL += (absIn - this.envL) * 0.012)
      : (this.envR += (absIn - this.envR) * 0.012);

    // Pinch adds pulse-width duty asymmetry + gated snap
    const gateScale = pinch > 0.15 ? Math.max(0, Math.min(1, (env - pinch * 0.06) / Math.max(0.03, pinch * 0.1))) : 1;
    const bias = pinch * 0.85;
    const x = (sub / ref) * (4.0 + wool * 38.0);
    const fuzzed = (Math.tanh(x + bias) - Math.tanh(bias)) * gateScale;
    const outSig = isLeft
      ? this.dcBlocker.processL(this.eqFilterL.processSample(fuzzed * ref * 0.9) * trim)
      : this.dcBlocker.processR(this.eqFilterR.processSample(fuzzed * ref * 0.9) * trim);
    return outSig;
  }

  public processMono(sample: number, pinch: number, wool: number, levelDb: number): number {
    return this.shapeSample(sample, true, pinch, wool, Math.pow(10, levelDb / 20));
  }

  public process(inL: number, inR: number, pinch: number, wool: number, levelDb: number, out: StereoSamplePair): void {
    const trim = Math.pow(10, levelDb / 20);
    out.left = this.shapeSample(inL, true, pinch, wool, trim);
    out.right = this.shapeSample(inR, false, pinch, wool, trim);
  }
}
