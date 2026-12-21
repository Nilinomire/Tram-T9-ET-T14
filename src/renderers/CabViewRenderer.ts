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
  drawT14CatenaryMast,
  drawT14DualisEndMask3D,
  drawT14InfogareBoard,
  drawT14LevelCrossing3D,
  drawT14SaloonPisTexture,
  drawT14ScenerySlice,
  drawT14Structure3D,
  getT14StationSignTexture,
} from './t14Renderer';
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

interface RainDrop {
  x: number;
  y: number;
  r: number;
  alpha: number;
  vy: number;
  streak: number;
  clearedAt: number; // timestamp when wiped away, 0 if active
  regrowDelay: number;
}

interface ProjectedPoint {
  x: number;
  y: number;
  scale: number;
  rx: number;
  ry: number;
  rz: number;
  wy: number;
}

interface Camera3D {
  camS: number;
  camX: number;
  camY: number;
  yaw: number;
  cosYaw: number;
  sinYaw: number;
  cosPitch: number;
  sinPitch: number;
  focal: number;
  centerX: number;
  centerY: number;
  horizonY: number;
  curveLookup: (dz: number) => number;
  projectRaw: (worldX: number, worldY: number, worldS: number) => ProjectedPoint;
  project: (worldX: number, worldY: number, worldS: number) => ProjectedPoint | null;
}

interface CameraOverride {
  camS: number;
  camX: number;
  camY: number;
  yaw: number;
  pitch: number;
  rollRad?: number;
  focalPx?: number;
  horizonRatio?: number;
  maxDrawDist?: number;
  isMirrorView?: boolean;
}

const NEAR_Z = 0.38;
const CLOUD_PUFFS: readonly [number, number, number, number][] = [
  [-0.46, 0.12, 0.44, 0.58],
  [-0.18, -0.22, 0.52, 0.78],
  [0.16, -0.18, 0.48, 0.72],
  [0.45, 0.14, 0.4, 0.54],
];

export class CabViewRenderer {
  private lastEngine: TramSimulationEngine | null = null;
  private glassDrops: RainDrop[] = [];
  private lastDropUpdateMs = 0;
  private stationBannerCache = new Map<string, HTMLCanvasElement>();
  private sielTexCache = new Map<string, HTMLCanvasElement>();
  private saloonPisTexCanvas: HTMLCanvasElement | null = null;
  private skyGradCacheKey = '';
  private skyGradCache: CanvasGradient | null = null;
  private fogGradCacheKey = '';
  private fogGradCache: CanvasGradient | null = null;
  private visorGradCacheH = -1;
  private visorGradCache: CanvasGradient | null = null;
  private cowlGradCacheH = -1;
  private cowlGradCache: CanvasGradient | null = null;
  private moonHaloCacheKey = '';
  private moonHaloCache: CanvasGradient | null = null;
  private moonShadowCacheKey = '';
  private moonShadowCache: CanvasGradient | null = null;
  private sunGradCacheKey = '';
  private sunGradCache: CanvasGradient | null = null;
  private saloonPisClockSec = 0;
  private saloonPisLastFrameMs = 0;
  private saloonPisStopBlend = 0;
  private curveFwdBuf = new Float64Array(200);
  private curveBwdBuf = new Float64Array(200);
  private gradeFwdBuf = new Float64Array(200);
  private gradeBwdBuf = new Float64Array(200);
  private clipPolyBuf: ProjectedPoint[] = [];
  private projRing: ProjectedPoint[] = Array.from({ length: 256 }, () => ({
    x: 0,
    y: 0,
    scale: 1,
    rx: 0,
    ry: 0,
    rz: 0,
    wy: 0,
  }));
  private projRingIdx = 0;
  private clipScratchPts: ProjectedPoint[] = Array.from({ length: 12 }, () => ({
    x: 0,
    y: 0,
    scale: 1,
    rx: 0,
    ry: 0,
    rz: 0,
    wy: 0,
  }));
  private quad4Buf: ProjectedPoint[] = new Array(4);
  private rbCurbScratch: ProjectedPoint[] = [];
  private rbRoadScratch: ProjectedPoint[] = [];
  private rbIslCurbScratch: ProjectedPoint[] = [];
  private rbIslApronScratch: ProjectedPoint[] = [];
  private rbIslTurfScratch: ProjectedPoint[] = [];
  private rbRampQuadScratch: ProjectedPoint[] = new Array(4);
  private rbSampleA: RoundaboutRampSample = { x: 0, sOff: 0, headingRad: 0 };
  private rbSampleB: RoundaboutRampSample = { x: 0, sOff: 0, headingRad: 0 };
  private activeRoundaboutsScratch: IntersectionState[] = [];
  private placedSignRightS: number[] = [];
  private placedSignLeftS: number[] = [];
  private shadeCache = new Map<string, string>();
  private hexRgbCache = new Map<string, readonly [number, number, number]>();
  private cachedStationsRef: RouteStation[] | null = null;
  private cachedPorteChoisy: RouteStation | undefined;
  private asphaltTile: HTMLCanvasElement | null = null;
  private turfTile: HTMLCanvasElement | null = null;
  private stoneTile: HTMLCanvasElement | null = null;
  private patternCache = new WeakMap<
    CanvasRenderingContext2D,
    {
      asphalt: CanvasPattern | null;
      turf: CanvasPattern | null;
      stone: CanvasPattern | null;
    }
  >();
  private roadBodyGradCache = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasGradient>>();
  private readonly boundClippedQuad = (
    c: CanvasRenderingContext2D,
    cm: Camera3D,
    q: ProjectedPoint[],
    fill: string | CanvasPattern
  ) => this.drawClippedQuad(c, cm, q, fill);
  private readonly boundClippedLine = (
    c: CanvasRenderingContext2D,
    cm: Camera3D,
    p0: ProjectedPoint,
    p1: ProjectedPoint,
    col: string,
    w: number
  ) => this.drawClippedLine(c, cm, p0, p1, col, w);

  private getSurfacePatterns(ctx: CanvasRenderingContext2D) {
    let cached = this.patternCache.get(ctx);
    if (cached) return cached;

    if (!this.asphaltTile && typeof document !== 'undefined') {
      const a = document.createElement('canvas');
      a.width = 64;
      a.height = 64;
      const actx = a.getContext('2d');
      if (actx) {
        for (let i = 0; i < 240; i++) {
          const x = (i * 29 + 7) % 64;
          const y = (i * 43 + 13) % 64;
          actx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.14)';
          actx.fillRect(x, y, 2, 2);
        }
      }
      this.asphaltTile = a;

      const t = document.createElement('canvas');
      t.width = 64;
      t.height = 64;
      const tctx = t.getContext('2d');
      if (tctx) {
        for (let i = 0; i < 180; i++) {
          const x = (i * 37 + 11) % 64;
          const y = (i * 53 + 5) % 64;
          tctx.fillStyle = i % 3 === 0 ? 'rgba(187,247,208,0.12)' : 'rgba(20,83,45,0.16)';
          tctx.fillRect(x, y, 2, 4);
        }
      }
      this.turfTile = t;

      const s = document.createElement('canvas');
      s.width = 64;
      s.height = 64;
      const sctx = s.getContext('2d');
      if (sctx) {
        sctx.strokeStyle = 'rgba(15,23,42,0.11)';
        sctx.lineWidth = 1;
        for (let row = 0; row < 4; row++) {
          const y = row * 16;
          sctx.beginPath();
          sctx.moveTo(0, y);
          sctx.lineTo(64, y);
          sctx.stroke();
          const offset = (row % 2) * 16;
          for (let col = offset; col < 64; col += 32) {
            sctx.beginPath();
            sctx.moveTo(col, y);
            sctx.lineTo(col, y + 16);
            sctx.stroke();
          }
        }
      }
      this.stoneTile = s;
    }

    cached = {
      asphalt: this.asphaltTile ? ctx.createPattern(this.asphaltTile, 'repeat') : null,
      turf: this.turfTile ? ctx.createPattern(this.turfTile, 'repeat') : null,
      stone: this.stoneTile ? ctx.createPattern(this.stoneTile, 'repeat') : null,
    };
    this.patternCache.set(ctx, cached);
    return cached;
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

  private isSignalFrontFacing(cam: Camera3D, sPos: number, faceDir: 1 | -1): boolean {
    // faceDir = -1: le feu regarde vers les -s (visible de face par les rames circulant vers +s)
    // faceDir = +1: le feu regarde vers les +s (visible de face par les rames circulant vers -s)
    return faceDir === -1 ? cam.camS <= sPos + 0.35 : cam.camS >= sPos - 0.35;
  }

  private isSielBoardInViewport(
    cam: Camera3D,
    width: number,
    height: number,
    sielX: number,
    sielS: number,
    maxDist = 135
  ): boolean {
    const bCenter = cam.project(sielX, 2.68, sielS);
    if (!bCenter || bCenter.rz > maxDist) return false;
    const topAttach = cam.project(sielX, 3.36, sielS);
    if (!topAttach) return false;
    const h = bCenter.scale * 0.58;
    if (h < 2) return false;
    const w = bCenter.scale * 1.74;
    const bx = bCenter.x - w * 0.5;
    const by = Math.min(topAttach.y, bCenter.y - h * 0.5);
    const bottomY = bCenter.y + h * 0.5;
    const pad = 42;
    return bx + w >= -pad && bx <= width + pad && bottomY >= -pad && by <= height + pad;
  }

  private computeAiDoorOpening(doorState: DoorState, dwellTimer: number): number {
    if (doorState === 'OPEN') return 1;
    if (doorState === 'CLOSED') return 0;
    if (doorState === 'OPENING') {
      return Math.max(0.15, Math.min(1, 1 - (dwellTimer - 4.6) / 1.2));
    }
    // CLOSING (6s : 3s de signal sonore portes ouvertes, puis 3s de fermeture physique complète)
    if (dwellTimer > 3.0) return 1;
    return Math.max(0, Math.min(1, dwellTimer / 3.0));
  }

  private subtractOpenDoorSpans(
    s0: number,
    s1: number,
    openSpans: [number, number][]
  ): [number, number][] {
    if (openSpans.length === 0) return [[s0, s1]];
    const sorted = [...openSpans].sort((a, b) => a[0] - b[0]);
    const out: [number, number][] = [];
    let cur = s0;
    for (const [d0, d1] of sorted) {
      if (d1 <= cur || d0 >= s1) continue;
      if (d0 > cur + 0.02) {
        out.push([cur, Math.min(s1, d0)]);
      }
      cur = Math.max(cur, d1);
    }
    if (cur < s1 - 0.02) {
      out.push([cur, s1]);
    }
    return out;
  }

  private getStationBannerTexture(stationName: string, destLabel: string): HTMLCanvasElement {
    if (this.lastEngine?.lineId === 'T14') {
      return getT14StationSignTexture(stationName, destLabel);
    }
    const key = `${stationName}||${destLabel}`;
    const cached = this.stationBannerCache.get(key);
    if (cached) return cached;

    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 192;
    const c = canvas.getContext('2d');
    if (c) {
      // Fond noir mat T9 Beethoven-Concorde + cartouche T9 blanc à bande bleue IDFM
      c.fillStyle = '#14181D';
      c.fillRect(0, 0, canvas.width, canvas.height);

      // Cartouche T9 gauche
      const badgeW = 192;
      c.fillStyle = '#F8FAFC';
      c.fillRect(0, 0, badgeW, canvas.height);
      c.fillStyle = '#0072CE';
      c.fillRect(0, canvas.height - 24, badgeW, 24);
      c.fillStyle = '#0F172A';
      c.font = '900 92px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('T9', badgeW * 0.5, canvas.height * 0.44);

      // Liseré subtil séparation
      c.fillStyle = '#334155';
      c.fillRect(badgeW, 0, 4, canvas.height);

      // Grand nom de station lisible de loin
      const textX = badgeW + 34;
      const maxTextW = canvas.width - textX - 28;
      c.fillStyle = '#FFFFFF';
      c.font = '800 66px "Outfit", sans-serif';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(stationName.toUpperCase(), textX, 74, maxTextW);

      // Destination bien visible juste dessous
      c.fillStyle = '#38BDF8';
      c.font = '700 38px "Outfit", sans-serif';
      c.fillText(`→ Dir. ${destLabel}`, textX, 142, maxTextW);

      // Cadre fin anthracite
      c.strokeStyle = '#334155';
      c.lineWidth = 6;
      c.strokeRect(3, 3, canvas.width - 6, canvas.height - 6);
    }

    if (this.stationBannerCache.size > 64) {
      this.stationBannerCache.clear();
    }
    this.stationBannerCache.set(key, canvas);
    return canvas;
  }

  private getWorldSignTexture(
    key: string,
    w: number,
    h: number,
    drawFn: (c: CanvasRenderingContext2D, cw: number, ch: number) => void
  ): HTMLCanvasElement {
    const cached = this.stationBannerCache.get(key);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext('2d');
    if (c) drawFn(c, w, h);
    if (this.stationBannerCache.size > 160) {
      this.stationBannerCache.clear();
    }
    this.stationBannerCache.set(key, canvas);
    return canvas;
  }

  private getSielBoardTexture(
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
    const blinkOn = Math.floor(timeMs / 480) % 2 === 0 ? 1 : 0;
    const marqueeBucket = lineDisruptionMessage || endOfService || endOfServiceMessage ? Math.floor(timeMs / 45) : 0;
    const arrKey = arrivals
      .map(
        (a) =>
          `${a.destinationLabel}:${a.etaMinutes}:${a.delayed ? 1 : 0}:${a.departingImminent ? 1 : 0}:${a.atPlatform ? 1 : 0}:${a.approaching ? 1 : 0}:${a.isLastTram ? 1 : 0}`
      )
      .join('|');
    const key = `${this.lastEngine?.lineId ?? 'T9'}||${stationName}||${fallbackDest}||${clockLabel}||${lineDisruptionMessage ?? ''}||${blinkOn}||${marqueeBucket}||${interruptedZone ? 1 : 0}||${endOfService ? 1 : 0}||${endOfServiceMessage ?? ''}||${arrKey}`;
    const cached = this.sielTexCache.get(key);
    if (cached) return cached;

    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 160;
    const c = canvas.getContext('2d');
    if (c) {
      if (this.lastEngine?.lineId === 'T14') {
        drawT14InfogareBoard(
          c,
          0,
          0,
          480,
          160,
          stationName,
          fallbackDest,
          arrivals,
          clockLabel,
          lineDisruptionMessage,
          timeMs,
          interruptedZone,
          endOfService,
          endOfServiceMessage
        );
      } else {
        drawT9SielBoard(
          c,
          0,
          0,
          480,
          160,
          fallbackDest,
          arrivals,
          clockLabel,
          lineDisruptionMessage,
          timeMs,
          interruptedZone,
          endOfService,
          endOfServiceMessage
        );
      }
    }
    if (this.sielTexCache.size > 48) {
      this.sielTexCache.clear();
    }
    this.sielTexCache.set(key, canvas);
    return canvas;
  }

  private renderSaloonPisTexture(
    destName: string,
    nextStationName: string,
    upcomingStops: string[],
    clockStr: string,
    stopDisplayName: string,
    slideIdx: number,
    transT: number,
    stopEase: number
  ): HTMLCanvasElement {
    if (!this.saloonPisTexCanvas) {
      this.saloonPisTexCanvas = document.createElement('canvas');
      this.saloonPisTexCanvas.width = 472;
      this.saloonPisTexCanvas.height = 136;
    }
    const canvas = this.saloonPisTexCanvas;
    const c = canvas.getContext('2d');
    if (!c) return canvas;

    const iw = canvas.width;
    const ih = canvas.height;
    c.fillStyle = '#082F49';
    c.fillRect(0, 0, iw, ih);

    const drawHeader = (rightNote: string) => {
      c.fillStyle = 'rgba(2, 132, 199, 0.28)';
      c.fillRect(0, 0, iw, ih * 0.3);
      const pad = iw * 0.035;
      const badgeW = iw * 0.14;
      const badgeH = ih * 0.24;
      c.fillStyle = '#38BDF8';
      c.fillRect(pad, ih * 0.03, badgeW, badgeH);
      c.fillStyle = '#0F172A';
      c.font = `800 ${Math.round(ih * 0.19)}px "Outfit", sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(this.lastEngine?.lineId ?? 'T9', pad + badgeW * 0.5, ih * 0.15);

      c.fillStyle = '#BAE6FD';
      c.font = `700 ${Math.round(ih * 0.15)}px "Outfit", sans-serif`;
      c.textAlign = 'left';
      c.fillText(rightNote, pad + badgeW + iw * 0.025, ih * 0.15, iw * 0.56);

      c.fillStyle = '#FEF08A';
      c.font = `700 ${Math.round(ih * 0.16)}px "JetBrains Mono", monospace`;
      c.textAlign = 'right';
      c.fillText(clockStr, iw - pad, ih * 0.15);
    };

    const drawEnRouteSlide = (idx: number, offsetX: number, alpha: number) => {
      if (alpha <= 0.02) return;
      c.save();
      c.globalAlpha = alpha;
      c.translate(offsetX, 0);

      if (idx === 0) {
        drawHeader('DIRECTION');
        c.fillStyle = '#F8FAFC';
        c.font = `800 ${Math.round(ih * 0.34)}px "Outfit", sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(destName.toUpperCase(), iw * 0.5, ih * 0.65, iw * 0.9);
      } else if (idx === 1) {
        drawHeader(`→ ${destName}`);
        const count = Math.max(1, upcomingStops.length);
        const lineY = ih * 0.52;
        const leftX = iw * 0.13;
        const rightX = iw * 0.87;
        c.strokeStyle = '#38BDF8';
        c.lineWidth = Math.max(2, ih * 0.045);
        c.beginPath();
        c.moveTo(leftX, lineY);
        c.lineTo(rightX, lineY);
        c.stroke();

        c.fillStyle = '#38BDF8';
        c.beginPath();
        c.moveTo(rightX + iw * 0.035, lineY);
        c.lineTo(rightX - iw * 0.01, lineY - ih * 0.07);
        c.lineTo(rightX - iw * 0.01, lineY + ih * 0.07);
        c.closePath();
        c.fill();

        for (let k = 0; k < count; k++) {
          const t = count === 1 ? 0 : k / (count - 1);
          const nx = leftX + t * (rightX - leftX);
          const rNode = k === 0 ? ih * 0.085 : ih * 0.062;
          c.fillStyle = k === 0 ? '#FFFFFF' : '#0EA5E9';
          c.beginPath();
          c.arc(nx, lineY, rNode, 0, Math.PI * 2);
          c.fill();
          if (k === 0) {
            c.strokeStyle = '#FEF08A';
            c.lineWidth = ih * 0.025;
            c.stroke();
          }
          const rawName = upcomingStops[k];
          const shortName = rawName.length > 13 ? `${rawName.slice(0, 12)}.` : rawName;
          c.fillStyle = k === 0 ? '#FEF08A' : '#E2E8F0';
          c.font = `${k === 0 ? '800' : '600'} ${Math.round(ih * 0.145)}px "Outfit", sans-serif`;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          const labelY = k % 2 === 0 ? ih * 0.8 : ih * 0.37;
          c.fillText(shortName, nx, labelY, iw * 0.25);
        }
      } else {
        drawHeader(`LIGNE ${this.lastEngine?.lineId ?? 'T9'}`);
        c.fillStyle = '#F8FAFC';
        c.font = `800 ${Math.round(ih * 0.26)}px "Outfit", sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(destName.toUpperCase(), iw * 0.5, ih * 0.48, iw * 0.9);

        c.fillStyle = 'rgba(14, 165, 233, 0.32)';
        c.fillRect(0, ih * 0.67, iw, ih * 0.33);
        c.fillStyle = '#7DD3FC';
        c.font = `700 ${Math.round(ih * 0.17)}px "Outfit", sans-serif`;
        c.textAlign = 'center';
        c.fillText(`Prochain arrêt : ${nextStationName}`, iw * 0.5, ih * 0.84, iw * 0.92);
      }
      c.restore();
    };

    const enRouteAlpha = 1 - stopEase;
    if (enRouteAlpha > 0.02) {
      c.save();
      c.globalAlpha = enRouteAlpha;
      if (transT <= 0.001) {
        drawEnRouteSlide(slideIdx, 0, 1);
      } else {
        const nextSlideIdx = (slideIdx + 1) % 3;
        drawEnRouteSlide(slideIdx, -transT * iw * 0.38, 1 - transT);
        drawEnRouteSlide(nextSlideIdx, (1 - transT) * iw * 0.38, transT);
      }
      c.restore();
    }

    if (stopEase > 0.02) {
      c.save();
      c.globalAlpha = stopEase;
      c.translate(0, (1 - stopEase) * ih * 0.28);
      c.fillStyle = '#073B61';
      c.fillRect(0, 0, iw, ih);
      drawHeader(`Dir. ${destName}`);

      c.fillStyle = '#38BDF8';
      c.font = `800 ${Math.round(ih * 0.16)}px "Outfit", sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('ARRÊT', iw * 0.5, ih * 0.44);

      c.fillStyle = '#FFFFFF';
      c.font = `800 ${Math.round(ih * 0.3)}px "Outfit", sans-serif`;
      c.fillText(stopDisplayName, iw * 0.5, ih * 0.74, iw * 0.9);
      c.restore();
    }
    return canvas;
  }

  private drawTexturedQuadVertical(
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
    const midS = (sStart + sEnd) * 0.5;
    const dxMid = worldX + cam.curveLookup(midS - cam.camS) - cam.camX;
    // Sur le flanc droit (dxMid > 0), les +s apparaissent à gauche ; sur le flanc gauche (dxMid < 0), +s à droite
    const leftWorldS = dxMid > 0 ? sEnd : sStart;
    const rightWorldS = dxMid > 0 ? sStart : sEnd;
    const texW = tex.width;
    const texH = tex.height;

    for (let i = 0; i < slices; i++) {
      const u0 = i / slices;
      const u1 = (i + 1) / slices;
      const sA = leftWorldS + (rightWorldS - leftWorldS) * u0;
      const sB = leftWorldS + (rightWorldS - leftWorldS) * u1;

      const bA0 = cam.projectRaw(worldX, yBot, sA);
      const bB0 = cam.projectRaw(worldX, yBot, sB);
      const tA0 = cam.projectRaw(worldX, yTop, sA);
      const tB0 = cam.projectRaw(worldX, yTop, sB);
      if ((bA0.rz < NEAR_Z && bB0.rz < NEAR_Z) || (tA0.rz < NEAR_Z && tB0.rz < NEAR_Z)) continue;

      let frac0 = 0;
      let frac1 = 1;
      if (bA0.rz < NEAR_Z) frac0 = Math.max(frac0, (NEAR_Z - bA0.rz) / (bB0.rz - bA0.rz));
      if (tA0.rz < NEAR_Z) frac0 = Math.max(frac0, (NEAR_Z - tA0.rz) / (tB0.rz - tA0.rz));
      if (bB0.rz < NEAR_Z) frac1 = Math.min(frac1, (NEAR_Z - bA0.rz) / (bB0.rz - bA0.rz));
      if (tB0.rz < NEAR_Z) frac1 = Math.min(frac1, (NEAR_Z - tA0.rz) / (tB0.rz - tA0.rz));
      if (frac1 <= frac0 + 1e-4) continue;

      const cu0 = u0 + (u1 - u0) * frac0;
      const cu1 = u0 + (u1 - u0) * frac1;
      const sx = cu0 * texW;
      const sw = (cu1 - cu0) * texW;
      if (sw < 1) continue;

      const csA = sA + (sB - sA) * frac0;
      const csB = sA + (sB - sA) * frac1;
      const botA = cam.projectRaw(worldX, yBot, csA);
      const topA = cam.projectRaw(worldX, yTop, csA);
      const botB = cam.projectRaw(worldX, yBot, csB);
      const topB = cam.projectRaw(worldX, yTop, csB);

      const drawTexTri = (
        p0x: number,
        p0y: number,
        p1x: number,
        p1y: number,
        p2x: number,
        p2y: number,
        a: number,
        b: number,
        c: number,
        d: number,
        e: number,
        f: number
      ) => {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(p0x, p0y);
        ctx.lineTo(p1x, p1y);
        ctx.lineTo(p2x, p2y);
        ctx.closePath();
        ctx.clip();
        ctx.transform(a, b, c, d, e, f);
        ctx.drawImage(tex, sx, 0, sw, texH, 0, 0, sw, texH);
        ctx.restore();
      };

      drawTexTri(
        topA.x,
        topA.y,
        topB.x,
        topB.y,
        botA.x,
        botA.y,
        (topB.x - topA.x) / sw,
        (topB.y - topA.y) / sw,
        (botA.x - topA.x) / texH,
        (botA.y - topA.y) / texH,
        topA.x,
        topA.y
      );
      const c2 = (botB.x - topB.x) / texH;
      const d2 = (botB.y - topB.y) / texH;
      drawTexTri(
        topB.x,
        topB.y,
        botB.x,
        botB.y,
        botA.x,
        botA.y,
        (botB.x - botA.x) / sw,
        (botB.y - botA.y) / sw,
        c2,
        d2,
        botA.x - c2 * texH,
        botA.y - d2 * texH
      );
    }
  }

  private drawTexturedQuadCross(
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
    const rawMin = cam.projectRaw(Math.min(xA, xB), yBot, worldS);
    const rawMax = cam.projectRaw(Math.max(xA, xB), yBot, worldS);
    // Déterminer quel bord est à gauche à l'écran pour que le texte reste toujours lisible de gauche à droite
    const leftX = rawMin.rx <= rawMax.rx ? Math.min(xA, xB) : Math.max(xA, xB);
    const rightX = leftX === Math.min(xA, xB) ? Math.max(xA, xB) : Math.min(xA, xB);
    const texW = tex.width;
    const texH = tex.height;

    for (let i = 0; i < slices; i++) {
      const u0 = i / slices;
      const u1 = (i + 1) / slices;
      const wx0 = leftX + (rightX - leftX) * u0;
      const wx1 = leftX + (rightX - leftX) * u1;

      const bA0 = cam.projectRaw(wx0, yBot, worldS);
      const bB0 = cam.projectRaw(wx1, yBot, worldS);
      const tA0 = cam.projectRaw(wx0, yTop, worldS);
      const tB0 = cam.projectRaw(wx1, yTop, worldS);
      if ((bA0.rz < NEAR_Z && bB0.rz < NEAR_Z) || (tA0.rz < NEAR_Z && tB0.rz < NEAR_Z)) continue;

      let frac0 = 0;
      let frac1 = 1;
      if (bA0.rz < NEAR_Z) frac0 = Math.max(frac0, (NEAR_Z - bA0.rz) / (bB0.rz - bA0.rz));
      if (tA0.rz < NEAR_Z) frac0 = Math.max(frac0, (NEAR_Z - tA0.rz) / (tB0.rz - tA0.rz));
      if (bB0.rz < NEAR_Z) frac1 = Math.min(frac1, (NEAR_Z - bA0.rz) / (bB0.rz - bA0.rz));
      if (tB0.rz < NEAR_Z) frac1 = Math.min(frac1, (NEAR_Z - tA0.rz) / (tB0.rz - tA0.rz));
      if (frac1 <= frac0 + 1e-4) continue;

      const cu0 = u0 + (u1 - u0) * frac0;
      const cu1 = u0 + (u1 - u0) * frac1;
      const sx = cu0 * texW;
      const sw = (cu1 - cu0) * texW;
      if (sw < 1) continue;

      const cwx0 = wx0 + (wx1 - wx0) * frac0;
      const cwx1 = wx0 + (wx1 - wx0) * frac1;
      const botA = cam.projectRaw(cwx0, yBot, worldS);
      const topA = cam.projectRaw(cwx0, yTop, worldS);
      const botB = cam.projectRaw(cwx1, yBot, worldS);
      const topB = cam.projectRaw(cwx1, yTop, worldS);

      const drawTexTri = (
        p0x: number,
        p0y: number,
        p1x: number,
        p1y: number,
        p2x: number,
        p2y: number,
        a: number,
        b: number,
        c: number,
        d: number,
        e: number,
        f: number
      ) => {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(p0x, p0y);
        ctx.lineTo(p1x, p1y);
        ctx.lineTo(p2x, p2y);
        ctx.closePath();
        ctx.clip();
        ctx.transform(a, b, c, d, e, f);
        ctx.drawImage(tex, sx, 0, sw, texH, 0, 0, sw, texH);
        ctx.restore();
      };

      drawTexTri(
        topA.x,
        topA.y,
        topB.x,
        topB.y,
        botA.x,
        botA.y,
        (topB.x - topA.x) / sw,
        (topB.y - topA.y) / sw,
        (botA.x - topA.x) / texH,
        (botA.y - topA.y) / texH,
        topA.x,
        topA.y
      );
      const c2 = (botB.x - topB.x) / texH;
      const d2 = (botB.y - topB.y) / texH;
      drawTexTri(
        topB.x,
        topB.y,
        botB.x,
        botB.y,
        botA.x,
        botA.y,
        (botB.x - botA.x) / sw,
        (botB.y - botA.y) / sw,
        c2,
        d2,
        botA.x - c2 * texH,
        botA.y - d2 * texH
      );
    }
  }

  private hasRoadIntersectionNear(
    intersections: IntersectionState[],
    sVal: number,
    halfSpan: number
  ): boolean {
    const n = intersections.length;
    if (n === 0) return false;
    let lo = 0;
    let hi = n - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (intersections[mid].s < sVal - halfSpan) {
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    for (let i = lo; i < n; i++) {
      const ix = intersections[i];
      if (ix.s > sVal + halfSpan) break;
      if (ix.kind === 'INTERSECTION') return true;
    }
    return false;
  }

  private isInsideStationPlatform(
    stations: RouteStation[],
    sVal: number,
    marginBefore = 12,
    marginAfter = 16
  ): boolean {
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      if (sVal >= st.s - 50 - marginBefore && sVal <= st.s + marginAfter) {
        return true;
      }
    }
    return false;
  }

  private isTooCloseToSignal(
    intersections: IntersectionState[],
    sVal: number,
    minGapM = 18
  ): boolean {
    for (let i = 0; i < intersections.length; i++) {
      const ix = intersections[i];
      if (ix.isRoundabout) {
        const rbR = ix.roundaboutRadiusM ?? 38;
        if (
          Math.abs(sVal - ix.s) < rbR + 10 ||
          Math.abs(sVal - (ix.s - rbR - 3.5)) < minGapM ||
          Math.abs(sVal - (ix.s + rbR + 3.5)) < minGapM
        ) {
          return true;
        }
      } else {
        const sSigF = ix.s - ix.widthM * 0.5 - 2.5;
        const sSigR = ix.s + ix.widthM * 0.5 + 2.5;
        if (
          Math.abs(sVal - sSigF) < minGapM ||
          Math.abs(sVal - sSigR) < minGapM ||
          Math.abs(sVal - ix.s) < ix.widthM * 0.5 + 6
        ) {
          return true;
        }
      }
    }
    return false;
  }

  private findSafeSignS(
    preferredS: number,
    dir: -1 | 1,
    stations: RouteStation[],
    intersections: IntersectionState[],
    placedList: number[],
    minS: number,
    maxS: number
  ): number | null {
    const offsets = [0, 14, -14, 28, -28, 42, -42, 58, -58, 76, -76, 94, -94, 114, -114];
    for (let i = 0; i < offsets.length; i++) {
      const candidate = preferredS + offsets[i] * dir;
      if (candidate < minS || candidate > maxS) continue;
      if (this.isInsideStationPlatform(stations, candidate, 12, 16)) continue;
      if (this.isTooCloseToSignal(intersections, candidate, 18)) continue;
      let overlaps = false;
      for (let j = 0; j < placedList.length; j++) {
        if (Math.abs(placedList[j] - candidate) < 10) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        placedList.push(candidate);
        return candidate;
      }
    }
    return null;
  }

  private buildBidirectionalCurveLookup(
    segments: TrackSegment[],
    originS: number,
    maxDist: number,
    stepM = 5
  ): (dz: number) => number {
    const count = Math.ceil(maxDist / stepM) + 2;
    if (this.curveFwdBuf.length < count) {
      this.curveFwdBuf = new Float64Array(count + 32);
      this.curveBwdBuf = new Float64Array(count + 32);
    }
    const fwd = this.curveFwdBuf;
    const bwd = this.curveBwdBuf;
    fwd[0] = 0;
    bwd[0] = 0;

    const n = segments.length;
    if (n === 0) {
      for (let i = 1; i < count; i++) {
        fwd[i] = 0;
        bwd[i] = 0;
      }
    } else {
      let startIdx = n - 1;
      if (originS <= segments[0].endS) {
        startIdx = 0;
      } else if (originS < segments[n - 1].startS) {
        let lo = 0;
        let hi = n - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (originS <= segments[mid].endS) {
            startIdx = mid;
            hi = mid - 1;
          } else {
            lo = mid + 1;
          }
        }
      }

      const blendHalf = 35;
      const evalK = (idx: number, sVal: number): number => {
        const seg = segments[idx];
        if (idx < n - 1 && sVal > seg.endS - blendHalf) {
          const t = Math.max(0, Math.min(1, (sVal - (seg.endS - blendHalf)) / (blendHalf * 2)));
          const smooth = t * t * (3 - 2 * t);
          return (seg.curvature * (1 - smooth) + segments[idx + 1].curvature * smooth) * 1.45;
        }
        if (idx > 0 && sVal < seg.startS + blendHalf) {
          const t = Math.max(0, Math.min(1, (sVal - (seg.startS - blendHalf)) / (blendHalf * 2)));
          const smooth = t * t * (3 - 2 * t);
          return (segments[idx - 1].curvature * (1 - smooth) + seg.curvature * smooth) * 1.45;
        }
        return seg.curvature * 1.45;
      };

      let theta = 0;
      let x = 0;
      let idxF = startIdx;
      for (let i = 1; i < count; i++) {
        const sVal = originS + (i - 0.5) * stepM;
        while (idxF < n - 1 && sVal > segments[idxF].endS) idxF++;
        const k = evalK(idxF, sVal);
        x += (theta + 0.5 * k * stepM) * stepM;
        theta += k * stepM;
        fwd[i] = x;
      }

      theta = 0;
      x = 0;
      let idxB = startIdx;
      for (let i = 1; i < count; i++) {
        const sVal = originS - (i - 0.5) * stepM;
        while (idxB > 0 && sVal <= segments[idxB - 1].endS) idxB--;
        const k = evalK(idxB, sVal);
        x += (theta + 0.5 * k * (-stepM)) * (-stepM);
        theta += k * (-stepM);
        bwd[i] = x;
      }
    }

    return (dz: number) => {
      if (dz >= 0) {
        const idxF = dz / stepM;
        const idx = Math.min(count - 2, Math.floor(idxF));
        const frac = idxF - idx;
        return fwd[idx] * (1 - frac) + fwd[idx + 1] * frac;
      } else {
        const idxF = -dz / stepM;
        const idx = Math.min(count - 2, Math.floor(idxF));
        const frac = idxF - idx;
        return bwd[idx] * (1 - frac) + bwd[idx + 1] * frac;
      }
    };
  }

  private buildBidirectionalGradeLookup(
    segments: TrackSegment[],
    originS: number,
    maxDist: number,
    stepM = 5
  ): (dz: number) => number {
    const count = Math.ceil(maxDist / stepM) + 2;
    if (this.gradeFwdBuf.length < count) {
      this.gradeFwdBuf = new Float64Array(count + 32);
      this.gradeBwdBuf = new Float64Array(count + 32);
    }
    const fwd = this.gradeFwdBuf;
    const bwd = this.gradeBwdBuf;
    fwd[0] = 0;
    bwd[0] = 0;

    const n = segments.length;
    if (n === 0) {
      for (let i = 1; i < count; i++) {
        fwd[i] = 0;
        bwd[i] = 0;
      }
    } else {
      let startIdx = n - 1;
      if (originS <= segments[0].endS) {
        startIdx = 0;
      } else if (originS < segments[n - 1].startS) {
        let lo = 0;
        let hi = n - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (originS <= segments[mid].endS) {
            startIdx = mid;
            hi = mid - 1;
          } else {
            lo = mid + 1;
          }
        }
      }

      const blendHalf = 35;
      const evalSlope = (idx: number, sVal: number): number => {
        const seg = segments[idx];
        if (idx < n - 1 && sVal > seg.endS - blendHalf) {
          const t = Math.max(0, Math.min(1, (sVal - (seg.endS - blendHalf)) / (blendHalf * 2)));
          const smooth = t * t * (3 - 2 * t);
          return ((seg.gradePerMille * (1 - smooth) + segments[idx + 1].gradePerMille * smooth) / 1000) * 1.35;
        }
        if (idx > 0 && sVal < seg.startS + blendHalf) {
          const t = Math.max(0, Math.min(1, (sVal - (seg.startS - blendHalf)) / (blendHalf * 2)));
          const smooth = t * t * (3 - 2 * t);
          return ((segments[idx - 1].gradePerMille * (1 - smooth) + seg.gradePerMille * smooth) / 1000) * 1.35;
        }
        return (seg.gradePerMille / 1000) * 1.35;
      };

      const g0 = evalSlope(startIdx, originS);
      let y = 0;
      let idxF = startIdx;
      for (let i = 1; i < count; i++) {
        const sVal = originS + (i - 0.5) * stepM;
        while (idxF < n - 1 && sVal > segments[idxF].endS) idxF++;
        y += (evalSlope(idxF, sVal) - g0) * stepM;
        fwd[i] = Math.max(-9.5, Math.min(9.5, y));
      }

      y = 0;
      let idxB = startIdx;
      for (let i = 1; i < count; i++) {
        const sVal = originS - (i - 0.5) * stepM;
        while (idxB > 0 && sVal <= segments[idxB - 1].endS) idxB--;
        y += (evalSlope(idxB, sVal) - g0) * (-stepM);
        bwd[i] = Math.max(-9.5, Math.min(9.5, y));
      }
    }

    return (dz: number) => {
      if (dz >= 0) {
        const idxF = dz / stepM;
        const idx = Math.min(count - 2, Math.floor(idxF));
        const frac = idxF - idx;
        return fwd[idx] * (1 - frac) + fwd[idx + 1] * frac;
      } else {
        const idxF = -dz / stepM;
        const idx = Math.min(count - 2, Math.floor(idxF));
        const frac = idxF - idx;
        return bwd[idx] * (1 - frac) + bwd[idx + 1] * frac;
      }
    };
  }

  private createCamera(
    width: number,
    height: number,
    engine: TramSimulationEngine,
    maxDrawDist: number,
    camOverride?: CameraOverride
  ): Camera3D {
    const { tram, walk, segments, cabMotion, cabLookYaw, cabLookPitch } = engine;
    const isWalking = !camOverride && tram.controlMode === 'WALKING';

    const camS = camOverride ? camOverride.camS : isWalking ? walk.s : tram.s;
    const camX = camOverride ? camOverride.camX : isWalking ? walk.x : tram.lateralX;
    const camY = camOverride
      ? camOverride.camY
      : isWalking
        ? walk.y + Math.sin(walk.bobPhase) * 0.032
        : 2.24 + cabMotion.bounceY;
    const yawBase = isWalking ? walk.yaw : tram.activeCab === 'A' ? 0 : Math.PI;
    const yaw = camOverride
      ? camOverride.yaw
      : isWalking
        ? yawBase
        : yawBase + cabMotion.yawOffsetRad + cabLookYaw;
    const pitchBase = camOverride ? camOverride.pitch : isWalking ? walk.pitch : cabLookPitch;
    const focal = camOverride?.focalPx ?? width * 0.72;
    const pitchOffsetRad =
      !camOverride && !isWalking && Number.isFinite(cabMotion.pitchOffsetPx)
        ? cabMotion.pitchOffsetPx / Math.max(120, focal)
        : 0;
    const effPitch = Math.max(-1.25, Math.min(1.25, (Number.isFinite(pitchBase) ? pitchBase : 0) + pitchOffsetRad));

    const cosYaw = Math.cos(yaw);
    const sinYaw = Math.sin(yaw);
    const cosPitch = Math.cos(effPitch);
    const sinPitch = Math.sin(effPitch);
    const centerX = camOverride
      ? width * 0.5
      : isWalking
        ? width * 0.5
        : width * 0.5 + Math.sin(cabMotion.rollRad) * 18;
    const centerY = camOverride
      ? height * (camOverride.horizonRatio ?? 0.30)
      : height * 0.44;
    const rawHorizonY = centerY + Math.tan(effPitch) * focal;
    const horizonY = Number.isFinite(rawHorizonY) ? rawHorizonY : centerY;
    const curveLookup = this.buildBidirectionalCurveLookup(segments, camS, maxDrawDist + 90, 5);
    const gradeLookup = this.buildBidirectionalGradeLookup(segments, camS, maxDrawDist + 90, 5);
    this.projRingIdx = 0;

    const projectRaw = (worldX: number, worldY: number, worldS: number): ProjectedPoint => {
      const dzWorld = worldS - camS;
      const bendX = curveLookup(dzWorld);
      const bendY = gradeLookup(dzWorld);
      const dxWorld = worldX + bendX - camX;
      const dyWorld = worldY + bendY - camY;
      const rz0 = dzWorld * cosYaw + dxWorld * sinYaw;
      const rx = dxWorld * cosYaw - dzWorld * sinYaw;
      const ry = dyWorld * cosPitch - rz0 * sinPitch;
      const rz = rz0 * cosPitch + dyWorld * sinPitch;
      const safeZ = Math.max(NEAR_Z, rz);
      const scale = focal / safeZ;
      const pt = this.projRing[this.projRingIdx];
      this.projRingIdx = (this.projRingIdx + 1) & 255;
      pt.x = centerX + rx * scale;
      pt.y = centerY - ry * scale;
      pt.scale = scale;
      pt.rx = rx;
      pt.ry = ry;
      pt.rz = rz;
      pt.wy = worldY;
      return pt;
    };

    const project = (worldX: number, worldY: number, worldS: number): ProjectedPoint | null => {
      const p = projectRaw(worldX, worldY, worldS);
      if (p.rz < NEAR_Z) return null;
      return p;
    };

    return {
      camS,
      camX,
      camY,
      yaw,
      cosYaw,
      sinYaw,
      cosPitch,
      sinPitch,
      focal,
      centerX,
      centerY,
      horizonY,
      curveLookup,
      projectRaw,
      project,
    };
  }

  private appendClippedLineToPath(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    a: ProjectedPoint,
    b: ProjectedPoint
  ) {
    if (a.rz < NEAR_Z && b.rz < NEAR_Z) return;
    let p1 = a;
    let p2 = b;
    if (p1.rz < NEAR_Z) {
      const t = (NEAR_Z - p1.rz) / (p2.rz - p1.rz);
      const rx = p1.rx + (p2.rx - p1.rx) * t;
      const ry = p1.ry + (p2.ry - p1.ry) * t;
      const wy = p1.wy + (p2.wy - p1.wy) * t;
      const scale = cam.focal / NEAR_Z;
      const cp = this.clipScratchPts[0];
      cp.x = cam.centerX + rx * scale;
      cp.y = cam.centerY - ry * scale;
      cp.scale = scale;
      cp.rx = rx;
      cp.ry = ry;
      cp.rz = NEAR_Z;
      cp.wy = wy;
      p1 = cp;
    } else if (p2.rz < NEAR_Z) {
      const t = (NEAR_Z - p2.rz) / (p1.rz - p2.rz);
      const rx = p2.rx + (p1.rx - p2.rx) * t;
      const ry = p2.ry + (p1.ry - p2.ry) * t;
      const wy = p2.wy + (p1.wy - p2.wy) * t;
      const scale = cam.focal / NEAR_Z;
      const cp = this.clipScratchPts[1];
      cp.x = cam.centerX + rx * scale;
      cp.y = cam.centerY - ry * scale;
      cp.scale = scale;
      cp.rx = rx;
      cp.ry = ry;
      cp.rz = NEAR_Z;
      cp.wy = wy;
      p2 = cp;
    }
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
  }

  private drawClippedLine(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    a: ProjectedPoint,
    b: ProjectedPoint,
    strokeStyle: string,
    lineWidth: number
  ) {
    if (a.rz < NEAR_Z && b.rz < NEAR_Z) return;
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    this.appendClippedLineToPath(ctx, cam, a, b);
    ctx.stroke();
  }

  private appendClippedQuadToPath(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    pts: ProjectedPoint[]
  ): boolean {
    const poly = this.clipPolyBuf;
    poly.length = 0;
    let scratchIdx = 0;
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i];
      const prev = pts[(i + pts.length - 1) % pts.length];
      const curIn = cur.rz >= NEAR_Z;
      const prevIn = prev.rz >= NEAR_Z;

      if (curIn !== prevIn) {
        const t = (NEAR_Z - prev.rz) / (cur.rz - prev.rz);
        const rx = prev.rx + (cur.rx - prev.rx) * t;
        const ry = prev.ry + (cur.ry - prev.ry) * t;
        const wy = prev.wy + (cur.wy - prev.wy) * t;
        const scale = cam.focal / NEAR_Z;
        const cp = this.clipScratchPts[scratchIdx++];
        cp.x = cam.centerX + rx * scale;
        cp.y = cam.centerY - ry * scale;
        cp.scale = scale;
        cp.rx = rx;
        cp.ry = ry;
        cp.rz = NEAR_Z;
        cp.wy = wy;
        poly.push(cp);
      }
      if (curIn) {
        poly.push(cur);
      }
    }
    if (poly.length < 3) return false;
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(poly[i].x, poly[i].y);
    }
    ctx.closePath();
    return true;
  }

  private drawClippedQuad(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    pts: ProjectedPoint[],
    fillStyle: string | CanvasPattern,
    strokeStyle?: string,
    strokeWidth = 1
  ) {
    ctx.beginPath();
    if (!this.appendClippedQuadToPath(ctx, cam, pts)) return;

    ctx.fillStyle = fillStyle;
    ctx.fill();

    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();
    }
  }

  private drawClippedQuad4(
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
    this.quad4Buf[0] = p0;
    this.quad4Buf[1] = p1;
    this.quad4Buf[2] = p2;
    this.quad4Buf[3] = p3;
    this.drawClippedQuad(ctx, cam, this.quad4Buf, fillStyle, strokeStyle, strokeWidth);
  }

  private drawWorldBox(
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
    const loX = Math.min(xMin, xMax);
    const hiX = Math.max(xMin, xMax);
    const loY = Math.min(yBot, yTop);
    const hiY = Math.max(yBot, yTop);
    const loS = Math.min(sMin, sMax);
    const hiS = Math.max(sMin, sMax);
    const bendMid = cam.curveLookup((loS + hiS) * 0.5 - cam.camS);

    if (cam.camX < loX + bendMid) {
      this.drawClippedQuad4(
        ctx,
        cam,
        cam.projectRaw(loX, loY, loS),
        cam.projectRaw(loX, loY, hiS),
        cam.projectRaw(loX, hiY, hiS),
        cam.projectRaw(loX, hiY, loS),
        colSide,
        strokeCol,
        strokeWidth
      );
    } else if (cam.camX > hiX + bendMid) {
      this.drawClippedQuad4(
        ctx,
        cam,
        cam.projectRaw(hiX, loY, loS),
        cam.projectRaw(hiX, loY, hiS),
        cam.projectRaw(hiX, hiY, hiS),
        cam.projectRaw(hiX, hiY, loS),
        colSide,
        strokeCol,
        strokeWidth
      );
    }

    if (cam.camY > hiY) {
      this.drawClippedQuad4(
        ctx,
        cam,
        cam.projectRaw(loX, hiY, hiS),
        cam.projectRaw(hiX, hiY, hiS),
        cam.projectRaw(hiX, hiY, loS),
        cam.projectRaw(loX, hiY, loS),
        colTopBot,
        strokeCol,
        strokeWidth
      );
    } else if (cam.camY < loY) {
      this.drawClippedQuad4(
        ctx,
        cam,
        cam.projectRaw(loX, loY, hiS),
        cam.projectRaw(hiX, loY, hiS),
        cam.projectRaw(hiX, loY, loS),
        cam.projectRaw(loX, loY, loS),
        colTopBot,
        strokeCol,
        strokeWidth
      );
    }

    if (cam.camS < loS) {
      this.drawClippedQuad4(
        ctx,
        cam,
        cam.projectRaw(loX, loY, loS),
        cam.projectRaw(hiX, loY, loS),
        cam.projectRaw(hiX, hiY, loS),
        cam.projectRaw(loX, hiY, loS),
        colFrontBack,
        strokeCol,
        strokeWidth
      );
    } else if (cam.camS > hiS) {
      this.drawClippedQuad4(
        ctx,
        cam,
        cam.projectRaw(loX, loY, hiS),
        cam.projectRaw(hiX, loY, hiS),
        cam.projectRaw(hiX, hiY, hiS),
        cam.projectRaw(loX, hiY, hiS),
        colFrontBack,
        strokeCol,
        strokeWidth
      );
    }
  }

  private getTimeOfDayLighting(hourDecimal: number): {
    daylight: number;
    twilight: number;
    nightAmount: number;
    dayFactor: number;
    isDawn: boolean;
    goldenHour: number;
  } {
    const h = ((hourDecimal % 24) + 24) % 24;
    let daylight = 1;
    let twilight = 0;
    let goldenHour = 0;
    let isDawn = false;

    if (h < 5.0 || h >= 21.0) {
      daylight = 0;
    } else if (h < 7.6) {
      // Aube progressive (05:00 -> 07:36) : crépuscule nautique/civil puis heure dorée matinale
      const t = (h - 5.0) / 2.6;
      daylight = Math.pow(Math.min(1, t * 1.05), 1.15);
      twilight = Math.sin(Math.min(1, t / 0.85) * Math.PI) * 0.95;
      goldenHour = Math.sin(Math.max(0, (t - 0.32) / 0.68) * Math.PI);
      isDawn = true;
    } else if (h < 17.25) {
      daylight = 1;
    } else {
      // Heure dorée puis crépuscule progressif (17:15 -> 21:00)
      const t = (h - 17.25) / 3.75;
      daylight = Math.max(0, 1 - Math.pow(t, 0.92));
      twilight = Math.sin(Math.min(1, t / 0.92) * Math.PI);
      goldenHour = Math.sin(Math.min(1, t / 0.55) * Math.PI);
    }

    const nightAmount = 1 - daylight;
    const dayFactor = 0.24 + daylight * 0.76;
    return { daylight, twilight, nightAmount, dayFactor, isDawn, goldenHour };
  }

  private shadeHex(hex: string, factor: number, warmTint = 0): string {
    const fQ = Math.round(factor * 50);
    const wQ = Math.round(warmTint * 10);
    const key = `${hex}|${fQ}|${wQ}`;
    const cached = this.shadeCache.get(key);
    if (cached) return cached;

    let rgb = this.hexRgbCache.get(hex);
    if (!rgb) {
      const clean = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex;
      rgb = [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16),
      ];
      this.hexRgbCache.set(hex, rgb);
    }
    const f = fQ / 50;
    const w = wQ / 10;
    const r = Math.min(255, Math.max(0, Math.round(rgb[0] * f + w * 24)));
    const g = Math.min(255, Math.max(0, Math.round(rgb[1] * f + w * 8)));
    const b = Math.min(255, Math.max(0, Math.round(rgb[2] * f - w * 6)));
    const out = `rgb(${r}, ${g}, ${b})`;
    if (this.shadeCache.size > 1500) {
      this.shadeCache.clear();
    }
    this.shadeCache.set(key, out);
    return out;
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

  private renderSceneView(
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
      if (ix.kind === 'SPACING_SWITCH') continue;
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

    // 5b. Faisceau des phares avant de la rame à l'aube, au crépuscule ou de nuit
    if (tram.headlights && tram.powered && tod.daylight < 0.85) {
      const fwdDir = tram.activeCab === 'A' ? 1 : -1;
      const beamStrength = (1 - tod.daylight) * 0.44;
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

    // Immeubles & arbres avenue tous les 24m (cull derrière caméra en conduite pour MediaTek)
    const sceneryMaxDist = Math.min(isMirrorView ? 185 : 260, maxDrawDist);
    const sceneryMinRz = (isDriving && Math.abs(engine.cabLookYaw) < 0.7) || isMirrorView ? -18 : -32;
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

    const cullMinS = cam.camS - maxDrawDist - 95;
    const cullMaxS = cam.camS + maxDrawDist + 95;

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
        tram.activeCab === 'B' && tram.departureAuthorized && tram.doorState === 'CLOSED';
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

      // Chaque élément des quais est trié individuellement en 3D
      if (!isT14Line) {
        this.pushPlatformToItems(
          items,
          maxDrawDist,
          ctx,
          cam,
          st,
          st.s - 56,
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
          stSiel
        );
      }
      const rightDestLabel = isT14Line && tram.activeCab === 'B' ? reverseDest : forwardDest;
      this.pushPlatformToItems(
        items,
        maxDrawDist,
        ctx,
        cam,
        st,
        st.s - 56,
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
        stSiel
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
        this.drawTiroirShuntSignal(ctx, cam, physicalEndS + 90, termB1SignalOpen, 1.55, 1, 'T1')
      );
      pushIfVisible(physicalEndS + 90, -5.15, () =>
        this.drawTiroirShuntSignal(ctx, cam, physicalEndS + 90, termB2SignalOpen, -5.15, 1, 'T2')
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
        this.drawTiroirShuntSignal(ctx, cam, originS - 144, originB1SignalOpen, -5.15, -1, 'T1')
      );
      pushIfVisible(originS - 144, 1.55, () =>
        this.drawTiroirShuntSignal(ctx, cam, originS - 144, originB2SignalOpen, 1.55, -1, 'T2')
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
      this.pushAheadTramToItems(items, ctx, cam, ahead, engine, timeMs, tod.daylight, maxDrawDist);
    }

    items.sort((a, b) => b.dist - a.dist);
    for (const item of items) {
      item.draw();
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

    // 8. Précipitations
    if (weather.rainIntensity > 0.08) {
      this.drawPrecipitation(
        ctx,
        width,
        height,
        weather.rainIntensity,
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
      const lookParallaxX = -engine.cabLookYaw * width * 0.24;
      const lookParallaxY = engine.cabLookPitch * height * 0.34;
      const swayX = engine.cabMotion.cabSwayX + lookParallaxX;
      const swayY = engine.cabMotion.cabSwayY + lookParallaxY;
      this.drawWindshieldAndWipers(
        ctx,
        width,
        height,
        weather.rainIntensity,
        tram.powered ? tram.wiperLevel : 0,
        tram.wiperAngle,
        swayX,
        swayY,
        timeMs,
        tram.speedKmh
      );
      const playerActiveCabDamaged =
        tram.damaged &&
        (tram.damagedWorldEnd === 'BOTH' ||
          !tram.damagedWorldEnd ||
          (tram.activeCab === 'A'
            ? tram.damagedWorldEnd === 'POS_S'
            : tram.damagedWorldEnd === 'NEG_S'));
      this.drawCabFrame(
        ctx,
        width,
        height,
        tram.powered,
        tram.activeCab,
        swayX,
        swayY,
        tod.daylight,
        playerActiveCabDamaged,
        engine.cabMotion.rollRad
      );
    } else if (!isMirrorView && !tram.powered && engine.walk.insideTram) {
      // Légère ambiance sombre à bord si rame hors tension
      ctx.fillStyle = 'rgba(4, 9, 16, 0.22)';
      ctx.fillRect(0, 0, width, height);
    }
  }

  private drawGroundRainSplashes(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    rainIntensity: number,
    timeMs: number,
    dayFactor: number
  ) {
    const count = Math.round(rainIntensity * 26);
    const tSec = timeMs * 0.001;
    const baseAlpha = (rainIntensity * (0.24 + dayFactor * 0.18)).toFixed(2);
    ctx.save();
    ctx.strokeStyle = `rgba(226, 232, 240, ${baseAlpha})`;
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const life = (tSec * 2.8 + i * 0.37) % 1;
      const bucket = Math.floor(tSec * 2.8 + i * 0.37);
      const dz = 2.5 + (((i * 73 + bucket * 41) % 320) / 10);
      const wx = -12 + (((i * 59 + bucket * 97) % 240) / 10);
      const ws = cam.camS + dz;
      const p = cam.project(wx, 0.04, ws);
      if (!p) continue;
      const rx = Math.max(0.9, p.scale * (0.04 + life * 0.12));
      const ry = Math.max(0.4, rx * 0.32);
      ctx.moveTo(p.x + rx, p.y);
      ctx.ellipse(p.x, p.y, rx, ry, 0, 0, Math.PI * 2);
    }
    ctx.stroke();
    ctx.restore();
  }

  private projectSkyPoint(
    cam: Camera3D,
    azWorld: number,
    elWorld: number
  ): { x: number; y: number; scale: number; rz: number } | null {
    const dAz = azWorld - cam.yaw;
    const cosEl = Math.cos(elWorld);
    const sinEl = Math.sin(elWorld);
    const rz0 = Math.cos(dAz) * cosEl;
    const rx = Math.sin(dAz) * cosEl;
    const ry = sinEl * cam.cosPitch - rz0 * cam.sinPitch;
    const rz = rz0 * cam.cosPitch + sinEl * cam.sinPitch;
    if (rz <= 0.06) return null;
    const scale = cam.focal / rz;
    return {
      x: cam.centerX + rx * scale,
      y: cam.centerY - ry * scale,
      scale,
      rz,
    };
  }

  private drawSky(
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
    const skyTopY = -260;
    const hSky = Math.min(height + 260, Math.max(skyTopY + 4, cam.horizonY + 4));
    const gradTop = Math.min(skyTopY, cam.horizonY - cam.focal * 0.92);
    const overcast = Math.max(
      rainIntensity * 0.88,
      fogIntensity * 0.72,
      activeWeather === 'STORM' ? 0.95 : activeWeather === 'LIGHT_RAIN' ? 0.68 : 0
    );
    const skyKey = `${Math.round(gradTop)}|${Math.round(hSky)}|${activeWeather}|${tod.nightAmount > 0.72 ? 'N' : tod.twilight > 0.22 ? (tod.isDawn ? 'D' : 'E') : 'DAY'}|${Math.round(overcast * 10)}|${Math.round(fogIntensity * 5)}|${Math.round(frostIntensity * 5)}`;
    let grad = this.skyGradCache;
    if (!grad || this.skyGradCacheKey !== skyKey) {
      grad = ctx.createLinearGradient(0, gradTop, 0, Math.max(gradTop + 40, cam.horizonY + 4));
      if (tod.nightAmount > 0.72) {
        grad.addColorStop(0, '#020617');
        grad.addColorStop(0.58, activeWeather === 'FOG' ? '#1E293B' : '#081124');
        grad.addColorStop(1, activeWeather === 'STORM' ? '#0F172A' : '#1E253D');
      } else if (tod.twilight > 0.22) {
        if (tod.isDawn) {
          grad.addColorStop(0, overcast > 0.5 ? '#263147' : '#182B54');
          grad.addColorStop(0.45, overcast > 0.5 ? '#554E68' : '#7D5A82');
          grad.addColorStop(0.78, overcast > 0.5 ? '#7E656B' : '#E2856E');
          grad.addColorStop(1, overcast > 0.5 ? '#64748B' : '#FCD38D');
        } else {
          grad.addColorStop(0, overcast > 0.5 ? '#1B2236' : '#161B4D');
          grad.addColorStop(0.45, overcast > 0.5 ? '#4C3B58' : '#8A245C');
          grad.addColorStop(0.78, overcast > 0.5 ? '#6E4B49' : '#DF5E34');
          grad.addColorStop(1, overcast > 0.5 ? '#475569' : '#FDBA74');
        }
      } else if (activeWeather === 'STORM' || rainIntensity > 0.72) {
        grad.addColorStop(0, '#0C1423');
        grad.addColorStop(0.55, '#1F2C3D');
        grad.addColorStop(1, '#3B4A5E');
      } else if (activeWeather === 'LIGHT_RAIN' || rainIntensity > 0.28) {
        grad.addColorStop(0, '#2C3D53');
        grad.addColorStop(0.55, '#4A5E76');
        grad.addColorStop(1, '#71859D');
      } else if (activeWeather === 'FOG' || fogIntensity > 0.5) {
        grad.addColorStop(0, '#64748B');
        grad.addColorStop(0.6, '#94A3B8');
        grad.addColorStop(1, '#CBD5E1');
      } else if (activeWeather === 'ICE' || frostIntensity > 0.5) {
        grad.addColorStop(0, '#3C516A');
        grad.addColorStop(0.55, '#829CB5');
        grad.addColorStop(1, '#D7E3EE');
      } else {
        grad.addColorStop(0, '#0E3F96');
        grad.addColorStop(0.52, '#2B78D4');
        grad.addColorStop(0.86, '#87C4F8');
        grad.addColorStop(1, '#C9E7FE');
      }
      this.skyGradCache = grad;
      this.skyGradCacheKey = skyKey;
    }
    ctx.fillStyle = grad;
    ctx.fillRect(-260, skyTopY, width + 520, hSky - skyTopY);

    ctx.save();
    ctx.beginPath();
    ctx.rect(-260, skyTopY, width + 520, hSky - skyTopY);
    ctx.clip();

    // 1a. Étoiles scintillantes & Lune ancrées dans le ciel monde (azimut & élévation fixes)
    const skyClarity = Math.max(0.08, 1 - overcast * 0.92);
    if (tod.nightAmount > 0.35) {
      const starAlphaBase = Math.min(1, (tod.nightAmount - 0.3) * 1.45) * skyClarity;
      if (!isMirrorView && starAlphaBase > 0.04) {
        for (let i = 0; i < 160; i++) {
          const az = ((i * 2.399963) % (Math.PI * 2));
          const el = 0.045 + (((i * 37 + 13) % 100) / 100) * 0.92;
          const sp = this.projectSkyPoint(cam, az, el);
          if (!sp || sp.x < -20 || sp.x > width + 20 || sp.y < -120 || sp.y > hSky) continue;
          const horizonFade = Math.min(1, el / 0.22);
          const twinkle = 0.58 + 0.42 * Math.sin(timeMs * (0.0018 + (i % 5) * 0.0007) + i * 2.1);
          const alpha = starAlphaBase * horizonFade * twinkle;
          if (alpha <= 0.03) continue;
          const tint = i % 7 === 0 ? '191, 219, 254' : i % 11 === 0 ? '254, 240, 138' : '241, 245, 249';
          const sz = i % 9 === 0 ? 2.1 : i % 3 === 0 ? 1.5 : 1.1;
          ctx.fillStyle = `rgba(${tint}, ${alpha.toFixed(3)})`;
          ctx.fillRect(sp.x, sp.y, sz, sz);
        }
      }

      // Lune réaliste ancrée dans l'espace monde
      const nightHours = hourDecimal >= 18 ? hourDecimal - 18 : hourDecimal + 6;
      const moonProgress = Math.max(0.08, Math.min(0.92, nightHours / 13));
      const moonAz = -1.25 + moonProgress * 2.5;
      const moonEl = 0.09 + Math.sin(moonProgress * Math.PI) * 0.44;
      const moonP = this.projectSkyPoint(cam, moonAz, moonEl);
      const moonVis = Math.min(1, (tod.nightAmount - 0.35) * 1.55) * Math.max(0.15, skyClarity);

      if (moonP && moonVis > 0.06) {
        const moonR = Math.max(8, moonP.scale * 0.024);
        ctx.save();
        ctx.translate(moonP.x, moonP.y);
        const mKey = `${Math.round(moonR)}_${Math.round(moonVis * 20)}`;
        if (!this.moonHaloCache || this.moonHaloCacheKey !== mKey) {
          const moonHalo = ctx.createRadialGradient(0, 0, moonR * 0.6, 0, 0, moonR * 5.2);
          moonHalo.addColorStop(0, `rgba(226, 232, 240, ${(0.34 * moonVis).toFixed(3)})`);
          moonHalo.addColorStop(0.4, `rgba(148, 163, 184, ${(0.12 * moonVis).toFixed(3)})`);
          moonHalo.addColorStop(1, 'rgba(148, 163, 184, 0)');
          this.moonHaloCache = moonHalo;
          this.moonHaloCacheKey = mKey;
        }
        ctx.fillStyle = this.moonHaloCache;
        ctx.beginPath();
        ctx.arc(0, 0, moonR * 5.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(0, 0, moonR, 0, Math.PI * 2);
        ctx.clip();

        ctx.fillStyle = `rgba(241, 245, 249, ${(0.95 * moonVis).toFixed(3)})`;
        ctx.fillRect(-moonR, -moonR, moonR * 2, moonR * 2);

        ctx.fillStyle = `rgba(148, 163, 184, ${(0.34 * moonVis).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(-moonR * 0.25, -moonR * 0.18, moonR * 0.34, 0, Math.PI * 2);
        ctx.arc(moonR * 0.18, moonR * 0.12, moonR * 0.28, 0, Math.PI * 2);
        ctx.arc(-moonR * 0.05, moonR * 0.36, moonR * 0.22, 0, Math.PI * 2);
        ctx.fill();

        if (!this.moonShadowCache || this.moonShadowCacheKey !== mKey) {
          const moonShadow = ctx.createRadialGradient(
            -moonR * 0.35,
            -moonR * 0.25,
            moonR * 0.2,
            moonR * 0.15,
            moonR * 0.1,
            moonR * 1.25
          );
          moonShadow.addColorStop(0, 'rgba(255, 255, 255, 0)');
          moonShadow.addColorStop(1, `rgba(15, 23, 42, ${(0.48 * moonVis).toFixed(3)})`);
          this.moonShadowCache = moonShadow;
          this.moonShadowCacheKey = mKey;
        }
        ctx.fillStyle = this.moonShadowCache;
        ctx.fillRect(-moonR, -moonR, moonR * 2, moonR * 2);
        ctx.restore();
      }
    }

    // 1b. Soleil ancré dans l'espace monde (azimut & élévation selon l'heure)
    const sunProgress = Math.max(0, Math.min(1, (hourDecimal - 5.35) / 14.8));
    const sunAz = -1.35 + sunProgress * 2.7;
    const sunEl = 0.03 + Math.sin(sunProgress * Math.PI) * 0.56;
    const sunElevation = Math.sin(sunProgress * Math.PI);
    const sunP = this.projectSkyPoint(cam, sunAz, sunEl);
    const sunVisible = tod.daylight > 0.04 || tod.twilight > 0.2;

    if (sunP && sunVisible && hourDecimal >= 5.2 && hourDecimal <= 20.5) {
      const sunStrength = Math.max(0.12, 1 - overcast * 0.85) * Math.min(1, tod.daylight + tod.twilight * 0.55);
      const lowSun = 1 - sunElevation;
      const coreR = Math.max(8, sunP.scale * (0.02 + lowSun * 0.009));
      const outerR = Math.max(coreR * 8, sunP.scale * (0.28 + lowSun * 0.14));
      const isWarmSun = lowSun > 0.48 || tod.twilight > 0.25 ? 1 : 0;
      const sKey = `${Math.round(outerR)}_${isWarmSun}_${Math.round(sunStrength * 20)}`;
      if (!this.sunGradCache || this.sunGradCacheKey !== sKey) {
        const sunGrad = ctx.createRadialGradient(0, 0, coreR * 0.3, 0, 0, outerR);
        if (isWarmSun) {
          sunGrad.addColorStop(0, `rgba(255, 247, 214, ${(0.9 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(0.14, `rgba(253, 186, 116, ${(0.58 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(0.45, `rgba(251, 146, 60, ${(0.22 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
        } else {
          sunGrad.addColorStop(0, `rgba(255, 253, 240, ${(0.88 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(0.16, `rgba(254, 240, 138, ${(0.42 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(0.48, `rgba(254, 249, 195, ${(0.14 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        }
        this.sunGradCache = sunGrad;
        this.sunGradCacheKey = sKey;
      }
      ctx.save();
      ctx.translate(sunP.x, sunP.y);
      ctx.fillStyle = this.sunGradCache;
      ctx.beginPath();
      ctx.arc(0, 0, outerR, 0, Math.PI * 2);
      ctx.fill();

      if (overcast < 0.78) {
        const discAlpha = Math.max(0.1, (1 - overcast * 1.1) * Math.min(1, tod.daylight + tod.twilight * 0.45));
        ctx.fillStyle =
          lowSun > 0.55
            ? `rgba(253, 186, 116, ${(discAlpha * 0.28).toFixed(3)})`
            : `rgba(254, 240, 138, ${(discAlpha * 0.26).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, coreR * 1.85, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle =
          lowSun > 0.55
            ? `rgba(255, 237, 179, ${discAlpha.toFixed(3)})`
            : `rgba(255, 253, 242, ${discAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, coreR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 1c. Nuages volumétriques multicouches en azimut/élévation monde
    this.drawVolumetricClouds(
      ctx,
      cam,
      width,
      activeWeather,
      timeMs,
      tod,
      rainIntensity,
      fogIntensity,
      frostIntensity,
      stormFlashIntensity,
      sunAz,
      sunEl,
      isMirrorView
    );

    // Avion en approche / décollage d'Orly ancré en coordonnées monde
    if (orlyPlaneProgress >= 0 && orlyPlaneProgress <= 1) {
      const planeAz = -0.9 + orlyPlaneProgress * 1.8;
      const planeEl = 0.14 + Math.sin(orlyPlaneProgress * Math.PI * 0.8) * 0.18;
      const pp = this.projectSkyPoint(cam, planeAz, planeEl);
      if (pp) {
        const ps = pp.scale * 0.016;
        ctx.save();
        ctx.translate(pp.x, pp.y);
        ctx.rotate(-0.08);
        if (activeWeather === 'DRY' && tod.daylight > 0.35) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
          ctx.lineWidth = Math.max(1, ps * 0.16);
          ctx.beginPath();
          ctx.moveTo(-ps * 4.2, ps * 0.18);
          ctx.lineTo(-ps * 0.9, 0);
          ctx.stroke();
        }
        ctx.fillStyle = tod.nightAmount > 0.6 ? '#CBD5E1' : '#334155';
        ctx.beginPath();
        ctx.moveTo(-ps, 0);
        ctx.lineTo(ps, -ps * 0.09);
        ctx.lineTo(ps * 1.25, ps * 0.05);
        ctx.lineTo(-ps, ps * 0.18);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-ps * 0.09, 0);
        ctx.lineTo(-ps * 0.64, -ps * 0.64);
        ctx.lineTo(-ps * 0.36, -ps * 0.64);
        ctx.lineTo(ps * 0.27, 0);
        ctx.closePath();
        ctx.fill();
        if (Math.floor(timeMs / 420) % 2 === 0) {
          ctx.fillStyle = '#EF4444';
          ctx.beginPath();
          ctx.arc(0, ps * 0.05, Math.max(1.2, ps * 0.19), 0, Math.PI * 2);
          ctx.fill();
        }
        if (tod.nightAmount > 0.45) {
          ctx.fillStyle = '#FEF9C3';
          ctx.beginPath();
          ctx.arc(ps * 1.15, ps * 0.05, Math.max(1.1, ps * 0.18), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Silhouette urbaine parisienne lointaine ancrée sur 360° en azimut monde (T9 uniquement)
    if (!isMirrorView) {
      const horizonHazeCol =
        tod.nightAmount > 0.7
          ? 'rgba(15, 23, 42, 0.34)'
          : tod.twilight > 0.25
            ? 'rgba(251, 146, 60, 0.22)'
            : activeWeather === 'FOG'
              ? 'rgba(203, 213, 225, 0.55)'
              : 'rgba(191, 219, 254, 0.26)';
      ctx.fillStyle = horizonHazeCol;
      ctx.fillRect(-260, cam.horizonY - 22, width + 520, 26);

      if (!isT14Line) {
        const skySilCol =
          tod.nightAmount > 0.65
            ? 'rgba(15, 23, 42, 0.52)'
            : tod.twilight > 0.25
              ? 'rgba(67, 56, 78, 0.32)'
              : 'rgba(71, 85, 105, 0.24)';
        const sectorCount = 72;
        const sectorStep = (Math.PI * 2) / sectorCount;
        const fogScale = 1 - fogIntensity * 0.45;
        ctx.fillStyle = skySilCol;
        ctx.beginPath();
        for (let i = 0; i < sectorCount; i++) {
          const az0 = i * sectorStep;
          const az1 = az0 + sectorStep * 0.84;
          const p0 = this.projectSkyPoint(cam, az0, 0);
          const p1 = this.projectSkyPoint(cam, az1, 0);
          if (!p0 || !p1) continue;
          const minX = Math.min(p0.x, p1.x);
          const maxX = Math.max(p0.x, p1.x);
          if (maxX < -60 || minX > width + 60 || maxX - minX > width * 0.8) continue;
          const hEl = (i % 7 === 0 ? 0.056 : i % 5 === 0 ? 0.041 : i % 3 === 0 ? 0.025 : 0.017) * fogScale;
          const pTop0 = this.projectSkyPoint(cam, az0, hEl);
          const pTop1 = this.projectSkyPoint(cam, az1, hEl);
          if (!pTop0 || !pTop1) continue;
          ctx.moveTo(p0.x, p0.y + 3);
          ctx.lineTo(pTop0.x, pTop0.y);
          ctx.lineTo(pTop1.x, pTop1.y);
          ctx.lineTo(p1.x, p1.y + 3);
          ctx.closePath();
        }
        ctx.fill();

        if (tod.nightAmount > 0.5) {
          ctx.fillStyle = Math.floor(timeMs / 750) % 2 === 0 ? '#EF4444' : '#7F1D1D';
          ctx.beginPath();
          for (let i = 0; i < sectorCount; i += 7) {
            const azMid = (i + 0.42) * sectorStep;
            const pBeacon = this.projectSkyPoint(cam, azMid, 0.058 * fogScale);
            if (!pBeacon || pBeacon.x < -30 || pBeacon.x > width + 30) continue;
            ctx.rect(pBeacon.x - 1, pBeacon.y - 2, 2, 2);
          }
          ctx.fill();
        }
      }
    }

    // Éclair d'orage et lueur céleste ancré en monde
    if (stormFlashIntensity > 0.02) {
      ctx.fillStyle = `rgba(224, 242, 254, ${(stormFlashIntensity * 0.46).toFixed(3)})`;
      ctx.fillRect(-260, skyTopY, width + 520, hSky - skyTopY);
      if (stormFlashIntensity > 0.42) {
        const boltAz = -0.65 + (((Math.floor(timeMs / 900) * 37) % 100) / 100) * 1.3;
        const bpTop = this.projectSkyPoint(cam, boltAz, 0.48);
        const bpBot = this.projectSkyPoint(cam, boltAz, 0.05);
        if (bpTop && bpBot) {
          ctx.strokeStyle = `rgba(240, 249, 255, ${Math.min(1, stormFlashIntensity).toFixed(2)})`;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(bpTop.x, bpTop.y);
          ctx.lineTo((bpTop.x + bpBot.x) * 0.5 - 16, bpTop.y + (bpBot.y - bpTop.y) * 0.34);
          ctx.lineTo((bpTop.x + bpBot.x) * 0.5 + 10, bpTop.y + (bpBot.y - bpTop.y) * 0.62);
          ctx.lineTo(bpBot.x - 12, bpBot.y);
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  }

  private drawVolumetricClouds(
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
    const cloudiness = Math.min(
      1,
      Math.max(
        activeWeather === 'DRY' ? 0.34 : 0.65,
        rainIntensity * 0.95,
        fogIntensity * 0.72,
        frostIntensity * 0.7
      )
    );
    const cloudCount = Math.max(8, Math.round((16 + cloudiness * 16) * (isMirrorView ? 0.55 : 1)));
    const windAngularSpeed = activeWeather === 'STORM' ? 0.000018 : 0.000006;

    for (let i = 0; i < cloudCount; i++) {
      const layer = i % 2;
      const az = (i * ((Math.PI * 2) / cloudCount) + timeMs * windAngularSpeed * (layer === 0 ? 0.65 : 1.15)) % (Math.PI * 2);
      const el = 0.065 + ((i * 37) % 58) * 0.0062;
      const cp = this.projectSkyPoint(cam, az, el);
      if (!cp || cp.x < -width * 0.35 || cp.x > width * 1.35) continue;

      const scaleW = cp.scale * (layer === 0 ? 0.12 : 0.17) * (0.85 + cloudiness * 0.45);
      const scaleH = cp.scale * (layer === 0 ? 0.028 : 0.042) * (0.8 + cloudiness * 0.42);

      const dSunAz = Math.atan2(Math.sin(az - sunAz), Math.cos(az - sunAz));
      const angDistSun = Math.hypot(dSunAz, el - sunEl);
      const nearSun = Math.max(0, 1 - angDistSun / 0.85);
      let topCol: string;
      let bellyCol: string;
      const alpha = (layer === 0 ? 0.42 : 0.66) * (0.55 + cloudiness * 0.45);

      if (tod.nightAmount > 0.68) {
        topCol = stormFlashIntensity > 0.15 ? `rgba(148, 163, 184, ${alpha})` : `rgba(30, 41, 59, ${alpha})`;
        bellyCol = `rgba(15, 23, 42, ${Math.min(0.85, alpha + 0.14)})`;
      } else if (activeWeather === 'STORM' || rainIntensity > 0.65) {
        const flashBoost = Math.round(stormFlashIntensity * 110);
        topCol = `rgba(${78 + flashBoost}, ${90 + flashBoost}, ${108 + flashBoost}, ${Math.min(0.92, alpha + 0.15)})`;
        bellyCol = `rgba(${34 + Math.round(flashBoost * 0.5)}, ${42 + Math.round(flashBoost * 0.5)}, ${55 + Math.round(flashBoost * 0.5)}, ${Math.min(0.94, alpha + 0.2)})`;
      } else if (tod.twilight > 0.25) {
        const rTop = Math.round(245 - rainIntensity * 95);
        const gTop = Math.round((tod.isDawn ? 195 : 158) - rainIntensity * 70 + nearSun * 25);
        const bTop = Math.round((tod.isDawn ? 175 : 148) - rainIntensity * 40);
        topCol = `rgba(${rTop}, ${gTop}, ${bTop}, ${alpha})`;
        bellyCol = `rgba(${Math.round(98 - rainIntensity * 30)}, ${Math.round(74 - rainIntensity * 20)}, 104, ${alpha})`;
      } else if (rainIntensity > 0.22 || fogIntensity > 0.45) {
        topCol = `rgba(195, 206, 218, ${alpha})`;
        bellyCol = `rgba(116, 130, 148, ${Math.min(0.88, alpha + 0.1)})`;
      } else {
        const rimGold = Math.round(nearSun * 14);
        topCol = `rgba(${255}, ${252 + Math.min(3, rimGold)}, ${245 - rimGold}, ${alpha})`;
        bellyCol = `rgba(196, 210, 226, ${alpha * 0.92})`;
      }

      ctx.fillStyle = bellyCol;
      ctx.beginPath();
      ctx.ellipse(cp.x, cp.y + scaleH * 0.24, scaleW * 0.76, scaleH * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = topCol;
      ctx.beginPath();
      for (let p = 0; p < CLOUD_PUFFS.length; p++) {
        const puff = CLOUD_PUFFS[p];
        const px = cp.x + puff[0] * scaleW;
        const py = cp.y + puff[1] * scaleH;
        const rx = scaleW * puff[2];
        const ry = scaleH * puff[3];
        ctx.moveTo(px + rx, py);
        ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }

  private drawScenerySlice(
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
    const hash = Math.abs(Math.sin(sPos * 0.173) * 10000) % 1;
    const sides: readonly (-1 | 1)[] = onlySide !== undefined ? [onlySide] : [-1, 1];
    const dayFactor = 0.24 + daylight * 0.76;
    const lampsOn = daylight < 0.72;

    for (const side of sides) {
      // Lampadaire urbain moderne T9 tous les 24m (masqué près des quais et des signaux pour dégager la vue)
      const poleBase = !suppressStreetFurniture ? cam.project(side * 14.8, 0.14, sPos) : null;
      const poleTop = !suppressStreetFurniture ? cam.project(side * 14.8, 5.9, sPos) : null;
      const lampTip = !suppressStreetFurniture ? cam.project(side * 13.2, 6.05, sPos) : null;
      if (poleBase && poleTop && lampTip) {
        const poleScale = (poleBase.scale + poleTop.scale) * 0.5;
        const tipScale = lampTip.scale;
        ctx.strokeStyle = this.shadeHex('#334155', dayFactor);
        ctx.lineWidth = Math.max(0.8, poleScale * 0.1);
        ctx.beginPath();
        ctx.moveTo(poleBase.x, poleBase.y);
        ctx.lineTo(poleTop.x, poleTop.y);
        ctx.lineTo(lampTip.x, lampTip.y);
        ctx.stroke();

        const bulbR = Math.max(0.8, tipScale * 0.14);
        if (lampsOn && lampTip.rz < 150) {
          const haloR = Math.max(2.2, tipScale * 1.25);
          ctx.fillStyle = `rgba(254, 240, 138, ${((1 - daylight) * 0.2).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(lampTip.x, lampTip.y, haloR, 0, Math.PI * 2);
          ctx.fill();

          // Nappe lumineuse chaude fixe au sol en espace monde
          if (!isMirrorView && lampTip.rz < 105) {
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(side * 12.6 - 2.1, 0.022, sPos + 2.1),
                cam.projectRaw(side * 12.6 + 2.1, 0.022, sPos + 2.1),
                cam.projectRaw(side * 12.6 + 2.1, 0.022, sPos - 2.1),
                cam.projectRaw(side * 12.6 - 2.1, 0.022, sPos - 2.1),
              ],
              `rgba(254, 240, 138, ${((1 - daylight) * 0.09).toFixed(3)})`
            );
          }

          // Reflet sur chaussée mouillée la nuit sous la pluie (quad 3D fixe au sol)
          if (!isMirrorView && rainIntensity > 0.28 && lampTip.rz < 90) {
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(side * 12.2 - 0.18, 0.024, sPos + 0.9),
                cam.projectRaw(side * 12.2 + 0.18, 0.024, sPos + 0.9),
                cam.projectRaw(side * 12.2 + 0.18, 0.024, sPos - 0.9),
                cam.projectRaw(side * 12.2 - 0.18, 0.024, sPos - 0.9),
              ],
              `rgba(253, 224, 71, ${(rainIntensity * 0.18 * (1 - daylight)).toFixed(3)})`
            );
          }
        }

        ctx.fillStyle = lampsOn ? '#FEF08A' : '#94A3B8';
        ctx.beginPath();
        ctx.arc(lampTip.x, lampTip.y, bulbR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Arbres volumétriques multi-houppes + bacs granit le long de l'avenue
      if (theme === 'GREEN_AVENUE' || hash > 0.24) {
        const treeX = side * 16.55;
        const base = cam.project(treeX, 0.14, sPos);
        const top = cam.project(treeX, 6.4 + hash * 2.8, sPos);
        if (base && top) {
          const treeScale = (base.scale + top.scale) * 0.5;
          const crownW = treeScale * (hash > 0.72 ? 1.95 : 2.55);
          const crownH = Math.max(1.5, Math.abs(base.y - top.y) * 0.68);
          if (crownW >= 1.5) {
            if (base.rz < 65 && !isMirrorView) {
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(treeX - 1.75, 0.146, sPos + 1.75),
                  cam.projectRaw(treeX + 1.95, 0.146, sPos + 1.75),
                  cam.projectRaw(treeX + 1.95, 0.146, sPos - 1.75),
                  cam.projectRaw(treeX - 1.75, 0.146, sPos - 1.75),
                ],
                'rgba(2, 6, 23, 0.22)'
              );

              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(treeX - 0.58, 0.148, sPos + 0.58),
                  cam.projectRaw(treeX + 0.58, 0.148, sPos + 0.58),
                  cam.projectRaw(treeX + 0.58, 0.148, sPos - 0.58),
                  cam.projectRaw(treeX - 0.58, 0.148, sPos - 0.58),
                ],
                this.shadeHex('#3B2F23', dayFactor)
              );
            }

            // Tronc + fourche ramifiée
            ctx.strokeStyle = this.shadeHex(hash > 0.68 ? '#9CA3AF' : '#3F2E21', dayFactor);
            ctx.lineWidth = Math.max(0.9, treeScale * 0.26);
            ctx.beginPath();
            ctx.moveTo(base.x, base.y);
            ctx.lineTo(top.x, top.y + crownH * 0.5);
            if (crownW >= 7 && base.rz < 75) {
              ctx.moveTo(top.x, top.y + crownH * 0.65);
              ctx.lineTo(top.x - crownW * 0.28, top.y + crownH * 0.42);
              ctx.moveTo(top.x, top.y + crownH * 0.62);
              ctx.lineTo(top.x + crownW * 0.25, top.y + crownH * 0.4);
            }
            ctx.stroke();

            // 1) Ombre inférieure du feuillage
            const deepShadeHex = hash < 0.34 ? '#113318' : hash < 0.68 ? '#1B4B24' : '#132C1A';
            ctx.fillStyle = this.shadeHex(deepShadeHex, dayFactor);
            ctx.beginPath();
            ctx.ellipse(top.x + crownW * 0.08, top.y + crownH * 0.46, crownW * 0.96, crownH * 0.46, 0, 0, Math.PI * 2);
            ctx.fill();

            // 2) Houppes principales
            const foliageBaseHex =
              hash < 0.34
                ? side < 0
                  ? '#1E5227'
                  : '#266631'
                : hash < 0.68
                  ? '#32783C'
                  : '#1E4628';
            ctx.fillStyle = this.shadeHex(foliageBaseHex, dayFactor);
            ctx.beginPath();
            ctx.ellipse(top.x, top.y + crownH * 0.33, crownW, crownH * 0.53, 0, 0, Math.PI * 2);
            ctx.fill();

            // 3) Volume supérieur ensoleillé
            if (crownW >= 5.5 && base.rz < 105) {
              ctx.fillStyle = this.shadeHex(hash < 0.68 ? '#4A9654' : '#327240', dayFactor);
              ctx.beginPath();
              ctx.ellipse(
                top.x - crownW * 0.22,
                top.y + crownH * 0.18,
                crownW * 0.58,
                crownH * 0.35,
                0,
                0,
                Math.PI * 2
              );
              ctx.fill();
            }
          }
        }
      }

      // Objets urbains 3D fixes sur trottoirs : bancs, potelets, corbeilles (hors zones stations/métro pour éviter tout chevauchement)
      if (!isMirrorView && theme !== 'AIRPORT_CORRIDOR' && !suppressStreetFurniture) {
        const objDist = Math.abs(sPos + 8.5 - cam.camS);
        if (objDist < 62) {
          const ox = side * 16.45;
          const os = sPos + 8.5;
          if (hash > 0.55) {
            // Banc de trottoir 3D orienté le long de l'avenue
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(ox - 0.24, 0.52, os + 0.72),
                cam.projectRaw(ox + 0.24, 0.52, os + 0.72),
                cam.projectRaw(ox + 0.24, 0.52, os - 0.72),
                cam.projectRaw(ox - 0.24, 0.52, os - 0.72),
              ],
              this.shadeHex('#78350F', dayFactor)
            );
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(ox, 0.14, os + 0.64),
                cam.projectRaw(ox, 0.52, os + 0.64),
                cam.projectRaw(ox, 0.52, os - 0.64),
                cam.projectRaw(ox, 0.14, os - 0.64),
              ],
              this.shadeHex('#334155', dayFactor)
            );
          } else {
            // Corbeille urbaine Vigipirate 3D
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(ox - 0.21, 0.14, os + 0.21),
                cam.projectRaw(ox + 0.21, 0.14, os + 0.21),
                cam.projectRaw(ox + 0.21, 0.88, os + 0.21),
                cam.projectRaw(ox - 0.21, 0.88, os + 0.21),
              ],
              this.shadeHex('#475569', dayFactor)
            );
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(ox - 0.21, 0.74, os - 0.21),
                cam.projectRaw(ox + 0.21, 0.74, os - 0.21),
                cam.projectRaw(ox + 0.21, 0.9, os - 0.21),
                cam.projectRaw(ox - 0.21, 0.9, os - 0.21),
              ],
              this.shadeHex('#0EA5E9', dayFactor)
            );
          }
        }
        // Potelets anti-stationnement en 3D
        const bolBase = cam.project(side * 14.58, 0.14, sPos + 4);
        if (bolBase && bolBase.rz > 2 && bolBase.rz < 48) {
          this.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(side * 14.58, 0.14, sPos + 4),
            cam.projectRaw(side * 14.58, 0.88, sPos + 4),
            this.shadeHex('#334155', dayFactor),
            Math.max(1.4, bolBase.scale * 0.11)
          );
          this.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(side * 14.58, 0.78, sPos + 4),
            cam.projectRaw(side * 14.58, 0.88, sPos + 4),
            '#E2E8F0',
            Math.max(1.4, bolBase.scale * 0.11)
          );
        }
      }

      // Haies & clôtures paysagères le long des avenues vertes ou abords aéroport/dépôt
      if (!isMirrorView && !suppressStreetFurniture) {
        if (theme === 'GREEN_AVENUE' && hash < 0.72) {
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(side * 15.2, 0.14, sPos + 14),
              cam.projectRaw(side * 15.9, 0.14, sPos + 14),
              cam.projectRaw(side * 15.9, 1.05, sPos + 2),
              cam.projectRaw(side * 15.2, 1.05, sPos + 2),
            ],
            this.shadeHex('#1E5227', dayFactor)
          );
        } else if (theme === 'AIRPORT_CORRIDOR') {
          this.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(side * 15.4, 1.65, sPos),
            cam.projectRaw(side * 15.4, 1.65, sPos + 18),
            this.shadeHex('#64748B', dayFactor),
            1.4
          );
          const fp0 = cam.project(side * 15.4, 0.14, sPos + 4);
          const fp1 = cam.project(side * 15.4, 1.85, sPos + 4);
          if (fp0 && fp1 && fp0.rz < 70) {
            ctx.strokeStyle = this.shadeHex('#475569', dayFactor);
            ctx.lineWidth = Math.max(1, fp0.scale * 0.08);
            ctx.beginPath();
            ctx.moveTo(fp0.x, fp0.y);
            ctx.lineTo(fp1.x, fp1.y);
            ctx.stroke();
          }
        }
      }

      // Bâtiments / Aérogares en vrais volumes 3D clippés (ne disparaissent plus à proximité !)
      if (suppressBuilding) continue;
      if (theme === 'AIRPORT_CORRIDOR' && side > 0 && hash > 0.52) {
        const bHeight = 9.8;
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(20, 0, sPos),
            cam.projectRaw(36, 0, sPos),
            cam.projectRaw(36, bHeight, sPos),
            cam.projectRaw(20, bHeight, sPos),
          ],
          this.shadeHex('#334155', dayFactor)
        );
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(20, bHeight * 0.57, sPos - 0.04),
            cam.projectRaw(36, bHeight * 0.57, sPos - 0.04),
            cam.projectRaw(36, bHeight * 0.75, sPos - 0.04),
            cam.projectRaw(20, bHeight * 0.75, sPos - 0.04),
          ],
          lampsOn ? '#38BDF8' : '#0EA5E9'
        );
        continue;
      }

      const isHaussmann = theme === 'PARIS_HAUSSMANN';
      const is13eDalle = theme === 'PARIS_13E_DALLE';
      const bDist = isHaussmann ? 18.2 : is13eDalle ? 18.8 : 20.5;
      const bWidth = 11 + hash * 6;
      const bHeight = isHaussmann
        ? 16.5 + hash * 4.5
        : is13eDalle
          ? 18 + hash * 13
          : theme === 'URBAN_RD5'
            ? 10.5 + hash * 8
            : 7.5 + hash * 5;
      const bLen = 14;
      const sBack = sPos + bLen;
      const xIn = side * bDist;
      const xOut = side * (bDist + bWidth);

      const palette = isHaussmann
        ? ['#D6CFC4', '#C8C0B4', '#C2C7CF']
        : is13eDalle
          ? ['#A8B0BA', '#8D96A3', '#B8B2A6']
          : theme === 'URBAN_RD5'
            ? ['#6E7B8C', '#86786F', '#566374']
            : ['#586270', '#707882', '#5C616B'];
      const baseHex = palette[Math.floor(hash * 10) % palette.length];
      const wallCol = this.shadeHex(baseHex, dayFactor);
      const sideWallCol = this.shadeHex(baseHex, dayFactor * 0.86);

      // Flanc longeant l'avenue
      const flankQuad = [
        cam.projectRaw(xIn, 0, sBack),
        cam.projectRaw(xIn, bHeight, sBack),
        cam.projectRaw(xIn, bHeight, sPos),
        cam.projectRaw(xIn, 0, sPos),
      ];
      this.drawClippedQuad(ctx, cam, flankQuad, sideWallCol);

      // Pignon avant / arrière
      const faceS = cam.camS > sPos + bLen * 0.5 ? sBack : sPos;
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(xIn, 0, faceS),
          cam.projectRaw(xOut, 0, faceS),
          cam.projectRaw(xOut, bHeight, faceS),
          cam.projectRaw(xIn, bHeight, faceS),
        ],
        wallCol
      );

      // Ombre de contact d'occlusion au pied de la façade
      const midProj = cam.projectRaw(xIn, 0, sPos);
      const winDist = midProj.rz;
      if (!isMirrorView && winDist < 75) {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn - side * 0.45, 0.142, sBack),
            cam.projectRaw(xIn, 0.142, sBack),
            cam.projectRaw(xIn, 0.142, sPos),
            cam.projectRaw(xIn - side * 0.45, 0.142, sPos),
          ],
          'rgba(2, 6, 23, 0.28)'
        );
        if (isHaussmann && winDist < 48) {
          const pats = this.getSurfacePatterns(ctx);
          if (pats.stone) {
            ctx.globalAlpha = 0.18;
            this.drawClippedQuad(ctx, cam, flankQuad, pats.stone);
            ctx.globalAlpha = 1;
          }
        }
      }

      // Architecture Paris 13e : Podium dalle Olympiades & Tour en retrait
      if (is13eDalle && winDist < 120) {
        // Corniche dalle béton au niveau R+1 (y = 3.9m)
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn - side * 0.25, 3.65, sBack),
            cam.projectRaw(xIn - side * 0.25, 4.15, sBack),
            cam.projectRaw(xIn - side * 0.25, 4.15, sPos),
            cam.projectRaw(xIn - side * 0.25, 3.65, sPos),
          ],
          this.shadeHex('#CBD5E1', dayFactor)
        );
        // Trumeaux verticaux béton style Olympiades
        if (!isMirrorView && winDist < 72) {
          for (let col = 0; col < 3; col++) {
            const rs = sPos + 2.5 + col * 4.2;
            this.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(xIn - side * 0.05, 4.2, rs),
              cam.projectRaw(xIn - side * 0.05, bHeight - 0.5, rs),
              this.shadeHex('#64748B', dayFactor),
              1.6
            );
          }
        }
      }

      // Rez-de-chaussée commerces variés (Boulangerie, Pharmacie, Café, Tabac, Supermarché / Asie 13e)
      if (theme !== 'AIRPORT_CORRIDOR') {
        const shopType = Math.abs(Math.floor(sPos / 24) + (side > 0 ? 2 : 0)) % 5;
        const shopFasciaColors = is13eDalle
          ? ['#B91C1C', '#0F766E', '#B45309', '#991B1B', '#15803D']
          : ['#92400E', '#0F766E', '#881337', '#1E3A8A', '#166534'];
        const fasciaCol = this.shadeHex(shopFasciaColors[shopType], dayFactor);
        const shopH = Math.min(3.55, bHeight * 0.24);
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn, 0, sBack),
            cam.projectRaw(xIn, shopH, sBack),
            cam.projectRaw(xIn, shopH, sPos),
            cam.projectRaw(xIn, 0, sPos),
          ],
          this.shadeHex('#1E293B', dayFactor)
        );
        // Bandeau enseigne coloré du commerce
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn - side * 0.04, shopH * 0.72, sBack - 0.5),
            cam.projectRaw(xIn - side * 0.04, shopH * 0.98, sBack - 0.5),
            cam.projectRaw(xIn - side * 0.04, shopH * 0.98, sPos + 0.5),
            cam.projectRaw(xIn - side * 0.04, shopH * 0.72, sPos + 0.5),
          ],
          fasciaCol
        );
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn, 0, faceS),
            cam.projectRaw(xOut, 0, faceS),
            cam.projectRaw(xOut, shopH, faceS),
            cam.projectRaw(xIn, shopH, faceS),
          ],
          this.shadeHex('#1E293B', dayFactor)
        );

        // Lanternes rouges & dorées du Triangle de Choisy (Paris 13e)
        if (is13eDalle && !isMirrorView && winDist > 3 && winDist < 55) {
          for (const ls of [sPos + 3.5, sPos + 9.5]) {
            const lP = cam.project(xIn - side * 0.65, shopH * 0.78, ls);
            if (lP && lP.rz > 2) {
              const lr = Math.max(2, lP.scale * 0.22);
              ctx.fillStyle = lampsOn ? '#EF4444' : '#B91C1C';
              ctx.beginPath();
              ctx.ellipse(lP.x, lP.y, lr * 0.85, lr * 1.1, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = '#FACC15';
              ctx.fillRect(lP.x - lr * 0.5, lP.y - lr * 1.15, lr, Math.max(1, lr * 0.24));
            }
          }
        }

        // Croix verte LED Pharmacie ou carotte rouge Tabac en saillie 3D fixe sur façade
        if (!isMirrorView && (shopType === 1 || shopType === 3) && winDist > 2 && winDist < 75) {
          const sx0 = xIn - side * 0.2;
          const sx1 = xIn - side * 0.9;
          const sy = shopH * 0.9;
          if (shopType === 1) {
            const colG = lampsOn ? '#22C55E' : '#16A34A';
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(sx0, sy - 0.14, sPos + 4),
                cam.projectRaw(sx1, sy - 0.14, sPos + 4),
                cam.projectRaw(sx1, sy + 0.14, sPos + 4),
                cam.projectRaw(sx0, sy + 0.14, sPos + 4),
              ],
              colG
            );
            const sxMid = (sx0 + sx1) * 0.5;
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(sxMid - 0.12, sy - 0.42, sPos + 4),
                cam.projectRaw(sxMid + 0.12, sy - 0.42, sPos + 4),
                cam.projectRaw(sxMid + 0.12, sy + 0.42, sPos + 4),
                cam.projectRaw(sxMid - 0.12, sy + 0.42, sPos + 4),
              ],
              colG
            );
          } else {
            const sxMid = (sx0 + sx1) * 0.5;
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(sxMid, sy - 0.46, sPos + 4),
                cam.projectRaw(sx1, sy, sPos + 4),
                cam.projectRaw(sxMid, sy + 0.46, sPos + 4),
                cam.projectRaw(sx0, sy, sPos + 4),
              ],
              lampsOn ? '#EF4444' : '#DC2626'
            );
          }
        }
      }

      // Toit zinc Haussmann + corniches + garde-corps fer forgé + cheminées
      if (isHaussmann) {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn, bHeight * 0.84, sBack),
            cam.projectRaw(xIn, bHeight, sBack),
            cam.projectRaw(xIn, bHeight, sPos),
            cam.projectRaw(xIn, bHeight * 0.84, sPos),
          ],
          this.shadeHex('#3E4754', dayFactor)
        );
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn, bHeight * 0.84, faceS),
            cam.projectRaw(xOut, bHeight * 0.84, faceS),
            cam.projectRaw(xOut, bHeight, faceS),
            cam.projectRaw(xIn, bHeight, faceS),
          ],
          this.shadeHex('#374151', dayFactor)
        );
        if (!isMirrorView && winDist < 85) {
          // Balcons continus haussmanniens 2e & 5e étages + corniche pierre
          for (const balRatio of [0.39, 0.72, 0.83]) {
            const by = bHeight * balRatio;
            this.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(xIn - side * 0.12, by, sPos),
              cam.projectRaw(xIn - side * 0.12, by, sBack),
              balRatio === 0.83 ? this.shadeHex('#E2D9C8', dayFactor) : this.shadeHex('#1E293B', dayFactor),
              balRatio === 0.83 ? 2.2 : 1.5
            );
          }
          // Souches de cheminée parisiennes en 3D
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(xIn + side * 1.0, bHeight, sPos + 4.5),
              cam.projectRaw(xIn + side * 1.9, bHeight, sPos + 4.5),
              cam.projectRaw(xIn + side * 1.9, bHeight + 1.4, sPos + 4.5),
              cam.projectRaw(xIn + side * 1.0, bHeight + 1.4, sPos + 4.5),
            ],
            this.shadeHex('#9A6B52', dayFactor)
          );
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(xIn + side * 1.0, bHeight, sPos + 5.2),
              cam.projectRaw(xIn + side * 1.0, bHeight + 1.4, sPos + 5.2),
              cam.projectRaw(xIn + side * 1.0, bHeight + 1.4, sPos + 3.8),
              cam.projectRaw(xIn + side * 1.0, bHeight, sPos + 3.8),
            ],
            this.shadeHex('#855842', dayFactor)
          );
        }
      } else if (is13eDalle && winDist < 95) {
        // Couronnement technique & balise aviation éventuelle sur grandes tours Olympiades
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn + side * 0.8, bHeight, sBack - 1.5),
            cam.projectRaw(xIn + side * 0.8, bHeight + 1.8, sBack - 1.5),
            cam.projectRaw(xIn + side * 0.8, bHeight + 1.8, sPos + 1.5),
            cam.projectRaw(xIn + side * 0.8, bHeight, sPos + 1.5),
          ],
          this.shadeHex('#475569', dayFactor)
        );
      }

      if (winDist > 2 && winDist < (isMirrorView ? 40 : 95)) {
        const rows = is13eDalle ? (winDist < 55 ? 5 : 3) : winDist < 52 ? 3 : 2;
        const cols = winDist < 52 ? 3 : 2;
        const unlitCol = is13eDalle ? 'rgba(30, 58, 95, 0.72)' : 'rgba(15, 23, 42, 0.68)';
        const strokeWin = (isHaussmann || is13eDalle) && winDist < 45;
        const winX = xIn - side * 0.04;
        const sPosFloor = Math.floor(sPos);

        // Fenêtres éteintes batchées en un seul chemin par façade
        let hasUnlit = false;
        ctx.beginPath();
        for (let r = 0; r < rows; r++) {
          const wy0 = bHeight * (0.27 + r * (0.52 / rows));
          const wy1 = wy0 + bHeight * (is13eDalle ? 0.068 : 0.095);
          for (let c = 0; c < cols; c++) {
            const winHash = ((sPosFloor * 13 + r * 7 + c * 5) % 11) / 11;
            if (lampsOn && winHash > 0.42) continue;
            const ws0 = sPos + 1.3 + c * (11 / cols);
            const ws1 = ws0 + 2.15;
            this.quad4Buf[0] = cam.projectRaw(winX, wy0, ws1);
            this.quad4Buf[1] = cam.projectRaw(winX, wy1, ws1);
            this.quad4Buf[2] = cam.projectRaw(winX, wy1, ws0);
            this.quad4Buf[3] = cam.projectRaw(winX, wy0, ws0);
            if (this.appendClippedQuadToPath(ctx, cam, this.quad4Buf)) {
              hasUnlit = true;
            }
          }
        }
        if (hasUnlit) {
          ctx.fillStyle = unlitCol;
          ctx.fill();
          if (strokeWin) {
            ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
            ctx.lineWidth = 0.8;
            ctx.stroke();
          }
        }

        // Fenêtres éclairées la nuit batchées également
        if (lampsOn) {
          let hasLit = false;
          ctx.beginPath();
          for (let r = 0; r < rows; r++) {
            const wy0 = bHeight * (0.27 + r * (0.52 / rows));
            const wy1 = wy0 + bHeight * (is13eDalle ? 0.068 : 0.095);
            for (let c = 0; c < cols; c++) {
              const winHash = ((sPosFloor * 13 + r * 7 + c * 5) % 11) / 11;
              if (winHash <= 0.42) continue;
              const ws0 = sPos + 1.3 + c * (11 / cols);
              const ws1 = ws0 + 2.15;
              this.quad4Buf[0] = cam.projectRaw(winX, wy0, ws1);
              this.quad4Buf[1] = cam.projectRaw(winX, wy1, ws1);
              this.quad4Buf[2] = cam.projectRaw(winX, wy1, ws0);
              this.quad4Buf[3] = cam.projectRaw(winX, wy0, ws0);
              if (this.appendClippedQuadToPath(ctx, cam, this.quad4Buf)) {
                hasLit = true;
              }
            }
          }
          if (hasLit) {
            ctx.fillStyle = `rgba(253, 224, 138, ${(0.38 + (1 - daylight) * 0.48).toFixed(2)})`;
            ctx.fill();
            if (strokeWin) {
              ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
              ctx.lineWidth = 0.8;
              ctx.stroke();
            }
          }
        }
        // Vitrines éclairées en rez-de-chaussée le soir / la nuit (ou vitrines chaudes boulangerie/café)
        if (theme !== 'AIRPORT_CORRIDOR' && winDist < 68 && (lampsOn || hash > 0.35)) {
          const windowGlowAlpha = lampsOn
            ? (0.34 + (1 - daylight) * 0.35).toFixed(2)
            : '0.16';
          this.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(xIn - side * 0.05, 0.35, sPos + bLen - 1.6),
            cam.projectRaw(xIn - side * 0.05, 2.25, sPos + bLen - 1.6),
            cam.projectRaw(xIn - side * 0.05, 2.25, sPos + 1.6),
            cam.projectRaw(xIn - side * 0.05, 0.35, sPos + 1.6),
            `rgba(254, 240, 185, ${windowGlowAlpha})`
          );
        }
      }
    }
  }

  private drawCyclistOnBikeLane(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    worldS: number,
    worldX: number,
    dir: 1 | -1,
    seed: number,
    daylight: number,
    timeMs: number
  ) {
    const pFoot = cam.project(worldX, 0.15, worldS);
    if (!pFoot || pFoot.rz < 1.5) return;
    const scale = pFoot.scale;
    const hPx = scale * 1.62;
    const wPx = scale * 1.45;
    if (hPx < 4) return;
    const dayFactor = 0.28 + daylight * 0.72;
    const jacketCols = ['#0EA5E9', '#F59E0B', '#10B981', '#E11D48', '#A855F7'];
    const jacket = this.shadeHex(jacketCols[Math.floor(seed * 20) % jacketCols.length], dayFactor);
    const wheelR = Math.max(1.5, hPx * 0.21);

    // Roues du vélo
    ctx.strokeStyle = this.shadeHex('#1E293B', dayFactor);
    ctx.lineWidth = Math.max(1, wheelR * 0.22);
    ctx.beginPath();
    ctx.arc(pFoot.x - wPx * 0.16, pFoot.y - wheelR, wheelR, 0, Math.PI * 2);
    ctx.moveTo(pFoot.x + wPx * 0.16 + wheelR, pFoot.y - wheelR);
    ctx.arc(pFoot.x + wPx * 0.16, pFoot.y - wheelR, wheelR, 0, Math.PI * 2);
    ctx.stroke();

    // Cadre & cycliste
    const pedalBob = Math.sin(timeMs * 0.008 + seed * 12) * hPx * 0.03;
    ctx.strokeStyle = this.shadeHex('#CBD5E1', dayFactor);
    ctx.lineWidth = Math.max(1, hPx * 0.05);
    ctx.beginPath();
    ctx.moveTo(pFoot.x - wPx * 0.15, pFoot.y - wheelR);
    ctx.lineTo(pFoot.x + wPx * 0.14, pFoot.y - wheelR * 1.7);
    ctx.lineTo(pFoot.x + wPx * 0.16, pFoot.y - wheelR);
    ctx.stroke();

    ctx.fillStyle = jacket;
    ctx.fillRect(pFoot.x - hPx * 0.14, pFoot.y - hPx * 0.78 + pedalBob, hPx * 0.28, hPx * 0.42);
    ctx.fillStyle = this.shadeHex('#F8FAFC', dayFactor);
    ctx.beginPath();
    ctx.arc(pFoot.x, pFoot.y - hPx * 0.87 + pedalBob, Math.max(1.5, hPx * 0.11), 0, Math.PI * 2);
    ctx.fill();

    // Feux vélo visibles de nuit / crépuscule
    if (daylight < 0.72) {
      const goingAway = (cam.cosYaw >= 0 && dir === 1) || (cam.cosYaw < 0 && dir === -1);
      ctx.fillStyle = goingAway ? '#EF4444' : '#FEF9C3';
      ctx.beginPath();
      ctx.arc(
        pFoot.x + dir * wPx * 0.16,
        pFoot.y - wheelR * 1.45,
        Math.max(1.2, wheelR * 0.28),
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }

  private drawSidewalkPedestrian(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    worldS: number,
    worldX: number,
    seed: number,
    daylight: number,
    timeMs: number
  ) {
    const pFoot = cam.project(worldX, 0.14, worldS);
    const pHead = cam.project(worldX, 1.82, worldS);
    if (!pFoot || !pHead || pFoot.rz < 1.5) return;
    const ph = pFoot.y - pHead.y;
    if (ph < 4) return;
    const dayFactor = 0.28 + daylight * 0.72;
    const coats = ['#334155', '#1D4ED8', '#B91C1C', '#0F766E', '#7C3AED', '#CA8A04'];
    const coat = this.shadeHex(coats[Math.floor(seed * 31) % coats.length], dayFactor);
    const stride = Math.sin(timeMs * 0.0055 + seed * 19) * ph * 0.06;

    // Jambes animées
    ctx.strokeStyle = this.shadeHex('#1E293B', dayFactor);
    ctx.lineWidth = Math.max(1, ph * 0.08);
    ctx.beginPath();
    ctx.moveTo(pFoot.x - ph * 0.05, pFoot.y - ph * 0.38);
    ctx.lineTo(pFoot.x - ph * 0.07 - stride, pFoot.y);
    ctx.moveTo(pFoot.x + ph * 0.05, pFoot.y - ph * 0.38);
    ctx.lineTo(pFoot.x + ph * 0.07 + stride, pFoot.y);
    ctx.stroke();

    // Manteau / buste
    ctx.fillStyle = coat;
    ctx.fillRect(pFoot.x - ph * 0.14, pHead.y + ph * 0.21, ph * 0.28, ph * 0.44);

    // Tête
    ctx.fillStyle = this.shadeHex('#FDBA74', dayFactor);
    ctx.beginPath();
    ctx.arc(pFoot.x, pHead.y + ph * 0.12, Math.max(1.3, ph * 0.1), 0, Math.PI * 2);
    ctx.fill();
  }

  private drawCatenaryMast(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sPos: number,
    oppCenter: number,
    gantryMode: 'DUAL' | 'OUTER_RIGHT' | 'OUTER_LEFT_SINGLE',
    curvature = 0
  ) {
    // Rappel radial LAC adapté aux courbes (anti-cheminement et tirage vers l'extérieur de la courbe)
    const pullOff = Math.max(-0.32, Math.min(0.32, curvature * 68));
    const tightCurve = Math.abs(curvature) > 0.002;

    if (gantryMode === 'OUTER_LEFT_SINGLE') {
      const postX = oppCenter - 3.3 - (curvature > 0.002 ? 0.35 : 0);
      const postBase = cam.project(postX, 0.03, sPos);
      const postTop = cam.project(postX, 6.1, sPos);
      const wireL = cam.project(oppCenter + pullOff * 0.45, 5.4, sPos);
      if (!postBase || !postTop) return;

      const mastScale = (postBase.scale + postTop.scale) * 0.5;
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = Math.max(0.9, mastScale * 0.17);
      ctx.beginPath();
      ctx.moveTo(postBase.x, postBase.y);
      ctx.lineTo(postTop.x, postTop.y);
      if (wireL) ctx.lineTo(wireL.x, wireL.y);
      ctx.stroke();

      if (tightCurve && wireL) {
        const braceAnchor = cam.project(postX, 4.9, sPos);
        if (braceAnchor) {
          ctx.lineWidth = Math.max(0.65, mastScale * 0.08);
          ctx.beginPath();
          ctx.moveTo(braceAnchor.x, braceAnchor.y);
          ctx.lineTo(wireL.x, wireL.y);
          ctx.stroke();
        }
      }
      return;
    }

    if (gantryMode === 'OUTER_RIGHT') {
      // Portique extérieur hors aiguillage pour ne jamais encombrer l'entrevoie
      const postBase = cam.project(3.35, 0.03, sPos);
      const postTop = cam.project(3.35, 6.1, sPos);
      const farTop = cam.project(oppCenter - 1.8, 6.1, sPos);
      const wireR = cam.project(pullOff * 0.45, 5.4, sPos);
      if (!postBase || !postTop) return;

      const mastScale = (postBase.scale + postTop.scale) * 0.5;
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = Math.max(0.9, mastScale * 0.17);
      ctx.beginPath();
      ctx.moveTo(postBase.x, postBase.y);
      ctx.lineTo(postTop.x, postTop.y);
      if (farTop) ctx.lineTo(farTop.x, farTop.y);
      ctx.stroke();

      if (wireR) {
        ctx.lineWidth = Math.max(0.7, mastScale * 0.08);
        ctx.beginPath();
        ctx.moveTo(wireR.x, postTop.y);
        ctx.lineTo(wireR.x, wireR.y);
        ctx.stroke();
      }
      return;
    }

    // En virage serré, décalage léger du mât central vers l'extérieur pour limiter la tension du bras
    const midX = oppCenter * 0.5 - (tightCurve ? Math.sign(curvature) * 0.18 : 0);
    const base = cam.project(midX, 0.03, sPos);
    const top = cam.project(midX, 6.1, sPos);
    const armRight = cam.project(0.12 + pullOff * 0.5, 5.4, sPos);
    const armLeft = cam.project(oppCenter - 0.12 + pullOff * 0.5, 5.4, sPos);
    if (!base || !top) return;

    const mastScale = (base.scale + top.scale) * 0.5;
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = Math.max(0.9, mastScale * 0.18);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();

    ctx.lineWidth = Math.max(0.7, mastScale * 0.1);
    ctx.beginPath();
    if (armRight) {
      ctx.moveTo(top.x, top.y + (base.y - top.y) * 0.12);
      ctx.lineTo(armRight.x, armRight.y);
      if (tightCurve) {
        ctx.moveTo(top.x, top.y + (base.y - top.y) * 0.25);
        ctx.lineTo(armRight.x, armRight.y);
      }
    }
    if (armLeft) {
      ctx.moveTo(top.x, top.y + (base.y - top.y) * 0.12);
      ctx.lineTo(armLeft.x, armLeft.y);
      if (tightCurve) {
        ctx.moveTo(top.x, top.y + (base.y - top.y) * 0.25);
        ctx.lineTo(armLeft.x, armLeft.y);
      }
    }
    ctx.stroke();
  }

  private drawSpeedSign(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sPos: number,
    limitKmh: number,
    xPos = 2.6,
    faceDir: 1 | -1 = -1
  ) {
    const top = cam.project(xPos, 2.7, sPos);
    if (!top || top.scale * 0.42 < 1.5) return;

    const hw = 0.42;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - 0.045,
      xPos + 0.045,
      0.02,
      2.28,
      sPos - 0.045,
      sPos + 0.045,
      '#94A3B8',
      '#64748B',
      '#CBD5E1'
    );

    const depthHalf = 0.035;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      2.7 - hw,
      2.7 + hw,
      sPos - depthHalf,
      sPos + depthHalf,
      '#334155',
      '#64748B',
      '#475569',
      '#1E293B',
      1.0
    );

    const frontFacing = this.isSignalFrontFacing(cam, sPos, faceDir);
    if (!frontFacing) return;

    const isLowSpeed = limitKmh <= 40;
    const tex = this.getWorldSignTexture(`TIV:${limitKmh}`, 128, 128, (c, w, h) => {
      c.fillStyle = '#0F172A';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = isLowSpeed ? '#F59E0B' : '#F8FAFC';
      c.lineWidth = 10;
      c.strokeRect(5, 5, w - 10, h - 10);
      if (isLowSpeed) {
        c.fillStyle = '#F59E0B';
        c.fillRect(10, 10, w - 20, 22);
        c.fillStyle = '#0F172A';
        c.font = '800 16px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('ZONE LENTE', w * 0.5, 22);
      }
      c.fillStyle = isLowSpeed ? '#FDE68A' : '#FFFFFF';
      c.font = `800 ${isLowSpeed ? 58 : 66}px "JetBrains Mono", monospace`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(limitKmh), w * 0.5, isLowSpeed ? h * 0.62 : h * 0.52);
    });
    const faceS = sPos + faceDir * (depthHalf + 0.005);
    this.drawTexturedQuadCross(ctx, cam, tex, faceS, xPos - hw, xPos + hw, 2.7 - hw, 2.7 + hw, 1);
  }

  private drawTrackSign(ctx: CanvasRenderingContext2D, cam: Camera3D, sign: TrackSign) {
    const xPos =
      sign.lateralX ?? (sign.kind === 'STOP_45M' || sign.kind === 'TIROIR_STOP' ? 1.85 : 2.5);
    const heightM = sign.kind === 'STOP_45M' || sign.kind === 'TIROIR_STOP' ? 2.15 : 2.55;
    const top = cam.project(xPos, heightM, sign.s);
    if (!top || top.scale * 0.34 < 1.5) return;

    const hw =
      sign.kind === 'TIROIR_STOP' ? 0.52 : sign.kind === 'STOP_45M' ? 0.39 : 0.34;
    const hh =
      sign.kind === 'TIROIR_STOP' || sign.kind === 'STOP_45M' ? 0.29 : 0.34;

    this.drawWorldBox(
      ctx,
      cam,
      xPos - 0.04,
      xPos + 0.04,
      0.02,
      heightM - hh,
      sign.s - 0.04,
      sign.s + 0.04,
      '#94A3B8',
      '#64748B',
      '#CBD5E1'
    );

    const depthHalf = 0.032;
    const plateHalfW = sign.kind === 'SWITCH_AHEAD' ? hw * 0.85 : hw;
    const plateHalfH = sign.kind === 'SWITCH_AHEAD' ? hh * 0.85 : hh;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - plateHalfW,
      xPos + plateHalfW,
      heightM - plateHalfH,
      heightM + plateHalfH,
      sign.s - depthHalf,
      sign.s + depthHalf,
      '#334155',
      '#64748B',
      '#475569',
      '#1E293B',
      1.0
    );

    const faceDir: 1 | -1 = sign.faceDir ?? (sign.kind === 'TIROIR_STOP' ? 1 : -1);
    const frontFacing = this.isSignalFrontFacing(cam, sign.s, faceDir);
    if (!frontFacing) return;

    const tex =
      sign.kind === 'GONG'
        ? sign.label === 'S'
          ? this.getWorldSignTexture('SIGN:S', 128, 128, (c, w, h) => {
              c.fillStyle = '#0F172A';
              c.fillRect(0, 0, w, h);
              c.strokeStyle = '#F8FAFC';
              c.lineWidth = 10;
              c.strokeRect(5, 5, w - 10, h - 10);
              c.fillStyle = '#FFFFFF';
              c.font = '900 80px "JetBrains Mono", monospace';
              c.textAlign = 'center';
              c.textBaseline = 'middle';
              c.fillText('S', w * 0.5, h * 0.54);
            })
          : this.getWorldSignTexture('SIGN:GONG', 128, 128, (c, w, h) => {
              c.fillStyle = '#FACC15';
              c.fillRect(0, 0, w, h);
              c.strokeStyle = '#0F172A';
              c.lineWidth = 10;
              c.strokeRect(5, 5, w - 10, h - 10);
              c.fillStyle = '#0F172A';
              c.font = '900 76px "JetBrains Mono", monospace';
              c.textAlign = 'center';
              c.textBaseline = 'middle';
              c.fillText('G', w * 0.5, h * 0.52);
            })
        : sign.kind === 'STOP_45M'
          ? (() => {
              const stopText = sign.label ?? '45m';
              return this.getWorldSignTexture(`SIGN:${stopText}`, 160, 120, (c, w, h) => {
                c.fillStyle = '#0F172A';
                c.fillRect(0, 0, w, h);
                c.strokeStyle = '#38BDF8';
                c.lineWidth = 9;
                c.strokeRect(4, 4, w - 8, h - 8);
                c.fillStyle = '#F8FAFC';
                c.font = '800 54px "JetBrains Mono", monospace';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText(stopText, w * 0.5, h * 0.52);
              });
            })()
          : sign.kind === 'TIROIR_STOP'
            ? this.getWorldSignTexture('SIGN:TIROIR', 192, 108, (c, w, h) => {
                c.fillStyle = '#0F172A';
                c.fillRect(0, 0, w, h);
                c.strokeStyle = '#F59E0B';
                c.lineWidth = 9;
                c.strokeRect(4, 4, w - 8, h - 8);
                c.fillStyle = '#FACC15';
                c.font = '900 44px "JetBrains Mono", monospace';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText('TIROIR', w * 0.5, h * 0.52);
              })
            : this.getWorldSignTexture('SIGN:AIG', 128, 128, (c, w, h) => {
                c.clearRect(0, 0, w, h);
                c.translate(w * 0.5, h * 0.5);
                c.rotate(Math.PI / 4);
                c.fillStyle = '#0F172A';
                c.fillRect(-42, -42, 84, 84);
                c.strokeStyle = '#F59E0B';
                c.lineWidth = 7;
                c.strokeRect(-42, -42, 84, 84);
                c.rotate(-Math.PI / 4);
                c.fillStyle = '#F59E0B';
                c.font = '800 34px "JetBrains Mono", monospace';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText('AIG', 0, 2);
              });

    const faceS = sign.s + faceDir * (depthHalf + 0.005);
    this.drawTexturedQuadCross(
      ctx,
      cam,
      tex,
      faceS,
      xPos - hw,
      xPos + hw,
      heightM - hh,
      heightM + hh,
      1
    );
  }

  private pushT14PlatformToItems(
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
    sielInfo?: StationSielInfo
  ) {
    const dirSign = xOuterEdge > xTrackEdge ? 1 : -1;
    const span = sEnd - sStart;
    const middleS = (sStart + sEnd) * 0.5;
    const platformX = (xTrackEdge + xOuterEdge) * 0.5;
    const addItem = (s: number, x: number, y: number, draw: () => void, bias = 0) => {
      const p = cam.projectRaw(x, y, s);
      if (p.rz >= -42 && p.rz <= maxDrawDist + 65) {
        items.push({ dist: p.rz + bias, draw });
      }
    };

    // 1. Rampes PMR d'accès + Tablier béton du quai avec bande podotactile & muret extérieur
    addItem(
      sStart - 2.5,
      platformX,
      0.18,
      () => {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xTrackEdge, 0.04, sStart - 5),
            cam.projectRaw(xOuterEdge, 0.04, sStart - 5),
            cam.projectRaw(xOuterEdge, 0.38, sStart),
            cam.projectRaw(xTrackEdge, 0.38, sStart),
          ],
          this.shadeHex('#B8C0C4', dayFactor)
        );
      },
      3.5
    );
    addItem(
      sEnd + 2.5,
      platformX,
      0.18,
      () => {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xTrackEdge, 0.38, sEnd),
            cam.projectRaw(xOuterEdge, 0.38, sEnd),
            cam.projectRaw(xOuterEdge, 0.04, sEnd + 5),
            cam.projectRaw(xTrackEdge, 0.04, sEnd + 5),
          ],
          this.shadeHex('#B8C0C4', dayFactor)
        );
      },
      3.5
    );

    addItem(
      middleS,
      platformX,
      0.2,
      () => {
        const slices = 8;
        for (let i = 0; i < slices; i++) {
          const s0 = sStart + (span * i) / slices;
          const s1 = sStart + (span * (i + 1)) / slices;
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(xTrackEdge, 0.38, s1),
              cam.projectRaw(xOuterEdge, 0.38, s1),
              cam.projectRaw(xOuterEdge, 0.38, s0),
              cam.projectRaw(xTrackEdge, 0.38, s0),
            ],
            this.shadeHex(i % 2 === 0 ? '#C9D0D3' : '#D8DEDF', dayFactor)
          );
        }
        // Joue verticale côté voie ferrée
        this.drawClippedQuad4(
          ctx,
          cam,
          cam.projectRaw(xTrackEdge, 0.38, sEnd),
          cam.projectRaw(xTrackEdge, 0.03, sEnd),
          cam.projectRaw(xTrackEdge, 0.03, sStart),
          cam.projectRaw(xTrackEdge, 0.38, sStart),
          '#252C34'
        );
        // Bande podotactile jaune de sécurité
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xTrackEdge, 0.4, sEnd),
            cam.projectRaw(xTrackEdge + dirSign * 0.42, 0.4, sEnd),
            cam.projectRaw(xTrackEdge + dirSign * 0.42, 0.4, sStart),
            cam.projectRaw(xTrackEdge, 0.4, sStart),
          ],
          '#E7B93F'
        );
        // Bordure basse extérieure 3D (ouvert aux extrémités sStart..sStart+3.5 & sEnd-3.5..sEnd)
        this.drawWorldBox(
          ctx,
          cam,
          xOuterEdge - dirSign * 0.12,
          xOuterEdge + dirSign * 0.1,
          0.38,
          0.66,
          sStart + 3.5,
          sEnd - 3.5,
          this.shadeHex('#94A3B8', dayFactor),
          this.shadeHex('#64748B', dayFactor),
          this.shadeHex('#CBD5E1', dayFactor)
        );
      },
      3.5
    );

    // 2. Abri voyageur Transilien décalé vers l'extérieur (2.80..5.10m, large passage libre devant) + vraie 3D
    const shelterStart = sStart + span * 0.3;
    const shelterEnd = sStart + span * 0.7;
    const shelterInnerX = xTrackEdge + dirSign * 1.45;
    const shelterOuterX = xOuterEdge - dirSign * 0.25;
    addItem(
      (shelterStart + shelterEnd) * 0.5,
      (shelterInnerX + shelterOuterX) * 0.5,
      1.6,
      () => {
        // Paroi vitrée arrière 3D
        this.drawWorldBox(
          ctx,
          cam,
          shelterOuterX - 0.04,
          shelterOuterX + 0.04,
          0.46,
          2.98,
          shelterStart,
          shelterEnd,
          'rgba(148, 197, 233, 0.36)',
          'rgba(71, 85, 105, 0.72)',
          '#334155',
          '#475569',
          0.9
        );
        // Poteaux porteurs 3D
        for (const supportS of [shelterStart, (shelterStart + shelterEnd) * 0.5, shelterEnd]) {
          for (const px of [shelterInnerX, shelterOuterX]) {
            this.drawWorldBox(
              ctx,
              cam,
              px - 0.07,
              px + 0.07,
              0.38,
              3.04,
              supportS - 0.07,
              supportS + 0.07,
              '#475569',
              '#334155',
              '#64748B'
            );
          }
        }
        // Dalle de toiture 3D épaisse (0.16 m)
        this.drawWorldBox(
          ctx,
          cam,
          Math.min(shelterInnerX - dirSign * 0.3, shelterOuterX + dirSign * 0.24),
          Math.max(shelterInnerX - dirSign * 0.3, shelterOuterX + dirSign * 0.24),
          3.02,
          3.18,
          shelterStart - 0.28,
          shelterEnd + 0.28,
          '#475569',
          '#334155',
          '#647C7C',
          '#1E293B',
          0.9
        );
      },
      0.5
    );

    // 3. Banc bois 3D avec piètement et dossier + Poubelle 3D sous/près de l'abri
    for (const benchS of [shelterStart + (shelterEnd - shelterStart) * 0.28, shelterStart + (shelterEnd - shelterStart) * 0.72]) {
      const benchX = shelterOuterX - dirSign * 0.48;
      addItem(benchS, benchX, 0.72, () => {
        for (const legS of [benchS - 1.1, benchS + 1.1]) {
          this.drawWorldBox(
            ctx,
            cam,
            benchX - 0.18,
            benchX + 0.18,
            0.38,
            0.84,
            legS - 0.065,
            legS + 0.065,
            '#334155',
            '#1E293B',
            '#475569'
          );
        }
        this.drawWorldBox(
          ctx,
          cam,
          benchX - 0.28,
          benchX + 0.28,
          0.84,
          0.93,
          benchS - 1.55,
          benchS + 1.55,
          '#755A42',
          '#5C432F',
          '#8F7054'
        );
        this.drawWorldBox(
          ctx,
          cam,
          benchX + dirSign * 0.19 - 0.045,
          benchX + dirSign * 0.19 + 0.045,
          0.96,
          1.34,
          benchS - 1.55,
          benchS + 1.55,
          '#755A42',
          '#5C432F',
          '#8F7054'
        );
      });
    }

    const binS = shelterEnd + 1.25;
    const binX = shelterOuterX - dirSign * 0.52;
    addItem(binS, binX, 0.92, () => {
      this.drawWorldBox(
        ctx,
        cam,
        binX - 0.24,
        binX + 0.24,
        0.38,
        1.32,
        binS - 0.24,
        binS + 0.24,
        '#1E293B',
        '#0F172A',
        '#334155'
      );
      this.drawWorldBox(
        ctx,
        cam,
        binX - 0.25,
        binX + 0.25,
        1.32,
        1.44,
        binS - 0.25,
        binS + 0.25,
        '#00A88F',
        '#0F766E',
        '#2DD4BF'
      );
    });

    // Valideurs Navigo IDFM sur pied (T14) + Automate de vente DAT
    const t14ValTex = this.getWorldSignTexture('PLAT_NAVIGO:T14', 128, 192, (c, cw, ch) => {
      c.fillStyle = '#008C7E';
      c.fillRect(0, 0, cw, ch);
      c.fillStyle = '#0B172A';
      c.beginPath();
      c.roundRect(10, 10, cw - 20, 48, 8);
      c.fill();
      c.fillStyle = '#22C55E';
      c.beginPath();
      c.roundRect(18, 20, cw - 36, 12, 6);
      c.fill();
      c.fillStyle = '#F8FAFC';
      c.font = '800 15px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.fillText('NAVIGO', cw * 0.5, 50);
      c.fillStyle = '#14B8A6';
      c.beginPath();
      c.roundRect(12, 70, cw - 24, 98, 16);
      c.fill();
      c.fillStyle = '#FFFFFF';
      c.beginPath();
      c.arc(cw * 0.5, 119, 30, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#008C7E';
      c.lineWidth = 4;
      for (const rad of [10, 17, 24]) {
        c.beginPath();
        c.arc(cw * 0.5, 121, rad, -Math.PI * 0.78, -Math.PI * 0.22);
        c.stroke();
      }
    });
    for (const valS of [sStart + 5.8, shelterEnd + 3.2]) {
      const valX = xOuterEdge - dirSign * 0.95;
      addItem(valS, valX, 1.0, () => {
        this.drawWorldBox(
          ctx,
          cam,
          valX - 0.14,
          valX + 0.14,
          0.38,
          1.12,
          valS - 0.11,
          valS + 0.11,
          '#0F766E',
          '#115E59',
          '#14B8A6'
        );
        this.drawWorldBox(
          ctx,
          cam,
          valX - 0.19,
          valX + 0.19,
          1.12,
          1.64,
          valS - 0.13,
          valS + 0.13,
          '#008C7E',
          '#0F172A',
          '#2DD4BF',
          '#14B8A6',
          0.8
        );
        const fS = cam.camS < valS ? valS - 0.136 : valS + 0.136;
        this.drawTexturedQuadCross(ctx, cam, t14ValTex, fS, valX - 0.18, valX + 0.18, 1.14, 1.62, 1);
      });
    }

    const t14DatS = shelterStart - 2.6;
    const t14DatX = xOuterEdge - dirSign * 0.68;
    addItem(t14DatS, t14DatX, 1.35, () => {
      const dProj = cam.project(t14DatX, 1.35, t14DatS);
      if (!dProj || dProj.scale * 0.5 < 1.3) return;
      this.drawWorldBox(
        ctx,
        cam,
        t14DatX - 0.44,
        t14DatX + 0.44,
        0.38,
        2.16,
        t14DatS - 0.34,
        t14DatS + 0.34,
        '#1E293B',
        '#0F172A',
        '#334155',
        '#475569',
        0.9
      );
      this.drawWorldBox(
        ctx,
        cam,
        t14DatX - 0.48,
        t14DatX + 0.48,
        2.16,
        2.34,
        t14DatS - 0.44,
        t14DatS + 0.44,
        '#008C7E',
        '#0F766E',
        '#2DD4BF'
      );
      const t14DatTex = this.getWorldSignTexture('IDFM_DAT:T14', 160, 224, (c, cw, ch) => {
        c.fillStyle = '#0F172A';
        c.fillRect(0, 0, cw, ch);
        c.fillStyle = '#008C7E';
        c.fillRect(0, 0, cw, 38);
        c.fillStyle = '#FFFFFF';
        c.font = '800 18px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.fillText('BILLETS · NAVIGO', cw * 0.5, 25);
        c.fillStyle = '#38BDF8';
        c.beginPath();
        c.roundRect(18, 56, cw - 36, 78, 8);
        c.fill();
        c.fillStyle = '#0C4A6E';
        c.font = '700 14px "Outfit", sans-serif';
        c.fillText('ACHAT / RECHARGE', cw * 0.5, 98);
        c.fillStyle = '#334155';
        c.fillRect(24, 152, 52, 22);
        c.fillStyle = '#22C55E';
        c.fillRect(92, 152, 42, 12);
        c.fillStyle = '#020617';
        c.fillRect(24, 190, cw - 48, 22);
      });
      const dfS = cam.camS < t14DatS ? t14DatS - 0.346 : t14DatS + 0.346;
      this.drawTexturedQuadCross(ctx, cam, t14DatTex, dfS, t14DatX - 0.42, t14DatX + 0.42, 0.72, 2.12, 1);
    });

    // 4. Écran SNCF INFOGARE 3D bien centré dans le quai (boardX = 4.20m) sur double piètement acier
    const boardS = sStart + span * 0.8;
    const boardX = xOuterEdge - dirSign * 1.15;
    addItem(boardS, boardX, 2.0, () => {
      const bProj = cam.project(boardX, 2.1, boardS);
      if (!bProj || bProj.scale * 0.45 < 1.5) return;

      for (const lx of [boardX - 0.54, boardX + 0.54]) {
        this.drawWorldBox(
          ctx,
          cam,
          lx - 0.055,
          lx + 0.055,
          0.38,
          1.28,
          boardS - 0.055,
          boardS + 0.055,
          '#475569',
          '#334155',
          '#64748B'
        );
      }

      const depthHalf = 0.11;
      this.drawWorldBox(
        ctx,
        cam,
        boardX - 0.86,
        boardX + 0.86,
        1.26,
        2.94,
        boardS - depthHalf,
        boardS + depthHalf,
        '#0B2447',
        '#19376D',
        '#334155',
        '#00A88F',
        1.2
      );

      if (bProj.rz <= 145) {
        const arrivals = sielInfo
          ? (sielInfo.combinedArrivals && sielInfo.combinedArrivals.length > 0
              ? sielInfo.combinedArrivals
              : sielInfo.dir1Label.toLowerCase().includes(destinationLabel.toLowerCase())
                ? sielInfo.dir1Arrivals
                : sielInfo.dir2Arrivals
            ).slice(0, 4)
          : [];
        const boardTexture = this.getSielBoardTexture(
          sielInfo?.stationName ?? st.name,
          destinationLabel,
          arrivals,
          sielInfo?.clockLabel ?? '08H00',
          sielInfo?.lineDisruptionMessage ?? null,
          timeMs,
          Boolean(sielInfo?.interruptedZone),
          Boolean(sielInfo?.endOfService),
          sielInfo?.endOfServiceMessage ?? null
        );
        const lcdFaceS = cam.camS < boardS ? boardS - depthHalf - 0.006 : boardS + depthHalf + 0.006;
        this.drawTexturedQuadCross(
          ctx,
          cam,
          boardTexture,
          lcdFaceS,
          boardX - 0.78,
          boardX + 0.78,
          1.38,
          2.82,
          2
        );
      }
    });

    // 5. Plaques de gare SNCF Transilien 3D décalées sur la bordure extérieure (x = 4.99m, jamais au milieu du quai)
    const signX = xOuterEdge - dirSign * 0.36;
    for (const signS of [sStart + 9, sEnd - 9]) {
      addItem(signS, signX, 2.3, () => {
        for (const ps of [signS - 1.15, signS + 1.15]) {
          this.drawWorldBox(
            ctx,
            cam,
            signX - 0.055,
            signX + 0.055,
            0.38,
            2.12,
            ps - 0.055,
            ps + 0.055,
            '#334155',
            '#1E293B',
            '#475569'
          );
        }
        const halfThickX = 0.06;
        this.drawWorldBox(
          ctx,
          cam,
          signX - halfThickX,
          signX + halfThickX,
          2.08,
          2.76,
          signS - 1.48,
          signS + 1.48,
          '#0B2447',
          '#19376D',
          '#334155',
          '#1E3A8A',
          1.0
        );
        const bendSign = cam.curveLookup(signS - cam.camS);
        const texFaceX =
          cam.camX < signX + bendSign ? signX - halfThickX - 0.006 : signX + halfThickX + 0.006;
        this.drawTexturedQuadVertical(
          ctx,
          cam,
          getT14StationSignTexture(st.name, destinationLabel),
          texFaceX,
          signS - 1.44,
          signS + 1.44,
          2.1,
          2.74,
          2
        );
      });
    }

    const passengerCount = this.getVisiblePlatformPassengerCount(
      st,
      isActivePlayerPlatform,
      platformRole,
      returnBoardedDone
    );
    for (let i = 0; i < passengerCount; i++) {
      const t = (i + 1) / (passengerCount + 1);
      const passengerS = sStart + 3 + t * (span - 6);
      const passengerX = xTrackEdge + dirSign * (0.9 + (i % 3) * 0.34);
      addItem(passengerS, passengerX, 1.1, () => {
        const foot = cam.project(passengerX, 0.34, passengerS);
        const head = cam.project(passengerX, 1.95, passengerS);
        if (!foot || !head) return;
        const height = foot.y - head.y;
        if (height < 4) return;
        ctx.fillStyle = ['#334155', '#7C4A35', '#315C55', '#D6B66C'][i % 4];
        ctx.fillRect(foot.x - height * 0.12, head.y + height * 0.25, height * 0.24, height * 0.4);
        ctx.fillStyle = '#D6A47A';
        ctx.beginPath();
        ctx.arc(foot.x, head.y + height * 0.13, height * 0.1, 0, Math.PI * 2);
        ctx.fill();
        if (rainIntensity > 0.35 && i % 2 === 0) {
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = Math.max(1, height * 0.04);
          ctx.beginPath();
          ctx.arc(foot.x, head.y + height * 0.07, height * 0.26, Math.PI, 0);
          ctx.stroke();
        }
      });
    }
  }

  private pushPlatformToItems(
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
    sielInfo?: StationSielInfo
  ) {
    if (this.lastEngine?.lineId === 'T14') {
      this.pushT14PlatformToItems(
        items,
        maxDrawDist,
        ctx,
        cam,
        st,
        sStart,
        sEnd,
        xTrackEdge,
        xOuterEdge,
        isActivePlayerPlatform,
        timeMs,
        platformRole,
        returnBoardedDone,
        rainIntensity,
        destinationLabel,
        dayFactor,
        sielInfo
      );
      return;
    }
    const dirSign = xOuterEdge > xTrackEdge ? 1 : -1;
    const isRightPlat = dirSign > 0;
    const isNightLit = dayFactor < 0.72;
    const totalSpan = sEnd - sStart;
    const platMidX = (xTrackEdge + xOuterEdge) * 0.5;
    const platMidDist = Math.abs((sStart + sEnd) * 0.5 - cam.camS);
    const sliceCount = platMidDist > 120 ? 6 : platMidDist > 55 ? 8 : 12;
    const drawTileBorders = platMidDist < 65;

    const addItem = (sProp: number, xProp: number, yProp: number, draw: () => void, distBias = 0) => {
      const pr = cam.projectRaw(xProp, yProp, sProp);
      if (pr.rz < -42 || pr.rz > maxDrawDist + 65) return;
      items.push({ dist: pr.rz + distBias, draw });
    };

    // 1. Rampes PMR d'entrée et sortie + Dallage découpé en 4 tronçons triés au sol (évite de recouvrir rames/objets proches)
    addItem(
      sStart - 2.5,
      platMidX,
      0.18,
      () => {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xTrackEdge, 0.04, sStart - 5),
            cam.projectRaw(xOuterEdge, 0.04, sStart - 5),
            cam.projectRaw(xOuterEdge, 0.38, sStart),
            cam.projectRaw(xTrackEdge, 0.38, sStart),
          ],
          this.shadeHex('#B8BEC6', dayFactor)
        );
      },
      3.5
    );
    addItem(
      sEnd + 2.5,
      platMidX,
      0.18,
      () => {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xTrackEdge, 0.38, sEnd),
            cam.projectRaw(xOuterEdge, 0.38, sEnd),
            cam.projectRaw(xOuterEdge, 0.04, sEnd + 5),
            cam.projectRaw(xTrackEdge, 0.04, sEnd + 5),
          ],
          this.shadeHex('#B8BEC6', dayFactor)
        );
      },
      3.5
    );

    const deckGroups = 4;
    const slicesPerGroup = Math.max(1, Math.ceil(sliceCount / deckGroups));
    for (let g = 0; g < deckGroups; g++) {
      const iStart = g * slicesPerGroup;
      const iEnd = Math.min(sliceCount, (g + 1) * slicesPerGroup);
      if (iStart >= iEnd) continue;
      const gs0 = sStart + (iStart / sliceCount) * totalSpan;
      const gs1 = sStart + (iEnd / sliceCount) * totalSpan;
      const gMidS = (gs0 + gs1) * 0.5;
      addItem(
        gMidS,
        platMidX,
        0.2,
        () => {
          for (let i = iStart; i < iEnd; i++) {
            const s0 = sStart + (i / sliceCount) * totalSpan;
            const s1 = sStart + ((i + 1) / sliceCount) * totalSpan;
            const fIn = cam.projectRaw(xTrackEdge, 0.38, s1);
            const fOut = cam.projectRaw(xOuterEdge, 0.38, s1);
            const nOut = cam.projectRaw(xOuterEdge, 0.38, s0);
            const nIn = cam.projectRaw(xTrackEdge, 0.38, s0);

            this.drawClippedQuad(
              ctx,
              cam,
              [fIn, fOut, nOut, nIn],
              this.shadeHex(i % 2 === 0 ? '#D4D8DD' : '#C9CED5', dayFactor),
              drawTileBorders ? 'rgba(100, 116, 139, 0.32)' : undefined,
              drawTileBorders ? 0.9 : 0
            );

            const curbOut = xTrackEdge + dirSign * 0.18;
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(xTrackEdge, 0.384, s1),
                cam.projectRaw(curbOut, 0.384, s1),
                cam.projectRaw(curbOut, 0.384, s0),
                cam.projectRaw(xTrackEdge, 0.384, s0),
              ],
              this.shadeHex('#E5E7EB', dayFactor)
            );
            this.drawClippedQuad(
              ctx,
              cam,
              [
                fIn,
                cam.projectRaw(xTrackEdge, 0.03, s1),
                cam.projectRaw(xTrackEdge, 0.03, s0),
                nIn,
              ],
              '#252C34'
            );

            const tacIn = xTrackEdge + dirSign * 0.28;
            const tacOut = xTrackEdge + dirSign * 0.72;
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(tacIn, 0.388, s1),
                cam.projectRaw(tacOut, 0.388, s1),
                cam.projectRaw(tacOut, 0.388, s0),
                cam.projectRaw(tacIn, 0.388, s0),
              ],
              this.shadeHex(i % 2 === 0 ? '#3F454C' : '#363C42', dayFactor),
              drawTileBorders ? 'rgba(30, 41, 59, 0.5)' : undefined,
              drawTileBorders ? 0.8 : 0
            );

            if (i >= 1 && i <= sliceCount - 2) {
              const wallIn = xOuterEdge - dirSign * 0.16;
              const wallOut = xOuterEdge + dirSign * 0.14;
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wallIn, 0.72, s1),
                  cam.projectRaw(wallOut, 0.72, s1),
                  cam.projectRaw(wallOut, 0.72, s0),
                  cam.projectRaw(wallIn, 0.72, s0),
                ],
                this.shadeHex('#E4DFD6', dayFactor),
                drawTileBorders ? '#64748B' : undefined,
                drawTileBorders ? 0.7 : 0
              );
              this.drawClippedQuad4(
                ctx,
                cam,
                cam.projectRaw(wallIn, 0.38, s1),
                cam.projectRaw(wallIn, 0.72, s1),
                cam.projectRaw(wallIn, 0.72, s0),
                cam.projectRaw(wallIn, 0.38, s0),
                this.shadeHex('#9CA3AF', dayFactor)
              );
            }
          }
        },
        3.5
      );

      // Garde-corps du quai trié sur le bord extérieur
      if (sliceCount >= 3) {
        const railWallIn = xOuterEdge - dirSign * 0.16;
        addItem(
          gMidS,
          railWallIn,
          0.95,
          () => {
            ctx.strokeStyle = this.shadeHex('#374151', Math.max(0.65, dayFactor));
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            for (let i = Math.max(1, iStart); i < Math.min(sliceCount - 1, iEnd); i++) {
              const s0 = sStart + (i / sliceCount) * totalSpan;
              const s1 = sStart + ((i + 1) / sliceCount) * totalSpan;
              this.appendClippedLineToPath(
                ctx,
                cam,
                cam.projectRaw(railWallIn, 1.38, s0),
                cam.projectRaw(railWallIn, 1.38, s1)
              );
              if (platMidDist <= 130) {
                for (let b = 0; b < 3; b++) {
                  const sb = s0 + (b / 3) * (s1 - s0);
                  this.appendClippedLineToPath(
                    ctx,
                    cam,
                    cam.projectRaw(railWallIn, 0.72, sb),
                    cam.projectRaw(railWallIn, 1.38, sb)
                  );
                }
              }
            }
            ctx.stroke();

            ctx.strokeStyle = this.shadeHex('#4B5563', Math.max(0.65, dayFactor));
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            for (let i = Math.max(1, iStart); i < Math.min(sliceCount - 1, iEnd); i++) {
              const s0 = sStart + (i / sliceCount) * totalSpan;
              const s1 = sStart + ((i + 1) / sliceCount) * totalSpan;
              this.appendClippedLineToPath(
                ctx,
                cam,
                cam.projectRaw(railWallIn, 0.98, s0),
                cam.projectRaw(railWallIn, 0.98, s1)
              );
            }
            ctx.stroke();
          },
          0.3
        );
      }
    }

    // Symétrie centrale exacte sur les deux quais autour du centre géométrique de la station
    const shStart = isRightPlat ? sEnd - 35 : sStart + 12;
    const shEnd = isRightPlat ? sEnd - 12 : sStart + 35;
    const shBackX = xOuterEdge - dirSign * 0.44;
    const shFrontX = xTrackEdge + dirSign * 1.32;

    // (a) Grand Bloc Courbe Billetterie & Plan Réseau « Tickets - navigo » (symétrie centrale : début quai D vs fin quai G)
    const kioskS = isRightPlat ? sStart + 8.5 : sEnd - 8.5;
    const kioskBackX = xOuterEdge - dirSign * 0.25;
    const kioskFrontX = xOuterEdge - dirSign * 0.92;
    const faceX = kioskFrontX + dirSign * 0.32;
    addItem(kioskS, faceX, 1.6, () => {
      const kSpan = 4.6;
      const ks0 = kioskS - kSpan * 0.5;
      const ks1 = kioskS + kSpan * 0.5;
      const midS = kioskS;

      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(kioskBackX, 0.38, ks1 + 0.18),
          cam.projectRaw(kioskBackX, 2.98, ks1 + 0.18),
          cam.projectRaw(kioskBackX, 2.98, ks0 - 0.18),
          cam.projectRaw(kioskBackX, 0.38, ks0 - 0.18),
        ],
        this.shadeHex('#242A30', dayFactor),
        '#111827',
        1.2
      );
      for (const edgeS of [ks0 - 0.16, ks1 + 0.16]) {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(kioskBackX, 0.38, edgeS),
            cam.projectRaw(kioskFrontX, 0.38, edgeS),
            cam.projectRaw(kioskFrontX, 2.92, edgeS),
            cam.projectRaw(kioskBackX, 2.98, edgeS),
          ],
          this.shadeHex('#262C33', dayFactor)
        );
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(kioskFrontX + dirSign * 0.04, 0.42, edgeS),
          cam.projectRaw(kioskFrontX + dirSign * 0.04, 2.9, edgeS),
          '#1D75D8',
          2.6
        );
      }
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(kioskBackX, 3.04, ks1 + 0.16),
          cam.projectRaw(kioskFrontX, 2.94, ks1 + 0.16),
          cam.projectRaw(kioskFrontX, 2.94, ks0 - 0.16),
          cam.projectRaw(kioskBackX, 3.04, ks0 - 0.16),
        ],
        this.shadeHex('#2B323A', dayFactor)
      );

      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX, 0.4, ks1),
          cam.projectRaw(faceX, 2.86, ks1),
          cam.projectRaw(faceX, 2.86, ks0),
          cam.projectRaw(faceX, 0.4, ks0),
        ],
        this.shadeHex('#E8E3E1', dayFactor),
        '#1D75D8',
        1.6
      );

      // Bandeau supérieur noir nom de station + panneau texturé sans superposition z-fighting
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.015, 2.5, ks1),
          cam.projectRaw(faceX - dirSign * 0.015, 2.86, ks1),
          cam.projectRaw(faceX - dirSign * 0.015, 2.86, ks0),
          cam.projectRaw(faceX - dirSign * 0.015, 2.5, ks0),
        ],
        '#14181D'
      );

      // Moitié Plan du réseau & Moitié Distributeur inversées en symétrie centrale entre quai droit et quai gauche
      const planA = isRightPlat ? ks0 + 0.18 : midS + 0.15;
      const planB = isRightPlat ? midS - 0.15 : ks1 - 0.18;
      const tktA = isRightPlat ? midS + 0.18 : ks0 + 0.12;
      const tktB = isRightPlat ? ks1 - 0.12 : midS - 0.18;

      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.03, 0.96, planB),
          cam.projectRaw(faceX - dirSign * 0.03, 2.34, planB),
          cam.projectRaw(faceX - dirSign * 0.03, 2.34, planA),
          cam.projectRaw(faceX - dirSign * 0.03, 0.96, planA),
        ],
        '#11161C'
      );
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.045, 1.06, planB - 0.2),
          cam.projectRaw(faceX - dirSign * 0.045, 2.24, planB - 0.2),
          cam.projectRaw(faceX - dirSign * 0.045, 2.24, planA + 0.25),
          cam.projectRaw(faceX - dirSign * 0.045, 1.06, planA + 0.25),
        ],
        '#EFECE9'
      );

      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.03, 2.1, tktB),
          cam.projectRaw(faceX - dirSign * 0.03, 2.46, tktB),
          cam.projectRaw(faceX - dirSign * 0.03, 2.46, tktA),
          cam.projectRaw(faceX - dirSign * 0.03, 2.1, tktA),
        ],
        '#553D8B'
      );
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.03, 0.42, tktB - 0.03),
          cam.projectRaw(faceX - dirSign * 0.03, 1.25, tktB - 0.03),
          cam.projectRaw(faceX - dirSign * 0.03, 1.25, tktA + 0.02),
          cam.projectRaw(faceX - dirSign * 0.03, 0.42, tktA + 0.02),
        ],
        '#2D3238'
      );
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.03, 1.25, tktB - 0.03),
          cam.projectRaw(faceX - dirSign * 0.03, 2.08, tktB - 0.03),
          cam.projectRaw(faceX - dirSign * 0.03, 2.08, tktA + 0.02),
          cam.projectRaw(faceX - dirSign * 0.03, 1.25, tktA + 0.02),
        ],
        '#D1D5DB'
      );
      const scrA = isRightPlat ? midS + 0.48 : midS - 1.15;
      const scrB = isRightPlat ? midS + 1.15 : midS - 0.48;
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.055, 1.32, scrB),
          cam.projectRaw(faceX - dirSign * 0.055, 1.72, scrB),
          cam.projectRaw(faceX - dirSign * 0.055, 1.72, scrA),
          cam.projectRaw(faceX - dirSign * 0.055, 1.32, scrA),
        ],
        '#FEF9C3',
        '#334155',
        1.1
      );
      if (Math.abs(midS - cam.camS) <= 115) {
        this.drawTexturedQuadVertical(
          ctx,
          cam,
          this.getStationBannerTexture(st.name, destinationLabel),
          faceX - dirSign * 0.055,
          midS - 1.55,
          midS + 1.55,
          2.5,
          2.86,
          Math.abs(midS - cam.camS) > 45 ? 1 : 2
        );
      }
    });

    // (b) Grande Aubette / Abri T9 : fond vitré & arches latérales (séparés du toit pour éviter tout masquage du SIEL)
    addItem(
      (shStart + shEnd) * 0.5,
      shBackX,
      1.6,
      () => {
        for (const archS of [shStart, shEnd]) {
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(shBackX, 0.38, archS),
              cam.projectRaw(shBackX, 3.16, archS),
              cam.projectRaw(shFrontX + dirSign * 0.55, 2.98, archS),
              cam.projectRaw(shFrontX + dirSign * 0.55, 0.38, archS),
            ],
            this.shadeHex('#262D34', dayFactor),
            '#111827',
            1.2
          );
          const archOutS = archS === shStart ? archS - 0.32 : archS + 0.32;
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(shFrontX + dirSign * 0.55, 0.38, archS),
              cam.projectRaw(shFrontX + dirSign * 0.55, 2.98, archS),
              cam.projectRaw(shFrontX + dirSign * 0.55, 2.98, archOutS),
              cam.projectRaw(shFrontX + dirSign * 0.55, 0.38, archOutS),
            ],
            this.shadeHex('#1E242B', dayFactor)
          );
        }

        for (let k = 0; k < 4; k++) {
          const symK = isRightPlat ? k : 3 - k;
          const g0 = shStart + 0.4 + k * 5.55;
          const g1 = g0 + 5.25;
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(shBackX, 0.44, g1),
              cam.projectRaw(shBackX, 2.88, g1),
              cam.projectRaw(shBackX, 2.88, g0),
              cam.projectRaw(shBackX, 0.44, g0),
            ],
            'rgba(148, 197, 233, 0.16)',
            'rgba(71, 85, 105, 0.65)',
            1.1
          );
          this.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(shBackX - dirSign * 0.015, 1.56, g0 + 0.2),
            cam.projectRaw(shBackX - dirSign * 0.015, 1.56, g1 - 0.2),
            'rgba(248, 250, 252, 0.48)',
            2.0
          );
          // Bandeau noir supérieur (sous le panneau texturé, hauteurs disjointes)
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(shBackX - dirSign * 0.015, 2.48, g1),
              cam.projectRaw(shBackX - dirSign * 0.015, 2.9, g1),
              cam.projectRaw(shBackX - dirSign * 0.015, 2.9, g0),
              cam.projectRaw(shBackX - dirSign * 0.015, 2.48, g0),
            ],
            '#14181D'
          );
          if ((symK === 0 || symK === 2) && Math.abs((g0 + g1) * 0.5 - cam.camS) <= 115) {
            const gMid = (g0 + g1) * 0.5;
            this.drawTexturedQuadVertical(
              ctx,
              cam,
              this.getStationBannerTexture(st.name, destinationLabel),
              shBackX - dirSign * 0.055,
              gMid - 1.55,
              gMid + 1.55,
              2.49,
              2.89,
              Math.abs(gMid - cam.camS) > 45 ? 1 : 2
            );
          }
          // Plan de quartier sous le bandeau supérieur (0.90..2.32, sans aucun chevauchement)
          if (symK === 1 || symK === 2) {
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(shBackX - dirSign * 0.05, 0.9, g1 - 0.8),
                cam.projectRaw(shBackX - dirSign * 0.05, 2.32, g1 - 0.8),
                cam.projectRaw(shBackX - dirSign * 0.05, 2.32, g0 + 0.8),
                cam.projectRaw(shBackX - dirSign * 0.05, 0.9, g0 + 0.8),
              ],
              'rgba(241, 245, 249, 0.94)',
              '#1E293B',
              1.2
            );
          }
        }
      },
      0.5
    );

    // Toiture vitrée & poutrelles découpées en 3 travées (évite de masquer le SIEL ou les rames)
    for (let rb = 0; rb < 3; rb++) {
      const k0 = rb * 2;
      const k1 = k0 + 2;
      const rbMidS = shStart + ((rb + 0.5) / 3) * (shEnd - shStart);
      addItem(
        rbMidS,
        (shBackX + shFrontX) * 0.5,
        3.28,
        () => {
          for (let k = k0; k < k1; k++) {
            const a0 = shStart + (k / 6) * (shEnd - shStart);
            const a1 = shStart + ((k + 1) / 6) * (shEnd - shStart);
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(shBackX, 3.16, a1),
                cam.projectRaw(shFrontX, 3.46, a1),
                cam.projectRaw(shFrontX, 3.46, a0),
                cam.projectRaw(shBackX, 3.16, a0),
              ],
              'rgba(186, 230, 253, 0.24)',
              'rgba(71, 85, 105, 0.85)',
              1.2
            );
          }
          const pEndIdx = rb === 2 ? k1 : k1 - 1;
          for (let p = k0; p <= pEndIdx; p++) {
            const sP = shStart + (p / 6) * (shEnd - shStart);
            const pb = cam.project(shBackX, 0.38, sP);
            const pt = cam.project(shBackX, 3.16, sP);
            const pf = cam.project(shFrontX, 3.46, sP);
            if (pb && pt) {
              ctx.strokeStyle = this.shadeHex('#374151', Math.max(0.65, dayFactor));
              ctx.lineWidth = Math.max(2, pb.scale * 0.12);
              ctx.beginPath();
              ctx.moveTo(pb.x, pb.y);
              ctx.lineTo(pt.x, pt.y);
              if (pf) ctx.lineTo(pf.x, pf.y);
              ctx.stroke();
            }
          }
          if (isNightLit) {
            const ls0 = shStart + (k0 / 6) * (shEnd - shStart) + (rb === 0 ? 0.4 : 0);
            const ls1 = shStart + (k1 / 6) * (shEnd - shStart) - (rb === 2 ? 0.4 : 0);
            this.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(shFrontX - dirSign * 0.35, 3.32, ls0),
              cam.projectRaw(shFrontX - dirSign * 0.35, 3.32, ls1),
              'rgba(254, 243, 199, 0.88)',
              2.2
            );
          }
        },
        0.75
      );
    }

    // (c) Bancs en pierre claire 3D avec socle intégrés le long de l'abri (symétriques et rehaussés)
    for (const benchS of [shStart + 4.5, shStart + 11.5, shStart + 18.5]) {
      const benchX = shBackX - dirSign * 0.5;
      addItem(benchS, benchX, 0.72, () => {
        this.drawWorldBox(
          ctx,
          cam,
          benchX - 0.22,
          benchX + 0.22,
          0.38,
          0.76,
          benchS - 1.45,
          benchS + 1.45,
          this.shadeHex('#94A3B8', dayFactor),
          this.shadeHex('#64748B', dayFactor),
          this.shadeHex('#94A3B8', dayFactor)
        );
        this.drawWorldBox(
          ctx,
          cam,
          benchX - 0.32,
          benchX + 0.32,
          0.76,
          0.91,
          benchS - 1.7,
          benchS + 1.7,
          this.shadeHex('#BFB8AD', dayFactor),
          this.shadeHex('#A8A29E', dayFactor),
          this.shadeHex('#CFC8BE', dayFactor),
          '#64748B',
          0.9
        );
      });
    }

    // (d) Poubelles cylindriques sombres Vigipirate 3D aux extrémités de l'abri
    for (const binS of [shStart - 1.2, shEnd + 1.2]) {
      const binX = shBackX - dirSign * 0.92;
      addItem(binS, binX, 0.92, () => {
        this.drawWorldBox(
          ctx,
          cam,
          binX - 0.25,
          binX + 0.25,
          0.38,
          1.3,
          binS - 0.25,
          binS + 0.25,
          this.shadeHex('#262B31', dayFactor),
          this.shadeHex('#1A1E24', dayFactor),
          '#334155'
        );
        this.drawWorldBox(
          ctx,
          cam,
          binX - 0.26,
          binX + 0.26,
          1.3,
          1.44,
          binS - 0.26,
          binS + 0.26,
          '#94A3B8',
          '#64748B',
          '#CBD5E1'
        );
      });
    }

    // (d2) Valideurs Navigo IDFM sur pied bien visibles sur le quai T9 (entrées & abri)
    const platNavigoTex = this.getWorldSignTexture('PLAT_NAVIGO:T9', 128, 192, (c, cw, ch) => {
      c.fillStyle = '#0055A4';
      c.fillRect(0, 0, cw, ch);
      c.fillStyle = '#0B172A';
      c.beginPath();
      c.roundRect(10, 10, cw - 20, 48, 8);
      c.fill();
      c.fillStyle = '#22C55E';
      c.beginPath();
      c.roundRect(18, 20, cw - 36, 12, 6);
      c.fill();
      c.fillStyle = '#F8FAFC';
      c.font = '800 15px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.fillText('NAVIGO', cw * 0.5, 50);
      c.fillStyle = '#00A9E0';
      c.beginPath();
      c.roundRect(12, 70, cw - 24, 98, 16);
      c.fill();
      c.fillStyle = '#FFFFFF';
      c.beginPath();
      c.arc(cw * 0.5, 119, 30, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#0055A4';
      c.lineWidth = 4;
      for (const rad of [10, 17, 24]) {
        c.beginPath();
        c.arc(cw * 0.5, 121, rad, -Math.PI * 0.78, -Math.PI * 0.22);
        c.stroke();
      }
    });
    for (const valS of [sStart + 5.2, sEnd - 12.2]) {
      const valX = xOuterEdge - dirSign * 1.1;
      addItem(valS, valX, 1.0, () => {
        const vp = cam.project(valX, 1.25, valS);
        if (!vp || vp.scale * 0.35 < 1.1) return;
        this.drawWorldBox(
          ctx,
          cam,
          valX - 0.14,
          valX + 0.14,
          0.38,
          1.12,
          valS - 0.12,
          valS + 0.12,
          '#004282',
          '#0B2545',
          '#0077CC'
        );
        this.drawWorldBox(
          ctx,
          cam,
          valX - 0.21,
          valX + 0.21,
          1.12,
          1.66,
          valS - 0.14,
          valS + 0.14,
          '#0055A4',
          '#0B172A',
          '#38BDF8',
          '#00A9E0',
          0.8
        );
        const fS = cam.camS < valS ? valS - 0.146 : valS + 0.146;
        this.drawTexturedQuadCross(ctx, cam, platNavigoTex, fS, valX - 0.2, valX + 0.2, 1.14, 1.64, 1);
      });
    }

    // (d3) Automate de vente IDFM (DAT) + Panneau plan/horaires rétroéclairé (MUPI)
    const datS = isRightPlat ? shStart - 4.2 : shEnd + 4.2;
    const datX = shBackX - dirSign * 0.65;
    addItem(datS, datX, 1.4, () => {
      const dp = cam.project(datX, 1.4, datS);
      if (!dp || dp.scale * 0.55 < 1.3) return;
      this.drawWorldBox(
        ctx,
        cam,
        datX - 0.48,
        datX + 0.48,
        0.38,
        2.22,
        datS - 0.36,
        datS + 0.36,
        '#1E293B',
        '#0F172A',
        '#334155',
        '#475569',
        0.9
      );
      this.drawWorldBox(
        ctx,
        cam,
        datX - 0.52,
        datX + 0.52,
        2.22,
        2.4,
        datS - 0.46,
        datS + 0.46,
        '#0055A4',
        '#003B73',
        '#38BDF8'
      );
      const datTex = this.getWorldSignTexture('IDFM_DAT:T9', 160, 224, (c, cw, ch) => {
        c.fillStyle = '#0F172A';
        c.fillRect(0, 0, cw, ch);
        c.fillStyle = '#0055A4';
        c.fillRect(0, 0, cw, 38);
        c.fillStyle = '#FFFFFF';
        c.font = '800 18px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.fillText('BILLETS · NAVIGO', cw * 0.5, 25);
        c.fillStyle = '#38BDF8';
        c.beginPath();
        c.roundRect(18, 56, cw - 36, 78, 8);
        c.fill();
        c.fillStyle = '#0C4A6E';
        c.font = '700 14px "Outfit", sans-serif';
        c.fillText('ACHAT / RECHARGE', cw * 0.5, 98);
        c.fillStyle = '#334155';
        c.fillRect(24, 152, 52, 22);
        c.fillStyle = '#22C55E';
        c.fillRect(92, 152, 42, 12);
        c.fillStyle = '#020617';
        c.fillRect(24, 190, cw - 48, 22);
      });
      const dfS = cam.camS < datS ? datS - 0.366 : datS + 0.366;
      this.drawTexturedQuadCross(ctx, cam, datTex, dfS, datX - 0.46, datX + 0.46, 0.72, 2.18, 1);
    });

    const mupiS = isRightPlat ? shEnd + 4.4 : shStart - 4.4;
    const mupiX = shBackX - dirSign * 0.62;
    addItem(mupiS, mupiX, 1.5, () => {
      const mp = cam.project(mupiX, 1.5, mupiS);
      if (!mp || mp.scale * 0.6 < 1.2) return;
      this.drawWorldBox(
        ctx,
        cam,
        mupiX - 0.62,
        mupiX + 0.62,
        0.38,
        2.56,
        mupiS - 0.14,
        mupiS + 0.14,
        '#1E293B',
        '#0F172A',
        '#475569',
        '#64748B',
        0.9
      );
      const mupiTex = this.getWorldSignTexture('IDFM_MUPI:T9', 192, 256, (c, cw, ch) => {
        c.fillStyle = '#F8FAFC';
        c.fillRect(0, 0, cw, ch);
        c.fillStyle = '#0055A4';
        c.fillRect(0, 0, cw, 44);
        c.fillStyle = '#FFFFFF';
        c.font = '800 20px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.fillText('PLAN T9 · QUARTIER', cw * 0.5, 29);
        // Ligne T9 stylisée
        c.strokeStyle = '#0099D5';
        c.lineWidth = 8;
        c.beginPath();
        c.moveTo(32, 72);
        c.lineTo(156, 178);
        c.stroke();
        c.fillStyle = '#FFFFFF';
        c.strokeStyle = '#0055A4';
        c.lineWidth = 3;
        for (let i = 0; i < 6; i++) {
          const t = i / 5;
          const sx = 32 + t * 124;
          const sy = 72 + t * 106;
          c.beginPath();
          c.arc(sx, sy, 6.5, 0, Math.PI * 2);
          c.fill();
          c.stroke();
        }
        c.fillStyle = '#0F172A';
        c.fillRect(18, 200, cw - 36, 36);
        c.fillStyle = '#38BDF8';
        c.font = '700 13px "JetBrains Mono", monospace';
        c.fillText('1er 05:30 · Der 00:30', cw * 0.5, 223);
      });
      const mfS = cam.camS < mupiS ? mupiS - 0.146 : mupiS + 0.146;
      this.drawTexturedQuadCross(ctx, cam, mupiTex, mfS, mupiX - 0.56, mupiX + 0.56, 0.72, 2.48, 1);
    });

    // (e) Afficheur dynamique SIEL 3D suspendu au centre de chaque abri (double face & caisson épais)
    const sielS = (shStart + shEnd) * 0.5;
    const sielX = shFrontX - dirSign * 0.45;
    addItem(
      sielS,
      sielX,
      2.68,
      () => {
        const bCenter = cam.project(sielX, 2.68, sielS);
        if (!bCenter || bCenter.scale * 0.58 < 2) return;

        for (const ox of [-0.45, 0.45]) {
          this.drawWorldBox(
            ctx,
            cam,
            sielX + ox - 0.03,
            sielX + ox + 0.03,
            2.98,
            3.38,
            sielS - 0.03,
            sielS + 0.03,
            '#374151',
            '#1F2937',
            '#4B5563'
          );
        }

        const depthHalf = 0.11;
        this.drawWorldBox(
          ctx,
          cam,
          sielX - 0.9,
          sielX + 0.9,
          2.36,
          3.0,
          sielS - depthHalf,
          sielS + depthHalf,
          '#0B1117',
          '#1E293B',
          '#334155',
          '#475569',
          1.0
        );

        const sielFaceS = cam.camS < sielS ? sielS - depthHalf - 0.006 : sielS + depthHalf + 0.006;
        if (bCenter.rz > 140 || !sielInfo) {
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(sielX - 0.87, 2.39, sielFaceS),
              cam.projectRaw(sielX + 0.87, 2.39, sielFaceS),
              cam.projectRaw(sielX + 0.87, 2.97, sielFaceS),
              cam.projectRaw(sielX - 0.87, 2.97, sielFaceS),
            ],
            '#0F172A'
          );
          return;
        }

        const isTrack2Plat = xTrackEdge < -2;
        const platDest = isTrack2Plat
          ? (sielInfo.dir2Label ?? destinationLabel)
          : (sielInfo.dir1Label ?? destinationLabel);
        const platArrivals = (
          isTrack2Plat ? sielInfo.dir2Arrivals : sielInfo.dir1Arrivals
        )?.slice(0, 2) ?? [];

        const platEndOfService = isTrack2Plat
          ? Boolean(sielInfo.dir2EndOfService)
          : Boolean(sielInfo.dir1EndOfService);

        const sielTex = this.getSielBoardTexture(
          sielInfo.stationName,
          platDest,
          platArrivals,
          sielInfo.clockLabel ?? '08H00',
          sielInfo.lineDisruptionMessage ?? null,
          timeMs,
          Boolean(sielInfo.interruptedZone),
          platEndOfService,
          sielInfo.endOfServiceMessage ?? null
        );
        this.drawTexturedQuadCross(
          ctx,
          cam,
          sielTex,
          sielFaceS,
          sielX - 0.87,
          sielX + 0.87,
          2.39,
          2.97,
          2
        );
      },
      -0.3
    );

    // (f) Grand Totem vertical T9 Île-de-France Mobilités 3D (monolithe épais)
    const totemS = isRightPlat ? sEnd - 8.2 : sStart + 8.2;
    const totemX = xOuterEdge - dirSign * 0.62;
    addItem(totemS, totemX, 3.0, () => {
      const b = cam.project(totemX, 3.0, totemS);
      if (!b || b.scale * 0.52 < 1.2) return;
      const depthHalf = 0.16;
      this.drawWorldBox(
        ctx,
        cam,
        totemX - 0.26,
        totemX + 0.26,
        0.38,
        6.1,
        totemS - depthHalf,
        totemS + depthHalf,
        '#24333C',
        '#1A252C',
        '#334155'
      );
      const tex = this.getWorldSignTexture(`TOTEM:${dirSign}`, 64, 360, (c, w, h) => {
        c.fillStyle = '#24333C';
        c.fillRect(0, 0, w, h);
        c.fillStyle = '#38BDF8';
        c.fillRect(dirSign > 0 ? w * 0.64 : 0, h * 0.05, w * 0.34, h * 0.52);
        c.fillStyle = '#F8FAFC';
        c.fillRect(0, h * 0.76, w, h * 0.22);
        c.fillStyle = '#0F172A';
        c.font = '800 28px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('T9', w * 0.5, h * 0.87);
      });
      const totemFaceS = cam.camS < totemS ? totemS - depthHalf - 0.006 : totemS + depthHalf + 0.006;
      this.drawTexturedQuadCross(
        ctx,
        cam,
        tex,
        totemFaceS,
        totemX - 0.26,
        totemX + 0.26,
        0.38,
        6.1,
        1
      );
    });

    // (g) Voyageurs sur le quai : chacun trié individuellement en espace monde global
    const visibleCount = this.getVisiblePlatformPassengerCount(
      st,
      isActivePlayerPlatform,
      platformRole,
      returnBoardedDone
    );

    const coatColors = ['#0EA5E9', '#E2E8F0', '#F59E0B', '#6366F1', '#10B981', '#EC4899', '#334155'];
    for (let p = 0; p < visibleCount; p++) {
      const frac = visibleCount > 1 ? p / (visibleCount - 1) : 0.5;
      const pzBase = isRightPlat ? sStart + 3.5 + frac * 48 : sEnd - 3.5 - frac * 48;
      const pz = pzBase + ((p % 3) - 1) * 0.45;
      const sway = Math.sin(timeMs * 0.002 + p * 1.7) * 0.05;
      const px = xTrackEdge + dirSign * (0.88 + ((p * 37) % 14) * 0.16) + sway;
      addItem(pz, px, 1.1, () => {
        const pFoot = cam.project(px, 0.34, pz);
        const pHead = cam.project(px, 1.98 + (p % 3) * 0.04, pz);
        if (!pFoot || !pHead) return;
        const ph = pFoot.y - pHead.y;
        if (ph > 4) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
          ctx.beginPath();
          ctx.ellipse(pFoot.x, pFoot.y, ph * 0.18, ph * 0.05, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#1E293B';
          ctx.fillRect(pFoot.x - ph * 0.11, pHead.y + ph * 0.58, ph * 0.09, ph * 0.42);
          ctx.fillRect(pFoot.x + ph * 0.02, pHead.y + ph * 0.58, ph * 0.09, ph * 0.42);
          ctx.fillStyle = coatColors[p % coatColors.length];
          ctx.beginPath();
          ctx.roundRect(pFoot.x - ph * 0.15, pHead.y + ph * 0.22, ph * 0.3, ph * 0.4, 2);
          ctx.fill();
          ctx.fillStyle = p % 4 === 0 ? '#8D5524' : '#FDBA74';
          ctx.beginPath();
          ctx.arc(pFoot.x, pHead.y + ph * 0.13, ph * 0.1, 0, Math.PI * 2);
          ctx.fill();
          if (rainIntensity > 0.35 && p % 2 === 0) {
            const umbColors = ['#0EA5E9', '#E11D48', '#1E293B', '#10B981'];
            ctx.fillStyle = umbColors[p % umbColors.length];
            ctx.beginPath();
            ctx.arc(pFoot.x, pHead.y + ph * 0.06, ph * 0.28, Math.PI, 0);
            ctx.fill();
          }
        }
      });
    }

    // (h) Repère lumineux de précision d'arrêt "ARRÊT 45m" en 3D épaisse (symétrie centrale)
    if (Math.abs(cam.camS - st.s) < 155) {
      const stopMarkS = isRightPlat ? sEnd - 6 : sStart + 6;
      const stopMarkX = xTrackEdge + dirSign * 0.32;
      addItem(stopMarkS, stopMarkX, 1.4, () => {
        const pTop = cam.project(stopMarkX, 1.55, stopMarkS);
        if (!pTop || pTop.scale * 0.56 < 2) return;
        this.drawWorldBox(
          ctx,
          cam,
          stopMarkX - 0.035,
          stopMarkX + 0.035,
          0.34,
          1.4,
          stopMarkS - 0.035,
          stopMarkS + 0.035,
          '#FACC15',
          '#CA8A04',
          '#FEF08A'
        );
        const depthHalf = 0.04;
        this.drawWorldBox(
          ctx,
          cam,
          stopMarkX - 0.28,
          stopMarkX + 0.28,
          1.4,
          1.7,
          stopMarkS - depthHalf,
          stopMarkS + depthHalf,
          '#0B1117',
          '#1E293B',
          '#334155',
          '#FACC15',
          0.9
        );
        const tex45 = this.getWorldSignTexture('PLAT:45M', 160, 88, (c, w, h) => {
          c.fillStyle = '#0B1117';
          c.fillRect(0, 0, w, h);
          c.strokeStyle = '#FACC15';
          c.lineWidth = 7;
          c.strokeRect(3, 3, w - 6, h - 6);
          c.fillStyle = '#FACC15';
          c.font = '800 48px "JetBrains Mono", monospace';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText('45m', w * 0.5, h * 0.52);
        });
        const faceS = cam.camS < stopMarkS ? stopMarkS - depthHalf - 0.005 : stopMarkS + depthHalf + 0.005;
        this.drawTexturedQuadCross(
          ctx,
          cam,
          tex45,
          faceS,
          stopMarkX - 0.28,
          stopMarkX + 0.28,
          1.4,
          1.7,
          1
        );
      });
    }

    // (i) Grand panneau d'identification T9 texturé en 3D en bout de quai (symétrie centrale stricte)
    const signZ = isRightPlat ? sEnd - 3.6 : sStart + 3.6;
    const signX0 = xTrackEdge + dirSign * 0.38;
    const signX1 = xTrackEdge + dirSign * 2.98;
    addItem(signZ, (signX0 + signX1) * 0.5, 2.4, () => {
      for (const pxPost of [signX0 + dirSign * 0.25, signX1 - dirSign * 0.25]) {
        this.drawWorldBox(
          ctx,
          cam,
          pxPost - 0.045,
          pxPost + 0.045,
          0.38,
          2.42,
          signZ - 0.045,
          signZ + 0.045,
          '#374151',
          '#1F2937',
          '#4B5563'
        );
      }
      const depthHalf = 0.06;
      this.drawWorldBox(
        ctx,
        cam,
        Math.min(signX0, signX1),
        Math.max(signX0, signX1),
        2.38,
        2.94,
        signZ - depthHalf,
        signZ + depthHalf,
        '#0F172A',
        '#1E293B',
        '#334155'
      );
      const signFaceS = cam.camS < signZ ? signZ - depthHalf - 0.006 : signZ + depthHalf + 0.006;
      this.drawTexturedQuadCross(
        ctx,
        cam,
        this.getStationBannerTexture(st.name, destinationLabel),
        signFaceS,
        signX0,
        signX1,
        2.38,
        2.94,
        4
      );
    });
  }

  private drawTerminusTurnoutRails(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    terminusS: number,
    diagonalActive: boolean,
    tiroirShuntOpen: boolean,
    branch2Active = false,
    includeTiroirCrossover = true
  ) {
    // 1. Aiguillage diagonal d'entrée (30m avant le quai -> début du quai : terminusS - 76 .. terminusS - 46) — NE PAS MODIFIER
    const steps = 10;
    const sStart = terminusS - 76;
    const sEnd = terminusS - 46;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = sStart + (i / steps) * (sEnd - sStart);
        const sb = sStart + ((i + 1) / steps) * (sEnd - sStart);
        const xa = evaluateDiagonalTurnoutX(sa, terminusS) + railOffset;
        const xb = evaluateDiagonalTurnoutX(sb, terminusS) + railOffset;
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          diagonalActive ? '#E2E8F0' : '#94A3B8',
          diagonalActive ? 2.6 : 1.9
        );
      }
    }
    // Boîtier moteur d'aiguillage au sol
    const mot = cam.project(1.35, 0.14, sStart);
    if (mot) {
      const mw = mot.scale * 0.35;
      if (mw >= 1.5) {
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(mot.x - mw * 0.5, mot.y - mw * 0.5, mw, mw * 0.7);
      }
    }

    if (!includeTiroirCrossover) return;

    // 2. Crossover de sortie du tiroir (zone commune terminusS + 42 -> Voie 2 départ terminusS + 6)
    const cStart = terminusS + 6;
    const cEnd = terminusS + 42;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = cStart + (i / steps) * (cEnd - cStart);
        const sb = cStart + ((i + 1) / steps) * (cEnd - cStart);
        const xa = evaluateTiroirCrossoverX(sa, terminusS) + railOffset;
        const xb = evaluateTiroirCrossoverX(sb, terminusS) + railOffset;
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          tiroirShuntOpen ? '#FBBF24' : '#EF4444',
          tiroirShuntOpen ? 2.8 : 2.1
        );
      }
    }
    // Aiguillage physique du tiroir (moteur au sol + lanterne d'occupation de la voie de départ)
    const motTiroir = cam.project(1.35, 0.14, cEnd);
    if (motTiroir) {
      const mw = motTiroir.scale * 0.42;
      if (mw >= 1.5) {
        ctx.fillStyle = tiroirShuntOpen ? '#F59E0B' : '#DC2626';
        ctx.fillRect(motTiroir.x - mw * 0.5, motTiroir.y - mw * 0.5, mw, mw * 0.75);
        ctx.fillStyle = tiroirShuntOpen ? '#22C55E' : '#EF4444';
        ctx.beginPath();
        ctx.arc(motTiroir.x, motTiroir.y - mw * 0.55, Math.max(1.8, mw * 0.34), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Faisceau en Y vers Tiroir parallèle gauche (Branche 2 : terminusS + 52 .. +86)
    const yStart = terminusS + 52;
    const yEnd = terminusS + 86;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = yStart + (i / steps) * (yEnd - yStart);
        const sb = yStart + ((i + 1) / steps) * (yEnd - yStart);
        const xa = evaluateTerminusTiroirBranchX(sa, terminusS, 2) + railOffset;
        const xb = evaluateTerminusTiroirBranchX(sb, terminusS, 2) + railOffset;
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          branch2Active ? '#FBBF24' : '#94A3B8',
          branch2Active ? 2.6 : 1.9
        );
      }
    }
    const motY = cam.project(-0.95, 0.14, yStart);
    if (motY) {
      const mw = motY.scale * 0.38;
      if (mw >= 1.5) {
        ctx.fillStyle = branch2Active ? '#F59E0B' : '#334155';
        ctx.fillRect(motY.x - mw * 0.5, motY.y - mw * 0.5, mw, mw * 0.75);
        ctx.fillStyle = branch2Active ? '#F97316' : '#22C55E';
        ctx.beginPath();
        ctx.arc(motY.x, motY.y - mw * 0.55, Math.max(1.8, mw * 0.34), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawOriginTurnoutRails(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    originS: number,
    diagonalActive: boolean,
    tiroirShuntOpen: boolean,
    includeTiroirCrossover = true,
    branch2Active = false
  ) {
    const steps = 10;
    // 1. Aiguillage diagonal d'entrée à l'origine (Voie 2 arrivée -> Voie 1 départ : originS + 54 .. originS + 24) — NE PAS MODIFIER
    const dStart = originS + 24;
    const dEnd = originS + 54;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = dStart + (i / steps) * (dEnd - dStart);
        const sb = dStart + ((i + 1) / steps) * (dEnd - dStart);
        const xa = evaluateOriginDiagonalTurnoutX(sa, originS) + railOffset;
        const xb = evaluateOriginDiagonalTurnoutX(sb, originS) + railOffset;
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          diagonalActive ? '#E2E8F0' : '#94A3B8',
          diagonalActive ? 2.6 : 1.9
        );
      }
    }
    const motDiag = cam.project(-2.25, 0.14, dEnd);
    if (motDiag) {
      const mw = motDiag.scale * 0.35;
      if (mw >= 1.5) {
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(motDiag.x - mw * 0.5, motDiag.y - mw * 0.5, mw, mw * 0.7);
      }
    }

    if (!includeTiroirCrossover) return;

    // 2. Crossover de sortie du tiroir origine (zone commune originS - 96 -> Voie 1 départ originS - 60)
    const cStart = originS - 96;
    const cEnd = originS - 60;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = cStart + (i / steps) * (cEnd - cStart);
        const sb = cStart + ((i + 1) / steps) * (cEnd - cStart);
        const xa = evaluateOriginTiroirCrossoverX(sa, originS) + railOffset;
        const xb = evaluateOriginTiroirCrossoverX(sb, originS) + railOffset;
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          tiroirShuntOpen ? '#FBBF24' : '#EF4444',
          tiroirShuntOpen ? 2.8 : 2.1
        );
      }
    }
    const motOrig = cam.project(-2.25, 0.14, cStart);
    if (motOrig) {
      const mw = motOrig.scale * 0.42;
      if (mw >= 1.5) {
        ctx.fillStyle = tiroirShuntOpen ? '#F59E0B' : '#DC2626';
        ctx.fillRect(motOrig.x - mw * 0.5, motOrig.y - mw * 0.5, mw, mw * 0.75);
        ctx.fillStyle = tiroirShuntOpen ? '#22C55E' : '#EF4444';
        ctx.beginPath();
        ctx.arc(motOrig.x, motOrig.y - mw * 0.55, Math.max(1.8, mw * 0.34), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Faisceau en Y vers Tiroir parallèle droit (Branche 2 : originS - 106 .. -140)
    const yEnd = originS - 106;
    const yStart = originS - 140;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = yStart + (i / steps) * (yEnd - yStart);
        const sb = yStart + ((i + 1) / steps) * (yEnd - yStart);
        const xa = evaluateOriginTiroirBranchX(sa, originS, 2) + railOffset;
        const xb = evaluateOriginTiroirBranchX(sb, originS, 2) + railOffset;
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          branch2Active ? '#FBBF24' : '#94A3B8',
          branch2Active ? 2.6 : 1.9
        );
      }
    }
    const motOrigY = cam.project(-2.55, 0.14, yEnd);
    if (motOrigY) {
      const mw = motOrigY.scale * 0.38;
      if (mw >= 1.5) {
        ctx.fillStyle = branch2Active ? '#F59E0B' : '#334155';
        ctx.fillRect(motOrigY.x - mw * 0.5, motOrigY.y - mw * 0.5, mw, mw * 0.75);
        ctx.fillStyle = branch2Active ? '#F97316' : '#22C55E';
        ctx.beginPath();
        ctx.arc(motOrigY.x, motOrigY.y - mw * 0.55, Math.max(1.8, mw * 0.34), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawTerminusSwitchSignal(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sw: TerminusSwitchSignal,
    xPos = 2.25,
    faceDir: 1 | -1 = -1
  ) {
    const mastTop = cam.project(xPos, 3.35, sw.s);
    if (!mastTop || mastTop.scale * 0.66 < 2) return;

    const hw = 0.33;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - 0.065,
      xPos + 0.065,
      0.02,
      3.35 - hw,
      sw.s - 0.065,
      sw.s + 0.065,
      '#94A3B8',
      '#64748B',
      '#CBD5E1'
    );

    const depthHalf = 0.12;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      3.35 - hw,
      3.35 + hw,
      sw.s - depthHalf,
      sw.s + depthHalf,
      '#090D12',
      '#1E293B',
      '#334155',
      '#94A3B8',
      1.1
    );

    const frontFacing = this.isSignalFrontFacing(cam, sw.s, faceDir);
    if (!frontFacing) return;

    const faceS = sw.s + faceDir * (depthHalf + 0.006);
    const aspectColor =
      sw.aspect === 'RED_HORIZONTAL'
        ? '#EF4444'
        : sw.aspect === 'GREEN_VERTICAL'
          ? '#22C55E'
          : '#F97316';
    const aspectGlow =
      sw.aspect === 'RED_HORIZONTAL'
        ? 'rgba(239, 68, 68, 0.28)'
        : sw.aspect === 'GREEN_VERTICAL'
          ? 'rgba(34, 197, 94, 0.28)'
          : 'rgba(249, 115, 22, 0.28)';
    const barHalf = hw * 0.64;
    const diagSign = faceDir === -1 ? -1 : 1;
    const pA =
      sw.aspect === 'RED_HORIZONTAL'
        ? cam.projectRaw(xPos - barHalf, 3.35, faceS)
        : sw.aspect === 'GREEN_VERTICAL'
          ? cam.projectRaw(xPos, 3.35 - barHalf, faceS)
          : cam.projectRaw(xPos - diagSign * barHalf * 0.85, 3.35 - barHalf * 0.85, faceS);
    const pB =
      sw.aspect === 'RED_HORIZONTAL'
        ? cam.projectRaw(xPos + barHalf, 3.35, faceS)
        : sw.aspect === 'GREEN_VERTICAL'
          ? cam.projectRaw(xPos, 3.35 + barHalf, faceS)
          : cam.projectRaw(xPos + diagSign * barHalf * 0.85, 3.35 + barHalf * 0.85, faceS);
    const boxPx = mastTop.scale * hw * 2;
    this.drawClippedLine(ctx, cam, pA, pB, aspectGlow, Math.max(2.6, boxPx * 0.34));
    this.drawClippedLine(ctx, cam, pA, pB, aspectColor, Math.max(1.2, boxPx * 0.16));
  }

  private drawTiroirShuntSignal(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sPos: number,
    shuntOpen: boolean,
    xPos = -1.95,
    faceDir: 1 | -1 = 1,
    branchTag = 'AIG'
  ) {
    const mastTop = cam.project(xPos, 2.35, sPos);
    if (!mastTop || mastTop.scale * 0.78 < 2) return;

    const hw = 0.39;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - 0.06,
      xPos + 0.06,
      0.03,
      2.35 - hw,
      sPos - 0.06,
      sPos + 0.06,
      '#64748B',
      '#475569',
      '#94A3B8'
    );

    const depthHalf = 0.12;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      2.35 - hw,
      2.35 + hw,
      sPos - depthHalf,
      sPos + depthHalf,
      '#090D12',
      '#1E293B',
      '#334155',
      '#94A3B8',
      1.1
    );

    const tagDepthHalf = 0.06;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - 0.56,
      xPos + 0.56,
      2.35 - hw - 0.36,
      2.35 - hw - 0.04,
      sPos - tagDepthHalf,
      sPos + tagDepthHalf,
      '#0F172A',
      '#1E293B',
      '#334155'
    );

    const frontFacing = this.isSignalFrontFacing(cam, sPos, faceDir);
    if (!frontFacing) return;

    const faceS = sPos + faceDir * (depthHalf + 0.006);
    const barHalf = hw * 0.62;
    const pA = shuntOpen
      ? cam.projectRaw(xPos - barHalf * 0.85, 2.35 - barHalf * 0.85, faceS)
      : cam.projectRaw(xPos - barHalf, 2.35, faceS);
    const pB = shuntOpen
      ? cam.projectRaw(xPos + barHalf * 0.85, 2.35 + barHalf * 0.85, faceS)
      : cam.projectRaw(xPos + barHalf, 2.35, faceS);
    const boxPx = mastTop.scale * hw * 2;
    this.drawClippedLine(
      ctx,
      cam,
      pA,
      pB,
      shuntOpen ? 'rgba(249, 115, 22, 0.28)' : 'rgba(239, 68, 68, 0.28)',
      Math.max(2.6, boxPx * 0.34)
    );
    this.drawClippedLine(
      ctx,
      cam,
      pA,
      pB,
      shuntOpen ? '#F97316' : '#EF4444',
      Math.max(1.4, boxPx * 0.16)
    );

    const tagKey = `SHUNT:${branchTag}:${shuntOpen ? 1 : 0}`;
    const tagTex = this.getWorldSignTexture(tagKey, 192, 56, (c, w, h) => {
      c.fillStyle = '#0F172A';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = shuntOpen ? '#F59E0B' : '#EF4444';
      c.lineWidth = 4;
      c.strokeRect(2, 2, w - 4, h - 4);
      c.fillStyle = shuntOpen ? '#FDE047' : '#FCA5A5';
      c.font = '800 24px "JetBrains Mono", monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(shuntOpen ? `${branchTag} · LIBRE` : `${branchTag} · FERMÉ`, w * 0.5, h * 0.54, w - 12);
    });
    const tagFaceS = sPos + faceDir * (tagDepthHalf + 0.006);
    this.drawTexturedQuadCross(
      ctx,
      cam,
      tagTex,
      tagFaceS,
      xPos - 0.56,
      xPos + 0.56,
      2.35 - hw - 0.36,
      2.35 - hw - 0.04,
      1
    );
  }

  private drawTiroirEntrySignal(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sPos: number,
    aspect: TerminusSwitchAspect,
    xPos = 1.65,
    faceDir: 1 | -1 = -1
  ) {
    const mastTop = cam.project(xPos, 2.55, sPos);
    if (!mastTop || mastTop.scale * 0.8 < 2) return;

    const hw = 0.4;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - 0.06,
      xPos + 0.06,
      0.03,
      2.55 - hw,
      sPos - 0.06,
      sPos + 0.06,
      '#64748B',
      '#475569',
      '#94A3B8'
    );

    const depthHalf = 0.12;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      2.55 - hw,
      2.55 + hw,
      sPos - depthHalf,
      sPos + depthHalf,
      '#090D12',
      '#1E293B',
      '#334155',
      '#94A3B8',
      1.1
    );

    const tagDepthHalf = 0.06;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - 0.64,
      xPos + 0.64,
      2.55 - hw - 0.36,
      2.55 - hw - 0.04,
      sPos - tagDepthHalf,
      sPos + tagDepthHalf,
      '#0F172A',
      '#1E293B',
      '#334155'
    );

    const frontFacing = this.isSignalFrontFacing(cam, sPos, faceDir);
    if (!frontFacing) return;

    const faceS = sPos + faceDir * (depthHalf + 0.006);
    const isGreen = aspect === 'GREEN_VERTICAL';
    const isOrange = aspect === 'ORANGE_DIAGONAL';
    const barHalf = hw * 0.64;
    const diagSign = faceDir === -1 ? -1 : 1;
    const pA = isGreen
      ? cam.projectRaw(xPos, 2.55 - barHalf, faceS)
      : isOrange
        ? cam.projectRaw(xPos - diagSign * barHalf * 0.85, 2.55 - barHalf * 0.85, faceS)
        : cam.projectRaw(xPos - barHalf, 2.55, faceS);
    const pB = isGreen
      ? cam.projectRaw(xPos, 2.55 + barHalf, faceS)
      : isOrange
        ? cam.projectRaw(xPos + diagSign * barHalf * 0.85, 2.55 + barHalf * 0.85, faceS)
        : cam.projectRaw(xPos + barHalf, 2.55, faceS);
    const boxPx = mastTop.scale * hw * 2;
    this.drawClippedLine(
      ctx,
      cam,
      pA,
      pB,
      isGreen ? 'rgba(52, 211, 153, 0.30)' : isOrange ? 'rgba(249, 115, 22, 0.30)' : 'rgba(239, 68, 68, 0.30)',
      Math.max(2.6, boxPx * 0.34)
    );
    this.drawClippedLine(
      ctx,
      cam,
      pA,
      pB,
      isGreen ? '#34D399' : isOrange ? '#F97316' : '#EF4444',
      Math.max(1.4, boxPx * 0.17)
    );

    const tagTex = this.getWorldSignTexture(`TENTRY:${aspect}`, 208, 56, (c, w, h) => {
      c.fillStyle = '#0F172A';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = isGreen ? '#10B981' : isOrange ? '#F97316' : '#EF4444';
      c.lineWidth = 4;
      c.strokeRect(2, 2, w - 4, h - 4);
      c.fillStyle = isGreen ? '#6EE7B7' : isOrange ? '#FDBA74' : '#FCA5A5';
      c.font = '800 22px "JetBrains Mono", monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(
        isGreen ? 'TIROIR · T1' : isOrange ? 'TIROIR · T2' : 'TIROIR · OCCUPÉ',
        w * 0.5,
        h * 0.54,
        w - 12
      );
    });
    const tagFaceS = sPos + faceDir * (tagDepthHalf + 0.006);
    this.drawTexturedQuadCross(
      ctx,
      cam,
      tagTex,
      tagFaceS,
      xPos - 0.64,
      xPos + 0.64,
      2.55 - hw - 0.36,
      2.55 - hw - 0.04,
      1
    );
  }

  private drawBufferStop(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sBuf: number,
    centerX: number,
    timeMs: number
  ) {
    const pulse = 0.55 + 0.45 * Math.sin(timeMs * 0.0045);
    const pAnchor = cam.project(centerX, 0.5, sBuf);
    if (!pAnchor) return;

    this.drawWorldBox(
      ctx,
      cam,
      centerX - 1.0,
      centerX + 1.0,
      0.04,
      1.02,
      sBuf - 0.45,
      sBuf + 0.45,
      '#DC2626',
      '#991B1B',
      '#B91C1C',
      '#FACC15',
      1.2
    );
    this.drawWorldBox(
      ctx,
      cam,
      centerX - 1.08,
      centerX + 1.08,
      0.76,
      0.98,
      sBuf - 0.5,
      sBuf + 0.5,
      '#DC2626',
      '#991B1B',
      '#FACC15'
    );
    for (const bx of [centerX - 0.54, centerX + 0.54]) {
      this.drawWorldBox(
        ctx,
        cam,
        bx - 0.14,
        bx + 0.14,
        0.44,
        0.68,
        sBuf - 0.58,
        sBuf + 0.58,
        '#1E293B',
        '#0F172A',
        '#334155'
      );
    }

    const lampFaceS = cam.camS < sBuf ? sBuf - 0.51 : sBuf + 0.51;
    const lampL = cam.project(centerX - 0.42, 0.87, lampFaceS);
    const lampR = cam.project(centerX + 0.42, 0.87, lampFaceS);
    if (lampL && lampR) {
      const r = Math.max(1.2, lampL.scale * 0.12);
      ctx.fillStyle = pulse > 0.35 ? '#FF3B30' : '#7F1D1D';
      ctx.beginPath();
      ctx.arc(lampL.x, lampL.y, r, 0, Math.PI * 2);
      ctx.arc(lampR.x, lampR.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private pushTerminusSceneryToItems(
    items: { dist: number; draw: () => void }[],
    maxDrawDist: number,
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    st: RouteStation,
    isDestinationTerminus: boolean,
    timeMs: number
  ) {
    const isOrly = st.id === 'aeroport-orly-t4';
    const pulse = 0.55 + 0.45 * Math.sin(timeMs * 0.0045);
    const pushTermItem = (worldS: number, worldX: number, worldY: number, draw: () => void, bias = 0) => {
      const p = cam.projectRaw(worldX, worldY, worldS);
      if (p.rz < -65 || p.rz > maxDrawDist + 120) return;
      items.push({ dist: p.rz + bias, draw });
    };

    if (isOrly) {
      const sPlane = st.s + 55;
      const planeCycle = (timeMs * 0.00009) % 1;
      const planeX = -32 + planeCycle * 64;
      const planeY = 12 + planeCycle * 8;
      pushTermItem(sPlane, planeX, planeY, () => {
        const pPlane = cam.project(planeX, planeY, sPlane);
        if (pPlane) {
          const ps = pPlane.scale * 1.4;
          if (ps >= 2) {
            ctx.save();
            ctx.translate(pPlane.x, pPlane.y);
            ctx.rotate(-0.14);
            ctx.fillStyle = '#F8FAFC';
            ctx.beginPath();
            ctx.ellipse(0, 0, ps * 1.1, ps * 0.2, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#0284C7';
            ctx.beginPath();
            ctx.moveTo(-ps * 0.9, 0);
            ctx.lineTo(-ps * 1.25, -ps * 0.5);
            ctx.lineTo(-ps * 0.7, 0);
            ctx.fill();
            ctx.fillStyle = '#CBD5E1';
            ctx.beginPath();
            ctx.moveTo(ps * 0.2, 0);
            ctx.lineTo(-ps * 0.4, ps * 0.48);
            ctx.lineTo(-ps * 0.15, 0);
            ctx.fill();
            if (Math.sin(timeMs * 0.01) > 0.2) {
              ctx.fillStyle = '#EF4444';
              ctx.beginPath();
              ctx.arc(0, ps * 0.22, Math.max(1, ps * 0.09), 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }
        }
      });

      const sTower = st.s + 26;
      pushTermItem(sTower, 17.5, 6, () => {
        this.drawWorldBox(
          ctx,
          cam,
          16.95,
          18.05,
          0,
          13.5,
          sTower - 0.55,
          sTower + 0.55,
          '#475569',
          '#334155',
          '#64748B'
        );
        this.drawWorldBox(
          ctx,
          cam,
          16.2,
          18.8,
          13.5,
          16.2,
          sTower - 1.3,
          sTower + 1.3,
          '#0F172A',
          '#1E293B',
          '#334155',
          '#38BDF8',
          1.1
        );
        const tCab = cam.project(17.5, 16.2, sTower);
        if (tCab) {
          const tw = tCab.scale * 1.6;
          const radSpan = Math.max(2, tw * 0.75 * Math.cos(timeMs * 0.003));
          ctx.strokeStyle = '#E2E8F0';
          ctx.lineWidth = Math.max(1, tw * 0.14);
          ctx.beginPath();
          ctx.moveTo(tCab.x - radSpan, tCab.y - 4);
          ctx.lineTo(tCab.x + radSpan, tCab.y - 4);
          ctx.stroke();

          ctx.fillStyle = pulse > 0.6 ? '#EF4444' : '#7F1D1D';
          ctx.beginPath();
          ctx.arc(tCab.x, tCab.y - 8, Math.max(1.2, tw * 0.12), 0, Math.PI * 2);
          ctx.fill();
        }
      });

      const sTerm = st.s + 8;
      pushTermItem(sTerm, 10.7, 3.2, () => {
        this.drawWorldBox(
          ctx,
          cam,
          5.6,
          15.8,
          0.2,
          6.4,
          sTerm,
          sTerm + 7.5,
          '#1E293B',
          '#0F172A',
          '#334155'
        );
        const glassS = cam.camS < sTerm ? sTerm - 0.01 : sTerm + 7.51;
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(6.2, 1.15, glassS),
            cam.projectRaw(15.2, 1.15, glassS),
            cam.projectRaw(15.2, 4.65, glassS),
            cam.projectRaw(6.2, 4.65, glassS),
          ],
          'rgba(56, 189, 248, 0.35)'
        );
        const termTex = this.getWorldSignTexture('TERM:ORLY4', 512, 84, (c, w, h) => {
          c.fillStyle = '#0EA5E9';
          c.fillRect(0, 0, w, h);
          c.fillStyle = '#FFFFFF';
          c.font = '800 38px "Outfit", sans-serif';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText('AÉROPORT ORLY 4 · T9', w * 0.5, h * 0.52);
        });
        this.drawTexturedQuadCross(ctx, cam, termTex, glassS, 5.6, 15.8, 5.3, 6.4, 2);
      });
    } else if (st.id === 'place-ditalie') {
      const sMon = isDestinationTerminus ? st.s + 24 : st.s - 22;
      const monX = 11.4;
      pushTermItem(sMon, monX, 3.0, () => {
        const bBase = cam.project(monX, 0.14, sMon);
        if (bBase && bBase.rz > 2) {
          const mScale = bBase.scale;
          const basinW = mScale * 4.2;
          if (basinW >= 4) {
            ctx.fillStyle = '#64748B';
            ctx.beginPath();
            ctx.ellipse(bBase.x, bBase.y, basinW * 0.56, Math.max(2, basinW * 0.16), 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#0EA5E9';
            ctx.beginPath();
            ctx.ellipse(bBase.x, bBase.y - Math.max(1, basinW * 0.03), basinW * 0.44, Math.max(1.5, basinW * 0.11), 0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        this.drawWorldBox(
          ctx,
          cam,
          monX - 0.58,
          monX + 0.58,
          0.14,
          10.75,
          sMon - 0.58,
          sMon + 0.58,
          '#D6CFC4',
          '#B8B0A4',
          '#E7E0D5'
        );
        this.drawWorldBox(
          ctx,
          cam,
          monX - 0.82,
          monX + 0.82,
          10.75,
          11.25,
          sMon - 0.82,
          sMon + 0.82,
          '#78716C',
          '#57534E',
          '#A8A29E'
        );
        const colTop = cam.project(monX, 11.55, sMon);
        if (colTop && colTop.scale * 0.52 > 1.5) {
          ctx.fillStyle = '#B45309';
          ctx.beginPath();
          ctx.arc(colTop.x, colTop.y, colTop.scale * 0.52, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      const sMetro = isDestinationTerminus ? st.s + 10 : st.s - 12;
      pushTermItem(sMetro, 8.0, 1.0, () => {
        this.drawWorldBox(
          ctx,
          cam,
          6.8,
          9.5,
          0.02,
          0.16,
          sMetro,
          sMetro + 4.8,
          '#0F172A',
          '#1E293B',
          '#334155'
        );
        this.drawWorldBox(
          ctx,
          cam,
          6.45 - 0.055,
          6.45 + 0.055,
          0.04,
          2.1,
          sMetro - 0.055,
          sMetro + 0.055,
          '#475569',
          '#334155',
          '#64748B'
        );
        this.drawWorldBox(
          ctx,
          cam,
          6.45 - 0.25,
          6.45 + 0.25,
          2.1,
          2.6,
          sMetro - 0.05,
          sMetro + 0.05,
          '#1E293B',
          '#334155',
          '#475569',
          '#FACC15',
          1.0
        );
        const poleTop = cam.project(6.45, 2.35, sMetro);
        if (poleTop) {
          const mr = poleTop.scale * 0.25;
          if (mr >= 6.5) {
            ctx.fillStyle = '#FACC15';
            ctx.font = `800 ${Math.round(mr * 1.15)}px "Outfit", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('M', poleTop.x, poleTop.y + 0.5);
          }
        }
      });
    } else {
      const sMetro = isDestinationTerminus ? st.s + 10 : st.s - 20;
      pushTermItem(sMetro, 7.8, 1.0, () => {
        this.drawWorldBox(
          ctx,
          cam,
          6.6,
          9.4,
          0.02,
          0.16,
          sMetro,
          sMetro + 4.8,
          '#0F172A',
          '#1E293B',
          '#334155'
        );
        this.drawWorldBox(
          ctx,
          cam,
          6.35 - 0.055,
          6.35 + 0.055,
          0.04,
          2.02,
          sMetro - 0.055,
          sMetro + 0.055,
          '#475569',
          '#334155',
          '#64748B'
        );
        this.drawWorldBox(
          ctx,
          cam,
          6.35 - 0.24,
          6.35 + 0.24,
          2.01,
          2.49,
          sMetro - 0.05,
          sMetro + 0.05,
          '#1E293B',
          '#334155',
          '#475569',
          '#FACC15',
          1.0
        );
        const poleTop = cam.project(6.35, 2.25, sMetro);
        if (poleTop) {
          const mr = poleTop.scale * 0.24;
          if (mr >= 6.5) {
            ctx.fillStyle = '#FACC15';
            ctx.font = `800 ${Math.round(mr * 1.15)}px "Outfit", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('M', poleTop.x, poleTop.y + 0.5);
          }
        }
      });
    }

    if (isDestinationTerminus && st.id === 'place-ditalie') {
      pushTermItem(st.s + 158, 0, 0.5, () => this.drawBufferStop(ctx, cam, st.s + 158, 0, timeMs));
    }
  }

  private drawOrlyDepotSignal(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sig: OrlyDepotSignal,
    xPos: number,
    faceDir: 1 | -1
  ) {
    const mastTop = cam.project(xPos, 2.85, sig.s);
    if (!mastTop || mastTop.scale * 0.72 < 2) return;

    const hw = 0.36;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - 0.06,
      xPos + 0.06,
      0.03,
      2.85 - hw,
      sig.s - 0.06,
      sig.s + 0.06,
      '#64748B',
      '#475569',
      '#94A3B8'
    );

    const depthHalf = 0.12;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      2.85 - hw,
      2.85 + hw,
      sig.s - depthHalf,
      sig.s + depthHalf,
      '#090D12',
      '#1E293B',
      '#334155',
      '#94A3B8',
      1.1
    );

    const tagDepthHalf = 0.06;
    this.drawWorldBox(
      ctx,
      cam,
      xPos - 0.64,
      xPos + 0.64,
      2.85 - hw - 0.36,
      2.85 - hw - 0.04,
      sig.s - tagDepthHalf,
      sig.s + tagDepthHalf,
      '#0F172A',
      '#1E293B',
      '#334155'
    );

    const frontFacing = this.isSignalFrontFacing(cam, sig.s, faceDir);
    if (!frontFacing) return;

    const faceS = sig.s + faceDir * (depthHalf + 0.006);
    const isDepot = sig.aspect === 'TO_DEPOT';
    const isLine = sig.aspect === 'TO_LINE';
    const aspectColor = isDepot ? '#F97316' : isLine ? '#22C55E' : '#EF4444';
    const aspectGlow = isDepot
      ? 'rgba(249, 115, 22, 0.30)'
      : isLine
        ? 'rgba(34, 197, 94, 0.30)'
        : 'rgba(239, 68, 68, 0.30)';
    const barHalf = hw * 0.64;
    const pA = isDepot
      ? cam.projectRaw(xPos + (faceDir === -1 ? -1 : 1) * barHalf * 0.85, 2.85 - barHalf * 0.85, faceS)
      : isLine
        ? cam.projectRaw(xPos, 2.85 - barHalf, faceS)
        : cam.projectRaw(xPos - barHalf, 2.85, faceS);
    const pB = isDepot
      ? cam.projectRaw(xPos + (faceDir === -1 ? 1 : -1) * barHalf * 0.85, 2.85 + barHalf * 0.85, faceS)
      : isLine
        ? cam.projectRaw(xPos, 2.85 + barHalf, faceS)
        : cam.projectRaw(xPos + barHalf, 2.85, faceS);
    const boxPx = mastTop.scale * hw * 2;
    this.drawClippedLine(ctx, cam, pA, pB, aspectGlow, Math.max(2.6, boxPx * 0.34));
    this.drawClippedLine(ctx, cam, pA, pB, aspectColor, Math.max(1.4, boxPx * 0.17));

    const tagTex = this.getWorldSignTexture(`DEPOT:${sig.aspect}`, 208, 56, (c, w, h) => {
      c.fillStyle = '#0F172A';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = aspectColor;
      c.lineWidth = 4;
      c.strokeRect(2, 2, w - 4, h - 4);
      c.fillStyle = isDepot ? '#FDBA74' : isLine ? '#86EFAC' : '#FCA5A5';
      c.font = '800 22px "JetBrains Mono", monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(isDepot ? 'DÉPÔT T9' : isLine ? 'TIROIR' : 'OCCUPÉ', w * 0.5, h * 0.54, w - 12);
    });
    const tagFaceS = sig.s + faceDir * (tagDepthHalf + 0.006);
    this.drawTexturedQuadCross(
      ctx,
      cam,
      tagTex,
      tagFaceS,
      xPos - 0.64,
      xPos + 0.64,
      2.85 - hw - 0.36,
      2.85 - hw - 0.04,
      1
    );
  }

  private drawOrlyDepotYard(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    engine: TramSimulationEngine,
    _timeMs: number,
    daylight: number
  ) {
    const isSB = engine.direction === 'SOUTHBOUND';
    const dayFactor = 0.28 + daylight * 0.72;
    const trackCx = isSB ? 4.0 : -7.6;
    const sideShift = isSB ? 4.4 : -4.4; // voie atelier parallèle
    const hallLeft = Math.min(trackCx, trackCx + sideShift) - 2.6;
    const hallRight = Math.max(trackCx, trackCx + sideShift) + 2.6;
    const sPortal = isSB ? engine.routeLengthM + 434 : -484;
    const sRear = isSB ? engine.routeLengthM + 524 : -574;
    const sFar = isSB ? sRear : sPortal;
    const sNear = isSB ? sPortal : sRear;

    // Dalle béton de l'atelier du Dépôt T9 d'Orly
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(hallLeft - 1.5, 0.036, sFar),
        cam.projectRaw(hallRight + 1.5, 0.036, sFar),
        cam.projectRaw(hallRight + 1.5, 0.036, sNear),
        cam.projectRaw(hallLeft - 1.5, 0.036, sNear),
      ],
      this.shadeHex('#334155', dayFactor)
    );

    // Voie de garage parallèle à l'intérieur du dépôt
    const stabledCx = trackCx + sideShift;
    for (const rOff of [-0.72, 0.72]) {
      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(stabledCx + rOff, 0.055, sNear),
        cam.projectRaw(stabledCx + rOff, 0.055, sFar),
        '#94A3B8',
        1.8
      );
    }

    // Rame Citadis garée en maintenance sur la voie voisine
    const stabledNearS = isSB ? engine.routeLengthM + 446 : -496;
    const stabledFarS = isSB ? engine.routeLengthM + 491 : -541;
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(stabledCx - 1.32, 3.35, stabledFarS),
        cam.projectRaw(stabledCx + 1.32, 3.35, stabledFarS),
        cam.projectRaw(stabledCx + 1.32, 0.32, stabledNearS),
        cam.projectRaw(stabledCx - 1.32, 0.32, stabledNearS),
      ],
      this.shadeHex('#CBD5E1', dayFactor * 0.9)
    );
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(stabledCx - 1.05, 2.75, stabledNearS),
        cam.projectRaw(stabledCx + 1.05, 2.75, stabledNearS),
        cam.projectRaw(stabledCx + 1.05, 1.05, stabledNearS),
        cam.projectRaw(stabledCx - 1.05, 1.05, stabledNearS),
      ],
      '#0F172A'
    );

    // Murs latéraux et toiture de la halle de maintenance
    const roofH = 6.9;
    const wallCol = this.shadeHex('#1E293B', dayFactor);
    const roofCol = this.shadeHex('#0F172A', dayFactor);
    for (const wx of [hallLeft, hallRight]) {
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wx, roofH, sFar),
          cam.projectRaw(wx, roofH, sNear),
          cam.projectRaw(wx, 0.04, sNear),
          cam.projectRaw(wx, 0.04, sFar),
        ],
        wallCol
      );
    }
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(hallLeft, roofH, sFar),
        cam.projectRaw(hallRight, roofH, sFar),
        cam.projectRaw(hallRight, roofH, sNear),
        cam.projectRaw(hallLeft, roofH, sNear),
      ],
      roofCol
    );

    // Bandeau lumineux 3D fixe d'entrée "DÉPÔT T9 · ORLY" au portail
    const depotSignTex = this.getWorldSignTexture('DEPOT:PORTAL', 512, 104, (c, w, h) => {
      c.fillStyle = '#0F172A';
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#0EA5E9';
      c.fillRect(0, h * 0.78, w, h * 0.22);
      c.fillStyle = '#F8FAFC';
      c.font = '800 42px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('DÉPÔT T9 · ORLY', w * 0.5, h * 0.42);
    });
    this.drawTexturedQuadCross(ctx, cam, depotSignTex, sPortal, hallLeft, hallRight, 5.2, roofH, 2);
  }

  /**
   * Rendu haute-fidélité de la rame Citadis 405 du joueur en mode marche (extérieur & intérieur 7 caisses)
   */
  private buildPlayerCenterXLookup(engine: TramSimulationEngine): (worldS: number) => number {
    const { tram } = engine;
    const terminusS = engine.getActiveTerminusS();
    return (worldS: number): number => {
      if (
        engine.direction === 'SOUTHBOUND' &&
        !tram.onDepartureTrack &&
        worldS >= engine.routeLengthM + 165 &&
        (engine.orlyDepotSignal?.aspect === 'TO_DEPOT' || tram.s > engine.routeLengthM + 168)
      ) {
        return evaluateOrlyDepotBranchX(worldS, engine.routeLengthM, 'SOUTHBOUND');
      }
      if (
        engine.direction === 'NORTHBOUND' &&
        !tram.onDepartureTrack &&
        worldS <= -215 &&
        (engine.orlyDepotSignal?.aspect === 'TO_DEPOT' || tram.s < -220)
      ) {
        return evaluateOrlyDepotBranchX(worldS, 0, 'NORTHBOUND');
      }
      if (Math.abs(tram.lateralX - tram.tailLateralX) < 0.04) {
        return tram.lateralX;
      }
      if (tram.activeCab === 'A') {
        if (tram.s <= -40) {
          if ((tram.tiroirBranch ?? 1) === 2 && worldS <= -102 && !tram.onDepartureTrack) {
            return evaluateOriginTiroirBranchX(worldS, 0, 2);
          }
          return evaluateOriginTiroirCrossoverX(worldS, 0);
        }
        if ((tram.tiroirBranch ?? 1) === 2 && worldS >= terminusS + 48 && !tram.onDepartureTrack) {
          return evaluateTerminusTiroirBranchX(worldS, terminusS, 2);
        }
        return evaluateDiagonalTurnoutX(worldS, terminusS);
      }
      if (tram.onDepartureTrack && tram.s <= 60) {
        return evaluateOriginDiagonalTurnoutX(worldS, 0);
      }
      if (tram.s <= -40 && (tram.tiroirBranch ?? 1) === 2 && worldS <= -102 && !tram.onDepartureTrack) {
        return evaluateOriginTiroirBranchX(worldS, 0, 2);
      }
      if ((tram.tiroirBranch ?? 1) === 2 && worldS >= terminusS + 48 && !tram.onDepartureTrack) {
        return evaluateTerminusTiroirBranchX(worldS, terminusS, 2);
      }
      return evaluateTiroirCrossoverX(worldS, terminusS);
    };
  }

  private drawPlayerCitadis405(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    engine: TramSimulationEngine,
    timeMs: number,
    forceExterior = false
  ) {
    const { tram, walk, stations, nextStationIndex } = engine;
    const cabPos = engine.getCabWorldPositions();

    // Mode Vue Intérieure (lorsqu'on marche dans la rame Citadis 405 du joueur)
    if (!forceExterior && walk.insideTram && (!walk.ridingTramId || walk.ridingTramId === 'PLAYER')) {
      const getCenterX = this.buildPlayerCenterXLookup(engine);
      const worldNegXDoors =
        tram.activeCab === 'A'
          ? tram.doorLeftOpenings
          : [...tram.doorRightOpenings].reverse();
      const worldPosXDoors =
        tram.activeCab === 'A'
          ? tram.doorRightOpenings
          : [...tram.doorLeftOpenings].reverse();
      const playerDestInfo = engine.getPlayerDestinationInfo();
      const destStation = playerDestInfo.station;
      const nextStationName = stations[nextStationIndex]?.name ?? destStation?.name ?? `Ligne ${engine.lineId}`;
      const isCabB = tram.activeCab === 'B';
      const atPlat = stations.find(
        (st) =>
          Math.abs((isCabB ? st.s - tram.lengthM : st.s) - tram.s) <= 10.5 &&
          Math.abs(tram.speedKmh) < 2.2
      );
      const nextStObj = stations[nextStationIndex];
      const nextTargetS = nextStObj ? (isCabB ? nextStObj.s - tram.lengthM : nextStObj.s) : tram.s;
      const distToNextM = Math.abs(nextTargetS - tram.s);
      const upcomingStops: string[] = [];
      if (isCabB) {
        for (let si = nextStationIndex; si >= 0 && upcomingStops.length < 4; si--) {
          const st = stations[si];
          if (destStation && st.s < destStation.s - 5) break;
          upcomingStops.push(st.name);
        }
      } else {
        for (let si = nextStationIndex; si < stations.length && upcomingStops.length < 4; si++) {
          const st = stations[si];
          if (destStation && st.s > destStation.s + 5) break;
          upcomingStops.push(st.name);
        }
      }
      const playerNoPaxDisp = engine.getPlayerNoPassengersDisplay();
      const isStoppingOrAtStop =
        !playerNoPaxDisp &&
        (tram.doorState !== 'CLOSED' ||
          Boolean(atPlat) ||
          (distToNextM <= 135 &&
            tram.terminusPhase !== 'IN_TIROIR' &&
            tram.terminusPhase !== 'TO_DEPOT'));
      this.drawCitadisSaloonInterior(
        ctx,
        cam,
        cabPos.cabBS,
        cabPos.cabAS,
        getCenterX,
        tram.powered,
        tram.passengerCount,
        engine.getCurrentHourDecimal(),
        playerNoPaxDisp ?? destStation?.name ?? 'Orly',
        playerNoPaxDisp ?? nextStationName,
        timeMs,
        worldNegXDoors,
        worldPosXDoors,
        {
          upcomingStops: playerNoPaxDisp ? [playerNoPaxDisp] : upcomingStops,
          isStoppingOrAtStop,
          stopDisplayName: playerNoPaxDisp ?? atPlat?.name ?? nextStationName,
        }
      );
      return;
    }

    const drawItems: { dist: number; draw: () => void }[] = [];
    this.pushPlayerCitadisToItems(drawItems, ctx, cam, engine, timeMs, forceExterior, 9999);
    drawItems.sort((a, b) => b.dist - a.dist);
    for (const it of drawItems) it.draw();
  }

  private pushPlayerCitadisToItems(
    items: { dist: number; draw: () => void }[],
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    engine: TramSimulationEngine,
    timeMs: number,
    forceExterior = false,
    maxDrawDist = 9999
  ) {
    const { tram } = engine;
    const cabPos = engine.getCabWorldPositions();
    const tod = this.getTimeOfDayLighting(engine.getCurrentHourDecimal());
    const getCenterX = this.buildPlayerCenterXLookup(engine);

    const worldNegXDoors =
      tram.activeCab === 'A'
        ? tram.doorLeftOpenings
        : [...tram.doorRightOpenings].reverse();
    const worldPosXDoors =
      tram.activeCab === 'A'
        ? tram.doorRightOpenings
        : [...tram.doorLeftOpenings].reverse();
    const doorCentersFromCabB = engine.getDoorCentersFromCabB();

    const playerDestInfo = engine.getPlayerDestinationInfo();
    const canonDest = playerDestInfo.label;
    const destLabel =
      engine.getPlayerNoPassengersDisplay() ?? `${engine.lineId} ${canonDest.toUpperCase()}`;
    const moduleCount = engine.lineId === 'T14' ? 4 : 7;
    const moduleStride = tram.lengthM / moduleCount;
    const liveryMain = engine.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC';
    const liveryAccent = engine.lineId === 'T14' ? T14_COLORS.sncfCarmillon : '#00AEEF';

    const halfW = 1.32;
    const tramH = 3.35;
    const visExtPaxRatio = Math.min(1, tram.passengerCount / Math.max(1, tram.maxPassengers * 0.72));

    for (let m = 0; m < moduleCount; m++) {
      const s0 = cabPos.cabBS + m * moduleStride;
      const s1 = Math.min(cabPos.cabAS, s0 + moduleStride - 0.27);
      const midS = (s0 + s1) * 0.5;
      const midCx = getCenterX(midS);
      const pMod = cam.projectRaw(midCx, 1.5, midS);
      if (pMod.rz > -14 && pMod.rz < maxDrawDist + 20) {
        const modDist = Math.hypot(midCx - cam.camX, midS - cam.camS);
        items.push({
          dist: pMod.rz,
          draw: () => {
            const cx0 = getCenterX(s0);
            const cx1 = getCenterX(s1);

            // Ombre sous caisse
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW * 1.08, 0.05, s1),
                cam.projectRaw(cx1 + halfW * 1.08, 0.05, s1),
                cam.projectRaw(cx0 + halfW * 1.08, 0.05, s0),
                cam.projectRaw(cx0 - halfW * 1.08, 0.05, s0),
              ],
              'rgba(0, 0, 0, 0.48)'
            );

            // Plancher / dessous de caisse fermé
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW, 0.28, s1),
                cam.projectRaw(cx1 + halfW, 0.28, s1),
                cam.projectRaw(cx0 + halfW, 0.28, s0),
                cam.projectRaw(cx0 - halfW, 0.28, s0),
              ],
              '#1E293B'
            );

            // Intérieur voyageur visible à travers les baies de portes ouvertes (vue extérieure)
            const anyDoorOpenInMod = doorCentersFromCabB.some((dc, dIdx) => {
              const dw = cabPos.cabBS + dc;
              if (dw < s0 || dw > s1) return false;
              return (worldNegXDoors[dIdx] ?? 0) > 0.06 || (worldPosXDoors[dIdx] ?? 0) > 0.06;
            });
            if (anyDoorOpenInMod && modDist < 85) {
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(cx1 - halfW + 0.06, 0.36, s1),
                  cam.projectRaw(cx1 + halfW - 0.06, 0.36, s1),
                  cam.projectRaw(cx0 + halfW - 0.06, 0.36, s0),
                  cam.projectRaw(cx0 - halfW + 0.06, 0.36, s0),
                ],
                '#475569'
              );
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(cx1 - halfW + 0.06, 2.72, s1),
                  cam.projectRaw(cx1 + halfW - 0.06, 2.72, s1),
                  cam.projectRaw(cx0 + halfW - 0.06, 2.72, s0),
                  cam.projectRaw(cx0 - halfW + 0.06, 2.72, s0),
                ],
                tram.powered ? '#FEF9C3' : '#1E293B'
              );
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(midCx, 0.36, midS),
                cam.projectRaw(midCx, 2.7, midS),
                '#FACC15',
                2.2
              );
              for (const sSign of [-1, 1] as const) {
                const pInSeat = cam.project(midCx + sSign * 0.9, 1.0, midS);
                if (pInSeat) {
                  const sSc = pInSeat.scale;
                  if (sSc > 3) {
                    ctx.fillStyle = '#0055A4';
                    ctx.fillRect(pInSeat.x - sSc * 0.16, pInSeat.y - sSc * 0.18, sSc * 0.32, sSc * 0.28);
                  }
                }
              }
            }

            // Flancs gauche (-1) et droit (+1) : élague la paroi cachée si aucune porte n'est ouverte sur ce module
            const sideOrder: (-1 | 1)[] = midCx <= cam.camX ? [-1, 1] : [1, -1];
            for (const side of sideOrder) {
              if (!anyDoorOpenInMod && side === sideOrder[0]) {
                if (cam.camY < tramH) {
                  this.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW, tramH, s1),
                      cam.projectRaw(cx1 + halfW, tramH, s1),
                      cam.projectRaw(cx0 + halfW, tramH, s0),
                      cam.projectRaw(cx0 - halfW, tramH, s0),
                    ],
                    '#334155'
                  );
                }
                continue;
              }
              const wallCol = this.shadeHex(
                m % 2 === 0 ? '#ECEFF4' : '#E2E8F0',
                Math.max(0.5, tod.dayFactor)
              );
              const openings = side < 0 ? worldNegXDoors : worldPosXDoors;
              const sideOpenSpans: [number, number][] = [];
              for (let dIdx = 0; dIdx < doorCentersFromCabB.length; dIdx++) {
                const dWorldS = cabPos.cabBS + doorCentersFromCabB[dIdx];
                if (dWorldS + 0.65 < s0 || dWorldS - 0.65 > s1) continue;
                if ((openings[dIdx] ?? 0) > 0.06) {
                  sideOpenSpans.push([dWorldS - 0.65, dWorldS + 0.65]);
                }
              }

              // Bas de jupe continu (0.30..0.36) et bandeau toiture continu (2.42..tramH)
              const wallX0 = cx0 + side * halfW;
              const wallX1 = cx1 + side * halfW;
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wallX1, 0.3, s1),
                  cam.projectRaw(wallX1, 0.36, s1),
                  cam.projectRaw(wallX0, 0.36, s0),
                  cam.projectRaw(wallX0, 0.3, s0),
                ],
                wallCol,
                '#CBD5E1',
                0.6
              );
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wallX1, 2.42, s1),
                  cam.projectRaw(wallX1, tramH, s1),
                  cam.projectRaw(wallX0, tramH, s0),
                  cam.projectRaw(wallX0, 2.42, s0),
                ],
                wallCol,
                '#CBD5E1',
                0.6
              );

              // Paroi centrale (0.36..2.42) et bandeaux IDFM découpés autour des portes ouvertes
              const solidSpans = this.subtractOpenDoorSpans(s0, s1, sideOpenSpans);
              for (const [sp0, sp1] of solidSpans) {
                const wx0 = getCenterX(sp0) + side * halfW;
                const wx1 = getCenterX(sp1) + side * halfW;
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wx1, 0.36, sp1),
                    cam.projectRaw(wx1, 2.42, sp1),
                    cam.projectRaw(wx0, 2.42, sp0),
                    cam.projectRaw(wx0, 0.36, sp0),
                  ],
                  wallCol,
                  '#CBD5E1',
                  0.6
                );
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wx1, 0.65, sp1),
                    cam.projectRaw(wx1, 1.04, sp1),
                    cam.projectRaw(wx0, 1.04, sp0),
                    cam.projectRaw(wx0, 0.65, sp0),
                  ],
                  liveryMain
                );
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wx1, 0.96, sp1),
                    cam.projectRaw(wx1, 1.05, sp1),
                    cam.projectRaw(wx0, 1.05, sp0),
                    cam.projectRaw(wx0, 0.96, sp0),
                  ],
                  liveryAccent
                );
              }

              // Bandeau gris sombre supérieur autour de la ligne de vitres
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wallX1, 2.54, s1),
                  cam.projectRaw(wallX1, 2.66, s1),
                  cam.projectRaw(wallX0, 2.66, s0),
                  cam.projectRaw(wallX0, 2.54, s0),
                ],
                '#1E293B'
              );

              // Baies vitrées distinctes séparées par des montants de carrosserie
              const extWinCount = moduleCount === 4 ? 5 : 3;
              for (let k = 0; k < extWinCount; k++) {
                const ws0 = s0 + 0.34 + k * 1.92;
                const ws1 = Math.min(s1 - 0.34, ws0 + 1.48);
                if (ws1 <= ws0 + 0.3) continue;
                const wMid = (ws0 + ws1) * 0.5;
                const overlapsDoor = doorCentersFromCabB.some(
                  (dc) => Math.abs(cabPos.cabBS + dc - wMid) < 1.24
                );
                if (overlapsDoor) continue;

                const wx0 = getCenterX(ws0) + side * (halfW + 0.004);
                const wx1 = getCenterX(ws1) + side * (halfW + 0.004);

                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wx1, 1.16, ws1),
                    cam.projectRaw(wx1, 2.52, ws1),
                    cam.projectRaw(wx0, 2.52, ws0),
                    cam.projectRaw(wx0, 1.16, ws0),
                  ],
                  tram.powered ? 'rgba(18, 34, 52, 0.86)' : 'rgba(10, 15, 22, 0.94)',
                  '#0F172A',
                  1.2
                );

                if (tram.powered) {
                  this.drawClippedLine(
                    ctx,
                    cam,
                    cam.projectRaw(wx0, 2.44, ws0 + 0.08),
                    cam.projectRaw(wx1, 2.44, ws1 - 0.08),
                    'rgba(254, 243, 199, 0.65)',
                    2.2
                  );
                  const kmx = getCenterX(wMid) + side * (halfW - 0.01);
                  this.drawClippedLine(
                    ctx,
                    cam,
                    cam.projectRaw(kmx, 1.2, ws0 + 0.22),
                    cam.projectRaw(kmx, 2.48, ws0 + 0.22),
                    'rgba(250, 204, 21, 0.68)',
                    1.4
                  );
                  const pSeat = cam.project(kmx, 1.38, wMid + 0.15);
                  if (pSeat) {
                    const sSc = pSeat.scale;
                    if (sSc > 4) {
                      ctx.fillStyle = '#0055A4';
                      ctx.fillRect(pSeat.x - sSc * 0.14, pSeat.y - sSc * 0.15, sSc * 0.28, sSc * 0.24);
                    }
                  }
                  const slotBase = (k + (m % 3) * 0.2) * 0.24;
                  if (visExtPaxRatio > slotBase) {
                    const crowdSilSlots: [number, number, string][] = [
                      [0.2, 1.72, 'rgba(226, 232, 240, 0.78)'],
                      [-0.26, 1.69, 'rgba(148, 163, 184, 0.76)'],
                      [0.02, 1.74, 'rgba(203, 213, 225, 0.80)'],
                    ];
                    const maxSil =
                      visExtPaxRatio > 0.86
                        ? 3
                        : visExtPaxRatio > 0.56
                          ? 2
                          : 1;
                    for (let ps = 0; ps < maxSil; ps++) {
                      const [sOff, hY, col] = crowdSilSlots[ps];
                      const pPax = cam.project(kmx, hY, wMid + sOff);
                      if (pPax) {
                        const pSc = pPax.scale;
                        if (pSc > 4.2) {
                          const pr = Math.max(1.2, pSc * 0.11);
                          ctx.fillStyle = col;
                          ctx.beginPath();
                          ctx.arc(pPax.x, pPax.y - pr * 1.1, pr, 0, Math.PI * 2);
                          ctx.fill();
                          ctx.fillRect(pPax.x - pr * 1.25, pPax.y, pr * 2.5, pr * 3.4);
                        }
                      }
                    }
                  }
                }
              }

              // Portes doubles réalistes situées dans ce module + bande LED T9 en haut
              for (let dIdx = 0; dIdx < doorCentersFromCabB.length; dIdx++) {
                const dWorldS = cabPos.cabBS + doorCentersFromCabB[dIdx];
                if (dWorldS < s0 || dWorldS > s1) continue;
                const opening = openings[dIdx] ?? 0;
                const dCenterX = getCenterX(dWorldS);

                const matchesCabSide =
                  tram.blockedDoorSide ===
                  (tram.activeCab === 'A'
                    ? side < 0
                      ? 'LEFT'
                      : 'RIGHT'
                    : side < 0
                      ? 'RIGHT'
                      : 'LEFT');
                const expectedDIdx =
                  tram.blockedDoorIndex !== null
                    ? tram.activeCab === 'A'
                      ? tram.blockedDoorIndex
                      : Math.max(0, worldNegXDoors.length - 1 - tram.blockedDoorIndex)
                    : -1;
                const isFaultyDoor =
                  matchesCabSide &&
                  dIdx === expectedDIdx &&
                  tram.doorManualFixNeeded &&
                  tram.doorManualPhase !== 'DONE' &&
                  tram.doorManualPhase !== 'NONE';

                this.drawCitadisSlidingDoor(
                  ctx,
                  cam,
                  dCenterX + side * halfW,
                  dWorldS,
                  side,
                  opening,
                  tram.powered,
                  isFaultyDoor,
                  timeMs,
                  !tram.doorsLocked && tram.speedKmh < 0.8
                );

                if (isFaultyDoor) {
                  const lampOn = Math.floor(timeMs / 320) % 2 === 0;
                  if (tram.doorManualPhase === 'UNBLOCK_PAX') {
                    const pFoot = cam.project(dCenterX + side * (halfW + 0.42), 0.36, dWorldS);
                    const pHead = cam.project(dCenterX + side * (halfW + 0.42), 2.02, dWorldS);
                    if (pFoot && pHead && pFoot.rz < 40) {
                      const ph = Math.max(4, pFoot.y - pHead.y);
                      ctx.fillStyle = '#EA580C';
                      ctx.beginPath();
                      ctx.roundRect(pFoot.x - ph * 0.16, pHead.y + ph * 0.24, ph * 0.32, ph * 0.72, 4);
                      ctx.fill();
                      ctx.fillStyle = '#FDBA74';
                      ctx.beginPath();
                      ctx.arc(pFoot.x, pHead.y + ph * 0.13, ph * 0.12, 0, Math.PI * 2);
                      ctx.fill();
                      const bw = ph * 1.25;
                      const bh = ph * 0.22;
                      if (bw >= 32 && bh >= 8) {
                        ctx.fillStyle = 'rgba(124, 45, 18, 0.92)';
                        ctx.beginPath();
                        ctx.roundRect(pFoot.x - bw * 0.5, pHead.y - bh - 4, bw, bh, Math.max(2, bh * 0.2));
                        ctx.fill();
                        ctx.fillStyle = '#FED7AA';
                        ctx.font = `700 ${Math.round(bh * 0.52)}px "Outfit", sans-serif`;
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(`DÉGAGER P${tram.doorLeftOpenings.length - (tram.blockedDoorIndex ?? 0)}`, pFoot.x, pHead.y - bh * 0.5 - 4, bw - 6);
                      }
                    }
                  } else if (tram.doorManualPhase === 'KEY_ISOLATE') {
                    const pKey = cam.project(dCenterX + side * (halfW + 0.16), 1.42, dWorldS);
                    if (pKey && pKey.rz < 35) {
                      const kSc = pKey.scale;
                      const bw = kSc * 1.25;
                      const bh = kSc * 0.26;
                      if (bw >= 34 && bh >= 8) {
                        ctx.fillStyle = lampOn ? 'rgba(245, 158, 11, 0.95)' : 'rgba(217, 119, 6, 0.92)';
                        ctx.beginPath();
                        ctx.roundRect(pKey.x - bw * 0.5, pKey.y - bh * 0.5, bw, bh, Math.max(2, bh * 0.22));
                        ctx.fill();
                        ctx.strokeStyle = '#FEF3C7';
                        ctx.lineWidth = Math.max(1, bh * 0.07);
                        ctx.stroke();
                        ctx.fillStyle = '#0F172A';
                        ctx.font = `800 ${Math.round(bh * 0.44)}px "Outfit", sans-serif`;
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(`CARRÉ PORTE P${tram.doorLeftOpenings.length - (tram.blockedDoorIndex ?? 0)}`, pKey.x, pKey.y, bw - 6);
                      }
                    }
                  }
                }
              }

              if (cam.camY < tramH && side === sideOrder[0]) {
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(cx1 - halfW, tramH, s1),
                    cam.projectRaw(cx1 + halfW, tramH, s1),
                    cam.projectRaw(cx0 + halfW, tramH, s0),
                    cam.projectRaw(cx0 - halfW, tramH, s0),
                  ],
                  '#334155'
                );
              }
            }

            if (cam.camY >= tramH) {
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(cx1 - halfW, tramH, s1),
                  cam.projectRaw(cx1 + halfW, tramH, s1),
                  cam.projectRaw(cx0 + halfW, tramH, s0),
                  cam.projectRaw(cx0 - halfW, tramH, s0),
                ],
                '#334155'
              );
              if (m % 2 === 0) {
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(cx1 - 0.68, tramH + 0.24, s1 - 1.1),
                    cam.projectRaw(cx1 + 0.68, tramH + 0.24, s1 - 1.1),
                    cam.projectRaw(cx0 + 0.68, tramH + 0.24, s0 + 1.1),
                    cam.projectRaw(cx0 - 0.68, tramH + 0.24, s0 + 1.1),
                  ],
                  '#64748B',
                  '#1E293B',
                  0.7
                );
              }
            }

            // Pantographe sur les caisses M2 & M6
            if (m === 1 || m === moduleCount - 2) {
              const sPanto = (s0 + s1) * 0.5;
              const pCx = getCenterX(sPanto);
              const topH = tram.powered ? 5.4 : 3.82;
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.45, tramH, sPanto),
                cam.projectRaw(pCx, topH, sPanto),
                '#94A3B8',
                2.2
              );
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx + 0.45, tramH, sPanto),
                cam.projectRaw(pCx, topH, sPanto),
                '#94A3B8',
                2.2
              );
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.65, topH, sPanto),
                cam.projectRaw(pCx + 0.65, topH, sPanto),
                '#CBD5E1',
                2.6
              );
            }

            if (
              tram.damaged &&
              ((m === 0 &&
                (tram.damagedWorldEnd === 'NEG_S' ||
                  tram.damagedWorldEnd === 'BOTH' ||
                  (!tram.damagedWorldEnd && tram.activeCab === 'B'))) ||
                (m === moduleCount - 1 &&
                  (tram.damagedWorldEnd === 'POS_S' ||
                    tram.damagedWorldEnd === 'BOTH' ||
                    (!tram.damagedWorldEnd && tram.activeCab === 'A'))))
            ) {
              this.drawDamagedModuleOverlay(
                ctx,
                cam,
                cx0,
                cx1,
                s0,
                s1,
                halfW,
                tramH,
                m === 0 ? 'NEG_S' : 'POS_S'
              );
            }
          },
        });
      }

      // Soufflet d'articulation 3D en retrait, trié indépendamment derrière la caisse avant
      if (m < moduleCount - 1) {
        const gS0 = s1;
        const gS1 = Math.min(cabPos.cabAS, s1 + 0.27);
        const jMidS = (gS0 + gS1) * 0.5;
        const jMidX = getCenterX(jMidS);
        const pGw = cam.projectRaw(jMidX, 1.5, jMidS);
        if (pGw.rz > -10 && pGw.rz < maxDrawDist + 20) {
          items.push({
            dist: pGw.rz + 0.18,
            draw: () =>
              this.drawCitadisGangway3D(
                ctx,
                cam,
                getCenterX(gS0),
                getCenterX(gS1),
                gS0,
                gS1,
                halfW * 0.78,
                tramH * 0.89
              ),
          });
        }
      }
    }

    // Masques avant/arrière Citadis 405 Cabine A & Cabine B (triés avec les modules)
    for (const end of [
      { s: cabPos.cabBS, x: cabPos.cabBX, isCabB: true },
      { s: cabPos.cabAS, x: cabPos.cabAX, isCabB: false },
    ]) {
      const pEnd = cam.projectRaw(end.x, 1.5, end.s);
      if (pEnd.rz > -10 && pEnd.rz < maxDrawDist + 20) {
        items.push({
          dist: pEnd.rz,
          draw: () => {
            const endDamaged =
              tram.damaged &&
              (tram.damagedWorldEnd === 'BOTH' ||
                (end.isCabB
                  ? tram.damagedWorldEnd === 'NEG_S' ||
                    (!tram.damagedWorldEnd && tram.activeCab === 'B')
                  : tram.damagedWorldEnd === 'POS_S' ||
                    (!tram.damagedWorldEnd && tram.activeCab === 'A')));
            this.drawCitadisEndMask3D(ctx, cam, end.x, end.s, halfW, tramH, {
              destText: destLabel,
              isHeadEnd: (end.isCabB && tram.activeCab === 'B') || (!end.isCabB && tram.activeCab === 'A'),
              headlightsOn: tram.powered && tram.headlights,
              powered: tram.powered,
              braking: tram.speedMs < 0.2,
              hasDriver: false,
              hazardFlash: false,
              daylight: tod.daylight,
              damaged: endDamaged,
            });

            const targetCabIsB = tram.activeCab === 'A';
            if (!forceExterior && end.isCabB === targetCabIsB) {
              const markerY = tramH + 0.85 + Math.sin(timeMs * 0.005) * 0.1;
              const marker = cam.project(end.x, markerY, end.s);
              if (marker && marker.rz < 42) {
                const mSc = marker.scale;
                const bw = mSc * 0.95;
                const bh = mSc * 0.28;
                if (bw >= 28 && bh >= 8) {
                  ctx.fillStyle = engine.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC';
                  ctx.strokeStyle = engine.lineId === 'T14' ? T14_COLORS.lineAccent : '#38BDF8';
                  ctx.lineWidth = Math.max(1, bh * 0.07);
                  ctx.beginPath();
                  ctx.roundRect(marker.x - bw * 0.5, marker.y - bh * 0.5, bw, bh, bh * 0.22);
                  ctx.fill();
                  ctx.stroke();
                  ctx.fillStyle = '#FFFFFF';
                  ctx.font = `700 ${Math.round(bh * 0.48)}px "Outfit", sans-serif`;
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  ctx.fillText(end.isCabB ? 'CABINE B' : 'CABINE A', marker.x, marker.y);
                }
              }
            }
          },
        });
      }
    }
  }

  private drawCitadisGangway3D(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    cx0: number,
    cx1: number,
    s0: number,
    s1: number,
    gwHalfW: number,
    gwTopY: number
  ) {
    const gwBotY = 0.36;
    // Plancher & plafond du soufflet (gris ardoise sobre en retrait de la caisse)
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(cx1 - gwHalfW, gwBotY, s1),
        cam.projectRaw(cx1 + gwHalfW, gwBotY, s1),
        cam.projectRaw(cx0 + gwHalfW, gwBotY, s0),
        cam.projectRaw(cx0 - gwHalfW, gwBotY, s0),
      ],
      '#18202B'
    );
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(cx1 - gwHalfW, gwTopY, s1),
        cam.projectRaw(cx1 + gwHalfW, gwTopY, s1),
        cam.projectRaw(cx0 + gwHalfW, gwTopY, s0),
        cam.projectRaw(cx0 - gwHalfW, gwTopY, s0),
      ],
      '#1E2733'
    );
    // Paroi éloignée -> cloison plissée médiane -> paroi proche (zéro bloc noir débordant)
    const midCx = (cx0 + cx1) * 0.5;
    const gSides: (-1 | 1)[] = midCx <= cam.camX ? [-1, 1] : [1, -1];
    const drawSide = (side: -1 | 1) => {
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx1 + side * gwHalfW, gwBotY, s1),
          cam.projectRaw(cx1 + side * gwHalfW, gwTopY, s1),
          cam.projectRaw(cx0 + side * gwHalfW, gwTopY, s0),
          cam.projectRaw(cx0 + side * gwHalfW, gwBotY, s0),
        ],
        '#1E2733',
        '#334155',
        0.75
      );
    };
    drawSide(gSides[0]);
    const jS = (s0 + s1) * 0.5;
    const jCx = (cx0 + cx1) * 0.5;
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(jCx - gwHalfW, gwBotY, jS),
        cam.projectRaw(jCx + gwHalfW, gwBotY, jS),
        cam.projectRaw(jCx + gwHalfW, gwTopY, jS),
        cam.projectRaw(jCx - gwHalfW, gwTopY, jS),
      ],
      '#161D26'
    );
    this.drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(jCx, gwBotY + 0.1, jS),
      cam.projectRaw(jCx, gwTopY - 0.1, jS),
      '#273240',
      1.2
    );
    drawSide(gSides[1]);
  }

  private drawCitadisEndMask3D(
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
    if (this.lastEngine?.lineId === 'T14') {
      drawT14DualisEndMask3D(ctx, cam, centerX, sPos, halfW, tramH, {
        headlightsOn: opts.powered && opts.headlightsOn && opts.isHeadEnd,
        taillightsOn: opts.powered && !opts.isHeadEnd,
        destLabel: opts.destText.replace(/^T14\s*/i, ''),
      });
      return;
    }

    const dayFactor = Math.max(0.5, 0.28 + opts.daylight * 0.72);
    // 1. Géométrie 3D clippée NEAR_Z : ne disparaît jamais même en passant tout près du nez
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW, 0.26, sPos),
        cam.projectRaw(centerX + halfW, 0.26, sPos),
        cam.projectRaw(centerX + halfW, tramH, sPos),
        cam.projectRaw(centerX - halfW, tramH, sPos),
      ],
      this.shadeHex('#F1F5F9', dayFactor),
      '#CBD5E1',
      0.8
    );

    // Jupe sombre + attelage Scharfenberg
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW * 0.92, 0.25, sPos),
        cam.projectRaw(centerX + halfW * 0.92, 0.25, sPos),
        cam.projectRaw(centerX + halfW * 0.92, 0.62, sPos),
        cam.projectRaw(centerX - halfW * 0.92, 0.62, sPos),
      ],
      '#1E293B'
    );
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - 0.22, 0.22, sPos),
        cam.projectRaw(centerX + 0.22, 0.22, sPos),
        cam.projectRaw(centerX + 0.22, 0.55, sPos),
        cam.projectRaw(centerX - 0.22, 0.55, sPos),
      ],
      '#0F172A'
    );

    // Bandeau bleu Île-de-France Mobilités + filet turquoise
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW, 0.65, sPos),
        cam.projectRaw(centerX + halfW, 0.65, sPos),
        cam.projectRaw(centerX + halfW, 1.04, sPos),
        cam.projectRaw(centerX - halfW, 1.04, sPos),
      ],
      '#0066CC'
    );
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW, 1.04, sPos),
        cam.projectRaw(centerX + halfW, 1.04, sPos),
        cam.projectRaw(centerX + halfW, 1.12, sPos),
        cam.projectRaw(centerX - halfW, 1.12, sPos),
      ],
      '#00AEEF'
    );

    // Pare-brise panoramique Citadis 405
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW * 0.82, 1.28, sPos),
        cam.projectRaw(centerX + halfW * 0.82, 1.28, sPos),
        cam.projectRaw(centerX + halfW * 0.82, 2.92, sPos),
        cam.projectRaw(centerX - halfW * 0.82, 2.92, sPos),
      ],
      '#0B131E',
      '#334155',
      1.0
    );

    // Bandeau girouette LED ambre en haut du pavillon
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW * 0.8, 3.0, sPos),
        cam.projectRaw(centerX + halfW * 0.8, 3.0, sPos),
        cam.projectRaw(centerX + halfW * 0.8, 3.28, sPos),
        cam.projectRaw(centerX - halfW * 0.8, 3.28, sPos),
      ],
      '#090D12'
    );

    // 2. Détails haute résolution proportionnels (texte girouette, optiques LED, essuie-glace, conducteur)
    const bL = cam.project(centerX - halfW, 0.26, sPos);
    const bR = cam.project(centerX + halfW, 0.26, sPos);
    const tL = cam.project(centerX - halfW, tramH, sPos);
    if (!bL || !bR || !tL) return;

    const fx = Math.min(bL.x, bR.x);
    const fW = Math.abs(bR.x - bL.x);
    const fH = bL.y - tL.y;
    const fy = tL.y;
    if (fW < 3 || fH < 4) return;

    const gx = fx + fW * 0.09;
    const gy = fy + fH * 0.14;
    const gw = fW * 0.82;
    const gh = fH * 0.5;

    if (opts.hasDriver && gw >= 14) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.38)';
      ctx.beginPath();
      ctx.arc(fx + fW * 0.5, gy + gh * 0.48, Math.max(1.5, fW * 0.075), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(30, 58, 138, 0.65)';
      ctx.fillRect(fx + fW * 0.38, gy + gh * 0.58, fW * 0.24, gh * 0.32);
    }

    if (gw >= 12) {
      ctx.fillStyle = 'rgba(186, 230, 253, 0.16)';
      ctx.beginPath();
      ctx.moveTo(gx + gw * 0.08, gy + gh * 0.1);
      ctx.lineTo(gx + gw * 0.34, gy + gh * 0.1);
      ctx.lineTo(gx + gw * 0.16, gy + gh * 0.88);
      ctx.lineTo(gx + gw * 0.06, gy + gh * 0.88);
      ctx.closePath();
      ctx.fill();
    }

    if (gw >= 18) {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = Math.max(1, fW * 0.018);
      ctx.beginPath();
      ctx.moveTo(fx + fW * 0.5, gy + gh * 0.92);
      ctx.lineTo(fx + fW * 0.3, gy + gh * 0.32);
      ctx.stroke();
    }

    const girouettePx = Math.round(fH * 0.075);
    if (fW >= 42 && girouettePx >= 6) {
      ctx.fillStyle = opts.powered ? '#F59E0B' : '#334155';
      ctx.font = `700 ${girouettePx}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(opts.destText, fx + fW * 0.5, fy + fH * 0.072, fW * 0.76);
    }

    if (opts.powered) {
      const lr = Math.max(1.2, fW * 0.068);
      const ly = fy + fH * 0.84;
      if (opts.isHeadEnd) {
        // Signature LED en L du Alstom Citadis 405
        ctx.strokeStyle = opts.headlightsOn ? '#E0F2FE' : '#94A3B8';
        ctx.lineWidth = Math.max(1, fW * 0.025);
        ctx.beginPath();
        ctx.moveTo(fx + fW * 0.14, ly - lr * 1.4);
        ctx.lineTo(fx + fW * 0.14, ly + lr * 0.6);
        ctx.lineTo(fx + fW * 0.28, ly + lr * 0.6);
        ctx.moveTo(fx + fW * 0.86, ly - lr * 1.4);
        ctx.lineTo(fx + fW * 0.86, ly + lr * 0.6);
        ctx.lineTo(fx + fW * 0.72, ly + lr * 0.6);
        ctx.stroke();

        if (opts.headlightsOn) {
          ctx.fillStyle = opts.daylight < 0.7 ? 'rgba(254, 240, 138, 0.36)' : 'rgba(254, 240, 138, 0.22)';
          ctx.beginPath();
          ctx.arc(fx + fW * 0.2, ly, lr * 2.2, 0, Math.PI * 2);
          ctx.arc(fx + fW * 0.8, ly, lr * 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FEF9C3';
        } else {
          ctx.fillStyle = '#E2E8F0';
        }
        ctx.beginPath();
        ctx.arc(fx + fW * 0.2, ly, lr, 0, Math.PI * 2);
        ctx.arc(fx + fW * 0.8, ly, lr, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(fx + fW * 0.44, fy + fH * 0.015, fW * 0.12, Math.max(1, fH * 0.02));
      } else {
        if (opts.braking) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.34)';
          ctx.beginPath();
          ctx.arc(fx + fW * 0.2, ly, lr * 2.2, 0, Math.PI * 2);
          ctx.arc(fx + fW * 0.8, ly, lr * 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = opts.braking ? '#FF3B30' : '#DC2626';
        ctx.beginPath();
        ctx.arc(fx + fW * 0.2, ly, lr, 0, Math.PI * 2);
        ctx.arc(fx + fW * 0.8, ly, lr, 0, Math.PI * 2);
        ctx.fill();
        if (opts.braking) {
          ctx.fillRect(fx + fW * 0.36, fy + fH * 0.62, fW * 0.28, Math.max(1.2, fH * 0.03));
        }
        if (opts.hazardFlash) {
          ctx.fillStyle = 'rgba(245, 158, 11, 0.3)';
          ctx.beginPath();
          ctx.arc(fx + fW * 0.13, fy + fH * 0.76, lr * 1.85, 0, Math.PI * 2);
          ctx.arc(fx + fW * 0.87, fy + fH * 0.76, lr * 1.85, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.arc(fx + fW * 0.13, fy + fH * 0.76, lr * 0.85, 0, Math.PI * 2);
          ctx.arc(fx + fW * 0.87, fy + fH * 0.76, lr * 0.85, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    if (opts.damaged) {
      // Dégâts visibles sur le masque avant/arrière Citadis : pare-chocs tordu, tôle enfoncée, vitre étoilée et optique cassée
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(centerX - halfW * 0.96, 0.22, sPos),
          cam.projectRaw(centerX + halfW * 0.78, 0.44, sPos),
          cam.projectRaw(centerX + halfW * 0.86, 0.82, sPos),
          cam.projectRaw(centerX - halfW * 0.88, 0.56, sPos),
        ],
        '#1E293B',
        '#64748B',
        1.2
      );
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(centerX - halfW * 0.55, 0.76, sPos),
          cam.projectRaw(centerX + halfW * 0.38, 0.92, sPos),
          cam.projectRaw(centerX + halfW * 0.24, 1.32, sPos),
          cam.projectRaw(centerX - halfW * 0.68, 1.18, sPos),
        ],
        'rgba(15, 23, 42, 0.78)',
        '#475569',
        1.0
      );
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(centerX + 0.12, 0.34, sPos),
          cam.projectRaw(centerX + halfW * 0.92, 0.52, sPos),
          cam.projectRaw(centerX + halfW * 0.82, 1.05, sPos),
          cam.projectRaw(centerX + 0.04, 0.78, sPos),
        ],
        'rgba(51, 65, 85, 0.74)'
      );

      if (gw >= 8) {
        // Étoilage / fissures de pare-brise en toile d'araignée
        const impactX = gx + gw * 0.38;
        const impactY = gy + gh * 0.62;
        ctx.save();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.86)';
        ctx.lineWidth = Math.max(0.8, fW * 0.014);
        const rays: [number, number][] = [
          [-0.32, -0.45],
          [-0.12, -0.54],
          [0.16, -0.48],
          [0.44, -0.28],
          [0.52, 0.06],
          [0.36, 0.28],
          [-0.08, 0.32],
          [-0.31, 0.18],
        ];
        for (const [rx, ry] of rays) {
          ctx.beginPath();
          ctx.moveTo(impactX, impactY);
          ctx.lineTo(impactX + gw * rx * 0.52, impactY + gh * ry * 0.45);
          ctx.lineTo(impactX + gw * rx, impactY + gh * ry);
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.62)';
        ctx.lineWidth = Math.max(0.6, fW * 0.009);
        ctx.beginPath();
        ctx.arc(impactX, impactY, Math.max(2, gw * 0.12), 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(impactX, impactY, Math.max(4, gw * 0.24), 0.3, Math.PI * 1.65);
        ctx.stroke();

        // Essuie-glace arraché / pendant de travers
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = Math.max(1.2, fW * 0.02);
        ctx.beginPath();
        ctx.moveTo(fx + fW * 0.5, gy + gh * 0.92);
        ctx.lineTo(fx + fW * 0.72, gy + gh * 1.08);
        ctx.stroke();

        // Optique gauche fracassée / noircie
        ctx.fillStyle = '#090D12';
        ctx.beginPath();
        ctx.arc(fx + fW * 0.2, fy + fH * 0.84, Math.max(2, fW * 0.09), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  private drawDamagedModuleOverlay(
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
    const spanLen = Math.max(1.5, s1 - s0);
    const d0 = endTag === 'NEG_S' ? s0 : Math.max(s0, s1 - Math.min(3.8, spanLen * 0.65));
    const d1 = endTag === 'NEG_S' ? Math.min(s1, s0 + Math.min(3.8, spanLen * 0.65)) : s1;
    const t0 = (d0 - s0) / spanLen;
    const t1 = (d1 - s0) / spanLen;
    const x0 = cx0 + (cx1 - cx0) * t0;
    const x1 = cx0 + (cx1 - cx0) * t1;
    const midX = (x0 + x1) * 0.5;
    const nearSide: -1 | 1 = midX <= cam.camX ? -1 : 1;

    // Tôle froissée / déformée débordant légèrement du flanc impacté
    const wx0 = x0 + nearSide * (halfW + (endTag === 'NEG_S' ? 0.14 : 0.02));
    const wx1 = x1 + nearSide * (halfW + (endTag === 'POS_S' ? 0.14 : 0.02));
    const wxMid = (wx0 + wx1) * 0.5 + nearSide * 0.09;
    const sMid = (d0 + d1) * 0.5;
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wx0, 0.34, d0),
        cam.projectRaw(wxMid, 1.32, sMid),
        cam.projectRaw(wx1, 1.08, d1),
        cam.projectRaw(wx0, 0.96, d0),
      ],
      '#334155',
      '#0F172A',
      1.1
    );
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wx0, 1.24, d0),
        cam.projectRaw(wx1, 1.62, d1),
        cam.projectRaw(wxMid, 2.38, sMid),
        cam.projectRaw(wx0, 2.15, d0),
      ],
      'rgba(15, 23, 42, 0.68)',
      '#94A3B8',
      0.9
    );

    // Cornière / carénage de toiture soulevé par le choc
    const edgeS = endTag === 'NEG_S' ? d0 : d1;
    const edgeX = endTag === 'NEG_S' ? x0 : x1;
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(edgeX - halfW * 0.72, tramH - 0.04, edgeS),
        cam.projectRaw(edgeX + halfW * 0.55, tramH + 0.28, edgeS),
        cam.projectRaw(x1 + halfW * 0.42, tramH + 0.04, sMid),
        cam.projectRaw(x0 - halfW * 0.58, tramH - 0.02, sMid),
      ],
      '#475569',
      '#1E293B',
      1.0
    );

    // Balafres sombres & lignes de vitre fissurée
    this.drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(wx0 + nearSide * 0.02, 1.35, d0),
      cam.projectRaw(wx1 + nearSide * 0.02, 2.35, d1),
      '#E2E8F0',
      1.3
    );
    this.drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(wxMid + nearSide * 0.02, 1.25, sMid),
      cam.projectRaw(wx0 + nearSide * 0.02, 2.45, d0),
      '#94A3B8',
      1.0
    );
  }

  private drawCitadisSlidingDoor(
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
    const lineBandColor =
      this.lastEngine?.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC';
    // 1. Baie d'ouverture de porte : réellement transparente lorsqu'elle est ouverte (seul le seuil métallique reste)
    if (opening > 0.06) {
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wallX - side * 0.02, 0.28, dWorldS + 0.65),
          cam.projectRaw(wallX - side * 0.02, 0.37, dWorldS + 0.65),
          cam.projectRaw(wallX - side * 0.02, 0.37, dWorldS - 0.65),
          cam.projectRaw(wallX - side * 0.02, 0.28, dWorldS - 0.65),
        ],
        '#475569',
        '#1E293B',
        1.0
      );
      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(wallX - side * 0.01, 0.36, dWorldS - 0.65),
        cam.projectRaw(wallX - side * 0.01, 2.42, dWorldS - 0.65),
        '#1E293B',
        1.2
      );
      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(wallX - side * 0.01, 0.36, dWorldS + 0.65),
        cam.projectRaw(wallX - side * 0.01, 2.42, dWorldS + 0.65),
        '#1E293B',
        1.2
      );
      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(wallX - side * 0.01, 2.42, dWorldS - 0.65),
        cam.projectRaw(wallX - side * 0.01, 2.42, dWorldS + 0.65),
        '#1E293B',
        1.2
      );
    } else {
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wallX - side * 0.02, 0.36, dWorldS + 0.66),
          cam.projectRaw(wallX - side * 0.02, 2.42, dWorldS + 0.66),
          cam.projectRaw(wallX - side * 0.02, 2.42, dWorldS - 0.66),
          cam.projectRaw(wallX - side * 0.02, 0.36, dWorldS - 0.66),
        ],
        '#0B1117',
        '#1E293B',
        1.1
      );
    }

    // 2. Deux vantaux coulissants réalistes (bas blanc + bande bleue IDFM + vitre haute + joint caoutchouc central)
    const leafOut = Math.min(0.08, opening * 0.14);
    const leafSplit = opening * 0.6;
    const dWall = wallX + side * (0.025 + leafOut);

    for (const leafSign of [-1, 1] as const) {
      const ls0 = dWorldS + leafSign * (0.02 + leafSplit);
      const ls1 = dWorldS + leafSign * (0.64 + leafSplit);
      const a = Math.min(ls0, ls1);
      const b = Math.max(ls0, ls1);

      // Corps du vantail (blanc perle)
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(dWall, 0.36, b),
          cam.projectRaw(dWall, 2.38, b),
          cam.projectRaw(dWall, 2.38, a),
          cam.projectRaw(dWall, 0.36, a),
        ],
        '#F1F5F9',
        '#334155',
        1.0
      );
      // Continuité du bandeau bleu Île-de-France Mobilités sur le bas de porte
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(dWall + side * 0.004, 0.65, b - 0.02),
          cam.projectRaw(dWall + side * 0.004, 1.04, b - 0.02),
          cam.projectRaw(dWall + side * 0.004, 1.04, a + 0.02),
          cam.projectRaw(dWall + side * 0.004, 0.65, a + 0.02),
        ],
        lineBandColor
      );
      // Vitre de porte encadrée
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(dWall + side * 0.005, 1.16, b - 0.07),
          cam.projectRaw(dWall + side * 0.005, 2.26, b - 0.07),
          cam.projectRaw(dWall + side * 0.005, 2.26, a + 0.07),
          cam.projectRaw(dWall + side * 0.005, 1.16, a + 0.07),
        ],
        'rgba(15, 23, 42, 0.86)',
        '#475569',
        0.7
      );

      // Bouton d'ouverture voyageur sur le vantail (couronne lumineuse verte si déverrouillée, rouge/éteinte sinon)
      const btnWorldS = dWorldS + leafSign * (0.14 + leafSplit);
      const pBtn = cam.project(dWall + side * 0.012, 1.07, btnWorldS);
      if (pBtn && pBtn.rz > 0.4 && pBtn.rz < 36) {
        const br = Math.max(2.0, pBtn.scale * 0.055);
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(pBtn.x, pBtn.y, br * 1.25, 0, Math.PI * 2);
        ctx.fill();

        const btnLit = doorsUnlocked && powered && !isFaultyDoor && opening < 0.15;
        ctx.strokeStyle = btnLit ? '#22C55E' : isFaultyDoor ? '#F59E0B' : '#475569';
        ctx.lineWidth = Math.max(1.2, br * 0.28);
        ctx.beginPath();
        ctx.arc(pBtn.x, pBtn.y, br * 0.92, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = btnLit ? '#86EFAC' : '#94A3B8';
        ctx.beginPath();
        ctx.arc(pBtn.x, pBtn.y, br * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Signature T9 : Bandeau LED au-dessus de la porte (VERT si ouvert/ouverture, ROUGE si fermé)
    const ledFlash = isFaultyDoor && Math.floor(timeMs / 260) % 2 === 0;
    const isDoorOpen = opening > 0.08 && !isFaultyDoor;
    const ledCol = isFaultyDoor
      ? ledFlash
        ? '#F59E0B'
        : '#EF4444'
      : isDoorOpen
        ? '#22C55E'
        : '#EF4444';
    const ledGlow = isFaultyDoor
      ? '#FB923C'
      : isDoorOpen
        ? '#4ADE80'
        : '#F87171';

    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wallX + side * 0.02, 2.7, dWorldS + 0.56),
        cam.projectRaw(wallX + side * 0.02, 2.82, dWorldS + 0.56),
        cam.projectRaw(wallX + side * 0.02, 2.82, dWorldS - 0.56),
        cam.projectRaw(wallX + side * 0.02, 2.7, dWorldS - 0.56),
      ],
      '#0F172A'
    );
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wallX + side * 0.03, 2.72, dWorldS + 0.5),
        cam.projectRaw(wallX + side * 0.03, 2.8, dWorldS + 0.5),
        cam.projectRaw(wallX + side * 0.03, 2.8, dWorldS - 0.5),
        cam.projectRaw(wallX + side * 0.03, 2.72, dWorldS - 0.5),
      ],
      ledCol
    );
    this.drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(wallX + side * 0.035, 2.76, dWorldS - 0.48),
      cam.projectRaw(wallX + side * 0.035, 2.76, dWorldS + 0.48),
      ledGlow,
      2.6
    );
  }

  private drawTramModuleWallInteriorAndWindows(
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
    const lineBandColor =
      this.lastEngine?.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC';
    const lineAccentColor =
      this.lastEngine?.lineId === 'T14' ? T14_COLORS.sncfCarmillon : '#00AEEF';
    const bodyCol = this.shadeHex(
      mIdx % 2 === 0 ? '#E2E8F0' : '#CBD5E1',
      Math.max(0.5, 0.26 + daylight * 0.74)
    );
    const openSpans: [number, number][] = [];
    if (doorOpening > 0.06) {
      for (const dw of doorWorlds) {
        if (dw + 0.65 >= s0 && dw - 0.65 <= s1) {
          openSpans.push([dw - 0.65, dw + 0.65]);
        }
      }
    }

    const wx0 = getWallX(s0);
    const wx1 = getWallX(s1);

    // Jupe inférieure & bandeau toiture continus
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wx1, 0.18, s1),
        cam.projectRaw(wx1, 0.36, s1),
        cam.projectRaw(wx0, 0.36, s0),
        cam.projectRaw(wx0, 0.18, s0),
      ],
      bodyCol
    );
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wx1, 2.42, s1),
        cam.projectRaw(wx1, 3.35, s1),
        cam.projectRaw(wx0, 3.35, s0),
        cam.projectRaw(wx0, 2.42, s0),
      ],
      bodyCol
    );

    // Paroi centrale (0.36..2.42) et bandeaux IDFM découpés autour des portes ouvertes
    for (const [sp0, sp1] of this.subtractOpenDoorSpans(s0, s1, openSpans)) {
      const wsp0 = getWallX(sp0);
      const wsp1 = getWallX(sp1);
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wsp1, 0.36, sp1),
          cam.projectRaw(wsp1, 2.42, sp1),
          cam.projectRaw(wsp0, 2.42, sp0),
          cam.projectRaw(wsp0, 0.36, sp0),
        ],
        bodyCol
      );
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wsp1, 0.72, sp1),
          cam.projectRaw(wsp1, 1.05, sp1),
          cam.projectRaw(wsp0, 1.05, sp0),
          cam.projectRaw(wsp0, 0.72, sp0),
        ],
        lineBandColor
      );
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wsp1, 0.99, sp1),
          cam.projectRaw(wsp1, 1.06, sp1),
          cam.projectRaw(wsp0, 1.06, sp0),
          cam.projectRaw(wsp0, 0.99, sp0),
        ],
        lineAccentColor
      );
    }
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wx1, 2.54, s1),
        cam.projectRaw(wx1, 2.66, s1),
        cam.projectRaw(wx0, 2.66, s0),
        cam.projectRaw(wx0, 2.54, s0),
      ],
      '#1E293B'
    );

    // Baies vitrées distinctes avec montants pleins (en évitant les emplacements de portes)
    for (let b = 0; b < 3; b++) {
      const ws0 = s0 + 0.32 + b * 1.92;
      const ws1 = Math.min(s1 - 0.32, ws0 + 1.48);
      if (ws1 <= ws0 + 0.3) continue;
      const wm = (ws0 + ws1) * 0.5;
      if (doorWorlds.some((dw) => Math.abs(dw - wm) < 1.24)) continue;

      const ww0 = getWallX(ws0);
      const ww1 = getWallX(ws1);
      const wwm = getWallX(wm);

      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(ww1, 1.16, ws1),
          cam.projectRaw(ww1, 2.52, ws1),
          cam.projectRaw(ww0, 2.52, ws0),
          cam.projectRaw(ww0, 1.16, ws0),
        ],
        daylight < 0.65 ? 'rgba(18, 34, 52, 0.85)' : '#0F172A',
        '#1E293B',
        1.0
      );

      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(ww0, 2.44, ws0 + 0.08),
        cam.projectRaw(ww1, 2.44, ws1 - 0.08),
        daylight < 0.72 ? 'rgba(254, 243, 199, 0.72)' : 'rgba(254, 249, 195, 0.35)',
        2.0
      );

      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(ww0, 1.18, ws0 + 0.2),
        cam.projectRaw(ww0, 2.5, ws0 + 0.2),
        'rgba(250, 204, 21, 0.55)',
        1.2
      );
      const pSeat = cam.project(wwm, 1.36, wm);
      if (pSeat) {
        const sSc = pSeat.scale;
        if (sSc > 3.8) {
          ctx.fillStyle = '#0055A4';
          ctx.fillRect(pSeat.x - sSc * 0.13, pSeat.y - sSc * 0.14, sSc * 0.26, sSc * 0.22);
        }
      }
      if (paxRatio > ((b + mIdx * 0.35) % 3) * 0.24 + 0.08) {
        const crowdSilSlots: [number, number, string][] = [
          [0.22, 1.72, 'rgba(226, 232, 240, 0.76)'],
          [-0.25, 1.69, 'rgba(148, 163, 184, 0.74)'],
          [0.01, 1.75, 'rgba(203, 213, 225, 0.80)'],
        ];
        const maxSil = paxRatio > 0.86 ? 3 : paxRatio > 0.56 ? 2 : 1;
        for (let ps = 0; ps < maxSil; ps++) {
          const [sOff, hY, col] = crowdSilSlots[ps];
          const pPax = cam.project(wwm, hY, wm + sOff);
          if (pPax) {
            const pSc = pPax.scale;
            if (pSc > 4.0) {
              const r = Math.max(1.2, pSc * 0.1);
              ctx.fillStyle = col;
              ctx.beginPath();
              ctx.arc(pPax.x, pPax.y - r * 1.1, r, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillRect(pPax.x - r * 1.15, pPax.y, r * 2.3, r * 3.1);
            }
          }
        }
      }
    }

    // Portes doubles coulissantes + LED T9 verte/rouge sur les modules qui en sont dotés
    for (const dw of doorWorlds) {
      if (dw < s0 || dw > s1) continue;
      this.drawCitadisSlidingDoor(ctx, cam, getWallX(dw), dw, doorSide, doorOpening, true, false, timeMs);
    }
  }

  private pushOppositeTramToItems(
    items: { dist: number; draw: () => void }[],
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    opp: OppositeTram,
    engine: TramSimulationEngine,
    timeMs = 0,
    daylight = 1,
    maxDrawDist = 9999
  ) {
    const getCenterX = (worldS: number) => engine.getOppositeTramCenterX(opp, worldS);
    const halfW = 1.32;
    const tramH = 3.35;
    const moduleCount = engine.lineId === 'T14' ? 4 : 7;
    const tramLength = engine.getTramLengthM();
    const modStride = tramLength / moduleCount;
    const modLen = modStride - 0.27;
    const sHead = opp.s;
    const sTail = opp.s + tramLength;
    const oppHash = opp.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    const oppPaxRatio =
      opp.passengerCount !== undefined
        ? Math.min(1, opp.passengerCount / Math.max(1, (opp.maxPassengers ?? 300) * 0.72))
        : 0.28 + (oppHash % 6) * 0.11;
    const doorCenters = engine
      .getDoorCentersFromCabB()
      .map((dc) => opp.s + dc)
      .filter((doorS) => doorS < sTail);
    const oppDoorOpen = this.computeAiDoorOpening(opp.doorState, opp.dwellTimer);
    const midCenter = getCenterX(opp.s + tramLength * 0.5);
    const oppDoorSide: -1 | 1 = midCenter > -1.8 ? 1 : -1;

    for (let m = 0; m < moduleCount; m++) {
      const s0 = opp.s + m * modStride;
      const s1 = Math.min(sTail, s0 + modLen);
      const midS = (s0 + s1) * 0.5;
      const cx0 = getCenterX(s0);
      const cx1 = getCenterX(s1);
      const cxMid = getCenterX(midS);
      const pMod = cam.projectRaw(cxMid, 1.5, midS);
      if (pMod.rz > -14 && pMod.rz < maxDrawDist + 20) {
        const sideOrder: (-1 | 1)[] = cxMid <= cam.camX ? [-1, 1] : [1, -1];
        const oppModDist = Math.hypot(cxMid - cam.camX, midS - cam.camS);
        items.push({
          dist: pMod.rz,
          draw: () => {
            const oppFastLod = oppModDist > (cam.focal < 450 ? 85 : 135);
            // Ombre sous caisse
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW * 1.06, 0.04, s1),
                cam.projectRaw(cx1 + halfW * 1.06, 0.04, s1),
                cam.projectRaw(cx0 + halfW * 1.06, 0.04, s0),
                cam.projectRaw(cx0 - halfW * 1.06, 0.04, s0),
              ],
              'rgba(0, 0, 0, 0.44)'
            );

            // Plancher inférieur fermé
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW, 0.26, s1),
                cam.projectRaw(cx1 + halfW, 0.26, s1),
                cam.projectRaw(cx0 + halfW, 0.26, s0),
                cam.projectRaw(cx0 - halfW, 0.26, s0),
              ],
              '#1E293B'
            );

            if (oppFastLod) {
              const nearSide = sideOrder[1];
              const wx0 = cx0 + nearSide * halfW;
              const wx1 = cx1 + nearSide * halfW;
              const fastCol = this.shadeHex(m % 2 === 0 ? '#E2E8F0' : '#CBD5E1', Math.max(0.5, 0.26 + daylight * 0.74));
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 0.28, s1),
                  cam.projectRaw(wx1, tramH, s1),
                  cam.projectRaw(wx0, tramH, s0),
                  cam.projectRaw(wx0, 0.28, s0),
                ],
                fastCol
              );
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 0.72, s1),
                  cam.projectRaw(wx1, 1.05, s1),
                  cam.projectRaw(wx0, 1.05, s0),
                  cam.projectRaw(wx0, 0.72, s0),
                ],
                engine.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC'
              );
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 1.16, s1),
                  cam.projectRaw(wx1, 2.52, s1),
                  cam.projectRaw(wx0, 2.52, s0),
                  cam.projectRaw(wx0, 1.16, s0),
                ],
                '#0F172A'
              );
              if (cam.camY < tramH) {
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(cx1 - halfW, tramH, s1),
                    cam.projectRaw(cx1 + halfW, tramH, s1),
                    cam.projectRaw(cx0 + halfW, tramH, s0),
                    cam.projectRaw(cx0 - halfW, tramH, s0),
                  ],
                  '#334155'
                );
              }
            } else {
              // Les deux flancs triés du plus éloigné au plus proche (+ élague paroi cachée si portes fermées)
              const oppHasOpenDoorInMod =
                oppDoorOpen > 0.06 && doorCenters.some((dw) => dw >= s0 && dw <= s1);
              for (const side of sideOrder) {
                if (!oppHasOpenDoorInMod && side === sideOrder[0]) {
                  if (cam.camY < tramH) {
                    this.drawClippedQuad(
                      ctx,
                      cam,
                      [
                        cam.projectRaw(cx1 - halfW, tramH, s1),
                        cam.projectRaw(cx1 + halfW, tramH, s1),
                        cam.projectRaw(cx0 + halfW, tramH, s0),
                        cam.projectRaw(cx0 - halfW, tramH, s0),
                      ],
                      '#334155'
                    );
                  }
                  continue;
                }
                if (oppHasOpenDoorInMod && side === sideOrder[1]) {
                  this.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW + 0.06, 0.36, s1),
                      cam.projectRaw(cx1 + halfW - 0.06, 0.36, s1),
                      cam.projectRaw(cx0 + halfW - 0.06, 0.36, s0),
                      cam.projectRaw(cx0 - halfW + 0.06, 0.36, s0),
                    ],
                    '#475569'
                  );
                  this.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW + 0.06, 2.72, s1),
                      cam.projectRaw(cx1 + halfW - 0.06, 2.72, s1),
                      cam.projectRaw(cx0 + halfW - 0.06, 2.72, s0),
                      cam.projectRaw(cx0 - halfW + 0.06, 2.72, s0),
                    ],
                    '#FEF9C3'
                  );
                  this.drawClippedLine(
                    ctx,
                    cam,
                    cam.projectRaw(cxMid, 0.36, midS),
                    cam.projectRaw(cxMid, 2.7, midS),
                    '#FACC15',
                    2.0
                  );
                }
                this.drawTramModuleWallInteriorAndWindows(
                  ctx,
                  cam,
                  (ws) => getCenterX(ws) + side * halfW,
                  s0,
                  s1,
                  m,
                  oppPaxRatio,
                  daylight,
                  doorCenters,
                  side,
                  side === oppDoorSide ? oppDoorOpen : 0,
                  timeMs
                );
                if (cam.camY < tramH && side === sideOrder[0]) {
                  this.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW, tramH, s1),
                      cam.projectRaw(cx1 + halfW, tramH, s1),
                      cam.projectRaw(cx0 + halfW, tramH, s0),
                      cam.projectRaw(cx0 - halfW, tramH, s0),
                    ],
                    '#334155'
                  );
                }
              }
            }

            // Toit + climatisation HVAC (au-dessus de la paroi proche si caméra haute)
            if (cam.camY >= tramH) {
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(cx1 - halfW, tramH, s1),
                  cam.projectRaw(cx1 + halfW, tramH, s1),
                  cam.projectRaw(cx0 + halfW, tramH, s0),
                  cam.projectRaw(cx0 - halfW, tramH, s0),
                ],
                '#334155'
              );
              if (m % 2 === 0) {
                const hs0 = s0 + 1.2;
                const hs1 = s1 - 1.2;
                const hcx0 = getCenterX(hs0);
                const hcx1 = getCenterX(hs1);
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(hcx1 - 0.65, tramH + 0.22, hs1),
                    cam.projectRaw(hcx1 + 0.65, tramH + 0.22, hs1),
                    cam.projectRaw(hcx0 + 0.65, tramH + 0.22, hs0),
                    cam.projectRaw(hcx0 - 0.65, tramH + 0.22, hs0),
                  ],
                  '#64748B'
                );
              }
            }

            // Pantographe sur les modules 1 et 5
            if (m === 1 || m === moduleCount - 2) {
              const sPanto = (s0 + s1) * 0.5;
              const pCx = getCenterX(sPanto);
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.45, tramH, sPanto),
                cam.projectRaw(pCx, 5.4, sPanto),
                '#94A3B8',
                2.0
              );
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx + 0.45, tramH, sPanto),
                cam.projectRaw(pCx, 5.4, sPanto),
                '#94A3B8',
                2.0
              );
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.65, 5.4, sPanto),
                cam.projectRaw(pCx + 0.65, 5.4, sPanto),
                '#CBD5E1',
                2.4
              );
            }

            if (
              opp.damaged &&
              ((m === 0 && (opp.damagedWorldEnd === 'NEG_S' || opp.damagedWorldEnd === 'BOTH' || !opp.damagedWorldEnd)) ||
                (m === moduleCount - 1 && (opp.damagedWorldEnd === 'POS_S' || opp.damagedWorldEnd === 'BOTH')))
            ) {
              this.drawDamagedModuleOverlay(
                ctx,
                cam,
                cx0,
                cx1,
                s0,
                s1,
                halfW,
                tramH,
                m === 0 ? 'NEG_S' : 'POS_S'
              );
            }
          },
        });
      }

      // Soufflet d'articulation 3D en retrait, trié indépendamment
      if (m < moduleCount - 1) {
        const gS0 = s1;
        const gS1 = Math.min(sTail, s1 + 0.27);
        const jMidS = (gS0 + gS1) * 0.5;
        const jMidX = getCenterX(jMidS);
        const pGw = cam.projectRaw(jMidX, 1.5, jMidS);
        if (pGw.rz > -10 && pGw.rz < maxDrawDist + 20) {
          items.push({
            dist: pGw.rz + 0.18,
            draw: () =>
              this.drawCitadisGangway3D(
                ctx,
                cam,
                getCenterX(gS0),
                getCenterX(gS1),
                gS0,
                gS1,
                halfW * 0.78,
                tramH * 0.89
              ),
          });
        }
      }
    }

    const oppStopped = opp.braking || opp.doorState !== 'CLOSED' || opp.speedMs < 0.4;
    const oppHazardFlash = Boolean((opp.delayedReason || opp.damaged) && Math.floor(timeMs / 320) % 2 === 0);
    const oppNegEndDamaged = Boolean(
      opp.damaged && (opp.damagedWorldEnd === 'NEG_S' || opp.damagedWorldEnd === 'BOTH' || !opp.damagedWorldEnd)
    );
    const oppPosEndDamaged = Boolean(
      opp.damaged && (opp.damagedWorldEnd === 'POS_S' || opp.damagedWorldEnd === 'BOTH')
    );
    const headX = getCenterX(sHead);
    const tailX = getCenterX(sTail);
    const isShuntingOut = opp.turnaroundPhase === 'SHUNT_TO_DEPARTURE';
    const oppDestText =
      engine.getAiNoPassengersDisplay(opp) ?? `${engine.lineId} ${opp.destinationLabel}`;
    const pHead = cam.projectRaw(headX, 1.5, sHead);
    if (pHead.rz > -10 && pHead.rz < maxDrawDist + 20) {
      items.push({
        dist: pHead.rz,
        draw: () => {
          this.drawCitadisEndMask3D(ctx, cam, headX, sHead, halfW, tramH, {
            destText: oppDestText,
            isHeadEnd: !isShuntingOut,
            headlightsOn: opp.headlights,
            powered: true,
            braking: oppStopped,
            hasDriver: !isShuntingOut,
            hazardFlash: oppHazardFlash,
            daylight,
            damaged: oppNegEndDamaged,
          });
        },
      });
    }
    const pTail = cam.projectRaw(tailX, 1.5, sTail);
    if (pTail.rz > -10 && pTail.rz < maxDrawDist + 20) {
      items.push({
        dist: pTail.rz,
        draw: () => {
          this.drawCitadisEndMask3D(ctx, cam, tailX, sTail, halfW, tramH, {
            destText: oppDestText,
            isHeadEnd: isShuntingOut,
            headlightsOn: isShuntingOut && opp.headlights,
            powered: true,
            braking: oppStopped,
            hasDriver: isShuntingOut,
            hazardFlash: oppHazardFlash,
            daylight,
            damaged: oppPosEndDamaged,
          });
        },
      });
    }
  }

  private pushAheadTramToItems(
    items: { dist: number; draw: () => void }[],
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    ahead: AheadTram,
    engine: TramSimulationEngine,
    timeMs = 0,
    daylight = 1,
    maxDrawDist = 9999
  ) {
    const getCenterX = (worldS: number) => engine.getAheadTramCenterX(ahead, worldS);
    const moduleCount = engine.lineId === 'T14' ? 4 : 7;
    const tramLength = engine.getTramLengthM();
    const sRear = ahead.s - tramLength;
    const sFront = ahead.s;
    const halfW = 1.32;
    const tramH = 3.35;
    const modStride = tramLength / moduleCount;
    const modLen = modStride - 0.27;
    const paxRatio = Math.min(1, ahead.passengerCount / Math.max(1, ahead.maxPassengers * 0.72));
    const doorWorlds = [8.5, 14.5, 20.0, 25.0, 30.5, 36.5]
      .map((dc) => sRear + (dc * tramLength) / 45)
      .filter((doorS) => doorS < sFront);
    const aheadDoorOpen = this.computeAiDoorOpening(ahead.doorState, ahead.dwellTimer);
    const midCenter = getCenterX(ahead.s - tramLength * 0.5);
    const nearSt = engine.stations.find((st) => Math.abs(st.s - ahead.s) < 60);
    const aheadDoorSide: -1 | 1 =
      midCenter < -1.8 ? -1 : nearSt?.platformSide === 'LEFT' ? -1 : 1;

    for (let m = 0; m < moduleCount; m++) {
      const s0 = sRear + m * modStride;
      const s1 = Math.min(sFront, s0 + modLen);
      const midS = (s0 + s1) * 0.5;
      const cx0 = getCenterX(s0);
      const cx1 = getCenterX(s1);
      const cxMid = getCenterX(midS);
      const pMod = cam.projectRaw(cxMid, 1.5, midS);
      if (pMod.rz > -14 && pMod.rz < maxDrawDist + 20) {
        const sideOrder: (-1 | 1)[] = cxMid <= cam.camX ? [-1, 1] : [1, -1];
        const aheadModDist = Math.hypot(cxMid - cam.camX, midS - cam.camS);
        items.push({
          dist: pMod.rz,
          draw: () => {
            const aheadFastLod = aheadModDist > (cam.focal < 450 ? 85 : 135);
            // Ombre sous caisse
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW * 1.06, 0.04, s1),
                cam.projectRaw(cx1 + halfW * 1.06, 0.04, s1),
                cam.projectRaw(cx0 + halfW * 1.06, 0.04, s0),
                cam.projectRaw(cx0 - halfW * 1.06, 0.04, s0),
              ],
              'rgba(0, 0, 0, 0.44)'
            );

            // Plancher inférieur fermé
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW, 0.26, s1),
                cam.projectRaw(cx1 + halfW, 0.26, s1),
                cam.projectRaw(cx0 + halfW, 0.26, s0),
                cam.projectRaw(cx0 - halfW, 0.26, s0),
              ],
              '#1E293B'
            );

            if (aheadFastLod) {
              const nearSide = sideOrder[1];
              const wx0 = cx0 + nearSide * halfW;
              const wx1 = cx1 + nearSide * halfW;
              const fastCol = this.shadeHex(m % 2 === 0 ? '#E2E8F0' : '#CBD5E1', Math.max(0.5, 0.26 + daylight * 0.74));
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 0.28, s1),
                  cam.projectRaw(wx1, tramH, s1),
                  cam.projectRaw(wx0, tramH, s0),
                  cam.projectRaw(wx0, 0.28, s0),
                ],
                fastCol
              );
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 0.72, s1),
                  cam.projectRaw(wx1, 1.05, s1),
                  cam.projectRaw(wx0, 1.05, s0),
                  cam.projectRaw(wx0, 0.72, s0),
                ],
                engine.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC'
              );
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 1.16, s1),
                  cam.projectRaw(wx1, 2.52, s1),
                  cam.projectRaw(wx0, 2.52, s0),
                  cam.projectRaw(wx0, 1.16, s0),
                ],
                '#0F172A'
              );
              if (cam.camY < tramH) {
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(cx1 - halfW, tramH, s1),
                    cam.projectRaw(cx1 + halfW, tramH, s1),
                    cam.projectRaw(cx0 + halfW, tramH, s0),
                    cam.projectRaw(cx0 - halfW, tramH, s0),
                  ],
                  '#334155'
                );
              }
            } else {
              // Les deux flancs triés du plus éloigné au plus proche (+ élague paroi cachée si portes fermées)
              const aheadHasOpenDoorInMod =
                aheadDoorOpen > 0.06 && doorWorlds.some((dw) => dw >= s0 && dw <= s1);
              for (const side of sideOrder) {
                if (!aheadHasOpenDoorInMod && side === sideOrder[0]) {
                  if (cam.camY < tramH) {
                    this.drawClippedQuad(
                      ctx,
                      cam,
                      [
                        cam.projectRaw(cx1 - halfW, tramH, s1),
                        cam.projectRaw(cx1 + halfW, tramH, s1),
                        cam.projectRaw(cx0 + halfW, tramH, s0),
                        cam.projectRaw(cx0 - halfW, tramH, s0),
                      ],
                      '#334155'
                    );
                  }
                  continue;
                }
                if (aheadHasOpenDoorInMod && side === sideOrder[1]) {
                  this.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW + 0.06, 0.36, s1),
                      cam.projectRaw(cx1 + halfW - 0.06, 0.36, s1),
                      cam.projectRaw(cx0 + halfW - 0.06, 0.36, s0),
                      cam.projectRaw(cx0 - halfW + 0.06, 0.36, s0),
                    ],
                    '#475569'
                  );
                  this.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW + 0.06, 2.72, s1),
                      cam.projectRaw(cx1 + halfW - 0.06, 2.72, s1),
                      cam.projectRaw(cx0 + halfW - 0.06, 2.72, s0),
                      cam.projectRaw(cx0 - halfW + 0.06, 2.72, s0),
                    ],
                    '#FEF9C3'
                  );
                  this.drawClippedLine(
                    ctx,
                    cam,
                    cam.projectRaw(cxMid, 0.36, midS),
                    cam.projectRaw(cxMid, 2.7, midS),
                    '#FACC15',
                    2.0
                  );
                }
                this.drawTramModuleWallInteriorAndWindows(
                  ctx,
                  cam,
                  (ws) => getCenterX(ws) + side * halfW,
                  s0,
                  s1,
                  m,
                  paxRatio,
                  daylight,
                  doorWorlds,
                  side,
                  side === aheadDoorSide ? aheadDoorOpen : 0,
                  timeMs
                );
                if (cam.camY < tramH && side === sideOrder[0]) {
                  this.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW, tramH, s1),
                      cam.projectRaw(cx1 + halfW, tramH, s1),
                      cam.projectRaw(cx0 + halfW, tramH, s0),
                      cam.projectRaw(cx0 - halfW, tramH, s0),
                    ],
                    '#334155'
                  );
                }
              }
            }

            // Toit + HVAC (au-dessus de la paroi proche si caméra haute)
            if (cam.camY >= tramH) {
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(cx1 - halfW, tramH, s1),
                  cam.projectRaw(cx1 + halfW, tramH, s1),
                  cam.projectRaw(cx0 + halfW, tramH, s0),
                  cam.projectRaw(cx0 - halfW, tramH, s0),
                ],
                '#334155'
              );
              if (m % 2 === 0) {
                const hs0 = s0 + 1.2;
                const hs1 = s1 - 1.2;
                const hcx0 = getCenterX(hs0);
                const hcx1 = getCenterX(hs1);
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(hcx1 - 0.65, tramH + 0.22, hs1),
                    cam.projectRaw(hcx1 + 0.65, tramH + 0.22, hs1),
                    cam.projectRaw(hcx0 + 0.65, tramH + 0.22, hs0),
                    cam.projectRaw(hcx0 - 0.65, tramH + 0.22, hs0),
                  ],
                  '#64748B'
                );
              }
            }

            if (m === 1 || m === moduleCount - 2) {
              const sPanto = (s0 + s1) * 0.5;
              const pCx = getCenterX(sPanto);
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.45, tramH, sPanto),
                cam.projectRaw(pCx, 5.4, sPanto),
                '#94A3B8',
                2.0
              );
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx + 0.45, tramH, sPanto),
                cam.projectRaw(pCx, 5.4, sPanto),
                '#94A3B8',
                2.0
              );
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.65, 5.4, sPanto),
                cam.projectRaw(pCx + 0.65, 5.4, sPanto),
                '#CBD5E1',
                2.4
              );
            }

            if (
              ahead.damaged &&
              ((m === 0 && (ahead.damagedWorldEnd === 'NEG_S' || ahead.damagedWorldEnd === 'BOTH')) ||
                (m === moduleCount - 1 && (ahead.damagedWorldEnd === 'POS_S' || ahead.damagedWorldEnd === 'BOTH' || !ahead.damagedWorldEnd)))
            ) {
              this.drawDamagedModuleOverlay(
                ctx,
                cam,
                cx0,
                cx1,
                s0,
                s1,
                halfW,
                tramH,
                m === 0 ? 'NEG_S' : 'POS_S'
              );
            }
          },
        });
      }

      // Soufflet d'articulation 3D en retrait, trié indépendamment
      if (m < moduleCount - 1) {
        const gS0 = s1;
        const gS1 = Math.min(sFront, s1 + 0.27);
        const jMidS = (gS0 + gS1) * 0.5;
        const jMidX = getCenterX(jMidS);
        const pGw = cam.projectRaw(jMidX, 1.5, jMidS);
        if (pGw.rz > -10 && pGw.rz < maxDrawDist + 20) {
          items.push({
            dist: pGw.rz + 0.18,
            draw: () =>
              this.drawCitadisGangway3D(
                ctx,
                cam,
                getCenterX(gS0),
                getCenterX(gS1),
                gS0,
                gS1,
                halfW * 0.78,
                tramH * 0.89
              ),
          });
        }
      }
    }

    const stopActive = ahead.braking || ahead.doorState !== 'CLOSED' || ahead.speedMs < 0.5;
    const hazardFlash = Boolean((ahead.delayedReason || ahead.damaged) && Math.floor(timeMs / 320) % 2 === 0);
    const aheadNegEndDamaged = Boolean(
      ahead.damaged && (ahead.damagedWorldEnd === 'NEG_S' || ahead.damagedWorldEnd === 'BOTH')
    );
    const aheadPosEndDamaged = Boolean(
      ahead.damaged && (ahead.damagedWorldEnd === 'POS_S' || ahead.damagedWorldEnd === 'BOTH' || !ahead.damagedWorldEnd)
    );
    const rearX = getCenterX(sRear);
    const frontX = getCenterX(sFront);

    const aheadDestText =
      engine.getAiNoPassengersDisplay(ahead) ?? `${engine.lineId} ${ahead.destinationLabel}`;
    const pRear = cam.projectRaw(rearX, 1.5, sRear);
    if (pRear.rz > -10 && pRear.rz < maxDrawDist + 20) {
      items.push({
        dist: pRear.rz,
        draw: () => {
          this.drawCitadisEndMask3D(ctx, cam, rearX, sRear, halfW, tramH, {
            destText: aheadDestText,
            isHeadEnd: false,
            headlightsOn: false,
            powered: true,
            braking: stopActive,
            hasDriver: false,
            hazardFlash,
            daylight,
            damaged: aheadNegEndDamaged,
          });
        },
      });
    }
    const pFront = cam.projectRaw(frontX, 1.5, sFront);
    if (pFront.rz > -10 && pFront.rz < maxDrawDist + 20) {
      items.push({
        dist: pFront.rz,
        draw: () => {
          this.drawCitadisEndMask3D(ctx, cam, frontX, sFront, halfW, tramH, {
            destText: aheadDestText,
            isHeadEnd: true,
            headlightsOn: true,
            powered: true,
            braking: stopActive,
            hasDriver: true,
            hazardFlash,
            daylight,
            damaged: aheadPosEndDamaged,
          });
        },
      });
    }
  }

  private drawCitadisSaloonInterior(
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
    pisInfo?: {
      upcomingStops: string[];
      isStoppingOrAtStop: boolean;
      stopDisplayName: string;
    }
  ) {
    const tramLen = Math.max(10, frontS - rearS);
    const moduleCount = this.lastEngine?.lineId === 'T14' ? 4 : 7;
    const doorCentersFromCabB =
      this.lastEngine?.getDoorCentersFromCabB() ??
      [8.5, 14.5, 20.0, 25.0, 30.5, 36.5].map((distance) => (distance * tramLen) / 45);
    const moduleStride = tramLen / moduleCount;
    const sliceCount = moduleCount === 4 ? 32 : 26;
    const slices: { idx: number; s0: number; s1: number; dist: number }[] = [];
    for (let i = 0; i < sliceCount; i++) {
      const s0 = rearS + 0.6 + (i / sliceCount) * (tramLen - 1.2);
      const s1 = rearS + 0.6 + ((i + 1) / sliceCount) * (tramLen - 1.2);
      slices.push({ idx: i, s0, s1, dist: Math.abs((s0 + s1) * 0.5 - cam.camS) });
    }
    slices.sort((a, b) => b.dist - a.dist);

    const draw3DSeat = (seatS: number, side: -1 | 1, facingSign: 1 | -1) => {
      const cSeat = getCenterX(seatS);
      const xWall = cSeat + side * 1.18;
      const xAisle = cSeat + side * 0.68;
      const sBack = seatS - facingSign * 0.22;
      const sFront = seatS + facingSign * 0.22;
      const seatShade = powered
        ? this.lastEngine?.lineId === 'T14' ? '#007F73' : '#0055A4'
        : '#0B2F59';
      const seatDarkSide = powered
        ? this.lastEngine?.lineId === 'T14' ? '#0F5E56' : '#093B75'
        : '#081D3B';
      const seatEdge = powered
        ? this.lastEngine?.lineId === 'T14' ? '#2DD4BF' : '#0284C7'
        : '#1E3A5F';

      // Piètement métallique 3D sous l'assise
      this.drawWorldBox(
        ctx,
        cam,
        cSeat + side * 0.93 - 0.055,
        cSeat + side * 0.93 + 0.055,
        0.36,
        0.64,
        seatS - 0.045,
        seatS + 0.045,
        '#475569',
        '#334155',
        '#64748B',
        '#1E293B',
        0.7
      );

      // Assise 3D épaisse
      this.drawWorldBox(
        ctx,
        cam,
        xWall,
        xAisle,
        0.64,
        0.74,
        sBack,
        sFront,
        seatDarkSide,
        '#0F172A',
        seatShade,
        seatEdge,
        0.8
      );

      // Dossier 3D épais
      this.drawWorldBox(
        ctx,
        cam,
        xWall,
        xAisle,
        0.74,
        1.25,
        sBack - facingSign * 0.045,
        sBack + facingSign * 0.045,
        seatShade,
        seatDarkSide,
        seatEdge,
        seatEdge,
        0.8
      );

      // Appui-tête 3D
      this.drawWorldBox(
        ctx,
        cam,
        xWall - side * 0.04,
        xAisle + side * 0.04,
        1.25,
        1.40,
        sBack - facingSign * 0.055,
        sBack + facingSign * 0.035,
        '#1E293B',
        '#0F172A',
        '#334155',
        '#475569',
        0.7
      );

      // Accoudoir côté couloir en volume 3D
      this.drawWorldBox(
        ctx,
        cam,
        xAisle - 0.024,
        xAisle + 0.024,
        0.85,
        0.91,
        sBack,
        sFront - facingSign * 0.04,
        '#475569',
        '#334155',
        '#64748B',
        '#1E293B',
        0.6
      );
    };

    for (const sl of slices) {
      const cx0 = getCenterX(sl.s0);
      const cx1 = getCenterX(sl.s1);
      const sMid = (sl.s0 + sl.s1) * 0.5;
      const localM = sMid - rearS;

      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx1 - 1.24, 0.36, sl.s1),
          cam.projectRaw(cx1 + 1.24, 0.36, sl.s1),
          cam.projectRaw(cx0 + 1.24, 0.36, sl.s0),
          cam.projectRaw(cx0 - 1.24, 0.36, sl.s0),
        ],
        '#27303C',
        '#1E293B',
        0.6
      );
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx1 - 0.54, 0.365, sl.s1),
          cam.projectRaw(cx1 + 0.54, 0.365, sl.s1),
          cam.projectRaw(cx0 + 0.54, 0.365, sl.s0),
          cam.projectRaw(cx0 - 0.54, 0.365, sl.s0),
        ],
        '#334155'
      );

      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx1 - 1.22, 2.74, sl.s1),
          cam.projectRaw(cx1 + 1.22, 2.74, sl.s1),
          cam.projectRaw(cx0 + 1.22, 2.74, sl.s0),
          cam.projectRaw(cx0 - 1.22, 2.74, sl.s0),
        ],
        powered ? '#E2E8F0' : '#475569'
      );
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx1 - 0.28, 2.73, sl.s1),
          cam.projectRaw(cx1 + 0.28, 2.73, sl.s1),
          cam.projectRaw(cx0 + 0.28, 2.73, sl.s0),
          cam.projectRaw(cx0 - 0.28, 2.73, sl.s0),
        ],
        powered ? '#FEF9C3' : '#1E293B'
      );

      const nearDoor = doorCentersFromCabB.some((dc) => Math.abs(dc - localM) < 0.96);

      for (const side of [-1, 1] as const) {
        const openings = side < 0 ? doorNegXOpenings : doorPosXOpenings;
        const sideOpenSpans: [number, number][] = [];
        for (let dIdx = 0; dIdx < doorCentersFromCabB.length; dIdx++) {
          const dw = rearS + doorCentersFromCabB[dIdx];
          if (dw + 0.64 < sl.s0 || dw - 0.64 > sl.s1) continue;
          if ((openings[dIdx] ?? 0) > 0.06) {
            sideOpenSpans.push([dw - 0.64, dw + 0.64]);
          }
        }
        const solidWallSpans = this.subtractOpenDoorSpans(sl.s0, sl.s1, sideOpenSpans);

        // Bas de caisse intérieur plein & baies/trumeaux découpés autour des portes ouvertes
        for (const [sp0, sp1] of solidWallSpans) {
          const wcx0 = getCenterX(sp0);
          const wcx1 = getCenterX(sp1);
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(wcx1 + side * 1.26, 0.36, sp1),
              cam.projectRaw(wcx1 + side * 1.26, 1.12, sp1),
              cam.projectRaw(wcx0 + side * 1.26, 1.12, sp0),
              cam.projectRaw(wcx0 + side * 1.26, 0.36, sp0),
            ],
            '#CBD5E1'
          );
          if (!nearDoor) {
            if (sl.idx % 3 === 0) {
              // Montant / trumeau de paroi pleine entre les fenêtres
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wcx1 + side * 1.26, 1.12, sp1),
                  cam.projectRaw(wcx1 + side * 1.26, 2.54, sp1),
                  cam.projectRaw(wcx0 + side * 1.26, 2.54, sp0),
                  cam.projectRaw(wcx0 + side * 1.26, 1.12, sp0),
                ],
                '#DCE3EC',
                '#94A3B8',
                0.8
              );
            } else {
              // Baie vitrée encadrée
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wcx1 + side * 1.26, 1.12, sp1),
                  cam.projectRaw(wcx1 + side * 1.26, 2.54, sp1),
                  cam.projectRaw(wcx0 + side * 1.26, 2.54, sp0),
                  cam.projectRaw(wcx0 + side * 1.26, 1.12, sp0),
                ],
                'rgba(186, 230, 253, 0.08)',
                '#334155',
                1.2
              );
            }
          }
        }
        // Imposte supérieure
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(cx1 + side * 1.26, 2.54, sl.s1),
            cam.projectRaw(cx1 + side * 1.26, 2.74, sl.s1),
            cam.projectRaw(cx0 + side * 1.26, 2.74, sl.s0),
            cam.projectRaw(cx0 + side * 1.26, 2.54, sl.s0),
          ],
          '#E2E8F0'
        );
      }

      if (!nearDoor) {
        const facingSign: 1 | -1 = sl.idx % 2 === 0 ? 1 : -1;
        draw3DSeat(sMid, -1, facingSign);
        draw3DSeat(sMid, 1, facingSign);
      }

      for (const railX of [-0.54, 0.54]) {
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(cx0 + railX, 2.24, sl.s0),
          cam.projectRaw(cx1 + railX, 2.24, sl.s1),
          '#FACC15',
          2.4
        );
        const strapX = getCenterX(sMid) + railX;
        const pStrapTop = cam.project(strapX, 2.24, sMid);
        const pStrapBot = cam.project(strapX, 1.97, sMid);
        if (pStrapTop && pStrapBot) {
          const stSc = (pStrapTop.scale + pStrapBot.scale) * 0.5;
          ctx.strokeStyle = '#94A3B8';
          ctx.lineWidth = Math.max(0.8, stSc * 0.015);
          ctx.beginPath();
          ctx.moveTo(pStrapTop.x, pStrapTop.y);
          ctx.lineTo(pStrapBot.x, pStrapBot.y);
          ctx.stroke();
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = Math.max(1.0, stSc * 0.025);
          ctx.beginPath();
          ctx.arc(pStrapBot.x, pStrapBot.y, Math.max(1.4, stSc * 0.055), 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      if (sl.idx % 2 === 0 || nearDoor) {
        for (const side of [-0.54, 0.54]) {
          this.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(getCenterX(sMid) + side, 0.36, sMid),
            cam.projectRaw(getCenterX(sMid) + side, 2.68, sMid),
            '#FACC15',
            2.5
          );
        }
      }
    }

    const saloonDecorItems: { dist: number; draw: () => void }[] = [];

    // Collerettes d'articulation aux joints entre caisses.
    for (let m = 0; m < moduleCount - 1; m++) {
      const jS0 = rearS + (m + 1) * moduleStride - 0.27;
      const jS1 = Math.min(frontS - 0.6, jS0 + 0.27);
      if (jS1 <= jS0) continue;
      const jMid = (jS0 + jS1) * 0.5;
      const jCx = getCenterX(jMid);
      const pJoint = cam.projectRaw(jCx, 1.5, jMid);
      if (pJoint.rz > -2) {
        saloonDecorItems.push({
          dist: pJoint.rz,
          draw: () => {
            const jc0 = getCenterX(jS0);
            const jc1 = getCenterX(jS1);
            for (const side of [-1, 1] as const) {
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(jc1 + side * 1.14, 0.38, jS1),
                  cam.projectRaw(jc1 + side * 1.14, 2.68, jS1),
                  cam.projectRaw(jc0 + side * 1.14, 2.68, jS0),
                  cam.projectRaw(jc0 + side * 1.14, 0.38, jS0),
                ],
                '#283548',
                '#1E293B',
                0.8
              );
            }
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(jc1 - 1.14, 2.68, jS1),
                cam.projectRaw(jc1 + 1.14, 2.68, jS1),
                cam.projectRaw(jc0 + 1.14, 2.68, jS0),
                cam.projectRaw(jc0 - 1.14, 2.68, jS0),
              ],
              '#1E293B'
            );
          },
        });
      }
    }

    // Portes intérieures animées + bandeau LED vert (ouvert) / rouge (fermé) au-dessus de chaque porte
    for (let dIdx = 0; dIdx < doorCentersFromCabB.length; dIdx++) {
      const dS = rearS + doorCentersFromCabB[dIdx];
      const cxD = getCenterX(dS);
      const pDoorItem = cam.projectRaw(cxD, 1.5, dS);
      if (pDoorItem.rz > -2) {
        saloonDecorItems.push({
          dist: pDoorItem.rz,
          draw: () => {
            for (const side of [-1, 1] as const) {
              const op = side < 0 ? (doorNegXOpenings[dIdx] ?? 0) : (doorPosXOpenings[dIdx] ?? 0);
              const wX = cxD + side * 1.25;
              const leafSplit = op * 0.58;
              const isOpen = op > 0.08;

              for (const leafSign of [-1, 1] as const) {
                const ls0 = dS + leafSign * (0.02 + leafSplit);
                const ls1 = dS + leafSign * (0.63 + leafSplit);
                const a = Math.min(ls0, ls1);
                const b = Math.max(ls0, ls1);
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wX, 0.36, b),
                    cam.projectRaw(wX, 2.38, b),
                    cam.projectRaw(wX, 2.38, a),
                    cam.projectRaw(wX, 0.36, a),
                  ],
                  '#E2E8F0',
                  '#334155',
                  1.0
                );
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wX - side * 0.01, 1.15, b - 0.06),
                    cam.projectRaw(wX - side * 0.01, 2.26, b - 0.06),
                    cam.projectRaw(wX - side * 0.01, 2.26, a + 0.06),
                    cam.projectRaw(wX - side * 0.01, 1.15, a + 0.06),
                  ],
                  'rgba(186, 230, 253, 0.16)',
                  '#475569',
                  0.8
                );
              }

              // LED intérieure au-dessus de l'imposte (vert = ouvert, rouge = fermé)
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wX - side * 0.02, 2.56, dS + 0.45),
                  cam.projectRaw(wX - side * 0.02, 2.65, dS + 0.45),
                  cam.projectRaw(wX - side * 0.02, 2.65, dS - 0.45),
                  cam.projectRaw(wX - side * 0.02, 2.56, dS - 0.45),
                ],
                isOpen ? '#22C55E' : '#EF4444'
              );

              // Seuil de porte antidérapant IDFM (bande jaune + liseré bleu)
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wX - side * 0.02, 0.368, dS + 0.62),
                  cam.projectRaw(wX - side * 0.24, 0.368, dS + 0.62),
                  cam.projectRaw(wX - side * 0.24, 0.368, dS - 0.62),
                  cam.projectRaw(wX - side * 0.02, 0.368, dS - 0.62),
                ],
                '#FACC15',
                '#0055A4',
                0.7
              );
            }
          },
        });
      }
    }

    // Mobilier & équipements Île-de-France Mobilités (valideurs Navigo, cloisons pare-vent, appuis ischiatiques, espace PMR, corbeilles, plans de ligne)
    const isT14Interior = this.lastEngine?.lineId === 'T14';
    const idfmPrimary = isT14Interior ? '#008C7E' : '#0055A4';
    const idfmAccent = isT14Interior ? '#14B8A6' : '#00A9E0';
    const idfmRibbon = isT14Interior ? '#00A896' : '#0099D5';

    const navigoFaceTex = this.getWorldSignTexture(
      `IDFM_VALIDATOR:${isT14Interior ? 'T14' : 'T9'}:${powered ? 1 : 0}`,
      128,
      192,
      (c, cw, ch) => {
        // Corps principal bleu IDFM / turquoise Navigo
        c.fillStyle = idfmPrimary;
        c.fillRect(0, 0, cw, ch);
        c.fillStyle = '#0B172A';
        c.beginPath();
        c.roundRect(10, 10, cw - 20, 48, 8);
        c.fill();
        // Bande LED d'état (vert = actif)
        c.fillStyle = powered ? '#22C55E' : '#334155';
        c.beginPath();
        c.roundRect(18, 22, cw - 36, 10, 5);
        c.fill();
        c.fillStyle = powered ? '#E2E8F0' : '#475569';
        c.font = '700 13px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.fillText('NAVIGO', cw * 0.5, 50);

        // Cible NFC sans contact
        c.fillStyle = idfmAccent;
        c.beginPath();
        c.roundRect(12, 72, cw - 24, 92, 16);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.92)';
        c.beginPath();
        c.arc(cw * 0.5, 118, 28, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = idfmPrimary;
        c.lineWidth = 4;
        for (const rad of [10, 17, 24]) {
          c.beginPath();
          c.arc(cw * 0.5, 120, rad, -Math.PI * 0.78, -Math.PI * 0.22);
          c.stroke();
        }
        c.fillStyle = '#0F172A';
        c.fillRect(16, 172, cw - 32, 10);
      }
    );

    const pmrFloorTex = this.getWorldSignTexture('IDFM_PMR_FLOOR', 128, 128, (c, cw, ch) => {
      c.fillStyle = '#0284C7';
      c.beginPath();
      c.roundRect(4, 4, cw - 8, ch - 8, 14);
      c.fill();
      c.strokeStyle = '#FFFFFF';
      c.lineWidth = 6;
      c.beginPath();
      c.roundRect(12, 12, cw - 24, ch - 24, 10);
      c.stroke();
      // Pictogramme fauteuil roulant stylisé
      c.fillStyle = '#FFFFFF';
      c.beginPath();
      c.arc(54, 34, 9, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#FFFFFF';
      c.lineWidth = 8;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(52, 46);
      c.lineTo(52, 74);
      c.lineTo(76, 74);
      c.lineTo(86, 94);
      c.stroke();
      c.lineWidth = 7;
      c.beginPath();
      c.arc(56, 78, 20, Math.PI * 0.25, Math.PI * 1.15);
      c.stroke();
    });

    for (let dIdx = 0; dIdx < doorCentersFromCabB.length; dIdx++) {
      const dS = rearS + doorCentersFromCabB[dIdx];
      const cxD = getCenterX(dS);
      const pVest = cam.projectRaw(cxD, 1.15, dS);
      if (pVest.rz <= 0.2 || pVest.rz > 44) continue;

      const isPmrDoor = dIdx === Math.floor(doorCentersFromCabB.length / 2) - 1 || dIdx === Math.floor(doorCentersFromCabB.length / 2);

      saloonDecorItems.push({
        dist: pVest.rz + 0.05,
        draw: () => {
          for (const side of [-1, 1] as const) {
              // Cloisons pare-vent vitrées 3D encadrant le vestibule de porte
            for (const endSign of [-1, 1] as const) {
              const partS = dS + endSign * 0.72;
              const pCx = getCenterX(partS);
              const xOuter = pCx + side * 1.22;
              const xInner = pCx + side * 0.86;
              // Montant vertical anthracite 3D
              this.drawWorldBox(
                ctx,
                cam,
                xInner - 0.025,
                xInner + 0.025,
                0.36,
                2.08,
                partS - 0.025,
                partS + 0.025,
                '#334155',
                '#1E293B',
                '#475569'
              );
              // Vitre feuilletée translucide
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(xOuter, 0.76, partS),
                  cam.projectRaw(xInner, 0.76, partS),
                  cam.projectRaw(xInner, 2.02, partS),
                  cam.projectRaw(xOuter, 2.02, partS),
                ],
                'rgba(186, 230, 253, 0.16)',
                '#475569',
                0.85
              );
              // Bande signalétique IDFM sur la cloison vitrée
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(xOuter, 1.22, partS),
                  cam.projectRaw(xInner, 1.22, partS),
                  cam.projectRaw(xInner, 1.32, partS),
                  cam.projectRaw(xOuter, 1.32, partS),
                ],
                idfmRibbon,
                '#FFFFFF',
                0.55
              );
              // Traverse supérieure & caisson bas plein 3D
              this.drawWorldBox(
                ctx,
                cam,
                xOuter,
                xInner,
                2.02,
                2.08,
                partS - 0.022,
                partS + 0.022,
                '#334155',
                '#1E293B',
                '#475569'
              );
              this.drawWorldBox(
                ctx,
                cam,
                xOuter,
                xInner,
                0.36,
                0.76,
                partS - 0.028,
                partS + 0.028,
                '#1E293B',
                '#0F172A',
                '#334155',
                '#475569',
                0.7
              );
            }

            // Valideur Navigo / IDFM monté sur poteau vertical 3D près de chaque porte
            const valS = dS + (dIdx % 2 === 0 ? -0.92 : 0.92);
            const vCx = getCenterX(valS);
            const poleX = vCx + side * 0.94;
            this.drawWorldBox(
              ctx,
              cam,
              poleX - 0.025,
              poleX + 0.025,
              0.36,
              2.66,
              valS - 0.025,
              valS + 0.025,
              '#EAB308',
              '#CA8A04',
              '#FEF08A'
            );
            // Bouton d'ouverture / arrêt demandé sur le poteau
            const btnP = cam.project(poleX - side * 0.03, 1.18, valS - 0.02);
            if (btnP && btnP.rz > 0.3 && btnP.rz < 26) {
              const bSc = Math.max(1.8, btnP.scale * 0.055);
              ctx.fillStyle = idfmPrimary;
              ctx.fillRect(btnP.x - bSc * 0.75, btnP.y - bSc * 1.1, bSc * 1.5, bSc * 2.2);
              ctx.fillStyle = powered ? '#22C55E' : '#475569';
              ctx.beginPath();
              ctx.arc(btnP.x, btnP.y, bSc * 0.48, 0, Math.PI * 2);
              ctx.fill();
            }

            // Boîtier 3D agrandi & bien visible du valideur Navigo (fix xMin/xMax inversé pour side < 0)
            const vBoxX = vCx + side * 0.94;
            const vHalfW = 0.14;
            const vFaceS0 = valS - 0.13;
            const vFaceS1 = valS + 0.13;
            const vBot = 0.86;
            const vTop = 1.40;
            const vx0 = vBoxX - vHalfW;
            const vx1 = vBoxX + vHalfW;
            this.drawWorldBox(
              ctx,
              cam,
              vx0,
              vx1,
              vBot,
              vTop,
              vFaceS0,
              vFaceS1,
              idfmPrimary,
              '#0B2545',
              idfmAccent,
              '#0F172A',
              0.9
            );
            // Face texturée Navigo orientée dans l'axe du couloir (visible de loin & en entrant)
            const pValFace = cam.project(vBoxX, (vBot + vTop) * 0.5, valS);
            if (pValFace && pValFace.rz > 0.25 && pValFace.rz < 34) {
              const fS = cam.camS < valS ? vFaceS0 - 0.008 : vFaceS1 + 0.008;
              this.drawTexturedQuadCross(
                ctx,
                cam,
                navigoFaceTex,
                fS,
                Math.min(vx0 + 0.01, vx1 - 0.01),
                Math.max(vx0 + 0.01, vx1 - 0.01),
                vBot + 0.02,
                vTop - 0.02,
                1
              );
              // Bandeau LED vert + pastille NFC également visibles sur la face latérale (face aux portes)
              const sideFaceX = side > 0 ? vx0 - 0.005 : vx1 + 0.005;
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(sideFaceX, vTop - 0.12, vFaceS1 - 0.03),
                  cam.projectRaw(sideFaceX, vTop - 0.05, vFaceS1 - 0.03),
                  cam.projectRaw(sideFaceX, vTop - 0.05, vFaceS0 + 0.03),
                  cam.projectRaw(sideFaceX, vTop - 0.12, vFaceS0 + 0.03),
                ],
                powered ? '#22C55E' : '#475569'
              );
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(sideFaceX, vBot + 0.1, vFaceS1 - 0.035),
                  cam.projectRaw(sideFaceX, vTop - 0.17, vFaceS1 - 0.035),
                  cam.projectRaw(sideFaceX, vTop - 0.17, vFaceS0 + 0.035),
                  cam.projectRaw(sideFaceX, vBot + 0.1, vFaceS0 + 0.035),
                ],
                idfmAccent,
                '#FFFFFF',
                0.7
              );
            }

            // Corbeille de propreté IDFM 3D compacte près des portes paires
            if (dIdx % 2 === 1) {
              const binS = dS + 1.08;
              const bCx = getCenterX(binS);
              const bx0 = bCx + side * 1.19;
              const bx1 = bCx + side * 1.02;
              this.drawWorldBox(
                ctx,
                cam,
                bx0,
                bx1,
                0.36,
                0.82,
                binS - 0.11,
                binS + 0.11,
                '#334155',
                '#1E293B',
                '#475569',
                '#0F172A',
                0.7
              );
              this.drawWorldBox(
                ctx,
                cam,
                bx0,
                bx1,
                0.82,
                0.88,
                binS - 0.12,
                binS + 0.12,
                idfmPrimary,
                '#0B2545',
                idfmAccent,
                '#0F172A',
                0.6
              );
            }

            // Bandeau plan de ligne IDFM au-dessus des vitres latérales
            const mapS0 = dS - 1.55;
            const mapS1 = dS - 0.88;
            if (mapS0 > rearS + 1.4 && mapS1 < frontS - 1.4) {
              const mc0 = getCenterX(mapS0);
              const mc1 = getCenterX(mapS1);
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(mc1 + side * 1.245, 2.42, mapS1),
                  cam.projectRaw(mc1 + side * 1.245, 2.53, mapS1),
                  cam.projectRaw(mc0 + side * 1.245, 2.53, mapS0),
                  cam.projectRaw(mc0 + side * 1.245, 2.42, mapS0),
                ],
                '#F8FAFC',
                '#94A3B8',
                0.55
              );
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(mc0 + side * 1.24, 2.475, mapS0 + 0.06),
                cam.projectRaw(mc1 + side * 1.24, 2.475, mapS1 - 0.06),
                idfmRibbon,
                2.2
              );
            }

            // Appuis ischiatiques & marquage espace PMR dans les modules centraux
            if (isPmrDoor && side < 0) {
              const leanS0 = dS - 1.85;
              const leanS1 = dS - 0.92;
              const lc0 = getCenterX(leanS0);
              const lc1 = getCenterX(leanS1);
              // Barre inox horizontale
              this.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(lc0 + side * 1.06, 0.94, leanS0),
                cam.projectRaw(lc1 + side * 1.06, 0.94, leanS1),
                '#CBD5E1',
                2.4
              );
              // Coussin rembourré bleu IDFM
              this.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(lc1 + side * 1.14, 0.86, leanS1),
                  cam.projectRaw(lc1 + side * 1.14, 1.04, leanS1),
                  cam.projectRaw(lc0 + side * 1.14, 1.04, leanS0),
                  cam.projectRaw(lc0 + side * 1.14, 0.86, leanS0),
                ],
                idfmPrimary,
                idfmAccent,
                0.7
              );
              // Marquage au sol bleu PMR
              const pmrS = (leanS0 + leanS1) * 0.5;
              const pmrCx = getCenterX(pmrS);
              const pPmr = cam.project(pmrCx - 0.62, 0.37, pmrS);
              if (pPmr && pPmr.rz > 0.3 && pPmr.rz < 26) {
                this.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(pmrCx - 0.92, 0.37, pmrS + 0.34),
                    cam.projectRaw(pmrCx - 0.32, 0.37, pmrS + 0.34),
                    cam.projectRaw(pmrCx - 0.32, 0.37, pmrS - 0.34),
                    cam.projectRaw(pmrCx - 0.92, 0.37, pmrS - 0.34),
                  ],
                  '#0284C7',
                  '#FFFFFF',
                  0.85
                );
                // Pictogramme fauteuil roulant sur le marquage
                const pTex = cam.project(pmrCx - 0.62, 0.372, pmrS);
                if (pTex && pTex.scale > 6) {
                  const sz = Math.min(34, pTex.scale * 0.42);
                  ctx.drawImage(pmrFloorTex, pTex.x - sz * 0.5, pTex.y - sz * 0.5, sz, sz);
                }
              }
            }
          }
        },
      });
    }

    const visPaxInside =
      passengerCount <= 0
        ? 0
        : Math.min(168, Math.max(2, Math.round(passengerCount * 0.56)));
    if (visPaxInside > 0) {
      const paxColors = [
        '#0EA5E9',
        '#E2E8F0',
        '#F59E0B',
        '#10B981',
        '#EC4899',
        '#6366F1',
        '#475569',
        '#334155',
        '#FB7185',
        '#14B8A6',
      ];
      const skinTones = ['#FDBA74', '#E0AC69', '#8D5524', '#F1C27D'];

      // Remplir d'abord les places assises (~46), puis densifier allées, plateformes portes et intercirculations quand la rame est pleine
      const seatedQuota = Math.min(visPaxInside, 46);
      for (let p = 0; p < visPaxInside; p++) {
        const seated = p < seatedQuota;
        let pS: number;
        let latX: number;
        if (seated) {
          const frac = (p + 0.5) / Math.max(1, seatedQuota);
          pS = rearS + 2.3 + frac * (tramLen - 4.6);
          const localM = pS - rearS;
          const nearDoor = doorCentersFromCabB.some((dc) => Math.abs(dc - localM) < 1.12);
          if (nearDoor) {
            pS += p % 2 === 0 ? 1.15 : -1.15;
          }
          latX = (p % 2 === 0 ? -1 : 1) * 0.92;
        } else {
          const standIdx = p - seatedQuota;
          const standTotal = Math.max(1, visPaxInside - seatedQuota);
          const hash = Math.sin(standIdx * 12.9898 + 78.233) * 43758.5453;
          const jitter = hash - Math.floor(hash);
          const baseFrac = (standIdx + 0.35 + jitter * 0.3) / standTotal;
          pS = rearS + 2.0 + Math.min(0.99, Math.max(0.01, baseFrac)) * (tramLen - 4.0);
          const localM = pS - rearS;
          const nearDoor = doorCentersFromCabB.some((dc) => Math.abs(dc - localM) < 1.2);
          const laneHash = Math.sin(standIdx * 41.13 + 9.7) * 19341.2;
          const laneFrac = laneHash - Math.floor(laneHash);
          const laneSpread = nearDoor ? 0.72 : 0.48;
          latX = (laneFrac * 2 - 1) * laneSpread;
        }

        const worldX = getCenterX(pS) + latX;
        const pPaxDepth = cam.projectRaw(worldX, 1.1, pS);
        if (pPaxDepth.rz < 1.05) continue;

        const coat = paxColors[p % paxColors.length];
        const skin = skinTones[p % skinTones.length];
        const heightVar = seated ? 1 : 0.93 + ((p * 7) % 11) * 0.011;
        const holdsPole = !seated && p % 3 === 0;
        saloonDecorItems.push({
          dist: pPaxDepth.rz,
          draw: () => {
            const footY = seated ? 0.72 : 0.36;
            const headY = seated ? 1.56 : 0.36 + 1.62 * heightVar;
            const pf = cam.project(worldX, footY, pS);
            const ph = cam.project(worldX, headY, pS);
            if (!pf || !ph) return;
            const hPx = pf.y - ph.y;
            if (hPx < 4.5) return;

            const sway = seated ? 0 : Math.sin(timeMs * 0.0022 + p * 1.7) * hPx * 0.012;
            if (!seated) {
              ctx.fillStyle = '#0F172A';
              ctx.fillRect(pf.x - hPx * 0.11 + sway, ph.y + hPx * 0.56, hPx * 0.09, hPx * 0.44);
              ctx.fillRect(pf.x + hPx * 0.02 + sway, ph.y + hPx * 0.56, hPx * 0.09, hPx * 0.44);
              if (holdsPole) {
                const armSide = latX < 0 ? 1 : -1;
                ctx.strokeStyle = coat;
                ctx.lineWidth = Math.max(1.4, hPx * 0.07);
                ctx.beginPath();
                ctx.moveTo(pf.x + armSide * hPx * 0.14 + sway, ph.y + hPx * 0.28);
                ctx.lineTo(pf.x + armSide * hPx * 0.24 + sway, ph.y + hPx * 0.06);
                ctx.stroke();
              }
            }
            ctx.fillStyle = coat;
            ctx.beginPath();
            ctx.roundRect(
              pf.x - hPx * 0.19 + sway,
              ph.y + hPx * (seated ? 0.25 : 0.22),
              hPx * 0.38,
              hPx * (seated ? 0.62 : 0.38),
              Math.max(2, hPx * 0.06)
            );
            ctx.fill();
            ctx.fillStyle = skin;
            ctx.beginPath();
            ctx.arc(pf.x + sway, ph.y + hPx * 0.12, Math.max(2, hPx * 0.11), 0, Math.PI * 2);
            ctx.fill();
          },
        });
      }
    }

    const hh = Math.floor(hourDecimal) % 24;
    const mm = Math.floor((hourDecimal - Math.floor(hourDecimal)) * 60);
    const clockStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

    const upcomingStops =
      pisInfo?.upcomingStops && pisInfo.upcomingStops.length > 0
        ? pisInfo.upcomingStops.slice(0, 4)
        : [nextStationName];
    const isStoppingOrAtStop = pisInfo?.isStoppingOrAtStop ?? false;
    const stopDisplayName = pisInfo?.stopDisplayName || nextStationName;

    // Évaluer la visibilité des écrans PIS en coordonnées 3D avant d'avancer les transitions
    let anyScreenVisible = false;
    const screenPositions: { sScr: number; cx: number; rz: number }[] = [];
    const screenLocalOffsets = moduleCount === 4 ? [8.2, 18.6, 28.8] : [11.5, 22.5, 33.5];
    for (const scrLocal of screenLocalOffsets) {
      const sScr = rearS + scrLocal;
      const cx = getCenterX(sScr);
      const pScrRaw = cam.projectRaw(cx, 2.38, sScr);
      screenPositions.push({ sScr, cx, rz: pScrRaw.rz });
      if (powered) {
        const pScr = cam.project(cx, 2.38, sScr);
        if (
          pScr &&
          pScr.rz > 0.3 &&
          pScr.scale * 1.18 >= 36 &&
          pScr.x + pScr.scale * 0.65 > 0 &&
          pScr.x - pScr.scale * 0.65 < ctx.canvas.width &&
          pScr.y + pScr.scale * 0.25 > 0 &&
          pScr.y - pScr.scale * 0.25 < ctx.canvas.height
        ) {
          anyScreenVisible = true;
        }
      }
    }

    if (anyScreenVisible) {
      const dtPis =
        this.saloonPisLastFrameMs > 0
          ? Math.min(0.1, Math.max(0, (timeMs - this.saloonPisLastFrameMs) / 1000))
          : 0.016;
      this.saloonPisLastFrameMs = timeMs;
      this.saloonPisClockSec = (this.saloonPisClockSec + dtPis) % 10.65;
      const targetStopBlend = isStoppingOrAtStop ? 1 : 0;
      if (this.saloonPisStopBlend < targetStopBlend) {
        this.saloonPisStopBlend = Math.min(1, this.saloonPisStopBlend + dtPis / 0.55);
      } else if (this.saloonPisStopBlend > targetStopBlend) {
        this.saloonPisStopBlend = Math.max(0, this.saloonPisStopBlend - dtPis / 0.55);
      }
    } else {
      this.saloonPisLastFrameMs = 0;
    }

    const easeInOutCubic = (t: number) =>
      t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const cycleDur = 3.55;
    const dwellDur = 3.0;
    const slideIdx = Math.floor(this.saloonPisClockSec / cycleDur) % 3;
    const slideLocal = this.saloonPisClockSec % cycleDur;
    const transT =
      slideLocal > dwellDur
        ? easeInOutCubic(Math.min(1, (slideLocal - dwellDur) / (cycleDur - dwellDur)))
        : 0;
    const stopEase = easeInOutCubic(this.saloonPisStopBlend);

    const isAtStop = this.saloonPisStopBlend > 0.4;
    const isT14Line = this.lastEngine?.lineId === 'T14';
    const pisTex =
      powered && anyScreenVisible
        ? isT14Line
          ? drawT14SaloonPisTexture(
              destName,
              nextStationName,
              clockStr,
              this.lastEngine?.tram.speedKmh ?? 0,
              stopDisplayName,
              isAtStop
            )
          : this.renderSaloonPisTexture(
              destName,
              nextStationName,
              upcomingStops,
              clockStr,
              stopDisplayName,
              slideIdx,
              transT,
              stopEase
            )
        : null;

    for (const { sScr, cx, rz } of screenPositions) {
      if (rz <= 0.1) continue;
      saloonDecorItems.push({
        dist: rz,
        draw: () => {
          for (const sx of [-0.35, 0.35]) {
            this.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(cx + sx, 2.72, sScr),
              cam.projectRaw(cx + sx, 2.56, sScr),
              '#475569',
              1.8
            );
          }
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(cx - 0.61, 2.56, sScr),
              cam.projectRaw(cx + 0.61, 2.56, sScr),
              cam.projectRaw(cx + 0.61, 2.2, sScr),
              cam.projectRaw(cx - 0.61, 2.2, sScr),
            ],
            '#0F172A',
            '#334155',
            1.0
          );
          if (pisTex) {
            this.drawTexturedQuadCross(ctx, cam, pisTex, sScr, cx - 0.57, cx + 0.57, 2.22, 2.54, 2);
          } else {
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx - 0.57, 2.54, sScr),
                cam.projectRaw(cx + 0.57, 2.54, sScr),
                cam.projectRaw(cx + 0.57, 2.22, sScr),
                cam.projectRaw(cx - 0.57, 2.22, sScr),
              ],
              powered ? '#082F49' : '#090D12'
            );
          }
        },
      });
    }

    saloonDecorItems.sort((a, b) => b.dist - a.dist);
    for (const item of saloonDecorItems) {
      item.draw();
    }

    for (const cabInfo of [
      { sWall: rearS + 1.1, label: 'CABINE B' },
      { sWall: frontS - 1.1, label: 'CABINE A' },
    ]) {
      const cx = getCenterX(cabInfo.sWall);
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx - 1.22, 0.36, cabInfo.sWall),
          cam.projectRaw(cx + 1.22, 0.36, cabInfo.sWall),
          cam.projectRaw(cx + 1.22, 2.7, cabInfo.sWall),
          cam.projectRaw(cx - 1.22, 2.7, cabInfo.sWall),
        ],
        'rgba(15, 23, 42, 0.88)',
        '#475569',
        1.5
      );
      const pDoor = cam.project(cx, 1.75, cabInfo.sWall);
      if (pDoor && pDoor.rz > 0.3 && pDoor.rz < 42) {
        const tex = this.getWorldSignTexture(`CABPLAQUE:${cabInfo.label}`, 192, 56, (c, cw, ch) => {
          c.fillStyle = '#0066CC';
          c.beginPath();
          c.roundRect(0, 0, cw, ch, 10);
          c.fill();
          c.fillStyle = '#FFFFFF';
          c.font = '700 28px "Outfit", sans-serif';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(cabInfo.label, cw * 0.5, ch * 0.52);
        });
        this.drawTexturedQuadCross(ctx, cam, tex, cabInfo.sWall, cx - 0.42, cx + 0.42, 1.63, 1.87, 1);
      }
    }
  }

  /**
   * Véhicule routier profilé haute fidélité (berline, SUV, utilitaire, bus RATP, Police, SAMU, chantier)
   */
  private drawDetailedSideProfileVehicle(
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
    const daylight = opts.daylight ?? 1;
    const rainIntensity = opts.rainIntensity ?? 0;
    const dayFactor = 0.28 + daylight * 0.72;
    const xL = cx - wPx * 0.5;
    const xR = cx + wPx * 0.5;
    const topY = groundY - hPx;

    ctx.save();
    // Ombre de contact sous véhicule
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.ellipse(cx, groundY - 1, wPx * 0.54, Math.max(2, hPx * 0.11), 0, 0, Math.PI * 2);
    ctx.fill();

    // Profil de caisse selon la catégorie
    const bodyBase =
      opts.kind === 'BUS'
        ? '#F8FAFC'
        : opts.kind === 'POLICE' || opts.kind === 'SAMU' || opts.kind === 'WORK_VAN'
          ? '#F8FAFC'
          : opts.color;
    const chassisBottomY = groundY - hPx * 0.14;
    const bodyBotCol = this.shadeHex(bodyBase, Math.max(0.32, dayFactor * 0.72));
    if (wPx > 28) {
      const bodyTopCol = this.shadeHex(bodyBase, Math.min(1.08, dayFactor + 0.14));
      const y0 = Math.round(topY);
      const y1 = Math.round(groundY);
      let ctxGradMap = this.roadBodyGradCache.get(ctx);
      if (!ctxGradMap) {
        ctxGradMap = new Map<string, CanvasGradient>();
        this.roadBodyGradCache.set(ctx, ctxGradMap);
      }
      const gradKey = `${y0}|${y1}|${bodyTopCol}|${bodyBotCol}`;
      let bodyGrad = ctxGradMap.get(gradKey);
      if (!bodyGrad) {
        bodyGrad = ctx.createLinearGradient(0, y0, 0, y1);
        bodyGrad.addColorStop(0, bodyTopCol);
        bodyGrad.addColorStop(1, bodyBotCol);
        if (ctxGradMap.size >= 96) {
          ctxGradMap.clear();
        }
        ctxGradMap.set(gradKey, bodyGrad);
      }
      ctx.fillStyle = bodyGrad;
    } else {
      ctx.fillStyle = this.shadeHex(bodyBase, Math.min(1.04, dayFactor * 0.94));
    }
    ctx.beginPath();
    if (opts.kind === 'BUS') {
      ctx.roundRect(xL, topY + hPx * 0.04, wPx, chassisBottomY - (topY + hPx * 0.04), [
        Math.max(3, wPx * 0.04),
        Math.max(3, wPx * 0.04),
        2,
        2,
      ]);
      ctx.fill();
      // Bandeau turquoise RATP + bleu IDFM
      ctx.fillStyle = '#00AA91';
      ctx.fillRect(xL, groundY - hPx * 0.38, wPx, hPx * 0.18);
      ctx.fillStyle = '#0066CC';
      ctx.fillRect(xL, topY + hPx * 0.05, wPx, hPx * 0.08);
      // Blocs climatisation toiture
      ctx.fillStyle = this.shadeHex('#CBD5E1', dayFactor);
      ctx.fillRect(xL + wPx * 0.18, topY - hPx * 0.03, wPx * 0.24, hPx * 0.07);
      ctx.fillRect(xL + wPx * 0.56, topY - hPx * 0.03, wPx * 0.22, hPx * 0.07);
    } else if (opts.kind === 'VAN' || opts.kind === 'SAMU' || opts.kind === 'WORK_VAN') {
      const noseSlope = wPx * 0.13;
      if (dirSign > 0) {
        ctx.moveTo(xL, chassisBottomY);
        ctx.lineTo(xL, topY + hPx * 0.08);
        ctx.lineTo(xR - noseSlope * 1.4, topY + hPx * 0.08);
        ctx.lineTo(xR - noseSlope * 0.35, topY + hPx * 0.45);
        ctx.lineTo(xR, topY + hPx * 0.54);
        ctx.lineTo(xR, chassisBottomY);
      } else {
        ctx.moveTo(xL, chassisBottomY);
        ctx.lineTo(xL, topY + hPx * 0.54);
        ctx.lineTo(xL + noseSlope * 0.35, topY + hPx * 0.45);
        ctx.lineTo(xL + noseSlope * 1.4, topY + hPx * 0.08);
        ctx.lineTo(xR, topY + hPx * 0.08);
        ctx.lineTo(xR, chassisBottomY);
      }
      ctx.closePath();
      ctx.fill();
    } else {
      // SEDAN, SUV, POLICE : capot avant profilé + habitacle vitré + hayon/coffre
      const isSuv = opts.kind === 'SUV' || opts.kind === 'POLICE';
      const hoodLen = wPx * 0.24;
      const rearSlope = wPx * (isSuv ? 0.12 : 0.2);
      if (dirSign > 0) {
        ctx.moveTo(xL, chassisBottomY);
        ctx.lineTo(xL + wPx * 0.02, topY + hPx * 0.44);
        ctx.lineTo(xL + rearSlope, topY + hPx * 0.05);
        ctx.lineTo(xR - hoodLen - wPx * 0.12, topY + hPx * 0.05);
        ctx.lineTo(xR - hoodLen, topY + hPx * 0.43);
        ctx.lineTo(xR - wPx * 0.02, topY + hPx * 0.52);
        ctx.lineTo(xR, chassisBottomY);
      } else {
        ctx.moveTo(xL, chassisBottomY);
        ctx.lineTo(xL + wPx * 0.02, topY + hPx * 0.52);
        ctx.lineTo(xL + hoodLen, topY + hPx * 0.43);
        ctx.lineTo(xL + hoodLen + wPx * 0.12, topY + hPx * 0.05);
        ctx.lineTo(xR - rearSlope, topY + hPx * 0.05);
        ctx.lineTo(xR - wPx * 0.02, topY + hPx * 0.44);
        ctx.lineTo(xR, chassisBottomY);
      }
      ctx.closePath();
      ctx.fill();
    }

    // Livrées spéciales (Police, SAMU, Chantier RATP)
    if (opts.kind === 'POLICE') {
      ctx.fillStyle = '#1D4ED8';
      ctx.fillRect(xL + wPx * 0.04, groundY - hPx * 0.42, wPx * 0.92, hPx * 0.16);
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(xL + wPx * 0.04, groundY - hPx * 0.27, wPx * 0.92, hPx * 0.04);
    } else if (opts.kind === 'SAMU') {
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(xL + wPx * 0.03, groundY - hPx * 0.42, wPx * 0.94, hPx * 0.17);
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(xL + wPx * 0.2, topY + hPx * 0.24, wPx * 0.34, hPx * 0.12);
    } else if (opts.kind === 'WORK_VAN') {
      ctx.fillStyle = '#F97316';
      ctx.fillRect(xL + wPx * 0.03, groundY - hPx * 0.42, wPx * 0.94, hPx * 0.16);
    }

    // Pare-chocs bas sombre
    ctx.fillStyle = '#111827';
    ctx.fillRect(xL, chassisBottomY - hPx * 0.04, wPx, hPx * 0.09);

    // Vitrages profilés + montants + reflets ciel
    ctx.fillStyle = '#0F172A';
    if (opts.kind === 'BUS') {
      const winY = topY + hPx * 0.16;
      const winH = hPx * 0.41;
      for (let b = 0; b < 5; b++) {
        const bx = xL + wPx * (0.05 + b * 0.185);
        const bw = wPx * 0.155;
        ctx.fillStyle = daylight < 0.7 ? 'rgba(254, 243, 199, 0.28)' : '#0F172A';
        ctx.fillRect(bx, winY, bw, winH);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(bx, winY, bw, winH);
      }
      if (opts.girouette && wPx > 28) {
        const gx = dirSign > 0 ? xR - wPx * 0.2 : xL + wPx * 0.04;
        ctx.fillStyle = '#090D12';
        ctx.fillRect(gx, topY + hPx * 0.06, wPx * 0.16, hPx * 0.09);
        ctx.fillStyle = '#F59E0B';
        ctx.font = `700 ${Math.max(6, Math.round(hPx * 0.085))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(opts.girouette, gx + wPx * 0.08, topY + hPx * 0.105);
      }
    } else {
      const isVan = opts.kind === 'VAN' || opts.kind === 'SAMU' || opts.kind === 'WORK_VAN';
      const winStart = dirSign > 0 ? xL + wPx * (isVan ? 0.56 : 0.18) : xL + wPx * 0.14;
      const winEnd = dirSign > 0 ? xR - wPx * 0.14 : xR - wPx * (isVan ? 0.56 : 0.18);
      const winTop = topY + hPx * 0.12;
      const winBot = topY + hPx * 0.44;
      ctx.beginPath();
      ctx.moveTo(winStart, winBot);
      ctx.lineTo(winStart + (dirSign > 0 ? wPx * 0.06 : wPx * 0.04), winTop);
      ctx.lineTo(winEnd - (dirSign > 0 ? wPx * 0.04 : wPx * 0.06), winTop);
      ctx.lineTo(winEnd, winBot);
      ctx.closePath();
      ctx.fill();

      // Reflet diagonal sur vitre + montant central B
      ctx.fillStyle = 'rgba(186, 230, 253, 0.2)';
      ctx.beginPath();
      ctx.moveTo(winStart + (winEnd - winStart) * 0.18, winTop + 1);
      ctx.lineTo(winStart + (winEnd - winStart) * 0.34, winTop + 1);
      ctx.lineTo(winStart + (winEnd - winStart) * 0.22, winBot - 1);
      ctx.lineTo(winStart + (winEnd - winStart) * 0.09, winBot - 1);
      ctx.closePath();
      ctx.fill();

      if (!isVan && winEnd - winStart > 10) {
        ctx.fillStyle = bodyBotCol;
        ctx.fillRect((winStart + winEnd) * 0.5 - 1, winTop, Math.max(1.5, wPx * 0.025), winBot - winTop);
        // Ligne de portière & rétroviseur latéral
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.36)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo((winStart + winEnd) * 0.5, winBot);
        ctx.lineTo((winStart + winEnd) * 0.5, chassisBottomY - hPx * 0.08);
        ctx.stroke();
        const mirrorX = dirSign > 0 ? winEnd - wPx * 0.04 : winStart + wPx * 0.04;
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(mirrorX - wPx * 0.015, winBot - hPx * 0.04, wPx * 0.032, hPx * 0.075);
      }
    }

    // Roues réalistes (passages de roue + pneu caoutchouc + jante alliage à bâtons)
    const wheelR = Math.max(2.2, Math.min(hPx * 0.24, wPx * 0.105));
    const wheelXs =
      opts.kind === 'BUS'
        ? [xL + wPx * 0.18, xL + wPx * 0.52, xR - wPx * 0.18]
        : [xL + wPx * 0.22, xR - wPx * 0.22];
    const wheelY = groundY - wheelR * 0.88;
    for (const wx of wheelXs) {
      ctx.fillStyle = '#090D12';
      ctx.beginPath();
      ctx.arc(wx, wheelY, wheelR * 1.18, Math.PI, 0);
      ctx.fill();

      ctx.fillStyle = '#111827';
      ctx.beginPath();
      ctx.arc(wx, wheelY, wheelR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.arc(wx, wheelY, wheelR * 0.54, 0, Math.PI * 2);
      ctx.fill();

      if (wheelR >= 5) {
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = Math.max(0.8, wheelR * 0.1);
        ctx.beginPath();
        ctx.moveTo(wx - wheelR * 0.44, wheelY);
        ctx.lineTo(wx + wheelR * 0.44, wheelY);
        ctx.moveTo(wx, wheelY - wheelR * 0.44);
        ctx.lineTo(wx, wheelY + wheelR * 0.44);
        ctx.stroke();
      }

      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.arc(wx, wheelY, wheelR * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Phares avant & feux stop arrière
    const frontX = dirSign > 0 ? xR - Math.max(2, wPx * 0.03) : xL + Math.max(2, wPx * 0.03);
    const rearX = dirSign > 0 ? xL + Math.max(2, wPx * 0.03) : xR - Math.max(2, wPx * 0.03);
    const lightY = groundY - hPx * 0.34;
    const lr = Math.max(1.8, hPx * 0.09);

    ctx.fillStyle = daylight < 0.8 || rainIntensity > 0.3 ? '#FEF9C3' : '#E2E8F0';
    ctx.beginPath();
    ctx.arc(frontX, lightY, lr, 0, Math.PI * 2);
    ctx.fill();
    if (daylight < 0.7 || rainIntensity > 0.35) {
      const coneLen = wPx * 0.52;
      ctx.fillStyle = 'rgba(254, 249, 195, 0.16)';
      ctx.beginPath();
      ctx.moveTo(frontX, lightY - lr);
      ctx.lineTo(frontX + dirSign * coneLen, lightY - lr * 3.4);
      ctx.lineTo(frontX + dirSign * coneLen, lightY + lr * 4.4);
      ctx.lineTo(frontX, lightY + lr);
      ctx.closePath();
      ctx.fill();
    }

    if (opts.braking) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.3)';
      ctx.beginPath();
      ctx.arc(rearX, lightY, lr * 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = opts.braking ? '#FF3B30' : '#B91C1C';
    ctx.beginPath();
    ctx.arc(rearX, lightY, lr, 0, Math.PI * 2);
    ctx.fill();

    // Feux de détresse & gyrophares sans shadowBlur
    if (opts.hazardFlash) {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.32)';
      ctx.beginPath();
      ctx.arc(frontX, lightY + lr * 0.9, lr * 1.9, 0, Math.PI * 2);
      ctx.arc(rearX, lightY + lr * 0.9, lr * 1.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.arc(frontX, lightY + lr * 0.9, lr * 0.85, 0, Math.PI * 2);
      ctx.arc(rearX, lightY + lr * 0.9, lr * 0.85, 0, Math.PI * 2);
      ctx.fill();
    }

    if (opts.kind === 'POLICE' || opts.kind === 'SAMU') {
      const barY = topY - Math.max(2, hPx * 0.04);
      const flashA = opts.emergencyFlash ?? false;
      const br = Math.max(2.5, wPx * 0.05);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.34)';
      ctx.beginPath();
      ctx.arc(cx + (flashA ? -1 : 1) * wPx * 0.12, barY, br * 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = flashA ? '#60A5FA' : '#1E3A8A';
      ctx.beginPath();
      ctx.arc(cx - wPx * 0.12, barY, br, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = !flashA ? '#60A5FA' : '#1E3A8A';
      ctx.beginPath();
      ctx.arc(cx + wPx * 0.12, barY, br, 0, Math.PI * 2);
      ctx.fill();
    } else if (opts.kind === 'WORK_VAN' && opts.beaconFlash) {
      const br = Math.max(2.5, wPx * 0.055);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.32)';
      ctx.beginPath();
      ctx.arc(cx, topY - 2, br * 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.arc(cx, topY - 2, br, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawTrafficInterruptionElement(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    elem: TrafficInterruptionElement,
    timeMs: number
  ) {
    const sPos = elem.s;
    const blinkA = Math.floor(timeMs / 260) % 2 === 0;

    if (elem.kind === 'MAINTENANCE_CREW') {
      for (const cx of [-0.9, 0.0, 0.9]) {
        const p = cam.project(cx, 0.05, sPos - 3);
        if (p) {
          const cScale = p.scale;
          const w = cScale * 0.34;
          const h = cScale * 0.56;
          if (w >= 1.5 && h >= 2) {
            ctx.fillStyle = '#F97316';
            ctx.beginPath();
            ctx.moveTo(p.x - w * 0.5, p.y);
            ctx.lineTo(p.x + w * 0.5, p.y);
            ctx.lineTo(p.x, p.y - h);
            ctx.closePath();
            ctx.fill();
          }
        }
      }
      for (const [ax, az] of [
        [-0.45, sPos + 2],
        [0.65, sPos + 4.5],
      ]) {
        const pf = cam.project(ax, 0.05, az);
        const ph = cam.project(ax, 1.82, az);
        if (pf && ph) {
          const phPx = pf.y - ph.y;
          if (phPx > 4) {
            ctx.fillStyle = '#1E293B';
            ctx.fillRect(pf.x - phPx * 0.14, ph.y + phPx * 0.56, phPx * 0.28, phPx * 0.44);
            ctx.fillStyle = '#FACC15';
            ctx.fillRect(pf.x - phPx * 0.17, ph.y + phPx * 0.22, phPx * 0.34, phPx * 0.38);
            ctx.fillStyle = '#F8FAFC';
            ctx.beginPath();
            ctx.arc(pf.x, ph.y + phPx * 0.1, phPx * 0.11, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      const pb = cam.project(-1.35, 1.25, sPos - 2);
      if (pb && blinkA) {
        const bSc = pb.scale;
        const r = bSc * 0.16;
        if (r >= 1.2) {
          ctx.fillStyle = 'rgba(245, 158, 11, 0.3)';
          ctx.beginPath();
          ctx.arc(pb.x, pb.y, r * 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.arc(pb.x, pb.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (elem.kind === 'POLICE_BARRIER') {
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(-1.9, 1.05, sPos - 1.5),
          cam.projectRaw(1.9, 1.05, sPos - 1.5),
          cam.projectRaw(1.9, 0.2, sPos - 1.5),
          cam.projectRaw(-1.9, 0.2, sPos - 1.5),
        ],
        '#1D4ED8',
        '#F8FAFC',
        1.6
      );
      const pL = cam.project(-1.6, 1.35, sPos - 1.5);
      const pR = cam.project(1.6, 1.35, sPos - 1.5);
      if (pL && blinkA) {
        const rL = pL.scale * 0.18;
        if (rL >= 1.2) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
          ctx.beginPath();
          ctx.arc(pL.x, pL.y, rL * 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#38BDF8';
          ctx.beginPath();
          ctx.arc(pL.x, pL.y, rL, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (pR && !blinkA) {
        const rR = pR.scale * 0.18;
        if (rR >= 1.2) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
          ctx.beginPath();
          ctx.arc(pR.x, pR.y, rR * 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#38BDF8';
          ctx.beginPath();
          ctx.arc(pR.x, pR.y, rR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      // ROAD_ACCIDENT : véhicule immobilisé profilé en travers + triangle de signalisation + warning orange
      const pCar = cam.project(0.25, 0.05, sPos + 1.3);
      if (pCar) {
        const cScale = pCar.scale;
        const wPx = cScale * 3.8;
        const hPx = cScale * 1.5;
        if (wPx >= 2.5 && hPx >= 1.5) {
          this.drawDetailedSideProfileVehicle(ctx, pCar.x, pCar.y, wPx, hPx, -1, {
            kind: 'SEDAN',
            color: '#991B1B',
            braking: true,
            hazardFlash: blinkA,
            daylight: 0.75,
          });
        }
      }
      const pTri = cam.project(0.2, 0.45, sPos - 3.5);
      if (pTri) {
        const s = pTri.scale * 0.45;
        if (s >= 2) {
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = Math.max(1, s * 0.16);
          ctx.beginPath();
          ctx.moveTo(pTri.x - s * 0.6, pTri.y);
          ctx.lineTo(pTri.x + s * 0.6, pTri.y);
          ctx.lineTo(pTri.x, pTri.y - s);
          ctx.closePath();
          ctx.stroke();
        }
      }
    }
  }

  private drawVisibleIncidentScene(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    sc: VisibleIncidentScene,
    timeMs: number
  ) {
    const blinkA = Math.floor(timeMs / 240) % 2 === 0;
    const blinkFast = Math.floor(timeMs / 130) % 2 === 0;
    const pulse = 0.55 + 0.45 * Math.sin(timeMs * 0.008);

    if (sc.kind === 'BLOCKING_VEHICLE') {
      const baseP = cam.project(sc.lateralX, 0.04, sc.s);
      if (!baseP) return;
      const vScale = baseP.scale;
      const wPx = vScale * 3.1;
      const hPx = vScale * 1.95;
      if (wPx >= 2.5) {
        this.drawDetailedSideProfileVehicle(ctx, baseP.x, baseP.y, wPx, hPx, 1, {
          kind: 'WORK_VAN',
          color: '#F8FAFC',
          braking: true,
          hazardFlash: blinkA,
          beaconFlash: blinkA,
        });
      }

      const pTri = cam.project(sc.lateralX - 0.15, 0.05, sc.s - 3.5);
      if (pTri) {
        const ts = pTri.scale * 0.5;
        if (ts >= 2) {
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = Math.max(1, ts * 0.18);
          ctx.beginPath();
          ctx.moveTo(pTri.x - ts * 0.55, pTri.y);
          ctx.lineTo(pTri.x + ts * 0.55, pTri.y);
          ctx.lineTo(pTri.x, pTri.y - ts);
          ctx.closePath();
          ctx.stroke();
        }
      }
      return;
    }

    if (sc.kind === 'POLICE_INTERVENTION' || sc.kind === 'SAMU_AMBULANCE') {
      const isPolice = sc.kind === 'POLICE_INTERVENTION';
      const pVeh = cam.project(sc.lateralX, 0.05, sc.s);
      if (pVeh) {
        const vScale = pVeh.scale;
        const wPx = vScale * (isPolice ? 3.5 : 4.2);
        const hPx = vScale * (isPolice ? 1.6 : 2.2);
        if (wPx >= 2.5) {
          this.drawDetailedSideProfileVehicle(ctx, pVeh.x, pVeh.y, wPx, hPx, -1, {
            kind: isPolice ? 'POLICE' : 'SAMU',
            color: '#F8FAFC',
            braking: true,
            emergencyFlash: blinkFast,
            hazardFlash: blinkA,
          });
        }
      }

      for (const [dx, dz] of [
        [-1.15, -1.6],
        [1.05, -0.8],
      ]) {
        const pf = cam.project(sc.lateralX + dx, 0.05, sc.s + dz);
        const ph = cam.project(sc.lateralX + dx, 1.82, sc.s + dz);
        if (!pf || !ph) continue;
        const hp = pf.y - ph.y;
        if (hp < 4) continue;
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(pf.x - hp * 0.13, ph.y + hp * 0.56, hp * 0.26, hp * 0.44);
        ctx.fillStyle = isPolice ? '#1D4ED8' : '#EF4444';
        ctx.fillRect(pf.x - hp * 0.16, ph.y + hp * 0.22, hp * 0.32, hp * 0.36);
        ctx.fillStyle = isPolice ? '#38BDF8' : '#FACC15';
        ctx.fillRect(pf.x - hp * 0.16, ph.y + hp * 0.36, hp * 0.32, hp * 0.08);
        ctx.fillStyle = '#FDBA74';
        ctx.beginPath();
        ctx.arc(pf.x, ph.y + hp * 0.11, hp * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    if (sc.kind === 'SIGNAL_TECH_CREW') {
      const pVan = cam.project(sc.lateralX + 0.85, 0.05, sc.s - 2.2);
      if (pVan) {
        const vScale = pVan.scale;
        const wPx = vScale * 3.1;
        const hPx = vScale * 1.9;
        if (wPx >= 2.5) {
          this.drawDetailedSideProfileVehicle(ctx, pVan.x, pVan.y, wPx, hPx, 1, {
            kind: 'BUS',
            color: '#F8FAFC',
            beaconFlash: blinkA,
            girouette: 'SLT',
          });
        }
      }
      for (const [dx, dz] of [
        [-0.75, 0.2],
        [-0.2, 1.4],
      ]) {
        const pf = cam.project(sc.lateralX + dx, 0.05, sc.s + dz);
        const ph = cam.project(sc.lateralX + dx, 1.82, sc.s + dz);
        if (!pf || !ph) continue;
        const hp = pf.y - ph.y;
        if (hp < 4) continue;
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(pf.x - hp * 0.13, ph.y + hp * 0.56, hp * 0.26, hp * 0.44);
        ctx.fillStyle = '#FACC15';
        ctx.fillRect(pf.x - hp * 0.16, ph.y + hp * 0.22, hp * 0.32, hp * 0.36);
        ctx.fillStyle = '#F8FAFC';
        ctx.beginPath();
        ctx.arc(pf.x, ph.y + hp * 0.11, hp * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    const baseY = Math.abs(sc.lateralX) >= 1.35 && Math.abs(sc.lateralX) <= 5.5 ? 0.38 : 0.06;

    if (sc.kind === 'SUSPECT_BAG') {
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(sc.lateralX - 0.31, baseY, sc.s),
          cam.projectRaw(sc.lateralX - 0.31, baseY + 0.46, sc.s),
          cam.projectRaw(sc.lateralX + 0.31, baseY + 0.46, sc.s),
          cam.projectRaw(sc.lateralX + 0.31, baseY, sc.s),
        ],
        '#111827',
        '#334155',
        1.0
      );
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(sc.lateralX - 0.26, baseY + 0.06, sc.s),
          cam.projectRaw(sc.lateralX - 0.26, baseY + 0.4, sc.s),
          cam.projectRaw(sc.lateralX + 0.26, baseY + 0.4, sc.s),
          cam.projectRaw(sc.lateralX + 0.26, baseY + 0.06, sc.s),
        ],
        '#DC2626'
      );
      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(sc.lateralX - 0.11, baseY + 0.46, sc.s),
        cam.projectRaw(sc.lateralX - 0.11, baseY + 0.56, sc.s),
        '#94A3B8',
        1.4
      );
      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(sc.lateralX + 0.11, baseY + 0.46, sc.s),
        cam.projectRaw(sc.lateralX + 0.11, baseY + 0.56, sc.s),
        '#94A3B8',
        1.4
      );
      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(sc.lateralX - 0.11, baseY + 0.56, sc.s),
        cam.projectRaw(sc.lateralX + 0.11, baseY + 0.56, sc.s),
        '#94A3B8',
        1.4
      );

      const pAlert = cam.project(sc.lateralX, baseY + 0.74, sc.s);
      if (pAlert) {
        const ar = pAlert.scale * 0.18;
        if (ar >= 1.8) {
          ctx.save();
          ctx.fillStyle = `rgba(239, 68, 68, ${pulse.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(pAlert.x, pAlert.y, ar, 0, Math.PI * 2);
          ctx.fill();
          if (ar >= 6) {
            ctx.fillStyle = '#FFFFFF';
            ctx.font = `800 ${Math.round(ar * 1.3)}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('!', pAlert.x, pAlert.y);
          }
          ctx.restore();
        }
      }
      return;
    }

    if (sc.kind === 'PAX_DISTRESS') {
      const pf = cam.project(sc.lateralX, baseY, sc.s);
      const ph = cam.project(sc.lateralX, baseY + 1.05, sc.s);
      if (!pf || !ph) return;
      const hp = pf.y - ph.y;
      if (hp < 3) return;
      // Voyageur assis/accroupi
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(pf.x - hp * 0.3, pf.y - hp * 0.42, hp * 0.6, hp * 0.42);
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(pf.x - hp * 0.22, pf.y - hp * 0.78, hp * 0.44, hp * 0.4);
      ctx.fillStyle = '#FDBA74';
      ctx.beginPath();
      ctx.arc(pf.x, pf.y - hp * 0.92, hp * 0.16, 0, Math.PI * 2);
      ctx.fill();

      // Témoin à côté faisant signe
      const hf = cam.project(sc.lateralX + 0.55, baseY, sc.s + 0.4);
      const hh = cam.project(sc.lateralX + 0.55, baseY + 1.72, sc.s + 0.4);
      if (hf && hh) {
        const h2 = hf.y - hh.y;
        if (h2 >= 3) {
          ctx.fillStyle = '#0EA5E9';
          ctx.fillRect(hf.x - h2 * 0.14, hh.y + h2 * 0.22, h2 * 0.28, h2 * 0.45);
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(hf.x - h2 * 0.12, hh.y + h2 * 0.65, h2 * 0.24, h2 * 0.35);
          ctx.fillStyle = '#FDBA74';
          ctx.beginPath();
          ctx.arc(hf.x, hh.y + h2 * 0.11, h2 * 0.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Croix médicale pulsante
      ctx.save();
      const bx = pf.x;
      const by = ph.y - hp * 0.55;
      const br = Math.max(2, hp * 0.24);
      ctx.fillStyle = `rgba(220, 38, 38, ${pulse.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(bx - br * 0.55, by - br * 0.16, br * 1.1, br * 0.32);
      ctx.fillRect(bx - br * 0.16, by - br * 0.55, br * 0.32, br * 1.1);
      ctx.restore();
      return;
    }

    if (sc.kind === 'CRASH_DEBRIS') {
      // Trace de choc / freinage d'urgence au sol
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(sc.lateralX - 1.35, 0.045, sc.s - 3.6),
          cam.projectRaw(sc.lateralX + 1.35, 0.045, sc.s - 3.6),
          cam.projectRaw(sc.lateralX + 1.45, 0.045, sc.s + 3.6),
          cam.projectRaw(sc.lateralX - 1.45, 0.045, sc.s + 3.6),
        ],
        'rgba(15, 23, 42, 0.56)'
      );

      // Morceaux de carénage et tôle Citadis 405 (blanc / bleu IDFM / gris ardoise) projetés au sol
      const panels: { dx: number; ds: number; w: number; l: number; h: number; col: string }[] = [
        { dx: -1.48, ds: -1.1, w: 0.72, l: 1.05, h: 0.16, col: '#E2E8F0' },
        { dx: 1.42, ds: -0.5, w: 0.68, l: 0.94, h: 0.22, col: '#0066CC' },
        { dx: -1.32, ds: 1.35, w: 0.58, l: 0.85, h: 0.12, col: '#1E293B' },
        { dx: 1.56, ds: 1.15, w: 0.64, l: 0.88, h: 0.14, col: '#CBD5E1' },
        { dx: 0.18, ds: -0.25, w: 0.92, l: 0.52, h: 0.28, col: '#334155' },
        { dx: -0.55, ds: 0.65, w: 0.54, l: 0.66, h: 0.11, col: '#00AEEF' },
      ];
      for (const pn of panels) {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(sc.lateralX + pn.dx - pn.w * 0.5, 0.06, sc.s + pn.ds - pn.l * 0.5),
            cam.projectRaw(sc.lateralX + pn.dx + pn.w * 0.48, 0.06 + pn.h * 0.6, sc.s + pn.ds - pn.l * 0.35),
            cam.projectRaw(sc.lateralX + pn.dx + pn.w * 0.5, 0.06 + pn.h, sc.s + pn.ds + pn.l * 0.5),
            cam.projectRaw(sc.lateralX + pn.dx - pn.w * 0.42, 0.06 + pn.h * 0.3, sc.s + pn.ds + pn.l * 0.42),
          ],
          pn.col,
          '#0F172A',
          0.9
        );
      }

      // Traverse métallique / élément d'attelage tordu sur la voie
      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(sc.lateralX - 1.58, 0.12, sc.s - 0.85),
        cam.projectRaw(sc.lateralX + 1.48, 0.18, sc.s + 0.72),
        '#94A3B8',
        3.2
      );
      this.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(sc.lateralX - 1.28, 0.14, sc.s + 1.6),
        cam.projectRaw(sc.lateralX + 1.15, 0.11, sc.s + 0.9),
        '#64748B',
        2.6
      );

      // Éclats de pare-brise trempé dispersés
      const shards: [number, number][] = [
        [-1.35, -2.1],
        [1.3, -1.8],
        [-1.65, 0.25],
        [1.62, 0.35],
        [-1.18, 2.1],
        [1.28, 2.35],
        [-0.45, -1.4],
        [0.42, 1.45],
      ];
      for (const [sx, ss] of shards) {
        const ps = cam.project(sc.lateralX + sx, 0.07, sc.s + ss);
        if (!ps) continue;
        const sr = Math.max(1.2, ps.scale * 0.09);
        ctx.fillStyle = 'rgba(224, 242, 254, 0.85)';
        ctx.beginPath();
        ctx.moveTo(ps.x - sr, ps.y);
        ctx.lineTo(ps.x + sr * 0.4, ps.y - sr * 0.75);
        ctx.lineTo(ps.x + sr, ps.y + sr * 0.45);
        ctx.closePath();
        ctx.fill();
      }

      // Cônes orange de balisage du périmètre d'accident
      for (const [cxOff, csOff] of [
        [-1.78, -2.8],
        [1.78, -2.8],
        [-1.78, 2.8],
        [1.78, 2.8],
      ]) {
        const pcBase = cam.project(sc.lateralX + cxOff, 0.06, sc.s + csOff);
        const pcTop = cam.project(sc.lateralX + cxOff, 0.62, sc.s + csOff);
        if (!pcBase || !pcTop) continue;
        const ch = pcBase.y - pcTop.y;
        if (ch < 2.5) continue;
        ctx.fillStyle = '#EA580C';
        ctx.beginPath();
        ctx.moveTo(pcBase.x - ch * 0.34, pcBase.y);
        ctx.lineTo(pcTop.x, pcTop.y);
        ctx.lineTo(pcBase.x + ch * 0.34, pcBase.y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(pcBase.x - ch * 0.18, pcTop.y + ch * 0.42, ch * 0.36, Math.max(1, ch * 0.18));
      }
      return;
    }

    // DOOR_TECH_INTERVENTION : Agent RATP / Secouriste en gilet fluo
    const pf = cam.project(sc.lateralX, baseY, sc.s);
    const ph = cam.project(sc.lateralX, baseY + 1.78, sc.s);
    if (pf && ph) {
      const hp = pf.y - ph.y;
      if (hp > 5) {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(pf.x - hp * 0.13, ph.y + hp * 0.56, hp * 0.26, hp * 0.44);
        ctx.fillStyle = sc.incidentKind === 'MALAISE_VOYAGEUR' ? '#EF4444' : '#FACC15';
        ctx.fillRect(pf.x - hp * 0.16, ph.y + hp * 0.22, hp * 0.32, hp * 0.36);
        ctx.fillStyle = '#FDBA74';
        ctx.beginPath();
        ctx.arc(pf.x, ph.y + hp * 0.11, hp * 0.1, 0, Math.PI * 2);
        ctx.fill();
        if (blinkA) {
          ctx.fillStyle = '#38BDF8';
          ctx.beginPath();
          ctx.arc(pf.x, ph.y - hp * 0.14, Math.max(1.5, hp * 0.08), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  private drawIntersectionSurface(ctx: CanvasRenderingContext2D, ix: IntersectionState, cam: Camera3D) {
    const sNear = ix.s - ix.widthM * 0.5;
    const sFar = ix.s + ix.widthM * 0.5;

    if (ix.isT3aCrossing) {
      // Jonction ferroviaire Boulevard Masséna : croisement en losange T9 × T3a
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(-58, 0.036, ix.s + 4.4),
          cam.projectRaw(58, 0.036, ix.s + 4.4),
          cam.projectRaw(58, 0.036, ix.s - 4.4),
          cam.projectRaw(-58, 0.036, ix.s - 4.4),
        ],
        '#2C343F'
      );
      // Quais T3a Porte de Choisy visibles sur le Boulevard Masséna (gauche & droite)
      for (const [qx0, qx1, qs0, qs1] of [
        [-42, -16.5, ix.s - 7.1, ix.s - 4.35],
        [15.5, 41, ix.s + 4.35, ix.s + 7.1],
      ] as const) {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(qx0, 0.34, qs1),
            cam.projectRaw(qx1, 0.34, qs1),
            cam.projectRaw(qx1, 0.34, qs0),
            cam.projectRaw(qx0, 0.34, qs0),
          ],
          '#CBD5E1'
        );
      }
      // 4 rails acier perpendiculaires du Tramway T3a
      for (const sRail of [ix.s - 2.85, ix.s - 1.35, ix.s + 1.35, ix.s + 2.85]) {
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(-58, 0.056, sRail),
          cam.projectRaw(58, 0.056, sRail),
          '#CBD5E1',
          2.2
        );
      }
      // Cœurs d'aiguillage / croisements en acier moulé sur Voie 1 et Voie 2
      for (const cx of [-3.6, 0]) {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(cx - 0.95, 0.044, ix.s + 3.2),
            cam.projectRaw(cx + 0.95, 0.044, ix.s + 3.2),
            cam.projectRaw(cx + 0.95, 0.044, ix.s - 3.2),
            cam.projectRaw(cx - 0.95, 0.044, ix.s - 3.2),
          ],
          '#475569'
        );
      }
      // Lignes d'arrêt R17 T3a (avant la traversée des voies T9)
      for (const [stopX, s0, s1] of [
        [-7.6, ix.s - 3.5, ix.s - 0.5],
        [4.3, ix.s + 0.5, ix.s + 3.5],
      ] as const) {
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(stopX, 0.056, s0),
          cam.projectRaw(stopX, 0.056, s1),
          'rgba(248, 250, 252, 0.85)',
          2.4
        );
      }
    } else if (ix.kind === 'INTERSECTION') {
      if (ix.isLevelCrossing) {
        // Chaussée routière départementale continue (-48m .. +48m) sous les voitures et barrières PN
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(-48, 0.033, sFar),
            cam.projectRaw(48, 0.033, sFar),
            cam.projectRaw(48, 0.033, sNear),
            cam.projectRaw(-48, 0.033, sNear),
          ],
          '#2E3744'
        );
        // Lignes axiales routières discontinues de part et d'autre du passage à niveau
        for (const [rx0, rx1] of [
          [-44, -36],
          [-30, -22],
          [-16, -8.5],
          [8.5, 16],
          [22, 30],
          [36, 44],
        ] as const) {
          this.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(rx0, 0.037, ix.s),
            cam.projectRaw(rx1, 0.037, ix.s),
            'rgba(226, 232, 240, 0.52)',
            1.6
          );
        }
        // Platelage caoutchouc/bois entre les rails de la voie unique (-1.05m .. +1.05m)
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(-1.05, 0.039, sFar),
            cam.projectRaw(1.05, 0.039, sFar),
            cam.projectRaw(1.05, 0.039, sNear),
            cam.projectRaw(-1.05, 0.039, sNear),
          ],
          '#1E293B'
        );
        // Lignes blanches d'arrêt automobilistes avant les barrières SAL-2 (à -6.8m et +6.8m)
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(-6.8, 0.041, sNear + 0.35),
          cam.projectRaw(-6.8, 0.041, sFar - 0.35),
          '#FFFFFF',
          2.6
        );
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(6.8, 0.041, sNear + 0.35),
          cam.projectRaw(6.8, 0.041, sFar - 0.35),
          '#FFFFFF',
          2.6
        );
      } else if (ix.isRoundabout) {
        // Tabliers de traversée nord et sud du grand rond-point 2 voies sur la plateforme [-5.8, +2.2]
        const R = ix.roundaboutRadiusM ?? 38;
        const cx = ROUNDABOUT_CENTER_X;
        const midLaneR = R * 0.72;
        const bandHalf = Math.min(9.5, R * 0.2);
        for (const sMid of [ix.s + midLaneR, ix.s - midLaneR]) {
          this.rbRampQuadScratch[0] = cam.projectRaw(-5.8, 0.036, sMid + bandHalf);
          this.rbRampQuadScratch[1] = cam.projectRaw(2.2, 0.036, sMid + bandHalf);
          this.rbRampQuadScratch[2] = cam.projectRaw(2.2, 0.036, sMid - bandHalf);
          this.rbRampQuadScratch[3] = cam.projectRaw(-5.8, 0.036, sMid - bandHalf);
          this.drawClippedQuad(ctx, cam, this.rbRampQuadScratch, '#2C333D');

          // Lignes de cédez-le-passage discontinues + triangles blancs avant le gabarit tram
          const xStop = sMid > ix.s ? 2.85 : -6.45;
          const xPoint = sMid > ix.s ? 2.15 : -5.75;
          for (let ds = -bandHalf + 0.8; ds <= bandHalf - 0.8; ds += 1.45) {
            this.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(xStop, 0.041, sMid + ds - 0.42),
              cam.projectRaw(xStop, 0.041, sMid + ds + 0.42),
              'rgba(248, 250, 252, 0.90)',
              2.4
            );
          }
          for (let ds = -4.2; ds <= 4.2; ds += 2.8) {
            this.rbRampQuadScratch[0] = cam.projectRaw(xStop + (sMid > ix.s ? 0.9 : -0.9), 0.042, sMid + ds - 0.48);
            this.rbRampQuadScratch[1] = cam.projectRaw(xStop + (sMid > ix.s ? 0.9 : -0.9), 0.042, sMid + ds + 0.48);
            this.rbRampQuadScratch[2] = cam.projectRaw(xPoint, 0.042, sMid + ds);
            this.rbRampQuadScratch[3] = this.rbRampQuadScratch[2];
            this.drawClippedQuad(ctx, cam, this.rbRampQuadScratch, 'rgba(248, 250, 252, 0.84)');
          }
        }
        // Îlot central en béton traversé entre les deux arcs de circulation
        const rIsl = R * 0.44;
        this.rbRampQuadScratch[0] = cam.projectRaw(-5.8, 0.029, ix.s + rIsl * 0.78);
        this.rbRampQuadScratch[1] = cam.projectRaw(2.2, 0.029, ix.s + rIsl * 0.78);
        this.rbRampQuadScratch[2] = cam.projectRaw(2.2, 0.029, ix.s - rIsl * 0.78);
        this.rbRampQuadScratch[3] = cam.projectRaw(-5.8, 0.029, ix.s - rIsl * 0.78);
        this.drawClippedQuad(ctx, cam, this.rbRampQuadScratch, '#3B4654');

        // Séparateur concentrique des 2 voies sur l'anneau + cédez-le-passage en bout de bretelle
        for (let k = 0; k < 24; k++) {
          const a0 = (k / 24) * Math.PI * 2;
          const a1 = ((k + 0.46) / 24) * Math.PI * 2;
          const x0 = cx + Math.cos(a0) * midLaneR;
          const x1 = cx + Math.cos(a1) * midLaneR;
          if ((x0 < -6.2 && x1 < -6.2) || (x0 > 2.6 && x1 > 2.6)) {
            this.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(x0, 0.026, ix.s + Math.sin(a0) * midLaneR),
              cam.projectRaw(x1, 0.026, ix.s + Math.sin(a1) * midLaneR),
              'rgba(226, 232, 240, 0.60)',
              1.9
            );
          }
        }
        // Marquage cédez-le-passage aux entrées des bretelles Ouest & Est
        const outerLaneR = getRoundaboutLaneRadius(R, 0);
        for (const sideSign of [-1, 1] as const) {
          evaluateRoundaboutRampPoint(R, sideSign, 'APPROACH', outerLaneR, 0.92, this.rbSampleA);
          const nx = -Math.sin(this.rbSampleA.headingRad) * 2.9;
          const ns = Math.cos(this.rbSampleA.headingRad) * 2.9;
          this.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(this.rbSampleA.x + nx, 0.029, ix.s + this.rbSampleA.sOff + ns),
            cam.projectRaw(this.rbSampleA.x - nx, 0.029, ix.s + this.rbSampleA.sOff - ns),
            'rgba(248, 250, 252, 0.84)',
            2.2
          );
        }
        // Chevrons blancs bleutés + massifs arbustifs légers sur le pourtour de l'îlot central
        const chevR = rIsl + 0.85;
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2 + 0.2;
          const chX = cx + Math.cos(a) * chevR;
          const chS = ix.s + Math.sin(a) * chevR;
          if (chX < -6.3 || chX > 2.7) {
            const pSign = cam.project(chX, 0.62, chS);
            if (pSign && pSign.scale * 0.45 >= 2) {
              const sw = pSign.scale * 0.56;
              const sh = pSign.scale * 0.36;
              ctx.fillStyle = '#0F172A';
              ctx.fillRect(pSign.x - sw * 0.5, pSign.y - sh * 0.5, sw, sh);
              ctx.fillStyle = '#F8FAFC';
              ctx.beginPath();
              ctx.moveTo(pSign.x - sw * 0.26, pSign.y);
              ctx.lineTo(pSign.x + sw * 0.2, pSign.y - sh * 0.28);
              ctx.lineTo(pSign.x + sw * 0.2, pSign.y + sh * 0.28);
              ctx.closePath();
              ctx.fill();
            }
          }
          if (k % 2 === 0) {
            const shrubX = cx + Math.cos(a) * (rIsl * 0.56);
            const shrubS = ix.s + Math.sin(a) * (rIsl * 0.56);
            if (shrubX < -6.5 || shrubX > 2.9) {
              const pShrub = cam.project(shrubX, 0.55, shrubS);
              if (pShrub && pShrub.scale >= 2.2) {
                ctx.fillStyle = '#1E5228';
                ctx.beginPath();
                ctx.arc(pShrub.x, pShrub.y, Math.max(2, pShrub.scale * 0.95), 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
        }
      } else {
        // Tablier routier propre uniquement sur le gabarit tramway [-5.8, +2.2] à y=0.036 (au-dessus du gazon, sous les rails y=0.055)
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(-5.8, 0.036, sFar),
            cam.projectRaw(2.2, 0.036, sFar),
            cam.projectRaw(2.2, 0.036, sNear),
            cam.projectRaw(-5.8, 0.036, sNear),
          ],
          '#2C333D'
        );
        // Passages piétons latéraux et ligne de cédez-le-passage routier de part et d'autre des voies
        for (const sBand of [sNear + 0.9, sFar - 0.9]) {
          for (let xStripe = -13.5; xStripe <= -6.8; xStripe += 1.55) {
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(xStripe, 0.024, sBand + 0.6),
                cam.projectRaw(xStripe + 0.72, 0.024, sBand + 0.6),
                cam.projectRaw(xStripe + 0.72, 0.024, sBand - 0.6),
                cam.projectRaw(xStripe, 0.024, sBand - 0.6),
              ],
              'rgba(226, 232, 240, 0.45)'
            );
          }
          for (let xStripe = 3.0; xStripe <= 13.0; xStripe += 1.55) {
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(xStripe, 0.024, sBand + 0.6),
                cam.projectRaw(xStripe + 0.72, 0.024, sBand + 0.6),
                cam.projectRaw(xStripe + 0.72, 0.024, sBand - 0.6),
                cam.projectRaw(xStripe, 0.024, sBand - 0.6),
              ],
              'rgba(226, 232, 240, 0.45)'
            );
          }
        }
      }
    } else if (ix.kind === 'PEDESTRIAN' || ix.kind === 'PEDESTRIAN_R25') {
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(-9, 0.038, sFar),
          cam.projectRaw(5, 0.038, sFar),
          cam.projectRaw(5, 0.038, sNear),
          cam.projectRaw(-9, 0.038, sNear),
        ],
        '#333C47'
      );
      for (let xStripe = -7.5; xStripe <= 3.5; xStripe += 1.6) {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xStripe, 0.044, sFar - 0.5),
            cam.projectRaw(xStripe + 0.75, 0.044, sFar - 0.5),
            cam.projectRaw(xStripe + 0.75, 0.044, sNear + 0.5),
            cam.projectRaw(xStripe, 0.044, sNear + 0.5),
          ],
          'rgba(241, 245, 249, 0.74)'
        );
      }
      if (ix.kind === 'PEDESTRIAN_R25') {
        // Chicanes piétonnes blanches métalliques de part et d'autre de la plateforme
        for (const bX of [-5.2, 2.5]) {
          for (const sOff of [-ix.widthM * 0.5 - 1.2, ix.widthM * 0.5 + 1.2]) {
            const bs = ix.s + sOff;
            this.drawWorldBox(
              ctx,
              cam,
              bX - 0.05,
              bX + 0.05,
              0.02,
              1.05,
              bs - 0.9,
              bs + 0.9,
              '#F8FAFC',
              '#E2E8F0',
              '#94A3B8'
            );
          }
        }
      }
    }

    this.drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(-1.4, 0.055, sNear),
      cam.projectRaw(1.4, 0.055, sNear),
      'rgba(255,255,255,0.78)',
      2.6
    );
  }

  private pushIntersectionToItems(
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
    const pushIxItem = (worldS: number, worldX: number, worldY: number, draw: () => void, bias = 0) => {
      const p = cam.projectRaw(worldX, worldY, worldS);
      if (p.rz < -36 || p.rz > maxDrawDist + 35) return;
      items.push({ dist: p.rz + bias, draw });
    };

    if (ix.isT3aCrossing) {
      const dayFactor = 0.28 + daylight * 0.72;
      for (const t of t3aTrams) {
        const sTrack = t.sTrack ?? (t.dir === 1 ? ix.s - 2.1 : ix.s + 2.1);
        const noseX = t.x;
        const tailX = t.x - t.dir * 31.5;
        const cLeft = Math.min(noseX, tailX);
        const cRight = Math.max(noseX, tailX);
        const midX = (cLeft + cRight) * 0.5;
        pushIxItem(sTrack, midX, 1.5, () => {
          this.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(cLeft - 0.2, 0.052, sTrack + 1.35),
              cam.projectRaw(cRight + 0.2, 0.052, sTrack + 1.35),
              cam.projectRaw(cRight + 0.2, 0.052, sTrack - 1.35),
              cam.projectRaw(cLeft - 0.2, 0.052, sTrack - 1.35),
            ],
            'rgba(2, 6, 23, 0.45)'
          );
          const numMods = 5;
          for (let m = 0; m < numMods; m++) {
            const m0 = cLeft + (m / numMods) * (cRight - cLeft) + 0.16;
            const m1 = cLeft + ((m + 1) / numMods) * (cRight - cLeft) - 0.16;
            const faceS = cam.camS < sTrack ? sTrack - 1.18 : sTrack + 1.18;
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(m0, 0.34, faceS),
                cam.projectRaw(m0, 3.22, faceS),
                cam.projectRaw(m1, 3.22, faceS),
                cam.projectRaw(m1, 0.34, faceS),
              ],
              this.shadeHex('#E2E8F0', dayFactor)
            );
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(m0, 0.34, faceS),
                cam.projectRaw(m0, 1.05, faceS),
                cam.projectRaw(m1, 1.05, faceS),
                cam.projectRaw(m1, 0.34, faceS),
              ],
              this.shadeHex('#00A88F', dayFactor)
            );
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(m0 + 0.22, 1.18, faceS),
                cam.projectRaw(m0 + 0.22, 2.58, faceS),
                cam.projectRaw(m1 - 0.22, 2.58, faceS),
                cam.projectRaw(m1 - 0.22, 1.18, faceS),
              ],
              daylight < 0.65 ? 'rgba(254, 240, 185, 0.42)' : '#0F172A'
            );
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(m0, 3.22, sTrack + 1.18),
                cam.projectRaw(m1, 3.22, sTrack + 1.18),
                cam.projectRaw(m1, 3.22, sTrack - 1.18),
                cam.projectRaw(m0, 3.22, sTrack - 1.18),
              ],
              this.shadeHex('#CBD5E1', dayFactor * 0.92)
            );
          }
          const pMid = (cLeft + cRight) * 0.5;
          const pPantoB = cam.project(pMid, 3.24, sTrack);
          const pPantoT = cam.project(pMid, 5.4, sTrack);
          if (pPantoB && pPantoT) {
            ctx.strokeStyle = '#94A3B8';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(pPantoB.x, pPantoB.y);
            ctx.lineTo(pPantoT.x, pPantoT.y);
            ctx.stroke();
          }
          const pNose = cam.project(noseX, 0.92, sTrack);
          if (pNose && pNose.rz > 1) {
            const ns = pNose.scale;
            ctx.fillStyle = '#FEF08A';
            ctx.beginPath();
            ctx.arc(pNose.x, pNose.y, Math.max(1.5, ns * 0.18), 0, Math.PI * 2);
            ctx.fill();
          }
          const pTail = cam.project(tailX, 0.92, sTrack);
          if (pTail && pTail.rz > 1) {
            const ts = pTail.scale;
            ctx.fillStyle = '#EF4444';
            ctx.beginPath();
            ctx.arc(pTail.x, pTail.y, Math.max(1.5, ts * 0.16), 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }
    } else if (ix.kind === 'INTERSECTION') {
      const rbR = ix.isRoundabout ? (ix.roundaboutRadiusM ?? 28) : 0;
      for (const v of ix.vehicles) {
        const isRoundaboutArm =
          ix.isRoundabout && (v.roundaboutPhase === 'APPROACH' || v.roundaboutPhase === 'EXIT');
        const isCirc = ix.isRoundabout && !isRoundaboutArm && v.roundaboutAngleRad !== undefined;
        const ang = v.roundaboutAngleRad ?? 0;
        const laneR = isCirc
          ? (v.roundaboutRingRadiusM ?? getRoundaboutLaneRadius(rbR, v.roundaboutLaneIdx ?? 0))
          : 0;
        const vx = isCirc ? ROUNDABOUT_CENTER_X + Math.cos(ang) * laneR : v.lateralPos;
        const sLane = isRoundaboutArm
          ? ix.s + (v.roundaboutArmS ?? (v.lane === 0 ? -3.1 : 3.1))
          : isCirc
            ? ix.s + (v.roundaboutArmS ?? Math.sin(ang) * laneR)
            : ix.s + (v.lane === 0 ? -2.3 : 2.3);
        const headRad = v.roundaboutHeadingRad;
        const faceSign: 1 | -1 =
          ix.isRoundabout && headRad !== undefined
            ? Math.cos(headRad) >= 0
              ? 1
              : -1
            : isRoundaboutArm
              ? v.roundaboutPhase === 'APPROACH'
                ? v.roundaboutArmSide === 1
                  ? -1
                  : 1
                : v.roundaboutArmSide === 1
                  ? 1
                  : -1
              : isCirc
                ? -Math.sin(ang) >= 0
                  ? 1
                  : -1
                : v.lane === 0
                  ? 1
                  : -1;
        const foreshorten =
          ix.isRoundabout && headRad !== undefined
            ? Math.max(0.45, Math.abs(Math.cos(headRad)))
            : 1.0;
        pushIxItem(sLane, vx, 0.8, () => {
          const pBase = cam.project(vx, 0.05, sLane);
          if (!pBase) return;
          const vScale = pBase.scale;
          const wPx =
            vScale * (v.type === 'BUS' ? 7.4 : v.type === 'VAN' ? 4.8 : 4.1) * foreshorten;
          const hPx = vScale * (v.type === 'BUS' ? 2.95 : v.type === 'VAN' ? 2.15 : v.type === 'SUV' ? 1.72 : 1.52);
          if (wPx < 2 || hPx < 1.5) return;
          const hazardOn = v.strandedOnRails && Math.floor(timeMs / 280) % 2 === 0;

          this.drawDetailedSideProfileVehicle(
            ctx,
            pBase.x,
            pBase.y,
            wPx,
            hPx,
            faceSign,
            {
              kind: v.type,
              color: v.color,
              braking: v.braking,
              daylight,
              rainIntensity,
              hazardFlash: hazardOn,
              girouette: v.type === 'BUS' ? '183' : undefined,
            }
          );

          if (v.strandedOnRails && wPx >= 42 && pBase.rz < 55) {
            const bw = wPx * 0.55;
            const bh = bw * 0.21;
            if (bw >= 34 && bh >= 8) {
              ctx.fillStyle = hazardOn ? 'rgba(245, 158, 11, 0.94)' : 'rgba(180, 83, 9, 0.9)';
              ctx.beginPath();
              ctx.roundRect(pBase.x - bw * 0.5, pBase.y - hPx - bh - 4, bw, bh, Math.max(2, bh * 0.2));
              ctx.fill();
              ctx.fillStyle = '#0F172A';
              ctx.font = `800 ${Math.round(bh * 0.6)}px "Outfit", sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('! KLAXON (H)', pBase.x, pBase.y - hPx - bh * 0.5 - 4, bw - 6);
            }
          }
        });
      }

      if (isEmergency) {
        const oscX = Math.sin(timeMs * 0.0022) * 5.2;
        pushIxItem(ix.s + 0.3, oscX, 0.9, () => {
          const pEm = cam.project(oscX, 0.06, ix.s + 0.3);
          if (!pEm) return;
          const eScale = pEm.scale;
          const wPx = eScale * 4.9;
          const hPx = eScale * 2.25;
          if (wPx >= 2.5) {
            const flashA = Math.floor(timeMs / 130) % 2 === 0;
            this.drawDetailedSideProfileVehicle(ctx, pEm.x, pEm.y, wPx, hPx, 1, {
              kind: 'SAMU',
              color: '#F8FAFC',
              braking: false,
              daylight,
              rainIntensity,
              emergencyFlash: flashA,
            });
          }
        });
      }

      if (isBlocking) {
        pushIxItem(ix.s - 0.8, -1.55, 0.8, () => {
          const pBlk = cam.project(-1.55, 0.06, ix.s - 0.8);
          if (!pBlk) return;
          const bScale = pBlk.scale;
          const wPx = bScale * 3.9;
          const hPx = bScale * 1.55;
          if (wPx >= 2.5) {
            this.drawDetailedSideProfileVehicle(ctx, pBlk.x, pBlk.y, wPx, hPx, 1, {
              kind: 'SUV',
              color: '#475569',
              braking: true,
              daylight,
              rainIntensity,
              hazardFlash: Math.floor(timeMs / 360) % 2 === 0,
            });
          }
        });
      }
    } else if ((ix.kind === 'PEDESTRIAN' || ix.kind === 'PEDESTRIAN_R25') && !ix.r25Active && ix.phase === 'ROAD_GREEN') {
      for (let p = 0; p < 2; p++) {
        const px = -5.5 + ((ix.pedestriansOffset + p * 4.5) % 10);
        const pz = ix.s + (p === 0 ? -0.7 : 0.7);
        pushIxItem(pz, px, 0.8, () => {
          const pFoot = cam.project(px, 0.05, pz);
          const pHead = cam.project(px, 1.72, pz);
          if (!pFoot || !pHead) return;
          const ph = pFoot.y - pHead.y;
          if (ph > 4) {
            ctx.fillStyle = p === 0 ? '#E2E8F0' : '#38BDF8';
            ctx.fillRect(pFoot.x - ph * 0.14, pHead.y + ph * 0.22, ph * 0.28, ph * 0.78);
            ctx.fillStyle = '#FDBA74';
            ctx.beginPath();
            ctx.arc(pFoot.x, pHead.y + ph * 0.14, ph * 0.12, 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }
    }

    const rbSignalR = ix.isRoundabout ? (ix.roundaboutRadiusM ?? 38) : 0;
    const sSignal = ix.isRoundabout ? ix.s - rbSignalR - 3.5 : ix.s - ix.widthM * 0.5 - 2.5;
    const sSignalRev = ix.isRoundabout ? ix.s + rbSignalR + 3.5 : ix.s + ix.widthM * 0.5 + 2.5;

    const drawRoadOrPedPost = (xPost: number, sPost: number, faceDir: 1 | -1) => {
      const frontFacing = this.isSignalFrontFacing(cam, sPost, faceDir);
      if (ix.kind === 'INTERSECTION') {
        const roadPoleTop = cam.project(xPost, 3.6, sPost);
        if (roadPoleTop && roadPoleTop.scale > 4.5) {
          this.drawWorldBox(
            ctx,
            cam,
            xPost - 0.06,
            xPost + 0.06,
            0.02,
            2.76,
            sPost - 0.06,
            sPost + 0.06,
            '#334155',
            '#1E293B',
            '#475569'
          );
          const depthHalf = 0.11;
          this.drawWorldBox(
            ctx,
            cam,
            xPost - 0.34,
            xPost + 0.34,
            2.76,
            4.44,
            sPost - depthHalf,
            sPost + depthHalf,
            '#0B1117',
            '#1E293B',
            '#334155',
            '#475569',
            0.9
          );
          if (!frontFacing) return;

          const faceS = sPost + faceDir * (depthHalf + 0.006);
          const roadRed = ix.phase !== 'ROAD_GREEN' && ix.phase !== 'ROAD_AMBER';
          const roadAmber = ix.phase === 'ROAD_AMBER';
          const roadGreen = ix.phase === 'ROAD_GREEN';
          const lenses: [number, string][] = [
            [4.08, roadRed ? '#EF4444' : '#3F1D1D'],
            [3.6, roadAmber ? '#F59E0B' : '#3B2F13'],
            [3.12, roadGreen ? '#10B981' : '#143326'],
          ];
          for (const [ly, col] of lenses) {
            const pl = cam.project(xPost, ly, faceS);
            if (pl) {
              ctx.fillStyle = col;
              ctx.beginPath();
              ctx.arc(pl.x, pl.y, Math.max(1.0, pl.scale * 0.18), 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      } else if (ix.kind === 'PEDESTRIAN_R25') {
        const px = xPost;
        const pedTop = cam.project(px, 2.75, sPost);
        if (pedTop && pedTop.scale > 4.2) {
          // Socle d'ancrage au sol
          this.drawWorldBox(
            ctx,
            cam,
            px - 0.14,
            px + 0.14,
            0.02,
            0.14,
            sPost - 0.14,
            sPost + 0.14,
            '#64748B',
            '#475569',
            '#94A3B8'
          );
          // Mât métallique 3D avec épaisseur
          this.drawWorldBox(
            ctx,
            cam,
            px - 0.06,
            px + 0.06,
            0.14,
            2.22,
            sPost - 0.06,
            sPost + 0.06,
            '#475569',
            '#334155',
            '#64748B'
          );
          // Caisson R25 3D épais (0.48 × 1.04 × 0.24 m)
          const depthHalf = 0.12;
          this.drawWorldBox(
            ctx,
            cam,
            px - 0.24,
            px + 0.24,
            2.22,
            3.26,
            sPost - depthHalf,
            sPost + depthHalf,
            '#0B1117',
            '#1E293B',
            '#334155',
            '#475569',
            0.9
          );
          // Visière pare-soleil supérieure en 3D
          const visorS0 = faceDir > 0 ? sPost + depthHalf : sPost - depthHalf - 0.14;
          const visorS1 = faceDir > 0 ? sPost + depthHalf + 0.14 : sPost - depthHalf;
          this.drawWorldBox(
            ctx,
            cam,
            px - 0.24,
            px + 0.24,
            3.18,
            3.26,
            visorS0,
            visorS1,
            '#1E293B',
            '#0F172A',
            '#334155'
          );
          if (!frontFacing) return;
          const faceS = sPost + faceDir * (depthHalf + 0.006);
          // Signal Piéton R25 (norme STRMTG / Île-de-France T9) :
          // Au repos : caisson totalement éteint (aucun bonhomme vert).
          // À l'approche du tram : bonhomme rouge clignotant + mention lumineuse rouge "STOP".
          const isR25Active = Boolean(ix.r25Active);
          const r25BlinkOn = isR25Active && Math.floor(timeMs / 400) % 2 === 0;

          const r25Tex = this.getWorldSignTexture(
            `R25:${isR25Active ? (r25BlinkOn ? 2 : 1) : 0}`,
            96,
            128,
            (c, cw, ch) => {
              c.fillStyle = '#070B0E';
              c.fillRect(0, 0, cw, ch);
              c.strokeStyle = isR25Active && r25BlinkOn ? '#7F1D1D' : '#334155';
              c.lineWidth = 3;
              c.strokeRect(2, 2, cw - 4, ch - 4);

              const uCx = cw * 0.5;
              const uCy = ch * 0.34;
              if (isR25Active) {
                if (r25BlinkOn) {
                  c.shadowColor = '#EF4444';
                  c.shadowBlur = 12;
                }
                c.fillStyle = r25BlinkOn ? '#EF4444' : '#3B0A0A';
                c.beginPath();
                c.arc(uCx, uCy - 17, 7.5, 0, Math.PI * 2);
                c.fill();
                c.fillRect(uCx - 5.5, uCy - 8, 11, 18);
                c.fillRect(uCx - 6.5, uCy + 10, 4.5, 16);
                c.fillRect(uCx + 2, uCy + 10, 4.5, 16);
                c.fillRect(uCx - 11, uCy - 6, 3.5, 14);
                c.fillRect(uCx + 7.5, uCy - 6, 3.5, 14);
              } else {
                // Totalement éteint au repos (aucun bonhomme vert)
                c.fillStyle = '#11161D';
                c.beginPath();
                c.arc(uCx, uCy - 17, 7.5, 0, Math.PI * 2);
                c.fill();
                c.fillRect(uCx - 5.5, uCy - 8, 11, 18);
                c.fillRect(uCx - 6.5, uCy + 10, 4.5, 16);
                c.fillRect(uCx + 2, uCy + 10, 4.5, 16);
              }

              // Mention lumineuse rouge "STOP" clignotante
              const lY = ch * 0.76;
              c.fillStyle = isR25Active ? (r25BlinkOn ? '#EF4444' : '#3B0A0A') : '#141B24';
              c.font = '900 28px "JetBrains Mono", Arial, sans-serif';
              c.textAlign = 'center';
              c.textBaseline = 'middle';
              c.fillText('STOP', cw * 0.5, lY);
              c.shadowBlur = 0;
            }
          );
          this.drawTexturedQuadCross(ctx, cam, r25Tex, faceS, px - 0.22, px + 0.22, 2.24, 3.24, 1);
        }
      } else if (ix.kind === 'PEDESTRIAN') {
        const px = xPost * 0.52;
        const pedTop = cam.project(px, 2.75, sPost);
        if (pedTop && pedTop.scale > 5.0) {
          this.drawWorldBox(
            ctx,
            cam,
            px - 0.045,
            px + 0.045,
            0.02,
            2.25,
            sPost - 0.045,
            sPost + 0.045,
            '#475569',
            '#334155',
            '#64748B'
          );
          const depthHalf = 0.09;
          this.drawWorldBox(
            ctx,
            cam,
            px - 0.23,
            px + 0.23,
            2.25,
            3.25,
            sPost - depthHalf,
            sPost + depthHalf,
            '#090D12',
            '#1E293B',
            '#334155'
          );
          if (!frontFacing) return;
          const faceS = sPost + faceDir * (depthHalf + 0.006);
          const pedGreen = ix.phase === 'ROAD_GREEN';
          for (const [ly, col] of [
            [2.96, !pedGreen ? '#EF4444' : '#3F1D1D'],
            [2.54, pedGreen ? '#10B981' : '#143326'],
          ] as const) {
            const pl = cam.project(px, ly, faceS);
            if (pl) {
              ctx.fillStyle = col;
              ctx.beginPath();
              ctx.arc(pl.x, pl.y, Math.max(1.0, pl.scale * 0.135), 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }
    };

    const drawR17SacMast = (
      xMast: number,
      sMast: number,
      faceDir: 1 | -1,
      r17Aspect: IntersectionState['r17'],
      sacDiamond: boolean,
      sacExclamation: boolean,
      switchArrow: string
    ) => {
      const mastBase = cam.project(xMast, 0, sMast);
      const mastTop = cam.project(xMast, 3.85, sMast);
      if (!mastBase || !mastTop) return;

      const mScale = mastTop.scale;
      if (mScale * 0.56 < 2) return;

      this.drawWorldBox(
        ctx,
        cam,
        xMast - 0.075,
        xMast + 0.075,
        0.02,
        3.85,
        sMast - 0.075,
        sMast + 0.075,
        '#94A3B8',
        '#64748B',
        '#CBD5E1'
      );

      // Caisson principal R17 (0.26m d'épaisseur) + caisson SAC (0.20m) + indicateur aiguille
      const r17HalfD = 0.13;
      this.drawWorldBox(
        ctx,
        cam,
        xMast - 0.28,
        xMast + 0.28,
        3.12,
        4.44,
        sMast - r17HalfD,
        sMast + r17HalfD,
        '#090D12',
        '#1E293B',
        '#334155',
        '#64748B',
        1.0
      );
      const sacHalfD = 0.1;
      this.drawWorldBox(
        ctx,
        cam,
        xMast - 0.28,
        xMast + 0.28,
        2.42,
        3.06,
        sMast - sacHalfD,
        sMast + sacHalfD,
        '#090D12',
        '#1E293B',
        '#334155',
        '#64748B',
        1.0
      );
      if (ix.hasSwitchIndicator) {
        this.drawWorldBox(
          ctx,
          cam,
          xMast - 0.28,
          xMast + 0.28,
          1.94,
          2.36,
          sMast - 0.08,
          sMast + 0.08,
          '#090D12',
          '#1E293B',
          '#334155',
          '#64748B',
          1.0
        );
      }

      const frontFacing = this.isSignalFrontFacing(cam, sMast, faceDir);
      if (!frontFacing) {
        const backS = sMast - faceDir * (r17HalfD + 0.004);
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xMast - 0.18, 4.15, backS),
          cam.projectRaw(xMast + 0.18, 4.15, backS),
          '#475569',
          Math.max(1, mScale * 0.08)
        );
        this.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xMast - 0.18, 3.55, backS),
          cam.projectRaw(xMast + 0.18, 3.55, backS),
          '#475569',
          Math.max(1, mScale * 0.08)
        );
        return;
      }

      const faceS = sMast + faceDir * (r17HalfD + 0.006);
      if (r17Aspect === 'HORIZONTAL') {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.22, 4.3, faceS),
            cam.projectRaw(xMast + 0.22, 4.3, faceS),
            cam.projectRaw(xMast + 0.22, 4.08, faceS),
            cam.projectRaw(xMast - 0.22, 4.08, faceS),
          ],
          'rgba(255, 255, 255, 0.24)'
        );
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.19, 4.26, faceS),
            cam.projectRaw(xMast + 0.19, 4.26, faceS),
            cam.projectRaw(xMast + 0.19, 4.12, faceS),
            cam.projectRaw(xMast - 0.19, 4.12, faceS),
          ],
          '#FFFFFF'
        );
      } else {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.18, 4.24, faceS),
            cam.projectRaw(xMast + 0.18, 4.24, faceS),
            cam.projectRaw(xMast + 0.18, 4.14, faceS),
            cam.projectRaw(xMast - 0.18, 4.14, faceS),
          ],
          'rgba(255, 255, 255, 0.1)'
        );
      }
      const pDisc = cam.project(xMast, 3.78, faceS);
      if (pDisc) {
        const dScale = pDisc.scale;
        if (r17Aspect === 'DISC') {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
          ctx.beginPath();
          ctx.arc(pDisc.x, pDisc.y, Math.max(1.2, dScale * 0.135), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = r17Aspect === 'DISC' ? '#FFFFFF' : 'rgba(255,255,255,0.1)';
        ctx.beginPath();
        ctx.arc(pDisc.x, pDisc.y, Math.max(1.0, dScale * 0.095), 0, Math.PI * 2);
        ctx.fill();
      }
      if (r17Aspect === 'VERTICAL') {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.09, 3.58, faceS),
            cam.projectRaw(xMast + 0.09, 3.58, faceS),
            cam.projectRaw(xMast + 0.09, 3.18, faceS),
            cam.projectRaw(xMast - 0.09, 3.18, faceS),
          ],
          'rgba(255, 255, 255, 0.24)'
        );
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.065, 3.54, faceS),
            cam.projectRaw(xMast + 0.065, 3.54, faceS),
            cam.projectRaw(xMast + 0.065, 3.22, faceS),
            cam.projectRaw(xMast - 0.065, 3.22, faceS),
          ],
          '#FFFFFF'
        );
      } else {
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.055, 3.52, faceS),
            cam.projectRaw(xMast + 0.055, 3.52, faceS),
            cam.projectRaw(xMast + 0.055, 3.24, faceS),
            cam.projectRaw(xMast - 0.055, 3.24, faceS),
          ],
          'rgba(255, 255, 255, 0.1)'
        );
      }

      const diamondBlinkOn = sacDiamond && ix.sacBlinkPhase < 0.5;
      const sacKey = `SAC:${diamondBlinkOn ? 2 : sacDiamond ? 1 : 0}:${sacExclamation ? 1 : 0}`;
      const sacTex = this.getWorldSignTexture(sacKey, 128, 128, (c, cw, ch) => {
        c.fillStyle = '#090D12';
        c.fillRect(0, 0, cw, ch);
        c.strokeStyle = '#64748B';
        c.lineWidth = 4;
        c.strokeRect(2, 2, cw - 4, ch - 4);
        const dCx = cw * 0.32;
        const dCy = ch * 0.5;
        const dR = cw * 0.19;
        c.beginPath();
        c.moveTo(dCx, dCy - dR);
        c.lineTo(dCx + dR, dCy);
        c.lineTo(dCx, dCy + dR);
        c.lineTo(dCx - dR, dCy);
        c.closePath();
        c.fillStyle = diamondBlinkOn
          ? '#F97316'
          : sacDiamond
            ? 'rgba(249, 115, 22, 0.22)'
            : 'rgba(249, 115, 22, 0.1)';
        c.fill();
        if (sacExclamation) {
          c.fillStyle = '#1E3A8A';
          c.fillRect(cw * 0.54, ch * 0.14, cw * 0.36, ch * 0.72);
          c.fillStyle = '#60A5FA';
        } else {
          c.fillStyle = 'rgba(30, 64, 175, 0.28)';
        }
        c.font = '800 76px "JetBrains Mono", monospace';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('!', cw * 0.72, ch * 0.54);
      });
      const sacFaceS = sMast + faceDir * (sacHalfD + 0.006);
      this.drawTexturedQuadCross(ctx, cam, sacTex, sacFaceS, xMast - 0.28, xMast + 0.28, 2.42, 3.06, 1);

      if ((ix.faultTimer ?? 0) > 0) {
        this.drawWorldBox(
          ctx,
          cam,
          xMast - 0.32,
          xMast + 0.32,
          4.5,
          4.8,
          sMast - 0.08,
          sMast + 0.08,
          '#7F1D1D',
          '#450A0A',
          '#991B1B'
        );
        const hsBlink = Math.floor(timeMs / 240) % 2 === 0;
        const hsTex = this.getWorldSignTexture(`HS:${hsBlink ? 1 : 0}`, 128, 60, (c, cw, ch) => {
          c.fillStyle = hsBlink ? '#DC2626' : '#7F1D1D';
          c.fillRect(0, 0, cw, ch);
          c.strokeStyle = '#FCA5A5';
          c.lineWidth = 4;
          c.strokeRect(2, 2, cw - 4, ch - 4);
          c.fillStyle = '#FFFFFF';
          c.font = '800 40px "JetBrains Mono", monospace';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText('HS', cw * 0.5, ch * 0.54);
        });
        this.drawTexturedQuadCross(ctx, cam, hsTex, sMast + faceDir * 0.086, xMast - 0.32, xMast + 0.32, 4.5, 4.8, 1);
      }

      if (ix.hasSwitchIndicator) {
        const swTex = this.getWorldSignTexture(`SW:${switchArrow}`, 96, 72, (c, cw, ch) => {
          c.fillStyle = '#090D12';
          c.fillRect(0, 0, cw, ch);
          c.strokeStyle = '#64748B';
          c.lineWidth = 4;
          c.strokeRect(2, 2, cw - 4, ch - 4);
          c.fillStyle = '#E2E8F0';
          c.font = '700 50px "JetBrains Mono", monospace';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(switchArrow, cw * 0.5, ch * 0.52);
        });
        this.drawTexturedQuadCross(ctx, cam, swTex, sMast + faceDir * 0.086, xMast - 0.28, xMast + 0.28, 1.94, 2.36, 1);
      }

      if (rainIntensity > 0.3 && daylight < 0.85 && mastBase.rz < 95) {
        const refCol =
          r17Aspect === 'HORIZONTAL'
            ? `rgba(248, 113, 113, ${(rainIntensity * 0.16).toFixed(2)})`
            : sacDiamond
              ? `rgba(251, 146, 60, ${(rainIntensity * 0.14).toFixed(2)})`
              : `rgba(255, 255, 255, ${(rainIntensity * 0.1).toFixed(2)})`;
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.18, 0.02, sMast - 0.9),
            cam.projectRaw(xMast + 0.18, 0.02, sMast - 0.9),
            cam.projectRaw(xMast + 0.18, 0.02, sMast + 0.2),
            cam.projectRaw(xMast - 0.18, 0.02, sMast + 0.2),
          ],
          refCol
        );
      }
    };

    if (ix.isT3aCrossing) {
      for (const [tx, ts] of [
        [-8.2, ix.s - 4.3],
        [4.8, ix.s + 4.3],
      ] as const) {
        pushIxItem(ts, tx, 2.0, () => {
          const tt = cam.project(tx, 3.65, ts);
          if (tt && tt.scale * 0.48 >= 2) {
            this.drawWorldBox(
              ctx,
              cam,
              tx - 0.055,
              tx + 0.055,
              0.02,
              3.2,
              ts - 0.055,
              ts + 0.055,
              '#64748B',
              '#475569',
              '#94A3B8'
            );
            this.drawWorldBox(
              ctx,
              cam,
              tx - 0.11,
              tx + 0.11,
              3.2,
              4.1,
              ts - 0.24,
              ts + 0.24,
              '#1E293B',
              '#090D12',
              '#334155',
              '#00A88F',
              1.0
            );
            const bendT = cam.curveLookup(ts - cam.camS);
            const faceTx = cam.camX < tx + bendT ? tx - 0.115 : tx + 0.115;
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(faceTx, 3.96, ts - 0.16),
                cam.projectRaw(faceTx, 3.96, ts + 0.16),
                cam.projectRaw(faceTx, 3.84, ts + 0.16),
                cam.projectRaw(faceTx, 3.84, ts - 0.16),
              ],
              t3aSignalAspect === 'HORIZONTAL' ? '#FFFFFF' : 'rgba(255,255,255,0.12)'
            );
            this.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(faceTx, 3.55, ts - 0.06),
                cam.projectRaw(faceTx, 3.55, ts + 0.06),
                cam.projectRaw(faceTx, 3.28, ts + 0.06),
                cam.projectRaw(faceTx, 3.28, ts - 0.06),
              ],
              t3aSignalAspect === 'VERTICAL' ? '#FFFFFF' : 'rgba(255,255,255,0.12)'
            );
          }
        });
      }
    } else {
      if (!ix.isLevelCrossing) {
        if (ix.isRoundabout) {
          const R = ix.roundaboutRadiusM ?? 38;
          pushIxItem(ix.s + R + 1.4, 3.45, 2.0, () => drawRoadOrPedPost(3.45, ix.s + R + 1.4, -1));
          pushIxItem(ix.s - R - 1.4, -7.05, 2.0, () => drawRoadOrPedPost(-7.05, ix.s - R - 1.4, 1));
          // Panneaux de pré-signalisation / direction sur l'accotement extérieur des bretelles Est & Ouest
          for (const [signX, signS] of [
            [ROUNDABOUT_CENTER_X - R - 24, ix.s - 9.5],
            [ROUNDABOUT_CENTER_X + R + 24, ix.s + 9.5],
          ] as const) {
            pushIxItem(signS, signX, 1.5, () => {
              const pS = cam.project(signX, 2.2, signS);
              if (!pS || pS.scale * 0.9 < 4) return;
              const pBase = cam.project(signX, 0.02, signS);
              if (pBase) {
                ctx.strokeStyle = '#64748B';
                ctx.lineWidth = Math.max(1.4, pS.scale * 0.08);
                ctx.beginPath();
                ctx.moveTo(pBase.x, pBase.y);
                ctx.lineTo(pS.x, pS.y);
                ctx.stroke();
              }
              const tex = this.getWorldSignTexture('RB:DIR', 160, 128, (c, w, h) => {
                c.fillStyle = '#0F172A';
                c.fillRect(0, 0, w, h);
                c.fillStyle = '#0055A4';
                c.fillRect(4, 4, w - 8, 52);
                c.fillStyle = '#FFFFFF';
                c.font = '800 24px "Outfit", sans-serif';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText('GIRATOIRE', w * 0.5, 30);
                c.fillStyle = '#FFFFFF';
                c.fillRect(4, 60, w - 8, 62);
                c.fillStyle = '#0F172A';
                c.font = '800 20px "Outfit", sans-serif';
                c.fillText('TRAM PRIORITAIRE', w * 0.5, 92);
              });
              const sw = pS.scale * 1.15;
              const sh = pS.scale * 0.92;
              ctx.drawImage(tex, pS.x - sw * 0.5, pS.y - sh * 0.5, sw, sh);
            });
          }
        } else if (ix.kind === 'PEDESTRIAN_R25') {
          const isSingleR25 = this.lastEngine?.isSingleTrack ?? false;
          const r25RightX = isSingleR25 ? 3.1 : 3.55;
          const r25LeftX = isSingleR25 ? -3.1 : -7.15;
          const r25NearS = ix.s - ix.widthM * 0.5 - 0.9;
          const r25FarS = ix.s + ix.widthM * 0.5 + 0.9;
          // Feux R25 en 3D de part et d'autre des voies, alignés sur les hitboxes sans chevaucher les mâts R17
          pushIxItem(r25NearS, r25RightX, 2.0, () => drawRoadOrPedPost(r25RightX, r25NearS, -1));
          pushIxItem(r25NearS, r25LeftX, 2.0, () => drawRoadOrPedPost(r25LeftX, r25NearS, -1));
          pushIxItem(r25FarS, r25RightX, 2.0, () => drawRoadOrPedPost(r25RightX, r25FarS, 1));
          pushIxItem(r25FarS, r25LeftX, 2.0, () => drawRoadOrPedPost(r25LeftX, r25FarS, 1));
        } else {
          pushIxItem(sSignal, -4.8, 2.0, () => drawRoadOrPedPost(-4.8, sSignal, -1));
          pushIxItem(sSignalRev, 2.65, 2.0, () => drawRoadOrPedPost(2.65, sSignalRev, 1));
        }
      }
    }

    const isSingle = this.lastEngine?.isSingleTrack ?? false;
    const revMastX = isSingle ? -2.25 : -5.85;
    const fwdMastX = 2.25;

    pushIxItem(sSignalRev, revMastX, 2.5, () =>
      drawR17SacMast(
        revMastX,
        sSignalRev,
        1,
        ix.r17Rev ?? ix.r17,
        ix.sacDiamondRev ?? ix.sacDiamond,
        ix.sacExclamationRev ?? ix.sacExclamation,
        '↓'
      )
    );
    pushIxItem(sSignal, fwdMastX, 2.5, () =>
      drawR17SacMast(fwdMastX, sSignal, -1, ix.r17, ix.sacDiamond, ix.sacExclamation, '↑')
    );
  }

  private drawWorkZoneMarker(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    wz: WorkZoneState,
    sCone: number,
    timeMs: number
  ) {
    for (const cx of [-2.05, 2.05]) {
      const pBase = cam.project(cx, 0.04, sCone);
      const pTop = cam.project(cx, 0.88, sCone);
      if (!pBase || !pTop) continue;
      const cScale = pBase.scale;
      const w = cScale * 0.36;
      const h = pBase.y - pTop.y;
      if (w < 1.5 || h < 2) continue;
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.moveTo(pTop.x, pTop.y);
      ctx.lineTo(pBase.x + w * 0.5, pBase.y);
      ctx.lineTo(pBase.x - w * 0.5, pBase.y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(pBase.x - w * 0.28, pTop.y + h * 0.42, w * 0.56, Math.max(1, h * 0.18));
      if (Math.round((sCone - wz.startS) / 16) % 2 === 0 && Math.floor(timeMs / 420) % 2 === 0) {
        ctx.fillStyle = '#FBBF24';
        ctx.beginPath();
        ctx.arc(pTop.x, pTop.y - 2, Math.max(1.2, w * 0.25), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Panneau temporaire TIV Chantier en 3D fixe avec épaisseur au début de la zone
    if (Math.abs(sCone - wz.startS) < 2) {
      const pt = cam.project(2.55, 2.15, wz.startS);
      if (pt && pt.scale * 0.45 >= 2) {
        this.drawWorldBox(
          ctx,
          cam,
          2.55 - 0.04,
          2.55 + 0.04,
          0.04,
          1.7,
          wz.startS - 0.04,
          wz.startS + 0.04,
          '#94A3B8',
          '#64748B',
          '#CBD5E1'
        );
        this.drawWorldBox(
          ctx,
          cam,
          2.1,
          3.0,
          1.7,
          2.6,
          wz.startS - 0.03,
          wz.startS + 0.03,
          '#334155',
          '#64748B',
          '#475569'
        );
        const tivTex = this.getWorldSignTexture(`WZTIV:${wz.limitKmh}`, 128, 128, (c, cw, ch) => {
          c.clearRect(0, 0, cw, ch);
          c.fillStyle = '#F59E0B';
          c.beginPath();
          c.arc(cw * 0.5, ch * 0.5, cw * 0.46, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = '#0F172A';
          c.lineWidth = 7;
          c.stroke();
          c.fillStyle = '#0F172A';
          c.font = '800 54px "JetBrains Mono", monospace';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(String(wz.limitKmh), cw * 0.5, ch * 0.53);
        });
        const wzFaceS = cam.camS < wz.startS ? wz.startS - 0.036 : wz.startS + 0.036;
        this.drawTexturedQuadCross(ctx, cam, tivTex, wzFaceS, 2.1, 3.0, 1.7, 2.6, 1);
      }
    }
  }

  private drawParallelVehicle(
    ctx: CanvasRenderingContext2D,
    cam: Camera3D,
    pv: ParallelVehicle,
    daylight: number,
    rainIntensity = 0
  ) {
    const isBus = pv.type === 'BUS_RATP';
    const isVan = pv.type === 'VAN';
    const len = isBus ? 11.4 : isVan ? 5.2 : 4.35;
    const widthM = isBus ? 2.48 : 1.88;
    const heightM = isBus ? 3.02 : isVan ? 2.08 : 1.48;
    const dayFactor = 0.28 + daylight * 0.72;

    const sFront = pv.s + pv.dir * (len * 0.5);
    const sRear = pv.s - pv.dir * (len * 0.5);
    const xL = pv.laneX - widthM * 0.5;
    const xR = pv.laneX + widthM * 0.5;

    const faceS = pv.s < cam.camS ? sFront : sRear;
    const fBL = cam.project(xL, 0.16, faceS);
    const fBR = cam.project(xR, 0.16, faceS);
    const fTL = cam.project(xL, heightM, faceS);
    const fTR = cam.project(xR, heightM, faceS);

    const bodyCol = isBus ? '#F1F5F9' : pv.color;
    const innerX = pv.laneX < 0 ? xR : xL;

    // Ombre sous le véhicule sur la chaussée
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xL - 0.12, 0.03, sFront),
        cam.projectRaw(xR + 0.12, 0.03, sFront),
        cam.projectRaw(xR + 0.12, 0.03, sRear),
        cam.projectRaw(xL - 0.12, 0.03, sRear),
      ],
      'rgba(0, 0, 0, 0.45)'
    );

    // Toit profilé + blocs HVAC sur les bus RATP
    const roofInset = isBus ? 0.08 : 0.22;
    const sRoofF = isBus ? sFront : pv.s + pv.dir * (len * 0.22);
    const sRoofR = isBus ? sRear : pv.s - pv.dir * (len * 0.28);
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xL + roofInset, heightM, sRoofF),
        cam.projectRaw(xR - roofInset, heightM, sRoofF),
        cam.projectRaw(xR - roofInset, heightM, sRoofR),
        cam.projectRaw(xL + roofInset, heightM, sRoofR),
      ],
      this.shadeHex(isBus ? '#00AA91' : bodyCol, Math.min(1.05, dayFactor * 0.92))
    );
    if (isBus) {
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(xL + 0.55, heightM + 0.18, pv.s + pv.dir * 2.5),
          cam.projectRaw(xR - 0.55, heightM + 0.18, pv.s + pv.dir * 2.5),
          cam.projectRaw(xR - 0.55, heightM + 0.18, pv.s - pv.dir * 1.5),
          cam.projectRaw(xL + 0.55, heightM + 0.18, pv.s - pv.dir * 1.5),
        ],
        this.shadeHex('#CBD5E1', dayFactor)
      );
    }

    // Flanc intérieur orienté vers la voie du tramway (carrosserie + vitres + roues)
    const beltY = isBus ? 1.15 : isVan ? 1.12 : 0.88;
    this.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(innerX, 0.2, sFront),
        cam.projectRaw(innerX, beltY, sFront),
        cam.projectRaw(innerX, beltY, sRear),
        cam.projectRaw(innerX, 0.2, sRear),
      ],
      this.shadeHex(isBus ? '#00AA91' : bodyCol, dayFactor * 0.86)
    );

    // Zone vitrée latérale avec montants (et passagers visibles dans les bus RATP)
    if (isBus) {
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(innerX, beltY, sFront),
          cam.projectRaw(innerX, heightM - 0.18, sFront),
          cam.projectRaw(innerX, heightM - 0.18, sRear),
          cam.projectRaw(innerX, beltY, sRear),
        ],
        this.shadeHex('#E2E8F0', dayFactor)
      );
      for (let b = 0; b < 5; b++) {
        const ws0 = sRear + pv.dir * (0.4 + b * 2.15);
        const ws1 = ws0 + pv.dir * 1.75;
        this.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(innerX, beltY + 0.08, ws1),
            cam.projectRaw(innerX, heightM - 0.34, ws1),
            cam.projectRaw(innerX, heightM - 0.34, ws0),
            cam.projectRaw(innerX, beltY + 0.08, ws0),
          ],
          daylight < 0.65 ? 'rgba(254, 243, 199, 0.38)' : '#0F172A'
        );
        const pPax = cam.project(innerX, 1.85, (ws0 + ws1) * 0.5);
        if (pPax && pPax.scale > 4.5 && b % 2 === 0) {
          ctx.fillStyle = 'rgba(203, 213, 225, 0.65)';
          ctx.beginPath();
          ctx.arc(pPax.x, pPax.y, Math.max(1.5, pPax.scale * 0.09), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      // Flanc habitacle vitré profilé (berline / van)
      this.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(innerX, beltY, sRoofF),
          cam.projectRaw(innerX - (pv.laneX < 0 ? 0.16 : -0.16), heightM - 0.04, sRoofF - pv.dir * 0.35),
          cam.projectRaw(innerX - (pv.laneX < 0 ? 0.16 : -0.16), heightM - 0.04, sRoofR + pv.dir * 0.25),
          cam.projectRaw(innerX, beltY, sRoofR),
        ],
        '#0F172A',
        this.shadeHex(bodyCol, dayFactor * 0.8),
        1.1
      );
    }

    // Roues latérales visibles sur le flanc
    for (const wS of [sFront - pv.dir * (len * 0.22), sRear + pv.dir * (len * 0.22)]) {
      const pw = cam.project(innerX, 0.34, wS);
      if (pw && pw.scale > 4) {
        const wr = Math.max(2, pw.scale * (isBus ? 0.44 : 0.32));
        ctx.fillStyle = '#090D12';
        ctx.beginPath();
        ctx.ellipse(pw.x, pw.y, wr * 0.65, wr, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#94A3B8';
        ctx.beginPath();
        ctx.ellipse(pw.x, pw.y, wr * 0.3, wr * 0.48, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Face frontale / arrière sculptée (uniquement si sa face est devant NEAR_Z, sans faire disparaître le véhicule entier)
    if (fBL && fBR && fTL && fTR) {
      const vx = Math.min(fBL.x, fBR.x);
      const vw = Math.abs(fBR.x - fBL.x);
      const vh = fBL.y - fTL.y;
      if (vw < 2 || vh < 2) return;
      const seeingFront = (pv.s > cam.camS && pv.dir < 0) || (pv.s < cam.camS && pv.dir > 0);

      // Pneus vus de face/arrière
      const tireW = Math.max(1, vw * 0.16);
      const tireH = Math.max(1, vh * 0.18);
      ctx.fillStyle = '#090D12';
      ctx.fillRect(vx + vw * 0.05, fBL.y - tireH * 0.5, tireW, tireH);
      ctx.fillRect(vx + vw * 0.95 - tireW, fBL.y - tireH * 0.5, tireW, tireH);

      // Bas de carrosserie + pare-chocs + habitacle trapézoïdal
      ctx.fillStyle = this.shadeHex(isBus ? '#F8FAFC' : bodyCol, dayFactor);
      ctx.beginPath();
      if (isBus) {
        ctx.roundRect(vx, fTL.y, vw, vh, Math.min(3, vw * 0.1));
      } else {
        ctx.moveTo(vx, fBL.y);
        ctx.lineTo(vx, fTL.y + vh * 0.44);
        ctx.lineTo(vx + vw * 0.14, fTL.y);
        ctx.lineTo(vx + vw * 0.86, fTL.y);
        ctx.lineTo(vx + vw, fTL.y + vh * 0.44);
        ctx.lineTo(vx + vw, fBL.y);
        ctx.closePath();
      }
      ctx.fill();

      // Pare-chocs inférieur sombre
      ctx.fillStyle = '#111827';
      ctx.fillRect(vx, fBL.y - vh * 0.14, vw, vh * 0.14);

      if (isBus) {
        ctx.fillStyle = '#00AA91';
        ctx.fillRect(vx, fTL.y + vh * 0.62, vw, vh * 0.25);
        ctx.fillStyle = '#0066CC';
        ctx.fillRect(vx, fTL.y, vw, vh * 0.08);
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(vx + vw * 0.08, fTL.y + vh * 0.18, vw * 0.84, vh * 0.4);
        ctx.fillStyle = '#090D12';
        ctx.fillRect(vx + vw * 0.14, fTL.y + vh * 0.07, vw * 0.72, Math.max(1.5, vh * 0.09));
        if (seeingFront && vw >= 34 && Math.round(vh * 0.078) >= 6) {
          ctx.fillStyle = '#F59E0B';
          ctx.font = `700 ${Math.round(vh * 0.078)}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('183 ORLY', vx + vw * 0.5, fTL.y + vh * 0.115, vw * 0.66);
        }
      } else {
        ctx.fillStyle = '#0B131E';
        ctx.beginPath();
        ctx.moveTo(vx + vw * 0.09, fTL.y + vh * 0.44);
        ctx.lineTo(vx + vw * 0.18, fTL.y + vh * 0.08);
        ctx.lineTo(vx + vw * 0.82, fTL.y + vh * 0.08);
        ctx.lineTo(vx + vw * 0.91, fTL.y + vh * 0.44);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(186, 230, 253, 0.18)';
        ctx.fillRect(vx + vw * 0.22, fTL.y + vh * 0.12, vw * 0.18, vh * 0.28);

        if (seeingFront) {
          ctx.fillStyle = '#090D12';
          ctx.fillRect(vx + vw * 0.28, fBL.y - vh * 0.32, vw * 0.44, vh * 0.15);
        }
        if (vw > 16) {
          ctx.fillStyle = '#F8FAFC';
          ctx.fillRect(vx + vw * 0.37, fBL.y - vh * 0.18, vw * 0.26, Math.max(2, vh * 0.065));
        }
      }

      const lr = Math.max(2, vw * 0.12);
      const ly = fBL.y - vh * 0.34;
      if (seeingFront) {
        const lit = daylight < 0.82 || rainIntensity > 0.28;
        if (lit) {
          ctx.fillStyle = 'rgba(254, 240, 138, 0.32)';
          ctx.fillRect(vx + vw * 0.05, ly - lr * 0.3, lr * 1.45, lr * 1.3);
          ctx.fillRect(vx + vw * 0.95 - lr * 1.45, ly - lr * 0.3, lr * 1.45, lr * 1.3);
        }
        ctx.fillStyle = lit ? '#FEF9C3' : '#E2E8F0';
        ctx.fillRect(vx + vw * 0.07, ly, lr, lr * 0.65);
        ctx.fillRect(vx + vw * 0.93 - lr, ly, lr, lr * 0.65);
      } else {
        const isBraking = Boolean(pv.braking);
        if (isBraking || daylight < 0.78) {
          ctx.fillStyle = isBraking ? 'rgba(239, 68, 68, 0.44)' : 'rgba(239, 68, 68, 0.26)';
          ctx.fillRect(vx + vw * 0.04, ly - lr * 0.35, lr * 1.6, lr * 1.35);
          ctx.fillRect(vx + vw * 0.96 - lr * 1.6, ly - lr * 0.35, lr * 1.6, lr * 1.35);
        }
        ctx.fillStyle = isBraking ? '#FF3B30' : daylight < 0.78 ? '#EF4444' : '#B91C1C';
        ctx.fillRect(vx + vw * 0.07, ly, lr * 1.15, lr * 0.68);
        ctx.fillRect(vx + vw * 0.93 - lr * 1.15, ly, lr * 1.15, lr * 0.68);
        if (!isBus && vw > 16) {
          ctx.fillStyle = isBraking ? '#FF453A' : '#991B1B';
          ctx.fillRect(vx + vw * 0.38, fTL.y + vh * 0.09, vw * 0.24, Math.max(1.5, vh * (isBraking ? 0.04 : 0.025)));
        }
      }
    }
  }

  private drawPrecipitation(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    intensity: number,
    isSnow: boolean,
    speedKmh: number,
    timeMs: number,
    isMirrorView = false
  ) {
    const count = Math.round(intensity * (isSnow ? 64 : 110) * (isMirrorView ? 0.45 : 1));
    const speedFactor = 1 + speedKmh * 0.045;
    ctx.save();
    if (isSnow) {
      ctx.fillStyle = 'rgba(241, 245, 249, 0.68)';
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const seed = i * 97.13;
        const depth = 0.6 + (i % 4) * 0.22;
        const x = ((seed * 13 + timeMs * 0.04 * speedFactor * depth) % (width + 90)) - 45;
        const y = ((seed * 29 + timeMs * 0.14 * speedFactor * depth) % (height + 50)) - 25;
        const rad = 1.5 + (i % 3) * 0.75;
        ctx.moveTo(x + rad, y);
        ctx.arc(x, y, rad, 0, Math.PI * 2);
      }
      ctx.fill();
    } else {
      for (let pass = 0; pass < 2; pass++) {
        const depthBase = pass === 0 ? 0.75 : 1.15;
        ctx.strokeStyle = `rgba(219, 234, 254, ${(0.18 + intensity * (pass === 0 ? 0.18 : 0.28)).toFixed(2)})`;
        ctx.lineWidth = pass === 0 ? 1.0 : 1.45;
        ctx.beginPath();
        for (let i = pass; i < count; i += 2) {
          const seed = i * 97.13;
          const depth = depthBase + (i % 3) * 0.12;
          const x = ((seed * 13 + timeMs * 0.21 * speedFactor * depth) % (width + 90)) - 45;
          const y = ((seed * 29 + timeMs * 0.96 * speedFactor * depth) % (height + 50)) - 25;
          const len = (13 + speedKmh * 0.24) * depth;
          const slant = (3.5 + speedKmh * 0.14) * depth;
          ctx.moveTo(x, y);
          ctx.lineTo(x - slant, y + len);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawWindshieldAndWipers(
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
    const dt =
      this.lastDropUpdateMs > 0
        ? Math.min(0.05, Math.max(0.001, (timeMs - this.lastDropUpdateMs) * 0.001))
        : 0.016;
    this.lastDropUpdateMs = timeMs;

    ctx.save();
    ctx.translate(swayX * 0.65, swayY * 0.65);

    const wiperActive = wiperLevel > 0 || wiperAngle > 0.02;
    const sweep = Math.sin(wiperAngle * Math.PI) * 1.18 - 0.56;
    const pivotBases = [width * 0.32, width * 0.68];
    const pivotY = height + 12;
    const bladeLen = height * 0.66;

    // 1. Mise à jour & rendu optimisé (batché) des gouttes d'eau sur le pare-brise
    if (rainIntensity > 0.08) {
      const activeCount = Math.min(
        this.glassDrops.length,
        Math.max(10, Math.round(this.glassDrops.length * (0.28 + rainIntensity * 0.72)))
      );

      const visibleDrops: { x: number; y: number; r: number; streak: number }[] = [];
      for (let i = 0; i < activeCount; i++) {
        const d = this.glassDrops[i];

        if (d.clearedAt > 0) {
          const elapsed = (timeMs - d.clearedAt) * 0.001;
          const regrowT = d.regrowDelay / Math.max(0.35, rainIntensity);
          if (elapsed >= regrowT) {
            d.clearedAt = 0;
            d.x = 0.04 + Math.random() * 0.92;
            d.y = 0.04 + Math.random() * 0.88;
            d.r = 1.2 + Math.random() * 2.9;
            d.streak = 0;
          }
          continue;
        }

        if (d.r > 2.05 || rainIntensity > 0.45) {
          const flowSpeed = (d.vy + speedKmh * 0.00055) * (0.45 + rainIntensity * 0.85);
          d.y += flowSpeed * dt;
          d.x += speedKmh > 18 ? (d.x - 0.5) * 0.018 * dt : 0;
          d.streak = Math.min(18, d.streak + flowSpeed * height * dt * 0.85);
          if (d.y > 0.99 || d.x < 0.02 || d.x > 0.98) {
            d.y = 0.03 + Math.random() * 0.14;
            d.x = 0.05 + Math.random() * 0.9;
            d.streak = 0;
          }
        }

        const dx = d.x * width;
        const dy = d.y * height;

        if (wiperActive) {
          let hitByBlade = false;
          for (const px of pivotBases) {
            const rx = dx - px;
            const ry = pivotY - dy;
            const dist = Math.hypot(rx, ry);
            if (dist >= height * 0.07 && dist <= bladeLen * 1.03) {
              const dropAngle = Math.atan2(rx, ry);
              if (Math.abs(dropAngle - sweep) < 0.16) {
                hitByBlade = true;
                break;
              }
            }
          }
          if (hitByBlade) {
            d.clearedAt = timeMs;
            d.streak = 0;
            d.regrowDelay = 0.75 + Math.random() * 2.1;
            continue;
          }
        }

        visibleDrops.push({ x: dx, y: dy, r: d.r, streak: d.streak });
      }

      if (visibleDrops.length > 0) {
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.2)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (const vd of visibleDrops) {
          if (vd.streak > 1.5) {
            ctx.moveTo(vd.x, vd.y);
            ctx.lineTo(vd.x, Math.max(0, vd.y - vd.streak));
          }
        }
        ctx.stroke();

        ctx.fillStyle = 'rgba(226, 232, 240, 0.34)';
        ctx.beginPath();
        for (const vd of visibleDrops) {
          ctx.moveTo(vd.x + vd.r, vd.y);
          ctx.arc(vd.x, vd.y, vd.r, 0, Math.PI * 2);
        }
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
        ctx.beginPath();
        for (const vd of visibleDrops) {
          const sr = Math.max(0.6, vd.r * 0.34);
          const sx = vd.x - vd.r * 0.28;
          const sy = vd.y - vd.r * 0.28;
          ctx.moveTo(sx + sr, sy);
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    }

    // 2. Essuie-glaces doubles articulés Citadis 405
    if (wiperActive) {
      ctx.lineCap = 'round';
      for (const px of pivotBases) {
        const elbowX = px + Math.sin(sweep * 0.86) * (bladeLen * 0.42);
        const elbowY = pivotY - Math.cos(sweep * 0.86) * (bladeLen * 0.42);
        const tipX = px + Math.sin(sweep) * bladeLen;
        const tipY = pivotY - Math.cos(sweep) * bladeLen;

        // Sillage léger d'eau repoussée le long du balai
        if (rainIntensity > 0.2) {
          ctx.strokeStyle = `rgba(226, 232, 240, ${(rainIntensity * 0.14).toFixed(3)})`;
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.moveTo(elbowX, elbowY);
          ctx.lineTo(tipX, tipY);
          ctx.stroke();
        }

        // Bras métallique articulé
        ctx.strokeStyle = '#1E293B';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(px, pivotY);
        ctx.lineTo(elbowX, elbowY);
        ctx.stroke();

        // Lame caoutchouc principale
        ctx.strokeStyle = '#090D12';
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(elbowX, elbowY);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawCabFrame(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    powered: boolean,
    activeCab: 'A' | 'B',
    swayX = 0,
    swayY = 0,
    daylight = 1,
    damaged = false,
    rollRad = 0
  ) {
    // Voile de mise hors tension quand le tram est éteint
    if (!powered) {
      ctx.fillStyle = 'rgba(5, 10, 18, 0.38)';
      ctx.fillRect(0, 0, width, height);
    }

    ctx.save();
    ctx.translate(swayX, swayY);
    const frameRoll = Math.max(-0.025, Math.min(0.025, rollRad * 0.24));
    if (Math.abs(frameRoll) > 0.0002) {
      ctx.translate(width * 0.5, height * 0.65);
      ctx.rotate(frameRoll);
      ctx.translate(-width * 0.5, -height * 0.65);
    }

    if (damaged) {
      // Pare-brise étoilé & trace d'impact vus depuis la cabine conducteur
      const cx = width * 0.42;
      const cy = height * 0.56;
      ctx.save();
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.72)';
      ctx.lineWidth = 2.1;
      const webAngles = [-2.7, -2.15, -1.6, -0.95, -0.35, 0.2, 0.75, 1.35, 1.95, 2.55];
      for (const ang of webAngles) {
        const midR = Math.min(width, height) * 0.24;
        const farR = Math.max(width, height) * 0.72;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(ang + 0.08) * midR, cy + Math.sin(ang + 0.08) * midR);
        ctx.lineTo(cx + Math.cos(ang - 0.05) * farR, cy + Math.sin(ang - 0.05) * farR);
        ctx.stroke();
      }
      for (const rRing of [36, 84, 158, 255]) {
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.42)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(cx, cy, rRing, 0.15, Math.PI * 1.82);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(15, 23, 42, 0.48)';
      ctx.beginPath();
      ctx.arc(cx, cy, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Visière pare-soleil supérieure arrondie + sérigraphie douce vitrage Citadis / Dualis
    const roundedH = Math.round(height);
    if (!this.visorGradCache || this.visorGradCacheH !== roundedH) {
      const vg = ctx.createLinearGradient(0, -height * 0.28, 0, height * 0.12);
      vg.addColorStop(0, 'rgba(7, 11, 16, 0.96)');
      vg.addColorStop(0.68, 'rgba(11, 17, 23, 0.42)');
      vg.addColorStop(1, 'rgba(7, 11, 16, 0)');
      this.visorGradCache = vg;
      this.visorGradCacheH = roundedH;
    }
    ctx.fillStyle = this.visorGradCache;
    ctx.beginPath();
    ctx.moveTo(-width * 0.6, -height * 0.4);
    ctx.lineTo(width * 1.6, -height * 0.4);
    ctx.lineTo(width * 1.6, height * 0.11);
    ctx.quadraticCurveTo(width * 0.5, height * 0.045, -width * 0.6, height * 0.11);
    ctx.closePath();
    ctx.fill();

    // Arche de pavillon supérieure arrondie & joint souple pare-brise
    ctx.fillStyle = '#0B1117';
    ctx.beginPath();
    ctx.moveTo(-width * 0.6, -height * 0.4);
    ctx.lineTo(width * 1.6, -height * 0.4);
    ctx.lineTo(width * 1.6, height * 0.04);
    ctx.quadraticCurveTo(width * 0.5, -height * 0.004, -width * 0.6, height * 0.04);
    ctx.closePath();
    ctx.fill();

    // Léger reflet du pupitre sur le bas du pare-brise la nuit / au crépuscule
    if (daylight < 0.65 && powered) {
      ctx.fillStyle = `rgba(148, 163, 184, ${((0.65 - daylight) * 0.055).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.85);
      ctx.quadraticCurveTo(width * 0.5, height * 0.82, width, height * 0.85);
      ctx.lineTo(width, height * 1.05);
      ctx.lineTo(0, height * 1.05);
      ctx.closePath();
      ctx.fill();
    }

    // Montants de pare-brise arrondis et profilés gauche & droite (avec courbures haut/bas panoramiques)
    const pTopL = width * 0.044;
    const pBotL = width * 0.022;
    ctx.fillStyle = '#0B1117';
    ctx.beginPath();
    ctx.moveTo(-width * 0.6, -height * 0.4);
    ctx.lineTo(width * 0.14, -height * 0.4);
    ctx.quadraticCurveTo(width * 0.085, height * 0.022, pTopL, height * 0.095);
    ctx.bezierCurveTo(width * 0.026, height * 0.36, width * 0.022, height * 0.7, pBotL, height * 0.91);
    ctx.quadraticCurveTo(width * 0.042, height * 0.97, width * 0.12, height * 1.18);
    ctx.lineTo(-width * 0.6, height * 1.4);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(71, 85, 105, 0.42)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(width * 0.115, height * 0.014);
    ctx.quadraticCurveTo(width * 0.062, height * 0.024, pTopL, height * 0.095);
    ctx.bezierCurveTo(width * 0.026, height * 0.36, width * 0.022, height * 0.7, pBotL, height * 0.91);
    ctx.stroke();

    const pTopR = width * 0.956;
    const pBotR = width * 0.978;
    ctx.fillStyle = '#0B1117';
    ctx.beginPath();
    ctx.moveTo(width * 1.6, -height * 0.4);
    ctx.lineTo(width * 0.86, -height * 0.4);
    ctx.quadraticCurveTo(width * 0.915, height * 0.022, pTopR, height * 0.095);
    ctx.bezierCurveTo(width * 0.974, height * 0.36, width * 0.978, height * 0.7, pBotR, height * 0.91);
    ctx.quadraticCurveTo(width * 0.958, height * 0.97, width * 0.88, height * 1.18);
    ctx.lineTo(width * 1.6, height * 1.4);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(width * 0.885, height * 0.014);
    ctx.quadraticCurveTo(width * 0.938, height * 0.024, pTopR, height * 0.095);
    ctx.bezierCurveTo(width * 0.974, height * 0.36, width * 0.978, height * 0.7, pBotR, height * 0.91);
    ctx.stroke();

    // Casquette inférieure de pupitre adoucie et arrondie (n'obstrue pas la voie, rejoint le pupitre bas)
    if (!this.cowlGradCache || this.cowlGradCacheH !== roundedH) {
      const cg = ctx.createLinearGradient(0, height * 0.92, 0, height * 1.08);
      cg.addColorStop(0, '#16202E');
      cg.addColorStop(0.45, '#0E1621');
      cg.addColorStop(1, '#080D14');
      this.cowlGradCache = cg;
      this.cowlGradCacheH = roundedH;
    }
    ctx.fillStyle = this.cowlGradCache;
    ctx.beginPath();
    ctx.moveTo(-width * 0.15, height * 1.12);
    ctx.lineTo(-width * 0.15, height * 0.95);
    ctx.quadraticCurveTo(width * 0.5, height * 0.918, width * 1.15, height * 0.95);
    ctx.lineTo(width * 1.15, height * 1.12);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(100, 116, 139, 0.36)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(width * 0.025, height * 0.946);
    ctx.quadraticCurveTo(width * 0.5, height * 0.918, width * 0.975, height * 0.946);
    ctx.stroke();

    // Rétroviseurs extérieurs profilés arrondis gauche & droite
    const mirrorW = Math.max(18, width * 0.028);
    const mirrorH = Math.max(36, height * 0.088);
    const mirrorY = height * 0.135;
    // Bras + coque gauche discrète
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(width * 0.028, mirrorY + mirrorH * 0.45);
    ctx.quadraticCurveTo(width * 0.015, mirrorY + mirrorH * 0.42, width * 0.006, mirrorY + mirrorH * 0.48);
    ctx.stroke();
    ctx.fillStyle = '#182230';
    ctx.beginPath();
    ctx.roundRect(width * 0.006, mirrorY, mirrorW * 0.82, mirrorH, 8);
    ctx.fill();
    // Bras + coque droite principale
    ctx.beginPath();
    ctx.moveTo(width * 0.968, mirrorY + mirrorH * 0.45);
    ctx.quadraticCurveTo(width * 0.978, mirrorY + mirrorH * 0.4, width * 0.988, mirrorY + mirrorH * 0.48);
    ctx.stroke();
    ctx.fillStyle = '#182230';
    ctx.beginPath();
    ctx.roundRect(width * 0.955, mirrorY, mirrorW, mirrorH, 9);
    ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.roundRect(width * 0.958, mirrorY + 4, mirrorW * 0.74, mirrorH - 8, 6);
    ctx.fill();

    // Discret badge cabine active en haut à gauche du pare-brise (stylisé Citadis Dualis sur T14)
    const isT14 = this.lastEngine?.lineId === 'T14';
    ctx.fillStyle = damaged
      ? 'rgba(127, 29, 29, 0.86)'
      : powered
        ? isT14
          ? 'rgba(10, 26, 46, 0.88)'
          : 'rgba(15, 23, 42, 0.65)'
        : 'rgba(127, 29, 29, 0.78)';
    ctx.beginPath();
    ctx.roundRect(width * 0.056, 12, isT14 ? 148 : 96, 22, 8);
    ctx.fill();
    if (isT14) {
      ctx.strokeStyle = damaged ? '#F87171' : '#00A88F';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.fillStyle = damaged ? '#FECACA' : powered ? (isT14 ? '#2DD4BF' : '#93C5FD') : '#FCA5A5';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lineTag = isT14 ? 'T14 DUALIS' : 'T9';
    ctx.fillText(
      damaged
        ? `${lineTag} · CAB ${activeCab} · CHOC`
        : powered
          ? `${lineTag} · CABINE ${activeCab}`
          : `${lineTag} · CAB ${activeCab} · OFF`,
      width * 0.056 + (isT14 ? 74 : 48),
      23
    );

    ctx.restore();
  }

  private getVisiblePlatformPassengerCount(
    st: RouteStation | undefined,
    isActivePlayerPlatform: boolean,
    platformRole: 'NORMAL' | 'ARRIVAL_ONLY' | 'TERMINUS_DEPARTURE',
    suppressWaiting: boolean
  ): number {
    if (!st || suppressWaiting || platformRole === 'ARRIVAL_ONLY') {
      return 0;
    }
    const rawPassengers = Math.max(0, st.platformPassengers ?? 0);
    const basePassengers =
      rawPassengers === 0
        ? 0
        : Math.min(
            36,
            Math.max(
              1,
              Math.round(rawPassengers <= 12 ? rawPassengers : 12 + (rawPassengers - 12) * 0.28)
            )
          );
    if (platformRole === 'TERMINUS_DEPARTURE') {
      return basePassengers;
    }
    if (isActivePlayerPlatform) {
      return basePassengers;
    }
    return basePassengers === 0 ? 0 : Math.max(1, Math.round(basePassengers * 0.55));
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

function drawT9SielBoard(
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
