import React, { useState } from 'react';
import {
  ArrowRightLeft,
  CircleDot,
  Hand,
  MousePointer,
  PenTool,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { ComponentType, ToolMode } from '../types/circuit';

interface ComponentPaletteProps {
  toolMode: ToolMode;
  onSelectTool: (mode: ToolMode) => void;
  placingType: ComponentType | null;
  onSelectPlaceType: (type: ComponentType | null) => void;
  showCurrentFlow: boolean;
  onToggleCurrentFlow: () => void;
  onResetPreset: () => void;
  onClearCanvas: () => void;
  isRunning: boolean;
}

interface PaletteItem {
  type: ComponentType;
  title: string;
  symbolTag: string;
}

type PaletteCategory = 'basic' | 'semi_audio';

const BASIC_ITEMS: PaletteItem[] = [
  { type: 'ground', title: 'زمین (GND)', symbolTag: 'GND' },
  { type: 'voltage_source', title: 'منبع ولتاژ', symbolTag: 'V' },
  { type: 'resistor', title: 'مقاومت', symbolTag: 'R' },
  { type: 'potentiometer', title: 'پتانسیومتر', symbolTag: 'POT' },
  { type: 'capacitor', title: 'خازن', symbolTag: 'C' },
  { type: 'inductor', title: 'سلف', symbolTag: 'L' },
  { type: 'diode', title: 'دیود / زنر', symbolTag: 'D' },
  { type: 'led', title: 'دیود LED', symbolTag: 'LED' },
  { type: 'switch', title: 'کلید دستی', symbolTag: 'SW' },
  { type: 'current_probe', title: 'پروب جریان', symbolTag: 'I' },
];

const SEMI_AUDIO_ITEMS: PaletteItem[] = [
  { type: 'bridge_rectifier', title: 'پل دیود (Bridge)', symbolTag: 'BR' },
  { type: 'dual_diode', title: 'دیود دوبل شاتکی', symbolTag: 'D×2' },
  { type: 'bjt', title: 'ترانزیستور BJT', symbolTag: 'Q' },
  { type: 'mosfet', title: 'ماسفت MOSFET', symbolTag: 'M' },
  { type: 'jfet', title: 'ترانزیستور JFET', symbolTag: 'J' },
  { type: 'transformer', title: 'ترانسفورماتور', symbolTag: 'TR' },
  { type: 'opamp', title: 'آپ‌امپ Op-Amp', symbolTag: 'U' },
  { type: 'speaker', title: 'بلندگو Speaker', symbolTag: 'SPK' },
  { type: 'microphone', title: 'میکروفون Mic', symbolTag: 'MIC' },
];

export const ComponentPalette: React.FC<ComponentPaletteProps> = ({
  toolMode,
  onSelectTool,
  placingType,
  onSelectPlaceType,
  showCurrentFlow,
  onToggleCurrentFlow,
  onResetPreset,
  onClearCanvas,
  isRunning,
}) => {
  const [category, setCategory] = useState<PaletteCategory>('basic');

  const handleDragStart = (e: React.DragEvent, type: ComponentType) => {
    e.dataTransfer.setData('application/circuit-component', type);
    e.dataTransfer.effectAllowed = 'copy';
    onSelectPlaceType(type);
  };

  const activeItems = category === 'basic' ? BASIC_ITEMS : SEMI_AUDIO_ITEMS;

  return (
    <aside
      aria-label="ابزارها و قطعات مدار"
      className="w-60 shrink-0 bg-[#18181C] border-l border-[#2E2E35] flex flex-col min-h-0 overflow-hidden select-none"
    >
      {/* Tools */}
      <div className="p-3 border-b border-[#2E2E35] shrink-0">
        <div className="text-xs font-medium text-[#A09C92] mb-2">ابزارهای بوم</div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              onSelectPlaceType(null);
              onSelectTool('select');
            }}
            className={`flex items-center gap-2 px-2.5 py-2 rounded text-xs font-medium transition-colors whitespace-nowrap ${
              toolMode === 'select' && !placingType
                ? 'bg-[#D4AF37]/15 text-[#F3C669] border border-[#D4AF37]/60'
                : 'bg-[#1D1D22] text-[#F2EFE9] border border-[#2E2E35] hover:border-[#D4AF37]/40'
            }`}
          >
            <MousePointer className="w-3.5 h-3.5 shrink-0" />
            <span>انتخاب</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectPlaceType(null);
              onSelectTool('wire');
            }}
            className={`flex items-center gap-2 px-2.5 py-2 rounded text-xs font-medium transition-colors whitespace-nowrap ${
              toolMode === 'wire'
                ? 'bg-[#D4AF37]/15 text-[#F3C669] border border-[#D4AF37]/60'
                : 'bg-[#1D1D22] text-[#F2EFE9] border border-[#2E2E35] hover:border-[#D4AF37]/40'
            }`}
          >
            <PenTool className="w-3.5 h-3.5 shrink-0" />
            <span>سیم‌کشی</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectPlaceType(null);
              onSelectTool('voltage_probe');
            }}
            className={`flex items-center gap-2 px-2.5 py-2 rounded text-xs font-medium transition-colors whitespace-nowrap ${
              toolMode === 'voltage_probe'
                ? 'bg-[#E5B84B]/15 text-[#F3C669] border border-[#E5B84B]/60'
                : 'bg-[#1D1D22] text-[#F2EFE9] border border-[#2E2E35] hover:border-[#D4AF37]/40'
            }`}
          >
            <CircleDot className="w-3.5 h-3.5 shrink-0" />
            <span>پروب ولتاژ</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectPlaceType(null);
              onSelectTool('pan');
            }}
            className={`flex items-center gap-2 px-2.5 py-2 rounded text-xs font-medium transition-colors whitespace-nowrap ${
              toolMode === 'pan'
                ? 'bg-[#D4AF37]/15 text-[#F3C669] border border-[#D4AF37]/60'
                : 'bg-[#1D1D22] text-[#F2EFE9] border border-[#2E2E35] hover:border-[#D4AF37]/40'
            }`}
          >
            <Hand className="w-3.5 h-3.5 shrink-0" />
            <span>جابه‌جایی</span>
          </button>
        </div>
      </div>

      {/* Component Library with Category Tabs (scrollable) */}
      <div className="p-2.5 border-b border-[#2E2E35] flex-1 min-h-0 overflow-y-auto">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-[#A09C92]">کتابخانه قطعات</span>
          <span className="text-[11px] text-[#A09C92]">کلیک یا کشیدن</span>
        </div>

        {/* Category Switcher */}
        <div className="grid grid-cols-2 gap-1 p-0.5 mb-2.5 rounded bg-[#111114] border border-[#2E2E35]">
          <button
            type="button"
            onClick={() => setCategory('basic')}
            className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
              category === 'basic'
                ? 'bg-[#1D1D22] text-[#F3C669] border border-[#D4AF37]/45'
                : 'text-[#A09C92] hover:text-[#F2EFE9] border border-transparent'
            }`}
          >
            پایه و منابع
          </button>
          <button
            type="button"
            onClick={() => setCategory('semi_audio')}
            className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
              category === 'semi_audio'
                ? 'bg-[#1D1D22] text-[#F3C669] border border-[#D4AF37]/45'
                : 'text-[#A09C92] hover:text-[#F2EFE9] border border-transparent'
            }`}
          >
            نیمه‌هادی و صوتی
          </button>
        </div>

        <div className={category === 'basic' ? 'grid grid-cols-2 gap-1.5' : 'space-y-1.5'}>
          {activeItems.map((item) => {
            const active = placingType === item.type;
            return (
              <button
                key={item.type}
                type="button"
                draggable={!isRunning}
                disabled={isRunning}
                onDragStart={(e) => handleDragStart(e, item.type)}
                onClick={() => {
                  if (active) {
                    onSelectPlaceType(null);
                    onSelectTool('select');
                  } else {
                    onSelectPlaceType(item.type);
                  }
                }}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded text-[11px] transition-colors border ${
                  active
                    ? 'bg-[#D4AF37]/15 border-[#D4AF37]/65 text-[#F3C669]'
                    : 'bg-[#1D1D22] border-[#2E2E35] text-[#F2EFE9] hover:border-[#D4AF37]/45 hover:bg-[#24242B]'
                } disabled:opacity-45 disabled:cursor-not-allowed`}
              >
                <span className="font-medium truncate">{item.title}</span>
                <span className="font-mono text-[10px] text-[#A09C92] shrink-0 mr-1">
                  {item.symbolTag}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 text-[11px] text-[#A09C92] leading-relaxed">
          {category === 'basic'
            ? 'مدل واقعی دیود (1N4007، شاتکی، زنر)، نوع خازن (ESR)، ترمیستور/LDR و هسته سلف در پنل تنظیمات قابل انتخاب است.'
            : 'نوع ترانزیستور، پل دیود، دیود دوبل شاتکی، پریسِت آپ‌امپ، ترانس و میکروفون در پنل تنظیمات قابل تغییر است.'}
        </div>
      </div>

      {/* Visualization & Canvas Controls */}
      <div className="p-2.5 space-y-1.5 shrink-0 bg-[#141418]">
        <button
          type="button"
          onClick={onToggleCurrentFlow}
          aria-pressed={showCurrentFlow}
          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-xs font-medium border transition-colors ${
            showCurrentFlow
              ? 'bg-[#D4AF37]/15 border-[#D4AF37]/50 text-[#F3C669]'
              : 'bg-[#1D1D22] border-[#2E2E35] text-[#A09C92] hover:border-[#D4AF37]/40 hover:text-[#F2EFE9]'
          }`}
        >
          <span className="flex items-center gap-1.5">
            <ArrowRightLeft className="w-3.5 h-3.5" />
            <span>جهت جریان روی سیم‌ها</span>
          </span>
          <span className="font-mono text-[11px]">{showCurrentFlow ? 'روشن' : 'خاموش'}</span>
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onResetPreset}
            className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-xs bg-[#1D1D22] border border-[#2E2E35] text-[#F2EFE9] hover:border-[#D4AF37]/45 hover:text-[#F3C669] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>بازنشانی</span>
          </button>

          <button
            type="button"
            onClick={onClearCanvas}
            disabled={isRunning}
            className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-xs bg-[#1D1D22] border border-[#2E2E35] text-rose-300 hover:border-rose-500/45 hover:bg-rose-500/10 transition-colors disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>پاک کردن</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
