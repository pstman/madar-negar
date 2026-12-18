import { CircuitState, ErcIssue, Point } from '../types/circuit';
import { getComponentPins } from './geometry';
import { extractNetlist, Netlist } from './netlist';

export function runErcCheck(state: CircuitState, existingNetlist?: Netlist): ErcIssue[] {
  const netlist = existingNetlist ?? extractNetlist(state);
  const issues: ErcIssue[] = [];

  const nonGroundComps = state.components.filter((c) => c.type !== 'ground');
  if (nonGroundComps.length === 0) {
    issues.push({
      id: 'erc-empty',
      severity: 'error',
      code: 'EMPTY_CIRCUIT',
      message: 'مدار خالی است؛ حداقل یک قطعه و گره زمین اضافه کنید.',
      componentIds: [],
      points: [],
    });
    return issues;
  }

  // 1. Check Missing Ground (نبود گره مرجع زمین)
  if (!netlist.hasGround) {
    issues.push({
      id: 'erc-no-ground',
      severity: 'error',
      code: 'NO_GROUND',
      message: 'گره مرجع زمین (GND) در مدار وجود ندارد.',
      componentIds: [],
      points: [],
    });
  }

  // 2. Check Floating Pins (پایه‌های معلق)
  const floatingCompIds = new Set<string>();
  const floatingPoints: Point[] = [];
  for (const comp of nonGroundComps) {
    const pins = getComponentPins(comp);
    for (const pin of pins) {
      const netId = netlist.pinToNet.get(`${comp.id}:${pin.pinIndex}`);
      const pinsInNet = netId !== undefined ? netlist.netPins.get(netId) ?? [] : [];
      if (pinsInNet.length <= 1) {
        floatingCompIds.add(comp.id);
        floatingPoints.push({ x: pin.x, y: pin.y });
      }
    }
  }
  if (floatingPoints.length > 0) {
    issues.push({
      id: 'erc-floating-pins',
      severity: 'error',
      code: 'FLOATING_PIN',
      message: `${floatingPoints.length} پایه معلق (بدون اتصال کامل) در مدار وجود دارد.`,
      componentIds: Array.from(floatingCompIds),
      points: floatingPoints,
    });
  }

  // 3. Check Ungrounded Islands (جزیره‌های بدون مسیر به زمین)
  if (netlist.hasGround) {
    const adj = new Map<number, number[]>();
    const addEdge = (u: number, v: number) => {
      let lu = adj.get(u);
      if (!lu) {
        lu = [];
        adj.set(u, lu);
      }
      lu.push(v);
    };

    for (const comp of nonGroundComps) {
      const pins = getComponentPins(comp);
      if (comp.type === 'transformer') {
        // Primary and secondary windings are galvanically isolated from each other
        const primNets: number[] = [];
        const secNets: number[] = [];
        for (const p of pins) {
          const n = netlist.pinToNet.get(`${comp.id}:${p.pinIndex}`);
          if (n === undefined) continue;
          if (p.name.startsWith('P')) primNets.push(n);
          else secNets.push(n);
        }
        for (let i = 1; i < primNets.length; i++) {
          addEdge(primNets[0], primNets[i]);
          addEdge(primNets[i], primNets[0]);
        }
        for (let i = 1; i < secNets.length; i++) {
          addEdge(secNets[0], secNets[i]);
          addEdge(secNets[i], secNets[0]);
        }
      } else if (pins.length >= 2) {
        const n0 = netlist.pinToNet.get(`${comp.id}:0`);
        if (n0 !== undefined) {
          for (let i = 1; i < pins.length; i++) {
            const ni = netlist.pinToNet.get(`${comp.id}:${i}`);
            if (ni !== undefined) {
              addEdge(n0, ni);
              addEdge(ni, n0);
            }
          }
        }
      }
    }

    const visited = new Set<number>([0]);
    const queue: number[] = [0];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const nxt of adj.get(curr) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }

    const ungroundedComps: string[] = [];
    const ungroundedPoints: Point[] = [];
    for (const comp of nonGroundComps) {
      const pins = getComponentPins(comp);
      const anyReachable = pins.some((p) => {
        const n = netlist.pinToNet.get(`${comp.id}:${p.pinIndex}`);
        return n !== undefined && visited.has(n);
      });
      if (!anyReachable) {
        ungroundedComps.push(comp.id);
        ungroundedPoints.push({ x: comp.x, y: comp.y });
      }
    }

    if (ungroundedComps.length > 0) {
      issues.push({
        id: 'erc-ungrounded-island',
        severity: 'error',
        code: 'UNGROUNDED_ISLAND',
        message: 'جزیره مدار بدون مسیر الکتریکی به زمین (GND) شناسایی شد.',
        componentIds: ungroundedComps,
        points: ungroundedPoints,
      });
    }
  }

  // 4. Check Ideal Voltage Source Short / Parallel Voltage Source Loop
  // Zero/near-zero-impedance ideal branches: voltage_source (rInternal < 0.02) and current_probe (0V)
  const idealSources = nonGroundComps.filter(
    (c) =>
      (c.type === 'voltage_source' && (c.params.rInternal ?? 0) < 0.02) ||
      c.type === 'current_probe'
  );
  const uf = new Map<number, number>();
  const find = (x: number): number => {
    if (!uf.has(x)) uf.set(x, x);
    let r = x;
    while (uf.get(r)! !== r) r = uf.get(r)!;
    let cur = x;
    while (cur !== r) {
      const nxt = uf.get(cur)!;
      uf.set(cur, r);
      cur = nxt;
    }
    return r;
  };

  const loopCompIds: string[] = [];
  const loopPoints: Point[] = [];

  for (const comp of idealSources) {
    const n0 = netlist.pinToNet.get(`${comp.id}:0`);
    const n1 = netlist.pinToNet.get(`${comp.id}:1`);
    if (n0 === undefined || n1 === undefined) continue;

    if (n0 === n1) {
      if (comp.type === 'voltage_source') {
        loopCompIds.push(comp.id);
        loopPoints.push({ x: comp.x, y: comp.y });
      }
      continue;
    }

    const r0 = find(n0);
    const r1 = find(n1);
    if (r0 === r1) {
      loopCompIds.push(comp.id);
      loopPoints.push({ x: comp.x, y: comp.y });
    } else {
      uf.set(r1, r0);
    }
  }

  if (loopCompIds.length > 0) {
    issues.push({
      id: 'erc-voltage-loop',
      severity: 'error',
      code: 'VOLTAGE_LOOP',
      message: 'اتصال کوتاه مستقیم منبع ولتاژ ایده‌آل یا حلقه موازی منابع ولتاژ وجود دارد.',
      componentIds: loopCompIds,
      points: loopPoints,
    });
  }

  return issues;
}
