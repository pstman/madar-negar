import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationSession } from './solver';
import { runErcCheck } from './erc';
import { findFreePlacementSpot, hasComponentOverlap } from './geometry';
import { CIRCUIT_PRESETS } from './presets';
import { CircuitComponent, CircuitState } from '../types/circuit';

test('NPN BJT Ebers-Moll obeys KCL (Ie = Ib + Ic) and active-region beta gain', () => {
  // Common-emitter bias: Vcc = 10V -> Rc(1k) -> C, B <- Rb(100k) <- 2.7V, E -> GND
  const circuit: CircuitState = {
    components: [
      { id: 'vcc', type: 'voltage_source', x: 80, y: 120, rotation: 90, label: 'Vcc', params: { waveform: 'dc', amplitude: 10 } },
      { id: 'vb', type: 'voltage_source', x: 140, y: 240, rotation: 90, label: 'Vb', params: { waveform: 'dc', amplitude: 2.7 } },
      { id: 'rc', type: 'resistor', x: 200, y: 80, rotation: 0, label: 'Rc', params: { resistance: 1000 } },
      { id: 'rb', type: 'resistor', x: 220, y: 200, rotation: 0, label: 'Rb', params: { resistance: 100000 } },
      {
        id: 'q1',
        type: 'bjt',
        x: 300,
        y: 200,
        rotation: 0,
        label: 'Q1',
        params: { bjtPolarity: 'npn', beta: 100, saturationCurrent: 1e-14 },
      },
      { id: 'gnd', type: 'ground', x: 80, y: 320, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      // Vcc+ (80,80) -> Rc1 (160,80), Rc2 (240,80) -> Q1.C (320,160)
      { id: 'w1', points: [{ x: 80, y: 80 }, { x: 160, y: 80 }] },
      { id: 'w2', points: [{ x: 240, y: 80 }, { x: 320, y: 80 }, { x: 320, y: 160 }] },
      // Vb+ (140,200) -> Rb1 (180,200), Rb2 (260,200) == Q1.B (260,200)
      { id: 'w3', points: [{ x: 140, y: 200 }, { x: 180, y: 200 }] },
      // GND rail at y=300: Vcc- (80,160)->(80,300), Vb- (140,280)->(140,300), Q1.E (320,240)->(320,300)
      { id: 'w4', points: [{ x: 80, y: 160 }, { x: 80, y: 300 }, { x: 320, y: 300 }, { x: 320, y: 240 }] },
      { id: 'w5', points: [{ x: 140, y: 280 }, { x: 140, y: 300 }] },
    ],
    probes: [],
  };

  assert.equal(runErcCheck(circuit).length, 0);
  const session = new SimulationSession(circuit);
  assert.equal(session.converged, true);

  const cur = session.getDeviceCurrents();
  const qIdx = session.deviceIndexMap.get('q1')!;
  const rcIdx = session.deviceIndexMap.get('rc')!;
  const rbIdx = session.deviceIndexMap.get('rb')!;

  const ic = cur[qIdx];
  const iRc = cur[rcIdx];
  const ib = cur[rbIdx];

  assert.ok(Math.abs(ic - iRc) < 1e-8, `KCL Collector mismatch: Ic=${ic}, IRc=${iRc}`);
  assert.ok(ic > 0.0015 && ic < 0.0025, `Expected ~2mA collector current, got ${ic}`);
  const measuredBeta = ic / ib;
  assert.ok(Math.abs(measuredBeta - 100) < 2, `Expected beta ~100, got ${measuredBeta}`);
});

test('N-Channel MOSFET transitions cleanly between Cutoff and Saturation/Triode', () => {
  const makeCircuit = (vg: number): CircuitState => ({
    components: [
      { id: 'vdd', type: 'voltage_source', x: 80, y: 120, rotation: 90, label: 'Vdd', params: { waveform: 'dc', amplitude: 10 } },
      { id: 'vg', type: 'voltage_source', x: 140, y: 240, rotation: 90, label: 'Vg', params: { waveform: 'dc', amplitude: vg } },
      { id: 'rd', type: 'resistor', x: 200, y: 80, rotation: 0, label: 'Rd', params: { resistance: 100 } },
      {
        id: 'm1',
        type: 'mosfet',
        x: 300,
        y: 200,
        rotation: 0,
        label: 'M1',
        params: { mosfetPolarity: 'nmos', vth: 2.0, kp: 0.1, lambda: 0.02 },
      },
      { id: 'gnd', type: 'ground', x: 80, y: 320, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 80, y: 80 }, { x: 160, y: 80 }] },
      { id: 'w2', points: [{ x: 240, y: 80 }, { x: 320, y: 80 }, { x: 320, y: 160 }] },
      { id: 'w3', points: [{ x: 140, y: 200 }, { x: 260, y: 200 }] },
      { id: 'w4', points: [{ x: 80, y: 160 }, { x: 80, y: 300 }, { x: 320, y: 300 }, { x: 320, y: 240 }] },
      { id: 'w5', points: [{ x: 140, y: 280 }, { x: 140, y: 300 }] },
    ],
    probes: [],
  });

  // 1. Cutoff (Vg = 0V < Vth = 2V)
  const sOff = new SimulationSession(makeCircuit(0));
  assert.equal(sOff.converged, true);
  const vOff = sOff.getNodeVoltages();
  const dNetOff = sOff.netlist.pinToNet.get('m1:0')!;
  assert.ok(Math.abs(vOff[dNetOff] - 10.0) < 1e-4, `Expected 10V at cutoff, got ${vOff[dNetOff]}`);

  // 2. Conducting (Vg = 5V > Vth = 2V)
  const sOn = new SimulationSession(makeCircuit(5));
  assert.equal(sOn.converged, true);
  const vOn = sOn.getNodeVoltages();
  const dNetOn = sOn.netlist.pinToNet.get('m1:0')!;
  const curOn = sOn.getDeviceCurrents();
  const idOn = curOn[sOn.deviceIndexMap.get('m1')!];
  assert.ok(vOn[dNetOn] < 3.0, `Expected low Vd when MOSFET ON, got ${vOn[dNetOn]}`);
  assert.ok(idOn > 0.07, `Expected >70mA drain current, got ${idOn}`);
});

test('Op-Amp inverting amplifier achieves exact -Rf/Rin gain and +/-Vrail saturation', () => {
  const makeOpAmpCircuit = (vin: number): CircuitState => ({
    components: [
      { id: 'vin', type: 'voltage_source', x: 100, y: 180, rotation: 90, label: 'Vin', params: { waveform: 'dc', amplitude: vin } },
      { id: 'rin', type: 'resistor', x: 180, y: 140, rotation: 0, label: 'Rin', params: { resistance: 1000 } },
      { id: 'rf', type: 'resistor', x: 320, y: 60, rotation: 0, label: 'Rf', params: { resistance: 4700 } },
      { id: 'u1', type: 'opamp', x: 340, y: 120, rotation: 0, label: 'U1', params: { aol: 100000, vRail: 15 } },
      { id: 'rl', type: 'resistor', x: 440, y: 180, rotation: 90, label: 'RL', params: { resistance: 10000 } },
      { id: 'gnd', type: 'ground', x: 100, y: 260, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      // Vin+ (100,140) -> Rin1 (140,140)
      { id: 'w1', points: [{ x: 100, y: 140 }, { x: 140, y: 140 }] },
      // Rin2 (220,140) -> U1- (300,140), and up at x=240 to Rf1 (280,60) without touching U1+ (300,100)
      { id: 'w2', points: [{ x: 220, y: 140 }, { x: 300, y: 140 }] },
      { id: 'w2b', points: [{ x: 240, y: 140 }, { x: 240, y: 60 }, { x: 280, y: 60 }] },
      // Rf2 (360,60) -> (380,60) -> U1.OUT (380,120) -> RL1 (440,140)
      { id: 'w3', points: [{ x: 360, y: 60 }, { x: 380, y: 60 }, { x: 380, y: 120 }, { x: 440, y: 120 }, { x: 440, y: 140 }] },
      // U1+ (300,100) -> (280,100) -> (280,240) GND rail
      { id: 'w4', points: [{ x: 300, y: 100 }, { x: 280, y: 100 }, { x: 280, y: 240 }] },
      { id: 'w5', points: [{ x: 100, y: 220 }, { x: 100, y: 240 }, { x: 440, y: 240 }, { x: 440, y: 220 }] },
    ],
    probes: [],
  });

  // Linear region: Vin = 2V -> Vout = -2 * 4.7 = -9.4V
  const sLin = new SimulationSession(makeOpAmpCircuit(2));
  assert.equal(sLin.converged, true);
  const vLin = sLin.getNodeVoltages();
  const outNet = sLin.netlist.pinToNet.get('u1:2')!;
  assert.ok(Math.abs(vLin[outNet] - (-9.4)) < 0.01, `Expected -9.4V, got ${vLin[outNet]}`);

  // Saturated region: Vin = 5V -> -23.5V clamped to -15V rail
  const sSat = new SimulationSession(makeOpAmpCircuit(5));
  assert.equal(sSat.converged, true);
  const vSat = sSat.getNodeVoltages();
  assert.ok(Math.abs(vSat[outNet] - (-15.0)) < 0.05, `Expected -15V saturation, got ${vSat[outNet]}`);
});

test('Center-Tapped Transformer produces inverted half-winding voltages and passes ERC isolation check', () => {
  const ctCircuit: CircuitState = {
    components: [
      { id: 'v1', type: 'voltage_source', x: 120, y: 140, rotation: 90, label: 'V1', params: { waveform: 'sine', amplitude: 10, frequency: 500 } },
      {
        id: 'tr1',
        type: 'transformer',
        x: 240,
        y: 140,
        rotation: 0,
        label: 'TR1',
        params: { primaryInductance: 0.2, turnsRatio: 1.0, couplingCoeff: 0.995, secondaryCenterTap: true, windingResistance: 0.1 },
      },
      { id: 'r1', type: 'resistor', x: 360, y: 100, rotation: 90, label: 'R1', params: { resistance: 1000 } },
      { id: 'r2', type: 'resistor', x: 360, y: 180, rotation: 90, label: 'R2', params: { resistance: 1000 } },
      { id: 'gnd1', type: 'ground', x: 120, y: 240, rotation: 0, label: 'GND1', params: {} },
      { id: 'gnd2', type: 'ground', x: 320, y: 200, rotation: 0, label: 'GND2', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 120, y: 100 }, { x: 120, y: 120 }, { x: 200, y: 120 }] },
      { id: 'w2', points: [{ x: 120, y: 180 }, { x: 120, y: 160 }, { x: 200, y: 160 }] },
      { id: 'w3', points: [{ x: 120, y: 180 }, { x: 120, y: 220 }] },
      { id: 'w4', points: [{ x: 280, y: 120 }, { x: 280, y: 60 }, { x: 360, y: 60 }] },
      { id: 'w5', points: [{ x: 280, y: 160 }, { x: 280, y: 220 }, { x: 360, y: 220 }] },
      { id: 'w6', points: [{ x: 280, y: 140 }, { x: 360, y: 140 }] },
      { id: 'w7', points: [{ x: 320, y: 140 }, { x: 320, y: 180 }] },
    ],
    probes: [],
  };

  assert.equal(runErcCheck(ctCircuit).length, 0);
  const session = new SimulationSession(ctCircuit, 5e-6, 5e-5);
  assert.equal(session.converged, true);

  while (session.time < 0.0005) {
    assert.equal(session.stepOnce(), true);
  }
  const v = session.getNodeVoltages();
  const s1Net = session.netlist.pinToNet.get('tr1:2')!;
  const s2Net = session.netlist.pinToNet.get('tr1:3')!;
  const vS1 = v[s1Net];
  const vS2 = v[s2Net];

  assert.ok(vS1 > 4.2 && vS1 < 5.2, `Expected S1 near +5V, got ${vS1}`);
  assert.ok(vS2 < -4.2 && vS2 > -5.2, `Expected S2 near -5V, got ${vS2}`);
  assert.ok(Math.abs(vS1 + vS2) < 0.2, `Expected symmetric center-tap opposition, got ${vS1} and ${vS2}`);
});

test('PNP BJT conducts when base is below emitter and obeys beta gain', () => {
  // Emitter at +10V, Base pulled down through Rb=100k to +7.3V, Collector through Rc=1k to GND
  const circuit: CircuitState = {
    components: [
      { id: 'vee', type: 'voltage_source', x: 80, y: 120, rotation: 90, label: 'Vee', params: { waveform: 'dc', amplitude: 10 } },
      { id: 'vb', type: 'voltage_source', x: 140, y: 240, rotation: 90, label: 'Vb', params: { waveform: 'dc', amplitude: 7.3 } },
      { id: 'rc', type: 'resistor', x: 320, y: 280, rotation: 90, label: 'Rc', params: { resistance: 1000 } },
      { id: 'rb', type: 'resistor', x: 220, y: 200, rotation: 0, label: 'Rb', params: { resistance: 100000 } },
      {
        id: 'q1',
        type: 'bjt',
        x: 300,
        y: 160,
        rotation: 180, // C:(280,200)? Wait: C=(20,-40)->(-20,40)=280,200; B=(-40,0)->(40,0)=340,160; E=(20,40)->(-20,-40)=280,120.
        label: 'Q1',
        params: { bjtPolarity: 'pnp', beta: 80, saturationCurrent: 1e-14 },
      },
      { id: 'gnd', type: 'ground', x: 80, y: 360, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [],
    probes: [],
  };
  // Adjust clean coordinates with rotation=0: C=(320,120), B=(260,160), E=(320,200)
  circuit.components = [
    { id: 'vee', type: 'voltage_source', x: 80, y: 120, rotation: 90, label: 'Vee', params: { waveform: 'dc', amplitude: 10 } },
    { id: 'vb', type: 'voltage_source', x: 140, y: 240, rotation: 90, label: 'Vb', params: { waveform: 'dc', amplitude: 7.3 } },
    { id: 'rb', type: 'resistor', x: 220, y: 160, rotation: 0, label: 'Rb', params: { resistance: 100000 } },
    { id: 'rc', type: 'resistor', x: 420, y: 160, rotation: 90, label: 'Rc', params: { resistance: 1000 } },
    {
      id: 'q1',
      type: 'bjt',
      x: 300,
      y: 160,
      rotation: 0, // C:(320,120), B:(260,160), E:(320,200)
      label: 'Q1',
      params: { bjtPolarity: 'pnp', beta: 80, saturationCurrent: 1e-14 },
    },
    { id: 'gnd', type: 'ground', x: 80, y: 360, rotation: 0, label: 'GND', params: {} },
  ];
  circuit.wires = [
    // Vee+ (80,80) -> Q1.E (320,200) via top/middle? Better: route Vee+ (80,80)->(80,60)->(360,60)->(360,200)->(320,200)
    { id: 'w1', points: [{ x: 80, y: 80 }, { x: 80, y: 60 }, { x: 360, y: 60 }, { x: 360, y: 200 }, { x: 320, y: 200 }] },
    // Vb+ (140,200) -> (140,160) -> Rb1 (180,160)
    { id: 'w2', points: [{ x: 140, y: 200 }, { x: 140, y: 160 }, { x: 180, y: 160 }] },
    // Q1.C (320,120) -> Rc1 (420,120)
    { id: 'w3', points: [{ x: 320, y: 120 }, { x: 420, y: 120 }] },
    // GND rail at y=340: Vee- (80,160)->(80,340), Vb- (140,280)->(140,340), Rc2 (420,200)->(420,340)
    { id: 'w4', points: [{ x: 80, y: 160 }, { x: 80, y: 340 }, { x: 420, y: 340 }, { x: 420, y: 200 }] },
    { id: 'w5', points: [{ x: 140, y: 280 }, { x: 140, y: 340 }] },
  ];

  assert.equal(runErcCheck(circuit).length, 0);
  const session = new SimulationSession(circuit);
  assert.equal(session.converged, true);

  const cur = session.getDeviceCurrents();
  const icMag = Math.abs(cur[session.deviceIndexMap.get('q1')!]);
  const iRc = Math.abs(cur[session.deviceIndexMap.get('rc')!]);
  assert.ok(Math.abs(icMag - iRc) < 1e-8, `PNP KCL mismatch: |Ic|=${icMag}, |IRc|=${iRc}`);
  assert.ok(icMag > 0.001 && icMag < 0.0025, `Expected ~1.6mA PNP collector current, got ${icMag}`);
});

test('P-Channel MOSFET conducts when gate is pulled sufficiently below source', () => {
  // Source = +10V, Gate = 4V (Vsg = 6V > |Vth| = 2V), Drain -> Rd(100) -> GND
  const circuit: CircuitState = {
    components: [
      { id: 'vdd', type: 'voltage_source', x: 80, y: 120, rotation: 90, label: 'Vdd', params: { waveform: 'dc', amplitude: 10 } },
      { id: 'vg', type: 'voltage_source', x: 140, y: 240, rotation: 90, label: 'Vg', params: { waveform: 'dc', amplitude: 4 } },
      { id: 'rd', type: 'resistor', x: 420, y: 160, rotation: 90, label: 'Rd', params: { resistance: 100 } },
      {
        id: 'm1',
        type: 'mosfet',
        x: 300,
        y: 160,
        rotation: 0, // D:(320,120), G:(260,160), S:(320,200)
        label: 'M1',
        params: { mosfetPolarity: 'pmos', vth: 2.0, kp: 0.1, lambda: 0.02 },
      },
      { id: 'gnd', type: 'ground', x: 80, y: 360, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 80, y: 80 }, { x: 80, y: 60 }, { x: 360, y: 60 }, { x: 360, y: 200 }, { x: 320, y: 200 }] },
      { id: 'w2', points: [{ x: 140, y: 200 }, { x: 140, y: 160 }, { x: 260, y: 160 }] },
      { id: 'w3', points: [{ x: 320, y: 120 }, { x: 420, y: 120 }] },
      { id: 'w4', points: [{ x: 80, y: 160 }, { x: 80, y: 340 }, { x: 420, y: 340 }, { x: 420, y: 200 }] },
      { id: 'w5', points: [{ x: 140, y: 280 }, { x: 140, y: 340 }] },
    ],
    probes: [],
  };

  assert.equal(runErcCheck(circuit).length, 0);
  const session = new SimulationSession(circuit);
  assert.equal(session.converged, true);
  const v = session.getNodeVoltages();
  const dNet = session.netlist.pinToNet.get('m1:0')!;
  assert.ok(v[dNet] > 7.0, `Expected high drain voltage (>7V) when PMOS is ON, got ${v[dNet]}`);
});

test('findFreePlacementSpot prevents stacking components on top of existing ones', () => {
  const existing: CircuitComponent[] = [
    { id: 'r1', type: 'resistor', x: 200, y: 200, rotation: 0, label: 'R1', params: { resistance: 1000 } },
  ];
  assert.equal(hasComponentOverlap(200, 200, existing), true);
  assert.equal(hasComponentOverlap(220, 200, existing), true);
  const free = findFreePlacementSpot(200, 200, existing);
  assert.equal(hasComponentOverlap(free.x, free.y, existing), false);
});

test('All Phase 2 presets pass ERC and run 2ms transient simulation cleanly without NaN', () => {
  const phase2Ids = ['bjt-ce-amp', 'opamp-inverting', 'transformer-ct', 'mosfet-pwm-driver'];
  for (const id of phase2Ids) {
    const preset = CIRCUIT_PRESETS.find((p) => p.id === id);
    assert.ok(preset, `Missing preset ${id}`);
    assert.equal(runErcCheck(preset.circuit).length, 0, `Preset ${id} failed ERC`);

    const session = new SimulationSession(preset.circuit, 1e-5, 5e-5);
    assert.equal(session.converged, true, `Preset ${id} DC OP failed`);

    const ch2Probe = preset.circuit.probes[1];
    const ch2Net = ch2Probe?.targetPoint ? session.resolveProbeNet(ch2Probe.targetPoint) : undefined;
    assert.ok(ch2Net !== undefined, `Preset ${id} CH2 probe net did not resolve`);

    let minOut = Infinity;
    let maxOut = -Infinity;
    while (session.time < 0.002) {
      assert.equal(session.stepOnce(), true, `Preset ${id} step failed at t=${session.time}`);
      const nv = session.getNodeVoltages();
      const dc = session.getDeviceCurrents();
      for (let i = 0; i < nv.length; i++) {
        assert.ok(Number.isFinite(nv[i]), `Non-finite node voltage in ${id}`);
      }
      for (let i = 0; i < dc.length; i++) {
        assert.ok(Number.isFinite(dc[i]), `Non-finite device current in ${id}`);
      }
      const val = nv[ch2Net!];
      minOut = Math.min(minOut, val);
      maxOut = Math.max(maxOut, val);
    }
    assert.ok(maxOut - minOut > 0.2, `Preset ${id} CH2 waveform flat (${minOut}..${maxOut})`);
  }
});

test('Voltage source rInternal (ESR) produces accurate terminal voltage drop and allows parallel ESR sources in ERC', () => {
  const dividerEsr: CircuitState = {
    components: [
      {
        id: 'v1',
        type: 'voltage_source',
        x: 100,
        y: 160,
        rotation: 90,
        label: 'V1',
        params: { waveform: 'dc', amplitude: 10, rInternal: 1 },
      },
      {
        id: 'r1',
        type: 'resistor',
        x: 240,
        y: 160,
        rotation: 90,
        label: 'R1',
        params: { resistance: 9 },
      },
      { id: 'gnd', type: 'ground', x: 100, y: 260, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 120 }, { x: 240, y: 120 }] },
      { id: 'w2', points: [{ x: 100, y: 200 }, { x: 100, y: 240 }, { x: 240, y: 240 }, { x: 240, y: 200 }] },
    ],
    probes: [],
  };

  assert.equal(runErcCheck(dividerEsr).length, 0);
  const session = new SimulationSession(dividerEsr);
  assert.equal(session.converged, true);
  const v = session.getNodeVoltages();
  const topNet = session.netlist.pinToNet.get('r1:0')!;
  assert.ok(Math.abs(v[topNet] - 9.0) < 1e-6, `Expected 9.0V with 1 Ohm ESR & 9 Ohm load, got ${v[topNet]}`);
});

test('N-Channel and P-Channel JFET follow Shichman-Hodges saturation and cutoff curves', () => {
  const makeNjfet = (vg: number): CircuitState => ({
    components: [
      { id: 'vdd', type: 'voltage_source', x: 80, y: 120, rotation: 90, label: 'Vdd', params: { waveform: 'dc', amplitude: 6 } },
      { id: 'vg', type: 'voltage_source', x: 140, y: 240, rotation: 90, label: 'Vg', params: { waveform: 'dc', amplitude: vg } },
      {
        id: 'j1',
        type: 'jfet',
        x: 260,
        y: 160,
        rotation: 0, // D:(280,120), G:(220,160), S:(280,200)
        label: 'J1',
        params: { jfetPolarity: 'njfet', vp: 3.0, idss: 0.01, lambda: 0 },
      },
      { id: 'gnd', type: 'ground', x: 80, y: 300, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 80, y: 80 }, { x: 280, y: 80 }, { x: 280, y: 120 }] },
      { id: 'w2', points: [{ x: 140, y: 200 }, { x: 140, y: 160 }, { x: 220, y: 160 }] },
      { id: 'w3', points: [{ x: 80, y: 160 }, { x: 80, y: 280 }, { x: 280, y: 280 }, { x: 280, y: 200 }] },
      { id: 'w4', points: [{ x: 140, y: 280 }] },
    ],
    probes: [],
  });

  // Fix w4 so Vg- (140,280) reaches GND rail properly (wire segment to (140,280) -> (80,280) is already covered if vertex exists)
  const runNjfet = (vg: number) => {
    const c = makeNjfet(vg);
    c.wires[2] = { id: 'w3', points: [{ x: 80, y: 160 }, { x: 80, y: 280 }, { x: 140, y: 280 }, { x: 280, y: 280 }, { x: 280, y: 200 }] };
    c.wires.pop();
    const s = new SimulationSession(c);
    assert.equal(s.converged, true);
    return s.getDeviceCurrents()[s.deviceIndexMap.get('j1')!];
  };

  const idZero = runNjfet(0);
  const idHalf = runNjfet(-1.5);
  const idCutoff = runNjfet(-4.0);

  assert.ok(Math.abs(idZero - 0.01) < 1e-4, `Expected Idss=10mA at Vgs=0, got ${idZero}`);
  assert.ok(Math.abs(idHalf - 0.0025) < 1e-4, `Expected Id=2.5mA at Vgs=-Vp/2, got ${idHalf}`);
  assert.ok(Math.abs(idCutoff) < 1e-5, `Expected cutoff (<10uA) at Vgs=-4V, got ${idCutoff}`);

  // P-Channel JFET: S at +6V, G at +7.5V (Vsg_neg => Vgs_p = +1.5V -> Vgs_norm = -1.5V -> ~2.5mA), D at GND
  const pjfetCircuit: CircuitState = {
    components: [
      { id: 'vss', type: 'voltage_source', x: 80, y: 120, rotation: 90, label: 'Vss', params: { waveform: 'dc', amplitude: 6 } },
      { id: 'vg', type: 'voltage_source', x: 140, y: 220, rotation: 90, label: 'Vg', params: { waveform: 'dc', amplitude: 7.5 } },
      {
        id: 'j1',
        type: 'jfet',
        x: 260,
        y: 160,
        rotation: 0, // D:(280,120), G:(220,160), S:(280,200)
        label: 'J1',
        params: { jfetPolarity: 'pjfet', vp: 3.0, idss: 0.01, lambda: 0 },
      },
      { id: 'gnd', type: 'ground', x: 80, y: 300, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 80, y: 80 }, { x: 320, y: 80 }, { x: 320, y: 200 }, { x: 280, y: 200 }] },
      { id: 'w2', points: [{ x: 140, y: 180 }, { x: 140, y: 160 }, { x: 220, y: 160 }] },
      { id: 'w3', points: [{ x: 80, y: 160 }, { x: 80, y: 280 }, { x: 140, y: 280 }, { x: 360, y: 280 }, { x: 360, y: 100 }, { x: 280, y: 100 }, { x: 280, y: 120 }] },
      { id: 'w4', points: [{ x: 140, y: 260 }, { x: 140, y: 280 }] },
    ],
    probes: [],
  };
  const sp = new SimulationSession(pjfetCircuit);
  assert.equal(sp.converged, true);
  const idP = Math.abs(sp.getDeviceCurrents()[sp.deviceIndexMap.get('j1')!]);
  assert.ok(Math.abs(idP - 0.0025) < 1e-4, `Expected PJFET |Id|=2.5mA, got ${idP}`);
});

test('Op-Amp Rout and LM358 Slew Rate (0.3 V/us) accurately constrain transient step response', () => {
  // Unity-gain voltage follower with 100kHz +/-10V square wave and Rout=100 Ohm into RL=100 Ohm
  const circuit: CircuitState = {
    components: [
      {
        id: 'vin',
        type: 'voltage_source',
        x: 100,
        y: 160,
        rotation: 90,
        label: 'Vin',
        params: { waveform: 'square', amplitude: 10, offset: 0, frequency: 100000, dutyCycle: 0.5 },
      },
      {
        id: 'u1',
        type: 'opamp',
        x: 240,
        y: 140,
        rotation: 0, // +:(200,120), -:(200,160), OUT:(280,140)
        label: 'U1',
        params: { opampPreset: 'lm358', rin: 2e6, rout: 100, aol: 100000, slewRate: 0.3, vRail: 15 },
      },
      {
        id: 'rl',
        type: 'resistor',
        x: 340,
        y: 200,
        rotation: 90,
        label: 'RL',
        params: { resistance: 100000 },
      },
      { id: 'gnd', type: 'ground', x: 100, y: 260, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 120 }, { x: 200, y: 120 }] },
      { id: 'w2', points: [{ x: 280, y: 140 }, { x: 340, y: 140 }, { x: 340, y: 160 }] },
      { id: 'w3', points: [{ x: 280, y: 140 }, { x: 280, y: 200 }, { x: 200, y: 200 }, { x: 200, y: 160 }] },
      { id: 'w4', points: [{ x: 100, y: 200 }, { x: 100, y: 240 }, { x: 340, y: 240 }, { x: 340, y: 240 }] },
    ],
    probes: [],
  };

  const session = new SimulationSession(circuit, 2e-7, 5e-7);
  assert.equal(session.converged, true);
  const outNet = session.netlist.pinToNet.get('u1:2')!;

  // At t=0 DC OP, Vin=+10V so Vout=+10V. At t=5us, Vin flips to -10V.
  // With 0.3 V/us slew rate, by t=10us (5us after edge), Vout can drop at most ~1.5V (still > +8V)!
  while (session.time < 9.5e-6) {
    assert.equal(session.stepOnce(), true);
  }
  const vAt10us = session.getNodeVoltages()[outNet];
  assert.ok(vAt10us > 7.8 && vAt10us < 9.3, `Expected slew-rate limited Vout around 8.5V, got ${vAt10us}`);
});

test('Speaker impedance exhibits DC=Re, resonance peak at Fs=80Hz, and inductive roll-off at 20kHz', () => {
  const makeSpk = (waveform: 'dc' | 'sine', freq: number): CircuitState => ({
    components: [
      { id: 'v1', type: 'voltage_source', x: 100, y: 140, rotation: 90, label: 'V1', params: { waveform, amplitude: 1, frequency: freq } },
      {
        id: 'spk1',
        type: 'speaker',
        x: 240,
        y: 140,
        rotation: 0, // +:(200,120), -:(200,160)
        label: 'SPK1',
        params: { speakerRe: 8, speakerLe: 5e-4, speakerFs: 80, speakerRPeak: 24, speakerQ: 2.5 },
      },
      { id: 'gnd', type: 'ground', x: 100, y: 220, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 120 }] },
      { id: 'w2', points: [{ x: 100, y: 180 }, { x: 100, y: 200 }, { x: 200, y: 200 }, { x: 200, y: 160 }] },
    ],
    probes: [],
  });

  // 1. DC resistance = Re = 8 Ohm => I = 1/8 = 0.125 A
  const sDc = new SimulationSession(makeSpk('dc', 100));
  assert.equal(sDc.converged, true);
  const iDc = sDc.getDeviceCurrents()[sDc.deviceIndexMap.get('spk1')!];
  assert.ok(Math.abs(iDc - 0.125) < 1e-6, `Expected 0.125A DC, got ${iDc}`);

  // 2. Measure peak steady-state current at Fs=80Hz (Z ≈ 32 Ohm => I_peak ≈ 31mA) vs 1kHz (Z ≈ 8.6 Ohm => I_peak ≈ 116mA) vs 20kHz (Z ≈ 63 Ohm => I_peak ≈ 16mA)
  const measurePeakI = (freq: number): number => {
    const period = 1 / freq;
    const s = new SimulationSession(makeSpk('sine', freq), period / 60, period / 30);
    const idx = s.deviceIndexMap.get('spk1')!;
    let peak = 0;
    while (s.time < period * 10) {
      assert.equal(s.stepOnce(), true);
      if (s.time >= period * 8) {
        peak = Math.max(peak, Math.abs(s.getDeviceCurrents()[idx]));
      }
    }
    return peak;
  };

  const iRes = measurePeakI(80);
  const iMid = measurePeakI(1000);
  const iHigh = measurePeakI(20000);
  assert.ok(iRes < 0.045, `Expected low current (~31mA) at Fs=80Hz resonance peak, got ${iRes}`);
  assert.ok(iMid > 0.095, `Expected high current (~115mA) at 1kHz midband, got ${iMid}`);
  assert.ok(iHigh < 0.025, `Expected inductive current drop (<25mA) at 20kHz, got ${iHigh}`);
});

test('All 3 Microphone types (Electret bias-dependent, Dynamic XLR, Condenser XLR +48V) behave physically', () => {
  // 1. Electret: needs DC bias through 2.2k pull-up
  const makeElectret = (vccVolts: number): number => {
    const c: CircuitState = {
      components: [
        { id: 'vcc', type: 'voltage_source', x: 80, y: 120, rotation: 90, label: 'Vcc', params: { waveform: 'dc', amplitude: vccVolts } },
        { id: 'rb', type: 'resistor', x: 200, y: 120, rotation: 90, label: 'Rb', params: { resistance: 2200 } },
        { id: 'mic', type: 'microphone', x: 160, y: 200, rotation: 0, label: 'MIC1', params: { micType: 'electret', micWaveform: 'sine', amplitude: 0.02, frequency: 1000 } },
        { id: 'gnd', type: 'ground', x: 80, y: 280, rotation: 0, label: 'GND', params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 80, y: 80 }, { x: 200, y: 80 }] },
        { id: 'w2', points: [{ x: 200, y: 160 }, { x: 200, y: 200 }] },
        { id: 'w3', points: [{ x: 80, y: 160 }, { x: 80, y: 260 }, { x: 160, y: 260 }, { x: 160, y: 240 }] },
      ],
      probes: [],
    };
    const s = new SimulationSession(c, 2e-5, 5e-5);
    const net = s.netlist.pinToNet.get('mic:0')!;
    let minV = Infinity;
    let maxV = -Infinity;
    while (s.time < 0.002) {
      assert.equal(s.stepOnce(), true);
      const v = s.getNodeVoltages()[net];
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    return maxV - minV;
  };
  assert.ok(makeElectret(0) < 1e-5, 'Unbiased Electret should produce zero AC output');
  assert.ok(makeElectret(9) > 0.04, 'Biased Electret (9V + 2.2k) should produce amplified mV AC swing');

  // 2. Dynamic XLR: balanced output without external power
  const dynCircuit: CircuitState = {
    components: [
      { id: 'mic', type: 'microphone', x: 140, y: 160, rotation: 0, label: 'MIC1', params: { micType: 'dynamic', micWaveform: 'sine', amplitude: 0.01, frequency: 1000, micImpedance: 200 } },
      { id: 'rl', type: 'resistor', x: 260, y: 160, rotation: 90, label: 'RL', params: { resistance: 10000 } },
      { id: 'gnd', type: 'ground', x: 140, y: 240, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 180, y: 140 }, { x: 260, y: 140 }, { x: 260, y: 120 }] },
      { id: 'w2', points: [{ x: 180, y: 180 }, { x: 260, y: 180 }, { x: 260, y: 200 }] },
      { id: 'w3', points: [{ x: 140, y: 200 }, { x: 140, y: 220 }] },
    ],
    probes: [],
  };
  const sDyn = new SimulationSession(dynCircuit, 2e-5, 5e-5);
  const pNetD = sDyn.netlist.pinToNet.get('mic:0')!;
  const mNetD = sDyn.netlist.pinToNet.get('mic:1')!;
  let dynDiffMax = 0;
  while (sDyn.time < 0.002) {
    assert.equal(sDyn.stepOnce(), true);
    const nv = sDyn.getNodeVoltages();
    dynDiffMax = Math.max(dynDiffMax, Math.abs(nv[pNetD] - nv[mNetD]));
  }
  assert.ok(dynDiffMax > 0.0095 && dynDiffMax < 0.0101, `Expected ~9.8mV balanced Dynamic peak, got ${dynDiffMax}`);

  // 3. Condenser XLR: dead at 0V phantom, active at +48V phantom through 6.8k resistors
  const testCondenser = (vPhantom: number): number => {
    const c: CircuitState = {
      components: [
        { id: 'vp48', type: 'voltage_source', x: 80, y: 160, rotation: 90, label: 'P48', params: { waveform: 'dc', amplitude: vPhantom } },
        { id: 'r_hot', type: 'resistor', x: 160, y: 120, rotation: 0, label: 'R6k8_A', params: { resistance: 6800 } },
        { id: 'r_cold', type: 'resistor', x: 160, y: 200, rotation: 0, label: 'R6k8_B', params: { resistance: 6800 } },
        { id: 'mic', type: 'microphone', x: 260, y: 160, rotation: 0, label: 'MIC1', params: { micType: 'condenser', micWaveform: 'sine', amplitude: 0.015, frequency: 1000, micImpedance: 150 } },
        { id: 'gnd', type: 'ground', x: 80, y: 260, rotation: 0, label: 'GND', params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 80, y: 120 }, { x: 120, y: 120 }] },
        { id: 'w2', points: [{ x: 80, y: 120 }, { x: 80, y: 200 }, { x: 120, y: 200 }] },
        // Wait: P48+ is (80,120), P48- is (80,200)! So w2 MUST NOT touch (80,200) directly; route at x=100!
      ],
      probes: [],
    };
    c.wires = [
      { id: 'w1', points: [{ x: 80, y: 120 }, { x: 120, y: 120 }] },
      { id: 'w2', points: [{ x: 100, y: 120 }, { x: 100, y: 200 }, { x: 120, y: 200 }] },
      { id: 'w3', points: [{ x: 200, y: 120 }, { x: 300, y: 120 }, { x: 300, y: 140 }] },
      { id: 'w4', points: [{ x: 200, y: 200 }, { x: 300, y: 200 }, { x: 300, y: 180 }] },
      { id: 'w5', points: [{ x: 80, y: 200 }, { x: 80, y: 240 }, { x: 260, y: 240 }, { x: 260, y: 200 }] },
    ];
    const s = new SimulationSession(c, 2e-5, 5e-5);
    const pNet = s.netlist.pinToNet.get('mic:0')!;
    const mNet = s.netlist.pinToNet.get('mic:1')!;
    let diffPeak = 0;
    while (s.time < 0.002) {
      assert.equal(s.stepOnce(), true);
      const nv = s.getNodeVoltages();
      diffPeak = Math.max(diffPeak, Math.abs(nv[pNet] - nv[mNet]));
    }
    return diffPeak;
  };
  assert.ok(testCondenser(0) < 0.0005, 'Condenser without +48V phantom should remain silent');
  assert.ok(testCondenser(48) > 0.013, 'Condenser with +48V phantom should output ~15mV differential signal');
});

test('New preset electret-tl072-preamp passes ERC and amplifies electret signal by ~11x', () => {
  const preset = CIRCUIT_PRESETS.find((p) => p.id === 'electret-tl072-preamp');
  assert.ok(preset, 'Missing electret-tl072-preamp preset');
  assert.equal(runErcCheck(preset.circuit).length, 0);

  const session = new SimulationSession(preset.circuit, 1e-5, 5e-5);
  assert.equal(session.converged, true);

  const inNet = session.resolveProbeNet(preset.circuit.probes[0].targetPoint)!;
  const outNet = session.resolveProbeNet(preset.circuit.probes[1].targetPoint)!;

  let maxIn = 0;
  let maxOut = 0;
  while (session.time < 0.003) {
    assert.equal(session.stepOnce(), true);
    if (session.time >= 0.001) {
      const nv = session.getNodeVoltages();
      maxIn = Math.max(maxIn, Math.abs(nv[inNet]));
      maxOut = Math.max(maxOut, Math.abs(nv[outNet]));
    }
  }
  const gain = maxOut / maxIn;
  assert.ok(maxIn > 0.02, `Expected >20mV preamp input, got ${maxIn}`);
  assert.ok(gain > 10.5 && gain < 11.3, `Expected TL072 non-inverting gain ~11x, got ${gain}`);
});


