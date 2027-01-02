import React, { useRef } from 'react';
import { computeRotaryAngleDeg, cycleRotaryIndex } from '../../sim/cabPerspectiveMath';
import { triggerHaptic } from '../../sim/hapticUtility';

export interface RotaryKnobOption<T extends string | number = string> {
  value: T;
  label: string;
}

interface RotaryKnobSwitchProps<T extends string | number = string> {
  title: string;
  options: readonly RotaryKnobOption<T>[];
  value: T;
  onChange: (nextValue: T) => void;
  sizePx?: number;
  startDeg?: number;
  endDeg?: number;
  accentColor?: string;
  headerIcon?: React.ReactNode;
  compactLabels?: boolean;
}

/**
 * Sélecteur rotatif 3D cranté (manipulable par clic ou glissement haut/bas/latéral).
 */
export function RotaryKnobSwitch<T extends string | number = string>({
  title,
  options,
  value,
  onChange,
  sizePx = 42,
  startDeg = -115,
  endDeg = 115,
  accentColor = '#38BDF8',
  headerIcon,
  compactLabels = true,
}: RotaryKnobSwitchProps<T>) {
  const dragStartRef = useRef<{ x: number; y: number; startIdx: number; moved: boolean } | null>(null);
  const currentIdx = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );
  const angleDeg = computeRotaryAngleDeg(currentIdx, options.length, startDeg, endDeg);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      startIdx: currentIdx,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStartRef.current;
    if (!drag) return;
    e.stopPropagation();
    const dx = e.clientX - drag.x;
    const dy = drag.y - e.clientY;
    const deltaPx = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    if (Math.abs(deltaPx) > 10) {
      drag.moved = true;
      const stepDelta = Math.round(deltaPx / 22);
      const clampedIdx = Math.max(0, Math.min(options.length - 1, drag.startIdx + stepDelta));
      const nextOpt = options[clampedIdx];
      if (nextOpt && nextOpt.value !== value) {
        triggerHaptic('CONTROL');
        onChange(nextOpt.value);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStartRef.current;
    dragStartRef.current = null;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }
    if (!drag?.moved) {
      const nextIdx = cycleRotaryIndex(currentIdx, options.length, 1);
      const nextOpt = options[nextIdx];
      if (nextOpt) {
        triggerHaptic('CONTROL');
        onChange(nextOpt.value);
      }
    }
  };

  const ringRadius = sizePx * 0.5 + 8;

  return (
    <div
      className="flex flex-col items-center gap-0.5 select-none"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {headerIcon && <div className="flex items-center gap-1 text-slate-200">{headerIcon}</div>}

      <div
        className="relative flex items-center justify-center"
        style={{ width: sizePx + 22, height: sizePx + 14 }}
      >
        {/* Radial step tick marks */}
        {options.map((opt, idx) => {
          const deg = computeRotaryAngleDeg(idx, options.length, startDeg, endDeg) - 90;
          const rad = (deg * Math.PI) / 180;
          const tx = Math.cos(rad) * ringRadius;
          const ty = Math.sin(rad) * ringRadius;
          const isActive = idx === currentIdx;
          return (
            <span
              key={String(opt.value)}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 font-mono-tabular text-[7.5px] font-bold leading-none transition-colors"
              style={{
                left: `calc(50% + ${tx.toFixed(1)}px)`,
                top: `calc(52% + ${ty.toFixed(1)}px)`,
                color: isActive ? accentColor : '#94A3B8',
              }}
            >
              {compactLabels ? opt.label : '•'}
            </span>
          );
        })}

        <button
          type="button"
          aria-label={`${title} (${options[currentIdx]?.label ?? value})`}
          title={`${title} : ${options[currentIdx]?.label ?? value} (cliquer ou glisser)`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            dragStartRef.current = null;
          }}
          onContextMenu={(e) => e.preventDefault()}
          className="relative flex cursor-pointer touch-none items-center justify-center rounded-full border border-slate-600/80 shadow-[0_3px_6px_rgba(0,0,0,0.65),inset_0_1px_1px_rgba(255,255,255,0.2)] transition-transform active:scale-95"
          style={{
            width: sizePx,
            height: sizePx,
            background:
              'radial-gradient(circle at 35% 30%, #374151 0%, #1E293B 55%, #0F172A 100%)',
          }}
        >
          {/* Ribbed metallic outer collar */}
          <span className="pointer-events-none absolute inset-[3px] rounded-full border border-slate-500/40 bg-[#111827]" />

          {/* Rotating pointer bar */}
          <span
            className="pointer-events-none absolute inset-[4px] flex items-start justify-center transition-transform duration-150 ease-out"
            style={{ transform: `rotate(${angleDeg}deg)` }}
          >
            <span
              className="mt-[2px] h-[48%] w-[5px] rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
              style={{
                background: `linear-gradient(180deg, #F8FAFC 0%, ${accentColor} 45%, #334155 100%)`,
              }}
            />
          </span>
        </button>
      </div>

      <span className="font-mono-tabular text-[8px] font-bold uppercase tracking-wider text-slate-300/90 leading-none">
        {title}
      </span>
    </div>
  );
}
