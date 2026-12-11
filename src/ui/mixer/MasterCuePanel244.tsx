import React, { useMemo } from 'react';
import {
  getProcessorDescriptor,
  getStereoMasterCatalog,
  UniversalProcessorDescriptor,
  UniversalProcessorType,
} from '../../dsp/effects/UniversalProcessorCatalog';
import type { StageMeterTelemetry } from '../../dsp/metering/ChannelMeter';
import type { EngineLiveTelemetry } from '../../engine/AudioEngine';
import { MonitoringMode } from '../../machines/Machine';
import type { PortastudioHardwareConfig } from '../../machines/MachineHardwareConfig';
import { TASCAM_244_HARDWARE_CONFIG } from '../../machines/tascam244/Tascam244Config';
import {
  ProcessorRackSlotConfig,
  UniversalReturnChannelConfig,
} from '../../routing/UniversalRoutingTypes';
import {
  InlineNumericValue,
  parsePercentToUnit,
} from '../controls/InlineNumericValue';
import { LinearFader } from '../controls/LinearFader';
import { RotaryKnob } from '../controls/RotaryKnob';
import { MasterOutputLedMeter } from '../meters/MasterOutputLedMeter';
import { MasterOutputSpectrumMeter } from '../meters/MasterOutputSpectrumMeter';

interface MasterCuePanel244Props {
  monitoringMode: MonitoringMode;
  masterFader: number;
  auxReturnGain: number;
  auxLoopback: boolean;
  phonesLevel: number;
  hardwareConfig?: PortastudioHardwareConfig;
  masterMeters?: readonly [StageMeterTelemetry, StageMeterTelemetry];
  masterSpectrum?: ReadonlyArray<number>;
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  masterFxA?: ProcessorRackSlotConfig | null;
  masterFxB?: ProcessorRackSlotConfig | null;
  masterFxASlots?: readonly ProcessorRackSlotConfig[];
  masterFxBSlots?: readonly ProcessorRackSlotConfig[];
  masterFxABusChainBypassed?: boolean;
  masterFxBBusChainBypassed?: boolean;
  masterFxAReturn?: UniversalReturnChannelConfig | null;
  masterFxBReturn?: UniversalReturnChannelConfig | null;
  onChangeMasterFxProcessor?: (
    busId: 'fx-bus-1' | 'fx-bus-2',
    processorType: UniversalProcessorType
  ) => void;
  onToggleMasterFxBypass?: (busId: 'fx-bus-1' | 'fx-bus-2') => void;
  onEditMasterFx?: (busId: 'fx-bus-1' | 'fx-bus-2') => void;
  onUpdateMasterFxReturn?: (
    retId: 'return-1' | 'return-2',
    patch: { volume?: number; mute?: boolean; pan?: number; solo?: boolean }
  ) => void;
  onChangeMonitoringMode: (mode: MonitoringMode) => void;
  onChangeMasterFader: (value: number) => void;
  onChangeAuxReturnGain: (value: number) => void;
  onToggleAuxLoopback: (enabled: boolean) => void;
  onChangePhonesLevel: (value: number) => void;
}

const MONITOR_MODES: Array<{ value: MonitoringMode; label: string }> = [
  { value: 'remix', label: 'REMIX' },
  { value: 'aux', label: 'AUX' },
];

const STEREO_CATEGORY_LABELS: Array<{
  key: UniversalProcessorDescriptor['category'];
  label: string;
}> = [
  { key: 'time', label: 'Delay, Reverb y Rack (Estéreo)' },
  { key: 'modulation', label: 'Chorus, Flanger, Phaser y Mod (Estéreo)' },
  { key: 'spatial', label: 'Imagen Espacial (Estéreo)' },
  { key: 'saturation', label: 'Distorsión, Overdrive y Fuzz' },
  { key: 'pitch', label: 'Pitch y Octavadores' },
  { key: 'filter', label: 'Filtros, Auto-Wah y Ring Mod' },
  { key: 'dynamics', label: 'Compresión y Dinámica' },
  { key: 'eq', label: 'Ecualización de Estudio' },
];

export const MasterCuePanel244: React.FC<MasterCuePanel244Props> = React.memo(({
  monitoringMode,
  masterFader,
  auxReturnGain,
  auxLoopback,
  phonesLevel,
  hardwareConfig = TASCAM_244_HARDWARE_CONFIG,
  masterMeters,
  masterSpectrum,
  subscribeLiveTelemetry,
  masterFxA = null,
  masterFxB = null,
  masterFxASlots,
  masterFxBSlots,
  masterFxABusChainBypassed = false,
  masterFxBBusChainBypassed = false,
  masterFxAReturn = null,
  masterFxBReturn = null,
  onChangeMasterFxProcessor,
  onToggleMasterFxBypass,
  onEditMasterFx,
  onUpdateMasterFxReturn,
  onChangeMonitoringMode,
  onChangeMasterFader,
  onChangeAuxReturnGain,
  onToggleAuxLoopback,
  onChangePhonesLevel,
}) => {
  const isMonoAux = hardwareConfig.busesAndInserts.auxFormat === 'mono';
  const hasAccessJacks = hardwareConfig.controls.hasDirectAccessJacks;

  const stereoGroups = useMemo(() => {
    const stereoCatalog = getStereoMasterCatalog();
    return STEREO_CATEGORY_LABELS.map((cat) => ({
      ...cat,
      items: stereoCatalog.filter((p) => p.category === cat.key),
    })).filter((g) => g.items.length > 0);
  }, []);

  const masterFxRows: Array<{
    busId: 'fx-bus-1' | 'fx-bus-2';
    retId: 'return-1' | 'return-2';
    title: string;
    testKey: 'fxa' | 'fxb';
    slot: ProcessorRackSlotConfig | null;
    slots: readonly ProcessorRackSlotConfig[];
    chainBypassed: boolean;
    ret: UniversalReturnChannelConfig | null;
  }> = [
    {
      busId: 'fx-bus-1',
      retId: 'return-1',
      title: 'FX A (ESTÉREO)',
      testKey: 'fxa',
      slot: masterFxA,
      slots: masterFxASlots?.length ? masterFxASlots : masterFxA ? [masterFxA] : [],
      chainBypassed: masterFxABusChainBypassed,
      ret: masterFxAReturn,
    },
    {
      busId: 'fx-bus-2',
      retId: 'return-2',
      title: 'FX B (ESTÉREO)',
      testKey: 'fxb',
      slot: masterFxB,
      slots: masterFxBSlots?.length ? masterFxBSlots : masterFxB ? [masterFxB] : [],
      chainBypassed: masterFxBBusChainBypassed,
      ret: masterFxBReturn,
    },
  ];

  return (
    <div
      style={{ borderColor: 'var(--case-border)' }}
      className="machine-bridge h-full rounded-[4px] border-[1.5px] px-2 py-1 flex flex-col justify-between gap-1"
    >
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_136px] gap-1 items-stretch flex-1">
        {/* Left: MONITOR + AUX RTN + PHONES */}
        <div className="case-panel px-1.5 py-1 flex flex-col justify-between gap-1">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span
              style={{ color: 'var(--case-ink-muted)' }}
              className="text-[8px] font-display font-bold tracking-wider whitespace-nowrap"
            >
              BUS MASTER MON
            </span>
            <div className="case-well flex items-center gap-0.5 p-[1.5px]">
              {MONITOR_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => onChangeMonitoringMode(m.value)}
                  style={
                    monitoringMode === m.value
                      ? {
                          backgroundColor: 'var(--case-accent)',
                          color: 'var(--case-accent-ink)',
                        }
                      : { color: 'var(--case-well-muted)' }
                  }
                  className="px-1.5 py-0 text-[8.5px] font-display font-bold rounded-[2px] transition-colors whitespace-nowrap cursor-pointer"
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <MasterOutputSpectrumMeter
            initialSpectrum={masterSpectrum}
            subscribeLiveTelemetry={subscribeLiveTelemetry}
          />

          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => onToggleAuxLoopback(!auxLoopback)}
              className={`${
                auxLoopback ? 'case-drawn-btn-accent' : 'case-drawn-btn'
              } px-1.5 py-0.5 text-[7.5px] font-mono font-semibold cursor-pointer text-left leading-tight`}
            >
              Loopback AUX: {auxLoopback ? 'ON' : 'OFF'}
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              <RotaryKnob
                label={isMonoAux ? 'AUX RCV' : 'AUX RTN'}
                value={auxReturnGain}
                min={0}
                max={1}
                defaultValue={0}
                step={0.02}
                capColor="dark"
                size="xs"
                darkPanel
                formatValue={(v) => `${Math.round(v * 100)}%`}
                formatEditValue={(v) => String(Math.round(v * 100))}
                parseValue={parsePercentToUnit}
                onChange={onChangeAuxReturnGain}
              />
              <RotaryKnob
                label="PHONES"
                value={phonesLevel}
                min={0}
                max={1}
                defaultValue={0}
                step={0.02}
                capColor="silver"
                size="xs"
                darkPanel
                formatValue={(v) => `${Math.round(v * 100)}%`}
                formatEditValue={(v) => String(Math.round(v * 100))}
                parseValue={parsePercentToUnit}
                onChange={onChangePhonesLevel}
              />
            </div>
          </div>
        </div>

        {/* Right: Master Fader + Post-Fader LED Meter */}
        <div className="case-panel px-1.5 py-0.5 flex items-start justify-center gap-1.5">
          <div className="flex-1 min-w-[60px] flex justify-center">
            <LinearFader
              label="MASTER L/R"
              value={masterFader}
              defaultValue={0.7}
              variant="master"
              compact
              onChange={onChangeMasterFader}
            />
          </div>
          <MasterOutputLedMeter
            initialMeters={masterMeters}
            subscribeLiveTelemetry={subscribeLiveTelemetry}
          />
        </div>
      </div>

      {/* Two Shared Stereo Master FX Processors (FX A & FX B) */}
      {(onChangeMasterFxProcessor || masterFxA || masterFxB) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
          {masterFxRows.map(({ busId, retId, title, testKey, slots, chainBypassed, ret }) => {
            const nonBypassSlots = slots.filter((s) => s.processorType !== 'bypass');
            const activeSlots = chainBypassed
              ? []
              : nonBypassSlots.filter((s) => !s.bypassed);
            const primarySlot = activeSlots[0] ?? nonBypassSlots[0] ?? slots[0] ?? null;
            const isBypassed = activeSlots.length === 0;
            const selectedType = primarySlot?.processorType ?? 'bypass';
            const desc = getProcessorDescriptor(selectedType);
            const extraCount = Math.max(0, nonBypassSlots.length - 1);
            const chainSummary = nonBypassSlots
              .map((s) => `${getProcessorDescriptor(s.processorType).name}${s.bypassed ? ' (BYP)' : ''}`)
              .join(' → ');
            return (
              <div
                key={busId}
                className={`case-panel px-1.5 py-1 flex flex-col gap-1 transition-opacity ${
                  isBypassed ? 'opacity-75' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1 min-w-0">
                    <span
                      style={{ color: 'var(--case-ink)' }}
                      className="text-[7.5px] font-display font-bold tracking-wider whitespace-nowrap leading-none"
                    >
                      {title}
                    </span>
                    {extraCount > 0 && (
                      <span
                        data-testid={`master-${testKey}-chain-badge`}
                        title={`Cadena multi-ranura: ${chainSummary}`}
                        style={{ color: 'var(--case-accent)' }}
                        className="text-[7px] font-mono font-bold leading-none whitespace-nowrap"
                      >
                        +{extraCount}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {onEditMasterFx && primarySlot && primarySlot.processorType !== 'bypass' && (
                      <button
                        type="button"
                        data-testid={`master-${testKey}-edit-btn`}
                        onClick={() => onEditMasterFx(busId)}
                        title={`Editar ${desc.name} (${title}) y WET/DRY`}
                        className="case-drawn-btn px-1.5 py-0 text-[7px] font-mono font-bold cursor-pointer leading-tight"
                      >
                        Editar
                      </button>
                    )}
                    {onToggleMasterFxBypass && primarySlot && primarySlot.processorType !== 'bypass' && (
                      <button
                        type="button"
                        data-testid={`master-${testKey}-bypass-btn`}
                        aria-pressed={!isBypassed}
                        onClick={() => onToggleMasterFxBypass(busId)}
                        style={
                          !isBypassed
                            ? {
                                backgroundColor: 'var(--case-ok)',
                                color: 'var(--case-ok-ink)',
                                borderColor: 'var(--case-border)',
                              }
                            : undefined
                        }
                        className={`${
                          isBypassed ? 'case-drawn-btn' : 'border rounded-[2px]'
                        } px-1.5 py-0 text-[7px] font-mono font-bold cursor-pointer leading-tight`}
                      >
                        {isBypassed ? 'BYP' : 'ON'}
                      </button>
                    )}
                  </div>
                </div>

                <select
                  aria-label={`Efecto estéreo Master ${testKey === 'fxa' ? 'FX A' : 'FX B'}`}
                  data-testid={`master-${testKey}-select`}
                  data-bypass={isBypassed ? 'true' : 'false'}
                  value={selectedType}
                  onChange={(e) =>
                    onChangeMasterFxProcessor?.(
                      busId,
                      e.target.value as UniversalProcessorType
                    )
                  }
                  className={`case-select ${
                    isBypassed ? 'case-select-bypass' : ''
                  } w-full px-1 py-0 text-[8px] font-mono cursor-pointer leading-tight`}
                >
                  <option value="bypass">Sin efecto (Bypass)</option>
                  {stereoGroups.map((group) => (
                    <optgroup key={group.key} label={group.label}>
                      {group.items.map((item) => (
                        <option key={item.type} value={item.type}>
                          {item.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>

                {ret && onUpdateMasterFxReturn && (
                  <div className="flex items-center gap-1.5 pt-0.5 text-[7.5px] font-mono">
                    <span
                      style={{ color: 'var(--case-ink-muted)' }}
                      className="shrink-0 leading-none"
                    >
                      RTN
                    </span>
                    <input
                      type="range"
                      aria-label={`Retorno estéreo Master ${testKey === 'fxa' ? 'FX A' : 'FX B'}`}
                      data-testid={`master-${testKey}-return-slider`}
                      min={0}
                      max={1.4}
                      step={0.02}
                      value={ret.volume}
                      onChange={(e) =>
                        onUpdateMasterFxReturn(retId, { volume: Number(e.target.value) })
                      }
                      className="case-range flex-1 min-w-0 h-1 cursor-pointer"
                    />
                    <InlineNumericValue
                      value={ret.volume}
                      min={0}
                      max={1.4}
                      ariaLabel={`Nivel retorno ${testKey === 'fxa' ? 'FX A' : 'FX B'}`}
                      dataTestId={`master-${testKey}-return-value`}
                      displayText={`${Math.round(ret.volume * 100)}%`}
                      formatEditValue={(v) => String(Math.round(v * 100))}
                      parseEditValue={parsePercentToUnit}
                      style={{ color: 'var(--case-accent)' }}
                      className="font-bold w-8 text-right shrink-0 leading-none text-[7.5px]"
                      inputClassName="w-10 text-[7.5px]"
                      title="Clic para escribir % de retorno (0 a 140%)"
                      onCommit={(volume) => onUpdateMasterFxReturn(retId, { volume })}
                    />
                    <button
                      type="button"
                      data-testid={`master-${testKey}-return-mute`}
                      aria-pressed={ret.mute}
                      onClick={() => onUpdateMasterFxReturn(retId, { mute: !ret.mute })}
                      style={
                        ret.mute
                          ? {
                              backgroundColor: 'var(--case-danger)',
                              color: 'var(--case-danger-ink)',
                              borderColor: 'var(--case-border)',
                            }
                          : undefined
                      }
                      className={`${
                        ret.mute ? 'border rounded-[2px]' : 'case-drawn-btn'
                      } px-1 py-0 text-[6.5px] font-mono font-bold cursor-pointer leading-tight shrink-0`}
                    >
                      M
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Physical Rear/Top Panel Connections Summary */}
      <div
        style={{
          borderColor: 'var(--case-border-muted)',
          color: 'var(--case-ink-muted)',
        }}
        className="pt-0.5 border-t flex flex-wrap items-center justify-between gap-x-1 gap-y-0 text-[7.5px] font-mono leading-tight"
      >
        <span>MIC/LINE 1–4</span>
        <span>·</span>
        <span>{hasAccessJacks ? 'ACCESS 1–4' : 'DOLBY B'}</span>
        <span>·</span>
        <span>{isMonoAux ? 'AUX MONO' : 'AUX L-R'}</span>
        <span>·</span>
        <span>LINE OUT L/R</span>
        {hardwareConfig.identity.machineId === 'tascam-244' && (
          <>
            <span>·</span>
            <span>PEDAL</span>
          </>
        )}
      </div>
    </div>
  );
});
