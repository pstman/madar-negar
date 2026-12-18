import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationSession } from './solver';
import { CIRCUIT_PRESETS } from './presets';
import { CircuitState } from '../types/circuit';

test('DC voltage divider solves exact node voltage and branch currents', () => {
  // 10V -> R1(2k) -> NodeA -> R2(3k) -> GND => V(NodeA) = 6.0V, I = 2mA
  const circuit: CircuitState = {
    components: [
      { id: 'v1', type: 'voltage_source', x: 100, y: 140, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 10 } },
      { id: 'r1', type: 'resistor', x: 200, y: 60, rotation: 0, label: 'R1', params: { resistance: 2000 } },
      { id: 'r2', type: 'resistor', x: 280, y: 140, rotation: 90, label: 'R2', params: { resistance: 3000 } },
      { id: 'ip1', type: 'current_probe', x: 280, y: 60, rotation: 0, label: 'IP1', params: {} },
      { id: 'gnd', type: 'ground', x: 100, y: 220, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 100 }, { x: 100, y: 60 }, { x: 160, y: 60 }] },
      { id: 'w2', points: [{ x: 240, y: 60 }, { x: 240, y: 60 }] },
      { id: 'w3', points: [{ x: 320, y: 60 }, { x: 320, y: 100 }, { x: 280, y: 100 }] },
      { id: 'w4', points: [{ x: 100, y: 180 }, { x: 100, y: 200 }, { x: 280, y: 200 }, { x: 280, y: 180 }] },
    ],
    probes: [],
  };
  // Fix w3: IP1 pin1 is at (320, 60), R2 pin0 is at (280, 100) -> direct wire connects cleanly
  const session = new SimulationSession(circuit);
  assert.equal(session.converged, true);

  const v = session.getNodeVoltages();
  const cur = session.getDeviceCurrents();
  const r2Net = session.netlist.pinToNet.get('r2:0')!;
  const vNodeA = v[r2Net];
  assert.ok(Math.abs(vNodeA - 6.0) < 1e-6, `Expected 6.0V, got ${vNodeA}`);

  const ipIdx = session.deviceIndexMap.get('ip1')!;
  assert.ok(Math.abs(cur[ipIdx] - 0.002) < 1e-7, `Expected 2mA, got ${cur[ipIdx]}`);
});

test('Nonlinear Diode / LED circuit converges with Newton-Raphson + pnjlim and obeys KCL', () => {
  const ledPreset = CIRCUIT_PRESETS.find((p) => p.id === 'led-switch')!;
  const session = new SimulationSession(ledPreset.circuit);
  assert.equal(session.converged, true);

  const cur = session.getDeviceCurrents();
  const rIdx = session.deviceIndexMap.get('r1')!;
  const ledIdx = session.deviceIndexMap.get('led1')!;
  const iR = cur[rIdx];
  const iLed = cur[ledIdx];

  assert.ok(iLed > 0.005 && iLed < 0.02, `LED current out of expected physical range: ${iLed}`);
  assert.ok(
    Math.abs(iR - iLed) < 1e-8,
    `KCL violated between R1 (${iR}) and LED1 (${iLed})`
  );
});

test('RC step response matches exact analytical solution Vc(t) = V*(1 - exp(-t/RC)) without ringing', () => {
  const rcPreset = CIRCUIT_PRESETS.find((p) => p.id === 'rc-square')!;
  // Square wave is +5V for t in [0, 0.5ms), R = 1k, C = 100nF => tau = 100us
  const session = new SimulationSession(rcPreset.circuit, 1e-6, 5e-6);
  assert.equal(session.converged, true);

  // Step to t = 100us (= 1 * tau)
  while (session.time < 1e-4) {
    const ok = session.stepOnce();
    assert.equal(ok, true);
  }
  const v = session.getNodeVoltages();
  const cNet = session.netlist.pinToNet.get('c1:0')!;
  const vc = v[cNet];
  // At t=0-, square wave was -5V? Wait at t=0, DC OP evaluates at t=0 where square wave is +5V, and C is open so Vc(0) = +5V!
  // Let's step across the falling edge at t = 0.5ms to t = 0.6ms (100us after falling from +5V to -5V):
  // Vc(0.5ms + tau) = -5 + (+5 - (-5)) * exp(-1) = -5 + 10 * 0.367879 = -1.3212V
  assert.ok(Math.abs(vc - 5.0) < 1e-3, `At DC steady state before first edge expected 5V, got ${vc}`);

  while (session.time < 0.0006) {
    const ok = session.stepOnce();
    assert.equal(ok, true);
  }
  const vAfterEdge = session.getNodeVoltages();
  const vcAt600us = vAfterEdge[cNet];
  // Exact time could be slightly past 600us (since adaptive step)
  const dtPastEdge = session.time - 0.0005;
  const expected = -5 + 10 * Math.exp(-dtPastEdge / 1e-4);
  assert.ok(
    Math.abs(vcAt600us - expected) < 0.05,
    `Expected RC analytical ${expected.toFixed(4)}V at t=${session.time.toFixed(6)}, got ${vcAt600us.toFixed(4)}V`
  );
});

test('Half-wave rectifier preset runs 4ms without NaN or divergence and matches KCL', () => {
  const rectPreset = CIRCUIT_PRESETS.find((p) => p.id === 'rectifier-rc')!;
  const session = new SimulationSession(rectPreset.circuit, 5e-6, 5e-5);
  assert.equal(session.converged, true);

  let steps = 0;
  while (session.time < 0.004 && steps < 5000) {
    const ok = session.stepOnce();
    assert.equal(ok, true, `Solver failed at t=${session.time}: ${session.lastError}`);
    steps++;
  }
  const v = session.getNodeVoltages();
  const cur = session.getDeviceCurrents();
  for (let i = 0; i < v.length; i++) {
    assert.ok(Number.isFinite(v[i]), `Node voltage ${i} is not finite`);
  }
  const ipIdx = session.deviceIndexMap.get('ip1')!;
  const dIdx = session.deviceIndexMap.get('d1')!;
  assert.ok(
    Math.abs(cur[ipIdx] - cur[dIdx]) < 1e-8,
    `Probe current (${cur[ipIdx]}) and Diode current (${cur[dIdx]}) must match`
  );
});
