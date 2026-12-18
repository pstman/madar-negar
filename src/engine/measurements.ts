import { SimMeasurements } from '../types/circuit';

/**
 * Computes RMS, Peak-to-Peak, Mean, Min, Max, and Frequency over a time-series buffer.
 */
export function computeMeasurements(
  times: Float64Array,
  values: Float64Array,
  count: number
): SimMeasurements {
  if (count < 2) {
    return { rms: 0, pp: 0, mean: 0, freq: 0, min: 0, max: 0 };
  }

  let min = values[0];
  let max = values[0];
  let weightedSum = 0;
  let weightedSqSum = 0;
  let totalDt = 0;

  for (let i = 0; i < count; i++) {
    const v = values[i];
    if (v < min) min = v;
    if (v > max) max = v;
    if (i > 0) {
      const dt = times[i] - times[i - 1];
      if (dt > 0) {
        const vMid = 0.5 * (values[i - 1] + v);
        weightedSum += vMid * dt;
        weightedSqSum += 0.5 * (values[i - 1] * values[i - 1] + v * v) * dt;
        totalDt += dt;
      }
    }
  }

  const mean = totalDt > 0 ? weightedSum / totalDt : values[0];
  const rms = totalDt > 0 ? Math.sqrt(weightedSqSum / totalDt) : Math.abs(values[0]);
  const pp = max - min;

  // Frequency detection via hysteresis-armed rising crossings around midpoint
  let freq = 0;
  if (pp > 1e-4) {
    const mid = 0.5 * (min + max);
    const hyst = pp * 0.1;
    let armed = values[0] < mid - hyst;
    const crossings: number[] = [];

    for (let i = 1; i < count; i++) {
      const v = values[i];
      if (!armed && v < mid - hyst) {
        armed = true;
      } else if (armed && v >= mid) {
        // Linear interpolation for accurate crossing time
        const vPrev = values[i - 1];
        const frac = v !== vPrev ? (mid - vPrev) / (v - vPrev) : 0;
        const tCross = times[i - 1] + Math.max(0, Math.min(1, frac)) * (times[i] - times[i - 1]);
        crossings.push(tCross);
        armed = false;
      }
    }

    if (crossings.length >= 2) {
      const totalPeriod = crossings[crossings.length - 1] - crossings[0];
      const avgPeriod = totalPeriod / (crossings.length - 1);
      if (avgPeriod > 0) {
        freq = 1 / avgPeriod;
      }
    }
  }

  return { rms, pp, mean, freq, min, max };
}

export function formatEng(value: number, unit: string, digits = 2): string {
  if (!Number.isFinite(value)) return `0 ${unit}`;
  const abs = Math.abs(value);
  if (abs === 0) return `0.00 ${unit}`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(digits)} M${unit}`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(digits)} k${unit}`;
  if (abs >= 1) return `${value.toFixed(digits)} ${unit}`;
  if (abs >= 1e-3) return `${(value * 1e3).toFixed(digits)} m${unit}`;
  if (abs >= 1e-6) return `${(value * 1e6).toFixed(digits)} µ${unit}`;
  if (abs >= 1e-9) return `${(value * 1e9).toFixed(digits)} n${unit}`;
  return `${(value * 1e12).toFixed(digits)} p${unit}`;
}
