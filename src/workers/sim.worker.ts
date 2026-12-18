/// <reference lib="webworker" />
import { CircuitState, Point } from '../types/circuit';
import { SimulationSession } from '../engine/solver';

export type WorkerCommand =
  | { type: 'START'; circuit: CircuitState; timePerDiv: number }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'STOP' }
  | { type: 'UPDATE_LIVE'; circuit: CircuitState }
  | { type: 'SET_TIME_DIV'; timePerDiv: number };

export type WorkerResponse =
  | {
      type: 'STARTED';
      wireSegments: Array<{ a: Point; b: Point }>;
      ledIds: string[];
      deviceIds: string[];
    }
  | {
      type: 'DATA';
      simTime: number;
      sampleCount: number;
      channelCount: number;
      times: Float64Array;
      channels: Float64Array; // flat [sampleIdx * channelCount + chIdx]
      wireCurrents: Float64Array;
      ledBrightness: Float64Array;
      deviceCurrents: Float64Array;
      nodeVoltages: Float64Array;
    }
  | { type: 'ERROR'; message: string };

let session: SimulationSession | null = null;
let currentCircuit: CircuitState | null = null;
let isRunning = false;
let isPaused = false;
let timerId: ReturnType<typeof setTimeout> | null = null;
let timePerDiv = 0.0005;

// Track wire geometry template so wireCurrents array matches every frame
let wireGeometryTemplate: Array<{ a: Point; b: Point }> = [];
let ledDeviceIndices: number[] = [];

function clearLoop(): void {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
}

function sampleProbes(
  sess: SimulationSession,
  circuit: CircuitState,
  nodeVolts: Float64Array,
  devCurrents: Float64Array,
  outChannels: Float64Array,
  offset: number
): void {
  const probes = circuit.probes;
  for (let p = 0; p < probes.length; p++) {
    const probe = probes[p];
    let val = 0;
    if (probe.kind === 'voltage') {
      const posNet = sess.resolveProbeNet(probe.targetPoint);
      const refNet = probe.refPoint ? sess.resolveProbeNet(probe.refPoint) : 0;
      const vPos = posNet !== undefined && posNet < nodeVolts.length ? nodeVolts[posNet] : 0;
      const vRef = refNet !== undefined && refNet < nodeVolts.length ? nodeVolts[refNet] : 0;
      val = vPos - vRef;
    } else if (probe.kind === 'current' && probe.componentId) {
      const dIdx = sess.deviceIndexMap.get(probe.componentId);
      if (dIdx !== undefined) {
        val = devCurrents[dIdx];
      }
    }
    outChannels[offset + p] = val;
  }
}

function runChunk(targetSimSpan: number, maxSamples: number): void {
  if (!session || !currentCircuit) return;

  const chCount = currentCircuit.probes.length;
  const timesList: number[] = [];
  const chList: number[] = [];

  const startTime = session.time;
  const endTime = startTime + targetSimSpan;
  const minSampleInterval = targetSimSpan / maxSamples;
  let lastRecordedTime = -1;

  // Always step until endTime (with CPU budget safety guard)
  const wallStart = performance.now();
  let steps = 0;

  while (session.time < endTime && steps < 4000 && performance.now() - wallStart < 28) {
    const ok = session.stepOnce();
    if (!ok) {
      const errMsg = session.lastError ?? 'خطای همگرایی در شبیه‌ساز';
      isRunning = false;
      clearLoop();
      self.postMessage({ type: 'ERROR', message: errMsg } satisfies WorkerResponse);
      return;
    }
    steps++;

    if (
      lastRecordedTime < 0 ||
      session.time - lastRecordedTime >= minSampleInterval ||
      session.time >= endTime
    ) {
      const nv = session.getNodeVoltages();
      const dc = session.getDeviceCurrents();
      timesList.push(session.time);
      const base = chList.length;
      for (let p = 0; p < chCount; p++) {
        chList.push(0);
      }
      // Temporarily sample into slice
      const tempRow = new Float64Array(chCount);
      sampleProbes(session, currentCircuit, nv, dc, tempRow, 0);
      for (let p = 0; p < chCount; p++) {
        chList[base + p] = tempRow[p];
      }
      lastRecordedTime = session.time;
    }
  }

  if (timesList.length === 0) return;

  const sampleCount = timesList.length;
  const timesArr = new Float64Array(timesList);
  const channelsArr = new Float64Array(chList);

  const finalNodeVoltages = session.getNodeVoltages();
  const finalDeviceCurrents = session.getDeviceCurrents();
  const wireFlows = session.computeWireSegmentCurrents(finalDeviceCurrents);
  const wireCurrentsArr = new Float64Array(wireGeometryTemplate.length);
  for (let i = 0; i < Math.min(wireFlows.length, wireCurrentsArr.length); i++) {
    wireCurrentsArr[i] = wireFlows[i].current;
  }

  const ledBrightnessArr = new Float64Array(ledDeviceIndices.length);
  for (let i = 0; i < ledDeviceIndices.length; i++) {
    const iLed = finalDeviceCurrents[ledDeviceIndices[i]];
    // Normalize 0..1 brightness around 15mA nominal LED current
    ledBrightnessArr[i] = Math.max(0, Math.min(1, iLed / 0.015));
  }

  const transferables: Transferable[] = [
    timesArr.buffer,
    channelsArr.buffer,
    wireCurrentsArr.buffer,
    ledBrightnessArr.buffer,
    finalDeviceCurrents.buffer,
    finalNodeVoltages.buffer,
  ];

  const msg: WorkerResponse = {
    type: 'DATA',
    simTime: session.time,
    sampleCount,
    channelCount: chCount,
    times: timesArr,
    channels: channelsArr,
    wireCurrents: wireCurrentsArr,
    ledBrightness: ledBrightnessArr,
    deviceCurrents: finalDeviceCurrents,
    nodeVoltages: finalNodeVoltages,
  };

  self.postMessage(msg, { transfer: transferables });
}

function scheduleNextTick(): void {
  clearLoop();
  if (!isRunning || isPaused) return;
  timerId = setTimeout(() => {
    if (!isRunning || isPaused || !session) return;
    // Sweep ~1/35th of full 10-div scope screen per ~25ms tick
    const scopeSpan = timePerDiv * 10;
    const chunkSpan = scopeSpan / 30;
    runChunk(chunkSpan, 48);
    scheduleNextTick();
  }, 24);
}

self.onmessage = (event: MessageEvent<WorkerCommand>) => {
  const cmd = event.data;

  switch (cmd.type) {
    case 'START': {
      clearLoop();
      currentCircuit = cmd.circuit;
      timePerDiv = cmd.timePerDiv;
      const scopeSpan = timePerDiv * 10;
      const maxDt = Math.max(1e-7, Math.min(5e-4, scopeSpan / 300));
      const initDt = Math.max(1e-8, maxDt * 0.25);

      session = new SimulationSession(cmd.circuit, initDt, maxDt);
      if (!session.converged) {
        self.postMessage({
          type: 'ERROR',
          message: session.lastError ?? 'عدم همگرایی در نقطه کار DC مدار',
        } satisfies WorkerResponse);
        return;
      }

      const initCur = session.getDeviceCurrents();
      const flows = session.computeWireSegmentCurrents(initCur);
      wireGeometryTemplate = flows.map((f) => ({ a: f.a, b: f.b }));

      ledDeviceIndices = [];
      const ledIds: string[] = [];
      for (let i = 0; i < session.devices.length; i++) {
        if (session.devices[i].component.type === 'led') {
          ledDeviceIndices.push(i);
          ledIds.push(session.devices[i].component.id);
        }
      }

      self.postMessage({
        type: 'STARTED',
        wireSegments: wireGeometryTemplate,
        ledIds,
        deviceIds: session.devices.map((d) => d.component.id),
      } satisfies WorkerResponse);

      isRunning = true;
      isPaused = false;

      // Pre-fill initial 1.6x screen buffer immediately for instant oscilloscope display
      runChunk(scopeSpan * 1.6, 500);
      scheduleNextTick();
      break;
    }

    case 'PAUSE': {
      isPaused = true;
      clearLoop();
      break;
    }

    case 'RESUME': {
      if (isRunning && session) {
        isPaused = false;
        scheduleNextTick();
      }
      break;
    }

    case 'STOP': {
      isRunning = false;
      isPaused = false;
      clearLoop();
      session = null;
      break;
    }

    case 'UPDATE_LIVE': {
      currentCircuit = cmd.circuit;
      if (session) {
        session.updateLiveState(cmd.circuit);
      }
      break;
    }

    case 'SET_TIME_DIV': {
      timePerDiv = cmd.timePerDiv;
      if (session) {
        const scopeSpan = timePerDiv * 10;
        session.dtMax = Math.max(1e-7, Math.min(5e-4, scopeSpan / 300));
      }
      break;
    }
  }
};
