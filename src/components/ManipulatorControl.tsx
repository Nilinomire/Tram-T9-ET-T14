import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, OctagonAlert } from 'lucide-react';
import { triggerHaptic } from '../sim/hapticUtility';
import { computeDriverMicroMotion } from '../sim/immersionPhysics';

interface ManipulatorControlProps {
  throttleCommand: number; // -1..+1 continuous
  isEmergencyBrake: boolean;
  onSetCommand: (cmd: number) => void;
  onEmergencyBrake: () => void;
  onReleaseEmergency: () => void;
  isDualis?: boolean;
  speedKmh?: number;
  tractionEngaging?: boolean;
}

export const ManipulatorControl: React.FC<ManipulatorControlProps> = React.memo(({
  throttleCommand,
  isEmergencyBrake,
  onSetCommand,
  onEmergencyBrake,
  onReleaseEmergency,
  isDualis = false,
  speedKmh = 0,
  tractionEngaging = false,
}) => {
  const [jitter, setJitter] = useState({ x: 0, y: 0 });
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const cmdRef = useRef(throttleCommand);
  cmdRef.current = throttleCommand;
  const speedRef = useRef(speedKmh);
  speedRef.current = speedKmh;
  useEffect(() => {
    let timerId: number | null = null;
    const tick = () => {
      const m = computeDriverMicroMotion({
        timeSec: performance.now() * 0.001,
        throttleAbs: Math.abs(cmdRef.current),
        speedKmh: Math.abs(speedRef.current),
      });
      setJitter({ x: m.leverJitterX, y: m.leverJitterY + m.breathY * 0.35 });
    };
    tick();
    timerId = window.setInterval(tick, 90);
    return () => {
      if (timerId !== null) window.clearInterval(timerId);
    };
  }, []);
  const rampTimerRef = useRef<number | null>(null);
  const pendingYRef = useRef<number | null>(null);
  const moveRafRef = useRef<number | null>(null);

  const stopRamp = () => {
    if (rampTimerRef.current !== null) {
      window.clearInterval(rampTimerRef.current);
      rampTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopRamp();
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current);
        moveRafRef.current = null;
      }
    };
  }, []);

  const startRamp = (deltaPerTick: number) => {
    stopRamp();
    const applyStep = () => {
      const prev = cmdRef.current;
      const next = Math.max(-1, Math.min(1, prev + deltaPerTick));
      const clean = Math.abs(next) < 0.03 ? 0 : next;
      const prevPct = Math.round(prev * 100);
      const currPct = Math.round(clean * 100);

      if (prev !== clean) {
        if (prev !== 0 && clean === 0) {
          triggerHaptic('NEUTRAL');
        } else {
          const notches = [-100, -80, -60, -40, -20, 20, 40, 60, 80, 100];
          for (const n of notches) {
            if ((prevPct < n && currPct >= n) || (prevPct > n && currPct <= n)) {
              triggerHaptic('NOTCH');
              break;
            }
          }
        }
      }
      onSetCommand(clean);
    };
    applyStep();
    rampTimerRef.current = window.setInterval(applyStep, 45);
  };

  const updateFromPointerY = (clientY: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = (clientY - rect.top) / rect.height; // 0 = top (+1), 1 = bottom (-1)
    const cmd = Math.max(-1, Math.min(1, 1 - ratio * 2));
    // Micro-zone neutre souple pour garder un contrôle parfaitement progressif et fluide
    const smooth = Math.abs(cmd) < 0.035 ? 0 : cmd;
    const prev = cmdRef.current;
    if (prev !== smooth) {
      const prevPct = Math.round(prev * 100);
      const currPct = Math.round(smooth * 100);

      if (prev !== 0 && smooth === 0) {
        triggerHaptic('NEUTRAL');
      } else {
        const notches = [-100, -80, -60, -40, -20, 20, 40, 60, 80, 100];
        for (const n of notches) {
          if ((prevPct < n && currPct >= n) || (prevPct > n && currPct <= n)) {
            triggerHaptic('NOTCH');
            break;
          }
        }
      }
    }
    onSetCommand(smooth);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromPointerY(e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    pendingYRef.current = e.clientY;
    if (moveRafRef.current !== null) return;
    moveRafRef.current = window.requestAnimationFrame(() => {
      moveRafRef.current = null;
      if (!draggingRef.current || pendingYRef.current === null) return;
      const y = pendingYRef.current;
      pendingYRef.current = null;
      updateFromPointerY(y);
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    pendingYRef.current = null;
    if (moveRafRef.current !== null) {
      window.cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }
  };

  const pctFromTop = ((1 - throttleCommand) / 2) * 100;
  const pctVal = Math.round(throttleCommand * 100);

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      className={`cockpit-touch flex select-none items-stretch gap-3 rounded-xl border p-2.5 ${
        isDualis
          ? 'border-[#00A88F]/35 bg-[#0A1724]'
          : 'border-slate-800 bg-[#0D151E]'
      }`}
    >
      {/* Grand Manipulateur Traction / Freinage Fluide et Continu */}
      <div className="flex flex-col items-center gap-1">
        <span
          className={`text-[10px] font-bold tracking-wide ${
            isDualis ? 'text-teal-300' : 'text-emerald-400'
          }`}
        >
          {isDualis ? 'TRACTION / V' : 'TRACTION +'}
        </span>
        <div
          ref={trackRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onContextMenu={(e) => e.preventDefault()}
          onDragStart={(e) => e.preventDefault()}
          className={`relative h-[138px] w-20 cursor-ns-resize touch-none select-none rounded-xl border sm:h-[152px] sm:w-24 ${
            isDualis
              ? 'border-[#164E52] bg-[#060E14]'
              : 'border-slate-700 bg-[#080D13]'
          }`}
          role="slider"
          aria-label="Manipulateur fluide traction et freinage"
          aria-valuemin={-100}
          aria-valuemax={100}
          aria-valuenow={pctVal}
        >
          {/* Ligne centrale neutre */}
          <div
            className={`absolute inset-x-1.5 top-1/2 h-[2px] -translate-y-1/2 ${
              isDualis ? 'bg-teal-400/60' : 'bg-slate-500/70'
            }`}
          />

          {/* Remplissage Traction progressif */}
          {throttleCommand > 0 && (
            <div
              className={`absolute inset-x-2.5 rounded-t-md transition-[top,bottom] duration-75 ease-out ${
                isDualis
                  ? 'bg-[#00A88F]/45 shadow-[0_0_10px_rgba(0,168,143,0.4)]'
                  : 'bg-emerald-500/40 shadow-[0_0_10px_rgba(16,185,129,0.35)]'
              }`}
              style={{
                top: `${pctFromTop}%`,
                bottom: '50%',
              }}
            />
          )}

          {/* Remplissage Freinage progressif */}
          {throttleCommand < 0 && (
            <div
              className="absolute inset-x-2.5 rounded-b-md bg-amber-500/45 shadow-[0_0_10px_rgba(245,158,11,0.35)] transition-[top,bottom] duration-75 ease-out"
              style={{
                top: '50%',
                bottom: `${100 - pctFromTop}%`,
              }}
            />
          )}

          {/* Graduations fines visuelles (sans crans forcés) */}
          {[-0.75, -0.5, -0.25, 0.25, 0.5, 0.75].map((g) => (
            <div
              key={g}
              className="pointer-events-none absolute inset-x-4 h-[1px] bg-slate-700/60"
              style={{ top: `${((1 - g) / 2) * 100}%` }}
            />
          ))}

          {/* Poignée ergonomique grand format */}
          <div
            className={`pointer-events-none absolute left-1 right-1 flex h-8 -translate-y-1/2 items-center justify-center rounded-lg border-2 text-xs font-bold shadow-md transition-[top,background-color,border-color] duration-75 ease-out ${
              isEmergencyBrake
                ? isDualis
                  ? 'border-rose-300 bg-[#C8102E] text-white'
                  : 'border-red-400 bg-red-600 text-white'
                  : throttleCommand > 0.03
                    ? tractionEngaging
                      ? 'border-amber-200 bg-amber-500 text-slate-950'
                      : isDualis
                        ? 'border-teal-200 bg-[#00A88F] text-slate-950'
                        : 'border-emerald-300 bg-emerald-600 text-white'
                    : throttleCommand < -0.03
                      ? 'border-amber-300 bg-amber-600 text-slate-950'
                      : 'border-slate-300 bg-slate-200 text-slate-950'
            }`}
            style={{
              top: `${Math.max(11, Math.min(89, pctFromTop))}%`,
              transform: `translate(${jitter.x.toFixed(2)}px, calc(-50% + ${jitter.y.toFixed(2)}px))`,
            }}
          >
            <span className="font-mono-tabular">
              {tractionEngaging && throttleCommand > 0.03
                ? '…'
                : pctVal > 0
                  ? `+${pctVal}%`
                  : `${pctVal}%`}
            </span>
          </div>
        </div>
        <span className="text-[10px] font-bold tracking-wide text-amber-400">
          {isDualis ? 'FREIN' : 'FREIN −'}
        </span>
      </div>

      {/* Boutons d'ajustement progressif continu (maintien fluide) + Neutre */}
      <div className="flex flex-col justify-between gap-1.5">
        <button
          type="button"
          onPointerDown={() => startRamp(0.05)}
          onPointerUp={stopRamp}
          onPointerLeave={stopRamp}
          onPointerCancel={stopRamp}
          onContextMenu={(e) => e.preventDefault()}
          aria-label="Augmenter la traction progressivement"
          className={`flex min-h-[48px] min-w-[56px] touch-none select-none items-center justify-center rounded-xl border transition active:scale-95 ${
            isDualis
              ? 'border-teal-500/45 bg-teal-500/15 text-teal-200 hover:bg-teal-500/25'
              : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
          }`}
        >
          <ChevronUp className="h-6 w-6 pointer-events-none" />
        </button>

        <button
          type="button"
          onClick={() => {
            if (throttleCommand !== 0) triggerHaptic('NEUTRAL');
            onSetCommand(0);
          }}
          onContextMenu={(e) => e.preventDefault()}
          className="flex min-h-[42px] min-w-[56px] touch-none select-none items-center justify-center rounded-xl border border-slate-700 bg-slate-800/85 px-2 text-xs font-bold text-slate-100 transition active:scale-95 hover:bg-slate-700"
        >
          Neutre
        </button>

        <button
          type="button"
          onPointerDown={() => startRamp(-0.05)}
          onPointerUp={stopRamp}
          onPointerLeave={stopRamp}
          onPointerCancel={stopRamp}
          onContextMenu={(e) => e.preventDefault()}
          aria-label="Freiner progressivement"
          className="flex min-h-[48px] min-w-[56px] touch-none select-none items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300 transition active:scale-95 hover:bg-amber-500/25"
        >
          <ChevronDown className="h-6 w-6 pointer-events-none" />
        </button>
      </div>

      {/* Bouton Arrêt d'Urgence (FU) */}
      <div className="flex flex-col justify-center">
        {isEmergencyBrake ? (
          <button
            type="button"
            onClick={() => {
              triggerHaptic('VALIDATION');
              onReleaseEmergency();
            }}
            onContextMenu={(e) => e.preventDefault()}
            className="flex h-full min-h-[138px] min-w-[68px] touch-none select-none flex-col items-center justify-center gap-1 rounded-xl border-2 border-amber-400 bg-amber-500/20 px-2 text-center text-xs font-bold text-amber-200 transition active:scale-95 sm:min-h-[152px]"
          >
            <OctagonAlert className="h-7 w-7 text-amber-400 pointer-events-none" />
            <span>Réarmer</span>
            <span>FU</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              triggerHaptic('EMERGENCY');
              onEmergencyBrake();
            }}
            onContextMenu={(e) => e.preventDefault()}
            className={`flex h-full min-h-[138px] min-w-[68px] touch-none select-none flex-col items-center justify-center gap-1 rounded-xl border-2 px-2 text-center text-xs font-bold text-white shadow-lg transition active:scale-95 sm:min-h-[152px] ${
              isDualis
                ? 'border-rose-300/80 bg-[#C8102E] hover:bg-rose-600'
                : 'border-red-400/70 bg-red-600 hover:bg-red-500'
            }`}
          >
            <OctagonAlert className="h-7 w-7 pointer-events-none" />
            <span>ARRÊT</span>
            <span>URGENCE</span>
          </button>
        )}
      </div>
    </div>
  );
});
