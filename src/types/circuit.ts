export type ComponentType =
  | 'ground'
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'voltage_source'
  | 'diode'
  | 'led'
  | 'switch'
  | 'current_probe'
  | 'bjt'
  | 'mosfet'
  | 'jfet'
  | 'transformer'
  | 'opamp'
  | 'speaker'
  | 'microphone';

export type WaveformType = 'dc' | 'sine' | 'square' | 'triangle' | 'pulse';
export type Rotation = 0 | 90 | 180 | 270;
export type LedColor = 'red' | 'green' | 'amber' | 'cyan';
export type BjtPolarity = 'npn' | 'pnp';
export type MosfetPolarity = 'nmos' | 'pmos';
export type JfetPolarity = 'njfet' | 'pjfet';
export type MicrophoneType = 'electret' | 'dynamic' | 'condenser';
export type OpAmpPreset = 'custom' | 'tl072' | 'ne5532' | 'jrc4558' | 'lm358';

export interface Point {
  x: number;
  y: number;
}

export interface ComponentParams {
  resistance?: number; // Ohms
  capacitance?: number; // Farads
  inductance?: number; // Henries
  waveform?: WaveformType;
  amplitude?: number; // Volts (peak for AC/Square/Triangle, high level for Pulse, DC value for DC)
  offset?: number; // Volts DC offset
  frequency?: number; // Hz
  phase?: number; // Degrees
  dutyCycle?: number; // 0.05 .. 0.95
  rInternal?: number; // Internal series ESR for voltage sources (Ohms)
  saturationCurrent?: number; // Is (Amps)
  idealityFactor?: number; // n
  ledColor?: LedColor;
  closed?: boolean;
  // BJT parameters
  bjtPolarity?: BjtPolarity;
  beta?: number; // hFE
  vceSat?: number; // Saturation Vce reference (Volts)
  // MOSFET parameters
  mosfetPolarity?: MosfetPolarity;
  vth?: number; // Threshold voltage (V)
  kp?: number; // Transconductance parameter (A/V^2)
  lambda?: number; // Channel-length modulation (1/V)
  // JFET parameters
  jfetPolarity?: JfetPolarity;
  vp?: number; // Pinch-off voltage magnitude (V)
  idss?: number; // Zero-bias saturation drain current (A)
  // Transformer parameters
  transformerPreset?: 'power' | 'audio_600' | 'audio_di' | 'audio_mic';
  primaryInductance?: number; // L1 (Henries)
  turnsRatio?: number; // N2 / N1
  couplingCoeff?: number; // k (0 .. 0.999)
  primaryCenterTap?: boolean;
  secondaryCenterTap?: boolean;
  windingResistance?: number; // Series winding resistance (Ohms)
  // Op-Amp parameters
  opampPreset?: OpAmpPreset;
  aol?: number; // Open-loop gain
  vRail?: number; // Supply rail (+/- Vrail)
  rin?: number; // Input resistance (Ohms)
  rout?: number; // Output resistance (Ohms)
  slewRate?: number; // V/us
  // Speaker parameters
  speakerRe?: number; // DC voice-coil resistance (Ohms)
  speakerLe?: number; // Voice-coil inductance (Henries)
  speakerFs?: number; // Mechanical resonance frequency (Hz)
  speakerRPeak?: number; // Parallel resonance peak impedance above Re (Ohms)
  speakerQ?: number; // Resonance quality factor
  // Microphone parameters
  micType?: MicrophoneType;
  micWaveform?: WaveformType;
  micImpedance?: number; // Balanced dynamic output impedance (Ohms)
}

export interface CircuitComponent {
  id: string;
  type: ComponentType;
  x: number;
  y: number;
  rotation: Rotation;
  label: string;
  params: ComponentParams;
}

export interface Wire {
  id: string;
  points: Point[];
}

export interface ScopeProbe {
  id: string;
  channel: number; // 0..3
  label: string;
  kind: 'voltage' | 'current';
  targetPoint?: Point; // For voltage probe
  refPoint?: Point | null; // Optional differential reference node
  componentId?: string; // For current probe
  color: string;
  enabled: boolean;
  scalePerDiv: number; // Volts/div or Amps/div
}

export interface CircuitState {
  components: CircuitComponent[];
  wires: Wire[];
  probes: ScopeProbe[];
}

export type ErcErrorCode =
  | 'EMPTY_CIRCUIT'
  | 'NO_GROUND'
  | 'FLOATING_PIN'
  | 'UNGROUNDED_ISLAND'
  | 'VOLTAGE_LOOP';

export interface ErcIssue {
  id: string;
  severity: 'error' | 'warning';
  code: ErcErrorCode;
  message: string;
  componentIds: string[];
  points: Point[];
}

export type ToolMode = 'select' | 'wire' | 'pan' | 'voltage_probe' | 'current_probe';

export interface SimMeasurements {
  rms: number;
  pp: number;
  mean: number;
  freq: number;
  min: number;
  max: number;
}
