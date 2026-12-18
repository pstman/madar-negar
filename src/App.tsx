import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Square } from 'lucide-react';
import {
  CircuitComponent,
  CircuitState,
  ComponentParams,
  ComponentType,
  Point,
  Rotation,
  ScopeProbe,
  ToolMode,
} from './types/circuit';
import { CIRCUIT_PRESETS } from './engine/presets';
import { runErcCheck } from './engine/erc';
import { findFreePlacementSpot, hasComponentOverlap } from './engine/geometry';
import { ComponentPalette } from './components/ComponentPalette';
import { SchematicCanvas, WireFlowSegment } from './components/SchematicCanvas';
import { InspectorPanel } from './components/InspectorPanel';
import { Oscilloscope, ScopeBufferData } from './components/Oscilloscope';
import type { WorkerCommand, WorkerResponse } from './workers/sim.worker';

const CHANNEL_COLORS = ['#F5B841', '#E8E4DC', '#C88A4B', '#E06C75'];
const MAX_SCOPE_SAMPLES = 2400;

function cloneCircuit(c: CircuitState): CircuitState {
  return JSON.parse(JSON.stringify(c)) as CircuitState;
}

export function defaultParamsForType(type: ComponentType): ComponentParams {
  switch (type) {
    case 'ground':
      return {};
    case 'resistor':
      return {
        resistorType: 'carbon_film',
        resistance: 1000,
        powerRating: 0.25,
        tolerance: 5,
      };
    case 'potentiometer':
      return {
        resistance: 10000,
        potTaper: 'linear',
        wiperPos: 50,
      };
    case 'capacitor':
      return {
        capType: 'electrolytic',
        capacitance: 10e-6,
        esr: 0.35,
      };
    case 'inductor':
      return {
        inductorType: 'air_core',
        inductance: 1e-3,
        dcr: 0.05,
      };
    case 'voltage_source':
      return {
        waveform: 'sine',
        amplitude: 5,
        offset: 0,
        frequency: 1000,
        phase: 0,
        dutyCycle: 0.5,
        rInternal: 0.01,
      };
    case 'diode':
      return {
        diodeModel: '1N4148',
        saturationCurrent: 2.52e-9,
        idealityFactor: 1.75,
        diodeRs: 0.568,
        trr: 4e-9,
      };
    case 'bridge_rectifier':
      return { bridgeModel: 'MB6S' };
    case 'dual_diode':
      return { dualDiodeModel: 'MBR20100CT', dualDiodeConfig: 'common_cathode' };
    case 'led':
      return { ledColor: 'red' };
    case 'switch':
      return { closed: true };
    case 'current_probe':
      return {};
    case 'bjt':
      return { bjtPolarity: 'npn', beta: 100, vceSat: 0.2, saturationCurrent: 1e-14 };
    case 'mosfet':
      return { mosfetPolarity: 'nmos', vth: 2.0, kp: 0.05, lambda: 0.02 };
    case 'jfet':
      return { jfetPolarity: 'njfet', vp: 3.0, idss: 0.01, lambda: 0.01 };
    case 'transformer':
      return {
        transformerPreset: 'power',
        primaryInductance: 0.1,
        turnsRatio: 1.0,
        couplingCoeff: 0.995,
        primaryCenterTap: false,
        secondaryCenterTap: false,
        primaryWindingResistance: 0.5,
        secondaryWindingResistance: 0.5,
        windingResistance: 0.5,
      };
    case 'opamp':
      return {
        opampPreset: 'tl072',
        rin: 1e12,
        rout: 50,
        aol: 200000,
        slewRate: 13,
        vRail: 15,
      };
    case 'speaker':
      return {
        speakerRe: 8,
        speakerLe: 5e-4,
        speakerFs: 80,
        speakerRPeak: 24,
        speakerQ: 2.5,
      };
    case 'microphone':
      return {
        micType: 'electret',
        micWaveform: 'sine',
        amplitude: 0.02,
        frequency: 1000,
        micImpedance: 200,
      };
  }
}

function prefixForType(type: ComponentType): string {
  switch (type) {
    case 'ground':
      return 'GND';
    case 'resistor':
      return 'R';
    case 'potentiometer':
      return 'POT';
    case 'capacitor':
      return 'C';
    case 'inductor':
      return 'L';
    case 'voltage_source':
      return 'V';
    case 'diode':
      return 'D';
    case 'bridge_rectifier':
      return 'BR';
    case 'dual_diode':
      return 'D';
    case 'led':
      return 'LED';
    case 'switch':
      return 'SW';
    case 'current_probe':
      return 'IP';
    case 'bjt':
      return 'Q';
    case 'mosfet':
      return 'M';
    case 'jfet':
      return 'J';
    case 'transformer':
      return 'TR';
    case 'opamp':
      return 'U';
    case 'speaker':
      return 'SPK';
    case 'microphone':
      return 'MIC';
  }
}

export default function App() {
  const [activePresetId, setActivePresetId] = useState<string>(CIRCUIT_PRESETS[0].id);
  const [circuit, setCircuit] = useState<CircuitState>(() =>
    cloneCircuit(CIRCUIT_PRESETS[0].circuit)
  );
  const [timePerDiv, setTimePerDiv] = useState<number>(
    CIRCUIT_PRESETS[0].recommendedTimePerDiv
  );

  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [placingType, setPlacingType] = useState<ComponentType | null>(null);
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);
  const [selectedProbeId, setSelectedProbeId] = useState<string | null>(null);
  const [pendingDiffProbeId, setPendingDiffProbeId] = useState<string | null>(null);

  const [showCurrentFlow, setShowCurrentFlow] = useState<boolean>(true);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [simError, setSimError] = useState<string | null>(null);

  // Worker telemetry state
  const workerRef = useRef<Worker | null>(null);
  const wireTemplateRef = useRef<Array<{ a: Point; b: Point }>>([]);
  const ledIdsRef = useRef<string[]>([]);

  const [wireFlows, setWireFlows] = useState<WireFlowSegment[]>([]);
  const [ledBrightnessMap, setLedBrightnessMap] = useState<Map<string, number>>(new Map());
  const [scopeBuffer, setScopeBuffer] = useState<ScopeBufferData>({
    times: new Float64Array(0),
    channels: [],
    count: 0,
  });

  // Mutable rolling ring store to append incoming Float64Array chunks cheaply
  const rollingTimesRef = useRef<number[]>([]);
  const rollingChannelsRef = useRef<number[][]>([]);

  const ercIssues = useMemo(() => runErcCheck(circuit), [circuit]);

  // Spawn dedicated Web Worker once
  useEffect(() => {
    const worker = new Worker(new URL('./workers/sim.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.type === 'STARTED') {
        wireTemplateRef.current = msg.wireSegments;
        ledIdsRef.current = msg.ledIds;
        rollingTimesRef.current = [];
        rollingChannelsRef.current = [];
      } else if (msg.type === 'DATA') {
        const { sampleCount, channelCount, times, channels, wireCurrents, ledBrightness } = msg;

        // Append into rolling buffers capped at MAX_SCOPE_SAMPLES
        const tBuf = rollingTimesRef.current;
        const cBufs = rollingChannelsRef.current;
        while (cBufs.length < channelCount) cBufs.push([]);

        for (let i = 0; i < sampleCount; i++) {
          tBuf.push(times[i]);
          for (let c = 0; c < channelCount; c++) {
            cBufs[c].push(channels[i * channelCount + c]);
          }
        }

        if (tBuf.length > MAX_SCOPE_SAMPLES) {
          const trim = tBuf.length - MAX_SCOPE_SAMPLES;
          tBuf.splice(0, trim);
          for (let c = 0; c < channelCount; c++) {
            cBufs[c].splice(0, trim);
          }
        }

        const outTimes = new Float64Array(tBuf);
        const outChannels = cBufs.map((arr) => new Float64Array(arr));
        setScopeBuffer({
          times: outTimes,
          channels: outChannels,
          count: outTimes.length,
        });

        // Update wire flows for schematic current visualization
        const tpl = wireTemplateRef.current;
        const flows: WireFlowSegment[] = [];
        for (let i = 0; i < Math.min(tpl.length, wireCurrents.length); i++) {
          flows.push({ a: tpl[i].a, b: tpl[i].b, current: wireCurrents[i] });
        }
        setWireFlows(flows);

        // Update LED brightness
        const nextLedMap = new Map<string, number>();
        for (let i = 0; i < ledIdsRef.current.length; i++) {
          nextLedMap.set(ledIdsRef.current[i], ledBrightness[i] ?? 0);
        }
        setLedBrightnessMap(nextLedMap);
      } else if (msg.type === 'ERROR') {
        setSimError(msg.message);
        setIsRunning(false);
        setIsPaused(false);
      }
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const stopSimulation = useCallback(() => {
    workerRef.current?.postMessage({ type: 'STOP' } satisfies WorkerCommand);
    setIsRunning(false);
    setIsPaused(false);
    setWireFlows([]);
    setLedBrightnessMap(new Map());
  }, []);

  const startSimulation = useCallback(() => {
    if (ercIssues.length > 0) return;
    setSimError(null);
    setPlacingType(null);
    setPendingDiffProbeId(null);
    setToolMode('select');
    rollingTimesRef.current = [];
    rollingChannelsRef.current = [];
    setScopeBuffer({ times: new Float64Array(0), channels: [], count: 0 });
    setIsRunning(true);
    setIsPaused(false);

    workerRef.current?.postMessage({
      type: 'START',
      circuit,
      timePerDiv,
    } satisfies WorkerCommand);
  }, [circuit, ercIssues.length, timePerDiv]);

  const handleTogglePause = () => {
    if (!isRunning) return;
    if (isPaused) {
      workerRef.current?.postMessage({ type: 'RESUME' } satisfies WorkerCommand);
      setIsPaused(false);
    } else {
      workerRef.current?.postMessage({ type: 'PAUSE' } satisfies WorkerCommand);
      setIsPaused(true);
    }
  };

  const handleChangeTimePerDiv = (val: number) => {
    setTimePerDiv(val);
    if (isRunning) {
      workerRef.current?.postMessage({ type: 'SET_TIME_DIV', timePerDiv: val } satisfies WorkerCommand);
    }
  };

  const handleSelectPreset = (presetId: string) => {
    stopSimulation();
    const preset = CIRCUIT_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePresetId(preset.id);
    setCircuit(cloneCircuit(preset.circuit));
    setTimePerDiv(preset.recommendedTimePerDiv);
    setSelectedComponentId(null);
    setSelectedWireId(null);
    setSelectedProbeId(null);
    setSimError(null);
    setScopeBuffer({ times: new Float64Array(0), channels: [], count: 0 });
  };

  const handleResetPreset = () => {
    handleSelectPreset(activePresetId);
  };

  const handleClearCanvas = () => {
    if (isRunning) return;
    setCircuit({ components: [], wires: [], probes: [] });
    setSelectedComponentId(null);
    setSelectedWireId(null);
    setSelectedProbeId(null);
    setSimError(null);
    setScopeBuffer({ times: new Float64Array(0), channels: [], count: 0 });
  };

  const updateCircuitAndLiveSync = (updater: (prev: CircuitState) => CircuitState) => {
    setCircuit((prev) => {
      const next = updater(prev);
      if (isRunning) {
        workerRef.current?.postMessage({
          type: 'UPDATE_LIVE',
          circuit: next,
        } satisfies WorkerCommand);
      }
      return next;
    });
  };

  const handlePlaceComponent = (type: ComponentType, x: number, y: number) => {
    if (isRunning) return;
    const prefix = prefixForType(type);
    const newId = `comp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setCircuit((prev) => {
      const spot = findFreePlacementSpot(x, y, prev.components);
      const existingLabels = new Set(prev.components.map((c) => c.label));
      let idx = 1;
      while (existingLabels.has(`${prefix}${idx}`)) idx++;
      const newComp: CircuitComponent = {
        id: newId,
        type,
        x: spot.x,
        y: spot.y,
        rotation: type === 'voltage_source' ? 90 : 0,
        label: type === 'ground' && !existingLabels.has('GND') ? 'GND' : `${prefix}${idx}`,
        params: defaultParamsForType(type),
      };
      return {
        ...prev,
        components: [...prev.components, newComp],
      };
    });
    setSelectedComponentId(newId);
    setSelectedWireId(null);
    setSelectedProbeId(null);
  };

  const handleMoveComponent = (id: string, x: number, y: number) => {
    if (isRunning) return;
    setCircuit((prev) => {
      if (hasComponentOverlap(x, y, prev.components, id, 38)) {
        return prev;
      }
      return {
        ...prev,
        components: prev.components.map((c) => (c.id === id ? { ...c, x, y } : c)),
      };
    });
  };

  const handleRotateComponent = useCallback(
    (id: string) => {
      if (isRunning) return;
      setCircuit((prev) => ({
        ...prev,
        components: prev.components.map((c) => {
          if (c.id !== id || c.type === 'ground') return c;
          const nextRot = ((c.rotation + 90) % 360) as Rotation;
          return { ...c, rotation: nextRot };
        }),
      }));
    },
    [isRunning]
  );

  const handleDeleteComponent = useCallback(
    (id: string) => {
      if (isRunning) return;
      setCircuit((prev) => ({
        ...prev,
        components: prev.components.filter((c) => c.id !== id),
        probes: prev.probes.filter((p) => p.componentId !== id),
      }));
      if (selectedComponentId === id) setSelectedComponentId(null);
    },
    [isRunning, selectedComponentId]
  );

  const handleAddWire = (points: Point[]) => {
    if (isRunning || points.length < 2) return;
    setCircuit((prev) => ({
      ...prev,
      wires: [
        ...prev.wires,
        { id: `wire-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, points },
      ],
    }));
  };

  const handleDeleteWire = useCallback(
    (id: string) => {
      if (isRunning) return;
      setCircuit((prev) => ({
        ...prev,
        wires: prev.wires.filter((w) => w.id !== id),
      }));
      if (selectedWireId === id) setSelectedWireId(null);
    },
    [isRunning, selectedWireId]
  );

  const handleToggleSwitch = (id: string) => {
    updateCircuitAndLiveSync((prev) => ({
      ...prev,
      components: prev.components.map((c) =>
        c.id === id && c.type === 'switch'
          ? { ...c, params: { ...c.params, closed: !(c.params.closed ?? true) } }
          : c
      ),
    }));
  };

  const handleAddVoltageProbe = (pt: Point) => {
    setCircuit((prev) => {
      if (prev.probes.length >= 4) return prev;
      const usedChannels = new Set(prev.probes.map((p) => p.channel));
      const ch = [0, 1, 2, 3].find((i) => !usedChannels.has(i)) ?? prev.probes.length;
      const probe: ScopeProbe = {
        id: `probe-${Date.now()}`,
        channel: ch,
        label: `CH${ch + 1} (ولتاژ)`,
        kind: 'voltage',
        targetPoint: pt,
        refPoint: null,
        color: CHANNEL_COLORS[ch % CHANNEL_COLORS.length],
        enabled: true,
        scalePerDiv: 2,
      };
      setSelectedProbeId(probe.id);
      setSelectedComponentId(null);
      setSelectedWireId(null);
      return { ...prev, probes: [...prev.probes, probe] };
    });
    setToolMode('select');
  };

  const handleAddCurrentProbeOnComponent = (compId: string) => {
    const comp = circuit.components.find((c) => c.id === compId);
    if (!comp) return;
    setCircuit((prev) => {
      if (prev.probes.length >= 4) return prev;
      const usedChannels = new Set(prev.probes.map((p) => p.channel));
      const ch = [0, 1, 2, 3].find((i) => !usedChannels.has(i)) ?? prev.probes.length;
      const probe: ScopeProbe = {
        id: `probe-${Date.now()}`,
        channel: ch,
        label: `CH${ch + 1} (${comp.label})`,
        kind: 'current',
        componentId: compId,
        color: CHANNEL_COLORS[ch % CHANNEL_COLORS.length],
        enabled: true,
        scalePerDiv: 0.01,
      };
      setSelectedProbeId(probe.id);
      return { ...prev, probes: [...prev.probes, probe] };
    });
  };

  // Global keyboard shortcut for Delete / Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape') {
        setPlacingType(null);
        setPendingDiffProbeId(null);
        setToolMode('select');
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !isRunning) {
        if (selectedComponentId) handleDeleteComponent(selectedComponentId);
        else if (selectedWireId) handleDeleteWire(selectedWireId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRunning, selectedComponentId, selectedWireId, handleDeleteComponent, handleDeleteWire]);

  const selectedComponent =
    circuit.components.find((c) => c.id === selectedComponentId) ?? null;
  const selectedProbe = circuit.probes.find((p) => p.id === selectedProbeId) ?? null;

  const simStatusAttr = simError
    ? 'error'
    : isRunning
    ? isPaused
      ? 'paused'
      : 'running'
    : 'idle';

  return (
    <div
      className="h-screen w-screen flex flex-col bg-[#0B0B0D] text-[#F2EFE9] overflow-hidden"
      data-sim-state={simStatusAttr}
    >
      {/* Top Bar Contract: 3 clean single-row zones */}
      <header className="h-12 shrink-0 px-4 bg-[#111114] border-b border-[#2E2E35] flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Title */}
        <h1 className="text-base font-bold tracking-tight text-[#F2EFE9] whitespace-nowrap shrink-0 flex items-center gap-2">
          <span className="text-[#D4AF37]">◈</span>
          <span>مدارنگار</span>
        </h1>

        {/* Zone 2: Preset Selector & Clean Unboxed Status Text */}
        <div className="flex items-center gap-4 min-w-0">
          <div className="flex items-center gap-2">
            <label htmlFor="preset-select" className="text-xs text-[#A09C92] whitespace-nowrap">
              مدار نمونه:
            </label>
            <select
              id="preset-select"
              value={activePresetId}
              onChange={(e) => handleSelectPreset(e.target.value)}
              className="px-2.5 py-1 rounded bg-[#1D1D22] border border-[#2E2E35] text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none max-w-[260px] truncate"
            >
              {CIRCUIT_PRESETS.map((p) => (
                <option key={p.id} value={p.id} className="bg-[#18181C] text-[#F2EFE9]">
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <span className="text-[#2E2E35]" aria-hidden="true">
            |
          </span>

          <div
            className={`text-xs font-medium whitespace-nowrap ${
              simError
                ? 'text-rose-400'
                : ercIssues.length > 0
                ? 'text-rose-400'
                : isRunning
                ? isPaused
                  ? 'text-[#F3C669]'
                  : 'text-[#E5B84B]'
                : 'text-[#A09C92]'
            }`}
          >
            {simError
              ? `✖ ${simError}`
              : ercIssues.length > 0
              ? `✖ ${ercIssues.length} خطای ERC`
              : isRunning
              ? isPaused
                ? '❚❚ متوقف موقت'
                : '● در حال شبیه‌سازی'
              : '✓ آماده شبیه‌سازی'}
          </div>
        </div>

        {/* Zone 3: Single Primary Action */}
        <div className="shrink-0">
          {isRunning ? (
            <button
              type="button"
              onClick={stopSimulation}
              className="flex items-center gap-2 px-4 py-1.5 rounded text-xs font-semibold bg-rose-500/15 border border-rose-500/45 text-rose-200 hover:bg-rose-500/25 transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>توقف شبیه‌سازی</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={ercIssues.length > 0}
              onClick={startSimulation}
              className="flex items-center gap-2 px-4 py-1.5 rounded text-xs font-semibold bg-[#D4AF37] text-[#0B0B0D] hover:bg-[#F3C669] transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>اجرای شبیه‌سازی</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Split Console: Palette (Right RTL) + Schematic SVG (Center) + Inspector (Left RTL) */}
      <div className="flex-1 flex min-h-0">
        <ComponentPalette
          toolMode={toolMode}
          onSelectTool={setToolMode}
          placingType={placingType}
          onSelectPlaceType={setPlacingType}
          showCurrentFlow={showCurrentFlow}
          onToggleCurrentFlow={() => setShowCurrentFlow((v) => !v)}
          onResetPreset={handleResetPreset}
          onClearCanvas={handleClearCanvas}
          isRunning={isRunning}
        />

        <SchematicCanvas
          circuit={circuit}
          selectedComponentId={selectedComponentId}
          selectedWireId={selectedWireId}
          selectedProbeId={selectedProbeId}
          toolMode={toolMode}
          placingType={placingType}
          ercIssues={ercIssues}
          showCurrentFlow={showCurrentFlow}
          wireFlows={wireFlows}
          ledBrightnessMap={ledBrightnessMap}
          isRunning={isRunning}
          pendingDiffProbeId={pendingDiffProbeId}
          onSelectComponent={(id) => {
            setSelectedComponentId(id);
            setSelectedWireId(null);
            setSelectedProbeId(null);
          }}
          onSelectWire={(id) => {
            setSelectedWireId(id);
            setSelectedComponentId(null);
            setSelectedProbeId(null);
          }}
          onSelectProbe={(id) => {
            setSelectedProbeId(id);
            setSelectedComponentId(null);
            setSelectedWireId(null);
          }}
          onMoveComponent={handleMoveComponent}
          onPlaceComponent={handlePlaceComponent}
          onAddWire={handleAddWire}
          onRotateSelected={() => {
            if (selectedComponentId) handleRotateComponent(selectedComponentId);
          }}
          onToggleSwitch={handleToggleSwitch}
          onAddVoltageProbe={handleAddVoltageProbe}
          onSetDiffProbeRef={(probeId, refPt) => {
            updateCircuitAndLiveSync((prev) => ({
              ...prev,
              probes: prev.probes.map((p) =>
                p.id === probeId ? { ...p, refPoint: refPt } : p
              ),
            }));
            setPendingDiffProbeId(null);
          }}
        />

        <InspectorPanel
          selectedComponent={selectedComponent}
          selectedWireId={selectedWireId}
          selectedProbe={selectedProbe}
          ercIssues={ercIssues}
          isRunning={isRunning}
          pendingDiffProbeId={pendingDiffProbeId}
          onUpdateComponent={(id, patch) => {
            updateCircuitAndLiveSync((prev) => ({
              ...prev,
              components: prev.components.map((c) =>
                c.id === id ? { ...c, ...patch } : c
              ),
            }));
          }}
          onUpdateParams={(id, paramsPatch) => {
            updateCircuitAndLiveSync((prev) => ({
              ...prev,
              components: prev.components.map((c) =>
                c.id === id
                  ? { ...c, params: { ...c.params, ...paramsPatch } }
                  : c
              ),
            }));
          }}
          onRotateComponent={handleRotateComponent}
          onDeleteComponent={handleDeleteComponent}
          onDeleteWire={handleDeleteWire}
          onDeleteProbe={(probeId) => {
            updateCircuitAndLiveSync((prev) => ({
              ...prev,
              probes: prev.probes.filter((p) => p.id !== probeId),
            }));
            if (selectedProbeId === probeId) setSelectedProbeId(null);
          }}
          onRequestDiffProbeRef={setPendingDiffProbeId}
          onClearDiffProbeRef={(probeId) => {
            updateCircuitAndLiveSync((prev) => ({
              ...prev,
              probes: prev.probes.map((p) =>
                p.id === probeId ? { ...p, refPoint: null } : p
              ),
            }));
          }}
          onAddCurrentProbeOnComponent={handleAddCurrentProbeOnComponent}
        />
      </div>

      {/* Bottom Docked Multi-Channel Live Oscilloscope */}
      <Oscilloscope
        probes={circuit.probes}
        buffer={scopeBuffer}
        isRunning={isRunning}
        isPaused={isPaused}
        timePerDiv={timePerDiv}
        onChangeTimePerDiv={handleChangeTimePerDiv}
        onChangeProbeScale={(probeId, scale) => {
          setCircuit((prev) => ({
            ...prev,
            probes: prev.probes.map((p) =>
              p.id === probeId ? { ...p, scalePerDiv: scale } : p
            ),
          }));
        }}
        onToggleProbeEnabled={(probeId) => {
          setCircuit((prev) => ({
            ...prev,
            probes: prev.probes.map((p) =>
              p.id === probeId ? { ...p, enabled: !p.enabled } : p
            ),
          }));
        }}
        onTogglePause={handleTogglePause}
      />
    </div>
  );
}
