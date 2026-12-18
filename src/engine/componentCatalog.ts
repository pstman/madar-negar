import {
  BridgeRectifierModelId,
  CapacitorTypeId,
  CircuitComponent,
  DiodeModelId,
  DualDiodeConfig,
  DualDiodeModelId,
  InductorTypeId,
  ResistorTypeId,
} from '../types/circuit';

export interface DiodeModelSpec {
  id: DiodeModelId;
  labelFa: string;
  shortTag: string;
  categoryFa: string;
  Is: number;
  n: number;
  rs: number;
  trr: number; // Reverse recovery transit time in seconds (0 = none)
  defaultZenerV?: number;
  descriptionFa: string;
}

export const DIODE_MODELS: Record<DiodeModelId, DiodeModelSpec> = {
  '1N4148': {
    id: '1N4148',
    labelFa: '1N4148 (سیگنال سریع — Vf ≈ 0.7V)',
    shortTag: '1N4148',
    categoryFa: 'سیگنال سریع',
    Is: 2.52e-9,
    n: 1.75,
    rs: 0.568,
    trr: 4e-9,
    descriptionFa: 'دیود سوئیچینگ و سیگنال با بازیابی بسیار سریع (4ns).',
  },
  '1N4007': {
    id: '1N4007',
    labelFa: '1N4007 (یکسوساز استاندارد 50/60Hz)',
    shortTag: '1N4007',
    categoryFa: 'یکسوساز فرکانس پایین',
    Is: 7.02e-9,
    n: 1.77,
    rs: 0.042,
    trr: 2e-6,
    descriptionFa: 'دیود یکسوساز 1000V/1A برای برق شهر؛ دارای بازیابی معکوس کند (2µs).',
  },
  '1N5819': {
    id: '1N5819',
    labelFa: '1N5819 (شاتکی — Vf ≈ 0.25V–0.35V)',
    shortTag: '1N5819',
    categoryFa: 'شاتکی (Schottky)',
    Is: 2.2e-5,
    n: 1.06,
    rs: 0.04,
    trr: 0,
    descriptionFa: 'دیود شاتکی کم‌افت و بدون بازیابی معکوس؛ ایده‌آل برای راندمان بالا.',
  },
  SS34: {
    id: 'SS34',
    labelFa: 'SS34 (شاتکی قدرت 3A SMD — Vf ≈ 0.3V)',
    shortTag: 'SS34',
    categoryFa: 'شاتکی (Schottky)',
    Is: 4.5e-5,
    n: 1.08,
    rs: 0.025,
    trr: 0,
    descriptionFa: 'دیود شاتکی قدرت ۳ آمپر مناسب مبدل‌های سوئیچینگ و یکسوسازی پربازده.',
  },
  UF4007: {
    id: 'UF4007',
    labelFa: 'UF4007 (اولترافست — trr = 75ns)',
    shortTag: 'UF4007',
    categoryFa: 'اولترافست (Ultra-Fast)',
    Is: 1.4e-9,
    n: 1.85,
    rs: 0.06,
    trr: 75e-9,
    descriptionFa: 'دیود اولترافست 1000V مناسب تغذیه‌های سوئیچینگ و فرکانس بالا.',
  },
  BYV27: {
    id: 'BYV27',
    labelFa: 'BYV27 (اولترافست — trr = 35ns)',
    shortTag: 'BYV27',
    categoryFa: 'اولترافست (Ultra-Fast)',
    Is: 3.0e-9,
    n: 1.75,
    rs: 0.04,
    trr: 35e-9,
    descriptionFa: 'دیود ریکاوری فوق سریع ۲ آمپر برای فرکانس‌های بالا.',
  },
  zener: {
    id: 'zener',
    labelFa: 'دیود زنر (Zener — تثبیت ولتاژ)',
    shortTag: 'Zener',
    categoryFa: 'زنر (Zener)',
    Is: 2.5e-9,
    n: 1.75,
    rs: 0.35,
    trr: 0,
    defaultZenerV: 5.1,
    descriptionFa: 'رگولاتور و کلیپر ولتاژ معکوس در ولتاژ شکست دقیق (3.3V تا 15V).',
  },
};

export const ZENER_STANDARD_VOLTAGES = [3.3, 5.1, 9.1, 12, 15];

export interface BridgeModelSpec {
  id: BridgeRectifierModelId;
  labelFa: string;
  shortTag: string;
  Is: number;
  n: number;
  rs: number;
  trr: number;
}

export const BRIDGE_MODELS: Record<BridgeRectifierModelId, BridgeModelSpec> = {
  MB6S: {
    id: 'MB6S',
    labelFa: 'MB6S (پل دیود SMD استاندارد 0.5A)',
    shortTag: 'MB6S',
    Is: 7.0e-9,
    n: 1.78,
    rs: 0.08,
    trr: 1.5e-6,
  },
  KBPC: {
    id: 'KBPC',
    labelFa: 'KBPC (پل دیود قدرت 10A-35A)',
    shortTag: 'KBPC',
    Is: 1.2e-8,
    n: 1.82,
    rs: 0.02,
    trr: 2.0e-6,
  },
  schottky_bridge: {
    id: 'schottky_bridge',
    labelFa: 'پل دیود شاتکی کم‌افت (Vf ≈ 0.3V)',
    shortTag: 'Schottky BR',
    Is: 3.5e-5,
    n: 1.07,
    rs: 0.03,
    trr: 0,
  },
};

export interface DualDiodeModelSpec {
  id: DualDiodeModelId;
  labelFa: string;
  shortTag: string;
  config: DualDiodeConfig;
  Is: number;
  n: number;
  rs: number;
}

export const DUAL_DIODE_MODELS: Record<DualDiodeModelId, DualDiodeModelSpec> = {
  MBR20100CT: {
    id: 'MBR20100CT',
    labelFa: 'MBR20100CT (شاتکی دوبل قدرت — کاتد مشترک)',
    shortTag: 'MBR20100CT',
    config: 'common_cathode',
    Is: 4.0e-5,
    n: 1.08,
    rs: 0.02,
  },
  BAT54C: {
    id: 'BAT54C',
    labelFa: 'BAT54C (شاتکی سیگنال — کاتد مشترک)',
    shortTag: 'BAT54C',
    config: 'common_cathode',
    Is: 1.8e-5,
    n: 1.05,
    rs: 0.45,
  },
  BAT54A: {
    id: 'BAT54A',
    labelFa: 'BAT54A (شاتکی سیگنال — آند مشترک)',
    shortTag: 'BAT54A',
    config: 'common_anode',
    Is: 1.8e-5,
    n: 1.05,
    rs: 0.45,
  },
};

export interface ResistorTypeSpec {
  id: ResistorTypeId;
  labelFa: string;
  shortTag: string;
  defaultResistance: number;
  defaultPower: number;
  defaultTolerance: 1 | 5;
}

export const RESISTOR_TYPES: Record<ResistorTypeId, ResistorTypeSpec> = {
  carbon_film: {
    id: 'carbon_film',
    labelFa: 'کربنی استاندارد (Carbon Film ±5%)',
    shortTag: 'Carbon',
    defaultResistance: 1000,
    defaultPower: 0.25,
    defaultTolerance: 5,
  },
  metal_film: {
    id: 'metal_film',
    labelFa: 'متال فیلم دقیق (Metal Film ±1%)',
    shortTag: 'Metal 1%',
    defaultResistance: 1000,
    defaultPower: 0.5,
    defaultTolerance: 1,
  },
  shunt: {
    id: 'shunt',
    labelFa: 'مقاومت شنت اندازه‌گیری جریان (Shunt mΩ)',
    shortTag: 'Shunt',
    defaultResistance: 0.1,
    defaultPower: 2,
    defaultTolerance: 1,
  },
  ntc: {
    id: 'ntc',
    labelFa: 'ترمیستور NTC (حساس به دما - ضریب منفی)',
    shortTag: 'NTC',
    defaultResistance: 10000,
    defaultPower: 0.25,
    defaultTolerance: 5,
  },
  ptc: {
    id: 'ptc',
    labelFa: 'ترمیستور PTC (حساس به دما - ضریب مثبت)',
    shortTag: 'PTC',
    defaultResistance: 1000,
    defaultPower: 0.5,
    defaultTolerance: 5,
  },
  ldr: {
    id: 'ldr',
    labelFa: 'مقاومت نوری LDR (فتورزیستور)',
    shortTag: 'LDR',
    defaultResistance: 10000,
    defaultPower: 0.25,
    defaultTolerance: 5,
  },
};

export interface CapacitorTypeSpec {
  id: CapacitorTypeId;
  labelFa: string;
  shortTag: string;
  polarized: boolean;
  defaultCapacitance: number;
  defaultEsr: number;
}

export const CAPACITOR_TYPES: Record<CapacitorTypeId, CapacitorTypeSpec> = {
  electrolytic: {
    id: 'electrolytic',
    labelFa: 'الکترولیتی (قطبیت‌دار +/−، با ESR واقعی)',
    shortTag: 'Elec',
    polarized: true,
    defaultCapacitance: 100e-6,
    defaultEsr: 0.35,
  },
  ceramic: {
    id: 'ceramic',
    labelFa: 'سرامیکی MLCC (غیرقطبی، ESR بسیار ناچیز)',
    shortTag: 'MLCC',
    polarized: false,
    defaultCapacitance: 100e-9,
    defaultEsr: 0.01,
  },
  film: {
    id: 'film',
    labelFa: 'فیلم صوتی پلی‌پروپیلن/پلی‌استر (غیرقطبی)',
    shortTag: 'Film',
    polarized: false,
    defaultCapacitance: 1e-6,
    defaultEsr: 0.005,
  },
  tantalum: {
    id: 'tantalum',
    labelFa: 'تانتالوم (قطبیت‌دار +/−، پایدار)',
    shortTag: 'Tant',
    polarized: true,
    defaultCapacitance: 10e-6,
    defaultEsr: 0.5,
  },
};

export interface InductorTypeSpec {
  id: InductorTypeId;
  labelFa: string;
  shortTag: string;
  hasCore: boolean;
  defaultInductance: number;
  defaultDcr: number;
  defaultISat?: number;
}

export const INDUCTOR_TYPES: Record<InductorTypeId, InductorTypeSpec> = {
  air_core: {
    id: 'air_core',
    labelFa: 'هسته هوا (خطی، بدون اشباع مغناطیسی)',
    shortTag: 'Air',
    hasCore: false,
    defaultInductance: 1e-3,
    defaultDcr: 0.05,
  },
  ferrite_core: {
    id: 'ferrite_core',
    labelFa: 'هسته فریت (با DCR و اشباع مغناطیسی نرم)',
    shortTag: 'Ferrite',
    hasCore: true,
    defaultInductance: 1e-3,
    defaultDcr: 0.2,
    defaultISat: 2.0,
  },
  power_choke: {
    id: 'power_choke',
    labelFa: 'چوک قدرت تغذیه (DCR و جریان اشباع Isat)',
    shortTag: 'Choke',
    hasCore: true,
    defaultInductance: 470e-6,
    defaultDcr: 0.12,
    defaultISat: 3.0,
  },
};

/**
 * Computes effective physical resistance (Ohms) for any resistor type
 * including NTC, PTC, and LDR live environment variables.
 */
export function computeEffectiveResistance(comp: CircuitComponent): number {
  const p = comp.params;
  const rType = p.resistorType ?? 'carbon_film';

  if (rType === 'ntc') {
    const r25 = Math.max(1, p.r25 ?? p.resistance ?? 10000);
    const beta = Math.max(500, p.thermistorBeta ?? 3950);
    const tempK = Math.max(200, (p.temperatureC ?? 25) + 273.15);
    const r = r25 * Math.exp(beta * (1 / tempK - 1 / 298.15));
    return Math.max(0.01, r);
  }

  if (rType === 'ptc') {
    const r25 = Math.max(1, p.r25 ?? p.resistance ?? 1000);
    const beta = Math.max(500, p.thermistorBeta ?? 2500);
    const tempK = Math.max(200, (p.temperatureC ?? 25) + 273.15);
    const r = r25 * Math.exp(-beta * (1 / tempK - 1 / 298.15));
    return Math.max(0.01, r);
  }

  if (rType === 'ldr') {
    const light = Math.min(100, Math.max(0, p.lightLevel ?? 50));
    // Smooth logarithmic photo-response: 0% dark ≈ 1 MΩ, 50% room ≈ 3.2 kΩ, 100% bright ≈ 100 Ω
    const logR = 6.0 - 0.04 * light;
    return Math.pow(10, logR);
  }

  return Math.max(1e-4, p.resistance ?? 1000);
}

/**
 * Computes top (pin1 -> wiper) and bottom (wiper -> pin2) resistances for a 3-pin Potentiometer.
 * Supports Linear (B) and Audio Logarithmic (A) taper.
 */
export function computePotentiometerResistances(comp: CircuitComponent): {
  rTop: number;
  rBot: number;
  alpha: number;
} {
  const rTotal = Math.max(1, comp.params.resistance ?? 10000);
  const pos = Math.min(100, Math.max(0, comp.params.wiperPos ?? 50)) / 100;
  const taper = comp.params.potTaper ?? 'linear';

  // Audio Log (Type A) standard curve: ~10% of total resistance at 50% rotation
  // alpha(0)=0, alpha(0.5)≈0.1, alpha(1)=1 via exponential mapping (e^(b*x)-1)/(e^b-1) with b=ln(81)≈4.394
  let alpha = pos;
  if (taper === 'log') {
    const b = 4.394449154672439;
    alpha = (Math.exp(b * pos) - 1) / (Math.exp(b) - 1);
  }

  // Clamp tiny contact resistance at 0%/100% endpoints so MNA never has a zero-ohm singularity
  const rContact = Math.max(1e-3, rTotal * 1e-4);
  const rBot = Math.max(rContact, alpha * rTotal);
  const rTop = Math.max(rContact, (1 - alpha) * rTotal);
  return { rTop, rBot, alpha };
}
