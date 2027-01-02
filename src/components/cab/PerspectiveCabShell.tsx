import React, { useEffect, useRef, useState } from 'react';
import { shouldShowStationaryDoorView } from '../../sim/cabPerspectiveMath';
import { stepNeedleInertia, type NeedleInertiaState } from '../../sim/immersionPhysics';
import {
  DoorSide,
  PlayerServiceMode,
  SimulationSnapshot,
} from '../../sim/types';
import { CabInteriorRig } from './CabInteriorRig';

interface PerspectiveCabShellProps {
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

export const PerspectiveCabShell: React.FC<PerspectiveCabShellProps> = React.memo((props) => {
  const {
    snapshot,
    expectedPlatformSide,
    mirrorSideOverride,
    currentSpeedLimitKmh,
  } = props;

  const { tram, nextStationIndex, stations } = snapshot;
  const nextStation = stations[nextStationIndex] ?? stations[stations.length - 1];

  // Full-width responsive 3D desk scaling: spans 100% of viewport width with zero black side gaps
  const [deskMetrics, setDeskMetrics] = useState({ scale: 1, stageWidth: 1400 });
  const [isCompactViewport, setIsCompactViewport] = useState(false);
  const [isShortLandscape, setIsShortLandscape] = useState(false);

  useEffect(() => {
    const updateScale = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const shortLand = vh < 500;
      const scaleW = vw / 1400;
      const availH = Math.max(240, vh - (shortLand ? 38 : 54));
      const estUnscaledH = shortLand ? 360 : 458;
      const scaleH = (availH * (shortLand ? 0.56 : 0.54)) / estUnscaledH;
      const nextScale = Math.max(0.46, Math.min(1.06, Math.min(scaleW, scaleH)));
      const stageWidth = Math.max(1340, Math.ceil(vw / nextScale));
      setDeskMetrics({
        scale: Number(nextScale.toFixed(3)),
        stageWidth,
      });
      setIsCompactViewport(vw < 980 || vh < 520);
      setIsShortLandscape(shortLand);
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, []);

  // Smooth digital speed readout inertia
  const [smoothSpeed, setSmoothSpeed] = useState(tram.speedKmh);
  const targetSpeedRef = useRef(tram.speedKmh);
  const speedStateRef = useRef<NeedleInertiaState>({ value: tram.speedKmh, velocity: 0 });
  const rafRef = useRef<number | null>(null);
  const timingRef = useRef({ lastTs: 0, lastEmit: 0 });
  targetSpeedRef.current = tram.speedKmh;

  const stepRef = useRef<(now: number) => void>(() => {});
  stepRef.current = (now: number) => {
    const dt = Math.min(0.04, Math.max(0.004, (now - timingRef.current.lastTs) / 1000));
    timingRef.current.lastTs = now;
    const nextSpd = stepNeedleInertia(speedStateRef.current, targetSpeedRef.current, dt, 138, 14.5);
    speedStateRef.current = nextSpd;
    const settled =
      Math.abs(targetSpeedRef.current - nextSpd.value) < 0.05 &&
      Math.abs(nextSpd.velocity) < 0.12;
    if (!settled) {
      if (now - timingRef.current.lastEmit >= 28) {
        timingRef.current.lastEmit = now;
        setSmoothSpeed(nextSpd.value);
      }
      rafRef.current = window.requestAnimationFrame((t) => stepRef.current(t));
    } else {
      speedStateRef.current = { value: targetSpeedRef.current, velocity: 0 };
      setSmoothSpeed(targetSpeedRef.current);
      rafRef.current = null;
    }
  };

  useEffect(() => {
    const needsAnim = Math.abs(targetSpeedRef.current - speedStateRef.current.value) > 0.03;
    if (needsAnim && rafRef.current === null) {
      const now = performance.now();
      timingRef.current.lastTs = now;
      timingRef.current.lastEmit = now;
      rafRef.current = window.requestAnimationFrame((t) => stepRef.current(t));
    }
  }, [tram.speedKmh]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // Nighttime cab dimming via non-filtering surface overlay so CSS preserve-3d is NEVER flattened
  const hDec = snapshot.currentHourDecimal;
  const nightBlend = hDec >= 20 || hDec < 6 ? 1 : hDec >= 18 ? (hDec - 18) / 2 : hDec < 8 ? (8 - hDec) / 2 : 0;
  const darkFactor = Math.max(nightBlend, snapshot.tunnelFactor ?? 0);
  const cabLightLvl = tram.cabLightLevel ?? 1;
  const nightTintOpacity = Math.max(
    0,
    Math.min(0.42, darkFactor * (cabLightLvl === 0 ? 0.36 : cabLightLvl === 1 ? 0.2 : 0.06))
  );

  // Digital speedometer & automatic stationary door visualization swap
  const maxSpeed = 100;
  const displaySpeed = Math.max(0, Math.round(smoothSpeed));
  const speedPct = Math.min(100, Math.max(0, (smoothSpeed / maxSpeed) * 100));
  const limitPct = Math.min(100, Math.max(0, (currentSpeedLimitKmh / maxSpeed) * 100));
  const overspeed = smoothSpeed > currentSpeedLimitKmh + 2;
  const showStationaryDoors = shouldShowStationaryDoorView(
    tram.speedKmh,
    tram.doorState,
    Boolean(tram.doorsLocked)
  );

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
    <CabInteriorRig
      {...props}
      activeMirrorSide={activeMirrorSide}
      blockedLen={blockedLen}
      showBlockedMonitorBanner={showBlockedMonitorBanner}
      deskMetrics={deskMetrics}
      isCompactViewport={isCompactViewport}
      isShortLandscape={isShortLandscape}
      nightTintOpacity={nightTintOpacity}
      displaySpeed={displaySpeed}
      speedPct={speedPct}
      limitPct={limitPct}
      overspeed={overspeed}
      showStationaryDoors={showStationaryDoors}
      grade={grade}
      cruiseVal={cruiseVal}
      leftActive={leftActive}
      canOpenLeft={canOpenLeft}
      rightActive={rightActive}
      canOpenRight={canOpenRight}
      targetForceSide={targetForceSide}
    />
  );
});
