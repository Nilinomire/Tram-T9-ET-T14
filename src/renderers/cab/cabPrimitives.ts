/**
 * Rôle : Fournit les primitives de projection 3D/2D (boîtes, quads découpés, quads texturés sans déformation lointaine) et la texture animée des écrans PIS voyageurs T9.
 * Lit : renderer (CabViewRenderer), cam (Camera3D), displaySettings (FOV), t9LineData, t14Renderer, types.
 * Modifie : Uniquement le contexte CanvasRenderingContext2D et les textures hors-écran en cache sur renderer.
 * Ne doit pas : Modifier l'état de la simulation ni appeler directement React ou l'audio.
 */
import { computeFocalPxFromFov, getSavedFovDeg } from '../../sim/displaySettings';
import { drawT9SielBoard, type CabViewRenderer } from '../CabViewRenderer';
import { Camera3D, CameraOverride, CLOUD_PUFFS, NEAR_Z, ProjectedPoint, RainDrop } from './cabTypes';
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
} from '../../sim/t9LineData';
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
} from '../t14Renderer';
import { TramSimulationEngine } from '../../sim/tramEngine';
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
} from '../../sim/types';

export function getSurfacePatternsImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D) {
    let cached = renderer.patternCache.get(ctx);
    if (cached) return cached;

    if (!renderer.asphaltTile && typeof document !== 'undefined') {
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
      renderer.asphaltTile = a;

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
      renderer.turfTile = t;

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
      renderer.stoneTile = s;
    }

    cached = {
      asphalt: renderer.asphaltTile ? ctx.createPattern(renderer.asphaltTile, 'repeat') : null,
      turf: renderer.turfTile ? ctx.createPattern(renderer.turfTile, 'repeat') : null,
      stone: renderer.stoneTile ? ctx.createPattern(renderer.stoneTile, 'repeat') : null,
    };
    renderer.patternCache.set(ctx, cached);
    return cached;
  }

export function isSignalFrontFacingImpl(renderer: CabViewRenderer, cam: Camera3D, sPos: number, faceDir: 1 | -1) : boolean {
    // faceDir = -1: le feu regarde vers les -s (visible de face par les rames circulant vers +s)
    // faceDir = +1: le feu regarde vers les +s (visible de face par les rames circulant vers -s)
    return faceDir === -1 ? cam.camS <= sPos + 0.35 : cam.camS >= sPos - 0.35;
  }

export function isSielBoardInViewportImpl(renderer: CabViewRenderer, cam: Camera3D, width: number, height: number, sielX: number, sielS: number, maxDist = 135) : boolean {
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

export function computeAiDoorOpeningImpl(renderer: CabViewRenderer, doorState: DoorState, dwellTimer: number) : number {
    if (doorState === 'OPEN') return 1;
    if (doorState === 'CLOSED') return 0;
    if (doorState === 'OPENING') {
      return Math.max(0.15, Math.min(1, 1 - (dwellTimer - 4.6) / 1.2));
    }
    // CLOSING (6s : 3s de signal sonore portes ouvertes, puis 3s de fermeture physique complète)
    if (dwellTimer > 3.0) return 1;
    return Math.max(0, Math.min(1, dwellTimer / 3.0));
  }

export function subtractOpenDoorSpansImpl(renderer: CabViewRenderer, s0: number, s1: number, openSpans: [number, number][]) : [number, number][] {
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

export function getStationBannerTextureImpl(renderer: CabViewRenderer, stationName: string, destLabel: string) : HTMLCanvasElement {
    if (renderer.lastEngine?.lineId === 'T14') {
      return getT14StationSignTexture(stationName, destLabel);
    }
    const key = `${stationName}||${destLabel}`;
    const cached = renderer.stationBannerCache.get(key);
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

    if (renderer.stationBannerCache.size > 64) {
      renderer.stationBannerCache.clear();
    }
    renderer.stationBannerCache.set(key, canvas);
    return canvas;
  }

export function getWorldSignTextureImpl(renderer: CabViewRenderer, key: string, w: number, h: number, drawFn: (c: CanvasRenderingContext2D, cw: number, ch: number) => void) : HTMLCanvasElement {
    const cached = renderer.stationBannerCache.get(key);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext('2d');
    if (c) drawFn(c, w, h);
    if (renderer.stationBannerCache.size > 160) {
      renderer.stationBannerCache.clear();
    }
    renderer.stationBannerCache.set(key, canvas);
    return canvas;
  }

export function getSielBoardTextureImpl(renderer: CabViewRenderer, stationName: string, fallbackDest: string, arrivals: StationArrivalEntry[], clockLabel: string, lineDisruptionMessage: string | null, timeMs: number, interruptedZone = false, endOfService = false, endOfServiceMessage: string | null = null) : HTMLCanvasElement {
    const blinkOn = Math.floor(timeMs / 480) % 2 === 0 ? 1 : 0;
    const marqueeBucket = lineDisruptionMessage || endOfService || endOfServiceMessage ? Math.floor(timeMs / 45) : 0;
    const arrKey = arrivals
      .map(
        (a) =>
          `${a.destinationLabel}:${a.etaMinutes}:${a.delayed ? 1 : 0}:${a.departingImminent ? 1 : 0}:${a.atPlatform ? 1 : 0}:${a.approaching ? 1 : 0}:${a.isLastTram ? 1 : 0}`
      )
      .join('|');
    const key = `${renderer.lastEngine?.lineId ?? 'T9'}||${stationName}||${fallbackDest}||${clockLabel}||${lineDisruptionMessage ?? ''}||${blinkOn}||${marqueeBucket}||${interruptedZone ? 1 : 0}||${endOfService ? 1 : 0}||${endOfServiceMessage ?? ''}||${arrKey}`;
    const cached = renderer.sielTexCache.get(key);
    if (cached) return cached;

    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 160;
    const c = canvas.getContext('2d');
    if (c) {
      if (renderer.lastEngine?.lineId === 'T14') {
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
    if (renderer.sielTexCache.size > 48) {
      renderer.sielTexCache.clear();
    }
    renderer.sielTexCache.set(key, canvas);
    return canvas;
  }

export interface SaloonPisInfo {
  upcomingStops: string[];
  isStoppingOrAtStop: boolean;
  stopDisplayName: string;
  distToNextM?: number;
  progressFrac?: number; // 0..1 between previous and next stop
  nextConnections?: string[];
  doorSide?: 'LEFT' | 'RIGHT' | null;
  paxRatio?: number; // 0..1
  speedKmh?: number;
  serviceModeLabel?: string | null;
  timeMs?: number;
  upcomingStopsConnections?: string[][];
  departureCountdownLabel?: string | null;
  travelDir?: 1 | -1;
}

function getConnectionBadgeColor(code: string): { bg: string; fg: string } {
  const c = code.toUpperCase();
  if (c === 'M5') return { bg: '#F28E42', fg: '#0F172A' };
  if (c === 'M6') return { bg: '#6EC49D', fg: '#0F172A' };
  if (c === 'M7') return { bg: '#F59CB7', fg: '#0F172A' };
  if (c === 'M14') return { bg: '#662483', fg: '#FFFFFF' };
  if (c === 'M15') return { bg: '#A6192E', fg: '#FFFFFF' };
  if (c.includes('RER C') || c === 'C') return { bg: '#FFCD00', fg: '#0F172A' };
  if (c === 'P' || c.includes('LIGNE P')) return { bg: '#F0B323', fg: '#0F172A' };
  if (c.startsWith('T3')) return { bg: '#E6671E', fg: '#FFFFFF' };
  if (c.startsWith('T7')) return { bg: '#8D5E2A', fg: '#FFFFFF' };
  if (c.startsWith('T9')) return { bg: '#006EB6', fg: '#FFFFFF' };
  if (c.startsWith('T14')) return { bg: '#00A88F', fg: '#FFFFFF' };
  if (c.includes('TVM')) return { bg: '#00818A', fg: '#FFFFFF' };
  if (c.includes('ORLY')) return { bg: '#0055A4', fg: '#FFFFFF' };
  return { bg: '#334155', fg: '#E2E8F0' };
}

function formatPisConnectionShort(conn: string): string {
  const up = conn.toUpperCase();
  if (up.includes('MÉTRO 5') || up.includes('METRO 5') || up === 'M5') return 'M5';
  if (up.includes('MÉTRO 6') || up.includes('METRO 6') || up === 'M6') return 'M6';
  if (up.includes('MÉTRO 7') || up.includes('METRO 7') || up === 'M7') return 'M7';
  if (up.includes('MÉTRO 14') || up.includes('METRO 14') || up === 'M14') return 'M14';
  if (up.includes('MÉTRO 15') || up.includes('METRO 15') || up === 'M15') return 'M15';
  if (up.includes('RER C')) return 'RER C';
  if (up.includes('LIGNE P') || up === 'P') return 'P';
  if (up.includes('T3A')) return 'T3a';
  if (up.includes('T7')) return 'T7';
  if (up.includes('TVM')) return 'TVM';
  if (up.includes('ORLYVAL')) return 'ORLYVAL';
  return conn.length > 7 ? conn.slice(0, 7) : conn;
}

export function renderSaloonPisTextureImpl(
  renderer: CabViewRenderer,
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
  if (!renderer.saloonPisTexCanvas || renderer.saloonPisTexCanvas.width !== 640) {
    renderer.saloonPisTexCanvas = document.createElement('canvas');
    renderer.saloonPisTexCanvas.width = 640;
    renderer.saloonPisTexCanvas.height = 184;
  }
  const canvas = renderer.saloonPisTexCanvas;
  const c = canvas.getContext('2d');
  if (!c) return canvas;

  const iw = canvas.width;
  const ih = canvas.height;
  const tSec = (extras?.timeMs ?? performance.now()) * 0.001;
  const pulse = 0.5 + 0.5 * Math.sin(tSec * 4.2);
  const lineId = renderer.lastEngine?.lineId ?? 'T9';
  const primaryHex = lineId === 'T14' ? '#00A88F' : '#006EB6';
  const accentHex = lineId === 'T14' ? '#2DD4BF' : '#38BDF8';
  const glowHex = lineId === 'T14' ? '#14B8A6' : '#0EA5E9';

  // Rich IDFM deep navy gradient backdrop
  const bg = c.createLinearGradient(0, 0, iw, ih);
  bg.addColorStop(0, '#071B34');
  bg.addColorStop(0.52, '#0A2647');
  bg.addColorStop(1, '#081E38');
  c.fillStyle = bg;
  c.fillRect(0, 0, iw, ih);

  // Subtle diagonal light sheen sweeping slowly across the screen
  const sheenX = ((tSec * 90) % (iw + 220)) - 110;
  const sheenGrad = c.createLinearGradient(sheenX - 60, 0, sheenX + 60, ih);
  sheenGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
  sheenGrad.addColorStop(0.5, 'rgba(186, 230, 253, 0.065)');
  sheenGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
  c.fillStyle = sheenGrad;
  c.fillRect(0, 0, iw, ih);

  const drawHeader = (modeLabel: string, rightText: string) => {
    const hdrH = 42;
    const hGrad = c.createLinearGradient(0, 0, iw, 0);
    hGrad.addColorStop(0, primaryHex);
    hGrad.addColorStop(0.58, '#0284C7');
    hGrad.addColorStop(1, '#0B355C');
    c.fillStyle = hGrad;
    c.fillRect(0, 0, iw, hdrH);

    // Subtle bright bottom edge
    c.fillStyle = accentHex;
    c.fillRect(0, hdrH - 2, iw, 2);

    // White rounded IDFM line badge
    c.fillStyle = '#FFFFFF';
    c.beginPath();
    c.roundRect(12, 7, 54, 28, 6);
    c.fill();
    c.fillStyle = primaryHex;
    c.font = '900 20px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(lineId, 39, 22);

    // Direction / Mode title
    c.fillStyle = '#E0F2FE';
    c.font = '700 13px "Outfit", sans-serif';
    c.textAlign = 'left';
    c.fillText(modeLabel, 78, 15);
    c.fillStyle = '#FFFFFF';
    c.font = '800 18px "Outfit", sans-serif';
    c.fillText(rightText, 78, 30, iw - 230);

    // Clock on right with subtle divider
    c.fillStyle = 'rgba(255,255,255,0.22)';
    c.fillRect(iw - 112, 9, 1, 24);
    c.fillStyle = '#FEF08A';
    c.font = '800 21px "JetBrains Mono", monospace';
    c.textAlign = 'right';
    c.fillText(clockStr, iw - 14, 22);
  };

  // Dedicated fixed out-of-service screen (Sans voyageurs / Hors service / Dépôt)
  if (extras?.serviceModeLabel) {
    drawHeader('INFORMATION SERVICE', 'RAME NON ACCESSIBLE');
    const stripeW = 28;
    c.save();
    c.globalAlpha = 0.14;
    c.fillStyle = '#F59E0B';
    const animOff = (tSec * 24) % (stripeW * 2);
    for (let sx = -stripeW * 2; sx < iw + stripeW * 2; sx += stripeW * 2) {
      c.beginPath();
      c.moveTo(sx + animOff, ih);
      c.lineTo(sx + animOff + 22, 42);
      c.lineTo(sx + animOff + 40, 42);
      c.lineTo(sx + animOff + 18, ih);
      c.closePath();
      c.fill();
    }
    c.restore();

    c.fillStyle = '#F59E0B';
    c.beginPath();
    c.roundRect(iw * 0.5 - 190, 62, 380, 74, 14);
    c.fill();

    c.fillStyle = '#0F172A';
    c.font = '900 32px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(extras.serviceModeLabel.toUpperCase(), iw * 0.5, 99, 350);

    c.fillStyle = '#FDE68A';
    c.font = '700 16px "Outfit", sans-serif';
    c.fillText('Merci de ne pas monter à bord', iw * 0.5, 158);
    return canvas;
  }

  const drawConnectionPills = (conns: string[] | undefined, xLeft: number, yCenter: number) => {
    if (!conns || conns.length === 0) return;
    let cx = xLeft;
    const shown = conns.slice(0, 5);
    for (const raw of shown) {
      const short = formatPisConnectionShort(raw);
      const colors = getConnectionBadgeColor(short);
      c.font = '800 12px "Outfit", sans-serif';
      const pillW = Math.max(28, c.measureText(short).width + 14);
      if (cx + pillW > iw - 14) break;
      c.fillStyle = colors.bg;
      c.beginPath();
      c.roundRect(cx, yCenter - 11, pillW, 22, 5);
      c.fill();
      c.fillStyle = colors.fg;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(short, cx + pillW * 0.5, yCenter);
      cx += pillW + 6;
    }
  };

  const drawOccupancyBar = (ratio: number | undefined, xRight: number, yCenter: number) => {
    if (ratio === undefined) return;
    const pct = Math.max(0, Math.min(1, ratio));
    const active = pct > 0.8 ? 3 : pct > 0.45 ? 2 : 1;
    const color = active === 3 ? '#F43F5E' : active === 2 ? '#FBBF24' : '#34D399';
    c.fillStyle = '#94A3B8';
    c.font = '700 11px "Outfit", sans-serif';
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    c.fillText('AFFLUENCE', xRight - 46, yCenter);
    for (let i = 0; i < 3; i++) {
      c.fillStyle = i < active ? color : 'rgba(148,163,184,0.28)';
      c.beginPath();
      c.roundRect(xRight - 36 + i * 12, yCenter - 7, 9, 14, 3);
      c.fill();
    }
  };

  const drawEnRouteSlide = (idx: number, offsetX: number, alpha: number) => {
    if (alpha <= 0.02) return;
    c.save();
    c.globalAlpha = alpha;
    c.translate(offsetX, 0);

    if (idx === 0) {
      // Slide 0: Crisp Direction + Next Stop hero card + Correspondences
      drawHeader('DIRECTION', destName.toUpperCase());

      // Accent left capsule card for next stop
      c.fillStyle = 'rgba(14, 165, 233, 0.16)';
      c.beginPath();
      c.roundRect(14, 52, iw - 28, 86, 12);
      c.fill();
      c.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      c.lineWidth = 1.5;
      c.stroke();

      c.fillStyle = '#7DD3FC';
      c.font = '700 14px "Outfit", sans-serif';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText('PROCHAIN ARRÊT', 30, 74);

      if (extras?.distToNextM !== undefined) {
        const dM = Math.max(0, Math.round(extras.distToNextM));
        const dTxt = dM >= 1000 ? `${(dM / 1000).toFixed(1)} km` : `${dM} m`;
        c.fillStyle = '#FEF08A';
        c.font = '800 16px "JetBrains Mono", monospace';
        c.textAlign = 'right';
        c.fillText(dTxt, iw - 30, 74);
      }

      c.fillStyle = '#FFFFFF';
      c.font = '900 34px "Outfit", sans-serif';
      c.textAlign = 'left';
      c.fillText(nextStationName, 30, 110, iw - 64);

      // Footer bar: correspondences + occupancy indicator
      drawConnectionPills(extras?.nextConnections, 16, 160);
      drawOccupancyBar(extras?.paxRatio, iw - 16, 160);
    } else if (idx === 1) {
      // Slide 1: Animated Dynamic Line Thermometer with pulsing tram beacon
      drawHeader('PARCOURS', `→ ${destName}`);

      const count = Math.max(2, Math.min(4, upcomingStops.length));
      const lineY = 104;
      const leftX = 68;
      const rightX = iw - 68;
      const span = rightX - leftX;

      // Dim future track line
      c.fillStyle = 'rgba(56, 189, 248, 0.25)';
      c.beginPath();
      c.roundRect(leftX, lineY - 5, span, 10, 5);
      c.fill();

      // Animated bright progress fill approaching the first stop
      const prog = Math.max(0.08, Math.min(0.96, extras?.progressFrac ?? 0.55));
      const activeEnd = leftX + span * (0.04 + 0.14 * prog);
      const pGrad = c.createLinearGradient(leftX - 28, lineY, activeEnd, lineY);
      pGrad.addColorStop(0, glowHex);
      pGrad.addColorStop(1, '#FEF08A');
      c.fillStyle = pGrad;
      c.beginPath();
      c.roundRect(leftX - 28, lineY - 5, activeEnd - (leftX - 28), 10, 5);
      c.fill();

      // Moving tram dot chevron along approach
      const chevronX = activeEnd;
      c.fillStyle = '#FEF08A';
      c.beginPath();
      c.arc(chevronX, lineY, 7 + pulse * 2.5, 0, Math.PI * 2);
      c.fill();

      // Arrowhead at right
      c.fillStyle = accentHex;
      c.beginPath();
      c.moveTo(rightX + 26, lineY);
      c.lineTo(rightX + 8, lineY - 11);
      c.lineTo(rightX + 8, lineY + 11);
      c.closePath();
      c.fill();

      for (let k = 0; k < count; k++) {
        const t = count === 1 ? 0 : k / (count - 1);
        const nx = leftX + t * span;
        const isFirst = k === 0;

        if (isFirst) {
          c.strokeStyle = `rgba(254, 240, 138, ${0.35 + pulse * 0.5})`;
          c.lineWidth = 3;
          c.beginPath();
          c.arc(nx, lineY, 13 + pulse * 5, 0, Math.PI * 2);
          c.stroke();
        }
        c.fillStyle = isFirst ? '#FEF08A' : '#FFFFFF';
        c.beginPath();
        c.arc(nx, lineY, isFirst ? 10 : 7, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = primaryHex;
        c.lineWidth = 2.5;
        c.stroke();

        const rawName = upcomingStops[k] ?? '';
        const shortName = rawName.length > 17 ? `${rawName.slice(0, 16)}.` : rawName;
        c.fillStyle = isFirst ? '#FEF08A' : '#E2E8F0';
        c.font = `${isFirst ? '800' : '700'} ${isFirst ? 17 : 14}px "Outfit", sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(shortName, nx, isFirst ? 68 : 138, span / (count - 0.6));

        const stopConns = extras?.upcomingStopsConnections?.[k];
        if (stopConns && stopConns.length > 0 && k > 0) {
          const short = formatPisConnectionShort(stopConns[0]);
          const cc = getConnectionBadgeColor(short);
          c.fillStyle = cc.bg;
          c.beginPath();
          c.roundRect(nx - 17, 154, 34, 17, 4);
          c.fill();
          c.fillStyle = cc.fg;
          c.font = '800 10px "Outfit", sans-serif';
          c.fillText(short, nx, 163);
        }
      }
      // Subtle animated dots indicating live progress
      drawOccupancyBar(extras?.paxRatio, iw - 16, 164);
    } else {
      // Slide 2: Vibrant Destination Banner + Bottom Strip
      drawHeader(`LIGNE ${lineId}`, `ÎLE-DE-FRANCE MOBILITÉS`);
      c.fillStyle = '#FFFFFF';
      c.font = '900 38px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(destName.toUpperCase(), iw * 0.5, 88, iw - 40);

      const strip = c.createLinearGradient(0, 128, iw, 128);
      strip.addColorStop(0, primaryHex);
      strip.addColorStop(0.5, '#0284C7');
      strip.addColorStop(1, primaryHex);
      c.fillStyle = strip;
      c.fillRect(0, 130, iw, 54);

      c.fillStyle = '#E0F2FE';
      c.font = '700 15px "Outfit", sans-serif';
      c.textAlign = 'left';
      c.fillText('PROCHAIN ARRÊT', 20, 148);
      c.fillStyle = '#FEF08A';
      c.font = '900 22px "Outfit", sans-serif';
      c.fillText(nextStationName, 20, 168, iw - 160);

      if (extras?.speedKmh !== undefined) {
        c.fillStyle = '#FFFFFF';
        c.font = '800 20px "JetBrains Mono", monospace';
        c.textAlign = 'right';
        c.fillText(`${Math.round(Math.abs(extras.speedKmh))} km/h`, iw - 20, 158);
      }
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
      drawEnRouteSlide(slideIdx, -transT * iw * 0.36, 1 - transT);
      drawEnRouteSlide(nextSlideIdx, (1 - transT) * iw * 0.36, transT);
    }
    c.restore();
  }

  // Arriving / At-Stop Card with animated door opening side chevrons!
  if (stopEase > 0.02) {
    c.save();
    c.globalAlpha = stopEase;
    c.translate(0, (1 - stopEase) * ih * 0.24);
    const stopBg = c.createLinearGradient(0, 0, iw, ih);
    stopBg.addColorStop(0, '#043A5E');
    stopBg.addColorStop(0.5, '#075985');
    stopBg.addColorStop(1, '#043A5E');
    c.fillStyle = stopBg;
    c.fillRect(0, 0, iw, ih);

    drawHeader('ARRÊT EN COURS', `Dir. ${destName}`);

    // Pulsing emerald/cyan side door opening chevrons inside padded side zone
    const chevAlpha = 0.6 + 0.4 * pulse;
    const chevShift = Math.sin(tSec * 6.5) * 3.2;
    if (extras?.doorSide === 'LEFT' || extras?.doorSide === 'RIGHT') {
      const isLeft = extras.doorSide === 'LEFT';
      const boxX = isLeft ? 16 : iw - 74;
      const dir = isLeft ? -1 : 1;
      c.save();
      c.fillStyle = 'rgba(16, 185, 129, 0.22)';
      c.strokeStyle = 'rgba(52, 211, 153, 0.65)';
      c.lineWidth = 2;
      c.beginPath();
      c.roundRect(boxX, 72, 58, 66, 12);
      c.fill();
      c.stroke();

      const centerX = boxX + 29 + dir * chevShift;
      c.globalAlpha *= chevAlpha;
      c.strokeStyle = '#34D399';
      c.lineWidth = 5;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      for (let i = 0; i < 2; i++) {
        const ox = centerX + dir * (i * 13 - 6);
        c.beginPath();
        c.moveTo(ox - dir * 7, 86);
        c.lineTo(ox + dir * 4, 105);
        c.lineTo(ox - dir * 7, 124);
        c.stroke();
      }
      c.restore();

      c.fillStyle = '#6EE7B7';
      c.font = '800 13px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(isLeft ? 'OUVERTURE À GAUCHE' : 'OUVERTURE À DROITE', iw * 0.5, 160);
    } else {
      c.fillStyle = '#7DD3FC';
      c.font = '700 14px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('PRÉPAREZ-VOUS À DESCENDRE', iw * 0.5, 160);
    }

    const depLabel = extras?.departureCountdownLabel ?? null;
    if (depLabel) {
      const isImminent = depLabel.toLowerCase().includes('imminent');
      const badgeBg = isImminent ? 'rgba(245, 158, 11, 0.96)' : 'rgba(14, 165, 233, 0.95)';
      const badgeFg = isImminent ? '#0F172A' : '#FFFFFF';
      const badgeBorder = isImminent ? '#FEF08A' : '#BAE6FD';
      c.save();
      c.font = '800 15px "Outfit", sans-serif';
      const badgeW = Math.min(iw - 190, Math.max(195, c.measureText(depLabel.toUpperCase()).width + 32));
      const badgeX = iw * 0.5 - badgeW * 0.5;
      c.fillStyle = badgeBg;
      c.strokeStyle = badgeBorder;
      c.lineWidth = 1.8;
      c.beginPath();
      c.roundRect(badgeX, 50, badgeW, 24, 12);
      c.fill();
      c.stroke();
      c.fillStyle = badgeFg;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(depLabel.toUpperCase(), iw * 0.5, 62.5);
      c.restore();
    } else {
      c.fillStyle = '#FEF08A';
      c.font = '800 16px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('ARRÊT', iw * 0.5, 68);
    }

    c.fillStyle = '#FFFFFF';
    c.font = '900 38px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(stopDisplayName, iw * 0.5, 110, iw - 190);

    c.restore();
  }

  // Crisp metallic outer border
  c.strokeStyle = accentHex;
  c.globalAlpha = 0.5;
  c.lineWidth = 2;
  c.strokeRect(1, 1, iw - 2, ih - 2);
  c.globalAlpha = 1;

  return canvas;
}

export function drawTexturedQuadVerticalImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, tex: HTMLCanvasElement, worldX: number, sStart: number, sEnd: number, yBot: number, yTop: number, slices = 8) {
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

export function drawTexturedQuadCrossImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, tex: HTMLCanvasElement, worldS: number, xA: number, xB: number, yBot: number, yTop: number, slices = 4) {
    const rawMin = cam.projectRaw(Math.min(xA, xB), yBot, worldS);
    const rawMax = cam.projectRaw(Math.max(xA, xB), yBot, worldS);
    // Avoid sub-pixel shimmering / inversion when the quad is far or degenerate
    if (rawMin.rz < -2 && rawMax.rz < -2) return;
    const midDepth = Math.max(NEAR_Z, (rawMin.rz + rawMax.rz) * 0.5);
    const spanPx = (Math.abs(xB - xA) * cam.focal) / midDepth;
    if (spanPx < 2.2) return;
    const effectiveSlices = spanPx < 28 ? 1 : Math.max(1, Math.min(8, slices));

    // Déterminer quel bord est à gauche à l'écran pour que le texte reste toujours lisible de gauche à droite
    const leftX = rawMin.rx <= rawMax.rx ? Math.min(xA, xB) : Math.max(xA, xB);
    const rightX = leftX === Math.min(xA, xB) ? Math.max(xA, xB) : Math.min(xA, xB);
    const texW = tex.width;
    const texH = tex.height;

    for (let i = 0; i < effectiveSlices; i++) {
      const u0 = i / effectiveSlices;
      const u1 = (i + 1) / effectiveSlices;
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
      if (Math.hypot(topB.x - topA.x, topB.y - topA.y) < 0.8) continue;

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

export function hasRoadIntersectionNearImpl(renderer: CabViewRenderer, intersections: IntersectionState[], sVal: number, halfSpan: number) : boolean {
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

export function isInsideStationPlatformImpl(renderer: CabViewRenderer, stations: RouteStation[], sVal: number, marginBefore = 12, marginAfter = 16) : boolean {
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      if (sVal >= st.s - 50 - marginBefore && sVal <= st.s + marginAfter) {
        return true;
      }
    }
    return false;
  }

export function isTooCloseToSignalImpl(renderer: CabViewRenderer, intersections: IntersectionState[], sVal: number, minGapM = 18) : boolean {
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

export function findSafeSignSImpl(renderer: CabViewRenderer, preferredS: number, dir: -1 | 1, stations: RouteStation[], intersections: IntersectionState[], placedList: number[], minS: number, maxS: number) : number | null {
    const offsets = [0, 14, -14, 28, -28, 42, -42, 58, -58, 76, -76, 94, -94, 114, -114];
    for (let i = 0; i < offsets.length; i++) {
      const candidate = preferredS + offsets[i] * dir;
      if (candidate < minS || candidate > maxS) continue;
      if (renderer.isInsideStationPlatform(stations, candidate, 12, 16)) continue;
      if (renderer.isTooCloseToSignal(intersections, candidate, 18)) continue;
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

export function buildBidirectionalCurveLookupImpl(renderer: CabViewRenderer, segments: TrackSegment[], originS: number, maxDist: number, stepM = 5) : (dz: number) => number {
    const count = Math.ceil(maxDist / stepM) + 2;
    if (renderer.curveFwdBuf.length < count) {
      renderer.curveFwdBuf = new Float64Array(count + 32);
      renderer.curveBwdBuf = new Float64Array(count + 32);
    }
    const fwd = renderer.curveFwdBuf;
    const bwd = renderer.curveBwdBuf;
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

export function buildBidirectionalGradeLookupImpl(renderer: CabViewRenderer, segments: TrackSegment[], originS: number, maxDist: number, stepM = 5) : (dz: number) => number {
    const count = Math.ceil(maxDist / stepM) + 2;
    if (renderer.gradeFwdBuf.length < count) {
      renderer.gradeFwdBuf = new Float64Array(count + 32);
      renderer.gradeBwdBuf = new Float64Array(count + 32);
    }
    const fwd = renderer.gradeFwdBuf;
    const bwd = renderer.gradeBwdBuf;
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

export function createCameraImpl(renderer: CabViewRenderer, width: number, height: number, engine: TramSimulationEngine, maxDrawDist: number, camOverride?: CameraOverride) : Camera3D {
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
    const activeFovDeg = renderer.fovDeg ?? getSavedFovDeg();
    const focal = camOverride?.focalPx ?? computeFocalPxFromFov(width, activeFovDeg);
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
    const curveLookup = renderer.buildBidirectionalCurveLookup(segments, camS, maxDrawDist + 90, 5);
    const gradeLookup = renderer.buildBidirectionalGradeLookup(segments, camS, maxDrawDist + 90, 5);
    renderer.projRingIdx = 0;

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
      const pt = renderer.projRing[renderer.projRingIdx];
      renderer.projRingIdx = (renderer.projRingIdx + 1) & 255;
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

export function appendClippedLineToPathImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, a: ProjectedPoint, b: ProjectedPoint) {
    if (a.rz < NEAR_Z && b.rz < NEAR_Z) return;
    let p1 = a;
    let p2 = b;
    if (p1.rz < NEAR_Z) {
      const t = (NEAR_Z - p1.rz) / (p2.rz - p1.rz);
      const rx = p1.rx + (p2.rx - p1.rx) * t;
      const ry = p1.ry + (p2.ry - p1.ry) * t;
      const wy = p1.wy + (p2.wy - p1.wy) * t;
      const scale = cam.focal / NEAR_Z;
      const cp = renderer.clipScratchPts[0];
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
      const cp = renderer.clipScratchPts[1];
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

export function drawClippedLineImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, a: ProjectedPoint, b: ProjectedPoint, strokeStyle: string, lineWidth: number) {
    if (a.rz < NEAR_Z && b.rz < NEAR_Z) return;
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    renderer.appendClippedLineToPath(ctx, cam, a, b);
    ctx.stroke();
  }

export function appendClippedQuadToPathImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, pts: ProjectedPoint[]) : boolean {
    const poly = renderer.clipPolyBuf;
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
        const cp = renderer.clipScratchPts[scratchIdx++];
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

export function drawClippedQuadImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, pts: ProjectedPoint[], fillStyle: string | CanvasPattern, strokeStyle?: string, strokeWidth = 1) {
    ctx.beginPath();
    if (!renderer.appendClippedQuadToPath(ctx, cam, pts)) return;

    ctx.fillStyle = fillStyle;
    ctx.fill();

    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();
    }
  }

export function drawClippedQuad4Impl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, p0: ProjectedPoint, p1: ProjectedPoint, p2: ProjectedPoint, p3: ProjectedPoint, fillStyle: string | CanvasPattern, strokeStyle?: string, strokeWidth = 1) {
    renderer.quad4Buf[0] = p0;
    renderer.quad4Buf[1] = p1;
    renderer.quad4Buf[2] = p2;
    renderer.quad4Buf[3] = p3;
    renderer.drawClippedQuad(ctx, cam, renderer.quad4Buf, fillStyle, strokeStyle, strokeWidth);
  }

export function drawWorldBoxImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, xMin: number, xMax: number, yBot: number, yTop: number, sMin: number, sMax: number, colFrontBack: string, colSide: string, colTopBot: string, strokeCol?: string, strokeWidth = 0.8) {
    const loX = Math.min(xMin, xMax);
    const hiX = Math.max(xMin, xMax);
    const loY = Math.min(yBot, yTop);
    const hiY = Math.max(yBot, yTop);
    const loS = Math.min(sMin, sMax);
    const hiS = Math.max(sMin, sMax);
    const bendMid = cam.curveLookup((loS + hiS) * 0.5 - cam.camS);

    if (cam.camX < loX + bendMid) {
      renderer.drawClippedQuad4(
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
      renderer.drawClippedQuad4(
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
      renderer.drawClippedQuad4(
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
      renderer.drawClippedQuad4(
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
      renderer.drawClippedQuad4(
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
      renderer.drawClippedQuad4(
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

export function getTimeOfDayLightingImpl(renderer: CabViewRenderer, hourDecimal: number) : {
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

export function shadeHexImpl(renderer: CabViewRenderer, hex: string, factor: number, warmTint = 0) : string {
    const fQ = Math.round(factor * 50);
    const wQ = Math.round(warmTint * 10);
    const key = `${hex}|${fQ}|${wQ}`;
    const cached = renderer.shadeCache.get(key);
    if (cached) return cached;

    let rgb = renderer.hexRgbCache.get(hex);
    if (!rgb) {
      const clean = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex;
      rgb = [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16),
      ];
      renderer.hexRgbCache.set(hex, rgb);
    }
    const f = fQ / 50;
    const w = wQ / 10;
    const r = Math.min(255, Math.max(0, Math.round(rgb[0] * f + w * 24)));
    const g = Math.min(255, Math.max(0, Math.round(rgb[1] * f + w * 8)));
    const b = Math.min(255, Math.max(0, Math.round(rgb[2] * f - w * 6)));
    const out = `rgb(${r}, ${g}, ${b})`;
    if (renderer.shadeCache.size > 1500) {
      renderer.shadeCache.clear();
    }
    renderer.shadeCache.set(key, out);
    return out;
  }
