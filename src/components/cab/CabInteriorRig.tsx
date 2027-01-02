import React from 'react';
import {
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
  Wind,
  Zap,
} from 'lucide-react';
import { audioEngine } from '../../sim/audioEngine';
import { triggerHaptic } from '../../sim/hapticUtility';
import { DoorSide, PlayerServiceMode, SimulationSnapshot } from '../../sim/types';
import { DoorSynopticPanel } from '../DoorSynopticPanel';
import { SAEIVPanel } from '../SAEIVPanel';
import {
  EmergencyMushroomButton,
  RoundCabPushButton,
  SquareCabSwitch,
} from './CabIlluminatedSwitches';
import { CabManipulatorSlot } from './CabManipulatorSlot';
import { RotaryKnobSwitch } from './RotaryKnobSwitch';

export interface CabInteriorRigProps {
  snapshot: SimulationSnapshot;
  overlayTransformRef: React.RefObject<HTMLDivElement | null>;
  deskTransformRef: React.RefObject<HTMLDivElement | null>;
  upperHoodRef: React.RefObject<HTMLDivElement | null>;
  lowerDeckRef: React.RefObject<HTMLDivElement | null>;
  sideCamCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  sideCamCollapsed: boolean;
  onToggleSideCamCollapsed: (collapsed: boolean) => void;
  mirrorSideOverride: 'AUTO' | 'LEFT' | 'RIGHT';
  onCycleMirrorSide: () => void;
  isDockedAtPlatform: boolean;
  expectedPlatformSide: DoorSide | null;
  activeMirrorSide: 'LEFT' | 'RIGHT';
  blockedLen: number;
  showBlockedMonitorBanner: boolean;
  deskMetrics: { scale: number; stageWidth: number };
  isCompactViewport: boolean;
  isShortLandscape: boolean;
  nightTintOpacity: number;
  displaySpeed: number;
  speedPct: number;
  limitPct: number;
  overspeed: boolean;
  showStationaryDoors: boolean;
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
  grade: number;
  cruiseVal: number | null;
  leftActive: boolean;
  canOpenLeft: boolean;
  rightActive: boolean;
  canOpenRight: boolean;
  targetForceSide: DoorSide;
  // Engine action callbacks welded physically to the desk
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

/**
 * CabInteriorRig : poste de conduite physique Alstom Citadis 405 soudé au châssis
 * du tramway (et JAMAIS au HUD joueur). Quand la caméra tête pivote (Yaw/Pitch),
 * tout l'ensemble — montants, boîtier gauche, moniteur quai et pupitre 3D —
 * se déplace et sort naturellement du champ de vision.
 */
export const CabInteriorRig: React.FC<CabInteriorRigProps> = React.memo((props) => {
  const {
    snapshot,
    overlayTransformRef,
    deskTransformRef,
    upperHoodRef,
    lowerDeckRef,
    sideCamCanvasRef,
    sideCamCollapsed,
    onToggleSideCamCollapsed,
    mirrorSideOverride,
    onCycleMirrorSide,
    isDockedAtPlatform,
    expectedPlatformSide,
    activeMirrorSide,
    blockedLen,
    showBlockedMonitorBanner,
    deskMetrics,
    isCompactViewport,
    isShortLandscape,
    nightTintOpacity,
    displaySpeed,
    speedPct,
    limitPct,
    overspeed,
    showStationaryDoors,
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
    grade,
    cruiseVal,
    leftActive,
    canOpenLeft,
    rightActive,
    canOpenRight,
    targetForceSide,
  } = props;

  const { tram, nextStationIndex, stations, atPlatformStation } = snapshot;
  const nextStation = stations[nextStationIndex] ?? stations[stations.length - 1];
  const isT14 = snapshot.lineId === 'T14';

  const screenHeightClass = isShortLandscape ? 'h-[154px]' : 'h-[188px]';

  return (
    <div
      data-testid="cab-interior-rig"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none"
    >
      {/* Layer 1: Upper cab fixtures physically bolted to the tram's A-pillars */}
      <div
        ref={overlayTransformRef}
        data-testid="cab-rig-upper-fixtures"
        className="pointer-events-none absolute inset-0 will-change-transform"
      >
        {/* Left A-Pillar 3-Rotary Switch Pod (Cabine / Salle / Clim) */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute flex flex-col items-center rounded-xl border border-slate-500/50 bg-gradient-to-b from-[#33435E] via-[#28364D] to-[#1D283A] shadow-[4px_6px_16px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.18)]"
          style={{
            left: isCompactViewport ? '1.2%' : '2.8%',
            top: isCompactViewport ? '12%' : '18%',
            padding: isCompactViewport ? '5px 6px' : '9px 11px',
            gap: isCompactViewport ? '3px' : '8px',
            transform: 'perspective(520px) rotateY(15deg) rotateZ(-5deg)',
          }}
        >
          <div className="pointer-events-none absolute -left-5 top-1/2 h-3 w-5 -translate-y-1/2 rounded-l bg-[#131C28]" />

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

        {/* Upper-Right Suspended Platform Monitor (bolted to the right A-pillar) */}
        {!sideCamCollapsed ? (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`pointer-events-auto absolute flex flex-col overflow-hidden rounded-lg border-2 bg-[#0B1018] shadow-[0_10px_24px_rgba(0,0,0,0.75)] transition-colors ${
              isDockedAtPlatform ? 'border-sky-400/80' : 'border-slate-700/85'
            }`}
            style={{
              right: isCompactViewport ? '1.6%' : '3%',
              top: isCompactViewport ? '5%' : '8.5%',
              width: isCompactViewport ? 'clamp(142px, 21vw, 198px)' : 'clamp(215px, 19.5vw, 286px)',
              height: isCompactViewport ? 'clamp(92px, 26vh, 130px)' : 'clamp(140px, 22vh, 204px)',
              transform: 'perspective(650px) rotateY(-10deg) rotateZ(1deg)',
            }}
          >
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
                  aria-label="Réduire l’écran caméra"
                  className="flex h-4 w-4 items-center justify-center rounded border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                >
                  <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            </div>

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
                    : blockedLen === 1 ||
                        tram.doorForceCloseNeeded ||
                        tram.doorManualFixNeeded ||
                        tram.doorBlockMode === 'JAMMED'
                      ? `Porte bloquée (${tram.blockedDoorSide === 'LEFT' ? 'G' : 'D'})`
                      : 'Affluence : fermeture ralentie'}
                </div>
              )}
            </div>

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
                    ((tram.blockedDoorIndices?.includes(idx) ?? false) ||
                      tram.blockedDoorIndex === idx) &&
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

      {/* Layer 2: Physical Citadis 405 3D Desk bolted directly to the tram chassis */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{ perspective: '920px', perspectiveOrigin: '50% 42%' }}
      >
        <div
          ref={deskTransformRef}
          data-testid="cab-desk-rig"
          className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center will-change-transform"
          style={{
            transformStyle: 'preserve-3d',
            transformOrigin: '50% 100%',
            transform: 'translate3d(0px, 0px, 0) rotateX(0deg) rotateY(0deg) rotate(0deg)',
          }}
        >
          {/* Fixed physical tram desk stage: wide enough for full viewport coverage with finished beveled end-caps */}
          <div
            style={{
              width: deskMetrics.stageWidth,
              transform: `scale(${deskMetrics.scale})`,
              transformOrigin: 'bottom center',
              transformStyle: 'preserve-3d',
              marginBottom: 0,
            }}
            className="relative flex flex-col items-center"
          >
            {/* ================= TIER 1: UPPER CURVED SCREEN HOOD (rotateX ~10°) ================= */}
            <div
              ref={upperHoodRef}
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                transformOrigin: 'bottom center',
                transform: 'rotateX(10deg)',
              }}
              className={`pointer-events-auto relative flex w-[116%] justify-center rounded-t-[26px] border-x-[3px] border-t-[3px] pb-2.5 pt-2.5 shadow-[0_-18px_40px_rgba(0,0,0,0.72),inset_0_2px_0_rgba(255,255,255,0.2)] ${
                isT14
                  ? 'border-[#2DD4BF]/50 bg-gradient-to-b from-[#334761] via-[#25354C] to-[#1A2537]'
                  : 'border-slate-400/50 bg-gradient-to-b from-[#3B4C6A] via-[#2C3B54] to-[#1F2B3F]'
              }`}
            >
              {/* Glare-shield top lip spanning the Citadis 405 hood */}
              <div className="pointer-events-none absolute inset-x-4 -top-2 h-2.5 rounded-t-xl border-t border-slate-300/35 bg-gradient-to-b from-[#455878] to-[#32435E]" />

              {/* Nighttime surface tint overlay (keeps preserve-3d intact on ancestors) */}
              {nightTintOpacity > 0.01 && (
                <div
                  className="pointer-events-none absolute inset-0 rounded-t-[24px] bg-[#040812]"
                  style={{ opacity: nightTintOpacity }}
                />
              )}

              {/* Citadis 405 Hood Layout:
                  Left minimal indicator bank (18%) | Center HERO Speed / Doors screen (50%) | Right SMALLER SAEIV (32%) */}
              <div
                style={{ width: deskMetrics.stageWidth }}
                className="relative grid grid-cols-[18%_50%_1fr] items-stretch gap-3.5 px-5"
              >
                {/* --- LEFT INDICATOR BANK: Minimal real status lamps ONLY (NO traction/braking gauge!) --- */}
                <div
                  data-testid="cab-left-indicators"
                  className={`flex flex-col justify-between rounded-xl border-2 border-slate-600/60 bg-gradient-to-b from-[#233046] to-[#172030] p-2.5 shadow-[inset_0_4px_10px_rgba(0,0,0,0.65),0_1px_0_rgba(255,255,255,0.14)] ${screenHeightClass}`}
                >
                  <div className="flex items-center justify-between border-b border-slate-600/40 pb-1.5 font-mono-tabular text-[9px] font-bold text-slate-300">
                    <span>{snapshot.lineShortCode ?? 'T9'} · {tram.activeCab}</span>
                    <span className={isT14 && tram.voltageMode === '25kV' ? 'text-amber-300' : 'text-sky-300'}>
                      {isT14 ? (tram.voltageMode ?? '25kV') : '750V'}
                    </span>
                  </div>

                  {/* Minimal engraved indicator lamps matching real Citadis 405 */}
                  <div className="grid grid-cols-2 gap-1.5 font-mono-tabular text-[10px] font-extrabold">
                    <span
                      className={`rounded border py-1.5 text-center ${
                        tram.isSlipping
                          ? 'border-amber-400 bg-amber-500/35 text-amber-100'
                          : 'border-slate-700 bg-[#0D141F] text-slate-500'
                      }`}
                    >
                      PAT
                    </span>
                    <span
                      className={`rounded border py-1.5 text-center ${
                        tram.isSliding
                          ? 'border-red-400 bg-red-500/35 text-red-100'
                          : 'border-slate-700 bg-[#0D141F] text-slate-500'
                      }`}
                    >
                      ENR
                    </span>
                    <span
                      className={`rounded border py-1.5 text-center ${
                        tram.sandingActive
                          ? 'border-sky-400 bg-sky-500/30 text-sky-100'
                          : 'border-slate-700 bg-[#0D141F] text-slate-300'
                      }`}
                    >
                      S {Math.round(tram.sandReservePct)}
                    </span>
                    <span
                      className={`rounded border py-1.5 text-center ${
                        tram.isEmergencyBrake
                          ? 'border-red-400 bg-red-600 text-white'
                          : 'border-slate-700 bg-[#0D141F] text-slate-500'
                      }`}
                    >
                      FU
                    </span>
                  </div>

                  {/* Active safety / T14 status line */}
                  <div className="flex items-center justify-between gap-1 font-mono-tabular text-[8.5px] font-bold">
                    {tram.isEmergencyBrake ? (
                      <span className="w-full rounded bg-red-600/90 py-1 text-center text-white">
                        FREIN URGENCE
                      </span>
                    ) : tram.passengerAlarmActive ? (
                      <span className="w-full rounded bg-red-600/90 py-1 text-center text-white">
                        ALARME VOY.
                      </span>
                    ) : tram.vacmaWarning ? (
                      <span className="w-full rounded bg-amber-400 py-1 text-center text-slate-950">
                        VACMA
                      </span>
                    ) : isT14 ? (
                      <>
                        <span className={tram.djTripped ? 'text-red-300' : 'text-emerald-300'}>
                          {tram.djTripped ? 'DJ OUV.' : 'DJ OK'}
                        </span>
                        <span className="text-slate-300">
                          PMR {tram.pmrRampState === 'RETRACTED' ? 'OFF' : 'ON'}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="text-slate-300">INV {tram.reverserPosition ?? 'AV'}</span>
                        <span className="text-sky-300">
                          VI {cruiseVal !== null ? `${cruiseVal}` : 'OFF'}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {/* --- CENTER HERO SCREEN: Door Synoptic (stationary) / Pure Digital Speedometer (moving) --- */}
                <div
                  data-testid="cab-center-screen"
                  className={`relative flex flex-col justify-between overflow-hidden rounded-xl border-[3px] border-slate-500/85 bg-[#060B12] p-2 shadow-[inset_0_10px_22px_rgba(0,0,0,0.95),0_1px_0_rgba(255,255,255,0.2)] ${screenHeightClass}`}
                >
                  {showStationaryDoors ? (
                    <>
                      <div className="flex min-h-0 flex-1 flex-col justify-center">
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
                      </div>

                      <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B121E] px-3 py-1">
                        <div className="flex items-baseline gap-1 font-mono-tabular">
                          <span className="text-xl font-black leading-none text-slate-100">
                            {displaySpeed}
                          </span>
                          <span className="text-[10px] font-bold text-slate-400">km/h</span>
                        </div>
                        <div className="flex min-w-0 items-center gap-2 text-xs">
                          <span className="shrink-0 font-mono-tabular text-[9px] font-bold text-emerald-300">
                            {atPlatformStation ? 'À QUAI' : 'ARRÊT'}
                          </span>
                          <span className="truncate font-display text-[12px] font-bold text-white">
                            {atPlatformStation
                              ? atPlatformStation.name
                              : nextStation
                                ? nextStation.name
                                : terminusName}
                          </span>
                        </div>
                        <span
                          className={`shrink-0 font-mono-tabular text-[10px] font-bold ${
                            approxScheduleMin < 0
                              ? 'text-red-300'
                              : approxScheduleMin > 0
                                ? 'text-emerald-300'
                                : 'text-slate-200'
                          }`}
                        >
                          {approxScheduleStr}
                        </span>
                      </div>
                    </>
                  ) : (
                    /* MOVING: Giant Pure Digital Speedometer (NO needle, NO circular gauge) */
                    <>
                      <div className="flex items-center justify-between px-2 pt-0.5 font-mono-tabular text-[11px] font-bold">
                        <span className="text-slate-400">
                          VMAX <span className="text-amber-300">{currentSpeedLimitKmh} km/h</span>
                        </span>
                        {upcomingSpeedLimit && upcomingSpeedLimit.limitKmh < currentSpeedLimitKmh ? (
                          <span className="text-[10px] text-amber-300">
                            ↘ TIV {upcomingSpeedLimit.limitKmh} · {upcomingSpeedLimit.distanceM} m
                          </span>
                        ) : cruiseVal !== null ? (
                          <span className="text-[10px] text-emerald-300">VI {cruiseVal}</span>
                        ) : (
                          <span className="text-[9.5px] text-slate-500">PORTES VERR.</span>
                        )}
                      </div>

                      <div className="flex flex-1 flex-col items-center justify-center">
                        <div className="flex items-baseline gap-2.5">
                          <span
                            className={`font-mono-tabular text-[74px] font-black leading-none tracking-tight ${
                              overspeed
                                ? 'text-red-400 drop-shadow-[0_0_16px_rgba(248,113,113,0.55)]'
                                : 'text-amber-200 drop-shadow-[0_0_14px_rgba(251,191,36,0.28)]'
                            }`}
                          >
                            {displaySpeed}
                          </span>
                          <span className="font-mono-tabular text-xl font-extrabold text-slate-400">
                            km/h
                          </span>
                        </div>

                        <div className="relative mt-2 h-3.5 w-[92%] overflow-hidden rounded-full border border-slate-700/80 bg-[#0D1521]">
                          <div
                            className={`h-full rounded-full transition-[width] duration-75 ${
                              overspeed
                                ? 'bg-gradient-to-r from-amber-500 to-red-500'
                                : isT14
                                  ? 'bg-gradient-to-r from-teal-500 to-cyan-300'
                                  : 'bg-gradient-to-r from-sky-600 to-sky-300'
                            }`}
                            style={{ width: `${speedPct}%` }}
                          />
                          <div
                            className="absolute inset-y-0 w-[3px] -translate-x-1/2 bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)]"
                            style={{ left: `${limitPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B121E] px-3 py-1 text-[10px]">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-display text-[12px] font-bold text-white">
                            {nextStation ? nextStation.name : terminusName}
                          </span>
                          <span className="shrink-0 font-mono-tabular font-bold text-sky-300">
                            {distToStationM < 1000
                              ? `${distToStationM} m`
                              : `${(distToStationM / 1000).toFixed(1)} km`}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono-tabular text-[10px] font-bold">
                          <span className={Math.abs(grade) >= 15 ? 'text-amber-300' : 'text-slate-400'}>
                            {grade > 0 ? `+${grade.toFixed(1)}` : grade.toFixed(1)}‰
                          </span>
                          <span
                            className={
                              approxScheduleMin < 0
                                ? 'text-red-300'
                                : approxScheduleMin > 0
                                  ? 'text-emerald-300'
                                  : 'text-slate-200'
                            }
                          >
                            {approxScheduleStr}
                          </span>
                          {isProvisionalActive && (
                            <span className="text-[9px] text-amber-200">TP</span>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* --- RIGHT SMALLER RECESSED SCREEN: Compact SAEIV --- */}
                <div
                  data-testid="cab-saeiv-screen"
                  className={`min-w-0 rounded-xl border-[3px] border-slate-500/80 bg-[#050910] p-1 shadow-[inset_0_10px_22px_rgba(0,0,0,0.96),0_1px_0_rgba(255,255,255,0.18)] ${screenHeightClass}`}
                >
                  <SAEIVPanel
                    snapshot={snapshot}
                    focusPccTrigger={saeivFocusSeq}
                    embeddedClassName="flex h-full w-full min-w-0 overflow-hidden rounded-lg border border-slate-800 bg-[#080E16]"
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
                </div>
              </div>
            </div>

            {/* ================= CHAMFERED 3D RIDGE SEAM FUSING UPPER HOOD & LOWER DECK ================= */}
            <div className="pointer-events-none relative z-10 h-3 w-[116%] border-x border-y border-black/60 bg-gradient-to-b from-[#495C7A] via-[#2C3A52] to-[#192334] shadow-[0_6px_14px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.28)]" />

            {/* ================= TIER 2: LOWER SLOPED CONTROL DECK (rotateX ~22°) ================= */}
            <div
              ref={lowerDeckRef}
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                transformOrigin: 'top center',
                transform: 'rotateX(22deg)',
              }}
              className={`pointer-events-auto relative flex w-[116%] justify-center border-x-[3px] border-b-4 pb-2.5 pt-2 shadow-[0_18px_36px_rgba(0,0,0,0.85),inset_0_2px_0_rgba(255,255,255,0.14)] ${
                isT14
                  ? 'border-[#13202F] bg-gradient-to-b from-[#2E4058] via-[#223045] to-[#182334]'
                  : 'border-[#141D2B] bg-gradient-to-b from-[#344560] via-[#26344B] to-[#1B2536]'
              }`}
            >
              {nightTintOpacity > 0.01 && (
                <div
                  className="pointer-events-none absolute inset-0 bg-[#040812]"
                  style={{ opacity: nightTintOpacity }}
                />
              )}

              {/* 3-Cluster Real Game Controls Welded to the Desk (no fake/unused buttons) */}
              <div
                style={{ width: deskMetrics.stageWidth }}
                className="relative grid grid-cols-[33%_36%_1fr] items-center gap-4 px-5"
              >
                {/* --- LEFT CLUSTER: INVERSEUR, DOOR BUTTONS, T14 & FU --- */}
                <div className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-600/45 bg-[#192334]/90 p-2.5 shadow-[inset_0_4px_12px_rgba(0,0,0,0.72),0_1px_0_rgba(255,255,255,0.1)]">
                  <div className="flex shrink-0 flex-col items-center gap-1.5">
                    <RotaryKnobSwitch
                      title="Inverseur"
                      sizePx={48}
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
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div className="grid grid-cols-3 gap-1.5">
                      <SquareCabSwitch
                        label={leftActive ? 'Fermer G' : canOpenLeft ? 'Bouton G' : 'Portes G'}
                        tone={leftActive ? 'emerald' : expectedPlatformSide === 'LEFT' ? 'sky' : 'neutral'}
                        active={leftActive || (expectedPlatformSide === 'LEFT' && tram.speedKmh < 1)}
                        icon={
                          leftActive ? (
                            <Lock className="h-4 w-4 text-emerald-300" />
                          ) : (
                            <DoorOpen className="h-4 w-4" />
                          )
                        }
                        onClick={() => props.onPressDoorSide('LEFT')}
                      />
                      <SquareCabSwitch
                        label="Forcer"
                        subLabel="FERM."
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
                        icon={<DoorClosed className="h-4 w-4" />}
                        onClick={() => props.onForceCloseDoors()}
                      />
                      <SquareCabSwitch
                        label={rightActive ? 'Fermer D' : canOpenRight ? 'Bouton D' : 'Portes D'}
                        tone={rightActive ? 'emerald' : expectedPlatformSide === 'RIGHT' ? 'sky' : 'neutral'}
                        active={rightActive || (expectedPlatformSide === 'RIGHT' && tram.speedKmh < 1)}
                        icon={
                          rightActive ? (
                            <Lock className="h-4 w-4 text-emerald-300" />
                          ) : (
                            <DoorOpen className="h-4 w-4" />
                          )
                        }
                        onClick={() => props.onPressDoorSide('RIGHT')}
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerHaptic('CONTROL');
                          props.onToggleDoorOpenMode();
                        }}
                        className={`rounded-md border px-1.5 py-2 font-mono-tabular text-[9px] font-extrabold transition ${
                          tram.doorOpenMode === 'MANUAL'
                            ? 'border-sky-400/75 bg-sky-500/20 text-sky-200'
                            : 'border-indigo-400/65 bg-indigo-500/20 text-indigo-200'
                        }`}
                      >
                        OUV. {tram.doorOpenMode === 'MANUAL' ? 'MAN.' : 'AUTO'}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerHaptic('CONTROL');
                          props.onToggleDoorAutoClose();
                        }}
                        className={`flex items-center justify-center gap-1 rounded-md border px-1.5 py-2 font-mono-tabular text-[9px] font-extrabold transition ${
                          tram.doorAutoCloseEnabled
                            ? 'border-emerald-400/75 bg-emerald-500/20 text-emerald-200'
                            : 'border-slate-700 bg-slate-800/85 text-slate-300'
                        }`}
                      >
                        <Unlock className="h-3 w-3" />
                        F.AUTO {tram.doorAutoCloseEnabled ? 'ON' : 'OFF'}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerHaptic('CONTROL');
                          props.onForceOpenSideDoors(targetForceSide);
                        }}
                        className="rounded-md border border-slate-600 bg-slate-800/90 px-1.5 py-2 font-mono-tabular text-[9px] font-extrabold text-slate-100 hover:bg-slate-700"
                      >
                        FORCER {targetForceSide === 'LEFT' ? 'G' : 'D'}
                      </button>
                    </div>

                    {isT14 && (
                      <div className="grid grid-cols-3 gap-1.5">
                        <SquareCabSwitch
                          compact
                          label={tram.voltageMode ?? '25kV'}
                          tone={tram.voltageMode === '25kV' ? 'amber' : 'sky'}
                          active
                          icon={<Zap className="h-3.5 w-3.5" />}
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
                      </div>
                    )}
                  </div>

                  <div className="shrink-0">
                    <EmergencyMushroomButton
                      sizePx={46}
                      isEmergencyBrake={tram.isEmergencyBrake}
                      onEmergencyBrake={props.onEmergencyBrake}
                      onReleaseEmergency={props.onReleaseEmergency}
                    />
                  </div>
                </div>

                {/* --- CENTER CLUSTER: UTILITY SWITCHES + WHITE-CAP VI LIMITER --- */}
                <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-slate-600/45 bg-[#192334]/90 p-2.5 shadow-[inset_0_4px_12px_rgba(0,0,0,0.72),0_1px_0_rgba(255,255,255,0.1)]">
                  <div className="grid grid-cols-4 gap-2">
                    <SquareCabSwitch
                      label="Sablage"
                      tone="sky"
                      active={tram.sandingActive}
                      icon={<Sparkles className="h-4 w-4" />}
                      onClick={() => props.onToggleSanding()}
                    />
                    <SquareCabSwitch
                      label={`Ess. ${tram.wiperLevel === 0 ? '0' : tram.wiperLevel === 1 ? 'I' : 'II'}`}
                      tone="sky"
                      active={tram.wiperLevel > 0}
                      icon={<Wind className="h-4 w-4" />}
                      onClick={() => props.onCycleWipers()}
                    />
                    <SquareCabSwitch
                      label="Lave-gl."
                      tone="sky"
                      active={(tram.washerActiveTimer ?? 0) > 0}
                      onClick={() => props.onTriggerWasher()}
                    />
                    <SquareCabSwitch
                      label="Désemb."
                      tone="amber"
                      active={Boolean(tram.defoggerOn)}
                      onClick={() => props.onToggleDefogger()}
                    />
                    <SquareCabSwitch
                      label="Phares"
                      tone="amber"
                      active={tram.headlights}
                      icon={<Lightbulb className="h-4 w-4" />}
                      onClick={() => props.onToggleHeadlights()}
                    />
                    <SquareCabSwitch
                      label="Route"
                      tone="sky"
                      active={Boolean(tram.highBeamsOn)}
                      onClick={() => props.onToggleHighBeams()}
                    />
                    <SquareCabSwitch
                      label={tram.passengerAlarmActive ? 'ALRM!' : tram.vacmaWarning ? 'VAC!' : 'VACMA'}
                      tone={tram.passengerAlarmActive || tram.vacmaWarning ? 'red' : 'emerald'}
                      active={Boolean(tram.passengerAlarmActive || tram.vacmaWarning)}
                      icon={
                        tram.passengerAlarmActive || tram.vacmaWarning ? (
                          <ShieldAlert className="h-4 w-4" />
                        ) : (
                          <ShieldCheck className="h-4 w-4" />
                        )
                      }
                      onClick={() => props.onAckVacma()}
                    />
                    <SquareCabSwitch
                      label={activeRadioIncident ? 'INC!' : 'Radio'}
                      tone={activeRadioIncident || canCallPcc ? 'amber' : 'sky'}
                      active={activeRadioIncident || canCallPcc}
                      icon={<Radio className="h-4 w-4" />}
                      onClick={() => props.onCallOrFocusPcc()}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-700/90 bg-[#0E1522] px-3 py-2 shadow-[inset_0_3px_8px_rgba(0,0,0,0.85)]">
                    <span className="shrink-0 font-mono-tabular text-[10px] font-extrabold uppercase tracking-wider text-slate-300">
                      VI Limiteur
                    </span>
                    <div className="flex flex-1 items-center justify-end gap-2">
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
                            className={`h-[42px] min-w-[60px] cursor-pointer rounded-md border-2 px-2.5 font-mono-tabular text-[13px] font-black transition active:translate-y-[2px] ${
                              isActive
                                ? kmh === null
                                  ? 'border-white bg-slate-100 text-slate-950 shadow-[0_0_10px_rgba(255,255,255,0.45)]'
                                  : 'border-emerald-200 bg-emerald-400 text-slate-950 shadow-[0_0_12px_rgba(52,211,153,0.6)]'
                                : 'border-slate-500 bg-gradient-to-b from-slate-100 to-slate-300 text-slate-900 shadow-[0_3px_0_#334155] hover:from-white hover:to-slate-200'
                            }`}
                          >
                            {kmh ?? 'OFF'}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* --- RIGHT CLUSTER: SLOTTED T-HANDLE MANIPULATOR, KLAXON/GONG & FU --- */}
                <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-600/45 bg-[#192334]/90 px-3 py-2 shadow-[inset_0_4px_12px_rgba(0,0,0,0.72),0_1px_0_rgba(255,255,255,0.1)]">
                  <CabManipulatorSlot
                    throttleCommand={tram.throttleCommand}
                    isEmergencyBrake={tram.isEmergencyBrake}
                    tractionEngaging={Boolean(snapshot.tractionEngaging)}
                    isDualis={isT14}
                    onSetCommand={props.onSetCommand}
                    onEmergencyBrake={props.onEmergencyBrake}
                    onReleaseEmergency={props.onReleaseEmergency}
                  />

                  <div className="flex flex-1 flex-col items-center justify-center gap-3">
                    <div className="flex items-center gap-4">
                      <RoundCabPushButton
                        sizePx={38}
                        variant="red"
                        label={isT14 ? 'TROMPE' : 'KLAXON'}
                        onClick={() => {
                          audioEngine.init();
                          props.onSoundHorn();
                        }}
                      />
                      <RoundCabPushButton
                        sizePx={38}
                        variant="yellow"
                        label="GONG"
                        onClick={() => {
                          audioEngine.init();
                          props.onRingGong();
                        }}
                      />
                    </div>
                  </div>

                  <div className="shrink-0 pr-1">
                    <EmergencyMushroomButton
                      sizePx={48}
                      isEmergencyBrake={tram.isEmergencyBrake}
                      onEmergencyBrake={props.onEmergencyBrake}
                      onReleaseEmergency={props.onReleaseEmergency}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* ================= TIER 3: SOLID FRONT CABINET FASCIA / KNEE-WELL APRON ================= */}
            <div className="pointer-events-none relative -mt-3 -mb-[350px] flex h-[380px] w-[116%] items-start justify-center border-x-2 border-t-2 border-slate-900 bg-gradient-to-b from-[#172132] via-[#101723] to-[#080C12] pt-5 shadow-[inset_0_16px_32px_rgba(0,0,0,0.8)]">
              <div className="flex w-[84%] items-start justify-between gap-6 px-6">
                <div className="h-[240px] w-[30%] rounded-b-2xl border border-slate-700/45 bg-gradient-to-b from-[#131C2B] to-[#0A0F18] shadow-inner" />
                <div className="flex h-[260px] w-[36%] flex-col items-center justify-start rounded-t-3xl border-x-2 border-t-2 border-slate-800 bg-[#06090F] pt-7 shadow-[inset_0_18px_36px_rgba(0,0,0,0.95)]">
                  <div className="h-3 w-44 rounded-full bg-slate-800/80" />
                </div>
                <div className="h-[240px] w-[30%] rounded-b-2xl border border-slate-700/45 bg-gradient-to-b from-[#131C2B] to-[#0A0F18] shadow-inner" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
