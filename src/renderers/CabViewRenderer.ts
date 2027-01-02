import {
  ROUNDABOUT_CENTER_X,
  RoundaboutRampSample,
  evaluateDiagonalTurnoutX,
  evaluateOrlyDepotBranchX,
  evaluateOriginDiagonalTurnoutX,
  evaluateOriginTiroirBranchX,
  evaluateOriginTiroirCrossoverX,
  evaluateRoundaboutRampPoint,
  evaluateTerminusTiroirBranchX,
  evaluateTiroirCrossoverX,
  getOppositeTrackCenterOffsetAt,
  getRoundaboutLaneRadius,
  getSceneryAt,
  getSmoothCurvatureAt,
} from '../sim/t9LineData';
import {
  T14_COLORS,
  drawEsblyHub3D,
  drawT14CatenaryMast,
  drawT14DualisEndMask3D,
  drawT14InfogareBoard,
  drawT14LevelCrossing3D,
  drawT14SaloonPisTexture,
  drawT14ScenerySlice,
  drawT14Structure3D,
  getT14StationSignTexture,
} from './t14Renderer';
import { getSavedFovDeg } from '../sim/displaySettings';
import { formatSaloonPisDepartureLabel } from '../sim/doorSideAndPis';
import {
  computeDriverMicroMotion,
  computeTunnelFactor,
  getTunnelGeometryMetrics,
} from '../sim/immersionPhysics';
import { computeCabOverlayTransform, isCabMotionIdle } from '../sim/cabPerspectiveMath';
import { TramSimulationEngine } from '../sim/tramEngine';
import {
  AheadTram,
  DoorState,
  IntersectionState,
  OppositeTram,
  OrlyDepotSignal,
  ParallelVehicle,
  R17Aspect,
  RouteStation,
  SceneryTheme,
  StationArrivalEntry,
  StationSielInfo,
  T3aCrossingTram,
  TerminusSwitchAspect,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
  TrafficInterruptionElement,
  VisibleIncidentScene,
  WorkZoneState,
} from '../sim/types';

import { Camera3D, CameraOverride, CLOUD_PUFFS, NEAR_Z, ProjectedPoint, RainDrop } from './cab/cabTypes';
import { type SaloonPisInfo, getSurfacePatternsImpl, isSignalFrontFacingImpl, isSielBoardInViewportImpl, computeAiDoorOpeningImpl, subtractOpenDoorSpansImpl, getStationBannerTextureImpl, getWorldSignTextureImpl, getSielBoardTextureImpl, renderSaloonPisTextureImpl, drawTexturedQuadVerticalImpl, drawTexturedQuadCrossImpl, hasRoadIntersectionNearImpl, isInsideStationPlatformImpl, isTooCloseToSignalImpl, findSafeSignSImpl, buildBidirectionalCurveLookupImpl, buildBidirectionalGradeLookupImpl, createCameraImpl, appendClippedLineToPathImpl, drawClippedLineImpl, appendClippedQuadToPathImpl, drawClippedQuadImpl, drawClippedQuad4Impl, drawWorldBoxImpl, getTimeOfDayLightingImpl, shadeHexImpl } from './cab/cabPrimitives';
import { drawGroundRainSplashesImpl, projectSkyPointImpl, drawSkyImpl, drawVolumetricCloudsImpl, drawScenerySliceImpl, drawCyclistOnBikeLaneImpl, drawSidewalkPedestrianImpl, drawCatenaryMastImpl, drawSpeedSignImpl, drawTrackSignImpl, pushTerminusSceneryToItemsImpl, drawOrlyDepotYardImpl, drawWorkZoneMarkerImpl, drawParallelVehicleImpl } from './cab/skyAndSceneryRenderer';
import { pushT14PlatformToItemsImpl, pushPlatformToItemsImpl, getVisiblePlatformPassengerCountImpl } from './cab/stationsRenderer';
import { drawTerminusTurnoutRailsImpl, drawOriginTurnoutRailsImpl, drawTerminusSwitchSignalImpl, drawTiroirShuntSignalImpl, drawTiroirEntrySignalImpl, drawBufferStopImpl, drawOrlyDepotSignalImpl, drawIntersectionSurfaceImpl, pushIntersectionToItemsImpl } from './cab/trackAndSignalsRenderer';
import { buildPlayerCenterXLookupImpl, drawPlayerCitadis405Impl, pushPlayerCitadisToItemsImpl, drawCitadisGangway3DImpl, drawCitadisEndMask3DImpl, drawDamagedModuleOverlayImpl, drawCitadisSlidingDoorImpl, drawTramModuleWallInteriorAndWindowsImpl, pushOppositeTramToItemsImpl, pushAheadTramToItemsImpl, drawCitadisSaloonInteriorImpl, drawDetailedSideProfileVehicleImpl, drawTrafficInterruptionElementImpl, drawVisibleIncidentSceneImpl } from './cab/tramVehiclesRenderer';
import { drawPrecipitationImpl, drawWindshieldAndWipersImpl, drawCabFrameImpl } from './cab/cabFrameAndHudRenderer';
import {
  buildCab3dCamera,
  createCab3dTextureCache,
  renderCab3dInterior,
} from './cab/cab3dRenderer';
import type { Cab3dCameraState, Cab3dControlId } from '../sim/cab3dScene';
import type { DoorSide } from '../sim/types';

export class CabViewRenderer {
  public lastEngine: TramSimulationEngine | null = null;
  public fovDeg = getSavedFovDeg();
  public lastCab3dCamera: Cab3dCameraState | null = null;
  public cab3dTexCache = createCab3dTextureCache();
  public cab3dSideCamCanvas: HTMLCanvasElement | null = null;
  public cab3dMirrorSideMode: 'AUTO' | 'LEFT' | 'RIGHT' = 'AUTO';
  public cab3dActiveMirrorSide: 'LEFT' | 'RIGHT' = 'RIGHT';
  public cab3dCurrentSpeedLimitKmh = 40;
  public cab3dApproxScheduleMin = 0;
  public cab3dApproxScheduleStr = '0';
  public cab3dDistToStationM = 0;
  public cab3dIsDockedAtPlatform = false;
  public cab3dExpectedPlatformSide: DoorSide | null = null;
  public cab3dTerminusName = 'T9';
  public cab3dPressedControlId: Cab3dControlId | null = null;
  public cab3dHoveredControlId: Cab3dControlId | null = null;
  public cab3dManipPreviewCmd: number | null = null;
  public cab3dManipDragging = false;
  public glassDrops: RainDrop[] = [];
  public lastDropUpdateMs = 0;
  public stationBannerCache = new Map<string, HTMLCanvasElement>();
  public sielTexCache = new Map<string, HTMLCanvasElement>();
  public saloonPisTexCanvas: HTMLCanvasElement | null = null;
  public skyGradCacheKey = '';
  public skyGradCache: CanvasGradient | null = null;
  public fogGradCacheKey = '';
  public fogGradCache: CanvasGradient | null = null;
  public visorGradCacheH = -1;
  public visorGradCache: CanvasGradient | null = null;
  public cowlGradCacheH = -1;
  public cowlGradCache: CanvasGradient | null = null;
  public moonHaloCacheKey = '';
  public moonHaloCache: CanvasGradient | null = null;
  public moonShadowCacheKey = '';
  public moonShadowCache: CanvasGradient | null = null;
  public sunGradCacheKey = '';
  public sunGradCache: CanvasGradient | null = null;
  public saloonPisClockSec = 0;
  public saloonPisLastFrameMs = 0;
  public saloonPisStopBlend = 0;
  public saloonPisCachedTex: HTMLCanvasElement | null = null;
  public saloonPisLastDrawMs = 0;
  public saloonPisCacheKey = '';
  public curveFwdBuf = new Float64Array(200);
  public curveBwdBuf = new Float64Array(200);
  public gradeFwdBuf = new Float64Array(200);
  public gradeBwdBuf = new Float64Array(200);
  public clipPolyBuf: ProjectedPoint[] = [];
  public projRing: ProjectedPoint[] = Array.from({ length: 256 }, () => ({
    x: 0,
    y: 0,
    scale: 1,
    rx: 0,
    ry: 0,
    rz: 0,
    wy: 0,
  }));
  public projRingIdx = 0;
  public clipScratchPts: ProjectedPoint[] = Array.from({ length: 12 }, () => ({
    x: 0,
    y: 0,
    scale: 1,
    rx: 0,
    ry: 0,
    rz: 0,
    wy: 0,
  }));
  public quad4Buf: ProjectedPoint[] = new Array(4);
  public rbCurbScratch: ProjectedPoint[] = [];
  public rbRoadScratch: ProjectedPoint[] = [];
  public rbIslCurbScratch: ProjectedPoint[] = [];
  public rbIslApronScratch: ProjectedPoint[] = [];
  public rbIslTurfScratch: ProjectedPoint[] = [];
  public rbRampQuadScratch: ProjectedPoint[] = new Array(4);
  public rbSampleA: RoundaboutRampSample = { x: 0, sOff: 0, headingRad: 0 };
  public rbSampleB: RoundaboutRampSample = { x: 0, sOff: 0, headingRad: 0 };
  public activeRoundaboutsScratch: IntersectionState[] = [];
  public placedSignRightS: number[] = [];
  public placedSignLeftS: number[] = [];
  public shadeCache = new Map<string, string>();
  public hexRgbCache = new Map<string, readonly [number, number, number]>();
  public cachedStationsRef: RouteStation[] | null = null;
  public cachedPorteChoisy: RouteStation | undefined;
  public asphaltTile: HTMLCanvasElement | null = null;
  public turfTile: HTMLCanvasElement | null = null;
  public stoneTile: HTMLCanvasElement | null = null;
  public patternCache = new WeakMap<
    CanvasRenderingContext2D,
    {
      asphalt: CanvasPattern | null;
      turf: CanvasPattern | null;
      stone: CanvasPattern | null;
    }
  >();
  public roadBodyGradCache = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasGradient>>();
  public glowSpriteCache = new Map<string, HTMLCanvasElement>();
  public currentAtmosphere = {
    nightAmount: 0,
    twilight: 0,
    daylight: 1,
    rainIntensity: 0,
    fogIntensity: 0,
    bloomStrength: 0,
  };
  public readonly boundClippedQuad = (
    c: CanvasRenderingContext2D,
    cm: Camera3D,
    q: ProjectedPoint[],
    fill: string | CanvasPattern
  ) => this.drawClippedQuad(c, cm, q, fill);
  public readonly boundClippedLine = (
    c: CanvasRenderingContext2D,
    cm: Camera3D,
    p0: ProjectedPoint,
    p1: ProjectedPoint,
    col: string,
    w: number
  ) => this.drawClippedLine(c, cm, p0, p1, col, w);

  public getSurfacePatterns(ctx: CanvasRenderingContext2D) {
    return getSurfacePatternsImpl(this, ctx);
  }

  constructor() {
    for (let i = 0; i < 68; i++) {
      this.glassDrops.push({
        x: Math.random(),
        y: Math.random(),
        r: 1.3 + Math.random() * 2.9,
        alpha: 0.35 + Math.random() * 0.5,
        vy: 0.015 + Math.random() * 0.055,
        streak: 0,
        clearedAt: 0,
        regrowDelay: 0.35 + Math.random() * 2.4,
      });
    }
  }

  /**
   * Purge les caches graphiques (gradients, textures offscreen, patterns)
   * afin de reconstruire proprement le rendu après une mise en arrière-plan
   * ou une perte/restauration de contexte canvas sur mobile/desktop.
   */
  public resetGraphicsCaches() {
    this.stationBannerCache.clear();
    this.sielTexCache.clear();
    this.saloonPisTexCanvas = null;
    this.skyGradCacheKey = '';
    this.skyGradCache = null;
    this.fogGradCacheKey = '';
    this.fogGradCache = null;
    this.visorGradCacheH = -1;
    this.visorGradCache = null;
    this.cowlGradCacheH = -1;
    this.cowlGradCache = null;
    this.moonHaloCacheKey = '';
    this.moonHaloCache = null;
    this.moonShadowCacheKey = '';
    this.moonShadowCache = null;
    this.sunGradCacheKey = '';
    this.sunGradCache = null;
    this.asphaltTile = null;
    this.turfTile = null;
    this.stoneTile = null;
    this.patternCache = new WeakMap();
    this.roadBodyGradCache = new WeakMap();
    this.glowSpriteCache.clear();
    this.lastDropUpdateMs = 0;
    this.saloonPisLastFrameMs = 0;
    this.saloonPisCachedTex = null;
    this.saloonPisLastDrawMs = 0;
    this.saloonPisCacheKey = '';
    this.projRingIdx = 0;
    this.cachedStationsRef = null;
    this.cachedPorteChoisy = undefined;
    this.cab3dTexCache = createCab3dTextureCache();
  }

  public getGlowSprite(colorKey: 'white' | 'red' | 'amber' | 'orange' | 'green' | 'blue' | 'cyan' | 'yellow' | 'warm'): HTMLCanvasElement | null {
    const cached = this.glowSpriteCache.get(colorKey);
    if (cached) return cached;
    if (typeof document === 'undefined') return null;
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const gctx = canvas.getContext('2d');
    if (!gctx) return null;
    const rgbMap: Record<typeof colorKey, readonly [string, string, string]> = {
      white: ['255,255,255', '226,232,240', '203,213,225'],
      warm: ['254,240,138', '250,204,21', '217,119,6'],
      yellow: ['254,240,138', '250,204,21', '202,138,4'],
      red: ['248,64,64', '220,38,38', '153,27,27'],
      amber: ['251,191,36', '245,158,11', '180,83,9'],
      orange: ['251,146,60', '249,115,22', '194,65,12'],
      green: ['74,222,128', '22,163,74', '5,150,105'],
      cyan: ['34,211,238', '6,182,212', '8,145,178'],
      blue: ['96,165,250', '37,99,235', '29,78,216'],
    };
    const [coreRgb, midRgb, haloRgb] = rgbMap[colorKey];
    const r = size * 0.5;
    const grad = gctx.createRadialGradient(r, r, 0, r, r, r);
    grad.addColorStop(0, `rgba(${coreRgb}, 0.94)`);
    grad.addColorStop(0.18, `rgba(${midRgb}, 0.72)`);
    grad.addColorStop(0.45, `rgba(${haloRgb}, 0.34)`);
    grad.addColorStop(0.76, `rgba(${haloRgb}, 0.11)`);
    grad.addColorStop(1, `rgba(${haloRgb}, 0)`);
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, size, size);
    this.glowSpriteCache.set(colorKey, canvas);
    return canvas;
  }

  public drawLightBloom(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radiusPx: number,
    colorKey: 'white' | 'red' | 'amber' | 'orange' | 'green' | 'blue' | 'cyan' | 'yellow' | 'warm',
    alpha: number,
    stretchX = 1,
    stretchY = 1
  ) {
    if (alpha <= 0.02 || radiusPx < 2) return;
    const sprite = this.getGlowSprite(colorKey);
    if (!sprite) return;
    const clampedAlpha = alpha > 1 ? 1 : alpha;
    const w = radiusPx * 2 * stretchX;
    const h = radiusPx * 2 * stretchY;
    const prevOp = ctx.globalCompositeOperation;
    const prevAlpha = ctx.globalAlpha;
    if (colorKey === 'white') {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clampedAlpha * 0.78;
      ctx.drawImage(sprite, x - w * 0.5, y - h * 0.5, w, h);
    } else {
      // Halo chromatique fidèle en 'source-over' + léger cœur 'screen' pour éviter la saturation blanche
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = clampedAlpha * 0.58;
      ctx.drawImage(sprite, x - w * 0.58, y - h * 0.58, w * 1.16, h * 1.16);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = clampedAlpha * 0.85;
      ctx.drawImage(sprite, x - w * 0.42, y - h * 0.42, w * 0.84, h * 0.84);
    }
    ctx.globalAlpha = prevAlpha;
    ctx.globalCompositeOperation = prevOp;
  }

  public isSignalFrontFacing(cam: Camera3D, sPos: number, faceDir: 1 | -1): boolean {
    return isSignalFrontFacingImpl(this, cam, sPos, faceDir);
  }

  public isSielBoardInViewport(
    cam: Camera3D,
    width: number,
    height: number,
    sielX: number,
    sielS: number,
    maxDist = 135
  ): boolean {
    return isSielBoardInViewportImpl(this, cam, width, height, sielX, sielS, maxDist);
  }

  public computeAiDoorOpening(doorState: DoorState, dwellTimer: number): number {
    return computeAiDoorOpeningImpl(this, doorState, dwellTimer);
  }

  public subtractOpenDoorSpans(
    s0: number,
    s1: number,
    openSpans: [number, number][]
  ): [number, number][] {
    return subtractOpenDoorSpansImpl(this, s0, s1, openSpans);
  }

  public getStationBannerTexture(stationName: string, destLabel: string): HTMLCanvasElement {
    return getStationBannerTextureImpl(this, stationName, destLabel);
  }

  public getWorldSignTexture(
    key: string,
    w: number,
    h: number,
    drawFn: (c: CanvasRenderingContext2D, cw: number, ch: number) => void
  ): HTMLCanvasElement {
    return getWorldSignTextureImpl(this, key, w, h, drawFn);
  }

  public getSielBoardTexture(
    stationName: string,
    fallbackDest: string,
    arrivals: StationArrivalEntry[],
    clockLabel: string,
    lineDisruptionMessage: string | null,
    timeMs: number,
    interruptedZone = false,
    endOfService = false,
    endOfServiceMessage: string | null = null
  ): HTMLCanvasElement {
    return getSielBoardTextureImpl(this, stationName, fallbackDest, arrivals, clockLabel, lineDisruptionMessage, timeMs, interruptedZone, endOfService, endOfServiceMessage);
  }

  public renderSaloonPisTexture(
    destName: string,
    nextStationName: string,
    upcomingStops: string[],
    clockStr: string,
    stopDisplayName: string,
    slideIdx: number,
    transT: number,
    stopEase: number,
    extras?: SaloonPisInfo
  ): HTMLCanvasElement {
    return renderSaloonPisTextureImpl(this, destName, nextStationName, upcomingStops, clockStr, stopDisplayName, slideIdx, transT, stopEase, extras);
  }

  public drawTexturedQuadVertical(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    tex: HTMLCanvasElement,
    worldX: number,
    sStart: number,
    sEnd: number,
    yBot: number,
    yTop: number,
    slices = 8
  ) {
    return drawTexturedQuadVerticalImpl(this, ctx, cam, tex, worldX, sStart, sEnd, yBot, yTop, slices);
  }

  public drawTexturedQuadCross(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    tex: HTMLCanvasElement,
    worldS: number,
    xA: number,
    xB: number,
    yBot: number,
    yTop: number,
    slices = 4
  ) {
    return drawTexturedQuadCrossImpl(this, ctx, cam, tex, worldS, xA, xB, yBot, yTop, slices);
  }

  public hasRoadIntersectionNear(
    intersections: IntersectionState[],
    sVal: number,
    halfSpan: number
  ): boolean {
    return hasRoadIntersectionNearImpl(this, intersections, sVal, halfSpan);
  }

  public isInsideStationPlatform(
    stations: RouteStation[],
    sVal: number,
    marginBefore = 12,
    marginAfter = 16
  ): boolean {
    return isInsideStationPlatformImpl(this, stations, sVal, marginBefore, marginAfter);
  }

  public isTooCloseToSignal(
    intersections: IntersectionState[],
    sVal: number,
    minGapM = 18
  ): boolean {
    return isTooCloseToSignalImpl(this, intersections, sVal, minGapM);
  }

  public findSafeSignS(
    preferredS: number,
    dir: -1 | 1,
    stations: RouteStation[],
    intersections: IntersectionState[],
    placedList: number[],
    minS: number,
    maxS: number
  ): number | null {
    return findSafeSignSImpl(this, preferredS, dir, stations, intersections, placedList, minS, maxS);
  }

  public buildBidirectionalCurveLookup(
    segments: TrackSegment[],
    originS: number,
    maxDist: number,
    stepM = 5
  ): (dz: number) => number {
    return buildBidirectionalCurveLookupImpl(this, segments, originS, maxDist, stepM);
  }

  public buildBidirectionalGradeLookup(
    segments: TrackSegment[],
    originS: number,
    maxDist: number,
    stepM = 5
  ): (dz: number) => number {
    return buildBidirectionalGradeLookupImpl(this, segments, originS, maxDist, stepM);
  }

  public createCamera(
    width: number,
    height: number,
    engine: TramSimulationEngine,
    maxDrawDist: number,
    camOverride?: CameraOverride
  ): Camera3D {
    return createCameraImpl(this, width, height, engine, maxDrawDist, camOverride);
  }

  public appendClippedLineToPath(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    a: ProjectedPoint,
    b: ProjectedPoint
  ) {
    return appendClippedLineToPathImpl(this, ctx, cam, a, b);
  }

  public drawClippedLine(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    a: ProjectedPoint,
    b: ProjectedPoint,
    strokeStyle: string,
    lineWidth: number
  ) {
    return drawClippedLineImpl(this, ctx, cam, a, b, strokeStyle, lineWidth);
  }

  public appendClippedQuadToPath(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    pts: ProjectedPoint[]
  ): boolean {
    return appendClippedQuadToPathImpl(this, ctx, cam, pts);
  }

  public drawClippedQuad(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    pts: ProjectedPoint[],
    fillStyle: string | CanvasPattern,
    strokeStyle?: string,
    strokeWidth = 1
  ) {
    return drawClippedQuadImpl(this, ctx, cam, pts, fillStyle, strokeStyle, strokeWidth);
  }

  public drawClippedQuad4(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    p0: ProjectedPoint,
    p1: ProjectedPoint,
    p2: ProjectedPoint,
    p3: ProjectedPoint,
    fillStyle: string | CanvasPattern,
    strokeStyle?: string,
    strokeWidth = 1
  ) {
    return drawClippedQuad4Impl(this, ctx, cam, p0, p1, p2, p3, fillStyle, strokeStyle, strokeWidth);
  }

  public drawWorldBox(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    xMin: number,
    xMax: number,
    yBot: number,
    yTop: number,
    sMin: number,
    sMax: number,
    colFrontBack: string,
    colSide: string,
    colTopBot: string,
    strokeCol?: string,
    strokeWidth = 0.8
  ) {
    return drawWorldBoxImpl(this, ctx, cam, xMin, xMax, yBot, yTop, sMin, sMax, colFrontBack, colSide, colTopBot, strokeCol, strokeWidth);
  }

  public getTimeOfDayLighting(hourDecimal: number): {
    daylight: number;
    twilight: number;
    nightAmount: number;
    dayFactor: number;
    isDawn: boolean;
    goldenHour: number;
  } {
    return getTimeOfDayLightingImpl(this, hourDecimal);
  }

  public shadeHex(hex: string, factor: number, warmTint = 0): string {
    return shadeHexImpl(this, hex, factor, warmTint);
  }

  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    engine: TramSimulationEngine,
    timeMs: number
  ) {
    this.lastEngine = engine;
    this.renderSceneView(ctx, width, height, engine, timeMs);
  }

  public renderSceneView(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    engine: TramSimulationEngine,
    timeMs: number,
    camOverride?: CameraOverride
  ) {
    if (width <= 0 || height <= 0) return;
    const { tram, weather, stations, intersections, signs, speedZones, segments, routeLengthM } = engine;
    if (this.cachedStationsRef !== stations) {
      this.cachedStationsRef = stations;
      this.cachedPorteChoisy = stations.find((s) => s.id === 'porte-de-choisy');
    }
    const porteChoisyStation = this.cachedPorteChoisy;
    const originS = stations[0]?.s ?? 0;
    const physicalEndS = stations[stations.length - 1]?.s ?? routeLengthM;
    const activeTermStation = engine.getActiveTerminusStation();
    const activeTermS = engine.getActiveTerminusS();
    const lineTermStation = engine.getLineTerminusStation();
    const hourDecimal = engine.getCurrentHourDecimal();
    const tod = this.getTimeOfDayLighting(hourDecimal);
    const isMirrorView = Boolean(camOverride?.isMirrorView);
    const isDriving = !isMirrorView && tram.controlMode === 'DRIVING';
    const refS = isMirrorView
      ? (camOverride?.camS ?? tram.s)
      : tram.controlMode === 'WALKING'
        ? engine.walk.s
        : tram.s;
    const tunnelFactor = computeTunnelFactor(engine.tunnelZones ?? [], refS, 10);
    // Chute lumineuse franche dans les tunnels et passages sous voûte
    const effDaylight = Math.max(0.06, tod.daylight * (1 - tunnelFactor * 0.88));
    this.currentAtmosphere.nightAmount = Math.max(tod.nightAmount, tunnelFactor * 0.94);
    this.currentAtmosphere.twilight = tod.twilight;
    this.currentAtmosphere.daylight = effDaylight;
    this.currentAtmosphere.rainIntensity = weather.rainIntensity;
    this.currentAtmosphere.fogIntensity = weather.fogIntensity;
    this.currentAtmosphere.bloomStrength = Math.min(
      1,
      Math.max(
        0,
        this.currentAtmosphere.nightAmount * 0.92 +
          tod.twilight * 0.45 +
          weather.fogIntensity * 0.42 +
          weather.rainIntensity * 0.25
      )
    );
    const maxDrawDist =
      camOverride?.maxDrawDist ?? Math.min(isDriving ? 340 : 360, weather.visibilityM + 45);
    const cam = this.createCamera(width, height, engine, maxDrawDist, camOverride);

    // Transformation dynamique caméra cabine (roulis virage/aiguillage diagonal, tangage, rebond bogie)
    const activeRollRadRaw = isMirrorView
      ? (camOverride?.rollRad ?? 0)
      : isDriving
        ? engine.cabMotion.rollRad
        : 0;
    const activeRollRad = Number.isFinite(activeRollRadRaw) ? activeRollRadRaw : 0;
    ctx.save();
    try {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    if (Math.abs(activeRollRad) > 0.0001) {
      ctx.translate(cam.centerX, cam.centerY);
      ctx.rotate(activeRollRad);
      ctx.translate(-cam.centerX, -cam.centerY);
    }

    const isT14Line = engine.lineId === 'T14';

    // 1. Sky Background & Atmospheric Horizon (ancré en coordonnées monde azimut/élévation)
    this.drawSky(
      ctx,
      cam,
      width,
      height,
      weather.active,
      timeMs,
      hourDecimal,
      tod,
      engine.stormFlashIntensity,
      engine.orlyPlaneProgress,
      weather.rainIntensity,
      weather.fogIntensity,
      weather.frostIntensity,
      isMirrorView,
      isT14Line
    );

    // 2. Ground Base below horizon (overscan pour absorber le roulis et le tangage cabine)
    const baseGroundHex =
      weather.active === 'ICE'
        ? '#3B4550'
        : weather.active === 'STORM'
          ? '#1B2228'
          : '#262E36';
    const groundTopY = Math.max(-260, cam.horizonY - 2);
    if (groundTopY < height + 260) {
      ctx.fillStyle = this.shadeHex(baseGroundHex, tod.dayFactor, tod.twilight * 0.25);
      ctx.fillRect(-260, groundTopY, width + 520, height + 260 - groundTopY);
    }
    // 3. Corridor Road/Esplanade/Platform Base in bidirectional longitudinal slices around camS
    const minRenderS = Math.max(
      isT14Line
        ? originS - 68
        : engine.direction === 'NORTHBOUND'
          ? originS - 540
          : originS - 185,
      cam.camS - maxDrawDist
    );
    const maxRenderS = Math.min(
      isT14Line
        ? physicalEndS + 32
        : engine.direction === 'SOUTHBOUND'
          ? routeLengthM + 500
          : routeLengthM + 135,
      cam.camS + maxDrawDist
    );

    const sAnchors: number[] = [];
    // Dense near camera, coarser far away (plus large pour la vue rétroviseur)
    for (let ds = -maxDrawDist; ds <= maxDrawDist; ) {
      const sVal = cam.camS + ds;
      if (sVal >= minRenderS && sVal <= maxRenderS) {
        sAnchors.push(sVal);
      }
      const absD = Math.abs(ds);
      const step = isMirrorView
        ? absD < 20
          ? 4
          : absD < 70
            ? 10
            : 22
        : absD < 28
          ? 2
          : absD < 80
            ? 5
            : absD < 180
              ? 12
              : 24;
      ds += step;
    }
    if (sAnchors.length === 0 || sAnchors[0] > minRenderS) sAnchors.unshift(minRenderS);
    if (sAnchors[sAnchors.length - 1] < maxRenderS) sAnchors.push(maxRenderS);

    // Architecture routière circulaire des grands ronds-points et ailes transversales T9
    this.activeRoundaboutsScratch.length = 0;
    const crossRoadCol = this.shadeHex(
      weather.active === 'STORM' ? '#1F262E' : '#28303A',
      (weather.rainIntensity > 0.3 ? 0.8 : 1) * tod.dayFactor
    );
    const rbSideUrbanCol = this.shadeHex('#434C56', tod.dayFactor);
    if (!isT14Line) {
      const rbCurbCol = this.shadeHex('#94A3B8', tod.dayFactor);
      const rbTurfCol = this.shadeHex('#24582C', tod.dayFactor);
      const rbApronCol = this.shadeHex('#475569', tod.dayFactor);
      for (const ix of intersections) {
        if (ix.kind !== 'INTERSECTION') continue;
        const rbSpan = ix.isRoundabout ? (ix.roundaboutRadiusM ?? 38) + 48 : 24;
        if (Math.abs(ix.s - cam.camS) > maxDrawDist + rbSpan) continue;
        if (ix.isRoundabout) {
          this.activeRoundaboutsScratch.push(ix);
          const R = ix.roundaboutRadiusM ?? 38;
          const cx = ROUNDABOUT_CENTER_X;
          const rbCenterRingCol = this.shadeHex('#364152', tod.dayFactor);
          const outerLaneR = getRoundaboutLaneRadius(R, 0);
          const rimOuter = R + 1.6;
          const rimPlaza = R + 6.8;
          const rIsl = R * 0.44;
          const segs = 18;

          // 1. Anneau extérieur trottoir/esplanade, bordure granit, chaussée 2 voies et îlot central
          for (const sideSign of [-1, 1] as const) {
            const xEdge = sideSign < 0 ? -5.6 : 2.0;
            const plazaPoly = this.rbRoadScratch;
            plazaPoly.length = 0;
            for (let k = 0; k <= segs; k++) {
              const frac = k / segs;
              const ang =
                sideSign > 0
                  ? -Math.PI * 0.48 + frac * Math.PI * 0.96
                  : Math.PI * 0.52 + frac * Math.PI * 0.96;
              plazaPoly.push(
                cam.projectRaw(cx + Math.cos(ang) * rimPlaza, 0.008, ix.s + Math.sin(ang) * rimPlaza)
              );
            }
            plazaPoly.push(
              cam.projectRaw(xEdge, 0.008, ix.s + (sideSign > 0 ? rimPlaza : -rimPlaza)),
              cam.projectRaw(xEdge, 0.008, ix.s + (sideSign > 0 ? -rimPlaza : rimPlaza))
            );
            this.drawClippedQuad(ctx, cam, plazaPoly, rbSideUrbanCol);

            // Évasements courbés nord & sud raccordant le boulevard droit (-14.5..+14.5) au rond-point
            for (const endSign of [-1, 1] as const) {
              const sJoin = ix.s + endSign * (R + 14.5);
              const sNeck = ix.s + endSign * (R * 0.86);
              const sMidF = ix.s + endSign * (R * 0.98);
              const xRoadOuter = sideSign < 0 ? -14.5 : 14.5;
              const xWalkOuter = sideSign < 0 ? -19.5 : 19.5;
              const flareRoadX = cx + sideSign * (R * 0.56);
              const flareMidX = cx + sideSign * (R * 0.36);
              const flareWalkX = cx + sideSign * (R * 0.56 + 5.2);
              const flareWalkMidX = cx + sideSign * (R * 0.36 + 5.0);

              this.rbRampQuadScratch[0] = cam.projectRaw(sideSign < 0 ? xWalkOuter : xEdge, 0.009, sJoin);
              this.rbRampQuadScratch[1] = cam.projectRaw(sideSign < 0 ? xEdge : xWalkOuter, 0.009, sJoin);
              this.rbRampQuadScratch[2] = cam.projectRaw(sideSign < 0 ? xEdge : flareWalkX, 0.009, sNeck);
              this.rbRampQuadScratch[3] = cam.projectRaw(sideSign < 0 ? flareWalkX : xEdge, 0.009, sNeck);
              this.drawClippedQuad(ctx, cam, this.rbRampQuadScratch, rbSideUrbanCol);

              // Bordure de l'évasement
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(xRoadOuter, 0.016, sJoin),
                cam.projectRaw(flareMidX, 0.016, sMidF),
                rbCurbCol,
                2.0
              );
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(flareMidX, 0.016, sMidF),
                cam.projectRaw(flareRoadX, 0.016, sNeck),
                rbCurbCol,
                2.0
              );
              // Chaussée d'évasement nord/sud
              this.rbRampQuadScratch[0] = cam.projectRaw(sideSign < 0 ? xRoadOuter : xEdge, 0.014, sJoin);
              this.rbRampQuadScratch[1] = cam.projectRaw(sideSign < 0 ? xEdge : xRoadOuter, 0.014, sJoin);
              this.rbRampQuadScratch[2] = cam.projectRaw(sideSign < 0 ? xEdge : flareRoadX, 0.014, sNeck);
              this.rbRampQuadScratch[3] = cam.projectRaw(sideSign < 0 ? flareRoadX : xEdge, 0.014, sNeck);
              this.drawClippedQuad(ctx, cam, this.rbRampQuadScratch, crossRoadCol);
              // Ligne de bordure extérieure trottoir
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(xWalkOuter, 0.012, sJoin),
                cam.projectRaw(flareWalkMidX, 0.012, sMidF),
                rbApronCol,
                1.4
              );
            }

            const curbPoly = this.rbCurbScratch;
            const roadPoly = this.rbRoadScratch;
            const islandCurbPoly = this.rbIslCurbScratch;
            const islandApronPoly = this.rbIslApronScratch;
            const islandTurfPoly = this.rbIslTurfScratch;
            curbPoly.length = 0;
            roadPoly.length = 0;
            islandCurbPoly.length = 0;
            islandApronPoly.length = 0;
            islandTurfPoly.length = 0;

            for (let k = 0; k <= segs; k++) {
              const frac = k / segs;
              const ang =
                sideSign > 0
                  ? -Math.PI * 0.48 + frac * Math.PI * 0.96
                  : Math.PI * 0.52 + frac * Math.PI * 0.96;
              const cosA = Math.cos(ang);
              const sinA = Math.sin(ang);
              curbPoly.push(cam.projectRaw(cx + cosA * rimOuter, 0.011, ix.s + sinA * rimOuter));
              roadPoly.push(cam.projectRaw(cx + cosA * R, 0.015, ix.s + sinA * R));
              const ixC = cx + cosA * (rIsl + 1.6);
              const ixA = cx + cosA * (rIsl + 0.75);
              const ixT = cx + cosA * rIsl;
              const clC = sideSign < 0 ? Math.min(-5.85, ixC) : Math.max(2.25, ixC);
              const clA = sideSign < 0 ? Math.min(-6.05, ixA) : Math.max(2.45, ixA);
              const clT = sideSign < 0 ? Math.min(-6.25, ixT) : Math.max(2.65, ixT);
              islandCurbPoly.push(cam.projectRaw(clC, 0.023, ix.s + sinA * (rIsl + 1.6)));
              islandApronPoly.push(cam.projectRaw(clA, 0.028, ix.s + sinA * (rIsl + 0.75)));
              islandTurfPoly.push(cam.projectRaw(clT, 0.034, ix.s + sinA * rIsl));
            }
            curbPoly.push(
              cam.projectRaw(xEdge, 0.011, ix.s + (sideSign > 0 ? rimOuter : -rimOuter)),
              cam.projectRaw(xEdge, 0.011, ix.s + (sideSign > 0 ? -rimOuter : rimOuter))
            );
            roadPoly.push(
              cam.projectRaw(xEdge, 0.015, ix.s + (sideSign > 0 ? R : -R)),
              cam.projectRaw(xEdge, 0.015, ix.s + (sideSign > 0 ? -R : R))
            );
            this.drawClippedQuad(ctx, cam, curbPoly, rbCurbCol);
            this.drawClippedQuad(ctx, cam, roadPoly, crossRoadCol);
            if (islandCurbPoly.length >= 3) {
              this.drawClippedQuad(ctx, cam, islandCurbPoly, rbApronCol);
              this.drawClippedQuad(ctx, cam, islandApronPoly, rbCenterRingCol);
              this.drawClippedQuad(ctx, cam, islandTurfPoly, rbTurfCol);
            }

            // Bretelles tangentielles courbées d'entrée et de sortie (Est et Ouest)
            const rampSegs = 7;
            const rampHalfW = 4.2;
            for (const kind of ['APPROACH', 'EXIT'] as const) {
              for (let rk = 0; rk < rampSegs; rk++) {
                const u0 = rk / rampSegs;
                const u1 = (rk + 1) / rampSegs;
                evaluateRoundaboutRampPoint(R, sideSign, kind, outerLaneR, u0, this.rbSampleA);
                evaluateRoundaboutRampPoint(R, sideSign, kind, outerLaneR, u1, this.rbSampleB);
                const nx0 = -Math.sin(this.rbSampleA.headingRad) * rampHalfW;
                const ns0 = Math.cos(this.rbSampleA.headingRad) * rampHalfW;
                const nx1 = -Math.sin(this.rbSampleB.headingRad) * rampHalfW;
                const ns1 = Math.cos(this.rbSampleB.headingRad) * rampHalfW;
                this.rbRampQuadScratch[0] = cam.projectRaw(
                  this.rbSampleA.x + nx0,
                  0.014,
                  ix.s + this.rbSampleA.sOff + ns0
                );
                this.rbRampQuadScratch[1] = cam.projectRaw(
                  this.rbSampleB.x + nx1,
                  0.014,
                  ix.s + this.rbSampleB.sOff + ns1
                );
                this.rbRampQuadScratch[2] = cam.projectRaw(
                  this.rbSampleB.x - nx1,
                  0.014,
                  ix.s + this.rbSampleB.sOff - ns1
                );
                this.rbRampQuadScratch[3] = cam.projectRaw(
                  this.rbSampleA.x - nx0,
                  0.014,
                  ix.s + this.rbSampleA.sOff - ns0
                );
                this.drawClippedQuad(ctx, cam, this.rbRampQuadScratch, crossRoadCol);
              }
            }

            // Axe élargi central reliant les bretelles au giratoire + séparateur médian
            const armX0 = sideSign < 0 ? cx - R - 38 : cx + R - 3.4;
            const armX1 = sideSign < 0 ? cx - R + 3.4 : cx + R + 38;
            this.rbRampQuadScratch[0] = cam.projectRaw(armX0, 0.013, ix.s + 6.8);
            this.rbRampQuadScratch[1] = cam.projectRaw(armX1, 0.013, ix.s + 6.8);
            this.rbRampQuadScratch[2] = cam.projectRaw(armX1, 0.013, ix.s - 6.8);
            this.rbRampQuadScratch[3] = cam.projectRaw(armX0, 0.013, ix.s - 6.8);
            this.drawClippedQuad(ctx, cam, this.rbRampQuadScratch, crossRoadCol);
            for (
              let dashX = sideSign < 0 ? cx - R - 35 : cx + R + 1.8;
              dashX <= (sideSign < 0 ? cx - R - 1.8 : cx + R + 35);
              dashX += 4.2
            ) {
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(dashX, 0.019, ix.s),
                cam.projectRaw(dashX + 1.9, 0.019, ix.s),
                'rgba(226, 232, 240, 0.52)',
                1.6
              );
            }
          }
        } else {
          const sNear = ix.s - ix.widthM * 0.5;
          const sFar = ix.s + ix.widthM * 0.5;
          for (const [x0, x1] of [
            [-34, -5.6],
            [2.0, 34],
          ] as const) {
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(x0, 0.012, sFar),
                cam.projectRaw(x1, 0.012, sFar),
                cam.projectRaw(x1, 0.012, sNear),
                cam.projectRaw(x0, 0.012, sNear),
              ],
              crossRoadCol
            );
          }
        }
      }
    }

    // Sort slice strips far-to-near relative to camS
    interface Strip {
      s0: number;
      s1: number;
      dist: number;
    }
    const strips: Strip[] = [];
    for (let i = 0; i < sAnchors.length - 1; i++) {
      const s0 = sAnchors[i];
      const s1 = sAnchors[i + 1];
      const mid = (s0 + s1) * 0.5;
      strips.push({ s0, s1, dist: Math.abs(mid - cam.camS) });
    }
    strips.sort((a, b) => b.dist - a.dist);

    const wetDarken = (weather.rainIntensity > 0.3 ? 0.78 : 1) * tod.dayFactor;
    const roadTiroirCol = this.shadeHex('#222830', tod.dayFactor);
    const roadChoisyEven = `rgb(${Math.round(92 * wetDarken)}, ${Math.round(98 * wetDarken)}, ${Math.round(108 * wetDarken)})`;
    const roadChoisyOdd = `rgb(${Math.round(82 * wetDarken)}, ${Math.round(88 * wetDarken)}, ${Math.round(98 * wetDarken)})`;
    const roadMainCol =
      weather.active === 'STORM'
        ? this.shadeHex('#222931', tod.dayFactor)
        : weather.active === 'ICE'
          ? this.shadeHex('#39434F', tod.dayFactor)
          : `rgb(${Math.round(45 * wetDarken)}, ${Math.round(51 * wetDarken)}, ${Math.round(59 * wetDarken)})`;
    const sheenAlpha = Math.min(0.22, weather.rainIntensity * (tod.daylight < 0.5 ? 0.19 : 0.12) * tod.dayFactor);
    const sheenCol = `rgba(186, 206, 226, ${sheenAlpha.toFixed(3)})`;
    const dashCol = `rgba(226, 232, 240, ${(0.42 * tod.dayFactor).toFixed(2)})`;
    const grateCol = this.shadeHex('#1E293B', tod.dayFactor);
    const sideParisCol = this.shadeHex('#616B79', tod.dayFactor);
    const sideUrbanCol = this.shadeHex('#434C56', tod.dayFactor);
    const curbFaceCol = this.shadeHex('#7C8796', tod.dayFactor);
    const curbRimCol = this.shadeHex('#9AA5B4', tod.dayFactor);
    const bikeParisCol = `rgb(${Math.round(126 * wetDarken)}, ${Math.round(68 * wetDarken)}, ${Math.round(58 * wetDarken)})`;
    const bikeGreenCol = `rgb(${Math.round(48 * wetDarken)}, ${Math.round(92 * wetDarken)}, ${Math.round(78 * wetDarken)})`;
    const bikeDashCol = `rgba(241, 245, 249, ${(0.55 * tod.dayFactor).toFixed(2)})`;
    const bedTiroirCol = this.shadeHex('#3D3A37', tod.dayFactor);
    const bedGrassCol = this.shadeHex(
      weather.active === 'ICE'
        ? '#475D52'
        : weather.active === 'STORM'
          ? '#1D4728'
          : '#2E663C',
      tod.dayFactor
    );
    const bedParisCol = this.shadeHex('#4B5665', tod.dayFactor);
    const bedUrbanCol = this.shadeHex('#38414B', tod.dayFactor);
    const bedCurbCol = this.shadeHex('#8592A2', tod.dayFactor);
    const surfacePats = !isMirrorView ? this.getSurfacePatterns(ctx) : null;
    const hasRainSheen = weather.rainIntensity > 0.28;

    const t14GrassCol = this.shadeHex(T14_COLORS.grassEmbankment, tod.dayFactor);
    const t14BallastCol = this.shadeHex(T14_COLORS.ballastGrey, tod.dayFactor);
    const t14ShoulderCol = this.shadeHex('#334155', tod.dayFactor);

    for (const stp of strips) {
      const sMid = (stp.s0 + stp.s1) * 0.5;

      if (isT14Line) {
        // --- RENDU SPÉCIFIQUE LIGNE T14 (Voie unique ferroviaire & paysages ruraux briards) ---
        const waterBridge = engine.structures?.find(
          (st) =>
            (st.kind === 'CANAL_BRIDGE' || st.kind === 'MORIN_RIVER_BRIDGE') &&
            sMid >= st.startS &&
            sMid <= st.endS
        );
        if (waterBridge) {
          // 1a. Plan d'eau du Canal de Chalifert ou du Grand Morin sous le tablier (aucun gazon opaque au-dessus)
          const waterCol = this.shadeHex(
            waterBridge.kind === 'CANAL_BRIDGE' ? '#1E3A5F' : '#0F766E',
            tod.dayFactor
          );
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(-46, -2.8, stp.s1),
            cam.projectRaw(46, -2.8, stp.s1),
            cam.projectRaw(46, -2.8, stp.s0),
            cam.projectRaw(-46, -2.8, stp.s0),
            waterCol
          );
          // Tablier métallique étroit supportant la voie unique (-2.4m .. +2.4m)
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(-2.45, 0.02, stp.s1),
            cam.projectRaw(2.45, 0.02, stp.s1),
            cam.projectRaw(2.45, 0.02, stp.s0),
            cam.projectRaw(-2.45, 0.02, stp.s0),
            t14ShoulderCol
          );
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(-2.05, 0.028, stp.s1),
            cam.projectRaw(2.05, 0.028, stp.s1),
            cam.projectRaw(2.05, 0.028, stp.s0),
            cam.projectRaw(-2.05, 0.028, stp.s0),
            t14BallastCol
          );
        } else {
          // 1b. Talus & prairies briardes étendues (-46m .. +46m) sans bande grise urbaine
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(-46, 0, stp.s1),
            cam.projectRaw(46, 0, stp.s1),
            cam.projectRaw(46, 0, stp.s0),
            cam.projectRaw(-46, 0, stp.s0),
            t14GrassCol
          );
          // 2. Plateforme ferroviaire en ballast concassé voie unique (-2.15m .. +2.15m)
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(-2.35, 0.014, stp.s1),
            cam.projectRaw(2.35, 0.014, stp.s1),
            cam.projectRaw(2.35, 0.014, stp.s0),
            cam.projectRaw(-2.35, 0.014, stp.s0),
            t14ShoulderCol
          );
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(-2.1, 0.028, stp.s1),
            cam.projectRaw(2.1, 0.028, stp.s1),
            cam.projectRaw(2.1, 0.028, stp.s0),
            cam.projectRaw(-2.1, 0.028, stp.s0),
            t14BallastCol
          );
        }
        continue;
      }
      const seg = getSceneryAt(segments, sMid);
      const nearPorteDeChoisy = porteChoisyStation
        ? Math.abs(sMid - porteChoisyStation.s) < 115
        : false;
      const inTerminusTiroir = sMid > physicalEndS + 5;
      const inOriginTiroir = sMid < originS - 5;
      const inTiroir = inTerminusTiroir || inOriginTiroir;

      // Couper le boulevard droit, les trottoirs et les pistes cyclables à l'intérieur des grands ronds-points
      let insideRoundabout = false;
      for (let ri = 0; ri < this.activeRoundaboutsScratch.length; ri++) {
        const rb = this.activeRoundaboutsScratch[ri];
        const rbR = rb.roundaboutRadiusM ?? 38;
        if (Math.abs(sMid - rb.s) < rbR + 13) {
          insideRoundabout = true;
          break;
        }
      }

      const isParisSidewalk = seg.scenery === 'PARIS_HAUSSMANN' || seg.scenery === 'PARIS_13E_DALLE';

      if (!insideRoundabout) {
        // Roadway / Esplanade (-14.5m .. +14.5m)
        const fL = cam.projectRaw(-14.5, 0, stp.s1);
        const fR = cam.projectRaw(14.5, 0, stp.s1);
        const nR = cam.projectRaw(14.5, 0, stp.s0);
        const nL = cam.projectRaw(-14.5, 0, stp.s0);

        let roadFill: string;
        if (inTiroir) {
          roadFill = roadTiroirCol;
        } else if (nearPorteDeChoisy) {
          roadFill = Math.floor(sMid / 4) % 2 === 0 ? roadChoisyEven : roadChoisyOdd;
        } else {
          roadFill = roadMainCol;
        }
        this.drawClippedQuad4(ctx, cam, fL, fR, nR, nL, roadFill);

        // Micro-grain minéral AAA sur la chaussée proche (sans moiré au loin)
        if (surfacePats && stp.dist < 46) {
          const grainPat = nearPorteDeChoisy ? surfacePats.stone : surfacePats.asphalt;
          if (grainPat) {
            ctx.globalAlpha = nearPorteDeChoisy ? 0.24 : 0.2;
            this.drawClippedQuad4(ctx, cam, fL, fR, nR, nL, grainPat);
            ctx.globalAlpha = 1;
          }
        }

        // Reflets diffus & flaques spéculaires sur chaussée mouillée par temps de pluie
        if (!inTiroir && hasRainSheen && Math.floor(sMid / 6) % 2 === 0) {
          for (const sheenX of [-11.8, 9.8]) {
            this.drawClippedQuad4(
              ctx,
              cam,
              cam.projectRaw(sheenX - 1.25, 0.008, stp.s1),
              cam.projectRaw(sheenX + 1.25, 0.008, stp.s1),
              cam.projectRaw(sheenX + 1.25, 0.008, stp.s0),
              cam.projectRaw(sheenX - 1.25, 0.008, stp.s0),
              sheenCol
            );
          }
        }

        // Marquages de voies routières & grilles d'évacuation (visibles à portée proche)
        if (!inTiroir && stp.dist < 105 && Math.floor(sMid / 8) % 2 === 0) {
          for (const laneLineX of [-11.6, 9.6]) {
            this.drawClippedQuad4(
              ctx,
              cam,
              cam.projectRaw(laneLineX - 0.08, 0.012, stp.s1),
              cam.projectRaw(laneLineX + 0.08, 0.012, stp.s1),
              cam.projectRaw(laneLineX + 0.08, 0.012, stp.s0),
              cam.projectRaw(laneLineX - 0.08, 0.012, stp.s0),
              dashCol
            );
          }
          if (stp.dist < 55 && Math.floor(sMid / 24) % 2 === 0) {
            for (const gx of [-14.05, 13.75]) {
              this.drawClippedQuad4(
                ctx,
                cam,
                cam.projectRaw(gx, 0.014, stp.s0 + 0.65),
                cam.projectRaw(gx + 0.34, 0.014, stp.s0 + 0.65),
                cam.projectRaw(gx + 0.34, 0.014, stp.s0 + 0.1),
                cam.projectRaw(gx, 0.014, stp.s0 + 0.1),
                grateCol
              );
            }
          }
        }

        // Trottoirs extérieurs + bordures verticales en granit + pistes cyclables continues
        const sideCol = isParisSidewalk ? sideParisCol : sideUrbanCol;
        this.drawClippedQuad4(
          ctx,
          cam,
          cam.projectRaw(-14.5, 0, stp.s1),
          cam.projectRaw(-14.5, 0.14, stp.s1),
          cam.projectRaw(-14.5, 0.14, stp.s0),
          cam.projectRaw(-14.5, 0, stp.s0),
          curbFaceCol
        );
        this.drawClippedQuad4(
          ctx,
          cam,
          cam.projectRaw(-19.5, 0.14, stp.s1),
          cam.projectRaw(-14.5, 0.14, stp.s1),
          cam.projectRaw(-14.5, 0.14, stp.s0),
          cam.projectRaw(-19.5, 0.14, stp.s0),
          sideCol
        );
        this.drawClippedQuad4(
          ctx,
          cam,
          cam.projectRaw(14.5, 0, stp.s1),
          cam.projectRaw(14.5, 0.14, stp.s1),
          cam.projectRaw(14.5, 0.14, stp.s0),
          cam.projectRaw(14.5, 0, stp.s0),
          curbFaceCol
        );
        this.drawClippedQuad4(
          ctx,
          cam,
          cam.projectRaw(14.5, 0.14, stp.s1),
          cam.projectRaw(19.5, 0.14, stp.s1),
          cam.projectRaw(19.5, 0.14, stp.s0),
          cam.projectRaw(14.5, 0.14, stp.s0),
          sideCol
        );

        // Pistes cyclables bidirectionnelles protégées sur toute la ligne urbaine ([-16.1..-14.65] & [+14.65..+16.1])
        if (!inTiroir && stp.dist < 145) {
          const bikeCol = nearPorteDeChoisy || isParisSidewalk ? bikeParisCol : bikeGreenCol;
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(-16.1, 0.146, stp.s1),
            cam.projectRaw(-14.68, 0.146, stp.s1),
            cam.projectRaw(-14.68, 0.146, stp.s0),
            cam.projectRaw(-16.1, 0.146, stp.s0),
            bikeCol
          );
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(14.68, 0.146, stp.s1),
            cam.projectRaw(16.1, 0.146, stp.s1),
            cam.projectRaw(16.1, 0.146, stp.s0),
            cam.projectRaw(14.68, 0.146, stp.s0),
            bikeCol
          );
          if (stp.dist < 65 && Math.floor(sMid / 12) % 2 === 0) {
            for (const bxMark of [-15.39, 15.39]) {
              this.drawClippedQuad4(
                ctx,
                cam,
                cam.projectRaw(bxMark - 0.11, 0.15, stp.s0 + 0.9),
                cam.projectRaw(bxMark + 0.11, 0.15, stp.s0 + 0.9),
                cam.projectRaw(bxMark + 0.11, 0.15, stp.s0 + 0.15),
                cam.projectRaw(bxMark - 0.11, 0.15, stp.s0 + 0.15),
                bikeDashCol
              );
            }
          }
        }
      }

      // Plateforme tramway dédiée (engazonnée, pavée ou ballast tiroir & raccordement dépôt Orly)
      const oppCenterMid = getOppositeTrackCenterOffsetAt(stations, sMid);
      const depotBranchCx =
        engine.direction === 'SOUTHBOUND' && sMid > physicalEndS + 168
          ? evaluateOrlyDepotBranchX(sMid, routeLengthM, 'SOUTHBOUND')
          : engine.direction === 'NORTHBOUND' && sMid < originS - 220
            ? evaluateOrlyDepotBranchX(sMid, 0, 'NORTHBOUND')
            : null;
      const trackLeftX =
        depotBranchCx !== null && engine.direction === 'SOUTHBOUND'
          ? sMid > physicalEndS + 205
            ? depotBranchCx - 2.3
            : -1.9
          : depotBranchCx !== null && engine.direction === 'NORTHBOUND'
            ? Math.min(-6.8, depotBranchCx - 2.4)
            : inTerminusTiroir && sMid > physicalEndS + 46
              ? -5.6
              : inOriginTiroir
                ? -6.8
                : oppCenterMid - 2.1;
      const trackRightX =
        depotBranchCx !== null && engine.direction === 'SOUTHBOUND'
          ? Math.max(3.2, depotBranchCx + 2.4)
          : depotBranchCx !== null && engine.direction === 'NORTHBOUND'
            ? sMid < originS - 255
              ? depotBranchCx + 2.3
              : -1.3
            : inTerminusTiroir
              ? 3.2
              : inOriginTiroir && sMid < originS - 98
                ? 2.0
                : 2.1;
      let bedFill: string;
      if (inTiroir) {
        bedFill = bedTiroirCol;
      } else if (seg.grassTrack) {
        bedFill = bedGrassCol;
      } else {
        bedFill = nearPorteDeChoisy || isParisSidewalk ? bedParisCol : bedUrbanCol;
      }
      const bq0 = cam.projectRaw(trackLeftX, 0.03, stp.s1);
      const bq1 = cam.projectRaw(trackRightX, 0.03, stp.s1);
      const bq2 = cam.projectRaw(trackRightX, 0.03, stp.s0);
      const bq3 = cam.projectRaw(trackLeftX, 0.03, stp.s0);
      this.drawClippedQuad4(ctx, cam, bq0, bq1, bq2, bq3, bedFill);
      if (surfacePats && stp.dist < 48) {
        const bedPat = seg.grassTrack && !inTiroir ? surfacePats.turf : isParisSidewalk ? surfacePats.stone : surfacePats.asphalt;
        if (bedPat) {
          ctx.globalAlpha = seg.grassTrack ? 0.28 : 0.18;
          this.drawClippedQuad4(ctx, cam, bq0, bq1, bq2, bq3, bedPat);
          ctx.globalAlpha = 1;
        }
      }

      // Bordures granit verticales et supérieures de la plateforme tramway
      this.drawClippedQuad4(
        ctx,
        cam,
        cam.projectRaw(trackLeftX - 0.12, 0.005, stp.s1),
        cam.projectRaw(trackLeftX, 0.038, stp.s1),
        cam.projectRaw(trackLeftX, 0.038, stp.s0),
        cam.projectRaw(trackLeftX - 0.12, 0.005, stp.s0),
        bedCurbCol
      );
      this.drawClippedQuad4(
        ctx,
        cam,
        cam.projectRaw(trackRightX, 0.038, stp.s1),
        cam.projectRaw(trackRightX + 0.12, 0.005, stp.s1),
        cam.projectRaw(trackRightX + 0.12, 0.005, stp.s0),
        cam.projectRaw(trackRightX, 0.038, stp.s0),
        bedCurbCol
      );

      // Passerelles de service conducteur dans les 2 tiroirs parallèles (aval & origine)
      if (inTerminusTiroir && sMid >= physicalEndS + 8 && sMid <= physicalEndS + 158) {
        this.drawClippedQuad4(
          ctx,
          cam,
          cam.projectRaw(1.55, 0.28, stp.s1),
          cam.projectRaw(2.75, 0.28, stp.s1),
          cam.projectRaw(2.75, 0.28, stp.s0),
          cam.projectRaw(1.55, 0.28, stp.s0),
          '#64748B'
        );
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(1.58, 0.29, stp.s1),
          cam.projectRaw(1.58, 0.29, stp.s0),
          '#FACC15',
          2
        );
        if (sMid >= physicalEndS + 86) {
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(-6.35, 0.28, stp.s1),
            cam.projectRaw(-5.15, 0.28, stp.s1),
            cam.projectRaw(-5.15, 0.28, stp.s0),
            cam.projectRaw(-6.35, 0.28, stp.s0),
            '#64748B'
          );
          this.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(-5.18, 0.29, stp.s1),
            cam.projectRaw(-5.18, 0.29, stp.s0),
            '#FACC15',
            2
          );
        }
      } else if (inOriginTiroir && sMid <= originS - 58 && sMid >= originS - 208) {
        this.drawClippedQuad4(
          ctx,
          cam,
          cam.projectRaw(-6.35, 0.28, stp.s1),
          cam.projectRaw(-5.15, 0.28, stp.s1),
          cam.projectRaw(-5.15, 0.28, stp.s0),
          cam.projectRaw(-6.35, 0.28, stp.s0),
          '#64748B'
        );
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(-5.18, 0.29, stp.s1),
          cam.projectRaw(-5.18, 0.29, stp.s0),
          '#FACC15',
          2
        );
        if (sMid <= originS - 140) {
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(1.55, 0.28, stp.s1),
            cam.projectRaw(2.75, 0.28, stp.s1),
            cam.projectRaw(2.75, 0.28, stp.s0),
            cam.projectRaw(1.55, 0.28, stp.s0),
            '#64748B'
          );
          this.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(1.58, 0.29, stp.s1),
            cam.projectRaw(1.58, 0.29, stp.s0),
            '#FACC15',
            2
          );
        }
      }
    }

    // Lignes batchées de chaussée & chanfrein granit trottoir (T9 uniquement)
    if (!isT14Line) {
      if (!isMirrorView) {
        ctx.strokeStyle = curbRimCol;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let i = 0; i < strips.length; i++) {
          const stp = strips[i];
          if (stp.dist < 60) {
            this.appendClippedLineToPath(ctx, cam, cam.projectRaw(-14.55, 0.144, stp.s1), cam.projectRaw(-14.55, 0.144, stp.s0));
            this.appendClippedLineToPath(ctx, cam, cam.projectRaw(14.55, 0.144, stp.s1), cam.projectRaw(14.55, 0.144, stp.s0));
          }
        }
        ctx.stroke();
      }

      ctx.strokeStyle = 'rgba(226, 232, 240, 0.56)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < strips.length; i++) {
        const stp = strips[i];
        const sMid = (stp.s0 + stp.s1) * 0.5;
        if (sMid > physicalEndS + 5 || sMid < originS - 5) continue;
        if (porteChoisyStation && Math.abs(sMid - porteChoisyStation.s) < 115) continue;
        if (Math.floor(sMid / 6) % 2 === 0) {
          this.appendClippedLineToPath(ctx, cam, cam.projectRaw(-11.65, 0.02, stp.s1), cam.projectRaw(-11.65, 0.02, stp.s0));
          this.appendClippedLineToPath(ctx, cam, cam.projectRaw(9.7, 0.02, stp.s1), cam.projectRaw(9.7, 0.02, stp.s0));
        }
      }
      ctx.stroke();

      ctx.strokeStyle = 'rgba(203, 213, 225, 0.26)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let i = 0; i < strips.length; i++) {
        const stp = strips[i];
        if (stp.dist >= 140) continue;
        const sMid = (stp.s0 + stp.s1) * 0.5;
        if (sMid > physicalEndS + 5 || sMid < originS - 5) continue;
        if (porteChoisyStation && Math.abs(sMid - porteChoisyStation.s) < 115) continue;
        this.appendClippedLineToPath(ctx, cam, cam.projectRaw(-14.2, 0.018, stp.s1), cam.projectRaw(-14.2, 0.018, stp.s0));
        this.appendClippedLineToPath(ctx, cam, cam.projectRaw(-9.15, 0.018, stp.s1), cam.projectRaw(-9.15, 0.018, stp.s0));
        this.appendClippedLineToPath(ctx, cam, cam.projectRaw(5.55, 0.018, stp.s1), cam.projectRaw(5.55, 0.018, stp.s0));
        this.appendClippedLineToPath(ctx, cam, cam.projectRaw(14.2, 0.018, stp.s1), cam.projectRaw(14.2, 0.018, stp.s0));
      }
      ctx.stroke();
    }

    // 4. Surfaces d'intersection & passages piétons (au-dessus du gazon, sous les rails y=0.055)
    for (const ix of intersections) {
      if (ix.kind === 'SPACING_SWITCH' && (ix.hasSwitchIndicator || isT14Line)) continue;
      if (Math.abs(ix.s - cam.camS) > maxDrawDist) continue;
      this.drawIntersectionSurface(ctx, ix, cam);
    }

    // 5. Traverses & Rails métalliques batchés
    const sleeperSpan = isMirrorView ? 95 : 140;
    const sleeperStep = isT14Line ? (isMirrorView ? 2.0 : 1.35) : isMirrorView ? 2.4 : 1.8;
    const straightOriginStart = isT14Line
      ? originS - 62
      : engine.direction === 'NORTHBOUND'
        ? originS - 224
        : originS - 212;
    const straightTermEnd = isT14Line
      ? physicalEndS + 26
      : engine.direction === 'SOUTHBOUND'
        ? routeLengthM + 172
        : routeLengthM + 160;
    const sleeperStart = Math.max(
      !isT14Line && engine.direction === 'NORTHBOUND' ? originS - 570 : straightOriginStart,
      Math.ceil((cam.camS - sleeperSpan) / sleeperStep) * sleeperStep
    );
    const sleeperEnd = Math.min(
      !isT14Line && engine.direction === 'SOUTHBOUND' ? routeLengthM + 520 : straightTermEnd,
      cam.camS + sleeperSpan
    );
    ctx.strokeStyle = isT14Line ? '#475569' : '#1E293B';
    ctx.lineWidth = isMirrorView ? 1.8 : 2.1;
    ctx.beginPath();
    let sleeperSegIdx = 0;
    const segLenSleeper = segments.length;
    while (sleeperSegIdx < segLenSleeper - 1 && segments[sleeperSegIdx].endS < sleeperStart) {
      sleeperSegIdx++;
    }
    for (let sPos = sleeperStart; sPos <= sleeperEnd; sPos += sleeperStep) {
      while (sleeperSegIdx < segLenSleeper - 1 && sPos > segments[sleeperSegIdx].endS) {
        sleeperSegIdx++;
      }
      const seg = segLenSleeper > 0 ? segments[sleeperSegIdx] : getSceneryAt(segments, sPos);
      if (isT14Line) {
        if (sPos >= originS - 60 && sPos <= physicalEndS + 24) {
          this.appendClippedLineToPath(
            ctx,
            cam,
            cam.projectRaw(-1.12, 0.036, sPos),
            cam.projectRaw(1.12, 0.036, sPos)
          );
        }
        continue;
      }
      if (seg.grassTrack && sPos >= originS - 4 && sPos <= physicalEndS + 4) continue;
      if (sPos >= originS - 64 && sPos <= straightTermEnd) {
        this.appendClippedLineToPath(
          ctx,
          cam,
          cam.projectRaw(-1.05, 0.035, sPos),
          cam.projectRaw(1.05, 0.035, sPos)
        );
      }
      if (sPos <= physicalEndS + 42 && sPos >= straightOriginStart) {
        const oppC = engine.getOppTrackOffsetAt(sPos);
        if (Math.abs(oppC) > 0.5) {
          this.appendClippedLineToPath(
            ctx,
            cam,
            cam.projectRaw(oppC - 1.05, 0.035, sPos),
            cam.projectRaw(oppC + 1.05, 0.035, sPos)
          );
        }
      }
      if (sPos >= routeLengthM + 52 && sPos <= routeLengthM + 160) {
        const b2Cx = evaluateTerminusTiroirBranchX(sPos, routeLengthM, 2);
        this.appendClippedLineToPath(
          ctx,
          cam,
          cam.projectRaw(b2Cx - 1.05, 0.035, sPos),
          cam.projectRaw(b2Cx + 1.05, 0.035, sPos)
        );
      }
      if (sPos <= originS - 106 && sPos >= originS - 210) {
        const ob2Cx = evaluateOriginTiroirBranchX(sPos, originS, 2);
        this.appendClippedLineToPath(
          ctx,
          cam,
          cam.projectRaw(ob2Cx - 1.05, 0.035, sPos),
          cam.projectRaw(ob2Cx + 1.05, 0.035, sPos)
        );
      }
      if (engine.direction === 'SOUTHBOUND' && sPos >= routeLengthM + 168 && sPos <= routeLengthM + 516) {
        const dCx = evaluateOrlyDepotBranchX(sPos, routeLengthM, 'SOUTHBOUND');
        this.appendClippedLineToPath(
          ctx,
          cam,
          cam.projectRaw(dCx - 1.05, 0.035, sPos),
          cam.projectRaw(dCx + 1.05, 0.035, sPos)
        );
      } else if (engine.direction === 'NORTHBOUND' && sPos <= originS - 220 && sPos >= originS - 566) {
        const dCx = evaluateOrlyDepotBranchX(sPos, 0, 'NORTHBOUND');
        this.appendClippedLineToPath(
          ctx,
          cam,
          cam.projectRaw(dCx - 1.05, 0.035, sPos),
          cam.projectRaw(dCx + 1.05, 0.035, sPos)
        );
      }
    }
    ctx.stroke();

    // Rails principaux batchés (Voie 1 : originS - 60 .. straightTermEnd ; Voie 2 T9 uniquement)
    const railWetGlow = weather.rainIntensity > 0.25 ? '#E2E8F0' : '#CBD5E1';
    ctx.strokeStyle = railWetGlow;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let i = 0; i < sAnchors.length - 1; i++) {
      const s0 = sAnchors[i];
      const s1 = sAnchors[i + 1];
      if (s1 >= originS - 60 && s0 <= straightTermEnd) {
        const t1s0 = Math.max(s0, originS - 60);
        const t1s1 = Math.min(s1, straightTermEnd);
        if (t1s1 > t1s0) {
          this.appendClippedLineToPath(ctx, cam, cam.projectRaw(-0.72, 0.055, t1s0), cam.projectRaw(-0.72, 0.055, t1s1));
          this.appendClippedLineToPath(ctx, cam, cam.projectRaw(0.72, 0.055, t1s0), cam.projectRaw(0.72, 0.055, t1s1));
        }
      }
      if (!isT14Line) {
        // Voie parallèle Branche 2 du tiroir aval (x = -3.6, terminusS + 86 .. +160)
        if (s1 >= routeLengthM + 86 && s0 <= routeLengthM + 160) {
          const b2s0 = Math.max(s0, routeLengthM + 86);
          const b2s1 = Math.min(s1, routeLengthM + 160);
          if (b2s1 > b2s0) {
            this.appendClippedLineToPath(ctx, cam, cam.projectRaw(-3.6 - 0.72, 0.055, b2s0), cam.projectRaw(-3.6 - 0.72, 0.055, b2s1));
            this.appendClippedLineToPath(ctx, cam, cam.projectRaw(-3.6 + 0.72, 0.055, b2s0), cam.projectRaw(-3.6 + 0.72, 0.055, b2s1));
          }
        }
        // Voie parallèle Branche 2 du tiroir origine (x = 0, originS - 210 .. -140)
        if (s1 >= originS - 210 && s0 <= originS - 140) {
          const ob2s0 = Math.max(s0, originS - 210);
          const ob2s1 = Math.min(s1, originS - 140);
          if (ob2s1 > ob2s0) {
            this.appendClippedLineToPath(ctx, cam, cam.projectRaw(-0.72, 0.055, ob2s0), cam.projectRaw(-0.72, 0.055, ob2s1));
            this.appendClippedLineToPath(ctx, cam, cam.projectRaw(0.72, 0.055, ob2s0), cam.projectRaw(0.72, 0.055, ob2s1));
          }
        }
      }
    }
    ctx.stroke();

    if (!isT14Line) {
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let i = 0; i < sAnchors.length - 1; i++) {
        const s0 = sAnchors[i];
        const s1 = sAnchors[i + 1];
        if (s0 <= physicalEndS + 14 && s1 >= straightOriginStart) {
          const t2s0 = Math.max(s0, straightOriginStart);
          const t2s1 = Math.min(s1, physicalEndS + 14);
          if (t2s1 > t2s0) {
            const opp0 = engine.getOppTrackOffsetAt(t2s0);
            const opp1 = engine.getOppTrackOffsetAt(t2s1);
            if (Math.abs(opp0) > 0.5 || Math.abs(opp1) > 0.5) {
              this.appendClippedLineToPath(ctx, cam, cam.projectRaw(opp0 - 0.72, 0.055, t2s0), cam.projectRaw(opp1 - 0.72, 0.055, t2s1));
              this.appendClippedLineToPath(ctx, cam, cam.projectRaw(opp0 + 0.72, 0.055, t2s0), cam.projectRaw(opp1 + 0.72, 0.055, t2s1));
            }
          }
        }
      }
      ctx.stroke();
    }

    // Voie de raccordement Dépôt d'Orly (après les 2 emplacements du tiroir, T9 uniquement)
    const depotBranchMin = engine.direction === 'SOUTHBOUND' ? routeLengthM + 168 : originS - 568;
    const depotBranchMax = engine.direction === 'SOUTHBOUND' ? routeLengthM + 518 : originS - 220;
    if (!isT14Line && engine.orlyDepotSignal && maxRenderS >= depotBranchMin && minRenderS <= depotBranchMax) {
      const swStart = engine.direction === 'SOUTHBOUND' ? routeLengthM + 168 : originS - 270;
      const swEnd = engine.direction === 'SOUTHBOUND' ? routeLengthM + 218 : originS - 220;
      const depotToDepot = engine.orlyDepotSignal?.aspect === 'TO_DEPOT';
      // Lame d'aiguillage courbée (50 m)
      if (maxRenderS >= swStart && minRenderS <= swEnd) {
        const steps = 12;
        for (const railOffset of [-0.72, 0.72]) {
          for (let i = 0; i < steps; i++) {
            const sa = swStart + (i / steps) * (swEnd - swStart);
            const sb = swStart + ((i + 1) / steps) * (swEnd - swStart);
            const xa =
              evaluateOrlyDepotBranchX(
                sa,
                engine.direction === 'SOUTHBOUND' ? routeLengthM : 0,
                engine.direction
              ) + railOffset;
            const xb =
              evaluateOrlyDepotBranchX(
                sb,
                engine.direction === 'SOUTHBOUND' ? routeLengthM : 0,
                engine.direction
              ) + railOffset;
            this.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(xa, 0.058, sa),
              cam.projectRaw(xb, 0.058, sb),
              depotToDepot ? '#FBBF24' : '#94A3B8',
              depotToDepot ? 2.6 : 1.9
            );
          }
        }
      }
      // Ligne droite prolongée vers la halle du Dépôt d'Orly
      const straightDepMin = engine.direction === 'SOUTHBOUND' ? routeLengthM + 218 : originS - 568;
      const straightDepMax = engine.direction === 'SOUTHBOUND' ? routeLengthM + 518 : originS - 270;
      const depotRailX = engine.direction === 'SOUTHBOUND' ? 4.0 : -7.6;
      ctx.strokeStyle = railWetGlow;
      ctx.lineWidth = 2.3;
      ctx.beginPath();
      for (let i = 0; i < sAnchors.length - 1; i++) {
        const s0 = sAnchors[i];
        const s1 = sAnchors[i + 1];
        if (s1 >= straightDepMin && s0 <= straightDepMax) {
          const ds0 = Math.max(s0, straightDepMin);
          const ds1 = Math.min(s1, straightDepMax);
          if (ds1 > ds0) {
            this.appendClippedLineToPath(
              ctx,
              cam,
              cam.projectRaw(depotRailX - 0.72, 0.055, ds0),
              cam.projectRaw(depotRailX - 0.72, 0.055, ds1)
            );
            this.appendClippedLineToPath(
              ctx,
              cam,
              cam.projectRaw(depotRailX + 0.72, 0.055, ds0),
              cam.projectRaw(depotRailX + 0.72, 0.055, ds1)
            );
          }
        }
      }
      ctx.stroke();

      // Moteur d'aiguillage physique au sol vers le Dépôt d'Orly
      const motS = engine.orlyDepotSignal?.switchStartS ?? 0;
      const motX = engine.direction === 'SOUTHBOUND' ? 1.15 : -4.75;
      const motDep = cam.project(motX, 0.14, motS);
      if (motDep) {
        const mw = motDep.scale * 0.4;
        if (mw >= 1.5) {
          ctx.fillStyle = depotToDepot ? '#F59E0B' : '#334155';
          ctx.fillRect(motDep.x - mw * 0.5, motDep.y - mw * 0.5, mw, mw * 0.75);
          ctx.fillStyle =
            engine.orlyDepotSignal?.aspect === 'TO_DEPOT'
              ? '#F97316'
              : engine.orlyDepotSignal?.aspect === 'TO_LINE'
                ? '#22C55E'
                : '#EF4444';
          ctx.beginPath();
          ctx.arc(motDep.x, motDep.y - mw * 0.55, Math.max(1.8, mw * 0.34), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Aiguillages Terminus & Origine (T9 uniquement — voie unique intégrale sur T14)
    const playerCabBTpSt =
      !isT14Line && tram.activeCab === 'B' && engine.playerShortTurnStationId
        ? stations.find((st) => st.id === engine.playerShortTurnStationId)
        : undefined;
    if (!isT14Line) {
      const isProvisionalActiveTerm = Math.abs(activeTermS - physicalEndS) >= 20;
      const excludeSelfTerm =
        tram.s >= physicalEndS - 50 &&
        (tram.terminusPhase === 'IN_TIROIR' || tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
          ? 'PLAYER'
          : undefined;
      if (Math.abs(activeTermS - cam.camS) < maxDrawDist + 120) {
        const termTiroirOpen =
          !isProvisionalActiveTerm &&
          (tram.s >= activeTermS - 20
            ? tram.tiroirShuntOpen
            : engine.isTrack2TerminusDepartureClear(activeTermS, excludeSelfTerm) &&
              !engine.isTrafficInterruptedAt(activeTermS + 5));
        const termEntryAspect = isProvisionalActiveTerm
          ? 'RED_HORIZONTAL'
          : engine.getTerminusTiroirEntryAspect(activeTermS, 'PLAYER');
        const termBranch2Active =
          !isProvisionalActiveTerm &&
          (termEntryAspect === 'ORANGE_DIAGONAL' ||
            (tram.tiroirBranch === 2 && tram.s > activeTermS + 44) ||
            engine.aheadTrams.some((a) => (a.tiroirBranch ?? 1) === 2 && a.s > activeTermS + 44) ||
            engine.oppositeTrams.some((o) => (o.tiroirBranch ?? 1) === 2 && o.s + 45 > activeTermS + 44));
        this.drawTerminusTurnoutRails(
          ctx,
          cam,
          activeTermS,
          engine.terminusSwitch?.aspect === 'ORANGE_DIAGONAL',
          termTiroirOpen,
          termBranch2Active,
          !isProvisionalActiveTerm
        );
      }
      if (isProvisionalActiveTerm && Math.abs(physicalEndS - cam.camS) < maxDrawDist + 160) {
        const physTiroirOpen =
          tram.s >= physicalEndS - 20
            ? tram.tiroirShuntOpen
            : engine.isTrack2TerminusDepartureClear(physicalEndS, excludeSelfTerm) &&
              !engine.isTrafficInterruptedAt(physicalEndS + 5);
        const physEntryAspect = engine.getTerminusTiroirEntryAspect(physicalEndS, 'PLAYER');
        const physBranch2Active =
          physEntryAspect === 'ORANGE_DIAGONAL' ||
          (tram.tiroirBranch === 2 && tram.s > physicalEndS + 44) ||
          engine.aheadTrams.some((a) => (a.tiroirBranch ?? 1) === 2 && a.s > physicalEndS + 44) ||
          engine.oppositeTrams.some((o) => (o.tiroirBranch ?? 1) === 2 && o.s + 45 > physicalEndS + 44);
        this.drawTerminusTurnoutRails(
          ctx,
          cam,
          physicalEndS,
          false,
          physTiroirOpen,
          physBranch2Active,
          true
        );
      }

      // Aiguillages Terminus Origine (Voie 2 arrivée -> Voie 1 départ + Crossover + Faisceau Y 2 tiroirs parallèles)
      if (Math.abs(originS - cam.camS) < maxDrawDist + 185) {
        const excludeSelfOrigin =
          tram.s <= originS + 75 &&
          (tram.terminusPhase === 'IN_TIROIR' || tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
            ? 'PLAYER'
            : undefined;
        const originShuntOpen =
          (engine.isTrack1OriginDepartureClear(excludeSelfOrigin) &&
            !engine.isTrafficInterruptedAt(-55)) ||
          engine.aheadTrams.some(
            (a) => a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' && a.s <= originS + 10
          ) ||
          (tram.activeCab === 'A' &&
            tram.s > originS - 102 &&
            tram.terminusPhase === 'SHUNT_TO_DEPARTURE');
        const originEntryAspect = engine.getOriginTiroirEntryAspect('PLAYER');
        const originBranch2Active =
          originEntryAspect === 'ORANGE_DIAGONAL' ||
          (tram.tiroirBranch === 2 && tram.s < originS - 98) ||
          engine.oppositeTrams.some((o) => (o.tiroirBranch ?? 1) === 2 && o.s < originS - 98) ||
          engine.aheadTrams.some((a) => (a.tiroirBranch ?? 1) === 2 && a.s - 45 < originS - 98);
        this.drawOriginTurnoutRails(
          ctx,
          cam,
          originS,
          engine.originSwitch?.aspect === 'ORANGE_DIAGONAL',
          originShuntOpen,
          true,
          originBranch2Active
        );
      }

      // Aiguillage diagonal individuel pour Terminus Provisoire Cabine B (Voie 2 -> Voie 1)
      if (
        playerCabBTpSt &&
        playerCabBTpSt.order > 1 &&
        Math.abs(playerCabBTpSt.s - cam.camS) < maxDrawDist + 185
      ) {
        this.drawOriginTurnoutRails(
          ctx,
          cam,
          playerCabBTpSt.s,
          engine.originSwitch?.aspect === 'ORANGE_DIAGONAL',
          false,
          false
        );
      }

      // Afficher en permanence toutes les bretelles diagonales des terminus provisoires (même non utilisées)
      const crossoverSignals = engine.getCrossoverSignals();
      for (const co of crossoverSignals) {
        if (Math.abs(co.s - cam.camS) >= maxDrawDist + 190) continue;
        const coveredVo1 =
          Math.abs(co.s - activeTermS) < 12 || Math.abs(co.s - physicalEndS) < 12;
        if (!coveredVo1 && co.s > originS + 120) {
          this.drawTerminusTurnoutRails(
            ctx,
            cam,
            co.s,
            co.vo1DiagActive || co.vo1Aspect === 'ORANGE_DIAGONAL',
            false,
            false,
            false
          );
        }
        const coveredVo2 =
          Math.abs(co.s - originS) < 12 ||
          (playerCabBTpSt !== undefined && Math.abs(co.s - playerCabBTpSt.s) < 12);
        if (!coveredVo2 && co.s < physicalEndS - 120) {
          this.drawOriginTurnoutRails(
            ctx,
            cam,
            co.s,
            co.vo2DiagActive || co.vo2Aspect === 'ORANGE_DIAGONAL',
            false,
            false
          );
        }
      }
    }

    // Lignes aériennes de contact batchées (LAC à 5.4 m)
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = 0; i < sAnchors.length - 1; i++) {
      const s0 = sAnchors[i];
      const s1 = sAnchors[i + 1];
      if (s1 >= originS - 60 && s0 <= straightTermEnd) {
        const c1s0 = Math.max(s0, originS - 60);
        const c1s1 = Math.min(s1, straightTermEnd);
        if (c1s1 > c1s0) {
          this.appendClippedLineToPath(ctx, cam, cam.projectRaw(0, 5.4, c1s0), cam.projectRaw(0, 5.4, c1s1));
        }
      }
    }
    ctx.stroke();

    if (!isT14Line) {
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.35)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let i = 0; i < sAnchors.length - 1; i++) {
        const s0 = sAnchors[i];
        const s1 = sAnchors[i + 1];
        if (s0 <= physicalEndS + 14 && s1 >= straightOriginStart) {
          const c2s0 = Math.max(s0, straightOriginStart);
          const c2s1 = Math.min(s1, physicalEndS + 14);
          if (c2s1 > c2s0) {
            const opp0 = engine.getOppTrackOffsetAt(c2s0);
            const opp1 = engine.getOppTrackOffsetAt(c2s1);
            if (Math.abs(opp0) > 0.5 || Math.abs(opp1) > 0.5) {
              this.appendClippedLineToPath(ctx, cam, cam.projectRaw(opp0, 5.4, c2s0), cam.projectRaw(opp1, 5.4, c2s1));
            }
          }
        }
        // LAC Branche 2 tiroir aval
        if (s1 >= routeLengthM + 52 && s0 <= routeLengthM + 160) {
          const b2c0 = Math.max(s0, routeLengthM + 52);
          const b2c1 = Math.min(s1, routeLengthM + 160);
          if (b2c1 > b2c0) {
            const bx0 = evaluateTerminusTiroirBranchX(b2c0, routeLengthM, 2);
            const bx1 = evaluateTerminusTiroirBranchX(b2c1, routeLengthM, 2);
            this.appendClippedLineToPath(ctx, cam, cam.projectRaw(bx0, 5.4, b2c0), cam.projectRaw(bx1, 5.4, b2c1));
          }
        }
        // LAC Branche 2 tiroir origine
        if (s1 >= originS - 210 && s0 <= originS - 106) {
          const ob2c0 = Math.max(s0, originS - 210);
          const ob2c1 = Math.min(s1, originS - 106);
          if (ob2c1 > ob2c0) {
            const obx0 = evaluateOriginTiroirBranchX(ob2c0, originS, 2);
            const obx1 = evaluateOriginTiroirBranchX(ob2c1, originS, 2);
            this.appendClippedLineToPath(ctx, cam, cam.projectRaw(obx0, 5.4, ob2c0), cam.projectRaw(obx1, 5.4, ob2c1));
          }
        }
      }
      ctx.stroke();

      // LAC aérienne de la voie de raccordement au Dépôt d'Orly
      if (maxRenderS >= depotBranchMin && minRenderS <= depotBranchMax) {
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        for (let i = 0; i < sAnchors.length - 1; i++) {
          const s0 = sAnchors[i];
          const s1 = sAnchors[i + 1];
          if (s1 >= depotBranchMin && s0 <= depotBranchMax) {
            const cs0 = Math.max(s0, depotBranchMin);
            const cs1 = Math.min(s1, depotBranchMax);
            if (cs1 > cs0) {
              const cx0 = evaluateOrlyDepotBranchX(
                cs0,
                engine.direction === 'SOUTHBOUND' ? routeLengthM : 0,
                engine.direction
              );
              const cx1 = evaluateOrlyDepotBranchX(
                cs1,
                engine.direction === 'SOUTHBOUND' ? routeLengthM : 0,
                engine.direction
              );
              this.appendClippedLineToPath(ctx, cam, cam.projectRaw(cx0, 5.4, cs0), cam.projectRaw(cx1, 5.4, cs1));
            }
          }
        }
        ctx.stroke();
      }
    }

    // 5b. Faisceau des phares avant de la rame à l'aube, au crépuscule, de nuit ou sous tunnel
    if (tram.headlights && tram.powered && effDaylight < 0.85) {
      const fwdDir = tram.activeCab === 'A' ? 1 : -1;
      const beamStrength = (1 - effDaylight) * 0.48;
      const beamBands: [number, number, number, number][] = [
        [2, 22, 2.1, beamStrength * 0.78],
        [22, 54, 3.8, beamStrength * 0.48],
        [54, 96, 5.9, beamStrength * 0.22],
      ];
      for (const [d0, d1, halfW, alpha] of beamBands) {
        const sA = tram.s + fwdDir * d0;
        const sB = tram.s + fwdDir * d1;
        const xC = tram.lateralX;
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xC - halfW, 0.07, sB),
            cam.projectRaw(xC + halfW, 0.07, sB),
            cam.projectRaw(xC + Math.max(0.85, halfW * 0.42), 0.07, sA),
            cam.projectRaw(xC - Math.max(0.85, halfW * 0.42), 0.07, sA),
          ],
          `rgba(254, 249, 195, ${alpha.toFixed(3)})`
        );
      }
      // Double noyau optique sur les rails devant la rame
      for (const lampX of [-0.62, 0.62]) {
        const sA = tram.s + fwdDir * 2.5;
        const sB = tram.s + fwdDir * 28;
        const xC = tram.lateralX + lampX;
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xC - 0.65, 0.075, sB),
            cam.projectRaw(xC + 0.65, 0.075, sB),
            cam.projectRaw(xC + 0.22, 0.075, sA),
            cam.projectRaw(xC - 0.22, 0.075, sA),
          ],
          `rgba(255, 253, 224, ${(beamStrength * 0.55).toFixed(3)})`
        );
      }
    }

    // 6. Objets fixes & mobiles triés du plus loin au plus proche (distance caméra réelle)
    type RenderItem = { dist: number; draw: () => void };
    const items: RenderItem[] = [];

    const pushIfVisible = (worldS: number, worldX: number, draw: () => void, distBias = 0) => {
      const p = cam.projectRaw(worldX, 0, worldS);
      if (p.rz < -52 || p.rz > maxDrawDist + 65) return;
      items.push({ dist: p.rz + distBias, draw });
    };

    // Immeubles & arbres avenue tous les 24m (garde les vitres latérales pleinement peuplées)
    const sceneryMaxDist = Math.min(isMirrorView ? 185 : 260, maxDrawDist);
    const sceneryMinRz = isMirrorView ? -18 : -30;
    const firstProp = Math.ceil(minRenderS / 24) * 24;
    let scenerySegIdx = 0;
    const segLenScenery = segments.length;
    while (scenerySegIdx < segLenScenery - 1 && segments[scenerySegIdx].endS < firstProp) {
      scenerySegIdx++;
    }
    let ixScan = 0;
    const ixCount = intersections.length;
    let stationScan = 0;
    const stationCount = stations.length;
    let t14BridgeSpans: { startS: number; endS: number }[] | null = null;
    if (isT14Line && engine.structures) {
      t14BridgeSpans = [];
      for (const st of engine.structures) {
        if (st.kind === 'CANAL_BRIDGE' || st.kind === 'MORIN_RIVER_BRIDGE') {
          t14BridgeSpans.push({ startS: st.startS - 16, endS: st.endS + 8 });
        }
      }
    }
    for (let sPos = firstProp; sPos <= maxRenderS; sPos += 24) {
      const p = cam.projectRaw(0, 0, sPos);
      if (p.rz < sceneryMinRz || p.rz > sceneryMaxDist) continue;
      while (scenerySegIdx < segLenScenery - 1 && sPos > segments[scenerySegIdx].endS) {
        scenerySegIdx++;
      }
      const seg = segLenScenery > 0 ? segments[scenerySegIdx] : getSceneryAt(segments, sPos);
      while (ixScan < ixCount) {
        const ixS = intersections[ixScan];
        const backSpan = ixS.isRoundabout ? (ixS.roundaboutRadiusM ?? 38) + 24 : 14;
        if (ixS.s + backSpan <= sPos) ixScan++;
        else break;
      }
      let nearIx = false;
      let nearSignalSightline = false;
      for (let j = ixScan; j < ixCount; j++) {
        const ix = intersections[j];
        const fwdSpan = ix.isRoundabout ? (ix.roundaboutRadiusM ?? 38) + 24 : 34;
        if (ix.s - fwdSpan >= sPos) break;
        if (ix.kind === 'INTERSECTION') {
          nearIx = true;
          break;
        }
        const sSigF = ix.s - ix.widthM * 0.5 - 2.5;
        const sSigR = ix.s + ix.widthM * 0.5 + 2.5;
        if (Math.abs(sPos - sSigF) < 12 || Math.abs(sPos - sSigR) < 12) {
          nearSignalSightline = true;
        }
      }
      if (!nearIx) {
        while (stationScan < stationCount && stations[stationScan].s + 28 < sPos) {
          stationScan++;
        }
        let nearStationFurniture = false;
        let suppressT14RightFence = false;
        let suppressRightBuilding = false;
        for (let sj = stationScan; sj < stationCount; sj++) {
          const st = stations[sj];
          if (st.s - 72 > sPos) break;
          if (sPos >= st.s - 60 && sPos <= st.s + 18) {
            nearStationFurniture = true;
          }
          if (sPos + 24 >= st.s - 58 && sPos <= st.s + 10) {
            suppressT14RightFence = true;
          }
          if (
            (st.id === 'aeroport-orly-t4' && sPos >= st.s - 14 && sPos <= st.s + 32) ||
            (st.id === 'place-ditalie' && sPos >= st.s - 26 && sPos <= st.s + 28)
          ) {
            suppressRightBuilding = true;
          }
        }
        let inBridgeSpan = false;
        if (t14BridgeSpans) {
          for (let bi = 0; bi < t14BridgeSpans.length; bi++) {
            const b = t14BridgeSpans[bi];
            if (sPos >= b.startS && sPos <= b.endS) {
              inBridgeSpan = true;
              break;
            }
          }
        }
        if (!inBridgeSpan) {
          for (const side of [-1, 1] as const) {
            const pSide = cam.projectRaw(side * 16.5, 0, sPos);
            if (pSide.rz < sceneryMinRz || pSide.rz > sceneryMaxDist + 16) continue;
            items.push({
              dist: Math.max(0.5, pSide.rz + 8),
              draw: () =>
                isT14Line
                  ? drawT14ScenerySlice(
                      ctx,
                      cam,
                      sPos,
                      seg.scenery,
                      tod.daylight,
                      weather.rainIntensity,
                      side,
                      this.boundClippedQuad,
                      this.boundClippedLine,
                      suppressT14RightFence
                    )
                  : this.drawScenerySlice(
                      ctx,
                      cam,
                      sPos,
                      seg.scenery,
                      tod.daylight,
                      weather.rainIntensity,
                      isMirrorView,
                      side,
                      nearStationFurniture || nearSignalSightline,
                      side > 0 && suppressRightBuilding
                    ),
            });
          }
        }
      }
    }

    // Poteaux LAC tous les 36m (hors zones d'aiguillage terminus sur T9)
    const firstMast = Math.max(
      isT14Line
        ? originS - 54
        : engine.direction === 'NORTHBOUND'
          ? originS - 555
          : originS - 208,
      Math.ceil(minRenderS / 36) * 36
    );
    const lastMast = Math.min(
      isT14Line
        ? physicalEndS + 20
        : engine.direction === 'SOUTHBOUND'
          ? routeLengthM + 505
          : routeLengthM + 156,
      maxRenderS
    );
    for (let sPos = firstMast; sPos <= lastMast; sPos += 36) {
      const p = cam.projectRaw(0, 0, sPos);
      if (p.rz < 0.45 || p.rz > maxDrawDist) continue;
      let mastBlocked = false;
      for (let ji = 0; ji < intersections.length; ji++) {
        const ix = intersections[ji];
        if (ix.isRoundabout) {
          const rbR = ix.roundaboutRadiusM ?? 38;
          if (Math.abs(sPos - ix.s) < rbR + 7) {
            mastBlocked = true;
            break;
          }
        } else {
          const sSigF = ix.s - ix.widthM * 0.5 - 2.5;
          const sSigR = ix.s + ix.widthM * 0.5 + 2.5;
          if (Math.abs(sPos - sSigF) < 9 || Math.abs(sPos - sSigR) < 9) {
            mastBlocked = true;
            break;
          }
        }
      }
      if (mastBlocked) continue;
      const kCurve = getSmoothCurvatureAt(segments, sPos);
      if (isT14Line) {
        items.push({
          dist: p.rz,
          draw: () => drawT14CatenaryMast(ctx, cam, sPos, 0, kCurve),
        });
        continue;
      }
      if (
        (engine.direction === 'SOUTHBOUND' && sPos > physicalEndS + 205) ||
        (engine.direction === 'NORTHBOUND' && sPos < originS - 255)
      ) {
        const depotCx = evaluateOrlyDepotBranchX(
          sPos,
          engine.direction === 'SOUTHBOUND' ? routeLengthM : 0,
          engine.direction
        );
        items.push({
          dist: p.rz,
          draw: () => this.drawCatenaryMast(ctx, cam, sPos, depotCx, 'OUTER_LEFT_SINGLE', kCurve),
        });
        continue;
      }
      const inSwitchZone =
        (sPos >= activeTermS - 82 && sPos <= activeTermS - 42) ||
        (sPos >= activeTermS + 3 && sPos <= activeTermS + 46) ||
        (sPos >= originS - 102 && sPos <= originS - 56) ||
        (sPos >= originS + 18 && sPos <= originS + 62) ||
        (playerCabBTpSt !== undefined &&
          playerCabBTpSt.order > 1 &&
          sPos >= playerCabBTpSt.s + 18 &&
          sPos <= playerCabBTpSt.s + 62);
      const inTiroir = sPos > physicalEndS + 46 || sPos < originS - 56;
      const oppCenter = engine.getOppTrackOffsetAt(sPos);
      const gantryMode =
        sPos < originS - 64
          ? 'OUTER_LEFT_SINGLE'
          : inSwitchZone || inTiroir
            ? 'OUTER_RIGHT'
            : 'DUAL';
      items.push({
        dist: p.rz,
        draw: () => this.drawCatenaryMast(ctx, cam, sPos, oppCenter, gantryMode, kCurve),
      });
    }

    const cullMinS = isDriving ? cam.camS - 55 : cam.camS - maxDrawDist - 55;
    const cullMaxS = cam.camS + (isDriving ? Math.min(350, maxDrawDist + 10) : maxDrawDist + 45);

    // Panneaux TIV vitesse (jamais sur les quais ni devant les signaux, sans chevauchement)
    this.placedSignRightS.length = 0;
    this.placedSignLeftS.length = 0;
    const revSpeedSignX = isT14Line ? -2.6 : -6.2;
    for (const zone of speedZones) {
      if (zone.startS >= cullMinS && zone.startS <= cullMaxS) {
        const safeS = this.findSafeSignS(
          zone.startS,
          -1,
          stations,
          intersections,
          this.placedSignRightS,
          originS - 50,
          routeLengthM + 100
        );
        if (safeS !== null) {
          pushIfVisible(safeS, 2.6, () =>
            this.drawSpeedSign(ctx, cam, safeS, zone.limitKmh, 2.6, -1)
          );
        }
      }
      if (zone.endS < routeLengthM && zone.endS >= cullMinS && zone.endS <= cullMaxS) {
        const safeRevS = this.findSafeSignS(
          zone.endS,
          1,
          stations,
          intersections,
          this.placedSignLeftS,
          originS - 50,
          routeLengthM + 100
        );
        if (safeRevS !== null) {
          pushIfVisible(safeRevS, revSpeedSignX, () =>
            this.drawSpeedSign(ctx, cam, safeRevS, zone.limitKmh, revSpeedSignX, 1)
          );
        }
      }
    }

    // Panneaux fixes (GONG, 45m, CC, AIG, TIROIR) avec dégagement automatique des quais et signaux
    for (const sign of signs) {
      if (sign.s < cullMinS || sign.s > cullMaxS) continue;
      const isPlatformExactSign = sign.kind === 'STOP_45M' || sign.kind === 'TIROIR_STOP';
      if (isPlatformExactSign) {
        const sx = sign.lateralX ?? 1.85;
        pushIfVisible(sign.s, sx, () => this.drawTrackSign(ctx, cam, sign));
        continue;
      }
      const isLeft = (sign.lateralX ?? 2.5) < 0;
      const targetList = isLeft ? this.placedSignLeftS : this.placedSignRightS;
      const safeSignS = this.findSafeSignS(
        sign.s,
        isLeft ? 1 : -1,
        stations,
        intersections,
        targetList,
        originS - 180,
        routeLengthM + 150
      );
      if (safeSignS === null) continue;
      const sx = sign.lateralX ?? 2.5;
      const adjustedSign = safeSignS === sign.s ? sign : { ...sign, s: safeSignS };
      pushIfVisible(safeSignS, sx, () => this.drawTrackSign(ctx, cam, adjustedSign));
    }

    // Quais & Scénographie des stations
    const tramLenM = engine.getTramLengthM();
    for (const st of stations) {
      if (st.s + 95 < cullMinS || st.s - 95 > cullMaxS) continue;
      const distCenter = cam.projectRaw(isT14Line ? 1.8 : -1.8, 0, st.s - 25).rz;
      if (distCenter < -62 || distCenter > maxDrawDist + 85) continue;

      const isOrigin = st.order === 1;
      const isPhysicalEnd = st.order === stations.length;
      const isCabBTpSt = !isT14Line && tram.activeCab === 'B' && engine.playerShortTurnStationId === st.id;
      const isTerm =
        st.id === lineTermStation.id ||
        (!isT14Line && engine.playerShortTurnStationId === st.id && Math.abs(tram.s - st.s) < 95);
      const isDockedHere =
        tram.doorState !== 'CLOSED' &&
        (tram.activeCab === 'B'
          ? Math.abs(tram.s - (st.s - tramLenM)) <= 11
          : Math.abs(tram.s - st.s) <= 11);
      const returnBoardedDone =
        (isTerm || isCabBTpSt) &&
        Math.abs(tram.s - st.s) < 95 &&
        tram.activeCab === 'B' &&
        tram.departureAuthorized &&
        tram.doorState === 'CLOSED';
      const suppressForPartialOrHlp = engine.evacuatedEmptyRun;
      const leftRole: 'NORMAL' | 'ARRIVAL_ONLY' | 'TERMINUS_DEPARTURE' = isOrigin
        ? 'ARRIVAL_ONLY'
        : isCabBTpSt
          ? 'NORMAL'
          : isTerm
            ? tram.activeCab === 'A'
              ? 'ARRIVAL_ONLY'
              : 'TERMINUS_DEPARTURE'
            : 'NORMAL';
      const rightRole: 'NORMAL' | 'ARRIVAL_ONLY' | 'TERMINUS_DEPARTURE' = isT14Line
        ? isOrigin
          ? tram.activeCab === 'A'
            ? 'TERMINUS_DEPARTURE'
            : 'ARRIVAL_ONLY'
          : isPhysicalEnd
            ? tram.activeCab === 'B'
              ? 'TERMINUS_DEPARTURE'
              : 'ARRIVAL_ONLY'
            : 'NORMAL'
        : isCabBTpSt
          ? 'TERMINUS_DEPARTURE'
          : isTerm
            ? 'ARRIVAL_ONLY'
            : 'NORMAL';
      const isLeftActivePlat = isT14Line
        ? false
        : isCabBTpSt || (isOrigin && tram.activeCab === 'B' && tram.onDepartureTrack)
          ? tram.lateralX < -1.8
          : isTerm && (tram.onDepartureTrack || tram.activeCab === 'B');
      const isRightActivePlat = isT14Line
        ? true
        : isCabBTpSt || (isOrigin && tram.activeCab === 'B' && tram.onDepartureTrack)
          ? tram.lateralX >= -1.8
          : !(isTerm && (tram.onDepartureTrack || tram.activeCab === 'B'));

      const forwardDest = engine.getCanonicalForwardDest();
      const reverseDest = engine.getCanonicalReverseDest();
      const leftSielS = st.s - 32.5;
      const rightSielS = st.s - 17.5;
      const sielVisible =
        Math.abs(distCenter) <= 135 &&
        (isT14Line ||
          this.isSielBoardInViewport(cam, width, height, -5.82, leftSielS, 135) ||
          this.isSielBoardInViewport(cam, width, height, 2.22, rightSielS, 135));
      const stSiel = sielVisible ? engine.getStationSielInfo(st.id) : undefined;

      // Pôle majeur Esbly : 3 voies parallèles, 2 quais centraux et aiguillages en X
      if (isT14Line && st.id === 'esbly') {
        const esblyS = st.s;
        const hubSnapshot = engine.esblyHub;
        const dayLvl = tod.daylight;
        pushIfVisible(esblyS, 0, () => {
          drawEsblyHub3D(
            ctx,
            cam,
            esblyS,
            dayLvl,
            (c, cm, q, fill) => this.drawClippedQuad(c, cm, q, fill),
            (c, cm, p0, p1, stroke, w) => this.drawClippedLine(c, cm, p0, p1, stroke, w),
            hubSnapshot
          );
        });
      }

      // Chaque élément des quais est trié individuellement en 3D
      if (!isT14Line) {
        this.pushPlatformToItems(
          items,
          maxDrawDist,
          ctx,
          cam,
          st,
          st.s - 51,
          st.s + 6,
          -4.95,
          -8.95,
          isLeftActivePlat,
          isDockedHere && isLeftActivePlat,
          tram.stationDwellProgress,
          timeMs,
          leftRole,
          returnBoardedDone || suppressForPartialOrHlp,
          weather.rainIntensity,
          reverseDest,
          tod.dayFactor,
          stSiel,
          true
        );
      }
      const rightDestLabel = isT14Line && tram.activeCab === 'B' ? reverseDest : forwardDest;
      this.pushPlatformToItems(
        items,
        maxDrawDist,
        ctx,
        cam,
        st,
        st.s - 51,
        st.s + 6,
        1.35,
        5.35,
        isRightActivePlat,
        isDockedHere && isRightActivePlat,
        tram.stationDwellProgress,
        timeMs,
        rightRole,
        suppressForPartialOrHlp && Math.abs(tram.s - st.s) < 260,
        weather.rainIntensity,
        rightDestLabel,
        tod.dayFactor,
        stSiel,
        isT14Line && tram.activeCab === 'B'
      );

      if (!isT14Line && (st.order === 1 || isPhysicalEnd || st.id === 'porte-de-choisy')) {
        this.pushTerminusSceneryToItems(items, maxDrawDist, ctx, cam, st, isPhysicalEnd, timeMs);
      }
    }

    if (!isT14Line) {
      // Signal d'aiguillage terminus (50m avant le quai d'arrivée)
      if (engine.terminusSwitch) {
        const ts = engine.terminusSwitch;
        pushIfVisible(ts.s, 2.25, () =>
          this.drawTerminusSwitchSignal(ctx, cam, ts, 2.25, -1)
        );
      }

      // Signal d'aiguillage terminus origine (Voie 2, pour rames descendantes)
      if (engine.originSwitch) {
        const os = engine.originSwitch;
        pushIfVisible(os.s, -5.85, () =>
          this.drawTerminusSwitchSignal(ctx, cam, os, -5.85, 1)
        );
      }

      // Signaux d'aiguillage fixes de tous les terminus provisoires (vert vertical par défaut si non utilisés)
      const crossoverSignals = engine.getCrossoverSignals();
      for (const co of crossoverSignals) {
        const coveredVo1 =
          engine.terminusSwitch !== null && Math.abs(engine.terminusSwitch.s - co.vo1SignalS) < 15;
        if (!coveredVo1 && co.s > originS + 120) {
          pushIfVisible(co.vo1SignalS, 2.25, () =>
            this.drawTerminusSwitchSignal(
              ctx,
              cam,
              {
                id: `${co.stationId}-vo1`,
                name: `Aiguille V1 ${co.stationName}`,
                s: co.vo1SignalS,
                switchStartS: co.s - 76,
                switchEndS: co.s - 46,
                aspect: co.vo1Aspect,
                occupiedTimer: 0,
                directToDeparture: co.vo1DiagActive,
                violationLogged: false,
              },
              2.25,
              -1
            )
          );
        }
        const coveredVo2 =
          engine.originSwitch !== null && Math.abs(engine.originSwitch.s - co.vo2SignalS) < 15;
        if (!coveredVo2 && co.s < physicalEndS - 120) {
          pushIfVisible(co.vo2SignalS, -5.85, () =>
            this.drawTerminusSwitchSignal(
              ctx,
              cam,
              {
                id: `${co.stationId}-vo2`,
                name: `Aiguille V2 ${co.stationName}`,
                s: co.vo2SignalS,
                switchStartS: co.s + 54,
                switchEndS: co.s + 24,
                aspect: co.vo2Aspect,
                occupiedTimer: 0,
                directToDeparture: co.vo2DiagActive,
                violationLogged: false,
              },
              -5.85,
              1
            )
          );
        }
      }

      // Signal 1 d'entrée du tiroir terminus (uniquement au terminus physique final, jamais sur un TP intermédiaire)
      const termTiroirEntryAspect = engine.getTerminusTiroirEntryAspect(physicalEndS, 'PLAYER');
      pushIfVisible(physicalEndS + 11, 1.65, () =>
        this.drawTiroirEntrySignal(ctx, cam, physicalEndS + 11, termTiroirEntryAspect, 1.65, -1)
      );

      // Signal 1 d'entrée du tiroir origine (Voie 2 arrivée -> zone d'aiguillage des 2 tiroirs parallèles)
      const originTiroirEntryAspect = engine.getOriginTiroirEntryAspect('PLAYER');
      pushIfVisible(originS - 57, -5.25, () =>
        this.drawTiroirEntrySignal(ctx, cam, originS - 57, originTiroirEntryAspect, -5.25, 1)
      );

      // Signaux 2 & 3 de manœuvre de sortie des 2 tiroirs parallèles (terminus aval physique)
      const excludeSelfTermShunt =
        tram.s >= physicalEndS - 50 &&
        (tram.terminusPhase === 'IN_TIROIR' || tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
          ? 'PLAYER'
          : undefined;
      const termB1SignalOpen = engine.isTerminusTiroirBranchExitOpen(physicalEndS, 1, excludeSelfTermShunt);
      const termB2SignalOpen = engine.isTerminusTiroirBranchExitOpen(physicalEndS, 2, excludeSelfTermShunt);
      pushIfVisible(physicalEndS + 90, 1.55, () =>
        this.drawTiroirShuntSignal(ctx, cam, physicalEndS + 90, termB1SignalOpen, 1.55, 1, 'T1', 'RIGHT')
      );
      pushIfVisible(physicalEndS + 90, -5.15, () =>
        this.drawTiroirShuntSignal(ctx, cam, physicalEndS + 90, termB2SignalOpen, -5.15, 1, 'T2', 'RIGHT')
      );

      // Signaux 2 & 3 de manœuvre de sortie des 2 tiroirs parallèles (terminus origine)
      const excludeSelfOriginShunt =
        tram.s <= originS + 75 &&
        (tram.terminusPhase === 'IN_TIROIR' || tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
          ? 'PLAYER'
          : undefined;
      const originB1SignalOpen = engine.isOriginTiroirBranchExitOpen(1, excludeSelfOriginShunt);
      const originB2SignalOpen = engine.isOriginTiroirBranchExitOpen(2, excludeSelfOriginShunt);
      pushIfVisible(originS - 144, -5.15, () =>
        this.drawTiroirShuntSignal(ctx, cam, originS - 144, originB1SignalOpen, -5.15, -1, 'T1', 'RIGHT')
      );
      pushIfVisible(originS - 144, 1.55, () =>
        this.drawTiroirShuntSignal(ctx, cam, originS - 144, originB2SignalOpen, 1.55, -1, 'T2', 'RIGHT')
      );

      // Heurtoirs de fin de voie au bout des tiroirs parallèles
      if (engine.direction === 'SOUTHBOUND') {
        pushIfVisible(originS - 210, -3.6, () =>
          this.drawBufferStop(ctx, cam, originS - 210, -3.6, timeMs)
        );
      }
      pushIfVisible(originS - 210, 0, () =>
        this.drawBufferStop(ctx, cam, originS - 210, 0, timeMs)
      );
      pushIfVisible(physicalEndS + 158, -3.6, () =>
        this.drawBufferStop(ctx, cam, physicalEndS + 158, -3.6, timeMs)
      );

      // Signal d'aiguillage vers le Dépôt d'Orly + Halle & heurtoir du Dépôt T9 d'Orly
      if (engine.orlyDepotSignal) {
        const ds = engine.orlyDepotSignal;
        const depSigX = engine.direction === 'SOUTHBOUND' ? 2.05 : -5.65;
        const depSigFace: 1 | -1 = engine.direction === 'SOUTHBOUND' ? -1 : 1;
        pushIfVisible(ds.s, depSigX, () =>
          this.drawOrlyDepotSignal(ctx, cam, ds, depSigX, depSigFace)
        );
        const depotHallAnchorS =
          engine.direction === 'SOUTHBOUND' ? routeLengthM + 442 : originS - 492;
        const depotHallAnchorX = engine.direction === 'SOUTHBOUND' ? 4.0 : -7.6;
        const pHall = cam.projectRaw(depotHallAnchorX, 0, depotHallAnchorS);
        if (pHall.rz > -140 && pHall.rz < maxDrawDist + 140) {
          items.push({
            dist: pHall.rz + 20,
            draw: () => this.drawOrlyDepotYard(ctx, cam, engine, timeMs, tod.daylight),
          });
        }
        pushIfVisible(ds.depotEndS, depotHallAnchorX, () =>
          this.drawBufferStop(ctx, cam, ds.depotEndS, depotHallAnchorX, timeMs)
        );
      }
    } else {
      // Heurtoirs physiques aux deux extrémités de la voie unique T14 (Esbly -60m et Crécy 9924m)
      pushIfVisible(originS - 60, 0, () =>
        this.drawBufferStop(ctx, cam, originS - 60, 0, timeMs)
      );
      pushIfVisible(physicalEndS + 24, 0, () =>
        this.drawBufferStop(ctx, cam, physicalEndS + 24, 0, timeMs)
      );
    }

    // Signaux R17 + SAC, Passages à niveau PN (tri 3D individuel des deux mâts), Carrefours & Croisement T3a
    for (const ix of intersections) {
      if (ix.s + 60 < cullMinS || ix.s - 60 > cullMaxS) continue;
      const pCenter = cam.projectRaw(0, 0, ix.s);
      if (pCenter.rz < -36 || pCenter.rz > maxDrawDist + 30) continue;
      if (isT14Line && ix.isLevelCrossing) {
        const pNeg = cam.projectRaw(-4.55, 0, ix.s - 4.75);
        if (pNeg.rz >= -36 && pNeg.rz <= maxDrawDist + 35) {
          items.push({
            dist: pNeg.rz,
            draw: () => drawT14LevelCrossing3D(ctx, cam, ix, timeMs, 'NEG_S'),
          });
        }
        const pPos = cam.projectRaw(4.55, 0, ix.s + 4.75);
        if (pPos.rz >= -36 && pPos.rz <= maxDrawDist + 35) {
          items.push({
            dist: pPos.rz,
            draw: () => drawT14LevelCrossing3D(ctx, cam, ix, timeMs, 'POS_S'),
          });
        }
      }
      const isEmerg = engine.emergencyVehicleIxId === ix.id;
      const isBlocking = engine.blockingCarIxId === ix.id;
      this.pushIntersectionToItems(
        items,
        maxDrawDist,
        ctx,
        cam,
        ix,
        timeMs,
        tod.daylight,
        weather.rainIntensity,
        isEmerg,
        isBlocking,
        ix.isT3aCrossing ? engine.t3aTrams : undefined,
        ix.isT3aCrossing ? engine.t3aSignalAspect : undefined
      );
    }

    // Ouvrages d'art remarquables de la Ligne T14 (Ponts Canal de Chalifert & Grand Morin, Viaducs D5D & A4)
    if (engine.lineId === 'T14' && engine.structures) {
      for (const st of engine.structures) {
        if (st.endS + 95 < cullMinS || st.startS - 95 > cullMaxS) continue;
        const midS = (st.startS + st.endS) * 0.5;
        const pMid = cam.projectRaw(0, 0, midS);
        if (pMid.rz < -45 || pMid.rz > maxDrawDist + 75) continue;
        items.push({
          dist: pMid.rz,
          draw: () =>
            drawT14Structure3D(
              ctx,
              cam,
              st,
              this.boundClippedQuad,
              this.boundClippedLine
            ),
        });
      }
    }

    // Zone de travaux temporaire (cônes + gyrophare ambre + TIV chantier 25)
    if (engine.workZone) {
      const wz = engine.workZone;
      for (let sCone = wz.startS; sCone <= wz.endS; sCone += 16) {
        const pCone = cam.projectRaw(2.15, 0, sCone);
        if (pCone.rz < -10 || pCone.rz > maxDrawDist) continue;
        items.push({
          dist: pCone.rz,
          draw: () => this.drawWorkZoneMarker(ctx, cam, wz, sCone, timeMs),
        });
      }
    }

    // Éléments physiques d'interruption de trafic PCC (équipes caténaire, police, accident)
    for (const ie of engine.pccRegulation.interruptionElements) {
      const pIe = cam.projectRaw(0, 0.5, ie.s);
      if (pIe.rz < -20 || pIe.rz > maxDrawDist) continue;
      items.push({
        dist: pIe.rz - 0.2,
        draw: () => this.drawTrafficInterruptionElement(ctx, cam, ie, timeMs),
      });
    }

    // Problèmes et interventions secours/maintenance visibles en ligne & en station
    for (const sc of engine.visibleIncidents) {
      const pSc = cam.projectRaw(sc.lateralX, 0.5, sc.s);
      if (pSc.rz < -15 || pSc.rz > maxDrawDist + 20) continue;
      items.push({
        dist: pSc.rz - 0.1,
        draw: () => this.drawVisibleIncidentScene(ctx, cam, sc, timeMs),
      });
    }

    // Trafic routier parallèle sur les voies latérales (uniquement sur le boulevard urbain T9, hors ronds-points)
    if (engine.lineId !== 'T14') {
      for (const pv of engine.parallelCars) {
        let inRbZone = false;
        for (let ri = 0; ri < this.activeRoundaboutsScratch.length; ri++) {
          const rb = this.activeRoundaboutsScratch[ri];
          if (Math.abs(pv.s - rb.s) < (rb.roundaboutRadiusM ?? 38) + 2) {
            inRbZone = true;
            break;
          }
        }
        if (inRbZone) continue;
        const pCar = cam.projectRaw(pv.laneX, 0.5, pv.s);
        if (pCar.rz < -20 || pCar.rz > maxDrawDist) continue;
        items.push({
          dist: Math.max(0.4, pCar.rz),
          draw: () => this.drawParallelVehicle(ctx, cam, pv, tod.daylight, weather.rainIntensity),
        });
      }
    }

    // Cyclistes sur pistes cyclables & piétons animés sur les trottoirs (cull léger pour MediaTek)
    if (!isMirrorView) {
      const tAnimSec = timeMs * 0.001;
      const actorRange = Math.min(105, maxDrawDist);
      const cellMin = Math.floor(Math.max(originS, cam.camS - 18) / 42) * 42;
      const cellMax = Math.min(physicalEndS - 20, cam.camS + actorRange);
      for (let baseS = cellMin; baseS <= cellMax; baseS += 42) {
        const hCell = Math.abs(Math.sin(baseS * 0.137) * 1000) % 1;
        // Cycliste sur piste cyclable gauche (-s) ou droite (+s)
        if (hCell > 0.28) {
          const onRightLane = hCell > 0.62;
          const cycDir = onRightLane ? 1 : -1;
          const cycSpeed = 4.2 + (hCell * 3.1) % 2.4;
          const cycS =
            originS +
            ((baseS - originS + cycDir * tAnimSec * cycSpeed + 20000) %
              Math.max(120, physicalEndS - originS));
          if (cycS >= originS && cycS <= physicalEndS) {
            const cycX = onRightLane ? 15.39 : -15.39;
            const pCyc = cam.projectRaw(cycX, 0.8, cycS);
            if (pCyc.rz > 2 && pCyc.rz < actorRange) {
              const nearRoadIx = this.hasRoadIntersectionNear(intersections, cycS, 9);
              if (!nearRoadIx) {
                items.push({
                  dist: pCyc.rz,
                  draw: () =>
                    this.drawCyclistOnBikeLane(
                      ctx,
                      cam,
                      cycS,
                      cycX,
                      cycDir,
                      hCell,
                      tod.daylight,
                      timeMs
                    ),
                });
              }
            }
          }
        }

        // Piétons sur les trottoirs (hors chaussée)
        if (hCell < 0.82) {
          const walkSide = hCell > 0.41 ? 1 : -1;
          const pedOffset = ((tAnimSec * (0.9 + (hCell % 0.45)) + baseS * 0.31) % 22) - 11;
          const pedS = baseS + walkSide * pedOffset;
          const pedX = walkSide * (16.7 + (hCell * 7) % 1.6);
          const pPed = cam.projectRaw(pedX, 0.8, pedS);
          if (pPed.rz > 2 && pPed.rz < 85) {
            items.push({
              dist: pPed.rz,
              draw: () =>
                this.drawSidewalkPedestrian(
                  ctx,
                  cam,
                  pedS,
                  pedX,
                  hCell,
                  tod.daylight,
                  timeMs
                ),
            });
          }
        }
      }
    }

    const ridingAiId =
      tram.controlMode === 'WALKING' &&
      engine.walk.insideTram &&
      engine.walk.ridingTramId &&
      engine.walk.ridingTramId !== 'PLAYER'
        ? engine.walk.ridingTramId
        : null;

    // Rame Citadis 405 du JOUEUR visible en mode marche ou en vue caméra rétroviseur
    if (tram.controlMode === 'WALKING' || isMirrorView) {
      const insidePlayerTram = !isMirrorView && engine.walk.insideTram && !ridingAiId;
      if (insidePlayerTram) {
        items.push({
          dist: 0.5,
          draw: () => this.drawPlayerCitadis405(ctx, cam, engine, timeMs, false),
        });
      } else {
        this.pushPlayerCitadisToItems(items, ctx, cam, engine, timeMs, isMirrorView, maxDrawDist);
      }
    }

    // Intérieur de la rame IA si le joueur voyage à bord d'une rame IA
    if (ridingAiId) {
      const boardedAhead = engine.aheadTrams.find((a) => a.id === ridingAiId);
      const boardedOpp = !boardedAhead
        ? engine.oppositeTrams.find((o) => o.id === ridingAiId)
        : undefined;
      if (boardedAhead) {
        const aiLen = engine.getTramLengthM();
        const aiDoorCnt = engine.getDoorCount();
        const rearS = boardedAhead.s - aiLen;
        const frontS = boardedAhead.s;
        const nextIdx = stations.findIndex((st) => st.s >= boardedAhead.s - 10);
        const startIdx = nextIdx >= 0 ? nextIdx : Math.max(0, stations.length - 1);
        const nextStObj = stations[startIdx];
        const nextSt = nextStObj?.name ?? boardedAhead.destinationLabel;
        const upcomingStops = stations
          .slice(startIdx, startIdx + 4)
          .map((st) => st.name);
        const aiOpen = this.computeAiDoorOpening(boardedAhead.doorState, boardedAhead.dwellTimer);
        const centerX = engine.getAheadTramCenterX(boardedAhead, boardedAhead.s - aiLen * 0.5);
        const nearSt = stations.find((st) => Math.abs(st.s - boardedAhead.s) < 60);
        const platSide = centerX < -1.8 ? 'LEFT' : (nearSt?.platformSide ?? 'RIGHT');
        const negOp = platSide === 'LEFT' ? Array(aiDoorCnt).fill(aiOpen) : Array(aiDoorCnt).fill(0);
        const posOp = platSide === 'RIGHT' ? Array(aiDoorCnt).fill(aiOpen) : Array(aiDoorCnt).fill(0);
        const noPaxDisp = engine.getAiNoPassengersDisplay(boardedAhead);
        const isStoppingOrAtStop =
          !noPaxDisp &&
          (boardedAhead.doorState !== 'CLOSED' ||
            (nextStObj !== undefined && Math.abs(nextStObj.s - boardedAhead.s) <= 135));
        const depLabelAhead = formatSaloonPisDepartureLabel({
          isAtDeparturePlatform: boardedAhead.turnaroundPhase === 'AT_DEPARTURE_PLATFORM',
          returnDepartureSimSec: boardedAhead.returnDepartureSimSec,
          simTimeSec: engine.telemetry.simTimeSec,
        });
        items.push({
          dist: 0.4,
          draw: () =>
            this.drawCitadisSaloonInterior(
              ctx,
              cam,
              rearS,
              frontS,
              (ws) => engine.getAheadTramCenterX(boardedAhead, ws),
              true,
              boardedAhead.passengerCount,
              engine.getCurrentHourDecimal(),
              noPaxDisp ?? boardedAhead.destinationLabel,
              noPaxDisp ?? nextSt,
              timeMs,
              negOp,
              posOp,
              {
                upcomingStops: noPaxDisp ? [noPaxDisp] : upcomingStops,
                isStoppingOrAtStop,
                stopDisplayName: noPaxDisp ?? nearSt?.name ?? nextSt,
                doorSide: platSide,
                travelDir: 1,
                departureCountdownLabel: depLabelAhead,
              }
            ),
        });
      } else if (boardedOpp) {
        const aiLen = engine.getTramLengthM();
        const aiDoorCnt = engine.getDoorCount();
        const rearS = boardedOpp.s;
        const frontS = boardedOpp.s + aiLen;
        let oppIdx = -1;
        for (let si = stations.length - 1; si >= 0; si--) {
          if (stations[si].s - aiLen <= boardedOpp.s + 10) {
            oppIdx = si;
            break;
          }
        }
        const startOppIdx = oppIdx >= 0 ? oppIdx : 0;
        const nextOppObj = stations[startOppIdx];
        const nextOppSt = nextOppObj?.name ?? boardedOpp.destinationLabel;
        const upcomingStops: string[] = [];
        for (let si = startOppIdx; si >= 0 && upcomingStops.length < 4; si--) {
          upcomingStops.push(stations[si].name);
        }
        const aiOpen = this.computeAiDoorOpening(boardedOpp.doorState, boardedOpp.dwellTimer);
        const centerX = engine.getOppositeTramCenterX(boardedOpp, boardedOpp.s + aiLen * 0.5);
        const onTrack1Side = centerX > -1.8;
        const negOp = onTrack1Side ? Array(aiDoorCnt).fill(0) : Array(aiDoorCnt).fill(aiOpen);
        const posOp = onTrack1Side ? Array(aiDoorCnt).fill(aiOpen) : Array(aiDoorCnt).fill(0);
        const noPaxDisp = engine.getAiNoPassengersDisplay(boardedOpp);
        const isStoppingOrAtStop =
          !noPaxDisp &&
          (boardedOpp.doorState !== 'CLOSED' ||
            (nextOppObj !== undefined && Math.abs(nextOppObj.s - aiLen - boardedOpp.s) <= 135));
        const depLabelOpp = formatSaloonPisDepartureLabel({
          isAtDeparturePlatform: boardedOpp.turnaroundPhase === 'AT_DEPARTURE_PLATFORM',
          returnDepartureSimSec: boardedOpp.returnDepartureSimSec,
          simTimeSec: engine.telemetry.simTimeSec,
        });
        items.push({
          dist: 0.4,
          draw: () =>
            this.drawCitadisSaloonInterior(
              ctx,
              cam,
              rearS,
              frontS,
              (ws) => engine.getOppositeTramCenterX(boardedOpp, ws),
              true,
              boardedOpp.passengerCount ?? 110,
              engine.getCurrentHourDecimal(),
              noPaxDisp ?? boardedOpp.destinationLabel,
              noPaxDisp ?? nextOppSt,
              timeMs,
              negOp,
              posOp,
              {
                upcomingStops: noPaxDisp ? [noPaxDisp] : upcomingStops,
                isStoppingOrAtStop,
                stopDisplayName: noPaxDisp ?? nextOppObj?.name ?? nextOppSt,
                doorSide: onTrack1Side ? 'LEFT' : 'RIGHT',
                travelDir: -1,
                departureCountdownLabel: depLabelOpp,
              }
            ),
        });
      }
    }

    // Rames AI sens opposé (Voie 2 et retournement origine/terminus)
    for (const opp of engine.oppositeTrams) {
      if (opp.id === ridingAiId) continue;
      this.pushOppositeTramToItems(items, ctx, cam, opp, engine, timeMs, tod.daylight, maxDrawDist);
    }

    // Rames AI qui précèdent sur Voie 1 (et tiroirs)
    for (const ahead of engine.aheadTrams) {
      if (ahead.id === ridingAiId) continue;
      this.pushAheadTramToItems(items, ctx, cam, ahead, engine, timeMs, effDaylight, maxDrawDist);
    }

    // 6b. Tunnels et passages sous voûte (T14 & T9) : positions fixes, parois/dalles/portails 3D épais, banquettes et luminaires plafonniers 3D
    if (engine.tunnelZones && engine.tunnelZones.length > 0) {
      const tunnelDrawDist = Math.max(maxDrawDist, 650);
      for (const tz of engine.tunnelZones) {
        if (tz.endS < cam.camS - 40 || tz.startS > cam.camS + tunnelDrawDist) continue;
        const g = getTunnelGeometryMetrics(tz, engine.isSingleTrack);
        const totalLen = Math.max(g.sliceStep, tz.endS - tz.startS);
        const totalSlices = Math.max(1, Math.ceil(totalLen / g.sliceStep));
        const visStart = Math.max(tz.startS, cam.camS - 32);
        const visEnd = Math.min(tz.endS, cam.camS + tunnelDrawDist);
        const firstIdx = Math.max(0, Math.floor((visStart - tz.startS) / g.sliceStep));
        const lastIdx = Math.min(totalSlices - 1, Math.floor((visEnd - 0.01 - tz.startS) / g.sliceStep));
        const wallFront = tz.kind === 'TUNNEL' ? '#172030' : '#243044';
        const wallSide = tz.kind === 'TUNNEL' ? '#0F172A' : '#1E293B';
        const wallTop = '#334155';
        const roofFront = tz.kind === 'TUNNEL' ? '#0B1220' : '#151E2E';
        const roofSide = tz.kind === 'TUNNEL' ? '#080D14' : '#111827';
        const roofTop = '#475569';
        const cx = g.centerRefX;

        for (let idx = firstIdx; idx <= lastIdx; idx++) {
          const s0 = tz.startS + idx * g.sliceStep;
          const s1 = Math.min(tz.endS, s0 + g.sliceStep);
          const midS = (s0 + s1) * 0.5;
          const dist = Math.abs(midS - cam.camS);
          const isNearSlice = dist < 240;
          const hasPilaster = idx > 0 && idx < totalSlices && dist < 175;
          const hasLamp = dist < 195;
          const hasLampBloom = dist < 145;
          items.push({
            dist: dist - 0.5,
            draw: () => {
              // Mur béton gauche (épaisseur réelle 0.72 m)
              this.drawWorldBox(
                ctx,
                cam,
                cx - g.outerHalfW,
                cx - g.innerHalfW,
                0,
                g.hWall,
                s0,
                s1,
                wallFront,
                wallSide,
                wallTop
              );
              // Mur béton droit (épaisseur réelle 0.72 m)
              this.drawWorldBox(
                ctx,
                cam,
                cx + g.innerHalfW,
                cx + g.outerHalfW,
                0,
                g.hWall,
                s0,
                s1,
                wallFront,
                wallSide,
                wallTop
              );
              // Banquette / trottoir technique intérieur (gauche & droite, détail proche uniquement)
              if (isNearSlice) {
                this.drawWorldBox(
                  ctx,
                  cam,
                  cx - g.innerHalfW,
                  cx - g.innerHalfW + g.banquetteW,
                  0,
                  g.banquetteH,
                  s0,
                  s1,
                  '#334155',
                  '#1E293B',
                  '#475569'
                );
                this.drawWorldBox(
                  ctx,
                  cam,
                  cx + g.innerHalfW - g.banquetteW,
                  cx + g.innerHalfW,
                  0,
                  g.banquetteH,
                  s0,
                  s1,
                  '#334155',
                  '#1E293B',
                  '#475569'
                );
              }
              // Dalle de couverture / voûte épaisse (0.78 m)
              this.drawWorldBox(
                ctx,
                cam,
                cx - g.outerHalfW,
                cx + g.outerHalfW,
                g.hWall,
                g.hWall + g.roofThick,
                s0,
                s1,
                roofFront,
                roofSide,
                roofTop
              );
              // Nervures/pilastres béton fixes tous les 28 m pour donner du relief et un repère de vitesse
              if (hasPilaster) {
                this.drawWorldBox(
                  ctx,
                  cam,
                  cx - g.innerHalfW,
                  cx - g.innerHalfW + 0.28,
                  g.banquetteH,
                  g.hWall,
                  s0 - 0.21,
                  s0 + 0.21,
                  '#1E293B',
                  '#0F172A',
                  '#334155'
                );
                this.drawWorldBox(
                  ctx,
                  cam,
                  cx + g.innerHalfW - 0.28,
                  cx + g.innerHalfW,
                  g.banquetteH,
                  g.hWall,
                  s0 - 0.21,
                  s0 + 0.21,
                  '#1E293B',
                  '#0F172A',
                  '#334155'
                );
              }
              // Luminaire plafonnier 3D fixe accroché sous la dalle (plus de rectangle 2D flottant)
              if (hasLamp) {
                const lampS = Math.min(s1 - 1.2, s0 + g.sliceStep * 0.5);
                this.drawWorldBox(
                  ctx,
                  cam,
                  cx - 0.55,
                  cx + 0.55,
                  g.hWall - 0.14,
                  g.hWall,
                  lampS - 0.24,
                  lampS + 0.24,
                  '#1E293B',
                  '#0F172A',
                  '#475569'
                );
                this.drawWorldBox(
                  ctx,
                  cam,
                  cx - 0.44,
                  cx + 0.44,
                  g.hWall - 0.18,
                  g.hWall - 0.13,
                  lampS - 0.12,
                  lampS + 0.12,
                  tz.kind === 'TUNNEL' ? '#FDE68A' : '#FFFBEB',
                  tz.kind === 'TUNNEL' ? '#FCD34D' : '#FEF3C7',
                  '#FFFFFF'
                );
                if (hasLampBloom) {
                  const lampP = cam.projectRaw(cx, g.hWall - 0.16, lampS);
                  if (lampP && lampP.rz > 1.2) {
                    const rad = Math.max(4, Math.min(44, (cam.focal * 0.44) / lampP.rz));
                    this.drawLightBloom(
                      ctx,
                      lampP.x,
                      lampP.y,
                      rad * 2.0,
                      tz.kind === 'TUNNEL' ? 'amber' : 'warm',
                      0.72,
                      1.7,
                      0.75
                    );
                  }
                }
              }
            },
          });
        }

        // Portails béton massifs 3D (linteau + piles latérales + poutre de gabarit jaune/noir) aux positions fixes startS et endS
        const portalPositions = [tz.startS, tz.endS];
        for (let pi = 0; pi < portalPositions.length; pi++) {
          const pS = portalPositions[pi];
          if (pS < cam.camS - 32 || pS > cam.camS + tunnelDrawDist) continue;
          const pDist = Math.abs(pS - cam.camS);
          const halfD = g.portalDepth * 0.5;
          const beamFaceS0 = pi === 0 ? pS - halfD - 0.14 : pS + halfD;
          const beamFaceS1 = pi === 0 ? pS - halfD : pS + halfD + 0.14;
          items.push({
            dist: pDist - 0.8,
            draw: () => {
              // Pile latérale gauche massive
              this.drawWorldBox(
                ctx,
                cam,
                cx - g.outerHalfW - g.portalPierW,
                cx - g.innerHalfW,
                0,
                g.hWall + g.roofThick + 0.9,
                pS - halfD,
                pS + halfD,
                '#334155',
                '#1E293B',
                '#64748B',
                '#0F172A',
                1.0
              );
              // Pile latérale droite massive
              this.drawWorldBox(
                ctx,
                cam,
                cx + g.innerHalfW,
                cx + g.outerHalfW + g.portalPierW,
                0,
                g.hWall + g.roofThick + 0.9,
                pS - halfD,
                pS + halfD,
                '#334155',
                '#1E293B',
                '#64748B',
                '#0F172A',
                1.0
              );
              // Linteau béton supérieur massif (épaisseur 1.25 m)
              this.drawWorldBox(
                ctx,
                cam,
                cx - g.outerHalfW - g.portalPierW,
                cx + g.outerHalfW + g.portalPierW,
                g.hWall - 0.1,
                g.hWall + g.roofThick + 0.9,
                pS - halfD,
                pS + halfD,
                '#334155',
                '#1E293B',
                '#64748B',
                '#0F172A',
                1.1
              );
              // Poutre de gabarit de sécurité ambre/noire en relief 3D (0.14 m)
              this.drawWorldBox(
                ctx,
                cam,
                cx - g.innerHalfW,
                cx + g.innerHalfW,
                g.hWall - 0.34,
                g.hWall + 0.06,
                beamFaceS0,
                beamFaceS1,
                '#D97706',
                '#92400E',
                '#F59E0B',
                '#1E293B',
                0.8
              );
            },
          });
        }
      }
    }

    items.sort((a, b) => b.dist - a.dist);
    for (const item of items) {
      try {
        item.draw();
      } catch {
        // Isole une éventuelle erreur de rendu (texture évincée au retour d'arrière-plan)
        // sans subir le coût d'un save/restore sur chaque élément à chaque image.
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.setLineDash([]);
        ctx.shadowBlur = 0;
      }
    }

    // 7. Brouillard atmosphérique (gradient mis en cache)
    if (weather.fogIntensity > 0.05) {
      const fogBucket = Math.round(weather.fogIntensity * 20);
      const fogKey = `${isMirrorView ? 1 : 0}|${Math.round(cam.horizonY)}|${Math.round(height)}|${weather.active}|${fogBucket}`;
      if (this.fogGradCacheKey !== fogKey || !this.fogGradCache) {
        const fogGrad = ctx.createLinearGradient(0, cam.horizonY - 30, 0, cam.horizonY + height * 0.38);
        const fogColor = weather.active === 'STORM' ? '28, 36, 46' : '176, 190, 204';
        fogGrad.addColorStop(0, `rgba(${fogColor}, ${weather.fogIntensity * 0.92})`);
        fogGrad.addColorStop(0.45, `rgba(${fogColor}, ${weather.fogIntensity * 0.65})`);
        fogGrad.addColorStop(1, `rgba(${fogColor}, 0)`);
        this.fogGradCacheKey = fogKey;
        this.fogGradCache = fogGrad;
      }
      ctx.fillStyle = this.fogGradCache;
      ctx.fillRect(-260, -260, width + 520, height + 520);
    }

    // 7b. Éclaboussures et flaques miroirs de pluie au sol (omit en vue rétroviseur)
    if (!isMirrorView && weather.rainIntensity > 0.16 && weather.active !== 'ICE') {
      this.drawGroundRainSplashes(ctx, cam, weather.rainIntensity, timeMs, tod.dayFactor);
    }

    // 7c. Assombrissement franc à l'intérieur des tunnels et voûtes (laisse les phares et signaux ressortir)
    if (tunnelFactor > 0.04) {
      ctx.fillStyle = `rgba(3, 7, 14, ${(tunnelFactor * 0.46).toFixed(3)})`;
      ctx.fillRect(-260, -260, width + 520, height + 520);
    }

    // 8. Précipitations (coupées en plein tunnel couvert)
    if (weather.rainIntensity > 0.08 && tunnelFactor < 0.78) {
      this.drawPrecipitation(
        ctx,
        width,
        height,
        weather.rainIntensity * (1 - tunnelFactor * 0.85),
        weather.active === 'ICE',
        isMirrorView ? tram.speedKmh : tram.controlMode === 'WALKING' ? 2 : tram.speedKmh,
        timeMs,
        isMirrorView
      );
    }

    // Restauration de la matrice monde avant d'afficher le pare-brise et la cabine suspendue
    } finally {
      ctx.restore();
    }

    // 9. Pare-brise & Cadre Cabine uniquement en mode conduite avant (pas en caméra rétroviseur)
    if (isDriving) {
      const isIdleStationary = isCabMotionIdle(
        tram.speedKmh,
        engine.cabMotion.shakeIntensity,
        engine.cabMotion.cabSwayX,
        engine.cabMotion.cabSwayY
      );
      const micro = isIdleStationary
        ? { breathY: 0, swayX: 0, swayY: 0, leverJitterX: 0, leverJitterY: 0 }
        : computeDriverMicroMotion({
            timeSec: timeMs * 0.001,
            throttleAbs: Math.abs(tram.throttleCommand),
            speedKmh: Math.abs(tram.speedKmh),
          });
      const cabXform = computeCabOverlayTransform({
        cabLookYaw: engine.cabLookYaw,
        cabLookPitch: engine.cabLookPitch,
        cabSwayX: isIdleStationary ? 0 : engine.cabMotion.cabSwayX,
        cabSwayY: isIdleStationary ? 0 : engine.cabMotion.cabSwayY,
        microSwayX: micro.swayX,
        microSwayY: micro.swayY,
        rollRad: isIdleStationary ? 0 : engine.cabMotion.rollRad,
        viewportW: width,
        viewportH: height,
      });
      const swayX = cabXform.canvasSwayX;
      const swayY = cabXform.canvasSwayY;
      ctx.save();
      try {
        this.drawWindshieldAndWipers(
          ctx,
          width,
          height,
          weather.rainIntensity * (1 - tunnelFactor * 0.88),
          tram.powered ? tram.wiperLevel : 0,
          tram.wiperAngle,
          swayX,
          swayY,
          timeMs,
          tram.speedKmh
        );
      } finally {
        ctx.restore();
      }
      const playerActiveCabDamaged =
        (tram.damageDetails ? tram.damageDetails.windshieldCracked : Boolean(tram.damaged)) &&
        (tram.damagedWorldEnd === 'BOTH' ||
          !tram.damagedWorldEnd ||
          (tram.activeCab === 'A'
            ? tram.damagedWorldEnd === 'POS_S'
            : tram.damagedWorldEnd === 'NEG_S'));
      const cab3dCam = buildCab3dCamera(width, height, engine, this.fovDeg ?? getSavedFovDeg());
      this.lastCab3dCamera = cab3dCam;
      renderCab3dInterior(ctx, cab3dCam, engine, this.cab3dTexCache, {
        currentSpeedLimitKmh: this.cab3dCurrentSpeedLimitKmh,
        approxScheduleMin: this.cab3dApproxScheduleMin,
        approxScheduleStr: this.cab3dApproxScheduleStr,
        distToStationM: this.cab3dDistToStationM,
        isDockedAtPlatform: this.cab3dIsDockedAtPlatform,
        expectedPlatformSide: this.cab3dExpectedPlatformSide,
        terminusName: this.cab3dTerminusName,
        mirrorSideMode: this.cab3dMirrorSideMode,
        activeMirrorSide: this.cab3dActiveMirrorSide,
        sideCamCanvas: this.cab3dSideCamCanvas,
        pressedControlId: this.cab3dPressedControlId,
        hoveredControlId: this.cab3dHoveredControlId,
        manipPreviewCmd: this.cab3dManipPreviewCmd,
        manipDragging: this.cab3dManipDragging,
        daylight: effDaylight,
        tunnelFactor,
        damaged: playerActiveCabDamaged,
        timeMs,
      });
    } else if (!isMirrorView && !tram.powered && engine.walk.insideTram) {
      // Légère ambiance sombre à bord si rame hors tension
      ctx.fillStyle = 'rgba(4, 9, 16, 0.22)';
      ctx.fillRect(0, 0, width, height);
    }
  }

  public drawGroundRainSplashes(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    rainIntensity: number,
    timeMs: number,
    dayFactor: number
  ) {
    return drawGroundRainSplashesImpl(this, ctx, cam, rainIntensity, timeMs, dayFactor);
  }

  public projectSkyPoint(
    cam: Camera3D,
    azWorld: number,
    elWorld: number
  ): { x: number; y: number; scale: number; rz: number } | null {
    return projectSkyPointImpl(this, cam, azWorld, elWorld);
  }

  public drawSky(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    width: number,
    height: number,
    activeWeather: string,
    timeMs: number,
    hourDecimal: number,
    tod: {
      daylight: number;
      twilight: number;
      nightAmount: number;
      dayFactor: number;
      isDawn: boolean;
      goldenHour?: number;
    },
    stormFlashIntensity = 0,
    orlyPlaneProgress = -1,
    rainIntensity = 0,
    fogIntensity = 0,
    frostIntensity = 0,
    isMirrorView = false,
    isT14Line = false
  ) {
    return drawSkyImpl(this, ctx, cam, width, height, activeWeather, timeMs, hourDecimal, tod, stormFlashIntensity, orlyPlaneProgress, rainIntensity, fogIntensity, frostIntensity, isMirrorView, isT14Line);
  }

  public drawVolumetricClouds(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    width: number,
    activeWeather: string,
    timeMs: number,
    tod: { daylight: number; twilight: number; nightAmount: number; dayFactor: number; isDawn: boolean },
    rainIntensity: number,
    fogIntensity: number,
    frostIntensity: number,
    stormFlashIntensity: number,
    sunAz: number,
    sunEl: number,
    isMirrorView = false
  ) {
    return drawVolumetricCloudsImpl(this, ctx, cam, width, activeWeather, timeMs, tod, rainIntensity, fogIntensity, frostIntensity, stormFlashIntensity, sunAz, sunEl, isMirrorView);
  }

  public drawScenerySlice(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sPos: number,
    theme: SceneryTheme,
    daylight = 1,
    rainIntensity = 0,
    isMirrorView = false,
    onlySide?: -1 | 1,
    suppressStreetFurniture = false,
    suppressBuilding = false
  ) {
    return drawScenerySliceImpl(this, ctx, cam, sPos, theme, daylight, rainIntensity, isMirrorView, onlySide, suppressStreetFurniture, suppressBuilding);
  }

  public drawCyclistOnBikeLane(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    worldS: number,
    worldX: number,
    dir: 1 | -1,
    seed: number,
    daylight: number,
    timeMs: number
  ) {
    return drawCyclistOnBikeLaneImpl(this, ctx, cam, worldS, worldX, dir, seed, daylight, timeMs);
  }

  public drawSidewalkPedestrian(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    worldS: number,
    worldX: number,
    seed: number,
    daylight: number,
    timeMs: number
  ) {
    return drawSidewalkPedestrianImpl(this, ctx, cam, worldS, worldX, seed, daylight, timeMs);
  }

  public drawCatenaryMast(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sPos: number,
    oppCenter: number,
    gantryMode: 'DUAL' | 'OUTER_RIGHT' | 'OUTER_LEFT_SINGLE',
    curvature = 0
  ) {
    return drawCatenaryMastImpl(this, ctx, cam, sPos, oppCenter, gantryMode, curvature);
  }

  public drawSpeedSign(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sPos: number,
    limitKmh: number,
    xPos = 2.6,
    faceDir: 1 | -1 = -1
  ) {
    return drawSpeedSignImpl(this, ctx, cam, sPos, limitKmh, xPos, faceDir);
  }

  public drawTrackSign(ctx: CanvasRenderingContext2D, cam: Camera3D, sign: TrackSign) {
    return drawTrackSignImpl(this, ctx, cam, sign);
  }

  public pushT14PlatformToItems(
    items: { dist: number; draw: () => void }[],
    maxDrawDist: number,
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    st: RouteStation,
    sStart: number,
    sEnd: number,
    xTrackEdge: number,
    xOuterEdge: number,
    isActivePlayerPlatform: boolean,
    timeMs: number,
    platformRole: 'NORMAL' | 'ARRIVAL_ONLY' | 'TERMINUS_DEPARTURE',
    returnBoardedDone: boolean,
    rainIntensity: number,
    destinationLabel: string,
    dayFactor: number,
    sielInfo?: StationSielInfo,
    isOppositePlatform = false
  ) {
    return pushT14PlatformToItemsImpl(this, items, maxDrawDist, ctx, cam, st, sStart, sEnd, xTrackEdge, xOuterEdge, isActivePlayerPlatform, timeMs, platformRole, returnBoardedDone, rainIntensity, destinationLabel, dayFactor, sielInfo, isOppositePlatform);
  }

  public pushPlatformToItems(
    items: { dist: number; draw: () => void }[],
    maxDrawDist: number,
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    st: RouteStation,
    sStart: number,
    sEnd: number,
    xTrackEdge: number,
    xOuterEdge: number,
    isActivePlayerPlatform: boolean,
    isPlayerDockedHere: boolean,
    playerDwellProgress: number,
    timeMs: number,
    platformRole: 'NORMAL' | 'ARRIVAL_ONLY' | 'TERMINUS_DEPARTURE' = 'NORMAL',
    returnBoardedDone = false,
    rainIntensity = 0,
    destinationLabel = 'Orly – Gaston Viens',
    dayFactor = 1,
    sielInfo?: StationSielInfo,
    isOppositePlatform = false
  ) {
    return pushPlatformToItemsImpl(this, items, maxDrawDist, ctx, cam, st, sStart, sEnd, xTrackEdge, xOuterEdge, isActivePlayerPlatform, isPlayerDockedHere, playerDwellProgress, timeMs, platformRole, returnBoardedDone, rainIntensity, destinationLabel, dayFactor, sielInfo, isOppositePlatform);
  }

  public drawTerminusTurnoutRails(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    terminusS: number,
    diagonalActive: boolean,
    tiroirShuntOpen: boolean,
    branch2Active = false,
    includeTiroirCrossover = true
  ) {
    return drawTerminusTurnoutRailsImpl(this, ctx, cam, terminusS, diagonalActive, tiroirShuntOpen, branch2Active, includeTiroirCrossover);
  }

  public drawOriginTurnoutRails(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    originS: number,
    diagonalActive: boolean,
    tiroirShuntOpen: boolean,
    includeTiroirCrossover = true,
    branch2Active = false
  ) {
    return drawOriginTurnoutRailsImpl(this, ctx, cam, originS, diagonalActive, tiroirShuntOpen, includeTiroirCrossover, branch2Active);
  }

  public drawTerminusSwitchSignal(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sw: TerminusSwitchSignal,
    xPos = 2.25,
    faceDir: 1 | -1 = -1
  ) {
    return drawTerminusSwitchSignalImpl(this, ctx, cam, sw, xPos, faceDir);
  }

  public drawTiroirShuntSignal(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sPos: number,
    shuntOpen: boolean,
    xPos = -1.95,
    faceDir: 1 | -1 = 1,
    branchTag = 'AIG',
    routeKind: 'STRAIGHT' | 'LEFT' | 'RIGHT' = 'LEFT'
  ) {
    return drawTiroirShuntSignalImpl(this, ctx, cam, sPos, shuntOpen, xPos, faceDir, branchTag, routeKind);
  }

  public drawTiroirEntrySignal(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sPos: number,
    aspect: TerminusSwitchAspect,
    xPos = 1.65,
    faceDir: 1 | -1 = -1
  ) {
    return drawTiroirEntrySignalImpl(this, ctx, cam, sPos, aspect, xPos, faceDir);
  }

  public drawBufferStop(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sBuf: number,
    centerX: number,
    timeMs: number
  ) {
    return drawBufferStopImpl(this, ctx, cam, sBuf, centerX, timeMs);
  }

  public pushTerminusSceneryToItems(
    items: { dist: number; draw: () => void }[],
    maxDrawDist: number,
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    st: RouteStation,
    isDestinationTerminus: boolean,
    timeMs: number
  ) {
    return pushTerminusSceneryToItemsImpl(this, items, maxDrawDist, ctx, cam, st, isDestinationTerminus, timeMs);
  }

  public drawOrlyDepotSignal(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sig: OrlyDepotSignal,
    xPos: number,
    faceDir: 1 | -1
  ) {
    return drawOrlyDepotSignalImpl(this, ctx, cam, sig, xPos, faceDir);
  }

  public drawOrlyDepotYard(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    engine: TramSimulationEngine,
    _timeMs: number,
    daylight: number
  ) {
    return drawOrlyDepotYardImpl(this, ctx, cam, engine, _timeMs, daylight);
  }

  /**
   * Rendu haute-fidélité de la rame Citadis 405 du joueur en mode marche (extérieur & intérieur 7 caisses)
   */
  public buildPlayerCenterXLookup(engine: TramSimulationEngine): (worldS: number) => number {
    return buildPlayerCenterXLookupImpl(this, engine);
  }

  public drawPlayerCitadis405(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    engine: TramSimulationEngine,
    timeMs: number,
    forceExterior = false
  ) {
    return drawPlayerCitadis405Impl(this, ctx, cam, engine, timeMs, forceExterior);
  }

  public pushPlayerCitadisToItems(
    items: { dist: number; draw: () => void }[],
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    engine: TramSimulationEngine,
    timeMs: number,
    forceExterior = false,
    maxDrawDist = 9999
  ) {
    return pushPlayerCitadisToItemsImpl(this, items, ctx, cam, engine, timeMs, forceExterior, maxDrawDist);
  }

  public drawCitadisGangway3D(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    cx0: number,
    cx1: number,
    s0: number,
    s1: number,
    gwHalfW: number,
    gwTopY: number
  ) {
    return drawCitadisGangway3DImpl(this, ctx, cam, cx0, cx1, s0, s1, gwHalfW, gwTopY);
  }

  public drawCitadisEndMask3D(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    centerX: number,
    sPos: number,
    halfW: number,
    tramH: number,
    opts: {
      destText: string;
      isHeadEnd: boolean;
      headlightsOn: boolean;
      powered: boolean;
      braking: boolean;
      hasDriver: boolean;
      hazardFlash: boolean;
      daylight: number;
      damaged?: boolean;
    }
  ) {
    return drawCitadisEndMask3DImpl(this, ctx, cam, centerX, sPos, halfW, tramH, opts);
  }

  public drawDamagedModuleOverlay(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    cx0: number,
    cx1: number,
    s0: number,
    s1: number,
    halfW: number,
    tramH: number,
    endTag: 'NEG_S' | 'POS_S'
  ) {
    return drawDamagedModuleOverlayImpl(this, ctx, cam, cx0, cx1, s0, s1, halfW, tramH, endTag);
  }

  public drawCitadisSlidingDoor(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    wallX: number,
    dWorldS: number,
    side: -1 | 1,
    opening: number,
    powered: boolean,
    isFaultyDoor = false,
    timeMs = 0,
    doorsUnlocked = false
  ) {
    return drawCitadisSlidingDoorImpl(this, ctx, cam, wallX, dWorldS, side, opening, powered, isFaultyDoor, timeMs, doorsUnlocked);
  }

  public drawTramModuleWallInteriorAndWindows(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    getWallX: (ws: number) => number,
    s0: number,
    s1: number,
    mIdx: number,
    paxRatio: number,
    daylight: number,
    doorWorlds: number[] = [],
    doorSide: -1 | 1 = 1,
    doorOpening = 0,
    timeMs = 0
  ) {
    return drawTramModuleWallInteriorAndWindowsImpl(this, ctx, cam, getWallX, s0, s1, mIdx, paxRatio, daylight, doorWorlds, doorSide, doorOpening, timeMs);
  }

  public pushOppositeTramToItems(
    items: { dist: number; draw: () => void }[],
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    opp: OppositeTram,
    engine: TramSimulationEngine,
    timeMs = 0,
    daylight = 1,
    maxDrawDist = 9999
  ) {
    return pushOppositeTramToItemsImpl(this, items, ctx, cam, opp, engine, timeMs, daylight, maxDrawDist);
  }

  public pushAheadTramToItems(
    items: { dist: number; draw: () => void }[],
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    ahead: AheadTram,
    engine: TramSimulationEngine,
    timeMs = 0,
    daylight = 1,
    maxDrawDist = 9999
  ) {
    return pushAheadTramToItemsImpl(this, items, ctx, cam, ahead, engine, timeMs, daylight, maxDrawDist);
  }

  public drawCitadisSaloonInterior(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    rearS: number,
    frontS: number,
    getCenterX: (worldS: number) => number,
    powered: boolean,
    passengerCount: number,
    hourDecimal: number,
    destName: string,
    nextStationName: string,
    timeMs: number,
    doorNegXOpenings: number[] = [0, 0, 0, 0, 0, 0],
    doorPosXOpenings: number[] = [0, 0, 0, 0, 0, 0],
    pisInfo?: SaloonPisInfo
  ) {
    return drawCitadisSaloonInteriorImpl(this, ctx, cam, rearS, frontS, getCenterX, powered, passengerCount, hourDecimal, destName, nextStationName, timeMs, doorNegXOpenings, doorPosXOpenings, pisInfo);
  }

  /**
   * Véhicule routier profilé haute fidélité (berline, SUV, utilitaire, bus RATP, Police, SAMU, chantier)
   */
  public drawDetailedSideProfileVehicle(
    ctx: CanvasRenderingContext2D,
    cx: number,
    groundY: number,
    wPx: number,
    hPx: number,
    dirSign: 1 | -1,
    opts: {
      kind: 'SEDAN' | 'SUV' | 'VAN' | 'BUS' | 'POLICE' | 'SAMU' | 'WORK_VAN';
      color: string;
      braking?: boolean;
      daylight?: number;
      rainIntensity?: number;
      hazardFlash?: boolean;
      emergencyFlash?: boolean;
      beaconFlash?: boolean;
      girouette?: string;
    }
  ) {
    return drawDetailedSideProfileVehicleImpl(this, ctx, cx, groundY, wPx, hPx, dirSign, opts);
  }

  public drawTrafficInterruptionElement(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    elem: TrafficInterruptionElement,
    timeMs: number
  ) {
    return drawTrafficInterruptionElementImpl(this, ctx, cam, elem, timeMs);
  }

  public drawVisibleIncidentScene(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sc: VisibleIncidentScene,
    timeMs: number
  ) {
    return drawVisibleIncidentSceneImpl(this, ctx, cam, sc, timeMs);
  }

  public drawIntersectionSurface(ctx: CanvasRenderingContext2D, ix: IntersectionState, cam: Camera3D) {
    return drawIntersectionSurfaceImpl(this, ctx, ix, cam);
  }

  public pushIntersectionToItems(
    items: { dist: number; draw: () => void }[],
    maxDrawDist: number,
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    ix: IntersectionState,
    timeMs = 0,
    daylight = 1,
    rainIntensity = 0,
    isEmergency = false,
    isBlocking = false,
    t3aTrams: T3aCrossingTram[] = [],
    t3aSignalAspect: R17Aspect = 'HORIZONTAL'
  ) {
    return pushIntersectionToItemsImpl(this, items, maxDrawDist, ctx, cam, ix, timeMs, daylight, rainIntensity, isEmergency, isBlocking, t3aTrams, t3aSignalAspect);
  }

  public drawWorkZoneMarker(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    wz: WorkZoneState,
    sCone: number,
    timeMs: number
  ) {
    return drawWorkZoneMarkerImpl(this, ctx, cam, wz, sCone, timeMs);
  }

  public drawParallelVehicle(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    pv: ParallelVehicle,
    daylight: number,
    rainIntensity = 0
  ) {
    return drawParallelVehicleImpl(this, ctx, cam, pv, daylight, rainIntensity);
  }

  public drawPrecipitation(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    intensity: number,
    isSnow: boolean,
    speedKmh: number,
    timeMs: number,
    isMirrorView = false
  ) {
    return drawPrecipitationImpl(this, ctx, width, height, intensity, isSnow, speedKmh, timeMs, isMirrorView);
  }

  public drawWindshieldAndWipers(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    rainIntensity: number,
    wiperLevel: 0 | 1 | 2,
    wiperAngle: number,
    swayX = 0,
    swayY = 0,
    timeMs = 0,
    speedKmh = 0
  ) {
    return drawWindshieldAndWipersImpl(this, ctx, width, height, rainIntensity, wiperLevel, wiperAngle, swayX, swayY, timeMs, speedKmh);
  }

  public drawCabFrame(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    powered: boolean,
    activeCab: 'A' | 'B',
    swayX = 0,
    swayY = 0,
    daylight = 1,
    damaged = false,
    rollRad = 0,
    tunnelFactor = 0,
    timeMs = 0
  ) {
    return drawCabFrameImpl(this, ctx, width, height, powered, activeCab, swayX, swayY, daylight, damaged, rollRad, tunnelFactor, timeMs);
  }

  public getVisiblePlatformPassengerCount(
    st: RouteStation | undefined,
    isActivePlayerPlatform: boolean,
    platformRole: 'NORMAL' | 'ARRIVAL_ONLY' | 'TERMINUS_DEPARTURE',
    suppressWaiting: boolean,
    isOppositePlatform = false
  ): number {
    return getVisiblePlatformPassengerCountImpl(this, st, isActivePlayerPlatform, platformRole, suppressWaiting, isOppositePlatform);
  }

  /**
   * Caméra rétroviseur extérieure (vue réelle sur le flanc du Citadis 405, le quai ou l'interstation,
   * les voyageurs, le trafic et la météo en direct)
   */
  public renderSideDoorCamera(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    engine: TramSimulationEngine,
    timeMs: number,
    platformSide: 'LEFT' | 'RIGHT'
  ) {
    if (width <= 0 || height <= 0) return;
    const { tram, weather } = engine;
    const dirSign = tram.activeCab === 'A' ? 1 : -1;
    const worldSideSign = dirSign * (platformSide === 'LEFT' ? -1 : 1);
    const camS = tram.s - dirSign * 0.6;
    const camX = tram.lateralX + worldSideSign * 1.54;
    const camY = 1.66;
    const rearYawBase = tram.activeCab === 'A' ? Math.PI : 0;
    const yaw = rearYawBase + dirSign * (-0.115 * worldSideSign) + engine.cabMotion.yawOffsetRad;

    this.renderSceneView(ctx, width, height, engine, timeMs, {
      camS,
      camX,
      camY,
      yaw,
      pitch: -0.11,
      rollRad: engine.cabMotion.rollRad * 0.55,
      focalPx: Math.max(width * 0.66, height * 0.56),
      horizonRatio: 0.22,
      maxDrawDist: Math.min(135, weather.visibilityM + 35),
      isMirrorView: true,
    });

    if (weather.rainIntensity > 0.28 && weather.active !== 'ICE') {
      ctx.fillStyle = `rgba(226, 232, 240, ${(weather.rainIntensity * 0.28).toFixed(2)})`;
      for (let i = 0; i < 6; i++) {
        const lx = width * (0.08 + ((i * 23) % 82) * 0.01);
        const ly = height * (0.09 + ((i * 31) % 44) * 0.01);
        const lr = 1.5 + (i % 3) * 0.8;
        ctx.beginPath();
        ctx.arc(lx, ly, lr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, width - 2, height - 2);
  }
}

export function drawT9SielBoard(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  w: number,
  h: number,
  fallbackDest: string,
  arrivals: StationArrivalEntry[],
  clockLabel: string,
  lineDisruptionMessage: string | null,
  timeMs: number,
  interruptedZone = false,
  endOfService = false,
  endOfServiceMessage: string | null = null
) {
  ctx.save();
  const radius = Math.min(7, h * 0.14);

  // Caisson métallique anthracite fidèle au SIEL T9 Île-de-France Mobilités (sans gradient coûteux)
  ctx.fillStyle = '#1D2025';
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, radius);
  ctx.fill();

  ctx.strokeStyle = '#4B5563';
  ctx.lineWidth = Math.max(0.7, Math.min(1.4, h * 0.032));
  ctx.stroke();

  // Reflet métallique haut + bande inférieure biseautée du caisson
  if (h >= 20) {
    ctx.fillStyle = '#2C2F35';
    ctx.fillRect(bx + radius * 0.7, by + 1, Math.max(1, w - radius * 1.4), Math.max(1, h * 0.07));
    ctx.fillStyle = '#2A2D33';
    ctx.fillRect(bx + radius * 0.7, by + h * 0.89, Math.max(1, w - radius * 1.4), h * 0.08);
  }

  // Fenêtre matricielle LED sombre encastrée
  const lx = bx + w * 0.055;
  const ly = by + h * 0.21;
  const lw = w * 0.89;
  const lh = h * 0.62;
  ctx.fillStyle = '#090705';
  ctx.fillRect(lx, ly, lw, lh);
  ctx.strokeStyle = '#111318';
  ctx.lineWidth = Math.max(0.6, h * 0.02);
  ctx.strokeRect(lx, ly, lw, lh);

  if (w < 42 || h < 14) {
    ctx.restore();
    return;
  }

  // En-têtes imprimés sur le bandeau supérieur gris
  const hdrFontPx = Math.max(6, Math.round(h * 0.105));
  ctx.fillStyle = '#D1D5DB';
  ctx.font = `600 ${hdrFontPx}px "Outfit", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('DIRECTION', lx + lw * 0.01, by + h * 0.125, lw * 0.45);
  ctx.textAlign = 'right';
  ctx.fillText("TEMPS D'ATTENTE", lx + lw * 0.99, by + h * 0.125, lw * 0.48);

  // Micro badge Île-de-France Mobilités en bas à droite du caisson
  if (w >= 95 && h >= 32) {
    const badgePx = Math.max(5, Math.round(h * 0.068));
    ctx.font = `700 ${badgePx}px "Outfit", sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#CBD5E1';
    ctx.fillText('îledeFrance', bx + w * 0.925, by + h * 0.915);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(bx + w * 0.934, by + h * 0.885, Math.max(2, w * 0.022), Math.max(2, h * 0.06));
  }

  const ledFontPx = Math.max(7, Math.round(lh * 0.255));
  const rowYs = [ly + lh * 0.21, ly + lh * 0.5];
  const blinkOn = Math.floor(timeMs / 480) % 2 === 0;
  const hasLastTramRow = arrivals.some((a) => a.isLastTram);

  ctx.textBaseline = 'middle';

  if (interruptedZone) {
    const bannerFontPx = Math.max(8, Math.round(lh * 0.28));
    ctx.fillStyle = '#DC2626';
    ctx.fillRect(lx + lw * 0.04, ly + lh * 0.1, lw * 0.92, lh * 0.48);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#FEF08A';
    ctx.font = `800 ${bannerFontPx}px "JetBrains Mono", monospace`;
    ctx.fillText('TRAFIC INTERROMPU', lx + lw * 0.5, ly + lh * 0.34, lw * 0.86);
  } else if (endOfService) {
    const bannerFontPx = Math.max(8, Math.round(lh * 0.28));
    ctx.fillStyle = '#1C1917';
    ctx.fillRect(lx + lw * 0.03, ly + lh * 0.08, lw * 0.94, lh * 0.52);
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = Math.max(0.8, h * 0.015);
    ctx.strokeRect(lx + lw * 0.03, ly + lh * 0.08, lw * 0.94, lh * 0.52);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#FBBF24';
    ctx.font = `800 ${bannerFontPx}px "JetBrains Mono", monospace`;
    ctx.fillText('FIN DE SERVICE', lx + lw * 0.5, ly + lh * 0.26, lw * 0.88);
    ctx.fillStyle = '#FDE68A';
    ctx.font = `700 ${Math.max(6, Math.round(lh * 0.165))}px "JetBrains Mono", monospace`;
    ctx.fillText('DERNIER TRAM PASSÉ', lx + lw * 0.5, ly + lh * 0.48, lw * 0.88);
  } else {
    for (let r = 0; r < 2; r++) {
      const arr = arrivals[r];
      const ry = rowYs[r];
      const destBase = arr?.destinationLabel || fallbackDest;
      const destText = (arr?.isLastTram ? `${destBase.slice(0, 14)} · DER.` : destBase).slice(0, 22);

      ctx.font = `700 ${ledFontPx}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#FBBF24';
      ctx.fillText(destText, lx + lw * 0.015, ry, lw * 0.62);

      ctx.textAlign = 'right';
      if (arr) {
        if (arr.delayed) {
          ctx.font = `800 ${Math.max(6, Math.round(ledFontPx * 0.86))}px "JetBrains Mono", monospace`;
          ctx.fillStyle = '#FB923C';
          ctx.fillText('RETARDÉ', lx + lw * 0.985, ry, lw * 0.34);
        } else if (arr.departingImminent) {
          ctx.font = `800 ${Math.max(6, Math.round(ledFontPx * 0.68))}px "JetBrains Mono", monospace`;
          ctx.fillStyle = '#FDE047';
          ctx.fillText('DÉP. IMM.', lx + lw * 0.985, ry, lw * 0.35);
        } else if (arr.atPlatform) {
          ctx.font = `800 ${Math.max(6, Math.round(ledFontPx * 0.86))}px "JetBrains Mono", monospace`;
          ctx.fillStyle = '#FBBF24';
          ctx.fillText('ARRIVE', lx + lw * 0.985, ry, lw * 0.32);
        } else if (arr.approaching) {
          if (blinkOn) {
            ctx.font = `800 ${Math.max(6, Math.round(ledFontPx * 0.86))}px "JetBrains Mono", monospace`;
            ctx.fillStyle = '#FBBF24';
            ctx.fillText('ARRIVE', lx + lw * 0.985, ry, lw * 0.32);
          }
        } else {
          ctx.font = `800 ${Math.round(ledFontPx * 1.08)}px "JetBrains Mono", monospace`;
          ctx.fillStyle = '#FBBF24';
          ctx.fillText(`${arr.etaMinutes}`, lx + lw * 0.985, ry, lw * 0.25);
        }
      } else if (!hasLastTramRow) {
        ctx.fillStyle = '#78350F';
        ctx.fillText('--', lx + lw * 0.985, ry);
      }
    }
  }

  // 3e ligne LED : Heure courante (ex: 17H59) + défilement automatique de perturbation ou fin de service
  const bottomY = ly + lh * 0.81;
  const bottomFontPx = Math.max(6, Math.round(lh * 0.22));
  ctx.font = `700 ${bottomFontPx}px "JetBrains Mono", monospace`;
  const effectiveNotice =
    lineDisruptionMessage ??
    (endOfService
      ? 'FIN DE SERVICE · DERNIER TRAM PASSÉ · REPRISE DEMAIN'
      : hasLastTramRow || endOfServiceMessage
        ? 'DERNIER TRAM · FIN DE SERVICE EN COURS'
        : null);

  if (effectiveNotice && lw >= 70) {
    const clockZoneW = lw * 0.26;
    const marqueeW = lw - clockZoneW - lw * 0.04;
    ctx.save();
    ctx.beginPath();
    ctx.rect(lx + 2, ly + lh * 0.63, marqueeW, lh * 0.35);
    ctx.clip();
    const isRecoveryMsg = Boolean(lineDisruptionMessage?.startsWith('Fin de perturbation'));
    const isEndNotice = !lineDisruptionMessage;
    const tickerText = isRecoveryMsg
      ? `✓ ${effectiveNotice.toUpperCase()}   `
      : isEndNotice
        ? `● ${effectiveNotice.toUpperCase()}   `
        : `⚠ ${effectiveNotice.toUpperCase()}   `;
    const measuredW = ctx.measureText(tickerText).width;
    const textW = Math.max(marqueeW * 1.15, measuredW);
    const speedPxPerMs = Math.max(0.0075, bottomFontPx * 0.0013);
    const scrollPx = ((timeMs * speedPxPerMs) % (textW + marqueeW)) - marqueeW;
    ctx.textAlign = 'left';
    ctx.fillStyle = isRecoveryMsg ? '#34D399' : '#F59E0B';
    ctx.fillText(tickerText, lx + 2 - scrollPx, bottomY);
    ctx.restore();

    ctx.textAlign = 'right';
    ctx.fillStyle = '#FBBF24';
    ctx.fillText(clockLabel, lx + lw * 0.985, bottomY, clockZoneW);
  } else {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#FBBF24';
    ctx.fillText(clockLabel, lx + lw * 0.82, bottomY, lw * 0.45);
  }

  ctx.restore();
}
