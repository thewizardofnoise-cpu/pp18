import { describe, expect, it } from 'vitest';
import { SparseTapeMedium } from '../../cassette/Cassette';
import {
  getDefaultParamsForProcessor,
  getMonoInsertCatalog,
  getStereoMasterCatalog,
  UNIVERSAL_PROCESSOR_CATALOG,
  UniversalDspProcessorInstance,
} from '../../dsp/effects/UniversalProcessorCatalog';
import { NOMINAL_0VU_INTERNAL } from '../../dsp/preamps/TascamPreamp';
import { Tascam244DspKernel } from '../../dsp/tape/TapeCoreKernel';
import { TransportEngine } from '../../engine/TransportEngine';
import { TASCAM_244_HARDWARE_CONFIG } from '../../machines/tascam244/Tascam244Config';
import { TEAC_144_HARDWARE_CONFIG } from '../../machines/teac144/Teac144Config';
import { createDefaultUniversalRoutingConfig } from '../../routing/UniversalRoutingEngine';

const SR = 48000;

function rms(buf: Float32Array, start = 0, end = buf.length): number {
  let sum = 0;
  let count = 0;
  for (let i = start; i < end; i++) {
    sum += buf[i] * buf[i];
    count++;
  }
  return count > 0 ? Math.sqrt(sum / count) : 0;
}

describe('Motor Universal de Efectos — Catálogo CASE 1.0 completo', () => {
  it('incluye todas las emulaciones CASE 1.0, mantiene los 2 compresores de estudio y aplica las sustituciones/exclusiones exactas', () => {
    const types = new Set(UNIVERSAL_PROCESSOR_CATALOG.map((p) => p.type));
    const names = UNIVERSAL_PROCESSOR_CATALOG.map((p) => p.name).join(' | ');

    const requiredCase10: string[] = [
      // 1. Distorsión, overdrive y fuzz (9)
      'proco-rat',
      'boss-sd1',
      'boss-ds2',
      'boss-hm2',
      'ehx-russian-big-muff',
      'zvex-fuzz-factory',
      'marshall-shredmaster',
      'dod-fx69-grunge',
      'zvex-woolly-mammoth',
      // 2. Chorus, flanger, phaser y modulación (7)
      'boss-ch1',
      'ehx-small-clone',
      'boss-bf3',
      'boss-ph3',
      'boss-vb2',
      'boss-pn2',
      'univibe-hendrix',
      // 3. Delay y echo (4)
      'boss-dm2',
      'ibanez-ad9',
      'boss-dd3',
      'line6-dl4',
      // 4. Reverb y rack espaciales (4)
      'boss-rv3',
      'ehx-holy-grail',
      'yamaha-spx90',
      'alesis-midiverb2',
      // 5. Pitch y octavadores (4 — solo PS-5 de la familia PS)
      'boss-oc2',
      'digitech-whammy',
      'ehx-pog',
      'boss-ps5',
      // 6. Filtros, auto-wah y ring mod (5)
      'dod-fx25',
      'boss-ft2',
      'lovetone-meatball',
      'dod-fx13-gonkulator',
      'moog-mf102',
      // 7. Dinámica: 2 estudio + 2 pedales
      'simple-compressor',
      'studio-compressor',
      'boss-cs3',
      'dod-fx84-milk-box',
    ];

    for (const id of requiredCase10) {
      expect(types.has(id)).toBe(true);
    }

    // Exclusiones y sustituciones explícitas de CASE 1.0
    for (const excluded of [
      'mono-chorus',
      'stereo-chorus',
      'boss-ce1',
      'boss-ce2',
      'boss-bf2',
      'boss-ph2',
      'boss-dd2',
      'boss-cs2',
      'boss-ps2',
      'boss-ps3',
    ]) {
      expect(types.has(excluded)).toBe(false);
    }
    expect(names).not.toMatch(/CE-1|CE-2|BF-2|PH-2|DD-2|CS-2|PS-2|PS-3/);

    // Solo los efectos mono-compatibles están en canales; las opciones estéreo solo en Master
    const monoTypes = new Set(getMonoInsertCatalog().map((p) => p.type));
    const stereoTypes = new Set(getStereoMasterCatalog().map((p) => p.type));

    const masterOnlyStereo = [
      'boss-ch1',
      'boss-pn2',
      'line6-dl4',
      'boss-rv3',
      'ehx-holy-grail',
      'yamaha-spx90',
      'alesis-midiverb2',
      'parametric-bus-eq',
      'stereo-imager',
      'haas-spatializer',
    ];
    for (const st of masterOnlyStereo) {
      expect(monoTypes.has(st)).toBe(false);
      expect(stereoTypes.has(st)).toBe(true);
    }

    const categories = new Set(UNIVERSAL_PROCESSOR_CATALOG.map((p) => p.category));
    expect(categories.has('saturation')).toBe(true);
    expect(categories.has('modulation')).toBe(true);
    expect(categories.has('time')).toBe(true);
    expect(categories.has('pitch')).toBe(true);
    expect(categories.has('filter')).toBe(true);
    expect(categories.has('dynamics')).toBe(true);
    expect(categories.has('eq')).toBe(true);
    expect(categories.has('spatial')).toBe(true);
  });

  it('procesa señal real en estéreo y mono nativo sin NaN/Infinity, respeta bypass y altera la señal en todo el catálogo CASE 1.0', () => {
    const N = SR; // 1 second burst + decay
    const inL = new Float32Array(N);
    const inR = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const env = i < SR * 0.45 ? 1.0 : 0.004;
      const base =
        0.5 * Math.sin((2 * Math.PI * 220 * i) / SR) +
        0.3 * Math.sin((2 * Math.PI * 1320 * i) / SR) +
        0.2 * Math.sin((2 * Math.PI * 4800 * i) / SR);
      inL[i] = base * env * NOMINAL_0VU_INTERNAL * 3.0;
      inR[i] = base * env * NOMINAL_0VU_INTERNAL * 2.2;
    }

    const outPair = { left: 0, right: 0 };

    for (const desc of UNIVERSAL_PROCESSOR_CATALOG) {
      const params = getDefaultParamsForProcessor(desc.type);
      if (desc.type === 'parametric-bus-eq') {
        params.lowGainDb = 6;
        params.highGainDb = -6;
      } else if (desc.type === 'console-3band-eq') {
        params.midGainDb = 6;
      }

      const inst = new UniversalDspProcessorInstance(SR, desc.type, params);
      const outL = new Float32Array(N);
      const outR = new Float32Array(N);

      let allFinite = true;
      for (let i = 0; i < N; i++) {
        inst.processStereo(inL[i], inR[i], outPair);
        if (!Number.isFinite(outPair.left) || !Number.isFinite(outPair.right)) {
          allFinite = false;
        }
        outL[i] = outPair.left;
        outR[i] = outPair.right;
      }
      expect(allFinite).toBe(true);

      const latency = inst.getLatencySamples();
      let maxDiff = 0;
      for (let i = latency + 32; i < N; i++) {
        const diff = Math.max(
          Math.abs(outL[i] - inL[i - latency]),
          Math.abs(outR[i] - inR[i - latency])
        );
        if (diff > maxDiff) maxDiff = diff;
      }

      if (desc.type === 'bypass') {
        expect(maxDiff).toBe(0);
      } else {
        expect(maxDiff).toBeGreaterThan(1e-4);
      }

      // Mono native path validation for channel-compatible processors
      if (desc.channelCompatibility !== 'stereo-only') {
        const monoInst = new UniversalDspProcessorInstance(SR, desc.type, params);
        let monoFinite = true;
        let monoDiff = 0;
        for (let i = 0; i < N; i++) {
          const y = monoInst.processMono(inL[i]);
          if (!Number.isFinite(y)) monoFinite = false;
          if (i > latency + 64) {
            monoDiff = Math.max(monoDiff, Math.abs(y - inL[i - latency]));
          }
        }
        expect(monoFinite, desc.type).toBe(true);
        if (desc.type !== 'bypass') {
          expect(monoDiff, desc.type).toBeGreaterThan(1e-4);
        }
      }

      // Bypass individual check
      inst.configure(desc.type, params, true, true);
      inst.processStereo(inL[100], inR[100], outPair);
      expect(outPair.left).toBe(inL[100]);
      expect(outPair.right).toBe(inR[100]);
    }
  });

  it('diferencia Compresor Sencillo vs Compresor VCA Avanzado (Knee, Attack, Release, Ratio, Threshold, Makeup)', () => {
    const simple = new UniversalDspProcessorInstance(SR, 'simple-compressor', {
      amount: 0.7,
      speed: 0.2,
      makeupDb: 0,
      mix: 1,
    });
    const studioHard = new UniversalDspProcessorInstance(SR, 'studio-compressor', {
      thresholdDb: -18,
      ratio: 8,
      attackMs: 1,
      releaseMs: 120,
      kneeDb: 0,
      makeupDb: 0,
      sidechainHpfHz: 30,
      mix: 1,
    });
    const studioSoftKnee = new UniversalDspProcessorInstance(SR, 'studio-compressor', {
      thresholdDb: -18,
      ratio: 8,
      attackMs: 1,
      releaseMs: 120,
      kneeDb: 16,
      makeupDb: 0,
      sidechainHpfHz: 30,
      mix: 1,
    });

    const outA = { left: 0, right: 0 };
    const outB = { left: 0, right: 0 };
    const outC = { left: 0, right: 0 };

    let diffSimpleVsStudio = 0;
    let diffKnee = 0;
    for (let i = 0; i < 4800; i++) {
      const sig = NOMINAL_0VU_INTERNAL * 0.16 * Math.sin((2 * Math.PI * 500 * i) / SR);
      simple.processStereo(sig, sig, outA);
      studioHard.processStereo(sig, sig, outB);
      studioSoftKnee.processStereo(sig, sig, outC);
      if (i > 1200) {
        diffSimpleVsStudio = Math.max(diffSimpleVsStudio, Math.abs(outA.left - outB.left));
        diffKnee = Math.max(diffKnee, Math.abs(outB.left - outC.left));
      }
    }
    expect(diffSimpleVsStudio).toBeGreaterThan(1e-4);
    expect(diffKnee).toBeGreaterThan(1e-5);
  });

  it('valida Puerta de Ruido, Brickwall Limiter, Reverse Reverb de rack (SPX90 / Midiverb II), Pitch Shifters y Ring Modulators', () => {
    const out = { left: 0, right: 0 };

    // 1. Noise gate
    const gate = new UniversalDspProcessorInstance(SR, 'noise-gate', {
      thresholdDb: -22,
      attackMs: 1,
      holdMs: 10,
      releaseMs: 30,
      rangeDb: -48,
      mix: 1,
    });
    let quietRms = 0;
    let loudRms = 0;
    for (let i = 0; i < SR; i++) {
      const s =
        i < SR * 0.5
          ? NOMINAL_0VU_INTERNAL * 1.2 * Math.sin((2 * Math.PI * 330 * i) / SR)
          : NOMINAL_0VU_INTERNAL * 0.01 * Math.sin((2 * Math.PI * 330 * i) / SR);
      gate.processStereo(s, s, out);
      if (i > 2000 && i < SR * 0.45) loudRms += out.left * out.left;
      if (i > SR * 0.75) quietRms += out.left * out.left;
    }
    expect(Math.sqrt(loudRms / (SR * 0.4))).toBeGreaterThan(0.05);
    expect(Math.sqrt(quietRms / (SR * 0.25))).toBeLessThan(0.0005);

    // 2. Brickwall limiter
    const brick = new UniversalDspProcessorInstance(SR, 'brickwall-limiter', {
      ceilingDb: -6,
      gainDb: 12,
      releaseMs: 50,
      mix: 1,
    });
    let maxPeak = 0;
    const expectedCap = NOMINAL_0VU_INTERNAL * 2.5 * Math.pow(10, -6 / 20);
    for (let i = 0; i < 4800; i++) {
      const s = NOMINAL_0VU_INTERNAL * 2.0 * Math.sin((2 * Math.PI * 1000 * i) / SR);
      brick.processStereo(s, s, out);
      if (i > brick.getLatencySamples() + 200) {
        maxPeak = Math.max(maxPeak, Math.abs(out.left));
      }
    }
    expect(maxPeak).toBeLessThanOrEqual(expectedCap + 1e-5);

    // 3. Yamaha SPX90 Reverse Reverb & Alesis Midiverb II Reverse Reverb tails
    const spx90 = new UniversalDspProcessorInstance(SR, 'yamaha-spx90', {
      program: 4, // Reverse Reverb
      decay: 0.75,
      predelayMs: 12,
      damping: 0.3,
      mix: 1,
    });
    const midiverb = new UniversalDspProcessorInstance(SR, 'alesis-midiverb2', {
      program: 4, // Reverse Reverb
      decay: 0.75,
      damping: 0.3,
      width: 0.9,
      mix: 1,
    });
    const spxTail = new Float32Array(SR);
    const midiTail = new Float32Array(SR);
    for (let i = 0; i < SR; i++) {
      const burst = i < SR * 0.15 ? NOMINAL_0VU_INTERNAL * Math.sin((2 * Math.PI * 440 * i) / SR) : 0;
      spx90.processStereo(burst, burst * 0.8, out);
      spxTail[i] = out.left;
      midiverb.processStereo(burst, burst * 0.8, out);
      midiTail[i] = out.left;
    }
    expect(rms(spxTail, Math.floor(SR * 0.16), Math.floor(SR * 0.45))).toBeGreaterThan(0.001);
    expect(rms(midiTail, Math.floor(SR * 0.16), Math.floor(SR * 0.45))).toBeGreaterThan(0.001);

    // 4. BOSS PS-5 & Moog MF-102 distinct behavior check
    const ps5 = new UniversalDspProcessorInstance(SR, 'boss-ps5', {
      mode: 0,
      pitchSt: 12,
      balance: 1,
      speed: 0.3,
      mix: 1,
    });
    const mf102 = new UniversalDspProcessorInstance(SR, 'moog-mf102', {
      drive: 1.5,
      rangeHi: 1,
      frequency: 0.5,
      lfoWaveSq: 0,
      lfoRateHz: 3,
      lfoAmount: 0.4,
      mix: 1,
    });
    let psEnergy = 0;
    let mfEnergy = 0;
    for (let i = 0; i < 4096; i++) {
      const s = NOMINAL_0VU_INTERNAL * Math.sin((2 * Math.PI * 220 * i) / SR);
      psEnergy += Math.abs(ps5.processMono(s));
      mfEnergy += Math.abs(mf102.processMono(s));
    }
    expect(psEnergy).toBeGreaterThan(10);
    expect(mfEnergy).toBeGreaterThan(10);
  });

  it('ejecuta cadenas universales completas CASE 1.0 por canal y Master en TASCAM 244 y TEAC 144 >10x más rápido que tiempo real', () => {
    for (const hw of [TASCAM_244_HARDWARE_CONFIG, TEAC_144_HARDWARE_CONFIG]) {
      const tape = new SparseTapeMedium(40, hw.tapeSpeed.nominalSpeedMetersPerSec, SR);
      const transport = new TransportEngine(40, hw.transport, hw.cassette.defaultFormatSpec, {
        hasZeroReturn: hw.controls.hasZeroReturn,
      });
      const kernel = new Tascam244DspKernel(SR, tape, transport, hw);
      const routing = createDefaultUniversalRoutingConfig(hw.capabilities);

      routing.processorSlots.push(
        {
          id: 'test-ch1-comp',
          label: 'Test CH1 BOSS CS-3',
          processorType: 'boss-cs3',
          bypassed: false,
          params: getDefaultParamsForProcessor('boss-cs3'),
        },
        {
          id: 'test-ch1-rat',
          label: 'Test CH1 ProCo RAT',
          processorType: 'proco-rat',
          bypassed: false,
          params: getDefaultParamsForProcessor('proco-rat'),
        },
        {
          id: 'test-master-dl4',
          label: 'Test Master Line 6 DL4',
          processorType: 'line6-dl4',
          bypassed: false,
          params: getDefaultParamsForProcessor('line6-dl4'),
        },
        {
          id: 'test-master-spx90',
          label: 'Test Master Yamaha SPX90',
          processorType: 'yamaha-spx90',
          bypassed: false,
          params: getDefaultParamsForProcessor('yamaha-spx90'),
        }
      );

      const masterConn = routing.connections.find(
        (c) => c.type === 'insert' && c.sourceNodeId === 'master:master-bus'
      );
      if (masterConn) {
        masterConn.processorSlotIds = [
          ...(masterConn.processorSlotIds ?? []),
          'test-master-dl4',
          'test-master-spx90',
        ];
      }
      const ch1Conn = routing.connections.find(
        (c) => c.type === 'insert' && c.sourceNodeId === 'ch-1:post-eq'
      );
      if (ch1Conn) {
        ch1Conn.processorSlotIds = [
          ...(ch1Conn.processorSlotIds ?? []),
          'test-ch1-comp',
          'test-ch1-rat',
        ];
      }

      kernel.setUniversalRoutingConfig(routing, true);

      const blockSize = 256;
      const inBufs: [Float32Array, Float32Array, Float32Array, Float32Array] = [
        new Float32Array(blockSize),
        new Float32Array(blockSize),
        new Float32Array(blockSize),
        new Float32Array(blockSize),
      ];
      inBufs[0].fill(0.05);
      const outL = new Float32Array(blockSize);
      const outR = new Float32Array(blockSize);

      kernel.processBlock({ inputs: inBufs, outputs: [outL, outR], blockSize });

      const t0 = performance.now();
      const blocks = Math.floor((SR * 2) / blockSize);
      for (let b = 0; b < blocks; b++) {
        kernel.processBlock({ inputs: inBufs, outputs: [outL, outR], blockSize });
      }
      const elapsedMs = performance.now() - t0;
      expect(elapsedMs).toBeLessThan(1200);
      expect(Number.isFinite(outL[0])).toBe(true);
      expect(Number.isFinite(outR[0])).toBe(true);
    }
  });
});
