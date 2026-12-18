import { CircuitComponent, ComponentType, LedColor } from '../types/circuit';
import {
  BRIDGE_MODELS,
  computeEffectiveResistance,
  computePotentiometerResistances,
  DIODE_MODELS,
  DUAL_DIODE_MODELS,
} from './componentCatalog';

export const SPICE_RELTOL = 1e-4;
export const SPICE_VNTOL = 1e-6;
export const SPICE_ABSTOL = 1e-12;
export const VT_300K = 0.02585199; // kT/q at 300K

// TR-BDF2 Constants: gamma = 2 - sqrt(2)
export const TRBDF2_GAMMA = 2 - Math.SQRT2;
export const TRBDF2_K_BDF = (1 - TRBDF2_GAMMA) / (2 - TRBDF2_GAMMA);
export const TRBDF2_W1 = 1 / (TRBDF2_GAMMA * (2 - TRBDF2_GAMMA));
export const TRBDF2_W0 =
  ((1 - TRBDF2_GAMMA) * (1 - TRBDF2_GAMMA)) / (TRBDF2_GAMMA * (2 - TRBDF2_GAMMA));
export const TRBDF2_K_ERR = Math.abs(
  (-3 * TRBDF2_GAMMA * TRBDF2_GAMMA + 4 * TRBDF2_GAMMA - 2) / (12 * (2 - TRBDF2_GAMMA))
);

export type StepMode = 'dc' | 'be' | 'tr' | 'bdf2';

export interface CompiledDevice {
  component: CircuitComponent;
  nodes: number[]; // netId per pin (0 = GND)
  branchIdx: number; // -1 if none, else starting 0-based index in extra unknowns
  branchCount: number;
  dynIdx: number; // -1 if none, else starting index in dynamic state arrays
  dynCount: number;
  nlIdx: number; // -1 if none, else starting index in nonlinear state array
  nlCount: number;
}

export interface StampContext {
  numNodes: number; // non-ground node count (nets 1..numNodes)
  size: number; // total MNA matrix dimension
  A: Float64Array;
  b: Float64Array;
  xCurr: Float64Array;
  xPrev: Float64Array;
  xMid: Float64Array;
  dynValN: Float64Array;
  dynDerivN: Float64Array;
  dynValMid: Float64Array;
  dynDerivMid: Float64Array;
  nlVoltOld: Float64Array;
  nlLimitedFlag: { limited: boolean };
  mode: StepMode;
  time: number;
  dt: number;
  gmin: number;
  addA: (row: number, col: number, val: number) => void;
  addB: (row: number, val: number) => void;
  nodeVolt: (x: Float64Array, netId: number) => number;
}

export interface ComponentModel {
  type: ComponentType;
  extraUnknowns: number | ((comp: CircuitComponent) => number);
  isNonlinear: boolean;
  nonlinearStateCount?: number | ((comp: CircuitComponent) => number);
  hasDynamicState: boolean;
  dynamicStateCount?: number | ((comp: CircuitComponent) => number);
  initNlState?: (dev: CompiledDevice, x: Float64Array, nlVoltOld: Float64Array, numNodes?: number) => void;
  stamp: (dev: CompiledDevice, ctx: StampContext) => void;
  computeCurrent: (
    dev: CompiledDevice,
    x: Float64Array,
    numNodes: number,
    dynDeriv?: Float64Array,
    gmin?: number
  ) => number;
  /**
   * Returns current LEAVING each pin of the device into the external circuit net.
   * For standard 2-pin elements, defaults to [I, -I] where I flows pin0 -> pin1 inside device.
   */
  getPinCurrents?: (
    dev: CompiledDevice,
    x: Float64Array,
    numNodes: number,
    dynDeriv?: Float64Array,
    gmin?: number
  ) => number[];
  updateDynamicState?: (
    dev: CompiledDevice,
    mode: StepMode,
    dt: number,
    xSol: Float64Array,
    numNodes: number,
    dynValN: Float64Array,
    dynDerivN: Float64Array,
    dynValMid: Float64Array,
    outVal: Float64Array,
    outDeriv: Float64Array
  ) => void;
  computeLte?: (
    dev: CompiledDevice,
    h: number,
    dynValN: Float64Array,
    dynValNext: Float64Array,
    dynDerivN: Float64Array,
    dynDerivMid: Float64Array,
    dynDerivNext: Float64Array
  ) => number;
  nextDiscontinuity?: (dev: CompiledDevice, t: number) => number | null;
}

export function resolveCount(
  val: number | ((comp: CircuitComponent) => number) | undefined,
  comp: CircuitComponent,
  fallback = 0
): number {
  if (val === undefined) return fallback;
  return typeof val === 'function' ? val(comp) : val;
}

/**
 * Evaluates ideal voltage source waveform at time t.
 */
export function evaluateWaveform(comp: CircuitComponent, t: number): number {
  const p = comp.params;
  const wf = p.waveform ?? 'dc';
  const amp = p.amplitude ?? 5;
  const offset = p.offset ?? 0;
  const freq = Math.max(1e-6, p.frequency ?? 1000);
  const phaseRad = ((p.phase ?? 0) * Math.PI) / 180;
  const duty = Math.min(0.98, Math.max(0.02, p.dutyCycle ?? 0.5));

  if (wf === 'dc') {
    return amp + offset;
  }

  const period = 1 / freq;
  const phaseTime = (phaseRad / (2 * Math.PI)) * period;
  let u = ((t + phaseTime) % period) / period;
  if (u < 0) u += 1;

  switch (wf) {
    case 'sine':
      return offset + amp * Math.sin(2 * Math.PI * freq * t + phaseRad);
    case 'square':
      return offset + (u < duty ? amp : -amp);
    case 'pulse':
      return offset + (u < duty ? amp : 0);
    case 'triangle': {
      const val = u < 0.5 ? -1 + 4 * u : 3 - 4 * u;
      return offset + amp * val;
    }
    default:
      return amp + offset;
  }
}

/**
 * SPICE3 pnjlim junction voltage limiting to prevent floating-point overflow and NR divergence.
 */
export function pnjlim(
  vNew: number,
  vOld: number,
  nVt: number,
  vCrit: number
): { vLimited: number; limited: boolean } {
  if (!Number.isFinite(vNew)) {
    return { vLimited: 0, limited: true };
  }
  if (vNew > vCrit && Math.abs(vNew - vOld) > 2 * nVt) {
    if (vOld > 0) {
      const arg = 1 + (vNew - vOld) / nVt;
      if (arg > 0) {
        return { vLimited: vOld + nVt * Math.log(arg), limited: true };
      }
      return { vLimited: vCrit, limited: true };
    }
    return {
      vLimited: vNew > 0 ? nVt * Math.log(vNew / nVt) : vCrit,
      limited: true,
    };
  }
  return { vLimited: vNew, limited: false };
}

/**
 * Smooth SPICE fetlim-inspired gate voltage step limiter for MOSFETs.
 */
export function fetlim(
  vNew: number,
  vOld: number,
  vth: number
): { vLimited: number; limited: boolean } {
  if (!Number.isFinite(vNew)) return { vLimited: 0, limited: true };
  const vtstlo = Math.abs(vOld - vth) + 1.0;
  const vtsthi = 2.0 * vtstlo + 2.0;
  const vtox = vth + 3.5;

  if (vOld >= vth) {
    if (vNew >= vOld) {
      if (vNew - vOld > vtsthi) {
        return { vLimited: vOld + vtsthi, limited: true };
      }
    } else if (vNew < vth) {
      if (vOld - vNew > vtstlo) {
        return { vLimited: Math.max(vth - 0.5, vOld - vtstlo), limited: true };
      }
    }
  } else {
    if (vNew > vth) {
      if (vNew > vtox) {
        return { vLimited: vtox, limited: true };
      }
    } else if (vOld - vNew > 4.0) {
      return { vLimited: vOld - 4.0, limited: true };
    }
  }
  return { vLimited: vNew, limited: false };
}

export interface ResolvedDiodeParams {
  Is: number;
  n: number;
  rs: number;
  trr: number;
  zenerV: number;
}

export function getDiodeParams(comp: CircuitComponent): ResolvedDiodeParams {
  if (comp.type === 'led') {
    const color: LedColor = comp.params.ledColor ?? 'red';
    const defaultParamsByColor: Record<LedColor, { Is: number; n: number }> = {
      red: { Is: 1e-18, n: 1.85 },
      amber: { Is: 1e-19, n: 1.95 },
      green: { Is: 1e-20, n: 2.05 },
      cyan: { Is: 1e-22, n: 2.4 },
    };
    const def = defaultParamsByColor[color];
    return {
      Is: comp.params.saturationCurrent ?? def.Is,
      n: comp.params.idealityFactor ?? def.n,
      rs: 0,
      trr: 0,
      zenerV: 0,
    };
  }

  if (comp.params.diodeModel) {
    const spec = DIODE_MODELS[comp.params.diodeModel];
    return {
      Is: comp.params.saturationCurrent ?? spec.Is,
      n: comp.params.idealityFactor ?? spec.n,
      rs: comp.params.diodeRs ?? spec.rs,
      trr: comp.params.trr ?? spec.trr,
      zenerV:
        comp.params.diodeModel === 'zener'
          ? Math.max(1.2, comp.params.zenerVoltage ?? spec.defaultZenerV ?? 5.1)
          : 0,
    };
  }

  return {
    Is: comp.params.saturationCurrent ?? 2.5e-9,
    n: comp.params.idealityFactor ?? 1.75,
    rs: comp.params.diodeRs ?? 0,
    trr: comp.params.trr ?? 0,
    zenerV: Math.max(0, comp.params.zenerVoltage ?? 0),
  };
}

export function evaluateShockleyDiode(
  vd: number,
  Is: number,
  n: number,
  gmin: number
): { id: number; gd: number } {
  const nVt = n * VT_300K;
  const maxArg = 65.0;
  const arg = vd / nVt;

  if (arg <= maxArg) {
    if (arg < -40) {
      return { id: -Is + gmin * vd, gd: gmin };
    }
    const e = Math.exp(arg);
    return {
      id: Is * (e - 1) + gmin * vd,
      gd: (Is / nVt) * e + gmin,
    };
  }

  const eMax = Math.exp(maxArg);
  const idMax = Is * (eMax - 1);
  const gdMax = (Is / nVt) * eMax;
  const dv = vd - maxArg * nVt;
  return {
    id: idMax + gdMax * dv + gmin * vd,
    gd: gdMax + gmin,
  };
}

export function evaluateDiodeWithRs(
  vTerm: number,
  Is: number,
  n: number,
  rs: number,
  gmin: number
): { id: number; gd: number; idNoGmin: number; gdNoGmin: number } {
  if (rs <= 1e-6) {
    const res = evaluateShockleyDiode(vTerm, Is, n, 0);
    return {
      id: res.id + gmin * vTerm,
      gd: res.gd + gmin,
      idNoGmin: res.id,
      gdNoGmin: res.gd,
    };
  }

  const nVt = n * VT_300K;
  const vCrit = nVt * Math.log(nVt / (Math.SQRT2 * Is));
  let vd = vTerm <= vCrit ? vTerm : Math.min(vCrit + 12 * nVt, vTerm);
  for (let iter = 0; iter < 16; iter++) {
    const s = evaluateShockleyDiode(vd, Is, n, 0);
    const f = vd + rs * s.id - vTerm;
    if (Math.abs(f) < 1e-13) {
      const gdTerm = s.gd / (1 + rs * s.gd);
      return {
        id: s.id + gmin * vTerm,
        gd: gdTerm + gmin,
        idNoGmin: s.id,
        gdNoGmin: gdTerm,
      };
    }
    const df = 1 + rs * s.gd;
    let step = -f / df;
    const maxStep = 5 * nVt;
    if (step > maxStep) step = maxStep;
    else if (step < -maxStep) step = -maxStep;
    vd += step;
  }

  const s = evaluateShockleyDiode(vd, Is, n, 0);
  const gdTerm = s.gd / (1 + rs * s.gd);
  return {
    id: s.id + gmin * vTerm,
    gd: gdTerm + gmin,
    idNoGmin: s.id,
    gdNoGmin: gdTerm,
  };
}

function stampConductance(ctx: StampContext, n0: number, n1: number, g: number): void {
  if (n0 > 0) {
    ctx.addA(n0 - 1, n0 - 1, g);
    if (n1 > 0) ctx.addA(n0 - 1, n1 - 1, -g);
  }
  if (n1 > 0) {
    ctx.addA(n1 - 1, n1 - 1, g);
    if (n0 > 0) ctx.addA(n1 - 1, n0 - 1, -g);
  }
}

function stampCurrentSource(
  ctx: StampContext,
  n0: number,
  n1: number,
  iFrom0To1: number
): void {
  if (n0 > 0) ctx.addB(n0 - 1, -iFrom0To1);
  if (n1 > 0) ctx.addB(n1 - 1, iFrom0To1);
}

// ============================================================================
// Component Plugin Registry
// ============================================================================
export const ComponentRegistry = new Map<ComponentType, ComponentModel>();

export function registerComponentModel(model: ComponentModel): void {
  ComponentRegistry.set(model.type, model);
}

// 1. Ground
registerComponentModel({
  type: 'ground',
  extraUnknowns: 0,
  isNonlinear: false,
  hasDynamicState: false,
  stamp: () => {},
  computeCurrent: () => 0,
  getPinCurrents: () => [0],
});

// 2. Resistor (Carbon, Metal Film, Shunt, NTC, PTC, LDR)
registerComponentModel({
  type: 'resistor',
  extraUnknowns: 0,
  isNonlinear: false,
  hasDynamicState: false,
  stamp: (dev, ctx) => {
    const r = computeEffectiveResistance(dev.component);
    stampConductance(ctx, dev.nodes[0], dev.nodes[1], 1 / r);
  },
  computeCurrent: (dev, x) => {
    const r = computeEffectiveResistance(dev.component);
    const v0 = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const v1 = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    return (v0 - v1) / r;
  },
});

// 2b. Potentiometer (3-pin: 0=Pin1, 1=Wiper, 2=Pin2, Linear B / Audio Log A)
registerComponentModel({
  type: 'potentiometer',
  extraUnknowns: 0,
  isNonlinear: false,
  hasDynamicState: false,
  stamp: (dev, ctx) => {
    const { rTop, rBot } = computePotentiometerResistances(dev.component);
    stampConductance(ctx, dev.nodes[0], dev.nodes[1], 1 / rTop);
    stampConductance(ctx, dev.nodes[1], dev.nodes[2], 1 / rBot);
  },
  computeCurrent: (dev, x) => {
    const { rTop } = computePotentiometerResistances(dev.component);
    const v1 = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vW = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    return (v1 - vW) / rTop;
  },
  getPinCurrents: (dev, x) => {
    const { rTop, rBot } = computePotentiometerResistances(dev.component);
    const v1 = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vW = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const v2 = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    const iTop = (v1 - vW) / rTop;
    const iBot = (vW - v2) / rBot;
    return [iTop, iBot - iTop, -iBot];
  },
});

// 3. Switch
registerComponentModel({
  type: 'switch',
  extraUnknowns: 0,
  isNonlinear: false,
  hasDynamicState: false,
  stamp: (dev, ctx) => {
    const closed = dev.component.params.closed ?? true;
    const g = closed ? 1e3 : 1e-9;
    stampConductance(ctx, dev.nodes[0], dev.nodes[1], g);
  },
  computeCurrent: (dev, x) => {
    const closed = dev.component.params.closed ?? true;
    const g = closed ? 1e3 : 1e-9;
    const v0 = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const v1 = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    return (v0 - v1) * g;
  },
});

// 4. Capacitor (supports Electrolytic, Ceramic MLCC, Film, Tantalum + real series ESR)
registerComponentModel({
  type: 'capacitor',
  extraUnknowns: 0,
  isNonlinear: false,
  hasDynamicState: true,
  dynamicStateCount: 1,
  stamp: (dev, ctx) => {
    const c = Math.max(1e-15, dev.component.params.capacitance ?? 1e-6);
    const esr = Math.max(0, dev.component.params.esr ?? 0);
    const n0 = dev.nodes[0];
    const n1 = dev.nodes[1];

    if (ctx.mode === 'dc') {
      stampConductance(ctx, n0, n1, ctx.gmin);
      return;
    }

    const vcN = ctx.dynValN[dev.dynIdx];
    const icN = ctx.dynDerivN[dev.dynIdx];

    let gC = 0;
    let ieqC = 0;
    if (ctx.mode === 'be') {
      gC = c / ctx.dt;
      ieqC = gC * vcN;
    } else if (ctx.mode === 'tr') {
      gC = (2 * c) / ctx.dt;
      ieqC = gC * vcN + icN;
    } else if (ctx.mode === 'bdf2') {
      const vcMid = ctx.dynValMid[dev.dynIdx];
      gC = c / (TRBDF2_K_BDF * ctx.dt);
      ieqC = gC * (TRBDF2_W1 * vcMid - TRBDF2_W0 * vcN);
    }

    const denom = 1 + gC * esr;
    const gEff = gC / denom;
    const ieqEff = ieqC / denom;
    stampConductance(ctx, n0, n1, gEff);
    stampCurrentSource(ctx, n0, n1, -ieqEff);
  },
  computeCurrent: (dev, _x, _numNodes, dynDeriv) => {
    return dynDeriv ? dynDeriv[dev.dynIdx] : 0;
  },
  updateDynamicState: (
    dev,
    mode,
    dt,
    xSol,
    _numNodes,
    dynValN,
    dynDerivN,
    dynValMid,
    outVal,
    outDeriv
  ) => {
    const c = Math.max(1e-15, dev.component.params.capacitance ?? 1e-6);
    const esr = Math.max(0, dev.component.params.esr ?? 0);
    const v0 = dev.nodes[0] > 0 ? xSol[dev.nodes[0] - 1] : 0;
    const v1 = dev.nodes[1] > 0 ? xSol[dev.nodes[1] - 1] : 0;
    const vDiff = v0 - v1;

    if (mode === 'dc') {
      outVal[dev.dynIdx] = vDiff;
      outDeriv[dev.dynIdx] = 0;
      return;
    }

    let gC = 0;
    let ieqC = 0;
    if (mode === 'be') {
      gC = c / dt;
      ieqC = gC * dynValN[dev.dynIdx];
    } else if (mode === 'tr') {
      gC = (2 * c) / dt;
      ieqC = gC * dynValN[dev.dynIdx] + dynDerivN[dev.dynIdx];
    } else if (mode === 'bdf2') {
      gC = c / (TRBDF2_K_BDF * dt);
      ieqC = gC * (TRBDF2_W1 * dynValMid[dev.dynIdx] - TRBDF2_W0 * dynValN[dev.dynIdx]);
    }

    const denom = 1 + gC * esr;
    const vcInternal = (vDiff + esr * ieqC) / denom;
    const iCap = gC * vcInternal - ieqC;
    outVal[dev.dynIdx] = vcInternal;
    outDeriv[dev.dynIdx] = iCap;
  },
  computeLte: (dev, h, dynValN, dynValNext, dynDerivN, dynDerivMid, dynDerivNext) => {
    const c = Math.max(1e-15, dev.component.params.capacitance ?? 1e-6);
    const idx = dev.dynIdx;
    const dividedDiff =
      (1 / TRBDF2_GAMMA) * dynDerivN[idx] -
      (1 / (TRBDF2_GAMMA * (1 - TRBDF2_GAMMA))) * dynDerivMid[idx] +
      (1 / (1 - TRBDF2_GAMMA)) * dynDerivNext[idx];
    const errV = TRBDF2_K_ERR * (h / c) * Math.abs(dividedDiff);
    const tolV = SPICE_RELTOL * Math.max(Math.abs(dynValNext[idx]), Math.abs(dynValN[idx])) + SPICE_VNTOL;
    return errV / tolV;
  },
});

// 5. Inductor (Air-core, Ferrite-core, Power Choke with DCR and smooth Isat saturation)
function evalInductorFlux(i: number, l0: number, iSat: number): { phi: number; lDiff: number } {
  if (iSat <= 0) {
    return { phi: l0 * i, lDiff: l0 };
  }
  const lMin = 0.08 * l0;
  const ratio = i / iSat;
  return {
    phi: lMin * i + (l0 - lMin) * iSat * Math.atan(ratio),
    lDiff: lMin + (l0 - lMin) / (1 + ratio * ratio),
  };
}

registerComponentModel({
  type: 'inductor',
  extraUnknowns: 1,
  isNonlinear: true,
  nonlinearStateCount: 1,
  hasDynamicState: true,
  dynamicStateCount: 1,
  initNlState: (dev, x, nlVoltOld, numNodes = 0) => {
    nlVoltOld[dev.nlIdx] = x[numNodes + dev.branchIdx] ?? 0;
  },
  stamp: (dev, ctx) => {
    const p = dev.component.params;
    const l0 = Math.max(1e-12, p.inductance ?? 1e-3);
    const dcr = Math.max(0, p.dcr ?? 0);
    const iSat = p.iSat && p.iSat > 0 ? p.iSat : 0;
    const n0 = dev.nodes[0];
    const n1 = dev.nodes[1];
    const row = ctx.numNodes + dev.branchIdx;

    if (n0 > 0) {
      ctx.addA(n0 - 1, row, 1);
      ctx.addA(row, n0 - 1, 1);
    }
    if (n1 > 0) {
      ctx.addA(n1 - 1, row, -1);
      ctx.addA(row, n1 - 1, -1);
    }

    if (ctx.mode === 'dc') {
      ctx.addA(row, row, -Math.max(1e-9, dcr));
      return;
    }

    if (dcr > 0) {
      ctx.addA(row, row, -dcr);
    }

    const iCurr = ctx.xCurr[row];
    const iOld = ctx.nlVoltOld[dev.nlIdx];
    let iLim = iCurr;
    if (iSat > 0) {
      const maxStep = 0.5 * iSat;
      const diff = iCurr - iOld;
      if (Math.abs(diff) > maxStep) {
        iLim = iOld + Math.sign(diff) * maxStep;
        ctx.nlLimitedFlag.limited = true;
      }
    }
    ctx.nlVoltOld[dev.nlIdx] = iLim;

    const { phi: phiCurr, lDiff } = evalInductorFlux(iLim, l0, iSat);
    const phiN = ctx.dynValN[dev.dynIdx];
    const vlN = ctx.dynDerivN[dev.dynIdx];

    if (ctx.mode === 'be') {
      const req = lDiff / ctx.dt;
      ctx.addA(row, row, -req);
      ctx.addB(row, (phiCurr - phiN) / ctx.dt - req * iLim);
    } else if (ctx.mode === 'tr') {
      const req = (2 * lDiff) / ctx.dt;
      ctx.addA(row, row, -req);
      ctx.addB(row, (2 / ctx.dt) * (phiCurr - phiN) - vlN - req * iLim);
    } else if (ctx.mode === 'bdf2') {
      const phiMid = ctx.dynValMid[dev.dynIdx];
      const invDt = 1 / (TRBDF2_K_BDF * ctx.dt);
      const req = lDiff * invDt;
      ctx.addA(row, row, -req);
      ctx.addB(row, (phiCurr - (TRBDF2_W1 * phiMid - TRBDF2_W0 * phiN)) * invDt - req * iLim);
    }
  },
  computeCurrent: (dev, x, numNodes) => {
    return x[numNodes + dev.branchIdx];
  },
  updateDynamicState: (dev, _mode, _dt, xSol, numNodes, _dvn, _ddn, _dvm, outVal, outDeriv) => {
    const p = dev.component.params;
    const l0 = Math.max(1e-12, p.inductance ?? 1e-3);
    const dcr = Math.max(0, p.dcr ?? 0);
    const iSat = p.iSat && p.iSat > 0 ? p.iSat : 0;
    const v0 = dev.nodes[0] > 0 ? xSol[dev.nodes[0] - 1] : 0;
    const v1 = dev.nodes[1] > 0 ? xSol[dev.nodes[1] - 1] : 0;
    const iBranch = xSol[numNodes + dev.branchIdx];
    outVal[dev.dynIdx] = evalInductorFlux(iBranch, l0, iSat).phi;
    outDeriv[dev.dynIdx] = v0 - v1 - dcr * iBranch;
  },
  computeLte: (dev, h, dynValN, dynValNext, dynDerivN, dynDerivMid, dynDerivNext) => {
    const l0 = Math.max(1e-12, dev.component.params.inductance ?? 1e-3);
    const idx = dev.dynIdx;
    const dividedDiff =
      (1 / TRBDF2_GAMMA) * dynDerivN[idx] -
      (1 / (TRBDF2_GAMMA * (1 - TRBDF2_GAMMA))) * dynDerivMid[idx] +
      (1 / (1 - TRBDF2_GAMMA)) * dynDerivNext[idx];
    const errPhi = TRBDF2_K_ERR * h * Math.abs(dividedDiff);
    const tolPhi =
      SPICE_RELTOL * Math.max(Math.abs(dynValNext[idx]), Math.abs(dynValN[idx])) + l0 * SPICE_ABSTOL;
    return errPhi / tolPhi;
  },
});

// 6. Voltage Source
registerComponentModel({
  type: 'voltage_source',
  extraUnknowns: 1,
  isNonlinear: false,
  hasDynamicState: false,
  stamp: (dev, ctx) => {
    const n0 = dev.nodes[0];
    const n1 = dev.nodes[1];
    const row = ctx.numNodes + dev.branchIdx;

    if (n0 > 0) {
      ctx.addA(n0 - 1, row, 1);
      ctx.addA(row, n0 - 1, 1);
    }
    if (n1 > 0) {
      ctx.addA(n1 - 1, row, -1);
      ctx.addA(row, n1 - 1, -1);
    }

    const rInt = Math.max(0, dev.component.params.rInternal ?? 0);
    if (rInt > 0) {
      ctx.addA(row, row, -rInt);
    }

    const vVal = evaluateWaveform(dev.component, ctx.mode === 'dc' ? 0 : ctx.time);
    ctx.addB(row, vVal);
  },
  computeCurrent: (dev, x, numNodes) => {
    return x[numNodes + dev.branchIdx];
  },
  nextDiscontinuity: (dev, t) => {
    const wf = dev.component.params.waveform ?? 'dc';
    if (wf !== 'square' && wf !== 'pulse') return null;

    const freq = Math.max(1e-6, dev.component.params.frequency ?? 1000);
    const period = 1 / freq;
    const phaseRad = ((dev.component.params.phase ?? 0) * Math.PI) / 180;
    const phaseTime = (phaseRad / (2 * Math.PI)) * period;
    const duty = Math.min(0.98, Math.max(0.02, dev.component.params.dutyCycle ?? 0.5));

    const shifted = t + phaseTime;
    const k = Math.floor(shifted / period);
    const candidates = [
      k * period - phaseTime,
      (k + duty) * period - phaseTime,
      (k + 1) * period - phaseTime,
      (k + 1 + duty) * period - phaseTime,
    ];
    let best: number | null = null;
    for (const c of candidates) {
      if (c > t + 1e-12 && (best === null || c < best)) {
        best = c;
      }
    }
    return best;
  },
});

// 7. Current Probe (ideal 0V branch sensor)
registerComponentModel({
  type: 'current_probe',
  extraUnknowns: 1,
  isNonlinear: false,
  hasDynamicState: false,
  stamp: (dev, ctx) => {
    const n0 = dev.nodes[0];
    const n1 = dev.nodes[1];
    const row = ctx.numNodes + dev.branchIdx;

    if (n0 > 0) {
      ctx.addA(n0 - 1, row, 1);
      ctx.addA(row, n0 - 1, 1);
    }
    if (n1 > 0) {
      ctx.addA(n1 - 1, row, -1);
      ctx.addA(row, n1 - 1, -1);
    }
  },
  computeCurrent: (dev, x, numNodes) => {
    return x[numNodes + dev.branchIdx];
  },
});

// 8 & 9. Diode (1N4148, 1N4007, 1N5819, SS34, UF4007, BYV27, Zener) & LED
const ZENER_IS = 1e-9;
const ZENER_N = 1.25;
const ZENER_NVT = ZENER_N * VT_300K;
const ZENER_VK = ZENER_NVT * Math.log(5e-3 / ZENER_IS); // ~0.498V knee at IBV = 5mA

function getZenerParams(zenerV: number, rs: number): { vShift: number; rz: number } {
  return {
    vShift: Math.max(0.2, zenerV - ZENER_VK),
    rz: Math.min(4.0, Math.max(0.8, rs * 2)),
  };
}

function evalDiodeRecoveryCurrent(
  mode: StepMode,
  dt: number,
  qCurr: number,
  qN: number,
  qMid: number,
  iDiffN: number
): number {
  if (mode === 'dc' || dt <= 0) return 0;
  if (mode === 'be') return (qCurr - qN) / dt;
  if (mode === 'tr') return (2 / dt) * (qCurr - qN) - iDiffN;
  return (qCurr - (TRBDF2_W1 * qMid - TRBDF2_W0 * qN)) / (TRBDF2_K_BDF * dt);
}

registerComponentModel({
  type: 'diode',
  extraUnknowns: 0,
  isNonlinear: true,
  nonlinearStateCount: 2, // [vFwdLim, vZenerRevLim]
  hasDynamicState: true,
  dynamicStateCount: 1, // stored recovery charge Q = trr * max(0, Id)
  initNlState: (dev, x, nlVoltOld) => {
    const v0 = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const v1 = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vd = v0 - v1;
    const { rs, zenerV } = getDiodeParams(dev.component);
    nlVoltOld[dev.nlIdx] = vd;
    nlVoltOld[dev.nlIdx + 1] = zenerV > 0 ? -vd - getZenerParams(zenerV, rs).vShift : 0;
  },
  stamp: (dev, ctx) => {
    const n0 = dev.nodes[0];
    const n1 = dev.nodes[1];
    const { Is, n, rs, trr, zenerV } = getDiodeParams(dev.component);
    const nVt = n * VT_300K;
    const vCrit = nVt * Math.log(nVt / (Math.SQRT2 * Is));

    const vNew = ctx.nodeVolt(ctx.xCurr, n0) - ctx.nodeVolt(ctx.xCurr, n1);
    const limF = pnjlim(vNew, ctx.nlVoltOld[dev.nlIdx], nVt, vCrit);
    if (limF.limited) ctx.nlLimitedFlag.limited = true;
    const vLim = limF.vLimited;
    ctx.nlVoltOld[dev.nlIdx] = vLim;

    const fwd = evaluateDiodeWithRs(vLim, Is, n, rs, ctx.gmin);
    let gdTotal = fwd.gd;
    let ieqTotal = fwd.id - fwd.gd * vLim;

    // Reverse recovery minority-carrier charge storage (Q = trr * Id_fwd)
    if (trr > 0 && ctx.mode !== 'dc' && ctx.dt > 0) {
      const qCurr = fwd.idNoGmin > 0 ? trr * fwd.idNoGmin : 0;
      const cDiff = fwd.idNoGmin > 0 ? trr * fwd.gdNoGmin : 0;
      const qN = ctx.dynValN[dev.dynIdx];
      const qMid = ctx.dynValMid[dev.dynIdx];
      const iDiffN = ctx.dynDerivN[dev.dynIdx];
      const iDiff = evalDiodeRecoveryCurrent(ctx.mode, ctx.dt, qCurr, qN, qMid, iDiffN);

      const scale =
        ctx.mode === 'be'
          ? 1 / ctx.dt
          : ctx.mode === 'tr'
          ? 2 / ctx.dt
          : 1 / (TRBDF2_K_BDF * ctx.dt);
      const gDiff = cDiff * scale;
      gdTotal += gDiff;
      ieqTotal += iDiff - gDiff * vLim;
    }

    // Zener reverse breakdown junction
    if (zenerV > 0) {
      const { vShift, rz } = getZenerParams(zenerV, rs);
      const vCritZ = ZENER_NVT * Math.log(ZENER_NVT / (Math.SQRT2 * ZENER_IS));
      const vzNew = -vNew - vShift;
      const limZ = pnjlim(vzNew, ctx.nlVoltOld[dev.nlIdx + 1], ZENER_NVT, vCritZ);
      if (limZ.limited) ctx.nlLimitedFlag.limited = true;
      const vzLim = limZ.vLimited;
      ctx.nlVoltOld[dev.nlIdx + 1] = vzLim;

      const rev = evaluateDiodeWithRs(vzLim, ZENER_IS, ZENER_N, rz, 0);
      gdTotal += rev.gd;
      ieqTotal += -rev.id + rev.gd * (vzLim + vShift);
    }

    stampConductance(ctx, n0, n1, gdTotal);
    stampCurrentSource(ctx, n0, n1, ieqTotal);
  },
  updateDynamicState: (
    dev,
    mode,
    dt,
    xSol,
    _numNodes,
    dynValN,
    dynDerivN,
    dynValMid,
    outVal,
    outDeriv
  ) => {
    const { Is, n, rs, trr } = getDiodeParams(dev.component);
    if (trr <= 0) {
      outVal[dev.dynIdx] = 0;
      outDeriv[dev.dynIdx] = 0;
      return;
    }
    const v0 = dev.nodes[0] > 0 ? xSol[dev.nodes[0] - 1] : 0;
    const v1 = dev.nodes[1] > 0 ? xSol[dev.nodes[1] - 1] : 0;
    const fwd = evaluateDiodeWithRs(v0 - v1, Is, n, rs, 0);
    const qCurr = fwd.idNoGmin > 0 ? trr * fwd.idNoGmin : 0;
    outVal[dev.dynIdx] = qCurr;
    outDeriv[dev.dynIdx] = evalDiodeRecoveryCurrent(
      mode,
      dt,
      qCurr,
      dynValN[dev.dynIdx],
      dynValMid[dev.dynIdx],
      dynDerivN[dev.dynIdx]
    );
  },
  computeLte: (dev, h, dynValN, dynValNext, dynDerivN, dynDerivMid, dynDerivNext) => {
    const { trr } = getDiodeParams(dev.component);
    if (trr <= 0) return 0;
    const idx = dev.dynIdx;
    const dividedDiff =
      (1 / TRBDF2_GAMMA) * dynDerivN[idx] -
      (1 / (TRBDF2_GAMMA * (1 - TRBDF2_GAMMA))) * dynDerivMid[idx] +
      (1 / (1 - TRBDF2_GAMMA)) * dynDerivNext[idx];
    const errQ = TRBDF2_K_ERR * h * Math.abs(dividedDiff);
    const tolQ =
      SPICE_RELTOL * Math.max(Math.abs(dynValNext[idx]), Math.abs(dynValN[idx])) +
      trr * 1e-6 +
      1e-14;
    return errQ / tolQ;
  },
  computeCurrent: (dev, x, _numNodes, dynDeriv, gmin = SPICE_ABSTOL) => {
    const n0 = dev.nodes[0];
    const n1 = dev.nodes[1];
    const v0 = n0 > 0 ? x[n0 - 1] : 0;
    const v1 = n1 > 0 ? x[n1 - 1] : 0;
    const vd = v0 - v1;
    const { Is, n, rs, trr, zenerV } = getDiodeParams(dev.component);
    let iTot = evaluateDiodeWithRs(vd, Is, n, rs, gmin).id;
    if (zenerV > 0) {
      const { vShift, rz } = getZenerParams(zenerV, rs);
      iTot -= evaluateDiodeWithRs(-vd - vShift, ZENER_IS, ZENER_N, rz, 0).id;
    }
    if (trr > 0 && dynDeriv && dev.dynIdx >= 0) {
      iTot += dynDeriv[dev.dynIdx];
    }
    return iTot;
  },
});

function stampLedJunction(dev: CompiledDevice, ctx: StampContext): void {
  const n0 = dev.nodes[0];
  const n1 = dev.nodes[1];
  const { Is, n } = getDiodeParams(dev.component);
  const nVt = n * VT_300K;
  const vCrit = nVt * Math.log(nVt / (Math.SQRT2 * Is));

  const vNew = ctx.nodeVolt(ctx.xCurr, n0) - ctx.nodeVolt(ctx.xCurr, n1);
  const vOld = ctx.nlVoltOld[dev.nlIdx];
  const { vLimited, limited } = pnjlim(vNew, vOld, nVt, vCrit);
  if (limited) ctx.nlLimitedFlag.limited = true;
  ctx.nlVoltOld[dev.nlIdx] = vLimited;

  const { id, gd } = evaluateShockleyDiode(vLimited, Is, n, ctx.gmin);
  const ieq = id - gd * vLimited;

  stampConductance(ctx, n0, n1, gd);
  stampCurrentSource(ctx, n0, n1, ieq);
}

function computeLedCurrent(
  dev: CompiledDevice,
  x: Float64Array,
  _numNodes: number,
  _dynDeriv?: Float64Array,
  gmin = SPICE_ABSTOL
): number {
  const n0 = dev.nodes[0];
  const n1 = dev.nodes[1];
  const v0 = n0 > 0 ? x[n0 - 1] : 0;
  const v1 = n1 > 0 ? x[n1 - 1] : 0;
  const { Is, n } = getDiodeParams(dev.component);
  return evaluateShockleyDiode(v0 - v1, Is, n, gmin).id;
}

registerComponentModel({
  type: 'led',
  extraUnknowns: 0,
  isNonlinear: true,
  nonlinearStateCount: 1,
  hasDynamicState: false,
  stamp: stampLedJunction,
  computeCurrent: computeLedCurrent,
});

// 9b. 4-Pin Full-Wave Bridge Rectifier (Pins: 0=AC1, 1=AC2, 2=+, 3=-)
const BRIDGE_DIODE_PAIRS: ReadonlyArray<[number, number]> = [
  [0, 2], // D1: AC1 -> +
  [1, 2], // D2: AC2 -> +
  [3, 0], // D3: - -> AC1
  [3, 1], // D4: - -> AC2
];

registerComponentModel({
  type: 'bridge_rectifier',
  extraUnknowns: 0,
  isNonlinear: true,
  nonlinearStateCount: 4,
  hasDynamicState: false,
  initNlState: (dev, x, nlVoltOld) => {
    for (let k = 0; k < 4; k++) {
      const [pA, pK] = BRIDGE_DIODE_PAIRS[k];
      const vA = dev.nodes[pA] > 0 ? x[dev.nodes[pA] - 1] : 0;
      const vK = dev.nodes[pK] > 0 ? x[dev.nodes[pK] - 1] : 0;
      nlVoltOld[dev.nlIdx + k] = vA - vK;
    }
  },
  stamp: (dev, ctx) => {
    const spec = BRIDGE_MODELS[dev.component.params.bridgeModel ?? 'MB6S'];
    const nVt = spec.n * VT_300K;
    const vCrit = nVt * Math.log(nVt / (Math.SQRT2 * spec.Is));

    for (let k = 0; k < 4; k++) {
      const [pA, pK] = BRIDGE_DIODE_PAIRS[k];
      const nA = dev.nodes[pA];
      const nK = dev.nodes[pK];
      const vNew = ctx.nodeVolt(ctx.xCurr, nA) - ctx.nodeVolt(ctx.xCurr, nK);
      const lim = pnjlim(vNew, ctx.nlVoltOld[dev.nlIdx + k], nVt, vCrit);
      if (lim.limited) ctx.nlLimitedFlag.limited = true;
      ctx.nlVoltOld[dev.nlIdx + k] = lim.vLimited;

      const { id, gd } = evaluateDiodeWithRs(lim.vLimited, spec.Is, spec.n, spec.rs, ctx.gmin);
      stampConductance(ctx, nA, nK, gd);
      stampCurrentSource(ctx, nA, nK, id - gd * lim.vLimited);
    }
  },
  computeCurrent: (dev, x, _numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const spec = BRIDGE_MODELS[dev.component.params.bridgeModel ?? 'MB6S'];
    const vAC1 = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vAC2 = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vPlus = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    const i1 = evaluateDiodeWithRs(vAC1 - vPlus, spec.Is, spec.n, spec.rs, gmin).id;
    const i2 = evaluateDiodeWithRs(vAC2 - vPlus, spec.Is, spec.n, spec.rs, gmin).id;
    return i1 + i2;
  },
  getPinCurrents: (dev, x, _numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const spec = BRIDGE_MODELS[dev.component.params.bridgeModel ?? 'MB6S'];
    const v = dev.nodes.map((nid) => (nid > 0 ? x[nid - 1] : 0));
    const pinCurr = [0, 0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const [pA, pK] = BRIDGE_DIODE_PAIRS[k];
      const id = evaluateDiodeWithRs(v[pA] - v[pK], spec.Is, spec.n, spec.rs, gmin).id;
      pinCurr[pA] += id;
      pinCurr[pK] -= id;
    }
    return pinCurr;
  },
});

// 9c. 3-Pin Dual Diode / Dual Schottky (Pins: 0=Pin1, 1=COM, 2=Pin2)
function getDualDiodePairs(comp: CircuitComponent): {
  pairs: ReadonlyArray<[number, number]>;
  Is: number;
  n: number;
  rs: number;
} {
  const spec = DUAL_DIODE_MODELS[comp.params.dualDiodeModel ?? 'MBR20100CT'];
  const cfg = comp.params.dualDiodeConfig ?? spec.config;
  const pairs: ReadonlyArray<[number, number]> =
    cfg === 'common_anode'
      ? [
          [1, 0], // COM -> Pin1
          [1, 2], // COM -> Pin2
        ]
      : [
          [0, 1], // Pin1 -> COM
          [2, 1], // Pin2 -> COM
        ];
  return { pairs, Is: spec.Is, n: spec.n, rs: spec.rs };
}

registerComponentModel({
  type: 'dual_diode',
  extraUnknowns: 0,
  isNonlinear: true,
  nonlinearStateCount: 2,
  hasDynamicState: false,
  initNlState: (dev, x, nlVoltOld) => {
    const { pairs } = getDualDiodePairs(dev.component);
    for (let k = 0; k < 2; k++) {
      const [pA, pK] = pairs[k];
      const vA = dev.nodes[pA] > 0 ? x[dev.nodes[pA] - 1] : 0;
      const vK = dev.nodes[pK] > 0 ? x[dev.nodes[pK] - 1] : 0;
      nlVoltOld[dev.nlIdx + k] = vA - vK;
    }
  },
  stamp: (dev, ctx) => {
    const { pairs, Is, n, rs } = getDualDiodePairs(dev.component);
    const nVt = n * VT_300K;
    const vCrit = nVt * Math.log(nVt / (Math.SQRT2 * Is));

    for (let k = 0; k < 2; k++) {
      const [pA, pK] = pairs[k];
      const nA = dev.nodes[pA];
      const nK = dev.nodes[pK];
      const vNew = ctx.nodeVolt(ctx.xCurr, nA) - ctx.nodeVolt(ctx.xCurr, nK);
      const lim = pnjlim(vNew, ctx.nlVoltOld[dev.nlIdx + k], nVt, vCrit);
      if (lim.limited) ctx.nlLimitedFlag.limited = true;
      ctx.nlVoltOld[dev.nlIdx + k] = lim.vLimited;

      const { id, gd } = evaluateDiodeWithRs(lim.vLimited, Is, n, rs, ctx.gmin);
      stampConductance(ctx, nA, nK, gd);
      stampCurrentSource(ctx, nA, nK, id - gd * lim.vLimited);
    }
  },
  computeCurrent: (dev, x, _numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const { pairs, Is, n, rs } = getDualDiodePairs(dev.component);
    const v = dev.nodes.map((nid) => (nid > 0 ? x[nid - 1] : 0));
    const i1 = evaluateDiodeWithRs(v[pairs[0][0]] - v[pairs[0][1]], Is, n, rs, gmin).id;
    const i2 = evaluateDiodeWithRs(v[pairs[1][0]] - v[pairs[1][1]], Is, n, rs, gmin).id;
    return i1 + i2;
  },
  getPinCurrents: (dev, x, _numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const { pairs, Is, n, rs } = getDualDiodePairs(dev.component);
    const v = dev.nodes.map((nid) => (nid > 0 ? x[nid - 1] : 0));
    const pinCurr = [0, 0, 0];
    for (let k = 0; k < 2; k++) {
      const [pA, pK] = pairs[k];
      const id = evaluateDiodeWithRs(v[pA] - v[pK], Is, n, rs, gmin).id;
      pinCurr[pA] += id;
      pinCurr[pK] -= id;
    }
    return pinCurr;
  },
});

// ============================================================================
// Phase 2 Components
// ============================================================================

// 10. BJT (Ebers-Moll NPN / PNP with pnjlim & Gmin)
// Pins: 0 = C, 1 = B, 2 = E
function getBjtModelParams(comp: CircuitComponent) {
  const p = comp.params;
  const isPnp = p.bjtPolarity === 'pnp';
  const betaF = Math.max(5, p.beta ?? 100);
  const betaR = 2.0;
  const Is = Math.max(1e-18, p.saturationCurrent ?? 1e-14);
  // Optional collector saturation resistance mapped from Vce_sat (~0.2V nominal at 20mA)
  const vceSat = Math.max(0.02, p.vceSat ?? 0.2);
  const rSat = Math.max(0.5, (vceSat - 0.1) / 0.02); // subtle realistic ohmic saturation drop if needed
  return { isPnp, betaF, betaR, Is, rSat };
}

function evaluateBjtCurrents(
  vC: number,
  vB: number,
  vE: number,
  comp: CircuitComponent,
  gmin: number
): { iC: number; iB: number; iE: number } {
  const { isPnp, betaF, betaR, Is } = getBjtModelParams(comp);
  const sign = isPnp ? -1 : 1;
  const vBE = sign * (vB - vE);
  const vBC = sign * (vB - vC);

  const f = evaluateShockleyDiode(vBE, Is, 1.0, 0);
  const r = evaluateShockleyDiode(vBC, Is, 1.0, 0);

  const iC = sign * (f.id - (1 + 1 / betaR) * r.id + gmin * (vC - vE) * sign - gmin * vBC);
  const iB = sign * (f.id / betaF + r.id / betaR + gmin * (vBE + vBC));
  const iE = -(iC + iB);
  return { iC, iB, iE };
}

registerComponentModel({
  type: 'bjt',
  extraUnknowns: 0,
  isNonlinear: true,
  nonlinearStateCount: 2, // [vBE_lim, vBC_lim]
  hasDynamicState: false,
  initNlState: (dev, x, nlVoltOld) => {
    const { isPnp } = getBjtModelParams(dev.component);
    const sign = isPnp ? -1 : 1;
    const vC = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vB = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vE = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    nlVoltOld[dev.nlIdx] = sign * (vB - vE);
    nlVoltOld[dev.nlIdx + 1] = sign * (vB - vC);
  },
  stamp: (dev, ctx) => {
    const nC = dev.nodes[0];
    const nB = dev.nodes[1];
    const nE = dev.nodes[2];
    const { isPnp, betaF, betaR, Is } = getBjtModelParams(dev.component);
    const sign = isPnp ? -1 : 1;

    const vC = ctx.nodeVolt(ctx.xCurr, nC);
    const vB = ctx.nodeVolt(ctx.xCurr, nB);
    const vE = ctx.nodeVolt(ctx.xCurr, nE);

    const vBENew = sign * (vB - vE);
    const vBCNew = sign * (vB - vC);
    const vCrit = VT_300K * Math.log(VT_300K / (Math.SQRT2 * Is));

    const limBE = pnjlim(vBENew, ctx.nlVoltOld[dev.nlIdx], VT_300K, vCrit);
    const limBC = pnjlim(vBCNew, ctx.nlVoltOld[dev.nlIdx + 1], VT_300K, vCrit);
    if (limBE.limited || limBC.limited) ctx.nlLimitedFlag.limited = true;

    const vBELim = limBE.vLimited;
    const vBCLim = limBC.vLimited;
    ctx.nlVoltOld[dev.nlIdx] = vBELim;
    ctx.nlVoltOld[dev.nlIdx + 1] = vBCLim;

    const f = evaluateShockleyDiode(vBELim, Is, 1.0, 0);
    const r = evaluateShockleyDiode(vBCLim, Is, 1.0, 0);
    const gf = f.gd;
    const gr = r.gd;
    const gmin = ctx.gmin;

    // Exact 3x3 Jacobian matrix (dI_k / dV_m is invariant under sign = +/-1!)
    const jCC = (1 + 1 / betaR) * gr + 2 * gmin;
    const jCB = gf - (1 + 1 / betaR) * gr - gmin;
    const jCE = -gf - gmin;

    const jBC = -(1 / betaR) * gr - gmin;
    const jBB = gf / betaF + gr / betaR + 2 * gmin;
    const jBE = -gf / betaF - gmin;

    const jEC = -gr - gmin;
    const jEB = -(1 + 1 / betaF) * gf + gr - gmin;
    const jEE = (1 + 1 / betaF) * gf + 2 * gmin;

    const add = (rNode: number, cNode: number, val: number) => {
      if (rNode > 0 && cNode > 0) ctx.addA(rNode - 1, cNode - 1, val);
    };
    add(nC, nC, jCC); add(nC, nB, jCB); add(nC, nE, jCE);
    add(nB, nC, jBC); add(nB, nB, jBB); add(nB, nE, jBE);
    add(nE, nC, jEC); add(nE, nB, jEB); add(nE, nE, jEE);

    // Equivalent current source terms (linear gmin terms cancel in I - J*V)
    const ifEq = f.id - gf * vBELim;
    const irEq = r.id - gr * vBCLim;

    const iCConst = sign * (ifEq - (1 + 1 / betaR) * irEq);
    const iBConst = sign * (ifEq / betaF + irEq / betaR);
    const iEConst = -(iCConst + iBConst);

    if (nC > 0) ctx.addB(nC - 1, -iCConst);
    if (nB > 0) ctx.addB(nB - 1, -iBConst);
    if (nE > 0) ctx.addB(nE - 1, -iEConst);
  },
  computeCurrent: (dev, x, _numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const vC = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vB = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vE = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    return evaluateBjtCurrents(vC, vB, vE, dev.component, gmin).iC;
  },
  getPinCurrents: (dev, x, _numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const vC = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vB = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vE = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    const { iC, iB, iE } = evaluateBjtCurrents(vC, vB, vE, dev.component, gmin);
    return [iC, iB, iE];
  },
});

// 11. MOSFET (Shichman-Hodges Level 1 N-Ch / P-Ch)
// Pins: 0 = D, 1 = G, 2 = S
function evaluateMosfet(
  vD: number,
  vG: number,
  vS: number,
  comp: CircuitComponent,
  gmin: number,
  vgsLimOverride?: number
): { iDS: number; gm: number; gds: number; rev: boolean; vgsEff: number; vdsEff: number } {
  const isPmos = comp.params.mosfetPolarity === 'pmos';
  const vthMag = Math.abs(comp.params.vth ?? 2.0);
  const kp = Math.max(1e-6, comp.params.kp ?? 0.05);
  const lambda = Math.max(0, comp.params.lambda ?? 0.02);

  // Normalize to NMOS-like forward coords: for PMOS negate all terminal voltages
  const s = isPmos ? -1 : 1;
  const vDSRaw = s * (vD - vS);
  const rev = vDSRaw < 0;

  const vdsEff = Math.abs(vDSRaw);
  const vgsActual = rev ? s * (vG - vD) : s * (vG - vS);
  const vgsEff = vgsLimOverride !== undefined ? vgsLimOverride : vgsActual;

  let iDS = gmin * vdsEff;
  let gm = 0;
  let gds = gmin;

  if (vgsEff > vthMag) {
    const vov = vgsEff - vthMag;
    if (vdsEff < vov) {
      // Triode / Linear region
      const mod = 1 + lambda * vdsEff;
      const base = kp * (vov * vdsEff - 0.5 * vdsEff * vdsEff);
      iDS = base * mod + gmin * vdsEff;
      gm = kp * vdsEff * mod;
      gds = kp * (vov - vdsEff) * mod + base * lambda + gmin;
    } else {
      // Saturation region
      const mod = 1 + lambda * vdsEff;
      const base = 0.5 * kp * vov * vov;
      iDS = base * mod + gmin * vdsEff;
      gm = kp * vov * mod;
      gds = base * lambda + gmin;
    }
  }

  return { iDS, gm, gds, rev, vgsEff, vdsEff };
}

registerComponentModel({
  type: 'mosfet',
  extraUnknowns: 0,
  isNonlinear: true,
  nonlinearStateCount: 1,
  hasDynamicState: false,
  initNlState: (dev, x, nlVoltOld) => {
    const isPmos = dev.component.params.mosfetPolarity === 'pmos';
    const s = isPmos ? -1 : 1;
    const vD = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vG = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vS = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    const rev = s * (vD - vS) < 0;
    nlVoltOld[dev.nlIdx] = rev ? s * (vG - vD) : s * (vG - vS);
  },
  stamp: (dev, ctx) => {
    const nD = dev.nodes[0];
    const nG = dev.nodes[1];
    const nS = dev.nodes[2];
    const isPmos = dev.component.params.mosfetPolarity === 'pmos';
    const s = isPmos ? -1 : 1;
    const vthMag = Math.abs(dev.component.params.vth ?? 2.0);

    const vD = ctx.nodeVolt(ctx.xCurr, nD);
    const vG = ctx.nodeVolt(ctx.xCurr, nG);
    const vS = ctx.nodeVolt(ctx.xCurr, nS);

    const rev = s * (vD - vS) < 0;
    const vgsRaw = rev ? s * (vG - vD) : s * (vG - vS);
    const { vLimited: vgsLim, limited } = fetlim(vgsRaw, ctx.nlVoltOld[dev.nlIdx], vthMag);
    if (limited) ctx.nlLimitedFlag.limited = true;
    ctx.nlVoltOld[dev.nlIdx] = vgsLim;

    const res = evaluateMosfet(vD, vG, vS, dev.component, ctx.gmin, vgsLim);
    const nActiveD = res.rev ? nS : nD;
    const nActiveS = res.rev ? nD : nS;

    // Small gate-source/gate-drain leakage for numerical isolation safety
    stampConductance(ctx, nG, nS, 1e-12);
    stampConductance(ctx, nG, nD, 1e-12);

    // Conductance gds between activeD and activeS
    stampConductance(ctx, nActiveD, nActiveS, res.gds);

    // Transconductance gm: current gm*(V_G - V_activeS) leaves activeD and enters activeS
    const add = (r: number, c: number, val: number) => {
      if (r > 0 && c > 0) ctx.addA(r - 1, c - 1, val);
    };
    add(nActiveD, nG, res.gm);
    add(nActiveD, nActiveS, -res.gm);
    add(nActiveS, nG, -res.gm);
    add(nActiveS, nActiveS, res.gm);

    // Equivalent current leaving activeD: s * (iDS - gds*vdsEff - gm*vgsLim)
    const ieq = s * (res.iDS - res.gds * res.vdsEff - res.gm * vgsLim);
    stampCurrentSource(ctx, nActiveD, nActiveS, ieq);
  },
  computeCurrent: (dev, x, _numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const vD = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vG = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vS = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    const isPmos = dev.component.params.mosfetPolarity === 'pmos';
    const s = isPmos ? -1 : 1;
    const res = evaluateMosfet(vD, vG, vS, dev.component, gmin);
    const iActiveD = s * res.iDS;
    return res.rev ? -iActiveD : iActiveD;
  },
  getPinCurrents: (dev, x, _numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const vD = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vG = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vS = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    const isPmos = dev.component.params.mosfetPolarity === 'pmos';
    const s = isPmos ? -1 : 1;
    const res = evaluateMosfet(vD, vG, vS, dev.component, gmin);
    const iD = res.rev ? -s * res.iDS : s * res.iDS;
    const iG = (vG - vS) * 1e-12 + (vG - vD) * 1e-12;
    return [iD + (vD - vG) * 1e-12, iG, -iD + (vS - vG) * 1e-12];
  },
});

// 12. Transformer (Coupled Inductors with Primary/Secondary Rw & Center-Taps)
interface TransformerWinding {
  pinA: number;
  pinB: number;
  side: 'p' | 's';
  L: number;
  rw: number;
}

function getTransformerWindings(comp: CircuitComponent): {
  windings: TransformerWinding[];
  M: number[][];
} {
  const p = comp.params;
  const L1 = Math.max(1e-6, p.primaryInductance ?? 0.1);
  const ratio = Math.max(0.05, p.turnsRatio ?? 1.0); // N2 / N1
  const L2 = L1 * ratio * ratio;
  const k = Math.min(0.999, Math.max(0.0, p.couplingCoeff ?? 0.995));
  const kTight = Math.max(0.9998, k);
  const rwPrim = Math.max(1e-3, p.primaryWindingResistance ?? p.windingResistance ?? 0.1);
  const rwSec = Math.max(1e-3, p.secondaryWindingResistance ?? p.windingResistance ?? 0.1);

  const primCT = Boolean(p.primaryCenterTap);
  const secCT = Boolean(p.secondaryCenterTap);

  // Pin layout matches geometry.ts getPinDefs('transformer', params):
  // P1(0), P2(1), [PCT(2)], S1, S2, [SCT]
  const windings: TransformerWinding[] = [];
  let idx = 2;
  if (primCT) {
    const pctIdx = idx++;
    windings.push({ pinA: 0, pinB: pctIdx, side: 'p', L: L1 / 4, rw: rwPrim / 2 });
    windings.push({ pinA: pctIdx, pinB: 1, side: 'p', L: L1 / 4, rw: rwPrim / 2 });
  } else {
    windings.push({ pinA: 0, pinB: 1, side: 'p', L: L1, rw: rwPrim });
  }

  const s1Idx = idx++;
  const s2Idx = idx++;
  if (secCT) {
    const sctIdx = idx++;
    windings.push({ pinA: s1Idx, pinB: sctIdx, side: 's', L: L2 / 4, rw: rwSec / 2 });
    windings.push({ pinA: sctIdx, pinB: s2Idx, side: 's', L: L2 / 4, rw: rwSec / 2 });
  } else {
    windings.push({ pinA: s1Idx, pinB: s2Idx, side: 's', L: L2, rw: rwSec });
  }

  const wCount = windings.length;
  const M: number[][] = Array.from({ length: wCount }, () => Array(wCount).fill(0));
  for (let i = 0; i < wCount; i++) {
    for (let j = 0; j < wCount; j++) {
      if (i === j) {
        M[i][j] = windings[i].L;
      } else {
        const coeff = windings[i].side === windings[j].side ? kTight : k;
        M[i][j] = coeff * Math.sqrt(windings[i].L * windings[j].L);
      }
    }
  }

  return { windings, M };
}

function getTransformerWindingCount(comp: CircuitComponent): number {
  return 2 + (comp.params.primaryCenterTap ? 1 : 0) + (comp.params.secondaryCenterTap ? 1 : 0);
}

registerComponentModel({
  type: 'transformer',
  extraUnknowns: getTransformerWindingCount,
  isNonlinear: false,
  hasDynamicState: true,
  dynamicStateCount: getTransformerWindingCount,
  stamp: (dev, ctx) => {
    const { windings, M } = getTransformerWindings(dev.component);
    const W = windings.length;

    for (let i = 0; i < W; i++) {
      const nA = dev.nodes[windings[i].pinA];
      const nB = dev.nodes[windings[i].pinB];
      const row = ctx.numNodes + dev.branchIdx + i;

      if (nA > 0) {
        ctx.addA(nA - 1, row, 1);
        ctx.addA(row, nA - 1, 1);
      }
      if (nB > 0) {
        ctx.addA(nB - 1, row, -1);
        ctx.addA(row, nB - 1, -1);
      }

      // Independent winding resistance
      ctx.addA(row, row, -windings[i].rw);

      if (ctx.mode === 'dc') continue;

      const alpha =
        ctx.mode === 'be'
          ? 1 / ctx.dt
          : ctx.mode === 'tr'
          ? 2 / ctx.dt
          : 1 / (TRBDF2_K_BDF * ctx.dt);

      let rhs = ctx.mode === 'tr' ? -ctx.dynDerivN[dev.dynIdx + i] : 0;
      for (let j = 0; j < W; j++) {
        const col = ctx.numNodes + dev.branchIdx + j;
        const rM = alpha * M[i][j];
        ctx.addA(row, col, -rM);

        const iPrev =
          ctx.mode === 'bdf2'
            ? TRBDF2_W1 * ctx.dynValMid[dev.dynIdx + j] - TRBDF2_W0 * ctx.dynValN[dev.dynIdx + j]
            : ctx.dynValN[dev.dynIdx + j];
        rhs -= rM * iPrev;
      }
      ctx.addB(row, rhs);
    }
  },
  computeCurrent: (dev, x, numNodes) => {
    return x[numNodes + dev.branchIdx];
  },
  getPinCurrents: (dev, x, numNodes) => {
    const { windings } = getTransformerWindings(dev.component);
    const pinCurr = new Array<number>(dev.nodes.length).fill(0);
    for (let i = 0; i < windings.length; i++) {
      const Iw = x[numNodes + dev.branchIdx + i];
      pinCurr[windings[i].pinA] += Iw;
      pinCurr[windings[i].pinB] -= Iw;
    }
    return pinCurr;
  },
  updateDynamicState: (dev, _mode, _dt, xSol, numNodes, _dvn, _ddn, _dvm, outVal, outDeriv) => {
    const { windings } = getTransformerWindings(dev.component);
    for (let i = 0; i < windings.length; i++) {
      const nA = dev.nodes[windings[i].pinA];
      const nB = dev.nodes[windings[i].pinB];
      const vA = nA > 0 ? xSol[nA - 1] : 0;
      const vB = nB > 0 ? xSol[nB - 1] : 0;
      const Iw = xSol[numNodes + dev.branchIdx + i];
      outVal[dev.dynIdx + i] = Iw;
      outDeriv[dev.dynIdx + i] = vA - vB - windings[i].rw * Iw;
    }
  },
  computeLte: (dev, h, dynValN, dynValNext, dynDerivN, dynDerivMid, dynDerivNext) => {
    const { windings } = getTransformerWindings(dev.component);
    let maxRatio = 0;
    for (let i = 0; i < windings.length; i++) {
      const idx = dev.dynIdx + i;
      const dividedDiff =
        (1 / TRBDF2_GAMMA) * dynDerivN[idx] -
        (1 / (TRBDF2_GAMMA * (1 - TRBDF2_GAMMA))) * dynDerivMid[idx] +
        (1 / (1 - TRBDF2_GAMMA)) * dynDerivNext[idx];
      const errI = TRBDF2_K_ERR * (h / windings[i].L) * Math.abs(dividedDiff);
      const tolI =
        SPICE_RELTOL * Math.max(Math.abs(dynValNext[idx]), Math.abs(dynValN[idx])) + SPICE_ABSTOL;
      const r = errI / tolI;
      if (r > maxRatio) maxRatio = r;
    }
    return maxRatio;
  },
});

// 13. Ideal / Smoothly Saturating Op-Amp
// Pins: 0 = '+', 1 = '-', 2 = 'OUT'
function evalOpAmpTransfer(vDiff: number, aol: number, vRail: number): { vOut: number; gm: number } {
  const u = (aol * vDiff) / vRail;
  if (Math.abs(u) > 20) {
    return {
      vOut: u > 0 ? vRail : -vRail,
      gm: 1e-12,
    };
  }
  const th = Math.tanh(u);
  const ch = Math.cosh(u);
  return {
    vOut: vRail * th,
    gm: aol / (ch * ch) + 1e-12,
  };
}

registerComponentModel({
  type: 'opamp',
  extraUnknowns: 1, // Output branch current I_out
  isNonlinear: true,
  nonlinearStateCount: 1,
  hasDynamicState: true,
  dynamicStateCount: (comp) => (comp.params.slewRate && comp.params.slewRate > 0 ? 1 : 0),
  initNlState: (dev, x, nlVoltOld) => {
    const vP = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vM = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    nlVoltOld[dev.nlIdx] = vP - vM;
  },
  stamp: (dev, ctx) => {
    const nP = dev.nodes[0];
    const nM = dev.nodes[1];
    const nOut = dev.nodes[2];
    const row = ctx.numNodes + dev.branchIdx;

    const aol = Math.max(100, dev.component.params.aol ?? 100000);
    const vRail = Math.max(1, dev.component.params.vRail ?? 15);
    const rin = Math.max(100, dev.component.params.rin ?? 1e7);
    const rout = Math.max(0, dev.component.params.rout ?? 0);
    const slewRate = Math.max(0, dev.component.params.slewRate ?? 0); // V/us

    // Differential input impedance between + and -
    stampConductance(ctx, nP, nM, 1 / rin);

    // KCL at OUT: +I_out leaves OUT into opamp
    if (nOut > 0) {
      ctx.addA(nOut - 1, row, 1);
      ctx.addA(row, nOut - 1, 1);
    }
    if (rout > 0) {
      ctx.addA(row, row, -rout);
    }

    const vP = ctx.nodeVolt(ctx.xCurr, nP);
    const vM = ctx.nodeVolt(ctx.xCurr, nM);
    const vDiff = vP - vM;
    ctx.nlVoltOld[dev.nlIdx] = vDiff;

    let { vOut, gm } = evalOpAmpTransfer(vDiff, aol, vRail);

    // Transient Slew-Rate clamping when slewRate > 0 (V/us -> V/s)
    if (slewRate > 0 && dev.dynIdx >= 0 && ctx.mode !== 'dc' && ctx.dt > 0) {
      const vPrev =
        ctx.mode === 'bdf2' ? ctx.dynValMid[dev.dynIdx] : ctx.dynValN[dev.dynIdx];
      const dtStep = ctx.mode === 'bdf2' ? (1 - TRBDF2_GAMMA) * ctx.dt : ctx.dt;
      const maxDv = slewRate * 1e6 * dtStep;
      if (vOut - vPrev > maxDv) {
        vOut = vPrev + maxDv;
        gm = 1e-12;
      } else if (vPrev - vOut > maxDv) {
        vOut = vPrev - maxDv;
        gm = 1e-12;
      }
    }

    // Branch eq: V_out - rout*I_out - gm * (V_+ - V_-) = vOut - gm * vDiff
    if (nP > 0) ctx.addA(row, nP - 1, -gm);
    if (nM > 0) ctx.addA(row, nM - 1, gm);
    ctx.addB(row, vOut - gm * vDiff);
  },
  updateDynamicState: (dev, _mode, _dt, xSol, numNodes, _dvn, _ddn, _dvm, outVal, outDeriv) => {
    if (dev.dynIdx < 0) return;
    const nOut = dev.nodes[2];
    const vOutNode = nOut > 0 ? xSol[nOut - 1] : 0;
    const iOut = xSol[numNodes + dev.branchIdx];
    const rout = Math.max(0, dev.component.params.rout ?? 0);
    outVal[dev.dynIdx] = vOutNode - rout * iOut;
    outDeriv[dev.dynIdx] = 0;
  },
  computeCurrent: (dev, x, numNodes) => {
    return x[numNodes + dev.branchIdx];
  },
  getPinCurrents: (dev, x, numNodes) => {
    const rin = Math.max(100, dev.component.params.rin ?? 1e7);
    const vP = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vM = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const iIn = (vP - vM) / rin;
    const iOut = x[numNodes + dev.branchIdx];
    return [iIn, -iIn, iOut];
  },
});

// 14. JFET (Shichman-Hodges N-Channel / P-Channel + Gate PN diodes)
// Pins: 0 = D, 1 = G, 2 = S
function evaluateJfetChannel(
  vD: number,
  vG: number,
  vS: number,
  isPjfet: boolean,
  vpMag: number,
  idss: number,
  lambda: number,
  gmin: number,
  vgsLimOverride?: number
): { iDS: number; gm: number; gds: number; rev: boolean; vgsEff: number; vdsEff: number } {
  const s = isPjfet ? -1 : 1;
  const vDSRaw = s * (vD - vS);
  const rev = vDSRaw < 0;
  const vdsEff = Math.abs(vDSRaw);
  const vgsActual = rev ? s * (vG - vD) : s * (vG - vS);
  const vgsEff = vgsLimOverride !== undefined ? vgsLimOverride : vgsActual;

  const beta = idss / (vpMag * vpMag);
  const vov = vgsEff + vpMag; // Conducts when vgsEff > -vpMag

  let iDS = gmin * vdsEff;
  let gm = 0;
  let gds = gmin;

  if (vov > 0) {
    const mod = 1 + lambda * vdsEff;
    if (vdsEff < vov) {
      // Ohmic / Linear region
      const base = beta * (2 * vov * vdsEff - vdsEff * vdsEff);
      iDS = base * mod + gmin * vdsEff;
      gm = 2 * beta * vdsEff * mod;
      gds = 2 * beta * (vov - vdsEff) * mod + base * lambda + gmin;
    } else {
      // Saturation region
      const base = beta * vov * vov;
      iDS = base * mod + gmin * vdsEff;
      gm = 2 * beta * vov * mod;
      gds = base * lambda + gmin;
    }
  }

  return { iDS, gm, gds, rev, vgsEff, vdsEff };
}

registerComponentModel({
  type: 'jfet',
  extraUnknowns: 0,
  isNonlinear: true,
  nonlinearStateCount: 3, // [vgs_fetlim, vgs_pn, vgd_pn]
  hasDynamicState: false,
  initNlState: (dev, x, nlVoltOld) => {
    const isPjfet = dev.component.params.jfetPolarity === 'pjfet';
    const s = isPjfet ? -1 : 1;
    const vD = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vG = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vS = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    const rev = s * (vD - vS) < 0;
    nlVoltOld[dev.nlIdx] = rev ? s * (vG - vD) : s * (vG - vS);
    nlVoltOld[dev.nlIdx + 1] = s * (vG - vS);
    nlVoltOld[dev.nlIdx + 2] = s * (vG - vD);
  },
  stamp: (dev, ctx) => {
    const nD = dev.nodes[0];
    const nG = dev.nodes[1];
    const nS = dev.nodes[2];
    const p = dev.component.params;
    const isPjfet = p.jfetPolarity === 'pjfet';
    const s = isPjfet ? -1 : 1;
    const vpMag = Math.max(0.2, Math.abs(p.vp ?? 3.0));
    const idss = Math.max(1e-6, p.idss ?? 0.01);
    const lambda = Math.max(0, p.lambda ?? 0.01);

    const vD = ctx.nodeVolt(ctx.xCurr, nD);
    const vG = ctx.nodeVolt(ctx.xCurr, nG);
    const vS = ctx.nodeVolt(ctx.xCurr, nS);

    const rev = s * (vD - vS) < 0;
    const vgsRaw = rev ? s * (vG - vD) : s * (vG - vS);
    const { vLimited: vgsLim, limited: fetLimited } = fetlim(
      vgsRaw,
      ctx.nlVoltOld[dev.nlIdx],
      -vpMag
    );
    ctx.nlVoltOld[dev.nlIdx] = vgsLim;

    // Gate-Channel PN diodes (prevents forward-bias runaway & stabilizes floating gate)
    const IsGate = 1e-14;
    const vCrit = VT_300K * Math.log(VT_300K / (Math.SQRT2 * IsGate));
    const limGS = pnjlim(s * (vG - vS), ctx.nlVoltOld[dev.nlIdx + 1], VT_300K, vCrit);
    const limGD = pnjlim(s * (vG - vD), ctx.nlVoltOld[dev.nlIdx + 2], VT_300K, vCrit);
    ctx.nlVoltOld[dev.nlIdx + 1] = limGS.vLimited;
    ctx.nlVoltOld[dev.nlIdx + 2] = limGD.vLimited;

    if (fetLimited || limGS.limited || limGD.limited) {
      ctx.nlLimitedFlag.limited = true;
    }

    const res = evaluateJfetChannel(vD, vG, vS, isPjfet, vpMag, idss, lambda, ctx.gmin, vgsLim);
    const nActiveD = res.rev ? nS : nD;
    const nActiveS = res.rev ? nD : nS;

    // Channel conductance & transconductance
    stampConductance(ctx, nActiveD, nActiveS, res.gds);
    const add = (r: number, c: number, val: number) => {
      if (r > 0 && c > 0) ctx.addA(r - 1, c - 1, val);
    };
    add(nActiveD, nG, res.gm);
    add(nActiveD, nActiveS, -res.gm);
    add(nActiveS, nG, -res.gm);
    add(nActiveS, nActiveS, res.gm);

    const ieqChan = s * (res.iDS - res.gds * res.vdsEff - res.gm * vgsLim);
    stampCurrentSource(ctx, nActiveD, nActiveS, ieqChan);

    // Gate junction diodes + 1 GOhm safety bleed
    const dGS = evaluateShockleyDiode(limGS.vLimited, IsGate, 1.0, 1e-9);
    const dGD = evaluateShockleyDiode(limGD.vLimited, IsGate, 1.0, 1e-9);
    stampConductance(ctx, nG, nS, dGS.gd);
    stampCurrentSource(ctx, nG, nS, s * (dGS.id - dGS.gd * limGS.vLimited));
    stampConductance(ctx, nG, nD, dGD.gd);
    stampCurrentSource(ctx, nG, nD, s * (dGD.id - dGD.gd * limGD.vLimited));
  },
  computeCurrent: (dev, x, _numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const p = dev.component.params;
    const isPjfet = p.jfetPolarity === 'pjfet';
    const s = isPjfet ? -1 : 1;
    const vpMag = Math.max(0.2, Math.abs(p.vp ?? 3.0));
    const idss = Math.max(1e-6, p.idss ?? 0.01);
    const lambda = Math.max(0, p.lambda ?? 0.01);
    const vD = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vG = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vS = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    const res = evaluateJfetChannel(vD, vG, vS, isPjfet, vpMag, idss, lambda, gmin);
    const iActiveD = s * res.iDS;
    const iChanD = res.rev ? -iActiveD : iActiveD;
    const dGD = evaluateShockleyDiode(s * (vG - vD), 1e-14, 1.0, 1e-9);
    return iChanD - s * dGD.id;
  },
  getPinCurrents: (dev, x, _numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const p = dev.component.params;
    const isPjfet = p.jfetPolarity === 'pjfet';
    const s = isPjfet ? -1 : 1;
    const vpMag = Math.max(0.2, Math.abs(p.vp ?? 3.0));
    const idss = Math.max(1e-6, p.idss ?? 0.01);
    const lambda = Math.max(0, p.lambda ?? 0.01);
    const vD = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vG = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vS = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    const res = evaluateJfetChannel(vD, vG, vS, isPjfet, vpMag, idss, lambda, gmin);
    const iChanD = res.rev ? -s * res.iDS : s * res.iDS;
    const dGS = evaluateShockleyDiode(s * (vG - vS), 1e-14, 1.0, 1e-9);
    const dGD = evaluateShockleyDiode(s * (vG - vD), 1e-14, 1.0, 1e-9);
    const iG = s * (dGS.id + dGD.id);
    const iD = iChanD - s * dGD.id;
    const iS = -iChanD - s * dGS.id;
    return [iD, iG, iS];
  },
});

// 15. Speaker (Voice-coil Re + Le in series with mechanical resonance tank Rp || Lp || Cp)
// Pins: 0 = '+', 1 = '-'
// Extra unknowns: [0: I_coil, 1: V_tank, 2: I_Lp]
// Dynamic states: [0: I_coil (deriv: V_Le), 1: V_tank (deriv: I_Cp), 2: I_Lp (deriv: V_Lp)]
function getSpeakerParams(comp: CircuitComponent) {
  const p = comp.params;
  const Re = Math.max(0.5, p.speakerRe ?? 8);
  const Le = Math.max(1e-7, p.speakerLe ?? 5e-4);
  const Fs = Math.max(10, p.speakerFs ?? 80);
  const Rp = Math.max(0.5, p.speakerRPeak ?? 24);
  const Q = Math.max(0.2, p.speakerQ ?? 2.5);
  const omega0 = 2 * Math.PI * Fs;
  const Lp = Rp / (omega0 * Q);
  const Cp = Q / (omega0 * Rp);
  return { Re, Le, Rp, Lp, Cp };
}

registerComponentModel({
  type: 'speaker',
  extraUnknowns: 3,
  isNonlinear: false,
  hasDynamicState: true,
  dynamicStateCount: 3,
  stamp: (dev, ctx) => {
    const { Re, Le, Rp, Lp, Cp } = getSpeakerParams(dev.component);
    const n0 = dev.nodes[0];
    const n1 = dev.nodes[1];
    const rowCoil = ctx.numNodes + dev.branchIdx;
    const rowTank = rowCoil + 1;
    const rowLp = rowCoil + 2;

    // External KCL & series KVL: V(+) - V(-) - Re*I_coil - V_Le - V_tank = 0
    if (n0 > 0) {
      ctx.addA(n0 - 1, rowCoil, 1);
      ctx.addA(rowCoil, n0 - 1, 1);
    }
    if (n1 > 0) {
      ctx.addA(n1 - 1, rowCoil, -1);
      ctx.addA(rowCoil, n1 - 1, -1);
    }
    ctx.addA(rowCoil, rowCoil, -Re);
    ctx.addA(rowCoil, rowTank, -1);

    // Tank KCL: V_tank/Rp + I_Cp + I_Lp - I_coil = 0
    ctx.addA(rowTank, rowTank, 1 / Rp);
    ctx.addA(rowTank, rowLp, 1);
    ctx.addA(rowTank, rowCoil, -1);

    // Tank inductor KVL: V_tank - V_Lp = 0
    ctx.addA(rowLp, rowTank, 1);

    if (ctx.mode === 'dc') {
      ctx.addA(rowCoil, rowCoil, -1e-9);
      ctx.addA(rowTank, rowTank, ctx.gmin);
      ctx.addA(rowLp, rowLp, -1e-9);
      return;
    }

    const iCoilN = ctx.dynValN[dev.dynIdx];
    const vLeN = ctx.dynDerivN[dev.dynIdx];
    const vTankN = ctx.dynValN[dev.dynIdx + 1];
    const iCpN = ctx.dynDerivN[dev.dynIdx + 1];
    const iLpN = ctx.dynValN[dev.dynIdx + 2];
    const vLpN = ctx.dynDerivN[dev.dynIdx + 2];

    if (ctx.mode === 'be') {
      const rLe = Le / ctx.dt;
      const gCp = Cp / ctx.dt;
      const rLp = Lp / ctx.dt;
      ctx.addA(rowCoil, rowCoil, -rLe);
      ctx.addB(rowCoil, -rLe * iCoilN);
      ctx.addA(rowTank, rowTank, gCp);
      ctx.addB(rowTank, gCp * vTankN);
      ctx.addA(rowLp, rowLp, -rLp);
      ctx.addB(rowLp, -rLp * iLpN);
    } else if (ctx.mode === 'tr') {
      const rLe = (2 * Le) / ctx.dt;
      const gCp = (2 * Cp) / ctx.dt;
      const rLp = (2 * Lp) / ctx.dt;
      ctx.addA(rowCoil, rowCoil, -rLe);
      ctx.addB(rowCoil, -vLeN - rLe * iCoilN);
      ctx.addA(rowTank, rowTank, gCp);
      ctx.addB(rowTank, gCp * vTankN + iCpN);
      ctx.addA(rowLp, rowLp, -rLp);
      ctx.addB(rowLp, -vLpN - rLp * iLpN);
    } else if (ctx.mode === 'bdf2') {
      const iCoilMid = ctx.dynValMid[dev.dynIdx];
      const vTankMid = ctx.dynValMid[dev.dynIdx + 1];
      const iLpMid = ctx.dynValMid[dev.dynIdx + 2];
      const rLe = Le / (TRBDF2_K_BDF * ctx.dt);
      const gCp = Cp / (TRBDF2_K_BDF * ctx.dt);
      const rLp = Lp / (TRBDF2_K_BDF * ctx.dt);
      ctx.addA(rowCoil, rowCoil, -rLe);
      ctx.addB(rowCoil, -rLe * (TRBDF2_W1 * iCoilMid - TRBDF2_W0 * iCoilN));
      ctx.addA(rowTank, rowTank, gCp);
      ctx.addB(rowTank, gCp * (TRBDF2_W1 * vTankMid - TRBDF2_W0 * vTankN));
      ctx.addA(rowLp, rowLp, -rLp);
      ctx.addB(rowLp, -rLp * (TRBDF2_W1 * iLpMid - TRBDF2_W0 * iLpN));
    }
  },
  computeCurrent: (dev, x, numNodes) => {
    return x[numNodes + dev.branchIdx];
  },
  updateDynamicState: (
    dev,
    mode,
    dt,
    xSol,
    numNodes,
    dynValN,
    dynDerivN,
    dynValMid,
    outVal,
    outDeriv
  ) => {
    const { Re, Cp } = getSpeakerParams(dev.component);
    const v0 = dev.nodes[0] > 0 ? xSol[dev.nodes[0] - 1] : 0;
    const v1 = dev.nodes[1] > 0 ? xSol[dev.nodes[1] - 1] : 0;
    const colCoil = numNodes + dev.branchIdx;
    const iCoil = xSol[colCoil];
    const vTank = xSol[colCoil + 1];
    const iLp = xSol[colCoil + 2];

    outVal[dev.dynIdx] = iCoil;
    outDeriv[dev.dynIdx] = v0 - v1 - Re * iCoil - vTank;

    outVal[dev.dynIdx + 1] = vTank;
    if (mode === 'dc') {
      outDeriv[dev.dynIdx + 1] = 0;
    } else if (mode === 'be') {
      outDeriv[dev.dynIdx + 1] = (Cp / dt) * (vTank - dynValN[dev.dynIdx + 1]);
    } else if (mode === 'tr') {
      outDeriv[dev.dynIdx + 1] =
        ((2 * Cp) / dt) * (vTank - dynValN[dev.dynIdx + 1]) - dynDerivN[dev.dynIdx + 1];
    } else if (mode === 'bdf2') {
      const geq = Cp / (TRBDF2_K_BDF * dt);
      const ieq =
        geq * (TRBDF2_W1 * dynValMid[dev.dynIdx + 1] - TRBDF2_W0 * dynValN[dev.dynIdx + 1]);
      outDeriv[dev.dynIdx + 1] = geq * vTank - ieq;
    }

    outVal[dev.dynIdx + 2] = iLp;
    outDeriv[dev.dynIdx + 2] = vTank;
  },
  computeLte: (dev, h, dynValN, dynValNext, dynDerivN, dynDerivMid, dynDerivNext) => {
    const { Le, Lp, Cp } = getSpeakerParams(dev.component);
    const ratios = [
      { idx: dev.dynIdx, coeff: h / Le, tolBase: SPICE_ABSTOL },
      { idx: dev.dynIdx + 1, coeff: h / Cp, tolBase: SPICE_VNTOL },
      { idx: dev.dynIdx + 2, coeff: h / Lp, tolBase: SPICE_ABSTOL },
    ];
    let maxRatio = 0;
    for (const item of ratios) {
      const i = item.idx;
      const dd =
        (1 / TRBDF2_GAMMA) * dynDerivN[i] -
        (1 / (TRBDF2_GAMMA * (1 - TRBDF2_GAMMA))) * dynDerivMid[i] +
        (1 / (1 - TRBDF2_GAMMA)) * dynDerivNext[i];
      const err = TRBDF2_K_ERR * item.coeff * Math.abs(dd);
      const tol =
        SPICE_RELTOL * Math.max(Math.abs(dynValNext[i]), Math.abs(dynValN[i])) + item.tolBase;
      const r = err / tol;
      if (r > maxRatio) maxRatio = r;
    }
    return maxRatio;
  },
});

// 16. Microphones (Electret 2-pin JFET buffer, Dynamic 3-pin XLR, Condenser 3-pin XLR +48V Phantom)
function evaluateMicSignal(comp: CircuitComponent, t: number): number {
  const p = comp.params;
  const micType = p.micType ?? 'electret';
  const defaultAmp = micType === 'dynamic' ? 0.005 : micType === 'condenser' ? 0.015 : 0.02;
  const wf = p.micWaveform ?? p.waveform ?? 'sine';
  const amp = p.amplitude ?? defaultAmp;
  const freq = Math.max(1e-6, p.frequency ?? 1000);
  const phaseRad = ((p.phase ?? 0) * Math.PI) / 180;
  const duty = Math.min(0.98, Math.max(0.02, p.dutyCycle ?? 0.5));

  if (wf === 'dc') return amp;
  const period = 1 / freq;
  const phaseTime = (phaseRad / (2 * Math.PI)) * period;
  let u = ((t + phaseTime) % period) / period;
  if (u < 0) u += 1;

  switch (wf) {
    case 'sine':
      return amp * Math.sin(2 * Math.PI * freq * t + phaseRad);
    case 'square':
      return u < duty ? amp : -amp;
    case 'pulse':
      return u < duty ? amp : 0;
    case 'triangle':
      return amp * (u < 0.5 ? -1 + 4 * u : 3 - 4 * u);
    default:
      return amp * Math.sin(2 * Math.PI * freq * t + phaseRad);
  }
}

function evalPhantomActivation(vCm: number): { alpha: number; dAlpha: number } {
  const vThresh = 14.0;
  const k = 3.0;
  const u = (vCm - vThresh) / k;
  if (u > 20) return { alpha: 1, dAlpha: 0 };
  if (u < -20) return { alpha: 0, dAlpha: 0 };
  const th = Math.tanh(u);
  const ch = Math.cosh(u);
  return {
    alpha: 0.5 * (1 + th),
    dAlpha: 0.5 / (k * ch * ch),
  };
}

registerComponentModel({
  type: 'microphone',
  extraUnknowns: (comp) => ((comp.params.micType ?? 'electret') === 'electret' ? 0 : 1),
  isNonlinear: true,
  nonlinearStateCount: 1,
  hasDynamicState: false,
  initNlState: (dev, x, nlVoltOld) => {
    const micType = dev.component.params.micType ?? 'electret';
    if (micType === 'electret') {
      const vPlus = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
      const vGnd = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
      nlVoltOld[dev.nlIdx] = vPlus >= vGnd ? 0 : vGnd - vPlus;
    } else {
      nlVoltOld[dev.nlIdx] = 0;
    }
  },
  stamp: (dev, ctx) => {
    const p = dev.component.params;
    const micType = p.micType ?? 'electret';
    const tEval = ctx.mode === 'dc' ? 0 : ctx.time;
    const vSig = evaluateMicSignal(dev.component, tEval);

    if (micType === 'electret') {
      // Pins: 0 = '+', 1 = 'GND'. Internal NJFET buffer (Idss = 1mA, Vp = 2V)
      const nD = dev.nodes[0];
      const nS = dev.nodes[1];
      const vD = ctx.nodeVolt(ctx.xCurr, nD);
      const vS = ctx.nodeVolt(ctx.xCurr, nS);
      const vG = vS + vSig; // Capsule acoustic diaphragm voltage relative to GND

      const vpMag = 2.0;
      const idss = 0.001;
      const beta = idss / (vpMag * vpMag);
      const lambda = 0.01;
      const vDSRaw = vD - vS;
      const rev = vDSRaw < 0;
      const vdsEff = Math.abs(vDSRaw);
      const vgsRaw = rev ? vG - vD : vG - vS;

      const { vLimited: vgsLim, limited } = fetlim(vgsRaw, ctx.nlVoltOld[dev.nlIdx], -vpMag);
      if (limited) ctx.nlLimitedFlag.limited = true;
      ctx.nlVoltOld[dev.nlIdx] = vgsLim;

      const vov = vgsLim + vpMag;
      let iDS = ctx.gmin * vdsEff;
      let gds = ctx.gmin;
      if (vov > 0) {
        const mod = 1 + lambda * vdsEff;
        if (vdsEff < vov) {
          const base = beta * (2 * vov * vdsEff - vdsEff * vdsEff);
          iDS = base * mod + ctx.gmin * vdsEff;
          gds = 2 * beta * (vov - vdsEff) * mod + base * lambda + ctx.gmin;
        } else {
          const base = beta * vov * vov;
          iDS = base * mod + ctx.gmin * vdsEff;
          gds = base * lambda + ctx.gmin;
        }
      }

      const nActiveD = rev ? nS : nD;
      const nActiveS = rev ? nD : nS;
      stampConductance(ctx, nActiveD, nActiveS, gds + 1e-9);
      const ieq = iDS - gds * vdsEff;
      stampCurrentSource(ctx, nActiveD, nActiveS, ieq);
      return;
    }

    // Dynamic or Condenser XLR balanced: Pins 0 = '+', 1 = '-', 2 = 'GND'
    const nP = dev.nodes[0];
    const nM = dev.nodes[1];
    const nG = dev.nodes[2];
    const row = ctx.numNodes + dev.branchIdx;

    if (nP > 0) {
      ctx.addA(nP - 1, row, 1);
      ctx.addA(row, nP - 1, 1);
    }
    if (nM > 0) {
      ctx.addA(nM - 1, row, -1);
      ctx.addA(row, nM - 1, -1);
    }

    if (micType === 'dynamic') {
      const rOut = Math.max(1, p.micImpedance ?? 200);
      ctx.addA(row, row, -rOut);
      ctx.addB(row, vSig);
      // High-impedance common-mode bleed to XLR pin 1 (GND)
      stampConductance(ctx, nP, nG, 1e-7);
      stampConductance(ctx, nM, nG, 1e-7);
      return;
    }

    // Condenser XLR (+48V Phantom Power required)
    const rOut = Math.max(10, p.micImpedance ?? 150);
    ctx.addA(row, row, -rOut);

    // Balanced 15 kOhm phantom current sink to XLR GND
    const gPhantomLoad = 1 / 15000;
    stampConductance(ctx, nP, nG, gPhantomLoad);
    stampConductance(ctx, nM, nG, gPhantomLoad);

    const vP = ctx.nodeVolt(ctx.xCurr, nP);
    const vM = ctx.nodeVolt(ctx.xCurr, nM);
    const vG = ctx.nodeVolt(ctx.xCurr, nG);
    const vCm = 0.5 * (vP + vM) - vG;
    ctx.nlVoltOld[dev.nlIdx] = vCm;

    const { alpha, dAlpha } = evalPhantomActivation(vCm);
    const dCoef = dAlpha * vSig;
    if (nP > 0) ctx.addA(row, nP - 1, -0.5 * dCoef);
    if (nM > 0) ctx.addA(row, nM - 1, -0.5 * dCoef);
    if (nG > 0) ctx.addA(row, nG - 1, dCoef);
    ctx.addB(row, (alpha - dAlpha * vCm) * vSig);
  },
  computeCurrent: (dev, x, numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const p = dev.component.params;
    const micType = p.micType ?? 'electret';
    if (micType === 'electret') {
      const nD = dev.nodes[0];
      const nS = dev.nodes[1];
      const vD = nD > 0 ? x[nD - 1] : 0;
      const vS = nS > 0 ? x[nS - 1] : 0;
      const vDSRaw = vD - vS;
      const rev = vDSRaw < 0;
      const vdsEff = Math.abs(vDSRaw);
      const vpMag = 2.0;
      const beta = 0.001 / 4;
      const vov = vpMag;
      const mod = 1 + 0.01 * vdsEff;
      const iDS =
        (vdsEff < vov
          ? beta * (2 * vov * vdsEff - vdsEff * vdsEff)
          : beta * vov * vov) *
          mod +
        (gmin + 1e-9) * vdsEff;
      return rev ? -iDS : iDS;
    }
    return x[numNodes + dev.branchIdx];
  },
  getPinCurrents: (dev, x, numNodes, _dynDeriv, gmin = SPICE_ABSTOL) => {
    const p = dev.component.params;
    const micType = p.micType ?? 'electret';
    if (micType === 'electret') {
      const vD = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
      const vS = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
      const vDSRaw = vD - vS;
      const rev = vDSRaw < 0;
      const vdsEff = Math.abs(vDSRaw);
      const vpMag = 2.0;
      const beta = 0.001 / 4;
      const mod = 1 + 0.01 * vdsEff;
      const iDS =
        (vdsEff < vpMag
          ? beta * (2 * vpMag * vdsEff - vdsEff * vdsEff)
          : beta * vpMag * vpMag) *
          mod +
        (gmin + 1e-9) * vdsEff;
      const iPlus = rev ? -iDS : iDS;
      return [iPlus, -iPlus];
    }

    const vP = dev.nodes[0] > 0 ? x[dev.nodes[0] - 1] : 0;
    const vM = dev.nodes[1] > 0 ? x[dev.nodes[1] - 1] : 0;
    const vG = dev.nodes[2] > 0 ? x[dev.nodes[2] - 1] : 0;
    const iBranch = x[numNodes + dev.branchIdx];
    const gBleed = micType === 'condenser' ? 1 / 15000 : 1e-7;
    const iLeakP = (vP - vG) * gBleed;
    const iLeakM = (vM - vG) * gBleed;
    return [iBranch + iLeakP, -iBranch + iLeakM, -(iLeakP + iLeakM)];
  },
});
