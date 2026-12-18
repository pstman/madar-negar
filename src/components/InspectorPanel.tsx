import React from 'react';
import { AlertTriangle, CheckCircle2, RotateCw, Trash2 } from 'lucide-react';
import {
  BjtPolarity,
  BridgeRectifierModelId,
  CapacitorTypeId,
  CircuitComponent,
  DiodeModelId,
  DualDiodeConfig,
  DualDiodeModelId,
  ErcIssue,
  InductorTypeId,
  JfetPolarity,
  LedColor,
  MicrophoneType,
  MosfetPolarity,
  OpAmpPreset,
  PotentiometerTaper,
  ResistorTypeId,
  ScopeProbe,
  WaveformType,
} from '../types/circuit';
import { getComponentTypeLabelFa } from '../engine/solver';
import {
  BRIDGE_MODELS,
  CAPACITOR_TYPES,
  computeEffectiveResistance,
  computePotentiometerResistances,
  DIODE_MODELS,
  DUAL_DIODE_MODELS,
  INDUCTOR_TYPES,
  RESISTOR_TYPES,
  ZENER_STANDARD_VOLTAGES,
} from '../engine/componentCatalog';
import { formatEng } from '../engine/measurements';

const OPAMP_PRESETS: Record<
  Exclude<OpAmpPreset, 'custom'>,
  { label: string; rin: number; rout: number; aol: number; slewRate: number }
> = {
  tl072: {
    label: 'TL072 / TL074 (ورودی JFET - 13V/μs)',
    rin: 1e12,
    rout: 50,
    aol: 200000,
    slewRate: 13,
  },
  ne5532: {
    label: 'NE5532 (صوتی کم‌نویز - 9V/μs)',
    rin: 3e5,
    rout: 1,
    aol: 100000,
    slewRate: 9,
  },
  jrc4558: {
    label: 'JRC4558 / RC4558 (صوتی کلاسیک - 1.7V/μs)',
    rin: 5e6,
    rout: 75,
    aol: 100000,
    slewRate: 1.7,
  },
  lm358: {
    label: 'LM358 (عمومی کم‌سرعت - 0.3V/μs)',
    rin: 2e6,
    rout: 50,
    aol: 100000,
    slewRate: 0.3,
  },
};

const TRANSFORMER_PRESETS: Record<
  'power' | 'audio_600' | 'audio_di' | 'audio_mic',
  {
    label: string;
    primaryInductance: number;
    turnsRatio: number;
    couplingCoeff: number;
    windingResistance: number;
  }
> = {
  power: {
    label: 'ترانس تغذیه / استاندارد (1:1)',
    primaryInductance: 0.2,
    turnsRatio: 1.0,
    couplingCoeff: 0.995,
    windingResistance: 0.5,
  },
  audio_600: {
    label: 'ترانس صوتی ایزوله 600Ω:600Ω (1:1)',
    primaryInductance: 2.0,
    turnsRatio: 1.0,
    couplingCoeff: 0.998,
    windingResistance: 35,
  },
  audio_di: {
    label: 'ترانس صوتی DI کاهنده (4:1 / 0.25)',
    primaryInductance: 5.0,
    turnsRatio: 0.25,
    couplingCoeff: 0.998,
    windingResistance: 40,
  },
  audio_mic: {
    label: 'ترانس میکروفون افزاینده (1:10)',
    primaryInductance: 0.15,
    turnsRatio: 10.0,
    couplingCoeff: 0.998,
    windingResistance: 12,
  },
};

interface InspectorPanelProps {
  selectedComponent: CircuitComponent | null;
  selectedWireId: string | null;
  selectedProbe: ScopeProbe | null;
  ercIssues: ErcIssue[];
  isRunning: boolean;
  pendingDiffProbeId: string | null;
  onUpdateComponent: (id: string, patch: Partial<CircuitComponent>) => void;
  onUpdateParams: (id: string, paramsPatch: Partial<CircuitComponent['params']>) => void;
  onRotateComponent: (id: string) => void;
  onDeleteComponent: (id: string) => void;
  onDeleteWire: (id: string) => void;
  onDeleteProbe: (id: string) => void;
  onRequestDiffProbeRef: (probeId: string | null) => void;
  onClearDiffProbeRef: (probeId: string) => void;
  onAddCurrentProbeOnComponent: (compId: string) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  selectedComponent,
  selectedWireId,
  selectedProbe,
  ercIssues,
  isRunning,
  pendingDiffProbeId,
  onUpdateComponent,
  onUpdateParams,
  onRotateComponent,
  onDeleteComponent,
  onDeleteWire,
  onDeleteProbe,
  onRequestDiffProbeRef,
  onClearDiffProbeRef,
  onAddCurrentProbeOnComponent,
}) => {
  return (
    <aside
      aria-label="تنظیمات قطعه و بررسی مدار"
      className="w-72 shrink-0 bg-[#18181C] border-r border-[#2E2E35] flex flex-col overflow-y-auto"
    >
      {/* Selected Element Inspector */}
      <div className="p-3.5 border-b border-[#2E2E35] flex-1">
        <div className="text-xs font-medium text-[#A09C92] mb-3">مشخصات و تنظیمات</div>

        {selectedComponent ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#2E2E35]">
              <div>
                <div className="text-sm font-semibold text-[#F2EFE9]">
                  {getComponentTypeLabelFa(selectedComponent.type)}
                </div>
                <div className="text-xs font-mono text-[#E5B84B]">{selectedComponent.label}</div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => onRotateComponent(selectedComponent.id)}
                  aria-label="چرخش ۹۰ درجه"
                  className="p-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-[#E2DDD3] hover:text-[#F3C669] disabled:opacity-40"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => onDeleteComponent(selectedComponent.id)}
                  aria-label="حذف قطعه"
                  className="p-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-rose-400 hover:bg-rose-500/10 disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Label Input */}
            <div>
              <label className="block text-xs text-[#A09C92] mb-1">برچسب قطعه</label>
              <input
                type="text"
                dir="ltr"
                value={selectedComponent.label}
                disabled={isRunning}
                onChange={(e) => onUpdateComponent(selectedComponent.id, { label: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none disabled:opacity-60"
              />
            </div>

            {/* Resistor */}
            {selectedComponent.type === 'resistor' && (() => {
              const rType = selectedComponent.params.resistorType ?? 'carbon_film';
              const effR = computeEffectiveResistance(selectedComponent);
              return (
                <div className="space-y-2.5">
                  <div>
                    <label htmlFor="resistor-type-select" className="block text-xs text-[#A09C92] mb-1">
                      نوع / تکنولوژی مقاومت
                    </label>
                    <select
                      id="resistor-type-select"
                      value={rType}
                      onChange={(e) => {
                        const nextType = e.target.value as ResistorTypeId;
                        const spec = RESISTOR_TYPES[nextType];
                        onUpdateParams(selectedComponent.id, {
                          resistorType: nextType,
                          resistance:
                            nextType === 'shunt'
                              ? 0.1
                              : nextType === 'ntc'
                              ? 10000
                              : selectedComponent.params.resistance ?? spec.defaultResistance,
                          r25:
                            nextType === 'ntc'
                              ? 10000
                              : nextType === 'ptc'
                              ? 1000
                              : selectedComponent.params.r25,
                          temperatureC: selectedComponent.params.temperatureC ?? 25,
                          thermistorBeta: nextType === 'ntc' ? 3950 : nextType === 'ptc' ? 2500 : undefined,
                          lightLevel: selectedComponent.params.lightLevel ?? 50,
                          powerRating: spec.defaultPower,
                          tolerance: spec.defaultTolerance,
                        });
                      }}
                      className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    >
                      {Object.values(RESISTOR_TYPES).map((spec) => (
                        <option key={spec.id} value={spec.id}>
                          {spec.labelFa}
                        </option>
                      ))}
                    </select>
                  </div>

                  {(rType === 'carbon_film' || rType === 'metal_film' || rType === 'shunt') && (
                    <div>
                      <label className="block text-xs text-[#A09C92] mb-1">
                        {rType === 'shunt' ? 'مقاومت شنت (اهم Ω — مثلاً 0.01 یا 0.1)' : 'مقاومت (اهم Ω)'}
                      </label>
                      <input
                        type="number"
                        dir="ltr"
                        step="any"
                        min={0.001}
                        value={selectedComponent.params.resistance ?? 1000}
                        onChange={(e) =>
                          onUpdateParams(selectedComponent.id, {
                            resistance: Math.max(0.001, Number(e.target.value) || 0.1),
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                  )}

                  {(rType === 'ntc' || rType === 'ptc') && (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs text-[#A09C92] mb-1">R در 25°C (Ω)</label>
                          <input
                            type="number"
                            dir="ltr"
                            step="any"
                            min={1}
                            value={selectedComponent.params.r25 ?? selectedComponent.params.resistance ?? 10000}
                            onChange={(e) =>
                              onUpdateParams(selectedComponent.id, {
                                r25: Math.max(1, Number(e.target.value) || 10000),
                              })
                            }
                            className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-[#A09C92] mb-1">ضریب Beta (K)</label>
                          <input
                            type="number"
                            dir="ltr"
                            min={500}
                            max={6000}
                            step={50}
                            value={selectedComponent.params.thermistorBeta ?? (rType === 'ntc' ? 3950 : 2500)}
                            onChange={(e) =>
                              onUpdateParams(selectedComponent.id, {
                                thermistorBeta: Math.max(500, Number(e.target.value) || 3950),
                              })
                            }
                            className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                          />
                        </div>
                      </div>
                      <div>
                        <div className="flex items-center justify-between text-xs text-[#A09C92] mb-1">
                          <label htmlFor="thermistor-temp">دمای محیط (زنده)</label>
                          <span dir="ltr" className="font-mono text-[#F3C669]">
                            {Math.round(selectedComponent.params.temperatureC ?? 25)}°C → {formatEng(effR, 'Ω', 1)}
                          </span>
                        </div>
                        <input
                          id="thermistor-temp"
                          type="range"
                          min={-20}
                          max={120}
                          step={1}
                          value={selectedComponent.params.temperatureC ?? 25}
                          onChange={(e) =>
                            onUpdateParams(selectedComponent.id, {
                              temperatureC: Number(e.target.value),
                            })
                          }
                          className="w-full accent-[#D4AF37]"
                        />
                      </div>
                    </>
                  )}

                  {rType === 'ldr' && (
                    <div>
                      <div className="flex items-center justify-between text-xs text-[#A09C92] mb-1">
                        <label htmlFor="ldr-light">شدت نور محیط (زنده)</label>
                        <span dir="ltr" className="font-mono text-[#F3C669]">
                          {Math.round(selectedComponent.params.lightLevel ?? 50)}% → {formatEng(effR, 'Ω', 1)}
                        </span>
                      </div>
                      <input
                        id="ldr-light"
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={selectedComponent.params.lightLevel ?? 50}
                        onChange={(e) =>
                          onUpdateParams(selectedComponent.id, {
                            lightLevel: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[#D4AF37]"
                      />
                      <div className="flex justify-between text-[10px] text-[#A09C92] mt-0.5">
                        <span>تاریکی (1MΩ)</span>
                        <span>نور کامل (100Ω)</span>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <label className="block text-[11px] text-[#A09C92] mb-1">توان مجاز (W)</label>
                      <select
                        value={selectedComponent.params.powerRating ?? 0.25}
                        onChange={(e) =>
                          onUpdateParams(selectedComponent.id, {
                            powerRating: Number(e.target.value),
                          })
                        }
                        className="w-full px-2 py-1 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                      >
                        {[0.25, 0.5, 1, 2, 5].map((w) => (
                          <option key={w} value={w}>{`${w}W`}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#A09C92] mb-1">تلرانس</label>
                      <div className="grid grid-cols-2 gap-1">
                        {([1, 5] as const).map((tol) => (
                          <button
                            key={tol}
                            type="button"
                            onClick={() => onUpdateParams(selectedComponent.id, { tolerance: tol })}
                            className={`py-1 rounded text-[11px] font-mono border transition-colors ${
                              (selectedComponent.params.tolerance ?? 5) === tol
                                ? 'bg-[#D4AF37]/15 border-[#D4AF37]/60 text-[#F3C669]'
                                : 'bg-[#1D1D22] border-[#2E2E35] text-[#A09C92]'
                            }`}
                          >
                            {`±${tol}%`}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Potentiometer (3-Pin) */}
            {selectedComponent.type === 'potentiometer' && (() => {
              const { rTop, rBot } = computePotentiometerResistances(selectedComponent);
              return (
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">منحنی ولوم (Taper)</label>
                    <select
                      value={selectedComponent.params.potTaper ?? 'linear'}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          potTaper: e.target.value as PotentiometerTaper,
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    >
                      <option value="linear">خطی (Linear — Type B)</option>
                      <option value="log">لگاریتمی صوتی (Audio Log — Type A)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">مقاومت کل (اهم Ω)</label>
                    <input
                      type="number"
                      dir="ltr"
                      step="any"
                      min={10}
                      value={selectedComponent.params.resistance ?? 10000}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          resistance: Math.max(10, Number(e.target.value) || 10000),
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs text-[#A09C92] mb-1">
                      <label htmlFor="pot-wiper-slider">موقعیت ولوم (زنده)</label>
                      <span dir="ltr" className="font-mono text-[#F3C669]">
                        {Math.round(selectedComponent.params.wiperPos ?? 50)}%
                      </span>
                    </div>
                    <input
                      id="pot-wiper-slider"
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={selectedComponent.params.wiperPos ?? 50}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          wiperPos: Number(e.target.value),
                        })
                      }
                      className="w-full accent-[#D4AF37]"
                    />
                    <div className="flex justify-between text-[10px] font-mono text-[#A09C92] mt-1" dir="ltr">
                      <span>1–W: {formatEng(rTop, 'Ω', 1)}</span>
                      <span>W–2: {formatEng(rBot, 'Ω', 1)}</span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Capacitor */}
            {selectedComponent.type === 'capacitor' && (
              <div className="space-y-2.5">
                <div>
                  <label htmlFor="cap-type-select" className="block text-xs text-[#A09C92] mb-1">
                    نوع / تکنولوژی خازن
                  </label>
                  <select
                    id="cap-type-select"
                    value={selectedComponent.params.capType ?? 'electrolytic'}
                    onChange={(e) => {
                      const nextCap = e.target.value as CapacitorTypeId;
                      const spec = CAPACITOR_TYPES[nextCap];
                      onUpdateParams(selectedComponent.id, {
                        capType: nextCap,
                        esr: spec.defaultEsr,
                      });
                    }}
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  >
                    {Object.values(CAPACITOR_TYPES).map((spec) => (
                      <option key={spec.id} value={spec.id}>
                        {spec.labelFa}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">ظرفیت (µF)</label>
                    <input
                      type="number"
                      dir="ltr"
                      step="any"
                      min={0.000001}
                      value={Number(((selectedComponent.params.capacitance ?? 1e-6) * 1e6).toPrecision(6))}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          capacitance: Math.max(1e-12, (Number(e.target.value) || 1) * 1e-6),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">مقاومت سری ESR (Ω)</label>
                    <input
                      type="number"
                      dir="ltr"
                      step={0.05}
                      min={0}
                      value={selectedComponent.params.esr ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        onUpdateParams(selectedComponent.id, {
                          esr: Number.isFinite(v) ? Math.max(0, v) : 0,
                        });
                      }}
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Inductor */}
            {selectedComponent.type === 'inductor' && (() => {
              const lType = selectedComponent.params.inductorType ?? 'air_core';
              return (
                <div className="space-y-2.5">
                  <div>
                    <label htmlFor="inductor-type-select" className="block text-xs text-[#A09C92] mb-1">
                      نوع هسته سلف
                    </label>
                    <select
                      id="inductor-type-select"
                      value={lType}
                      onChange={(e) => {
                        const nextL = e.target.value as InductorTypeId;
                        const spec = INDUCTOR_TYPES[nextL];
                        onUpdateParams(selectedComponent.id, {
                          inductorType: nextL,
                          dcr: spec.defaultDcr,
                          iSat: spec.defaultISat ?? 0,
                        });
                      }}
                      className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    >
                      {Object.values(INDUCTOR_TYPES).map((spec) => (
                        <option key={spec.id} value={spec.id}>
                          {spec.labelFa}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs text-[#A09C92] mb-1">اندوکتانس (mH)</label>
                      <input
                        type="number"
                        dir="ltr"
                        step="any"
                        min={0.001}
                        value={Number(((selectedComponent.params.inductance ?? 1e-3) * 1e3).toPrecision(6))}
                        onChange={(e) =>
                          onUpdateParams(selectedComponent.id, {
                            inductance: Math.max(1e-9, (Number(e.target.value) || 1) * 1e-3),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#A09C92] mb-1">مقاومت DC (DCR Ω)</label>
                      <input
                        type="number"
                        dir="ltr"
                        step={0.05}
                        min={0}
                        value={selectedComponent.params.dcr ?? 0}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          onUpdateParams(selectedComponent.id, {
                            dcr: Number.isFinite(v) ? Math.max(0, v) : 0,
                          });
                        }}
                        className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                  </div>

                  {lType !== 'air_core' && (
                    <div>
                      <label className="block text-xs text-[#A09C92] mb-1">
                        جریان اشباع مغناطیسی Isat (آمپر A)
                      </label>
                      <input
                        type="number"
                        dir="ltr"
                        step={0.2}
                        min={0.05}
                        value={selectedComponent.params.iSat ?? 2.0}
                        onChange={(e) =>
                          onUpdateParams(selectedComponent.id, {
                            iSat: Math.max(0.05, Number(e.target.value) || 2.0),
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Voltage Source */}
            {selectedComponent.type === 'voltage_source' && (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">نوع شکل موج</label>
                  <select
                    value={selectedComponent.params.waveform ?? 'dc'}
                    onChange={(e) =>
                      onUpdateParams(selectedComponent.id, {
                        waveform: e.target.value as WaveformType,
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="dc">ولتاژ مستقیم (DC)</option>
                    <option value="sine">سینوسی (AC Sine)</option>
                    <option value="square">مربعی (Square)</option>
                    <option value="triangle">مثلثی (Triangle)</option>
                    <option value="pulse">پالس (Pulse)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">دامنه (V)</label>
                    <input
                      type="number"
                      dir="ltr"
                      step="0.5"
                      value={selectedComponent.params.amplitude ?? 5}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          amplitude: Number(e.target.value),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">آفست DC (V)</label>
                    <input
                      type="number"
                      dir="ltr"
                      step="0.5"
                      value={selectedComponent.params.offset ?? 0}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          offset: Number(e.target.value),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                {(selectedComponent.params.waveform ?? 'dc') !== 'dc' && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs text-[#A09C92] mb-1">فرکانس (Hz)</label>
                        <input
                          type="number"
                          dir="ltr"
                          min={1}
                          step="50"
                          value={selectedComponent.params.frequency ?? 1000}
                          onChange={(e) =>
                            onUpdateParams(selectedComponent.id, {
                              frequency: Math.max(1, Number(e.target.value) || 1000),
                            })
                          }
                          className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-[#A09C92] mb-1">فاز (درجه °)</label>
                        <input
                          type="number"
                          dir="ltr"
                          step="15"
                          value={selectedComponent.params.phase ?? 0}
                          onChange={(e) =>
                            onUpdateParams(selectedComponent.id, {
                              phase: Number(e.target.value) || 0,
                            })
                          }
                          className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                        />
                      </div>
                    </div>

                    {(selectedComponent.params.waveform === 'square' ||
                      selectedComponent.params.waveform === 'pulse') && (
                      <div>
                        <label className="block text-xs text-[#A09C92] mb-1">
                          دیوتی سایکل ({Math.round((selectedComponent.params.dutyCycle ?? 0.5) * 100)}%)
                        </label>
                        <input
                          type="range"
                          min={5}
                          max={95}
                          value={Math.round((selectedComponent.params.dutyCycle ?? 0.5) * 100)}
                          onChange={(e) =>
                            onUpdateParams(selectedComponent.id, {
                              dutyCycle: Number(e.target.value) / 100,
                            })
                          }
                          className="w-full accent-[#D4AF37]"
                        />
                      </div>
                    )}
                  </>
                )}

                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">
                    مقاومت داخلی سری (R_internal / ESR Ω)
                  </label>
                  <input
                    type="number"
                    dir="ltr"
                    min={0}
                    step={0.01}
                    value={selectedComponent.params.rInternal ?? 0.01}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      onUpdateParams(selectedComponent.id, {
                        rInternal: Number.isFinite(v) ? Math.max(0, v) : 0.01,
                      });
                    }}
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Diode (1N4148, 1N4007, Schottky, Ultra-Fast, Zener) */}
            {selectedComponent.type === 'diode' && (() => {
              const dm = selectedComponent.params.diodeModel ?? '1N4148';
              const spec = DIODE_MODELS[dm];
              return (
                <div className="space-y-2.5">
                  <div>
                    <label htmlFor="diode-model-select" className="block text-xs text-[#A09C92] mb-1">
                      نوع / مدل دیود
                    </label>
                    <select
                      id="diode-model-select"
                      value={dm}
                      onChange={(e) => {
                        const nextId = e.target.value as DiodeModelId;
                        const nextSpec = DIODE_MODELS[nextId];
                        onUpdateParams(selectedComponent.id, {
                          diodeModel: nextId,
                          saturationCurrent: nextSpec.Is,
                          idealityFactor: nextSpec.n,
                          diodeRs: nextSpec.rs,
                          trr: nextSpec.trr,
                          zenerVoltage:
                            nextId === 'zener'
                              ? selectedComponent.params.zenerVoltage ?? nextSpec.defaultZenerV ?? 5.1
                              : 0,
                        });
                      }}
                      className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    >
                      {Object.values(DIODE_MODELS).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.labelFa}
                        </option>
                      ))}
                    </select>
                    <div className="mt-1 text-[11px] text-[#A09C92] leading-relaxed">
                      {spec.descriptionFa}
                    </div>
                  </div>

                  {dm === 'zener' && (
                    <div className="space-y-1.5">
                      <label className="block text-xs text-[#A09C92]">ولتاژ شکست زنر Vz (ولت)</label>
                      <div className="grid grid-cols-5 gap-1">
                        {ZENER_STANDARD_VOLTAGES.map((vz) => (
                          <button
                            key={vz}
                            type="button"
                            onClick={() =>
                              onUpdateParams(selectedComponent.id, { zenerVoltage: vz })
                            }
                            className={`py-1 rounded text-[10px] font-mono border transition-colors ${
                              Math.abs((selectedComponent.params.zenerVoltage ?? 5.1) - vz) < 0.05
                                ? 'bg-[#D4AF37]/15 border-[#D4AF37]/60 text-[#F3C669]'
                                : 'bg-[#1D1D22] border-[#2E2E35] text-[#E2DDD3]'
                            }`}
                          >
                            {`${vz}V`}
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        dir="ltr"
                        step={0.1}
                        min={1.8}
                        max={60}
                        value={selectedComponent.params.zenerVoltage ?? 5.1}
                        onChange={(e) =>
                          onUpdateParams(selectedComponent.id, {
                            zenerVoltage: Math.max(1.8, Number(e.target.value) || 5.1),
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-[#A09C92] bg-[#141418] p-2 rounded border border-[#2E2E35]" dir="ltr">
                    <div>Rs: {selectedComponent.params.diodeRs ?? spec.rs} Ω</div>
                    <div>
                      trr:{' '}
                      {(selectedComponent.params.trr ?? spec.trr) === 0
                        ? '0 ns'
                        : (selectedComponent.params.trr ?? spec.trr) >= 1e-6
                        ? `${((selectedComponent.params.trr ?? spec.trr) * 1e6).toFixed(1)} µs`
                        : `${Math.round((selectedComponent.params.trr ?? spec.trr) * 1e9)} ns`}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Bridge Rectifier (4-Pin) */}
            {selectedComponent.type === 'bridge_rectifier' && (
              <div>
                <label htmlFor="bridge-model-select" className="block text-xs text-[#A09C92] mb-1">
                  مدل پل دیود (۴ پایه آماده)
                </label>
                <select
                  id="bridge-model-select"
                  value={selectedComponent.params.bridgeModel ?? 'MB6S'}
                  onChange={(e) =>
                    onUpdateParams(selectedComponent.id, {
                      bridgeModel: e.target.value as BridgeRectifierModelId,
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                >
                  {Object.values(BRIDGE_MODELS).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.labelFa}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Dual Diode / Dual Schottky (3-Pin) */}
            {selectedComponent.type === 'dual_diode' && (
              <div className="space-y-2.5">
                <div>
                  <label htmlFor="dual-diode-select" className="block text-xs text-[#A09C92] mb-1">
                    مدل دیود دوبل / شاتکی ۳ پایه
                  </label>
                  <select
                    id="dual-diode-select"
                    value={selectedComponent.params.dualDiodeModel ?? 'MBR20100CT'}
                    onChange={(e) => {
                      const id = e.target.value as DualDiodeModelId;
                      const spec = DUAL_DIODE_MODELS[id];
                      onUpdateParams(selectedComponent.id, {
                        dualDiodeModel: id,
                        dualDiodeConfig: spec.config,
                      });
                    }}
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  >
                    {Object.values(DUAL_DIODE_MODELS).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.labelFa}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">آرایش پایه مشترک</label>
                  <select
                    value={
                      selectedComponent.params.dualDiodeConfig ??
                      DUAL_DIODE_MODELS[selectedComponent.params.dualDiodeModel ?? 'MBR20100CT'].config
                    }
                    onChange={(e) =>
                      onUpdateParams(selectedComponent.id, {
                        dualDiodeConfig: e.target.value as DualDiodeConfig,
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="common_cathode">کاتد مشترک (Common Cathode)</option>
                    <option value="common_anode">آند مشترک (Common Anode)</option>
                  </select>
                </div>
              </div>
            )}

            {/* LED */}
            {selectedComponent.type === 'led' && (
              <div>
                <label className="block text-xs text-[#A09C92] mb-1">رنگ نور LED</label>
                <select
                  value={selectedComponent.params.ledColor ?? 'red'}
                  onChange={(e) =>
                    onUpdateParams(selectedComponent.id, {
                      ledColor: e.target.value as LedColor,
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                >
                  <option value="red">قرمز (Vf ≈ 1.8V)</option>
                  <option value="amber">نارنجی / زرد (Vf ≈ 2.0V)</option>
                  <option value="green">سبز (Vf ≈ 2.2V)</option>
                  <option value="cyan">آبی / فیروزه‌ای (Vf ≈ 2.9V)</option>
                </select>
              </div>
            )}

            {/* Switch */}
            {selectedComponent.type === 'switch' && (
              <div>
                <label className="block text-xs text-[#A09C92] mb-1.5">وضعیت کلید (کنترل زنده)</label>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateParams(selectedComponent.id, {
                      closed: !(selectedComponent.params.closed ?? true),
                    })
                  }
                  className={`w-full py-2 px-3 rounded text-xs font-medium border transition-colors ${
                    selectedComponent.params.closed ?? true
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                      : 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                  }`}
                >
                  {selectedComponent.params.closed ?? true ? 'کلید بسته (وصل)' : 'کلید باز (قطع)'}
                </button>
              </div>
            )}

            {/* BJT */}
            {selectedComponent.type === 'bjt' && (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">نوع ترانزیستور</label>
                  <select
                    value={selectedComponent.params.bjtPolarity ?? 'npn'}
                    onChange={(e) =>
                      onUpdateParams(selectedComponent.id, {
                        bjtPolarity: e.target.value as BjtPolarity,
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="npn">NPN (امیتر به بیرون)</option>
                    <option value="pnp">PNP (امیتر به داخل)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">بهره (Beta / hFE)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={5}
                      max={1000}
                      step={10}
                      value={selectedComponent.params.beta ?? 100}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          beta: Math.max(5, Number(e.target.value) || 100),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">ولتاژ اشباع (Vce_sat)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={0.02}
                      max={2}
                      step={0.05}
                      value={selectedComponent.params.vceSat ?? 0.2}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          vceSat: Math.max(0.02, Number(e.target.value) || 0.2),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* MOSFET */}
            {selectedComponent.type === 'mosfet' && (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">کانال ماسفت</label>
                  <select
                    value={selectedComponent.params.mosfetPolarity ?? 'nmos'}
                    onChange={(e) =>
                      onUpdateParams(selectedComponent.id, {
                        mosfetPolarity: e.target.value as MosfetPolarity,
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="nmos">N-Channel (NMOS)</option>
                    <option value="pmos">P-Channel (PMOS)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">ولتاژ آستانه (Vth)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={0.2}
                      max={10}
                      step={0.1}
                      value={selectedComponent.params.vth ?? 2.0}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          vth: Math.max(0.1, Number(e.target.value) || 2.0),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">هدایت انتقالی (kp)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={0.0001}
                      step={0.01}
                      value={selectedComponent.params.kp ?? 0.05}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          kp: Math.max(1e-5, Number(e.target.value) || 0.05),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* JFET */}
            {selectedComponent.type === 'jfet' && (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">کانال JFET</label>
                  <select
                    value={selectedComponent.params.jfetPolarity ?? 'njfet'}
                    onChange={(e) =>
                      onUpdateParams(selectedComponent.id, {
                        jfetPolarity: e.target.value as JfetPolarity,
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="njfet">N-Channel (NJFET)</option>
                    <option value="pjfet">P-Channel (PJFET)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">ولتاژ قطع |Vp| (V)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={0.3}
                      max={15}
                      step={0.2}
                      value={Math.abs(selectedComponent.params.vp ?? 3.0)}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          vp: Math.max(0.2, Math.abs(Number(e.target.value) || 3.0)),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">جریان اشباع Idss (mA)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={0.1}
                      max={500}
                      step={1}
                      value={Number(((selectedComponent.params.idss ?? 0.01) * 1000).toPrecision(5))}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          idss: Math.max(1e-5, (Number(e.target.value) || 10) * 1e-3),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Transformer */}
            {selectedComponent.type === 'transformer' && (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">پریسِت ترانس صوتی / تغذیه</label>
                  <select
                    value={selectedComponent.params.transformerPreset ?? 'power'}
                      onChange={(e) => {
                        const key = e.target.value as keyof typeof TRANSFORMER_PRESETS;
                        const preset = TRANSFORMER_PRESETS[key];
                        onUpdateParams(selectedComponent.id, {
                          transformerPreset: key,
                          primaryInductance: preset.primaryInductance,
                          turnsRatio: preset.turnsRatio,
                          couplingCoeff: preset.couplingCoeff,
                          windingResistance: preset.windingResistance,
                          primaryWindingResistance: preset.windingResistance,
                          secondaryWindingResistance: preset.windingResistance,
                        });
                      }}
                      className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    >
                      {Object.entries(TRANSFORMER_PRESETS).map(([k, info]) => (
                        <option key={k} value={k}>
                          {info.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="text-[11px] text-[#A09C92] mb-1">نسبت تبدیل سریع</div>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        { label: 'کاهنده 2:1', ratio: 0.5 },
                        { label: 'ایزوله 1:1', ratio: 1.0 },
                        { label: 'افزاینده 1:2', ratio: 2.0 },
                      ].map((opt) => (
                        <button
                          key={opt.ratio}
                          type="button"
                          onClick={() =>
                            onUpdateParams(selectedComponent.id, { turnsRatio: opt.ratio })
                          }
                          className={`px-1.5 py-1 rounded text-[10px] border transition-colors ${
                            Math.abs((selectedComponent.params.turnsRatio ?? 1) - opt.ratio) < 0.01
                              ? 'bg-[#D4AF37]/15 border-[#D4AF37]/60 text-[#F3C669]'
                              : 'bg-[#1D1D22] border-[#2E2E35] text-[#E2DDD3] hover:border-[#D4AF37]/45'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs text-[#A09C92] mb-1">سلف اولیه L1 (mH)</label>
                      <input
                        type="number"
                        dir="ltr"
                        min={0.1}
                        step={10}
                        value={Number(((selectedComponent.params.primaryInductance ?? 0.1) * 1e3).toPrecision(5))}
                        onChange={(e) =>
                          onUpdateParams(selectedComponent.id, {
                            primaryInductance: Math.max(1e-5, (Number(e.target.value) || 100) * 1e-3),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#A09C92] mb-1">نسبت دور (N2/N1)</label>
                      <input
                        type="number"
                        dir="ltr"
                        min={0.05}
                        max={20}
                        step={0.1}
                        value={selectedComponent.params.turnsRatio ?? 1.0}
                        onChange={(e) =>
                          onUpdateParams(selectedComponent.id, {
                            turnsRatio: Math.max(0.05, Number(e.target.value) || 1.0),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">ضریب کوپلاژ (k)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={0.1}
                      max={0.999}
                      step={0.005}
                      value={selectedComponent.params.couplingCoeff ?? 0.995}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          couplingCoeff: Math.min(0.999, Math.max(0.05, Number(e.target.value) || 0.995)),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs text-[#A09C92] mb-1">مقاومت اولیه (Ω)</label>
                      <input
                        type="number"
                        dir="ltr"
                        min={0.01}
                        step={0.5}
                        value={
                          selectedComponent.params.primaryWindingResistance ??
                          selectedComponent.params.windingResistance ??
                          0.1
                        }
                        onChange={(e) =>
                          onUpdateParams(selectedComponent.id, {
                            primaryWindingResistance: Math.max(0.001, Number(e.target.value) || 0.1),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#A09C92] mb-1">مقاومت ثانویه (Ω)</label>
                      <input
                        type="number"
                        dir="ltr"
                        min={0.01}
                        step={0.5}
                        value={
                          selectedComponent.params.secondaryWindingResistance ??
                          selectedComponent.params.windingResistance ??
                          0.1
                        }
                        onChange={(e) =>
                          onUpdateParams(selectedComponent.id, {
                            secondaryWindingResistance: Math.max(0.001, Number(e.target.value) || 0.1),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                  </div>

                <div className="space-y-1.5 pt-1">
                  <label className="flex items-center gap-2 text-xs text-[#E2DDD3] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={isRunning}
                      checked={Boolean(selectedComponent.params.primaryCenterTap)}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          primaryCenterTap: e.target.checked,
                        })
                      }
                      className="accent-[#D4AF37]"
                    />
                    <span>سر وسط اولیه (Primary Center-Tap)</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[#E2DDD3] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={isRunning}
                      checked={Boolean(selectedComponent.params.secondaryCenterTap)}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          secondaryCenterTap: e.target.checked,
                        })
                      }
                      className="accent-[#E5B84B]"
                    />
                    <span>سر وسط ثانویه (Secondary Center-Tap)</span>
                  </label>
                </div>
              </div>
            )}

            {/* Op-Amp */}
            {selectedComponent.type === 'opamp' && (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">پریسِت تراشه آپ‌امپ</label>
                  <select
                    value={selectedComponent.params.opampPreset ?? 'custom'}
                    onChange={(e) => {
                      const val = e.target.value as OpAmpPreset;
                      if (val === 'custom') {
                        onUpdateParams(selectedComponent.id, { opampPreset: 'custom' });
                      } else {
                        const preset = OPAMP_PRESETS[val];
                        onUpdateParams(selectedComponent.id, {
                          opampPreset: val,
                          rin: preset.rin,
                          rout: preset.rout,
                          aol: preset.aol,
                          slewRate: preset.slewRate,
                        });
                      }
                    }}
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  >
                    {Object.entries(OPAMP_PRESETS).map(([k, info]) => (
                      <option key={k} value={k}>
                        {info.label}
                      </option>
                    ))}
                    <option value="custom">سفارشی (Custom)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">بهره حلقه باز (Aol)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={100}
                      step={10000}
                      value={selectedComponent.params.aol ?? 100000}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          opampPreset: 'custom',
                          aol: Math.max(100, Number(e.target.value) || 100000),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">اشباع تغذیه (±Vrail)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={1}
                      max={100}
                      step={1}
                      value={selectedComponent.params.vRail ?? 15}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          vRail: Math.max(1, Number(e.target.value) || 15),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">امپدانس ورودی Rin (Ω)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={100}
                      step="any"
                      value={selectedComponent.params.rin ?? 1e7}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          opampPreset: 'custom',
                          rin: Math.max(100, Number(e.target.value) || 1e7),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">امپدانس خروجی Rout (Ω)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={0}
                      step={5}
                      value={selectedComponent.params.rout ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        onUpdateParams(selectedComponent.id, {
                          opampPreset: 'custom',
                          rout: Number.isFinite(v) ? Math.max(0, v) : 0,
                        });
                      }}
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">
                    سرعت پاسخ‌دهی Slew Rate (V/μs)
                  </label>
                  <input
                    type="number"
                    dir="ltr"
                    min={0}
                    step={0.5}
                    value={selectedComponent.params.slewRate ?? 0}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      onUpdateParams(selectedComponent.id, {
                        opampPreset: 'custom',
                        slewRate: Number.isFinite(v) ? Math.max(0, v) : 0,
                      });
                    }}
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Speaker */}
            {selectedComponent.type === 'speaker' && (
              <div className="space-y-2.5">
                <div>
                  <div className="text-[11px] text-[#A09C92] mb-1">امپدانس نامی سریع</div>
                  <div className="grid grid-cols-3 gap-1">
                    {[4, 8, 16].map((ohms) => (
                      <button
                        key={ohms}
                        type="button"
                        onClick={() =>
                          onUpdateParams(selectedComponent.id, { speakerRe: ohms })
                        }
                        className={`px-2 py-1 rounded text-[11px] font-mono border transition-colors ${
                          (selectedComponent.params.speakerRe ?? 8) === ohms
                            ? 'bg-[#D4AF37]/15 border-[#D4AF37]/60 text-[#F3C669]'
                            : 'bg-[#1D1D22] border-[#2E2E35] text-[#E2DDD3] hover:border-[#D4AF37]/45'
                        }`}
                      >
                        {`${ohms}Ω`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">مقاومت DC (Re Ω)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={0.5}
                      step={0.5}
                      value={selectedComponent.params.speakerRe ?? 8}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          speakerRe: Math.max(0.5, Number(e.target.value) || 8),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">سلف سیم‌پیچ Le (mH)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={0.01}
                      step={0.1}
                      value={Number(((selectedComponent.params.speakerLe ?? 5e-4) * 1e3).toPrecision(4))}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          speakerLe: Math.max(1e-6, (Number(e.target.value) || 0.5) * 1e-3),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">رزونانس Fs (Hz)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={15}
                      max={1000}
                      step={5}
                      value={selectedComponent.params.speakerFs ?? 80}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          speakerFs: Math.max(15, Number(e.target.value) || 80),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">پیک امپدانس Rp (Ω)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={1}
                      step={2}
                      value={selectedComponent.params.speakerRPeak ?? 24}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          speakerRPeak: Math.max(1, Number(e.target.value) || 24),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Microphone */}
            {selectedComponent.type === 'microphone' && (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">نوع کپسول و خروجی</label>
                  <select
                    disabled={isRunning}
                    value={selectedComponent.params.micType ?? 'electret'}
                    onChange={(e) => {
                      const mt = e.target.value as MicrophoneType;
                      const defAmp = mt === 'dynamic' ? 0.005 : mt === 'condenser' ? 0.015 : 0.02;
                      onUpdateParams(selectedComponent.id, {
                        micType: mt,
                        amplitude: defAmp,
                        micImpedance: mt === 'dynamic' ? 200 : 150,
                      });
                    }}
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none disabled:opacity-60"
                  >
                    <option value="electret">الکتریت (Electret - ۲ پایه با بافر JFET)</option>
                    <option value="dynamic">داینامیک (Dynamic XLR متقارن)</option>
                    <option value="condenser">کاندنسر حرفه‌ای (Condenser XLR +48V)</option>
                  </select>
                  <div className="mt-1 text-[11px] text-[#A09C92] leading-relaxed">
                    {(selectedComponent.params.micType ?? 'electret') === 'electret'
                      ? 'دارای JFET داخلی؛ برای تولید سیگنال نیازمند مقاومت بایاس به تغذیه DC است.'
                      : (selectedComponent.params.micType ?? 'electret') === 'dynamic'
                      ? 'خروجی متقارن (+ / − / GND) کم‌امپدانس بدون نیاز به تغذیه خارجی.'
                      : 'خروجی متقارن XLR؛ برای فعال شدن نیازمند تشخیص ولتاژ فانتوم +48V است.'}
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-[#A09C92] mb-1">موج تست صوتی</label>
                  <select
                    value={selectedComponent.params.micWaveform ?? 'sine'}
                    onChange={(e) =>
                      onUpdateParams(selectedComponent.id, {
                        micWaveform: e.target.value as WaveformType,
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="sine">سینوسی (Sine)</option>
                    <option value="triangle">مثلثی (Triangle)</option>
                    <option value="square">مربعی (Square)</option>
                    <option value="pulse">پالس (Pulse)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">دامنه سیگنال (mV)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={0.1}
                      max={2000}
                      step={1}
                      value={Number(((selectedComponent.params.amplitude ?? 0.02) * 1000).toPrecision(5))}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          amplitude: Math.max(1e-4, (Number(e.target.value) || 10) * 1e-3),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">فرکانس (Hz)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={20}
                      max={20000}
                      step={100}
                      value={selectedComponent.params.frequency ?? 1000}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          frequency: Math.max(10, Number(e.target.value) || 1000),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                {(selectedComponent.params.micType ?? 'electret') !== 'electret' && (
                  <div>
                    <label className="block text-xs text-[#A09C92] mb-1">امپدانس خروجی (Ω)</label>
                    <input
                      type="number"
                      dir="ltr"
                      min={10}
                      max={2000}
                      step={50}
                      value={selectedComponent.params.micImpedance ?? 200}
                      onChange={(e) =>
                        onUpdateParams(selectedComponent.id, {
                          micImpedance: Math.max(10, Number(e.target.value) || 200),
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Attach Current Probe shortcut for any 2-pin component */}
            {selectedComponent.type !== 'ground' && (
              <div className="pt-2 border-t border-[#2E2E35]">
                <button
                  type="button"
                  onClick={() => onAddCurrentProbeOnComponent(selectedComponent.id)}
                  className="w-full py-1.5 px-3 rounded text-xs bg-[#1D1D22] border border-[#2E2E35] text-[#E5B84B] hover:border-[#D4AF37]/50 transition-colors"
                >
                  افزودن پروب جریان به این قطعه
                </button>
              </div>
            )}
          </div>
        ) : selectedProbe ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#2E2E35]">
              <div>
                <div className="text-sm font-semibold text-[#F2EFE9]">{selectedProbe.label}</div>
                <div className="text-xs text-[#A09C92]">
                  {selectedProbe.kind === 'voltage' ? 'پروب ولتاژ' : 'پروب جریان'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDeleteProbe(selectedProbe.id)}
                aria-label="حذف پروب"
                className="p-1.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-rose-400 hover:bg-rose-500/10"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {selectedProbe.kind === 'voltage' && (
              <div className="space-y-2">
                <div className="text-xs text-[#A09C92]">
                  مرجع اندازه‌گیری:{' '}
                  <span className="text-[#F2EFE9]">
                    {selectedProbe.refPoint ? 'تفاضلی (V+ − V−)' : 'نسبت به زمین (GND)'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onRequestDiffProbeRef(
                      pendingDiffProbeId === selectedProbe.id ? null : selectedProbe.id
                    )
                  }
                  className={`w-full py-2 px-3 rounded text-xs border transition-colors ${
                    pendingDiffProbeId === selectedProbe.id
                      ? 'bg-[#D4AF37]/15 border-[#D4AF37] text-[#F3C669]'
                      : 'bg-[#1D1D22] border-[#2E2E35] text-[#F2EFE9] hover:border-[#D4AF37]/45'
                  }`}
                >
                  {pendingDiffProbeId === selectedProbe.id
                    ? 'در حال انتخاب گره مرجع روی بوم...'
                    : 'تعیین گره مرجع تفاضلی'}
                </button>
                {selectedProbe.refPoint && (
                  <button
                    type="button"
                    onClick={() => onClearDiffProbeRef(selectedProbe.id)}
                    className="w-full py-1.5 px-3 rounded text-xs bg-[#1D1D22] border border-[#2E2E35] text-[#A09C92] hover:text-[#F3C669]"
                  >
                    بازگشت به مرجع زمین (GND)
                  </button>
                )}
              </div>
            )}
          </div>
        ) : selectedWireId ? (
          <div className="space-y-3">
            <div className="text-sm font-medium text-[#F2EFE9]">سیم انتخاب‌شده</div>
            <button
              type="button"
              disabled={isRunning}
              onClick={() => onDeleteWire(selectedWireId)}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded text-xs bg-rose-500/10 border border-rose-500/40 text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>حذف این سیم</span>
            </button>
          </div>
        ) : (
          <div className="text-xs text-[#A09C92] leading-relaxed">
            برای ویرایش مقادیر یا حذف، روی یکی از قطعات، سیم‌ها یا پروب‌های روی بوم کلیک کنید.
          </div>
        )}
      </div>

      {/* ERC Diagnostics Panel */}
      <div className="p-3.5 bg-[#141418]">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-[#A09C92]">تست قوانین الکتریکی (ERC)</span>
          <span
            className={`text-xs font-medium ${
              ercIssues.length === 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {ercIssues.length === 0 ? '✓ تایید شده' : `✖ ${ercIssues.length} خطا`}
          </span>
        </div>

        {ercIssues.length === 0 ? (
          <div className="flex items-center gap-2 text-xs text-[#A09C92] py-1">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>تمام اتصالات و زمین مدار معتبر هستند.</span>
          </div>
        ) : (
          <ul className="space-y-1.5 max-h-40 overflow-y-auto">
            {ercIssues.map((issue) => (
              <li
                key={issue.id}
                className="flex items-start gap-2 p-2 rounded bg-rose-950/30 border border-rose-500/30 text-xs text-rose-200 leading-relaxed"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                <span>{issue.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
};
