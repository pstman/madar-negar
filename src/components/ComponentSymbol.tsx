import React from 'react';
import { CircuitComponent, LedColor } from '../types/circuit';
import { getPinDefs } from '../engine/geometry';
import { formatEng } from '../engine/measurements';

interface ComponentSymbolProps {
  component: CircuitComponent;
  selected: boolean;
  hasErcError: boolean;
  ledBrightness?: number; // 0..1
  onPointerDown?: (e: React.PointerEvent) => void;
  onToggleSwitch?: (e: React.MouseEvent) => void;
}

const LED_COLORS: Record<LedColor, { core: string; glow: string }> = {
  red: { core: '#EF4444', glow: 'rgba(239, 68, 68, 0.85)' },
  amber: { core: '#F59E0B', glow: 'rgba(245, 158, 11, 0.85)' },
  green: { core: '#10B981', glow: 'rgba(16, 185, 129, 0.85)' },
  cyan: { core: '#06B6D4', glow: 'rgba(6, 182, 212, 0.9)' },
};

import {
  BRIDGE_MODELS,
  CAPACITOR_TYPES,
  computeEffectiveResistance,
  DUAL_DIODE_MODELS,
  INDUCTOR_TYPES,
} from '../engine/componentCatalog';

export function formatComponentSummary(comp: CircuitComponent): string {
  const p = comp.params;
  switch (comp.type) {
    case 'ground':
      return '';
    case 'resistor': {
      const rEff = computeEffectiveResistance(comp);
      const rText = formatEng(rEff, 'Ω', 1).replace('.0 ', ' ');
      const rType = p.resistorType;
      if (rType === 'ntc') return `NTC ${Math.round(p.temperatureC ?? 25)}°C (${rText})`;
      if (rType === 'ptc') return `PTC ${Math.round(p.temperatureC ?? 25)}°C (${rText})`;
      if (rType === 'ldr') return `LDR ${Math.round(p.lightLevel ?? 50)}% (${rText})`;
      if (rType === 'shunt') return `Shunt ${rText}`;
      return rText;
    }
    case 'potentiometer': {
      const rText = formatEng(p.resistance ?? 10000, 'Ω', 0).replace('.0 ', ' ');
      const taper = p.potTaper === 'log' ? 'A' : 'B';
      return `${rText} ${taper} ${Math.round(p.wiperPos ?? 50)}%`;
    }
    case 'capacitor': {
      const cText = formatEng(p.capacitance ?? 1e-6, 'F', 1).replace('.0 ', ' ');
      const esr = p.esr ?? 0;
      const tag = p.capType ? CAPACITOR_TYPES[p.capType].shortTag : '';
      if (esr >= 0.05) return `${cText} ESR ${esr}Ω`;
      return tag ? `${cText} ${tag}` : cText;
    }
    case 'inductor': {
      const lText = formatEng(p.inductance ?? 1e-3, 'H', 1).replace('.0 ', ' ');
      const tag = p.inductorType ? INDUCTOR_TYPES[p.inductorType].shortTag : '';
      return tag ? `${lText} ${tag}` : lText;
    }
    case 'voltage_source': {
      const wf = p.waveform ?? 'dc';
      const amp = p.amplitude ?? 5;
      if (wf === 'dc') return `${amp}V DC`;
      const freq = formatEng(p.frequency ?? 1000, 'Hz', 0);
      const wfMap: Record<string, string> = {
        sine: 'AC',
        square: 'SQ',
        triangle: 'TRI',
        pulse: 'PLS',
      };
      return `${amp}V ${wfMap[wf] ?? wf} ${freq}`;
    }
    case 'diode': {
      const dm = p.diodeModel ?? '1N4148';
      if (dm === 'zener') return `Zener ${p.zenerVoltage ?? 5.1}V`;
      return dm;
    }
    case 'bridge_rectifier':
      return BRIDGE_MODELS[p.bridgeModel ?? 'MB6S'].shortTag;
    case 'dual_diode':
      return DUAL_DIODE_MODELS[p.dualDiodeModel ?? 'MBR20100CT'].shortTag;
    case 'led':
      return 'LED';
    case 'switch':
      return p.closed ?? true ? 'بسته' : 'باز';
    case 'current_probe':
      return 'I-Sense';
    case 'bjt':
      return `${(p.bjtPolarity ?? 'npn').toUpperCase()} β=${Math.round(p.beta ?? 100)}`;
    case 'mosfet':
      return `${p.mosfetPolarity === 'pmos' ? 'P-MOS' : 'N-MOS'} Vt=${p.vth ?? 2}V`;
    case 'jfet':
      return `${p.jfetPolarity === 'pjfet' ? 'P-JFET' : 'N-JFET'} Vp=${Math.abs(p.vp ?? 3)}V`;
    case 'transformer': {
      const ratio = Number((p.turnsRatio ?? 1).toPrecision(3));
      const ct = p.primaryCenterTap || p.secondaryCenterTap ? ' CT' : '';
      return `1:${ratio}${ct}`;
    }
    case 'opamp': {
      const preset = p.opampPreset;
      const tag =
        preset && preset !== 'custom' ? preset.toUpperCase() : `±${p.vRail ?? 15}V`;
      return tag;
    }
    case 'speaker':
      return `${p.speakerRe ?? 8}Ω ${p.speakerFs ?? 80}Hz`;
    case 'microphone': {
      const m = p.micType ?? 'electret';
      return m === 'electret' ? 'Electret' : m === 'dynamic' ? 'Dynamic XLR' : 'Cond +48V';
    }
  }
}

export const ComponentSymbol: React.FC<ComponentSymbolProps> = ({
  component,
  selected,
  hasErcError,
  ledBrightness = 0,
  onPointerDown,
  onToggleSwitch,
}) => {
  const strokeColor = hasErcError
    ? '#F43F5E'
    : selected
    ? '#F3C669'
    : '#F2EFE9';
  const dimStroke = hasErcError
    ? '#F43F5E'
    : selected
    ? '#D4AF37'
    : '#A09C92';

  const summary = formatComponentSummary(component);
  const isVertical = component.rotation === 90 || component.rotation === 270;
  const pinDefs = getPinDefs(component.type, component.params);

  // Local bounding box in component coordinates (before rotation)
  const localBounds =
    component.type === 'ground'
      ? { x: -20, y: -22, w: 40, h: 40 }
      : component.type === 'potentiometer'
      ? { x: -42, y: -42, w: 84, h: 64 }
      : component.type === 'bjt' || component.type === 'mosfet' || component.type === 'jfet'
      ? { x: -42, y: -42, w: 74, h: 84 }
      : component.type === 'microphone'
      ? { x: -26, y: -26, w: 70, h: 70 }
      : component.type === 'transformer' ||
        component.type === 'opamp' ||
        component.type === 'speaker' ||
        component.type === 'bridge_rectifier' ||
        component.type === 'dual_diode'
      ? { x: -42, y: -32, w: 84, h: 64 }
      : { x: -40, y: -22, w: 80, h: 44 };

  // Keep text upright regardless of rotation
  const isLarge3Pin =
    component.type === 'bjt' ||
    component.type === 'mosfet' ||
    component.type === 'jfet' ||
    component.type === 'microphone';
  const isMediumMulti =
    component.type === 'transformer' ||
    component.type === 'opamp' ||
    component.type === 'speaker' ||
    component.type === 'bridge_rectifier' ||
    component.type === 'dual_diode';

  const potAnchor =
    component.type === 'potentiometer' && isVertical
      ? component.rotation === 90
        ? 'end'
        : 'start'
      : isVertical
      ? 'start'
      : 'middle';

  const labelOffset =
    component.type === 'ground'
      ? { x: 0, y: 24 }
      : component.type === 'potentiometer'
      ? isVertical
        ? { x: component.rotation === 90 ? -24 : 24, y: -6 }
        : { x: 0, y: 22 }
      : component.type === 'microphone'
      ? isVertical
        ? { x: 46, y: -8 }
        : { x: 0, y: -30 }
      : isLarge3Pin
      ? isVertical
        ? { x: 46, y: -8 }
        : { x: -6, y: -48 }
      : isMediumMulti
      ? isVertical
        ? { x: 36, y: -8 }
        : { x: 0, y: -36 }
      : isVertical
      ? { x: 26, y: -6 }
      : { x: 0, y: -22 };

  const valueOffset =
    component.type === 'ground'
      ? { x: 0, y: 36 }
      : component.type === 'potentiometer'
      ? isVertical
        ? { x: component.rotation === 90 ? -24 : 24, y: 10 }
        : { x: 0, y: 34 }
      : component.type === 'microphone'
      ? isVertical
        ? { x: 46, y: 8 }
        : { x: 0, y: 56 }
      : isLarge3Pin
      ? isVertical
        ? { x: 46, y: 8 }
        : { x: -6, y: 54 }
      : isMediumMulti
      ? isVertical
        ? { x: 36, y: 8 }
        : { x: 0, y: 42 }
      : isVertical
      ? { x: 26, y: 10 }
      : { x: 0, y: 28 };

  const renderShape = () => {
    switch (component.type) {
      case 'ground':
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" fill="none">
            <line x1={0} y1={-20} x2={0} y2={0} />
            <line x1={-14} y1={0} x2={14} y2={0} />
            <line x1={-9} y1={6} x2={9} y2={6} />
            <line x1={-4} y1={12} x2={4} y2={12} />
          </g>
        );

      case 'resistor': {
        const rType = component.params.resistorType ?? 'carbon_film';
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" fill="none">
            <line x1={-40} y1={0} x2={-22} y2={0} />
            <polyline points="-22,0 -18,-8 -11,8 -4,-8 3,8 10,-8 17,8 22,0" />
            <line x1={22} y1={0} x2={40} y2={0} />
            {(rType === 'ntc' || rType === 'ptc') && (
              <g stroke="#E5B84B" strokeWidth={1.5}>
                <line x1={-14} y1={12} x2={14} y2={-12} />
                <line x1={-18} y1={12} x2={-14} y2={12} />
              </g>
            )}
            {rType === 'ldr' && (
              <g stroke="#F3C669" strokeWidth={1.4}>
                <line x1={-10} y1={-19} x2={-3} y2={-12} />
                <polyline points="-7,-12 -3,-12 -3,-16" />
                <line x1={0} y1={-19} x2={7} y2={-12} />
                <polyline points="3,-12 7,-12 7,-16" />
              </g>
            )}
            {rType === 'shunt' && (
              <g stroke="#C88A4B" strokeWidth={1.4}>
                <line x1={-22} y1={-5} x2={-22} y2={5} />
                <line x1={22} y1={-5} x2={22} y2={5} />
              </g>
            )}
          </g>
        );
      }

      case 'potentiometer': {
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" fill="none">
            <line x1={-40} y1={0} x2={-22} y2={0} />
            <polyline points="-22,0 -18,-8 -11,8 -4,-8 3,8 10,-8 17,8 22,0" />
            <line x1={22} y1={0} x2={40} y2={0} />
            {/* Wiper lead & arrow */}
            <line x1={0} y1={-40} x2={0} y2={-11} stroke="#E5B84B" />
            <polygon points="-4,-15 4,-15 0,-8" fill="#E5B84B" stroke="#E5B84B" strokeWidth={1} />
          </g>
        );
      }

      case 'capacitor': {
        const capType = component.params.capType;
        const polarized = capType === 'electrolytic' || capType === 'tantalum';
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" fill="none">
            <line x1={-40} y1={0} x2={-5} y2={0} />
            <line x1={-5} y1={-14} x2={-5} y2={14} strokeWidth={2.5} />
            {polarized ? (
              <>
                <path d="M 7 -14 Q 2 0 7 14" strokeWidth={2.5} />
                <line x1={4} y1={0} x2={40} y2={0} />
                <text x={-16} y={-10} fontSize={10} fontWeight="bold" fill="#E5B84B" stroke="none" className="font-mono">
                  +
                </text>
              </>
            ) : (
              <>
                <line x1={5} y1={-14} x2={5} y2={14} strokeWidth={2.5} />
                <line x1={5} y1={0} x2={40} y2={0} />
              </>
            )}
          </g>
        );
      }

      case 'inductor': {
        const lType = component.params.inductorType ?? 'air_core';
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" fill="none">
            <line x1={-40} y1={0} x2={-24} y2={0} />
            <path d="M -24 0 A 6 6 0 0 1 -12 0 A 6 6 0 0 1 0 0 A 6 6 0 0 1 12 0 A 6 6 0 0 1 24 0" />
            <line x1={24} y1={0} x2={40} y2={0} />
            {lType === 'ferrite_core' && (
              <line x1={-22} y1={-11} x2={22} y2={-11} stroke={dimStroke} strokeWidth={1.8} strokeDasharray="5 3" />
            )}
            {lType === 'power_choke' && (
              <g stroke="#E5B84B" strokeWidth={1.7}>
                <line x1={-22} y1={-10} x2={22} y2={-10} />
                <line x1={-22} y1={-14} x2={22} y2={-14} />
              </g>
            )}
          </g>
        );
      }

      case 'voltage_source': {
        const wf = component.params.waveform ?? 'dc';
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" fill="none">
            <line x1={-40} y1={0} x2={-16} y2={0} />
            <circle cx={0} cy={0} r={16} fill="#141418" />
            <line x1={16} y1={0} x2={40} y2={0} />
            <text x={-26} y={-7} fontSize={11} fontWeight="bold" fill="#E5B84B" stroke="none" className="font-mono">+</text>
            <text x={21} y={-7} fontSize={11} fontWeight="bold" fill={dimStroke} stroke="none" className="font-mono">-</text>
            {wf === 'dc' && (
              <g strokeWidth={1.6}>
                <line x1={-6} y1={-3} x2={6} y2={-3} />
                <line x1={-6} y1={3} x2={6} y2={3} strokeDasharray="3 2" />
              </g>
            )}
            {wf === 'sine' && (
              <path d="M -8 0 Q -4 -8 0 0 T 8 0" strokeWidth={1.8} stroke="#E5B84B" />
            )}
            {(wf === 'square' || wf === 'pulse') && (
              <polyline points="-8,4 -8,-4 0,-4 0,4 8,4" strokeWidth={1.6} stroke="#F3C669" />
            )}
            {wf === 'triangle' && (
              <polyline points="-8,3 -4,-4 4,4 8,-3" strokeWidth={1.6} stroke="#C88A4B" />
            )}
          </g>
        );
      }

      case 'diode': {
        const dm = component.params.diodeModel ?? '1N4148';
        const isSchottky = dm === '1N5819' || dm === 'SS34';
        const isZener = dm === 'zener';
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" fill="none">
            <line x1={-40} y1={0} x2={-10} y2={0} />
            <polygon points="-10,-11 -10,11 10,0" fill="#18181C" />
            <line x1={10} y1={-11} x2={10} y2={11} />
            {isZener && (
              <>
                <line x1={10} y1={-11} x2={5} y2={-15} stroke="#E5B84B" />
                <line x1={10} y1={11} x2={15} y2={15} stroke="#E5B84B" />
              </>
            )}
            {isSchottky && (
              <>
                <polyline points="10,-11 15,-11 15,-7" stroke="#E5B84B" />
                <polyline points="10,11 5,11 5,7" stroke="#E5B84B" />
              </>
            )}
            <line x1={10} y1={0} x2={40} y2={0} />
          </g>
        );
      }

      case 'bridge_rectifier':
        return (
          <g stroke={strokeColor} strokeWidth={1.9} strokeLinejoin="round" strokeLinecap="round" fill="none">
            <rect x={-26} y={-24} width={52} height={48} rx={4} fill="#141418" />
            {/* AC1, AC2 leads */}
            <line x1={-40} y1={-20} x2={-26} y2={-20} />
            <line x1={-40} y1={20} x2={-26} y2={20} />
            {/* +, - leads */}
            <line x1={26} y1={-20} x2={40} y2={-20} />
            <line x1={26} y1={20} x2={40} y2={20} />
            {/* Internal diamond bridge */}
            <polygon points="0,-16 16,0 0,16 -16,0" stroke="#D4AF37" strokeWidth={1.4} fill="#18181C" />
            <polygon points="-4,-3 -4,3 4,0" fill="#E5B84B" stroke="#E5B84B" strokeWidth={1} />
            <text x={-23} y={-13} fontSize={9} fill={dimStroke} stroke="none" className="font-mono">~</text>
            <text x={-23} y={22} fontSize={9} fill={dimStroke} stroke="none" className="font-mono">~</text>
            <text x={17} y={-13} fontSize={10} fontWeight="bold" fill="#E5B84B" stroke="none" className="font-mono">+</text>
            <text x={17} y={22} fontSize={10} fontWeight="bold" fill={dimStroke} stroke="none" className="font-mono">−</text>
          </g>
        );

      case 'dual_diode': {
        const cfg =
          component.params.dualDiodeConfig ??
          DUAL_DIODE_MODELS[component.params.dualDiodeModel ?? 'MBR20100CT'].config;
        const isCA = cfg === 'common_anode';
        return (
          <g stroke={strokeColor} strokeWidth={1.9} strokeLinejoin="round" strokeLinecap="round" fill="none">
            <rect x={-22} y={-26} width={44} height={52} rx={4} fill="#141418" stroke={dimStroke} strokeWidth={1.2} />
            {/* Outer pin leads */}
            <line x1={-40} y1={-20} x2={-12} y2={-20} />
            <line x1={-40} y1={20} x2={-12} y2={20} />
            {/* Common center bus */}
            <polyline points="8,-20 14,-20 14,20 8,20" />
            <line x1={14} y1={0} x2={40} y2={0} />
            {isCA ? (
              <>
                <polygon points="8,-27 8,-13 -6,-20" fill="#18181C" />
                <line x1={-6} y1={-27} x2={-6} y2={-13} stroke="#E5B84B" />
                <polygon points="8,13 8,27 -6,20" fill="#18181C" />
                <line x1={-6} y1={13} x2={-6} y2={27} stroke="#E5B84B" />
              </>
            ) : (
              <>
                <polygon points="-8,-27 -8,-13 6,-20" fill="#18181C" />
                <line x1={6} y1={-27} x2={6} y2={-13} stroke="#E5B84B" />
                <polygon points="-8,13 -8,27 6,20" fill="#18181C" />
                <line x1={6} y1={13} x2={6} y2={27} stroke="#E5B84B" />
              </>
            )}
          </g>
        );
      }

      case 'led': {
        const ledColor = component.params.ledColor ?? 'red';
        const palette = LED_COLORS[ledColor];
        const glowAlpha = Math.max(0, Math.min(1, ledBrightness));
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round">
            {glowAlpha > 0.02 && (
              <circle
                cx={0}
                cy={0}
                r={18 + glowAlpha * 10}
                fill={palette.glow}
                opacity={0.18 + glowAlpha * 0.45}
                stroke="none"
              />
            )}
            <line x1={-40} y1={0} x2={-10} y2={0} fill="none" />
            <polygon
              points="-10,-11 -10,11 10,0"
              fill={glowAlpha > 0.05 ? palette.core : '#18181C'}
              fillOpacity={glowAlpha > 0.05 ? 0.35 + glowAlpha * 0.65 : 1}
            />
            <line x1={10} y1={-11} x2={10} y2={11} />
            <line x1={10} y1={0} x2={40} y2={0} fill="none" />
            <g stroke={palette.core} strokeWidth={1.5}>
              <line x1={2} y1={-14} x2={9} y2={-21} />
              <polyline points="5,-21 9,-21 9,-17" fill="none" />
              <line x1={8} y1={-11} x2={15} y2={-18} />
              <polyline points="11,-18 15,-18 15,-14" fill="none" />
            </g>
          </g>
        );
      }

      case 'switch': {
        const closed = component.params.closed ?? true;
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" fill="none">
            <line x1={-40} y1={0} x2={-14} y2={0} />
            <circle cx={-14} cy={0} r={3} fill="#141418" />
            <circle cx={14} cy={0} r={3} fill="#141418" />
            <line
              x1={-12}
              y1={-1}
              x2={14}
              y2={closed ? 0 : -14}
              stroke={closed ? '#F3C669' : '#A09C92'}
              strokeWidth={2.5}
            />
            <line x1={14} y1={0} x2={40} y2={0} />
            <rect
              x={-20}
              y={-18}
              width={40}
              height={32}
              fill="transparent"
              stroke="none"
              className="cursor-pointer"
              onClick={onToggleSwitch}
            />
          </g>
        );
      }

      case 'current_probe':
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" fill="none">
            <line x1={-40} y1={0} x2={-13} y2={0} />
            <circle cx={0} cy={0} r={13} fill="#18181C" stroke="#E5B84B" />
            <line x1={13} y1={0} x2={40} y2={0} />
            <line x1={-6} y1={0} x2={6} y2={0} stroke="#F3C669" strokeWidth={1.8} />
            <polyline points="2,-4 6,0 2,4" stroke="#F3C669" strokeWidth={1.8} />
          </g>
        );

      case 'bjt': {
        const isPnp = component.params.bjtPolarity === 'pnp';
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none">
            <circle cx={4} cy={0} r={20} fill="#141418" />
            {/* Base lead & bar */}
            <line x1={-40} y1={0} x2={-5} y2={0} />
            <line x1={-5} y1={-12} x2={-5} y2={12} strokeWidth={2.8} />
            {/* Collector leg: (-5,-6) -> (20,-22) -> (20,-40) */}
            <polyline points="-5,-6 20,-22 20,-40" />
            {/* Emitter leg: (-5,6) -> (20,22) -> (20,40) */}
            <polyline points="-5,6 20,22 20,40" />
            {/* Emitter arrow */}
            {isPnp ? (
              <polygon points="-3,7 6,8 2,15" fill="#C88A4B" stroke="#C88A4B" strokeWidth={1} />
            ) : (
              <polygon points="15,19 6,18 10,11" fill="#E5B84B" stroke="#E5B84B" strokeWidth={1} />
            )}
          </g>
        );
      }

      case 'mosfet': {
        const isPmos = component.params.mosfetPolarity === 'pmos';
        const arrowColor = isPmos ? '#C88A4B' : '#E5B84B';
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none">
            <circle cx={4} cy={0} r={20} fill="#141418" />
            {/* Gate lead & insulated gate bar */}
            <line x1={-40} y1={0} x2={-8} y2={0} />
            <line x1={-8} y1={-12} x2={-8} y2={12} strokeWidth={2.4} />
            {/* Segmented enhancement channel */}
            <line x1={-2} y1={-14} x2={-2} y2={-7} strokeWidth={2.4} />
            <line x1={-2} y1={-3.5} x2={-2} y2={3.5} strokeWidth={2.4} />
            <line x1={-2} y1={7} x2={-2} y2={14} strokeWidth={2.4} />
            {/* Drain leg */}
            <polyline points="-2,-10.5 20,-10.5 20,-40" />
            {/* Source + Body tie */}
            <polyline points="-2,10.5 20,10.5 20,40" />
            <polyline points="-2,0 20,0 20,10.5" strokeWidth={1.6} />
            {/* Substrate arrow */}
            {isPmos ? (
              <polygon points="12,0 5,-3.5 5,3.5" fill={arrowColor} stroke={arrowColor} strokeWidth={1} />
            ) : (
              <polygon points="0,0 7,-3.5 7,3.5" fill={arrowColor} stroke={arrowColor} strokeWidth={1} />
            )}
          </g>
        );
      }

      case 'transformer': {
        const primCT = Boolean(component.params.primaryCenterTap);
        const secCT = Boolean(component.params.secondaryCenterTap);
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none">
            {/* Primary leads & 3 coil arcs */}
            <line x1={-40} y1={-20} x2={-15} y2={-20} />
            <line x1={-40} y1={20} x2={-15} y2={20} />
            <path d="M -15 -20 A 6.5 6.67 0 0 1 -15 -6.67 A 6.5 6.67 0 0 1 -15 6.67 A 6.5 6.67 0 0 1 -15 20" />
            {primCT && <line x1={-40} y1={0} x2={-9} y2={0} stroke="#E5B84B" />}

            {/* Laminated magnetic core */}
            <line x1={-2.5} y1={-22} x2={-2.5} y2={22} stroke={dimStroke} strokeWidth={1.8} />
            <line x1={2.5} y1={-22} x2={2.5} y2={22} stroke={dimStroke} strokeWidth={1.8} />

            {/* Secondary coil arcs & leads */}
            <path d="M 15 -20 A 6.5 6.67 0 0 0 15 -6.67 A 6.5 6.67 0 0 0 15 6.67 A 6.5 6.67 0 0 0 15 20" />
            <line x1={15} y1={-20} x2={40} y2={-20} />
            <line x1={15} y1={20} x2={40} y2={20} />
            {secCT && <line x1={9} y1={0} x2={40} y2={0} stroke="#F3C669" />}

            {/* Winding polarity dots */}
            <circle cx={-23} cy={-13} r={2} fill="#E5B84B" stroke="none" />
            <circle cx={23} cy={-13} r={2} fill="#E5B84B" stroke="none" />
          </g>
        );
      }

      case 'opamp':
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none">
            <line x1={-40} y1={-20} x2={-24} y2={-20} />
            <line x1={-40} y1={20} x2={-24} y2={20} />
            <polygon points="-24,-28 -24,28 28,0" fill="#141418" />
            <line x1={28} y1={0} x2={40} y2={0} />
            <text x={-19} y={-11} fontSize={12} fontWeight="bold" fill="#E5B84B" stroke="none" className="font-mono">
              +
            </text>
            <text x={-18} y={20} fontSize={13} fontWeight="bold" fill="#A09C92" stroke="none" className="font-mono">
              −
            </text>
          </g>
        );

      case 'jfet': {
        const isPjfet = component.params.jfetPolarity === 'pjfet';
        const arrowColor = isPjfet ? '#C88A4B' : '#E5B84B';
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none">
            <circle cx={4} cy={0} r={20} fill="#141418" />
            {/* Continuous JFET channel bar */}
            <line x1={-3} y1={-14} x2={-3} y2={14} strokeWidth={2.8} />
            {/* Gate lead */}
            <line x1={-40} y1={0} x2={-5} y2={0} />
            {/* Gate arrow: inward for NJFET, outward for PJFET */}
            {isPjfet ? (
              <polygon points="-14,0 -6,-4 -6,4" fill={arrowColor} stroke={arrowColor} strokeWidth={1} />
            ) : (
              <polygon points="-4,0 -12,-4 -12,4" fill={arrowColor} stroke={arrowColor} strokeWidth={1} />
            )}
            {/* Drain & Source legs */}
            <polyline points="-3,-10 20,-10 20,-40" />
            <polyline points="-3,10 20,10 20,40" />
          </g>
        );
      }

      case 'speaker':
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none">
            <polyline points="-40,-20 -18,-20 -18,-10" />
            <polyline points="-40,20 -18,20 -18,10" />
            <rect x={-18} y={-11} width={14} height={22} fill="#141418" />
            <polygon points="-4,-11 18,-25 18,25 -4,11" fill="#18181C" />
            <path d="M 24 -9 A 12 12 0 0 1 24 9" stroke="#E5B84B" strokeWidth={1.8} />
            <path d="M 30 -15 A 19 19 0 0 1 30 15" stroke="#D4AF37" strokeWidth={1.5} opacity={0.75} />
            <text x={-32} y={-23} fontSize={10} fontWeight="bold" fill="#E5B84B" stroke="none" className="font-mono">
              +
            </text>
            <text x={-32} y={16} fontSize={11} fontWeight="bold" fill={dimStroke} stroke="none" className="font-mono">
              −
            </text>
          </g>
        );

      case 'microphone': {
        const micType = component.params.micType ?? 'electret';
        const isElectret = micType === 'electret';
        const isCondenser = micType === 'condenser';
        return (
          <g stroke={strokeColor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none">
            <circle cx={0} cy={0} r={18} fill="#141418" />
            {/* Diaphragm front grille line */}
            <line x1={-12} y1={-13} x2={-12} y2={13} strokeWidth={2.5} stroke={dimStroke} />

            {isElectret ? (
              <>
                <line x1={18} y1={0} x2={40} y2={0} />
                <line x1={0} y1={18} x2={0} y2={40} />
                <text x={24} y={-6} fontSize={10} fontWeight="bold" fill="#E5B84B" stroke="none" className="font-mono">
                  +
                </text>
                <text x={2} y={2} textAnchor="middle" fontSize={8} fontWeight="bold" fill="#F3C669" stroke="none" className="font-mono">
                  EC
                </text>
              </>
            ) : (
              <>
                <polyline points="14,-11 22,-20 40,-20" />
                <polyline points="14,11 22,20 40,20" />
                <line x1={0} y1={18} x2={0} y2={40} />
                <text x={27} y={-24} fontSize={10} fontWeight="bold" fill="#E5B84B" stroke="none" className="font-mono">
                  +
                </text>
                <text x={27} y={16} fontSize={11} fontWeight="bold" fill="#A09C92" stroke="none" className="font-mono">
                  −
                </text>
                {isCondenser ? (
                  <g stroke="#E5B84B" strokeWidth={1.6}>
                    <line x1={-4} y1={-7} x2={-4} y2={7} />
                    <line x1={2} y1={-7} x2={2} y2={7} />
                  </g>
                ) : (
                  <path d="M -6 0 Q -2 -7 2 0 T 9 0" stroke="#E5B84B" strokeWidth={1.6} />
                )}
              </>
            )}
            <text x={8} y={32} fontSize={7.5} fill={dimStroke} stroke="none" className="font-mono">
              GND
            </text>
          </g>
        );
      }
    }
  };

  return (
    <g
      transform={`translate(${component.x}, ${component.y})`}
      onPointerDown={onPointerDown}
      className="cursor-grab active:cursor-grabbing select-none"
      data-component-id={component.id}
    >
      {/* Rotated symbol geometry, hitbox, selection halo & dynamic pins */}
      <g transform={`rotate(${component.rotation})`}>
        <rect
          x={localBounds.x}
          y={localBounds.y}
          width={localBounds.w}
          height={localBounds.h}
          fill="transparent"
        />

        {selected && (
          <rect
            x={localBounds.x + 2}
            y={localBounds.y + 2}
            width={localBounds.w - 4}
            height={localBounds.h - 4}
            rx={4}
            fill="rgba(212, 175, 55, 0.07)"
            stroke="#D4AF37"
            strokeWidth={1}
            strokeDasharray="4 3"
          />
        )}

        {renderShape()}

        {pinDefs.map((pin) => (
          <circle
            key={pin.name}
            cx={pin.dx}
            cy={pin.dy}
            r={component.type === 'ground' ? 2.5 : 2.8}
            fill={component.type === 'ground' ? dimStroke : '#0E0E10'}
            stroke={component.type === 'ground' ? 'none' : dimStroke}
            strokeWidth={1.5}
          />
        ))}
      </g>

      {/* Upright Labels */}
      {component.type !== 'ground' && (
        <g>
          <text
            x={labelOffset.x}
            y={labelOffset.y}
            textAnchor={potAnchor}
            direction="ltr"
            fontSize={11}
            fontWeight={600}
            fill={selected ? '#F3C669' : '#F2EFE9'}
            className="font-mono pointer-events-none"
          >
            {component.label}
          </text>
          {summary && (
            <text
              x={valueOffset.x}
              y={valueOffset.y}
              textAnchor={potAnchor}
              direction="ltr"
              fontSize={10}
              fill="#A09C92"
              className="font-mono pointer-events-none"
            >
              {summary}
            </text>
          )}
        </g>
      )}
    </g>
  );
};

