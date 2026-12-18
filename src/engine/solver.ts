import { CircuitState, ComponentType, Point } from '../types/circuit';
import { getComponentPins, pointsEqual } from './geometry';
import { luFactorize, luSolve } from './lu';
import {
  CompiledDevice,
  ComponentRegistry,
  resolveCount,
  SPICE_ABSTOL,
  SPICE_RELTOL,
  SPICE_VNTOL,
  StampContext,
  StepMode,
  TRBDF2_GAMMA,
} from './models';
import { extractNetlist, Netlist, resolvePointNet } from './netlist';

export interface SimSample {
  time: number;
  nodeVoltages: Float64Array;
  deviceCurrents: Float64Array;
}

export interface WireCurrentResult {
  wireId: string;
  segIndex: number;
  current: number;
}

export class SimulationSession {
  public readonly netlist: Netlist;
  public readonly numNodes: number;
  public readonly numBranches: number;
  public readonly size: number;
  public readonly devices: CompiledDevice[];
  public readonly deviceMap: Map<string, CompiledDevice>;
  public readonly deviceIndexMap: Map<string, number>;
  public readonly hasNonlinear: boolean;

  private A: Float64Array;
  private b: Float64Array;
  private xCurr: Float64Array;
  private xNext: Float64Array;
  private xPrev: Float64Array;
  private xMid: Float64Array;
  private pivots: Int32Array;

  private dynCount: number;
  private dynValN: Float64Array;
  private dynDerivN: Float64Array;
  private dynValMid: Float64Array;
  private dynDerivMid: Float64Array;
  private dynValNext: Float64Array;
  private dynDerivNext: Float64Array;

  private nlCount: number;
  private nlVoltOld: Float64Array;
  private nlVoltSaved: Float64Array;

  public time = 0;
  public dt: number;
  public dtMin = 1e-10;
  public dtMax: number;
  private beCooldownSteps = 0;
  private lastKnownTopologyHash = '';
  public converged = true;
  public lastError: string | null = null;

  constructor(private state: CircuitState, initialDt = 1e-5, maxDt = 2e-4) {
    this.netlist = extractNetlist(state);
    this.numNodes = Math.max(0, this.netlist.numNets - 1);
    this.devices = [];
    this.deviceMap = new Map();
    this.deviceIndexMap = new Map();

    let branchIdx = 0;
    let dynIdx = 0;
    let nlIdx = 0;
    let anyNonlinear = false;

    for (const comp of state.components) {
      const model = ComponentRegistry.get(comp.type);
      if (!model) continue;

      const worldPins = getComponentPins(comp);
      const nodes: number[] = [];
      for (let i = 0; i < worldPins.length; i++) {
        nodes.push(this.netlist.pinToNet.get(`${comp.id}:${i}`) ?? 0);
      }

      const bCount = resolveCount(model.extraUnknowns, comp, 0);
      const dCount = model.hasDynamicState
        ? resolveCount(model.dynamicStateCount, comp, 1)
        : 0;
      const nCount = model.isNonlinear
        ? resolveCount(model.nonlinearStateCount, comp, 1)
        : 0;

      const dev: CompiledDevice = {
        component: comp,
        nodes,
        branchIdx: bCount > 0 ? branchIdx : -1,
        branchCount: bCount,
        dynIdx: dCount > 0 ? dynIdx : -1,
        dynCount: dCount,
        nlIdx: nCount > 0 ? nlIdx : -1,
        nlCount: nCount,
      };

      branchIdx += bCount;
      dynIdx += dCount;
      nlIdx += nCount;
      if (model.isNonlinear) anyNonlinear = true;

      const idx = this.devices.length;
      this.devices.push(dev);
      this.deviceMap.set(comp.id, dev);
      this.deviceIndexMap.set(comp.id, idx);
    }

    this.numBranches = branchIdx;
    this.size = this.numNodes + this.numBranches;
    this.dynCount = dynIdx;
    this.nlCount = nlIdx;
    this.hasNonlinear = anyNonlinear;

    this.A = new Float64Array(this.size * this.size);
    this.b = new Float64Array(this.size);
    this.xCurr = new Float64Array(this.size);
    this.xNext = new Float64Array(this.size);
    this.xPrev = new Float64Array(this.size);
    this.xMid = new Float64Array(this.size);
    this.pivots = new Int32Array(this.size);

    this.dynValN = new Float64Array(this.dynCount);
    this.dynDerivN = new Float64Array(this.dynCount);
    this.dynValMid = new Float64Array(this.dynCount);
    this.dynDerivMid = new Float64Array(this.dynCount);
    this.dynValNext = new Float64Array(this.dynCount);
    this.dynDerivNext = new Float64Array(this.dynCount);

    this.nlVoltOld = new Float64Array(this.nlCount);
    this.nlVoltSaved = new Float64Array(this.nlCount);

    this.dt = initialDt;
    this.dtMax = maxDt;
    this.lastKnownTopologyHash = this.computeSwitchSignature();

    if (this.size > 0 && this.netlist.hasGround) {
      this.solveDcOperatingPoint();
    }
  }

  private computeSwitchSignature(): string {
    return this.devices
      .filter((d) => d.component.type === 'switch')
      .map((d) => `${d.component.id}:${d.component.params.closed ? 1 : 0}`)
      .join('|');
  }

  public updateLiveState(newState: CircuitState): void {
    let paramsChanged = false;
    for (const comp of newState.components) {
      const dev = this.deviceMap.get(comp.id);
      if (dev) {
        if (dev.component.params !== comp.params) {
          paramsChanged = true;
        }
        dev.component = comp;
      }
    }
    this.state = newState;
    const sig = this.computeSwitchSignature();
    if (sig !== this.lastKnownTopologyHash || paramsChanged) {
      this.lastKnownTopologyHash = sig;
      this.beCooldownSteps = 2;
      this.dt = Math.min(this.dt, 5e-6);
    }
  }

  private solveLinearSystem(
    mode: StepMode,
    time: number,
    dt: number,
    gmin: number,
    nlLimitedFlag: { limited: boolean }
  ): boolean {
    this.A.fill(0);
    this.b.fill(0);

    const n = this.size;
    const A = this.A;
    const b = this.b;

    const ctx: StampContext = {
      numNodes: this.numNodes,
      size: n,
      A,
      b,
      xCurr: this.xCurr,
      xPrev: this.xPrev,
      xMid: this.xMid,
      dynValN: this.dynValN,
      dynDerivN: this.dynDerivN,
      dynValMid: this.dynValMid,
      dynDerivMid: this.dynDerivMid,
      nlVoltOld: this.nlVoltOld,
      nlLimitedFlag,
      mode,
      time,
      dt,
      gmin,
      addA: (r, c, v) => {
        A[r * n + c] += v;
      },
      addB: (r, v) => {
        b[r] += v;
      },
      nodeVolt: (x, netId) => (netId > 0 ? x[netId - 1] : 0),
    };

    for (let i = 0; i < this.numNodes; i++) {
      A[i * n + i] += gmin;
    }

    for (const dev of this.devices) {
      const model = ComponentRegistry.get(dev.component.type);
      if (model) {
        model.stamp(dev, ctx);
      }
    }

    if (!luFactorize(A, n, this.pivots)) {
      return false;
    }
    luSolve(A, this.pivots, b, this.xNext, n);

    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(this.xNext[i])) {
        return false;
      }
    }
    return true;
  }

  private runNewtonRaphson(
    mode: StepMode,
    time: number,
    dt: number,
    gmin: number,
    initialGuess: Float64Array,
    maxIter = 80
  ): boolean {
    this.xCurr.set(initialGuess);

    for (const dev of this.devices) {
      if (dev.nlIdx >= 0) {
        const model = ComponentRegistry.get(dev.component.type);
        if (model?.initNlState) {
          model.initNlState(dev, this.xCurr, this.nlVoltOld, this.numNodes);
        } else {
          const v0 = dev.nodes[0] > 0 ? this.xCurr[dev.nodes[0] - 1] : 0;
          const v1 = dev.nodes[1] > 0 ? this.xCurr[dev.nodes[1] - 1] : 0;
          this.nlVoltOld[dev.nlIdx] = v0 - v1;
        }
      }
    }

    if (!this.hasNonlinear) {
      const flag = { limited: false };
      const ok = this.solveLinearSystem(mode, time, dt, gmin, flag);
      if (ok) this.xCurr.set(this.xNext);
      return ok;
    }

    for (let iter = 0; iter < maxIter; iter++) {
      const flag = { limited: false };
      if (!this.solveLinearSystem(mode, time, dt, gmin, flag)) {
        return false;
      }

      let converged = !flag.limited;
      for (let i = 0; i < this.size; i++) {
        const diff = Math.abs(this.xNext[i] - this.xCurr[i]);
        const tol =
          i < this.numNodes
            ? SPICE_RELTOL * Math.max(Math.abs(this.xNext[i]), Math.abs(this.xCurr[i])) + SPICE_VNTOL
            : SPICE_RELTOL * Math.max(Math.abs(this.xNext[i]), Math.abs(this.xCurr[i])) + SPICE_ABSTOL;
        if (diff > tol) {
          converged = false;
          break;
        }
      }

      this.xCurr.set(this.xNext);

      if (converged && iter >= 1) {
        return true;
      }
    }

    return false;
  }

  private solveWithGminStepping(
    mode: StepMode,
    time: number,
    dt: number,
    initialGuess: Float64Array
  ): boolean {
    if (this.runNewtonRaphson(mode, time, dt, SPICE_ABSTOL, initialGuess, 80)) {
      return true;
    }

    this.nlVoltSaved.set(this.nlVoltOld);
    const workingGuess = new Float64Array(initialGuess);
    let gmin = 1e-2;

    while (gmin >= 1e-12) {
      const ok = this.runNewtonRaphson(mode, time, dt, gmin, workingGuess, 60);
      if (!ok) {
        workingGuess.fill(0);
        if (!this.runNewtonRaphson(mode, time, dt, gmin, workingGuess, 100)) {
          return false;
        }
      }
      workingGuess.set(this.xCurr);
      if (gmin <= 1e-12) break;
      gmin = Math.max(1e-12, gmin * 0.1);
    }

    return true;
  }

  public solveDcOperatingPoint(): boolean {
    this.xPrev.fill(0);
    const ok = this.solveWithGminStepping('dc', 0, 0, this.xPrev);
    if (!ok) {
      this.converged = false;
      this.lastError = 'عدم همگرایی در نقطه کار DC';
      return false;
    }

    this.xPrev.set(this.xCurr);
    this.updateDynamicArraysFromSolution('dc', 0, this.xPrev, this.dynValN, this.dynDerivN);
    this.converged = true;
    this.lastError = null;
    return true;
  }

  private updateDynamicArraysFromSolution(
    mode: StepMode,
    dt: number,
    xSol: Float64Array,
    outVal: Float64Array,
    outDeriv: Float64Array
  ): void {
    for (const dev of this.devices) {
      if (dev.dynIdx < 0) continue;
      const model = ComponentRegistry.get(dev.component.type);
      model?.updateDynamicState?.(
        dev,
        mode,
        dt,
        xSol,
        this.numNodes,
        this.dynValN,
        this.dynDerivN,
        this.dynValMid,
        outVal,
        outDeriv
      );
    }
  }

  private findNextDiscontinuity(t: number): number | null {
    let earliest: number | null = null;
    for (const dev of this.devices) {
      const model = ComponentRegistry.get(dev.component.type);
      if (model?.nextDiscontinuity) {
        const d = model.nextDiscontinuity(dev, t);
        if (d !== null && (earliest === null || d < earliest)) {
          earliest = d;
        }
      }
    }
    return earliest;
  }

  public stepOnce(): boolean {
    if (this.size === 0 || !this.netlist.hasGround) {
      return false;
    }

    let h = Math.min(this.dt, this.dtMax);
    const nextDisc = this.findNextDiscontinuity(this.time);
    let hitDiscontinuity = false;

    if (nextDisc !== null && this.time + h >= nextDisc - 1e-12) {
      const dist = nextDisc - this.time;
      if (dist > this.dtMin * 2) {
        h = dist - 1e-12;
      } else {
        h = Math.max(this.dtMin, Math.min(h, dist + Math.max(this.dtMin, this.dtMax * 0.05)));
        hitDiscontinuity = true;
      }
    }

    const useBackwardEuler = hitDiscontinuity || this.beCooldownSteps > 0 || this.dynCount === 0;

    if (useBackwardEuler) {
      for (let attempt = 0; attempt < 12; attempt++) {
        const tNext = this.time + h;
        if (this.solveWithGminStepping('be', tNext, h, this.xPrev)) {
          this.xPrev.set(this.xCurr);
          this.updateDynamicArraysFromSolution(
            'be',
            h,
            this.xPrev,
            this.dynValNext,
            this.dynDerivNext
          );
          this.dynValN.set(this.dynValNext);
          this.dynDerivN.set(this.dynDerivNext);
          this.time = tNext;

          if (hitDiscontinuity) {
            this.beCooldownSteps = 2;
            this.dt = Math.max(this.dtMin, Math.min(this.dtMax * 0.25, h * 2));
          } else {
            if (this.beCooldownSteps > 0) this.beCooldownSteps--;
            this.dt = Math.min(this.dtMax, h * 1.5);
          }
          return true;
        }
        h *= 0.5;
        if (h < this.dtMin) break;
      }
      this.converged = false;
      this.lastError = 'خطا در همگرایی حلگر Backward Euler';
      return false;
    }

    // TR-BDF2 Adaptive Step
    for (let attempt = 0; attempt < 16; attempt++) {
      const h1 = TRBDF2_GAMMA * h;
      const tMid = this.time + h1;
      const tNext = this.time + h;

      const ok1 = this.solveWithGminStepping('tr', tMid, h1, this.xPrev);
      if (!ok1) {
        h *= 0.5;
        if (h < this.dtMin) break;
        continue;
      }
      this.xMid.set(this.xCurr);
      this.updateDynamicArraysFromSolution('tr', h1, this.xMid, this.dynValMid, this.dynDerivMid);

      const ok2 = this.solveWithGminStepping('bdf2', tNext, h, this.xMid);
      if (!ok2) {
        h *= 0.5;
        if (h < this.dtMin) break;
        continue;
      }
      this.updateDynamicArraysFromSolution(
        'bdf2',
        h,
        this.xCurr,
        this.dynValNext,
        this.dynDerivNext
      );

      let maxLteRatio = 0;
      for (const dev of this.devices) {
        if (dev.dynIdx < 0) continue;
        const model = ComponentRegistry.get(dev.component.type);
        const ratio =
          model?.computeLte?.(
            dev,
            h,
            this.dynValN,
            this.dynValNext,
            this.dynDerivN,
            this.dynDerivMid,
            this.dynDerivNext
          ) ?? 0;
        if (ratio > maxLteRatio) maxLteRatio = ratio;
      }

      if (maxLteRatio <= 1.0 || h <= this.dtMin * 1.1) {
        this.xPrev.set(this.xCurr);
        this.dynValN.set(this.dynValNext);
        this.dynDerivN.set(this.dynDerivNext);
        this.time = tNext;

        if (maxLteRatio > 1e-9) {
          const factor = Math.min(2.0, Math.max(0.5, 0.9 * Math.pow(maxLteRatio, -1 / 3)));
          this.dt = Math.max(this.dtMin, Math.min(this.dtMax, h * factor));
        } else {
          this.dt = Math.min(this.dtMax, h * 2.0);
        }
        return true;
      }

      const shrink = Math.min(0.5, Math.max(0.1, 0.9 * Math.pow(maxLteRatio, -1 / 3)));
      h = Math.max(this.dtMin, h * shrink);
    }

    if (this.solveWithGminStepping('be', this.time + this.dtMin, this.dtMin, this.xPrev)) {
      this.xPrev.set(this.xCurr);
      this.updateDynamicArraysFromSolution(
        'be',
        this.dtMin,
        this.xPrev,
        this.dynValN,
        this.dynDerivN
      );
      this.time += this.dtMin;
      this.dt = this.dtMin * 2;
      return true;
    }

    this.converged = false;
    this.lastError = 'عدم همگرایی در گام زمانی TR-BDF2';
    return false;
  }

  public getNodeVoltages(): Float64Array {
    const out = new Float64Array(this.numNodes + 1);
    out[0] = 0;
    for (let i = 0; i < this.numNodes; i++) {
      out[i + 1] = this.xPrev[i];
    }
    return out;
  }

  public getDeviceCurrents(): Float64Array {
    const out = new Float64Array(this.devices.length);
    for (let i = 0; i < this.devices.length; i++) {
      const dev = this.devices[i];
      const model = ComponentRegistry.get(dev.component.type);
      if (model) {
        out[i] = model.computeCurrent(dev, this.xPrev, this.numNodes, this.dynDerivN, SPICE_ABSTOL);
      }
    }
    return out;
  }

  public computeWireSegmentCurrents(
    deviceCurrents: Float64Array
  ): Array<{ a: Point; b: Point; current: number }> {
    const segs = this.netlist.wireEdges;
    if (segs.length === 0) return [];

    const allPts: Point[] = [];
    const seenPt = new Set<string>();
    const addPt = (p: Point) => {
      const k = `${Math.round(p.x)},${Math.round(p.y)}`;
      if (!seenPt.has(k)) {
        seenPt.add(k);
        allPts.push({ x: Math.round(p.x), y: Math.round(p.y) });
      }
    };

    for (const comp of this.state.components) {
      for (const pin of getComponentPins(comp)) {
        addPt({ x: pin.x, y: pin.y });
      }
    }
    for (const e of segs) {
      addPt(e.a);
      addPt(e.b);
    }

    const subSegs: Array<{ a: Point; b: Point; netId: number }> = [];
    for (const e of segs) {
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 0.25) continue;

      const onSeg: Array<{ p: Point; t: number }> = [
        { p: e.a, t: 0 },
        { p: e.b, t: 1 },
      ];
      for (const pt of allPts) {
        if (pointsEqual(pt, e.a) || pointsEqual(pt, e.b)) continue;
        const t = ((pt.x - e.a.x) * dx + (pt.y - e.a.y) * dy) / lenSq;
        if (t > 0.001 && t < 0.999) {
          const px = e.a.x + t * dx;
          const py = e.a.y + t * dy;
          if (Math.hypot(pt.x - px, pt.y - py) <= 0.5) {
            onSeg.push({ p: pt, t });
          }
        }
      }
      onSeg.sort((u, v) => u.t - v.t);
      for (let i = 0; i < onSeg.length - 1; i++) {
        if (!pointsEqual(onSeg[i].p, onSeg[i + 1].p)) {
          subSegs.push({ a: onSeg[i].p, b: onSeg[i + 1].p, netId: e.netId });
        }
      }
    }

    const currents = new Float64Array(subSegs.length);
    const pinInjections = new Map<string, number>();
    const addInjection = (p: Point, cur: number) => {
      const k = `${Math.round(p.x)},${Math.round(p.y)}`;
      pinInjections.set(k, (pinInjections.get(k) ?? 0) + cur);
    };

    for (let i = 0; i < this.devices.length; i++) {
      const dev = this.devices[i];
      if (dev.component.type === 'ground') continue;
      const pins = getComponentPins(dev.component);
      const model = ComponentRegistry.get(dev.component.type);
      if (model?.getPinCurrents) {
        const leaving = model.getPinCurrents(
          dev,
          this.xPrev,
          this.numNodes,
          this.dynDerivN,
          SPICE_ABSTOL
        );
        for (let pi = 0; pi < Math.min(pins.length, leaving.length); pi++) {
          // Current entering the external net is -leaving[pi]
          addInjection({ x: pins[pi].x, y: pins[pi].y }, -leaving[pi]);
        }
      } else if (pins.length >= 2) {
        const cur = deviceCurrents[i];
        addInjection({ x: pins[0].x, y: pins[0].y }, -cur);
        addInjection({ x: pins[1].x, y: pins[1].y }, cur);
      }
    }

    const netSegs = new Map<number, number[]>();
    for (let i = 0; i < subSegs.length; i++) {
      const nid = subSegs[i].netId;
      let list = netSegs.get(nid);
      if (!list) {
        list = [];
        netSegs.set(nid, list);
      }
      list.push(i);
    }

    for (const segIndices of netSegs.values()) {
      const adj = new Map<string, Array<{ to: string; segIdx: number; dir: 1 | -1 }>>();
      const addAdj = (u: Point, v: Point, segIdx: number, dir: 1 | -1) => {
        const uk = `${Math.round(u.x)},${Math.round(u.y)}`;
        const vk = `${Math.round(v.x)},${Math.round(v.y)}`;
        let lu = adj.get(uk);
        if (!lu) {
          lu = [];
          adj.set(uk, lu);
        }
        lu.push({ to: vk, segIdx, dir });
      };

      for (const sIdx of segIndices) {
        const e = subSegs[sIdx];
        addAdj(e.a, e.b, sIdx, 1);
        addAdj(e.b, e.a, sIdx, -1);
      }

      const visited = new Set<string>();
      const dfs = (u: string): number => {
        visited.add(u);
        let netFlow = pinInjections.get(u) ?? 0;
        for (const edge of adj.get(u) ?? []) {
          if (!visited.has(edge.to)) {
            const childFlow = dfs(edge.to);
            currents[edge.segIdx] = edge.dir === 1 ? -childFlow : childFlow;
            netFlow += childFlow;
          }
        }
        return netFlow;
      };

      for (const k of adj.keys()) {
        if (!visited.has(k)) {
          dfs(k);
        }
      }
    }

    return subSegs.map((s, idx) => ({ a: s.a, b: s.b, current: currents[idx] }));
  }

  public resolveProbeNet(pt?: Point | null): number | undefined {
    if (!pt) return undefined;
    return resolvePointNet(pt, this.netlist);
  }
}

export function getComponentTypeLabelFa(type: ComponentType): string {
  switch (type) {
    case 'ground':
      return 'زمین (GND)';
    case 'resistor':
      return 'مقاومت';
    case 'potentiometer':
      return 'پتانسیومتر (ولوم)';
    case 'capacitor':
      return 'خازن';
    case 'inductor':
      return 'سلف';
    case 'voltage_source':
      return 'منبع ولتاژ';
    case 'diode':
      return 'دیود';
    case 'bridge_rectifier':
      return 'پل دیود (Bridge)';
    case 'dual_diode':
      return 'دیود دوبل شاتکی';
    case 'led':
      return 'دیود نورانی (LED)';
    case 'switch':
      return 'کلید دستی';
    case 'current_probe':
      return 'پروب جریان';
    case 'bjt':
      return 'ترانزیستور BJT';
    case 'mosfet':
      return 'ماسفت (MOSFET)';
    case 'jfet':
      return 'ترانزیستور JFET';
    case 'transformer':
      return 'ترانسفورماتور';
    case 'opamp':
      return 'آپ‌امپ (Op-Amp)';
    case 'speaker':
      return 'بلندگو (Speaker)';
    case 'microphone':
      return 'میکروفون (Mic)';
  }
}
