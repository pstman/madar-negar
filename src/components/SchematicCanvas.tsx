import React, { useMemo, useRef, useState } from 'react';
import { Maximize2, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import {
  CircuitComponent,
  CircuitState,
  ComponentType,
  ErcIssue,
  Point,
  ToolMode,
} from '../types/circuit';
import {
  computeOrthogonalPath,
  computeTJunctions,
  findFreePlacementSpot,
  getComponentPins,
  GRID_SIZE,
  pointsEqual,
  snapPoint,
} from '../engine/geometry';
import { ComponentSymbol } from './ComponentSymbol';

export interface WireFlowSegment {
  a: Point;
  b: Point;
  current: number;
}

interface SchematicCanvasProps {
  circuit: CircuitState;
  selectedComponentId: string | null;
  selectedWireId: string | null;
  selectedProbeId: string | null;
  toolMode: ToolMode;
  placingType: ComponentType | null;
  ercIssues: ErcIssue[];
  showCurrentFlow: boolean;
  wireFlows: WireFlowSegment[];
  ledBrightnessMap: Map<string, number>;
  isRunning: boolean;
  pendingDiffProbeId: string | null;
  onSelectComponent: (id: string | null) => void;
  onSelectWire: (id: string | null) => void;
  onSelectProbe: (id: string | null) => void;
  onMoveComponent: (id: string, x: number, y: number) => void;
  onPlaceComponent: (type: ComponentType, x: number, y: number) => void;
  onAddWire: (points: Point[]) => void;
  onRotateSelected: () => void;
  onToggleSwitch: (id: string) => void;
  onAddVoltageProbe: (pt: Point) => void;
  onSetDiffProbeRef: (probeId: string, refPt: Point) => void;
}

export const SchematicCanvas: React.FC<SchematicCanvasProps> = ({
  circuit,
  selectedComponentId,
  selectedWireId,
  selectedProbeId,
  toolMode,
  placingType,
  ercIssues,
  showCurrentFlow,
  wireFlows,
  ledBrightnessMap,
  isRunning,
  pendingDiffProbeId,
  onSelectComponent,
  onSelectWire,
  onSelectProbe,
  onMoveComponent,
  onPlaceComponent,
  onAddWire,
  onRotateSelected,
  onToggleSwitch,
  onAddVoltageProbe,
  onSetDiffProbeRef,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState(1.15);
  const [pan, setPan] = useState<Point>({ x: 90, y: 40 });

  const [cursorWorld, setCursorWorld] = useState<Point | null>(null);
  const [wireStart, setWireStart] = useState<Point | null>(null);
  const [horizontalFirst, setHorizontalFirst] = useState(true);

  const [dragState, setDragState] = useState<
    | { kind: 'pan'; startClient: Point; startPan: Point }
    | { kind: 'comp'; compId: string; offset: Point }
    | null
  >(null);

  const tJunctions = useMemo(() => computeTJunctions(circuit), [circuit]);

  const errorComponentIds = useMemo(() => {
    const set = new Set<string>();
    for (const issue of ercIssues) {
      for (const id of issue.componentIds) set.add(id);
    }
    return set;
  }, [ercIssues]);

  const clientToWorld = (clientX: number, clientY: number): Point => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  };

  // Snap to closest component pin if within 14px, else 20px grid
  const smartSnap = (worldPt: Point): Point => {
    for (const comp of circuit.components) {
      for (const pin of getComponentPins(comp)) {
        if (Math.hypot(pin.x - worldPt.x, pin.y - worldPt.y) <= 14) {
          return { x: pin.x, y: pin.y };
        }
      }
    }
    return snapPoint(worldPt, GRID_SIZE);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    // Middle mouse or Pan tool
    if (e.button === 1 || toolMode === 'pan') {
      e.preventDefault();
      setDragState({
        kind: 'pan',
        startClient: { x: e.clientX, y: e.clientY },
        startPan: { ...pan },
      });
      return;
    }

    if (e.button !== 0) return;

    const rawWorld = clientToWorld(e.clientX, e.clientY);
    const snapped = smartSnap(rawWorld);

    // 1. Differential probe reference selection mode
    if (pendingDiffProbeId) {
      onSetDiffProbeRef(pendingDiffProbeId, snapped);
      return;
    }

    // 2. Placing component mode
    if (placingType && !isRunning) {
      onPlaceComponent(placingType, snapped.x, snapped.y);
      return;
    }

    // 3. Voltage probe tool
    if (toolMode === 'voltage_probe') {
      onAddVoltageProbe(snapped);
      return;
    }

    // 4. Orthogonal Wire tool
    if (toolMode === 'wire' && !isRunning) {
      if (!wireStart) {
        setWireStart(snapped);
      } else {
        if (!pointsEqual(wireStart, snapped)) {
          const path = computeOrthogonalPath(wireStart, snapped, horizontalFirst);
          onAddWire(path);
        }
        setWireStart(null);
      }
      return;
    }

    // 5. Clicking empty background in select mode deselects
    if (e.target === svgRef.current || (e.target as Element).getAttribute('data-bg') === '1') {
      onSelectComponent(null);
      onSelectWire(null);
      onSelectProbe(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rawWorld = clientToWorld(e.clientX, e.clientY);
    const snapped = smartSnap(rawWorld);
    setCursorWorld(snapped);

    if (!dragState) return;
    if (dragState.kind === 'pan') {
      setPan({
        x: dragState.startPan.x + (e.clientX - dragState.startClient.x),
        y: dragState.startPan.y + (e.clientY - dragState.startClient.y),
      });
    } else if (dragState.kind === 'comp' && !isRunning) {
      const nextPos = snapPoint(
        { x: rawWorld.x - dragState.offset.x, y: rawWorld.y - dragState.offset.y },
        GRID_SIZE
      );
      onMoveComponent(dragState.compId, nextPos.x, nextPos.y);
    }
  };

  const handlePointerUp = () => {
    setDragState(null);
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const nextZoom = Math.min(2.8, Math.max(0.45, zoom * factor));
    const scale = nextZoom / zoom;
    setPan({
      x: mx - (mx - pan.x) * scale,
      y: my - (my - pan.y) * scale,
    });
    setZoom(nextZoom);
  };

  const handleDrop = (e: React.DragEvent<SVGSVGElement>) => {
    e.preventDefault();
    if (isRunning) return;
    const type = e.dataTransfer.getData('application/circuit-component') as ComponentType;
    if (!type) return;
    const world = clientToWorld(e.clientX, e.clientY);
    const snapped = snapPoint(world, GRID_SIZE);
    onPlaceComponent(type, snapped.x, snapped.y);
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (e.key === ' ' && wireStart) {
      e.preventDefault();
      setHorizontalFirst((v) => !v);
    } else if (e.key === 'Escape') {
      setWireStart(null);
    } else if ((e.key === 'r' || e.key === 'R') && selectedComponentId && !isRunning) {
      onRotateSelected();
    }
  };

  const wirePreviewPath = useMemo(() => {
    if (toolMode !== 'wire' || !wireStart || !cursorWorld) return null;
    return computeOrthogonalPath(wireStart, cursorWorld, horizontalFirst);
  }, [toolMode, wireStart, cursorWorld, horizontalFirst]);

  const cursorClass =
    toolMode === 'pan' || dragState?.kind === 'pan'
      ? 'cursor-grab active:cursor-grabbing'
      : toolMode === 'wire' || toolMode === 'voltage_probe' || placingType || pendingDiffProbeId
      ? 'cursor-crosshair'
      : 'cursor-default';

  const resetView = () => {
    setZoom(1.15);
    setPan({ x: 90, y: 40 });
  };

  return (
    <div className="relative flex-1 bg-[#0E0E10] overflow-hidden select-none">
      {/* Contextual hint banner during wiring / probe picking */}
      {(toolMode === 'wire' || placingType || pendingDiffProbeId || toolMode === 'voltage_probe') && (
        <div className="absolute top-3 right-3 z-10 bg-[#18181C]/95 border border-[#D4AF37]/35 px-3 py-1.5 rounded text-xs text-[#F2EFE9] pointer-events-none">
          {pendingDiffProbeId
            ? 'روی گره مرجع دوم (-) کلیک کنید تا پروب تفاضلی ثبت شود'
            : placingType
            ? 'روی بوم کلیک کنید تا قطعه قرار گیرد (ESC برای لغو)'
            : toolMode === 'voltage_probe'
            ? 'روی هر سیم یا پایه کلیک کنید تا پروب ولتاژ نصب شود'
            : wireStart
            ? 'روی نقطه مقصد کلیک کنید (کلید Space جهت تغییر زاویه L)'
            : 'روی نقطه شروع (پایه یا سیم) کلیک کنید'}
        </div>
      )}

      <svg
        ref={svgRef}
        tabIndex={0}
        aria-label="بوم شماتیک مدار"
        data-testid="schematic-svg"
        className={`w-full h-full outline-none ${cursorClass}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setDragState(null);
          setCursorWorld(null);
        }}
        onWheel={handleWheel}
        onDragOver={(e) => {
          e.preventDefault();
          const world = clientToWorld(e.clientX, e.clientY);
          setCursorWorld(snapPoint(world, GRID_SIZE));
        }}
        onDrop={handleDrop}
        onKeyDown={handleKeyDown}
      >
        <defs>
          <pattern
            id="schematic-grid"
            width={GRID_SIZE * zoom}
            height={GRID_SIZE * zoom}
            patternUnits="userSpaceOnUse"
            x={pan.x % (GRID_SIZE * zoom)}
            y={pan.y % (GRID_SIZE * zoom)}
          >
            <circle cx={1} cy={1} r={1.15} fill="#222226" />
          </pattern>
        </defs>

        {/* Layer 1: Engineering dot grid */}
        <rect width="100%" height="100%" fill="url(#schematic-grid)" data-bg="1" />

        <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
          {/* Layer 2: Wires */}
          <g>
            {circuit.wires.map((wire) => {
              const isSelected = wire.id === selectedWireId;
              const ptsAttr = wire.points.map((p) => `${p.x},${p.y}`).join(' ');
              return (
                <g key={wire.id}>
                  {/* Invisible thick hit line */}
                  <polyline
                    points={ptsAttr}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={12}
                    className="cursor-pointer"
                    onPointerDown={(e) => {
                      if (toolMode === 'select' && !placingType && !pendingDiffProbeId) {
                        e.stopPropagation();
                        onSelectWire(wire.id);
                      }
                    }}
                  />
                  <polyline
                    points={ptsAttr}
                    fill="none"
                    stroke={isSelected ? '#F3C669' : '#E8DFCA'}
                    strokeWidth={isSelected ? 3 : 2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    className="pointer-events-none"
                  />
                </g>
              );
            })}

            {/* T-Junction Solid Glowing Amber Dots */}
            {tJunctions.map((pt, idx) => (
              <circle
                key={`tj-${idx}`}
                cx={pt.x}
                cy={pt.y}
                r={3.5}
                fill="#F5B841"
                className="pointer-events-none"
              />
            ))}
          </g>

          {/* Layer 3: Current Flow Direction Overlay */}
          {showCurrentFlow && wireFlows.length > 0 && (
            <g className="pointer-events-none">
              {wireFlows.map((seg, idx) => {
                const absI = Math.abs(seg.current);
                if (absI < 1e-6) return null;
                const fwd = seg.current >= 0;
                const pStart = fwd ? seg.a : seg.b;
                const pEnd = fwd ? seg.b : seg.a;
                const dx = pEnd.x - pStart.x;
                const dy = pEnd.y - pStart.y;
                const len = Math.hypot(dx, dy);
                if (len < 8) return null;
                const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
                const midX = 0.5 * (pStart.x + pEnd.x);
                const midY = 0.5 * (pStart.y + pEnd.y);
                const intensity = Math.min(1, 0.4 + Math.log10(1 + absI * 1000) * 0.35);

                return (
                  <g key={`flow-${idx}`} opacity={intensity}>
                    <line
                      x1={pStart.x}
                      y1={pStart.y}
                      x2={pEnd.x}
                      y2={pEnd.y}
                      stroke="#E5B84B"
                      strokeWidth={2}
                      strokeDasharray="6 6"
                      className="wire-flow-anim"
                    />
                    <g transform={`translate(${midX}, ${midY}) rotate(${angle})`}>
                      <polygon points="-4,-4 5,0 -4,4" fill="#F3C669" />
                    </g>
                  </g>
                );
              })}
            </g>
          )}

          {/* Layer 4: Components */}
          <g>
            {circuit.components.map((comp) => (
              <ComponentSymbol
                key={comp.id}
                component={comp}
                selected={comp.id === selectedComponentId}
                hasErcError={errorComponentIds.has(comp.id)}
                ledBrightness={ledBrightnessMap.get(comp.id) ?? 0}
                onToggleSwitch={(e) => {
                  e.stopPropagation();
                  onToggleSwitch(comp.id);
                }}
                onPointerDown={(e) => {
                  if (toolMode === 'wire' || toolMode === 'voltage_probe' || placingType || pendingDiffProbeId) {
                    return; // Let canvas handle pin click
                  }
                  if (toolMode !== 'select' || e.button !== 0) return;
                  e.stopPropagation();
                  onSelectComponent(comp.id);
                  if (!isRunning) {
                    const world = clientToWorld(e.clientX, e.clientY);
                    setDragState({
                      kind: 'comp',
                      compId: comp.id,
                      offset: { x: world.x - comp.x, y: world.y - comp.y },
                    });
                  }
                }}
              />
            ))}
          </g>

          {/* Layer 5: Interactive Wiring Preview */}
          {wirePreviewPath && wirePreviewPath.length >= 2 && (
            <g className="pointer-events-none">
              <polyline
                points={wirePreviewPath.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke="#D4AF37"
                strokeWidth={2}
                strokeDasharray="5 4"
              />
              <circle cx={wirePreviewPath[0].x} cy={wirePreviewPath[0].y} r={4} fill="#F3C669" />
            </g>
          )}

          {/* Layer 6: Placement Ghost */}
          {placingType && cursorWorld && !isRunning && (() => {
            const ghostSpot = findFreePlacementSpot(cursorWorld.x, cursorWorld.y, circuit.components);
            return (
              <g opacity={0.55} className="pointer-events-none">
                <ComponentSymbol
                  component={{
                    id: 'ghost',
                    type: placingType,
                    x: ghostSpot.x,
                    y: ghostSpot.y,
                    rotation: placingType === 'voltage_source' ? 90 : 0,
                    label: '',
                    params:
                      placingType === 'microphone'
                        ? { micType: 'electret' }
                        : placingType === 'opamp'
                        ? { opampPreset: 'tl072', vRail: 15 }
                        : placingType === 'speaker'
                        ? { speakerRe: 8, speakerFs: 80 }
                        : placingType === 'jfet'
                        ? { jfetPolarity: 'njfet', vp: 3 }
                        : {},
                  }}
                  selected={false}
                  hasErcError={false}
                />
              </g>
            );
          })()}

          {/* Layer 7: Snap Reticle during Wire/Probe mode */}
          {cursorWorld && (toolMode === 'wire' || toolMode === 'voltage_probe' || pendingDiffProbeId) && (
            <circle
              cx={cursorWorld.x}
              cy={cursorWorld.y}
              r={5}
              fill="none"
              stroke="#F3C669"
              strokeWidth={1.5}
              className="pointer-events-none"
            />
          )}

          {/* Layer 8: Probe Markers */}
          <g>
            {circuit.probes.map((probe) => {
              if (!probe.enabled) return null;
              let pos: Point | null = null;
              if (probe.kind === 'voltage' && probe.targetPoint) {
                pos = probe.targetPoint;
              } else if (probe.kind === 'current' && probe.componentId) {
                const comp = circuit.components.find((c) => c.id === probe.componentId);
                if (comp) pos = { x: comp.x, y: comp.y - 42 };
              }
              if (!pos) return null;
              const isSel = probe.id === selectedProbeId;
              return (
                <g key={probe.id}>
                  <g
                    transform={`translate(${pos.x}, ${pos.y})`}
                    className="cursor-pointer"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onSelectProbe(probe.id);
                    }}
                  >
                    <circle
                      cx={0}
                      cy={-12}
                      r={10}
                      fill="#141418"
                      stroke={probe.color}
                      strokeWidth={isSel ? 2.5 : 1.5}
                    />
                    <line x1={0} y1={-2} x2={0} y2={0} stroke={probe.color} strokeWidth={1.5} />
                    <text
                      x={0}
                      y={-9}
                      textAnchor="middle"
                      fontSize={8.5}
                      fontWeight={700}
                      fill={probe.color}
                      className="font-mono select-none"
                    >
                      {`C${probe.channel + 1}`}
                    </text>
                  </g>
                  {probe.kind === 'voltage' && probe.refPoint && (
                    <g transform={`translate(${probe.refPoint.x}, ${probe.refPoint.y})`} className="pointer-events-none">
                      <circle cx={0} cy={12} r={8} fill="#141418" stroke={probe.color} strokeDasharray="2 2" strokeWidth={1.5} />
                      <text x={0} y={15} textAnchor="middle" fontSize={8} fill={probe.color} className="font-mono">
                        -
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* Layer 9: ERC Error Rings */}
          {ercIssues.length > 0 && (
            <g className="pointer-events-none">
              {ercIssues.flatMap((issue) =>
                issue.points.map((pt, idx) => (
                  <g key={`${issue.id}-${idx}`} transform={`translate(${pt.x}, ${pt.y})`}>
                    <circle
                      cx={0}
                      cy={0}
                      r={11}
                      fill="rgba(244, 63, 94, 0.14)"
                      stroke="#F43F5E"
                      strokeWidth={1.8}
                      strokeDasharray="3 2"
                    />
                    <text
                      x={12}
                      y={-10}
                      fontSize={10}
                      fontWeight={700}
                      fill="#FB7185"
                      className="font-mono"
                    >
                      !
                    </text>
                  </g>
                ))
              )}
            </g>
          )}
        </g>
      </svg>

      {/* Bottom-left Floating Canvas Controls */}
      <div className="absolute bottom-3 left-3 flex items-center gap-1.5 bg-[#18181C]/95 border border-[#2E2E35] rounded p-1">
        {selectedComponentId && !isRunning && (
          <button
            type="button"
            onClick={onRotateSelected}
            title="چرخش ۹۰ درجه (کلید R)"
            aria-label="چرخش ۹۰ درجه قطعه"
            className="flex items-center gap-1 px-2 py-1 rounded text-xs text-[#F3C669] hover:bg-[#24242B] transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>چرخاندن</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.8, z * 1.15))}
          aria-label="بزرگ‌نمایی"
          className="p-1.5 rounded text-[#E2DDD3] hover:bg-[#24242B] hover:text-[#F3C669] transition-colors"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <span className="font-mono text-[11px] text-[#A09C92] px-1 min-w-[42px] text-center">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.45, z / 1.15))}
          aria-label="کوچک‌نمایی"
          className="p-1.5 rounded text-[#E2DDD3] hover:bg-[#24242B] hover:text-[#F3C669] transition-colors"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={resetView}
          aria-label="بازنشانی دید بوم"
          className="p-1.5 rounded text-[#E2DDD3] hover:bg-[#24242B] hover:text-[#F3C669] transition-colors"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
