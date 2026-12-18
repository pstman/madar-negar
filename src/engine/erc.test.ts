import test from 'node:test';
import assert from 'node:assert/strict';
import { runErcCheck } from './erc';
import { CIRCUIT_PRESETS } from './presets';
import { CircuitState } from '../types/circuit';

test('All built-in presets pass ERC with zero errors', () => {
  for (const preset of CIRCUIT_PRESETS) {
    const issues = runErcCheck(preset.circuit);
    assert.equal(
      issues.length,
      0,
      `Preset ${preset.id} had unexpected ERC issues: ${JSON.stringify(issues)}`
    );
  }
});

test('ERC detects missing ground (NO_GROUND)', () => {
  const circuit: CircuitState = {
    components: [
      { id: 'v1', type: 'voltage_source', x: 100, y: 100, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 5 } },
      { id: 'r1', type: 'resistor', x: 200, y: 100, rotation: 90, label: 'R1', params: { resistance: 1000 } },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 60 }, { x: 200, y: 60 }] },
      { id: 'w2', points: [{ x: 100, y: 140 }, { x: 200, y: 140 }] },
    ],
    probes: [],
  };
  const issues = runErcCheck(circuit);
  assert.ok(issues.some((i) => i.code === 'NO_GROUND'));
});

test('ERC detects floating pins (FLOATING_PIN)', () => {
  const circuit: CircuitState = {
    components: [
      { id: 'v1', type: 'voltage_source', x: 100, y: 100, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 5 } },
      { id: 'r1', type: 'resistor', x: 240, y: 100, rotation: 90, label: 'R1', params: { resistance: 1000 } },
      { id: 'gnd1', type: 'ground', x: 100, y: 180, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 140 }, { x: 100, y: 160 }] },
    ],
    probes: [],
  };
  const issues = runErcCheck(circuit);
  assert.ok(issues.some((i) => i.code === 'FLOATING_PIN'));
});

test('ERC detects ungrounded island (UNGROUNDED_ISLAND)', () => {
  const circuit: CircuitState = {
    components: [
      { id: 'v1', type: 'voltage_source', x: 100, y: 100, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 5 } },
      { id: 'r1', type: 'resistor', x: 200, y: 100, rotation: 90, label: 'R1', params: { resistance: 1000 } },
      { id: 'r2', type: 'resistor', x: 400, y: 100, rotation: 90, label: 'R2', params: { resistance: 1000 } },
      { id: 'gnd1', type: 'ground', x: 100, y: 180, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 60 }, { x: 200, y: 60 }] },
      { id: 'w2', points: [{ x: 100, y: 140 }, { x: 200, y: 140 }] },
      { id: 'w3', points: [{ x: 100, y: 140 }, { x: 100, y: 160 }] },
      // Island loop on r2 connected to itself? Wait let's make two resistors in a disconnected loop
    ],
    probes: [],
  };
  // Add another resistor r3 in parallel with r2 as an isolated island
  circuit.components.push({
    id: 'r3', type: 'resistor', x: 500, y: 100, rotation: 90, label: 'R3', params: { resistance: 1000 },
  });
  circuit.wires.push(
    { id: 'w4', points: [{ x: 400, y: 60 }, { x: 500, y: 60 }] },
    { id: 'w5', points: [{ x: 400, y: 140 }, { x: 500, y: 140 }] }
  );

  const issues = runErcCheck(circuit);
  assert.ok(issues.some((i) => i.code === 'UNGROUNDED_ISLAND'));
});

test('ERC detects parallel ideal voltage source loop (VOLTAGE_LOOP)', () => {
  const circuit: CircuitState = {
    components: [
      { id: 'v1', type: 'voltage_source', x: 100, y: 100, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 5 } },
      { id: 'v2', type: 'voltage_source', x: 200, y: 100, rotation: 90, label: 'V2', params: { waveform: 'dc', amplitude: 3 } },
      { id: 'gnd1', type: 'ground', x: 100, y: 180, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 60 }, { x: 200, y: 60 }] },
      { id: 'w2', points: [{ x: 100, y: 140 }, { x: 200, y: 140 }] },
      { id: 'w3', points: [{ x: 100, y: 140 }, { x: 100, y: 160 }] },
    ],
    probes: [],
  };
  const issues = runErcCheck(circuit);
  assert.ok(issues.some((i) => i.code === 'VOLTAGE_LOOP'));
});
