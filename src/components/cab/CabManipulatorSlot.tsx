import React, { useEffect, useRef } from 'react';
import {
  commandToHandleRatio,
  detectManipulatorHaptic,
  mapManipulatorPointerToCommand,
} from '../../sim/cabPerspectiveMath';
import { triggerHaptic } from '../../sim/hapticUtility';

interface CabManipulatorSlotProps {
  throttleCommand: number;
  isEmergencyBrake: boolean;
  tractionEngaging?: boolean;
  isDualis?: boolean;
  onSetCommand: (cmd: number) => void;
  onEmergencyBrake: () => void;
  onReleaseEmergency: () => void;
  compact?: boolean;
}

/**
 * Manipulateur principal de traction/freinage à glissière verticale,
 * fidèle à la poignée bleu pétrole/vert-de-gris en T du poste de conduite Citadis/Dualis.
 */
export const CabManipulatorSlot: React.FC<CabManipulatorSlotProps> = React.memo(({
  throttleCommand,
  isEmergencyBrake,
  tractionEngaging = false,
  isDualis = false,
  onSetCommand,
  onEmergencyBrake,
  onReleaseEmergency,
  compact = false,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const cmdRef = useRef(throttleCommand);
  cmdRef.current = throttleCommand;
  const moveRafRef = useRef<number | null>(null);
  const pendingYRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current);
      }
    };
  }, []);

  const applyPointerY = (clientY: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const res = mapManipulatorPointerToCommand({
      pointerY: clientY,
      trackTop: rect.top,
      trackHeight: rect.height,
    });
    const haptic = detectManipulatorHaptic(
      cmdRef.current,
      res.command,
      res.triggerEmergency && !isEmergencyBrake
    );
    if (haptic) triggerHaptic(haptic);

    if (res.triggerEmergency) {
      if (!isEmergencyBrake) onEmergencyBrake();
    } else {
      if (isEmergencyBrake && res.command > -0.8) {
        onReleaseEmergency();
      }
      onSetCommand(res.command);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    applyPointerY(e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    pendingYRef.current = e.clientY;
    if (moveRafRef.current !== null) return;
    moveRafRef.current = window.requestAnimationFrame(() => {
      moveRafRef.current = null;
      if (!draggingRef.current || pendingYRef.current === null) return;
      const y = pendingYRef.current;
      pendingYRef.current = null;
      applyPointerY(y);
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (moveRafRef.current !== null) {
      window.cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }
    if (draggingRef.current && pendingYRef.current !== null) {
      const finalY = pendingYRef.current;
      pendingYRef.current = null;
      applyPointerY(finalY);
    }
    draggingRef.current = false;
    pendingYRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (e.key === 'ArrowUp') next = Math.min(1, cmdRef.current + 0.15);
    else if (e.key === 'ArrowDown') next = Math.max(-1, cmdRef.current - 0.15);
    else if (e.key === 'Home') next = 1;
    else if (e.key === 'End') next = -1;
    else if (e.key === '0') next = 0;
    if (next !== null) {
      e.preventDefault();
      e.stopPropagation();
      if (isEmergencyBrake && next > -0.8) onReleaseEmergency();
      onSetCommand(Number(next.toFixed(2)));
    }
  };

  const handleRatio = commandToHandleRatio(throttleCommand, isEmergencyBrake);
  const pctVal = Math.round(throttleCommand * 100);
  const trackH = compact ? 132 : 148;

  return (
    <div
      className="flex flex-col items-center gap-1 select-none"
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Recessed heavy brushed-metal engraved plate anchored in the 3D desk */}
      <div
        className="relative flex items-center gap-2 rounded-xl border-2 border-slate-500/75 bg-gradient-to-b from-[#1D283B] via-[#151E2C] to-[#0D131D] px-2.5 py-2 shadow-[inset_0_4px_10px_rgba(0,0,0,0.85),0_1px_0_rgba(255,255,255,0.16)]"
      >
        {/* Left engraved rail scale marks */}
        <div
          className="flex flex-col justify-between py-1 text-right font-mono-tabular text-[8px] font-extrabold tracking-wider text-slate-200"
          style={{ height: trackH }}
        >
          <span className="text-emerald-300">TRACTION</span>
          <span className="text-slate-500">──</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (isEmergencyBrake) onReleaseEmergency();
              if (throttleCommand !== 0) triggerHaptic('NEUTRAL');
              onSetCommand(0);
            }}
            className="cursor-pointer rounded border border-slate-600/80 bg-slate-800/90 px-1.5 py-0.5 text-[7.5px] font-extrabold text-slate-100 hover:bg-slate-700"
            title="Ramener au Neutre (erre)"
          >
            NEUTRE
          </button>
          <span className="text-amber-300">FREIN</span>
          <span className="text-red-400">URGENCE</span>
        </div>

        {/* Slotted Mechanical Track */}
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label="Manipulateur principal Traction / Freinage"
          aria-valuemin={-100}
          aria-valuemax={100}
          aria-valuenow={pctVal}
          aria-valuetext={`${pctVal}%`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={handleKeyDown}
          style={{ height: trackH }}
          className={`relative cursor-ns-resize touch-none rounded-lg border-2 border-slate-700/90 bg-[#070B11] shadow-[inset_0_4px_12px_rgba(0,0,0,0.95)] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70 ${
            compact ? 'w-14' : 'w-16'
          }`}
        >
          {/* Central black guide slot */}
          <div className="pointer-events-none absolute inset-y-2.5 left-1/2 w-3.5 -translate-x-1/2 rounded-full border border-slate-800 bg-[#020408] shadow-[inset_0_2px_6px_rgba(0,0,0,1)]" />

          {/* Neutral horizontal crosshair notch */}
          <div
            className="pointer-events-none absolute inset-x-1.5 h-[2.5px] bg-slate-400/80"
            style={{ top: '45.5%' }}
          />

          {/* Bottom red emergency detent zone */}
          <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 h-3 rounded-sm bg-red-600/40 ring-1 ring-red-500/70" />

          {/* Chrome shaft connecting handle to slot */}
          <div
            className="pointer-events-none absolute left-1/2 w-2.5 -translate-x-1/2 rounded-full bg-gradient-to-r from-slate-500 via-slate-100 to-slate-600 shadow-md"
            style={{
              top: `${Math.min(45.5, handleRatio * 100)}%`,
              height: `${Math.abs(handleRatio * 100 - 45.5)}%`,
            }}
          />

          {/* Oversized Petrol-Teal 3D T-Handle Grip */}
          <div
            className={`pointer-events-none absolute left-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center transition-[top] duration-75 ease-out ${
              compact ? 'w-[62px]' : 'w-[76px]'
            }`}
            style={{ top: `${Math.max(8, Math.min(93, handleRatio * 100))}%` }}
          >
            {/* Ergonomic T-head with heavy drop shadow inside slot */}
            <div
              className={`flex w-full items-center justify-center rounded-full border-2 shadow-[0_7px_14px_rgba(0,0,0,0.85),inset_0_2px_4px_rgba(255,255,255,0.34)] ${
                compact ? 'h-7' : 'h-9'
              } ${
                isEmergencyBrake
                  ? 'border-red-300 bg-gradient-to-b from-red-500 via-red-600 to-red-900 text-white'
                  : tractionEngaging && throttleCommand > 0.03
                    ? 'border-amber-200 bg-gradient-to-b from-amber-300 via-amber-500 to-amber-800 text-slate-950'
                    : isDualis
                      ? 'border-teal-300/85 bg-gradient-to-b from-[#33A0AD] via-[#1C6B78] to-[#0E3C46] text-white'
                      : 'border-cyan-300/80 bg-gradient-to-b from-[#3594A8] via-[#1F6575] to-[#0F3944] text-white'
              }`}
            >
              <span className="font-mono-tabular text-[11px] font-black tracking-tight drop-shadow">
                {isEmergencyBrake
                  ? 'URG'
                  : tractionEngaging && throttleCommand > 0.03
                    ? '…'
                    : pctVal > 0
                      ? `+${pctVal}`
                      : `${pctVal}`}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
