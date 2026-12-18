import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationSession } from './solver';
import { runErcCheck } from './erc';
import { CIRCUIT_PRESETS } from './presets';
import { DIODE_MODELS } from './componentCatalog';
import { CircuitState } from '../types/circuit';

function makeDiodeCircuit(params: CircuitState['components'][number]['params'], vsAmp = 5, freq = 1000, waveform: 'dc' | 'square' = 'dc'): CircuitState {
  return {
    components: [
      {
        id: 'v1',
        type: 'voltage_source',
        x: 100,
        y: 160,
        rotation: 90,
        label: 'V1',
        params: { waveform, amplitude: vsAmp, offset: 0, frequency: freq, rInternal: 0.01 },
      },
      {
        id: 'd1',
        type: 'diode',
        x: 200,
        y: 120,
        rotation: 0,
        label: 'D1',
        params,
      },
      {
        id: 'r1',
        type: 'resistor',
        x: 280,
        y: 160,
        rotation: 90,
        label: 'R1',
        params: { resistance: 100 },
      },
      { id: 'gnd', type: 'ground', x: 100, y: 240, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 120 }, { x: 160, y: 120 }] },
      { id: 'w2', points: [{ x: 240, y: 120 }, { x: 280, y: 120 }] },
      { id: 'w3', points: [{ x: 100, y: 200 }, { x: 100, y: 220 }, { x: 280, y: 220 }, { x: 280, y: 200 }] },
    ],
    probes: [],
  };
}

test('Diode models exhibit distinct physical Vf: Schottky 1N5819 < Signal 1N4148 < Rectifier 1N4007', () => {
  const vfOf = (id: '1N5819' | '1N4148' | '1N4007') => {
    const spec = DIODE_MODELS[id];
    const c = makeDiodeCircuit({
      diodeModel: id,
      saturationCurrent: spec.Is,
      idealityFactor: spec.n,
      diodeRs: spec.rs,
      trr: spec.trr,
      zenerVoltage: 0,
    });
    assert.equal(runErcCheck(c).length, 0);
    const s = new SimulationSession(c);
    assert.equal(s.converged, true);
    const v = s.getNodeVoltages();
    const nA = s.netlist.pinToNet.get('d1:0')!;
    const nK = s.netlist.pinToNet.get('d1:1')!;
    return v[nA] - v[nK];
  };

  const vfSchottky = vfOf('1N5819');
  const vfSignal = vfOf('1N4148');
  const vfRect = vfOf('1N4007');

  assert.ok(vfSchottky > 0.18 && vfSchottky < 0.42, `Expected 1N5819 Vf ~0.25-0.38V, got ${vfSchottky}`);
  assert.ok(vfSignal > 0.6 && vfSignal < 0.85, `Expected 1N4148 Vf ~0.65-0.8V, got ${vfSignal}`);
  assert.ok(vfSchottky < vfSignal, `Expected Schottky Vf (${vfSchottky}) < 1N4148 Vf (${vfSignal})`);
  assert.ok(vfRect > 0.55 && vfRect < 0.9, `Expected 1N4007 Vf in valid silicon range, got ${vfRect}`);
});

test('Diode reverse recovery trr causes larger recovered charge Qrr on 1N4007 than UF4007 and near-zero on Schottky', () => {
  const measureRecoveredCharge = (id: '1N4007' | 'UF4007' | '1N5819') => {
    const spec = DIODE_MODELS[id];
    const c = makeDiodeCircuit(
      {
        diodeModel: id,
        saturationCurrent: spec.Is,
        idealityFactor: spec.n,
        diodeRs: spec.rs,
        trr: spec.trr,
        zenerVoltage: 0,
      },
      5,
      100_000, // 100 kHz square wave (period 10 us, falling edge at 5 us)
      'square'
    );
    const s = new SimulationSession(c, 1e-8, 5e-8);
    assert.equal(s.converged, true);
    const dIdx = s.deviceIndexMap.get('d1')!;
    let qRecovered = 0;
    let prevT = s.time;
    while (s.time < 9e-6) {
      assert.equal(s.stepOnce(), true);
      const dt = s.time - prevT;
      prevT = s.time;
      if (s.time > 5e-6) {
        const cur = s.getDeviceCurrents()[dIdx];
        if (cur < 0) qRecovered += -cur * dt;
      }
    }
    return qRecovered;
  };

  const q1N4007 = measureRecoveredCharge('1N4007');
  const qUF4007 = measureRecoveredCharge('UF4007');
  const q1N5819 = measureRecoveredCharge('1N5819');

  assert.ok(q1N4007 > 20e-9, `Expected substantial Qrr (>20nC) for 1N4007, got ${q1N4007}`);
  assert.ok(q1N4007 > qUF4007 * 5, `Expected 1N4007 Qrr (${q1N4007}) >> UF4007 Qrr (${qUF4007})`);
  assert.ok(q1N5819 < 1e-10, `Expected near-zero Qrr for Schottky 1N5819, got ${q1N5819}`);
});

test('Zener diode regulates reverse breakdown voltage accurately (3.3V, 5.1V, 12V)', () => {
  for (const vz of [3.3, 5.1, 12]) {
    const c: CircuitState = {
      components: [
        { id: 'v1', type: 'voltage_source', x: 100, y: 160, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 18 } },
        { id: 'r1', type: 'resistor', x: 180, y: 120, rotation: 0, label: 'R1', params: { resistance: 470 } },
        {
          id: 'dz1',
          type: 'diode',
          x: 260,
          y: 160,
          rotation: 270, // A=(260,200) GND, K=(260,120) Output
          label: 'DZ1',
          params: {
            diodeModel: 'zener',
            saturationCurrent: 1e-12,
            idealityFactor: 1.5,
            diodeRs: 5,
            trr: 1e-8,
            zenerVoltage: vz,
          },
        },
        { id: 'gnd', type: 'ground', x: 100, y: 240, rotation: 0, label: 'GND', params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 120 }, { x: 140, y: 120 }] },
        { id: 'w2', points: [{ x: 220, y: 120 }, { x: 260, y: 120 }] },
        { id: 'w3', points: [{ x: 100, y: 200 }, { x: 100, y: 220 }, { x: 260, y: 220 }, { x: 260, y: 200 }] },
      ],
      probes: [],
    };
    assert.equal(runErcCheck(c).length, 0);
    const s = new SimulationSession(c);
    assert.equal(s.converged, true);
    const nK = s.netlist.pinToNet.get('dz1:1')!;
    const vOut = s.getNodeVoltages()[nK];
    assert.ok(Math.abs(vOut - vz) < 0.25, `Expected Zener clamp near ${vz}V, got ${vOut}`);
  }
});

test('4-pin Bridge Rectifier (MB6S vs Schottky) performs full-wave rectification with higher output for Schottky', () => {
  const peakRectified = (bridgeModel: 'MB6S' | 'schottky_bridge') => {
    const c: CircuitState = {
      components: [
        { id: 'v1', type: 'voltage_source', x: 100, y: 160, rotation: 90, label: 'V1', params: { waveform: 'sine', amplitude: 10, frequency: 500 } },
        { id: 'br1', type: 'bridge_rectifier', x: 220, y: 160, rotation: 0, label: 'BR1', params: { bridgeModel } },
        { id: 'rl', type: 'resistor', x: 320, y: 160, rotation: 90, label: 'RL', params: { resistance: 1000 } },
        { id: 'gnd', type: 'ground', x: 260, y: 240, rotation: 0, label: 'GND', params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 120 }, { x: 140, y: 120 }, { x: 140, y: 140 }, { x: 180, y: 140 }] },
        { id: 'w2', points: [{ x: 100, y: 200 }, { x: 140, y: 200 }, { x: 140, y: 180 }, { x: 180, y: 180 }] },
        { id: 'w3', points: [{ x: 260, y: 140 }, { x: 320, y: 140 }, { x: 320, y: 120 }] },
        { id: 'w4', points: [{ x: 260, y: 180 }, { x: 260, y: 220 }, { x: 320, y: 220 }, { x: 320, y: 200 }] },
      ],
      probes: [],
    };
    assert.equal(runErcCheck(c).length, 0);
    const s = new SimulationSession(c, 1e-5, 4e-5);
    assert.equal(s.converged, true);
    const nPlus = s.netlist.pinToNet.get('br1:2')!;
    let maxV = 0;
    let minV = Infinity;
    while (s.time < 0.0022) {
      assert.equal(s.stepOnce(), true);
      const vPlus = s.getNodeVoltages()[nPlus];
      if (vPlus > maxV) maxV = vPlus;
      if (vPlus < minV) minV = vPlus;
    }
    assert.ok(minV >= -0.05, `Bridge output must stay non-negative, got min=${minV}`);
    return maxV;
  };

  const peakMb6s = peakRectified('MB6S');
  const peakSchottky = peakRectified('schottky_bridge');
  assert.ok(peakMb6s > 8.1 && peakMb6s < 8.9, `Expected MB6S peak ~8.5V (10 - 2*0.75V), got ${peakMb6s}`);
  assert.ok(peakSchottky > 9.1 && peakSchottky < 9.7, `Expected Schottky bridge peak ~9.4V, got ${peakSchottky}`);
  assert.ok(peakSchottky > peakMb6s + 0.4, `Schottky bridge (${peakSchottky}) should beat standard bridge (${peakMb6s})`);
});

test('3-pin Dual Schottky Diode (MBR20100CT Common-Cathode ORing and BAT54A Common-Anode)', () => {
  // ORing 5V and 12V via Common-Cathode MBR20100CT -> COM should follow highest rail (~11.6V)
  const ccCircuit: CircuitState = {
    components: [
      { id: 'v1', type: 'voltage_source', x: 80, y: 120, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 5 } },
      { id: 'v2', type: 'voltage_source', x: 140, y: 200, rotation: 90, label: 'V2', params: { waveform: 'dc', amplitude: 12 } },
      { id: 'd1', type: 'dual_diode', x: 240, y: 140, rotation: 0, label: 'D1', params: { dualDiodeModel: 'MBR20100CT', dualDiodeConfig: 'common_cathode' } },
      { id: 'rl', type: 'resistor', x: 340, y: 180, rotation: 90, label: 'RL', params: { resistance: 100 } },
      { id: 'gnd', type: 'ground', x: 80, y: 280, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 80, y: 80 }, { x: 180, y: 80 }, { x: 180, y: 120 }, { x: 200, y: 120 }] },
      { id: 'w2', points: [{ x: 140, y: 160 }, { x: 200, y: 160 }] },
      { id: 'w3', points: [{ x: 280, y: 140 }, { x: 340, y: 140 }] },
      { id: 'w4', points: [{ x: 80, y: 160 }, { x: 80, y: 260 }, { x: 340, y: 260 }, { x: 340, y: 220 }] },
      { id: 'w5', points: [{ x: 140, y: 240 }, { x: 140, y: 260 }] },
    ],
    probes: [],
  };
  assert.equal(runErcCheck(ccCircuit).length, 0);
  const sCC = new SimulationSession(ccCircuit);
  assert.equal(sCC.converged, true);
  const vComCC = sCC.getNodeVoltages()[sCC.netlist.pinToNet.get('d1:1')!];
  assert.ok(vComCC > 11.4 && vComCC < 11.85, `Expected Common-Cathode ORing ~11.6V, got ${vComCC}`);

  // Common-Anode BAT54A: COM pulled up to 10V through 1k, Pin1=2V, Pin2=8V -> COM clamps near 2V + Vf (~2.35V)
  const caCircuit: CircuitState = {
    components: [
      { id: 'v1', type: 'voltage_source', x: 80, y: 120, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 2 } },
      { id: 'v2', type: 'voltage_source', x: 140, y: 200, rotation: 90, label: 'V2', params: { waveform: 'dc', amplitude: 8 } },
      { id: 'vcc', type: 'voltage_source', x: 400, y: 140, rotation: 90, label: 'Vcc', params: { waveform: 'dc', amplitude: 10 } },
      { id: 'r1', type: 'resistor', x: 340, y: 100, rotation: 0, label: 'R1', params: { resistance: 1000 } },
      { id: 'd1', type: 'dual_diode', x: 240, y: 140, rotation: 0, label: 'D1', params: { dualDiodeModel: 'BAT54A', dualDiodeConfig: 'common_anode' } },
      { id: 'gnd', type: 'ground', x: 80, y: 280, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 80, y: 80 }, { x: 180, y: 80 }, { x: 180, y: 120 }, { x: 200, y: 120 }] },
      { id: 'w2', points: [{ x: 140, y: 160 }, { x: 200, y: 160 }] },
      { id: 'w3', points: [{ x: 280, y: 140 }, { x: 280, y: 100 }, { x: 300, y: 100 }] },
      { id: 'w4', points: [{ x: 380, y: 100 }, { x: 400, y: 100 }] },
      { id: 'w5', points: [{ x: 80, y: 160 }, { x: 80, y: 260 }, { x: 400, y: 260 }, { x: 400, y: 180 }] },
      { id: 'w6', points: [{ x: 140, y: 240 }, { x: 140, y: 260 }] },
    ],
    probes: [],
  };
  assert.equal(runErcCheck(caCircuit).length, 0);
  const sCA = new SimulationSession(caCircuit);
  assert.equal(sCA.converged, true);
  const vComCA = sCA.getNodeVoltages()[sCA.netlist.pinToNet.get('d1:1')!];
  assert.ok(vComCA > 2.15 && vComCA < 2.6, `Expected Common-Anode clamp ~2.35V, got ${vComCA}`);
});

test('Specialized resistors (NTC, PTC, LDR, Shunt) compute accurate physical resistances', () => {
  const makeR = (params: CircuitState['components'][number]['params']): CircuitState => ({
    components: [
      { id: 'v1', type: 'voltage_source', x: 100, y: 160, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 5 } },
      { id: 'r1', type: 'resistor', x: 200, y: 160, rotation: 90, label: 'R1', params },
      { id: 'gnd', type: 'ground', x: 100, y: 240, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 120 }, { x: 200, y: 120 }] },
      { id: 'w2', points: [{ x: 100, y: 200 }, { x: 100, y: 220 }, { x: 200, y: 220 }, { x: 200, y: 200 }] },
    ],
    probes: [],
  });

  // NTC: 10k @ 25C drops sharply @ 85C
  const sNtcCold = new SimulationSession(makeR({ resistorType: 'ntc', r25: 10000, thermistorBeta: 3950, temperatureC: 25 }));
  const sNtcHot = new SimulationSession(makeR({ resistorType: 'ntc', r25: 10000, thermistorBeta: 3950, temperatureC: 85 }));
  const iNtcCold = Math.abs(sNtcCold.getDeviceCurrents()[sNtcCold.deviceIndexMap.get('r1')!]);
  const iNtcHot = Math.abs(sNtcHot.getDeviceCurrents()[sNtcHot.deviceIndexMap.get('r1')!]);
  assert.ok(Math.abs(iNtcCold - 5 / 10000) < 1e-6);
  assert.ok(iNtcHot > iNtcCold * 7, `NTC current should rise steeply with temperature (${iNtcCold} -> ${iNtcHot})`);

  // PTC: 1k @ 25C rises @ 85C
  const sPtcCold = new SimulationSession(makeR({ resistorType: 'ptc', r25: 1000, thermistorBeta: 2500, temperatureC: 25 }));
  const sPtcHot = new SimulationSession(makeR({ resistorType: 'ptc', r25: 1000, thermistorBeta: 2500, temperatureC: 85 }));
  const iPtcCold = Math.abs(sPtcCold.getDeviceCurrents()[sPtcCold.deviceIndexMap.get('r1')!]);
  const iPtcHot = Math.abs(sPtcHot.getDeviceCurrents()[sPtcHot.deviceIndexMap.get('r1')!]);
  assert.ok(iPtcHot < iPtcCold * 0.35, `PTC current should drop with temperature (${iPtcCold} -> ${iPtcHot})`);

  // LDR: 0% dark (1M) vs 100% bright (100 ohm)
  const sDark = new SimulationSession(makeR({ resistorType: 'ldr', lightLevel: 0 }));
  const sBright = new SimulationSession(makeR({ resistorType: 'ldr', lightLevel: 100 }));
  const iDark = Math.abs(sDark.getDeviceCurrents()[sDark.deviceIndexMap.get('r1')!]);
  const iBright = Math.abs(sBright.getDeviceCurrents()[sBright.deviceIndexMap.get('r1')!]);
  assert.ok(Math.abs(iDark - 5 / 1e6) < 1e-7);
  assert.ok(Math.abs(iBright - 5 / 100) < 5e-3);
});

test('3-pin Potentiometer accurately divides voltage with Linear (B) and Audio Log (A) tapers', () => {
  const makePot = (potTaper: 'linear' | 'log', wiperPos: number): CircuitState => ({
    components: [
      { id: 'v1', type: 'voltage_source', x: 100, y: 160, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 10 } },
      {
        id: 'pot1',
        type: 'potentiometer',
        x: 220,
        y: 160,
        rotation: 90, // 1=(220,120), W=(260,160), 2=(220,200)
        label: 'POT1',
        params: { resistance: 10000, potTaper, wiperPos },
      },
      { id: 'gnd', type: 'ground', x: 100, y: 240, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 120 }, { x: 220, y: 120 }] },
      { id: 'w2', points: [{ x: 100, y: 200 }, { x: 100, y: 220 }, { x: 220, y: 220 }, { x: 220, y: 200 }] },
    ],
    probes: [],
  });

  // Note: Wiper pin (index 1) has floating-pin ERC warning if left open, or connect high-Z load (10M)
  const addLoad = (c: CircuitState): CircuitState => ({
    ...c,
    components: [
      ...c.components,
      { id: 'rl', type: 'resistor', x: 300, y: 180, rotation: 90, label: 'RL', params: { resistance: 1e8 } },
    ],
    wires: [
      ...c.wires,
      { id: 'w3', points: [{ x: 260, y: 160 }, { x: 300, y: 160 }, { x: 300, y: 140 }] },
      { id: 'w4', points: [{ x: 220, y: 220 }, { x: 300, y: 220 }] },
    ],
  });

  const cLin = addLoad(makePot('linear', 50));
  assert.equal(runErcCheck(cLin).length, 0);
  const sLin = new SimulationSession(cLin);
  const vLin = sLin.getNodeVoltages()[sLin.netlist.pinToNet.get('pot1:1')!];
  assert.ok(Math.abs(vLin - 5.0) < 0.01, `Linear pot at 50% should give 5.0V, got ${vLin}`);

  const cLog = addLoad(makePot('log', 50));
  const sLog = new SimulationSession(cLog);
  const vLog = sLog.getNodeVoltages()[sLog.netlist.pinToNet.get('pot1:1')!];
  assert.ok(vLog > 0.8 && vLog < 1.3, `Audio Log pot at 50% should give ~1.0V (~-20dB), got ${vLog}`);

  // Live slider move from 50% to 80%
  const updated = addLoad(makePot('linear', 80));
  sLin.updateLiveState(updated);
  assert.equal(sLin.stepOnce(), true);
  const vLin80 = sLin.getNodeVoltages()[sLin.netlist.pinToNet.get('pot1:1')!];
  assert.ok(Math.abs(vLin80 - 8.0) < 0.05, `Expected 8.0V after live wiper move, got ${vLin80}`);
});

test('Capacitor ESR introduces immediate resistive voltage divider on step and Electrolytic vs Ceramic differs', () => {
  const stepCapVoltage = (capType: 'electrolytic' | 'ceramic', esr: number) => {
    const c: CircuitState = {
      components: [
        { id: 'v1', type: 'voltage_source', x: 100, y: 160, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 10, rInternal: 0 } },
        { id: 'r1', type: 'resistor', x: 180, y: 120, rotation: 0, label: 'R1', params: { resistance: 9 } },
        { id: 'c1', type: 'capacitor', x: 260, y: 160, rotation: 90, label: 'C1', params: { capType, capacitance: 100e-6, esr } },
        { id: 'gnd', type: 'ground', x: 100, y: 240, rotation: 0, label: 'GND', params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 120 }, { x: 140, y: 120 }] },
        { id: 'w2', points: [{ x: 220, y: 120 }, { x: 260, y: 120 }] },
        { id: 'w3', points: [{ x: 100, y: 200 }, { x: 100, y: 220 }, { x: 260, y: 220 }, { x: 260, y: 200 }] },
      ],
      probes: [],
    };
    const s = new SimulationSession(c, 1e-6, 5e-6);
    // Zero initial cap state -> take 1 tiny step: Vc_node ≈ 10 * ESR / (9 + ESR) + tiny dQ/C
    // Actually DC op point charges C to 10V since source is DC! Use pulse from 0->10V at t=0 or square wave!
    assert.ok(s.converged);
    return s;
  };

  // Use pulse/square wave starting at 0V at DC (Wait: square wave at t=0 is +amp, so use phase=180 to start at -5V + 5V offset = 0V!)
  const stepJumpAtHalfPeriod = (capType: 'electrolytic' | 'ceramic', esr: number) => {
    const c: CircuitState = {
      components: [
        {
          id: 'v1',
          type: 'voltage_source',
          x: 100,
          y: 160,
          rotation: 90,
          label: 'V1',
          params: { waveform: 'square', amplitude: 5, offset: 5, frequency: 1000, phase: 180, rInternal: 0 },
        },
        { id: 'r1', type: 'resistor', x: 180, y: 120, rotation: 0, label: 'R1', params: { resistance: 9 } },
        { id: 'c1', type: 'capacitor', x: 260, y: 160, rotation: 90, label: 'C1', params: { capType, capacitance: 100e-6, esr } },
        { id: 'gnd', type: 'ground', x: 100, y: 240, rotation: 0, label: 'GND', params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 120 }, { x: 140, y: 120 }] },
        { id: 'w2', points: [{ x: 220, y: 120 }, { x: 260, y: 120 }] },
        { id: 'w3', points: [{ x: 100, y: 200 }, { x: 100, y: 220 }, { x: 260, y: 220 }, { x: 260, y: 200 }] },
      ],
      probes: [],
    };
    const s = new SimulationSession(c, 1e-6, 1e-5);
    const nC = s.netlist.pinToNet.get('c1:0')!;
    // Advance just past the 0 -> 10V rising edge at t = 0.5 ms
    let vBefore = 0;
    let vAfter = 0;
    while (s.time < 5.05e-4) {
      if (s.time < 4.99e-4) vBefore = s.getNodeVoltages()[nC];
      assert.equal(s.stepOnce(), true);
      if (s.time >= 5.001e-4 && vAfter === 0) {
        vAfter = s.getNodeVoltages()[nC];
      }
    }
    return vAfter - vBefore;
  };

  void stepCapVoltage;
  const jumpElec = stepJumpAtHalfPeriod('electrolytic', 1.0); // Expected instant jump ~ 10 * 1 / (9 + 1) = 1.0V
  const jumpCeramic = stepJumpAtHalfPeriod('ceramic', 0.01); // Expected ~ 10 * 0.01 / 9.01 = 0.011V

  assert.ok(Math.abs(jumpElec - 1.0) < 0.08, `Expected ~1.0V ESR step jump, got ${jumpElec}`);
  assert.ok(jumpCeramic < 0.05, `Expected tiny <50mV step jump for MLCC ceramic, got ${jumpCeramic}`);
});

test('Inductor DCR drops DC voltage and Power Choke Isat saturates inductance at high current', () => {
  // 1. DCR DC drop test: 10V -> L(DCR=2) -> R(8) -> GND => V(R) = 8V
  const dcrCircuit: CircuitState = {
    components: [
      { id: 'v1', type: 'voltage_source', x: 100, y: 160, rotation: 90, label: 'V1', params: { waveform: 'dc', amplitude: 10, rInternal: 0 } },
      { id: 'l1', type: 'inductor', x: 180, y: 120, rotation: 0, label: 'L1', params: { inductorType: 'power_choke', inductance: 10e-3, dcr: 2.0, iSat: 5.0 } },
      { id: 'r1', type: 'resistor', x: 260, y: 160, rotation: 90, label: 'R1', params: { resistance: 8 } },
      { id: 'gnd', type: 'ground', x: 100, y: 240, rotation: 0, label: 'GND', params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 120 }, { x: 140, y: 120 }] },
      { id: 'w2', points: [{ x: 220, y: 120 }, { x: 260, y: 120 }] },
      { id: 'w3', points: [{ x: 100, y: 200 }, { x: 100, y: 220 }, { x: 260, y: 220 }, { x: 260, y: 200 }] },
    ],
    probes: [],
  };
  const sDcr = new SimulationSession(dcrCircuit);
  const vR = sDcr.getNodeVoltages()[sDcr.netlist.pinToNet.get('r1:0')!];
  assert.ok(Math.abs(vR - 8.0) < 1e-4, `Expected 8.0V across R with 2Ω DCR, got ${vR}`);

  // 2. Magnetic saturation: DC bias 2A + small 10kHz AC ripple through L=10mH. When iSat=0.5A, L drops sharply so AC current rises much higher than linear air_core!
  const measureAcCurrent = (inductorType: 'air_core' | 'power_choke', iSat: number) => {
    const c: CircuitState = {
      components: [
        { id: 'v1', type: 'voltage_source', x: 100, y: 160, rotation: 90, label: 'V1', params: { waveform: 'sine', amplitude: 1, offset: 20, frequency: 5000, rInternal: 0 } },
        { id: 'l1', type: 'inductor', x: 180, y: 120, rotation: 0, label: 'L1', params: { inductorType, inductance: 10e-3, dcr: 0.1, iSat } },
        { id: 'r1', type: 'resistor', x: 260, y: 160, rotation: 90, label: 'R1', params: { resistance: 10 } },
        { id: 'gnd', type: 'ground', x: 100, y: 240, rotation: 0, label: 'GND', params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 120 }, { x: 140, y: 120 }] },
        { id: 'w2', points: [{ x: 220, y: 120 }, { x: 260, y: 120 }] },
        { id: 'w3', points: [{ x: 100, y: 200 }, { x: 100, y: 220 }, { x: 260, y: 220 }, { x: 260, y: 200 }] },
      ],
      probes: [],
    };
    const s = new SimulationSession(c, 2e-6, 5e-6);
    const lIdx = s.deviceIndexMap.get('l1')!;
    let minI = Infinity;
    let maxI = -Infinity;
    while (s.time < 4e-4) {
      assert.equal(s.stepOnce(), true);
      if (s.time > 2e-4) {
        const i = s.getDeviceCurrents()[lIdx];
        if (i < minI) minI = i;
        if (i > maxI) maxI = i;
      }
    }
    return maxI - minI;
  };

  const rippleLinear = measureAcCurrent('air_core', 0);
  const rippleSat = measureAcCurrent('power_choke', 0.5);
  assert.ok(rippleSat > rippleLinear * 5, `Saturated choke AC ripple (${rippleSat}) should greatly exceed linear (${rippleLinear})`);
});

test('Live simulation updates seamlessly when switching diode model mid-run (1N4007 -> 1N5819)', () => {
  const spec4007 = DIODE_MODELS['1N4007'];
  const c1 = makeDiodeCircuit({
    diodeModel: '1N4007',
    saturationCurrent: spec4007.Is,
    idealityFactor: spec4007.n,
    diodeRs: spec4007.rs,
    trr: spec4007.trr,
    zenerVoltage: 0,
  });
  const s = new SimulationSession(c1, 1e-6, 2e-5);
  assert.equal(s.stepOnce(), true);
  const nK = s.netlist.pinToNet.get('d1:1')!;
  const vOut4007 = s.getNodeVoltages()[nK];

  const spec5819 = DIODE_MODELS['1N5819'];
  const c2 = makeDiodeCircuit({
    diodeModel: '1N5819',
    saturationCurrent: spec5819.Is,
    idealityFactor: spec5819.n,
    diodeRs: spec5819.rs,
    trr: spec5819.trr,
    zenerVoltage: 0,
  });
  s.updateLiveState(c2);
  for (let i = 0; i < 5; i++) assert.equal(s.stepOnce(), true);
  const vOut5819 = s.getNodeVoltages()[nK];

  assert.ok(vOut5819 > vOut4007 + 0.25, `Live switch to Schottky 1N5819 should raise output (${vOut4007} -> ${vOut5819})`);
});

test('All CIRCUIT_PRESETS (including new Bridge+Zener and Pot+NTC+Choke) pass ERC and simulate cleanly', () => {
  for (const preset of CIRCUIT_PRESETS) {
    const erc = runErcCheck(preset.circuit);
    assert.equal(erc.length, 0, `Preset ${preset.id} failed ERC: ${erc.map((e) => e.message).join('; ')}`);
    const session = new SimulationSession(preset.circuit, 1e-6, 2e-5);
    assert.equal(session.converged, true, `Preset ${preset.id} failed DC operating point`);
    for (let i = 0; i < 50; i++) {
      assert.equal(session.stepOnce(), true, `Preset ${preset.id} failed step ${i}`);
    }
    const v = session.getNodeVoltages();
    for (let k = 0; k < v.length; k++) {
      assert.ok(Number.isFinite(v[k]), `Preset ${preset.id} produced non-finite voltage at node ${k}`);
    }
  }
});
