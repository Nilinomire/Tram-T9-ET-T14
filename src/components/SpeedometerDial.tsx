import React, { useEffect, useRef, useState } from 'react';
import { stepNeedleInertia, type NeedleInertiaState } from '../sim/immersionPhysics';

interface SpeedometerDialProps {
  speedKmh: number;
  limitKmh: number;
  tractionForceKn: number;
  isSlipping: boolean;
  isSliding: boolean;
  isEmergencyBrake: boolean;
  sandingActive: boolean;
  sandReservePct: number;
  brakeMode?: 'NONE' | 'REGEN' | 'DISC' | 'EMERGENCY_TRACK';
  trackBrakesActive?: boolean;
  regenEnergyKwh?: number;
  coasting?: boolean;
  isDualis?: boolean;
}

export const SpeedometerDial: React.FC<SpeedometerDialProps> = React.memo(({
  speedKmh,
  limitKmh,
  tractionForceKn,
  isSlipping,
  isSliding,
  isEmergencyBrake,
  sandingActive,
  sandReservePct,
  brakeMode = 'NONE',
  trackBrakesActive = false,
  regenEnergyKwh = 0,
  coasting = false,
  isDualis = false,
}) => {
  const [displaySpeed, setDisplaySpeed] = useState(speedKmh);
  const [displayTraction, setDisplayTraction] = useState(tractionForceKn);
  const targetRef = useRef({ speed: speedKmh, traction: tractionForceKn });
  const speedStateRef = useRef<NeedleInertiaState>({ value: speedKmh, velocity: 0 });
  const tractionStateRef = useRef<NeedleInertiaState>({ value: tractionForceKn, velocity: 0 });
  const rafRef = useRef<number | null>(null);
  const timingRef = useRef({ lastTs: 0, lastEmit: 0 });

  targetRef.current.speed = speedKmh;
  targetRef.current.traction = tractionForceKn;

  const stepRef = useRef<(now: number) => void>(() => {});
  stepRef.current = (now: number) => {
    const dt = Math.min(0.04, Math.max(0.004, (now - timingRef.current.lastTs) / 1000));
    timingRef.current.lastTs = now;

    // Inertie mécanique réaliste (léger dépassement puis amortissement)
    const nextSpd = stepNeedleInertia(speedStateRef.current, targetRef.current.speed, dt, 138, 14.5);
    const nextTr = stepNeedleInertia(tractionStateRef.current, targetRef.current.traction, dt, 160, 17.5);
    speedStateRef.current = nextSpd;
    tractionStateRef.current = nextTr;

    const settled =
      Math.abs(targetRef.current.speed - nextSpd.value) < 0.05 &&
      Math.abs(nextSpd.velocity) < 0.12 &&
      Math.abs(targetRef.current.traction - nextTr.value) < 0.25 &&
      Math.abs(nextTr.velocity) < 0.5;

    if (!settled) {
      if (now - timingRef.current.lastEmit >= 28) {
        timingRef.current.lastEmit = now;
        setDisplaySpeed(nextSpd.value);
        setDisplayTraction(nextTr.value);
      }
      rafRef.current = window.requestAnimationFrame((t) => stepRef.current(t));
    } else {
      speedStateRef.current = { value: targetRef.current.speed, velocity: 0 };
      tractionStateRef.current = { value: targetRef.current.traction, velocity: 0 };
      setDisplaySpeed(targetRef.current.speed);
      setDisplayTraction(targetRef.current.traction);
      rafRef.current = null;
    }
  };

  useEffect(() => {
    const needsAnim =
      Math.abs(targetRef.current.speed - speedStateRef.current.value) > 0.03 ||
      Math.abs(targetRef.current.traction - tractionStateRef.current.value) > 0.15;
    if (needsAnim && rafRef.current === null) {
      const now = performance.now();
      timingRef.current.lastTs = now;
      timingRef.current.lastEmit = now;
      rafRef.current = window.requestAnimationFrame((t) => stepRef.current(t));
    }
  }, [speedKmh, tractionForceKn]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const maxSpeed = 100;
  const clamped = Math.min(maxSpeed, Math.max(0, displaySpeed));
  // Arc from -220 deg to +40 deg (260 deg span)
  const startAngle = -220;
  const spanAngle = 260;
  const needleAngle = startAngle + (clamped / maxSpeed) * spanAngle;
  const limitAngle = startAngle + (Math.min(maxSpeed, limitKmh) / maxSpeed) * spanAngle;
  const overspeed = displaySpeed > limitKmh + 2;

  const polarToCartesian = (cx: number, cy: number, r: number, angleDeg: number) => {
    const rad = (angleDeg * Math.PI) / 180;
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad),
    };
  };

  const describeArc = (cx: number, cy: number, r: number, a1: number, a2: number) => {
    const p1 = polarToCartesian(cx, cy, r, a1);
    const p2 = polarToCartesian(cx, cy, r, a2);
    const largeArc = a2 - a1 <= 180 ? 0 : 1;
    return `M ${p1.x} ${p1.y} A ${r} ${r} 0 ${largeArc} 1 ${p2.x} ${p2.y}`;
  };

  const ticks = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  const effortPct = Math.min(100, (Math.abs(displayTraction) / 110) * 100);
  const roundedTraction = Math.round(displayTraction);

  return (
    <div
      className={`flex w-[280px] sm:w-[292px] items-center justify-between gap-2.5 rounded-xl border px-3 py-2 ${
        isDualis
          ? 'border-[#00A88F]/35 bg-[#0A1724]'
          : 'border-slate-800 bg-[#0D151E]'
      }`}
    >
      {/* Precision SVG Speedometer */}
      <div className="relative h-[126px] w-[126px] shrink-0 sm:h-[136px] sm:w-[136px]">
        <svg viewBox="0 0 140 140" className="h-full w-full">
          {/* Outer bezel */}
          <circle
            cx="70"
            cy="70"
            r="64"
            fill={isDualis ? '#071118' : '#090F16'}
            stroke={isDualis ? '#114B4F' : '#1E293B'}
            strokeWidth="2"
          />

          {/* Track arc */}
          <path
            d={describeArc(70, 70, 52, startAngle, startAngle + spanAngle)}
            fill="none"
            stroke="#1E293B"
            strokeWidth="6"
            strokeLinecap="round"
          />

          {/* Allowed Speed Arc */}
          <path
            d={describeArc(70, 70, 52, startAngle, limitAngle)}
            fill="none"
            stroke={isDualis ? 'rgba(0, 168, 143, 0.45)' : 'rgba(0, 102, 204, 0.48)'}
            strokeWidth="6"
            strokeLinecap="round"
          />

          {/* Live Speed Progress Arc */}
          {clamped > 0.3 && (
            <path
              d={describeArc(70, 70, 52, startAngle, needleAngle)}
              fill="none"
              stroke={overspeed ? (isDualis ? '#E11D48' : '#EF4444') : isDualis ? '#2DD4BF' : '#38BDF8'}
              strokeWidth="6"
              strokeLinecap="round"
            />
          )}

          {/* Overspeed Danger Zone Arc (Red) */}
          <path
            d={describeArc(70, 70, 52, limitAngle, startAngle + spanAngle)}
            fill="none"
            stroke={isDualis ? 'rgba(200, 16, 46, 0.5)' : 'rgba(239, 68, 68, 0.45)'}
            strokeWidth="6"
            strokeLinecap="round"
          />

          {/* Ticks & Numbers */}
          {ticks.map((val) => {
            const ang = startAngle + (val / maxSpeed) * spanAngle;
            const pOuter = polarToCartesian(70, 70, 56, ang);
            const pInner = polarToCartesian(70, 70, 48, ang);
            const pTxt = polarToCartesian(70, 70, 37.5, ang);
            return (
              <g key={val}>
                <line
                  x1={pInner.x}
                  y1={pInner.y}
                  x2={pOuter.x}
                  y2={pOuter.y}
                  stroke={val > limitKmh ? '#F87171' : '#94A3B8'}
                  strokeWidth="1.8"
                />
                <text
                  x={pTxt.x}
                  y={pTxt.y}
                  fill={val > limitKmh ? '#FCA5A5' : '#CBD5E1'}
                  fontSize="7.8"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                  textAnchor="middle"
                  dominantBaseline="middle"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {/* Limit marker */}
          {(() => {
            const p1 = polarToCartesian(70, 70, 58, limitAngle);
            const p2 = polarToCartesian(70, 70, 45, limitAngle);
            return (
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke="#F59E0B"
                strokeWidth="2.5"
              />
            );
          })()}

          {/* Needle */}
          {(() => {
            const tip = polarToCartesian(70, 70, 48, needleAngle);
            const tail = polarToCartesian(70, 70, 12, needleAngle + 180);
            return (
              <g>
                <line
                  x1={tail.x}
                  y1={tail.y}
                  x2={tip.x}
                  y2={tip.y}
                  stroke={
                    overspeed
                      ? 'rgba(239, 68, 68, 0.28)'
                      : isDualis
                        ? 'rgba(45, 212, 191, 0.28)'
                        : 'rgba(56, 189, 248, 0.28)'
                  }
                  strokeWidth="6"
                  strokeLinecap="round"
                />
                <line
                  x1={tail.x}
                  y1={tail.y}
                  x2={tip.x}
                  y2={tip.y}
                  stroke={overspeed ? '#EF4444' : isDualis ? '#2DD4BF' : '#38BDF8'}
                  strokeWidth="2.8"
                  strokeLinecap="round"
                />
                <circle cx="70" cy="70" r="6" fill="#1E293B" stroke="#94A3B8" strokeWidth="1.5" />
              </g>
            );
          })()}
        </svg>

        {/* Center-bottom digital readout */}
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex flex-col items-center">
          <span
            className={`font-mono-tabular text-xl font-bold leading-none transition-colors duration-150 ${
              overspeed ? 'text-red-400' : 'text-white'
            }`}
          >
            {Math.round(displaySpeed)}
          </span>
          <span className="text-[10px] font-medium text-slate-400">km/h</span>
        </div>
      </div>

      {/* Traction / Brake Effort & Warning Lamps */}
      <div className="flex min-w-[118px] flex-col justify-between gap-2">
        <div>
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="flex items-center gap-1">
              <span>Effort</span>
              {isDualis && (
                <span className="rounded bg-[#00A88F]/20 px-1 py-0.5 font-mono-tabular text-[8px] font-bold text-teal-300">
                  DUALIS
                </span>
              )}
            </span>
            <span
              className={`font-mono-tabular font-semibold transition-colors duration-150 ${
                roundedTraction > 0
                  ? 'text-emerald-400'
                  : roundedTraction < 0
                    ? 'text-amber-400'
                    : 'text-slate-400'
              }`}
            >
              {roundedTraction > 0 ? `+${roundedTraction}` : roundedTraction} kN
            </span>
          </div>
          <div className="mt-1 h-2.5 w-full overflow-hidden rounded-sm bg-slate-800 ring-1 ring-slate-700/60">
            <div
              className={`h-full rounded-sm transition-colors duration-150 ${
                displayTraction >= 0
                  ? 'bg-gradient-to-r from-emerald-600 to-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.55)]'
                  : 'bg-gradient-to-r from-amber-600 to-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.55)]'
              } ${effortPct > 18 ? 'gauge-bar-sheen' : ''}`}
              style={{
                width: `${effortPct}%`,
              }}
            />
          </div>

          {/* Mode freinage / récupération / erre */}
          <div className="mt-1.5 flex items-center justify-end gap-1 font-mono-tabular text-[9px] font-bold">
            <span
              className={`rounded border px-1.5 py-0.5 ${
                trackBrakesActive
                  ? 'border-red-400 bg-red-500/25 text-red-200'
                  : brakeMode === 'REGEN'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : brakeMode === 'DISC'
                      ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                      : coasting
                        ? 'border-sky-500/45 bg-sky-500/15 text-sky-300'
                        : 'border-slate-800 bg-slate-900/70 text-slate-400'
              }`}
              title={`Énergie récupérée : +${regenEnergyKwh.toFixed(2)} kWh`}
            >
              {trackBrakesActive
                ? 'PATINS MAG.'
                : brakeMode === 'REGEN'
                  ? `RÉCUP +${regenEnergyKwh.toFixed(1)}`
                  : brakeMode === 'DISC'
                    ? 'DISQUES'
                    : coasting
                      ? 'ERRE'
                      : 'TRACTION'}
            </span>
          </div>
        </div>

        {/* Driver Diagnostic Lamps */}
        <div className="grid grid-cols-2 gap-1.5 text-[10px] font-semibold">
          <div
            className={`rounded border px-1.5 py-1 text-center transition-colors duration-150 ${
              isSlipping
                ? 'gauge-alert-pulse border-amber-400 bg-amber-500/20 text-amber-300'
                : 'border-slate-800 bg-slate-900/60 text-slate-500'
            }`}
          >
            PATINAGE
          </div>
          <div
            className={`rounded border px-1.5 py-1 text-center transition-colors duration-150 ${
              isSliding
                ? 'gauge-alert-pulse border-red-400 bg-red-500/20 text-red-300'
                : 'border-slate-800 bg-slate-900/60 text-slate-500'
            }`}
          >
            ENRAYAGE
          </div>
          <div
            className={`rounded border px-1.5 py-1 text-center transition-colors duration-150 ${
              sandingActive
                ? 'border-sky-400 bg-sky-500/20 text-sky-300'
                : 'border-slate-800 bg-slate-900/60 text-slate-500'
            }`}
          >
            SABLE {Math.round(sandReservePct)}%
          </div>
          <div
            className={`rounded border px-1.5 py-1 text-center transition-colors duration-150 ${
              isEmergencyBrake
                ? 'gauge-alert-pulse border-red-500 bg-red-600 text-white'
                : 'border-slate-800 bg-slate-900/60 text-slate-500'
            }`}
          >
            FU ACTIF
          </div>
        </div>
      </div>
    </div>
  );
});
