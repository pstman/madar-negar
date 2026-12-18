import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, SlidersHorizontal, TrendingDown, TrendingUp } from 'lucide-react';
import { ScopeProbe, SimMeasurements } from '../types/circuit';
import { computeMeasurements, formatEng } from '../engine/measurements';

export interface ScopeBufferData {
  times: Float64Array;
  channels: Float64Array[]; // one Float64Array per probe
  count: number;
}

interface OscilloscopeProps {
  probes: ScopeProbe[];
  buffer: ScopeBufferData;
  isRunning: boolean;
  isPaused: boolean;
  timePerDiv: number;
  onChangeTimePerDiv: (t: number) => void;
  onChangeProbeScale: (probeId: string, scale: number) => void;
  onToggleProbeEnabled: (probeId: string) => void;
  onTogglePause: () => void;
}

const TIME_DIV_OPTIONS = [
  { label: '50 µs', value: 50e-6 },
  { label: '100 µs', value: 100e-6 },
  { label: '200 µs', value: 200e-6 },
  { label: '500 µs', value: 500e-6 },
  { label: '1 ms', value: 1e-3 },
  { label: '2 ms', value: 2e-3 },
  { label: '5 ms', value: 5e-3 },
  { label: '10 ms', value: 10e-3 },
  { label: '20 ms', value: 20e-3 },
];

const VOLT_DIV_STEPS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20];
const AMP_DIV_STEPS = [0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5];

export const Oscilloscope: React.FC<OscilloscopeProps> = ({
  probes,
  buffer,
  isRunning,
  isPaused,
  timePerDiv,
  onChangeTimePerDiv,
  onChangeProbeScale,
  onToggleProbeEnabled,
  onTogglePause,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [selectedProbeId, setSelectedProbeId] = useState<string | null>(
    probes[0]?.id ?? null
  );
  const [triggerChannelIdx, setTriggerChannelIdx] = useState<number>(0);
  const [triggerEdge, setTriggerEdge] = useState<'rising' | 'falling'>('rising');
  const [triggerLevel, setTriggerLevel] = useState<number>(0.5);
  const [cursorPx, setCursorPx] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (probes.length > 0 && !probes.some((p) => p.id === selectedProbeId)) {
      setSelectedProbeId(probes[0].id);
    }
    if (triggerChannelIdx >= probes.length) {
      setTriggerChannelIdx(0);
    }
  }, [probes, selectedProbeId, triggerChannelIdx]);

  // Compute live measurements over recent window
  const measurementsByProbe = useMemo(() => {
    const map = new Map<string, SimMeasurements>();
    const n = buffer.count;
    if (n < 2) return map;

    const totalWindow = timePerDiv * 10;
    const tEnd = buffer.times[n - 1];
    const tMin = tEnd - totalWindow;
    let startIdx = 0;
    for (let i = n - 1; i >= 0; i--) {
      if (buffer.times[i] < tMin) {
        startIdx = i;
        break;
      }
    }

    const sliceLen = n - startIdx;
    const tSlice = buffer.times.subarray(startIdx, n);
    for (let p = 0; p < probes.length; p++) {
      const chArr = buffer.channels[p];
      if (!chArr) continue;
      map.set(probes[p].id, computeMeasurements(tSlice, chArr.subarray(startIdx, n), sliceLen));
    }
    return map;
  }, [buffer, probes, timePerDiv]);

  // Find trigger start time for stable waveform lock
  const triggerWindow = useMemo(() => {
    const n = buffer.count;
    const span = timePerDiv * 10;
    if (n < 2) return { tStart: 0, tEnd: span, triggered: false };

    const tLatest = buffer.times[n - 1];
    const trigArr = buffer.channels[triggerChannelIdx];
    const preTrigger = span * 0.2;
    const postTrigger = span * 0.8;

    if (trigArr && n >= 4) {
      // Search backwards for most recent trigger crossing with enough post-trigger samples
      for (let i = n - 2; i >= 1; i--) {
        if (tLatest - buffer.times[i] < postTrigger * 0.4) continue;
        if (tLatest - buffer.times[i] > span * 1.4) break;
        const v0 = trigArr[i - 1];
        const v1 = trigArr[i];
        const crossed =
          triggerEdge === 'rising'
            ? v0 < triggerLevel && v1 >= triggerLevel
            : v0 > triggerLevel && v1 <= triggerLevel;

        if (crossed) {
          const frac = v1 !== v0 ? (triggerLevel - v0) / (v1 - v0) : 0;
          const tTrig = buffer.times[i - 1] + frac * (buffer.times[i] - buffer.times[i - 1]);
          return {
            tStart: tTrig - preTrigger,
            tEnd: tTrig + postTrigger,
            triggered: true,
          };
        }
      }
    }

    // Auto-roll fallback (for DC or untriggered signals)
    const tEnd = Math.max(span, tLatest);
    return { tStart: tEnd - span, tEnd, triggered: false };
  }, [buffer, timePerDiv, triggerChannelIdx, triggerEdge, triggerLevel]);

  // Render High-DPI Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.floor(rect.width * dpr);
    const targetH = Math.floor(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    const w = rect.width;
    const h = rect.height;

    // Background
    ctx.fillStyle = '#050507';
    ctx.fillRect(0, 0, w, h);

    const cols = 10;
    const rows = 8;
    const cellW = w / cols;
    const cellH = h / rows;

    // Subtle warm gray / faint gold grid lines
    ctx.strokeStyle = '#191815';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 1; c < cols; c++) {
      const x = Math.round(c * cellW) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let r = 1; r < rows; r++) {
      const y = Math.round(r * cellH) + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Center crosshairs (0V axis & 50% time)
    ctx.strokeStyle = '#2B261B';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, h / 2 + 0.5);
    ctx.lineTo(w, h / 2 + 0.5);
    ctx.moveTo(w / 2 + 0.5, 0);
    ctx.lineTo(w / 2 + 0.5, h);
    ctx.stroke();

    // Trigger level indicator line on trigger channel
    const trigProbe = probes[triggerChannelIdx];
    if (trigProbe) {
      const trigY = h / 2 - (triggerLevel / trigProbe.scalePerDiv) * cellH;
      if (trigY >= 0 && trigY <= h) {
        ctx.save();
        ctx.strokeStyle = trigProbe.color;
        ctx.globalAlpha = 0.35;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, trigY);
        ctx.lineTo(w, trigY);
        ctx.stroke();
        ctx.restore();

        // Trigger marker triangle on left edge
        ctx.fillStyle = trigProbe.color;
        ctx.beginPath();
        ctx.moveTo(0, trigY - 4);
        ctx.lineTo(7, trigY);
        ctx.lineTo(0, trigY + 4);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Plot waveforms
    const { tStart, tEnd } = triggerWindow;
    const span = tEnd - tStart;
    const n = buffer.count;

    if (n >= 2 && span > 0) {
      for (let p = 0; p < probes.length; p++) {
        const probe = probes[p];
        if (!probe.enabled) continue;
        const chData = buffer.channels[p];
        if (!chData) continue;

        ctx.strokeStyle = probe.color;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.beginPath();

        let started = false;
        for (let i = 0; i < n; i++) {
          const t = buffer.times[i];
          if (t < tStart - span * 0.05) continue;
          if (t > tEnd + span * 0.05) break;

          const px = ((t - tStart) / span) * w;
          const py = h / 2 - (chData[i] / probe.scalePerDiv) * cellH;

          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
        ctx.stroke();
      }
    }

    // Interactive Crosshair
    if (cursorPx) {
      ctx.save();
      ctx.strokeStyle = 'rgba(212, 175, 55, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cursorPx.x, 0);
      ctx.lineTo(cursorPx.x, h);
      ctx.moveTo(0, cursorPx.y);
      ctx.lineTo(w, cursorPx.y);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }, [buffer, probes, timePerDiv, triggerChannelIdx, triggerLevel, triggerWindow, cursorPx]);

  // Crosshair interpolated readout
  const cursorReadout = useMemo(() => {
    if (!cursorPx || !canvasRef.current || buffer.count < 2) return null;
    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width === 0) return null;

    const { tStart, tEnd } = triggerWindow;
    const tAtCursor = tStart + (cursorPx.x / rect.width) * (tEnd - tStart);

    // Binary search nearest time
    let lo = 0;
    let hi = buffer.count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (buffer.times[mid] < tAtCursor) lo = mid + 1;
      else hi = mid;
    }

    const values = probes.map((p, idx) => {
      const arr = buffer.channels[idx];
      const val = arr && lo < buffer.count ? arr[lo] : 0;
      return {
        label: p.label,
        color: p.color,
        enabled: p.enabled,
        text: formatEng(val, p.kind === 'voltage' ? 'V' : 'A', 2),
      };
    });

    return {
      timeText: formatEng(Math.max(0, tAtCursor), 's', 2),
      values,
    };
  }, [cursorPx, buffer, probes, triggerWindow]);

  const activeProbe = probes.find((p) => p.id === selectedProbeId) ?? probes[0] ?? null;

  const handleAutoScale = () => {
    for (const probe of probes) {
      const m = measurementsByProbe.get(probe.id);
      if (!m) continue;
      const peak = Math.max(Math.abs(m.max), Math.abs(m.min), m.pp * 0.5, 1e-4);
      const desiredPerDiv = peak / 2.8; // Fit nicely within +-3 divisions
      const steps = probe.kind === 'voltage' ? VOLT_DIV_STEPS : AMP_DIV_STEPS;
      const chosen = steps.find((s) => s >= desiredPerDiv) ?? steps[steps.length - 1];
      onChangeProbeScale(probe.id, chosen);
    }
  };

  return (
    <section
      aria-label="اسیلوسکوپ زنده چندکاناله"
      className="h-64 shrink-0 bg-[#18181C] border-t border-[#2E2E35] flex select-none"
    >
      {/* Controls & Channel Strip (Right in RTL) */}
      <div className="w-[356px] shrink-0 border-l border-[#2E2E35] p-2.5 flex flex-col justify-between overflow-y-auto">
        <div className="space-y-2">
          {/* Top Scope Action Row */}
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              disabled={!isRunning}
              onClick={onTogglePause}
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                isPaused
                  ? 'bg-[#D4AF37]/15 border-[#D4AF37]/60 text-[#F3C669]'
                  : 'bg-[#1D1D22] border-[#2E2E35] text-[#F2EFE9] hover:border-[#D4AF37]/45'
              } disabled:opacity-40`}
            >
              {isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
              <span>{isPaused ? 'ادامه' : 'توقف موقت'}</span>
            </button>

            <button
              type="button"
              onClick={handleAutoScale}
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[#1D1D22] border border-[#2E2E35] text-[#F3C669] hover:border-[#D4AF37]/50 transition-colors whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>تنظیم خودکار</span>
            </button>

            <select
              aria-label="Time per division"
              dir="ltr"
              value={timePerDiv}
              onChange={(e) => onChangeTimePerDiv(Number(e.target.value))}
              className="px-1.5 py-1 rounded bg-[#1D1D22] border border-[#2E2E35] text-[11px] font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none min-w-0 shrink-0"
            >
              {TIME_DIV_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-[#18181C] text-[#F2EFE9]">
                  {opt.label}/div
                </option>
              ))}
            </select>
          </div>

          {/* Trigger Strip */}
          <div className="flex items-center gap-1.5 bg-[#141418] border border-[#2E2E35] rounded px-2 py-1.5">
            <span className="text-[11px] text-[#A09C92] shrink-0">تریگر:</span>
            <select
              aria-label="کانال تریگر"
              value={triggerChannelIdx}
              onChange={(e) => setTriggerChannelIdx(Number(e.target.value))}
              className="bg-transparent text-xs font-mono text-[#F2EFE9] focus:outline-none"
            >
              {probes.map((p, idx) => (
                <option key={p.id} value={idx} className="bg-[#18181C] text-[#F2EFE9]">
                  CH{p.channel + 1}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setTriggerEdge((e) => (e === 'rising' ? 'falling' : 'rising'))}
              title="تغییر لبه تریگر"
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-[11px] text-[#F2EFE9] hover:border-[#D4AF37]/45 whitespace-nowrap"
            >
              {triggerEdge === 'rising' ? (
                <>
                  <TrendingUp className="w-3 h-3 text-[#E5B84B]" />
                  <span>بالارونده</span>
                </>
              ) : (
                <>
                  <TrendingDown className="w-3 h-3 text-[#C88A4B]" />
                  <span>پایین‌رونده</span>
                </>
              )}
            </button>

            <input
              type="number"
              dir="ltr"
              step="0.5"
              aria-label="سطح تریگر"
              value={triggerLevel}
              onChange={(e) => setTriggerLevel(Number(e.target.value) || 0)}
              className="w-14 px-1.5 py-0.5 rounded bg-[#1D1D22] border border-[#2E2E35] text-[11px] font-mono text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
            />
          </div>

          {/* Channel List & Scale */}
          <div className="space-y-1">
            {probes.length === 0 ? (
              <div className="text-xs text-[#A09C92] py-2">
                پروبی نصب نشده است. با ابزار «پروب ولتاژ» روی گره‌های مدار کلیک کنید.
              </div>
            ) : (
              probes.map((probe) => {
                const m = measurementsByProbe.get(probe.id);
                const isActive = activeProbe?.id === probe.id;
                const unit = probe.kind === 'voltage' ? 'V' : 'A';
                return (
                  <div
                    key={probe.id}
                    className={`flex items-center justify-between px-2 py-1.5 rounded border text-xs transition-colors ${
                      isActive
                        ? 'bg-[#1D1D22] border-[#D4AF37]/50'
                        : 'bg-[#141418] border-[#2E2E35] hover:border-[#D4AF37]/30'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={probe.enabled}
                        onChange={() => onToggleProbeEnabled(probe.id)}
                        aria-label={`نمایش ${probe.label}`}
                        className="accent-[#D4AF37] cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => setSelectedProbeId(probe.id)}
                        className="flex items-center gap-1.5 min-w-0 text-right focus-visible:outline-[#D4AF37]"
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: probe.color }}
                        />
                        <span className="font-medium text-[#F2EFE9] truncate">{probe.label}</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-[11px] shrink-0" dir="ltr">
                      <span className="text-[#F2EFE9]">
                        {m ? formatEng(m.rms, `${unit}rms`, 1) : `0 ${unit}`}
                      </span>
                      <span className="text-[#6E6A61]">·</span>
                      <span className="text-[#A09C92]">
                        {m ? formatEng(m.pp, `${unit}pp`, 1) : `0 ${unit}`}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Active Channel Scale & Frequency Footer */}
        {activeProbe && (
          <div className="flex items-center justify-between pt-2 border-t border-[#2E2E35] text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-[#A09C92]">
                {activeProbe.kind === 'voltage' ? 'Volts/Div:' : 'Amps/Div:'}
              </span>
              <select
                aria-label="مقیاس عمودی کانال"
                dir="ltr"
                value={activeProbe.scalePerDiv}
                onChange={(e) => onChangeProbeScale(activeProbe.id, Number(e.target.value))}
                className="px-1.5 py-0.5 rounded bg-[#1D1D22] border border-[#2E2E35] font-mono text-xs text-[#F2EFE9] focus:border-[#D4AF37] focus:outline-none"
              >
                {(activeProbe.kind === 'voltage' ? VOLT_DIV_STEPS : AMP_DIV_STEPS).map((s) => (
                  <option key={s} value={s} className="bg-[#18181C] text-[#F2EFE9]">
                    {formatEng(s, activeProbe.kind === 'voltage' ? 'V' : 'A', 0)}
                  </option>
                ))}
              </select>
            </div>
            <div className="font-mono text-[#E5B84B]" dir="ltr">
              {(() => {
                const f = measurementsByProbe.get(activeProbe.id)?.freq ?? 0;
                return f > 0 ? formatEng(f, 'Hz', 1) : 'DC';
              })()}
            </div>
          </div>
        )}
      </div>

      {/* Main Oscilloscope Screen */}
      <div className="relative flex-1 bg-[#050507]">
        <canvas
          ref={canvasRef}
          data-testid="oscilloscope-canvas"
          className="w-full h-full block cursor-crosshair"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setCursorPx({ x: e.clientX - rect.left, y: e.clientY - rect.top });
          }}
          onMouseLeave={() => setCursorPx(null)}
        />

        {/* Trigger Lock Status HUD */}
        <div className="absolute top-2 right-3 flex items-center gap-3 text-[11px] font-mono text-[#A09C92] pointer-events-none" dir="ltr">
          <span>{formatEng(timePerDiv, 's/div', 0)}</span>
          <span className={triggerWindow.triggered ? 'text-[#E5B84B]' : 'text-[#A09C92]'}>
            {triggerWindow.triggered ? 'TRIG: LOCKED' : 'TRIG: AUTO'}
          </span>
        </div>

        {/* Crosshair Readout HUD */}
        {cursorReadout && (
          <div
            className="absolute top-2 left-3 bg-[#141418]/95 border border-[#2E2E35] rounded px-2.5 py-1 text-[11px] font-mono flex items-center gap-3 pointer-events-none"
            dir="ltr"
          >
            <span className="text-[#F2EFE9]">t = {cursorReadout.timeText}</span>
            {cursorReadout.values
              .filter((v) => v.enabled)
              .map((v, idx) => (
                <span key={idx} style={{ color: v.color }}>
                  {v.text}
                </span>
              ))}
          </div>
        )}

        {/* Empty State Prompt when not yet simulated */}
        {buffer.count === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="text-xs text-[#A09C92] bg-[#141418]/90 border border-[#D4AF37]/25 px-3.5 py-2 rounded">
              برای مشاهده شکل موج‌های زنده، روی دکمه «اجرای شبیه‌سازی» کلیک کنید.
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
