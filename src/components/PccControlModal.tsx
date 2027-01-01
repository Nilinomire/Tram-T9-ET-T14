import React, { useCallback, useMemo, useRef, useState } from 'react';
import { T14PccSynopticMap } from './T14PccSynopticMap';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Ban,
  Camera,
  Check,
  Clock,
  FastForward,
  Gauge,
  MapPin,
  Megaphone,
  PauseCircle,
  PlayCircle,
  PlusCircle,
  Radio,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  Sliders,
  TrafficCone,
  TrainFront,
  Trash2,
  User,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { PROVISIONAL_CROSSOVER_STATION_IDS } from '../sim/t9LineData';
import {
  PccDecisionCategory,
  PccTramDebugAction,
  PlayerRole,
  PlayerServiceMode,
  SandboxSettings,
  SimulationSnapshot,
  StationSielInfo,
  TerminusSwitchAspect,
} from '../sim/types';

interface PccControlModalProps {
  snapshot: SimulationSnapshot;
  getStationSiel?: (stationId: string) => StationSielInfo;
  onClose: () => void;
  onSetPlayerRole: (role: PlayerRole) => void;
  onSetHeadwayOverride: (headwayMin: number | null) => void;
  onDispatchOrly: () => void;
  onSetProvisionalTerminus: (stationId: string | null) => void;
  onForceEqualize: () => void;
  onHoldOrReleaseTram: (tramId: string, action: 'HOLD_60' | 'RELEASE') => void;
  onSetTramPace: (tramId: string, mode: 'CATCHUP' | 'SLOW' | 'NORMAL') => void;
  onSetTramProvisionalTerminus: (tramId: string, stationId: string | null) => void;
  onSkipNextStop: (tramId: string) => void;
  onSendToOrlyDepot?: (tramId: string) => void;
  onToggleTrafficInterruption: () => void;
  onToggleLocalInterruption?: () => void;
  onClearDisruptions: () => void;
  onToggleAutoRegulation?: () => void;
  onUpdateSandbox?: (partial: Partial<SandboxSettings>) => void;
  onDebugTramAction?: (tramId: string, action: PccTramDebugAction) => void;
  onDebugResetAllSignals?: () => void;
  onDebugRecalculateSchedules?: () => void;
  onToggleStationSectionInterruption?: (stationId: string) => void;
  onSetStationClosed?: (stationId: string, closed?: boolean) => void;
  onStationHoldAction?: (stationId: string, action: 'HOLD_60' | 'RELEASE') => void;
  onStationSignalControl?: (
    stationId: string,
    mode: 'AUTO' | 'FORCE_OPEN' | 'HOLD_RED'
  ) => void;
  onStationCrowdAction?: (
    stationId: string,
    action: 'EVACUATE' | 'SURGE',
    direction?: 'DIR1' | 'DIR2' | 'BOTH'
  ) => void;
  onStationAnnouncement?: (
    stationId: string,
    preset: 'PERTURBATION' | 'RETARD' | 'EVACUATION' | 'NORMAL'
  ) => void;
  onStationIncidentAction?: (
    stationId: string,
    kind: 'BAGAGE_OUBLIE' | 'MALAISE_VOYAGEUR' | 'DEFAUT_SIGNAL' | 'CLEAR'
  ) => void;
  onTramExtraAction?: (
    tramId: string,
    action: 'HOLD_30' | 'EVACUATE_HLP' | 'RADIO_CALL'
  ) => void;
  onSetPlayerServiceMode?: (mode: PlayerServiceMode) => void;
}

interface FleetEntry {
  id: string;
  label: string;
  track: 1 | 2;
  isPlayer: boolean;
  s: number;
  speedKmh: number;
  delaySec: number;
  statusLabel: string;
  destination: string;
  nearestStation: string;
  heldOrDelayed: boolean;
  heldManually: boolean;
  provisionalShortTurn: boolean;
  paceMode: 'CATCHUP' | 'SLOW' | 'NORMAL';
  skipNextStop: boolean;
  skipTargetStationName: string | null;
  shortTurnStationId: string | null;
  shortTurnStationName: string | null;
  turnaroundPhase: string;
  tiroirBranch?: 1 | 2;
  retiringToOrlyDepot?: boolean;
  inInterruptedZone?: boolean;
  noPassengers?: boolean;
  passengerCount: number;
  maxPassengers: number;
}

function formatDelayLabel(delaySec: number): {
  text: string;
  shortText: string;
  tone: 'LATE' | 'CRITICAL' | 'EARLY' | 'ON_TIME';
} {
  const mins = Math.round(delaySec / 60);
  if (mins >= 3) {
    return { text: `+${mins} min Retard`, shortText: `+${mins}m R`, tone: 'CRITICAL' };
  }
  if (mins >= 1) {
    return { text: `+${mins} min Retard`, shortText: `+${mins}m R`, tone: 'LATE' };
  }
  if (mins <= -1) {
    const absM = Math.abs(mins);
    return { text: `-${absM} min Avance`, shortText: `-${absM}m A`, tone: 'EARLY' };
  }
  return { text: 'À l’heure', shortText: '0m', tone: 'ON_TIME' };
}

const CATEGORY_META: Record<
  PccDecisionCategory,
  { label: string; badgeClass: string }
> = {
  DEPOT: {
    label: 'DÉPÔT ORLY',
    badgeClass: 'border-sky-500/50 bg-sky-950/70 text-sky-200',
  },
  PROVISIONAL: {
    label: 'TP / RETOURN.',
    badgeClass: 'border-amber-500/50 bg-amber-950/70 text-amber-200',
  },
  HOLD: {
    label: 'RETENUE',
    badgeClass: 'border-orange-500/50 bg-orange-950/70 text-orange-200',
  },
  EQUALIZE: {
    label: 'LISSAGE',
    badgeClass: 'border-indigo-500/50 bg-indigo-950/70 text-indigo-200',
  },
  RECOVERY: {
    label: 'TRAFIC',
    badgeClass: 'border-emerald-500/50 bg-emerald-950/70 text-emerald-200',
  },
  T3A: {
    label: 'CROIS. T3a',
    badgeClass: 'border-teal-500/50 bg-teal-950/70 text-teal-200',
  },
  MANUAL: {
    label: 'ORDRE PCC',
    badgeClass: 'border-cyan-400/60 bg-cyan-950/75 text-cyan-100',
  },
};

const HEADWAY_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: 'Auto' },
  { value: 2, label: '2 min' },
  { value: 3, label: '3 min' },
  { value: 4, label: '4 min' },
  { value: 5, label: '5 min' },
  { value: 6, label: '6 min' },
  { value: 8, label: '8 min' },
];

const T14_HEADWAY_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: 'Auto' },
  { value: 15, label: '15 min' },
  { value: 20, label: '20 min' },
  { value: 30, label: '30 min' },
  { value: 40, label: '40 min' },
  { value: 45, label: '45 min' },
  { value: 60, label: '60 min' },
];

export const PccControlModal: React.FC<PccControlModalProps> = ({
  snapshot,
  getStationSiel,
  onClose,
  onSetPlayerRole,
  onSetHeadwayOverride,
  onDispatchOrly,
  onSetProvisionalTerminus,
  onForceEqualize,
  onHoldOrReleaseTram,
  onSetTramPace,
  onSetTramProvisionalTerminus,
  onSkipNextStop,
  onSendToOrlyDepot,
  onToggleTrafficInterruption,
  onToggleLocalInterruption,
  onClearDisruptions,
  onToggleAutoRegulation,
  onUpdateSandbox,
  onDebugTramAction,
  onDebugResetAllSignals,
  onDebugRecalculateSchedules,
  onToggleStationSectionInterruption,
  onSetStationClosed,
  onStationHoldAction,
  onStationSignalControl,
  onStationCrowdAction,
  onStationAnnouncement,
  onStationIncidentAction,
  onTramExtraAction,
  onSetPlayerServiceMode,
}) => {
  const [selectionMode, setSelectionMode] = useState<'TRAM' | 'STATION'>('TRAM');
  const [selectedTramId, setSelectedTramId] = useState<string>('PLAYER');
  const [selectedStationId, setSelectedStationId] = useState<string | null>(null);
  const [trackFilter, setTrackFilter] = useState<'ALL' | 'T1' | 'T2' | 'ALERT'>('ALL');
  const [tpSelection, setTpSelection] = useState<string>(
    snapshot.pccRegulation.provisionalTerminusId ?? 'porte-de-choisy'
  );
  const [tramTpSelection, setTramTpSelection] = useState<string>('');
  const [isMapSwiping, setIsMapSwiping] = useState(false);
  const [mapZoom, setMapZoom] = useState(1);

  const mapScrollRef = useRef<HTMLDivElement | null>(null);
  const mapZoomRef = useRef(1);
  const pinchStateRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
    anchorFrac: number;
    anchorClientX: number;
  }>({
    active: false,
    startDist: 0,
    startZoom: 1,
    anchorFrac: 0.5,
    anchorClientX: 0,
  });
  mapZoomRef.current = mapZoom;
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number | null;
    pointerType: string;
    startX: number;
    startY: number;
    startScrollLeft: number;
    movedPx: number;
    lockedAxis: 'NONE' | 'X' | 'Y';
  }>({
    active: false,
    pointerId: null,
    pointerType: 'mouse',
    startX: 0,
    startY: 0,
    startScrollLeft: 0,
    movedPx: 0,
    lockedAxis: 'NONE',
  });
  const suppressMapClickRef = useRef(false);

  const handleMapPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const el = mapScrollRef.current;
    if (!el) return;
    suppressMapClickRef.current = false;
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: el.scrollLeft,
      movedPx: 0,
      lockedAxis: 'NONE',
    };
    if (e.pointerType !== 'touch') {
      setIsMapSwiping(true);
    }
  }, []);

  const handleMapPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    const el = mapScrollRef.current;
    if (!st.active || !el) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    const dist = Math.hypot(dx, dy);
    if (dist > st.movedPx) st.movedPx = dist;
    if (dist > 6) {
      suppressMapClickRef.current = true;
    }

    if (st.lockedAxis === 'NONE' && dist > 5) {
      if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
        st.lockedAxis = 'X';
        setIsMapSwiping(true);
      } else {
        st.lockedAxis = 'Y';
      }
    }

    if (st.pointerType !== 'touch' && st.lockedAxis !== 'Y') {
      el.scrollLeft = st.startScrollLeft - dx;
    }
  }, []);

  const handleMapPointerEnd = useCallback(() => {
    const st = dragStateRef.current;
    if (!st.active) return;
    st.active = false;
    st.pointerId = null;
    st.lockedAxis = 'NONE';
    setIsMapSwiping(false);
    if (suppressMapClickRef.current) {
      window.setTimeout(() => {
        suppressMapClickRef.current = false;
      }, 60);
    }
  }, []);

  const applyMapZoom = useCallback((nextZoomRaw: number, focalClientX?: number) => {
    const el = mapScrollRef.current;
    const clamped = Math.max(0.55, Math.min(3.0, Math.round(nextZoomRaw * 100) / 100));
    if (el) {
      const rect = el.getBoundingClientRect();
      const fx = focalClientX !== undefined ? focalClientX - rect.left : rect.width * 0.5;
      const oldW = Math.max(1, el.scrollWidth);
      const frac = (el.scrollLeft + fx) / oldW;
      setMapZoom(clamped);
      window.requestAnimationFrame(() => {
        const cur = mapScrollRef.current;
        if (!cur) return;
        const newW = cur.scrollWidth;
        cur.scrollLeft = Math.max(0, frac * newW - fx);
      });
    } else {
      setMapZoom(clamped);
    }
  }, []);

  const handleMapTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const el = mapScrollRef.current;
    if (!el) return;
    if (e.touches.length === 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.max(1, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      const midX = (t0.clientX + t1.clientX) * 0.5;
      const rect = el.getBoundingClientRect();
      const localX = midX - rect.left;
      const anchorFrac = (el.scrollLeft + localX) / Math.max(1, el.scrollWidth);
      dragStateRef.current.active = false;
      pinchStateRef.current = {
        active: true,
        startDist: dist,
        startZoom: mapZoomRef.current,
        anchorFrac,
        anchorClientX: localX,
      };
      suppressMapClickRef.current = true;
      setIsMapSwiping(false);
      return;
    }
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    suppressMapClickRef.current = false;
    dragStateRef.current = {
      active: true,
      pointerId: null,
      pointerType: 'touch',
      startX: touch.clientX,
      startY: touch.clientY,
      startScrollLeft: el.scrollLeft,
      movedPx: 0,
      lockedAxis: 'X',
    };
    setIsMapSwiping(true);
  }, []);

  const handleMapTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const el = mapScrollRef.current;
    if (!el) return;
    if (e.touches.length === 2 && pinchStateRef.current.active) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.max(1, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      const ratio = dist / Math.max(1, pinchStateRef.current.startDist);
      const nextZoom = Math.max(0.55, Math.min(3.0, pinchStateRef.current.startZoom * ratio));
      const anchorFrac = pinchStateRef.current.anchorFrac;
      const localX = (t0.clientX + t1.clientX) * 0.5 - el.getBoundingClientRect().left;
      setMapZoom(nextZoom);
      window.requestAnimationFrame(() => {
        const cur = mapScrollRef.current;
        if (!cur) return;
        cur.scrollLeft = Math.max(0, anchorFrac * cur.scrollWidth - localX);
      });
      suppressMapClickRef.current = true;
      e.stopPropagation();
      return;
    }
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const st = dragStateRef.current;
    if (!st.active) return;
    const dx = touch.clientX - st.startX;
    const dy = touch.clientY - st.startY;
    const dist = Math.hypot(dx, dy);
    if (dist > st.movedPx) st.movedPx = dist;
    if (dist > 6) {
      suppressMapClickRef.current = true;
    }
    e.stopPropagation();
  }, []);

  const handleMapTouchEnd = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2 && pinchStateRef.current.active) {
      pinchStateRef.current.active = false;
      window.setTimeout(() => {
        suppressMapClickRef.current = false;
      }, 90);
    }
    if (e.touches.length === 0) {
      handleMapPointerEnd();
    }
  }, [handleMapPointerEnd]);

  const handleMapWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      const step = e.deltaY < 0 ? 1.12 : 0.89;
      applyMapZoom(mapZoomRef.current * step, e.clientX);
    },
    [applyMapZoom]
  );

  const {
    direction,
    stations,
    routeLengthM,
    tram,
    aheadTrams,
    oppositeTrams,
    pccRegulation,
    pccDecisionLog,
    t3aTrams,
    t3aCrossingS,
    t3aSignalAspect,
    terminusTiroirSignals,
    originTiroirSignals,
    crossoverSignals = [],
    pccAutoRegulationEnabled,
    delaySeconds,
    headwayMinutes,
    lineDisruption,
    startMinuteOfDay,
    telemetry,
    playerRole,
    sandbox,
    playerPaceMode,
    pendingPlayerPaceMode,
    pendingPlayerPaceApplyAtSimSec,
    playerSkipNextStop,
    playerSkipTargetStationName,
    playerShortTurnStationId,
    playerShortTurnStationName,
  } = snapshot;

  const totalSec =
    ((Math.round(startMinuteOfDay * 60 + telemetry.clockTimeSec) % 86400) + 86400) % 86400;
  const clockStr = `${String(Math.floor(totalSec / 3600)).padStart(2, '0')}:${String(
    Math.floor((totalSec % 3600) / 60)
  ).padStart(2, '0')}:${String(totalSec % 60).padStart(2, '0')}`;

  const findNearestStationName = (posS: number): string => {
    if (posS < -25) return 'Tiroir Origine';
    if (posS > routeLengthM + 25) return 'Tiroir Terminus';
    let best = stations[0];
    let bestD = Infinity;
    for (const st of stations) {
      const d = Math.abs(st.s - posS);
      if (d < bestD) {
        bestD = d;
        best = st;
      }
    }
    return best ? best.name : 'En ligne';
  };

  const fleetEntries = useMemo<FleetEntry[]>(() => {
    const entries: FleetEntry[] = [];
    const playerTrack: 1 | 2 =
      tram.activeCab === 'B' || tram.onDepartureTrack ? 2 : 1;
    const playerStatus =
      pccRegulation.holdUntilNotice
        ? `Retenue PCC (${Math.ceil(pccRegulation.holdRemainingSec)}s)`
        : tram.terminusPhase === 'TO_DEPOT'
          ? 'Vers dépôt Orly'
          : tram.terminusPhase !== 'NONE'
            ? tram.terminusPhase === 'AT_DEPARTURE_PLATFORM'
              ? 'Quai départ'
              : tram.terminusPhase === 'IN_TIROIR'
                ? 'Tiroir'
                : 'Manœuvre terminus'
            : tram.doorState !== 'CLOSED'
              ? 'À quai'
              : tram.speedKmh < 1.5
                ? 'Arrêt signal'
                : 'En ligne';
    entries.push({
      id: 'PLAYER',
      label:
        playerRole === 'PASSENGER'
          ? 'Rame joueur · IA'
          : snapshot.lineId === 'T14'
            ? 'Citadis Dualis · JOUEUR'
            : 'Citadis 405 · JOUEUR',
      track: playerTrack,
      isPlayer: true,
      s: Math.max(-500, Math.min(routeLengthM + 460, tram.s)),
      speedKmh: Math.round(tram.speedKmh),
      delaySec: delaySeconds,
      statusLabel: playerStatus,
      destination: playerShortTurnStationName
        ? `TP · ${playerShortTurnStationName}`
        : tram.terminusPhase === 'TO_DEPOT'
          ? 'Dépôt Orly · HLP'
          : playerTrack === 1
            ? pccRegulation.provisionalTerminusName ??
              stations[stations.length - 1]?.name ??
              'Terminus'
            : stations[0]?.name ?? 'Origine',
      nearestStation: findNearestStationName(tram.s),
      heldOrDelayed: pccRegulation.holdUntilNotice || delaySeconds >= 90,
      heldManually: pccRegulation.holdUntilNotice,
      provisionalShortTurn:
        Boolean(playerShortTurnStationId) ||
        (playerTrack === 1 && pccRegulation.mode === 'PROVISIONAL_TERMINUS'),
      paceMode: playerPaceMode,
      skipNextStop: playerSkipNextStop,
      skipTargetStationName: playerSkipTargetStationName,
      shortTurnStationId: playerShortTurnStationId,
      shortTurnStationName: playerShortTurnStationName,
      turnaroundPhase: tram.terminusPhase,
      tiroirBranch: tram.tiroirBranch,
      retiringToOrlyDepot: tram.terminusPhase === 'TO_DEPOT',
      inInterruptedZone: false,
      noPassengers:
        !tram.powered ||
        Boolean(snapshot.evacuatedEmptyRun) ||
        Boolean(snapshot.playerLockedToOrlyDepot) ||
        tram.terminusPhase === 'TO_DEPOT' ||
        tram.terminusPhase === 'FROM_DEPOT' ||
        Boolean(tram.damaged) ||
        Boolean(snapshot.accidentRecovery?.active && snapshot.accidentRecovery.involvingPlayer),
      passengerCount: tram.passengerCount,
      maxPassengers: tram.maxPassengers,
    });

    for (const a of aheadTrams) {
      const dSec = a.scheduleDelaySec ?? 0;
      const phase = a.turnaroundPhase ?? 'NONE';
      const status =
        phase === 'TO_DEPOT'
          ? 'Vers dépôt Orly'
          : phase === 'IN_TIROIR' || phase === 'SHUNT_TO_TIROIR'
            ? 'Tiroir'
            : phase === 'AT_DEPARTURE_PLATFORM' || phase === 'SHUNT_TO_DEPARTURE'
              ? 'Départ'
              : (a.plannedHoldSec ?? 0) > 4
              ? `Retenue ${Math.ceil(a.plannedHoldSec ?? 0)}s`
              : a.delayTimer > 2
                ? `Incident ${Math.ceil(a.delayTimer)}s`
                : a.doorState !== 'CLOSED'
                  ? 'À quai'
                  : a.speedMs < 0.4
                    ? 'Arrêt'
                    : 'En ligne';
      const paceMode = a.paceMode ?? (a.aiCautionSpeedKmh === 30 ? 'SLOW' : 'NORMAL');
      entries.push({
        id: a.id,
        label: `IA V1 · #${a.id.replace('ahead-', '').replace('orly-', 'Orly-')}`,
        track: 1,
        isPlayer: false,
        s: Math.max(-500, Math.min(routeLengthM + 460, a.s)),
        speedKmh: Math.round(a.speedMs * 3.6),
        delaySec: dSec,
        statusLabel: status,
        destination: a.destinationLabel,
        nearestStation: findNearestStationName(a.s),
        heldOrDelayed:
          dSec >= 90 ||
          (a.plannedHoldSec ?? 0) > 4 ||
          a.delayTimer > 2 ||
          Boolean(a.delayedReason),
        heldManually: (a.plannedHoldSec ?? 0) > 4,
        provisionalShortTurn: a.provisionalShortTurnS != null,
        paceMode,
        skipNextStop: Boolean(a.skipNextStop),
        skipTargetStationName: a.skipTargetStationName ?? null,
        shortTurnStationId: a.shortTurnStationId ?? null,
        shortTurnStationName: a.shortTurnStationName ?? null,
        turnaroundPhase: phase,
        tiroirBranch: a.tiroirBranch,
        retiringToOrlyDepot: Boolean(a.retiringToOrlyDepot) || phase === 'TO_DEPOT',
        inInterruptedZone: Boolean(a.inInterruptedZone),
        noPassengers:
          Boolean(a.inInterruptedZone) ||
          Boolean(a.damaged) ||
          phase === 'SHUNT_TO_TIROIR' ||
          phase === 'IN_TIROIR' ||
          phase === 'TO_DEPOT' ||
          phase === 'FROM_DEPOT' ||
          /sans voyageur|hors service/i.test(a.destinationLabel ?? ''),
        passengerCount: a.passengerCount ?? 0,
        maxPassengers: a.maxPassengers ?? 300,
      });
    }

    for (const o of oppositeTrams) {
      const dSec = o.scheduleDelaySec ?? 0;
      const phase = o.turnaroundPhase ?? 'NONE';
      const status =
        phase === 'TO_DEPOT'
          ? 'Vers dépôt Orly'
          : phase === 'IN_TIROIR' || phase === 'SHUNT_TO_TIROIR'
            ? 'Tiroir'
            : phase === 'AT_DEPARTURE_PLATFORM' || phase === 'SHUNT_TO_DEPARTURE'
              ? 'Départ'
              : (o.plannedHoldSec ?? 0) > 4
                ? `Retenue ${Math.ceil(o.plannedHoldSec ?? 0)}s`
                : (o.delayTimer ?? 0) > 2
                  ? `Incident ${Math.ceil(o.delayTimer ?? 0)}s`
                  : o.doorState !== 'CLOSED'
                    ? 'À quai'
                    : o.speedMs < 0.4
                      ? 'Arrêt'
                      : 'En ligne';
      const paceMode = o.paceMode ?? (o.aiCautionSpeedKmh === 30 ? 'SLOW' : 'NORMAL');
      entries.push({
        id: o.id,
        label: `IA V2 · #${o.id.replace('opp-', '').replace('orly-', 'Orly-')}`,
        track: 2,
        isPlayer: false,
        s: Math.max(-500, Math.min(routeLengthM + 460, o.s)),
        speedKmh: Math.round(o.speedMs * 3.6),
        delaySec: dSec,
        statusLabel: status,
        destination: o.destinationLabel,
        nearestStation: findNearestStationName(o.s),
        heldOrDelayed:
          dSec >= 90 ||
          (o.plannedHoldSec ?? 0) > 4 ||
          (o.delayTimer ?? 0) > 2 ||
          Boolean(o.delayedReason),
        heldManually: (o.plannedHoldSec ?? 0) > 4,
        provisionalShortTurn: o.provisionalShortTurnS != null,
        paceMode,
        skipNextStop: Boolean(o.skipNextStop),
        skipTargetStationName: o.skipTargetStationName ?? null,
        shortTurnStationId: o.shortTurnStationId ?? null,
        shortTurnStationName: o.shortTurnStationName ?? null,
        turnaroundPhase: phase,
        tiroirBranch: o.tiroirBranch,
        retiringToOrlyDepot: Boolean(o.retiringToOrlyDepot) || phase === 'TO_DEPOT',
        inInterruptedZone: Boolean(o.inInterruptedZone),
        noPassengers:
          Boolean(o.inInterruptedZone) ||
          Boolean(o.damaged) ||
          phase === 'SHUNT_TO_TIROIR' ||
          phase === 'IN_TIROIR' ||
          phase === 'TO_DEPOT' ||
          phase === 'FROM_DEPOT' ||
          /sans voyageur|hors service/i.test(o.destinationLabel ?? ''),
        passengerCount: o.passengerCount ?? 0,
        maxPassengers: o.maxPassengers ?? 300,
      });
    }

    return entries.sort((x, y) => {
      if (x.isPlayer) return -1;
      if (y.isPlayer) return 1;
      if (x.track !== y.track) return x.track - y.track;
      return x.s - y.s;
    });
  }, [
    aheadTrams,
    delaySeconds,
    oppositeTrams,
    pccRegulation,
    playerPaceMode,
    playerRole,
    playerShortTurnStationId,
    playerShortTurnStationName,
    playerSkipNextStop,
    playerSkipTargetStationName,
    routeLengthM,
    stations,
    tram,
  ]);

  const filteredFleet = useMemo(() => {
    if (trackFilter === 'T1') return fleetEntries.filter((e) => e.track === 1);
    if (trackFilter === 'T2') return fleetEntries.filter((e) => e.track === 2);
    if (trackFilter === 'ALERT') return fleetEntries.filter((e) => e.heldOrDelayed);
    return fleetEntries;
  }, [fleetEntries, trackFilter]);

  const selectedTram =
    fleetEntries.find((f) => f.id === selectedTramId) ?? fleetEntries[0] ?? null;

  const selectedDelayInfo = selectedTram ? formatDelayLabel(selectedTram.delaySec) : null;

  const tramTpOptions = useMemo(() => {
    if (!selectedTram) return [];
    if (selectedTram.track === 1) {
      return stations.filter(
        (st) => st.s > selectedTram.s + 35 && st.order < stations.length
      );
    }
    return stations
      .filter((st) => st.s - 45 < selectedTram.s - 35 && st.order > 1)
      .slice()
      .reverse();
  }, [selectedTram, stations]);

  const effectiveTramTpId = useMemo(() => {
    if (
      selectedTram?.shortTurnStationId &&
      tramTpOptions.some((st) => st.id === selectedTram.shortTurnStationId)
    ) {
      return selectedTram.shortTurnStationId;
    }
    if (tramTpSelection && tramTpOptions.some((st) => st.id === tramTpSelection)) {
      return tramTpSelection;
    }
    const preferred = tramTpOptions.find((st) =>
      ['porte-de-choisy', 'mairie-de-vitry', 'rouget-de-lisle', 'les-saules'].includes(st.id)
    );
    return preferred?.id ?? tramTpOptions[0]?.id ?? '';
  }, [selectedTram?.shortTurnStationId, tramTpOptions, tramTpSelection]);

  // Coordonnées carte schématique SVG (stations + 2 tiroirs)
  const SVG_W = 1680;
  const SVG_H = 196;
  const TRACK_LEFT_X = 95;
  const TRACK_RIGHT_X = 1585;
  const TRACK_SPAN_X = TRACK_RIGHT_X - TRACK_LEFT_X;
  const Y_TRACK1 = 62;
  const Y_TRACK2 = 118;

  const sToSvgX = (sVal: number): number => {
    const ratio = Math.max(-0.045, Math.min(1.045, sVal / Math.max(1, routeLengthM)));
    return TRACK_LEFT_X + ratio * TRACK_SPAN_X;
  };

  const centerMapOnS = useCallback(
    (sVal: number) => {
      const container = mapScrollRef.current;
      if (!container) return;
      const ratio = Math.max(-0.045, Math.min(1.045, sVal / Math.max(1, routeLengthM)));
      const svgX = TRACK_LEFT_X + ratio * TRACK_SPAN_X;
      const targetLeft = (svgX / SVG_W) * container.scrollWidth - container.clientWidth * 0.5;
      container.scrollTo({
        left: Math.max(0, Math.min(container.scrollWidth - container.clientWidth, targetLeft)),
        behavior: 'smooth',
      });
    },
    [SVG_W, TRACK_LEFT_X, TRACK_SPAN_X, routeLengthM]
  );

  const crossoverCandidates = useMemo(
    () =>
      stations.filter(
        (st) =>
          (PROVISIONAL_CROSSOVER_STATION_IDS as readonly string[]).includes(st.id) &&
          st.order < stations.length
      ),
    [stations]
  );

  const selectedStation = useMemo(
    () =>
      selectedStationId
        ? (stations.find((st) => st.id === selectedStationId) ?? null)
        : null,
    [selectedStationId, stations]
  );

  const selectTram = useCallback((tramId: string) => {
    setSelectedTramId(tramId);
    setSelectionMode('TRAM');
  }, []);

  const selectStation = useCallback(
    (stationId: string) => {
      setSelectedStationId(stationId);
      setSelectionMode('STATION');
      if (crossoverCandidates.some((c) => c.id === stationId)) {
        setTpSelection(stationId);
      }
      if (tramTpOptions.some((c) => c.id === stationId)) {
        setTramTpSelection(stationId);
      }
    },
    [crossoverCandidates, tramTpOptions]
  );

  const selectedStationBounds = useMemo(() => {
    if (!selectedStation) return null;
    const crossoverSet = new Set<string>(PROVISIONAL_CROSSOVER_STATION_IDS);
    const crossoverPoints = stations
      .filter((st, idx) => idx === 0 || idx === stations.length - 1 || crossoverSet.has(st.id))
      .sort((a, b) => a.s - b.s);
    const upCand =
      [...crossoverPoints].reverse().find((st) => st.s <= selectedStation.s - 95) ?? null;
    const downCand =
      crossoverPoints.find((st) => st.s >= selectedStation.s + 95) ?? null;
    const upstreamTp =
      upCand && upCand.order > 1 && upCand.order < stations.length ? upCand : stations[0] ?? null;
    const downstreamTp =
      downCand && downCand.order > 1 && downCand.order < stations.length
        ? downCand
        : stations[stations.length - 1] ?? null;
    const isInCutSection =
      pccRegulation.mode === 'TRAFFIC_INTERRUPTED' &&
      pccRegulation.interruptionZoneMinS != null &&
      pccRegulation.interruptionZoneMaxS != null &&
      selectedStation.s >= pccRegulation.interruptionZoneMinS - 65 &&
      selectedStation.s <= pccRegulation.interruptionZoneMaxS + 65;
    return {
      upstreamName: upstreamTp?.name ?? 'Origine',
      downstreamName: downstreamTp?.name ?? 'Terminus',
      isInCutSection,
    };
  }, [pccRegulation, selectedStation, stations]);

  const selectedStationSiel = useMemo(() => {
    if (selectionMode !== 'STATION' || !selectedStation || !getStationSiel) return null;
    return getStationSiel(selectedStation.id);
  }, [getStationSiel, selectedStation, selectionMode]);

  const closedStationSet = useMemo(
    () => new Set(pccRegulation.closedStationIds ?? []),
    [pccRegulation.closedStationIds]
  );

  const delayedCount = fleetEntries.filter((f) => f.delaySec >= 60).length;
  const t1Count = fleetEntries.filter((f) => f.track === 1).length;
  const t2Count = fleetEntries.filter((f) => f.track === 2).length;
  const headwayForced = sandbox.headwayOverrideMin !== null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[94dvh] w-full max-w-7xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-[#0B1117] text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header PCC */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#101822] px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-sky-500/40 bg-[#0066CC]/25 text-sky-300">
              <Radio className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-sm font-bold text-white sm:text-base">
                IA Régulation · Poste de Commandement {snapshot.lineShortCode ?? 'T9'}
              </h2>
              <p className="text-[11px] text-slate-400">
                Supervision temps réel · {stations.length} stations ·{' '}
                {snapshot.lineId === 'T14'
                  ? `Esbly · Branche Crécy 25 kV (évitement Couilly) · Branche MLV–Chessy 750 V`
                  : "Place d'Italie ↔ Aéroport d'Orly"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-xs">
            <span className="flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-200 whitespace-nowrap">
              <Clock className="h-3.5 w-3.5 text-sky-400" />
              {clockStr}
            </span>
            <span className="flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-200 whitespace-nowrap">
              <TrainFront className="h-3.5 w-3.5 text-sky-400" />
              {fleetEntries.length} rames ({t1Count} V1 · {t2Count} V2)
            </span>
            <span
              className={`flex items-center gap-1.5 rounded border px-2.5 py-1 font-semibold whitespace-nowrap ${
                pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
                  ? 'border-red-500/60 bg-red-950/75 text-red-200'
                  : lineDisruption?.active && !lineDisruption.isRecovery && (lineDisruption.level === 'VERY_DISRUPTED' || lineDisruption.severity === 'CRITICAL')
                    ? 'border-rose-500/65 bg-rose-950/75 text-rose-200'
                    : pccRegulation.mode === 'PROVISIONAL_TERMINUS' || (lineDisruption?.active && !lineDisruption.isRecovery)
                      ? 'border-amber-500/60 bg-amber-950/70 text-amber-200'
                      : delayedCount > 0
                        ? 'border-amber-500/40 bg-amber-950/45 text-amber-200'
                        : 'border-emerald-500/40 bg-emerald-950/50 text-emerald-200'
              }`}
            >
              {pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
                ? 'Trafic très perturbé (interrompu)'
                : pccRegulation.mode === 'PROVISIONAL_TERMINUS'
                  ? `TP ${pccRegulation.provisionalTerminusName}`
                  : lineDisruption?.active
                    ? lineDisruption.isRecovery
                      ? 'Trafic rétabli'
                      : lineDisruption.level === 'VERY_DISRUPTED' || lineDisruption.severity === 'CRITICAL'
                        ? 'Trafic très perturbé'
                        : 'Trafic perturbé'
                    : delayedCount > 0
                      ? `${delayedCount} rame(s) >1 min retard`
                      : 'Trafic nominal'}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer IA Régulation"
              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <X className="h-4 w-4" />
              <span className="hidden sm:inline">Fermer</span>
            </button>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <div
          className={`saeiv-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-3 sm:p-4 ${
            isMapSwiping ? 'pcc-scroll-locked' : ''
          }`}
        >
          {/* 1. MODE D'EXPLOITATION (RÔLE) & FRÉQUENCE CIBLE À MAINTENIR */}
          <section className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-[#0F1722] p-3 lg:grid-cols-12">
            {/* Sélecteur de rôle */}
            <div className="flex flex-col justify-between gap-2 lg:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-200">
                  <User className="h-3.5 w-3.5 text-sky-400" />
                  Mode de jeu & rôle
                </span>
                <span className="font-mono-tabular text-[11px] text-slate-400">
                  {playerRole === 'DRIVER' ? 'Conduite manuelle active' : 'Conduite confiée à l’IA'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onSetPlayerRole('DRIVER')}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition whitespace-nowrap ${
                    playerRole === 'DRIVER'
                      ? 'border-sky-400 bg-[#0066CC]/30 text-white'
                      : 'border-slate-800 bg-[#0B1117] text-slate-300 hover:border-slate-700 hover:bg-slate-900'
                  }`}
                >
                  <TrainFront className="h-3.5 w-3.5 shrink-0" />
                  <span>Conducteur (je pilote)</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSetPlayerRole('PASSENGER')}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition whitespace-nowrap ${
                    playerRole === 'PASSENGER'
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                      : 'border-slate-800 bg-[#0B1117] text-slate-300 hover:border-slate-700 hover:bg-slate-900'
                  }`}
                >
                  <User className="h-3.5 w-3.5 shrink-0" />
                  <span>Voyageur (IA pilote)</span>
                </button>
              </div>
            </div>

            {/* Fréquence à maintenir */}
            <div className="flex flex-col justify-between gap-2 border-t border-slate-800 pt-2.5 lg:col-span-7 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-200">
                  <Clock className="h-3.5 w-3.5 text-cyan-400" />
                  Fréquence à maintenir sur la ligne
                </span>
                <span className="font-mono-tabular text-[11px] font-semibold text-cyan-200">
                  Objectif actif : 1 rame / {headwayMinutes} min{' '}
                  <span className="text-slate-400">
                    ({headwayForced ? 'Forcé PCC' : 'Auto selon l’heure'})
                  </span>
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
                {(snapshot.lineId === 'T14' ? T14_HEADWAY_OPTIONS : HEADWAY_OPTIONS).map((opt) => {
                  const active = sandbox.headwayOverrideMin === opt.value;
                  return (
                    <button
                      key={String(opt.value)}
                      type="button"
                      onClick={() => onSetHeadwayOverride(opt.value)}
                      className={`font-mono-tabular flex min-h-[38px] items-center justify-center rounded-lg border px-2 py-1.5 text-xs font-bold transition whitespace-nowrap ${
                        active
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                          : 'border-slate-800 bg-[#0B1117] text-slate-300 hover:border-slate-700 hover:bg-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {(onToggleAutoRegulation || onUpdateSandbox) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5 lg:col-span-12">
                <div className="flex flex-wrap items-center gap-2">
                  {onToggleAutoRegulation && (
                    <button
                      type="button"
                      onClick={onToggleAutoRegulation}
                      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${
                        pccAutoRegulationEnabled
                          ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100'
                          : 'border-amber-500/50 bg-amber-950/50 text-amber-200'
                      }`}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>
                        IA Régulation : {pccAutoRegulationEnabled ? 'AUTO ACTIVE' : 'MANUELLE SEULE'}
                      </span>
                    </button>
                  )}

                  {onUpdateSandbox && (
                    <>
                      <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B1117] px-2 py-1 text-[11px]">
                        <span className="text-slate-400">Priorité R17 :</span>
                        {(
                          [
                            { id: 'NORMAL', label: 'Normale' },
                            { id: 'ABSOLUTE', label: 'Absolue' },
                            { id: 'DEGRADED', label: 'Dégradée' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onUpdateSandbox({ signalPriorityMode: opt.id })}
                            className={`rounded px-1.5 py-0.5 font-semibold transition ${
                              (sandbox.signalPriorityMode ?? 'NORMAL') === opt.id
                                ? 'bg-[#0066CC] text-white'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B1117] px-2 py-1 text-[11px]">
                        <span className="text-slate-400">Conduite IA :</span>
                        {(
                          [
                            { id: 'ECO', label: 'Éco' },
                            { id: 'NORMAL', label: 'Normal' },
                            { id: 'SPORT', label: 'Sport' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onUpdateSandbox({ aiDrivingStyle: opt.id })}
                            className={`rounded px-1.5 py-0.5 font-semibold transition ${
                              (sandbox.aiDrivingStyle ?? 'NORMAL') === opt.id
                                ? 'bg-[#0066CC] text-white'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B1117] px-2 py-1 text-[11px]">
                        <span className="text-slate-400">Arrêt min :</span>
                        {([6, 10, 15, 22] as const).map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => onUpdateSandbox({ minStationDwellSec: sec })}
                            className={`font-mono-tabular rounded px-1.5 py-0.5 font-semibold transition ${
                              (sandbox.minStationDwellSec ?? 10) === sec
                                ? 'bg-[#0066CC] text-white'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 2. CARTE SYNOPTIQUE TEMPS RÉEL DE TOUTE LA LIGNE */}
          <section className="rounded-xl border border-slate-800 bg-[#0F1722] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Activity className="h-4 w-4 text-sky-400" />
                <h3 className="font-display text-xs font-bold uppercase tracking-wide text-slate-200">
                  Carte temps réel · Position et retard des rames
                </h3>
                <span className="rounded border border-slate-700/80 bg-slate-900/90 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                  Glisser ↔ pour parcourir toute la ligne
                </span>
                <button
                  type="button"
                  onClick={() =>
                    centerMapOnS(
                      snapshot.tram.controlMode === 'WALKING' && !snapshot.walk.insideTram
                        ? snapshot.walk.s
                        : tram.s
                    )
                  }
                  className="rounded border border-sky-500/40 bg-sky-950/60 px-2 py-0.5 text-[10px] font-semibold text-sky-200 transition hover:bg-sky-900/70"
                >
                  Centrer sur ma position
                </button>
                {snapshot.lineId !== 'T14' && (
                  <div className="flex items-center gap-0.5 rounded border border-slate-700/80 bg-slate-900/80 p-0.5 text-[10px] font-bold text-slate-200">
                    <button
                      type="button"
                      onClick={() => applyMapZoom(mapZoom - 0.25)}
                      className="rounded px-1.5 py-0.5 hover:bg-slate-800"
                      aria-label="Dézoomer la carte"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() => applyMapZoom(1)}
                      className="min-w-[38px] rounded px-1 py-0.5 font-mono-tabular text-[9px] text-sky-200 hover:bg-slate-800"
                      aria-label="Réinitialiser le zoom"
                    >
                      {Math.round(mapZoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => applyMapZoom(mapZoom + 0.25)}
                      className="rounded px-1.5 py-0.5 hover:bg-slate-800"
                      aria-label="Zoomer la carte"
                    >
                      +
                    </button>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-3.5 rounded-sm bg-cyan-400" />
                  Votre rame
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-3.5 rounded-sm bg-sky-500" />
                  Voie 1 ({stations[stations.length - 1]?.name.split(' ')[0]})
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-3.5 rounded-sm bg-indigo-400" />
                  Voie 2 ({stations[0]?.name.split(' ')[0]})
                </span>
                {snapshot.lineId !== 'T14' && (
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-3.5 rounded-sm bg-teal-400" />
                    Tram T3a (Bd Masséna)
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-amber-200/70" />
                  Votre position (quai / à bord)
                </span>
              </div>
            </div>

            {snapshot.lineId === 'T14' ? (
              <T14PccSynopticMap
                snapshot={snapshot}
                selectedStationId={selectionMode === 'STATION' ? selectedStationId : null}
                onSelectStation={(stId) => selectStation(stId)}
              />
            ) : (
            <div
              ref={mapScrollRef}
              onPointerDown={handleMapPointerDown}
              onPointerMove={handleMapPointerMove}
              onPointerUp={handleMapPointerEnd}
              onPointerCancel={handleMapPointerEnd}
              onPointerLeave={handleMapPointerEnd}
              onTouchStart={handleMapTouchStart}
              onTouchMove={handleMapTouchMove}
              onTouchEnd={handleMapTouchEnd}
              onTouchCancel={handleMapTouchEnd}
              onWheel={handleMapWheel}
              style={{ touchAction: 'pan-x pan-y' }}
              className={`pcc-map-scroll overflow-x-auto overflow-y-hidden rounded-lg border border-slate-800/90 bg-[#090F17] ${
                isMapSwiping ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <svg
                viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                style={{
                  width: `${Math.round(1680 * mapZoom)}px`,
                  height: `${Math.round(196 * Math.min(1.65, Math.max(0.82, mapZoom)))}px`,
                }}
                className="block shrink-0 select-none"
                role="img"
                aria-label={`Carte synoptique temps réel de la ligne ${snapshot.lineShortCode ?? 'T9'}`}
              >
                {/* Arrière-plan Tiroirs Parallèles (Y) & Signalisation Anti-Collision */}
                <rect
                  x={10}
                  y={Y_TRACK1 - 18}
                  width={TRACK_LEFT_X - 14}
                  height={Y_TRACK2 - Y_TRACK1 + 38}
                  rx={4}
                  fill="#0E1B2A"
                  stroke="#1E3A5F"
                  strokeDasharray="3 3"
                />
                <text x={16} y={Y_TRACK1 - 22} fill="#7DD3FC" fontSize="8.5" fontWeight="700">
                  {direction === 'NORTHBOUND' ? 'TIROIRS Y · ORLY' : 'TIROIRS Y · ORIGINE'}
                </text>

                <rect
                  x={TRACK_RIGHT_X + 6}
                  y={Y_TRACK1 - 18}
                  width={SVG_W - TRACK_RIGHT_X - 16}
                  height={Y_TRACK2 - Y_TRACK1 + 38}
                  rx={4}
                  fill="#0E1B2A"
                  stroke="#1E3A5F"
                  strokeDasharray="3 3"
                />
                <text x={TRACK_RIGHT_X + 10} y={Y_TRACK1 - 22} fill="#7DD3FC" fontSize="8.5" fontWeight="700">
                  {direction === 'SOUTHBOUND' ? 'TIROIRS Y · ORLY' : 'TIROIRS Y · TERMINUS'}
                </text>

                {/* Croisement T3a orthogonal à Bd Masséna */}
                {t3aCrossingS !== null && (() => {
                  const cx = sToSvgX(t3aCrossingS);
                  return (
                    <g>
                      <line
                        x1={cx - 4}
                        y1={12}
                        x2={cx - 4}
                        y2={SVG_H - 12}
                        stroke="#14B8A6"
                        strokeWidth={2}
                        strokeDasharray="4 2"
                        opacity={0.75}
                      />
                      <line
                        x1={cx + 4}
                        y1={12}
                        x2={cx + 4}
                        y2={SVG_H - 12}
                        stroke="#14B8A6"
                        strokeWidth={2}
                        strokeDasharray="4 2"
                        opacity={0.75}
                      />
                      <rect
                        x={cx - 10}
                        y={Y_TRACK1 - 10}
                        width={20}
                        height={Y_TRACK2 - Y_TRACK1 + 20}
                        fill="none"
                        stroke={t3aSignalAspect === 'VERTICAL' ? '#14B8A6' : '#F59E0B'}
                        strokeWidth={1.5}
                      />
                      <text
                        x={cx + 12}
                        y={22}
                        fill={t3aSignalAspect === 'VERTICAL' ? '#5EEAD4' : '#FCD34D'}
                        fontSize="9"
                        fontWeight="700"
                      >
                        T3a {t3aSignalAspect === 'VERTICAL' ? 'LIBRE' : 'STOP (T9)'}
                      </text>
                      {t3aTrams.map((t3) => {
                        const yCenter = 90 + Math.max(-72, Math.min(72, t3.x * 1.15));
                        const xLane = t3.dir === 1 ? cx - 6 : cx + 2;
                        return (
                          <g key={t3.id}>
                            <rect
                              x={xLane}
                              y={yCenter - 8}
                              width={5}
                              height={16}
                              rx={1.5}
                              fill={t3.inCrossingBox ? '#2DD4BF' : '#0D9488'}
                              stroke="#CCFBF1"
                              strokeWidth={0.8}
                            />
                          </g>
                        );
                      })}
                    </g>
                  );
                })()}

                {/* Rails Voie 1 & Voie 2 */}
                <line
                  x1={TRACK_LEFT_X}
                  y1={Y_TRACK1}
                  x2={TRACK_RIGHT_X}
                  y2={Y_TRACK1}
                  stroke="#38BDF8"
                  strokeWidth={3}
                  opacity={0.45}
                />
                <line
                  x1={TRACK_LEFT_X}
                  y1={Y_TRACK2}
                  x2={TRACK_RIGHT_X}
                  y2={Y_TRACK2}
                  stroke="#818CF8"
                  strokeWidth={3}
                  opacity={0.45}
                />

                {/* Bretelles diagonales fixes & feux d'aiguillage aux terminus provisoires */}
                {crossoverSignals.map((co) => {
                  const aspColor = (asp: TerminusSwitchAspect) =>
                    asp === 'GREEN_VERTICAL' ? '#22C55E' : asp === 'ORANGE_DIAGONAL' ? '#F97316' : '#EF4444';
                  const showLeftDiag = co.s > 10;
                  const x1a = sToSvgX(co.s - 76);
                  const x1b = sToSvgX(co.s - 46);
                  const x2a = sToSvgX(co.s + 54);
                  const x2b = sToSvgX(co.s + 24);
                  return (
                    <g key={`pcc-co-${co.stationId}`}>
                      {showLeftDiag && (
                        <>
                          <line
                            x1={x1a}
                            y1={Y_TRACK1}
                            x2={x1b}
                            y2={Y_TRACK2}
                            stroke={co.vo1DiagActive ? '#F97316' : '#64748B'}
                            strokeWidth={co.vo1DiagActive ? 2.4 : 1.3}
                            opacity={co.vo1DiagActive ? 0.95 : 0.72}
                          />
                          <circle
                            cx={sToSvgX(co.vo1SignalS)}
                            cy={Y_TRACK1 - 7}
                            r={2.5}
                            fill={aspColor(co.vo1Aspect)}
                            stroke="#090F17"
                            strokeWidth={0.8}
                          />
                        </>
                      )}
                      <line
                        x1={x2a}
                        y1={Y_TRACK2}
                        x2={x2b}
                        y2={Y_TRACK1}
                        stroke={co.vo2DiagActive ? '#F97316' : '#64748B'}
                        strokeWidth={co.vo2DiagActive ? 2.4 : 1.3}
                        opacity={co.vo2DiagActive ? 0.95 : 0.72}
                      />
                      {showLeftDiag && (
                        <circle
                          cx={sToSvgX(co.vo2SignalS)}
                          cy={Y_TRACK2 + 7}
                          r={2.5}
                          fill={aspColor(co.vo2Aspect)}
                          stroke="#090F17"
                          strokeWidth={0.8}
                        />
                      )}
                    </g>
                  );
                })}

                {/* Zone d'interruption locale de parcelle (coupure bagage / incident) */}
                {pccRegulation.mode === 'TRAFFIC_INTERRUPTED' &&
                  pccRegulation.interruptionZoneMinS != null &&
                  pccRegulation.interruptionZoneMaxS != null &&
                  (() => {
                    const xMin = sToSvgX(pccRegulation.interruptionZoneMinS);
                    const xMax = sToSvgX(pccRegulation.interruptionZoneMaxS);
                    const w = Math.max(12, xMax - xMin);
                    return (
                      <g>
                        <rect
                          x={xMin}
                          y={Y_TRACK1 - 15}
                          width={w}
                          height={Y_TRACK2 - Y_TRACK1 + 30}
                          rx={3}
                          fill="rgba(239, 68, 68, 0.16)"
                          stroke="#EF4444"
                          strokeWidth={1.5}
                          strokeDasharray="4 3"
                        />
                        <text
                          x={xMin + w * 0.5}
                          y={Y_TRACK1 - 20}
                          textAnchor="middle"
                          fill="#FCA5A5"
                          fontSize="8.5"
                          fontWeight="800"
                        >
                          PARCELLE COUPÉE
                        </text>
                      </g>
                    );
                  })()}

                {/* Géométrie Terminus Gauche (Origine) : Noir (entrée directe conservée), Jaune (arrivée V2), Rouge (départ V1), Bleu (2 tiroirs parallèles Y + bretelle) */}
                {(() => {
                  const aspColor = (asp: TerminusSwitchAspect) =>
                    asp === 'GREEN_VERTICAL' ? '#22C55E' : asp === 'ORANGE_DIAGONAL' ? '#F97316' : '#EF4444';
                  return (
                    <g>
                      {/* Direct entrée noire vers quai départ (conservée) */}
                      <path
                        d={`M ${TRACK_LEFT_X + 26} ${Y_TRACK2} C ${TRACK_LEFT_X + 18} ${Y_TRACK2}, ${TRACK_LEFT_X + 14} ${Y_TRACK1}, ${TRACK_LEFT_X + 4} ${Y_TRACK1}`}
                        fill="none"
                        stroke="#0F172A"
                        strokeWidth={4}
                      />
                      {/* Quai départ V1 (Rouge) & Quai arrivée V2 (Jaune) */}
                      <line x1={TRACK_LEFT_X - 4} y1={Y_TRACK1} x2={TRACK_LEFT_X + 16} y2={Y_TRACK1} stroke="#EF4444" strokeWidth={3.5} />
                      <line x1={TRACK_LEFT_X - 4} y1={Y_TRACK2} x2={TRACK_LEFT_X + 16} y2={Y_TRACK2} stroke="#FACC15" strokeWidth={3.5} />
                      {/* Zone d'aiguillage commune bleue + bretelle sortie vers Rouge V1 */}
                      <line x1={TRACK_LEFT_X - 4} y1={Y_TRACK2} x2={TRACK_LEFT_X - 28} y2={Y_TRACK2} stroke="#38BDF8" strokeWidth={3} />
                      <path
                        d={`M ${TRACK_LEFT_X - 24} ${Y_TRACK2} C ${TRACK_LEFT_X - 18} ${Y_TRACK2}, ${TRACK_LEFT_X - 14} ${Y_TRACK1}, ${TRACK_LEFT_X - 4} ${Y_TRACK1}`}
                        fill="none"
                        stroke="#38BDF8"
                        strokeWidth={2.8}
                      />
                      {/* Deux tiroirs parallèles côte à côte (T1 bas & T2 haut) */}
                      <path
                        d={`M ${TRACK_LEFT_X - 28} ${Y_TRACK2} C ${TRACK_LEFT_X - 34} ${Y_TRACK2}, ${TRACK_LEFT_X - 38} ${Y_TRACK2 + 12}, ${TRACK_LEFT_X - 46} ${Y_TRACK2 + 12} L 18 ${Y_TRACK2 + 12}`}
                        fill="none"
                        stroke="#38BDF8"
                        strokeWidth={2.8}
                      />
                      <path
                        d={`M ${TRACK_LEFT_X - 28} ${Y_TRACK2} C ${TRACK_LEFT_X - 34} ${Y_TRACK2}, ${TRACK_LEFT_X - 38} ${Y_TRACK2 - 12}, ${TRACK_LEFT_X - 46} ${Y_TRACK2 - 12} L 18 ${Y_TRACK2 - 12}`}
                        fill="none"
                        stroke="#38BDF8"
                        strokeWidth={2.8}
                      />
                      <text x={20} y={Y_TRACK2 - 16} fill="#93C5FD" fontSize="7" fontWeight="700">T2</text>
                      <text x={20} y={Y_TRACK2 + 21} fill="#93C5FD" fontSize="7" fontWeight="700">T1</text>
                      {/* 3 Signaux anti-collision */}
                      <circle cx={TRACK_LEFT_X - 8} cy={Y_TRACK2} r={4} fill={aspColor(originTiroirSignals.entryAspect)} stroke="#090F17" strokeWidth={1.2} />
                      <circle cx={TRACK_LEFT_X - 48} cy={Y_TRACK2 + 12} r={3.6} fill={originTiroirSignals.branch1ExitOpen ? '#22C55E' : '#EF4444'} stroke="#090F17" strokeWidth={1.1} />
                      <circle cx={TRACK_LEFT_X - 48} cy={Y_TRACK2 - 12} r={3.6} fill={originTiroirSignals.branch2ExitOpen ? '#22C55E' : '#EF4444'} stroke="#090F17" strokeWidth={1.1} />
                    </g>
                  );
                })()}

                {/* Géométrie Terminus Droite (Aval) : Noir (entrée directe conservée), Jaune (arrivée V1), Rouge (départ V2), Bleu (2 tiroirs parallèles Y + bretelle) */}
                {(() => {
                  const aspColor = (asp: TerminusSwitchAspect) =>
                    asp === 'GREEN_VERTICAL' ? '#22C55E' : asp === 'ORANGE_DIAGONAL' ? '#F97316' : '#EF4444';
                  return (
                    <g>
                      {/* Direct entrée noire vers quai départ (conservée) */}
                      <path
                        d={`M ${TRACK_RIGHT_X - 26} ${Y_TRACK1} C ${TRACK_RIGHT_X - 18} ${Y_TRACK1}, ${TRACK_RIGHT_X - 14} ${Y_TRACK2}, ${TRACK_RIGHT_X - 4} ${Y_TRACK2}`}
                        fill="none"
                        stroke="#0F172A"
                        strokeWidth={4}
                      />
                      {/* Quai arrivée V1 (Jaune) & Quai départ V2 (Rouge) */}
                      <line x1={TRACK_RIGHT_X - 16} y1={Y_TRACK1} x2={TRACK_RIGHT_X + 4} y2={Y_TRACK1} stroke="#FACC15" strokeWidth={3.5} />
                      <line x1={TRACK_RIGHT_X - 16} y1={Y_TRACK2} x2={TRACK_RIGHT_X + 4} y2={Y_TRACK2} stroke="#EF4444" strokeWidth={3.5} />
                      {/* Zone d'aiguillage commune bleue + bretelle sortie vers Rouge V2 */}
                      <line x1={TRACK_RIGHT_X + 4} y1={Y_TRACK1} x2={TRACK_RIGHT_X + 28} y2={Y_TRACK1} stroke="#38BDF8" strokeWidth={3} />
                      <path
                        d={`M ${TRACK_RIGHT_X + 24} ${Y_TRACK1} C ${TRACK_RIGHT_X + 18} ${Y_TRACK1}, ${TRACK_RIGHT_X + 14} ${Y_TRACK2}, ${TRACK_RIGHT_X + 4} ${Y_TRACK2}`}
                        fill="none"
                        stroke="#38BDF8"
                        strokeWidth={2.8}
                      />
                      {/* Deux tiroirs parallèles côte à côte (T1 haut & T2 bas) */}
                      <path
                        d={`M ${TRACK_RIGHT_X + 28} ${Y_TRACK1} C ${TRACK_RIGHT_X + 34} ${Y_TRACK1}, ${TRACK_RIGHT_X + 38} ${Y_TRACK1 - 12}, ${TRACK_RIGHT_X + 46} ${Y_TRACK1 - 12} L ${SVG_W - 16} ${Y_TRACK1 - 12}`}
                        fill="none"
                        stroke="#38BDF8"
                        strokeWidth={2.8}
                      />
                      <path
                        d={`M ${TRACK_RIGHT_X + 28} ${Y_TRACK1} C ${TRACK_RIGHT_X + 34} ${Y_TRACK1}, ${TRACK_RIGHT_X + 38} ${Y_TRACK1 + 12}, ${TRACK_RIGHT_X + 46} ${Y_TRACK1 + 12} L ${SVG_W - 16} ${Y_TRACK1 + 12}`}
                        fill="none"
                        stroke="#38BDF8"
                        strokeWidth={2.8}
                      />
                      <text x={SVG_W - 26} y={Y_TRACK1 - 16} fill="#93C5FD" fontSize="7" fontWeight="700">T1</text>
                      <text x={SVG_W - 26} y={Y_TRACK1 + 21} fill="#93C5FD" fontSize="7" fontWeight="700">T2</text>
                      {/* 3 Signaux anti-collision */}
                      <circle cx={TRACK_RIGHT_X + 8} cy={Y_TRACK1} r={4} fill={aspColor(terminusTiroirSignals.entryAspect)} stroke="#090F17" strokeWidth={1.2} />
                      <circle cx={TRACK_RIGHT_X + 48} cy={Y_TRACK1 - 12} r={3.6} fill={terminusTiroirSignals.branch1ExitOpen ? '#22C55E' : '#EF4444'} stroke="#090F17" strokeWidth={1.1} />
                      <circle cx={TRACK_RIGHT_X + 48} cy={Y_TRACK1 + 12} r={3.6} fill={terminusTiroirSignals.branch2ExitOpen ? '#22C55E' : '#EF4444'} stroke="#090F17" strokeWidth={1.1} />
                    </g>
                  );
                })()}

                {/* Marqueur Terminus Provisoire ligne ou rame sélectionnée si actif */}
                {pccRegulation.provisionalTerminusS !== null && (
                  <g>
                    <line
                      x1={sToSvgX(pccRegulation.provisionalTerminusS)}
                      y1={36}
                      x2={sToSvgX(pccRegulation.provisionalTerminusS)}
                      y2={146}
                      stroke="#F59E0B"
                      strokeWidth={2}
                      strokeDasharray="4 3"
                    />
                    <text
                      x={sToSvgX(pccRegulation.provisionalTerminusS)}
                      y={31}
                      textAnchor="middle"
                      fill="#FBBF24"
                      fontSize="9"
                      fontWeight="800"
                    >
                      TP LIGNE
                    </text>
                  </g>
                )}
                {selectedTram?.shortTurnStationId && (() => {
                  const tpSt = stations.find((st) => st.id === selectedTram.shortTurnStationId);
                  if (!tpSt) return null;
                  const tpx = sToSvgX(tpSt.s);
                  return (
                    <g>
                      <line
                        x1={tpx}
                        y1={36}
                        x2={tpx}
                        y2={146}
                        stroke="#22D3EE"
                        strokeWidth={1.8}
                        strokeDasharray="3 2"
                      />
                      <text
                        x={tpx}
                        y={22}
                        textAnchor="middle"
                        fill="#67E8F9"
                        fontSize="8.5"
                        fontWeight="800"
                      >
                        TP RAME
                      </text>
                    </g>
                  );
                })()}

                {/* Marqueurs des stations */}
                {stations.map((st, idx) => {
                  const x = sToSvgX(st.s);
                  const isMajor =
                    idx === 0 ||
                    idx === stations.length - 1 ||
                    st.connections.length > 0;
                  const isStationSelected =
                    selectionMode === 'STATION' && selectedStationId === st.id;
                  const isStationClosed = closedStationSet.has(st.id);
                  const stSignalOverride = pccRegulation.stationSignalOverrides?.[st.id];
                  const stIncident = pccRegulation.stationIncidents?.[st.id];
                  const shortLabel =
                    st.name.length > 15 ? `${st.name.slice(0, 14)}…` : st.name;
                  return (
                    <g
                      key={st.id}
                      className="cursor-pointer"
                      onClick={() => {
                        if (suppressMapClickRef.current) return;
                        selectStation(st.id);
                      }}
                    >
                      <rect
                        x={x - 14}
                        y={Y_TRACK1 - 12}
                        width={28}
                        height={Y_TRACK2 - Y_TRACK1 + 78}
                        fill="transparent"
                      />
                      {isStationSelected && (
                        <rect
                          x={x - 10}
                          y={Y_TRACK1 - 10}
                          width={20}
                          height={Y_TRACK2 - Y_TRACK1 + 20}
                          rx={5}
                          fill="rgba(56, 189, 248, 0.14)"
                          stroke="#38BDF8"
                          strokeWidth={1.6}
                        />
                      )}
                      <line
                        x1={x}
                        y1={Y_TRACK1 - 5}
                        x2={x}
                        y2={Y_TRACK2 + 5}
                        stroke={
                          isStationClosed || stIncident
                            ? '#EF4444'
                            : isStationSelected
                              ? '#38BDF8'
                              : isMajor
                                ? '#475569'
                                : '#334155'
                        }
                        strokeWidth={isStationSelected || isStationClosed ? 2 : 1}
                      />
                      <circle
                        cx={x}
                        cy={Y_TRACK1}
                        r={isStationSelected ? 5.2 : isMajor ? 4 : 3}
                        fill={
                          isStationClosed
                            ? '#EF4444'
                            : stSignalOverride === 'HOLD_RED'
                              ? '#F97316'
                              : stSignalOverride === 'FORCE_OPEN'
                                ? '#22C55E'
                                : isStationSelected
                                  ? '#38BDF8'
                                  : st.isExtension
                                    ? '#38BDF8'
                                    : '#E2E8F0'
                        }
                        stroke="#090F17"
                        strokeWidth={1.2}
                      />
                      <circle
                        cx={x}
                        cy={Y_TRACK2}
                        r={isStationSelected ? 5.2 : isMajor ? 4 : 3}
                        fill={
                          isStationClosed
                            ? '#EF4444'
                            : stSignalOverride === 'HOLD_RED'
                              ? '#F97316'
                              : stSignalOverride === 'FORCE_OPEN'
                                ? '#22C55E'
                                : isStationSelected
                                  ? '#38BDF8'
                                  : st.isExtension
                                    ? '#818CF8'
                                    : '#CBD5E1'
                        }
                        stroke="#090F17"
                        strokeWidth={1.2}
                      />
                      {stIncident && (
                        <circle
                          cx={x}
                          cy={(Y_TRACK1 + Y_TRACK2) * 0.5}
                          r={3.2}
                          fill="#F59E0B"
                          stroke="#090F17"
                          strokeWidth={1}
                        />
                      )}
                      <text
                        x={x}
                        y={idx % 2 === 0 ? 156 : 173}
                        textAnchor="middle"
                        fill={
                          isStationClosed
                            ? '#FCA5A5'
                            : isStationSelected
                              ? '#7DD3FC'
                              : isMajor
                                ? '#E2E8F0'
                                : '#94A3B8'
                        }
                        fontSize={isMajor ? '8.5' : '7.5'}
                        fontWeight={isStationSelected || isMajor ? '700' : '500'}
                      >
                        {shortLabel}
                      </text>
                    </g>
                  );
                })}

                {/* Rames mobiles en temps réel + badge Avance / Retard */}
                {fleetEntries.map((entry) => {
                  const x = sToSvgX(entry.s);
                  let y = entry.track === 1 ? Y_TRACK1 : Y_TRACK2;
                  if (entry.s > routeLengthM + 20 && (entry.turnaroundPhase === 'IN_TIROIR' || entry.turnaroundPhase === 'SHUNT_TO_TIROIR')) {
                    y = (entry.tiroirBranch ?? 1) === 2 ? Y_TRACK1 + 12 : Y_TRACK1 - 12;
                  } else if (entry.s < -65 && (entry.turnaroundPhase === 'IN_TIROIR' || entry.turnaroundPhase === 'SHUNT_TO_TIROIR')) {
                    y = (entry.tiroirBranch ?? 1) === 2 ? Y_TRACK2 - 12 : Y_TRACK2 + 12;
                  }
                  const isSel = selectionMode === 'TRAM' && selectedTram?.id === entry.id;
                  const delayInfo = formatDelayLabel(entry.delaySec);
                  const isBlackNoPax = Boolean(entry.inInterruptedZone || entry.noPassengers);
                  const fillColor = isBlackNoPax
                    ? '#06080D'
                    : entry.isPlayer
                      ? '#22D3EE'
                      : delayInfo.tone === 'CRITICAL'
                        ? '#EF4444'
                        : delayInfo.tone === 'LATE'
                          ? '#F59E0B'
                          : entry.track === 1
                            ? '#0EA5E9'
                            : '#6366F1';
                  const badgeY = entry.track === 1 ? y - 22 : y + 16;

                  return (
                    <g
                      key={entry.id}
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (suppressMapClickRef.current) return;
                        selectTram(entry.id);
                      }}
                    >
                      <rect
                        x={x - 18}
                        y={y - 14}
                        width={36}
                        height={28}
                        fill="transparent"
                      />
                      {isSel && (
                        <rect
                          x={x - 16}
                          y={y - 10}
                          width={32}
                          height={20}
                          rx={4}
                          fill="none"
                          stroke="#FFFFFF"
                          strokeWidth={1.8}
                        />
                      )}
                      <rect
                        x={x - 12}
                        y={y - 6}
                        width={24}
                        height={12}
                        rx={3}
                        fill={fillColor}
                        stroke={
                          isBlackNoPax
                            ? '#94A3B8'
                            : entry.isPlayer
                              ? '#ECFEFF'
                              : '#0F172A'
                        }
                        strokeWidth={entry.isPlayer ? 1.8 : 1.2}
                      />
                      <polygon
                        points={
                          entry.track === 1
                            ? `${x + 9},${y - 3} ${x + 14},${y} ${x + 9},${y + 3}`
                            : `${x - 9},${y - 3} ${x - 14},${y} ${x - 9},${y + 3}`
                        }
                        fill="#FFFFFF"
                        opacity={0.9}
                      />
                      <text
                        x={x}
                        y={badgeY}
                        textAnchor="middle"
                        fill={
                          delayInfo.tone === 'CRITICAL'
                            ? '#FCA5A5'
                            : delayInfo.tone === 'LATE'
                              ? '#FDE68A'
                              : delayInfo.tone === 'EARLY'
                                ? '#6EE7B7'
                                : '#CBD5E1'
                        }
                        fontSize="8.5"
                        fontWeight="700"
                        className="font-mono-tabular"
                      >
                        {entry.isPlayer ? 'VOUS ' : ''}
                        {delayInfo.shortText}
                      </text>
                    </g>
                  );
                })}

                {/* Position du joueur à pied sur le quai ou à bord d'une autre rame */}
                {snapshot.tram.controlMode === 'WALKING' &&
                  (!snapshot.walk.insideTram || snapshot.walk.ridingTramId !== 'PLAYER') &&
                  (() => {
                    const wx = sToSvgX(snapshot.walk.s);
                    const onSide2 = snapshot.walk.x < -1.8;
                    const wy = snapshot.walk.insideTram
                      ? onSide2
                        ? Y_TRACK2
                        : Y_TRACK1
                      : Math.max(
                          18,
                          Math.min(SVG_H - 18, onSide2 ? Y_TRACK2 - 14 : Y_TRACK1 + 14)
                        );
                    const tag = snapshot.walk.insideTram ? 'VOUS (À bord)' : 'VOUS (Quai)';
                    const labelY = onSide2 ? wy - 10 : wy + 17;
                    return (
                      <g pointerEvents="none">
                        <circle
                          cx={wx}
                          cy={wy}
                          r={8}
                          fill="#F59E0B"
                          opacity={0.28}
                          className="animate-ping"
                          style={{ transformOrigin: `${wx}px ${wy}px` }}
                        />
                        <circle
                          cx={wx}
                          cy={wy}
                          r={4.5}
                          fill="#FBBF24"
                          stroke="#FFFBEB"
                          strokeWidth={1.6}
                        />
                        <text
                          x={wx}
                          y={labelY}
                          textAnchor="middle"
                          fill="#FDE68A"
                          fontSize="8.5"
                          fontWeight="800"
                        >
                          {tag}
                        </text>
                      </g>
                    );
                  })()}
              </svg>
            </div>
            )}

            {/* Barre inspecteur contextuelle (strictement Rame OU Station selon la sélection) */}
            {selectionMode === 'TRAM' && selectedTram && selectedDelayInfo && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyan-500/35 bg-[#0B1117] px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[11px] font-bold ${
                      selectedTram.isPlayer
                        ? 'border-cyan-400/60 bg-cyan-950/75 text-cyan-200'
                        : selectedTram.track === 1
                          ? 'border-sky-500/50 bg-sky-950/60 text-sky-200'
                          : 'border-indigo-500/50 bg-indigo-950/60 text-indigo-200'
                    }`}
                  >
                    Rame · Voie {selectedTram.track}
                  </span>
                  <span className="font-bold text-white">{selectedTram.label}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-300">
                    Vers <strong className="text-white">{selectedTram.destination}</strong>
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-300">
                    Proche de <strong className="text-sky-200">{selectedTram.nearestStation}</strong>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono-tabular">
                  {selectedTram.paceMode !== 'NORMAL' && (
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                        selectedTram.paceMode === 'SLOW'
                          ? 'border-amber-400/60 bg-amber-950/70 text-amber-200'
                          : 'border-sky-400/60 bg-sky-950/70 text-sky-200'
                      }`}
                    >
                      {selectedTram.paceMode === 'SLOW' ? '30 km/h' : 'Rattrapage'}
                    </span>
                  )}
                  {selectedTram.skipNextStop && (
                    <span className="rounded border border-amber-400/60 bg-amber-950/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                      Saut {selectedTram.skipTargetStationName ?? 'arrêt'}
                    </span>
                  )}
                  {selectedTram.shortTurnStationName && (
                    <span className="rounded border border-cyan-400/60 bg-cyan-950/70 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                      TP {selectedTram.shortTurnStationName}
                    </span>
                  )}
                  <span className="rounded border border-sky-500/45 bg-sky-950/60 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
                    {selectedTram.noPassengers
                      ? '0 voy. (Sans voy.)'
                      : `${selectedTram.passengerCount} / ${selectedTram.maxPassengers} voy. (${Math.round(
                          (selectedTram.passengerCount / Math.max(1, selectedTram.maxPassengers)) * 100
                        )}%)`}
                  </span>
                  <span className="text-slate-300">
                    {selectedTram.speedKmh} km/h · {selectedTram.statusLabel}
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 text-[11px] font-bold ${
                      selectedDelayInfo.tone === 'CRITICAL'
                        ? 'border-red-500/50 bg-red-950/70 text-red-200'
                        : selectedDelayInfo.tone === 'LATE'
                          ? 'border-amber-500/50 bg-amber-950/60 text-amber-200'
                          : selectedDelayInfo.tone === 'EARLY'
                            ? 'border-emerald-500/50 bg-emerald-950/60 text-emerald-200'
                            : 'border-slate-700 bg-slate-800 text-slate-300'
                    }`}
                  >
                    {selectedDelayInfo.text}
                  </span>
                </div>
              </div>
            )}

            {selectionMode === 'STATION' && selectedStation && (() => {
              const st = selectedStation;
              const isClosed = closedStationSet.has(st.id);
              const sigOverride = pccRegulation.stationSignalOverrides?.[st.id];
              const incidentText = pccRegulation.stationIncidents?.[st.id];
              const nearestTram = fleetEntries.reduce<FleetEntry | null>((best, curr) => {
                if (!best) return curr;
                return Math.abs(curr.s - st.s) < Math.abs(best.s - st.s) ? curr : best;
              }, null);
              return (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/45 bg-sky-950/25 px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-sky-500/50 bg-sky-950/80 px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-sky-200">
                      Station #{st.order}
                    </span>
                    <span className="font-bold text-white">{st.name}</span>
                    <span className="font-mono-tabular text-[11px] text-slate-400">
                      PK {(st.s / 1000).toFixed(2)} km
                    </span>
                    <div className="flex flex-col rounded border border-slate-700 bg-slate-900/90 px-2 py-1 font-mono-tabular text-[10px] leading-tight text-slate-200">
                      <span className="text-sky-200">
                        V1 →{' '}
                        {pccRegulation.interruptionZoneMinS != null &&
                        st.s < pccRegulation.interruptionZoneMinS &&
                        pccRegulation.interruptionUpstreamTpName
                          ? `${pccRegulation.interruptionUpstreamTpName} (TP)`
                          : pccRegulation.provisionalTerminusName &&
                              st.s <= (pccRegulation.provisionalTerminusS ?? Infinity)
                            ? `${pccRegulation.provisionalTerminusName} (TP)`
                            : selectedStationSiel?.dir1Label ??
                              stations[stations.length - 1]?.name ??
                              'Voie 1'}{' '}
                        : <strong className="text-white">{st.platformPassengers} voy.</strong>
                      </span>
                      <span className="text-teal-200">
                        V2 →{' '}
                        {pccRegulation.interruptionZoneMaxS != null &&
                        st.s > pccRegulation.interruptionZoneMaxS &&
                        pccRegulation.interruptionDownstreamTpName
                          ? `${pccRegulation.interruptionDownstreamTpName} (TP)`
                          : selectedStationSiel?.dir2Label ??
                            stations[0]?.name ??
                            'Voie 2'}{' '}
                        : <strong className="text-white">{st.oppositePlatformPassengers ?? 0} voy.</strong>
                      </span>
                    </div>
                    {isClosed && (
                      <span className="rounded border border-red-500/60 bg-red-950/80 px-1.5 py-0.5 text-[10px] font-bold text-red-200">
                        STATION FERMÉE
                      </span>
                    )}
                    {selectedStationBounds?.isInCutSection && (
                      <span className="rounded border border-red-500/60 bg-red-950/80 px-1.5 py-0.5 text-[10px] font-bold text-red-200">
                        SECTION COUPÉE
                      </span>
                    )}
                    {sigOverride && (
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                          sigOverride === 'HOLD_RED'
                            ? 'border-orange-500/60 bg-orange-950/80 text-orange-200'
                            : 'border-emerald-500/60 bg-emerald-950/80 text-emerald-200'
                        }`}
                      >
                        {sigOverride === 'HOLD_RED' ? 'SIGNAL ROUGE' : 'SIGNAL VERT FORCÉ'}
                      </span>
                    )}
                    {incidentText && (
                      <span className="rounded border border-amber-500/60 bg-amber-950/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                        {incidentText}
                      </span>
                    )}
                    {st.connections.length > 0 && (
                      <span className="text-[11px] text-sky-300">
                        · {st.connections.join(' · ')}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {nearestTram && (
                      <button
                        type="button"
                        onClick={() => selectTram(nearestTram.id)}
                        className="rounded border border-sky-500/40 bg-sky-950/60 px-2 py-0.5 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-900/70"
                      >
                        Inspecter {nearestTram.isPlayer ? 'ma rame' : nearestTram.label}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectionMode('TRAM')}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
                    >
                      Retour rame
                    </button>
                  </div>
                </div>
              );
            })()}
          </section>

          {/* 3. CORPS PRINCIPAL : COMMANDES & PARC À GAUCHE · T3a & JOURNAL IA À DROITE */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            {/* Colonne gauche (7 cols) */}
            <div className="space-y-3 lg:col-span-7">
              {/* Boîte à outils commande PCC contextuelle : Global + (Rame OU Station) */}
              <section className="space-y-3 rounded-xl border border-slate-800 bg-[#111924] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sliders className="h-4 w-4 text-sky-400" />
                    <h3 className="font-display text-xs font-bold uppercase tracking-wide text-slate-200">
                      {selectionMode === 'STATION' && selectedStation
                        ? `Commandes PCC · Ligne & Station (${selectedStation.name})`
                        : 'Commandes PCC · Ligne & Rame ciblée'}
                    </h3>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    Cliquez une rame ou une station sur la carte
                  </span>
                </div>

                {/* Sous-bloc A : Commandes globales sur la ligne */}
                <div className="space-y-2 rounded-lg border border-slate-800 bg-[#0B1117] p-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    Actions sur l’ensemble de la ligne
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <button
                      type="button"
                      onClick={onDispatchOrly}
                      className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-sky-500/45 bg-[#0066CC]/20 px-2.5 py-1.5 text-xs font-semibold text-sky-100 transition hover:bg-[#0066CC]/35 whitespace-nowrap"
                    >
                      <PlusCircle className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                      <span>Sortir rame Orly</span>
                    </button>

                    <button
                      type="button"
                      onClick={onForceEqualize}
                      className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-indigo-500/45 bg-indigo-950/50 px-2.5 py-1.5 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-900/60 whitespace-nowrap"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                      <span>Lisser intervalles</span>
                    </button>

                    <button
                      type="button"
                      onClick={onToggleTrafficInterruption}
                      className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition whitespace-nowrap ${
                        pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
                          ? 'border-emerald-500/60 bg-emerald-950/60 text-emerald-200 hover:bg-emerald-900/70'
                          : 'border-red-500/50 bg-red-950/50 text-red-200 hover:bg-red-900/60'
                      }`}
                    >
                      {pccRegulation.mode === 'TRAFFIC_INTERRUPTED' ? (
                        <>
                          <PlayCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>Reprendre trafic</span>
                        </>
                      ) : (
                        <>
                          <PauseCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>Interrompre trafic</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={onClearDisruptions}
                      className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>Lever incidents</span>
                    </button>

                    {onToggleLocalInterruption && snapshot.lineId !== 'T14' && (
                      <button
                        type="button"
                        onClick={onToggleLocalInterruption}
                        className={`col-span-2 flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition whitespace-nowrap sm:col-span-4 ${
                          pccRegulation.mode === 'TRAFFIC_INTERRUPTED' &&
                          pccRegulation.interruptionZoneMinS != null
                            ? 'border-emerald-500/60 bg-emerald-950/60 text-emerald-200 hover:bg-emerald-900/70'
                            : 'border-amber-500/55 bg-amber-950/50 text-amber-200 hover:bg-amber-900/60'
                        }`}
                      >
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {pccRegulation.mode === 'TRAFFIC_INTERRUPTED' &&
                          pccRegulation.interruptionZoneMinS != null
                            ? `Lever coupure locale (${pccRegulation.interruptionUpstreamTpName ?? 'Amont'} ↔ ${pccRegulation.interruptionDownstreamTpName ?? 'Aval'})`
                            : 'Couper parcelle locale (TP de part et d’autre)'}
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Terminus provisoire */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <select
                      aria-label="Choisir station de terminus provisoire"
                      value={tpSelection}
                      onChange={(e) => setTpSelection(e.target.value)}
                      className="min-h-[36px] min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-[#111924] px-2.5 py-1 text-xs text-slate-100 outline-none focus:border-amber-400"
                    >
                      {crossoverCandidates.map((st) => (
                        <option key={st.id} value={st.id}>
                          Terminus provisoire : {st.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => onSetProvisionalTerminus(tpSelection)}
                      className="min-h-[36px] rounded-lg border border-amber-500/50 bg-amber-950/60 px-3 py-1 text-xs font-semibold text-amber-200 transition hover:bg-amber-900/70 whitespace-nowrap shrink-0"
                    >
                      Activer TP
                    </button>
                    {pccRegulation.provisionalTerminusId && (
                      <button
                        type="button"
                        onClick={() => onSetProvisionalTerminus(null)}
                        className="min-h-[36px] rounded-lg border border-emerald-500/50 bg-emerald-950/60 px-3 py-1 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-900/70 whitespace-nowrap shrink-0"
                      >
                        Rétablir Aéroport d'Orly
                      </button>
                    )}
                  </div>

                  {(onDebugResetAllSignals || onDebugRecalculateSchedules) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-rose-300/90">
                        Débogage réseau
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {onDebugRecalculateSchedules && (
                          <button
                            type="button"
                            onClick={onDebugRecalculateSchedules}
                            title="Recalculer les retards et avances SAEIV (IA et joueur) à partir des écarts réels par rapport à la fréquence théorique"
                            className="flex min-h-[32px] items-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-950/55 px-2.5 py-1 text-xs font-semibold text-sky-100 transition hover:bg-sky-900/70 whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="h-3.5 w-3.5 text-sky-300" />
                            <span>Recalculer horaires SAEIV</span>
                          </button>
                        )}
                        {onDebugResetAllSignals && (
                          <button
                            type="button"
                            onClick={onDebugResetAllSignals}
                            title="Réinitialiser les pannes, feux R17, croisements bloqués et recalculer tous les signaux et aiguillages"
                            className="flex min-h-[32px] items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-950/55 px-2.5 py-1 text-xs font-semibold text-rose-100 transition hover:bg-rose-900/70 whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="h-3.5 w-3.5 text-rose-300" />
                            <span>Réinit. & recalculer tous les signaux</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Sous-bloc B (mode TRAM uniquement) : Commandes précises sur la rame sélectionnée */}
                {selectionMode === 'TRAM' && selectedTram && (
                  <div className="space-y-2.5 rounded-lg border border-cyan-500/35 bg-[#0B1117] p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-cyan-300">
                          Ordres sur la rame :
                        </span>
                        <span className="font-bold text-white">{selectedTram.label}</span>
                        {selectedTram.shortTurnStationName && (
                          <span className="inline-flex items-center gap-1 rounded border border-cyan-400/60 bg-cyan-950/75 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                            <Check className="h-3 w-3" />
                            TP {selectedTram.shortTurnStationName}
                          </span>
                        )}
                        <span className="rounded border border-sky-500/45 bg-sky-950/60 px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-sky-200">
                          {selectedTram.noPassengers
                            ? '0 voy.'
                            : `${selectedTram.passengerCount} / ${selectedTram.maxPassengers} voy.`}
                        </span>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-slate-400">
                        Consigne active :{' '}
                        <strong className="text-slate-200">
                          {selectedTram.paceMode === 'SLOW'
                            ? '30 km/h (Ralentie)'
                            : selectedTram.paceMode === 'CATCHUP'
                              ? 'Rattrapage horaire'
                              : 'Allure normale'}
                        </strong>
                        {selectedTram.isPlayer &&
                          pendingPlayerPaceMode &&
                          pendingPlayerPaceApplyAtSimSec !== null && (
                            <span className="ml-1.5 rounded border border-sky-400/60 bg-sky-950/75 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
                              → {pendingPlayerPaceMode === 'SLOW' ? '30 km/h' : 'Rattrapage'} dans{' '}
                              {Math.max(1, Math.ceil(pendingPlayerPaceApplyAtSimSec - telemetry.simTimeSec))}s
                            </span>
                          )}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {onTramExtraAction && (
                        <button
                          type="button"
                          onClick={() => onTramExtraAction(selectedTram.id, 'HOLD_30')}
                          className="flex min-h-[34px] items-center gap-1 rounded-lg border border-orange-500/45 bg-orange-950/40 px-2.5 py-1 text-xs font-semibold text-orange-200 transition hover:bg-orange-900/60 whitespace-nowrap shrink-0"
                        >
                          <Clock className="h-3.5 w-3.5" />
                          <span>Retenir +30s</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onHoldOrReleaseTram(selectedTram.id, 'HOLD_60')}
                        className={`flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                          selectedTram.heldManually
                            ? 'border-orange-400 bg-orange-500/25 text-orange-100 ring-1 ring-orange-400/50'
                            : 'border-orange-500/50 bg-orange-950/50 text-orange-200 hover:bg-orange-900/65'
                        }`}
                      >
                        {selectedTram.heldManually ? (
                          <Check className="h-3.5 w-3.5 text-orange-300" />
                        ) : (
                          <PauseCircle className="h-3.5 w-3.5" />
                        )}
                        <span>Retenir +60s</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onHoldOrReleaseTram(selectedTram.id, 'RELEASE')}
                        className="flex min-h-[34px] items-center gap-1 rounded-lg border border-emerald-500/50 bg-emerald-950/50 px-2.5 py-1 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-900/65 whitespace-nowrap shrink-0"
                      >
                        <PlayCircle className="h-3.5 w-3.5" />
                        <span>Libérer</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSetTramPace(selectedTram.id, 'CATCHUP')}
                        aria-pressed={selectedTram.paceMode === 'CATCHUP'}
                        title="Accélérer la rame et écourter ses arrêts pour résorber son retard"
                        className={`flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                          selectedTram.paceMode === 'CATCHUP'
                            ? 'border-sky-400 bg-sky-500/30 text-white ring-1 ring-sky-400/60'
                            : 'border-sky-500/45 bg-sky-950/45 text-sky-200 hover:bg-sky-900/65'
                        }`}
                      >
                        {selectedTram.paceMode === 'CATCHUP' ? (
                          <Check className="h-3.5 w-3.5 text-sky-300" />
                        ) : (
                          <FastForward className="h-3.5 w-3.5" />
                        )}
                        <span>Rattraper</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSetTramPace(selectedTram.id, 'SLOW')}
                        aria-pressed={selectedTram.paceMode === 'SLOW'}
                        title="Limiter à 30 km/h pour recréer de l’espace avec la rame précédente"
                        className={`flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                          selectedTram.paceMode === 'SLOW'
                            ? 'border-amber-400 bg-amber-500/30 text-amber-100 ring-1 ring-amber-400/60'
                            : 'border-amber-500/45 bg-amber-950/45 text-amber-200 hover:bg-amber-900/60'
                        }`}
                      >
                        {selectedTram.paceMode === 'SLOW' ? (
                          <Check className="h-3.5 w-3.5 text-amber-300" />
                        ) : (
                          <Gauge className="h-3.5 w-3.5" />
                        )}
                        <span>30 km/h</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSetTramPace(selectedTram.id, 'NORMAL')}
                        aria-pressed={selectedTram.paceMode === 'NORMAL'}
                        className={`flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                          selectedTram.paceMode === 'NORMAL'
                            ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-100'
                            : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {selectedTram.paceMode === 'NORMAL' && (
                          <Check className="h-3.5 w-3.5 text-emerald-300" />
                        )}
                        <span>Normal</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSkipNextStop(selectedTram.id)}
                        aria-pressed={selectedTram.skipNextStop}
                        disabled={selectedTram.turnaroundPhase !== 'NONE' && !selectedTram.skipNextStop}
                        title="Faire passer la rame sans arrêt à la prochaine station"
                        className={`flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 disabled:opacity-45 ${
                          selectedTram.skipNextStop
                            ? 'border-amber-400 bg-amber-500/30 text-amber-100 ring-1 ring-amber-400/60'
                            : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:border-amber-400/60 hover:bg-slate-800'
                        }`}
                      >
                        {selectedTram.skipNextStop ? (
                          <Check className="h-3.5 w-3.5 text-amber-300" />
                        ) : (
                          <SkipForward className="h-3.5 w-3.5 text-amber-300" />
                        )}
                        <span>
                          {selectedTram.skipNextStop
                            ? `Saut ${selectedTram.skipTargetStationName ?? 'arrêt'} (Annuler)`
                            : 'Sauter prochain arrêt'}
                        </span>
                      </button>

                      {onTramExtraAction && (
                        <>
                          <button
                            type="button"
                            onClick={() => onTramExtraAction(selectedTram.id, 'EVACUATE_HLP')}
                            className={`flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                              (selectedTram.isPlayer && snapshot.evacuatedEmptyRun) ||
                              selectedTram.destination.includes('HLP')
                                ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                                : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:border-amber-400/60 hover:bg-slate-800'
                            }`}
                          >
                            <Users className="h-3.5 w-3.5 text-amber-300" />
                            <span>
                              {(selectedTram.isPlayer && snapshot.evacuatedEmptyRun) ||
                              selectedTram.destination.includes('HLP')
                                ? 'Remettre en service'
                                : 'Évacuer rame (HLP)'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onTramExtraAction(selectedTram.id, 'RADIO_CALL')}
                            className="flex min-h-[34px] items-center gap-1 rounded-lg border border-sky-500/45 bg-sky-950/45 px-2.5 py-1 text-xs font-semibold text-sky-200 transition hover:bg-sky-900/65 whitespace-nowrap shrink-0"
                          >
                            <Radio className="h-3.5 w-3.5 text-sky-300" />
                            <span>Appel radio</span>
                          </button>
                        </>
                      )}

                      {selectedTram.isPlayer && (
                        <button
                          type="button"
                          onClick={() =>
                            onSetPlayerRole(playerRole === 'DRIVER' ? 'PASSENGER' : 'DRIVER')
                          }
                          className={`flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                            playerRole === 'PASSENGER'
                              ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100'
                              : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:border-emerald-400/60'
                          }`}
                        >
                          <User className="h-3.5 w-3.5 text-emerald-300" />
                          <span>
                            {playerRole === 'PASSENGER'
                              ? 'Reprendre conduite'
                              : 'Confier conduite IA'}
                          </span>
                        </button>
                      )}

                      {selectedTram.isPlayer && onSetPlayerServiceMode && (
                        <div className="mt-1 flex w-full flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-300/90 mr-1">
                            Girouette / Mission :
                          </span>
                          {(
                            [
                              { mode: 'SANS_VOYAGEURS' as const, label: 'Sans voyageur' },
                              { mode: 'HORS_SERVICE' as const, label: 'Hors service' },
                              { mode: 'DEPOT' as const, label: 'Dépôt' },
                              {
                                mode: 'COMMERCIAL_FWD' as const,
                                label: pccRegulation.provisionalTerminusName
                                  ? `${pccRegulation.provisionalTerminusName} / ${snapshot.stations[snapshot.stations.length - 1]?.name ?? 'Dir. A'}`
                                  : `Dir. ${snapshot.stations[snapshot.stations.length - 1]?.name ?? 'Dir. A'}`,
                              },
                              {
                                mode: 'COMMERCIAL_REV' as const,
                                label: `Dir. ${snapshot.stations[0]?.name ?? 'Dir. B'}`,
                              },
                            ] as const
                          ).map((opt) => {
                            const active = snapshot.tram.serviceMode === opt.mode;
                            const isNoPax =
                              opt.mode === 'SANS_VOYAGEURS' ||
                              opt.mode === 'HORS_SERVICE' ||
                              opt.mode === 'DEPOT';
                            return (
                              <button
                                key={opt.mode}
                                type="button"
                                onClick={() => onSetPlayerServiceMode(opt.mode)}
                                className={`min-h-[30px] rounded-lg border px-2 py-1 text-[11px] font-semibold transition whitespace-nowrap shrink-0 ${
                                  active
                                    ? isNoPax
                                      ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                                      : 'border-sky-400 bg-sky-500/25 text-sky-100'
                                    : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:border-sky-400/60'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {onSendToOrlyDepot &&
                        pccRegulation.provisionalTerminusS === null &&
                        ((direction === 'SOUTHBOUND' && (selectedTram.isPlayer || selectedTram.track === 1)) ||
                          (direction === 'NORTHBOUND' && (selectedTram.isPlayer || selectedTram.track === 2))) && (
                          <button
                            type="button"
                            onClick={() => onSendToOrlyDepot(selectedTram.id)}
                            disabled={
                              selectedTram.turnaroundPhase === 'TO_DEPOT' ||
                              (selectedTram.isPlayer && Boolean(snapshot.playerLockedToOrlyDepot))
                            }
                            title={
                              selectedTram.isPlayer && snapshot.playerLockedToOrlyDepot
                                ? "Fin de service : rentrée au dépôt d'Orly verrouillée"
                                : "Diriger cette rame vers la voie du dépôt d'Orly après le tiroir"
                            }
                            className={`flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 disabled:opacity-55 ${
                              selectedTram.retiringToOrlyDepot
                                ? 'border-amber-400 bg-amber-500/30 text-amber-100 ring-1 ring-amber-400/60'
                                : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:border-amber-400/60 hover:bg-slate-800'
                            }`}
                          >
                            {selectedTram.retiringToOrlyDepot && (
                              <Check className="h-3.5 w-3.5 text-amber-300" />
                            )}
                            <span>
                              {selectedTram.turnaroundPhase === 'TO_DEPOT'
                                ? 'En route Dépôt'
                                : selectedTram.isPlayer && snapshot.playerLockedToOrlyDepot
                                  ? 'Dépôt Orly (Verrouillé)'
                                  : selectedTram.retiringToOrlyDepot
                                    ? 'Dépôt Orly (Annuler)'
                                    : 'Renvoyer dépôt Orly'}
                            </span>
                          </button>
                        )}
                    </div>

                    {/* Terminus provisoire ciblé uniquement sur cette rame */}
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-2">
                      <select
                        aria-label="Choisir terminus provisoire pour cette rame"
                        value={effectiveTramTpId}
                        onChange={(e) => setTramTpSelection(e.target.value)}
                        disabled={tramTpOptions.length === 0}
                        className="min-h-[34px] min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-[#111924] px-2.5 py-1 text-xs text-slate-100 outline-none focus:border-cyan-400 disabled:opacity-50"
                      >
                        {tramTpOptions.length === 0 ? (
                          <option value="">Aucun arrêt éligible devant cette rame</option>
                        ) : (
                          tramTpOptions.map((st) => (
                            <option key={st.id} value={st.id}>
                              TP Rame : {st.name} (Station {st.order})
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        disabled={!effectiveTramTpId}
                        onClick={() =>
                          effectiveTramTpId &&
                          onSetTramProvisionalTerminus(selectedTram.id, effectiveTramTpId)
                        }
                        className={`flex min-h-[34px] items-center gap-1 rounded-lg border px-3 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 disabled:opacity-45 ${
                          selectedTram.shortTurnStationId === effectiveTramTpId && effectiveTramTpId
                            ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100 ring-1 ring-cyan-400/50'
                            : 'border-cyan-500/50 bg-cyan-950/60 text-cyan-200 hover:bg-cyan-900/70'
                        }`}
                      >
                        {selectedTram.shortTurnStationId === effectiveTramTpId && effectiveTramTpId && (
                          <Check className="h-3.5 w-3.5 text-cyan-300" />
                        )}
                        <span>TP Rame</span>
                      </button>
                      {selectedTram.shortTurnStationId && (
                        <button
                          type="button"
                          onClick={() => onSetTramProvisionalTerminus(selectedTram.id, null)}
                          className="min-h-[34px] rounded-lg border border-emerald-500/50 bg-emerald-950/60 px-2.5 py-1 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-900/70 whitespace-nowrap shrink-0"
                        >
                          Annuler TP rame
                        </button>
                      )}
                    </div>

                    {/* Sous-bloc C : Débogage distinct spécifique à la rame sélectionnée */}
                    {onDebugTramAction && (
                      <div className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/20 p-2.5">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs">
                            <Wrench className="h-3.5 w-3.5 text-rose-300" />
                            <span className="text-[11px] font-bold uppercase tracking-wide text-rose-200">
                              Débogage · Rame sélectionnée
                            </span>
                            <span className="rounded border border-rose-400/50 bg-rose-950/80 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                              {selectedTram.label}
                            </span>
                          </div>
                          <span className="text-[10px] text-rose-200/75">
                            Actions isolées hors régulation horaire
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onDebugTramAction(selectedTram.id, 'RESET_AI')}
                            title="Réinitialiser les compteurs IA, arrêts bloqués et pannes de cette rame"
                            className="flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-500/50 bg-amber-950/55 px-2.5 py-1 text-xs font-semibold text-amber-100 transition hover:bg-amber-900/70 whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="h-3.5 w-3.5 text-amber-300" />
                            <span>Réinitialiser l’IA</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onDebugTramAction(selectedTram.id, 'RESET_FULL')}
                            title="Réinitialiser entièrement la rame ainsi que toutes ses options de régulation en cours"
                            className="flex min-h-[32px] items-center gap-1 rounded-lg border border-orange-500/55 bg-orange-950/60 px-2.5 py-1 text-xs font-semibold text-orange-100 transition hover:bg-orange-900/75 whitespace-nowrap shrink-0"
                          >
                            <ShieldAlert className="h-3.5 w-3.5 text-orange-300" />
                            <span>Réinit. rame complète (+ régul.)</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onDebugTramAction(selectedTram.id, 'FORCE_DEPART')}
                            title="Fermer/verrouiller les portes, lever les retenues et autoriser le départ immédiat"
                            className="flex min-h-[32px] items-center gap-1 rounded-lg border border-sky-500/50 bg-sky-950/55 px-2.5 py-1 text-xs font-semibold text-sky-100 transition hover:bg-sky-900/70 whitespace-nowrap shrink-0"
                          >
                            <PlayCircle className="h-3.5 w-3.5 text-sky-300" />
                            <span>Forcer départ</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onDebugTramAction(selectedTram.id, 'REPAIR_DOORS')}
                            title="Débloquer les portes isolées/coincées, réparer la caisse et verrouiller"
                            className="flex min-h-[32px] items-center gap-1 rounded-lg border border-emerald-500/50 bg-emerald-950/55 px-2.5 py-1 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-900/70 whitespace-nowrap shrink-0"
                          >
                            <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                            <span>Réparer & verrouiller portes</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onDebugTramAction(selectedTram.id, 'REALIGN_TRACK')}
                            title="Recaler exactement la position latérale et la phase de voie de la rame"
                            className="flex min-h-[32px] items-center gap-1 rounded-lg border border-indigo-500/50 bg-indigo-950/55 px-2.5 py-1 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-900/70 whitespace-nowrap shrink-0"
                          >
                            <ArrowLeftRight className="h-3.5 w-3.5 text-indigo-300" />
                            <span>Réaligner sur voie</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              onDebugTramAction(selectedTram.id, 'TELEPORT_TO_TRAM');
                              onClose();
                            }}
                            title="Téléporter la caméra / le joueur à l’intérieur de cette rame"
                            className="flex min-h-[32px] items-center gap-1 rounded-lg border border-cyan-500/55 bg-cyan-950/60 px-2.5 py-1 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-900/75 whitespace-nowrap shrink-0"
                          >
                            <Camera className="h-3.5 w-3.5 text-cyan-300" />
                            <span>Téléporter caméra / joueur</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onDebugTramAction(selectedTram.id, 'DELETE')}
                            title="Supprimer cette rame du réseau (ou basculer vers une autre rame s’il s’agit de la vôtre)"
                            className="flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-500/65 bg-rose-950/70 px-2.5 py-1 text-xs font-semibold text-rose-100 transition hover:bg-rose-900/80 whitespace-nowrap shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-300" />
                            <span>Supprimer la rame</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Sous-bloc B-bis (mode STATION uniquement) : Pilotage PCC complet de la station sélectionnée */}
                {selectionMode === 'STATION' && selectedStation && (() => {
                  const st = selectedStation;
                  const isClosed = closedStationSet.has(st.id);
                  const isMainTerminus = st.order === 1 || st.order === stations.length;
                  const sigMode = pccRegulation.stationSignalOverrides?.[st.id] ?? 'AUTO';
                  const activeStationIncident = pccRegulation.stationIncidents?.[st.id] ?? null;
                  const isProvisionalHere = pccRegulation.provisionalTerminusId === st.id;
                  const isInCut = Boolean(selectedStationBounds?.isInCutSection);

                  return (
                    <div className="space-y-3 rounded-lg border border-sky-500/45 bg-[#0B1117] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <MapPin className="h-3.5 w-3.5 text-sky-400" />
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-sky-300">
                            Station PCC :
                          </span>
                          <span className="font-bold text-white">{st.name}</span>
                          <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono-tabular text-[10px] text-slate-300">
                            #{st.order} · PK {(st.s / 1000).toFixed(2)} km
                          </span>
                        </div>
                        <div className="flex flex-col text-right font-mono-tabular text-[11px] leading-tight text-slate-300">
                          <span className="text-sky-200">
                            V1 →{' '}
                            {pccRegulation.interruptionZoneMinS != null &&
                            st.s < pccRegulation.interruptionZoneMinS &&
                            pccRegulation.interruptionUpstreamTpName
                              ? `${pccRegulation.interruptionUpstreamTpName} (TP)`
                              : pccRegulation.provisionalTerminusName &&
                                  st.s <= (pccRegulation.provisionalTerminusS ?? Infinity)
                                ? `${pccRegulation.provisionalTerminusName} (TP)`
                                : selectedStationSiel?.dir1Label ??
                                  stations[stations.length - 1]?.name ??
                                  'Voie 1'}{' '}
                            : <strong className="text-white">{st.platformPassengers} voy.</strong>
                          </span>
                          <span className="text-teal-200">
                            V2 →{' '}
                            {pccRegulation.interruptionZoneMaxS != null &&
                            st.s > pccRegulation.interruptionZoneMaxS &&
                            pccRegulation.interruptionDownstreamTpName
                              ? `${pccRegulation.interruptionDownstreamTpName} (TP)`
                              : selectedStationSiel?.dir2Label ??
                                stations[0]?.name ??
                                'Voie 2'}{' '}
                            : <strong className="text-white">{st.oppositePlatformPassengers ?? 0} voy.</strong>
                          </span>
                        </div>
                      </div>

                      {/* Interruption partielle de la section encadrée par les terminus provisoires */}
                      {onToggleStationSectionInterruption && (
                        <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 p-2.5">
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                            <span className="font-bold uppercase tracking-wide text-amber-200">
                              Coupure partielle de section
                            </span>
                            <span className="font-mono-tabular text-slate-300">
                              {selectedStationBounds?.upstreamName} ↔ {selectedStationBounds?.downstreamName}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onToggleStationSectionInterruption(st.id)}
                            className={`flex min-h-[38px] w-full items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                              isInCut
                                ? 'border-emerald-400 bg-emerald-950/70 text-emerald-100 hover:bg-emerald-900/75'
                                : 'border-red-500/65 bg-red-950/65 text-red-100 hover:bg-red-900/75'
                            }`}
                          >
                            <ShieldAlert className="h-4 w-4 shrink-0" />
                            <span>
                              {isInCut
                                ? `Réouvrir cette section (${selectedStationBounds?.upstreamName} ↔ ${selectedStationBounds?.downstreamName})`
                                : `Interrompre le trafic partiellement sur cette section (${selectedStationBounds?.upstreamName} ↔ ${selectedStationBounds?.downstreamName})`}
                            </span>
                          </button>
                          <p className="mt-1 text-[10px] leading-snug text-slate-400">
                            Ferme uniquement la section contenant {st.name} entre les terminus provisoires amont et aval et retourne les autres rames en diagonale.
                          </p>
                        </div>
                      )}

                      {/* Exploitation, fermeture & signalisation station */}
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#101822] p-2">
                          <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                            Desserte & Terminus Provisoire
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {onSetStationClosed && (
                              <button
                                type="button"
                                disabled={isMainTerminus}
                                onClick={() => onSetStationClosed(st.id)}
                                className={`flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap disabled:opacity-40 ${
                                  isClosed
                                    ? 'border-emerald-500/60 bg-emerald-950/60 text-emerald-100 hover:bg-emerald-900/70'
                                    : 'border-red-500/55 bg-red-950/55 text-red-100 hover:bg-red-900/70'
                                }`}
                              >
                                <Ban className="h-3.5 w-3.5 shrink-0" />
                                <span>{isClosed ? 'Réouvrir station' : 'Fermer aux arrêts'}</span>
                              </button>
                            )}
                            {!isMainTerminus && (
                              <button
                                type="button"
                                onClick={() =>
                                  onSetProvisionalTerminus(isProvisionalHere ? null : st.id)
                                }
                                className={`flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap ${
                                  isProvisionalHere
                                    ? 'border-emerald-500/60 bg-emerald-950/60 text-emerald-100'
                                    : 'border-amber-500/55 bg-amber-950/55 text-amber-100 hover:bg-amber-900/70'
                                }`}
                              >
                                <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
                                <span>{isProvisionalHere ? 'Lever TP ici' : 'TP ligne ici'}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#101822] p-2">
                          <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                            Régulation & Signalisation quai
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {onStationHoldAction && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onStationHoldAction(st.id, 'HOLD_60')}
                                  className="flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg border border-orange-500/55 bg-orange-950/55 px-2 py-1 text-xs font-semibold text-orange-100 transition hover:bg-orange-900/70 whitespace-nowrap"
                                >
                                  <PauseCircle className="h-3.5 w-3.5" />
                                  <span>Retenir +60s</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onStationHoldAction(st.id, 'RELEASE')}
                                  className="flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg border border-emerald-500/55 bg-emerald-950/55 px-2 py-1 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-900/70 whitespace-nowrap"
                                >
                                  <PlayCircle className="h-3.5 w-3.5" />
                                  <span>Libérer quai</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Signalisation + Affluence */}
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {onStationSignalControl && (
                          <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#101822] p-2">
                            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wide text-slate-400">
                              <span className="flex items-center gap-1">
                                <TrafficCone className="h-3 w-3 text-amber-300" />
                                Signaux entrée / sortie
                              </span>
                              <span className="text-slate-300">
                                {sigMode === 'FORCE_OPEN'
                                  ? 'Vert forcé'
                                  : sigMode === 'HOLD_RED'
                                    ? 'Rouge maintenu'
                                    : 'Auto'}
                              </span>
                            </div>
                            <div className="grid grid-cols-3 gap-1">
                              {(
                                [
                                  { id: 'AUTO', label: 'Auto' },
                                  { id: 'FORCE_OPEN', label: 'Vert forcé' },
                                  { id: 'HOLD_RED', label: 'Rouge' },
                                ] as const
                              ).map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => onStationSignalControl(st.id, opt.id)}
                                  className={`min-h-[32px] rounded border px-2 py-1 text-[11px] font-bold transition ${
                                    sigMode === opt.id
                                      ? opt.id === 'HOLD_RED'
                                        ? 'border-red-400 bg-red-500/25 text-red-100'
                                        : opt.id === 'FORCE_OPEN'
                                          ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100'
                                          : 'border-sky-400 bg-sky-500/25 text-sky-100'
                                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {onStationCrowdAction && (() => {
                          const dir1Name =
                            pccRegulation.interruptionZoneMinS != null &&
                            st.s < pccRegulation.interruptionZoneMinS &&
                            pccRegulation.interruptionUpstreamTpName
                              ? `${pccRegulation.interruptionUpstreamTpName} (TP)`
                              : pccRegulation.provisionalTerminusName &&
                                  st.s <= (pccRegulation.provisionalTerminusS ?? Infinity)
                                ? `${pccRegulation.provisionalTerminusName} (TP)`
                                : selectedStationSiel?.dir1Label ??
                                  stations[stations.length - 1]?.name ??
                                  'Voie 1';
                          const dir2Name =
                            pccRegulation.interruptionZoneMaxS != null &&
                            st.s > pccRegulation.interruptionZoneMaxS &&
                            pccRegulation.interruptionDownstreamTpName
                              ? `${pccRegulation.interruptionDownstreamTpName} (TP)`
                              : selectedStationSiel?.dir2Label ??
                                stations[0]?.name ??
                                'Voie 2';
                          const oppPax = st.oppositePlatformPassengers ?? 0;
                          return (
                            <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#101822] p-2">
                              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wide text-slate-400">
                                <span className="flex items-center gap-1">
                                  <Users className="h-3 w-3 text-sky-300" />
                                  Gestion affluence quais
                                </span>
                                <span className="font-mono-tabular text-slate-200">
                                  {st.platformPassengers + oppPax} voy. total
                                </span>
                              </div>
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-1.5 rounded border border-slate-800/90 bg-slate-950/60 px-2 py-1 text-[10px]">
                                  <span className="truncate font-semibold text-sky-200" title={`Voie 1 · ${dir1Name}`}>
                                    V1 → {dir1Name}
                                  </span>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <span className="min-w-[42px] text-right font-mono-tabular font-bold text-white">
                                      {st.platformPassengers} voy.
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => onStationCrowdAction(st.id, 'SURGE', 'DIR1')}
                                      className="rounded border border-amber-500/50 bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 transition hover:bg-amber-900/70"
                                    >
                                      +65
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onStationCrowdAction(st.id, 'EVACUATE', 'DIR1')}
                                      className="rounded border border-emerald-500/45 bg-emerald-950/55 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200 transition hover:bg-emerald-900/70"
                                    >
                                      0
                                    </button>
                                  </div>
                                </div>
                                <div className="flex items-center justify-between gap-1.5 rounded border border-slate-800/90 bg-slate-950/60 px-2 py-1 text-[10px]">
                                  <span className="truncate font-semibold text-teal-200" title={`Voie 2 · ${dir2Name}`}>
                                    V2 → {dir2Name}
                                  </span>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <span className="min-w-[42px] text-right font-mono-tabular font-bold text-white">
                                      {oppPax} voy.
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => onStationCrowdAction(st.id, 'SURGE', 'DIR2')}
                                      className="rounded border border-amber-500/50 bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 transition hover:bg-amber-900/70"
                                    >
                                      +65
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onStationCrowdAction(st.id, 'EVACUATE', 'DIR2')}
                                      className="rounded border border-emerald-500/45 bg-emerald-950/55 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200 transition hover:bg-emerald-900/70"
                                    >
                                      0
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      {/* Annonces sonores quai & Incidents locaux station */}
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {onStationAnnouncement && (
                          <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#101822] p-2">
                            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                              <Megaphone className="h-3 w-3 text-cyan-300" />
                              Annonces voyageurs quai
                            </div>
                            <div className="grid grid-cols-2 gap-1">
                              {(
                                [
                                  { id: 'PERTURBATION', label: 'Perturbation' },
                                  { id: 'RETARD', label: 'Retard' },
                                  { id: 'EVACUATION', label: 'Évacuation' },
                                  { id: 'NORMAL', label: 'Retour normal' },
                                ] as const
                              ).map((btn) => (
                                <button
                                  key={btn.id}
                                  type="button"
                                  onClick={() => onStationAnnouncement(st.id, btn.id)}
                                  className="min-h-[30px] rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-400/60 hover:bg-slate-800"
                                >
                                  {btn.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {onStationIncidentAction && (
                          <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#101822] p-2">
                            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wide text-slate-400">
                              <span className="flex items-center gap-1">
                                <AlertTriangle className="h-3 w-3 text-amber-300" />
                                Incidents en station
                              </span>
                              {activeStationIncident && (
                                <span className="text-[10px] font-semibold text-amber-300">
                                  Actif
                                </span>
                              )}
                            </div>
                            <div className="grid grid-cols-2 gap-1">
                              <button
                                type="button"
                                onClick={() => onStationIncidentAction(st.id, 'BAGAGE_OUBLIE')}
                                className="min-h-[30px] rounded border border-red-500/50 bg-red-950/50 px-2 py-1 text-[11px] font-semibold text-red-100 transition hover:bg-red-900/65"
                              >
                                Bagage oublié
                              </button>
                              <button
                                type="button"
                                onClick={() => onStationIncidentAction(st.id, 'MALAISE_VOYAGEUR')}
                                className="min-h-[30px] rounded border border-amber-500/50 bg-amber-950/50 px-2 py-1 text-[11px] font-semibold text-amber-100 transition hover:bg-amber-900/65"
                              >
                                Malaise voy.
                              </button>
                              <button
                                type="button"
                                onClick={() => onStationIncidentAction(st.id, 'DEFAUT_SIGNAL')}
                                className="min-h-[30px] rounded border border-orange-500/50 bg-orange-950/50 px-2 py-1 text-[11px] font-semibold text-orange-100 transition hover:bg-orange-900/65"
                              >
                                Défaut signal
                              </button>
                              <button
                                type="button"
                                onClick={() => onStationIncidentAction(st.id, 'CLEAR')}
                                className="min-h-[30px] rounded border border-emerald-500/50 bg-emerald-950/50 px-2 py-1 text-[11px] font-semibold text-emerald-100 transition hover:bg-emerald-900/65"
                              >
                                Lever incident
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Aperçu temps réel de l'écran SIEL de cette station */}
                      {selectedStationSiel && (
                        <div className="rounded-lg border border-slate-800 bg-[#080E15] p-2.5">
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="font-bold uppercase tracking-wide text-sky-300">
                              Aperçu Écran Quai SIEL · {selectedStationSiel.stationName}
                            </span>
                            {selectedStationSiel.lineDisruptionMessage && (
                              <span className="rounded border border-red-500/50 bg-red-950/70 px-1.5 py-0.5 text-[10px] font-semibold text-red-200">
                                {selectedStationSiel.lineDisruptionMessage}
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {[
                              {
                                trackLabel: `Voie 1 · ${selectedStationSiel.dir1Label}`,
                                entries: selectedStationSiel.dir1Arrivals,
                                eos: selectedStationSiel.dir1EndOfService,
                              },
                              {
                                trackLabel: `Voie 2 · ${selectedStationSiel.dir2Label}`,
                                entries: selectedStationSiel.dir2Arrivals,
                                eos: selectedStationSiel.dir2EndOfService,
                              },
                            ].map((col) => (
                              <div
                                key={col.trackLabel}
                                className="rounded border border-slate-800/90 bg-[#0D1520] p-2 text-[11px]"
                              >
                                <div className="mb-1 font-bold text-slate-200">
                                  {col.trackLabel}
                                </div>
                                {selectedStationSiel.interruptedZone ? (
                                  <div className="font-semibold text-red-300">
                                    Trafic interrompu / Station fermée
                                  </div>
                                ) : col.eos ? (
                                  <div className="font-semibold text-amber-300">
                                    FIN DE SERVICE
                                  </div>
                                ) : col.entries.length === 0 ? (
                                  <div className="text-slate-400">Aucune circulation annoncée</div>
                                ) : (
                                  <div className="space-y-1 font-mono-tabular">
                                    {col.entries.slice(0, 2).map((arr, idx) => (
                                      <div
                                        key={`${col.trackLabel}-${idx}`}
                                        className="flex items-center justify-between gap-2 text-slate-300"
                                      >
                                        <span className="truncate">
                                          → {arr.destinationLabel}
                                          {arr.isLastTram ? ' (Dernier)' : ''}
                                        </span>
                                        <span className="shrink-0 font-bold text-amber-300">
                                          {arr.atPlatform
                                            ? 'À QUAI'
                                            : arr.approaching
                                              ? 'APPROCHE'
                                              : arr.delayed
                                                ? 'RETARDÉ'
                                                : `${arr.etaMinutes} min`}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </section>

              {/* Liste des rames & Avance / Retard exact */}
              <section className="rounded-xl border border-slate-800 bg-[#111924] p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-xs font-bold uppercase tracking-wide text-slate-200">
                    Suivi horaire des rames ({filteredFleet.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-1 text-[11px]">
                    {(
                      [
                        { id: 'ALL', label: `Toutes (${fleetEntries.length})` },
                        { id: 'T1', label: `Voie 1 (${t1Count})` },
                        { id: 'T2', label: `Voie 2 (${t2Count})` },
                        { id: 'ALERT', label: 'Retard / Retenue' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setTrackFilter(tab.id)}
                        className={`rounded border px-2 py-1 font-semibold transition whitespace-nowrap ${
                          trackFilter === tab.id
                            ? 'border-sky-400 bg-sky-500/20 text-sky-100'
                            : 'border-slate-700 bg-slate-800/70 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* En-tête colonnes */}
                <div className="mb-1 hidden grid-cols-12 gap-2 px-2.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500 sm:grid">
                  <div className="col-span-4">Rame & Voie</div>
                  <div className="col-span-3">Station / Position</div>
                  <div className="col-span-2">Allure & État</div>
                  <div className="col-span-3 text-right">Ponctualité SAEIV</div>
                </div>

                <div className="saeiv-scroll max-h-[240px] space-y-1 overflow-y-auto pr-1">
                  {filteredFleet.length === 0 ? (
                    <div className="rounded-lg border border-slate-800 bg-[#0B1117] px-3 py-4 text-center text-xs text-slate-400">
                      Aucune rame ne correspond à ce filtre.
                    </div>
                  ) : (
                    filteredFleet.map((entry) => {
                      const isSel =
                        selectionMode === 'TRAM' && selectedTram?.id === entry.id;
                      const delayInfo = formatDelayLabel(entry.delaySec);
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => selectTram(entry.id)}
                          className={`grid w-full grid-cols-12 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                            isSel
                              ? 'border-sky-400 bg-[#0066CC]/20 text-white'
                              : 'border-slate-800/90 bg-[#0B1117]/80 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <div className="col-span-5 flex min-w-0 items-center gap-1.5 sm:col-span-4">
                            <span
                              className={`shrink-0 rounded border px-1 py-0.5 font-mono-tabular text-[10px] font-bold ${
                                entry.isPlayer
                                  ? 'border-cyan-400/60 bg-cyan-950/75 text-cyan-200'
                                  : entry.track === 1
                                    ? 'border-sky-500/50 bg-sky-950/60 text-sky-200'
                                    : 'border-indigo-500/50 bg-indigo-950/60 text-indigo-200'
                              }`}
                            >
                              {entry.isPlayer ? 'VOUS' : `V${entry.track}`}
                            </span>
                            <span className="truncate font-semibold">{entry.label}</span>
                            {entry.shortTurnStationName && (
                              <span className="shrink-0 rounded border border-cyan-400/50 bg-cyan-950/70 px-1 text-[9px] font-bold text-cyan-200">
                                TP
                              </span>
                            )}
                            {entry.paceMode === 'SLOW' && (
                              <span className="shrink-0 rounded border border-amber-400/50 bg-amber-950/70 px-1 text-[9px] font-bold text-amber-200">
                                30
                              </span>
                            )}
                            {entry.paceMode === 'CATCHUP' && (
                              <span className="shrink-0 rounded border border-sky-400/50 bg-sky-950/70 px-1 text-[9px] font-bold text-sky-200">
                                +
                              </span>
                            )}
                            {entry.skipNextStop && (
                              <span className="shrink-0 rounded border border-amber-400/50 bg-amber-950/70 px-1 text-[9px] font-bold text-amber-200">
                                SAUT
                              </span>
                            )}
                            {entry.retiringToOrlyDepot && (
                              <span className="shrink-0 rounded border border-sky-400/50 bg-sky-950/70 px-1 text-[9px] font-bold text-sky-200">
                                DÉPÔT
                              </span>
                            )}
                            {entry.inInterruptedZone && (
                              <span className="shrink-0 rounded border border-slate-500 bg-slate-950 px-1 text-[9px] font-bold text-slate-300">
                                SANS VOY.
                              </span>
                            )}
                          </div>
                          <div className="hidden truncate text-[11px] text-slate-400 sm:col-span-3 sm:block">
                            {entry.nearestStation}
                          </div>
                          <div className="col-span-3 font-mono-tabular text-[11px] text-slate-300 sm:col-span-2">
                            {entry.speedKmh} km/h · {entry.statusLabel}
                          </div>
                          <div className="col-span-4 text-right font-mono-tabular text-[11px] font-bold sm:col-span-3">
                            <span
                              className={`inline-block rounded border px-1.5 py-0.5 ${
                                delayInfo.tone === 'CRITICAL'
                                  ? 'border-red-500/50 bg-red-950/70 text-red-200'
                                  : delayInfo.tone === 'LATE'
                                    ? 'border-amber-500/50 bg-amber-950/60 text-amber-200'
                                    : delayInfo.tone === 'EARLY'
                                      ? 'border-emerald-500/50 bg-emerald-950/60 text-emerald-200'
                                      : 'border-slate-700 bg-slate-800 text-slate-300'
                              }`}
                            >
                              {delayInfo.text}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </section>
            </div>

            {/* Colonne droite (5 cols) : Décisions IA en temps réel */}
            <div className="space-y-3 lg:col-span-5">
              {/* Journal des décisions IA Régulation */}
              <section className="rounded-xl border border-slate-800 bg-[#111924] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-sky-400" />
                    <h3 className="font-display text-xs font-bold uppercase tracking-wide text-slate-200">
                      Décisions IA Régulation en direct
                    </h3>
                  </div>
                  <span className="font-mono-tabular text-[11px] text-slate-400">
                    {pccDecisionLog.length} événement(s)
                  </span>
                </div>

                <div className="saeiv-scroll max-h-[290px] space-y-1.5 overflow-y-auto pr-1">
                  {pccDecisionLog.length === 0 ? (
                    <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-3 text-xs text-slate-400">
                      Supervision IA active : aucune mesure corrective nécessaire pour le moment (intervalles réguliers). Utilisez les commandes à gauche ou ajustez la fréquence cible ci-dessus.
                    </div>
                  ) : (
                    pccDecisionLog.map((entry) => {
                      const meta = CATEGORY_META[entry.category];
                      return (
                        <div
                          key={entry.id}
                          className="rounded-lg border border-slate-800 bg-[#0B1117] p-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold ${meta.badgeClass}`}
                              >
                                {meta.label}
                              </span>
                              <span className="font-semibold text-slate-100">
                                {entry.title}
                              </span>
                            </div>
                            <span className="font-mono-tabular text-[10px] text-slate-400">
                              {entry.clockLabel}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-slate-400">
                            {entry.detail}
                          </p>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
