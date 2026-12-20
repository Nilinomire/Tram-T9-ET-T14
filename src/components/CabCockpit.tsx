import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  CloudRain,
  Compass,
  DoorClosed,
  DoorOpen,
  Flag,
  Lightbulb,
  Lock,
  LogOut,
  Megaphone,
  Pause,
  Power,
  PowerOff,
  Radio,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Unlock,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import { CabViewRenderer } from '../renderers/CabViewRenderer';
import { audioEngine } from '../sim/audioEngine';
import {
  FPS_EVENT_NAME,
  getSavedTargetFps,
  TargetFpsOption,
} from '../sim/displaySettings';
import { formatM7DirectionLabel } from '../sim/m7LineData';
import { getSceneryLabelForTheme } from '../sim/lineRegistry';
import { formatServiceClock, getSceneryAt } from '../sim/t9LineData';
import { TramSimulationEngine } from '../sim/tramEngine';
import {
  ActiveWeather,
  Direction,
  LineId,
  M7BranchMode,
  M7DepotId,
  PlayerRole,
  RealismLevel,
  SimulationSnapshot,
  WeatherMode,
} from '../sim/types';
import { DoorSynopticPanel } from './DoorSynopticPanel';
import { ManipulatorControl } from './ManipulatorControl';
import { MissionSummaryModal } from './MissionSummaryModal';
import { PccControlModal } from './PccControlModal';
import { SAEIVPanel } from './SAEIVPanel';
import { SandboxModal } from './SandboxModal';
import { SpeedometerDial } from './SpeedometerDial';
import { WalkingControls } from './WalkingControls';
import { triggerHaptic } from '../sim/hapticUtility';

interface CabCockpitProps {
  initialLineId?: LineId;
  initialDirection: Direction;
  initialWeather: WeatherMode;
  startStationIdx: number;
  initialStartMinuteOfDay: number;
  realismLevel: RealismLevel;
  initialRole?: PlayerRole;
  fastClockEnabled?: boolean;
  initialM7BranchMode?: M7BranchMode;
  initialM7StartDepot?: M7DepotId | null;
  onExitToBriefing: () => void;
}

const WEATHER_LABELS: Record<ActiveWeather, string> = {
  DRY: 'Sec',
  LIGHT_RAIN: 'Pluie fine',
  STORM: 'Orage',
  FOG: 'Brouillard',
  ICE: 'Verglas',
};

const WEATHER_CYCLE: WeatherMode[] = ['DRY', 'LIGHT_RAIN', 'STORM', 'FOG', 'ICE', 'DYNAMIC'];

export const CabCockpit: React.FC<CabCockpitProps> = ({
  initialLineId = 'T9',
  initialDirection,
  initialWeather,
  startStationIdx,
  initialStartMinuteOfDay,
  realismLevel,
  initialRole = 'DRIVER',
  fastClockEnabled = false,
  initialM7BranchMode = 'AUTO',
  initialM7StartDepot = null,
  onExitToBriefing,
}) => {
  const engineRef = useRef<TramSimulationEngine | null>(null);
  if (!engineRef.current) {
    const eng = new TramSimulationEngine();
    eng.startRun(
      initialDirection,
      initialWeather,
      startStationIdx,
      initialStartMinuteOfDay,
      realismLevel,
      {
        sandboxEnabled: true,
        initialRole,
        lineId: initialLineId,
        fastClockEnabled,
        m7BranchMode: initialM7BranchMode,
        m7StartDepot: initialM7StartDepot,
      }
    );
    engineRef.current = eng;
  }

  const cabCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sideCamCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cabRendererRef = useRef(new CabViewRenderer());
  const lookPointerRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const lookDeltaRef = useRef<{ dx: number; dy: number; walking: boolean }>({
    dx: 0,
    dy: 0,
    walking: false,
  });
  const lookRafRef = useRef<number | null>(null);
  const walkKeysRef = useRef<{ fwd: number; bwd: number; left: number; right: number }>({
    fwd: 0,
    bwd: 0,
    left: 0,
    right: 0,
  });

  const [snapshot, setSnapshot] = useState<SimulationSnapshot>(() =>
    engineRef.current!.getSnapshot()
  );
  const [muted, setMuted] = useState(false);
  const [portraitDismissed, setPortraitDismissed] = useState(false);
  const [sideCamCollapsed, setSideCamCollapsed] = useState(false);
  const [mirrorSideOverride, setMirrorSideOverride] = useState<'AUTO' | 'LEFT' | 'RIGHT'>('AUTO');
  const mirrorSideOverrideRef = useRef<'AUTO' | 'LEFT' | 'RIGHT'>('AUTO');
  mirrorSideOverrideRef.current = mirrorSideOverride;
  const [showSandboxModal, setShowSandboxModal] = useState(false);
  const [showPccModal, setShowPccModal] = useState(false);
  const [showEpeModal, setShowEpeModal] = useState(false);
  const [saeivFocusSeq, setSaeivFocusSeq] = useState(0);
  const targetFpsRef = useRef<TargetFpsOption>(getSavedTargetFps());
  const prevEmergencyRef = useRef(snapshot.tram.isEmergencyBrake);
  useEffect(() => {
    const isEmerg = snapshot.tram.isEmergencyBrake;
    if (isEmerg && !prevEmergencyRef.current) {
      triggerHaptic('EMERGENCY');
    }
    prevEmergencyRef.current = isEmerg;
  }, [snapshot.tram.isEmergencyBrake]);

  // Main simulation & FPS-capped cab canvas render loop
  useEffect(() => {
    const engine = engineRef.current!;
    let rafId = 0;
    let lastTime = performance.now();
    let uiSyncAccum = 0;
    let lastMirrorRenderMs = 0;

    const handleFpsChanged = () => {
      targetFpsRef.current = getSavedTargetFps();
    };
    window.addEventListener(FPS_EVENT_NAME, handleFpsChanged);

    type CachedCanvas = {
      el: HTMLCanvasElement | null;
      ctx: CanvasRenderingContext2D | null;
      cssW: number;
      cssH: number;
      measuredW: number;
      measuredH: number;
      dpr: number;
    };
    const cabCache: CachedCanvas = { el: null, ctx: null, cssW: 0, cssH: 0, measuredW: 0, measuredH: 0, dpr: 1 };
    const sideCache: CachedCanvas = { el: null, ctx: null, cssW: 0, cssH: 0, measuredW: 0, measuredH: 0, dpr: 1 };

    let cachedCompactOrTouch =
      window.innerWidth <= 1100 ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
    const updateViewportMetrics = () => {
      cachedCompactOrTouch =
        window.innerWidth <= 1100 ||
        (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
      if (cabCanvasRef.current) {
        cabCache.measuredW = cabCanvasRef.current.clientWidth;
        cabCache.measuredH = cabCanvasRef.current.clientHeight;
      }
      if (sideCamCanvasRef.current) {
        sideCache.measuredW = sideCamCanvasRef.current.clientWidth;
        sideCache.measuredH = sideCamCanvasRef.current.clientHeight;
      }
    };
    window.addEventListener('resize', updateViewportMetrics);
    let resizeObs: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver((entries) => {
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const cr = entry.contentRect;
          if (entry.target === cabCanvasRef.current) {
            cabCache.measuredW = Math.round(cr.width);
            cabCache.measuredH = Math.round(cr.height);
          } else if (entry.target === sideCamCanvasRef.current) {
            sideCache.measuredW = Math.round(cr.width);
            sideCache.measuredH = Math.round(cr.height);
          }
        }
      });
      if (cabCanvasRef.current) resizeObs.observe(cabCanvasRef.current);
      if (sideCamCanvasRef.current) resizeObs.observe(sideCamCanvasRef.current);
    }

    const ensureCanvasSurface = (
      canvas: HTMLCanvasElement | null,
      cache: CachedCanvas,
      dprCapMobile: number,
      dprCapDesktop: number,
      opaque: boolean
    ) => {
      if (!canvas) {
        cache.el = null;
        cache.ctx = null;
        return null;
      }
      if (cache.el !== canvas || !cache.ctx) {
        cache.el = canvas;
        cache.ctx = canvas.getContext('2d', opaque ? { alpha: false } : undefined);
        cache.measuredW = canvas.clientWidth;
        cache.measuredH = canvas.clientHeight;
        if (resizeObs) resizeObs.observe(canvas);
      }
      const cssW = cache.measuredW > 0 ? cache.measuredW : canvas.clientWidth;
      const cssH = cache.measuredH > 0 ? cache.measuredH : canvas.clientHeight;
      if (cssW <= 0 || cssH <= 0) return null;
      cache.measuredW = cssW;
      cache.measuredH = cssH;
      const rawDpr = window.devicePixelRatio || 1;
      const dpr = Math.min(rawDpr, cachedCompactOrTouch ? dprCapMobile : dprCapDesktop);
      if (cache.cssW !== cssW || cache.cssH !== cssH || cache.dpr !== dpr) {
        cache.cssW = cssW;
        cache.cssH = cssH;
        cache.dpr = dpr;
        const targetW = Math.max(1, Math.floor(cssW * dpr));
        const targetH = Math.max(1, Math.floor(cssH * dpr));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
      }
      if (cache.ctx) {
        cache.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      return { ctx: cache.ctx, width: cssW, height: cssH };
    };

    const tick = (now: number) => {
      if (document.hidden) {
        lastTime = now;
        rafId = requestAnimationFrame(tick);
        return;
      }

      const targetFps = targetFpsRef.current;
      const minFrameMs = 1000 / targetFps;
      const elapsedMs = now - lastTime;
      if (elapsedMs < minFrameMs * 0.92) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, elapsedMs / 1000));
      lastTime = now;

      const isFastScale = engine.sandbox.timeScale >= 12;
      try {
        if (!isFastScale && dt > 0.025) {
          engine.update(dt * 0.5);
          engine.update(dt * 0.5);
        } else {
          engine.update(dt);
        }
      } catch {
        // Garde la boucle d'animation active même en cas d'erreur transitoire
      }

      const cabSurface = ensureCanvasSurface(cabCanvasRef.current, cabCache, 1.25, 1.6, true);
      if (cabSurface?.ctx) {
        try {
          cabRendererRef.current.render(
            cabSurface.ctx,
            cabSurface.width,
            cabSurface.height,
            engine,
            now
          );
        } catch {
          // Évite le gel / écran noir si un rendu rencontre un cas limite
        }
      }

      const mirrorIntervalMs = isFastScale
        ? 500
        : Math.abs(engine.tram.speedKmh) > 8 && engine.tram.doorState === 'CLOSED'
          ? 180
          : 110;
      const renderMirrorThisFrame = now - lastMirrorRenderMs >= mirrorIntervalMs;
      if (sideCamCanvasRef.current && renderMirrorThisFrame) {
        lastMirrorRenderMs = now;
        const sideCamSurface = ensureCanvasSurface(sideCamCanvasRef.current, sideCache, 1.0, 1.0, true);
        if (sideCamSurface?.ctx) {
          const activeTerm = engine.getActiveTerminusStation();
          const atSt = engine.stations.find((st) => {
            const isTerm = st.id === activeTerm.id;
            const targetS = isTerm && engine.tram.activeCab === 'B' ? st.s - engine.getTramLengthM() : st.s;
            return Math.abs(engine.tram.s - targetS) <= 14;
          });
          const nextSt = engine.stations[engine.nextStationIndex];
          const autoSide: 'LEFT' | 'RIGHT' =
            engine.tram.openSide === 'LEFT' || engine.tram.openSide === 'RIGHT'
              ? engine.tram.openSide
              : engine.isSingleTrack
                ? (engine.tram.activeCab === 'A' ? 'RIGHT' : 'LEFT')
                : (atSt
                  ? atSt.id === activeTerm.id && engine.tram.onDepartureTrack
                    ? engine.tram.activeCab === 'A'
                      ? 'LEFT'
                      : 'RIGHT'
                    : engine.tram.activeCab === 'A'
                      ? atSt.platformSide
                      : 'RIGHT'
                  : engine.tram.activeCab === 'A'
                    ? (nextSt?.platformSide ?? 'RIGHT')
                    : 'RIGHT');
          const override = mirrorSideOverrideRef.current;
          const side: 'LEFT' | 'RIGHT' = override === 'AUTO' ? autoSide : override;
          try {
            cabRendererRef.current.renderSideDoorCamera(
              sideCamSurface.ctx,
              sideCamSurface.width,
              sideCamSurface.height,
              engine,
              now,
              side
            );
          } catch {
            // Garde la boucle active
          }
        }
      }

      uiSyncAccum += dt;
      if (uiSyncAccum >= (isFastScale ? 0.1 : 0.25)) {
        uiSyncAccum = 0;
        setSnapshot(engine.getSnapshot());
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener(FPS_EVENT_NAME, handleFpsChanged);
      window.removeEventListener('resize', updateViewportMetrics);
      resizeObs?.disconnect();
      if (lookRafRef.current !== null) {
        cancelAnimationFrame(lookRafRef.current);
        lookRafRef.current = null;
      }
      audioEngine.updateContinuous(0, 0, 0, 0, false, true, false, 0, false, 0);
    };
  }, []);

  // Keyboard bindings for PC playability (Driving + Walking)
  useEffect(() => {
    const syncWalkKeys = (engine: TramSimulationEngine) => {
      const k = walkKeysRef.current;
      engine.setWalkInput(k.fwd - k.bwd, k.right - k.left);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const engine = engineRef.current;
      if (!engine) return;

      if (engine.tram.controlMode === 'WALKING') {
        switch (e.code) {
          case 'ArrowUp':
          case 'KeyW':
          case 'KeyZ':
            e.preventDefault();
            walkKeysRef.current.fwd = 1;
            syncWalkKeys(engine);
            return;
          case 'ArrowDown':
          case 'KeyS':
            e.preventDefault();
            walkKeysRef.current.bwd = 1;
            syncWalkKeys(engine);
            return;
          case 'ArrowLeft':
          case 'KeyA':
          case 'KeyQ':
            e.preventDefault();
            walkKeysRef.current.left = 1;
            syncWalkKeys(engine);
            return;
          case 'ArrowRight':
          case 'KeyD':
            e.preventDefault();
            walkKeysRef.current.right = 1;
            syncWalkKeys(engine);
            return;
          case 'KeyE':
          case 'Enter':
          case 'Space':
            e.preventDefault();
            if (!e.repeat) {
              engine.interactWalk();
              setSnapshot(engine.getSnapshot());
            }
            return;
          case 'KeyL':
            if (!e.repeat) {
              engine.sitBackInCab();
              setSnapshot(engine.getSnapshot());
            }
            return;
        }
      }

      if (e.repeat && (e.code === 'Space' || e.code === 'KeyD' || e.code === 'KeyG')) return;

      switch (e.code) {
        case 'ArrowUp':
        case 'KeyZ': {
          e.preventDefault();
          audioEngine.init();
          const nextCmd = engine.tram.throttleCommand + 0.08;
          engine.setThrottleCommand(Math.abs(nextCmd) < 0.03 ? 0 : nextCmd);
          setSnapshot(engine.getSnapshot());
          break;
        }
        case 'ArrowDown':
        case 'KeyS': {
          e.preventDefault();
          audioEngine.init();
          const nextCmd = engine.tram.throttleCommand - 0.08;
          engine.setThrottleCommand(Math.abs(nextCmd) < 0.03 ? 0 : nextCmd);
          setSnapshot(engine.getSnapshot());
          break;
        }
        case 'Space':
          e.preventDefault();
          audioEngine.init();
          if (engine.tram.isEmergencyBrake && engine.tram.speedKmh < 1) {
            engine.releaseEmergencyBrake();
          } else {
            engine.triggerEmergencyBrake('Freinage d’urgence clavier');
          }
          setSnapshot(engine.getSnapshot());
          break;
        case 'KeyD':
          audioEngine.init();
          triggerHaptic('CONTROL');
          engine.toggleDoors();
          setSnapshot(engine.getSnapshot());
          break;
        case 'KeyG':
          triggerHaptic('HORN');
          engine.ringGong();
          break;
        case 'KeyH':
          triggerHaptic('HORN');
          engine.soundHorn();
          break;
        case 'KeyX':
          triggerHaptic('CONTROL');
          engine.toggleSanding();
          setSnapshot(engine.getSnapshot());
          break;
        case 'KeyW':
          triggerHaptic('CONTROL');
          engine.cycleWipers();
          setSnapshot(engine.getSnapshot());
          break;
        case 'KeyV':
          audioEngine.init();
          triggerHaptic('CONTROL');
          engine.acknowledgeVacma();
          setSnapshot(engine.getSnapshot());
          break;
        case 'KeyR':
          audioEngine.init();
          if (
            engine.activeRadioIncident ||
            engine.pccRegulation.holdUntilNotice ||
            engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
          ) {
            setSaeivFocusSeq((n) => n + 1);
          } else {
            engine.callPcc();
          }
          setSnapshot(engine.getSnapshot());
          break;
        case 'KeyL':
          if (!e.repeat) {
            audioEngine.init();
            engine.standUpFromSeat();
            setSnapshot(engine.getSnapshot());
          }
          break;
        case 'Escape':
        case 'KeyP':
          if (engine.status === 'RUNNING') engine.status = 'PAUSED';
          else if (engine.status === 'PAUSED') engine.status = 'RUNNING';
          setSnapshot(engine.getSnapshot());
          break;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const engine = engineRef.current;
      if (!engine) return;
      switch (e.code) {
        case 'ArrowUp':
        case 'KeyW':
        case 'KeyZ':
          walkKeysRef.current.fwd = 0;
          break;
        case 'ArrowDown':
        case 'KeyS':
          walkKeysRef.current.bwd = 0;
          break;
        case 'ArrowLeft':
        case 'KeyA':
        case 'KeyQ':
          walkKeysRef.current.left = 0;
          break;
        case 'ArrowRight':
        case 'KeyD':
          walkKeysRef.current.right = 0;
          break;
        default:
          return;
      }
      if (engine.tram.controlMode === 'WALKING') {
        syncWalkKeys(engine);
      }
    };

    const handlePreventContextMenu = (e: MouseEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('contextmenu', handlePreventContextMenu, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('contextmenu', handlePreventContextMenu, { capture: true });
    };
  }, []);

  const engine = engineRef.current!;
  const {
    tram,
    walk,
    interactAction,
    cabBDistanceM,
    canPowerOff,
    canPowerOn,
    canExitSeat,
    playerRole,
    sandbox,
    behindQueueCount,
    closestBehindDistanceM,
    nearbyStationSiel,
    weather,
    currentSpeedLimitKmh,
    upcomingSpeedLimit,
    stations,
    nextStationIndex,
    atPlatformStation,
    delaySeconds,
    startMinuteOfDay,
    headwayMinutes,
    telemetry,
    announcement,
    pccMessage,
    pccRegulation,
    activeRadioIncident,
    canCallPcc,
    lineDisruption,
    orlyDepotSignal,
    toast,
  } = snapshot;
  const isT14 = snapshot.lineId === 'T14';
  const isWalking = tram.controlMode === 'WALKING';
  const currentSeg = getSceneryAt(engine.segments, tram.s);
  const nextStation = stations[nextStationIndex];
  const isProvisionalActive =
    Boolean(snapshot.playerShortTurnStationId) ||
    (tram.activeCab === 'A' && Boolean(pccRegulation.provisionalTerminusId));
  const terminusStation =
    (snapshot.playerShortTurnStationId
      ? stations.find((s) => s.id === snapshot.playerShortTurnStationId)
      : undefined) ??
    (tram.activeCab === 'B'
      ? stations[0]
      : pccRegulation.provisionalTerminusId
        ? stations.find((s) => s.id === pccRegulation.provisionalTerminusId) ??
          stations[stations.length - 1]
        : stations[stations.length - 1]);
  const targetPlatS = atPlatformStation
    ? tram.activeCab === 'B'
      ? atPlatformStation.s - tram.lengthM
      : atPlatformStation.s
    : 0;
  const isDockedAtPlatform =
    !isWalking &&
    Boolean(atPlatformStation) &&
    (tram.doorState !== 'CLOSED' ||
      !tram.doorsLocked ||
      tram.authorizedSide !== null ||
      (Math.abs(tram.speedKmh) < 2.5 && Math.abs(tram.s - targetPlatS) <= 8.5));
  const showTerminusActionDock =
    !isWalking &&
    (canPowerOff ||
      canExitSeat ||
      canPowerOn ||
      Boolean(snapshot.playerLockedToOrlyDepot) ||
      tram.terminusPhase !== 'NONE');

  const [dockShowGlobalControls, setDockShowGlobalControls] = useState(false);

  useEffect(() => {
    if (isDockedAtPlatform) {
      setSideCamCollapsed(false);
    } else {
      setDockShowGlobalControls(false);
    }
  }, [isDockedAtPlatform]);
  const distToStationM = atPlatformStation
    ? 0
    : nextStation
      ? Math.max(
          0,
          Math.round(
            Math.abs((tram.activeCab === 'B' ? nextStation.s - tram.lengthM : nextStation.s) - tram.s)
          )
        )
      : 0;
  const expectedPlatformSide = atPlatformStation
    ? snapshot.isSingleTrack
      ? tram.activeCab === 'A'
        ? 'RIGHT'
        : 'LEFT'
      : terminusStation &&
          atPlatformStation.id === terminusStation.id &&
          tram.onDepartureTrack
        ? tram.activeCab === 'A'
          ? 'LEFT'
          : 'RIGHT'
        : tram.activeCab === 'A'
          ? atPlatformStation.platformSide
          : 'RIGHT'
    : null;
  // Signe demandé : -1 = 1 min de retard (rouge), 0 = dans les temps (blanc), +1 = 1 min d'avance (vert)
  const rawApproxMin = Math.round(-delaySeconds / 60);
  const approxScheduleMin = rawApproxMin === 0 ? 0 : rawApproxMin;
  const approxScheduleStr =
    approxScheduleMin > 0 ? `+${approxScheduleMin}` : String(approxScheduleMin);

  const handleToggleMute = () => {
    audioEngine.init();
    const next = !muted;
    audioEngine.setMuted(next);
    setMuted(next);
  };

  const handleCycleWeather = () => {
    const idx = WEATHER_CYCLE.indexOf(weather.mode);
    const nextMode = WEATHER_CYCLE[(idx + 1) % WEATHER_CYCLE.length];
    engine.setWeatherMode(nextMode);
    setSnapshot(engine.getSnapshot());
  };

  const handleRestart = () => {
    audioEngine.init();
    engine.startRun(
      initialDirection,
      initialWeather,
      startStationIdx,
      initialStartMinuteOfDay,
      realismLevel,
      { sandboxEnabled: true, initialRole, lineId: initialLineId, fastClockEnabled }
    );
    setSnapshot(engine.getSnapshot());
  };

  const handleCycleTimeScale = () => {
    const order: Array<1 | 2 | 4 | 6 | 8 | 12 | 16 | 20> = [1, 2, 4, 6, 8, 12, 16, 20];
    const idx = order.indexOf(sandbox.timeScale);
    const nextScale = order[(idx + 1) % order.length];
    engine.setSandboxTimeScale(nextScale);
    setSnapshot(engine.getSnapshot());
  };

  const serviceClockStr = formatServiceClock(
    startMinuteOfDay,
    telemetry.clockTimeSec,
    false
  );

  return (
    <div
      className="cockpit-touch flex h-dvh w-screen select-none flex-col overflow-hidden bg-[#0B1117] text-slate-100"
      onPointerDown={() => audioEngine.init()}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
    >
      {/* Compact Top Telemetry Bar (<= 44px) */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-[#0E1620] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="rounded px-2 py-0.5 font-display text-xs font-bold text-white shrink-0"
            style={{ backgroundColor: snapshot.lineColorHex ?? '#0066CC' }}
          >
            {snapshot.lineShortCode ?? 'T9'}
          </span>
          <div className="flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono-tabular text-xs font-bold text-white shrink-0">
            <span>LIM</span>
            <span className={tram.speedKmh > currentSpeedLimitKmh + 2 ? 'text-red-400' : 'text-sky-400'}>
              {currentSpeedLimitKmh}
            </span>
          </div>
          <span className="hidden truncate text-xs text-slate-300 lg:inline">
            {getSceneryLabelForTheme(currentSeg.scenery)}
          </span>
          {behindQueueCount > 0 && (
            <span className="hidden rounded border border-amber-400/50 bg-amber-950/75 px-2 py-0.5 font-mono-tabular text-[11px] font-bold text-amber-200 md:inline whitespace-nowrap shrink-0">
              File derrière : {behindQueueCount}
              {closestBehindDistanceM !== null ? ` (${closestBehindDistanceM} m)` : ''}
            </span>
          )}
        </div>

        {/* Live Clock + TimeScale + Weather */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCycleTimeScale}
            title={`Fréquence 1/${headwayMinutes} min · Cliquer pour changer la vitesse (×1 à ×20)`}
            className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 font-mono-tabular text-xs font-bold text-slate-100 transition hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Clock className="h-3.5 w-3.5 text-sky-400" />
            <span>{serviceClockStr}</span>
            {sandbox.fastClockEnabled && (
              <span className="rounded bg-amber-500/25 px-1 text-[10px] text-amber-200">
                H×6
              </span>
            )}
            <span className="rounded bg-[#0066CC]/35 px-1 text-[10px] text-sky-200">
              ×{sandbox.timeScale}
            </span>
          </button>

          <button
            type="button"
            onClick={handleCycleWeather}
            className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700 whitespace-nowrap shrink-0"
            title="Changer la météo"
          >
            <CloudRain className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden sm:inline">{WEATHER_LABELS[weather.active]}</span>
            <span className="font-mono-tabular text-sky-300">
              μ {weather.effectiveMu.toFixed(2)}
            </span>
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowPccModal(true)}
            title="Ouvrir le panneau IA Régulation (rôle, fréquence, carte en temps réel et boîte à outils PCC)"
            className={`flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
              showPccModal
                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                : 'border-cyan-500/45 bg-cyan-950/50 text-cyan-200 hover:bg-cyan-900/50'
            }`}
          >
            <Activity className="h-3.5 w-3.5 text-cyan-300" />
            <span className="hidden sm:inline">IA Régulation</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSandboxModal(true)}
            title="Ouvrir le panneau Bac à Sable (temps, météo, téléportation, trafic, incidents)"
            className={`flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
              showSandboxModal
                ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                : 'border-sky-500/45 bg-[#0066CC]/20 text-sky-200 hover:bg-[#0066CC]/35'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-sky-300" />
            <span className="hidden sm:inline">Bac à Sable</span>
          </button>

          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={muted ? 'Activer le son' : 'Couper le son'}
            className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
          >
            {muted ? <VolumeX className="h-4 w-4 text-red-400" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              const nextStatus = engine.status === 'PAUSED' ? 'RUNNING' : 'PAUSED';
              engine.status = nextStatus;
              setSnapshot(engine.getSnapshot());
            }}
            aria-label="Pause"
            className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
          >
            <Pause className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Viewport: Full-Width 2D/3D Cab Windshield or Walking Camera */}
      <div className="min-h-0 flex-1 p-2">
        <div
          className="relative h-full w-full overflow-hidden rounded-xl border border-slate-800 bg-black touch-none select-none"
          onDoubleClick={() => {
            if (!isWalking) {
              engine.resetCabLook();
            }
          }}
        >
          <canvas
            ref={cabCanvasRef}
            className={`block h-full w-full ${isWalking ? 'cursor-grab active:cursor-grabbing' : 'cursor-move'}`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              lookPointerRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
            }}
            onPointerMove={(e) => {
              if (!lookPointerRef.current || lookPointerRef.current.id !== e.pointerId) {
                return;
              }
              lookDeltaRef.current.dx += e.clientX - lookPointerRef.current.x;
              lookDeltaRef.current.dy += e.clientY - lookPointerRef.current.y;
              lookDeltaRef.current.walking = isWalking;
              lookPointerRef.current.x = e.clientX;
              lookPointerRef.current.y = e.clientY;
              if (lookRafRef.current !== null) return;
              lookRafRef.current = window.requestAnimationFrame(() => {
                lookRafRef.current = null;
                const { dx, dy, walking } = lookDeltaRef.current;
                lookDeltaRef.current.dx = 0;
                lookDeltaRef.current.dy = 0;
                if (dx === 0 && dy === 0) return;
                if (walking) {
                  engine.adjustWalkLook(dx * 0.0055, -dy * 0.0022);
                } else {
                  engine.adjustCabLook(dx * 0.004, -dy * 0.0025);
                }
              });
            }}
            onPointerUp={(e) => {
              if (lookPointerRef.current?.id === e.pointerId) {
                lookPointerRef.current = null;
                lookDeltaRef.current.dx = 0;
                lookDeltaRef.current.dy = 0;
              }
            }}
            onPointerCancel={() => {
              lookPointerRef.current = null;
              lookDeltaRef.current.dx = 0;
              lookDeltaRef.current.dy = 0;
            }}
          />

          {/* Pile supérieure gauche vue cabine : Ordre PCC + Recentrer vue */}
          {!isWalking && (
            <div className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[62%] flex-col items-start gap-1.5">

              {/* Ordre actif du PCC Régulation (STOP, Interruption, Terminus Provisoire ou Saut arrêt) */}
              {(pccRegulation.holdUntilNotice ||
                pccRegulation.mode === 'TRAFFIC_INTERRUPTED' ||
                pccRegulation.mode === 'PROVISIONAL_TERMINUS' ||
                Boolean(snapshot.playerShortTurnStationName) ||
                snapshot.playerSkipNextStop) && (
                <div
                  className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1 text-[11px] font-bold shadow-lg ${
                    pccRegulation.holdUntilNotice || pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
                      ? 'border-red-400/75 bg-red-950/90 text-red-100'
                      : 'border-amber-400/75 bg-amber-950/90 text-amber-100'
                  }`}
                >
                  <Radio className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {pccRegulation.holdUntilNotice
                      ? `PCC · STOP — Arrêtez-vous et attendez jusqu’à nouvel ordre (${Math.max(1, Math.ceil(pccRegulation.holdRemainingSec))} s)`
                      : pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
                        ? `PCC · TRAFIC INTERROMPU (~${Math.max(1, Math.ceil(pccRegulation.interruptionRemainingSec))} s) · ${pccRegulation.reason ?? ''}`
                        : snapshot.playerShortTurnStationName
                          ? `PCC · TP INDIVIDUEL RAME : ${snapshot.playerShortTurnStationName}`
                          : snapshot.playerSkipNextStop && snapshot.playerSkipTargetStationName
                            ? `PCC · SAUT ARRÊT : sans arrêt à ${snapshot.playerSkipTargetStationName}`
                            : `PCC · TERMINUS PROVISOIRE : ${pccRegulation.provisionalTerminusName ?? ''} (Aiguillage diagonal)`}
                  </span>
                </div>
              )}

              {/* Alerte perturbation automatique ou fin de perturbation sur la ligne T9 */}
              {lineDisruption?.active && (
                <div
                  className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1 text-[11px] font-bold shadow-lg ${
                    lineDisruption.isRecovery
                      ? 'border-emerald-400/75 bg-emerald-950/90 text-emerald-100'
                      : lineDisruption.severity === 'CRITICAL'
                        ? 'border-rose-400/75 bg-rose-950/90 text-rose-100'
                        : 'border-amber-400/75 bg-amber-950/90 text-amber-100'
                  }`}
                >
                  {lineDisruption.isRecovery ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  )}
                  <span className="truncate">{lineDisruption.message}</span>
                </div>
              )}

              {/* Signalisation aiguillage dépôt d'Orly au-delà du tiroir */}
              {orlyDepotSignal && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-1 font-mono-tabular text-[11px] font-bold shadow-lg ${
                    orlyDepotSignal.aspect === 'TO_DEPOT'
                      ? 'border-amber-400/75 bg-amber-950/90 text-amber-100'
                      : orlyDepotSignal.aspect === 'CLOSED'
                        ? 'border-red-400/75 bg-red-950/90 text-red-100'
                        : 'border-emerald-400/70 bg-emerald-950/88 text-emerald-100'
                  }`}
                >
                  <span>
                    {orlyDepotSignal.aspect === 'TO_DEPOT'
                      ? 'SIGNAL DÉPÔT ORLY : DÉVIATION DÉPÔT'
                      : orlyDepotSignal.aspect === 'CLOSED'
                        ? 'SIGNAL DÉPÔT ORLY : OCCUPÉ (ARRÊT)'
                        : 'SIGNAL DÉPÔT ORLY : VOIE TIROIR / LIGNE'}
                  </span>
                  <span className="opacity-85">· {orlyDepotSignal.distanceM} m</span>
                </div>
              )}

              {/* Bouton Recentrer la caméra cabine dès qu'on a regardé sur les côtés / haut / bas */}
              {(Math.abs(engine.cabLookYaw) > 0.04 || Math.abs(engine.cabLookPitch) > 0.04) && (
                <button
                  type="button"
                  onClick={() => engine.resetCabLook()}
                  className="pointer-events-auto flex items-center gap-1.5 rounded-lg border border-sky-400/50 bg-[#0E1622]/90 px-2.5 py-1 text-[11px] font-semibold text-sky-200 shadow-lg transition hover:bg-slate-800 active:scale-95"
                >
                  <Compass className="h-3.5 w-3.5 text-sky-400" />
                  <span>Recentrer vue</span>
                </button>
              )}
            </div>
          )}

          {/* Caméra quai automatique : active uniquement en station bien stationné, disparaît dès la sortie */}
          {isDockedAtPlatform &&
            (() => {
              const activeMirrorSide: 'LEFT' | 'RIGHT' =
                mirrorSideOverride === 'AUTO'
                  ? ((tram.openSide === 'LEFT' || tram.openSide === 'RIGHT'
                      ? tram.openSide
                      : null) ??
                      expectedPlatformSide ??
                      (snapshot.isSingleTrack
                        ? tram.activeCab === 'A'
                          ? 'RIGHT'
                          : 'LEFT'
                        : tram.activeCab === 'A'
                          ? (nextStation?.platformSide ?? 'RIGHT')
                          : 'RIGHT'))
                  : mirrorSideOverride;
              return !sideCamCollapsed ? (
                <div className="absolute bottom-2 right-2 top-2 z-20 flex w-[34%] min-w-[205px] max-w-[355px] flex-col overflow-hidden rounded-xl border border-sky-400/55 bg-[#091018]/95 shadow-2xl">
                  <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-slate-800 bg-[#0F1B29] px-2.5 py-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Camera className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span className="truncate font-display text-[11px] font-bold text-white">
                        CAMÉRA QUAI · {activeMirrorSide === 'LEFT' ? 'GAUCHE' : 'DROITE'}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setMirrorSideOverride((prev) =>
                            prev === 'AUTO' ? 'LEFT' : prev === 'LEFT' ? 'RIGHT' : 'AUTO'
                          )
                        }
                        title="Changer le côté de la caméra quai (Auto / Gauche / Droite)"
                        className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-sky-300 hover:bg-slate-700"
                      >
                        {mirrorSideOverride === 'AUTO' ? 'AUTO' : mirrorSideOverride === 'LEFT' ? 'G' : 'D'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSideCamCollapsed(true)}
                        title="Réduire la caméra quai"
                        className="flex h-6 w-6 items-center justify-center rounded border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="relative min-h-0 flex-1 bg-black">
                    <canvas ref={sideCamCanvasRef} className="block h-full w-full" />
                    <div className="pointer-events-none absolute left-2 top-2 rounded border border-emerald-500/40 bg-black/75 px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold text-emerald-300">
                      {atPlatformStation
                        ? `QUAI : ${atPlatformStation.platformPassengers} VOY. · À BORD : ${tram.passengerCount}`
                        : 'STATION'}
                    </div>
                    {(tram.doorForceCloseNeeded || tram.doorCloseSlowed || tram.doorManualFixNeeded) && (
                      <div className="pointer-events-none absolute bottom-2 left-2 rounded border border-amber-400/50 bg-amber-950/90 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                        {tram.doorManualFixNeeded
                          ? 'Porte bloquée : intervention manuelle conseillée ou forcer'
                          : tram.doorForceCloseNeeded
                            ? `Blocage porte : réouvrir ou forcer (${tram.blockedDoorSide === 'LEFT' ? 'G' : 'D'})`
                            : 'Affluence : fermeture ralentie'}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center justify-between gap-1 border-t border-slate-800 bg-[#0B131D] px-2 py-1 font-mono-tabular text-[9px]">
                    {Array.from(
                      { length: tram.doorLeftOpenings.length },
                      (_, i) => tram.doorLeftOpenings.length - 1 - i
                    ).map((idx) => {
                      const isLeftMirror = activeMirrorSide === 'LEFT';
                      const sideOpenings = isLeftMirror
                        ? tram.doorLeftOpenings
                        : tram.doorRightOpenings;
                      const sideStates = isLeftMirror
                        ? tram.doorLeftStates
                        : tram.doorRightStates;
                      const sideRequests = isLeftMirror
                        ? tram.doorLeftRequests
                        : tram.doorRightRequests;
                      const isolated = isLeftMirror
                        ? Boolean(tram.isolatedLeftDoors[idx])
                        : Boolean(tram.isolatedRightDoors[idx]);
                      const val = sideOpenings[idx] ?? 0;
                      const dState = sideStates?.[idx] ?? tram.doorState;
                      const requested = Boolean(sideRequests?.[idx]);
                      const blocked =
                        tram.blockedDoorIndex === idx &&
                        tram.blockedDoorSide === activeMirrorSide;
                      const sideAuth =
                        tram.authorizedSide === 'BOTH' ||
                        tram.authorizedSide === activeMirrorSide;
                      return (
                        <span
                          key={idx}
                          className={`rounded px-1.5 py-0.5 font-bold ${
                            isolated
                              ? 'bg-slate-700 text-slate-300 line-through'
                              : blocked
                                ? 'bg-red-500/30 text-red-300'
                                : dState === 'CLOSING' || dState === 'OPENING' || (val > 0.05 && val <= 0.85)
                                  ? 'bg-amber-500/25 text-amber-300'
                                  : dState === 'OPEN' || val > 0.85
                                    ? 'bg-emerald-500/25 text-emerald-300'
                                    : requested
                                      ? 'bg-sky-500/30 text-sky-200 ring-1 ring-sky-400/60'
                                      : !tram.doorsLocked && sideAuth
                                        ? 'bg-amber-950/60 text-amber-200'
                                        : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          P{tram.doorLeftOpenings.length - idx}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setSideCamCollapsed(false)}
                  className="absolute right-3 top-3 z-20 flex items-center gap-1.5 rounded-lg border border-sky-400/50 bg-[#0E1622]/90 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 shadow-lg hover:bg-slate-800"
                >
                  <Camera className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Caméra quai</span>
                </button>
              );
            })()}

          {/* Alert / Infraction Toast */}
          {toast && (
            <div
              className={`pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 rounded-lg border px-3.5 py-1.5 text-xs font-semibold shadow-lg ${
                isWalking && walk.insideTram ? 'top-[16%]' : 'top-3'
              } ${
                toast.severity === 'CRITICAL'
                  ? 'border-red-400 bg-red-950/90 text-red-200'
                  : toast.severity === 'WARNING'
                    ? 'border-amber-400 bg-amber-950/90 text-amber-200'
                    : 'border-sky-400 bg-slate-900/90 text-sky-200'
              }`}
            >
              {toast.message}
            </div>
          )}

          {/* Contrôles de manœuvre Terminus en cabine (Éteindre / Sortir du siège / Mettre en marche / Bilan) */}
          {showTerminusActionDock && (
            <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-wrap items-center justify-center gap-2">
              {canPowerOff && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('VALIDATION');
                    engine.powerOffTram();
                    setSnapshot(engine.getSnapshot());
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className="pointer-events-auto flex min-h-[44px] touch-none select-none items-center gap-2 rounded-xl border border-amber-400/70 bg-amber-950/92 px-4 py-2 text-xs font-bold text-amber-100 shadow-lg transition hover:bg-amber-900 active:scale-95"
                >
                  <PowerOff className="h-4 w-4 text-amber-300 pointer-events-none" />
                  <span>Éteindre le tram</span>
                </button>
              )}

              {canExitSeat && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('VALIDATION');
                    engine.standUpFromSeat();
                    setSnapshot(engine.getSnapshot());
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className={`pointer-events-auto flex min-h-[44px] touch-none select-none items-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold text-white shadow-lg transition active:scale-95 ${
                    tram.doorManualFixNeeded
                      ? 'border-orange-300 bg-orange-600 hover:bg-orange-500'
                      : 'border-sky-300 bg-[#0066CC] hover:bg-[#0077ED]'
                  }`}
                >
                  <LogOut className="h-4 w-4 pointer-events-none" />
                  <span>
                    {tram.doorManualFixNeeded
                      ? `Sortir fermer porte P${tram.doorLeftOpenings.length - (tram.blockedDoorIndex ?? 1)}`
                      : 'Se lever (L)'}
                  </span>
                </button>
              )}

              {canPowerOn && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('VALIDATION');
                    engine.powerOnTram();
                    setSnapshot(engine.getSnapshot());
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className="pointer-events-auto flex min-h-[44px] touch-none select-none items-center gap-2 rounded-xl border border-emerald-400 bg-emerald-700 px-4 py-2 text-xs font-bold text-white shadow-lg transition hover:bg-emerald-600 active:scale-95"
                >
                  <Power className="h-4 w-4 pointer-events-none" />
                  <span>Mettre en marche</span>
                </button>
              )}

              {snapshot.playerLockedToOrlyDepot && (
                <div className="pointer-events-none flex min-h-[38px] items-center gap-1.5 rounded-xl border border-amber-400/60 bg-amber-950/90 px-3 py-1.5 text-[11px] font-bold text-amber-200 shadow-lg">
                  <span>Fin de service · Dépôt d’Orly verrouillé (retournement désactivé)</span>
                </div>
              )}

              {(tram.terminusPhase !== 'NONE' || snapshot.playerLockedToOrlyDepot) && tram.speedKmh < 0.5 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('INTERFACE');
                    engine.finishMissionNow();
                    setSnapshot(engine.getSnapshot());
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className="pointer-events-auto flex min-h-[44px] touch-none select-none items-center gap-1.5 rounded-xl border border-slate-600 bg-[#0E1622]/90 px-3 py-2 text-xs font-semibold text-slate-200 shadow-lg transition hover:bg-slate-800 active:scale-95"
                >
                  <Flag className="h-3.5 w-3.5 text-emerald-400 pointer-events-none" />
                  <span>{tram.terminusPhase === 'TO_DEPOT' ? 'Terminer au dépôt · Bilan' : 'Terminer · Bilan'}</span>
                </button>
              )}
            </div>
          )}

          {/* Interface Marche / Mode libre / SIEL / Changement de cabine */}
          {isWalking && (
            <WalkingControls
              walk={walk}
              activeCab={tram.activeCab}
              cabBDistanceM={cabBDistanceM}
              doorManualTarget={snapshot.doorManualTarget}
              interactAction={interactAction}
              playerRole={playerRole}
              lineId={snapshot.lineId}
              nearbyStationSiel={nearbyStationSiel}
              behindQueueCount={behindQueueCount}
              closestBehindDistanceM={closestBehindDistanceM}
              stations={stations}
              m7Branch={snapshot.m7Branch}
              m7SecondaryBranchStations={snapshot.m7SecondaryBranchStations}
              onWalkInput={(fwd, strafe) => engine.setWalkInput(fwd, strafe)}
              onInteract={() => {
                engine.interactWalk();
                setSnapshot(engine.getSnapshot());
              }}
              onRecenterLook={() => engine.recenterWalkLookTowardTarget()}
              onToggleSit={() => {
                engine.toggleSitWalk();
                setSnapshot(engine.getSnapshot());
              }}
              onOpenSandbox={() => setShowSandboxModal(true)}
              onTeleportWalk={(idx) => {
                engine.teleportWalkToStation(idx);
                setSnapshot(engine.getSnapshot());
              }}
              onTeleportM7BranchStation={(branch, stationId) => {
                engine.teleportWalkToM7BranchStation(branch, stationId);
                setSnapshot(engine.getSnapshot());
              }}
              onReturnToDrive={() => {
                engine.sitBackInCab();
                setSnapshot(engine.getSnapshot());
              }}
            />
          )}

          {/* Live Radio PCC Dispatch Message */}
          {!isWalking &&
            pccMessage &&
            pccMessage.text.replace(/[:\s\-–—]/g, '').length > 6 && (
              <div className="pointer-events-none absolute inset-x-4 bottom-24 z-20 flex items-center gap-2 rounded-lg border border-amber-400/50 bg-[#101824]/92 px-3 py-1.5 text-xs text-amber-100 shadow-lg">
                <Radio className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="line-clamp-2 font-semibold leading-snug">
                  {pccMessage.text}
                </span>
              </div>
            )}

          {/* Live Automated Passenger Announcement Subtitle Bar */}
          {!isWalking && announcement && performance.now() - announcement.timestamp < 7500 && (
            <div className="pointer-events-none absolute inset-x-4 bottom-16 flex items-center gap-2 rounded-lg border border-blue-500/40 bg-[#0B1117]/88 px-3 py-1.5 text-xs text-slate-100 shadow-lg">
              <Megaphone className="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span className="truncate font-medium">{announcement.text}</span>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Ergonomic Driver Desk (masqué en mode marche extérieure/intérieure) */}
      {!isWalking && (
      <footer
        className={`shrink-0 border-t px-2.5 py-2 transition-opacity ${
          isT14
            ? 'border-[#00A88F]/45 bg-[#081320]'
            : 'border-slate-800 bg-[#0F1722]'
        } ${
          tram.powered ? 'opacity-100' : 'opacity-75'
        }`}
      >
        <div className="cockpit-footer-scroll flex items-stretch justify-between gap-2 overflow-x-auto">
          {/* Left Thumb Zone: Manipulator + FU */}
          <div className="shrink-0">
            <ManipulatorControl
              throttleCommand={tram.throttleCommand}
              isEmergencyBrake={tram.isEmergencyBrake}
              isDualis={isT14}
              onSetCommand={(cmd) => {
                engine.setThrottleCommand(cmd);
                setSnapshot(engine.getSnapshot());
              }}
              onEmergencyBrake={() => {
                engine.triggerEmergencyBrake('Freinage d’urgence conducteur');
                setSnapshot(engine.getSnapshot());
              }}
              onReleaseEmergency={() => {
                engine.releaseEmergencyBrake();
                setSnapshot(engine.getSnapshot());
              }}
            />
          </div>

          {/* Center Cluster: Compteur de vitesse en mouvement / État des portes à l'arrêt · Prochaine station/Destination/Ponctualité */}
          <div className="flex shrink-0 items-stretch gap-2">
            {Math.abs(tram.speedKmh) >= 0.8 ? (
              <SpeedometerDial
                speedKmh={tram.speedKmh}
                limitKmh={currentSpeedLimitKmh}
                tractionForceKn={tram.tractionForceKn}
                isSlipping={tram.isSlipping}
                isSliding={tram.isSliding}
                isEmergencyBrake={tram.isEmergencyBrake}
                sandingActive={tram.sandingActive}
                sandReservePct={tram.sandReservePct}
                brakeMode={tram.brakeMode}
                trackBrakesActive={tram.trackBrakesActive}
                regenEnergyKwh={tram.regenEnergyKwh}
                coasting={tram.coasting}
                isDualis={isT14}
              />
            ) : (
              <DoorSynopticPanel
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
                blockedDoorSide={tram.blockedDoorSide}
                isDualis={isT14}
              />
            )}

            {/* Afficheur compact : Prochaine station (+ distance m), Destination/TIV anticipé et Ponctualité (-1 / 0 / +1 min) */}
            <div
              className={`flex w-[162px] shrink-0 flex-col justify-between rounded-xl border px-2.5 py-2 ${
                isT14
                  ? 'border-[#00A88F]/35 bg-[#0A1724]'
                  : 'border-slate-800 bg-[#0D151E]'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-1 text-[10px] font-semibold text-slate-400">
                  <span>{atPlatformStation ? 'À QUAI' : 'PROCHAIN ARRÊT'}</span>
                  <span className="font-mono-tabular font-bold text-sky-300">
                    {atPlatformStation
                      ? `±${Math.abs(
                          tram.s -
                            (tram.activeCab === 'B'
                              ? atPlatformStation.s - tram.lengthM
                              : atPlatformStation.s)
                        ).toFixed(1)}m`
                      : distToStationM < 1000
                        ? `~${distToStationM} m`
                        : `~${(distToStationM / 1000).toFixed(1)} km`}
                  </span>
                </div>
                <div className="mt-0.5 truncate font-display text-[13px] font-bold leading-tight text-white">
                  {atPlatformStation
                    ? atPlatformStation.name
                    : nextStation
                      ? nextStation.name
                      : 'Terminus'}
                </div>
              </div>

              <div className="border-t border-slate-800/80 pt-1">
                {upcomingSpeedLimit && upcomingSpeedLimit.limitKmh < currentSpeedLimitKmh ? (
                  <div className="flex items-center justify-between font-mono-tabular text-[10px] font-bold text-amber-300">
                    <span>↘ TIV {upcomingSpeedLimit.limitKmh}</span>
                    <span>{upcomingSpeedLimit.distanceM} m</span>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-1 text-[9px] font-semibold uppercase tracking-wide text-slate-500">
                    <span>Destination</span>
                    {isProvisionalActive && (
                      <span className="rounded bg-amber-500/20 px-1 text-[8px] font-bold text-amber-300">
                        Term. Prov.
                      </span>
                    )}
                  </div>
                )}
                <div className={`truncate text-[11px] font-semibold ${isProvisionalActive ? 'text-amber-200' : 'text-slate-200'}`}>
                  {terminusStation
                    ? snapshot.lineId === 'M7'
                      ? formatM7DirectionLabel(terminusStation.name)
                      : terminusStation.name
                    : (snapshot.lineShortCode ?? 'T9')}
                </div>
              </div>

              <div
                className={`flex items-center justify-between rounded-lg border px-2 py-1 text-xs font-bold ${
                  approxScheduleMin < 0
                    ? 'border-red-500/45 bg-red-950/60 text-red-400'
                    : approxScheduleMin > 0
                      ? 'border-emerald-500/45 bg-emerald-950/60 text-emerald-400'
                      : 'border-slate-700 bg-slate-900 text-white'
                }`}
              >
                <span className="text-[10px] font-semibold">
                  {approxScheduleMin < 0
                    ? 'Retard'
                    : approxScheduleMin > 0
                      ? 'Avance'
                      : 'À l’heure'}
                </span>
                <span className="font-mono-tabular text-sm font-extrabold">
                  {approxScheduleStr}
                </span>
              </div>

              {/* Aide discrète au freinage & à l'arrêt en station (T9 / T14 / M7) */}
              {snapshot.brakingAssist && (
                <div className="mt-1 rounded-lg border border-slate-800/90 bg-[#090F17]/95 px-1.5 py-1">
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`truncate font-mono-tabular text-[9px] font-bold leading-tight ${
                        snapshot.brakingAssist.status === 'TOO_LATE' ||
                        snapshot.brakingAssist.status === 'OVERSHOT' ||
                        snapshot.brakingAssist.status === 'TOO_FAST'
                          ? 'text-rose-300'
                          : snapshot.brakingAssist.status === 'BRAKE_GENTLE'
                            ? 'text-amber-300'
                            : snapshot.brakingAssist.status === 'STOPPED_OK' ||
                                snapshot.brakingAssist.status === 'ON_PACE'
                              ? 'text-emerald-300'
                              : 'text-slate-300'
                      }`}
                    >
                      {snapshot.brakingAssist.active
                        ? snapshot.brakingAssist.label
                        : `Arrêt · ${snapshot.brakingAssist.distToStopM} m`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        engine.setBrakeAssistAutoEnabled(!snapshot.brakeAssistAutoEnabled);
                        setSnapshot(engine.getSnapshot());
                      }}
                      title="Freinage d'approche assisté automatique (optionnel)"
                      className={`shrink-0 rounded border px-1 py-0 text-[8px] font-extrabold uppercase tracking-tight transition ${
                        snapshot.brakeAssistAutoEnabled
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                          : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Auto
                    </button>
                  </div>
                  <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full transition-all duration-150 ${
                        snapshot.brakingAssist.status === 'TOO_LATE' ||
                        snapshot.brakingAssist.status === 'OVERSHOT'
                          ? 'bg-rose-500'
                          : snapshot.brakingAssist.status === 'TOO_FAST'
                            ? 'bg-orange-400'
                            : snapshot.brakingAssist.status === 'BRAKE_GENTLE'
                              ? 'bg-amber-400'
                              : snapshot.brakingAssist.active
                                ? 'bg-emerald-400'
                                : 'bg-sky-500/60'
                      }`}
                      style={{
                        width: `${Math.round(Math.max(4, Math.min(100, snapshot.brakingAssist.progress * 100)))}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Module Inclinomètre cabine : raideur / profil en long de la voie avec barre pivotante */}
            {(() => {
              const grade = snapshot.currentGradePerMille ?? 0;
              const absGrade = Math.abs(grade);
              const isRampe = grade >= 1.5;
              const isPente = grade <= -1.5;
              const isSteep = absGrade >= 20;
              const tiltDeg = Math.max(-24, Math.min(24, -grade * 0.72));
              const statusLabel = isRampe ? 'RAMPE' : isPente ? 'PENTE' : 'PALIER';
              const badgeStyle = isRampe
                ? isSteep
                  ? 'border-amber-500/40 bg-amber-500/20 text-amber-300'
                  : 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                : isPente
                  ? isSteep
                    ? 'border-rose-500/40 bg-rose-500/20 text-rose-300'
                    : 'border-sky-500/40 bg-sky-500/20 text-sky-300'
                  : 'border-slate-700/60 bg-slate-800/60 text-slate-400';

              const barColor = isRampe
                ? isSteep ? '#F59E0B' : '#10B981'
                : isPente
                  ? isSteep ? '#F43F5E' : '#38BDF8'
                  : '#94A3B8';

              return (
                <div
                  className={`flex w-[82px] shrink-0 flex-col justify-between rounded-xl border px-2 py-2 select-none ${
                    isT14
                      ? 'border-[#00A88F]/35 bg-[#0A1724]'
                      : 'border-slate-800 bg-[#0D151E]'
                  }`}
                  title="Inclinomètre : profil en long et raideur de la voie (‰)"
                >
                  <div className="flex items-center justify-between gap-0.5 text-[9px] font-bold">
                    <span className="text-slate-400 tracking-wider">RAIDEUR</span>
                    <span className={`rounded border px-1 py-0.5 text-[8px] font-extrabold ${badgeStyle}`}>
                      {statusLabel}
                    </span>
                  </div>

                  {/* Cadran d'assiette avec ligne d'horizon et barre inclinable */}
                  <div className="relative my-1 flex h-[38px] w-full items-center justify-center rounded-lg border border-slate-800/90 bg-black/65 shadow-inner overflow-hidden">
                    {/* Repères d'horizon neutre */}
                    <div className="absolute left-1.5 right-1.5 h-[1px] border-b border-dashed border-slate-700/70" />
                    <div className="absolute left-1 h-2 w-[2px] rounded-sm bg-slate-600/80" />
                    <div className="absolute right-1 h-2 w-[2px] rounded-sm bg-slate-600/80" />

                    {/* Barre inclinable représentant l'assiette réelle de la voie */}
                    <div
                      className="relative z-10 h-[3.5px] w-[50px] rounded-full transition-transform duration-150 ease-out"
                      style={{
                        transform: `rotate(${tiltDeg}deg)`,
                        backgroundColor: barColor,
                        boxShadow: absGrade >= 3 ? `0 0 6px ${barColor}80` : 'none',
                      }}
                    >
                      {/* Pivot central */}
                      <div className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/80 bg-white shadow-sm" />
                    </div>
                  </div>

                  {/* Affichage numérique signé en pour mille (‰) */}
                  <div className="flex items-center justify-between text-[10px] font-mono-tabular">
                    <span className="text-[9px] font-semibold text-slate-500">Profil</span>
                    <span
                      className={`font-bold ${
                        isRampe
                          ? isSteep ? 'text-amber-400' : 'text-emerald-400'
                          : isPente
                            ? isSteep ? 'text-rose-400' : 'text-sky-400'
                            : 'text-slate-300'
                      }`}
                    >
                      {grade > 0 ? `+${grade.toFixed(1)}` : grade < 0 ? grade.toFixed(1) : '0.0'}
                      <span className="ml-0.5 text-[8px] text-slate-400">‰</span>
                    </span>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Nouveau SAEIV Thermomètre vertical + Bande Départ/STOP/Retard + Menus Annonces & PCC */}
          <SAEIVPanel
            snapshot={snapshot}
            focusPccTrigger={saeivFocusSeq}
            onPlayAnnouncement={(presetId) => {
              audioEngine.init();
              engine.playCustomAnnouncement(presetId);
              setSnapshot(engine.getSnapshot());
            }}
            onResolveIncident={(optionId) => {
              audioEngine.init();
              engine.resolveRadioIncident(optionId);
              setSnapshot(engine.getSnapshot());
            }}
            onCallPcc={() => {
              audioEngine.init();
              engine.callPcc();
              setSnapshot(engine.getSnapshot());
            }}
            onRequestPriority={() => {
              audioEngine.init();
              engine.requestSignalPriorityFromPcc();
              setSnapshot(engine.getSnapshot());
            }}
            onReportCrowd={() => {
              audioEngine.init();
              engine.reportCrowdToPcc();
              setSnapshot(engine.getSnapshot());
            }}
            onAckPccHold={() => {
              audioEngine.init();
              engine.acknowledgePccHold();
              setSnapshot(engine.getSnapshot());
            }}
            onDismissPccPaceNotice={() => {
              engine.dismissSaeivPaceNotice();
              setSnapshot(engine.getSnapshot());
            }}
            onAccidentEvacuate={() => {
              audioEngine.init();
              engine.startAccidentEvacuation();
              setSnapshot(engine.getSnapshot());
            }}
            onAccidentChooseRemoval={(mode) => {
              audioEngine.init();
              engine.chooseAccidentRemoval(mode);
              setSnapshot(engine.getSnapshot());
            }}
            onAccidentClear={() => {
              audioEngine.init();
              engine.completeAccidentClearance();
              setSnapshot(engine.getSnapshot());
            }}
            onAccidentCancelHlp={() => {
              engine.cancelAccidentHlpMode();
              setSnapshot(engine.getSnapshot());
            }}
          />

          {/* Right Thumb Zone: À quai -> Gestion complète des portes + interrupteur vers actions globales ; En ligne -> grille 5x2 */}
          <div className="flex shrink-0 items-stretch gap-1.5">
          {isDockedAtPlatform && !dockShowGlobalControls ? (
            <div
              className={`grid w-[368px] shrink-0 grid-cols-6 gap-1.5 rounded-xl border p-2 ${
                isT14
                  ? 'border-[#00A88F]/35 bg-[#0A1724]'
                  : 'border-slate-800 bg-[#0D151E]'
              }`}
            >
              {(() => {
                const leftHasOpen = tram.doorLeftStates.some(
                  (s) => s === 'OPEN' || s === 'OPENING'
                );
                const leftAuthorized =
                  tram.authorizedSide === 'LEFT' || tram.authorizedSide === 'BOTH';
                const leftActive = leftHasOpen || leftAuthorized;
                const canOpenBtnLeft =
                  tram.doorState === 'CLOSED' &&
                  !tram.doorsLocked &&
                  tram.authorizedSide === null;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      audioEngine.init();
                      triggerHaptic('CONTROL');
                      engine.pressDoorSide('LEFT');
                      setSnapshot(engine.getSnapshot());
                    }}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`col-span-2 flex min-h-[54px] touch-none select-none flex-col items-center justify-center gap-0.5 rounded-lg border px-1.5 text-[11px] font-semibold transition active:scale-95 ${
                      leftActive
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                        : canOpenBtnLeft
                          ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100 shadow-[0_0_12px_rgba(34,197,94,0.35)]'
                          : expectedPlatformSide === 'LEFT'
                            ? 'border-sky-400 bg-sky-500/20 text-white'
                            : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    {leftActive ? (
                      <Lock className="h-4 w-4 text-emerald-300" />
                    ) : (
                      <DoorOpen className={`h-4 w-4 ${canOpenBtnLeft ? 'text-emerald-300' : ''}`} />
                    )}
                    <span className="leading-tight">
                      {leftActive
                        ? 'Fermer G'
                        : canOpenBtnLeft
                          ? 'Bouton G'
                          : tram.doorOpenMode === 'MANUAL'
                            ? 'Autoriser G'
                            : 'Ouvrir G'}
                    </span>
                    <span className="text-[9px] font-normal text-slate-400">
                      {leftActive
                        ? 'Fermer & verrou.'
                        : canOpenBtnLeft
                          ? 'Ouvrir porte'
                          : expectedPlatformSide === 'LEFT'
                            ? 'Côté quai'
                            : 'Gauche'}
                    </span>
                  </button>
                );
              })()}

              {(() => {
                const rightHasOpen = tram.doorRightStates.some(
                  (s) => s === 'OPEN' || s === 'OPENING'
                );
                const rightAuthorized =
                  tram.authorizedSide === 'RIGHT' || tram.authorizedSide === 'BOTH';
                const rightActive = rightHasOpen || rightAuthorized;
                const canOpenBtnRight =
                  tram.doorState === 'CLOSED' &&
                  !tram.doorsLocked &&
                  tram.authorizedSide === null;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      audioEngine.init();
                      triggerHaptic('CONTROL');
                      engine.pressDoorSide('RIGHT');
                      setSnapshot(engine.getSnapshot());
                    }}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`col-span-2 flex min-h-[54px] touch-none select-none flex-col items-center justify-center gap-0.5 rounded-lg border px-1.5 text-[11px] font-semibold transition active:scale-95 ${
                      rightActive
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                        : canOpenBtnRight
                          ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100 shadow-[0_0_12px_rgba(34,197,94,0.35)]'
                          : expectedPlatformSide === 'RIGHT'
                            ? 'border-sky-400 bg-sky-500/20 text-white'
                            : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    {rightActive ? (
                      <Lock className="h-4 w-4 text-emerald-300" />
                    ) : (
                      <DoorOpen className={`h-4 w-4 ${canOpenBtnRight ? 'text-emerald-300' : ''}`} />
                    )}
                    <span className="leading-tight">
                      {rightActive
                        ? 'Fermer D'
                        : canOpenBtnRight
                          ? 'Bouton D'
                          : tram.doorOpenMode === 'MANUAL'
                            ? 'Autoriser D'
                            : 'Ouvrir D'}
                    </span>
                    <span className="text-[9px] font-normal text-slate-400">
                      {rightActive
                        ? 'Fermer & verrou.'
                        : canOpenBtnRight
                          ? 'Ouvrir porte'
                          : expectedPlatformSide === 'RIGHT'
                            ? 'Côté quai'
                            : 'Droite'}
                    </span>
                  </button>
                );
              })()}

              {(() => {
                const targetSide =
                  tram.blockedDoorSide ??
                  (tram.openSide === 'LEFT' || tram.openSide === 'RIGHT'
                    ? tram.openSide
                    : expectedPlatformSide ?? 'RIGHT');
                const sideChar = targetSide === 'LEFT' ? 'G' : 'D';
                const sideLabel = targetSide === 'LEFT' ? 'gauche' : 'droite';
                return (
                  <button
                    type="button"
                    onClick={() => {
                      audioEngine.init();
                      triggerHaptic('CONTROL');
                      engine.forceOpenSideDoors(targetSide);
                      setSnapshot(engine.getSnapshot());
                    }}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`col-span-2 flex min-h-[54px] touch-none select-none flex-col items-center justify-center gap-0.5 rounded-lg border px-1.5 text-[11px] font-semibold transition active:scale-95 ${
                      tram.openSide === targetSide && tram.doorState !== 'CLOSED'
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                        : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    <DoorOpen className="h-4 w-4 text-sky-300" />
                    <span className="leading-tight">Forcer {sideChar}</span>
                    <span className="text-[9px] font-normal text-slate-400">Toutes à {sideLabel}</span>
                  </button>
                );
              })()}

              {/* Swap Mode d'ouverture : Automatique toutes portes <-> Manuelle par boutons voyageurs */}
              <button
                type="button"
                onClick={() => {
                  audioEngine.init();
                  triggerHaptic('CONTROL');
                  engine.toggleDoorOpenMode();
                  setSnapshot(engine.getSnapshot());
                }}
                onContextMenu={(e) => e.preventDefault()}
                title="Basculer entre Ouverture automatique de toutes les portes et Ouverture manuelle par les voyageurs (boutons)"
                className={`col-span-2 flex min-h-[54px] touch-none select-none flex-col items-center justify-center gap-0.5 rounded-lg border px-1.5 text-[11px] font-semibold transition active:scale-95 ${
                  tram.doorOpenMode === 'MANUAL'
                    ? 'border-sky-400 bg-sky-500/20 text-sky-100'
                    : 'border-indigo-400/70 bg-indigo-500/20 text-indigo-100'
                }`}
              >
                <span
                  className={`rounded px-1.5 py-0.5 font-mono-tabular text-[9px] font-extrabold ${
                    tram.doorOpenMode === 'MANUAL'
                      ? 'bg-sky-500/35 text-sky-200'
                      : 'bg-indigo-500/35 text-indigo-200'
                  }`}
                >
                  {tram.doorOpenMode === 'MANUAL' ? 'MANUEL' : 'AUTO'}
                </span>
                <span className="leading-tight">
                  {tram.doorOpenMode === 'MANUAL' ? 'Ouv. boutons' : 'Ouv. auto'}
                </span>
                <span className="text-[9px] font-normal text-slate-300">
                  {tram.doorOpenMode === 'MANUAL' ? '⇄ Toutes' : '⇄ Boutons'}
                </span>
              </button>

              {/* Interrupteur ON / OFF : Fermeture auto individuelle sans verrouiller */}
              <button
                type="button"
                onClick={() => {
                  audioEngine.init();
                  triggerHaptic('CONTROL');
                  engine.toggleDoorAutoClose();
                  setSnapshot(engine.getSnapshot());
                }}
                onContextMenu={(e) => e.preventDefault()}
                title="Interrupteur ON/OFF : chaque porte vide se referme seule sans verrouiller"
                className={`col-span-2 flex min-h-[54px] touch-none select-none flex-col items-center justify-center gap-0.5 rounded-lg border px-1.5 text-[11px] font-semibold transition active:scale-95 ${
                  tram.doorAutoCloseEnabled
                    ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                    : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
                }`}
              >
                <div className="flex items-center gap-1">
                  <Unlock
                    className={`h-3.5 w-3.5 ${
                      tram.doorAutoCloseEnabled ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  />
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono-tabular text-[9px] font-extrabold ${
                      tram.doorAutoCloseEnabled
                        ? 'bg-emerald-500/35 text-emerald-200'
                        : 'bg-slate-700 text-slate-400'
                    }`}
                  >
                    {tram.doorAutoCloseEnabled ? 'ON' : 'OFF'}
                  </span>
                </div>
                <span className="leading-tight">Fermeture auto</span>
                <span className="text-[9px] font-normal text-slate-400">
                  {tram.doorAutoCloseEnabled ? 'Sans verrou.' : 'Reste ouvert'}
                </span>
              </button>

              {/* Forcer fermeture & verrouillage immédiat */}
              <button
                type="button"
                onClick={() => {
                  audioEngine.init();
                  triggerHaptic('CONTROL');
                  engine.forceCloseDoors();
                  setSnapshot(engine.getSnapshot());
                }}
                onContextMenu={(e) => e.preventDefault()}
                className={`col-span-2 flex min-h-[54px] touch-none select-none flex-col items-center justify-center gap-0.5 rounded-lg border px-1.5 text-[11px] font-semibold transition active:scale-95 ${
                  tram.doorManualFixNeeded
                    ? 'border-red-400 bg-red-600/30 text-red-100'
                    : tram.blockedDoorIndex !== null || tram.doorForceCloseNeeded || tram.forceCloseAttempts > 0
                      ? 'border-orange-400 bg-orange-500/25 text-orange-100'
                      : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
                }`}
              >
                <ShieldAlert className="h-4 w-4 text-orange-300" />
                <span className="leading-tight">
                  {tram.forceCloseAttempts > 0
                    ? `Forcer (${tram.forceCloseAttempts})`
                    : 'Forcer ferm.'}
                </span>
                <span className="text-[9px] font-normal text-slate-400">
                  {tram.doorManualFixNeeded ? 'Ou manuel' : 'Verrouiller'}
                </span>
              </button>
            </div>
          ) : (
          <div
            className={`grid shrink-0 grid-cols-5 gap-1.5 rounded-xl border p-2 ${
              isT14
                ? 'border-[#00A88F]/35 bg-[#0A1724]'
                : 'border-slate-800 bg-[#0D151E]'
            }`}
          >
            {/* Doors Left */}
            {(() => {
              const leftBlocked =
                (tram.blockedDoorIndex !== null || tram.doorForceCloseNeeded) &&
                (tram.openSide === 'LEFT' || tram.openSide === 'BOTH');
              const isClosedUnlocked = tram.doorState === 'CLOSED' && !tram.doorsLocked;
              return (
                <button
                  type="button"
                  onClick={() => {
                    audioEngine.init();
                    triggerHaptic('CONTROL');
                    engine.pressDoorSide('LEFT');
                    setSnapshot(engine.getSnapshot());
                  }}
                  className={`flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition active:scale-95 ${
                    leftBlocked
                      ? 'border-orange-400 bg-orange-500/25 text-orange-200'
                      : tram.doorState !== 'CLOSED' && (tram.openSide === 'LEFT' || tram.openSide === 'BOTH')
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                        : isClosedUnlocked
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : expectedPlatformSide === 'LEFT' && tram.speedKmh < 1
                            ? 'border-sky-400 bg-sky-500/20 text-white'
                            : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  {tram.doorState !== 'CLOSED' && (tram.openSide === 'LEFT' || tram.openSide === 'BOTH') ? (
                    <DoorOpen className="h-4 w-4" />
                  ) : isClosedUnlocked ? (
                    <Lock className="h-4 w-4 text-amber-300" />
                  ) : (
                    <DoorClosed className="h-4 w-4" />
                  )}
                  <span>{leftBlocked ? 'Forcer (G)' : isClosedUnlocked ? 'Verr. (G)' : 'Portes G'}</span>
                </button>
              );
            })()}

            {/* Doors Right */}
            {(() => {
              const rightBlocked =
                (tram.blockedDoorIndex !== null || tram.doorForceCloseNeeded) &&
                (tram.openSide === 'RIGHT' || tram.openSide === 'BOTH');
              const isClosedUnlocked = tram.doorState === 'CLOSED' && !tram.doorsLocked;
              return (
                <button
                  type="button"
                  onClick={() => {
                    audioEngine.init();
                    triggerHaptic('CONTROL');
                    engine.pressDoorSide('RIGHT');
                    setSnapshot(engine.getSnapshot());
                  }}
                  className={`flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition active:scale-95 ${
                    rightBlocked
                      ? 'border-orange-400 bg-orange-500/25 text-orange-200'
                      : tram.doorState !== 'CLOSED' && (tram.openSide === 'RIGHT' || tram.openSide === 'BOTH')
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                        : isClosedUnlocked
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : expectedPlatformSide === 'RIGHT' && tram.speedKmh < 1
                            ? 'border-sky-400 bg-sky-500/20 text-white'
                            : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  {tram.doorState !== 'CLOSED' && (tram.openSide === 'RIGHT' || tram.openSide === 'BOTH') ? (
                    <DoorOpen className="h-4 w-4" />
                  ) : isClosedUnlocked ? (
                    <Lock className="h-4 w-4 text-amber-300" />
                  ) : (
                    <DoorClosed className="h-4 w-4" />
                  )}
                  <span>{rightBlocked ? 'Forcer (D)' : isClosedUnlocked ? 'Verr. (D)' : 'Portes D'}</span>
                </button>
              );
            })()}

            {tram.doorState === 'CLOSED' && !tram.doorsLocked && (
              <button
                type="button"
                onClick={() => {
                  audioEngine.init();
                  triggerHaptic('CONTROL');
                  engine.pressPassengerDoorButton(expectedPlatformSide ?? undefined);
                  setSnapshot(engine.getSnapshot());
                }}
                className="col-span-5 flex items-center justify-center gap-1.5 rounded-lg border border-emerald-400/60 bg-emerald-500/15 py-1.5 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25 active:scale-95"
              >
                <DoorOpen className="h-3.5 w-3.5" />
                <span>Bouton porte : Ouvrir portes ({expectedPlatformSide === 'LEFT' ? 'Gauche' : 'Droite'})</span>
              </button>
            )}

            {/* Gong */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('HORN');
                engine.ringGong();
              }}
              className="flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800/75 px-2 text-[11px] font-semibold text-slate-200 transition hover:bg-slate-700 active:scale-95"
            >
              <Bell className="h-4 w-4 text-amber-300" />
              <span>Gong</span>
            </button>

            {/* Horn */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('HORN');
                engine.soundHorn();
              }}
              className="flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800/75 px-2 text-[11px] font-semibold text-slate-200 transition hover:bg-slate-700 active:scale-95"
            >
              <Volume2 className="h-4 w-4 text-red-300" />
              <span>{isT14 ? 'Trompe' : 'Klaxon'}</span>
            </button>

            {/* Sanding */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('CONTROL');
                engine.toggleSanding();
                setSnapshot(engine.getSnapshot());
              }}
              className={`flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition active:scale-95 ${
                tram.sandingActive
                  ? 'border-sky-400 bg-sky-500/25 text-sky-200'
                  : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Sparkles className="h-4 w-4" />
              <span>Sablière</span>
            </button>

            {/* Wipers */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('CONTROL');
                engine.cycleWipers();
                setSnapshot(engine.getSnapshot());
              }}
              className={`flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition active:scale-95 ${
                tram.wiperLevel > 0
                  ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                  : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Wind className="h-4 w-4" />
              <span>
                Essuie {tram.wiperLevel === 0 ? '0' : tram.wiperLevel === 1 ? 'I' : 'II'}
              </span>
            </button>

            {/* Headlights */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('CONTROL');
                engine.toggleHeadlights();
                setSnapshot(engine.getSnapshot());
              }}
              className={`flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition active:scale-95 ${
                tram.headlights
                  ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                  : 'border-slate-700 bg-slate-800/75 text-slate-400 hover:bg-slate-700'
              }`}
            >
              <Lightbulb className="h-4 w-4" />
              <span>Phares</span>
            </button>

            {/* VACMA Dead-Man Vigilance / Signal d'alarme voyageurs */}
            <button
              type="button"
              onClick={() => {
                audioEngine.init();
                triggerHaptic('CONTROL');
                engine.acknowledgeVacma();
                setSnapshot(engine.getSnapshot());
              }}
              className={`flex min-h-[54px] min-w-[62px] flex-col items-center justify-center gap-1 rounded-lg border px-1.5 text-[11px] font-semibold transition active:scale-95 whitespace-nowrap ${
                tram.passengerAlarmActive || tram.vacmaWarning
                  ? 'border-red-400 bg-red-600/35 text-red-100'
                  : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
              }`}
              title="Acquitter la veille VACMA ou le signal d'alarme (touche V)"
            >
              {tram.passengerAlarmActive || tram.vacmaWarning ? (
                <ShieldAlert className="h-4 w-4 text-amber-300" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
              )}
              <span>
                {tram.passengerAlarmActive
                  ? 'Alarme !'
                  : tram.vacmaWarning
                    ? 'VACMA !'
                    : 'VACMA'}
              </span>
            </button>

            {/* Radio PCC Régulation */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('INTERFACE');
                if (
                  engine.activeRadioIncident ||
                  engine.pccRegulation.holdUntilNotice ||
                  engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
                ) {
                  setSaeivFocusSeq((n) => n + 1);
                } else {
                  engine.callPcc();
                }
                setSnapshot(engine.getSnapshot());
              }}
              className={`col-span-2 flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition active:scale-95 whitespace-nowrap ${
                activeRadioIncident || canCallPcc
                  ? 'border-amber-400 bg-amber-500/25 text-amber-100 hover:bg-amber-500/35'
                  : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
              }`}
              title={`Contacter le PCC Régulation ${snapshot.lineShortCode ?? 'T9'} (touche R)`}
            >
              <Radio
                className={`h-4 w-4 ${
                  activeRadioIncident || canCallPcc ? 'text-amber-300' : 'text-sky-300'
                }`}
              />
              <span>{activeRadioIncident ? 'Incident !' : 'Radio PCC'}</span>
            </button>
          </div>
          )}
          {isDockedAtPlatform && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('INTERFACE');
                setDockShowGlobalControls((v) => !v);
              }}
              title={
                dockShowGlobalControls
                  ? 'Revenir aux actions précises des portes'
                  : 'Basculer vers les actions globales du tram'
              }
              className={`flex w-[34px] shrink-0 flex-col items-center justify-center gap-1 rounded-xl border px-0.5 text-[9px] font-bold uppercase tracking-wider transition active:scale-95 ${
                dockShowGlobalControls
                  ? 'border-amber-400/70 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                  : isT14
                    ? 'border-[#00A88F]/40 bg-[#0A1724] text-[#5CE1CC] hover:bg-[#112438]'
                    : 'border-slate-700 bg-[#0D151E] text-slate-300 hover:bg-slate-800'
              }`}
            >
              <span
                className={`h-2.5 w-2.5 rounded-full transition ${
                  dockShowGlobalControls ? 'bg-amber-300' : 'bg-sky-400'
                }`}
              />
              <span className="[writing-mode:vertical-rl] rotate-180">
                {dockShowGlobalControls ? 'Portes' : 'Rame'}
              </span>
            </button>
          )}
          </div>
        </div>
      </footer>
      )}

      {/* Portrait Mobile Orientation Recommendation (Dismissible) */}
      {!portraitDismissed && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0B1117]/95 p-6 text-center sm:hidden portrait:flex landscape:hidden">
          <div className="max-w-xs rounded-2xl border border-slate-700 bg-[#141E28] p-5">
            <h3 className="font-display text-lg font-bold text-white">
              Mode paysage recommandé
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Tournez votre téléphone Android à l’horizontale pour profiter du poste de conduite complet avec manipulateur pouce gauche et commandes à droite.
            </p>
            <button
              type="button"
              onClick={() => setPortraitDismissed(true)}
              className="mt-4 flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#0066CC] px-4 py-2 text-xs font-semibold text-white"
            >
              Continuer quand même
            </button>
          </div>
        </div>
      )}

      {/* Modale Bac à Sable */}
      {showSandboxModal && (
        <SandboxModal
          snapshot={snapshot}
          onClose={() => setShowSandboxModal(false)}
          onSetTimeScale={(scale) => {
            engine.setSandboxTimeScale(scale);
            setSnapshot(engine.getSnapshot());
          }}
          onSetTimeOfDayMinute={(minute) => {
            engine.setTimeOfDayMinute(minute);
            setSnapshot(engine.getSnapshot());
          }}
          onSetWeather={(mode) => {
            engine.setWeatherMode(mode);
            setSnapshot(engine.getSnapshot());
          }}
          onUpdateSandbox={(partial) => {
            engine.setSandboxSettings(partial);
            setSnapshot(engine.getSnapshot());
          }}
          onTeleportTram={(idx) => {
            engine.teleportTramToStation(idx);
            setSnapshot(engine.getSnapshot());
          }}
          onTeleportWalk={(idx) => {
            engine.teleportWalkToStation(idx);
            setSnapshot(engine.getSnapshot());
          }}
          onTeleportM7BranchStation={(branch, stationId) => {
            engine.teleportWalkToM7BranchStation(branch, stationId);
            setSnapshot(engine.getSnapshot());
          }}
          onSwitchCab={(cab) => {
            engine.switchActiveCabFree(cab);
            setSnapshot(engine.getSnapshot());
          }}
          onSpawnAiTram={(kind) => {
            engine.spawnExtraAiTram(kind);
            setSnapshot(engine.getSnapshot());
          }}
          onSpawnIncident={(kind) => {
            engine.spawnSandboxIncident(kind);
            setSnapshot(engine.getSnapshot());
          }}
          onClearAllIncidents={() => {
            engine.clearAllSandboxIncidents();
            setSnapshot(engine.getSnapshot());
          }}
        />
      )}

      {/* Modale IA Régulation · PCC T9 */}
      {showPccModal && (
        <PccControlModal
          snapshot={snapshot}
          getStationSiel={(stationId) => engine.getStationSielInfo(stationId)}
          onClose={() => setShowPccModal(false)}
          onSetPlayerRole={(role) => {
            engine.setPlayerRole(role);
            setSnapshot(engine.getSnapshot());
          }}
          onSetHeadwayOverride={(headwayMin) => {
            engine.setHeadwayOverride(headwayMin);
            setSnapshot(engine.getSnapshot());
          }}
          onDispatchOrly={() => {
            engine.pccManualDispatchOrly();
            setSnapshot(engine.getSnapshot());
          }}
          onSetProvisionalTerminus={(stationId) => {
            engine.pccManualSetProvisionalTerminus(stationId);
            setSnapshot(engine.getSnapshot());
          }}
          onForceEqualize={() => {
            engine.pccManualForceEqualize();
            setSnapshot(engine.getSnapshot());
          }}
          onHoldOrReleaseTram={(tramId, action) => {
            engine.pccManualHoldOrReleaseTram(tramId, action);
            setSnapshot(engine.getSnapshot());
          }}
          onSetTramPace={(tramId, mode) => {
            engine.pccManualSetTramPace(tramId, mode);
            setSnapshot(engine.getSnapshot());
          }}
          onSetTramProvisionalTerminus={(tramId, stationId) => {
            engine.pccManualSetTramProvisionalTerminus(tramId, stationId);
            setSnapshot(engine.getSnapshot());
          }}
          onSkipNextStop={(tramId) => {
            engine.pccManualSkipNextStop(tramId);
            setSnapshot(engine.getSnapshot());
          }}
          onSendToOrlyDepot={(tramId) => {
            engine.pccManualSendToOrlyDepot(tramId);
            setSnapshot(engine.getSnapshot());
          }}
          onToggleTrafficInterruption={() => {
            engine.pccManualToggleTrafficInterruption();
            setSnapshot(engine.getSnapshot());
          }}
          onToggleLocalInterruption={() => {
            engine.pccManualToggleLocalInterruption();
            setSnapshot(engine.getSnapshot());
          }}
          onClearDisruptions={() => {
            engine.pccManualClearDisruptions();
            setSnapshot(engine.getSnapshot());
          }}
          onToggleAutoRegulation={() => {
            engine.togglePccAutoRegulation();
            setSnapshot(engine.getSnapshot());
          }}
          onUpdateSandbox={(partial) => {
            engine.setSandboxSettings(partial);
            setSnapshot(engine.getSnapshot());
          }}
          onDebugTramAction={(tramId, action) => {
            engine.pccDebugTramAction(tramId, action);
            setSnapshot(engine.getSnapshot());
          }}
          onDebugResetAllSignals={() => {
            engine.pccDebugResetAllSignals();
            setSnapshot(engine.getSnapshot());
          }}
          onToggleStationSectionInterruption={(stationId) => {
            engine.pccToggleStationSectionInterruption(stationId);
            setSnapshot(engine.getSnapshot());
          }}
          onSetStationClosed={(stationId, closed) => {
            engine.pccSetStationClosed(stationId, closed);
            setSnapshot(engine.getSnapshot());
          }}
          onStationHoldAction={(stationId, action) => {
            engine.pccStationHoldAction(stationId, action);
            setSnapshot(engine.getSnapshot());
          }}
          onStationSignalControl={(stationId, mode) => {
            engine.pccStationSignalControl(stationId, mode);
            setSnapshot(engine.getSnapshot());
          }}
          onStationCrowdAction={(stationId, action) => {
            engine.pccStationCrowdAction(stationId, action);
            setSnapshot(engine.getSnapshot());
          }}
          onStationAnnouncement={(stationId, preset) => {
            engine.pccStationAnnouncement(stationId, preset);
            setSnapshot(engine.getSnapshot());
          }}
          onStationIncidentAction={(stationId, kind) => {
            engine.pccStationIncidentAction(stationId, kind);
            setSnapshot(engine.getSnapshot());
          }}
          onTramExtraAction={(tramId, action) => {
            engine.pccTramExtraAction(tramId, action);
            setSnapshot(engine.getSnapshot());
          }}
          onSetM7BranchMode={(mode) => {
            engine.setM7BranchMode(mode);
            setSnapshot(engine.getSnapshot());
          }}
          onSetM7InterruptedBranch={(target) => {
            engine.setM7InterruptedBranch(target);
            setSnapshot(engine.getSnapshot());
          }}
          onSendM7ToDepot={(depot) => {
            engine.sendM7ToDepot(depot);
            setSnapshot(engine.getSnapshot());
          }}
        />
      )}

      {/* Pupitre cabine MF 77 authentique (ambiance métro Ligne 7) */}
      {snapshot.lineId === 'M7' && snapshot.tram.controlMode === 'DRIVING' && (
        <div className="pointer-events-auto fixed top-14 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-xl border border-[#00A59B]/40 bg-gradient-to-b from-[#172026]/95 via-[#0E1519]/95 to-[#090D10]/95 px-3 py-1.5 text-[11px] text-slate-100 shadow-[0_8px_30px_rgba(0,0,0,0.65)] ring-1 ring-[#F3A4BA]/30 backdrop-blur-sm">
          {/* Rondelle officielle Ligne 7 + livrée MF 77 */}
          <div className="flex items-center gap-1.5 border-r border-slate-700/80 pr-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#F3A4BA] text-xs font-black text-slate-950 shadow-inner">
              7
            </span>
            <div className="leading-tight">
              <div className="font-mono-tabular text-[10px] font-black tracking-wider text-[#FBCFE8]">
                MF 77 · 750V
              </div>
              <div className="font-mono-tabular text-[9px] text-[#5EEAD4]">
                {snapshot.direction === 'NORTHBOUND'
                  ? 'LA COURNEUVE'
                  : snapshot.m7Branch === 'VILLEJUIF'
                    ? 'VILLEJUIF'
                    : 'IVRY'}
              </div>
            </div>
          </div>

          {/* Compteur IV / VL */}
          <div className="flex items-baseline gap-1 border-r border-slate-700/80 pr-2 font-mono-tabular">
            <span className="text-sm font-black text-amber-300">
              {Math.round(Math.abs(snapshot.tram.speedKmh))}
            </span>
            <span className="text-[9px] text-slate-400">
              /{Math.round(currentSpeedLimitKmh)} km/h
            </span>
          </div>

          {/* Commutateur PA / CM */}
          <button
            type="button"
            onClick={() => {
              engine.setM7PaEnabled(!engine.m7PaEnabled);
              setSnapshot(engine.getSnapshot());
            }}
            className={`flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-tabular text-[10px] font-bold transition ${
              snapshot.tram.paEnabled
                ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200 shadow-[0_0_10px_rgba(52,211,153,0.3)]'
                : 'border-slate-600 bg-slate-800/90 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                snapshot.tram.paEnabled ? 'bg-emerald-400' : 'bg-slate-500'
              }`}
            />
            {snapshot.tram.paEnabled ? 'PA ACTIF' : 'CM'}
          </button>

          {/* Manomètre air comprimé 6.4 - 8.1 bar */}
          <div className="flex items-center gap-1.5 border-r border-slate-700/80 pr-2">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-1 font-mono-tabular text-[9px]">
                <span className="text-slate-400">CG</span>
                <span
                  className={
                    snapshot.tram.compressorActive
                      ? 'font-bold text-amber-300'
                      : 'font-bold text-sky-200'
                  }
                >
                  {(snapshot.tram.airPressureBar ?? 7.5).toFixed(2)} b
                </span>
              </div>
              <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all ${
                    snapshot.tram.compressorActive ? 'bg-amber-400' : 'bg-sky-400'
                  }`}
                  style={{
                    width: `${Math.max(
                      8,
                      Math.min(100, (((snapshot.tram.airPressureBar ?? 7.5) - 6.0) / 2.2) * 100)
                    )}%`,
                  }}
                />
              </div>
            </div>
            {snapshot.tram.compressorActive && (
              <span className="animate-pulse text-[9px] font-black text-amber-300">COMP</span>
            )}
          </div>

          {/* Voyants lumineux pupitre MF 77 */}
          <div className="flex items-center gap-1 font-mono-tabular text-[9px] font-bold">
            <span
              className={`rounded px-1.5 py-0.5 border ${
                snapshot.tram.throttleCommand > 0.08
                  ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200'
                  : 'border-slate-700/80 bg-slate-900/60 text-slate-600'
              }`}
            >
              TRAC
            </span>
            <span
              className={`rounded px-1.5 py-0.5 border ${
                snapshot.tram.m7RegenActive
                  ? 'border-teal-400 bg-teal-500/25 text-teal-200'
                  : 'border-slate-700/80 bg-slate-900/60 text-slate-600'
              }`}
            >
              RÉCUP
            </span>
            <span
              className={`rounded px-1.5 py-0.5 border ${
                snapshot.tram.doorState !== 'CLOSED'
                  ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                  : 'border-slate-700/80 bg-slate-900/60 text-slate-600'
              }`}
            >
              PORTES
            </span>
            {snapshot.m7Bifurcation &&
              Math.abs(snapshot.tram.s - snapshot.m7Bifurcation.bifurcationS) < 420 && (
                <span className="rounded border border-amber-300 bg-amber-500/20 px-1.5 py-0.5 text-amber-200">
                  → {snapshot.m7Branch === 'VILLEJUIF' ? 'VILLEJUIF' : 'IVRY'}
                </span>
              )}
          </div>

          {/* Branche secondaire simulée en direct */}
          <span className="hidden font-mono-tabular text-[9px] text-slate-400 sm:inline">
            {snapshot.m7SecondaryBranch === 'VILLEJUIF' ? 'VJF' : 'IVR'}:{' '}
            <strong className="text-[#FBCFE8]">
              {snapshot.m7SecondaryBranchTrains?.length ?? 0}
            </strong>{' '}
            rames
          </span>

          {/* Aide discrète au freinage MF 77 */}
          {snapshot.brakingAssist?.active && (
            <span
              className={`hidden rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold sm:inline ${
                snapshot.brakingAssist.status === 'TOO_LATE' ||
                snapshot.brakingAssist.status === 'OVERSHOT' ||
                snapshot.brakingAssist.status === 'TOO_FAST'
                  ? 'border-rose-400/70 bg-rose-500/20 text-rose-200'
                  : snapshot.brakingAssist.status === 'BRAKE_GENTLE'
                    ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                    : 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
              }`}
            >
              {snapshot.brakingAssist.label}
            </span>
          )}

          <button
            type="button"
            onClick={() => setShowEpeModal(true)}
            className="rounded-md border border-[#F3A4BA]/50 bg-[#F3A4BA]/15 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-[#FBCFE8] hover:bg-[#F3A4BA]/25"
          >
            EPE ({snapshot.epeSummary?.totalEvents ?? 0})
          </button>
        </div>
      )}

      {/* Modale Enregistreur d'exploitation (EPE) MF 77 */}
      {showEpeModal && snapshot.lineId === 'M7' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setShowEpeModal(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-[#F3A4BA]/40 bg-[#0F172A] p-5 text-slate-100 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#F3A4BA] text-xs font-black text-slate-950">
                  7
                </span>
                <h2 className="font-display text-base font-bold text-white">
                  Enregistreur d’exploitation (EPE) · MF 77
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowEpeModal(false)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                Fermer
              </button>
            </div>
            {snapshot.epeSummary && (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-2.5">
                  <div className="text-[10px] text-slate-400">Distance sous PA</div>
                  <div className="font-mono-tabular text-sm font-bold text-emerald-300">
                    {snapshot.epeSummary.paDistancePct}%
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-2.5">
                  <div className="text-[10px] text-slate-400">Frein récup / pneu</div>
                  <div className="font-mono-tabular text-sm font-bold text-teal-300">
                    {snapshot.epeSummary.regenBrakingSec}s / {snapshot.epeSummary.pneuBrakingSec}s
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-2.5">
                  <div className="text-[10px] text-slate-400">Pression air (min/max)</div>
                  <div className="font-mono-tabular text-sm font-bold text-sky-300">
                    {snapshot.epeSummary.minAirPressureBar.toFixed(1)}–{snapshot.epeSummary.maxAirPressureBar.toFixed(1)} b
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-2.5">
                  <div className="text-[10px] text-slate-400">Bifurcations / Ateliers</div>
                  <div className="font-mono-tabular text-sm font-bold text-[#F3A4BA]">
                    {snapshot.epeSummary.bifurcationPassages} / {snapshot.epeSummary.depotMoves}
                  </div>
                </div>
              </div>
            )}
            <div className="mt-3 max-h-[300px] space-y-1 overflow-y-auto pr-1">
              {(snapshot.epeLog ?? []).slice().reverse().map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B1117] px-2.5 py-1.5 font-mono-tabular text-[11px]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-slate-500">{ev.clockLabel}</span>
                    <span className="rounded bg-[#F3A4BA]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#FBCFE8]">
                      {ev.type}
                    </span>
                    <span className="truncate font-sans text-slate-200">{ev.detail}</span>
                  </div>
                  <span className="shrink-0 text-slate-400">
                    {ev.speedKmh.toFixed(0)} km/h · {ev.airPressureBar.toFixed(2)} b
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Pause / End of Line Summary Modal */}
      {(snapshot.status === 'PAUSED' || snapshot.status === 'FINISHED') && (
        <MissionSummaryModal
          snapshot={snapshot}
          isPause={snapshot.status === 'PAUSED'}
          onResume={() => {
            engine.status = 'RUNNING';
            setSnapshot(engine.getSnapshot());
          }}
          onRestart={handleRestart}
          onBackToMenu={onExitToBriefing}
        />
      )}
    </div>
  );
};
