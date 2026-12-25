import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Camera,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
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
  FOV_EVENT_NAME,
  FPS_EVENT_NAME,
  getSavedFovDeg,
  getSavedTargetFps,
  TargetFpsOption,
} from '../sim/displaySettings';
import { formatServiceClock, getSceneryAt, getSceneryLabel } from '../sim/t9LineData';
import { reconcileSnapshot } from '../sim/snapshotUtils';
import type { TramSimulationEngine } from '../sim/tramEngine';
import { SimWorkerProxy } from '../sim/worker/simWorkerProxy';
import {
  ActiveWeather,
  Direction,
  LineId,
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
import { CareerMissionDef, CareerProfile } from '../sim/careerData';
import { CareerEvaluationSummary } from '../sim/careerScoring';
import { useCareerTracker } from '../hooks/useCareerTracker';

interface CabCockpitProps {
  initialLineId?: LineId;
  initialDirection: Direction;
  initialWeather: WeatherMode;
  startStationIdx: number;
  initialStartMinuteOfDay: number;
  realismLevel: RealismLevel;
  initialRole?: PlayerRole;
  fastClockEnabled?: boolean;
  initialProvisionalTerminusId?: string | null;
  initialT14MissionCode?: import('../sim/types').T14MissionCode;
  initialT14ExpressMode?: boolean;
  careerMission?: CareerMissionDef | null;
  careerProfile?: CareerProfile;
  onCompleteCareerEvaluation?: (updatedProfile: CareerProfile, evaluation: CareerEvaluationSummary) => void;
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

/**
 * Plafonds de Device Pixel Ratio (DPR) :
 * - Mobile : plafonné à 1.25 pour préserver la batterie et garantir 60 FPS constants sur smartphone.
 * - Desktop : plafonné à 1.6 pour un rendu net sans surcoût excessif sur écran 4K / Retina.
 * - Caméra quai / rétroviseur : 1.0 (surface réduite).
 */
export const DPR_CAP_MOBILE_CAB = 1.25;
export const DPR_CAP_DESKTOP_CAB = 1.25;
export const DPR_CAP_MOBILE_CAM = 1.0;
export const DPR_CAP_DESKTOP_CAM = 1.0;

export const CabCockpit: React.FC<CabCockpitProps> = ({
  initialLineId = 'T9',
  initialDirection,
  initialWeather,
  startStationIdx,
  initialStartMinuteOfDay,
  realismLevel,
  initialRole = 'DRIVER',
  fastClockEnabled = false,
  initialProvisionalTerminusId = null,
  initialT14MissionCode = 'T14-A',
  initialT14ExpressMode = false,
  careerMission = null,
  careerProfile,
  onCompleteCareerEvaluation,
  onExitToBriefing,
}) => {
  const workerProxyRef = useRef<SimWorkerProxy | null>(null);
  const engineRef = useRef<TramSimulationEngine | null>(null);
  if (!engineRef.current) {
    const proxy = new SimWorkerProxy();
    proxy.startRun(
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
        t14MissionCode: initialT14MissionCode,
        t14ExpressMode: initialT14ExpressMode,
      }
    );
    workerProxyRef.current = proxy;
    engineRef.current = proxy as unknown as TramSimulationEngine;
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
  const uiSyncRequestedRef = useRef(false);
  const requestUiSync = () => {
    uiSyncRequestedRef.current = true;
  };
  const syncUiNow = () => {
    const engine = engineRef.current;
    if (!engine) return;
    uiSyncRequestedRef.current = false;
    const next = engine.getSnapshot();
    setSnapshot((prev) => reconcileSnapshot(prev, next));
  };
  const [muted, setMuted] = useState(false);
  const [portraitDismissed, setPortraitDismissed] = useState(false);
  const [sideCamCollapsed, setSideCamCollapsed] = useState(false);
  const [mirrorSideOverride, setMirrorSideOverride] = useState<'AUTO' | 'LEFT' | 'RIGHT'>('AUTO');
  const mirrorSideOverrideRef = useRef<'AUTO' | 'LEFT' | 'RIGHT'>('AUTO');
  mirrorSideOverrideRef.current = mirrorSideOverride;
  const [showSandboxModal, setShowSandboxModal] = useState(false);
  const [showPccModal, setShowPccModal] = useState(false);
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

  // Configure le terminus provisoire et le démarrage Relève à quai (à pied) en mode Carrière ou Bac à sable aléatoire
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (careerMission) {
      if (careerMission.isProvisionalTerminus) {
        engine.pccManualSetTramProvisionalTerminus('PLAYER', careerMission.targetTerminusStationId);
      }
      if (careerMission.startType === 'RELIEF') {
        engine.standUpFromSeat();
      }
      requestUiSync();
    } else if (initialProvisionalTerminusId) {
      engine.pccManualSetTramProvisionalTerminus('PLAYER', initialProvisionalTerminusId);
      requestUiSync();
    }
  }, [careerMission, initialProvisionalTerminusId]);

  const careerTracker = useCareerTracker({
    mission: careerMission ?? null,
    profile: careerProfile ?? {
      driverName: 'Conducteur',
      xp: 0,
      safetyPoints: 12,
      recyclageRequired: false,
      completedMissionIds: [],
      bestScores: {},
      bestGrades: {},
      totalServices: 0,
      totalDistanceKm: 0,
      totalIncidentsResolved: 0,
      unlockedLines: ['T9'],
      history: [],
    },
    snapshot,
    onCompleteEvaluation: (updated, evalSummary) => {
      onCompleteCareerEvaluation?.(updated, evalSummary);
    },
    onTargetTerminusReached: () => {
      const engine = engineRef.current;
      if (engine) {
        engine.status = 'FINISHED';
        syncUiNow();
      }
    },
  });

  // Main simulation & FPS-capped cab canvas render loop
  useEffect(() => {
    const engine = engineRef.current!;
    let rafId = 0;
    let lastTime = performance.now();
    let uiSyncAccum = 0;
    let lastMirrorRenderMs = 0;
    let lastRenderedStatus: string | null = null;
    let needsStaticRedraw = true;

    const handleFpsChanged = () => {
      targetFpsRef.current = getSavedTargetFps();
    };
    const handleFovChanged = (ev: Event) => {
      const custom = ev as CustomEvent<number>;
      cabRendererRef.current.fovDeg = custom.detail ?? getSavedFovDeg();
      needsStaticRedraw = true;
    };
    cabRendererRef.current.fovDeg = getSavedFovDeg();
    window.addEventListener(FPS_EVENT_NAME, handleFpsChanged);
    window.addEventListener(FOV_EVENT_NAME, handleFovChanged);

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
      needsStaticRedraw = true;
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
            needsStaticRedraw = true;
          } else if (entry.target === sideCamCanvasRef.current) {
            sideCache.measuredW = Math.round(cr.width);
            sideCache.measuredH = Math.round(cr.height);
            needsStaticRedraw = true;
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
      const ctxLost =
        cache.ctx && typeof (cache.ctx as { isContextLost?: () => boolean }).isContextLost === 'function'
          ? (cache.ctx as { isContextLost: () => boolean }).isContextLost()
          : false;
      if (cache.el !== canvas || !cache.ctx || ctxLost) {
        cache.el = canvas;
        cache.ctx = canvas.getContext('2d', opaque ? { alpha: false } : undefined);
        cache.measuredW = canvas.clientWidth;
        cache.measuredH = canvas.clientHeight;
        cache.cssW = -1;
        cache.cssH = -1;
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

    const resetCanvasCache = (cache: typeof cabCache) => {
      cache.ctx = null;
      cache.cssW = -1;
      cache.cssH = -1;
      cache.dpr = 0;
      cache.measuredW = 0;
      cache.measuredH = 0;
    };

    const handleResumeGraphics = () => {
      cabRendererRef.current.resetGraphicsCaches();
      resetCanvasCache(cabCache);
      resetCanvasCache(sideCache);
      lastMirrorRenderMs = 0;
      needsStaticRedraw = true;
      uiSyncRequestedRef.current = true;
      lastTime = performance.now();
      workerProxyRef.current?.notifyAppResumed();
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        handleResumeGraphics();
      }
    };
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      cabRendererRef.current.resetGraphicsCaches();
      resetCanvasCache(cabCache);
      resetCanvasCache(sideCache);
    };
    const handleContextRestored = () => {
      handleResumeGraphics();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handleResumeGraphics);
    window.addEventListener('focus', handleResumeGraphics);
    const cabElForCtx = cabCanvasRef.current;
    const sideElForCtx = sideCamCanvasRef.current;
    cabElForCtx?.addEventListener('contextlost', handleContextLost);
    cabElForCtx?.addEventListener('contextrestored', handleContextRestored);
    sideElForCtx?.addEventListener('contextlost', handleContextLost);
    sideElForCtx?.addEventListener('contextrestored', handleContextRestored);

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
        engine.update(dt);
      } catch {
        // Garde la boucle d'animation active même en cas d'erreur transitoire
      }

      const isFrozenStatus = engine.status === 'PAUSED' || engine.status === 'FINISHED';
      const shouldDrawCanvases =
        !isFrozenStatus || lastRenderedStatus !== engine.status || needsStaticRedraw || uiSyncRequestedRef.current;

      if (shouldDrawCanvases) {
        lastRenderedStatus = engine.status;
        needsStaticRedraw = false;
        const cabSurface = ensureCanvasSurface(
          cabCanvasRef.current,
          cabCache,
          DPR_CAP_MOBILE_CAB,
          DPR_CAP_DESKTOP_CAB,
          true
        );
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
            // Purge les caches graphiques pour repartir proprement à la frame suivante
            cabRendererRef.current.resetGraphicsCaches();
            resetCanvasCache(cabCache);
            needsStaticRedraw = true;
          }
        }

        const mirrorIntervalMs = isFastScale
          ? 500
          : Math.abs(engine.tram.speedKmh) > 8 && engine.tram.doorState === 'CLOSED'
            ? 180
            : 110;
        const renderMirrorThisFrame =
          engine.tram.controlMode === 'DRIVING' &&
          (isFrozenStatus || now - lastMirrorRenderMs >= mirrorIntervalMs);
        if (sideCamCanvasRef.current && renderMirrorThisFrame) {
          lastMirrorRenderMs = now;
          const sideCamSurface = ensureCanvasSurface(
            sideCamCanvasRef.current,
            sideCache,
            DPR_CAP_MOBILE_CAM,
            DPR_CAP_DESKTOP_CAM,
            true
          );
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
              cabRendererRef.current.resetGraphicsCaches();
              resetCanvasCache(sideCache);
              needsStaticRedraw = true;
            }
          }
        }
      }

      uiSyncAccum += dt;
      // Limite stricte des mises à jour d'état React (HUD / pupitre / SAEIV) pour limiter les saccades
      const uiInterval = isFastScale ? 0.12 : 0.25;
      if (uiSyncRequestedRef.current || (!isFrozenStatus && uiSyncAccum >= uiInterval)) {
        uiSyncAccum = 0;
        uiSyncRequestedRef.current = false;
        const nextSnap = engine.getSnapshot();
        setSnapshot((prev) => reconcileSnapshot(prev, nextSnap));
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handleResumeGraphics);
      window.removeEventListener('focus', handleResumeGraphics);
      cabElForCtx?.removeEventListener('contextlost', handleContextLost);
      cabElForCtx?.removeEventListener('contextrestored', handleContextRestored);
      sideElForCtx?.removeEventListener('contextlost', handleContextLost);
      sideElForCtx?.removeEventListener('contextrestored', handleContextRestored);
      window.removeEventListener(FPS_EVENT_NAME, handleFpsChanged);
      window.removeEventListener(FOV_EVENT_NAME, handleFovChanged);
      window.removeEventListener('resize', updateViewportMetrics);
      resizeObs?.disconnect();
      if (lookRafRef.current !== null) {
        cancelAnimationFrame(lookRafRef.current);
        lookRafRef.current = null;
      }
      audioEngine.cleanup();
      cabRendererRef.current.resetGraphicsCaches();
      workerProxyRef.current?.dispose();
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
              requestUiSync();
            }
            return;
          case 'KeyL':
            if (!e.repeat) {
              engine.sitBackInCab();
              requestUiSync();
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
          requestUiSync();
          break;
        }
        case 'ArrowDown':
        case 'KeyS': {
          e.preventDefault();
          audioEngine.init();
          const nextCmd = engine.tram.throttleCommand - 0.08;
          engine.setThrottleCommand(Math.abs(nextCmd) < 0.03 ? 0 : nextCmd);
          requestUiSync();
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
          requestUiSync();
          break;
        case 'KeyD':
          audioEngine.init();
          triggerHaptic('CONTROL');
          engine.toggleDoors();
          requestUiSync();
          break;
        case 'KeyG':
          triggerHaptic('HORN');
          engine.ringGong();
          careerTracker.notifyGongPressed();
          break;
        case 'KeyH':
          triggerHaptic('HORN');
          engine.soundHorn();
          break;
        case 'KeyX':
          triggerHaptic('CONTROL');
          engine.toggleSanding();
          requestUiSync();
          break;
        case 'KeyW':
          triggerHaptic('CONTROL');
          engine.cycleWipers();
          requestUiSync();
          break;
        case 'KeyV':
          audioEngine.init();
          triggerHaptic('CONTROL');
          engine.acknowledgeVacma();
          requestUiSync();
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
          requestUiSync();
          break;
        case 'KeyL':
          if (!e.repeat) {
            audioEngine.init();
            engine.standUpFromSeat();
            requestUiSync();
          }
          break;
        case 'Escape':
        case 'KeyP':
          if (engine.status === 'RUNNING') engine.status = 'PAUSED';
          else if (engine.status === 'PAUSED') engine.status = 'RUNNING';
          syncUiNow();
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
    requestUiSync();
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
    if (careerMission?.isProvisionalTerminus) {
      engine.pccManualSetTramProvisionalTerminus('PLAYER', careerMission.targetTerminusStationId);
    } else if (!careerMission && initialProvisionalTerminusId) {
      engine.pccManualSetTramProvisionalTerminus('PLAYER', initialProvisionalTerminusId);
    }
    if (careerMission?.startType === 'RELIEF') {
      engine.standUpFromSeat();
    }
    careerTracker.resetTracker(careerMission ?? null);
    requestUiSync();
  };

  const handleCycleTimeScale = () => {
    const order: Array<1 | 2 | 4 | 6 | 8 | 12 | 16 | 20> = [1, 2, 4, 6, 8, 12, 16, 20];
    const idx = order.indexOf(sandbox.timeScale);
    const nextScale = order[(idx + 1) % order.length];
    engine.setSandboxTimeScale(nextScale);
    requestUiSync();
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
            {getSceneryLabel(currentSeg.scenery)}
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
          <div
            role="group"
            aria-label="Vitesse rapide de simulation"
            className="flex h-[34px] items-center overflow-hidden rounded-lg border border-slate-700 bg-slate-800/85 font-mono-tabular text-[11px] font-bold shrink-0"
          >
            {([1, 2, 4, 6] as const).map((spd, idx) => {
              const active = sandbox.timeScale === spd;
              return (
                <button
                  key={spd}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    engine.setSandboxTimeScale(spd === 1 || active ? 1 : spd);
                    requestUiSync();
                  }}
                  title={
                    spd === 1
                      ? `Vitesse normale (×1)`
                      : active
                        ? `Revenir à la vitesse normale (×1)`
                        : `Activer la vitesse de simulation ×${spd}`
                  }
                  className={`flex h-full items-center px-2 transition ${
                    idx > 0 ? 'border-l border-slate-700/80' : ''
                  } ${
                    active
                      ? 'bg-[#0066CC] text-white'
                      : 'text-slate-300 hover:bg-slate-700 hover:text-white'
                  }`}
                >
                  ×{spd}
                </button>
              );
            })}
          </div>

          {careerMission && (
            <div
              title={`${careerMission.code} · ${careerMission.title} (${careerMission.startStationName} → ${careerMission.targetTerminusName})`}
              className="flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-950/55 px-2.5 font-mono-tabular text-[11px] font-bold text-amber-100 whitespace-nowrap"
            >
              <span className="hidden md:inline text-amber-300">{careerMission.code}</span>
              <span>{careerTracker.liveScore}/100</span>
              <span className="hidden sm:inline text-slate-400">·</span>
              <span
                className={`hidden sm:inline ${
                  (careerProfile?.safetyPoints ?? 12) <= 3
                    ? 'text-red-300'
                    : (careerProfile?.safetyPoints ?? 12) <= 7
                      ? 'text-amber-300'
                      : 'text-emerald-300'
                }`}
              >
                {careerProfile?.safetyPoints ?? 12}/12 Séc.
              </span>
              {careerTracker.instructorActive && (
                <span
                  title="Contrôle Qualité / Instructeur à bord : tolérances renforcées, réussite ×2 XP"
                  className="ml-0.5 inline-flex items-center gap-1 rounded bg-indigo-500/35 px-1.5 py-0.5 text-[10px] font-bold text-indigo-100"
                >
                  <ClipboardCheck className="h-3 w-3" />
                  <span className="hidden lg:inline">Instructeur</span>
                  <span>×2</span>
                </span>
              )}
            </div>
          )}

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
              syncUiNow();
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
                    <AlertTriangle
                      className={`h-3.5 w-3.5 shrink-0 ${
                        lineDisruption.severity === 'CRITICAL' ? 'text-rose-300' : 'text-amber-300'
                      }`}
                    />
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
                        ? `QUAI : ${
                            tram.activeCab === 'B'
                              ? (atPlatformStation.oppositePlatformPassengers ?? 0)
                              : atPlatformStation.platformPassengers
                          } VOY. · À BORD : ${tram.passengerCount}`
                        : 'STATION'}
                    </div>
                    {(() => {
                      const blockedLen =
                        (tram.blockedDoorIndices?.length ?? 0) > 0
                          ? tram.blockedDoorIndices!.length
                          : tram.blockedDoorIndex !== null
                            ? 1
                            : 0;
                      const showBanner =
                        blockedLen > 0 ||
                        tram.doorForceCloseNeeded ||
                        tram.doorCloseSlowed ||
                        tram.doorManualFixNeeded ||
                        tram.doorBlockMode === 'JAMMED';
                      if (!showBanner) return null;
                      const sideTag = tram.blockedDoorSide === 'LEFT' ? 'G' : 'D';
                      const label =
                        blockedLen > 1
                          ? `Portes bloquées (${sideTag})`
                          : blockedLen === 1 || tram.doorForceCloseNeeded || tram.doorManualFixNeeded || tram.doorBlockMode === 'JAMMED'
                            ? `Porte bloquée (${sideTag})`
                            : 'Affluence : fermeture ralentie';
                      return (
                        <div
                          className={`pointer-events-none absolute bottom-2 left-2 rounded border px-1.5 py-0.5 text-[9px] font-bold ${
                            tram.doorBlockMode === 'JAMMED'
                              ? 'border-red-400/60 bg-red-950/90 text-red-200'
                              : 'border-amber-400/50 bg-amber-950/90 text-amber-200'
                          }`}
                        >
                          {label}
                        </div>
                      );
                    })()}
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
                        ((tram.blockedDoorIndices?.includes(idx) ?? false) ||
                          tram.blockedDoorIndex === idx) &&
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
              className={`pointer-events-none absolute left-1/2 top-3 z-30 -translate-x-1/2 rounded-lg border px-3.5 py-1.5 text-xs font-semibold shadow-lg ${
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
                    requestUiSync();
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
                    requestUiSync();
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
                    requestUiSync();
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
                    requestUiSync();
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

          {/* Check-list prise de service au dépôt (Carrière) */}
          {careerMission &&
            careerTracker.isDepotMission &&
            !careerTracker.depotChecklistComplete &&
            snapshot.status === 'RUNNING' && (
              <div className="pointer-events-auto absolute left-3 top-3 z-20 w-[236px] rounded-xl border border-sky-400/55 bg-[#0B1117]/92 p-3 shadow-xl">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-sky-300">
                    <ClipboardCheck className="h-3.5 w-3.5" />
                    Check-list dépôt
                  </div>
                  <span className="font-mono-tabular text-[10px] font-semibold text-slate-400">
                    {
                      Object.values(careerTracker.depotChecklist).filter(Boolean)
                        .length
                    }
                    /4
                  </span>
                </div>
                <div className="space-y-1.5 text-xs">
                  {(
                    [
                      { key: 'pantograph', label: 'Pantographe / 750V' },
                      { key: 'brakeTest', label: 'Test de frein' },
                      { key: 'gong', label: 'Essai gong' },
                      { key: 'saeiv', label: 'Contrôle SAEIV' },
                    ] as const
                  ).map((item) => {
                    const done = careerTracker.depotChecklist[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          audioEngine.init();
                          if (item.key === 'pantograph' && !tram.powered) {
                            engine.powerOnTram();
                          } else if (item.key === 'gong') {
                            engine.ringGong();
                            careerTracker.notifyGongPressed();
                          } else if (item.key === 'saeiv') {
                            setSaeivFocusSeq((n) => n + 1);
                          }
                          careerTracker.markDepotCheckItem(item.key);
                          requestUiSync();
                        }}
                        className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition ${
                          done
                            ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
                            : 'border-slate-700 bg-slate-900/80 text-slate-200 hover:border-sky-400/60'
                        }`}
                      >
                        <span>{item.label}</span>
                        <CheckCircle2
                          className={`h-3.5 w-3.5 shrink-0 ${
                            done ? 'text-emerald-400' : 'text-slate-600'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

          {/* Bandeau discret de démarrage Relève à quai */}
          {careerMission &&
            careerTracker.isReliefMission &&
            isWalking &&
            telemetry.distanceKm < 0.05 && (
              <div className="pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-xl border border-indigo-400/60 bg-indigo-950/90 px-3.5 py-2 text-xs font-semibold text-indigo-100 shadow-lg">
                Relève à quai · Montez en cabine pour reprendre le service
              </div>
            )}

          {/* Interface Marche / Mode libre / SIEL / Changement de cabine */}
          {isWalking && (
            <WalkingControls
              walk={walk}
              activeCab={tram.activeCab}
              doorManualTarget={snapshot.doorManualTarget}
              interactAction={interactAction}
              lineId={snapshot.lineId}
              nearbyStationSiel={nearbyStationSiel}
              behindQueueCount={behindQueueCount}
              closestBehindDistanceM={closestBehindDistanceM}
              stations={stations}
              onWalkInput={(fwd, strafe) => engine.setWalkInput(fwd, strafe)}
              onInteract={() => {
                engine.interactWalk();
                requestUiSync();
              }}
              onToggleSit={() => {
                engine.toggleSitWalk();
                requestUiSync();
              }}
              onOpenSandbox={() => setShowSandboxModal(true)}
              onTeleportWalk={(idx) => {
                engine.teleportWalkToStation(idx);
                requestUiSync();
              }}
              onReturnToDrive={() => {
                engine.sitBackInCab();
                requestUiSync();
              }}
              onToggleCabDoor={(cab) => {
                audioEngine.init();
                engine.toggleCabBulkheadDoor(cab);
                requestUiSync();
              }}
              cabDoorOpen={
                tram.activeCab === 'A'
                  ? Boolean(tram.cabADoorOpen)
                  : Boolean(tram.cabBDoorOpen)
              }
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
                requestUiSync();
              }}
              onEmergencyBrake={() => {
                engine.triggerEmergencyBrake('Freinage d’urgence conducteur');
                requestUiSync();
              }}
              onReleaseEmergency={() => {
                engine.releaseEmergencyBrake();
                requestUiSync();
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
                blockedDoorIndices={tram.blockedDoorIndices}
                blockedDoorSide={tram.blockedDoorSide}
                doorBlockMode={tram.doorBlockMode}
                isDualis={isT14}
                onToggleCabDoor={(side) => {
                  audioEngine.init();
                  triggerHaptic('CONTROL');
                  engine.toggleSingleCabDoor(side);
                  requestUiSync();
                }}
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
                  {terminusStation ? terminusStation.name : (snapshot.lineShortCode ?? 'T9')}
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
              careerTracker.notifySaeivChecked();
              engine.playCustomAnnouncement(presetId);
              requestUiSync();
            }}
            onResolveIncident={(optionId) => {
              audioEngine.init();
              careerTracker.notifySaeivChecked();
              engine.resolveRadioIncident(optionId);
              requestUiSync();
            }}
            onCallPcc={() => {
              audioEngine.init();
              careerTracker.notifySaeivChecked();
              engine.callPcc();
              requestUiSync();
            }}
            onRequestPriority={() => {
              audioEngine.init();
              careerTracker.notifySaeivChecked();
              engine.requestSignalPriorityFromPcc();
              requestUiSync();
            }}
            onReportCrowd={() => {
              audioEngine.init();
              engine.reportCrowdToPcc();
              requestUiSync();
            }}
            onAckPccHold={() => {
              audioEngine.init();
              engine.acknowledgePccHold();
              requestUiSync();
            }}
            onDismissPccPaceNotice={() => {
              engine.dismissSaeivPaceNotice();
              requestUiSync();
            }}
            onAccidentEvacuate={() => {
              audioEngine.init();
              engine.startAccidentEvacuation();
              requestUiSync();
            }}
            onAccidentChooseRemoval={(mode) => {
              audioEngine.init();
              engine.chooseAccidentRemoval(mode);
              requestUiSync();
            }}
            onAccidentClear={() => {
              audioEngine.init();
              engine.completeAccidentClearance();
              requestUiSync();
            }}
            onAccidentCancelHlp={() => {
              engine.cancelAccidentHlpMode();
              requestUiSync();
            }}
            onSetServiceMode={(mode) => {
              audioEngine.init();
              engine.setPlayerServiceMode(mode);
              requestUiSync();
            }}
            onCollisionCallPcc={() => {
              audioEngine.init();
              engine.callPccForCollision();
              requestUiSync();
            }}
            onCollisionAnnounce={() => {
              audioEngine.init();
              engine.announceCollision();
              requestUiSync();
            }}
            onCollisionCut750v={() => {
              audioEngine.init();
              engine.cut750vForCollision();
              requestUiSync();
            }}
            onCollisionFinishMission={() => {
              engine.finishCollisionMission();
              requestUiSync();
            }}
            onToggleCabBulkheadDoor={(cab) => {
              audioEngine.init();
              engine.toggleCabBulkheadDoor(cab);
              requestUiSync();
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
                      requestUiSync();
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
                      requestUiSync();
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
                      requestUiSync();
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
                  requestUiSync();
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
                  requestUiSync();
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
                  requestUiSync();
                }}
                onContextMenu={(e) => e.preventDefault()}
                className={`col-span-2 flex min-h-[54px] touch-none select-none flex-col items-center justify-center gap-0.5 rounded-lg border px-1.5 text-[11px] font-semibold transition active:scale-95 ${
                  tram.doorBlockMode === 'JAMMED' || tram.doorManualFixNeeded
                    ? 'border-red-400 bg-red-600/30 text-red-100'
                    : (tram.blockedDoorIndices?.length ?? 0) > 0 ||
                        tram.blockedDoorIndex !== null ||
                        tram.doorForceCloseNeeded ||
                        tram.doorBlockMode === 'FORCED_TRYING'
                      ? 'border-orange-400 bg-orange-500/25 text-orange-100'
                      : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
                }`}
              >
                <ShieldAlert className="h-4 w-4 text-orange-300" />
                <span className="leading-tight">Forcer ferm.</span>
                <span className="text-[9px] font-normal text-slate-400">
                  Verrouiller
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
                    requestUiSync();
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
                    requestUiSync();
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
                  requestUiSync();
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
                careerTracker.notifyGongPressed();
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
                requestUiSync();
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
                requestUiSync();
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
                requestUiSync();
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

            {isT14 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('CONTROL');
                    engine.toggleVoltageMode();
                    requestUiSync();
                  }}
                  className={`flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-0.5 rounded-lg border px-2 text-[10px] font-bold transition active:scale-95 ${
                    tram.voltageMode === '750V'
                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                      : 'border-teal-400 bg-teal-500/20 text-teal-200'
                  }`}
                  title="Basculer l'alimentation Bi-mode 25 kV / 750 V"
                >
                  <span className="font-mono-tabular text-[11px]">
                    {tram.voltageMode === '750V' ? '750 V' : '25 kV'}
                  </span>
                  <span className="text-[9px] opacity-80">Tension</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('CONTROL');
                    engine.resetCircuitBreaker();
                    requestUiSync();
                  }}
                  className={`flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-0.5 rounded-lg border px-2 text-[10px] font-bold transition active:scale-95 ${
                    tram.djTripped
                      ? 'animate-pulse border-red-400 bg-red-600/35 text-red-100'
                      : 'border-slate-700 bg-slate-800/75 text-emerald-300 hover:bg-slate-700'
                  }`}
                  title="Réarmer le disjoncteur principal (DJ)"
                >
                  <span className="font-mono-tabular text-[11px]">
                    {tram.djTripped ? 'DJ OFF' : 'DJ OK'}
                  </span>
                  <span className="text-[9px] opacity-80">Réarmer</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('CONTROL');
                    engine.togglePmrRamp();
                    requestUiSync();
                  }}
                  className={`flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-0.5 rounded-lg border px-2 text-[10px] font-bold transition active:scale-95 ${
                    (tram.pmrRampState ?? 'RETRACTED') !== 'RETRACTED'
                      ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                      : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
                  }`}
                  title="Déployer ou rentrer la palette PMR (porte 1)"
                >
                  <span className="font-mono-tabular text-[10px]">
                    {(tram.pmrRampState ?? 'RETRACTED') === 'DEPLOYED'
                      ? 'PMR OUT'
                      : (tram.pmrRampState ?? 'RETRACTED') === 'RETRACTED'
                        ? 'PMR IN'
                        : 'PMR…'}
                  </span>
                  <span className="text-[9px] opacity-80">Palette</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('CONTROL');
                    engine.toggleDefogger();
                    requestUiSync();
                  }}
                  className={`flex min-h-[54px] min-w-[66px] flex-col items-center justify-center gap-0.5 rounded-lg border px-2 text-[10px] font-bold transition active:scale-95 ${
                    tram.defoggerOn
                      ? 'border-sky-400 bg-sky-500/25 text-sky-100'
                      : 'border-slate-700 bg-slate-800/75 text-slate-200 hover:bg-slate-700'
                  }`}
                  title="Activer / couper le désembuage du pare-brise"
                >
                  <span className="font-mono-tabular text-[10px]">
                    {Math.round((tram.windshieldFog ?? 0) * 100)}%
                  </span>
                  <span className="text-[9px] opacity-80">Désemb.</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('CONTROL');
                    const cur = tram.cruiseControlKmh ?? null;
                    const next = cur === null ? 40 : cur === 40 ? 70 : cur === 70 ? 100 : null;
                    engine.setCruiseControlKmh(next);
                    requestUiSync();
                  }}
                  className={`flex min-h-[54px] min-w-[62px] flex-col items-center justify-center gap-0.5 rounded-lg border px-2 text-[10px] font-bold transition active:scale-95 ${
                    tram.cruiseControlKmh
                      ? 'border-indigo-400 bg-indigo-500/25 text-indigo-100'
                      : 'border-slate-700 bg-slate-800/75 text-slate-300 hover:bg-slate-700'
                  }`}
                  title="Vitesse Imposée (VI) : Off / 40 / 70 / 100 km/h"
                >
                  <span className="font-mono-tabular text-[11px]">
                    {tram.cruiseControlKmh ? `${tram.cruiseControlKmh}` : 'OFF'}
                  </span>
                  <span className="text-[9px] opacity-80">VI km/h</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('CONTROL');
                    engine.toggleHighBeams();
                    requestUiSync();
                  }}
                  className={`flex min-h-[54px] min-w-[62px] flex-col items-center justify-center gap-0.5 rounded-lg border px-2 text-[10px] font-bold transition active:scale-95 ${
                    tram.highBeamsOn
                      ? 'border-yellow-300 bg-yellow-400/25 text-yellow-100'
                      : 'border-slate-700 bg-slate-800/75 text-slate-300 hover:bg-slate-700'
                  }`}
                  title="Feux de route (Plein phare)"
                >
                  <span className="text-[10px] font-bold">
                    {tram.highBeamsOn ? 'ROUTE' : 'CROIS.'}
                  </span>
                  <span className="text-[9px] opacity-80">Faisceau</span>
                </button>
              </>
            )}

            {/* VACMA Dead-Man Vigilance / Signal d'alarme voyageurs */}
            <button
              type="button"
              onClick={() => {
                audioEngine.init();
                triggerHaptic('CONTROL');
                engine.acknowledgeVacma();
                requestUiSync();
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
                requestUiSync();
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
          onTriggerSwitchFault={() => {
            engine.triggerManualSwitchFault();
            requestUiSync();
          }}
          onSetTimeScale={(scale) => {
            engine.setSandboxTimeScale(scale);
            requestUiSync();
          }}
          onSetTimeOfDayMinute={(minute) => {
            engine.setTimeOfDayMinute(minute);
            requestUiSync();
          }}
          onSetWeather={(mode) => {
            engine.setWeatherMode(mode);
            requestUiSync();
          }}
          onUpdateSandbox={(partial) => {
            engine.setSandboxSettings(partial);
            requestUiSync();
          }}
          onTeleportTram={(idx) => {
            engine.teleportTramToStation(idx);
            requestUiSync();
          }}
          onTeleportWalk={(idx) => {
            engine.teleportWalkToStation(idx);
            requestUiSync();
          }}
          onSwitchCab={(cab) => {
            engine.switchActiveCabFree(cab);
            requestUiSync();
          }}
          onSpawnAiTram={(kind) => {
            engine.spawnExtraAiTram(kind);
            requestUiSync();
          }}
          onSpawnIncident={(kind) => {
            engine.spawnSandboxIncident(kind);
            requestUiSync();
          }}
          onClearAllIncidents={() => {
            engine.clearAllSandboxIncidents();
            requestUiSync();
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
            requestUiSync();
          }}
          onSetHeadwayOverride={(headwayMin) => {
            engine.setHeadwayOverride(headwayMin);
            requestUiSync();
          }}
          onDispatchOrly={() => {
            engine.pccManualDispatchOrly();
            requestUiSync();
          }}
          onSetProvisionalTerminus={(stationId) => {
            engine.pccManualSetProvisionalTerminus(stationId);
            requestUiSync();
          }}
          onForceEqualize={() => {
            engine.pccManualForceEqualize();
            requestUiSync();
          }}
          onHoldOrReleaseTram={(tramId, action) => {
            engine.pccManualHoldOrReleaseTram(tramId, action);
            requestUiSync();
          }}
          onSetTramPace={(tramId, mode) => {
            engine.pccManualSetTramPace(tramId, mode);
            requestUiSync();
          }}
          onSetTramProvisionalTerminus={(tramId, stationId) => {
            engine.pccManualSetTramProvisionalTerminus(tramId, stationId);
            requestUiSync();
          }}
          onSkipNextStop={(tramId) => {
            engine.pccManualSkipNextStop(tramId);
            requestUiSync();
          }}
          onSendToOrlyDepot={(tramId) => {
            engine.pccManualSendToOrlyDepot(tramId);
            requestUiSync();
          }}
          onToggleTrafficInterruption={() => {
            engine.pccManualToggleTrafficInterruption();
            requestUiSync();
          }}
          onToggleLocalInterruption={() => {
            engine.pccManualToggleLocalInterruption();
            requestUiSync();
          }}
          onClearDisruptions={() => {
            engine.pccManualClearDisruptions();
            requestUiSync();
          }}
          onToggleAutoRegulation={() => {
            engine.togglePccAutoRegulation();
            requestUiSync();
          }}
          onUpdateSandbox={(partial) => {
            engine.setSandboxSettings(partial);
            requestUiSync();
          }}
          onDebugTramAction={(tramId, action) => {
            engine.pccDebugTramAction(tramId, action);
            requestUiSync();
          }}
          onDebugResetAllSignals={() => {
            engine.pccDebugResetAllSignals();
            requestUiSync();
          }}
          onSetPlayerServiceMode={(mode) => {
            audioEngine.init();
            engine.setPlayerServiceMode(mode);
            requestUiSync();
          }}
          onToggleStationSectionInterruption={(stationId) => {
            engine.pccToggleStationSectionInterruption(stationId);
            requestUiSync();
          }}
          onSetStationClosed={(stationId, closed) => {
            engine.pccSetStationClosed(stationId, closed);
            requestUiSync();
          }}
          onStationHoldAction={(stationId, action) => {
            engine.pccStationHoldAction(stationId, action);
            requestUiSync();
          }}
          onStationSignalControl={(stationId, mode) => {
            engine.pccStationSignalControl(stationId, mode);
            requestUiSync();
          }}
          onStationCrowdAction={(stationId, action, direction) => {
            engine.pccStationCrowdAction(stationId, action, direction);
            requestUiSync();
          }}
          onStationAnnouncement={(stationId, preset) => {
            engine.pccStationAnnouncement(stationId, preset);
            requestUiSync();
          }}
          onStationIncidentAction={(stationId, kind) => {
            engine.pccStationIncidentAction(stationId, kind);
            requestUiSync();
          }}
          onTramExtraAction={(tramId, action) => {
            engine.pccTramExtraAction(tramId, action);
            requestUiSync();
          }}
        />
      )}

      {/* Pause / End of Line Summary Modal */}
      {(snapshot.status === 'PAUSED' || snapshot.status === 'FINISHED') && (
        <MissionSummaryModal
          snapshot={snapshot}
          isPause={snapshot.status === 'PAUSED'}
          careerEvaluation={careerMission ? careerTracker.evaluation : null}
          onResume={() => {
            engine.status = 'RUNNING';
            syncUiNow();
          }}
          onRestart={handleRestart}
          onBackToMenu={onExitToBriefing}
        />
      )}
    </div>
  );
};
