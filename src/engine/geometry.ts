import {
  CircuitComponent,
  CircuitState,
  ComponentParams,
  ComponentType,
  Point,
  Rotation,
} from '../types/circuit';

export const GRID_SIZE = 20;

export function snapToGrid(value: number, grid = GRID_SIZE): number {
  return Math.round(value / grid) * grid;
}

export function snapPoint(p: Point, grid = GRID_SIZE): Point {
  return { x: snapToGrid(p.x, grid), y: snapToGrid(p.y, grid) };
}

export interface PinDef {
  name: string;
  dx: number;
  dy: number;
}

export const COMPONENT_PIN_DEFS: Record<ComponentType, PinDef[]> = {
  ground: [{ name: 'GND', dx: 0, dy: -20 }],
  resistor: [
    { name: '1', dx: -40, dy: 0 },
    { name: '2', dx: 40, dy: 0 },
  ],
  potentiometer: [
    { name: '1', dx: -40, dy: 0 },
    { name: 'W', dx: 0, dy: -40 },
    { name: '2', dx: 40, dy: 0 },
  ],
  capacitor: [
    { name: '+', dx: -40, dy: 0 },
    { name: '-', dx: 40, dy: 0 },
  ],
  inductor: [
    { name: '1', dx: -40, dy: 0 },
    { name: '2', dx: 40, dy: 0 },
  ],
  voltage_source: [
    { name: '+', dx: -40, dy: 0 },
    { name: '-', dx: 40, dy: 0 },
  ],
  diode: [
    { name: 'A', dx: -40, dy: 0 },
    { name: 'K', dx: 40, dy: 0 },
  ],
  bridge_rectifier: [
    { name: 'AC1', dx: -40, dy: -20 },
    { name: 'AC2', dx: -40, dy: 20 },
    { name: '+', dx: 40, dy: -20 },
    { name: '-', dx: 40, dy: 20 },
  ],
  dual_diode: [
    { name: '1', dx: -40, dy: -20 },
    { name: 'COM', dx: 40, dy: 0 },
    { name: '2', dx: -40, dy: 20 },
  ],
  led: [
    { name: 'A', dx: -40, dy: 0 },
    { name: 'K', dx: 40, dy: 0 },
  ],
  switch: [
    { name: '1', dx: -40, dy: 0 },
    { name: '2', dx: 40, dy: 0 },
  ],
  current_probe: [
    { name: '+', dx: -40, dy: 0 },
    { name: '-', dx: 40, dy: 0 },
  ],
  bjt: [
    { name: 'C', dx: 20, dy: -40 },
    { name: 'B', dx: -40, dy: 0 },
    { name: 'E', dx: 20, dy: 40 },
  ],
  mosfet: [
    { name: 'D', dx: 20, dy: -40 },
    { name: 'G', dx: -40, dy: 0 },
    { name: 'S', dx: 20, dy: 40 },
  ],
  jfet: [
    { name: 'D', dx: 20, dy: -40 },
    { name: 'G', dx: -40, dy: 0 },
    { name: 'S', dx: 20, dy: 40 },
  ],
  transformer: [
    { name: 'P1', dx: -40, dy: -20 },
    { name: 'P2', dx: -40, dy: 20 },
    { name: 'S1', dx: 40, dy: -20 },
    { name: 'S2', dx: 40, dy: 20 },
  ],
  opamp: [
    { name: '+', dx: -40, dy: -20 },
    { name: '-', dx: -40, dy: 20 },
    { name: 'OUT', dx: 40, dy: 0 },
  ],
  speaker: [
    { name: '+', dx: -40, dy: -20 },
    { name: '-', dx: -40, dy: 20 },
  ],
  microphone: [
    { name: '+', dx: 40, dy: 0 },
    { name: 'GND', dx: 0, dy: 40 },
  ],
};

export function getPinDefs(type: ComponentType, params?: ComponentParams): PinDef[] {
  if (type === 'transformer') {
    const pins: PinDef[] = [
      { name: 'P1', dx: -40, dy: -20 },
      { name: 'P2', dx: -40, dy: 20 },
    ];
    if (params?.primaryCenterTap) {
      pins.push({ name: 'PCT', dx: -40, dy: 0 });
    }
    pins.push({ name: 'S1', dx: 40, dy: -20 }, { name: 'S2', dx: 40, dy: 20 });
    if (params?.secondaryCenterTap) {
      pins.push({ name: 'SCT', dx: 40, dy: 0 });
    }
    return pins;
  }
  if (type === 'microphone') {
    const micType = params?.micType ?? 'electret';
    if (micType === 'electret') {
      return [
        { name: '+', dx: 40, dy: 0 },
        { name: 'GND', dx: 0, dy: 40 },
      ];
    }
    // Dynamic / Condenser XLR balanced (HOT +, COLD -, GND)
    return [
      { name: '+', dx: 40, dy: -20 },
      { name: '-', dx: 40, dy: 20 },
      { name: 'GND', dx: 0, dy: 40 },
    ];
  }
  return COMPONENT_PIN_DEFS[type];
}

export function rotateLocalPoint(dx: number, dy: number, rotation: Rotation): Point {
  switch (rotation) {
    case 0:
      return { x: dx, y: dy };
    case 90:
      return { x: -dy, y: dx };
    case 180:
      return { x: -dx, y: -dy };
    case 270:
      return { x: dy, y: -dx };
  }
}

export interface WorldPin {
  componentId: string;
  pinIndex: number;
  name: string;
  x: number;
  y: number;
}

export function getComponentPins(comp: CircuitComponent): WorldPin[] {
  const defs = getPinDefs(comp.type, comp.params);
  return defs.map((def, pinIndex) => {
    const rot = rotateLocalPoint(def.dx, def.dy, comp.rotation);
    return {
      componentId: comp.id,
      pinIndex,
      name: def.name,
      x: comp.x + rot.x,
      y: comp.y + rot.y,
    };
  });
}

/**
 * Checks whether placing a component at (x, y) overlaps an existing component center too closely,
 * and finds the nearest free 20px-grid spot if occupied.
 */
export function hasComponentOverlap(
  x: number,
  y: number,
  components: CircuitComponent[],
  excludeId?: string,
  minDist = 35
): boolean {
  for (const c of components) {
    if (excludeId && c.id === excludeId) continue;
    if (Math.abs(c.x - x) < minDist && Math.abs(c.y - y) < minDist) {
      return true;
    }
  }
  return false;
}

export function findFreePlacementSpot(
  x: number,
  y: number,
  components: CircuitComponent[],
  excludeId?: string
): Point {
  const sx = snapToGrid(x);
  const sy = snapToGrid(y);
  if (!hasComponentOverlap(sx, sy, components, excludeId)) {
    return { x: sx, y: sy };
  }
  for (let radius = 2; radius <= 12; radius += 2) {
    for (let dx = -radius; dx <= radius; dx += 2) {
      for (let dy = -radius; dy <= radius; dy += 2) {
        if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) continue;
        const cx = sx + dx * GRID_SIZE;
        const cy = sy + dy * GRID_SIZE;
        if (!hasComponentOverlap(cx, cy, components, excludeId)) {
          return { x: cx, y: cy };
        }
      }
    }
  }
  return { x: sx + 80, y: sy };
}

export function pointKey(p: Point): string {
  return `${Math.round(p.x)},${Math.round(p.y)}`;
}

export function pointsEqual(a: Point, b: Point, eps = 0.5): boolean {
  return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;
}

export function isPointOnSegment(p: Point, a: Point, b: Point, eps = 0.5): boolean {
  const minX = Math.min(a.x, b.x) - eps;
  const maxX = Math.max(a.x, b.x) + eps;
  const minY = Math.min(a.y, b.y) - eps;
  const maxY = Math.max(a.y, b.y) + eps;
  if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) return false;

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < eps * eps) return pointsEqual(p, a, eps);

  const cross = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx);
  return cross / Math.sqrt(lenSq) <= eps;
}

export function isPointStrictlyInsideSegment(p: Point, a: Point, b: Point, eps = 0.5): boolean {
  if (pointsEqual(p, a, eps) || pointsEqual(p, b, eps)) return false;
  return isPointOnSegment(p, a, b, eps);
}

/**
 * Computes orthogonal L-shaped Manhattan path from `start` to `end`.
 */
export function computeOrthogonalPath(start: Point, end: Point, horizontalFirst = true): Point[] {
  if (pointsEqual(start, end)) return [start];
  if (Math.abs(start.x - end.x) < 0.5 || Math.abs(start.y - end.y) < 0.5) {
    return [start, end];
  }
  const elbow = horizontalFirst ? { x: end.x, y: start.y } : { x: start.x, y: end.y };
  return [start, elbow, end];
}

/**
 * Finds all T-junction / multi-way connection points to display schematic junction dots.
 */
export function computeTJunctions(state: CircuitState): Point[] {
  const segments: Array<[Point, Point]> = [];
  for (const wire of state.wires) {
    for (let i = 0; i < wire.points.length - 1; i++) {
      const a = wire.points[i];
      const b = wire.points[i + 1];
      if (!pointsEqual(a, b)) {
        segments.push([a, b]);
      }
    }
  }

  const endpointDegree = new Map<string, { p: Point; count: number }>();
  const bump = (p: Point) => {
    const k = pointKey(p);
    const entry = endpointDegree.get(k);
    if (entry) entry.count += 1;
    else endpointDegree.set(k, { p, count: 1 });
  };

  for (const [a, b] of segments) {
    bump(a);
    bump(b);
  }
  for (const comp of state.components) {
    for (const pin of getComponentPins(comp)) {
      bump({ x: pin.x, y: pin.y });
    }
  }

  const junctions = new Map<string, Point>();

  // 1. Any vertex/pin with >= 3 incident endpoints/pins, or endpoint touching interior of another segment
  for (const [k, { p, count }] of endpointDegree.entries()) {
    if (count >= 3) {
      junctions.set(k, p);
      continue;
    }
    // Check if this point lies strictly inside any wire segment
    for (const [a, b] of segments) {
      if (isPointStrictlyInsideSegment(p, a, b)) {
        junctions.set(k, p);
        break;
      }
    }
  }

  return Array.from(junctions.values());
}
