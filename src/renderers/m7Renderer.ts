import {
  Direction,
  M7BifurcationState,
  M7Branch,
  RouteStation,
  SceneryTheme,
  StationArrivalEntry,
} from '../sim/types';
import {
  M7_BIFURCATION_WORLD_S,
  M7_CHOISY_DEPOT_WORLD_S,
  M7_LINE_COLOR_HEX,
  M7_OPPOSITE_TRACK_OFFSET_M,
  evaluateM7BifurcationBranchOffsetX,
  evaluateM7ChoisyDepotX,
} from '../sim/m7LineData';
import {
  M7_BENCH_OFFSETS_M,
  M7_NAMEPLATE_OFFSETS_M,
  M7_ROUTE_MAP_OFFSETS_M,
  M7_SOS_BOX_OFFSETS_M,
  M7_TRASH_BIN_OFFSETS_M,
} from '../sim/m7Simulation';
import type { Camera3DLike } from './t14Renderer';

export const M7_COLORS = {
  linePink: M7_LINE_COLOR_HEX, // #F3A4BA
  linePinkDark: '#BE4D74',
  jadeGreen: '#009E73',
  jadeDark: '#006B4E',
  bodyWhite: '#F1F5F9',
  bodyCream: '#E2E8F0',
  maskBlack: '#0B1120',
  tunnelVoid: '#04060A',
  tunnelDarkA: '#0E131B',
  tunnelDarkB: '#141B26',
  concreteBoxA: '#131922',
  concreteBoxB: '#19222E',
  tileWhite: '#E6EBF1',
  tileShade: '#CBD5E1',
  ratpBlue: '#1B3A7A',
  sortieBlue: '#0055A4',
  thirdRailCover: '#B45309',
  thirdRailSteel: '#CBD5E1',
  ballastBase: '#1C222B',
  platformDeck: '#2F3744',
  platformEdge: '#F8FAFC',
  tactileYellow: '#EAB308',
};

export type M7BlockAspect = 'GREEN' | 'YELLOW' | 'RED' | 'VIOLET';

type CamPt = ReturnType<Camera3DLike['projectRaw']>;
const NEAR_Z = 0.38;

const m7TextureCache = new Map<string, HTMLCanvasElement>();
const m7DynamicSielCanvases = [
  typeof document !== 'undefined' ? document.createElement('canvas') : (null as unknown as HTMLCanvasElement),
  typeof document !== 'undefined' ? document.createElement('canvas') : (null as unknown as HTMLCanvasElement),
];

function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// ---------- MOTEUR DE GÉOMÉTRIE 3D RIGIDE (Zéro billboarding, Zéro plan nu) ----------

function clipPolygonNearZ(cam: Camera3DLike, pts: CamPt[]): CamPt[] {
  const poly: CamPt[] = [];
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
      poly.push({
        x: cam.centerX + rx * scale,
        y: cam.centerY - ry * scale,
        scale,
        rx,
        ry,
        rz: NEAR_Z,
        wy,
      });
    }
    if (curIn) {
      poly.push(cur);
    }
  }
  return poly;
}

function drawM7ClippedQuad(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  pts: CamPt[],
  fillStyle: string,
  strokeStyle?: string,
  strokeWidth = 0.8
) {
  const poly = clipPolygonNearZ(cam, pts);
  if (poly.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(poly[0].x, poly[0].y);
  for (let i = 1; i < poly.length; i++) {
    ctx.lineTo(poly[i].x, poly[i].y);
  }
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = strokeWidth;
    ctx.stroke();
  }
}

function drawM7Box3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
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
  strokeWidth = 0.7
) {
  const loX = Math.min(xMin, xMax);
  const hiX = Math.max(xMin, xMax);
  const loY = Math.min(yBot, yTop);
  const hiY = Math.max(yBot, yTop);
  const loS = Math.min(sMin, sMax);
  const hiS = Math.max(sMin, sMax);
  const bendMid = cam.curveLookup((loS + hiS) * 0.5 - cam.camS);

  // Culling FrontSide par axe : seule la face tournée vers la caméra est rendue
  if (cam.camX < loX + bendMid) {
    drawM7ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(loX, loY, loS),
        cam.projectRaw(loX, loY, hiS),
        cam.projectRaw(loX, hiY, hiS),
        cam.projectRaw(loX, hiY, loS),
      ],
      colSide,
      strokeCol,
      strokeWidth
    );
  } else if (cam.camX > hiX + bendMid) {
    drawM7ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(hiX, loY, loS),
        cam.projectRaw(hiX, loY, hiS),
        cam.projectRaw(hiX, hiY, hiS),
        cam.projectRaw(hiX, hiY, loS),
      ],
      colSide,
      strokeCol,
      strokeWidth
    );
  }

  if (cam.camY > hiY) {
    drawM7ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(loX, hiY, hiS),
        cam.projectRaw(hiX, hiY, hiS),
        cam.projectRaw(hiX, hiY, loS),
        cam.projectRaw(loX, hiY, loS),
      ],
      colTopBot,
      strokeCol,
      strokeWidth
    );
  } else if (cam.camY < loY) {
    drawM7ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(loX, loY, hiS),
        cam.projectRaw(hiX, loY, hiS),
        cam.projectRaw(hiX, loY, loS),
        cam.projectRaw(loX, loY, loS),
      ],
      colTopBot,
      strokeCol,
      strokeWidth
    );
  }

  if (cam.camS < loS) {
    drawM7ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(loX, loY, loS),
        cam.projectRaw(hiX, loY, loS),
        cam.projectRaw(hiX, hiY, loS),
        cam.projectRaw(loX, hiY, loS),
      ],
      colFrontBack,
      strokeCol,
      strokeWidth
    );
  } else if (cam.camS > hiS) {
    drawM7ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(loX, loY, hiS),
        cam.projectRaw(hiX, loY, hiS),
        cam.projectRaw(hiX, hiY, hiS),
        cam.projectRaw(loX, hiY, hiS),
      ],
      colFrontBack,
      strokeCol,
      strokeWidth
    );
  }
}

function drawM7TexturedQuadVertical(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  tex: HTMLCanvasElement,
  worldX: number,
  sStart: number,
  sEnd: number,
  yBot: number,
  yTop: number,
  slices = 4
) {
  const midS = (sStart + sEnd) * 0.5;
  const dxMid = worldX + cam.curveLookup(midS - cam.camS) - cam.camX;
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

function drawM7TexturedQuadCross(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  tex: HTMLCanvasElement,
  worldS: number,
  xA: number,
  xB: number,
  yBot: number,
  yTop: number,
  slices = 3
) {
  const rawMin = cam.projectRaw(Math.min(xA, xB), yBot, worldS);
  const rawMax = cam.projectRaw(Math.max(xA, xB), yBot, worldS);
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

function drawM7DiscCross3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  cx: number,
  cy: number,
  sPos: number,
  radiusM: number,
  fillStyle: string,
  strokeStyle?: string
) {
  const segs = 10;
  const pts: CamPt[] = [];
  for (let i = 0; i < segs; i++) {
    const ang = (i / segs) * Math.PI * 2;
    pts.push(cam.projectRaw(cx + Math.cos(ang) * radiusM, cy + Math.sin(ang) * radiusM, sPos));
  }
  drawM7ClippedQuad(ctx, cam, pts, fillStyle, strokeStyle, 0.7);
}

// ---------- TEXTURES MISES EN CACHE ----------

function getCachedTexture(key: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const cached = m7TextureCache.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  if (m7TextureCache.size > 220) m7TextureCache.clear();
  m7TextureCache.set(key, canvas);
  return canvas;
}

export function getM7StationSignTexture(
  stationName: string,
  subtitle?: string,
  connections: string[] = []
): HTMLCanvasElement {
  return getCachedTexture(
    `m7sign|${stationName}|${subtitle ?? ''}|${connections.join(',')}`,
    560,
    148,
    (c) => {
      c.fillStyle = '#FFFFFF';
      c.fillRect(0, 0, 560, 148);
      c.fillStyle = M7_COLORS.ratpBlue;
      c.fillRect(8, 8, 544, 132);
      c.strokeStyle = '#93C5FD';
      c.lineWidth = 2;
      c.strokeRect(12, 12, 536, 124);

      c.fillStyle = M7_COLORS.linePink;
      c.beginPath();
      c.arc(62, 68, 30, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#0F172A';
      c.font = '900 38px sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('7', 62, 70);

      c.fillStyle = '#FFFFFF';
      const fontSize = stationName.length > 28 ? 25 : stationName.length > 20 ? 31 : 38;
      c.font = `700 ${fontSize}px sans-serif`;
      c.textAlign = 'center';
      c.fillText(stationName, 315, subtitle || connections.length > 0 ? 54 : 74, 420);

      if (connections.length > 0) {
        let bx = 122;
        for (const conn of connections.slice(0, 5)) {
          const cw = Math.max(38, conn.length * 10 + 18);
          c.fillStyle = conn.startsWith('RER')
            ? '#1E293B'
            : conn.startsWith('T')
              ? '#0284C7'
              : '#0EA5E9';
          c.beginPath();
          c.roundRect(bx, 86, cw, 28, 6);
          c.fill();
          c.fillStyle = '#FFFFFF';
          c.font = '800 15px sans-serif';
          c.textAlign = 'center';
          c.fillText(conn, bx + cw * 0.5, 100);
          bx += cw + 8;
        }
      } else if (subtitle) {
        c.fillStyle = '#FBCFE8';
        c.font = '600 18px sans-serif';
        c.fillText(subtitle, 315, 102, 420);
      }
    }
  );
}

function getM7SortieSignTexture(): HTMLCanvasElement {
  return getCachedTexture('m7sortie', 300, 96, (c) => {
    c.fillStyle = M7_COLORS.sortieBlue;
    c.fillRect(0, 0, 300, 96);
    c.strokeStyle = '#FFFFFF';
    c.lineWidth = 4;
    c.strokeRect(4, 4, 292, 88);
    c.fillStyle = '#FFFFFF';
    c.font = '800 44px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('Sortie →', 150, 50);
  });
}

function getM7StopTTexture(): HTMLCanvasElement {
  return getCachedTexture('m7stopT', 128, 152, (c) => {
    c.fillStyle = '#FFFFFF';
    c.fillRect(0, 0, 128, 152);
    c.strokeStyle = '#0F172A';
    c.lineWidth = 7;
    c.strokeRect(3, 3, 122, 146);
    c.fillStyle = M7_COLORS.linePink;
    c.fillRect(7, 128, 114, 17);
    c.fillStyle = '#0F172A';
    c.font = '900 94px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('T', 64, 68);
  });
}

function getM7PkTexture(kmLabel: string): HTMLCanvasElement {
  return getCachedTexture(`m7pk|${kmLabel}`, 180, 110, (c) => {
    c.fillStyle = '#1E3A8A';
    c.fillRect(0, 0, 180, 110);
    c.strokeStyle = '#E2E8F0';
    c.lineWidth = 6;
    c.strokeRect(3, 3, 174, 104);
    c.fillStyle = '#FFFFFF';
    c.font = '800 36px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(kmLabel, 90, 56);
  });
}

function getM7AlarmTexture(): HTMLCanvasElement {
  return getCachedTexture('m7alarm', 120, 160, (c) => {
    c.fillStyle = '#B91C1C';
    c.fillRect(0, 0, 120, 160);
    c.strokeStyle = '#FECACA';
    c.lineWidth = 6;
    c.strokeRect(3, 3, 114, 154);
    c.fillStyle = '#FFFFFF';
    c.fillRect(46, 36, 28, 88);
    c.fillRect(22, 66, 76, 28);
  });
}

function getM7Warn750Texture(): HTMLCanvasElement {
  return getCachedTexture('m7w750', 140, 100, (c) => {
    c.fillStyle = '#FACC15';
    c.fillRect(0, 0, 140, 100);
    c.strokeStyle = '#0F172A';
    c.lineWidth = 6;
    c.strokeRect(3, 3, 134, 94);
    c.fillStyle = '#0F172A';
    c.font = '900 34px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('750V ⚡', 70, 52);
  });
}

function getM7ClockTexture(clockLabel: string): HTMLCanvasElement {
  return getCachedTexture(`m7clk|${clockLabel}`, 240, 96, (c) => {
    c.fillStyle = '#090D12';
    c.fillRect(0, 0, 240, 96);
    c.strokeStyle = '#475569';
    c.lineWidth = 6;
    c.strokeRect(3, 3, 234, 90);
    c.fillStyle = '#38BDF8';
    c.font = '800 54px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(clockLabel, 120, 50);
  });
}

function getM7MirrorGlassTexture(): HTMLCanvasElement {
  return getCachedTexture('m7mirror', 240, 176, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 176);
    g.addColorStop(0, '#94A3B8');
    g.addColorStop(0.45, '#475569');
    g.addColorStop(0.6, '#1E293B');
    g.addColorStop(1, '#0F172A');
    c.fillStyle = g;
    c.fillRect(0, 0, 240, 176);
    c.fillStyle = 'rgba(248, 250, 252, 0.85)';
    c.fillRect(32, 22, 176, 14);
    c.strokeStyle = 'rgba(248, 250, 252, 0.82)';
    c.lineWidth = 6;
    c.beginPath();
    c.moveTo(30, 176);
    c.lineTo(132, 92);
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.22)';
    c.lineWidth = 10;
    c.beginPath();
    c.moveTo(22, 0);
    c.lineTo(106, 176);
    c.stroke();
    c.fillStyle = 'rgba(251, 191, 36, 0.72)';
    c.beginPath();
    c.arc(82, 114, 7, 0, Math.PI * 2);
    c.arc(106, 108, 6, 0, Math.PI * 2);
    c.fill();
  });
}

function getM7PlaqueTexture(text: string, alertLit: boolean): HTMLCanvasElement {
  return getCachedTexture(`m7pq|${text}|${alertLit ? 1 : 0}`, 220, 68, (c) => {
    c.fillStyle = '#070B12';
    c.fillRect(0, 0, 220, 68);
    c.strokeStyle = alertLit ? '#FACC15' : '#64748B';
    c.lineWidth = 5;
    c.strokeRect(3, 3, 214, 62);
    c.fillStyle = alertLit ? '#FEF08A' : '#94A3B8';
    c.font = '900 34px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, 110, 35);
  });
}

function getM7MbGantryTexture(activeSouth: M7Branch): HTMLCanvasElement {
  return getCachedTexture(`m7mb|${activeSouth}`, 480, 96, (c) => {
    c.fillStyle = '#0F172A';
    c.fillRect(0, 0, 480, 96);
    c.strokeStyle = M7_COLORS.linePink;
    c.lineWidth = 6;
    c.strokeRect(3, 3, 474, 90);
    c.font = '800 32px sans-serif';
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.fillStyle = activeSouth === 'VILLEJUIF' ? '#4ADE80' : '#94A3B8';
    c.fillText('← VILLEJUIF', 26, 49);
    c.textAlign = 'right';
    c.fillStyle = activeSouth === 'IVRY' ? '#4ADE80' : '#94A3B8';
    c.fillText('IVRY →', 454, 49);
  });
}

function getMf77GirouetteTexture(dest: string): HTMLCanvasElement {
  return getCachedTexture(`m7gir|${dest}`, 240, 48, (c) => {
    c.fillStyle = '#020617';
    c.fillRect(0, 0, 240, 48);
    c.strokeStyle = '#1E293B';
    c.lineWidth = 3;
    c.strokeRect(2, 2, 236, 44);
    c.fillStyle = '#FBBF24';
    c.font = '800 28px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(dest.toUpperCase().slice(0, 14), 120, 25);
  });
}

/**
 * Panneau SIEL Métro RATP Ligne 7 (fond noir, badge rond rose 7, destinations sud très lisibles).
 */
export function drawM7SielBoard(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  w: number,
  h: number,
  stationName: string,
  fallbackDest: string,
  arrivals: StationArrivalEntry[],
  clockLabel: string,
  lineDisruptionMessage: string | null,
  timeMs: number,
  interruptedZone = false,
  endOfService = false
) {
  ctx.save();
  const radius = Math.min(6, h * 0.09);

  ctx.fillStyle = '#070B14';
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, radius);
  ctx.fill();
  ctx.strokeStyle = interruptedZone ? '#EF4444' : endOfService ? '#F59E0B' : M7_COLORS.linePink;
  ctx.lineWidth = Math.max(1, h * 0.028);
  ctx.stroke();

  const headerH = h * 0.28;
  ctx.fillStyle = '#101B31';
  ctx.fillRect(bx + 1, by + 1, w - 2, headerH);

  const badgeR = Math.max(5, headerH * 0.36);
  const badgeCx = bx + badgeR + w * 0.03;
  const badgeCy = by + headerH * 0.5;
  ctx.fillStyle = M7_COLORS.linePink;
  ctx.beginPath();
  ctx.arc(badgeCx, badgeCy, badgeR, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0F172A';
  ctx.font = `900 ${Math.max(7, Math.round(badgeR * 1.25))}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('7', badgeCx, badgeCy + 0.5);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${Math.max(6, Math.round(headerH * 0.38))}px sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText(stationName.slice(0, 18), badgeCx + badgeR + w * 0.025, badgeCy + 0.5);

  ctx.fillStyle = '#93C5FD';
  ctx.font = `700 ${Math.max(6, Math.round(headerH * 0.34))}px monospace`;
  ctx.textAlign = 'right';
  ctx.fillText(clockLabel, bx + w - w * 0.03, badgeCy + 0.5);

  const bodyTop = by + headerH + h * 0.05;
  const bodyH = h - headerH - h * 0.08;

  if (endOfService) {
    ctx.fillStyle = '#FBBF24';
    ctx.font = `900 ${Math.max(8, Math.round(bodyH * 0.28))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('FIN DE SERVICE', bx + w * 0.5, bodyTop + bodyH * 0.42);
    ctx.fillStyle = '#CBD5E1';
    ctx.font = `600 ${Math.max(6, Math.round(bodyH * 0.18))}px sans-serif`;
    ctx.fillText('Reprise à 05h30 · Ligne 7', bx + w * 0.5, bodyTop + bodyH * 0.72);
    ctx.restore();
    return;
  }

  if (interruptedZone) {
    ctx.fillStyle = '#F87171';
    ctx.font = `900 ${Math.max(7, Math.round(bodyH * 0.26))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('TRAFIC INTERROMPU', bx + w * 0.5, bodyTop + bodyH * 0.38);
    ctx.fillStyle = '#FECACA';
    ctx.font = `600 ${Math.max(5, Math.round(bodyH * 0.17))}px sans-serif`;
    ctx.fillText((lineDisruptionMessage ?? 'Incident exploitation').slice(0, 28), bx + w * 0.5, bodyTop + bodyH * 0.7);
    ctx.restore();
    return;
  }

  const rows = arrivals.slice(0, 2);
  if (rows.length === 0) {
    ctx.fillStyle = '#FBBF24';
    ctx.font = `700 ${Math.max(7, Math.round(bodyH * 0.23))}px sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(fallbackDest.slice(0, 22), bx + w * 0.04, bodyTop + bodyH * 0.45);
    ctx.textAlign = 'right';
    ctx.fillText('— min', bx + w - w * 0.04, bodyTop + bodyH * 0.45);
  } else {
    rows.forEach((arr, idx) => {
      const ry = bodyTop + (idx + 0.5) * (bodyH * 0.48);
      const isFlash = Math.floor(timeMs / 500) % 2 === 0;
      const isVjf = arr.destinationLabel.toLowerCase().includes('villejuif');
      const isIvr = arr.destinationLabel.toLowerCase().includes('ivry');
      ctx.fillStyle = isVjf ? '#F472B6' : isIvr ? '#38BDF8' : '#34D399';
      ctx.fillRect(bx + w * 0.03, ry - bodyH * 0.13, Math.max(2.5, w * 0.015), bodyH * 0.26);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = `700 ${Math.max(6, Math.round(bodyH * 0.22))}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(arr.destinationLabel.slice(0, 21), bx + w * 0.065, ry);

      const minText = arr.atPlatform
        ? isFlash ? 'À quai' : 'Départ'
        : arr.approaching
          ? 'Approche'
          : `${Math.max(0, Math.round(arr.etaMinutes))} min`;
      ctx.fillStyle = arr.atPlatform || arr.approaching ? '#FDE047' : '#FBBF24';
      ctx.font = `800 ${Math.max(7, Math.round(bodyH * 0.24))}px monospace`;
      ctx.textAlign = 'right';
      ctx.fillText(minText, bx + w - w * 0.035, ry);
    });
  }
  ctx.restore();
}

export function drawM7UndergroundBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  horizonY: number,
  inStation: boolean,
  headlightsOn: boolean
) {
  ctx.fillStyle = inStation ? '#0D131D' : M7_COLORS.tunnelVoid;
  ctx.fillRect(0, 0, width, height);

  if (inStation) {
    const stGlow = ctx.createRadialGradient(
      width * 0.5,
      horizonY - height * 0.06,
      10,
      width * 0.5,
      horizonY,
      Math.max(width, height) * 0.55
    );
    stGlow.addColorStop(0, 'rgba(226, 232, 240, 0.28)');
    stGlow.addColorStop(0.55, 'rgba(148, 163, 184, 0.09)');
    stGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = stGlow;
    ctx.fillRect(0, 0, width, height);
  } else if (headlightsOn) {
    const beam = ctx.createRadialGradient(
      width * 0.5,
      horizonY + height * 0.14,
      10,
      width * 0.5,
      horizonY + height * 0.04,
      Math.max(width, height) * 0.42
    );
    beam.addColorStop(0, 'rgba(254, 243, 199, 0.16)');
    beam.addColorStop(0.45, 'rgba(226, 232, 240, 0.05)');
    beam.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = beam;
    ctx.fillRect(0, 0, width, height);
  }
}

export interface StationSliceInfo {
  id: string;
  name: string;
  scenery: SceneryTheme;
  startS: number;
  endS: number;
  style: 'VAULT' | 'BOX';
}

function getStationPalette(scenery: SceneryTheme) {
  switch (scenery) {
    case 'M7_THEMATIC_CHAUSSEE':
      return { wall: '#ECE6DA', accent: '#B91C1C', vault: '#CBD5E1', trim: '#1D4ED8', tiles: false };
    case 'M7_THEMATIC_LOUVRE':
      return { wall: '#F5EFE6', accent: '#7F1D1D', vault: '#E5DDD0', trim: '#92400E', tiles: true };
    case 'M7_THEMATIC_PONT_NEUF':
      return { wall: '#E8EDF3', accent: '#CA8A04', vault: '#D5DCE6', trim: '#854D0E', tiles: true };
    case 'M7_THEMATIC_SULLY':
      return { wall: '#DCE6EA', accent: '#0F766E', vault: '#C9D6DC', trim: '#334155', tiles: false };
    case 'M7_THEMATIC_PLACE_ITALIE':
      return { wall: '#EFE9E2', accent: '#C2410C', vault: '#E2E8F0', trim: '#0D9488', tiles: true };
    case 'M7_HUB_GRAND':
      return { wall: '#F1F5F9', accent: M7_COLORS.ratpBlue, vault: '#DCE4EE', trim: M7_COLORS.linePink, tiles: true };
    case 'M7_BIFURCATION_MB':
      return { wall: '#E2E8F0', accent: M7_COLORS.linePinkDark, vault: '#CBD5E1', trim: M7_COLORS.ratpBlue, tiles: true };
    case 'M7_BOX_CONCRETE':
      return { wall: '#D1D5DB', accent: '#334155', vault: '#9CA3AF', trim: M7_COLORS.linePink, tiles: false };
    case 'M7_TERMINUS_MODERN':
      return { wall: '#E5E7EB', accent: M7_COLORS.jadeGreen, vault: '#CBD5E1', trim: M7_COLORS.linePinkDark, tiles: false };
    default:
      return { wall: M7_COLORS.tileWhite, accent: M7_COLORS.ratpBlue, vault: '#D8E0EA', trim: M7_COLORS.linePink, tiles: true };
  }
}

/**
 * Tranche 3D du métro ligne 7 STRICTEMENT ancrée en coordonnées monde :
 * - Parois épaisses, nervures en saillie, chemins de câbles 3D, LED T8 3D, plaques PK/Alarme/750V 3D
 * - Ballast 3D, traverses 3D, sellettes 3D, champignon & âme de rail Vignole 3D, 3e rail 750 V + isolateurs 3D
 * - Quais droite et gauche épais (dalle, sous-bassement débordant, bordure blanche & bande podotactile jaune décalées en Z/Y)
 * - Zéro plan 2D coplanaire (zéro Z-fighting) et zéro billboarding!
 */
export function drawM7WorldSlice(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  s0: number,
  s1: number,
  stHit: StationSliceInfo | null,
  direction: Direction,
  routeLengthM: number,
  activeBranch: M7Branch,
  headlightsOn: boolean
) {
  const sMid = (s0 + s1) * 0.5;
  const worldS = direction === 'SOUTHBOUND' ? sMid : routeLengthM - sMid;
  const isBifurcZone =
    worldS > M7_BIFURCATION_WORLD_S - 110 && worldS < M7_BIFURCATION_WORLD_S + 260;
  const nearChoisy =
    activeBranch === 'IVRY' && Math.abs(worldS - M7_CHOISY_DEPOT_WORLD_S) < 160;
  const isSeineZone = worldS > 12450 && worldS < 13250;

  const wallLeftX = stHit
    ? M7_OPPOSITE_TRACK_OFFSET_M - 4.48
    : isBifurcZone
      ? M7_OPPOSITE_TRACK_OFFSET_M - 6.8
      : M7_OPPOSITE_TRACK_OFFSET_M - 2.05;
  const wallRightX = stHit
    ? 4.48
    : isBifurcZone || nearChoisy
      ? 6.2
      : 2.05;
  const wallH = stHit ? 4.85 : isBifurcZone ? 4.85 : 3.95;
  const archTopY = stHit ? 6.45 : isBifurcZone ? 5.75 : 4.7;
  const midX = (wallLeftX + wallRightX) * 0.5;
  const style: 'VAULT' | 'BOX' = stHit ? stHit.style : isBifurcZone ? 'BOX' : 'VAULT';

  const distM = Math.max(0, sMid - cam.camS);
  const headLit = !stHit && headlightsOn ? Math.max(0, 1 - distM / 120) * 0.46 : 0;
  const sliceIdx = Math.floor(s0 / 6);
  const rib = sliceIdx % 2 === 0;

  // --- A. MURS ÉPAIS & VOÛTE EN 3D CLIPPÉE (FrontSide vers l'intérieur du tube) ---
  if (stHit) {
    const pal = getStationPalette(stHit.scenery);
    const stFade = Math.max(0.42, Math.min(1, 1 - distM / 420));
    ctx.globalAlpha = stFade;

    // Piédroits épais gauche et droite (épaisseur réelle 0,32 m vers l'extérieur)
    drawM7Box3D(
      ctx,
      cam,
      wallLeftX - 0.32,
      wallLeftX,
      0,
      wallH,
      s0,
      s1,
      pal.vault,
      rib ? pal.wall : pal.vault,
      pal.vault
    );
    drawM7Box3D(
      ctx,
      cam,
      wallRightX,
      wallRightX + 0.32,
      0,
      wallH,
      s0,
      s1,
      pal.vault,
      rib ? pal.wall : pal.vault,
      pal.vault
    );

    // Voûte en berceau ou plafond cadre béton
    if (style === 'VAULT') {
      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wallLeftX, wallH, s0),
          cam.projectRaw(wallLeftX, wallH, s1),
          cam.projectRaw(midX, archTopY, s1),
          cam.projectRaw(midX, archTopY, s0),
        ],
        pal.vault
      );
      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(midX, archTopY, s0),
          cam.projectRaw(midX, archTopY, s1),
          cam.projectRaw(wallRightX, wallH, s1),
          cam.projectRaw(wallRightX, wallH, s0),
        ],
        pal.vault
      );
    } else {
      drawM7Box3D(
        ctx,
        cam,
        wallLeftX,
        wallRightX,
        wallH,
        wallH + 0.28,
        s0,
        s1,
        pal.vault,
        pal.vault,
        pal.vault
      );
    }

    // Pilastres / nervures structurelles en relief (+0,07 m vers l'intérieur — zéro Z-fighting)
    if (distM < 240) {
      drawM7Box3D(
        ctx,
        cam,
        wallLeftX,
        wallLeftX + 0.07,
        1.02,
        wallH,
        s0,
        s0 + 0.22,
        '#94A3B8',
        '#CBD5E1',
        '#94A3B8'
      );
      drawM7Box3D(
        ctx,
        cam,
        wallRightX - 0.07,
        wallRightX,
        1.02,
        wallH,
        s0,
        s0 + 0.22,
        '#94A3B8',
        '#CBD5E1',
        '#94A3B8'
      );
    }

    // Bandeau architectural continu + liseré rose ligne 7 DÉCALÉS physiquement du mur (zéro Z-fighting!)
    for (const isLeft of [true, false]) {
      const bx0 = isLeft ? wallLeftX : wallRightX - 0.032;
      const bx1 = isLeft ? wallLeftX + 0.032 : wallRightX;
      drawM7Box3D(
        ctx,
        cam,
        bx0,
        bx1,
        2.25,
        2.74,
        s0,
        s1,
        pal.accent,
        pal.accent,
        pal.accent
      );
      // Liseré rose juste au-dessus, légèrement plus saillant (+0,01 m) et disjoint en Y (2.75..2.84)
      const tx0 = isLeft ? wallLeftX : wallRightX - 0.044;
      const tx1 = isLeft ? wallLeftX + 0.044 : wallRightX;
      drawM7Box3D(
        ctx,
        cam,
        tx0,
        tx1,
        2.75,
        2.84,
        s0,
        s1,
        pal.trim,
        pal.trim,
        pal.trim
      );

      // Cadres publicitaires RATP 3D tous les 18 m (boîtier 0,06 m + affiche décalée +0,015 m)
      if (sliceIdx % 3 === 1 && distM < 220) {
        const fx0 = isLeft ? wallLeftX : wallRightX - 0.065;
        const fx1 = isLeft ? wallLeftX + 0.065 : wallRightX;
        drawM7Box3D(
          ctx,
          cam,
          fx0,
          fx1,
          1.48,
          2.22,
          s0 + 0.9,
          s1 - 0.9,
          '#E2E8F0',
          '#F8FAFC',
          '#CBD5E1'
        );
        const ax0 = isLeft ? wallLeftX + 0.065 : wallRightX - 0.075;
        const ax1 = isLeft ? wallLeftX + 0.075 : wallRightX - 0.065;
        const adCol = sliceIdx % 6 === 1 ? '#1E3A8A' : sliceIdx % 6 === 4 ? '#0F766E' : '#9A3412';
        drawM7Box3D(
          ctx,
          cam,
          ax0,
          ax1,
          1.54,
          2.16,
          s0 + 1.05,
          s1 - 1.05,
          adCol,
          adCol,
          adCol
        );
      }
    }

    // Décors thématiques emblématiques en volume 3D
    if (stHit.scenery === 'M7_THEMATIC_PONT_NEUF' && sliceIdx % 2 === 0 && distM < 240) {
      for (const cx of [wallLeftX + 0.09, wallRightX - 0.09]) {
        drawM7Box3D(
          ctx,
          cam,
          cx - 0.04,
          cx + 0.04,
          3.35,
          3.95,
          sMid - 0.3,
          sMid + 0.3,
          '#854D0E',
          '#EAB308',
          '#CA8A04'
        );
      }
    } else if (stHit.scenery === 'M7_THEMATIC_CHAUSSEE') {
      drawM7Box3D(
        ctx,
        cam,
        midX - 2.4,
        midX + 2.4,
        archTopY - 0.36,
        archTopY - 0.24,
        s0 + 0.2,
        s1 - 0.2,
        rib ? '#1D4ED8' : '#B91C1C',
        '#1E293B',
        rib ? '#2563EB' : '#DC2626'
      );
    } else if (stHit.scenery === 'M7_THEMATIC_PLACE_ITALIE' && rib) {
      for (const isLeft of [true, false]) {
        drawM7Box3D(
          ctx,
          cam,
          isLeft ? wallLeftX : wallRightX - 0.045,
          isLeft ? wallLeftX + 0.045 : wallRightX,
          1.76,
          1.96,
          s0,
          s1,
          sliceIdx % 4 === 0 ? '#0D9488' : '#EA580C',
          sliceIdx % 4 === 0 ? '#0D9488' : '#EA580C',
          '#334155'
        );
      }
    }

    // Caissons lumineux LED T8 suspendus au plafond des DEUX quais (vrai volume 3D)
    for (const lx of [M7_OPPOSITE_TRACK_OFFSET_M - 1.8, 1.8]) {
      drawM7Box3D(
        ctx,
        cam,
        lx - 0.22,
        lx + 0.22,
        archTopY - 0.44,
        archTopY - 0.28,
        s0 + 0.2,
        s1 - 0.2,
        '#CBD5E1',
        '#94A3B8',
        '#F0F9FF'
      );
    }
    ctx.globalAlpha = 1;
  } else {
    // --- TUNNEL SOMBRE 3D ---
    const tunnelDark = Math.max(0.24, Math.min(0.96, 1 - distM / 280 + headLit));
    const wallCol = isSeineZone
      ? rib ? '#0F151D' : '#141B25'
      : rib ? M7_COLORS.tunnelDarkA : M7_COLORS.tunnelDarkB;

    ctx.globalAlpha = tunnelDark;
    drawM7Box3D(
      ctx,
      cam,
      wallLeftX - 0.35,
      wallLeftX,
      0,
      wallH,
      s0,
      s1,
      '#0A0E15',
      wallCol,
      '#0B0F16'
    );
    drawM7Box3D(
      ctx,
      cam,
      wallRightX,
      wallRightX + 0.35,
      0,
      wallH,
      s0,
      s1,
      '#0A0E15',
      wallCol,
      '#0B0F16'
    );

    if (style === 'VAULT') {
      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wallLeftX, wallH, s0),
          cam.projectRaw(wallLeftX, wallH, s1),
          cam.projectRaw(midX, archTopY, s1),
          cam.projectRaw(midX, archTopY, s0),
        ],
        rib ? '#080B10' : '#0B0F16'
      );
      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(midX, archTopY, s0),
          cam.projectRaw(midX, archTopY, s1),
          cam.projectRaw(wallRightX, wallH, s1),
          cam.projectRaw(wallRightX, wallH, s0),
        ],
        rib ? '#080B10' : '#0B0F16'
      );
    } else {
      drawM7Box3D(
        ctx,
        cam,
        wallLeftX,
        wallRightX,
        wallH,
        wallH + 0.25,
        s0,
        s1,
        '#080B10',
        '#0B0F16',
        '#0B0F16'
      );
    }

    // Chemins de câbles 3D en relief sur les piédroits (0,08 m proud of wall)
    if (distM < 180) {
      for (const isLeft of [true, false]) {
        const cx0 = isLeft ? wallLeftX : wallRightX - 0.08;
        const cx1 = isLeft ? wallLeftX + 0.08 : wallRightX;
        for (const cy of [1.4, 1.85, 2.25]) {
          drawM7Box3D(ctx, cam, cx0, cx1, cy - 0.03, cy + 0.03, s0, s1, '#1E293B', '#252F3F', '#334155');
        }
      }
    }

    // Nervures béton/fonte en saillie (+0,08 m) tous les 12 m
    if (sliceIdx % 2 === 0 && distM < 240) {
      const ribCol = isSeineZone ? '#334155' : '#1E293B';
      drawM7Box3D(ctx, cam, wallLeftX, wallLeftX + 0.09, 0, wallH, s0, s0 + 0.24, ribCol, ribCol, ribCol);
      drawM7Box3D(ctx, cam, wallRightX - 0.09, wallRightX, 0, wallH, s0, s0 + 0.24, ribCol, ribCol, ribCol);
    }

    // Appliques lumineuses tunnel 3D tous les 24 m
    if (sliceIdx % 4 === 0 && distM < 260) {
      for (const isLeft of [true, false]) {
        const lx0 = isLeft ? wallLeftX : wallRightX - 0.14;
        const lx1 = isLeft ? wallLeftX + 0.14 : wallRightX;
        drawM7Box3D(ctx, cam, lx0, lx1, 2.95, 3.12, s0, s0 + 0.42, '#475569', '#334155', '#FDE68A');
      }
    }

    // Niche refuge creusée/encadrée 3D tous les 48 m
    if (sliceIdx % 8 === 3 && distM < 180) {
      const onRight = sliceIdx % 16 === 3;
      const nx0 = onRight ? wallRightX - 0.1 : wallLeftX;
      const nx1 = onRight ? wallRightX : wallLeftX + 0.1;
      drawM7Box3D(ctx, cam, nx0, nx1, 0.05, 2.05, s0 + 0.8, s1 - 0.8, '#334155', '#040609', '#1E293B');
    }

    // Plaque hectométrique PK 3D tous les 102 m
    if (sliceIdx % 17 === 0 && distM < 160) {
      const pkLabel = `PK${(Math.max(0, worldS) / 1000).toFixed(1)}`;
      drawM7Box3D(ctx, cam, wallRightX - 0.07, wallRightX, 1.56, 1.98, s0, s0 + 0.66, '#0F172A', '#1E3A8A', '#1E293B');
      drawM7TexturedQuadVertical(ctx, cam, getM7PkTexture(pkLabel), wallRightX - 0.076, s0 + 0.02, s0 + 0.64, 1.58, 1.96, 1);
    }

    // Boîtier rouge alarme / téléphone 3D tous les 60 m
    if (sliceIdx % 10 === 5 && distM < 170) {
      drawM7Box3D(ctx, cam, wallRightX - 0.14, wallRightX, 1.32, 1.84, s0 + 1.1, s0 + 1.52, '#7F1D1D', '#B91C1C', '#991B1B');
      drawM7TexturedQuadVertical(ctx, cam, getM7AlarmTexture(), wallRightX - 0.146, s0 + 1.12, s0 + 1.5, 1.34, 1.82, 1);
    }

    // Plaque danger 750 V 3D
    if (sliceIdx % 11 === 0 && distM < 150) {
      drawM7Box3D(ctx, cam, wallRightX - 0.06, wallRightX, 0.98, 1.34, s0 + 0.2, s0 + 0.68, '#0F172A', '#FACC15', '#CA8A04');
      drawM7TexturedQuadVertical(ctx, cam, getM7Warn750Texture(), wallRightX - 0.066, s0 + 0.22, s0 + 0.66, 1.0, 1.32, 1);
    }
    ctx.globalAlpha = 1;
  }

  // --- B. PLATEFORME DE BALLAST 3D + CAILLOUX ANCRÉS + CANIVEAU ---
  const ballastCol = stHit ? '#262D38' : headLit > 0.08 ? '#222833' : M7_COLORS.ballastBase;
  drawM7ClippedQuad(
    ctx,
    cam,
    [
      cam.projectRaw(M7_OPPOSITE_TRACK_OFFSET_M - 1.65, 0.0, s0),
      cam.projectRaw(M7_OPPOSITE_TRACK_OFFSET_M - 1.65, 0.0, s1),
      cam.projectRaw(1.65, 0.0, s1),
      cam.projectRaw(1.65, 0.0, s0),
    ],
    ballastCol
  );

  // Cailloux concassés 3D plats posés à y = 0.014 (disjoint du ballast y=0)
  if (distM < 115) {
    const stoneCount = distM < 38 ? 12 : 6;
    for (let k = 0; k < stoneCount; k++) {
      const seed = sliceIdx * 97 + k * 31;
      const sx = M7_OPPOSITE_TRACK_OFFSET_M - 1.35 + hash01(seed + 1) * (2.7 - M7_OPPOSITE_TRACK_OFFSET_M);
      const ss = s0 + hash01(seed + 2) * (s1 - s0);
      const shade = hash01(seed + 4);
      const sCol = shade > 0.65 ? '#525E70' : shade > 0.35 ? '#394352' : '#252C37';
      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(sx - 0.09, 0.014, ss - 0.07),
          cam.projectRaw(sx + 0.09, 0.014, ss - 0.07),
          cam.projectRaw(sx + 0.08, 0.014, ss + 0.07),
          cam.projectRaw(sx - 0.08, 0.014, ss + 0.07),
        ],
        sCol
      );
    }
  }

  // Caniveau central 3D décalé à y = 0.018
  const midTrackX = M7_OPPOSITE_TRACK_OFFSET_M * 0.5;
  if (distM < 180) {
    drawM7ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(midTrackX - 0.14, 0.018, s0),
        cam.projectRaw(midTrackX - 0.14, 0.018, s1),
        cam.projectRaw(midTrackX + 0.14, 0.018, s1),
        cam.projectRaw(midTrackX + 0.14, 0.018, s0),
      ],
      '#0F172A'
    );
  }

  // --- C. TRAVERSES 3D + SELLETTES 3D + RAILS VIGNOLE 3D + 3e RAIL 750 V 3D ---
  for (let ts = s0; ts < s1; ts += 1.5) {
    if (ts - cam.camS < 0.8 || ts - cam.camS > 96) continue;
    for (const trackX of [0, M7_OPPOSITE_TRACK_OFFSET_M]) {
      drawM7Box3D(
        ctx,
        cam,
        trackX - 1.12,
        trackX + 1.12,
        0.015,
        0.08,
        ts - 0.11,
        ts + 0.11,
        '#1F1B18',
        '#292524',
        stHit ? '#3F3A36' : '#2C2724'
      );
      if (ts - cam.camS < 36) {
        for (const rOff of [-0.7175, 0.7175]) {
          drawM7Box3D(
            ctx,
            cam,
            trackX + rOff - 0.09,
            trackX + rOff + 0.09,
            0.082,
            0.105,
            ts - 0.09,
            ts + 0.09,
            '#334155',
            '#475569',
            '#64748B'
          );
        }
      }
    }
  }

  // Twin rails Vignole 3D (âme 0.08..0.145 m, champignon acier séparé au-dessus 0.145..0.175 m)
  const railCrownCol = stHit ? '#E2E8F0' : headLit > 0.05 ? '#FEF9C3' : '#94A3B8';
  for (const trackX of [0, M7_OPPOSITE_TRACK_OFFSET_M]) {
    for (const rOff of [-0.7175, 0.7175]) {
      const rx = trackX + rOff;
      drawM7Box3D(ctx, cam, rx - 0.055, rx + 0.055, 0.08, 0.145, s0, s1, '#1E293B', '#334155', '#475569');
      drawM7Box3D(ctx, cam, rx - 0.036, rx + 0.036, 0.146, 0.176, s0, s1, '#64748B', '#475569', railCrownCol);
    }
  }

  // 3e rail 750 V CC 3D : isolateurs tous les 3 m + rail acier latéral + capot bois/ambre au-dessus (sans chevauchement!)
  for (const trX of [1.08, M7_OPPOSITE_TRACK_OFFSET_M - 1.08]) {
    for (let isS = s0; isS < s1; isS += 3.0) {
      if (isS - cam.camS > 1.0 && isS - cam.camS < 65) {
        drawM7Box3D(ctx, cam, trX - 0.07, trX + 0.07, 0.02, 0.16, isS - 0.07, isS + 0.07, '#1E293B', '#334155', '#475569');
      }
    }
    // Rail acier conducteur en dessous (y = 0.13..0.19)
    drawM7Box3D(ctx, cam, trX - 0.045, trX + 0.045, 0.13, 0.19, s0, s1, '#64748B', M7_COLORS.thirdRailSteel, '#E2E8F0');
    // Capot isolant protecteur au-dessus (y = 0.20..0.28)
    drawM7Box3D(ctx, cam, trX - 0.095, trX + 0.095, 0.20, 0.28, s0, s1, '#78350F', '#92400E', M7_COLORS.thirdRailCover);
  }

  // --- D. DEUX QUAIS COMPLETS EN VRAI VOLUME 3D (zéro Z-fighting entre dalle, bordure blanche & tactile jaune) ---
  if (stHit) {
    const drawPlatformDeck3D = (edgeX: number, backX: number) => {
      const minX = Math.min(edgeX, backX);
      const maxX = Math.max(edgeX, backX);
      const tacSign = backX > edgeX ? 1 : -1;

      // 1. Soubassement en retrait + fosse de sécurité sous le nez de quai
      const underOffset = tacSign * 0.28;
      const underMinX = Math.min(edgeX + underOffset, backX);
      const underMaxX = Math.max(edgeX + underOffset, backX);
      drawM7Box3D(ctx, cam, underMinX, underMaxX, 0.0, 0.88, s0, s1, '#0F172A', '#121821', '#1E293B');

      // 2. Dalle épaisse du quai (y = 0.88..1.02)
      drawM7Box3D(
        ctx,
        cam,
        minX,
        maxX,
        0.88,
        1.02,
        s0,
        s1,
        '#1E293B',
        '#27303F',
        rib ? M7_COLORS.platformDeck : '#343D4B'
      );

      // 3. Nez de quai blanc en relief (+0,012 m au-dessus de la dalle, largeur 0,24 m)
      const edgeInner = edgeX + tacSign * 0.24;
      drawM7Box3D(
        ctx,
        cam,
        Math.min(edgeX, edgeInner),
        Math.max(edgeX, edgeInner),
        1.021,
        1.035,
        s0,
        s1,
        '#CBD5E1',
        '#E2E8F0',
        M7_COLORS.platformEdge
      );

      // 4. Bande podotactile jaune séparée latéralement (0,36..0,54 m du bord, +0,016 m au-dessus de la dalle)
      if (distM < 240) {
        const tacA = edgeX + tacSign * 0.36;
        const tacB = edgeX + tacSign * 0.54;
        drawM7Box3D(
          ctx,
          cam,
          Math.min(tacA, tacB),
          Math.max(tacA, tacB),
          1.021,
          1.038,
          s0,
          s1,
          '#CA8A04',
          '#CA8A04',
          M7_COLORS.tactileYellow
        );
      }
    };

    drawPlatformDeck3D(1.36, wallRightX);
    drawPlatformDeck3D(M7_OPPOSITE_TRACK_OFFSET_M - 1.36, wallLeftX);
  }

  // Bifurcation Maison Blanche : rails 3D de la branche voisine
  if (isBifurcZone) {
    const otherBranch: M7Branch = activeBranch === 'VILLEJUIF' ? 'IVRY' : 'VILLEJUIF';
    const ox0 = evaluateM7BifurcationBranchOffsetX(s0, direction, routeLengthM, otherBranch);
    const ox1 = evaluateM7BifurcationBranchOffsetX(s1, direction, routeLengthM, otherBranch);
    for (const rOff of [-0.7175, 0.7175]) {
      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(ox0 + rOff - 0.04, 0.08, s0),
          cam.projectRaw(ox0 + rOff + 0.04, 0.08, s0),
          cam.projectRaw(ox1 + rOff + 0.04, 0.08, s1),
          cam.projectRaw(ox1 + rOff - 0.04, 0.08, s1),
        ],
        '#94A3B8'
      );
    }
  }

  // Embranchement Ateliers de Choisy 3D
  if (nearChoisy) {
    const cx0 = evaluateM7ChoisyDepotX(s0, direction, routeLengthM);
    const cx1 = evaluateM7ChoisyDepotX(s1, direction, routeLengthM);
    for (const rOff of [-0.7175, 0.7175]) {
      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx0 + rOff - 0.04, 0.08, s0),
          cam.projectRaw(cx0 + rOff + 0.04, 0.08, s0),
          cam.projectRaw(cx1 + rOff + 0.04, 0.08, s1),
          cam.projectRaw(cx1 + rOff - 0.04, 0.08, s1),
        ],
        M7_COLORS.jadeGreen
      );
    }
  }
}

/**
 * Mobilier de station 3D sur LES DEUX QUAIS (épaisseur réelle, zéro billboarding, zéro Z-fighting) :
 * - Tympans portails béton épais aux extrémités du quai (ouverts uniquement sur les deux voies)
 * - Plaques émaillées RATP en relief 3D + face texturée décalée
 * - Bancs métro multi-volumes 3D
 * - Panneaux « Sortie → » 3D suspendus + Horloge RATP 3D
 * - Écrans SIEL 3D double face centrés AU MILIEU de la station (stMid)
 * - Passagers 3D sur les deux quais
 * - Boîtier miroir de quai 3D + Poteau « T » 3D PILE À TOUTE FIN DU QUAI
 * - Portique bifurcation Maison Blanche 3D
 */
let cachedM7RouteMapCanvas: HTMLCanvasElement | null = null;
function getM7RouteMapTexture(): HTMLCanvasElement {
  if (cachedM7RouteMapCanvas) return cachedM7RouteMapCanvas;
  const c = document.createElement('canvas');
  c.width = 420;
  c.height = 170;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#FFFFFF';
    g.fillRect(0, 0, 420, 170);
    g.fillStyle = '#0F172A';
    g.fillRect(0, 0, 420, 32);
    g.fillStyle = M7_COLORS.linePink;
    g.beginPath();
    g.arc(22, 16, 11, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#0F172A';
    g.font = '900 14px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('7', 22, 17);
    g.fillStyle = '#F8FAFC';
    g.font = '700 13px sans-serif';
    g.textAlign = 'left';
    g.fillText('La Courneuve  ⇄  Villejuif  /  Ivry', 42, 16);

    // Ligne rose + fourche sud Villejuif / Ivry
    g.strokeStyle = M7_COLORS.linePink;
    g.lineWidth = 7;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(28, 92);
    g.lineTo(295, 92);
    g.stroke();
    g.beginPath();
    g.moveTo(295, 92);
    g.lineTo(392, 62);
    g.moveTo(295, 92);
    g.lineTo(392, 126);
    g.stroke();

    const stops = [
      { x: 28, y: 92, label: 'Courneuve' },
      { x: 105, y: 92, label: 'G. Est' },
      { x: 175, y: 92, label: 'Opéra' },
      { x: 230, y: 92, label: 'Châtelet' },
      { x: 295, y: 92, label: 'M. Blanche' },
      { x: 392, y: 62, label: 'Villejuif' },
      { x: 392, y: 126, label: 'Ivry' },
    ];
    for (const st of stops) {
      g.fillStyle = '#FFFFFF';
      g.strokeStyle = '#0F172A';
      g.lineWidth = 2.4;
      g.beginPath();
      g.arc(st.x, st.y, 5.5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = '#0F172A';
      g.font = '700 10px sans-serif';
      g.textAlign = st.x > 350 ? 'right' : 'center';
      g.fillText(st.label, st.x, st.y + (st.y < 80 ? -12 : 16));
    }
    g.strokeStyle = '#94A3B8';
    g.lineWidth = 4;
    g.strokeRect(2, 2, 416, 166);
  }
  cachedM7RouteMapCanvas = c;
  return c;
}

export function drawM7StationDetails(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  st: RouteStation,
  bifurcation: M7BifurcationState | null,
  timeMs: number,
  clockLabel: string,
  destSouthLabel: string,
  destNorthLabel: string,
  nextEtaMin: number,
  headwayMin: number,
  interrupted: boolean,
  endOfService: boolean
) {
  const rightWallX = 4.48;
  const leftWallX = M7_OPPOSITE_TRACK_OFFSET_M - 4.48;
  const pStart = st.s - 78;
  const pEnd = st.s + 3;
  const stMid = (pStart + pEnd) * 0.5;

  // 0. Tympans béton épais (0,46 m d'épaisseur) en extrémités de station
  const drawPortalBulkhead3D = (sPortal: number) => {
    const dist = sPortal - cam.camS;
    if (dist < 1.2 || dist > 340) return;
    const sA = sPortal - 0.23;
    const sB = sPortal + 0.23;
    drawM7Box3D(ctx, cam, leftWallX, M7_OPPOSITE_TRACK_OFFSET_M - 1.38, 0, 4.9, sA, sB, '#0D131B', '#161F2C', '#1E293B');
    drawM7Box3D(ctx, cam, M7_OPPOSITE_TRACK_OFFSET_M + 1.38, -1.38, 0, 4.9, sA, sB, '#0D131B', '#161F2C', '#1E293B');
    drawM7Box3D(ctx, cam, 1.38, rightWallX, 0, 4.9, sA, sB, '#0D131B', '#161F2C', '#1E293B');
    // Linteau au-dessus des deux tunnels
    drawM7Box3D(ctx, cam, M7_OPPOSITE_TRACK_OFFSET_M - 1.38, 1.38, 3.85, 5.1, sA, sB, '#0B1017', '#141D28', '#1E293B');
    // Cadres d'avertissement jaune 3D décalés devant le tympan (zéro Z-fighting!)
    const fS = cam.camS < sPortal ? sA - 0.02 : sB + 0.02;
    drawM7Box3D(ctx, cam, -1.42, -1.34, 0.05, 3.86, fS - 0.015, fS + 0.015, '#FACC15', '#CA8A04', '#FACC15');
    drawM7Box3D(ctx, cam, 1.34, 1.42, 0.05, 3.86, fS - 0.015, fS + 0.015, '#FACC15', '#CA8A04', '#FACC15');
    drawM7Box3D(ctx, cam, -1.42, 1.42, 3.82, 3.9, fS - 0.015, fS + 0.015, '#FACC15', '#CA8A04', '#FACC15');
  };
  drawPortalBulkhead3D(pStart);
  drawPortalBulkhead3D(pEnd);

  // 0b. Zone d'arrêt matérialisée sur la bordure de quai & la plateforme (repère clair fin de zone d'arrêt)
  if (st.s - cam.camS > 1.2 && st.s - cam.camS < 320) {
    drawM7Box3D(ctx, cam, 1.35, 1.72, 1.022, 1.042, st.s - 2.2, st.s + 0.35, '#FACC15', '#EAB308', '#FEF08A');
    drawM7Box3D(ctx, cam, 1.35, 1.72, 1.022, 1.044, st.s - 0.16, st.s + 0.16, '#FFFFFF', '#E2E8F0', '#FFFFFF');
    // Traverse repère blanc sur la voie devant le nez de la rame
    drawM7Box3D(ctx, cam, -0.78, 0.78, 0.165, 0.185, st.s - 0.14, st.s + 0.14, '#FFFFFF', '#CBD5E1', '#F8FAFC');
    // Idem voie opposée
    drawM7Box3D(
      ctx,
      cam,
      M7_OPPOSITE_TRACK_OFFSET_M - 1.72,
      M7_OPPOSITE_TRACK_OFFSET_M - 1.35,
      1.022,
      1.042,
      pStart + 2.6,
      pStart + 5.15,
      '#FACC15',
      '#EAB308',
      '#FEF08A'
    );
  }

  // 1. 3 Plaques nominatives RATP émaillées 3D par mur (caisson 0,065 m + texture décalée +0,012 m)
  const signTex = getM7StationSignTexture(
    st.name,
    st.m7Branch === 'VILLEJUIF'
      ? 'Branche Villejuif'
      : st.m7Branch === 'IVRY'
        ? 'Branche Ivry'
        : st.id === 'm7-maison-blanche'
          ? 'Bifurcation sud'
          : undefined,
    st.connections
  );
  for (const off of M7_NAMEPLATE_OFFSETS_M) {
    const sPos = pStart + off;
    if (sPos - cam.camS < 1.5 || sPos - cam.camS > 320) continue;
    for (const isRight of [true, false]) {
      const bx0 = isRight ? rightWallX - 0.065 : leftWallX;
      const bx1 = isRight ? rightWallX : leftWallX + 0.065;
      drawM7Box3D(ctx, cam, bx0, bx1, 2.1, 2.96, sPos - 1.56, sPos + 1.56, '#CBD5E1', '#1B3A7A', '#E2E8F0');
      const faceX = isRight ? bx0 - 0.012 : bx1 + 0.012;
      drawM7TexturedQuadVertical(ctx, cam, signTex, faceX, sPos - 1.54, sPos + 1.54, 2.12, 2.94, 4);
    }
  }

  // 1b. Plans de ligne 7 vitrés (fourche Villejuif / Ivry) plaqués aux murs
  const mapTex = getM7RouteMapTexture();
  for (const off of M7_ROUTE_MAP_OFFSETS_M) {
    const mPos = pStart + off;
    if (mPos - cam.camS < 1.5 || mPos - cam.camS > 280) continue;
    for (const isRight of [true, false]) {
      const bx0 = isRight ? rightWallX - 0.075 : leftWallX;
      const bx1 = isRight ? rightWallX : leftWallX + 0.075;
      drawM7Box3D(ctx, cam, bx0, bx1, 1.62, 2.58, mPos - 1.18, mPos + 1.18, '#0F172A', '#334155', '#475569');
      const faceX = isRight ? bx0 - 0.012 : bx1 + 0.012;
      drawM7TexturedQuadVertical(ctx, cam, mapTex, faceX, mPos - 1.12, mPos + 1.12, 1.68, 2.52, 3);
    }
  }

  // 2. 4 Bancs métro RATP 3D sur les deux quais (alignés sur M7_BENCH_OFFSETS_M & hitboxes)
  for (const off of M7_BENCH_OFFSETS_M) {
    const bPos = pStart + off;
    if (bPos - cam.camS < 1.2 || bPos - cam.camS > 300) continue;
    for (const bx of [3.62, M7_OPPOSITE_TRACK_OFFSET_M - 3.62]) {
      drawM7Box3D(ctx, cam, bx - 0.22, bx + 0.22, 1.02, 1.38, bPos - 1.08, bPos - 0.9, '#1E293B', '#334155', '#475569');
      drawM7Box3D(ctx, cam, bx - 0.22, bx + 0.22, 1.02, 1.38, bPos + 0.9, bPos + 1.08, '#1E293B', '#334155', '#475569');
      drawM7Box3D(ctx, cam, bx - 0.3, bx + 0.3, 1.38, 1.48, bPos - 1.34, bPos + 1.34, '#334155', '#475569', '#64748B');
      // Assise accent vert jade discret + dossier côté mur
      drawM7Box3D(ctx, cam, bx - 0.24, bx + 0.24, 1.48, 1.52, bPos - 1.28, bPos + 1.28, '#009E73', '#006B4E', '#34D399');
      const backX = bx > 0 ? bx + 0.24 : bx - 0.24;
      drawM7Box3D(ctx, cam, backX - 0.05, backX + 0.05, 1.48, 1.88, bPos - 1.34, bPos + 1.34, '#0F172A', '#1E293B', '#334155');
    }
  }

  // 2b. Corbeilles Vigipirate 3D (alignées sur M7_TRASH_BIN_OFFSETS_M & hitboxes x=3.80 / opp-3.80)
  for (const off of M7_TRASH_BIN_OFFSETS_M) {
    const binPos = pStart + off;
    if (binPos - cam.camS < 1.2 || binPos - cam.camS > 280) continue;
    for (const bx of [3.8, M7_OPPOSITE_TRACK_OFFSET_M - 3.8]) {
      // Pied + anneau supérieur inox + sac plastique gris foncé
      drawM7Box3D(ctx, cam, bx - 0.14, bx + 0.14, 1.02, 1.82, binPos - 0.14, binPos + 0.14, '#64748B', '#475569', '#94A3B8');
      drawM7Box3D(ctx, cam, bx - 0.22, bx + 0.22, 1.22, 1.72, binPos - 0.22, binPos + 0.22, '#1E293B', '#0F172A', '#334155');
      drawM7Box3D(ctx, cam, bx - 0.24, bx + 0.24, 1.72, 1.78, binPos - 0.24, binPos + 0.24, '#CBD5E1', '#64748B', '#E2E8F0');
    }
  }

  // 2c. Bornes SOS / extincteur plaquées aux piédroits (alignées sur M7_SOS_BOX_OFFSETS_M & hitboxes)
  for (const off of M7_SOS_BOX_OFFSETS_M) {
    const sosPos = pStart + off;
    if (sosPos - cam.camS < 1.2 || sosPos - cam.camS > 280) continue;
    for (const isRight of [true, false]) {
      const sx0 = isRight ? rightWallX - 0.34 : leftWallX;
      const sx1 = isRight ? rightWallX : leftWallX + 0.34;
      drawM7Box3D(ctx, cam, sx0, sx1, 1.02, 2.34, sosPos - 0.4, sosPos + 0.4, '#DC2626', '#991B1B', '#EF4444');
      drawM7Box3D(ctx, cam, sx0, sx1, 1.96, 2.26, sosPos - 0.34, sosPos + 0.34, '#0284C7', '#0369A1', '#38BDF8');
      const faceX = isRight ? sx0 - 0.01 : sx1 + 0.01;
      drawM7TexturedQuadVertical(ctx, cam, getM7PlaqueTexture('SOS', true), faceX, sosPos - 0.28, sosPos + 0.28, 1.98, 2.24, 1);
    }
  }

  // 3. Panneaux bleus « Sortie → » 3D suspendus + alcôves escalier Sortie des deux côtés
  const sortieTex = getM7SortieSignTexture();
  for (const sSortie of [pStart + 11, pEnd - 15]) {
    if (sSortie - cam.camS < 1.8 || sSortie - cam.camS > 300) continue;
    for (const sx of [2.85, M7_OPPOSITE_TRACK_OFFSET_M - 2.85]) {
      drawM7Box3D(ctx, cam, sx - 0.45, sx - 0.41, 3.96, 4.7, sSortie - 0.02, sSortie + 0.02, '#334155', '#475569', '#1E293B');
      drawM7Box3D(ctx, cam, sx + 0.41, sx + 0.45, 3.96, 4.7, sSortie - 0.02, sSortie + 0.02, '#334155', '#475569', '#1E293B');
      drawM7Box3D(ctx, cam, sx - 0.68, sx + 0.68, 3.52, 3.98, sSortie - 0.05, sSortie + 0.05, M7_COLORS.sortieBlue, '#003F7F', '#1E40AF');
      const faceS = cam.camS < sSortie ? sSortie - 0.058 : sSortie + 0.058;
      drawM7TexturedQuadCross(ctx, cam, sortieTex, faceS, sx - 0.66, sx + 0.66, 3.54, 3.96, 2);
    }
    // Encadrement d'accès couloir sortie côté mur
    for (const isRight of [true, false]) {
      const wx0 = isRight ? rightWallX - 0.14 : leftWallX;
      const wx1 = isRight ? rightWallX : leftWallX + 0.14;
      drawM7Box3D(ctx, cam, wx0, wx1, 1.02, 3.25, sSortie - 1.4, sSortie + 1.4, '#090E16', '#1E293B', '#334155');
      drawM7Box3D(ctx, cam, wx0, wx1, 3.05, 3.3, sSortie - 1.5, sSortie + 1.5, M7_COLORS.sortieBlue, '#003F7F', '#1E40AF');
    }
  }

  // 3b. Horloge RATP 3D suspendue au milieu de la station
  if (stMid - cam.camS > 1.8 && stMid - cam.camS < 300) {
    const cx = -1.55;
    drawM7Box3D(ctx, cam, cx - 0.35, cx - 0.31, 4.12, 5.2, stMid - 0.03, stMid + 0.03, '#334155', '#475569', '#1E293B');
    drawM7Box3D(ctx, cam, cx + 0.31, cx + 0.35, 4.12, 5.2, stMid - 0.03, stMid + 0.03, '#334155', '#475569', '#1E293B');
    drawM7Box3D(ctx, cam, cx - 0.46, cx + 0.46, 3.72, 4.12, stMid - 0.07, stMid + 0.07, '#090D12', '#1E293B', '#334155');
    const cFaceS = cam.camS < stMid ? stMid - 0.078 : stMid + 0.078;
    drawM7TexturedQuadCross(ctx, cam, getM7ClockTexture(clockLabel), cFaceS, cx - 0.44, cx + 0.44, 3.74, 4.1, 2);
  }

  // 4. Écrans SIEL métro 3D double face STRICTEMENT AU MILIEU du quai (stMid)
  if (stMid - cam.camS > 1.8 && stMid - cam.camS < 320) {
    const sielSpecs = [
      { x: 2.38, dest: destSouthLabel, isRight: true, canvasIdx: 0 },
      { x: M7_OPPOSITE_TRACK_OFFSET_M - 2.38, dest: destNorthLabel, isRight: false, canvasIdx: 1 },
    ];
    for (const spec of sielSpecs) {
      drawM7Box3D(ctx, cam, spec.x - 0.92, spec.x - 0.86, 3.52, 4.85, stMid - 0.04, stMid + 0.04, '#334155', '#475569', '#1E293B');
      drawM7Box3D(ctx, cam, spec.x + 0.86, spec.x + 0.92, 3.52, 4.85, stMid - 0.04, stMid + 0.04, '#334155', '#475569', '#1E293B');
      drawM7Box3D(ctx, cam, spec.x - 1.28, spec.x + 1.28, 2.58, 3.52, stMid - 0.08, stMid + 0.08, '#0F172A', '#1E293B', '#334155');

      const sielCanvas = m7DynamicSielCanvases[spec.canvasIdx];
      if (sielCanvas) {
        sielCanvas.width = 440;
        sielCanvas.height = 164;
        const sc = sielCanvas.getContext('2d');
        if (sc) {
          drawM7SielBoard(
            sc,
            0,
            0,
            440,
            164,
            st.name,
            spec.dest,
            [
              {
                etaMinutes: nextEtaMin,
                isPlayer: spec.isRight,
                atPlatform: nextEtaMin === 0,
                approaching: nextEtaMin === 1,
                destinationLabel: spec.dest,
              },
              {
                etaMinutes: nextEtaMin + headwayMin,
                isPlayer: false,
                atPlatform: false,
                destinationLabel: spec.dest.includes('Villejuif')
                  ? 'Ivry'
                  : spec.dest.includes('Ivry')
                    ? 'Villejuif'
                    : destNorthLabel,
              },
            ],
            clockLabel,
            interrupted ? 'Régulation PCC' : null,
            timeMs,
            interrupted,
            endOfService
          );
          const faceS = cam.camS < stMid ? stMid - 0.09 : stMid + 0.09;
          drawM7TexturedQuadCross(ctx, cam, sielCanvas, faceS, spec.x - 1.24, spec.x + 1.24, 2.61, 3.49, 3);
        }
      }
    }
  }

  // 5. Passagers 3D en attente sur LES DEUX QUAIS (volumes 3D stables)
  const coatPalette = ['#1E293B', '#334155', '#7C2D12', '#1E3A8A', '#065F46', '#6B21A8', '#9F1239', '#475569'];
  const skinPalette = ['#F1C27D', '#E0AC69', '#C68642', '#8D5524', '#F5D0A9'];
  const paxCount = Math.min(18, Math.max(4, Math.round(st.platformPassengers * 1.15)));
  const stationSeed = st.order * 131 + st.name.length * 17;

  for (let i = 0; i < paxCount; i++) {
    const sideRight = i % 2 === 0;
    const ps = pStart + 6 + hash01(stationSeed + i * 19) * (pEnd - pStart - 11);
    if (ps - cam.camS < 1.5 || ps - cam.camS > 260) continue;
    const px = sideRight
      ? 2.1 + hash01(stationSeed + i * 23) * 1.1
      : M7_OPPOSITE_TRACK_OFFSET_M - 2.1 - hash01(stationSeed + i * 29) * 1.1;
    const hScale = 1.62 + hash01(stationSeed + i * 31) * 0.2;
    const swayX = Math.sin(timeMs * 0.0018 + i * 1.7) * 0.02;
    const coat = coatPalette[(stationSeed + i) % coatPalette.length];
    const skin = skinPalette[(stationSeed + i * 3) % skinPalette.length];

    drawM7Box3D(ctx, cam, px - 0.14, px - 0.02, 1.02, 1.02 + hScale * 0.44, ps - 0.09, ps + 0.09, '#0F172A', '#1E293B', '#0F172A');
    drawM7Box3D(ctx, cam, px + 0.02, px + 0.14, 1.02, 1.02 + hScale * 0.44, ps - 0.09, ps + 0.09, '#0F172A', '#1E293B', '#0F172A');
    drawM7Box3D(ctx, cam, px - 0.19 + swayX, px + 0.19 + swayX, 1.02 + hScale * 0.44, 1.02 + hScale * 0.82, ps - 0.12, ps + 0.12, coat, coat, coat);
    drawM7Box3D(ctx, cam, px - 0.09 + swayX, px + 0.09 + swayX, 1.02 + hScale * 0.84, 1.02 + hScale, ps - 0.09, ps + 0.09, skin, skin, '#1E293B');
  }

  // 6. BOÎTIER MIROIR DE QUAI 3D + REPÈRE « T » 3D + GARDE-CORPS INOX PILE EN BOUT DE QUAI
  const mirrorTex = getM7MirrorGlassTexture();
  const stopTTex = getM7StopTTexture();
  const drawPlatformEndAssembly3D = (mx: number, ms: number) => {
    if (ms - cam.camS < 1.2 || ms - cam.camS > 320) return;
    // Garde-corps inox 3D (aligné sur collision hitbox)
    const gx0 = mx > 0 ? 1.44 : M7_OPPOSITE_TRACK_OFFSET_M - 2.74;
    const gx1 = mx > 0 ? 2.74 : M7_OPPOSITE_TRACK_OFFSET_M - 1.44;
    drawM7Box3D(ctx, cam, gx0, gx0 + 0.05, 1.02, 1.98, ms - 0.04, ms + 0.04, '#CBD5E1', '#64748B', '#E2E8F0');
    drawM7Box3D(ctx, cam, gx1 - 0.05, gx1, 1.02, 1.98, ms - 0.04, ms + 0.04, '#CBD5E1', '#64748B', '#E2E8F0');
    drawM7Box3D(ctx, cam, gx0, gx1, 1.92, 1.98, ms - 0.04, ms + 0.04, '#E2E8F0', '#94A3B8', '#F8FAFC');
    drawM7Box3D(ctx, cam, gx0, gx1, 1.46, 1.51, ms - 0.03, ms + 0.03, '#94A3B8', '#64748B', '#CBD5E1');

    // Mât miroir 3D
    drawM7Box3D(ctx, cam, mx - 0.05, mx + 0.05, 1.02, 2.66, ms - 0.05, ms + 0.05, '#334155', '#475569', '#1E293B');
    // Boîtier miroir épais (0,16 m)
    drawM7Box3D(ctx, cam, mx - 0.52, mx + 0.52, 2.66, 3.42, ms - 0.08, ms + 0.08, '#090D12', '#1E293B', '#334155');
    const mFaceS = cam.camS < ms ? ms - 0.088 : ms + 0.088;
    drawM7TexturedQuadCross(ctx, cam, mirrorTex, mFaceS, mx - 0.46, mx + 0.46, 2.72, 3.36, 2);

    // Repère « T » à côté sur mât 3D
    const tx = mx + (mx > 0 ? 0.68 : -0.68);
    drawM7Box3D(ctx, cam, tx - 0.04, tx + 0.04, 1.02, 2.15, ms - 0.04, ms + 0.04, '#334155', '#475569', '#1E293B');
    drawM7Box3D(ctx, cam, tx - 0.21, tx + 0.21, 2.15, 2.62, ms - 0.035, ms + 0.035, '#0F172A', '#334155', '#1E293B');
    const tFaceS = cam.camS < ms ? ms - 0.042 : ms + 0.042;
    drawM7TexturedQuadCross(ctx, cam, stopTTex, tFaceS, tx - 0.2, tx + 0.2, 2.16, 2.61, 1);
  };
  drawPlatformEndAssembly3D(1.88, pEnd - 0.5);
  drawPlatformEndAssembly3D(M7_OPPOSITE_TRACK_OFFSET_M - 1.88, pStart + 0.5);

  // 7. Portique bifurcation Maison Blanche 3D
  if (st.id === 'm7-maison-blanche' && bifurcation && pEnd - cam.camS > 2.0 && pEnd - cam.camS < 320) {
    drawM7Box3D(ctx, cam, -3.6, 0.4, 3.75, 4.55, pEnd - 0.14, pEnd + 0.14, '#0F172A', '#1E293B', '#334155');
    const gFaceS = cam.camS < pEnd ? pEnd - 0.15 : pEnd + 0.15;
    drawM7TexturedQuadCross(
      ctx,
      cam,
      getM7MbGantryTexture(bifurcation.activeBranchSouth),
      gFaceS,
      -3.54,
      0.34,
      3.78,
      4.52,
      3
    );
  }
}

/**
 * Signal de cantonnement MÉTRO RATP 3D (mât 3D, caisson épais, visières/feux 3D décalés, plaque 3D).
 */
export function drawM7BlockSignal3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  sPos: number,
  lateralX: number,
  aspect: M7BlockAspect,
  labelCode?: string,
  directionPlaque?: string
) {
  if (sPos - cam.camS < 1.5 || sPos - cam.camS > 360) return;

  // Mât acier 3D
  drawM7Box3D(ctx, cam, lateralX - 0.06, lateralX + 0.06, 0.0, 2.05, sPos - 0.06, sPos + 0.06, '#334155', '#475569', '#1E293B');

  // Caisson vertical BAL 3D (épaisseur réelle 0,24 m!)
  const boxHalfW = 0.24;
  drawM7Box3D(
    ctx,
    cam,
    lateralX - boxHalfW,
    lateralX + boxHalfW,
    1.84,
    3.12,
    sPos - 0.12,
    sPos + 0.12,
    '#070A0F',
    '#1E293B',
    '#334155'
  );

  // Feux en façade (décalés de +0,012 m devant le caisson pour zéro Z-fighting)
  const faceS = cam.camS < sPos ? sPos - 0.132 : sPos + 0.132;
  const lenses: { y: number; off: string; on: string; lit: boolean }[] = [
    { y: 2.86, off: '#0D2618', on: '#22C55E', lit: aspect === 'GREEN' },
    { y: 2.48, off: '#2D2108', on: '#FACC15', lit: aspect === 'YELLOW' },
    {
      y: 2.1,
      off: '#2B0D0F',
      on: aspect === 'VIOLET' ? '#A855F7' : '#EF4444',
      lit: aspect === 'RED' || aspect === 'VIOLET',
    },
  ];
  for (const l of lenses) {
    if (l.lit) {
      ctx.save();
      ctx.shadowColor = l.on;
      ctx.shadowBlur = 14;
      drawM7DiscCross3D(ctx, cam, lateralX, l.y, faceS, 0.135, l.on);
      ctx.restore();
    } else {
      drawM7DiscCross3D(ctx, cam, lateralX, l.y, faceS, 0.135, l.off);
    }
  }

  // Plaque directionnelle (Maison Blanche : « IVRY » / « VILLEJUIF ») ou code canton en boîtier 3D
  const plaqueText = directionPlaque ?? labelCode;
  if (plaqueText) {
    const halfPW = directionPlaque ? (directionPlaque.length > 5 ? 0.62 : 0.44) : 0.28;
    drawM7Box3D(ctx, cam, lateralX - halfPW, lateralX + halfPW, 1.38, 1.76, sPos - 0.06, sPos + 0.06, '#070B12', '#1E293B', '#334155');
    const pFaceS = cam.camS < sPos ? sPos - 0.07 : sPos + 0.07;
    const alertLit = Boolean(directionPlaque) && aspect !== 'RED' && aspect !== 'VIOLET';
    drawM7TexturedQuadCross(ctx, cam, getM7PlaqueTexture(plaqueText, alertLit), pFaceS, lateralX - halfPW + 0.02, lateralX + halfPW - 0.02, 1.4, 1.74, 1);
  }
}

/**
 * Rame complète MF 77 3D (5 caisses 3D, bogies 3D, coffres ventilation 3D, portes coulissantes décalées sans Z-fighting, attelage Scharfenberg 3D).
 */
export function drawMf77FullTrain3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  frontS: number,
  centerX: number,
  movingPositiveS: boolean,
  destinationLabel: string,
  headlightsOn: boolean,
  doorOpenFrac = 0
) {
  const carCount = 5;
  const carLen = 15.1;
  const gapLen = 0.4;
  const halfWWaist = 1.23;
  const halfWBase = 1.15;
  const halfWTop = 1.09;
  const yBot = 0.42;
  const yJade = 1.28;
  const yWinBot = 1.48;
  const yWinTop = 2.66;
  const yRoofSide = 3.18;
  const yRoofTop = 3.46;

  const carIndices = [0, 1, 2, 3, 4].map((idx) => {
    const sA = movingPositiveS ? frontS - idx * (carLen + gapLen) : frontS + idx * (carLen + gapLen);
    const sB = movingPositiveS ? sA - carLen : sA + carLen;
    const midS = (sA + sB) * 0.5;
    return { idx, sMin: Math.min(sA, sB), sMax: Math.max(sA, sB), dist: Math.abs(midS - cam.camS) };
  });
  carIndices.sort((a, b) => b.dist - a.dist);

  for (const car of carIndices) {
    if (car.sMax < cam.camS + 0.4 || car.sMin > cam.camS + 380) continue;
    const sNear = Math.max(cam.camS + 0.5, car.sMin);
    const sFar = car.sMax;

    // 1. Bogies 3D à suspension pneumatique sous caisse
    for (const bPos of [sNear + 2.4, sFar - 2.4]) {
      if (bPos - cam.camS > 0.8 && bPos - cam.camS < 210) {
        drawM7Box3D(
          ctx,
          cam,
          centerX - 0.96,
          centerX + 0.96,
          0.14,
          0.42,
          bPos - 1.05,
          bPos + 1.05,
          '#090D12',
          '#111827',
          '#1E293B'
        );
      }
    }

    // 2. Flanc visible côté caméra subdivisé par baies pour suivre les courbes sans déformation
    const sideSign: -1 | 1 = centerX < cam.camX ? 1 : -1;
    const wx = centerX + sideSign * halfWWaist;
    const winX = wx + sideSign * 0.009;
    const bayBounds = [0, 0.25, 0.5, 0.75, 1];
    for (let b = 0; b < 4; b++) {
      const bsA = Math.max(sNear, car.sMin + bayBounds[b] * carLen);
      const bsB = Math.min(sFar, car.sMin + bayBounds[b + 1] * carLen);
      if (bsB - bsA < 0.12) continue;

      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(centerX + sideSign * halfWBase, yBot, bsA),
          cam.projectRaw(centerX + sideSign * halfWBase, yBot, bsB),
          cam.projectRaw(wx, yJade, bsB),
          cam.projectRaw(wx, yJade, bsA),
        ],
        M7_COLORS.jadeGreen
      );
      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wx, yJade, bsA),
          cam.projectRaw(wx, yJade, bsB),
          cam.projectRaw(centerX + sideSign * halfWTop, yRoofSide, bsB),
          cam.projectRaw(centerX + sideSign * halfWTop, yRoofSide, bsA),
        ],
        M7_COLORS.bodyWhite
      );
    }

    // Baies vitrées encadrées (entre les portes et aux extrémités) avec intérieur éclairé LED T8
    const doorCenters = [0, 1, 2].map((d) => car.sMin + (d + 0.5) * (carLen / 3));
    const doorHalf = 0.72;
    const winIntervals: [number, number][] = [
      [car.sMin + 0.45, doorCenters[0] - doorHalf - 0.22],
      [doorCenters[0] + doorHalf + 0.22, doorCenters[1] - doorHalf - 0.22],
      [doorCenters[1] + doorHalf + 0.22, doorCenters[2] - doorHalf - 0.22],
      [doorCenters[2] + doorHalf + 0.22, car.sMax - 0.45],
    ];
    for (const [wA0, wB0] of winIntervals) {
      const wA = Math.max(sNear + 0.08, wA0);
      const wB = Math.min(sFar - 0.08, wB0);
      if (wB - wA < 0.28) continue;
      // Cadre noir caoutchouc fin
      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(winX, yWinBot, wA),
          cam.projectRaw(winX, yWinBot, wB),
          cam.projectRaw(winX, yWinTop, wB),
          cam.projectRaw(winX, yWinTop, wA),
        ],
        '#1E293B'
      );
      // Vitrage teinté + éclairage intérieur visible (partie haute claire + assise basse)
      const glassX = wx + sideSign * 0.013;
      drawM7ClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(glassX, yWinBot + 0.07, wA + 0.07),
          cam.projectRaw(glassX, yWinBot + 0.07, wB - 0.07),
          cam.projectRaw(glassX, yWinTop - 0.07, wB - 0.07),
          cam.projectRaw(glassX, yWinTop - 0.07, wA + 0.07),
        ],
        '#334155'
      );
      if (wB - wA > 0.7) {
        const innerX = wx + sideSign * 0.015;
        drawM7ClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(innerX, yWinTop - 0.36, wA + 0.14),
            cam.projectRaw(innerX, yWinTop - 0.36, wB - 0.14),
            cam.projectRaw(innerX, yWinTop - 0.11, wB - 0.14),
            cam.projectRaw(innerX, yWinTop - 0.11, wA + 0.14),
          ],
          'rgba(226, 232, 240, 0.35)'
        );
      }
      // Montant central vertical sur les grandes baies
      if (wB - wA > 1.8) {
        const wMid = (wA + wB) * 0.5;
        const mulX = wx + sideSign * 0.016;
        drawM7ClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(mulX, yWinBot, wMid - 0.06),
            cam.projectRaw(mulX, yWinBot, wMid + 0.06),
            cam.projectRaw(mulX, yWinTop, wMid + 0.06),
            cam.projectRaw(mulX, yWinTop, wMid - 0.06),
          ],
          M7_COLORS.bodyWhite
        );
      }
    }

    // 3 paires de portes louvoyantes-coulissantes MF 77 (bas vert jade + haut blanc + hublots vitrés)
    for (let d = 0; d < 3; d++) {
      const dsMid = doorCenters[d];
      if (dsMid < sNear + 0.55 || dsMid > sFar - 0.55) continue;
      const dHalf = doorHalf;
      const slideGap = doorOpenFrac * 0.52;
      const doorBaseX = wx + sideSign * 0.018;

      const drawDoorLeaf = (lA: number, lB: number, lX: number) => {
        if (lB - lA < 0.12) return;
        drawM7ClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(lX, yBot + 0.06, lA),
            cam.projectRaw(lX, yBot + 0.06, lB),
            cam.projectRaw(lX, yJade, lB),
            cam.projectRaw(lX, yJade, lA),
          ],
          M7_COLORS.jadeGreen,
          '#064E3B',
          0.6
        );
        drawM7ClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(lX, yJade, lA),
            cam.projectRaw(lX, yJade, lB),
            cam.projectRaw(lX, yWinTop + 0.08, lB),
            cam.projectRaw(lX, yWinTop + 0.08, lA),
          ],
          '#E2E8F0',
          '#475569',
          0.6
        );
        // Vitre verticale de vantail MF 77
        const lPad = (lB - lA) * 0.22;
        if (lB - lA - lPad * 2 > 0.1) {
          const vgX = lX + sideSign * 0.005;
          drawM7ClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(vgX, 1.54, lA + lPad),
              cam.projectRaw(vgX, 1.54, lB - lPad),
              cam.projectRaw(vgX, 2.52, lB - lPad),
              cam.projectRaw(vgX, 2.52, lA + lPad),
            ],
            '#334155',
            '#1E293B',
            0.5
          );
        }
      };

      if (doorOpenFrac > 0.08) {
        // Baie intérieure éclairée LED T8 visible quand la porte s'ouvre
        drawM7ClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(doorBaseX, yBot + 0.08, dsMid - dHalf),
            cam.projectRaw(doorBaseX, yBot + 0.08, dsMid + dHalf),
            cam.projectRaw(doorBaseX, yWinTop + 0.06, dsMid + dHalf),
            cam.projectRaw(doorBaseX, yWinTop + 0.06, dsMid - dHalf),
          ],
          '#0F172A'
        );
        const innerGlowX = doorBaseX + sideSign * 0.006;
        drawM7ClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(innerGlowX, yBot + 0.12, dsMid - slideGap),
            cam.projectRaw(innerGlowX, yBot + 0.12, dsMid + slideGap),
            cam.projectRaw(innerGlowX, yWinTop + 0.02, dsMid + slideGap),
            cam.projectRaw(innerGlowX, yWinTop + 0.02, dsMid - slideGap),
          ],
          '#E2E8F0'
        );
        // Vantaux ouverts coulissés de part et d'autre (décalés +0,035 m)
        const leafX = wx + sideSign * 0.036;
        drawDoorLeaf(dsMid - dHalf - slideGap * 0.7, dsMid - slideGap, leafX);
        drawDoorLeaf(dsMid + slideGap, dsMid + dHalf + slideGap * 0.7, leafX);
      } else {
        drawDoorLeaf(dsMid - dHalf, dsMid - 0.02, doorBaseX);
        drawDoorLeaf(dsMid + 0.02, dsMid + dHalf, doorBaseX);
        // Bouton vert ouverture voyageurs décalé +0,028 m
        drawM7Box3D(
          ctx,
          cam,
          wx + sideSign * 0.025,
          wx + sideSign * 0.04,
          1.28,
          1.36,
          dsMid - 0.04,
          dsMid + 0.04,
          '#22C55E',
          '#22C55E',
          '#16A34A'
        );
      }
    }

    // 3. Toit arrondi 3D + coffres ventilation forcée en saillie sur toit
    drawM7ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfWTop, yRoofSide, sNear),
        cam.projectRaw(centerX - halfWTop, yRoofSide, sFar),
        cam.projectRaw(centerX, yRoofTop, sFar),
        cam.projectRaw(centerX, yRoofTop, sNear),
      ],
      '#CBD5E1'
    );
    drawM7ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX, yRoofTop, sNear),
        cam.projectRaw(centerX, yRoofTop, sFar),
        cam.projectRaw(centerX + halfWTop, yRoofSide, sFar),
        cam.projectRaw(centerX + halfWTop, yRoofSide, sNear),
      ],
      '#94A3B8'
    );
    if (sFar - sNear > 4) {
      const midCarS = (sNear + sFar) * 0.5;
      drawM7Box3D(
        ctx,
        cam,
        centerX - 0.62,
        centerX + 0.62,
        yRoofTop - 0.08,
        yRoofTop + 0.16,
        midCarS - 1.6,
        midCarS + 1.6,
        '#475569',
        '#64748B',
        '#94A3B8'
      );
    }

    // 4. Soufflet d'intercirculation 3D entre voitures
    if (car.idx < carCount - 1) {
      const gapS = movingPositiveS ? car.sMin : car.sMax;
      if (gapS - cam.camS > 0.8 && gapS - cam.camS < 220) {
        drawM7Box3D(
          ctx,
          cam,
          centerX - 0.96,
          centerX + 0.96,
          yBot + 0.12,
          yRoofSide - 0.1,
          gapS - gapLen * 0.45,
          gapS + gapLen * 0.45,
          '#111827',
          '#1E293B',
          '#1E293B'
        );
      }
    }
  }

  // 5. Face avant/arrière la plus proche de la caméra
  const faceS = movingPositiveS ? frontS - (carCount * carLen + (carCount - 1) * gapLen) : frontS;
  if (faceS > cam.camS + 0.8 && faceS < cam.camS + 225) {
    drawMf77EndMask3D(
      ctx,
      cam,
      faceS,
      centerX,
      !movingPositiveS,
      destinationLabel,
      headlightsOn
    );
  }
}

export function drawMf77EndMask3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  noseS: number,
  centerX: number,
  facingCamera: boolean,
  destinationLabel: string,
  headlightsOn: boolean
) {
  const halfWBot = 1.15;
  const halfWWaist = 1.24;
  const halfWTop = 1.1;

  // Carrosserie blanche profil galbé en 3D clippée
  drawM7ClippedQuad(
    ctx,
    cam,
    [
      cam.projectRaw(centerX - halfWBot, 0.42, noseS),
      cam.projectRaw(centerX + halfWBot, 0.42, noseS),
      cam.projectRaw(centerX + halfWWaist, 1.85, noseS),
      cam.projectRaw(centerX - halfWWaist, 1.85, noseS),
    ],
    M7_COLORS.bodyWhite,
    '#64748B',
    0.7
  );
  drawM7ClippedQuad(
    ctx,
    cam,
    [
      cam.projectRaw(centerX - halfWWaist, 1.85, noseS),
      cam.projectRaw(centerX + halfWWaist, 1.85, noseS),
      cam.projectRaw(centerX + halfWTop, 3.22, noseS),
      cam.projectRaw(centerX - halfWTop, 3.22, noseS),
    ],
    M7_COLORS.bodyWhite,
    '#64748B',
    0.7
  );
  drawM7ClippedQuad(
    ctx,
    cam,
    [
      cam.projectRaw(centerX - halfWTop, 3.22, noseS),
      cam.projectRaw(centerX + halfWTop, 3.22, noseS),
      cam.projectRaw(centerX, 3.46, noseS),
    ],
    '#CBD5E1'
  );

  // Bande vert jade décalée de 0,012 m devant le tablier (zéro Z-fighting)
  const dirSign = cam.camS < noseS ? -1 : 1;
  const jadeS = noseS + dirSign * 0.012;
  drawM7ClippedQuad(
    ctx,
    cam,
    [
      cam.projectRaw(centerX - halfWBot, 0.42, jadeS),
      cam.projectRaw(centerX + halfWBot, 0.42, jadeS),
      cam.projectRaw(centerX + halfWBot + 0.04, 1.28, jadeS),
      cam.projectRaw(centerX - halfWBot - 0.04, 1.28, jadeS),
    ],
    M7_COLORS.jadeGreen
  );

  // Attelage Scharfenberg 3D saillant devant le tablier
  drawM7Box3D(
    ctx,
    cam,
    centerX - 0.19,
    centerX + 0.19,
    0.46,
    0.66,
    noseS,
    noseS + dirSign * 0.34,
    '#0F172A',
    '#1E293B',
    '#334155'
  );

  // Masque frontal noir + pare-brise décalé +0,014 m + girouette 3D
  const maskS = noseS + dirSign * 0.014;
  drawM7ClippedQuad(
    ctx,
    cam,
    [
      cam.projectRaw(centerX - 0.96, 1.54, maskS),
      cam.projectRaw(centerX + 0.96, 1.54, maskS),
      cam.projectRaw(centerX + 0.96, 2.75, maskS),
      cam.projectRaw(centerX - 0.96, 2.75, maskS),
    ],
    M7_COLORS.maskBlack
  );
  const glassS = noseS + dirSign * 0.022;
  drawM7ClippedQuad(
    ctx,
    cam,
    [
      cam.projectRaw(centerX - 0.82, 1.72, glassS),
      cam.projectRaw(centerX + 0.82, 1.72, glassS),
      cam.projectRaw(centerX + 0.82, 2.46, glassS),
      cam.projectRaw(centerX - 0.82, 2.46, glassS),
    ],
    'rgba(56, 189, 248, 0.24)'
  );
  drawM7TexturedQuadCross(
    ctx,
    cam,
    getMf77GirouetteTexture(destinationLabel),
    glassS,
    centerX - 0.72,
    centerX + 0.72,
    2.49,
    2.72,
    2
  );

  // Phares avant / feux rouges arrière 3D + pastille rose 7
  const lightCol = facingCamera ? (headlightsOn ? '#FEF9C3' : '#CBD5E1') : '#EF4444';
  for (const lx of [centerX - 0.78, centerX + 0.78]) {
    ctx.save();
    ctx.shadowColor = lightCol;
    ctx.shadowBlur = 12;
    drawM7DiscCross3D(ctx, cam, lx, 0.96, maskS + dirSign * 0.01, 0.13, lightCol);
    ctx.restore();
  }
  drawM7DiscCross3D(ctx, cam, centerX, 1.38, maskS + dirSign * 0.01, 0.14, M7_COLORS.linePink, '#0F172A');
}

export interface Mf77InteriorOptions {
  leftDoorOpen?: number;
  rightDoorOpen?: number;
  inStation?: boolean;
  speedKmh?: number;
  timeMs?: number;
  yaw?: number;
}

/**
 * Aménagement intérieur complet MF 77 rénové IDFM :
 * - Plafond résille métallique + bandeaux LED T8
 * - Parois galbées blanches & baies vitrées (vue quai/tunnel)
 * - Portes coulissantes animées gauche/droite (bas vert jade, haut blanc, vitres, joint, bouton vert, seuil)
 * - Banquettes & coins salons IDFM bleu/jade avec ossatures acier et accoudoirs
 * - Barres de maintien verticales inox, mains courantes horizontales jaunes & poignées
 * - Intercirculation soufflet & bandeau ASVA rose Ligne 7
 */
export function drawMf77InteriorBanner(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  nextStationName: string,
  destinationLabel: string,
  opts: Mf77InteriorOptions = {}
) {
  const leftOpen = Math.max(0, Math.min(1, opts.leftDoorOpen ?? 0));
  const rightOpen = Math.max(0, Math.min(1, opts.rightDoorOpen ?? 0));
  const inStation = opts.inStation ?? true;
  const speedKmh = opts.speedKmh ?? 0;
  const timeMs = opts.timeMs ?? 0;
  const panPx = Math.max(-140, Math.min(140, Math.sin(opts.yaw ?? 0) * 65));

  ctx.save();
  const ceilH = Math.round(height * 0.145);
  const floorY = Math.round(height * 0.86);
  const wallTopY = ceilH;
  const sideW = Math.round(width * 0.21);

  // 1. Parois latérales galbées MF 77 (blanc perle intérieur) avec légère perspective
  const drawSideWall = (isRight: boolean) => {
    const openFrac = isRight ? rightOpen : leftOpen;
    const xOuter = isRight ? width : 0;
    const xInner = isRight ? width - sideW + panPx * 0.25 : sideW + panPx * 0.25;
    const xDir = isRight ? -1 : 1;

    // Coque paroi intérieure
    const wallGrad = ctx.createLinearGradient(xOuter, 0, xInner, 0);
    wallGrad.addColorStop(0, '#CBD5E1');
    wallGrad.addColorStop(0.55, '#E2E8F0');
    wallGrad.addColorStop(1, '#94A3B8');
    ctx.fillStyle = wallGrad;
    ctx.beginPath();
    ctx.moveTo(xOuter, wallTopY - 8);
    ctx.lineTo(xInner, wallTopY + height * 0.08);
    ctx.lineTo(xInner, floorY - height * 0.06);
    ctx.lineTo(xOuter, floorY + height * 0.08);
    ctx.closePath();
    ctx.fill();

    // Plinthe basse vert jade IDFM
    ctx.fillStyle = M7_COLORS.jadeDark;
    ctx.beginPath();
    ctx.moveTo(xOuter, floorY - height * 0.02);
    ctx.lineTo(xInner, floorY - height * 0.075);
    ctx.lineTo(xInner, floorY - height * 0.055);
    ctx.lineTo(xOuter, floorY + height * 0.08);
    ctx.closePath();
    ctx.fill();

    // Baie vitrée avant (vue quai blanc carrelé / tunnel sombre animé)
    const winX0 = xOuter + xDir * (sideW * 0.08);
    const winX1 = xOuter + xDir * (sideW * 0.42);
    const wxMin = Math.min(winX0, winX1);
    const wxW = Math.abs(winX1 - winX0);
    const wy = wallTopY + height * 0.14;
    const wh = height * 0.34;
    ctx.fillStyle = inStation ? '#E2E8F0' : '#090D16';
    ctx.fillRect(wxMin, wy, wxW, wh);
    if (inStation) {
      // Carrelage quai biseauté stylisé
      ctx.fillStyle = '#CBD5E1';
      ctx.fillRect(wxMin, wy + wh * 0.62, wxW, wh * 0.38);
      ctx.strokeStyle = 'rgba(100,116,139,0.28)';
      ctx.lineWidth = 1;
      for (let ty = wy + 12; ty < wy + wh; ty += 16) {
        ctx.beginPath();
        ctx.moveTo(wxMin, ty);
        ctx.lineTo(wxMin + wxW, ty);
        ctx.stroke();
      }
      // Bandeau rose station visible par la vitre
      ctx.fillStyle = M7_COLORS.linePink;
      ctx.fillRect(wxMin, wy + wh * 0.34, wxW, 6);
    } else {
      // Défilement néons tunnel
      const scroll = ((timeMs * 0.08 * Math.max(8, speedKmh)) % 90) - 45;
      ctx.fillStyle = 'rgba(253, 224, 71, 0.38)';
      ctx.fillRect(wxMin + ((scroll + wxW) % wxW) * 0.6, wy + 16, 18, 5);
    }
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.strokeRect(wxMin, wy, wxW, wh);

    // 2. PORTE COULISSANTE INTÉRIEURE MF 77 (double vantail bas vert jade, haut blanc, vitres, joint & bouton vert)
    const doorX0 = xOuter + xDir * (sideW * 0.48);
    const doorX1 = xOuter + xDir * (sideW * 0.94);
    const dxMin = Math.min(doorX0, doorX1);
    const doorW = Math.abs(doorX1 - doorX0);
    const dyTop = wallTopY + height * 0.08;
    const dyBot = floorY - height * 0.04;
    const doorH = dyBot - dyTop;
    const leafW = doorW * 0.49;
    const slidePx = openFrac * leafW * 0.88;

    // Ouverture / quai visible derrière les vantaux
    ctx.fillStyle = inStation ? '#CBD5E1' : '#05080F';
    ctx.fillRect(dxMin, dyTop, doorW, doorH);
    if (inStation && openFrac > 0.04) {
      ctx.fillStyle = '#64748B';
      ctx.fillRect(dxMin, dyBot - doorH * 0.14, doorW, doorH * 0.14);
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(dxMin, dyBot - doorH * 0.15, doorW, 4);
    }

    // Seuil alu anti-dérapant
    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(dxMin - 2, dyBot - 6, doorW + 4, 8);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    for (let sx = dxMin; sx < dxMin + doorW; sx += 7) {
      ctx.beginPath();
      ctx.moveTo(sx, dyBot - 5);
      ctx.lineTo(sx, dyBot + 1);
      ctx.stroke();
    }

    // Clip vantaux dans l'embrasure
    ctx.save();
    ctx.beginPath();
    ctx.rect(dxMin - 4, dyTop, doorW + 8, doorH);
    ctx.clip();

    const drawLeaf = (lx: number, isLeftLeaf: boolean) => {
      // Haut blanc MF 77
      ctx.fillStyle = '#F1F5F9';
      ctx.fillRect(lx, dyTop, leafW, doorH * 0.56);
      // Bas vert jade IDFM
      ctx.fillStyle = M7_COLORS.jadeGreen;
      ctx.fillRect(lx, dyTop + doorH * 0.56, leafW, doorH * 0.44);
      // Vitre verticale arrondie
      const gx = lx + leafW * 0.16;
      const gy = dyTop + doorH * 0.08;
      const gw = leafW * 0.68;
      const gh = doorH * 0.42;
      ctx.fillStyle = inStation ? '#E2E8F0' : '#0B1120';
      ctx.beginPath();
      ctx.roundRect(gx, gy, gw, gh, 4);
      ctx.fill();
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      // Joint caoutchouc noir épais côté fermeture
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(isLeftLeaf ? lx + leafW - 4 : lx, dyTop, 4, doorH);
      // Bouton d'ouverture vert IDFM lumineux
      const bx = isLeftLeaf ? lx + leafW - 11 : lx + 11;
      const by = dyTop + doorH * 0.58;
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(bx, by, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = openFrac > 0.2 ? '#4ADE80' : '#22C55E';
      ctx.beginPath();
      ctx.arc(bx, by, 3.6, 0, Math.PI * 2);
      ctx.fill();
    };

    drawLeaf(dxMin - slidePx, true);
    drawLeaf(dxMin + doorW - leafW + slidePx, false);
    ctx.restore();

    // Encadrement porte inox
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 3;
    ctx.strokeRect(dxMin, dyTop, doorW, doorH);

    // 3. COINS SALONS & BANQUETTES IDFM (assises bleues/jade, dossiers galbés, armatures inox)
    const seatTop = height * 0.68;
    const seatW = sideW * 0.72;
    const seatBaseX = isRight ? width - seatW - 8 : 8;
    // Ombre au sol sous la banquette
    ctx.fillStyle = 'rgba(2, 6, 23, 0.45)';
    ctx.fillRect(seatBaseX, height * 0.87, seatW, 12);
    // Pied / coffre métallique
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(seatBaseX + 6, seatTop + height * 0.11, seatW - 12, height * 0.085);
    // Dossier galbé bleu IDFM
    ctx.fillStyle = '#1E3A8A';
    ctx.beginPath();
    ctx.roundRect(seatBaseX, seatTop - 16, seatW, height * 0.125, 10);
    ctx.fill();
    // Motif tissu moucheté discret
    ctx.fillStyle = 'rgba(147, 197, 253, 0.22)';
    for (let px = seatBaseX + 12; px < seatBaseX + seatW - 10; px += 18) {
      ctx.fillRect(px, seatTop - 6, 6, 4);
      ctx.fillRect(px + 6, seatTop + 10, 6, 4);
    }
    // Assise épaisse + bande vert jade avant
    ctx.fillStyle = '#1D4ED8';
    ctx.beginPath();
    ctx.roundRect(seatBaseX - 2, seatTop + height * 0.075, seatW + 4, height * 0.062, 8);
    ctx.fill();
    ctx.fillStyle = M7_COLORS.jadeGreen;
    ctx.fillRect(seatBaseX + 2, seatTop + height * 0.125, seatW - 4, 6);
    // Accoudoir / séparateur latéral inox
    const armX = isRight ? seatBaseX - 4 : seatBaseX + seatW - 2;
    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(armX, seatTop + 2, 6, height * 0.13);

    // 4. Barres de maintien verticales inox + poignées jaunes (près des portes & coins salons)
    const poleXs = [
      xOuter + xDir * (sideW * 0.46),
      xOuter + xDir * (sideW * 0.98),
    ];
    for (let p = 0; p < poleXs.length; p++) {
      const px = poleXs[p];
      const pg = ctx.createLinearGradient(px - 4, 0, px + 4, 0);
      pg.addColorStop(0, '#64748B');
      pg.addColorStop(0.4, '#F8FAFC');
      pg.addColorStop(1, '#475569');
      ctx.fillStyle = pg;
      ctx.fillRect(px - 3.5, ceilH, 7, height - ceilH);
      // Support plafond / main courante jaune IDFM
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(px - 6, ceilH + height * 0.08, 12, 8);
    }
  };

  drawSideWall(false);
  drawSideWall(true);

  // 5. Mains courantes horizontales jaunes & sangles suspendues sous plafond
  const railY = ceilH + Math.round(height * 0.085);
  for (const r of [
    { x0: width * 0.19, x1: width * 0.4 },
    { x0: width * 0.6, x1: width * 0.81 },
  ]) {
    ctx.fillStyle = '#EAB308';
    ctx.fillRect(r.x0, railY - 3, r.x1 - r.x0, 6);
    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(r.x0, railY - 2, r.x1 - r.x0, 2);
    // Poignées suspendues
    for (const frac of [0.28, 0.72]) {
      const hx = r.x0 + (r.x1 - r.x0) * frac;
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hx, railY + 3);
      ctx.lineTo(hx, railY + 24);
      ctx.stroke();
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(hx, railY + 31, 7, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // 6. Plafond résille métallique MF 77 rénové + tubes LED T8
  ctx.fillStyle = 'rgba(26, 35, 48, 0.94)';
  ctx.fillRect(0, 0, width, ceilH);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = 1;
  for (let x = -ceilH; x < width + ceilH; x += 18) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + ceilH * 0.85, ceilH);
    ctx.moveTo(x + ceilH * 0.85, 0);
    ctx.lineTo(x, ceilH);
    ctx.stroke();
  }
  ctx.fillStyle = '#F8FAFC';
  ctx.shadowColor = '#E0F2FE';
  ctx.shadowBlur = 12;
  ctx.fillRect(width * 0.08, ceilH * 0.34, width * 0.25, 7);
  ctx.fillRect(width * 0.67, ceilH * 0.34, width * 0.25, 7);
  ctx.shadowBlur = 0;

  // 7. Bandeau lumineux ASVA rose Ligne 7
  const bw = Math.min(410, width * 0.44);
  const bh = Math.max(38, ceilH * 0.56);
  const bx = (width - bw) * 0.5;
  const by = (ceilH - bh) * 0.5;
  ctx.fillStyle = '#090D16';
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, 7);
  ctx.fill();
  ctx.strokeStyle = M7_COLORS.linePink;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.fillStyle = M7_COLORS.linePink;
  ctx.beginPath();
  ctx.arc(bx + bh * 0.52, by + bh * 0.5, bh * 0.32, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0F172A';
  ctx.font = `900 ${Math.round(bh * 0.4)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('7', bx + bh * 0.52, by + bh * 0.52);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${Math.round(bh * 0.3)}px sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText(`→ ${destinationLabel.slice(0, 24)}`, bx + bh * 0.98, by + bh * 0.34);
  ctx.fillStyle = '#FBCFE8';
  ctx.font = `600 ${Math.round(bh * 0.24)}px sans-serif`;
  ctx.fillText(`Prochain arrêt : ${nextStationName.slice(0, 24)}`, bx + bh * 0.98, by + bh * 0.7);
  ctx.restore();
}
