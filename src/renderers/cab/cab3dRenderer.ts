import {
  commandToManipulatorV,
  evalQuadUV,
  getCab3dGeometry,
  MANIPULATOR_HANDLE_HEIGHT_M,
  projectCabPoint,
  type Cab3dCameraState,
  type Cab3dControlId,
  type Cab3dControlSpec,
  type Cab3dGroupSpec,
  type Cab3dQuad,
  type ProjectedCabPoint,
  type Vec3,
} from '../../sim/cab3dScene';
import { isCabMotionIdle, shouldShowStationaryDoorView } from '../../sim/cabPerspectiveMath';
import { computeFocalPxFromFov } from '../../sim/displaySettings';
import { formatServiceClock } from '../../sim/t9LineData';
import type { TramSimulationEngine } from '../../sim/tramEngine';
import type { DoorSide } from '../../sim/types';

export interface Cab3dRenderInfo {
  currentSpeedLimitKmh: number;
  approxScheduleMin: number;
  approxScheduleStr: string;
  distToStationM: number;
  isDockedAtPlatform: boolean;
  expectedPlatformSide: DoorSide | null;
  terminusName: string;
  mirrorSideMode: 'AUTO' | 'LEFT' | 'RIGHT';
  activeMirrorSide: 'LEFT' | 'RIGHT';
  sideCamCanvas: HTMLCanvasElement | null;
  pressedControlId: Cab3dControlId | null;
  hoveredControlId: Cab3dControlId | null;
  manipPreviewCmd?: number | null;
  manipDragging?: boolean;
  daylight: number;
  tunnelFactor: number;
  damaged: boolean;
  timeMs: number;
}

export interface Cab3dTextureCache {
  centerCanvas: HTMLCanvasElement | null;
  saeivCanvas: HTMLCanvasElement | null;
  diagCanvas: HTMLCanvasElement | null;
  lastCenterDrawMs: number;
  lastSaeivDrawMs: number;
  lastDiagDrawMs: number;
}

export function createCab3dTextureCache(): Cab3dTextureCache {
  return {
    centerCanvas: null,
    saeivCanvas: null,
    diagCanvas: null,
    lastCenterDrawMs: -1000,
    lastSaeivDrawMs: -1000,
    lastDiagDrawMs: -1000,
  };
}

/**
 * Construit la caméra 3D locale cabine en reprenant EXACTEMENT les équations
 * trigonométriques de `createCameraImpl` (`cabPrimitives.ts`), pour un verrouillage
 * parfait entre le décor extérieur et la cabine 3D.
 */
export function buildCab3dCamera(
  width: number,
  height: number,
  engine: TramSimulationEngine,
  fovDeg: number
): Cab3dCameraState {
  const { tram, cabMotion, cabLookYaw, cabLookPitch } = engine;
  const isIdle = isCabMotionIdle(
    tram.speedKmh,
    cabMotion.shakeIntensity,
    cabMotion.cabSwayX,
    cabMotion.cabSwayY
  );
  const focal = computeFocalPxFromFov(width, fovDeg);
  const pitchOffsetRad = Number.isFinite(cabMotion.pitchOffsetPx)
    ? cabMotion.pitchOffsetPx / Math.max(120, focal)
    : 0;
  const pitchRad = Math.max(
    -1.25,
    Math.min(1.25, (Number.isFinite(cabLookPitch) ? cabLookPitch : 0) + pitchOffsetRad)
  );
  const rollRad = isIdle ? 0 : cabMotion.rollRad;
  return {
    width,
    height,
    centerX: width * 0.5 + Math.sin(rollRad) * 18,
    centerY: height * 0.44,
    focal,
    yawOffsetRad: cabMotion.yawOffsetRad + cabLookYaw,
    pitchRad,
    rollRad,
    bounceY: cabMotion.bounceY,
    swayX: isIdle ? 0 : Math.max(-0.04, Math.min(0.04, cabMotion.cabSwayX * 0.0025)),
  };
}

function addVec(a: Vec3, b: Vec3, scale = 1): Vec3 {
  return {
    x: a.x + b.x * scale,
    y: a.y + b.y * scale,
    z: a.z + b.z * scale,
  };
}

function extrudeQuad(q: Cab3dQuad, n: Vec3, amount: number): Cab3dQuad {
  return {
    p0: addVec(q.p0, n, amount),
    p1: addVec(q.p1, n, amount),
    p2: addVec(q.p2, n, amount),
    p3: addVec(q.p3, n, amount),
  };
}

function projectQuad(
  q: Cab3dQuad,
  cam: Cab3dCameraState
): [ProjectedCabPoint, ProjectedCabPoint, ProjectedCabPoint, ProjectedCabPoint] | null {
  const p0 = projectCabPoint(q.p0, cam);
  const p1 = projectCabPoint(q.p1, cam);
  const p2 = projectCabPoint(q.p2, cam);
  const p3 = projectCabPoint(q.p3, cam);
  if (!p0 || !p1 || !p2 || !p3) return null;
  return [p0, p1, p2, p3];
}

function fillQuad(
  ctx: CanvasRenderingContext2D,
  q: Cab3dQuad,
  cam: Cab3dCameraState,
  fill: string | CanvasGradient,
  stroke?: string,
  lineWidth = 1
) {
  const pts = projectQuad(q, cam);
  if (!pts) return null;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  ctx.lineTo(pts[1].x, pts[1].y);
  ctx.lineTo(pts[2].x, pts[2].y);
  ctx.lineTo(pts[3].x, pts[3].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
  return pts;
}

/** Texture perspective sur un quad 3D via maillage triangulaire affine */
function drawAffineTriangle(
  ctx: CanvasRenderingContext2D,
  tex: HTMLCanvasElement,
  sx0: number, sy0: number,
  sx1: number, sy1: number,
  sx2: number, sy2: number,
  dx0: number, dy0: number,
  dx1: number, dy1: number,
  dx2: number, dy2: number
) {
  const denom = sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1);
  if (Math.abs(denom) < 1e-5) return;

  ctx.save();
  ctx.beginPath();
  const cx = (dx0 + dx1 + dx2) / 3;
  const cy = (dy0 + dy1 + dy2) / 3;
  const ex = (x: number) => x + (x >= cx ? 0.25 : -0.25);
  const ey = (y: number) => y + (y >= cy ? 0.25 : -0.25);
  ctx.moveTo(ex(dx0), ey(dy0));
  ctx.lineTo(ex(dx1), ey(dy1));
  ctx.lineTo(ex(dx2), ey(dy2));
  ctx.closePath();
  ctx.clip();

  const a = (dx0 * (sy1 - sy2) + dx1 * (sy2 - sy0) + dx2 * (sy0 - sy1)) / denom;
  const b = (dy0 * (sy1 - sy2) + dy1 * (sy2 - sy0) + dy2 * (sy0 - sy1)) / denom;
  const c = (dx0 * (sx2 - sx1) + dx1 * (sx0 - sx2) + dx2 * (sx1 - sx0)) / denom;
  const d = (dy0 * (sx2 - sx1) + dy1 * (sx0 - sx2) + dy2 * (sx1 - sx0)) / denom;
  const e =
    (dx0 * (sx1 * sy2 - sx2 * sy1) +
      dx1 * (sx2 * sy0 - sx0 * sy2) +
      dx2 * (sx0 * sy1 - sx1 * sy0)) /
    denom;
  const f =
    (dy0 * (sx1 * sy2 - sx2 * sy1) +
      dy1 * (sx2 * sy0 - sx0 * sy2) +
      dy2 * (sx0 * sy1 - sx1 * sy0)) /
    denom;

  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(tex, 0, 0);
  ctx.restore();
}

function drawCabQuadTexture(
  ctx: CanvasRenderingContext2D,
  tex: HTMLCanvasElement,
  q: Cab3dQuad,
  cam: Cab3dCameraState,
  gridU = 6,
  gridV = 4
) {
  const tw = tex.width;
  const th = tex.height;
  if (tw <= 0 || th <= 0) return;

  const rows = gridV + 1;
  const cols = gridU + 1;
  const grid: Array<ProjectedCabPoint | null> = new Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const v = r / gridV;
    for (let c = 0; c < cols; c++) {
      const u = c / gridU;
      grid[r * cols + c] = projectCabPoint(evalQuadUV(q, u, v), cam);
    }
  }

  for (let r = 0; r < gridV; r++) {
    const v0 = r / gridV;
    const v1 = (r + 1) / gridV;
    for (let c = 0; c < gridU; c++) {
      const u0 = c / gridU;
      const u1 = (c + 1) / gridU;
      const p00 = grid[r * cols + c];
      const p10 = grid[r * cols + c + 1];
      const p01 = grid[(r + 1) * cols + c];
      const p11 = grid[(r + 1) * cols + c + 1];
      if (!p00 || !p10 || !p01 || !p11) continue;

      const sx0 = u0 * tw;
      const sx1 = u1 * tw;
      const sy0 = v0 * th;
      const sy1 = v1 * th;

      drawAffineTriangle(ctx, tex, sx0, sy0, sx1, sy0, sx1, sy1, p00.x, p00.y, p10.x, p10.y, p11.x, p11.y);
      drawAffineTriangle(ctx, tex, sx0, sy0, sx1, sy1, sx0, sy1, p00.x, p00.y, p11.x, p11.y, p01.x, p01.y);
    }
  }
}

function ensureOffscreen(
  existing: HTMLCanvasElement | null,
  w: number,
  h: number
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (existing && existing.width === w && existing.height === h) return existing;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Écran central HÉROS (512×256) :
 *  - À l'arrêt / portes ouvertes ou déverrouillées : Synoptique portes complet (G6..G1 / D6..D1)
 *  - En mouvement : Compteur 100 % numérique géant (aucune aiguille, aucun cadran rond)
 */
function paintCenterScreen(
  canvas: HTMLCanvasElement,
  engine: TramSimulationEngine,
  info: Cab3dRenderInfo
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const tram = engine.tram;
  const isT14 = engine.lineId === 'T14';
  const accent = isT14 ? '#2DD4BF' : '#38BDF8';
  const nextSt = engine.stations[engine.nextStationIndex] ?? engine.stations[engine.stations.length - 1];

  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0C1626');
  bg.addColorStop(1, '#060B12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  if (!tram.powered) {
    ctx.fillStyle = '#334155';
    ctx.font = '700 28px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('HORS TENSION', w * 0.5, h * 0.5);
    return;
  }

  // Bandeau supérieur
  ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
  ctx.fillRect(0, 0, w, 34);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 34);
  ctx.lineTo(w, 34);
  ctx.stroke();

  // Badge LIM
  ctx.fillStyle = tram.speedKmh > info.currentSpeedLimitKmh + 2 ? '#DC2626' : '#0F172A';
  ctx.fillRect(10, 6, 86, 22);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(10, 6, 86, 22);
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 13px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`LIM ${info.currentSpeedLimitKmh}`, 53, 17.5);

  // Écart horaire
  const schedCol =
    info.approxScheduleMin > 0 ? '#4ADE80' : info.approxScheduleMin < 0 ? '#F87171' : '#E2E8F0';
  ctx.fillStyle = schedCol;
  ctx.font = '700 15px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${info.approxScheduleStr} min`, w - 12, 17.5);

  // Inverseur / VI
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 13px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  const rev = tram.reverserPosition ?? 'AV';
  const viText = tram.cruiseControlKmh ? `VI ${tram.cruiseControlKmh}` : 'VI OFF';
  ctx.fillText(`INV ${rev}  ·  ${viText}`, w * 0.5, 17.5);

  const showDoors = shouldShowStationaryDoorView(
    tram.speedKmh,
    tram.doorState,
    tram.doorsLocked
  );

  if (showDoors) {
    // 1. Bandeau supérieur : indicateurs de mode + état global (fidèle à DoorSynopticPanel)
    const is4Doors = (tram.doorLeftOpenings?.length ?? 6) === 4;
    const doorCount = is4Doors ? 4 : 6;
    const blockedList =
      tram.blockedDoorIndices && tram.blockedDoorIndices.length > 0
        ? tram.blockedDoorIndices
        : tram.blockedDoorIndex !== null && tram.blockedDoorIndex !== undefined
          ? [tram.blockedDoorIndex]
          : [];
    const blockedSet = new Set(blockedList);
    const hasBlocked = blockedSet.size > 0 && tram.blockedDoorSide !== null && tram.blockedDoorSide !== undefined;
    const isJammed = tram.doorBlockMode === 'JAMMED';
    const blockedLabels = hasBlocked
      ? [...blockedSet]
          .map((idx) => doorCount - idx)
          .sort((a, b) => a - b)
          .map((num) => `${tram.blockedDoorSide === 'LEFT' ? 'G' : 'D'}${num}`)
      : [];
    const activeSideRef = tram.openSide ?? tram.authorizedSide;
    const sideLabelFull =
      activeSideRef === 'BOTH' ? 'G + D' : activeSideRef === 'LEFT' ? 'GAUCHE' : activeSideRef === 'RIGHT' ? 'DROITE' : '';
    const sideLabelShort =
      activeSideRef === 'BOTH' ? 'G+D' : activeSideRef === 'LEFT' ? 'G' : activeSideRef === 'RIGHT' ? 'D' : '';

    const globalLabel = hasBlocked
      ? blockedLabels.length > 1
        ? `PORTES ${blockedLabels.join(', ')} BLOQUÉES`
        : `PORTE ${blockedLabels[0]} BLOQUÉE`
      : tram.doorState === 'CLOSED'
        ? tram.doorsLocked
          ? 'PORTES VERROUILLÉES'
          : tram.authorizedSide !== null && tram.authorizedSide !== undefined
            ? `AUTORISÉES (${sideLabelShort})`
            : 'NON VERROUILLÉES'
        : tram.doorState === 'OPEN'
          ? `PORTES OUVERTES (${sideLabelFull})`
          : tram.doorState === 'OPENING'
            ? `OUVERTURE (${sideLabelShort})…`
            : `FERMETURE (${sideLabelShort})…`;

    const globalColor = hasBlocked
      ? isJammed
        ? '#EF4444'
        : '#F97316'
      : tram.doorState === 'CLOSED'
        ? tram.doorsLocked
          ? '#EF4444'
          : tram.authorizedSide !== null && tram.authorizedSide !== undefined
            ? '#38BDF8'
            : '#F59E0B'
        : tram.doorState === 'OPEN'
          ? '#22C55E'
          : '#EAB308';

    // Bandeau d'état des portes (y = 40..62)
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(8, 40, w - 16, 22);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.strokeRect(8, 40, w - 16, 22);

    // Badges à gauche
    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 11px "Inter", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('PORTES', 16, 51);

    if (isT14 || is4Doors) {
      ctx.fillStyle = 'rgba(0, 168, 143, 0.22)';
      ctx.fillRect(72, 43, 44, 16);
      ctx.strokeStyle = '#00A88F';
      ctx.strokeRect(72, 43, 44, 16);
      ctx.fillStyle = '#2DD4BF';
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('DUALIS', 94, 51);
    } else {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
      ctx.fillRect(72, 43, 72, 16);
      ctx.strokeStyle = '#38BDF8';
      ctx.strokeRect(72, 43, 72, 16);
      ctx.fillStyle = '#38BDF8';
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('CITADIS 405', 108, 51);
    }

    const badgeX = isT14 || is4Doors ? 122 : 150;
    const modeBg = tram.doorOpenMode === 'MANUAL' ? 'rgba(56, 189, 248, 0.25)' : '#1E293B';
    ctx.fillStyle = modeBg;
    ctx.fillRect(badgeX, 43, 38, 16);
    ctx.fillStyle = tram.doorOpenMode === 'MANUAL' ? '#38BDF8' : '#94A3B8';
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(tram.doorOpenMode === 'MANUAL' ? 'MAN.' : 'AUTO', badgeX + 19, 51);

    const autoCloseBg = tram.doorAutoCloseEnabled ? 'rgba(34, 197, 94, 0.25)' : '#1E293B';
    ctx.fillStyle = autoCloseBg;
    ctx.fillRect(badgeX + 44, 43, 40, 16);
    ctx.fillStyle = tram.doorAutoCloseEnabled ? '#22C55E' : '#64748B';
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`F.${tram.doorAutoCloseEnabled ? 'ON' : 'OFF'}`, badgeX + 64, 51);

    // Titre global aligné à droite
    ctx.fillStyle = globalColor;
    ctx.font = '800 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(globalLabel, w - 16, 51);

    // Helper tracé rectangle arrondi
    const safeRoundRect = (rx: number, ry: number, rw: number, rh: number, rad: number) => {
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(rx, ry, rw, rh, rad);
      } else {
        ctx.rect(rx, ry, rw, rh);
      }
    };

    // 2. Modèle synoptique graphique détaillé (reproduisant exactement DoorSynopticPanel)
    // Coordonnées viewBox="2 0 252 76", mis à l'échelle pour remplir le centre de l'écran
    ctx.save();
    const synopticX = 23;
    const synopticY = 67;
    const synopticScale = 1.85;
    ctx.translate(synopticX, synopticY);
    ctx.scale(synopticScale, synopticScale);

    // Indicateurs latéraux GAUCHE / DROITE
    const leftActive =
      tram.openSide === 'LEFT' ||
      tram.openSide === 'BOTH' ||
      tram.authorizedSide === 'LEFT' ||
      tram.authorizedSide === 'BOTH' ||
      info.expectedPlatformSide === 'LEFT';
    const rightActive =
      tram.openSide === 'RIGHT' ||
      tram.openSide === 'BOTH' ||
      tram.authorizedSide === 'RIGHT' ||
      tram.authorizedSide === 'BOTH' ||
      info.expectedPlatformSide === 'RIGHT';

    ctx.fillStyle = leftActive ? '#38BDF8' : '#64748B';
    ctx.font = '700 7.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('GAUCHE', 4, 10);

    ctx.fillStyle = rightActive ? '#38BDF8' : '#64748B';
    ctx.fillText('DROITE', 4, 72);

    // Ligne pointillée de proximité de quai (platformSideHint / expectedPlatformSide)
    if (info.expectedPlatformSide === 'LEFT' && info.isDockedAtPlatform) {
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(34, 3.5);
      ctx.lineTo(210, 3.5);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (info.expectedPlatformSide === 'RIGHT' && info.isDockedAtPlatform) {
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(34, 72.5);
      ctx.lineTo(210, 72.5);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Carrosserie articulée du tramway
    if (is4Doors) {
      // Cabine arrière arrondie
      ctx.fillStyle = '#162230';
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(14, 28);
      ctx.quadraticCurveTo(14, 22, 22, 22);
      ctx.lineTo(68, 22);
      ctx.lineTo(68, 54);
      ctx.lineTo(22, 54);
      ctx.quadraticCurveTo(14, 54, 14, 48);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 2 modules intermédiaires
      for (const mx of [70, 124]) {
        ctx.fillStyle = '#1A2838';
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        safeRoundRect(mx, 22, 52, 32, 2);
        ctx.fill();
        ctx.stroke();
      }

      // Nez profilé cabine avant (Dualis)
      ctx.fillStyle = '#162A28';
      ctx.strokeStyle = '#00A88F';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(178, 22);
      ctx.lineTo(208, 22);
      ctx.quadraticCurveTo(226, 22, 232, 32);
      ctx.lineTo(232, 44);
      ctx.quadraticCurveTo(226, 54, 208, 54);
      ctx.lineTo(178, 54);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      // Citadis 405 : Cabine arrière
      ctx.fillStyle = '#162230';
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(14, 28);
      ctx.quadraticCurveTo(14, 22, 22, 22);
      ctx.lineTo(36, 22);
      ctx.lineTo(36, 54);
      ctx.lineTo(22, 54);
      ctx.quadraticCurveTo(14, 54, 14, 48);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 5 modules passagers
      for (const mx of [38, 68, 98, 128, 158]) {
        ctx.fillStyle = '#1A2838';
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        safeRoundRect(mx, 22, 28, 32, 2);
        ctx.fill();
        ctx.stroke();
      }

      // Nez profilé cabine avant Alstom Citadis 405
      ctx.fillStyle = '#1E3046';
      ctx.strokeStyle = '#0066CC';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(188, 22);
      ctx.lineTo(214, 22);
      ctx.quadraticCurveTo(228, 22, 232, 32);
      ctx.lineTo(232, 44);
      ctx.quadraticCurveTo(228, 54, 214, 54);
      ctx.lineTo(188, 54);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Flèche sens de marche AV▸
    ctx.fillStyle = isT14 ? '#2DD4BF' : '#38BDF8';
    ctx.font = '700 8px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('AV▸', 238, 38);

    // Vantaux de portes gauche (haut, y=22) et droite (bas, y=54)
    const doorXs = is4Doors ? [52, 98, 144, 190] : [48, 74, 102, 130, 158, 184];
    const leftOpen = (tram.openSide === 'LEFT' || tram.openSide === 'BOTH') && tram.doorState !== 'CLOSED';
    const rightOpen = (tram.openSide === 'RIGHT' || tram.openSide === 'BOTH') && tram.doorState !== 'CLOSED';

    const drawDoorLeaf = (cx: number, isLeft: boolean, idx: number) => {
      const isIsolated = isLeft
        ? Boolean(tram.isolatedLeftDoors?.[idx])
        : Boolean(tram.isolatedRightDoors?.[idx]);
      const isBlocked =
        hasBlocked &&
        blockedSet.has(idx) &&
        ((isLeft && tram.blockedDoorSide === 'LEFT') || (!isLeft && tram.blockedDoorSide === 'RIGHT'));

      const progress = isIsolated
        ? 0
        : isLeft
          ? (tram.doorLeftOpenings?.[idx] ?? (leftOpen ? 1 : 0))
          : (tram.doorRightOpenings?.[idx] ?? (rightOpen ? 1 : 0));

      const isRequested = isLeft
        ? Boolean(tram.doorLeftRequests?.[idx])
        : Boolean(tram.doorRightRequests?.[idx]);
      const sideAuthorized =
        tram.authorizedSide === 'BOTH' ||
        (isLeft ? tram.authorizedSide === 'LEFT' : tram.authorizedSide === 'RIGHT');

      let status = 'CLOSED';
      if (isIsolated) status = 'ISOLATED';
      else if (isBlocked) status = 'BLOCKED';
      else if (tram.doorState === 'CLOSING') status = 'CLOSING';
      else if (tram.doorState === 'OPENING') status = 'OPENING';
      else if (progress >= 0.92 || tram.doorState === 'OPEN') status = 'OPEN';
      else if (progress <= 0.04 && tram.doorState === 'CLOSED') status = 'CLOSED';
      else status = progress > 0.5 ? 'OPEN' : 'CLOSED';

      const wallY = isLeft ? 22 : 54;
      const outDir = isLeft ? -1 : 1;
      const slideOut = progress * 7.5;
      const gapHalf = progress * 5.2;

      let leafFill = '#DC2626';
      let leafStroke = '#FCA5A5';
      if (status === 'ISOLATED') {
        leafFill = '#334155';
        leafStroke = '#94A3B8';
      } else if (status === 'BLOCKED') {
        leafFill = isJammed ? '#EF4444' : '#F97316';
        leafStroke = isJammed ? '#FECACA' : '#FFEDD5';
      } else if (status === 'OPENING' || status === 'CLOSING') {
        leafFill = '#EAB308';
        leafStroke = '#FEF08A';
      } else if (status === 'OPEN') {
        leafFill = '#22C55E';
        leafStroke = '#86EFAC';
      } else if (!tram.doorsLocked && (sideAuthorized || tram.authorizedSide === null || tram.authorizedSide === undefined)) {
        leafFill = '#D97706';
        leafStroke = '#FDE68A';
      }

      // Zone d'ouverture (vide baignoire) quand le vantail coulisse
      if (progress > 0.05) {
        ctx.fillStyle =
          status === 'BLOCKED'
            ? isJammed
              ? 'rgba(239, 68, 68, 0.85)'
              : 'rgba(249, 115, 22, 0.85)'
            : status === 'OPEN'
              ? 'rgba(34, 197, 94, 0.85)'
              : 'rgba(234, 179, 8, 0.85)';
        ctx.beginPath();
        safeRoundRect(cx - 5.5, wallY - 2, 11, 4, 1);
        ctx.fill();
      }

      // Vantail gauche coulissant
      ctx.fillStyle = leafFill;
      ctx.strokeStyle = leafStroke;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      safeRoundRect(cx - 5.5 - gapHalf, wallY - 2 + outDir * slideOut, 5.2, 4, 1);
      ctx.fill();
      ctx.stroke();

      // Vantail droit coulissant
      ctx.beginPath();
      safeRoundRect(cx + 0.3 + gapHalf, wallY - 2 + outDir * slideOut, 5.2, 4, 1);
      ctx.fill();
      ctx.stroke();

      // Porte cabine 1re loge (G1 / D1) mise en valeur
      const isCabDoor = idx === doorCount - 1;
      if (isCabDoor) {
        ctx.strokeStyle = status === 'OPEN' || status === 'OPENING' ? '#34D399' : '#38BDF8';
        ctx.lineWidth = 0.8;
        ctx.setLineDash([2, 1.5]);
        ctx.strokeRect(cx - 7, wallY - 3.8 + outDir * (slideOut * 0.4), 14, 7.6);
        ctx.setLineDash([]);
      }

      // Témoin appel voyageur (LED bleue ciel)
      if (isRequested && !isIsolated) {
        ctx.fillStyle = '#38BDF8';
        ctx.strokeStyle = '#E0F2FE';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.arc(cx, isLeft ? wallY - 6 : wallY + 6, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Croix porte isolée
      if (status === 'ISOLATED') {
        ctx.strokeStyle = '#F8FAFC';
        ctx.lineWidth = 1.1;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - 4.5, wallY - 2);
        ctx.lineTo(cx + 4.5, wallY + 2);
        ctx.moveTo(cx - 4.5, wallY + 2);
        ctx.lineTo(cx + 4.5, wallY - 2);
        ctx.stroke();
      }

      // Chevrons de mouvement animés
      if (status === 'OPENING' || status === 'CLOSING') {
        ctx.strokeStyle = '#FDE047';
        ctx.lineWidth = 1.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        if (status === 'OPENING') {
          if (isLeft) {
            ctx.moveTo(cx - 3.2, 10);
            ctx.lineTo(cx, 6.2);
            ctx.lineTo(cx + 3.2, 10);
          } else {
            ctx.moveTo(cx - 3.2, 66);
            ctx.lineTo(cx, 69.8);
            ctx.lineTo(cx + 3.2, 66);
          }
        } else {
          if (isLeft) {
            ctx.moveTo(cx - 3.2, 6.2);
            ctx.lineTo(cx, 10);
            ctx.lineTo(cx + 3.2, 6.2);
          } else {
            ctx.moveTo(cx - 3.2, 69.8);
            ctx.lineTo(cx, 66);
            ctx.lineTo(cx + 3.2, 69.8);
          }
        }
        ctx.stroke();
      }

      // Numérotation fidèle Alstom Citadis 405 (G6..G1 / D6..D1)
      const doorNum = doorCount - idx;
      ctx.fillStyle = status === 'ISOLATED' ? '#64748B' : isRequested ? '#38BDF8' : '#94A3B8';
      ctx.font = '600 6.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isLeft ? `G${doorNum}` : `D${doorNum}`, cx, isLeft ? 32 : 48);
    };

    for (let i = 0; i < doorXs.length; i++) {
      drawDoorLeaf(doorXs[i], true, i);
      drawDoorLeaf(doorXs[i], false, i);
    }

    ctx.restore();

    // 3. Barre de légende synoptique en bas
    const legY = 212;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.7)';
    ctx.fillRect(8, legY - 3, w - 16, 18);
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.6)';
    ctx.lineWidth = 1;
    ctx.strokeRect(8, legY - 3, w - 16, 18);

    const drawSwatch = (x: number, col: string, border: string, txt: string) => {
      ctx.fillStyle = col;
      ctx.strokeStyle = border;
      ctx.lineWidth = 0.8;
      ctx.fillRect(x, legY, 9, 8);
      ctx.strokeRect(x, legY, 9, 8);
      ctx.fillStyle = '#94A3B8';
      ctx.font = '600 10px "Inter", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, x + 13, legY + 4.5);
    };

    drawSwatch(16, '#DC2626', '#FCA5A5', 'Verrou.');
    drawSwatch(86, '#EAB308', '#FEF08A', 'Mouv.');
    drawSwatch(152, '#22C55E', '#86EFAC', 'Ouverte');
    if (hasBlocked) {
      drawSwatch(230, '#EF4444', '#FECACA', 'Bloquée');
    } else if (!tram.doorsLocked) {
      drawSwatch(230, '#D97706', '#FDE68A', 'Déverr.');
    } else {
      drawSwatch(230, '#334155', '#94A3B8', 'Isolée');
    }

    ctx.fillStyle = '#38BDF8';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText('G1/D1 : sortie cabine', w - 16, legY + 4.5);

    // 4. Ligne inférieure : vitesse numérique & arrêt / quai
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 24px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`${Math.round(Math.abs(tram.speedKmh))} km/h`, 16, h - 10);

    ctx.fillStyle = info.isDockedAtPlatform ? '#4ADE80' : '#94A3B8';
    ctx.font = '700 13px "Inter", sans-serif';
    ctx.textAlign = 'right';
    const dockTxt = info.isDockedAtPlatform
      ? `À QUAI · ${nextSt?.name ?? ''}`
      : `${Math.round(info.distToStationM)} m → ${nextSt?.name ?? ''}`;
    ctx.fillText(dockTxt, w - 16, h - 10);

    if (tram.isEmergencyBrake) {
      ctx.fillStyle = 'rgba(220, 38, 38, 0.95)';
      ctx.fillRect(0, h - 22, w, 22);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 12px "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('FREINAGE D’URGENCE ENCLENCHÉ', w * 0.5, h - 11);
    }
    return;
  }

  // MODE ROULAGE : Compteur 100 % numérique géant (AUCUNE aiguille, AUCUN cadran rond !)
  const speedInt = Math.round(Math.abs(tram.speedKmh));
  const overSpeed = tram.speedKmh > info.currentSpeedLimitKmh + 2;
  ctx.fillStyle = overSpeed ? '#F87171' : '#F8FAFC';
  ctx.font = '800 108px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${speedInt}`, w * 0.5 - 32, h * 0.49);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '700 26px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('km/h', w * 0.5 + 68, h * 0.55);

  // Barre linéaire horizontale VMAX
  const barX = 36;
  const barY = h - 54;
  const barW = w - 72;
  const barH = 14;
  const maxRef = 80;
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(barX, barY, barW, barH);
  const ratio = Math.max(0, Math.min(1, Math.abs(tram.speedKmh) / maxRef));
  ctx.fillStyle = overSpeed ? '#EF4444' : accent;
  ctx.fillRect(barX, barY, barW * ratio, barH);

  // Repère limite VMAX
  const limX = barX + Math.min(1, info.currentSpeedLimitKmh / maxRef) * barW;
  ctx.strokeStyle = '#FACC15';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(limX, barY - 4);
  ctx.lineTo(limX, barY + barH + 4);
  ctx.stroke();

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 14px "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`Prochain : ${nextSt?.name ?? ''}`, barX, h - 22);
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(info.distToStationM)} m`, barX + barW, h - 22);
}

/**
 * Écran SAEIV compact (384×256) encastré à droite de l'arche frontale.
 * Cliquer dessus dans le monde 3D ouvre le panneau complet d'annonces & radio PCC.
 */
function paintSaeivScreen(
  canvas: HTMLCanvasElement,
  engine: TramSimulationEngine,
  info: Cab3dRenderInfo
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const tram = engine.tram;
  const isT14 = engine.lineId === 'T14';
  const badgeCol = isT14 ? '#0D9488' : '#2563EB';
  const nextSt = engine.stations[engine.nextStationIndex] ?? engine.stations[engine.stations.length - 1];

  ctx.fillStyle = '#070E18';
  ctx.fillRect(0, 0, w, h);

  if (!tram.powered) {
    ctx.fillStyle = '#334155';
    ctx.font = '700 20px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SAEIV ARRÊT', w * 0.5, h * 0.5);
    return;
  }

  // En-tête bleu/sarcelle ligne
  ctx.fillStyle = badgeCol;
  ctx.fillRect(0, 0, w, 38);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 18px "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(engine.lineId === 'T14' ? 'T14' : 'T9', 12, 19);

  ctx.font = '600 14px "Inter", sans-serif';
  ctx.fillText(info.terminusName.slice(0, 18), 54, 19);

  ctx.font = '700 14px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(formatServiceClock(engine.getCurrentHourDecimal() * 60, 0), w - 10, 19);

  // Bloc Prochain arrêt
  ctx.fillStyle = '#0F1B2E';
  ctx.fillRect(10, 50, w - 20, 74);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(10, 50, w - 20, 74);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '700 11px "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('PROCHAIN ARRÊT', 20, 68);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 22px "Inter", sans-serif';
  ctx.fillText((nextSt?.name ?? '').slice(0, 19), 20, 96);

  // Distance + écart horaire
  ctx.fillStyle = '#38BDF8';
  ctx.font = '700 22px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(info.isDockedAtPlatform ? 'À QUAI' : `${Math.round(info.distToStationM)} m`, 14, 152);

  const deltaCol =
    info.approxScheduleMin > 0 ? '#4ADE80' : info.approxScheduleMin < 0 ? '#F87171' : '#E2E8F0';
  ctx.fillStyle = deltaCol;
  ctx.font = '800 20px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${info.approxScheduleStr} min`, w - 14, 152);

  // Alerte active ou état normal
  const hasIncident = Boolean(engine.activeRadioIncident || engine.pccRegulation.holdUntilNotice);
  ctx.fillStyle = hasIncident ? 'rgba(185, 28, 28, 0.9)' : '#112236';
  ctx.fillRect(10, 174, w - 20, 38);
  ctx.fillStyle = hasIncident ? '#FEF2F2' : '#7DD3FC';
  ctx.font = '700 13px "Inter", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(
    hasIncident ? 'ALERTE PCC · TOUCHER POUR OUVRIR' : 'SERVICE NOMINAL · RADIO PCC OK',
    w * 0.5,
    193
  );

  // Pied cliquable bien lisible
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(0, h - 34, w, 34);
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 13px "Inter", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('TOUCHER : ANNONCES / RADIO PCC', w * 0.5, h - 17);
}

/**
 * Panneau gauche minimaliste (224×256) : inverseur + 4 voyants sécurité.
 * Aucune jauge d'effort traction/freinage !
 */
function paintDiagPanel(canvas: HTMLCanvasElement, engine: TramSimulationEngine) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const tram = engine.tram;

  ctx.fillStyle = '#141D2B';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, w - 4, h - 4);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '700 15px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('INVERSEUR', w * 0.5, 22);

  // Voyants d'état sécurité (S / ENR / VAC / FU) en bas
  const lamps: Array<{ label: string; on: boolean; col: string }> = [
    { label: 'S', on: tram.powered, col: '#22C55E' },
    { label: 'ENR', on: tram.sandingActive, col: '#FBBF24' },
    { label: 'VAC', on: tram.vacmaWarning, col: '#F97316' },
    { label: 'FU', on: tram.isEmergencyBrake, col: '#EF4444' },
  ];
  const lY = h - 46;
  const stepX = (w - 28) / lamps.length;
  for (let i = 0; i < lamps.length; i++) {
    const l = lamps[i];
    const cx = 14 + stepX * i + stepX * 0.5;
    ctx.fillStyle = l.on ? l.col : '#1E293B';
    ctx.beginPath();
    ctx.arc(cx, lY, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = l.on ? '#FFFFFF' : '#475569';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = l.on ? '#0B1220' : '#94A3B8';
    ctx.font = '800 11px "Inter", sans-serif';
    ctx.fillText(l.label, cx, lY);
  }
}

/** Retourne l'état visuel actif / sous-libellé pour chaque bouton 3D */
function getControlVisualState(
  ctrl: Cab3dControlSpec,
  engine: TramSimulationEngine
): { active: boolean; sub?: string } {
  const tram = engine.tram;
  switch (ctrl.id) {
    case 'DOOR_LEFT':
      return { active: (tram.openSide === 'LEFT' || tram.openSide === 'BOTH') && tram.doorState !== 'CLOSED' };
    case 'DOOR_RIGHT':
      return { active: (tram.openSide === 'RIGHT' || tram.openSide === 'BOTH') && tram.doorState !== 'CLOSED' };
    case 'DOOR_FORCE_CLOSE':
      return { active: tram.doorState === 'CLOSING' };
    case 'DOOR_OPEN_MODE':
      return { active: tram.doorOpenMode === 'AUTO' };
    case 'DOOR_AUTO_CLOSE':
      return { active: Boolean(tram.doorAutoCloseEnabled) };
    case 'DOOR_FORCE_OPEN':
      return { active: false };
    case 'SANDING':
      return { active: tram.sandingActive };
    case 'WIPER':
      return { active: tram.wiperLevel > 0 };
    case 'WASHER':
      return { active: false };
    case 'DEFOGGER':
      return { active: Boolean(tram.defoggerOn) };
    case 'HEADLIGHTS':
      return { active: Boolean(tram.headlights) };
    case 'HIGH_BEAMS':
      return { active: Boolean(tram.highBeamsOn) };
    case 'VACMA':
      return { active: tram.vacmaWarning };
    case 'RADIO':
      return { active: Boolean(engine.activeRadioIncident) };
    case 'VI_15':
      return { active: tram.cruiseControlKmh === 15 };
    case 'VI_20':
      return { active: tram.cruiseControlKmh === 20 };
    case 'VI_40':
      return { active: tram.cruiseControlKmh === 40 };
    case 'VI_OFF':
      return { active: !tram.cruiseControlKmh };
    case 'FU':
      return { active: tram.isEmergencyBrake };
    case 'T14_VOLTAGE':
      return { active: tram.voltageMode === '25kV' };
    case 'T14_DJ':
      return { active: !tram.djTripped };
    case 'T14_PMR':
      return { active: Boolean(tram.pmrRampState && tram.pmrRampState !== 'RETRACTED') };
    case 'CAB_LIGHT': {
      const lvl = tram.cabLightLevel ?? 1;
      return { active: lvl > 0, sub: `${lvl}` };
    }
    case 'SALOON_LIGHT': {
      const lvl = tram.saloonLightLevel ?? 2;
      return { active: lvl > 0, sub: `${lvl}` };
    }
    case 'HVAC': {
      const m = tram.hvacMode ?? 'OFF';
      return { active: m !== 'OFF', sub: m };
    }
    case 'REVERSER': {
      const rev = tram.reverserPosition ?? 'AV';
      return { active: rev !== 'N', sub: rev };
    }
    default:
      return { active: false };
  }
}

/** Position normalisée v ∈ [0..1] sur la glissière manipulateur selon l'état réel */
function commandToSlotV(throttleCommand: number, isEmergencyBrake: boolean): number {
  return commandToManipulatorV(throttleCommand, isEmergencyBrake);
}

/** Trace un polygone 3D circulaire (disque réel inscrit dans un quad carré) */
function tracePerspectiveDisc(
  ctx: CanvasRenderingContext2D,
  q: Cab3dQuad,
  cam: Cab3dCameraState,
  segments = 20
): boolean {
  const cx3 = {
    x: (q.p0.x + q.p1.x + q.p2.x + q.p3.x) * 0.25,
    y: (q.p0.y + q.p1.y + q.p2.y + q.p3.y) * 0.25,
    z: (q.p0.z + q.p1.z + q.p2.z + q.p3.z) * 0.25,
  };
  const halfU = {
    x: (q.p1.x - q.p0.x + q.p2.x - q.p3.x) * 0.25,
    y: (q.p1.y - q.p0.y + q.p2.y - q.p3.y) * 0.25,
    z: (q.p1.z - q.p0.z + q.p2.z - q.p3.z) * 0.25,
  };
  const halfV = {
    x: (q.p3.x - q.p0.x + q.p2.x - q.p1.x) * 0.25,
    y: (q.p3.y - q.p0.y + q.p2.y - q.p1.y) * 0.25,
    z: (q.p3.z - q.p0.z + q.p2.z - q.p1.z) * 0.25,
  };
  ctx.beginPath();
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const pt = projectCabPoint(
      {
        x: cx3.x + halfU.x * ca + halfV.x * sa,
        y: cx3.y + halfU.y * ca + halfV.y * sa,
        z: cx3.z + halfU.z * ca + halfV.z * sa,
      },
      cam
    );
    if (!pt) return false;
    if (i === 0) ctx.moveTo(pt.x, pt.y);
    else ctx.lineTo(pt.x, pt.y);
  }
  ctx.closePath();
  return true;
}

/** Trace un disque concentrique mis à l'échelle (rRatio ∈ (0..1]) */
function scaleQuadAroundCenter(q: Cab3dQuad, rRatio: number): Cab3dQuad {
  const cx = (q.p0.x + q.p1.x + q.p2.x + q.p3.x) * 0.25;
  const cy = (q.p0.y + q.p1.y + q.p2.y + q.p3.y) * 0.25;
  const cz = (q.p0.z + q.p1.z + q.p2.z + q.p3.z) * 0.25;
  const s = (p: Vec3): Vec3 => ({
    x: cx + (p.x - cx) * rRatio,
    y: cy + (p.y - cy) * rRatio,
    z: cz + (p.z - cz) * rRatio,
  });
  return { p0: s(q.p0), p1: s(q.p1), p2: s(q.p2), p3: s(q.p3) };
}

/** Dessine les encarts de regroupement et titres lisibles sur l'aile droite */
function drawWingGroupTrays(
  ctx: CanvasRenderingContext2D,
  parent: Cab3dQuad,
  groups: Cab3dGroupSpec[],
  cam: Cab3dCameraState
) {
  for (const grp of groups) {
    const trayQ: Cab3dQuad = {
      p0: evalQuadUV(parent, grp.u0, grp.v0),
      p1: evalQuadUV(parent, grp.u1, grp.v0),
      p2: evalQuadUV(parent, grp.u1, grp.v1),
      p3: evalQuadUV(parent, grp.u0, grp.v1),
    };
    fillQuad(ctx, trayQ, cam, 'rgba(11, 17, 26, 0.42)', 'rgba(148, 163, 184, 0.22)', 1);

    // Filet de couleur discret sous l'en-tête du groupe
    const barL = projectCabPoint(evalQuadUV(parent, grp.u0 + 0.008, grp.v0 + 0.115), cam);
    const barR = projectCabPoint(evalQuadUV(parent, grp.u1 - 0.008, grp.v0 + 0.115), cam);
    if (barL && barR) {
      ctx.strokeStyle = grp.accent;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(barL.x, barL.y);
      ctx.lineTo(barR.x, barR.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const titlePt = projectCabPoint(evalQuadUV(parent, (grp.u0 + grp.u1) * 0.5, grp.v0 + 0.062), cam);
    if (titlePt) {
      ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
      ctx.font = '800 8px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(grp.title, titlePt.x, titlePt.y);
    }
  }
}

/** Dessine un bouton / rotatif / champignon 3D extrudé sur le pupitre */
function drawControl3D(
  ctx: CanvasRenderingContext2D,
  ctrl: Cab3dControlSpec,
  cam: Cab3dCameraState,
  engine: TramSimulationEngine,
  info: Cab3dRenderInfo
) {
  if (ctrl.kind === 'screen' || ctrl.kind === 'slot') return;
  const isHovered = info.hoveredControlId === ctrl.id;
  const isPressed = info.pressedControlId === ctrl.id;
  const state = getControlVisualState(ctrl, engine);

  const depth = isPressed ? Math.max(0.002, ctrl.heightM * 0.35) : ctrl.heightM;
  const baseQ = ctrl.quad;
  const topQ = extrudeQuad(baseQ, ctrl.normal, depth);
  const basePts = projectQuad(baseQ, cam);
  const topPts = projectQuad(topQ, cam);
  if (!basePts || !topPts) return;

  const isLightKey =
    ctrl.id === 'VI_15' || ctrl.id === 'VI_20' || ctrl.id === 'VI_40' || ctrl.id === 'VI_OFF';

  // Flancs 3D de la touche (épaisseur réelle) — les disques ronds sont dessinés directement en cylindre
  const sideCol =
    ctrl.kind === 'mushroom'
      ? '#7F1D1D'
      : isLightKey
        ? '#475569'
        : '#0F172A';

  if (ctrl.kind !== 'round' && ctrl.kind !== 'mushroom') {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) & 3;
      ctx.beginPath();
      ctx.moveTo(basePts[i].x, basePts[i].y);
      ctx.lineTo(basePts[j].x, basePts[j].y);
      ctx.lineTo(topPts[j].x, topPts[j].y);
      ctx.lineTo(topPts[i].x, topPts[i].y);
      ctx.closePath();
      ctx.fillStyle = sideCol;
      ctx.fill();
    }
  }

  const cx = (topPts[0].x + topPts[1].x + topPts[2].x + topPts[3].x) * 0.25;
  const cy = (topPts[0].y + topPts[1].y + topPts[2].y + topPts[3].y) * 0.25;
  const wPx = Math.hypot(topPts[1].x - topPts[0].x, topPts[1].y - topPts[0].y);
  const hPx = Math.hypot(topPts[3].x - topPts[0].x, topPts[3].y - topPts[0].y);

  if (ctrl.kind === 'mushroom') {
    const baseYellow = scaleQuadAroundCenter(baseQ, 1.06);
    if (tracePerspectiveDisc(ctx, baseYellow, cam, 22)) {
      ctx.fillStyle = '#EAB308';
      ctx.fill();
      ctx.strokeStyle = '#713F12';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    const midRed = scaleQuadAroundCenter(extrudeQuad(baseQ, ctrl.normal, depth * 0.48), 0.88);
    if (tracePerspectiveDisc(ctx, midRed, cam, 22)) {
      ctx.fillStyle = '#7F1D1D';
      ctx.fill();
    }
    const capRed = scaleQuadAroundCenter(topQ, 0.92);
    if (tracePerspectiveDisc(ctx, capRed, cam, 22)) {
      const mGrad = ctx.createRadialGradient(cx - wPx * 0.14, cy - hPx * 0.16, 1, cx, cy, Math.max(8, wPx * 0.5));
      mGrad.addColorStop(0, state.active ? '#FCA5A5' : '#F87171');
      mGrad.addColorStop(0.55, '#DC2626');
      mGrad.addColorStop(1, '#7F1D1D');
      ctx.fillStyle = mGrad;
      ctx.fill();
      ctx.strokeStyle = isHovered ? '#FEF08A' : '#FCA5A5';
      ctx.lineWidth = isHovered ? 2.2 : 1.1;
      ctx.stroke();
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 ${Math.max(8, Math.min(12, Math.round(hPx * 0.42)))}px "Inter", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FU', cx, cy);
    return;
  }

  if (ctrl.kind === 'round') {
    const ringCol = ctrl.ringColor ?? ctrl.activeColor ?? '#CBD5E1';
    const isActiveLit = isPressed || state.active;
    const displayLabel = ctrl.id === 'MIRROR_MODE' ? info.mirrorSideMode : ctrl.label;

    // 1. Ombre / collerette encastrée 3D à la base (fidèle à la photo Citadis 405)
    const collarQ = scaleQuadAroundCenter(baseQ, 1.09);
    if (tracePerspectiveDisc(ctx, collarQ, cam, 20)) {
      ctx.fillStyle = '#070C14';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    // 2. Bague externe épaisse colorée (blanche/bleue/verte/jaune/orange/rouge)
    const outerRingQ = topQ;
    if (tracePerspectiveDisc(ctx, outerRingQ, cam, 20)) {
      ctx.fillStyle = isHovered ? '#FFFFFF' : ringCol;
      ctx.fill();
      ctx.strokeStyle = isActiveLit ? '#FFFFFF' : 'rgba(10, 15, 24, 0.85)';
      ctx.lineWidth = isHovered ? 1.8 : 1;
      ctx.stroke();
    }

    // 3. Pastille centrale (sombre au repos, vivement éclairée lorsque active)
    const innerDiscQ = scaleQuadAroundCenter(topQ, 0.72);
    if (tracePerspectiveDisc(ctx, innerDiscQ, cam, 18)) {
      ctx.fillStyle = isActiveLit ? (ctrl.activeColor ?? ringCol) : ctrl.baseColor;
      ctx.fill();
      ctx.strokeStyle = isActiveLit ? 'rgba(255,255,255,0.65)' : 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    // 4. Libellé ultra lisible centré sur le disque
    const useDarkText =
      isActiveLit &&
      ctrl.id !== 'HORN' &&
      ctrl.id !== 'DEFOGGER' &&
      ctrl.id !== 'DOOR_FORCE_OPEN';
    const fontSize = displayLabel.length >= 5
      ? Math.max(6.5, Math.min(8, wPx * 0.21))
      : displayLabel.length >= 4
        ? Math.max(7, Math.min(8.5, wPx * 0.23))
        : Math.max(7.5, Math.min(10, wPx * 0.28));
    ctx.fillStyle = useDarkText ? '#0A1019' : '#F8FAFC';
    ctx.font = `800 ${fontSize}px "Inter", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(displayLabel, cx, cy + 0.5);
    return;
  }

  if (ctrl.kind === 'rotary') {
    const r = Math.max(7, Math.min(wPx, hPx) * 0.40);
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.arc(cx, cy + 2.5, r + 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isHovered ? '#7DD3FC' : '#475569';
    ctx.lineWidth = isHovered ? 2 : 1.2;
    ctx.stroke();

    const kGrad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, 1, cx, cy, r);
    kGrad.addColorStop(0, '#475569');
    kGrad.addColorStop(1, '#1E293B');
    ctx.fillStyle = kGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    let angle = -0.7;
    if (ctrl.id === 'CAB_LIGHT') {
      const lvl = engine.tram.cabLightLevel ?? 1;
      angle = lvl === 0 ? -0.9 : lvl === 1 ? 0 : 0.9;
    } else if (ctrl.id === 'SALOON_LIGHT') {
      const lvl = engine.tram.saloonLightLevel ?? 2;
      angle = lvl === 0 ? -0.9 : lvl === 1 ? 0 : 0.9;
    } else if (ctrl.id === 'HVAC') {
      const m = engine.tram.hvacMode ?? 'OFF';
      angle = m === 'OFF' ? -1.1 : m === 'VENT' ? -0.35 : m === 'AC' ? 0.35 : 1.1;
    } else if (ctrl.id === 'REVERSER') {
      const rev = engine.tram.reverserPosition ?? 'AV';
      angle = rev === 'AR' ? -0.85 : rev === 'N' ? 0 : 0.85;
    }
    ctx.strokeStyle = state.active ? (ctrl.activeColor ?? '#38BDF8') : '#F8FAFC';
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - Math.sin(angle) * r * 0.3, cy + Math.cos(angle) * r * 0.3);
    ctx.lineTo(cx + Math.sin(angle) * r * 0.78, cy - Math.cos(angle) * r * 0.78);
    ctx.stroke();

    // Libellé net à droite du rotatif (zéro chevauchement vertical)
    const labelText = state.sub ? `${ctrl.label} ${state.sub}` : ctrl.label;
    ctx.fillStyle = '#E2E8F0';
    ctx.font = `700 ${Math.max(8, Math.min(10, Math.round(r * 0.74)))}px "JetBrains Mono", monospace`;
    if (ctrl.id === 'REVERSER') {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(labelText, cx, cy + r + 3);
    } else {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, cx + r + 7, cy);
    }
    return;
  }

  // Bouton rectangulaire 3D extrudé
  ctx.beginPath();
  ctx.moveTo(topPts[0].x, topPts[0].y);
  ctx.lineTo(topPts[1].x, topPts[1].y);
  ctx.lineTo(topPts[2].x, topPts[2].y);
  ctx.lineTo(topPts[3].x, topPts[3].y);
  ctx.closePath();

  const fillCol = state.active
    ? isLightKey
      ? '#34D399'
      : ctrl.activeColor ?? '#38BDF8'
    : ctrl.baseColor;
  ctx.fillStyle = fillCol;
  ctx.fill();

  ctx.strokeStyle = isHovered
    ? '#FFFFFF'
    : state.active
      ? 'rgba(255,255,255,0.72)'
      : 'rgba(148,163,184,0.38)';
  ctx.lineWidth = isHovered ? 2 : 1;
  ctx.stroke();

  if (!isLightKey && ctrl.id !== 'MIRROR_MODE') {
    const la = projectCabPoint(evalQuadUV(topQ, 0.22, 0.16), cam);
    const lb = projectCabPoint(evalQuadUV(topQ, 0.78, 0.16), cam);
    if (la && lb) {
      ctx.strokeStyle = state.active ? '#FFFFFF' : 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = state.active ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(la.x, la.y);
      ctx.lineTo(lb.x, lb.y);
      ctx.stroke();
    }
  }

  const textCol = isLightKey || state.active ? '#0A1019' : '#F1F5F9';
  const fontSize = Math.max(7, Math.min(11, Math.round(Math.min(hPx * 0.42, wPx * 0.24))));
  ctx.fillStyle = textCol;
  ctx.font = `800 ${fontSize}px "Inter", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ctrl.id === 'MIRROR_MODE' ? info.mirrorSideMode : ctrl.label, cx, cy + (isLightKey ? 0 : 1.5));
}

/** Glissière graduée vert/blanc/ambre/rouge + poignée ergonomique 3D Citadis 405 utilisable au glisser */
function drawManipulator3D(
  ctx: CanvasRenderingContext2D,
  slotQuad: Cab3dQuad,
  cam: Cab3dCameraState,
  engine: TramSimulationEngine,
  info: Cab3dRenderInfo
) {
  const tram = engine.tram;
  const isHovered = info.hoveredControlId === 'MANIPULATOR' || Boolean(info.manipDragging);
  const effectiveCmd =
    typeof info.manipPreviewCmd === 'number' ? info.manipPreviewCmd : tram.throttleCommand;
  const isEmg = tram.isEmergencyBrake && info.manipPreviewCmd == null;

  fillQuad(
    ctx,
    slotQuad,
    cam,
    '#0B111B',
    info.manipDragging ? '#38BDF8' : isHovered ? '#7DD3FC' : '#475569',
    info.manipDragging ? 2.6 : isHovered ? 2 : 1.4
  );

  // Bandes couleur fidèles à la photo Citadis 405 (TRAC vert / 0 blanc / FREIN ambre / FU rouge)
  const zones: Array<{ v0: number; v1: number; col: string; label?: string }> = [
    { v0: 0.04, v1: 0.42, col: '#10B981', label: 'TRAC' },
    { v0: 0.43, v1: 0.48, col: '#F8FAFC', label: '0' },
    { v0: 0.49, v1: 0.88, col: '#F59E0B', label: 'FREIN' },
    { v0: 0.90, v1: 0.97, col: '#EF4444', label: 'FU' },
  ];
  for (const z of zones) {
    fillQuad(
      ctx,
      {
        p0: evalQuadUV(slotQuad, 0.16, z.v0),
        p1: evalQuadUV(slotQuad, 0.30, z.v0),
        p2: evalQuadUV(slotQuad, 0.30, z.v1),
        p3: evalQuadUV(slotQuad, 0.16, z.v1),
      },
      cam,
      z.col
    );
    if (z.label) {
      const lp = projectCabPoint(evalQuadUV(slotQuad, 0.08, (z.v0 + z.v1) * 0.5), cam);
      if (lp) {
        ctx.fillStyle = z.label === '0' ? '#F8FAFC' : z.col;
        ctx.font = '800 7px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(z.label, lp.x, lp.y);
      }
    }
  }

  // Fente mécanique sombre + soufflet
  fillQuad(
    ctx,
    {
      p0: evalQuadUV(slotQuad, 0.40, 0.04),
      p1: evalQuadUV(slotQuad, 0.62, 0.04),
      p2: evalQuadUV(slotQuad, 0.62, 0.96),
      p3: evalQuadUV(slotQuad, 0.40, 0.96),
    },
    cam,
    '#03060A',
    '#334155',
    1
  );

  // Repère curseur vif le long de la fente
  const vPos = commandToSlotV(effectiveCmd, isEmg);
  const basePos = evalQuadUV(slotQuad, 0.50, vPos);
  const tiltZ = (0.445 - vPos) * 0.055;
  const topPos: Vec3 = {
    x: basePos.x,
    y: basePos.y + MANIPULATOR_HANDLE_HEIGHT_M,
    z: basePos.z + tiltZ,
  };

  // Ligne repère active dans la glissière
  const tickL = projectCabPoint(evalQuadUV(slotQuad, 0.30, vPos), cam);
  const tickR = projectCabPoint(evalQuadUV(slotQuad, 0.72, vPos), cam);
  if (tickL && tickR) {
    ctx.strokeStyle = isEmg ? '#EF4444' : effectiveCmd > 0.05 ? '#34D399' : effectiveCmd < -0.05 ? '#FBBF24' : '#F8FAFC';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(tickL.x, tickL.y);
    ctx.lineTo(tickR.x, tickR.y);
    ctx.stroke();
  }

  const pBase = projectCabPoint(basePos, cam);
  const pTop = projectCabPoint(topPos, cam);
  if (!pBase || !pTop) return;

  // Soufflet caoutchouc sombre à la base du manche
  ctx.fillStyle = '#111827';
  ctx.beginPath();
  ctx.ellipse(pBase.x, pBase.y, Math.max(8, pBase.scale * 0.017), Math.max(4, pBase.scale * 0.008), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Tige métallique
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = Math.max(5, pBase.scale * 0.010);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(pBase.x, pBase.y);
  ctx.lineTo(pTop.x, pTop.y);
  ctx.stroke();

  // Poignée ergonomique sculptée 3D (anthracite/gris-bleu mat style photo Citadis 405 + liseré cyan/vert/ambre)
  const hHalfW = 0.044;
  const hHalfD = 0.021;
  const hThick = 0.028;
  const gripTop: Cab3dQuad = {
    p0: { x: topPos.x - hHalfW, y: topPos.y + hThick, z: topPos.z + hHalfD },
    p1: { x: topPos.x + hHalfW, y: topPos.y + hThick, z: topPos.z + hHalfD },
    p2: { x: topPos.x + hHalfW, y: topPos.y + hThick, z: topPos.z - hHalfD },
    p3: { x: topPos.x - hHalfW, y: topPos.y + hThick, z: topPos.z - hHalfD },
  };
  const gripFront: Cab3dQuad = {
    p0: { x: topPos.x - hHalfW, y: topPos.y + hThick, z: topPos.z - hHalfD },
    p1: { x: topPos.x + hHalfW, y: topPos.y + hThick, z: topPos.z - hHalfD },
    p2: { x: topPos.x + hHalfW, y: topPos.y, z: topPos.z - hHalfD },
    p3: { x: topPos.x - hHalfW, y: topPos.y, z: topPos.z - hHalfD },
  };
  const gripSideL: Cab3dQuad = {
    p0: { x: topPos.x - hHalfW, y: topPos.y + hThick, z: topPos.z + hHalfD },
    p1: { x: topPos.x - hHalfW, y: topPos.y + hThick, z: topPos.z - hHalfD },
    p2: { x: topPos.x - hHalfW, y: topPos.y, z: topPos.z - hHalfD },
    p3: { x: topPos.x - hHalfW, y: topPos.y, z: topPos.z + hHalfD },
  };
  const gripSideR: Cab3dQuad = {
    p0: { x: topPos.x + hHalfW, y: topPos.y + hThick, z: topPos.z - hHalfD },
    p1: { x: topPos.x + hHalfW, y: topPos.y + hThick, z: topPos.z + hHalfD },
    p2: { x: topPos.x + hHalfW, y: topPos.y, z: topPos.z + hHalfD },
    p3: { x: topPos.x + hHalfW, y: topPos.y, z: topPos.z - hHalfD },
  };

  const accentCol = isEmg
    ? '#EF4444'
    : effectiveCmd > 0.05
      ? '#10B981'
      : effectiveCmd < -0.05
        ? '#F59E0B'
        : '#38BDF8';

  fillQuad(ctx, gripSideL, cam, '#111827', '#05080D', 1);
  fillQuad(ctx, gripSideR, cam, '#1F2937', '#05080D', 1);
  fillQuad(ctx, gripFront, cam, isEmg ? '#7F1D1D' : '#1E293B', '#090E17', 1.2);
  fillQuad(
    ctx,
    gripTop,
    cam,
    isEmg ? '#DC2626' : '#334155',
    info.manipDragging ? '#FFFFFF' : isHovered ? '#7DD3FC' : accentCol,
    info.manipDragging ? 2.4 : isHovered ? 2 : 1.4
  );

  // Indicateur numérique net sur la poignée (ex. TR +60% / 0 / FR -40% / FU)
  const gCenter = projectCabPoint(
    { x: topPos.x, y: topPos.y + hThick, z: topPos.z },
    cam
  );
  if (gCenter) {
    const pct = Math.round(effectiveCmd * 100);
    const lbl = isEmg ? 'FU' : Math.abs(pct) <= 4 ? '0' : pct > 0 ? `T +${pct}%` : `F ${pct}%`;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl, gCenter.x, gCenter.y);
  }
}

/**
 * Rend l'intégralité de la cabine 3D Alstom Citadis 405 dans le même espace
 * 3D et avec la même caméra que le décor extérieur.
 */
export function renderCab3dInterior(
  ctx: CanvasRenderingContext2D,
  cam: Cab3dCameraState,
  engine: TramSimulationEngine,
  texCache: Cab3dTextureCache,
  info: Cab3dRenderInfo
) {
  const geom = getCab3dGeometry();
  const isT14 = engine.lineId === 'T14';

  // Assombrissement nocturne / tunnel pondéré par l'éclairage cabine
  const cabLight = (engine.tram.cabLightLevel ?? 1) * 0.35;
  const ambientFactor = Math.max(0.28, Math.min(1, info.daylight * 0.85 + 0.15 + cabLight * (1 - info.daylight * 0.6)));
  const shade = (hex: string, mult = 1): string => {
    const clean = hex.replace('#', '');
    const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * ambientFactor * mult)));
    const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * ambientFactor * mult)));
    const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * ambientFactor * mult)));
    return `rgb(${r},${g},${b})`;
  };

  // === A. Mise à jour throttled des textures dynamiques offscreen ===
  texCache.centerCanvas = ensureOffscreen(texCache.centerCanvas, 512, 256);
  texCache.saeivCanvas = ensureOffscreen(texCache.saeivCanvas, 384, 256);
  texCache.diagCanvas = ensureOffscreen(texCache.diagCanvas, 224, 256);

  if (texCache.centerCanvas && info.timeMs - texCache.lastCenterDrawMs >= 75) {
    paintCenterScreen(texCache.centerCanvas, engine, info);
    texCache.lastCenterDrawMs = info.timeMs;
  }
  if (texCache.saeivCanvas && info.timeMs - texCache.lastSaeivDrawMs >= 130) {
    paintSaeivScreen(texCache.saeivCanvas, engine, info);
    texCache.lastSaeivDrawMs = info.timeMs;
  }
  if (texCache.diagCanvas && info.timeMs - texCache.lastDiagDrawMs >= 140) {
    paintDiagPanel(texCache.diagCanvas, engine);
    texCache.lastDiagDrawMs = info.timeMs;
  }

  // Palette gris-bleu mat fidèle à la cabine Alstom Citadis 405
  const cowlTop = shade('#4D617F');
  const cowlFront = shade('#41536F');
  const wingTop = shade('#34445D');
  const wingSide = shade('#263246');
  const darkMetal = shade('#192231');
  const pillarOuter = shade('#1C2636');
  const pillarDepth = shade('#2D3C52');
  const edgeHighlight = 'rgba(148, 178, 214, 0.25)';

  ctx.save();
  try {
    // === B. Montants A 3D & Visière pavillon (avec épaisseur réelle) ===
    fillQuad(ctx, geom.leftPillarDepth, cam, pillarDepth, '#0A0F18', 1);
    fillQuad(ctx, geom.leftPillarInner, cam, pillarOuter, '#0A0F18', 1.2);
    fillQuad(ctx, geom.rightPillarDepth, cam, pillarDepth, '#0A0F18', 1);
    fillQuad(ctx, geom.rightPillarInner, cam, pillarOuter, '#0A0F18', 1.2);
    fillQuad(ctx, geom.roofVisorQuad, cam, shade('#1A2230'), '#0B1018', 1.2);

    // Badge cabine discret sur la visière pavillon
    const visorMid = projectCabPoint({ x: 0, y: 0.382, z: 0.93 }, cam);
    if (visorMid) {
      ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `${isT14 ? 'T14' : 'T9'} · CABINE ${engine.tram.activeCab}`,
        visorMid.x,
        visorMid.y
      );
    }

    // === C. Tabliers de cabine bas & espace jambes fermé ===
    fillQuad(ctx, geom.lowerFrontSkirt, cam, darkMetal, '#0B1018', 1);
    fillQuad(ctx, geom.leftCabApron, cam, shade('#192435'), '#0B1018', 1.1);
    fillQuad(ctx, geom.rightCabApron, cam, shade('#192435'), '#0B1018', 1.1);

    fillQuad(ctx, geom.footwellBackWall, cam, shade('#0C1119'));
    fillQuad(ctx, geom.footwellLeftWall, cam, shade('#141C29'));
    fillQuad(ctx, geom.footwellRightWall, cam, shade('#141C29'));
    fillQuad(ctx, geom.footwellGrille, cam, darkMetal, '#334155', 1);
    for (let i = 1; i <= 5; i++) {
      const v = i / 6;
      const a = projectCabPoint(evalQuadUV(geom.footwellGrille, 0.08, v), cam);
      const b = projectCabPoint(evalQuadUV(geom.footwellGrille, 0.92, v), cam);
      if (a && b) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    // === D. Arche frontale courbée gris-bleu mat (avec flancs et sous-lèvre) ===
    fillQuad(ctx, geom.binnacleUnderLip, cam, darkMetal);
    fillQuad(ctx, geom.binnacleLeftCheek, cam, wingSide, '#0D1420', 1);
    fillQuad(ctx, geom.binnacleRightCheek, cam, wingSide, '#0D1420', 1);
    fillQuad(ctx, geom.binnacleTopCowl, cam, cowlTop, edgeHighlight, 1.2);
    fillQuad(ctx, geom.binnacleFrontFace, cam, cowlFront, '#0D1420', 1.4);

    // Textures dynamiques en perspective sur la face frontale
    fillQuad(ctx, geom.leftDiagPanelQuad, cam, '#0C121D', '#334155', 1.5);
    if (texCache.diagCanvas) {
      drawCabQuadTexture(ctx, texCache.diagCanvas, geom.leftDiagPanelQuad, cam, 3, 2);
    }

    const centerHover = info.hoveredControlId === 'CENTER_SCREEN';
    fillQuad(ctx, geom.centerScreenQuad, cam, '#050A11', centerHover ? '#7DD3FC' : '#334155', centerHover ? 2.2 : 1.8);
    if (texCache.centerCanvas) {
      drawCabQuadTexture(ctx, texCache.centerCanvas, geom.centerScreenQuad, cam, 6, 4);
    }

    const saeivHover = info.hoveredControlId === 'SAEIV_SCREEN';
    fillQuad(ctx, geom.saeivScreenQuad, cam, '#050A11', saeivHover ? '#38BDF8' : '#334155', saeivHover ? 2.4 : 1.8);
    if (texCache.saeivCanvas) {
      drawCabQuadTexture(ctx, texCache.saeivCanvas, geom.saeivScreenQuad, cam, 6, 4);
    }

    // === E. Console latérale gauche (accoudoir + rotatifs + manipulateur 3D) ===
    fillQuad(ctx, geom.leftArmrestFront, cam, darkMetal, '#0B1018', 1);
    fillQuad(ctx, geom.leftArmrestInnerSide, cam, wingSide, '#0B1018', 1.2);
    fillQuad(ctx, geom.leftArmrestTop, cam, wingTop, edgeHighlight, 1.4);
    fillQuad(ctx, geom.leftArmrestRotaryPanel, cam, shade('#283548'), '#0F172A', 1.2);
    fillQuad(ctx, geom.leftCushion, cam, shade('#334155'), '#475569', 1);

    // === F. Aile latérale droite inclinée (disques uniformes + groupes rangés) ===
    fillQuad(ctx, geom.rightWingFront, cam, darkMetal, '#0B1018', 1);
    fillQuad(ctx, geom.rightWingInnerSide, cam, wingSide, '#0B1018', 1.2);
    fillQuad(ctx, geom.rightWingOuterSide, cam, wingSide, '#0B1018', 1);
    fillQuad(ctx, geom.rightWingTop, cam, wingTop, edgeHighlight, 1.4);
    drawWingGroupTrays(ctx, geom.rightWingTop, geom.rightWingGroups, cam);

    // === G. Moniteur quai 3D suspendu au montant A droit ===
    fillQuad(ctx, geom.mirrorBracket, cam, darkMetal, '#090D14', 1);
    fillQuad(ctx, geom.mirrorHousingBack, cam, darkMetal, '#090D14', 1);
    fillQuad(ctx, geom.mirrorHousingFront, cam, shade('#1B2433'), '#475569', 1.4);
    fillQuad(ctx, geom.mirrorScreenQuad, cam, '#05080D', '#0F172A', 1);
    if (info.sideCamCanvas && info.sideCamCanvas.width > 0) {
      drawCabQuadTexture(ctx, info.sideCamCanvas, geom.mirrorScreenQuad, cam, 3, 2);
    }
    // Étiquette côté quai sur le cadre du moniteur
    const mLabelPt = projectCabPoint(evalQuadUV(geom.mirrorHousingFront, 0.28, 0.085), cam);
    if (mLabelPt) {
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `QUAI ${info.activeMirrorSide === 'LEFT' ? 'G' : 'D'}`,
        mLabelPt.x,
        mLabelPt.y
      );
    }

    // === H. Toutes les commandes physiques 3D extrudées ===
    for (const ctrl of geom.controls) {
      if (ctrl.t14Only && !isT14) continue;
      drawControl3D(ctx, ctrl, cam, engine, info);
    }

    // === I. Glissière et poignée en T 3D mobile du manipulateur ===
    drawManipulator3D(ctx, geom.manipulatorSlotQuad, cam, engine, info);

    // Teinte subtile si pare-brise fissuré côté cabine active
    if (info.damaged) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.42)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cam.centerX - 110, cam.centerY - 40);
      ctx.lineTo(cam.centerX - 30, cam.centerY + 12);
      ctx.lineTo(cam.centerX + 55, cam.centerY - 22);
      ctx.stroke();
    }
  } finally {
    ctx.restore();
  }
}
