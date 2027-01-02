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
  const trackH = compact ? 132 : 162;

  return (
    <div
      className="flex flex-col items-center gap-1 select-none"
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Metallic engraved plate framing the slotted track */}
      <div
        className="relative flex items-center gap-1.5 rounded-lg border border-slate-600/80 bg-gradient-to-b from-[#232F43] via-[#1B2536] to-[#141C29] px-2 py-1.5 shadow-[inset_0_2px_5px_rgba(0,0,0,0.65),0_2px_4px_rgba(0,0,0,0.5)]"
      >
        {/* Left engraved rail scale marks */}
        <div
          className="flex flex-col justify-between py-1 text-right font-mono-tabular text-[7px] font-bold tracking-wider text-slate-300"
          style={{ height: trackH }}
        >
          <span className="text-emerald-300">TRACTION</span>
          <span className="text-slate-400">─</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (isEmergencyBrake) onReleaseEmergency();
              if (throttleCommand !== 0) triggerHaptic('NEUTRAL');
              onSetCommand(0);
            }}
            className="cursor-pointer rounded bg-slate-800/80 px-1 py-0.5 text-[7px] font-extrabold text-slate-100 hover:bg-slate-700"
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
          className="relative w-12 cursor-ns-resize touch-none rounded-md border border-slate-700/80 bg-[#0A0F17] shadow-[inset_0_2px_8px_rgba(0,0,0,0.9)] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70"
        >
          {/* Central black guide slot */}
          <div className="pointer-events-none absolute inset-y-2 left-1/2 w-2.5 -translate-x-1/2 rounded-full border border-slate-800 bg-[#04070B]" />

          {/* Neutral horizontal crosshair notch */}
          <div
            className="pointer-events-none absolute inset-x-1.5 h-[2px] bg-slate-500/70"
            style={{ top: '45.5%' }}
          />

          {/* Bottom red emergency detent zone */}
          <div className="pointer-events-none absolute inset-x-1.5 bottom-1 h-2.5 rounded-sm bg-red-600/35 ring-1 ring-red-500/60" />

          {/* Chrome shaft connecting handle to slot */}
          <div
            className="pointer-events-none absolute left-1/2 w-2 -translate-x-1/2 rounded-full bg-gradient-to-r from-slate-400 via-slate-100 to-slate-500 shadow"
            style={{
              top: `${Math.min(45.5, handleRatio * 100)}%`,
              height: `${Math.abs(handleRatio * 100 - 45.5)}%`,
            }}
          />

          {/* Petrol-Teal 3D T-Handle Grip matching reference image */}
          <div
            className="pointer-events-none absolute left-1/2 flex w-[52px] -translate-x-1/2 -translate-y-1/2 flex-col items-center transition-[top] duration-75 ease-out"
            style={{ top: `${Math.max(8, Math.min(93, handleRatio * 100))}%` }}
          >
            {/* Ergonomic T-head */}
            <div
              className={`flex h-6 w-full items-center justify-center rounded-full border shadow-[0_5px_10px_rgba(0,0,0,0.75),inset_0_2px_3px_rgba(255,255,255,0.28)] ${
                isEmergencyBrake
                  ? 'border-red-300 bg-gradient-to-b from-red-500 to-red-800 text-white'
                  : tractionEngaging && throttleCommand > 0.03
                    ? 'border-amber-200 bg-gradient-to-b from-amber-400 to-amber-700 text-slate-950'
                    : isDualis
                      ? 'border-teal-300/80 bg-gradient-to-b from-[#2A8A96] via-[#1B6470] to-[#0F3F49] text-white'
                      : 'border-cyan-300/70 bg-gradient-to-b from-[#2E8294] via-[#1D5D6D] to-[#113B47] text-white'
              }`}
            >
              <span className="font-mono-tabular text-[9px] font-black tracking-tight drop-shadow">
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
