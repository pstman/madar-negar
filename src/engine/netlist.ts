import { CircuitState, Point } from '../types/circuit';
import { getComponentPins, isPointOnSegment, pointKey, pointsEqual, WorldPin } from './geometry';

export interface WireEdge {
  wireId: string;
  segIndex: number;
  a: Point;
  b: Point;
  netId: number;
}

export interface Netlist {
  numNets: number; // Total distinct nets (net 0 is GND if grounded)
  hasGround: boolean;
  pinToNet: Map<string, number>; // `${componentId}:${pinIndex}` -> netId
  pointToNet: Map<string, number>; // pointKey(p) -> netId
  netPins: Map<number, WorldPin[]>;
  wireEdges: WireEdge[];
  segments: Array<{ wireId: string; segIndex: number; a: Point; b: Point }>;
}

class UnionFind {
  parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]];
      i = this.parent[i];
    }
    return i;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

export function extractNetlist(state: CircuitState): Netlist {
  const allPins: WorldPin[] = [];
  for (const comp of state.components) {
    allPins.push(...getComponentPins(comp));
  }

  const segments: Array<{ wireId: string; segIndex: number; a: Point; b: Point }> = [];
  for (const wire of state.wires) {
    for (let i = 0; i < wire.points.length - 1; i++) {
      const a = wire.points[i];
      const b = wire.points[i + 1];
      if (!pointsEqual(a, b)) {
        segments.push({ wireId: wire.id, segIndex: i, a, b });
      }
    }
  }

  // Collect all unique geometric points (pins + wire endpoints)
  const uniquePoints: Point[] = [];
  const pointIndexMap = new Map<string, number>();

  const getPointIdx = (p: Point): number => {
    const k = pointKey(p);
    const existing = pointIndexMap.get(k);
    if (existing !== undefined) return existing;
    const idx = uniquePoints.length;
    uniquePoints.push({ x: Math.round(p.x), y: Math.round(p.y) });
    pointIndexMap.set(k, idx);
    return idx;
  };

  for (const pin of allPins) {
    getPointIdx({ x: pin.x, y: pin.y });
  }
  for (const seg of segments) {
    getPointIdx(seg.a);
    getPointIdx(seg.b);
  }

  const uf = new UnionFind(uniquePoints.length);

  // Connect endpoints of each wire segment
  for (const seg of segments) {
    const ia = getPointIdx(seg.a);
    const ib = getPointIdx(seg.b);
    uf.union(ia, ib);
  }

  // Connect any unique point (pin or wire vertex) that lies on a wire segment
  for (const seg of segments) {
    const ia = getPointIdx(seg.a);
    for (let idx = 0; idx < uniquePoints.length; idx++) {
      if (isPointOnSegment(uniquePoints[idx], seg.a, seg.b)) {
        uf.union(ia, idx);
      }
    }
  }

  // Connect all ground pins together to netId 0
  const groundCompIds = new Set(
    state.components.filter((c) => c.type === 'ground').map((c) => c.id)
  );
  const groundRoots = new Set<number>();
  for (const pin of allPins) {
    if (groundCompIds.has(pin.componentId)) {
      const idx = getPointIdx({ x: pin.x, y: pin.y });
      groundRoots.add(uf.find(idx));
    }
  }

  const hasGround = groundRoots.size > 0;
  const rootToNetId = new Map<number, number>();
  let nextNetId = hasGround ? 1 : 1; // Reserve 0 for ground

  if (hasGround) {
    for (const gr of groundRoots) {
      rootToNetId.set(gr, 0);
    }
  }

  const getNetIdForRoot = (root: number): number => {
    const existing = rootToNetId.get(root);
    if (existing !== undefined) return existing;
    const assigned = nextNetId++;
    rootToNetId.set(root, assigned);
    return assigned;
  };

  const pointToNet = new Map<string, number>();
  for (let idx = 0; idx < uniquePoints.length; idx++) {
    const root = uf.find(idx);
    const netId = getNetIdForRoot(root);
    pointToNet.set(pointKey(uniquePoints[idx]), netId);
  }

  const pinToNet = new Map<string, number>();
  const netPins = new Map<number, WorldPin[]>();
  for (const pin of allPins) {
    const netId = pointToNet.get(pointKey({ x: pin.x, y: pin.y }))!;
    pinToNet.set(`${pin.componentId}:${pin.pinIndex}`, netId);
    const list = netPins.get(netId);
    if (list) list.push(pin);
    else netPins.set(netId, [pin]);
  }

  const wireEdges: WireEdge[] = segments.map((seg) => ({
    wireId: seg.wireId,
    segIndex: seg.segIndex,
    a: seg.a,
    b: seg.b,
    netId: pointToNet.get(pointKey(seg.a))!,
  }));

  return {
    numNets: nextNetId,
    hasGround,
    pinToNet,
    pointToNet,
    netPins,
    wireEdges,
    segments,
  };
}

export function resolvePointNet(p: Point, netlist: Netlist): number | undefined {
  const direct = netlist.pointToNet.get(pointKey(p));
  if (direct !== undefined) return direct;
  for (const edge of netlist.wireEdges) {
    if (isPointOnSegment(p, edge.a, edge.b)) {
      return edge.netId;
    }
  }
  return undefined;
}
