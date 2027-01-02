import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CloudRain,
  Compass,
  Flag,
  LogOut,
  Megaphone,
  Pause,
  Power,
  PowerOff,
  Radio,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { CabViewRenderer } from '../renderers/CabViewRenderer';
import { audioEngine } from '../sim/audioEngine';
import { isCabLookOffCenter } from '../sim/cabPerspectiveMath';
import {
  commandToManipulatorV,
  computeQuadHomographyMatrix3d,
  getCab3dGeometry,
  MANIPULATOR_HANDLE_HEIGHT_M,
  manipulatorVToCommand,
  projectCabPoint,
  raycastCabControls,
  raycastManipulatorDrag,
  type Cab3dControlId,
} from '../sim/cab3dScene';
import { cycleRotaryIndex } from '../sim/cabPerspectiveMath';
import { computeDriverMicroMotion } from '../sim/immersionPhysics';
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
import { SAEIVPanel } from './SAEIVPanel';
import { MissionSummaryModal } from './MissionSummaryModal';
import { PccControlModal } from './PccControlModal';
import { SandboxModal } from './SandboxModal';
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
  const offscreenSideCamRef = useRef<HTMLCanvasElement | null>(null);
  const saeivOverlayRef = useRef<HTMLDivElement | null>(null);
  const lookOffCenterRef = useRef(false);
  const [cabOffCenter, setCabOffCenter] = useState(false);
  const cabRendererRef = useRef(new CabViewRenderer());
  const activeManipPointerRef = useRef<number | null>(null);
  const manipDragStateRef = useRef<{
    grabbedElevated: boolean;
    startClientY: number;
    startV: number;
    fullStrokePx: number;
    didTriggerEmg: boolean;
  }>({
    grabbedElevated: false,
    startClientY: 0,
    startV: 0.445,
    fullStrokePx: 145,
    didTriggerEmg: false,
  });
  const manipPreviewHoldUntilRef = useRef(0);
  const activePressTimerRef = useRef<number | null>(null);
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
  const [showSaeivModal, setShowSaeivModal] = useState(false);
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
          }
        }
      });
      if (cabCanvasRef.current) resizeObs.observe(cabCanvasRef.current);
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
    cabElForCtx?.addEventListener('contextlost', handleContextLost);
    cabElForCtx?.addEventListener('contextrestored', handleContextRestored);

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
          if (engine.tram.controlMode === 'DRIVING') {
            const offCenter = isCabLookOffCenter(engine.cabLookYaw, engine.cabLookPitch);
            if (offCenter !== lookOffCenterRef.current) {
              lookOffCenterRef.current = offCenter;
              setCabOffCenter(offCenter);
            }
          }
          // Libère la prévisualisation locale dès que le Web Worker a rattrapé la commande (zéro snap-back)
          const rSync = cabRendererRef.current;
          if (!rSync.cab3dManipDragging && rSync.cab3dManipPreviewCmd !== null) {
            const matched = Math.abs(engine.tram.throttleCommand - rSync.cab3dManipPreviewCmd) < 0.04;
            if (matched || now >= manipPreviewHoldUntilRef.current) {
              rSync.cab3dManipPreviewCmd = null;
            }
          }
          // Verrouille l'ancien SAEIV interactif sur les 4 coins 3D exacts de l'écran droit (zéro setState !)
          const saeivEl = saeivOverlayRef.current;
          const cam3d = cabRendererRef.current.lastCab3dCamera;
          if (saeivEl) {
            if (engine.tram.controlMode !== 'DRIVING' || !cam3d) {
              saeivEl.style.visibility = 'hidden';
            } else {
              const q = getCab3dGeometry().saeivScreenQuad;
              const p0 = projectCabPoint(q.p0, cam3d);
              const p1 = projectCabPoint(q.p1, cam3d);
              const p2 = projectCabPoint(q.p2, cam3d);
              const p3 = projectCabPoint(q.p3, cam3d);
              if (p0 && p1 && p2 && p3) {
                const mat = computeQuadHomographyMatrix3d(420, 174, [p0, p1, p2, p3]);
                if (mat) {
                  saeivEl.style.transform = mat;
                  saeivEl.style.visibility = 'visible';
                } else {
                  saeivEl.style.visibility = 'hidden';
                }
              } else {
                saeivEl.style.visibility = 'hidden';
              }
            }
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
        if (renderMirrorThisFrame && typeof document !== 'undefined') {
          lastMirrorRenderMs = now;
          if (!offscreenSideCamRef.current) {
            const oc = document.createElement('canvas');
            oc.width = 320;
            oc.height = 200;
            offscreenSideCamRef.current = oc;
          }
          const sideCanvas = offscreenSideCamRef.current;
          const sideCtx = sideCanvas.getContext('2d', { alpha: false });
          if (sideCtx) {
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
            cabRendererRef.current.cab3dMirrorSideMode = override;
            cabRendererRef.current.cab3dActiveMirrorSide = side;
            cabRendererRef.current.cab3dSideCamCanvas = sideCanvas;
            try {
              cabRendererRef.current.renderSideDoorCamera(
                sideCtx,
                sideCanvas.width,
                sideCanvas.height,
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
      window.removeEventListener(FPS_EVENT_NAME, handleFpsChanged);
      window.removeEventListener(FOV_EVENT_NAME, handleFovChanged);
      window.removeEventListener('resize', updateViewportMetrics);
      resizeObs?.disconnect();
      if (lookRafRef.current !== null) {
        cancelAnimationFrame(lookRafRef.current);
        lookRafRef.current = null;
      }
      if (activePressTimerRef.current !== null) {
        window.clearTimeout(activePressTimerRef.current);
        activePressTimerRef.current = null;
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

  // Synchronise directement les données d'affichage vers le moteur de rendu cabine 3D (zéro setState)
  const rendererForSync = cabRendererRef.current;
  rendererForSync.cab3dCurrentSpeedLimitKmh = currentSpeedLimitKmh;
  rendererForSync.cab3dApproxScheduleMin = approxScheduleMin;
  rendererForSync.cab3dApproxScheduleStr = approxScheduleStr;
  rendererForSync.cab3dDistToStationM = distToStationM;
  rendererForSync.cab3dIsDockedAtPlatform = isDockedAtPlatform;
  rendererForSync.cab3dExpectedPlatformSide = expectedPlatformSide;
  rendererForSync.cab3dTerminusName = terminusStation
    ? terminusStation.name
    : (snapshot.lineShortCode ?? 'T9');

  const triggerCab3dControl = (id: Cab3dControlId) => {
    audioEngine.init();
    const r = cabRendererRef.current;
    r.cab3dPressedControlId = id;
    if (activePressTimerRef.current !== null) {
      window.clearTimeout(activePressTimerRef.current);
    }
    activePressTimerRef.current = window.setTimeout(() => {
      cabRendererRef.current.cab3dPressedControlId = null;
    }, 150);

    switch (id) {
      case 'MANIP_NEUTRAL':
        triggerHaptic('NEUTRAL');
        engine.setThrottleCommand(0);
        break;
      case 'REVERSER': {
        const vals: Array<'AR' | 'N' | 'AV'> = ['AR', 'N', 'AV'];
        const cur = vals.indexOf(engine.tram.reverserPosition ?? 'AV');
        engine.setReverserPosition(vals[cycleRotaryIndex(cur < 0 ? 2 : cur, vals.length, 1)]);
        triggerHaptic('CONTROL');
        break;
      }
      case 'CAB_LIGHT': {
        const next = ((engine.tram.cabLightLevel ?? 1) + 1) % 3 as 0 | 1 | 2;
        engine.setCabLightLevel(next);
        triggerHaptic('CONTROL');
        break;
      }
      case 'SALOON_LIGHT': {
        const next = ((engine.tram.saloonLightLevel ?? 2) + 1) % 3 as 0 | 1 | 2;
        engine.setSaloonLightLevel(next);
        triggerHaptic('CONTROL');
        break;
      }
      case 'HVAC': {
        const modes: Array<'OFF' | 'VENT' | 'AC' | 'HEAT'> = ['OFF', 'VENT', 'AC', 'HEAT'];
        const idx = modes.indexOf(engine.tram.hvacMode ?? 'OFF');
        engine.setHvacMode(modes[cycleRotaryIndex(idx < 0 ? 0 : idx, modes.length, 1)]);
        triggerHaptic('CONTROL');
        break;
      }
      case 'DOOR_LEFT':
        engine.pressDoorSide('LEFT');
        triggerHaptic('CONTROL');
        break;
      case 'DOOR_RIGHT':
        engine.pressDoorSide('RIGHT');
        triggerHaptic('CONTROL');
        break;
      case 'DOOR_FORCE_CLOSE':
        engine.forceCloseDoors();
        triggerHaptic('VALIDATION');
        break;
      case 'DOOR_OPEN_MODE':
        engine.toggleDoorOpenMode();
        triggerHaptic('CONTROL');
        break;
      case 'DOOR_AUTO_CLOSE':
        engine.toggleDoorAutoClose();
        triggerHaptic('CONTROL');
        break;
      case 'DOOR_FORCE_OPEN':
        engine.forceOpenSideDoors(expectedPlatformSide === 'LEFT' ? 'LEFT' : 'RIGHT');
        triggerHaptic('VALIDATION');
        break;
      case 'SANDING':
        engine.toggleSanding();
        triggerHaptic('CONTROL');
        break;
      case 'WIPER':
        engine.cycleWipers();
        triggerHaptic('CONTROL');
        break;
      case 'WASHER':
        engine.triggerWasherPulse();
        triggerHaptic('CONTROL');
        break;
      case 'DEFOGGER':
        engine.toggleDefogger();
        triggerHaptic('CONTROL');
        break;
      case 'HEADLIGHTS':
        engine.toggleHeadlights();
        triggerHaptic('CONTROL');
        break;
      case 'HIGH_BEAMS':
        engine.toggleHighBeams();
        triggerHaptic('CONTROL');
        break;
      case 'VACMA':
        engine.acknowledgeVacma();
        triggerHaptic('VALIDATION');
        break;
      case 'RADIO':
        careerTracker.notifySaeivChecked();
        setShowSaeivModal(true);
        setSaeivFocusSeq((n) => n + 1);
        triggerHaptic('INTERFACE');
        break;
      case 'SAEIV_SCREEN':
        careerTracker.notifySaeivChecked();
        setShowSaeivModal(true);
        triggerHaptic('INTERFACE');
        break;
      case 'CENTER_SCREEN':
        triggerHaptic('INTERFACE');
        break;
      case 'VI_15':
        engine.setCruiseControlKmh(15);
        triggerHaptic('CONTROL');
        break;
      case 'VI_20':
        engine.setCruiseControlKmh(20);
        triggerHaptic('CONTROL');
        break;
      case 'VI_40':
        engine.setCruiseControlKmh(40);
        triggerHaptic('CONTROL');
        break;
      case 'VI_OFF':
        engine.setCruiseControlKmh(null);
        triggerHaptic('CONTROL');
        break;
      case 'HORN':
        engine.soundHorn();
        triggerHaptic('HORN');
        break;
      case 'GONG':
        engine.ringGong();
        careerTracker.notifyGongPressed();
        triggerHaptic('CONTROL');
        break;
      case 'FU':
        if (engine.tram.isEmergencyBrake) {
          engine.releaseEmergencyBrake();
        } else {
          engine.triggerEmergencyBrake('Freinage d’urgence conducteur');
        }
        triggerHaptic('EMERGENCY');
        break;
      case 'T14_VOLTAGE':
        engine.toggleVoltageMode();
        triggerHaptic('CONTROL');
        break;
      case 'T14_DJ':
        engine.resetCircuitBreaker();
        triggerHaptic('CONTROL');
        break;
      case 'T14_PMR':
        engine.togglePmrRamp();
        triggerHaptic('CONTROL');
        break;
      case 'MIRROR_MODE':
        setMirrorSideOverride((prev) =>
          prev === 'AUTO' ? 'LEFT' : prev === 'LEFT' ? 'RIGHT' : 'AUTO'
        );
        triggerHaptic('INTERFACE');
        break;
      default:
        break;
    }
    requestUiSync();
  };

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
            data-testid="cab-3d-canvas"
            data-throttle={tram.throttleCommand.toFixed(2)}
            data-speed={tram.speedKmh.toFixed(1)}
            data-emg={tram.isEmergencyBrake ? '1' : '0'}
            className={`block h-full w-full ${isWalking ? 'cursor-grab active:cursor-grabbing' : 'cursor-move'}`}
            onPointerDown={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const sx = e.clientX - rect.left;
              const sy = e.clientY - rect.top;
              const r = cabRendererRef.current;
              const cam3d = r.lastCab3dCamera;
              if (!isWalking && cam3d) {
                const curCmd = r.cab3dManipPreviewCmd ?? engine.tram.throttleCommand;
                const hit = raycastCabControls(
                  sx,
                  sy,
                  cam3d,
                  engine.lineId === 'T14',
                  { throttleCommand: curCmd, isEmergencyBrake: engine.tram.isEmergencyBrake }
                );
                if (hit) {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  if (hit.controlId === 'MANIPULATOR') {
                    activeManipPointerRef.current = e.pointerId;
                    r.cab3dManipDragging = true;
                    const geom = getCab3dGeometry();
                    const grabbedElevated = hit.worldPoint.y > geom.manipulatorSlotQuad.p0.y + 0.02;
                    const curV = commandToManipulatorV(curCmd, engine.tram.isEmergencyBrake);
                    const pTop = projectCabPoint(
                      {
                        x: (geom.manipulatorSlotQuad.p0.x + geom.manipulatorSlotQuad.p1.x) * 0.5,
                        y: (geom.manipulatorSlotQuad.p0.y + geom.manipulatorSlotQuad.p1.y) * 0.5 + MANIPULATOR_HANDLE_HEIGHT_M,
                        z: (geom.manipulatorSlotQuad.p0.z + geom.manipulatorSlotQuad.p1.z) * 0.5,
                      },
                      cam3d
                    );
                    const pBot = projectCabPoint(
                      {
                        x: (geom.manipulatorSlotQuad.p2.x + geom.manipulatorSlotQuad.p3.x) * 0.5,
                        y: (geom.manipulatorSlotQuad.p2.y + geom.manipulatorSlotQuad.p3.y) * 0.5 + MANIPULATOR_HANDLE_HEIGHT_M,
                        z: (geom.manipulatorSlotQuad.p2.z + geom.manipulatorSlotQuad.p3.z) * 0.5,
                      },
                      cam3d
                    );
                    const projectedSpan = pTop && pBot ? Math.abs(pBot.y - pTop.y) : 68;
                    const fullStrokePx = Math.max(120, Math.min(175, projectedSpan * 2.1));
                    manipDragStateRef.current = {
                      grabbedElevated,
                      startClientY: e.clientY,
                      startV: curV,
                      fullStrokePx,
                      didTriggerEmg: engine.tram.isEmergencyBrake,
                    };
                    if (!grabbedElevated) {
                      const drag = raycastManipulatorDrag(sx, sy, cam3d, 0, 0);
                      if (drag) {
                        r.cab3dManipPreviewCmd = drag.command;
                        manipPreviewHoldUntilRef.current = performance.now() + 550;
                        if (drag.triggerEmergency) {
                          if (!manipDragStateRef.current.didTriggerEmg) {
                            manipDragStateRef.current.didTriggerEmg = true;
                            triggerHaptic('EMERGENCY');
                            engine.triggerEmergencyBrake('Freinage d’urgence manipulateur');
                          }
                        } else {
                          engine.setThrottleCommand(drag.command);
                        }
                        requestUiSync();
                      }
                    } else {
                      r.cab3dManipPreviewCmd = curCmd;
                      triggerHaptic('NOTCH');
                    }
                    return;
                  }
                  triggerCab3dControl(hit.controlId);
                  return;
                }
              }
              e.currentTarget.setPointerCapture(e.pointerId);
              lookPointerRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
            }}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const sx = e.clientX - rect.left;
              const sy = e.clientY - rect.top;
              const r = cabRendererRef.current;
              const cam3d = r.lastCab3dCamera;
              if (activeManipPointerRef.current === e.pointerId && cam3d) {
                const ms = manipDragStateRef.current;
                const drag = ms.grabbedElevated
                  ? manipulatorVToCommand(ms.startV + (e.clientY - ms.startClientY) / ms.fullStrokePx)
                  : raycastManipulatorDrag(sx, sy, cam3d, 0, 0);
                if (drag) {
                  r.cab3dManipPreviewCmd = drag.command;
                  if (drag.triggerEmergency) {
                    if (!ms.didTriggerEmg) {
                      ms.didTriggerEmg = true;
                      triggerHaptic('EMERGENCY');
                      engine.triggerEmergencyBrake('Freinage d’urgence manipulateur');
                    }
                  } else {
                    if (drag.command < 0 || !engine.tram.isEmergencyBrake) {
                      ms.didTriggerEmg = false;
                    }
                    engine.setThrottleCommand(drag.command);
                  }
                  requestUiSync();
                }
                return;
              }
              if (!lookPointerRef.current || lookPointerRef.current.id !== e.pointerId) {
                if (!isWalking && cam3d && e.pointerType === 'mouse') {
                  const hit = raycastCabControls(
                    sx,
                    sy,
                    cam3d,
                    engine.lineId === 'T14',
                    {
                      throttleCommand: r.cab3dManipPreviewCmd ?? engine.tram.throttleCommand,
                      isEmergencyBrake: engine.tram.isEmergencyBrake,
                    }
                  );
                  r.cab3dHoveredControlId = hit ? hit.controlId : null;
                  e.currentTarget.style.cursor = hit
                    ? hit.controlId === 'MANIPULATOR'
                      ? 'ns-resize'
                      : 'pointer'
                    : 'move';
                }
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
                  engine.adjustCabLook(dx * 0.0036, -dy * 0.0032);
                }
              });
            }}
            onPointerUp={(e) => {
              if (activeManipPointerRef.current === e.pointerId) {
                activeManipPointerRef.current = null;
                cabRendererRef.current.cab3dManipDragging = false;
                manipPreviewHoldUntilRef.current = performance.now() + 550;
                requestUiSync();
              }
              if (lookPointerRef.current?.id === e.pointerId) {
                lookPointerRef.current = null;
                lookDeltaRef.current.dx = 0;
                lookDeltaRef.current.dy = 0;
              }
            }}
            onPointerCancel={() => {
              activeManipPointerRef.current = null;
              cabRendererRef.current.cab3dManipDragging = false;
              manipPreviewHoldUntilRef.current = performance.now() + 200;
              lookPointerRef.current = null;
              lookDeltaRef.current.dx = 0;
              lookDeltaRef.current.dy = 0;
            }}
          />

          {/* Ancien SAEIV classique interactif encastré dans le plan 3D exact de l'écran droit */}
          {!isWalking && (
            <div
              ref={saeivOverlayRef}
              data-testid="saeiv-3d-overlay"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: '420px',
                height: '174px',
                transformOrigin: '0 0',
                visibility: 'hidden',
                willChange: 'transform',
              }}
              className="z-10 overflow-visible rounded-[6px]"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <SAEIVPanel
                snapshot={snapshot}
                focusPccTrigger={saeivFocusSeq}
                embeddedClassName="flex h-[174px] w-[420px] overflow-hidden rounded-[6px] border border-slate-700/80 bg-[#0B121B]"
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
              <button
                type="button"
                aria-label="Agrandir le SAEIV"
                title="Agrandir le terminal SAEIV"
                onClick={() => {
                  careerTracker.notifySaeivChecked();
                  setShowSaeivModal(true);
                }}
                className="absolute -top-[18px] right-0.5 z-20 flex h-[17px] items-center gap-1 rounded-t border border-b-0 border-sky-400/55 bg-slate-900/95 px-2 text-[9px] font-bold text-sky-200 hover:bg-sky-800/90"
              >
                <span>⤢</span>
                <span>Agrandir</span>
              </button>
            </div>
          )}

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

            </div>
          )}

          {/* Bouton discret Recentrer la tête (coin bas-droit, jamais recouvert par la check-list ou les alertes PCC) */}
          {!isWalking && cabOffCenter && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                engine.resetCabLook();
                lookOffCenterRef.current = false;
                setCabOffCenter(false);
                requestUiSync();
              }}
              className="pointer-events-auto absolute bottom-3 right-3 z-30 flex items-center gap-1.5 rounded-lg border border-sky-400/55 bg-[#0E1622]/92 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 shadow-lg transition hover:bg-slate-800 active:scale-95"
            >
              <Compass className="h-3.5 w-3.5 text-sky-400" />
              <span>Recentrer la tête</span>
            </button>
          )}

          {/* Alert / Infraction Toast */}
          {toast && (
            <div
              className={`pointer-events-none absolute left-1/2 top-2 z-30 max-w-[54vw] -translate-x-1/2 truncate rounded-lg border px-2.5 py-1 text-[10px] font-semibold shadow-lg lg:top-3 lg:max-w-xl lg:px-3.5 lg:py-1.5 lg:text-xs ${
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

          {/* Contrôles de manœuvre Terminus en cabine (dégagés du montant gauche, du pare-brise central et du pupitre) */}
          {showTerminusActionDock && (
            <div className="pointer-events-none absolute left-2 top-1.5 z-20 flex flex-wrap items-center gap-1.5 lg:left-[16%] lg:top-2.5 lg:gap-2">
              {canPowerOff && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    triggerHaptic('VALIDATION');
                    engine.powerOffTram();
                    requestUiSync();
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className="pointer-events-auto flex min-h-[42px] touch-none select-none items-center gap-2 rounded-xl border border-amber-400/70 bg-amber-950/92 px-4 py-2 text-xs font-bold text-amber-100 shadow-lg transition hover:bg-amber-900 active:scale-95"
                >
                  <PowerOff className="h-4 w-4 text-amber-300 pointer-events-none" />
                  <span>Éteindre le tram</span>
                </button>
              )}

              {canExitSeat && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    triggerHaptic('VALIDATION');
                    engine.standUpFromSeat();
                    requestUiSync();
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className={`pointer-events-auto flex min-h-[30px] touch-none select-none items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-bold text-white shadow-lg transition active:scale-95 lg:min-h-[42px] lg:gap-2 lg:rounded-xl lg:px-4 lg:py-2 lg:text-xs ${
                    tram.doorManualFixNeeded
                      ? 'border-orange-300 bg-orange-600 hover:bg-orange-500'
                      : 'border-sky-300 bg-[#0066CC] hover:bg-[#0077ED]'
                  }`}
                >
                  <LogOut className="h-3.5 w-3.5 pointer-events-none lg:h-4 lg:w-4" />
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
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    triggerHaptic('VALIDATION');
                    engine.powerOnTram();
                    requestUiSync();
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className="pointer-events-auto flex min-h-[42px] touch-none select-none items-center gap-2 rounded-xl border border-emerald-400 bg-emerald-700 px-4 py-2 text-xs font-bold text-white shadow-lg transition hover:bg-emerald-600 active:scale-95"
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
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    triggerHaptic('INTERFACE');
                    engine.finishMissionNow();
                    requestUiSync();
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className="pointer-events-auto flex min-h-[42px] touch-none select-none items-center gap-1.5 rounded-xl border border-slate-600 bg-[#0E1622]/90 px-3 py-2 text-xs font-semibold text-slate-200 shadow-lg transition hover:bg-slate-800 active:scale-95"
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
              <div className="pointer-events-auto absolute left-[92px] top-12 z-20 w-[224px] rounded-xl border border-sky-400/55 bg-[#0B1117]/92 p-2.5 shadow-xl lg:left-[136px] lg:top-3 lg:w-[236px] lg:p-3">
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

          {/* Live Radio PCC Dispatch Message (au-dessus du pare-brise central, dégagé du pupitre) */}
          {!isWalking &&
            pccMessage &&
            pccMessage.text.replace(/[:\s\-–—]/g, '').length > 6 && (
              <div className="pointer-events-none absolute left-1/2 top-11 z-20 flex w-[92%] max-w-xl -translate-x-1/2 items-center gap-2 rounded-lg border border-amber-400/50 bg-[#101824]/92 px-3 py-1.5 text-xs text-amber-100 shadow-lg">
                <Radio className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="line-clamp-2 font-semibold leading-snug">
                  {pccMessage.text}
                </span>
              </div>
            )}

          {/* Live Automated Passenger Announcement Subtitle Bar */}
          {!isWalking &&
            announcement &&
            (() => {
              const annElapsed = performance.now() - announcement.timestamp;
              const speechNow = audioEngine.getSpeechQueueSnapshot();
              const speechRunning = speechNow.isSpeaking || speechNow.pendingCount > 0;
              const estFallbackMs = Math.max(4500, Math.min(12000, announcement.text.length * 60 + 1800));
              const showBar =
                annElapsed < 22000 && (annElapsed < estFallbackMs || speechRunning);
              if (!showBar) return null;
              return (
                <div className="pointer-events-none absolute left-1/2 top-[34px] z-20 flex w-[54vw] max-w-lg -translate-x-1/2 items-center gap-1.5 rounded-lg border border-blue-500/40 bg-[#0B1117]/88 px-2.5 py-1 text-[10px] text-slate-100 shadow-lg lg:top-[76px] lg:w-[92%] lg:gap-2 lg:px-3 lg:py-1.5 lg:text-xs">
                  <Megaphone className="h-3 w-3 shrink-0 text-sky-400 lg:h-3.5 lg:w-3.5" />
                  <span className="truncate font-medium">{announcement.text}</span>
                </div>
              );
            })()}

          {/* Tiroir modal SAEIV ouvert uniquement au clic sur l'écran 3D SAEIV ou le bouton RADIO */}
          {!isWalking && showSaeivModal && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3"
              onPointerDown={(e) => {
                e.stopPropagation();
                if (e.target === e.currentTarget) setShowSaeivModal(false);
              }}
            >
              <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#0C1420] shadow-2xl">
                <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
                  <span className="text-xs font-bold uppercase tracking-wider text-sky-300">
                    Terminal SAEIV · Annonces & Radio PCC
                  </span>
                  <button
                    type="button"
                    aria-label="Fermer le SAEIV"
                    onClick={() => setShowSaeivModal(false)}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                  >
                    Fermer
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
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
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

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
          onDebugRecalculateSchedules={() => {
            engine.pccDebugRecalculateAllSchedules();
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
