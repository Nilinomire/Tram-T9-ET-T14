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
 * CabInteriorRig — Poste de conduite Alstom Citadis 405 du T9 inspiré des vraies photos :
 * - UN SEUL conteneur rigide (`overlayTransformRef`) soudé pixel-pour-pixel aux montants A
 *   et aux essuie-glaces du canvas (même translate3d + rotate, même pivot 50% 65%).
 * - Architecture authentique en L :
 *   1. Console latérale gauche (accoudoir gris ardoise, manipulateur à glissière verte/ambre/rouge,
 *      rotatifs Cabine / Salle / Clim sur le flanc).
 *   2. Arche frontale courbée anthracite (voyants minimaux + Inverseur, ÉCRAN CENTRAL HÉROS
 *      portes à l'arrêt / vitesse numérique pure en marche sans aiguille, compact SAEIV à droite).
 *   3. Aile droite inclinée noir brillant (boutons lumineux réels, VI Limiteur 15/20/40/OFF,
 *      Klaxon, Gong et coup-de-poing FU rouge/jaune sur le bord droit).
 *   4. Espace jambes ouvert au centre avec grille métallique au plancher.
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
  const screenH = isShortLandscape ? 'h-[144px]' : 'h-[178px]';

  return (
    <div
      data-testid="cab-interior-rig"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none"
    >
      {/* UNIQUE conteneur physique rigide soudé au châssis du tramway (0 px de dérive avec les montants A du canvas) */}
      <div
        ref={overlayTransformRef}
        data-testid="cab-rig-unified"
        className="pointer-events-none absolute inset-0 will-change-transform"
        style={{
          transformOrigin: '50% 65%',
          transform: 'translate3d(0px, 0px, 0) rotate(0deg)',
        }}
      >
        {/* === 1. MONITEUR QUAI / CAMÉRA LATÉRALE (soudé au montant A droit) === */}
        <div
          data-testid="cab-rig-upper-fixtures"
          className="pointer-events-none absolute inset-0"
        >
          {!sideCamCollapsed ? (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className={`pointer-events-auto absolute flex flex-col overflow-hidden rounded-lg border-2 bg-[#0B1018] shadow-[0_12px_28px_rgba(0,0,0,0.78)] transition-colors ${
                isDockedAtPlatform ? 'border-sky-400/80' : 'border-slate-700/90'
              }`}
              style={{
                right: isCompactViewport ? '2.4%' : '4.5%',
                top: isCompactViewport ? '6%' : '9%',
                width: isCompactViewport ? 'clamp(140px, 21vw, 196px)' : 'clamp(210px, 19vw, 276px)',
                height: isCompactViewport ? 'clamp(90px, 25vh, 128px)' : 'clamp(136px, 21vh, 196px)',
              }}
            >
              {/* Bras métallique reliant physiquement le boîtier au montant A droit */}
              <div className="pointer-events-none absolute -right-7 top-1/2 h-3.5 w-7 -translate-y-1/2 rounded-r bg-gradient-to-b from-[#2E3846] to-[#131922] shadow-md" />

              <div className="flex shrink-0 items-center justify-between gap-1 border-b border-slate-800 bg-[#141A23] px-2 py-1">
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
                <div className="flex shrink-0 items-center justify-between gap-0.5 border-t border-slate-800 bg-[#0F141C] px-1.5 py-0.5 font-mono-tabular text-[8px]">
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
              className="pointer-events-auto absolute right-4 top-4 flex items-center gap-1.5 rounded-lg border border-sky-400/50 bg-[#0E1622]/90 px-2.5 py-1.5 text-[10px] font-semibold text-sky-200 shadow-lg hover:bg-slate-800"
            >
              <Camera className="h-3.5 w-3.5 text-emerald-400" />
              <span>Écran quai</span>
            </button>
          )}
        </div>

        {/* === 2. POSTE DE CONDUITE CITADIS 405 EN L (soudé dans le même repère rigide) === */}
        <div
          ref={deskTransformRef}
          data-testid="cab-desk-rig"
          className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center"
        >
          <div
            style={{
              width: deskMetrics.stageWidth,
              transform: `scale(${deskMetrics.scale})`,
              transformOrigin: 'bottom center',
            }}
            className="relative flex flex-col items-center"
          >
            {/* Ligne de plancher / joues latérales prolongées pour éviter tout bord coupé */}
            <div className="pointer-events-none relative flex w-[124%] flex-col items-center">
              {/* --- ARCHE FRONTALE COURBÉE ANTHRACITE (inspirée directement des 2 photos réelles T9) --- */}
              <div
                ref={upperHoodRef}
                onPointerDown={(e) => e.stopPropagation()}
                className={`pointer-events-auto relative z-20 flex w-full justify-center rounded-t-[44px] border-x-[3px] border-t-[4px] pb-3 pt-3 shadow-[0_-20px_48px_rgba(0,0,0,0.78),inset_0_3px_0_rgba(255,255,255,0.16)] ${
                  isT14
                    ? 'border-[#2DD4BF]/35 bg-gradient-to-b from-[#2A3542] via-[#1C232D] to-[#11161D]'
                    : 'border-slate-400/35 bg-gradient-to-b from-[#2E3642] via-[#1C212A] to-[#11151B]'
                }`}
              >
                {/* Reflet courbe doux sur la casquette moulée Citadis 405 */}
                <div className="pointer-events-none absolute inset-x-10 -top-1.5 h-3 rounded-t-full bg-gradient-to-b from-slate-300/25 via-slate-400/10 to-transparent" />

                {/* Teinte nocturne non-filtrante (conserve toute la netteté et le hit-testing) */}
                {nightTintOpacity > 0.01 && (
                  <div
                    className="pointer-events-none absolute inset-0 rounded-t-[40px] bg-[#04070D]"
                    style={{ opacity: nightTintOpacity }}
                  />
                )}

                {/* Contenu principal de l'arche : Voyants+Inverseur | HERO Vitesse/Portes | Compact SAEIV */}
                <div
                  style={{ width: deskMetrics.stageWidth }}
                  className="relative grid grid-cols-[20%_49%_1fr] items-stretch gap-3 px-6"
                >
                  {/* Bloc gauche : Inverseur rond + voyants essentiels (AUCUNE jauge d'effort !) */}
                  <div
                    data-testid="cab-left-indicators"
                    className={`flex flex-col justify-between rounded-2xl border-2 border-[#3C4654]/80 bg-gradient-to-b from-[#1A2029] to-[#0E1218] p-2.5 shadow-[inset_0_6px_14px_rgba(0,0,0,0.85),0_1px_0_rgba(255,255,255,0.1)] ${screenH}`}
                  >
                    <div className="flex items-center justify-between border-b border-slate-700/50 pb-1 font-mono-tabular text-[9px] font-bold text-slate-300">
                      <span>{snapshot.lineShortCode ?? 'T9'} · CAB {tram.activeCab}</span>
                      <span className={isT14 && tram.voltageMode === '25kV' ? 'text-amber-300' : 'text-sky-300'}>
                        {isT14 ? (tram.voltageMode ?? '25kV') : '750V'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <RotaryKnobSwitch
                        title="Inverseur"
                        sizePx={46}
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

                      <div className="grid flex-1 grid-cols-2 gap-1.5 font-mono-tabular text-[9.5px] font-extrabold">
                        <span
                          className={`rounded border py-1.5 text-center ${
                            tram.isSlipping
                              ? 'border-amber-400 bg-amber-500/35 text-amber-100'
                              : 'border-slate-800 bg-[#080B10] text-slate-500'
                          }`}
                        >
                          PAT
                        </span>
                        <span
                          className={`rounded border py-1.5 text-center ${
                            tram.isSliding
                              ? 'border-red-400 bg-red-500/35 text-red-100'
                              : 'border-slate-800 bg-[#080B10] text-slate-500'
                          }`}
                        >
                          ENR
                        </span>
                        <span
                          className={`rounded border py-1.5 text-center ${
                            tram.sandingActive
                              ? 'border-sky-400 bg-sky-500/30 text-sky-100'
                              : 'border-slate-800 bg-[#080B10] text-slate-300'
                          }`}
                        >
                          S{Math.round(tram.sandReservePct)}
                        </span>
                        <span
                          className={`rounded border py-1.5 text-center ${
                            tram.isEmergencyBrake
                              ? 'border-red-400 bg-red-600 text-white'
                              : 'border-slate-800 bg-[#080B10] text-slate-500'
                          }`}
                        >
                          FU
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-1 rounded-lg border border-slate-800/80 bg-[#080B10] px-2 py-1 font-mono-tabular text-[8.5px] font-bold">
                      {tram.isEmergencyBrake ? (
                        <span className="w-full text-center text-red-400">FREIN URGENCE ACTIF</span>
                      ) : tram.passengerAlarmActive ? (
                        <span className="w-full text-center text-red-400">ALARME VOYAGEUR</span>
                      ) : tram.vacmaWarning ? (
                        <span className="w-full text-center text-amber-300">ACQUITTEMENT VACMA</span>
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
                          <span className="text-slate-400">INV {tram.reverserPosition ?? 'AV'}</span>
                          <span className="text-sky-300">
                            VI {cruiseVal !== null ? `${cruiseVal} km/h` : 'OFF'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Écran CENTRAL HÉROS : Synoptique portes à l'arrêt / Compteur numérique pur en marche */}
                  <div
                    data-testid="cab-center-screen"
                    className={`relative flex flex-col justify-between overflow-hidden rounded-2xl border-[3px] border-[#3F4A59] bg-[#06090E] p-2 shadow-[inset_0_10px_24px_rgba(0,0,0,0.95),0_1px_0_rgba(255,255,255,0.12)] ${screenH}`}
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

                        <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B1017] px-3 py-1">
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
                              className={`font-mono-tabular text-[70px] font-black leading-none tracking-tight ${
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

                          <div className="relative mt-1.5 h-3 w-[92%] overflow-hidden rounded-full border border-slate-700/80 bg-[#0D131C]">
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

                        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B1017] px-3 py-1 text-[10px]">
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

                  {/* Écran droit compact SAEIV (façon pupitre réel T9) */}
                  <div
                    data-testid="cab-saeiv-screen"
                    className={`min-w-0 rounded-2xl border-[3px] border-[#39424F] bg-[#05080D] p-1 shadow-[inset_0_10px_22px_rgba(0,0,0,0.96),0_1px_0_rgba(255,255,255,0.12)] ${screenH}`}
                  >
                    <SAEIVPanel
                      snapshot={snapshot}
                      focusPccTrigger={saeivFocusSeq}
                      embeddedClassName="flex h-full w-full min-w-0 overflow-hidden rounded-xl border border-slate-800 bg-[#080C12]"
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

              {/* --- NIVEAU INFÉRIEUR EN L : CONSOLE GAUCHE (manipulateur + rotatifs) | ESPACE JAMBES | AILE DROITE INCLINÉE --- */}
              <div
                ref={lowerDeckRef}
                onPointerDown={(e) => e.stopPropagation()}
                className="pointer-events-auto relative z-10 -mt-1 flex w-full justify-center bg-gradient-to-b from-[#171C24] via-[#10141A] to-[#0A0D11] pb-4 pt-2 shadow-[0_22px_40px_rgba(0,0,0,0.92)]"
              >
                {nightTintOpacity > 0.01 && (
                  <div
                    className="pointer-events-none absolute inset-0 bg-[#04070D]"
                    style={{ opacity: nightTintOpacity }}
                  />
                )}

                <div
                  style={{ width: deskMetrics.stageWidth }}
                  className="relative grid grid-cols-[27%_22%_1fr] items-stretch gap-4 px-5"
                >
                  {/* 1) CONSOLE LATÉRALE GAUCHE (fidèle aux 2 photos réelles : accoudoir gris + rotatifs + manipulateur T vert/ambre/rouge) */}
                  <div className="relative flex items-center justify-between gap-2.5 rounded-2xl border-2 border-[#4B5868]/80 bg-gradient-to-br from-[#414C5A] via-[#2F3844] to-[#1D232B] px-3 py-2.5 shadow-[inset_0_2px_0_rgba(255,255,255,0.22),0_10px_24px_rgba(0,0,0,0.75)]">
                    {/* Rotatifs latéraux Cabine / Salle / Clim soudés dans le flanc de l'accoudoir */}
                    <div className="flex flex-col items-center justify-between gap-1.5 rounded-xl border border-[#242B35] bg-[#181E26]/90 px-2 py-2 shadow-inner">
                      <RotaryKnobSwitch
                        title="Cabine"
                        sizePx={30}
                        accentColor="#FBBF24"
                        headerIcon={<Lightbulb className="h-2.5 w-2.5 text-amber-300" />}
                        value={tram.cabLightLevel ?? 1}
                        options={[
                          { value: 0, label: '0' },
                          { value: 1, label: '1' },
                          { value: 2, label: '2' },
                        ]}
                        onChange={(lvl) => props.onSetCabLightLevel(lvl)}
                      />
                      <RotaryKnobSwitch
                        title="Salle"
                        sizePx={30}
                        accentColor="#FDE047"
                        headerIcon={<Sun className="h-2.5 w-2.5 text-yellow-200" />}
                        value={tram.saloonLightLevel ?? 2}
                        options={[
                          { value: 0, label: '0' },
                          { value: 1, label: '1' },
                          { value: 2, label: '2' },
                        ]}
                        onChange={(lvl) => props.onSetSaloonLightLevel(lvl)}
                      />
                      <RotaryKnobSwitch
                        title="Clim"
                        sizePx={30}
                        accentColor={
                          tram.hvacMode === 'HEAT'
                            ? '#F97316'
                            : tram.hvacMode === 'AC'
                              ? '#38BDF8'
                              : '#94A3B8'
                        }
                        headerIcon={
                          tram.hvacMode === 'HEAT' ? (
                            <Flame className="h-2.5 w-2.5 text-orange-400" />
                          ) : tram.hvacMode === 'AC' ? (
                            <Snowflake className="h-2.5 w-2.5 text-sky-300" />
                          ) : (
                            <Fan className="h-2.5 w-2.5 text-slate-300" />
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

                    {/* Bande colorée verte/jaune/rouge iconique du Citadis 405 */}
                    <div className="pointer-events-none h-[82%] w-1.5 shrink-0 rounded-full bg-gradient-to-b from-emerald-500 via-amber-400 to-red-600 shadow-[0_0_6px_rgba(0,0,0,0.6)]" />

                    {/* Manipulateur de traction/freinage à gauche comme sur le vrai T9 */}
                    <div className="relative flex flex-1 flex-col items-center justify-center">
                      <CabManipulatorSlot
                        throttleCommand={tram.throttleCommand}
                        isEmergencyBrake={tram.isEmergencyBrake}
                        tractionEngaging={Boolean(snapshot.tractionEngaging)}
                        isDualis={isT14}
                        onSetCommand={props.onSetCommand}
                        onEmergencyBrake={props.onEmergencyBrake}
                        onReleaseEmergency={props.onReleaseEmergency}
                      />
                    </div>
                  </div>

                  {/* 2) ESPACE JAMBES OUVERT AVEC GRILLE MÉTALLIQUE AU PLANCHER (comme sur la photo 2 !) */}
                  <div className="pointer-events-none flex flex-col items-center justify-end overflow-hidden rounded-t-3xl border-x-2 border-t border-[#222933] bg-gradient-to-b from-[#07090D] via-[#0B0F14] to-[#19202A] px-4 pb-2 pt-8 shadow-[inset_0_22px_36px_rgba(0,0,0,0.98)]">
                    <div className="mb-3 h-2 w-24 rounded-full bg-[#242C36]/75" />
                    {/* Grille métallique d'aération au plancher */}
                    <div className="flex h-[96px] w-full flex-col justify-between rounded-t-xl border border-slate-500/35 bg-gradient-to-b from-[#3A434F] to-[#232A33] p-2.5 shadow-[inset_0_2px_6px_rgba(255,255,255,0.12)]">
                      {[0, 1, 2, 3, 4].map((slot) => (
                        <div key={slot} className="h-2 w-full rounded-full bg-[#090D12]/90 shadow-inner" />
                      ))}
                    </div>
                  </div>

                  {/* 3) AILE DROITE INCLINÉE NOIR BRILLANT (fidèle à la photo 2 : touches réelles + VI + Klaxon/Gong + FU) */}
                  <div className="flex flex-col justify-between gap-2.5 rounded-2xl border-2 border-[#363F4B] bg-gradient-to-b from-[#1A2029] via-[#12161D] to-[#0C0F14] p-3 shadow-[inset_0_2px_0_rgba(255,255,255,0.12),0_12px_26px_rgba(0,0,0,0.85)]">
                    {/* Rangée haute : Commandes portes + modes + T14 */}
                    <div className="flex items-center gap-2">
                      <div className="grid flex-1 grid-cols-6 gap-1.5">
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
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerHaptic('CONTROL');
                            props.onToggleDoorOpenMode();
                          }}
                          className={`rounded-md border px-1 py-1.5 font-mono-tabular text-[8.5px] font-extrabold transition ${
                            tram.doorOpenMode === 'MANUAL'
                              ? 'border-sky-400/75 bg-sky-500/20 text-sky-200'
                              : 'border-indigo-400/65 bg-indigo-500/20 text-indigo-200'
                          }`}
                        >
                          {tram.doorOpenMode === 'MANUAL' ? 'OUV. MAN' : 'OUV. AUTO'}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerHaptic('CONTROL');
                            props.onToggleDoorAutoClose();
                          }}
                          className={`flex flex-col items-center justify-center rounded-md border px-1 py-1 font-mono-tabular text-[8.5px] font-extrabold transition ${
                            tram.doorAutoCloseEnabled
                              ? 'border-emerald-400/75 bg-emerald-500/20 text-emerald-200'
                              : 'border-slate-700 bg-slate-800/85 text-slate-300'
                          }`}
                        >
                          <Unlock className="mb-0.5 h-3 w-3" />
                          <span>F.A {tram.doorAutoCloseEnabled ? 'ON' : 'OFF'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerHaptic('CONTROL');
                            props.onForceOpenSideDoors(targetForceSide);
                          }}
                          className="rounded-md border border-slate-600 bg-slate-800/90 px-1 py-1.5 font-mono-tabular text-[8.5px] font-extrabold text-slate-100 hover:bg-slate-700"
                        >
                          FORC. {targetForceSide === 'LEFT' ? 'G' : 'D'}
                        </button>
                      </div>
                    </div>

                    {/* Rangée médiane : Utilitaires cabine réels (8 boutons lumineux) */}
                    <div className="grid grid-cols-8 gap-1.5">
                      <SquareCabSwitch
                        compact
                        label="Sablage"
                        tone="sky"
                        active={tram.sandingActive}
                        icon={<Sparkles className="h-3.5 w-3.5" />}
                        onClick={() => props.onToggleSanding()}
                      />
                      <SquareCabSwitch
                        compact
                        label={`Ess. ${tram.wiperLevel === 0 ? '0' : tram.wiperLevel === 1 ? 'I' : 'II'}`}
                        tone="sky"
                        active={tram.wiperLevel > 0}
                        icon={<Wind className="h-3.5 w-3.5" />}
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
                      <SquareCabSwitch
                        compact
                        label="Phares"
                        tone="amber"
                        active={tram.headlights}
                        icon={<Lightbulb className="h-3.5 w-3.5" />}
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
                            <ShieldAlert className="h-3.5 w-3.5" />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5" />
                          )
                        }
                        onClick={() => props.onAckVacma()}
                      />
                      <SquareCabSwitch
                        compact
                        label={activeRadioIncident ? 'INC!' : 'Radio'}
                        tone={activeRadioIncident || canCallPcc ? 'amber' : 'sky'}
                        active={activeRadioIncident || canCallPcc}
                        icon={<Radio className="h-3.5 w-3.5" />}
                        onClick={() => props.onCallOrFocusPcc()}
                      />
                    </div>

                    {/* Rangée basse : VI Limiteur + T14 optionnel + Klaxon/Gong + gros coup-de-poing FU */}
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex flex-1 items-center gap-2 rounded-xl border border-slate-700/80 bg-[#0B0F15] px-2.5 py-1.5 shadow-inner">
                        <span className="shrink-0 font-mono-tabular text-[9px] font-extrabold uppercase tracking-wider text-slate-400">
                          VI
                        </span>
                        <div className="flex flex-1 items-center gap-1.5">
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
                                className={`h-[34px] min-w-[44px] flex-1 cursor-pointer rounded-md border-2 px-1.5 font-mono-tabular text-[12px] font-black transition active:translate-y-[1px] ${
                                  isActive
                                    ? kmh === null
                                      ? 'border-white bg-slate-100 text-slate-950 shadow-[0_0_8px_rgba(255,255,255,0.4)]'
                                      : 'border-emerald-200 bg-emerald-400 text-slate-950 shadow-[0_0_10px_rgba(52,211,153,0.5)]'
                                    : 'border-slate-500 bg-gradient-to-b from-slate-100 to-slate-300 text-slate-900 shadow-[0_2px_0_#334155] hover:from-white hover:to-slate-200'
                                }`}
                              >
                                {kmh ?? 'OFF'}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {isT14 && (
                        <div className="flex shrink-0 items-center gap-1">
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
                            label={tram.djTripped ? 'RÉARM' : 'DJ OK'}
                            tone={tram.djTripped ? 'red' : 'emerald'}
                            active={Boolean(tram.djTripped)}
                            onClick={() => props.onResetCircuitBreaker()}
                          />
                          <SquareCabSwitch
                            compact
                            label="PMR"
                            tone="sky"
                            active={tram.pmrRampState !== 'RETRACTED'}
                            onClick={() => props.onTogglePmrRamp()}
                          />
                        </div>
                      )}

                      <div className="flex shrink-0 items-center gap-3 pl-1">
                        <RoundCabPushButton
                          sizePx={34}
                          variant="red"
                          label={isT14 ? 'TROMPE' : 'KLAXON'}
                          onClick={() => {
                            audioEngine.init();
                            props.onSoundHorn();
                          }}
                        />
                        <RoundCabPushButton
                          sizePx={34}
                          variant="yellow"
                          label="GONG"
                          onClick={() => {
                            audioEngine.init();
                            props.onRingGong();
                          }}
                        />
                        <EmergencyMushroomButton
                          sizePx={42}
                          compact
                          isEmergencyBrake={tram.isEmergencyBrake}
                          onEmergencyBrake={props.onEmergencyBrake}
                          onReleaseEmergency={props.onReleaseEmergency}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Jupe basse anti-trou si le conducteur baisse fortement la tête */}
              <div className="pointer-events-none -mb-[420px] h-[420px] w-full bg-gradient-to-b from-[#0A0D11] to-[#05070A]" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
