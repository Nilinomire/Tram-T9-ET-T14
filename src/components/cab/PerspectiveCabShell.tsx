import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Camera,
  ChevronRight,
  DoorClosed,
  DoorOpen,
  Fan,
  Flame,
  Lightbulb,
  Lock,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Sun,
  Unlock,
  Volume2,
  Wind,
  Zap,
} from 'lucide-react';
import { audioEngine } from '../../sim/audioEngine';
import { computeEffortGaugeState } from '../../sim/cabPerspectiveMath';
import { triggerHaptic } from '../../sim/hapticUtility';
import { stepNeedleInertia, type NeedleInertiaState } from '../../sim/immersionPhysics';
import {
  DoorSide,
  PlayerServiceMode,
  SimulationSnapshot,
} from '../../sim/types';
import { DoorSynopticPanel } from '../DoorSynopticPanel';
import { SAEIVPanel } from '../SAEIVPanel';
import {
  EmergencyMushroomButton,
  RoundCabPushButton,
  SquareCabSwitch,
} from './CabIlluminatedSwitches';
import { CabManipulatorSlot } from './CabManipulatorSlot';
import { RotaryKnobSwitch } from './RotaryKnobSwitch';

interface PerspectiveCabShellProps {
  snapshot: SimulationSnapshot;
  overlayTransformRef: React.RefObject<HTMLDivElement | null>;
  deskTransformRef: React.RefObject<HTMLDivElement | null>;
  sideCamCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  sideCamCollapsed: boolean;
  onToggleSideCamCollapsed: (collapsed: boolean) => void;
  mirrorSideOverride: 'AUTO' | 'LEFT' | 'RIGHT';
  onCycleMirrorSide: () => void;
  isDockedAtPlatform: boolean;
  expectedPlatformSide: DoorSide | null;
  currentSpeedLimitKmh: number;
  upcomingSpeedLimit: { limitKmh: number; distanceM: number } | null;
  approxScheduleMin: number;
  approxScheduleStr: string;
  distToStationM: number;
  isProvisionalActive: boolean;
  terminusName: string;
  saeivFocusSeq: number;
  activeRadioIncident: boolean;
  canCallPcc: boolean;
  // Engine action callbacks
  onSetCommand: (cmd: number) => void;
  onEmergencyBrake: () => void;
  onReleaseEmergency: () => void;
  onPressDoorSide: (side: DoorSide) => void;
  onForceOpenSideDoors: (side: DoorSide) => void;
  onToggleDoorOpenMode: () => void;
  onToggleDoorAutoClose: () => void;
  onForceCloseDoors: () => void;
  onToggleSingleCabDoor: (side: DoorSide) => void;
  onSetReverser: (pos: 'AV' | 'N' | 'AR') => void;
  onSetCabLightLevel: (lvl: 0 | 1 | 2) => void;
  onSetSaloonLightLevel: (lvl: 0 | 1 | 2) => void;
  onSetHvacMode: (mode: 'OFF' | 'AC' | 'VENT' | 'HEAT') => void;
  onToggleSanding: () => void;
  onCycleWipers: () => void;
  onTriggerWasher: () => void;
  onToggleDefogger: () => void;
  onToggleHeadlights: () => void;
  onToggleHighBeams: () => void;
  onAckVacma: () => void;
  onCallOrFocusPcc: () => void;
  onRingGong: () => void;
  onSoundHorn: () => void;
  onSetCruiseKmh: (kmh: number | null) => void;
  onToggleVoltageMode: () => void;
  onResetCircuitBreaker: () => void;
  onTogglePmrRamp: () => void;
  onPlayAnnouncement: (presetId: string) => void;
  onResolveIncident: (optionId: string) => void;
  onCallPcc: () => void;
  onRequestPriority: () => void;
  onReportCrowd: () => void;
  onAckPccHold: () => void;
  onDismissPccPaceNotice: () => void;
  onAccidentEvacuate: () => void;
  onAccidentChooseRemoval: (mode: 'HLP_DEPOT' | 'TOW_DEPOT' | 'SIDING_CLEAR') => void;
  onAccidentClear: () => void;
  onAccidentCancelHlp: () => void;
  onSetServiceMode: (mode: PlayerServiceMode) => void;
  onCollisionCallPcc: () => void;
  onCollisionAnnounce: () => void;
  onCollisionCut750v: () => void;
  onCollisionFinishMission: () => void;
  onToggleCabBulkheadDoor: (cab: 'A' | 'B') => void;
}

function polarToXY(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx: number, cy: number, r: number, a1: number, a2: number) {
  const p1 = polarToXY(cx, cy, r, a1);
  const p2 = polarToXY(cx, cy, r, a2);
  const largeArc = a2 - a1 <= 180 ? 0 : 1;
  return `M ${p1.x} ${p1.y} A ${r} ${r} 0 ${largeArc} 1 ${p2.x} ${p2.y}`;
}

export const PerspectiveCabShell: React.FC<PerspectiveCabShellProps> = React.memo((props) => {
  const {
    snapshot,
    overlayTransformRef,
    deskTransformRef,
    sideCamCanvasRef,
    sideCamCollapsed,
    onToggleSideCamCollapsed,
    mirrorSideOverride,
    onCycleMirrorSide,
    isDockedAtPlatform,
    expectedPlatformSide,
    currentSpeedLimitKmh,
    upcomingSpeedLimit,
    approxScheduleMin,
    approxScheduleStr,
    distToStationM,
    isProvisionalActive,
    terminusName,
    saeivFocusSeq,
    activeRadioIncident,
    canCallPcc,
  } = props;

  const { tram, nextStationIndex, stations, atPlatformStation } = snapshot;
  const nextStation = stations[nextStationIndex] ?? stations[stations.length - 1];
  const isT14 = snapshot.lineId === 'T14';

  // Responsive scale for the 1240px perspective desk so desktop and mobile landscape keep exact proportions
  const [deskScale, setDeskScale] = useState(1);
  const [isCompactViewport, setIsCompactViewport] = useState(false);

  useEffect(() => {
    const updateScale = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isShortLandscape = vh < 480;
      const scaleW = (vw - 12) / 1240;
      const scaleH = isShortLandscape ? (vh - 44) / 720 : (vh - 48) / 620;
      const nextScale = Math.max(
        0.42,
        Math.min(1.08, Math.min(scaleW, scaleH * (isShortLandscape ? 1.06 : 1.18)))
      );
      setDeskScale(Number(nextScale.toFixed(3)));
      setIsCompactViewport(vw < 980 || vh < 520);
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, []);

  // Smooth analog speedometer & effort dial needles
  const [needleSpeed, setNeedleSpeed] = useState(tram.speedKmh);
  const [needleTraction, setNeedleTraction] = useState(tram.tractionForceKn);
  const targetRef = useRef({ speed: tram.speedKmh, traction: tram.tractionForceKn });
  const speedStateRef = useRef<NeedleInertiaState>({ value: tram.speedKmh, velocity: 0 });
  const tractionStateRef = useRef<NeedleInertiaState>({ value: tram.tractionForceKn, velocity: 0 });
  const rafRef = useRef<number | null>(null);
  const timingRef = useRef({ lastTs: 0, lastEmit: 0 });
  targetRef.current.speed = tram.speedKmh;
  targetRef.current.traction = tram.tractionForceKn;

  const stepRef = useRef<(now: number) => void>(() => {});
  stepRef.current = (now: number) => {
    const dt = Math.min(0.04, Math.max(0.004, (now - timingRef.current.lastTs) / 1000));
    timingRef.current.lastTs = now;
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
        setNeedleSpeed(nextSpd.value);
        setNeedleTraction(nextTr.value);
      }
      rafRef.current = window.requestAnimationFrame((t) => stepRef.current(t));
    } else {
      speedStateRef.current = { value: targetRef.current.speed, velocity: 0 };
      tractionStateRef.current = { value: targetRef.current.traction, velocity: 0 };
      setNeedleSpeed(targetRef.current.speed);
      setNeedleTraction(targetRef.current.traction);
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
  }, [tram.speedKmh, tram.tractionForceKn]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // Nighttime cab dimming driven by time of day & cabLightLevel rotary dial
  const hDec = snapshot.currentHourDecimal;
  const nightBlend = hDec >= 20 || hDec < 6 ? 1 : hDec >= 18 ? (hDec - 18) / 2 : hDec < 8 ? (8 - hDec) / 2 : 0;
  const darkFactor = Math.max(nightBlend, snapshot.tunnelFactor ?? 0);
  const cabLightLvl = tram.cabLightLevel ?? 1;
  const deskBrightness = Math.max(
    0.58,
    Math.min(1.06, 1 - darkFactor * (cabLightLvl === 0 ? 0.34 : cabLightLvl === 1 ? 0.18 : 0.05))
  );

  // Speedometer geometry
  const maxSpeed = 100;
  const clampedSpd = Math.min(maxSpeed, Math.max(0, needleSpeed));
  const startAngle = -225;
  const spanAngle = 270;
  const needleAngle = startAngle + (clampedSpd / maxSpeed) * spanAngle;
  const limitAngle = startAngle + (Math.min(maxSpeed, currentSpeedLimitKmh) / maxSpeed) * spanAngle;
  const overspeed = needleSpeed > currentSpeedLimitKmh + 2;

  // Effort circular dial geometry
  const effortState = computeEffortGaugeState(needleTraction, 115);

  // Side monitor active side
  const activeMirrorSide: 'LEFT' | 'RIGHT' =
    mirrorSideOverride === 'AUTO'
      ? ((tram.openSide === 'LEFT' || tram.openSide === 'RIGHT' ? tram.openSide : null) ??
        expectedPlatformSide ??
        (snapshot.isSingleTrack
          ? tram.activeCab === 'A'
            ? 'RIGHT'
            : 'LEFT'
          : tram.activeCab === 'A'
            ? (nextStation?.platformSide ?? 'RIGHT')
            : 'RIGHT'))
      : mirrorSideOverride;

  const blockedLen =
    (tram.blockedDoorIndices?.length ?? 0) > 0
      ? tram.blockedDoorIndices!.length
      : tram.blockedDoorIndex !== null
        ? 1
        : 0;
  const showBlockedMonitorBanner =
    blockedLen > 0 ||
    tram.doorForceCloseNeeded ||
    tram.doorCloseSlowed ||
    tram.doorManualFixNeeded ||
    tram.doorBlockMode === 'JAMMED';

  const leftHasOpen = tram.doorLeftStates.some((s) => s === 'OPEN' || s === 'OPENING');
  const leftAuthorized = tram.authorizedSide === 'LEFT' || tram.authorizedSide === 'BOTH';
  const leftActive = leftHasOpen || leftAuthorized;
  const canOpenLeft = tram.doorState === 'CLOSED' && !tram.doorsLocked && tram.authorizedSide === null;

  const rightHasOpen = tram.doorRightStates.some((s) => s === 'OPEN' || s === 'OPENING');
  const rightAuthorized = tram.authorizedSide === 'RIGHT' || tram.authorizedSide === 'BOTH';
  const rightActive = rightHasOpen || rightAuthorized;
  const canOpenRight = tram.doorState === 'CLOSED' && !tram.doorsLocked && tram.authorizedSide === null;

  const targetForceSide =
    tram.blockedDoorSide ??
    (tram.openSide === 'LEFT' || tram.openSide === 'RIGHT' ? tram.openSide : expectedPlatformSide ?? 'RIGHT');

  const cruiseVal = tram.cruiseControlKmh ?? null;
  const grade = snapshot.currentGradePerMille ?? 0;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none"
      style={
        Math.abs(deskBrightness - 1) > 0.015
          ? { filter: `brightness(${deskBrightness.toFixed(3)})` }
          : undefined
      }
    >
      {/* Layer 1: Upper Cab Attachments synced at 60 FPS with windshield pillars & roof */}
      <div
        ref={overlayTransformRef}
        className="pointer-events-none absolute inset-0 will-change-transform"
      >
        {/* Left A-Pillar Slanted 3-Rotary Switch Pod */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute flex flex-col items-center rounded-xl border border-slate-500/45 bg-gradient-to-b from-[#33435E] via-[#28364D] to-[#1D283A] shadow-[4px_6px_16px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.16)]"
          style={{
            left: isCompactViewport ? '1.8%' : '5.2%',
            top: isCompactViewport ? '15%' : '22%',
            padding: isCompactViewport ? '5px 6px' : '9px 11px',
            gap: isCompactViewport ? '3px' : '8px',
            transform: 'perspective(500px) rotateY(14deg) rotateZ(-4deg)',
          }}
        >
          {/* Bracket arm visually anchoring pod to A-pillar */}
          <div className="pointer-events-none absolute -left-5 top-1/2 h-3 w-5 -translate-y-1/2 bg-[#0F1724]" />

          <RotaryKnobSwitch
            title="Cabine"
            sizePx={isCompactViewport ? 25 : 38}
            accentColor="#FBBF24"
            headerIcon={<Lightbulb className="h-3 w-3 text-amber-300" />}
            value={tram.cabLightLevel ?? 1}
            options={[
              { value: 0, label: '0' },
              { value: 1, label: '1' },
              { value: 2, label: '2' },
            ]}
            onChange={(lvl) => props.onSetCabLightLevel(lvl)}
          />

          <div className="h-px w-full bg-slate-500/30" />

          <RotaryKnobSwitch
            title="Salle"
            sizePx={isCompactViewport ? 25 : 38}
            accentColor="#FDE047"
            headerIcon={<Sun className="h-3 w-3 text-yellow-200" />}
            value={tram.saloonLightLevel ?? 2}
            options={[
              { value: 0, label: '0' },
              { value: 1, label: '1' },
              { value: 2, label: '2' },
            ]}
            onChange={(lvl) => props.onSetSaloonLightLevel(lvl)}
          />

          <div className="h-px w-full bg-slate-500/30" />

          <RotaryKnobSwitch
            title="Clim"
            sizePx={isCompactViewport ? 25 : 38}
            accentColor={
              tram.hvacMode === 'HEAT'
                ? '#F97316'
                : tram.hvacMode === 'AC'
                  ? '#38BDF8'
                  : '#94A3B8'
            }
            headerIcon={
              tram.hvacMode === 'HEAT' ? (
                <Flame className="h-3 w-3 text-orange-400" />
              ) : tram.hvacMode === 'AC' ? (
                <Snowflake className="h-3 w-3 text-sky-300" />
              ) : (
                <Fan className="h-3 w-3 text-slate-300" />
              )
            }
            value={tram.hvacMode ?? 'VENT'}
            options={[
              { value: 'OFF', label: '0' },
              { value: 'AC', label: 'AC' },
              { value: 'VENT', label: 'V' },
              { value: 'HEAT', label: 'CH' },
            ]}
            onChange={(mode) => props.onSetHvacMode(mode)}
          />
        </div>

        {/* Upper-Right Suspended Articulated Platform Monitor */}
        {!sideCamCollapsed ? (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`pointer-events-auto absolute flex flex-col overflow-hidden rounded-lg border-2 bg-[#0B1018] shadow-[0_10px_24px_rgba(0,0,0,0.75)] transition-colors ${
              isDockedAtPlatform ? 'border-sky-400/80' : 'border-slate-700/85'
            }`}
            style={{
              right: isCompactViewport ? '1.8%' : '3.2%',
              top: isCompactViewport ? '5%' : '9.5%',
              width: isCompactViewport ? 'clamp(145px, 21vw, 200px)' : 'clamp(215px, 20vw, 290px)',
              height: isCompactViewport ? 'clamp(96px, 28vh, 134px)' : 'clamp(145px, 23vh, 210px)',
              transform: 'perspective(650px) rotateY(-10deg) rotateZ(1deg)',
            }}
          >
            {/* Slim Monitor Header */}
            <div className="flex shrink-0 items-center justify-between gap-1 border-b border-slate-800 bg-[#141C28] px-2 py-1">
              <div className="flex min-w-0 items-center gap-1">
                <Camera
                  className={`h-3 w-3 shrink-0 ${
                    isDockedAtPlatform ? 'text-emerald-400' : 'text-sky-400'
                  }`}
                />
                <span className="truncate font-mono-tabular text-[9px] font-bold text-slate-100">
                  {isDockedAtPlatform
                    ? `QUAI · ${activeMirrorSide === 'LEFT' ? 'G' : 'D'}`
                    : `CAMÉRA · ${activeMirrorSide === 'LEFT' ? 'G' : 'D'}`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCycleMirrorSide();
                  }}
                  className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 font-mono-tabular text-[8.5px] font-bold text-sky-300 hover:bg-slate-700"
                >
                  {mirrorSideOverride === 'AUTO' ? 'AUTO' : mirrorSideOverride === 'LEFT' ? 'G' : 'D'}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSideCamCollapsed(true);
                  }}
                  title="Réduire l’écran caméra"
                  className="flex h-4 w-4 items-center justify-center rounded border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                >
                  <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            </div>

            {/* Live Side Mirror / Platform Surveillance Feed */}
            <div className="relative min-h-0 flex-1 bg-black">
              <canvas ref={sideCamCanvasRef} className="block h-full w-full" />
              {isDockedAtPlatform && (
                <div className="pointer-events-none absolute left-1.5 top-1.5 rounded border border-emerald-500/45 bg-black/75 px-1.5 py-0.5 font-mono-tabular text-[8.5px] font-bold text-emerald-300">
                  {atPlatformStation
                    ? `QUAI ${
                        tram.activeCab === 'B'
                          ? (atPlatformStation.oppositePlatformPassengers ?? 0)
                          : atPlatformStation.platformPassengers
                      } · À BORD ${tram.passengerCount}`
                    : 'STATION'}
                </div>
              )}
              {isDockedAtPlatform && showBlockedMonitorBanner && (
                <div
                  className={`pointer-events-none absolute bottom-1.5 left-1.5 rounded border px-1.5 py-0.5 text-[8.5px] font-bold ${
                    tram.doorBlockMode === 'JAMMED'
                      ? 'border-red-400/70 bg-red-950/90 text-red-200'
                      : 'border-amber-400/60 bg-amber-950/90 text-amber-200'
                  }`}
                >
                  {blockedLen > 1
                    ? `Portes bloquées (${tram.blockedDoorSide === 'LEFT' ? 'G' : 'D'})`
                    : blockedLen === 1 || tram.doorForceCloseNeeded || tram.doorManualFixNeeded || tram.doorBlockMode === 'JAMMED'
                      ? `Porte bloquée (${tram.blockedDoorSide === 'LEFT' ? 'G' : 'D'})`
                      : 'Affluence : fermeture ralentie'}
                </div>
              )}
            </div>

            {/* Bottom Bezel Door Status LEDs (visible at platforms) */}
            {isDockedAtPlatform && (
              <div className="flex shrink-0 items-center justify-between gap-0.5 border-t border-slate-800 bg-[#0F1724] px-1.5 py-0.5 font-mono-tabular text-[8px]">
                {Array.from(
                  { length: tram.doorLeftOpenings.length },
                  (_, i) => tram.doorLeftOpenings.length - 1 - i
                ).map((idx) => {
                  const isLeftMirror = activeMirrorSide === 'LEFT';
                  const sideOpenings = isLeftMirror ? tram.doorLeftOpenings : tram.doorRightOpenings;
                  const sideStates = isLeftMirror ? tram.doorLeftStates : tram.doorRightStates;
                  const isolated = isLeftMirror
                    ? Boolean(tram.isolatedLeftDoors[idx])
                    : Boolean(tram.isolatedRightDoors[idx]);
                  const val = sideOpenings[idx] ?? 0;
                  const dState = sideStates?.[idx] ?? tram.doorState;
                  const blocked =
                    ((tram.blockedDoorIndices?.includes(idx) ?? false) || tram.blockedDoorIndex === idx) &&
                    tram.blockedDoorSide === activeMirrorSide;
                  return (
                    <span
                      key={idx}
                      className={`rounded px-1 py-0.5 font-bold ${
                        isolated
                          ? 'bg-slate-700 text-slate-300 line-through'
                          : blocked
                            ? 'bg-red-500/35 text-red-300'
                            : dState === 'CLOSING' || dState === 'OPENING' || (val > 0.05 && val <= 0.85)
                              ? 'bg-amber-500/30 text-amber-300'
                              : dState === 'OPEN' || val > 0.85
                                ? 'bg-emerald-500/30 text-emerald-300'
                                : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      P{tram.doorLeftOpenings.length - idx}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSideCamCollapsed(false);
            }}
            className="pointer-events-auto absolute right-3 top-3 flex items-center gap-1.5 rounded-lg border border-sky-400/50 bg-[#0E1622]/90 px-2.5 py-1.5 text-[10px] font-semibold text-sky-200 shadow-lg hover:bg-slate-800"
          >
            <Camera className="h-3.5 w-3.5 text-emerald-400" />
            <span>Écran quai</span>
          </button>
        )}
      </div>

      {/* Layer 2: Perspective Matte Blue-Grey Ergonomic Driver Desk */}
      <div
        ref={deskTransformRef}
        className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center will-change-transform"
      >
        <div
          style={{
            width: 1240,
            transform: `scale(${deskScale})`,
            transformOrigin: 'bottom center',
            marginBottom: isCompactViewport ? -14 : -22,
          }}
          className="relative flex flex-col items-center"
        >
          {/* Side Cab Bulkhead Wings connecting outer desk to left/right A-pillar bases across full look range */}
          <div className="pointer-events-none absolute -left-56 bottom-[-250px] h-[440px] w-60 skew-x-[-10deg] rounded-tl-3xl border-t border-slate-700/40 bg-gradient-to-b from-[#1A2434] via-[#101825] to-[#080C12]" />
          <div className="pointer-events-none absolute -right-56 bottom-[-250px] h-[440px] w-60 skew-x-[10deg] rounded-tr-3xl border-t border-slate-700/40 bg-gradient-to-b from-[#1A2434] via-[#101825] to-[#080C12]" />

          {/* Main Curved Perspective Desk Silhouette */}
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`pointer-events-auto relative w-full rounded-t-[44px] border-t-2 px-4 pb-6 pt-3 shadow-[0_-14px_38px_rgba(0,0,0,0.8),inset_0_2px_0_rgba(255,255,255,0.16)] ${
              isT14
                ? 'border-[#2DD4BF]/45 bg-gradient-to-b from-[#2A3B52] via-[#1E2B3E] to-[#131C2B]'
                : 'border-slate-400/40 bg-gradient-to-b from-[#33435E] via-[#263349] to-[#182132]'
            }`}
          >
            {/* Raised Central Hooded Arch behind Speedometer */}
            <div className="pointer-events-none absolute -top-5 left-[48.5%] h-9 w-[220px] -translate-x-1/2 rounded-t-[56px] border-t-2 border-slate-400/35 bg-gradient-to-b from-[#364764] to-[#2B3952]" />

            {/* 3-BAY ERGONOMIC CONSOLE GRID */}
            <div className="relative grid grid-cols-[335px_428px_1fr] items-stretch gap-2.5">
              {/* ================= LEFT BAY: PORTES, INVERSEUR, SECURITE & T14 ================= */}
              <div
                className="flex flex-col justify-between gap-2 rounded-2xl border border-slate-500/30 bg-[#1B2536]/80 p-2.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.45)]"
                style={{ transform: 'perspective(900px) rotateY(4deg)' }}
              >
                {/* Top Left: Integrated Door Synoptic + Illuminated Physical Door Buttons */}
                <div className="flex flex-col gap-1.5 rounded-xl border border-slate-700/80 bg-[#101825] p-2">
                  <DoorSynopticPanel
                    compact
                    doorState={tram.doorState}
                    openSide={tram.openSide}
                    authorizedSide={tram.authorizedSide}
                    doorOpenMode={tram.doorOpenMode}
                    doorAutoCloseEnabled={tram.doorAutoCloseEnabled}
                    doorsLocked={tram.doorsLocked}
                    doorLeftOpenings={tram.doorLeftOpenings}
                    doorRightOpenings={tram.doorRightOpenings}
                    doorLeftStates={tram.doorLeftStates}
                    doorRightStates={tram.doorRightStates}
                    doorLeftRequests={tram.doorLeftRequests}
                    doorRightRequests={tram.doorRightRequests}
                    isolatedLeftDoors={tram.isolatedLeftDoors}
                    isolatedRightDoors={tram.isolatedRightDoors}
                    platformSideHint={expectedPlatformSide}
                    blockedDoorIndex={tram.blockedDoorIndex}
                    blockedDoorIndices={tram.blockedDoorIndices}
                    blockedDoorSide={tram.blockedDoorSide}
                    doorBlockMode={tram.doorBlockMode}
                    isDualis={isT14}
                    onToggleCabDoor={props.onToggleSingleCabDoor}
                  />

                  {/* Primary Door Action Row (Gauche / Forcer Ferm. / Droite) */}
                  <div className="grid grid-cols-3 gap-1.5">
                    <SquareCabSwitch
                      compact
                      label={leftActive ? 'Fermer G' : canOpenLeft ? 'Bouton G' : 'Portes G'}
                      tone={leftActive ? 'emerald' : expectedPlatformSide === 'LEFT' ? 'sky' : 'neutral'}
                      active={leftActive || (expectedPlatformSide === 'LEFT' && tram.speedKmh < 1)}
                      icon={
                        leftActive ? (
                          <Lock className="h-3.5 w-3.5 text-emerald-300" />
                        ) : (
                          <DoorOpen className="h-3.5 w-3.5" />
                        )
                      }
                      onClick={() => props.onPressDoorSide('LEFT')}
                    />
                    <SquareCabSwitch
                      compact
                      label="Forcer Ferm."
                      tone={
                        tram.doorBlockMode === 'JAMMED' || tram.doorManualFixNeeded
                          ? 'red'
                          : 'amber'
                      }
                      active={
                        (tram.blockedDoorIndices?.length ?? 0) > 0 ||
                        tram.blockedDoorIndex !== null ||
                        tram.doorForceCloseNeeded
                      }
                      icon={<DoorClosed className="h-3.5 w-3.5" />}
                      onClick={() => props.onForceCloseDoors()}
                    />
                    <SquareCabSwitch
                      compact
                      label={rightActive ? 'Fermer D' : canOpenRight ? 'Bouton D' : 'Portes D'}
                      tone={rightActive ? 'emerald' : expectedPlatformSide === 'RIGHT' ? 'sky' : 'neutral'}
                      active={rightActive || (expectedPlatformSide === 'RIGHT' && tram.speedKmh < 1)}
                      icon={
                        rightActive ? (
                          <Lock className="h-3.5 w-3.5 text-emerald-300" />
                        ) : (
                          <DoorOpen className="h-3.5 w-3.5" />
                        )
                      }
                      onClick={() => props.onPressDoorSide('RIGHT')}
                    />
                  </div>

                  {/* Secondary Door Mode Strip when docked or manual */}
                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerHaptic('CONTROL');
                        props.onToggleDoorOpenMode();
                      }}
                      className={`rounded border px-1 py-0.5 font-mono-tabular text-[8px] font-bold transition ${
                        tram.doorOpenMode === 'MANUAL'
                          ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                          : 'border-indigo-400/60 bg-indigo-500/20 text-indigo-200'
                      }`}
                    >
                      OUV. {tram.doorOpenMode === 'MANUAL' ? 'MANUEL' : 'AUTO'}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerHaptic('CONTROL');
                        props.onToggleDoorAutoClose();
                      }}
                      className={`flex items-center justify-center gap-0.5 rounded border px-1 py-0.5 font-mono-tabular text-[8px] font-bold transition ${
                        tram.doorAutoCloseEnabled
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                          : 'border-slate-700 bg-slate-800/80 text-slate-400'
                      }`}
                    >
                      <Unlock className="h-2.5 w-2.5" />
                      F.AUTO {tram.doorAutoCloseEnabled ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerHaptic('CONTROL');
                        props.onForceOpenSideDoors(targetForceSide);
                      }}
                      className="rounded border border-slate-600 bg-slate-800/85 px-1 py-0.5 font-mono-tabular text-[8px] font-bold text-slate-200 hover:bg-slate-700"
                    >
                      FORCER {targetForceSide === 'LEFT' ? 'G' : 'D'}
                    </button>
                  </div>
                </div>

                {/* Bottom Left: Reverser Rotary + T14 Controls / Auxiliary Buttons + Left Emergency Mushroom */}
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-3">
                    <RotaryKnobSwitch
                      title="Inverseur"
                      sizePx={40}
                      startDeg={-60}
                      endDeg={60}
                      accentColor={
                        tram.reverserPosition === 'AR'
                          ? '#F59E0B'
                          : tram.reverserPosition === 'N'
                            ? '#94A3B8'
                            : '#34D399'
                      }
                      value={tram.reverserPosition ?? 'AV'}
                      options={[
                        { value: 'AR', label: 'AR' },
                        { value: 'N', label: 'N' },
                        { value: 'AV', label: 'AV' },
                      ]}
                      onChange={(pos) => props.onSetReverser(pos)}
                    />

                    {/* Auxiliary switches (T14 25kV/750V, DJ, PMR or T9 Service/Désembuage) */}
                    {isT14 ? (
                      <div className="grid grid-cols-2 gap-1">
                        <SquareCabSwitch
                          compact
                          label={tram.voltageMode ?? '25kV'}
                          tone={tram.voltageMode === '25kV' ? 'amber' : 'sky'}
                          active
                          icon={<Zap className="h-3 w-3" />}
                          onClick={() => props.onToggleVoltageMode()}
                        />
                        <SquareCabSwitch
                          compact
                          label={tram.djTripped ? 'RÉARM DJ' : 'DJ OK'}
                          tone={tram.djTripped ? 'red' : 'emerald'}
                          active={Boolean(tram.djTripped)}
                          onClick={() => props.onResetCircuitBreaker()}
                        />
                        <SquareCabSwitch
                          compact
                          label="PMR P1"
                          tone="sky"
                          active={tram.pmrRampState !== 'RETRACTED'}
                          onClick={() => props.onTogglePmrRamp()}
                        />
                        <RoundCabPushButton
                          sizePx={24}
                          variant="yellow"
                          label="GONG"
                          onClick={() => props.onRingGong()}
                        />
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <RoundCabPushButton
                          sizePx={26}
                          variant="yellow"
                          label="GONG"
                          onClick={() => props.onRingGong()}
                        />
                        <RoundCabPushButton
                          sizePx={26}
                          variant="red"
                          label="KLAXON"
                          onClick={() => props.onSoundHorn()}
                        />
                      </div>
                    )}
                  </div>

                  <EmergencyMushroomButton
                    compact
                    sizePx={36}
                    isEmergencyBrake={tram.isEmergencyBrake}
                    onEmergencyBrake={props.onEmergencyBrake}
                    onReleaseEmergency={props.onReleaseEmergency}
                  />
                </div>
              </div>

              {/* ================= CENTER BAY: SPEEDOMETER, SWITCHES, EFFORT & VI ================= */}
              <div className="flex flex-col justify-between gap-2 rounded-2xl border border-slate-500/30 bg-[#1B2536]/80 px-2.5 py-2 shadow-[inset_0_2px_8px_rgba(0,0,0,0.45)]">
                {/* Top Center Row: Left Lamps/Switches · Analog Speedometer · Right Switches/Effort Dial */}
                <div className="flex items-center justify-between gap-1.5">
                  {/* Left of Speedo: 4 diagnostic lamps + 4 square utility switches */}
                  <div className="flex shrink-0 flex-col gap-1.5">
                    <div className="grid grid-cols-4 gap-0.5 font-mono-tabular text-[7.5px] font-bold">
                      <span
                        className={`rounded border px-0.5 py-0.5 text-center ${
                          tram.isSlipping
                            ? 'border-amber-400 bg-amber-500/25 text-amber-200 animate-pulse'
                            : 'border-slate-700 bg-slate-900/70 text-slate-500'
                        }`}
                      >
                        PAT
                      </span>
                      <span
                        className={`rounded border px-0.5 py-0.5 text-center ${
                          tram.isSliding
                            ? 'border-red-400 bg-red-500/25 text-red-200 animate-pulse'
                            : 'border-slate-700 bg-slate-900/70 text-slate-500'
                        }`}
                      >
                        ENR
                      </span>
                      <span
                        className={`rounded border px-0.5 py-0.5 text-center ${
                          tram.sandingActive
                            ? 'border-sky-400 bg-sky-500/25 text-sky-200'
                            : 'border-slate-700 bg-slate-900/70 text-slate-500'
                        }`}
                      >
                        S{Math.round(tram.sandReservePct)}
                      </span>
                      <span
                        className={`rounded border px-0.5 py-0.5 text-center ${
                          tram.isEmergencyBrake
                            ? 'border-red-400 bg-red-600 text-white animate-pulse'
                            : 'border-slate-700 bg-slate-900/70 text-slate-500'
                        }`}
                      >
                        FU
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1">
                      <SquareCabSwitch
                        compact
                        label="Sablage"
                        tone="sky"
                        active={tram.sandingActive}
                        icon={<Sparkles className="h-3 w-3" />}
                        onClick={() => props.onToggleSanding()}
                      />
                      <SquareCabSwitch
                        compact
                        label={`Ess. ${tram.wiperLevel === 0 ? '0' : tram.wiperLevel === 1 ? 'I' : 'II'}`}
                        tone="sky"
                        active={tram.wiperLevel > 0}
                        icon={<Wind className="h-3 w-3" />}
                        onClick={() => props.onCycleWipers()}
                      />
                      <SquareCabSwitch
                        compact
                        label="Lave-gl."
                        tone="sky"
                        active={(tram.washerActiveTimer ?? 0) > 0}
                        onClick={() => props.onTriggerWasher()}
                      />
                      <SquareCabSwitch
                        compact
                        label="Désemb."
                        tone="amber"
                        active={Boolean(tram.defoggerOn)}
                        onClick={() => props.onToggleDefogger()}
                      />
                    </div>
                  </div>

                  {/* Center Hooded Circular Analog Speedometer */}
                  <div className="relative -mt-4 flex shrink-0 flex-col items-center">
                    <div className="relative h-[118px] w-[118px] rounded-full border-[3px] border-slate-700 bg-[#0A0F16] p-1 shadow-[0_6px_16px_rgba(0,0,0,0.75),inset_0_2px_8px_rgba(0,0,0,0.9)]">
                      <svg viewBox="0 0 140 140" className="h-full w-full">
                        <circle cx="70" cy="70" r="64" fill="#0B1119" stroke="#1E293B" strokeWidth="2" />
                        <path
                          d={arcPath(70, 70, 52, startAngle, startAngle + spanAngle)}
                          fill="none"
                          stroke="#1E293B"
                          strokeWidth="5"
                          strokeLinecap="round"
                        />
                        <path
                          d={arcPath(70, 70, 52, startAngle, limitAngle)}
                          fill="none"
                          stroke={isT14 ? 'rgba(45, 212, 191, 0.45)' : 'rgba(56, 189, 248, 0.45)'}
                          strokeWidth="5"
                          strokeLinecap="round"
                        />
                        {[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((val) => {
                          const ang = startAngle + (val / maxSpeed) * spanAngle;
                          const pOuter = polarToXY(70, 70, 56, ang);
                          const pInner = polarToXY(70, 70, 48, ang);
                          const pTxt = polarToXY(70, 70, 38, ang);
                          return (
                            <g key={val}>
                              <line
                                x1={pInner.x}
                                y1={pInner.y}
                                x2={pOuter.x}
                                y2={pOuter.y}
                                stroke={val > currentSpeedLimitKmh ? '#F87171' : '#CBD5E1'}
                                strokeWidth="1.6"
                              />
                              <text
                                x={pTxt.x}
                                y={pTxt.y}
                                fill={val > currentSpeedLimitKmh ? '#FCA5A5' : '#E2E8F0'}
                                fontSize="7.5"
                                fontWeight="700"
                                fontFamily="JetBrains Mono, monospace"
                                textAnchor="middle"
                                dominantBaseline="middle"
                              >
                                {val}
                              </text>
                            </g>
                          );
                        })}
                        {/* Speed limit marker */}
                        {(() => {
                          const p1 = polarToXY(70, 70, 58, limitAngle);
                          const p2 = polarToXY(70, 70, 44, limitAngle);
                          return <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="#F59E0B" strokeWidth="2.4" />;
                        })()}
                        {/* Needle */}
                        {(() => {
                          const tip = polarToXY(70, 70, 49, needleAngle);
                          const tail = polarToXY(70, 70, 12, needleAngle + 180);
                          return (
                            <g>
                              <line
                                x1={tail.x}
                                y1={tail.y}
                                x2={tip.x}
                                y2={tip.y}
                                stroke={overspeed ? '#EF4444' : '#F8FAFC'}
                                strokeWidth="2.6"
                                strokeLinecap="round"
                              />
                              <circle cx="70" cy="70" r="6" fill="#1E293B" stroke="#94A3B8" strokeWidth="1.5" />
                            </g>
                          );
                        })()}
                      </svg>
                      <div className="pointer-events-none absolute inset-x-0 bottom-2.5 flex flex-col items-center">
                        <span
                          className={`rounded bg-black/75 px-1.5 font-mono-tabular text-sm font-extrabold leading-tight ${
                            overspeed ? 'text-red-400' : 'text-amber-300'
                          }`}
                        >
                          {Math.round(needleSpeed)}
                        </span>
                        <span className="text-[7.5px] font-bold text-slate-400">km/h</span>
                      </div>
                    </div>
                  </div>

                  {/* Right of Speedo: 4 operational switches (Phares, Route, VACMA, Radio PCC) + Circular Effort Gauge */}
                  <div className="flex shrink-0 items-center gap-1.5">
                    <div className="grid grid-cols-2 gap-1">
                      <SquareCabSwitch
                        compact
                        label="Phares"
                        tone="amber"
                        active={tram.headlights}
                        icon={<Lightbulb className="h-3 w-3" />}
                        onClick={() => props.onToggleHeadlights()}
                      />
                      <SquareCabSwitch
                        compact
                        label="Route"
                        tone="sky"
                        active={Boolean(tram.highBeamsOn)}
                        onClick={() => props.onToggleHighBeams()}
                      />
                      <SquareCabSwitch
                        compact
                        label={tram.passengerAlarmActive ? 'ALRM!' : tram.vacmaWarning ? 'VAC!' : 'VACMA'}
                        tone={tram.passengerAlarmActive || tram.vacmaWarning ? 'red' : 'emerald'}
                        active={Boolean(tram.passengerAlarmActive || tram.vacmaWarning)}
                        icon={
                          tram.passengerAlarmActive || tram.vacmaWarning ? (
                            <ShieldAlert className="h-3 w-3" />
                          ) : (
                            <ShieldCheck className="h-3 w-3" />
                          )
                        }
                        onClick={() => props.onAckVacma()}
                      />
                      <SquareCabSwitch
                        compact
                        label={activeRadioIncident ? 'INC!' : 'Radio'}
                        tone={activeRadioIncident || canCallPcc ? 'amber' : 'sky'}
                        active={activeRadioIncident || canCallPcc}
                        icon={<Radio className="h-3 w-3" />}
                        onClick={() => props.onCallOrFocusPcc()}
                      />
                    </div>

                    {/* Small Circular Effort (kN) Dial like reference image */}
                    <div className="flex shrink-0 flex-col items-center">
                      <div className="relative h-[56px] w-[56px] rounded-full border-2 border-slate-600 bg-[#0A0F17] shadow-inner">
                        <svg viewBox="0 0 80 80" className="h-full w-full">
                          <path
                            d={arcPath(40, 40, 29, -210, -90)}
                            fill="none"
                            stroke="rgba(245, 158, 11, 0.5)"
                            strokeWidth="4"
                          />
                          <path
                            d={arcPath(40, 40, 29, -90, 30)}
                            fill="none"
                            stroke="rgba(52, 211, 153, 0.5)"
                            strokeWidth="4"
                          />
                          {(() => {
                            const ang = -90 + effortState.needleAngleDeg;
                            const tip = polarToXY(40, 40, 26, ang);
                            return (
                              <g>
                                <line
                                  x1="40"
                                  y1="40"
                                  x2={tip.x}
                                  y2={tip.y}
                                  stroke={
                                    effortState.polarity === 'TRACTION'
                                      ? '#34D399'
                                      : effortState.polarity === 'FREIN'
                                        ? '#FBBF24'
                                        : '#E2E8F0'
                                  }
                                  strokeWidth="2.4"
                                  strokeLinecap="round"
                                />
                                <circle cx="40" cy="40" r="4" fill="#334155" />
                              </g>
                            );
                          })()}
                        </svg>
                        <span className="pointer-events-none absolute inset-x-0 bottom-1.5 text-center font-mono-tabular text-[8px] font-bold text-slate-200">
                          {Math.round(needleTraction)} kN
                        </span>
                      </div>
                      <span className="mt-0.5 font-mono-tabular text-[7.5px] font-bold text-slate-400">
                        EFFORT
                      </span>
                    </div>
                  </div>
                </div>

                {/* Middle Center Info Strip: Next Stop + Schedule + Grade */}
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-700/75 bg-[#0F1724] px-2.5 py-1 text-[10px]">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 font-mono-tabular text-[9px] font-bold text-slate-400">
                      {atPlatformStation ? 'À QUAI' : 'PROCHAIN'}
                    </span>
                    <span className="truncate font-display text-[11px] font-bold text-white">
                      {atPlatformStation ? atPlatformStation.name : nextStation ? nextStation.name : terminusName}
                    </span>
                    <span className="shrink-0 font-mono-tabular text-[10px] font-bold text-sky-300">
                      {distToStationM < 1000 ? `${distToStationM} m` : `${(distToStationM / 1000).toFixed(1)} km`}
                    </span>
                  </div>

                  {upcomingSpeedLimit && upcomingSpeedLimit.limitKmh < currentSpeedLimitKmh && (
                    <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold text-amber-300">
                      ↘ TIV {upcomingSpeedLimit.limitKmh} ({upcomingSpeedLimit.distanceM}m)
                    </span>
                  )}

                  <div className="flex shrink-0 items-center gap-1.5 font-mono-tabular text-[9px] font-bold">
                    <span
                      className={
                        Math.abs(grade) >= 15
                          ? 'text-amber-300'
                          : 'text-slate-400'
                      }
                    >
                      {grade > 0 ? `+${grade.toFixed(1)}` : grade.toFixed(1)}‰
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 ${
                        approxScheduleMin < 0
                          ? 'bg-red-950 text-red-300'
                          : approxScheduleMin > 0
                            ? 'bg-emerald-950 text-emerald-300'
                            : 'bg-slate-800 text-slate-200'
                      }`}
                    >
                      {approxScheduleStr}
                    </span>
                    {isProvisionalActive && (
                      <span className="rounded bg-amber-500/25 px-1 py-0.5 text-[8px] text-amber-200">
                        TP
                      </span>
                    )}
                  </div>
                </div>

                {/* Lower Center Row: White-Cap VI Speed Limiter Bar (15 / 20 / 40 / OFF) */}
                <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-700/80 bg-[#101826] px-3 py-1.5 shadow-inner">
                  <span className="font-mono-tabular text-[8.5px] font-bold uppercase tracking-wider text-slate-400">
                    VI Limiteur
                  </span>
                  <div className="flex items-center gap-1.5">
                    {([15, 20, 40, null] as const).map((kmh) => {
                      const isActive = cruiseVal === kmh;
                      return (
                        <button
                          key={kmh ?? 'OFF'}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerHaptic('CONTROL');
                            props.onSetCruiseKmh(kmh);
                          }}
                          className={`min-w-[42px] cursor-pointer rounded border px-2 py-1 font-mono-tabular text-[11px] font-extrabold transition active:translate-y-[1px] ${
                            isActive
                              ? kmh === null
                                ? 'border-slate-300 bg-slate-200 text-slate-950 shadow-[0_0_8px_rgba(255,255,255,0.35)]'
                                : 'border-emerald-300 bg-emerald-400 text-slate-950 shadow-[0_0_10px_rgba(52,211,153,0.55)]'
                              : 'border-slate-500 bg-[#CBD5E1] text-slate-900 hover:bg-white'
                          }`}
                        >
                          {kmh ?? 'OFF'}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* ================= RIGHT BAY: MANIPULATOR + RECESSED SAEIV + KLAXON/GONG + FU ================= */}
              <div
                className="flex items-stretch justify-between gap-2 rounded-2xl border border-slate-500/30 bg-[#1B2536]/80 p-2 shadow-[inset_0_2px_8px_rgba(0,0,0,0.45)]"
                style={{ transform: 'perspective(900px) rotateY(-4deg)' }}
              >
                {/* Slotted Main Traction/Brake Manipulator */}
                <div className="flex shrink-0 items-center">
                  <CabManipulatorSlot
                    compact={isCompactViewport}
                    throttleCommand={tram.throttleCommand}
                    isEmergencyBrake={tram.isEmergencyBrake}
                    tractionEngaging={Boolean(snapshot.tractionEngaging)}
                    isDualis={isT14}
                    onSetCommand={props.onSetCommand}
                    onEmergencyBrake={props.onEmergencyBrake}
                    onReleaseEmergency={props.onReleaseEmergency}
                  />
                </div>

                {/* Recessed SAEIV Touchscreen + Lower Round Klaxon/Gong Buttons */}
                <div className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
                  <SAEIVPanel
                    snapshot={snapshot}
                    focusPccTrigger={saeivFocusSeq}
                    embeddedClassName="flex h-[158px] w-full min-w-0 overflow-hidden rounded-lg border-2 border-slate-700 bg-[#080E16] ring-1 ring-black/60 shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)]"
                    onPlayAnnouncement={props.onPlayAnnouncement}
                    onResolveIncident={props.onResolveIncident}
                    onCallPcc={props.onCallPcc}
                    onRequestPriority={props.onRequestPriority}
                    onReportCrowd={props.onReportCrowd}
                    onAckPccHold={props.onAckPccHold}
                    onDismissPccPaceNotice={props.onDismissPccPaceNotice}
                    onAccidentEvacuate={props.onAccidentEvacuate}
                    onAccidentChooseRemoval={props.onAccidentChooseRemoval}
                    onAccidentClear={props.onAccidentClear}
                    onAccidentCancelHlp={props.onAccidentCancelHlp}
                    onSetServiceMode={props.onSetServiceMode}
                    onCollisionCallPcc={props.onCollisionCallPcc}
                    onCollisionAnnounce={props.onCollisionAnnounce}
                    onCollisionCut750v={props.onCollisionCut750v}
                    onCollisionFinishMission={props.onCollisionFinishMission}
                    onToggleCabBulkheadDoor={props.onToggleCabBulkheadDoor}
                  />

                  <div className="flex items-center justify-around rounded-lg border border-slate-700/80 bg-[#111826] px-2 py-1">
                    <RoundCabPushButton
                      sizePx={26}
                      variant="red"
                      label={isT14 ? 'TROMPE' : 'KLAXON'}
                      onClick={() => {
                        audioEngine.init();
                        props.onSoundHorn();
                      }}
                    />
                    <RoundCabPushButton
                      sizePx={26}
                      variant="yellow"
                      label="GONG"
                      onClick={() => {
                        audioEngine.init();
                        props.onRingGong();
                      }}
                    />
                  </div>
                </div>

                {/* Rightmost Angled Emergency Mushroom Button */}
                <div className="flex shrink-0 items-center justify-center pl-0.5">
                  <EmergencyMushroomButton
                    compact
                    sizePx={38}
                    isEmergencyBrake={tram.isEmergencyBrake}
                    onEmergencyBrake={props.onEmergencyBrake}
                    onReleaseEmergency={props.onReleaseEmergency}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Solid Lower Cab Skirt & Central Footwell Bulkhead (visible when looking down at lower console) */}
          <div className="pointer-events-none -mb-[240px] flex h-[250px] w-[1240px] items-start justify-between border-t border-slate-900/90 bg-gradient-to-b from-[#141D2B] via-[#0E1520] to-[#070B11] px-8 pt-4 shadow-[inset_0_10px_24px_rgba(0,0,0,0.65)]">
            <div className="h-[190px] w-[320px] rounded-b-xl border border-slate-800/60 bg-[#0D131D]" />
            <div className="flex h-[200px] w-[420px] flex-col items-center justify-start rounded-t-2xl border-x border-t border-slate-800/80 bg-[#070B11] pt-6 shadow-[inset_0_14px_28px_rgba(0,0,0,0.9)]">
              <div className="h-2.5 w-36 rounded-full bg-slate-800/80" />
            </div>
            <div className="h-[190px] w-[380px] rounded-b-xl border border-slate-800/60 bg-[#0D131D]" />
          </div>
        </div>
      </div>
    </div>
  );
});
