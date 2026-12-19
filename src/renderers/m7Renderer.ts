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

const m7SignCache = new Map<string, HTMLCanvasElement>();

function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Plaque nominative émaillée bleue RATP de station avec bordure blanche et badge rose ligne 7.
 */
export function getM7StationSignTexture(
  stationName: string,
  subtitle?: string,
  connections: string[] = []
): HTMLCanvasElement {
  const key = `m7v2|${stationName}|${subtitle ?? ''}|${connections.join(',')}`;
  const cached = m7SignCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 560;
  canvas.height = 148;
  const c = canvas.getContext('2d')!;

  c.fillStyle = '#FFFFFF';
  c.fillRect(0, 0, 560, 148);
  c.fillStyle = M7_COLORS.ratpBlue;
  c.fillRect(8, 8, 544, 132);
  c.strokeStyle = '#93C5FD';
  c.lineWidth = 2;
  c.strokeRect(12, 12, 536, 124);

  // Pastille ligne 7
  c.fillStyle = M7_COLORS.linePink;
  c.beginPath();
  c.arc(62, 68, 30, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#0F172A';
  c.font = '900 38px sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('7', 62, 70);

  // Nom de la station
  c.fillStyle = '#FFFFFF';
  const fontSize = stationName.length > 28 ? 25 : stationName.length > 20 ? 31 : 38;
  c.font = `700 ${fontSize}px sans-serif`;
  c.textAlign = 'center';
  c.fillText(stationName, 315, subtitle || connections.length > 0 ? 54 : 74, 420);

  // Badges de correspondance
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

  m7SignCache.set(key, canvas);
  return canvas;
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

/**
 * Fond tunnel très sombre vs halo clair en station (contraste réaliste métro).
 */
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
    // Double cône de phares cabine éclairant le fond du tunnel sombre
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
 * Dessine une tranche de tunnel/station STRICTEMENT ancrée sur des multiples monde de s.
 * Aucun scintillement ni glissement des parois, lumières, joints de carrelage ou cailloux.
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

  // Dimensions transversales (station ouverte pour les DEUX quais!)
  const wallLeftX = stHit
    ? M7_OPPOSITE_TRACK_OFFSET_M - 4.55
    : isBifurcZone
      ? M7_OPPOSITE_TRACK_OFFSET_M - 6.8
      : M7_OPPOSITE_TRACK_OFFSET_M - 2.05;
  const wallRightX = stHit
    ? 4.55
    : isBifurcZone || nearChoisy
      ? 6.2
      : 2.05;
  const wallH = stHit ? 4.85 : isBifurcZone ? 4.85 : 3.95;
  const archTopY = stHit ? 6.45 : isBifurcZone ? 5.75 : 4.7;
  const midX = (wallLeftX + wallRightX) * 0.5;
  const style: 'VAULT' | 'BOX' = stHit ? stHit.style : isBifurcZone ? 'BOX' : 'VAULT';

  const p0BL = cam.project(wallLeftX, 0, s0);
  const p1BL = cam.project(wallLeftX, 0, s1);
  const p0BR = cam.project(wallRightX, 0, s0);
  const p1BR = cam.project(wallRightX, 0, s1);
  const p0TL = cam.project(wallLeftX, wallH, s0);
  const p1TL = cam.project(wallLeftX, wallH, s1);
  const p0TR = cam.project(wallRightX, wallH, s0);
  const p1TR = cam.project(wallRightX, wallH, s1);
  const p0C = cam.project(midX, archTopY, s0);
  const p1C = cam.project(midX, archTopY, s1);

  if (!p0BL || !p1BL || !p0BR || !p1BR || !p0TL || !p1TL || !p0TR || !p1TR || !p0C || !p1C) {
    return;
  }

  const distM = Math.max(0, p0BL.rz);
  // Facteur de luminosité : station lumineuse, tunnel très sombre (éclairé par les phares à courte portée!)
  const headLit = !stHit && headlightsOn ? Math.max(0, 1 - distM / 78) * 0.42 : 0;
  const sliceIdx = Math.floor(s0 / 6);
  const rib = sliceIdx % 2 === 0;

  // --- A. MURS & VOÛTE ---
  if (stHit) {
    const pal = getStationPalette(stHit.scenery);
    const stFade = Math.max(0.45, Math.min(1, 1 - distM / 250));

    // Parois blanches / thématiques
    ctx.globalAlpha = stFade;
    ctx.fillStyle = rib ? pal.wall : pal.vault;
    ctx.beginPath();
    ctx.moveTo(p0BL.x, p0BL.y);
    ctx.lineTo(p1BL.x, p1BL.y);
    ctx.lineTo(p1TL.x, p1TL.y);
    ctx.lineTo(p0TL.x, p0TL.y);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(p0BR.x, p0BR.y);
    ctx.lineTo(p1BR.x, p1BR.y);
    ctx.lineTo(p1TR.x, p1TR.y);
    ctx.lineTo(p0TR.x, p0TR.y);
    ctx.closePath();
    ctx.fill();

    // Voûte en berceau ou plafond cadre béton
    ctx.fillStyle = pal.vault;
    ctx.beginPath();
    if (style === 'VAULT') {
      ctx.moveTo(p0TL.x, p0TL.y);
      ctx.lineTo(p1TL.x, p1TL.y);
      ctx.lineTo(p1C.x, p1C.y);
      ctx.lineTo(p1TR.x, p1TR.y);
      ctx.lineTo(p0TR.x, p0TR.y);
      ctx.lineTo(p0C.x, p0C.y);
    } else {
      ctx.moveTo(p0TL.x, p0TL.y);
      ctx.lineTo(p1TL.x, p1TL.y);
      ctx.lineTo(p1TR.x, p1TR.y);
      ctx.lineTo(p0TR.x, p0TR.y);
    }
    ctx.closePath();
    ctx.fill();

    // Bandeau architectural continu SUR LES DEUX QUAI (gauche + droite!)
    for (const wx of [wallLeftX + 0.04, wallRightX - 0.04]) {
      const b0 = cam.project(wx, 2.25, s0);
      const b1 = cam.project(wx, 2.25, s1);
      const t0 = cam.project(wx, 2.75, s0);
      const t1 = cam.project(wx, 2.75, s1);
      if (b0 && b1 && t0 && t1) {
        ctx.fillStyle = pal.accent;
        ctx.beginPath();
        ctx.moveTo(b0.x, b0.y);
        ctx.lineTo(b1.x, b1.y);
        ctx.lineTo(t1.x, t1.y);
        ctx.lineTo(t0.x, t0.y);
        ctx.closePath();
        ctx.fill();
      }
      // Liseré rose ligne 7 au-dessus du bandeau
      const l0 = cam.project(wx, 2.77, s0);
      const l1 = cam.project(wx, 2.77, s1);
      if (l0 && l1) {
        ctx.strokeStyle = pal.trim;
        ctx.lineWidth = Math.max(1.2, l0.scale * 0.09);
        ctx.beginPath();
        ctx.moveTo(l0.x, l0.y);
        ctx.lineTo(l1.x, l1.y);
        ctx.stroke();
      }

      // Cadres publicitaires RATP encastrés tous les 18 m (ancrés monde!)
      if (sliceIdx % 3 === 1 && distM < 130) {
        const adX = wx + (wx > 0 ? -0.05 : 0.05);
        const a0 = cam.project(adX, 1.55, s0 + 1.0);
        const a1 = cam.project(adX, 1.55, s1 - 1.0);
        const a2 = cam.project(adX, 2.95, s1 - 1.0);
        const a3 = cam.project(adX, 2.95, s0 + 1.0);
        if (a0 && a1 && a2 && a3) {
          ctx.fillStyle = sliceIdx % 6 === 1 ? '#1E3A8A' : sliceIdx % 6 === 4 ? '#0F766E' : '#9A3412';
          ctx.beginPath();
          ctx.moveTo(a0.x, a0.y);
          ctx.lineTo(a1.x, a1.y);
          ctx.lineTo(a2.x, a2.y);
          ctx.lineTo(a3.x, a3.y);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#F8FAFC';
          ctx.lineWidth = Math.max(1, a0.scale * 0.05);
          ctx.stroke();
        }
      }
    }

    // Décors thématiques emblématiques
    if (stHit.scenery === 'M7_THEMATIC_PONT_NEUF' && sliceIdx % 2 === 0 && distM < 140) {
      for (const wx of [wallLeftX + 0.08, wallRightX - 0.08]) {
        const cp = cam.project(wx, 3.65, sMid);
        if (cp && cp.scale > 3) {
          const r = Math.min(26, cp.scale * 0.56);
          ctx.fillStyle = '#EAB308';
          ctx.strokeStyle = '#854D0E';
          ctx.lineWidth = Math.max(1, r * 0.14);
          ctx.beginPath();
          ctx.arc(cp.x, cp.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    } else if (stHit.scenery === 'M7_THEMATIC_CHAUSSEE') {
      const f0 = cam.project(midX - 2.6, archTopY - 0.25, s0);
      const f1 = cam.project(midX + 2.6, archTopY - 0.25, s1);
      if (f0 && f1) {
        ctx.fillStyle = rib ? 'rgba(29,78,216,0.42)' : 'rgba(185,28,28,0.36)';
        ctx.fillRect(
          Math.min(f0.x, f1.x),
          Math.min(f0.y, f1.y),
          Math.max(10, Math.abs(f1.x - f0.x)),
          Math.max(6, Math.abs(f1.y - f0.y) + 8)
        );
      }
    } else if (stHit.scenery === 'M7_THEMATIC_PLACE_ITALIE' && rib) {
      for (const wx of [wallLeftX + 0.06, wallRightX - 0.06]) {
        const m0 = cam.project(wx, 1.85, s0);
        const m1 = cam.project(wx, 1.85, s1);
        if (m0 && m1) {
          ctx.strokeStyle = sliceIdx % 4 === 0 ? '#0D9488' : '#EA580C';
          ctx.lineWidth = Math.max(2, m0.scale * 0.2);
          ctx.beginPath();
          ctx.moveTo(m0.x, m0.y);
          ctx.lineTo(m1.x, m1.y);
          ctx.stroke();
        }
      }
    }

    // Doubles rampes lumineuses LED T8 de plafond (éclairent vivement les deux quais!)
    for (const lx of [M7_OPPOSITE_TRACK_OFFSET_M - 1.8, 1.8]) {
      const l0 = cam.project(lx, archTopY - 0.28, s0);
      const l1 = cam.project(lx, archTopY - 0.28, s1);
      if (l0 && l1) {
        ctx.strokeStyle = 'rgba(240, 249, 255, 0.96)';
        ctx.lineWidth = Math.max(2, l0.scale * 0.22);
        ctx.beginPath();
        ctx.moveTo(l0.x, l0.y);
        ctx.lineTo(l1.x, l1.y);
        ctx.stroke();
      }
    }

    // Joints de voûte / nervures fixes monde
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p0BL.x, p0BL.y);
    ctx.lineTo(p0TL.x, p0TL.y);
    ctx.lineTo(p0C.x, p0C.y);
    ctx.lineTo(p0TR.x, p0TR.y);
    ctx.lineTo(p0BR.x, p0BR.y);
    ctx.stroke();
    ctx.globalAlpha = 1;
  } else {
    // --- TUNNEL SOMBRE (contrasté par rapport à la station lumineuse!) ---
    const tunnelDark = Math.max(0.18, Math.min(0.95, 1 - distM / 130 + headLit));
    const wallCol = isSeineZone
      ? rib ? '#0F151D' : '#141B25'
      : rib ? M7_COLORS.tunnelDarkA : M7_COLORS.tunnelDarkB;

    ctx.globalAlpha = tunnelDark;
    ctx.fillStyle = wallCol;
    ctx.beginPath();
    ctx.moveTo(p0BL.x, p0BL.y);
    ctx.lineTo(p1BL.x, p1BL.y);
    ctx.lineTo(p1TL.x, p1TL.y);
    ctx.lineTo(p0TL.x, p0TL.y);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(p0BR.x, p0BR.y);
    ctx.lineTo(p1BR.x, p1BR.y);
    ctx.lineTo(p1TR.x, p1TR.y);
    ctx.lineTo(p0TR.x, p0TR.y);
    ctx.closePath();
    ctx.fill();

    // Voûte tunnel très sombre
    ctx.fillStyle = rib ? '#080B10' : '#0B0F16';
    ctx.beginPath();
    ctx.moveTo(p0TL.x, p0TL.y);
    ctx.lineTo(p1TL.x, p1TL.y);
    ctx.lineTo(p1C.x, p1C.y);
    ctx.lineTo(p1TR.x, p1TR.y);
    ctx.lineTo(p0TR.x, p0TR.y);
    ctx.lineTo(p0C.x, p0C.y);
    ctx.closePath();
    ctx.fill();

    // Chemins de câbles latéraux continus (ancrés monde!)
    for (const cxOff of [wallLeftX + 0.08, wallRightX - 0.08]) {
      for (const cy of [1.4, 1.85, 2.25]) {
        const c0 = cam.project(cxOff, cy, s0);
        const c1 = cam.project(cxOff, cy, s1);
        if (c0 && c1 && distM < 95) {
          ctx.strokeStyle = '#252F3F';
          ctx.lineWidth = Math.max(0.8, c0.scale * 0.08);
          ctx.beginPath();
          ctx.moveTo(c0.x, c0.y);
          ctx.lineTo(c1.x, c1.y);
          ctx.stroke();
        }
      }
    }

    // Nervures structurelles en acier/fonte sous la Seine ou béton tous les 12 m
    if (sliceIdx % 2 === 0 && distM < 115) {
      ctx.strokeStyle = isSeineZone ? 'rgba(71, 85, 105, 0.55)' : 'rgba(30, 41, 59, 0.55)';
      ctx.lineWidth = Math.max(1, p0TR.scale * 0.12);
      ctx.beginPath();
      ctx.moveTo(p0BL.x, p0BL.y);
      ctx.lineTo(p0TL.x, p0TL.y);
      ctx.lineTo(p0C.x, p0C.y);
      ctx.lineTo(p0TR.x, p0TR.y);
      ctx.lineTo(p0BR.x, p0BR.y);
      ctx.stroke();
    }

    // Éclairages tunnel discrets tous les 24 m (ancrés sur s0 exactement!)
    if (sliceIdx % 4 === 0 && distM < 145) {
      const lmR = cam.project(wallRightX - 0.14, 3.05, s0);
      const lmL = cam.project(wallLeftX + 0.14, 3.05, s0);
      for (const lp of [lmR, lmL]) {
        if (!lp || lp.scale < 1.2) continue;
        const lr = lp.scale * 0.14;
        if (lr < 0.7) continue;
        ctx.fillStyle = 'rgba(253, 230, 138, 0.85)';
        ctx.shadowColor = 'rgba(251, 191, 36, 0.65)';
        ctx.shadowBlur = Math.min(18, lr * 2.1);
        ctx.beginPath();
        ctx.arc(lp.x, lp.y, lr, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }

    // Niche refuge de sécurité creusée dans le piédroit tous les 48 m (ancrée monde!)
    if (sliceIdx % 8 === 3 && distM < 95) {
      const refX = (sliceIdx % 16 === 3) ? wallRightX - 0.04 : wallLeftX + 0.04;
      const r0B = cam.project(refX, 0.05, s0 + 0.8);
      const r1B = cam.project(refX, 0.05, s1 - 0.8);
      const r1T = cam.project(refX, 2.05, s1 - 0.8);
      const r0T = cam.project(refX, 2.05, s0 + 0.8);
      if (r0B && r1B && r1T && r0T) {
        ctx.fillStyle = '#040609';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = Math.max(0.6, r0B.scale * 0.04);
        ctx.beginPath();
        ctx.moveTo(r0B.x, r0B.y);
        ctx.lineTo(r1B.x, r1B.y);
        ctx.lineTo(r1T.x, r1T.y);
        ctx.lineTo(r0T.x, r0T.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // Plaque hectométrique PK bleue/blanche RATP tous les 102 m (17 tranches * 6 m)
    if (sliceIdx % 17 === 0 && distM < 75) {
      const pPkBot = cam.project(wallRightX - 0.06, 1.55, s0);
      const pPkTop = cam.project(wallRightX - 0.06, 1.98, s0);
      if (pPkBot && pPkTop) {
        const ph = pPkBot.y - pPkTop.y;
        if (ph >= 3) {
          const pw = ph * 1.45;
          ctx.fillStyle = '#1E3A8A';
          ctx.fillRect(pPkTop.x - pw * 0.5, pPkTop.y, pw, ph);
          ctx.strokeStyle = '#E2E8F0';
          ctx.lineWidth = Math.max(0.5, ph * 0.08);
          ctx.strokeRect(pPkTop.x - pw * 0.5, pPkTop.y, pw, ph);
          if (ph >= 7) {
            ctx.fillStyle = '#FFFFFF';
            ctx.font = `700 ${Math.round(ph * 0.42)}px monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`PK${(Math.max(0, worldS) / 1000).toFixed(1)}`, pPkTop.x, pPkTop.y + ph * 0.5);
          }
        }
      }
    }

    // Boîtier rouge alarme / téléphone de tunnel tous les 60 m (10 tranches * 6 m)
    if (sliceIdx % 10 === 5 && distM < 85) {
      const fx = wallRightX - 0.06;
      const pFB = cam.project(fx, 1.32, s0 + 1.2);
      const pFT = cam.project(fx, 1.82, s0 + 1.2);
      if (pFB && pFT) {
        const fh = pFB.y - pFT.y;
        if (fh >= 3) {
          const fw = fh * 0.72;
          ctx.fillStyle = '#B91C1C';
          ctx.fillRect(pFT.x - fw * 0.5, pFT.y, fw, fh);
          ctx.strokeStyle = '#FECACA';
          ctx.lineWidth = Math.max(0.5, fh * 0.08);
          ctx.strokeRect(pFT.x - fw * 0.5, pFT.y, fw, fh);
          // Bande blanche croix secours
          if (fh >= 7) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(pFT.x - fw * 0.14, pFT.y + fh * 0.25, fw * 0.28, fh * 0.5);
            ctx.fillRect(pFT.x - fw * 0.3, pFT.y + fh * 0.42, fw * 0.6, fh * 0.16);
          }
        }
      }
    }

    // Plaque danger 750 V jaune occasionnelle (échelle 3D stricte)
    if (sliceIdx % 11 === 0 && distM < 65) {
      const pWarnB = cam.project(wallRightX - 0.08, 0.98, s0);
      const pWarnT = cam.project(wallRightX - 0.08, 1.32, s0);
      if (pWarnB && pWarnT) {
        const wh = pWarnB.y - pWarnT.y;
        if (wh >= 2.5) {
          const ww = wh * 1.3;
          ctx.fillStyle = '#FACC15';
          ctx.fillRect(pWarnT.x - ww * 0.5, pWarnT.y, ww, wh);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  // --- B. PLATEFORME DE BALLAST + CAILLOUX CONCASSÉS (strictement fixés au monde!) ---
  const bL = cam.project(M7_OPPOSITE_TRACK_OFFSET_M - 1.55, 0.0, s0);
  const bR = cam.project(1.55, 0.0, s0);
  const b1L = cam.project(M7_OPPOSITE_TRACK_OFFSET_M - 1.55, 0.0, s1);
  const b1R = cam.project(1.55, 0.0, s1);
  if (bL && bR && b1L && b1R) {
    ctx.fillStyle = stHit
      ? '#262D38'
      : headLit > 0.08
        ? '#222833'
        : M7_COLORS.ballastBase;
    ctx.beginPath();
    ctx.moveTo(bL.x, bL.y);
    ctx.lineTo(b1L.x, b1L.y);
    ctx.lineTo(b1R.x, b1R.y);
    ctx.lineTo(bR.x, bR.y);
    ctx.closePath();
    ctx.fill();
  }

  // Cailloux / ballast concassé (déterministes en coordonnées monde -> zéro glissement!)
  if (distM < 72) {
    const stoneCount = distM < 28 ? 16 : 8;
    for (let k = 0; k < stoneCount; k++) {
      const seed = sliceIdx * 97 + k * 31;
      const sx = M7_OPPOSITE_TRACK_OFFSET_M - 1.35 + hash01(seed + 1) * (1.35 - M7_OPPOSITE_TRACK_OFFSET_M + 1.35);
      const ss = s0 + hash01(seed + 2) * (s1 - s0);
      const sp = cam.project(sx, 0.015, ss);
      if (!sp || sp.scale < 4) continue;
      const sr = Math.max(1.2, Math.min(4.8, sp.scale * (0.045 + hash01(seed + 3) * 0.035)));
      const shade = hash01(seed + 4);
      ctx.fillStyle = shade > 0.65 ? '#525E70' : shade > 0.35 ? '#394352' : '#252C37';
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, sr * 1.25, sr * 0.72, hash01(seed + 5) * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Caniveau central entre les deux voies
  const midTrackX = M7_OPPOSITE_TRACK_OFFSET_M * 0.5;
  const dr0 = cam.project(midTrackX, 0.01, s0);
  const dr1 = cam.project(midTrackX, 0.01, s1);
  if (dr0 && dr1 && distM < 90) {
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = Math.max(1.2, dr0.scale * 0.24);
    ctx.beginPath();
    ctx.moveTo(dr0.x, dr0.y);
    ctx.lineTo(dr1.x, dr1.y);
    ctx.stroke();
  }

  // --- C. TRAVERSES (tous les 1,5 m fixes dans le monde!) + FIXATIONS + RAILS VIGNOLE ---
  for (let ts = s0; ts < s1; ts += 1.5) {
    if (ts - cam.camS < 1.2 || ts - cam.camS > 105) continue;
    for (const trackX of [0, M7_OPPOSITE_TRACK_OFFSET_M]) {
      const pTL = cam.project(trackX - 1.12, 0.025, ts);
      const pTR = cam.project(trackX + 1.12, 0.025, ts);
      if (!pTL || !pTR) continue;
      const thick = Math.max(1.2, Math.min(6.5, pTL.scale * 0.17));
      ctx.strokeStyle = stHit ? '#3F3A36' : '#2A2522';
      ctx.lineWidth = thick;
      ctx.beginPath();
      ctx.moveTo(pTL.x, pTL.y);
      ctx.lineTo(pTR.x, pTR.y);
      ctx.stroke();

      // Sellettes métalliques de fixation aux deux rails
      if (pTL.rz < 34) {
        for (const rOff of [-0.7175, 0.7175]) {
          const pp = cam.project(trackX + rOff, 0.032, ts);
          if (pp) {
            ctx.fillStyle = '#475569';
            const pw = Math.max(1.5, pp.scale * 0.09);
            ctx.fillRect(pp.x - pw * 0.5, pp.y - pw * 0.35, pw, pw * 0.7);
          }
        }
      }
    }
  }

  // Twin rails Vignole brillants + âme sombre (Voie 1 & Voie 2)
  for (const trackX of [0, M7_OPPOSITE_TRACK_OFFSET_M]) {
    for (const rOff of [-0.7175, 0.7175]) {
      const r0 = cam.project(trackX + rOff, 0.07, s0);
      const r1 = cam.project(trackX + rOff, 0.07, s1);
      if (!r0 || !r1) continue;
      // Âme sombre du rail
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = Math.max(1.8, r0.scale * 0.095);
      ctx.beginPath();
      ctx.moveTo(r0.x, r0.y + 1);
      ctx.lineTo(r1.x, r1.y + 1);
      ctx.stroke();
      // Champignon acier brillant (capte les phares en tunnel!)
      ctx.strokeStyle = stHit ? '#E2E8F0' : headLit > 0.05 ? '#FEF9C3' : '#94A3B8';
      ctx.lineWidth = Math.max(0.9, r0.scale * 0.048);
      ctx.beginPath();
      ctx.moveTo(r0.x, r0.y);
      ctx.lineTo(r1.x, r1.y);
      ctx.stroke();
    }
  }

  // 3e rail 750 V CC latéral (protection bois/jaune + contact acier + isolateurs fixes!)
  for (const trX of [1.08, M7_OPPOSITE_TRACK_OFFSET_M - 1.08]) {
    const tr0 = cam.project(trX, 0.22, s0);
    const tr1 = cam.project(trX, 0.22, s1);
    if (!tr0 || !tr1) continue;
    ctx.strokeStyle = M7_COLORS.thirdRailCover;
    ctx.lineWidth = Math.max(1.4, tr0.scale * 0.14);
    ctx.beginPath();
    ctx.moveTo(tr0.x, tr0.y);
    ctx.lineTo(tr1.x, tr1.y);
    ctx.stroke();
    ctx.strokeStyle = M7_COLORS.thirdRailSteel;
    ctx.lineWidth = Math.max(0.7, tr0.scale * 0.042);
    ctx.beginPath();
    ctx.moveTo(tr0.x, tr0.y + 1.5);
    ctx.lineTo(tr1.x, tr1.y + 1.5);
    ctx.stroke();
  }

  // --- D. DEUX QUAIS COMPLETS (droite Voie 1 + gauche Voie 2) ---
  if (stHit) {
    const drawPlatformDeck = (edgeX: number, backX: number) => {
      const q0 = cam.project(edgeX, 1.02, s0);
      const q1 = cam.project(edgeX, 1.02, s1);
      const q2 = cam.project(backX, 1.02, s1);
      const q3 = cam.project(backX, 1.02, s0);
      const f0 = cam.project(edgeX, 0.0, s0);
      const f1 = cam.project(edgeX, 0.0, s1);
      if (!q0 || !q1 || !q2 || !q3 || !f0 || !f1) return;

      // Face verticale sombre + fosse de sécurité sous le nez de quai (très caractéristique du métro!)
      ctx.fillStyle = '#121821';
      ctx.beginPath();
      ctx.moveTo(f0.x, f0.y);
      ctx.lineTo(f1.x, f1.y);
      ctx.lineTo(q1.x, q1.y);
      ctx.lineTo(q0.x, q0.y);
      ctx.closePath();
      ctx.fill();
      // Ombre profonde de débordement sous la dalle du quai
      const u0 = cam.project(edgeX, 0.78, s0);
      const u1 = cam.project(edgeX, 0.78, s1);
      if (u0 && u1) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        ctx.moveTo(u0.x, u0.y);
        ctx.lineTo(u1.x, u1.y);
        ctx.lineTo(q1.x, q1.y);
        ctx.lineTo(q0.x, q0.y);
        ctx.closePath();
        ctx.fill();
      }

      // Surface du quai (asphalte/granit métro)
      ctx.fillStyle = rib ? M7_COLORS.platformDeck : '#343D4B';
      ctx.beginPath();
      ctx.moveTo(q0.x, q0.y);
      ctx.lineTo(q1.x, q1.y);
      ctx.lineTo(q2.x, q2.y);
      ctx.lineTo(q3.x, q3.y);
      ctx.closePath();
      ctx.fill();

      // Bande de sécurité blanche + bande podotactile en relief
      const tacSign = backX > edgeX ? 1 : -1;
      const t0 = cam.project(edgeX + tacSign * 0.42, 1.025, s0);
      const t1 = cam.project(edgeX + tacSign * 0.42, 1.025, s1);
      ctx.strokeStyle = M7_COLORS.platformEdge;
      ctx.lineWidth = Math.max(1.6, q0.scale * 0.14);
      ctx.beginPath();
      ctx.moveTo(q0.x, q0.y);
      ctx.lineTo(q1.x, q1.y);
      ctx.stroke();

      if (t0 && t1 && distM < 110) {
        ctx.strokeStyle = M7_COLORS.tactileYellow;
        ctx.lineWidth = Math.max(1, t0.scale * 0.11);
        ctx.beginPath();
        ctx.moveTo(t0.x, t0.y);
        ctx.lineTo(t1.x, t1.y);
        ctx.stroke();
      }
    };

    // Quai DROIT (Voie 1) ET Quai GAUCHE (Voie 2) TOUJOURS modélisés !
    drawPlatformDeck(1.36, wallRightX);
    drawPlatformDeck(M7_OPPOSITE_TRACK_OFFSET_M - 1.36, wallLeftX);
  }

  // Bifurcation Maison Blanche : branche voisine visible en courbe
  if (isBifurcZone) {
    const otherBranch: M7Branch = activeBranch === 'VILLEJUIF' ? 'IVRY' : 'VILLEJUIF';
    const ox0 = evaluateM7BifurcationBranchOffsetX(s0, direction, routeLengthM, otherBranch);
    const ox1 = evaluateM7BifurcationBranchOffsetX(s1, direction, routeLengthM, otherBranch);
    for (const rOff of [-0.7175, 0.7175]) {
      const r0 = cam.project(ox0 + rOff, 0.06, s0);
      const r1 = cam.project(ox1 + rOff, 0.06, s1);
      if (r0 && r1) {
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = Math.max(1.2, r0.scale * 0.07);
        ctx.beginPath();
        ctx.moveTo(r0.x, r0.y);
        ctx.lineTo(r1.x, r1.y);
        ctx.stroke();
      }
    }
  }

  // Embranchement Ateliers de Choisy
  if (nearChoisy) {
    const cx0 = evaluateM7ChoisyDepotX(s0, direction, routeLengthM);
    const cx1 = evaluateM7ChoisyDepotX(s1, direction, routeLengthM);
    const r0 = cam.project(cx0, 0.06, s0);
    const r1 = cam.project(cx1, 0.06, s1);
    if (r0 && r1) {
      ctx.strokeStyle = M7_COLORS.jadeGreen;
      ctx.lineWidth = Math.max(1.5, r0.scale * 0.14);
      ctx.beginPath();
      ctx.moveTo(r0.x, r0.y);
      ctx.lineTo(r1.x, r1.y);
      ctx.stroke();
    }
  }
}

/**
 * Mobilier de station sur LES DEUX QUAIS, STRICTEMENT projeté en 3D (aucun clamp pixel flottant) :
 * - Plaques émaillées RATP + correspondances
 * - Panneaux bleus « Sortie → »
 * - Écrans SIEL centrés EXACTEMENT AU MILIEU de la station (st.s)
 * - Bancs métro & passagers en attente
 * - Boîtier miroir de quai + Repère « T » d'arrêt tête de train EXACTEMENT AU BOUT du quai!
 */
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
  // Quai ajusté à la rame MF 77 (77,5 m) : [st.s - 78, st.s + 3]
  // → Le joueur s'arrête pile à st.s, soit à 3 m du tympan du tunnel!
  const pStart = st.s - 78;
  const pEnd = st.s + 3;
  const stMid = (pStart + pEnd) * 0.5; // -37.5 m relatif à st.s

  // 0. Tympan / portail de tunnel sombre directement au bout du quai (st.s + 3 m)
  const drawPortalBulkhead = (sPortal: number) => {
    const pBL = cam.project(leftWallX, 0.0, sPortal);
    const pBR = cam.project(rightWallX, 0.0, sPortal);
    const pTL = cam.project(leftWallX, 4.9, sPortal);
    const pTR = cam.project(rightWallX, 4.9, sPortal);
    const iBL = cam.project(M7_OPPOSITE_TRACK_OFFSET_M - 1.38, 0.0, sPortal);
    const iBR = cam.project(1.38, 0.0, sPortal);
    const iTL = cam.project(M7_OPPOSITE_TRACK_OFFSET_M - 1.38, 3.85, sPortal);
    const iTR = cam.project(1.38, 3.85, sPortal);
    if (!pBL || !pBR || !pTL || !pTR || !iBL || !iBR || !iTL || !iTR) return;
    if (pBL.rz < 1.8 || pBL.rz > 165) return;

    ctx.fillStyle = '#0D131B';
    // Paroi gauche bout de quai
    ctx.beginPath();
    ctx.moveTo(pBL.x, pBL.y);
    ctx.lineTo(iBL.x, iBL.y);
    ctx.lineTo(iTL.x, iTL.y);
    ctx.lineTo(pTL.x, pTL.y);
    ctx.closePath();
    ctx.fill();
    // Paroi droite bout de quai
    ctx.beginPath();
    ctx.moveTo(iBR.x, iBR.y);
    ctx.lineTo(pBR.x, pBR.y);
    ctx.lineTo(pTR.x, pTR.y);
    ctx.lineTo(iTR.x, iTR.y);
    ctx.closePath();
    ctx.fill();
    // Linteau supérieur béton sombre au-dessus des voies
    ctx.beginPath();
    ctx.moveTo(pTL.x, pTL.y);
    ctx.lineTo(pTR.x, pTR.y);
    ctx.lineTo(iTR.x, iTR.y);
    ctx.lineTo(iTL.x, iTL.y);
    ctx.closePath();
    ctx.fill();

    // Liserés jaune/noir d'avertissement de gabarit tunnel en bordure du portail
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = Math.max(0.8, (iBR.x - iBL.x) * 0.008);
    ctx.beginPath();
    ctx.moveTo(iBL.x, iBL.y);
    ctx.lineTo(iTL.x, iTL.y);
    ctx.lineTo(iTR.x, iTR.y);
    ctx.lineTo(iBR.x, iBR.y);
    ctx.stroke();
  };
  drawPortalBulkhead(pEnd);

  // 1. Plaques nominatives RATP bleues sur LES DEUX MURS (3D pur)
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
  for (const sPos of [pStart + 18, pEnd - 18]) {
    for (const wx of [rightWallX - 0.08, leftWallX + 0.08]) {
      const pBot = cam.project(wx, 2.12, sPos);
      const pTop = cam.project(wx, 2.94, sPos);
      if (!pBot || !pTop || pBot.rz < 2.2 || pBot.rz > 165) continue;
      const sh = pBot.y - pTop.y;
      if (sh < 3) continue;
      const sw = sh / 0.264;
      ctx.drawImage(signTex, pTop.x - sw * 0.5, pTop.y, sw, sh);
    }
  }

  // 2. Bancs métro RATP sur les deux quais (boîtes 3D fixes)
  for (const bPos of [pStart + 20, stMid, pEnd - 20]) {
    for (const bx of [3.55, M7_OPPOSITE_TRACK_OFFSET_M - 3.55]) {
      const pNear = cam.project(bx, 1.02, bPos - 1.35);
      const pFar = cam.project(bx, 1.02, bPos + 1.35);
      const pBackTop = cam.project(bx, 1.62, bPos);
      const pMid = cam.project(bx, 1.02, bPos);
      if (!pNear || !pFar || !pBackTop || !pMid || pMid.rz < 2.0 || pMid.rz > 145) continue;
      const bh = pMid.y - pBackTop.y;
      if (bh < 2) continue;
      const bw = Math.max(Math.abs(pFar.x - pNear.x), bh * 1.9);
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(pMid.x - bw * 0.45, pMid.y - bh * 0.92, bw * 0.9, bh * 0.3);
      ctx.fillStyle = '#475569';
      ctx.fillRect(pMid.x - bw * 0.45, pMid.y - bh * 0.54, bw * 0.9, bh * 0.16);
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(pMid.x - bw * 0.34, pMid.y - bh * 0.38, bw * 0.08, bh * 0.38);
      ctx.fillRect(pMid.x + bw * 0.26, pMid.y - bh * 0.38, bw * 0.08, bh * 0.38);
    }
  }

  // 3. Panneaux bleus « Sortie → » suspendus en 3D pur des deux côtés
  for (const sx of [2.85, M7_OPPOSITE_TRACK_OFFSET_M - 2.85]) {
    const pBot = cam.project(sx, 3.52, pEnd - 15);
    const pTop = cam.project(sx, 3.98, pEnd - 15);
    if (!pBot || !pTop || pBot.rz < 2.5 || pBot.rz > 160) continue;
    const h = pBot.y - pTop.y;
    if (h < 2.5) continue;
    const w = h * 2.9;
    ctx.fillStyle = M7_COLORS.sortieBlue;
    ctx.fillRect(pTop.x - w * 0.5, pTop.y, w, h);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(0.5, h * 0.08);
    ctx.strokeRect(pTop.x - w * 0.5, pTop.y, w, h);
    if (h >= 7) {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.round(h * 0.52)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Sortie →', pTop.x, pTop.y + h * 0.52);
    }
  }

  // 3b. Horloge RATP suspendue au milieu de la station (voûte centrale)
  const pClkBot = cam.project(-1.55, 3.72, stMid);
  const pClkTop = cam.project(-1.55, 4.12, stMid);
  if (pClkBot && pClkTop && pClkBot.rz > 2.5 && pClkBot.rz < 150) {
    const ch = pClkBot.y - pClkTop.y;
    if (ch >= 4) {
      const cw = ch * 2.2;
      ctx.fillStyle = '#090D12';
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = Math.max(0.6, ch * 0.08);
      ctx.fillRect(pClkTop.x - cw * 0.5, pClkTop.y, cw, ch);
      ctx.strokeRect(pClkTop.x - cw * 0.5, pClkTop.y, cw, ch);
      if (ch >= 8) {
        ctx.fillStyle = '#38BDF8';
        ctx.font = `800 ${Math.round(ch * 0.58)}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(clockLabel, pClkTop.x, pClkTop.y + ch * 0.52);
      }
    }
  }

  // 4. Écrans SIEL métro STRICTEMENT AU MILIEU du quai (stMid = st.s - 37.5), projetés en 3D pur!
  const sielSpecs = [
    { x: 2.38, s: stMid, dest: destSouthLabel, isRight: true },
    { x: M7_OPPOSITE_TRACK_OFFSET_M - 2.38, s: stMid, dest: destNorthLabel, isRight: false },
  ];
  for (const spec of sielSpecs) {
    const pL = cam.project(spec.x - 1.28, 3.05, spec.s);
    const pR = cam.project(spec.x + 1.28, 3.05, spec.s);
    const pTop = cam.project(spec.x, 3.52, spec.s);
    const pBot = cam.project(spec.x, 2.58, spec.s);
    const pCeil = cam.project(spec.x, 4.78, spec.s);
    if (!pL || !pR || !pTop || !pBot || pTop.rz < 2.5 || pTop.rz > 165) continue;
    const sw = Math.abs(pR.x - pL.x);
    const sh = pBot.y - pTop.y;
    if (sw < 10 || sh < 4) continue;
    const cx = (pL.x + pR.x) * 0.5;
    if (pCeil) {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = Math.max(0.8, sw * 0.025);
      ctx.beginPath();
      ctx.moveTo(cx - sw * 0.36, pCeil.y);
      ctx.lineTo(cx - sw * 0.36, pTop.y);
      ctx.moveTo(cx + sw * 0.36, pCeil.y);
      ctx.lineTo(cx + sw * 0.36, pTop.y);
      ctx.stroke();
    }
    drawM7SielBoard(
      ctx,
      cx - sw * 0.5,
      pTop.y,
      sw,
      sh,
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
          destinationLabel:
            spec.dest.includes('Villejuif')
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
  }

  // 5. Passagers en attente sur LES DEUX QUAIS (position monde déterministe, [pStart+6 .. pEnd-5])
  const coatPalette = ['#1E293B', '#334155', '#7C2D12', '#1E3A8A', '#065F46', '#6B21A8', '#9F1239', '#475569'];
  const skinPalette = ['#F1C27D', '#E0AC69', '#C68642', '#8D5524', '#F5D0A9'];
  const paxCount = Math.min(18, Math.max(4, Math.round(st.platformPassengers * 1.15)));
  const stationSeed = st.order * 131 + st.name.length * 17;

  for (let i = 0; i < paxCount; i++) {
    const sideRight = i % 2 === 0;
    const ps = pStart + 6 + hash01(stationSeed + i * 19) * (pEnd - pStart - 11);
    const px = sideRight
      ? 2.15 + hash01(stationSeed + i * 23) * 1.65
      : M7_OPPOSITE_TRACK_OFFSET_M - 2.15 - hash01(stationSeed + i * 29) * 1.65;
    const pFoot = cam.project(px, 1.02, ps);
    if (!pFoot || pFoot.rz < 2.2 || pFoot.rz > 135) continue;

    const hScale = 1.62 + hash01(stationSeed + i * 31) * 0.22;
    const pHead = cam.project(px, 1.02 + hScale, ps);
    if (!pHead) continue;

    const ph = pFoot.y - pHead.y;
    if (ph < 3) continue;
    const pw = ph * 0.28;
    const sway = Math.sin(timeMs * 0.0018 + i * 1.7) * (ph * 0.012);
    const coat = coatPalette[(stationSeed + i) % coatPalette.length];
    const skin = skinPalette[(stationSeed + i * 3) % skinPalette.length];

    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.beginPath();
    ctx.ellipse(pFoot.x, pFoot.y, pw * 0.72, Math.max(0.8, ph * 0.045), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(pFoot.x - pw * 0.36, pFoot.y - ph * 0.42, pw * 0.28, ph * 0.42);
    ctx.fillRect(pFoot.x + pw * 0.08, pFoot.y - ph * 0.42, pw * 0.28, ph * 0.42);
    ctx.fillStyle = coat;
    ctx.beginPath();
    ctx.roundRect(pFoot.x - pw * 0.5 + sway, pFoot.y - ph * 0.78, pw, ph * 0.4, Math.max(1, pw * 0.2));
    ctx.fill();
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(pFoot.x + sway, pFoot.y - ph * 0.89, Math.max(1, pw * 0.36), 0, Math.PI * 2);
    ctx.fill();
  }

  // 6. BOÎTIER MIROIR DE QUAI + REPÈRE D'ARRÊT « T » PILE À TOUTE FIN DU QUAI (juste avant le tunnel!)
  const drawPlatformEndAssembly = (mx: number, ms: number) => {
    const pBase = cam.project(mx, 1.02, ms);
    const pPostTop = cam.project(mx, 3.02, ms);
    const pBoxTop = cam.project(mx, 3.42, ms);
    const pBoxBot = cam.project(mx, 2.66, ms);
    if (!pBase || !pPostTop || !pBoxTop || !pBoxBot || pBase.rz < 2.2 || pBase.rz > 165) return;

    const bh = pBoxBot.y - pBoxTop.y;
    if (bh < 2.5) return;
    const bw = bh * 1.38;

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = Math.max(0.9, bw * 0.09);
    ctx.beginPath();
    ctx.moveTo(pBase.x, pBase.y);
    ctx.lineTo(pPostTop.x, pPostTop.y);
    ctx.stroke();

    ctx.save();
    ctx.translate(pPostTop.x, pPostTop.y);
    ctx.fillStyle = '#090D12';
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = Math.max(0.6, bw * 0.045);
    ctx.beginPath();
    ctx.roundRect(-bw * 0.5, -bh * 0.5, bw, bh, Math.max(1, bw * 0.06));
    ctx.fill();
    ctx.stroke();

    const mx0 = -bw * 0.42;
    const my0 = -bh * 0.4;
    const mw = bw * 0.84;
    const mh = bh * 0.8;
    const reflGrad = ctx.createLinearGradient(mx0, my0, mx0, my0 + mh);
    reflGrad.addColorStop(0, '#94A3B8');
    reflGrad.addColorStop(0.45, '#475569');
    reflGrad.addColorStop(0.6, '#1E293B');
    reflGrad.addColorStop(1, '#0F172A');
    ctx.fillStyle = reflGrad;
    ctx.fillRect(mx0, my0, mw, mh);

    ctx.fillStyle = 'rgba(248, 250, 252, 0.88)';
    ctx.fillRect(mx0 + mw * 0.14, my0 + mh * 0.14, mw * 0.72, Math.max(0.8, mh * 0.09));
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
    ctx.lineWidth = Math.max(0.6, mw * 0.035);
    ctx.beginPath();
    ctx.moveTo(mx0 + mw * 0.15, my0 + mh);
    ctx.lineTo(mx0 + mw * 0.55, my0 + mh * 0.52);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = Math.max(0.6, mw * 0.06);
    ctx.beginPath();
    ctx.moveTo(mx0 + mw * 0.1, my0);
    ctx.lineTo(mx0 + mw * 0.45, my0 + mh);
    ctx.stroke();
    ctx.fillStyle = 'rgba(251, 191, 36, 0.68)';
    ctx.beginPath();
    ctx.arc(mx0 + mw * 0.34, my0 + mh * 0.64, Math.max(0.6, mw * 0.045), 0, Math.PI * 2);
    ctx.arc(mx0 + mw * 0.44, my0 + mh * 0.6, Math.max(0.6, mw * 0.04), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const tSignW = bh * 0.52;
    const tSignH = bh * 0.58;
    const pTPost = cam.project(mx + (mx > 0 ? 0.68 : -0.68), 1.02, ms);
    const pTHead = cam.project(mx + (mx > 0 ? 0.68 : -0.68), 2.38, ms);
    if (pTPost && pTHead) {
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = Math.max(0.8, tSignW * 0.14);
      ctx.beginPath();
      ctx.moveTo(pTPost.x, pTPost.y);
      ctx.lineTo(pTHead.x, pTHead.y);
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = Math.max(0.8, tSignW * 0.08);
      ctx.fillRect(pTHead.x - tSignW * 0.5, pTHead.y - tSignH * 0.5, tSignW, tSignH);
      ctx.strokeRect(pTHead.x - tSignW * 0.5, pTHead.y - tSignH * 0.5, tSignW, tSignH);
      ctx.fillStyle = M7_COLORS.linePink;
      ctx.fillRect(pTHead.x - tSignW * 0.5, pTHead.y + tSignH * 0.36, tSignW, tSignH * 0.14);
      if (tSignH >= 7) {
        ctx.fillStyle = '#0F172A';
        ctx.font = `900 ${Math.round(tSignH * 0.66)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('T', pTHead.x, pTHead.y - tSignH * 0.04);
      }
    }
  };

  drawPlatformEndAssembly(1.88, pEnd - 0.5);
  drawPlatformEndAssembly(M7_OPPOSITE_TRACK_OFFSET_M - 1.88, pStart + 0.5);

  // 7. Portique bifurcation Maison Blanche (échelle 3D pure)
  if (st.id === 'm7-maison-blanche' && bifurcation) {
    const pL = cam.project(-3.6, 4.15, pEnd);
    const pR = cam.project(0.4, 4.15, pEnd);
    const pTop = cam.project(-1.6, 4.55, pEnd);
    const pBot = cam.project(-1.6, 3.75, pEnd);
    if (pL && pR && pTop && pBot && pTop.rz > 3 && pTop.rz < 165) {
      const w = Math.abs(pR.x - pL.x);
      const h = pBot.y - pTop.y;
      if (w >= 14 && h >= 5) {
        const cx = (pL.x + pR.x) * 0.5;
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.roundRect(cx - w * 0.5, pTop.y, w, h, Math.max(1, h * 0.14));
        ctx.fill();
        ctx.strokeStyle = M7_COLORS.linePink;
        ctx.lineWidth = Math.max(0.8, h * 0.05);
        ctx.stroke();
        if (h >= 8) {
          ctx.font = `800 ${Math.round(h * 0.34)}px sans-serif`;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillStyle = bifurcation.activeBranchSouth === 'VILLEJUIF' ? '#4ADE80' : '#94A3B8';
          ctx.fillText('← VILLEJUIF', cx - w * 0.44, pTop.y + h * 0.5);
          ctx.textAlign = 'right';
          ctx.fillStyle = bifurcation.activeBranchSouth === 'IVRY' ? '#4ADE80' : '#94A3B8';
          ctx.fillText('IVRY →', cx + w * 0.44, pTop.y + h * 0.5);
        }
      }
    }
  }
}

/**
 * Signal de cantonnement MÉTRO RATP authentique (VERT / JAUNE / ROUGE / VIOLET)
 * — strictement aucun symbole tramway R17.
 * Option `directionPlaque` : petite plaque directionnelle sous le signal à Maison Blanche (« IVRY » / « VILLEJUIF »).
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
  const pBase = cam.project(lateralX, 0, sPos);
  const pHead = cam.project(lateralX, 2.48, sPos);
  if (!pBase || !pHead || pBase.rz < 1.8 || pBase.rz > 220) return;

  // Échelle 3D pure (aucun clamp minimum qui fait flotter/grossir le signal au loin!)
  const r = Math.min(18, pHead.scale * 0.21);
  if (r < 0.75) return;
  ctx.save();
  // Mât acier
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = Math.max(0.8, r * 0.42);
  ctx.beginPath();
  ctx.moveTo(pBase.x, pBase.y);
  ctx.lineTo(pHead.x, pHead.y);
  ctx.stroke();

  // Boîtier vertical arrondi noir BAL 3 feux (Vert en haut, Jaune milieu, Rouge bas)
  const boxW = r * 2.45;
  const boxH = r * 6.4;
  ctx.fillStyle = '#070A0F';
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = Math.max(0.5, r * 0.14);
  ctx.beginPath();
  ctx.roundRect(pHead.x - boxW * 0.5, pHead.y - boxH * 0.5, boxW, boxH, boxW * 0.45);
  ctx.fill();
  ctx.stroke();

  const lenses: { y: number; off: string; on: string; lit: boolean }[] = [
    { y: pHead.y - r * 1.9, off: '#0D2618', on: '#22C55E', lit: aspect === 'GREEN' },
    { y: pHead.y, off: '#2D2108', on: '#FACC15', lit: aspect === 'YELLOW' },
    {
      y: pHead.y + r * 1.9,
      off: '#2B0D0F',
      on: aspect === 'VIOLET' ? '#A855F7' : '#EF4444',
      lit: aspect === 'RED' || aspect === 'VIOLET',
    },
  ];
  for (const l of lenses) {
    if (l.lit) {
      ctx.shadowColor = l.on;
      ctx.shadowBlur = Math.min(24, r * 2.8);
    } else {
      ctx.shadowBlur = 0;
    }
    ctx.fillStyle = l.lit ? l.on : l.off;
    ctx.beginPath();
    ctx.arc(pHead.x, l.y, r * 0.72, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;

  // Petite plaque de direction lumineuse sous le signal (ex. Maison Blanche : « IVRY » / « VILLEJUIF »)
  if (directionPlaque) {
    const pqY = pHead.y + boxH * 0.5 + r * 0.45;
    const pqH = r * 2.05;
    const pqW = Math.max(boxW * 1.55, r * (directionPlaque.length > 5 ? 6.6 : 4.2));
    ctx.fillStyle = '#070B12';
    ctx.strokeStyle = aspect === 'RED' || aspect === 'VIOLET' ? '#64748B' : '#FACC15';
    ctx.lineWidth = Math.max(0.6, r * 0.14);
    ctx.beginPath();
    ctx.roundRect(pHead.x - pqW * 0.5, pqY, pqW, pqH, Math.max(1, r * 0.25));
    ctx.fill();
    ctx.stroke();

    if (pqH >= 5) {
      ctx.fillStyle = aspect === 'RED' || aspect === 'VIOLET' ? '#94A3B8' : '#FEF08A';
      ctx.font = `900 ${Math.round(pqH * 0.6)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(directionPlaque, pHead.x, pqY + pqH * 0.52);
    }
  } else if (labelCode && r >= 3.2) {
    ctx.fillStyle = '#E2E8F0';
    ctx.font = `700 ${Math.round(r * 0.95)}px monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(labelCode, pHead.x, pHead.y + boxH * 0.5 + r * 1.2);
  }
  ctx.restore();
}

/**
 * Rame complète MF 77 3D (5 caisses · 77,5 m · profil galbé blanc & vert jade IDFM) :
 * - Face avant/arrière galbée + masque noir + girouette LED ambre + phares/feux rouges
 * - DEUX flancs complets avec 3 paires de portes louvoyantes-coulissantes par caisse + boutons verts
 * - Fenêtres teintées laissant voir l'intérieur éclairé LED T8 + sièges + barres
 * - Toit arrondi + blocs ventilation + intercirculations + bogies à suspension pneumatique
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
  const halfWWaist = 1.23; // 2,46 m profil galbé
  const halfWBase = 1.15;
  const halfWTop = 1.09;
  const yBot = 0.42;
  const yJade = 1.28;
  const yWinBot = 1.48;
  const yWinTop = 2.66;
  const yRoofSide = 3.18;
  const yRoofTop = 3.46;

  // Trier les voitures de la plus éloignée à la plus proche pour un Z-order parfait
  const carIndices = [0, 1, 2, 3, 4].map((idx) => {
    const sA = movingPositiveS ? frontS - idx * (carLen + gapLen) : frontS + idx * (carLen + gapLen);
    const sB = movingPositiveS ? sA - carLen : sA + carLen;
    const midS = (sA + sB) * 0.5;
    return { idx, sMin: Math.min(sA, sB), sMax: Math.max(sA, sB), dist: Math.abs(midS - cam.camS) };
  });
  carIndices.sort((a, b) => b.dist - a.dist);

  for (const car of carIndices) {
    if (car.sMax < cam.camS + 0.5 || car.sMin > cam.camS + 230) continue;
    const sNear = Math.max(cam.camS + 0.9, car.sMin);
    const sFar = car.sMax;

    // 1. Bogies à suspension pneumatique & roues sous caisse
    for (const bPos of [sNear + 2.4, sFar - 2.4]) {
      const b0 = cam.project(centerX - 0.95, 0.25, bPos);
      const b1 = cam.project(centerX + 0.95, 0.25, bPos);
      if (b0 && b1 && b0.rz > 1 && b0.rz < 120) {
        const bh = Math.max(3, b0.scale * 0.32);
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(Math.min(b0.x, b1.x), b0.y - bh * 0.5, Math.abs(b1.x - b0.x), bh);
      }
    }

    // 2. Flanc visible (gauche si la rame est à droite de la caméra, droit sinon)
    const drawSide = (sideSign: -1 | 1) => {
      const wx = centerX + sideSign * halfWWaist;
      const p0B = cam.project(centerX + sideSign * halfWBase, yBot, sNear);
      const p1B = cam.project(centerX + sideSign * halfWBase, yBot, sFar);
      const p0J = cam.project(wx, yJade, sNear);
      const p1J = cam.project(wx, yJade, sFar);
      const p0T = cam.project(centerX + sideSign * halfWTop, yRoofSide, sNear);
      const p1T = cam.project(centerX + sideSign * halfWTop, yRoofSide, sFar);
      if (!p0B || !p1B || !p0J || !p1J || !p0T || !p1T) return;

      // Bas de caisse vert jade
      ctx.fillStyle = M7_COLORS.jadeGreen;
      ctx.beginPath();
      ctx.moveTo(p0B.x, p0B.y);
      ctx.lineTo(p1B.x, p1B.y);
      ctx.lineTo(p1J.x, p1J.y);
      ctx.lineTo(p0J.x, p0J.y);
      ctx.closePath();
      ctx.fill();

      // Haut de caisse blanc MF 77 galbé
      ctx.fillStyle = M7_COLORS.bodyWhite;
      ctx.beginPath();
      ctx.moveTo(p0J.x, p0J.y);
      ctx.lineTo(p1J.x, p1J.y);
      ctx.lineTo(p1T.x, p1T.y);
      ctx.lineTo(p0T.x, p0T.y);
      ctx.closePath();
      ctx.fill();

      // Bande noire vitrée & intérieur éclairé visible par les fenêtres!
      const w0B = cam.project(wx, yWinBot, sNear);
      const w1B = cam.project(wx, yWinBot, sFar);
      const w0T = cam.project(wx, yWinTop, sNear);
      const w1T = cam.project(wx, yWinTop, sFar);
      if (w0B && w1B && w0T && w1T) {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.34)'; // Lumière LED T8 intérieure
        ctx.beginPath();
        ctx.moveTo(w0B.x, w0B.y);
        ctx.lineTo(w1B.x, w1B.y);
        ctx.lineTo(w1T.x, w1T.y);
        ctx.lineTo(w0T.x, w0T.y);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#1E293B';
        ctx.lineWidth = Math.max(1, w0B.scale * 0.05);
        ctx.stroke();
      }

      // 3 paires de portes louvoyantes-coulissantes par caisse + bouton voyageur vert
      for (let d = 0; d < 3; d++) {
        const dsMid = car.sMin + (d + 0.5) * (carLen / 3);
        if (dsMid < sNear + 0.6 || dsMid > sFar - 0.6) continue;
        const dHalf = 0.78;
        const slideGap = doorOpenFrac * 0.55;
        const dL = cam.project(wx, yBot + 0.08, dsMid - dHalf);
        const dR = cam.project(wx, yBot + 0.08, dsMid + dHalf);
        const dLT = cam.project(wx, yWinTop + 0.08, dsMid - dHalf);
        const dRT = cam.project(wx, yWinTop + 0.08, dsMid + dHalf);
        if (!dL || !dR || !dLT || !dRT) continue;
        // Encadrement porte sombre
        ctx.fillStyle = doorOpenFrac > 0.08 ? '#0F172A' : '#334155';
        ctx.beginPath();
        ctx.moveTo(dL.x, dL.y);
        ctx.lineTo(dR.x, dR.y);
        ctx.lineTo(dRT.x, dRT.y);
        ctx.lineTo(dLT.x, dLT.y);
        ctx.closePath();
        ctx.fill();

        // Intérieur chaud lumineux visible quand la porte est ouverte
        if (doorOpenFrac > 0.08) {
          ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
          ctx.beginPath();
          ctx.moveTo(dL.x + (dR.x - dL.x) * (0.5 - slideGap * 0.6), dL.y);
          ctx.lineTo(dL.x + (dR.x - dL.x) * (0.5 + slideGap * 0.6), dL.y);
          ctx.lineTo(dLT.x + (dRT.x - dLT.x) * (0.5 + slideGap * 0.6), dLT.y);
          ctx.lineTo(dLT.x + (dRT.x - dLT.x) * (0.5 - slideGap * 0.6), dLT.y);
          ctx.closePath();
          ctx.fill();
        } else {
          // Bouton lumineux vert d'ouverture porte par les voyageurs
          const btn = cam.project(wx + sideSign * 0.02, 1.32, dsMid);
          if (btn && btn.scale > 6) {
            ctx.fillStyle = '#22C55E';
            ctx.beginPath();
            ctx.arc(btn.x, btn.y, Math.min(4, btn.scale * 0.05), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    };

    if (centerX < cam.camX) {
      drawSide(1);
    } else {
      drawSide(-1);
    }

    // 3. Toit arrondi + coffres ventilation forcée
    const r0L = cam.project(centerX - halfWTop, yRoofSide, sNear);
    const r1L = cam.project(centerX - halfWTop, yRoofSide, sFar);
    const r0R = cam.project(centerX + halfWTop, yRoofSide, sNear);
    const r1R = cam.project(centerX + halfWTop, yRoofSide, sFar);
    const r0C = cam.project(centerX, yRoofTop, sNear);
    const r1C = cam.project(centerX, yRoofTop, sFar);
    if (r0L && r1L && r0R && r1R && r0C && r1C) {
      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.moveTo(r0L.x, r0L.y);
      ctx.lineTo(r1L.x, r1L.y);
      ctx.lineTo(r1C.x, r1C.y);
      ctx.lineTo(r1R.x, r1R.y);
      ctx.lineTo(r0R.x, r0R.y);
      ctx.lineTo(r0C.x, r0C.y);
      ctx.closePath();
      ctx.fill();
    }

    // 4. Soufflet d'intercirculation sombre entre voitures
    if (car.idx < carCount - 1) {
      const gapS = movingPositiveS ? car.sMin : car.sMax;
      const gBL = cam.project(centerX - 0.96, yBot + 0.12, gapS);
      const gBR = cam.project(centerX + 0.96, yBot + 0.12, gapS);
      const gTL = cam.project(centerX - 0.96, yRoofSide - 0.1, gapS);
      const gTR = cam.project(centerX + 0.96, yRoofSide - 0.1, gapS);
      if (gBL && gBR && gTL && gTR) {
        ctx.fillStyle = '#111827';
        ctx.beginPath();
        ctx.moveTo(gBL.x, gBL.y);
        ctx.lineTo(gBR.x, gBR.y);
        ctx.lineTo(gTR.x, gTR.y);
        ctx.lineTo(gTL.x, gTL.y);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // 5. Face avant / arrière la plus proche de la caméra (masque noir galbé + girouette + feux)
  const faceS = movingPositiveS ? frontS - (carCount * carLen + (carCount - 1) * gapLen) : frontS;
  if (faceS > cam.camS + 1 && faceS < cam.camS + 225) {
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

  const pBL = cam.project(centerX - halfWBot, 0.42, noseS);
  const pBR = cam.project(centerX + halfWBot, 0.42, noseS);
  const pML = cam.project(centerX - halfWWaist, 1.85, noseS);
  const pMR = cam.project(centerX + halfWWaist, 1.85, noseS);
  const pTL = cam.project(centerX - halfWTop, 3.22, noseS);
  const pTR = cam.project(centerX + halfWTop, 3.22, noseS);
  const pRoof = cam.project(centerX, 3.46, noseS);
  if (!pBL || !pBR || !pML || !pMR || !pTL || !pTR || !pRoof) return;

  ctx.save();
  // Carrosserie blanche profil galbé
  ctx.fillStyle = M7_COLORS.bodyWhite;
  ctx.beginPath();
  ctx.moveTo(pBL.x, pBL.y);
  ctx.lineTo(pML.x, pML.y);
  ctx.lineTo(pTL.x, pTL.y);
  ctx.lineTo(pRoof.x, pRoof.y);
  ctx.lineTo(pTR.x, pTR.y);
  ctx.lineTo(pMR.x, pMR.y);
  ctx.lineTo(pBR.x, pBR.y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = Math.max(0.8, pML.scale * 0.03);
  ctx.stroke();

  // Bande vert jade
  const pJL = cam.project(centerX - halfWBot - 0.02, 1.28, noseS);
  const pJR = cam.project(centerX + halfWBot + 0.02, 1.28, noseS);
  if (pJL && pJR) {
    ctx.fillStyle = M7_COLORS.jadeGreen;
    ctx.beginPath();
    ctx.moveTo(pBL.x, pBL.y);
    ctx.lineTo(pJL.x, pJL.y);
    ctx.lineTo(pJR.x, pJR.y);
    ctx.lineTo(pBR.x, pBR.y);
    ctx.closePath();
    ctx.fill();
  }

  // Attelage Scharfenberg sombre sous le tablier
  const coup = cam.project(centerX, 0.56, noseS);
  if (coup && coup.scale > 5) {
    const cw = Math.min(20, coup.scale * 0.34);
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(coup.x - cw * 0.5, coup.y - cw * 0.32, cw, cw * 0.64);
  }

  // Masque frontal noir & pare-brise MF 77
  const wL = cam.project(centerX - 0.96, 2.75, noseS);
  const wR = cam.project(centerX + 0.96, 2.75, noseS);
  const wBL = cam.project(centerX - 0.96, 1.54, noseS);
  const wBR = cam.project(centerX + 0.96, 1.54, noseS);
  if (wL && wR && wBL && wBR) {
    ctx.fillStyle = M7_COLORS.maskBlack;
    ctx.beginPath();
    ctx.moveTo(wBL.x, wBL.y);
    ctx.lineTo(wL.x, wL.y);
    ctx.lineTo(wR.x, wR.y);
    ctx.lineTo(wBR.x, wBR.y);
    ctx.closePath();
    ctx.fill();

    const glassW = (wR.x - wL.x) * 0.86;
    const glassH = (wBL.y - wL.y) * 0.62;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
    ctx.fillRect(wL.x + (wR.x - wL.x) * 0.07, wL.y + (wBL.y - wL.y) * 0.26, glassW, glassH);

    // Girouette LED destination ambre
    if (glassW > 24) {
      ctx.fillStyle = '#020617';
      ctx.fillRect(wL.x + glassW * 0.08, wL.y + 2, glassW * 0.84, Math.max(8, glassH * 0.3));
      ctx.fillStyle = '#FBBF24';
      ctx.font = `800 ${Math.max(5.5, Math.round(glassH * 0.22))}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        destinationLabel.toUpperCase().slice(0, 18),
        (wL.x + wR.x) * 0.5,
        wL.y + 2 + Math.max(8, glassH * 0.3) * 0.52
      );
    }
  }

  // Phares avant / feux rouges arrière
  const hlL = cam.project(centerX - 0.78, 0.96, noseS);
  const hlR = cam.project(centerX + 0.78, 0.96, noseS);
  const lightCol = facingCamera ? (headlightsOn ? '#FEF9C3' : '#CBD5E1') : '#EF4444';
  for (const hp of [hlL, hlR]) {
    if (!hp) continue;
    const lr = Math.max(2, Math.min(11, hp.scale * 0.17));
    ctx.shadowColor = lightCol;
    ctx.shadowBlur = lr * 2.4;
    ctx.fillStyle = lightCol;
    ctx.beginPath();
    ctx.arc(hp.x, hp.y, lr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;

  // Cartouche rond rose « 7 »
  const pBadge = cam.project(centerX, 1.38, noseS);
  if (pBadge && pBadge.scale > 5) {
    const br = Math.min(12, Math.max(3.5, pBadge.scale * 0.16));
    ctx.fillStyle = M7_COLORS.linePink;
    ctx.beginPath();
    ctx.arc(pBadge.x, pBadge.y, br, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0F172A';
    ctx.font = `900 ${Math.max(6, Math.round(br * 1.25))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('7', pBadge.x, pBadge.y + 0.5);
  }
  ctx.restore();
}

/**
 * Vue intérieure complète MF 77 rénové (plafond en résille métallique, tubes LED T8,
 * coins salons d'extrémité, barres inox, boutons de porte verts et afficheur ASVA rose).
 */
export function drawMf77InteriorBanner(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  nextStationName: string,
  destinationLabel: string
) {
  ctx.save();
  const ceilH = Math.round(height * 0.14);

  // Plafond courbe résille métallique
  ctx.fillStyle = 'rgba(26, 35, 48, 0.88)';
  ctx.fillRect(0, 0, width, ceilH);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
  ctx.lineWidth = 1;
  for (let x = -ceilH; x < width + ceilH; x += 18) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + ceilH * 0.85, ceilH);
    ctx.moveTo(x + ceilH * 0.85, 0);
    ctx.lineTo(x, ceilH);
    ctx.stroke();
  }

  // Tubes LED T8 lumineux
  ctx.fillStyle = '#F8FAFC';
  ctx.shadowColor = '#E0F2FE';
  ctx.shadowBlur = 12;
  ctx.fillRect(width * 0.08, ceilH * 0.34, width * 0.25, 6);
  ctx.fillRect(width * 0.67, ceilH * 0.34, width * 0.25, 6);
  ctx.shadowBlur = 0;

  // Coins salons d'extrémité + sièges bleus/vert jade
  const seatY = height * 0.84;
  for (const sx of [0.02, 0.81]) {
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(width * sx, seatY, width * 0.17, height * 0.16);
    ctx.fillStyle = '#1D4ED8';
    ctx.beginPath();
    ctx.roundRect(width * (sx + 0.015), seatY + 8, width * 0.14, height * 0.06, 8);
    ctx.fill();
    ctx.fillStyle = M7_COLORS.jadeGreen;
    ctx.fillRect(width * (sx + 0.015), seatY + height * 0.075, width * 0.14, 6);
  }

  // Barres verticales inox de maintien
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
  ctx.lineWidth = 4;
  for (const px of [0.22, 0.78]) {
    ctx.beginPath();
    ctx.moveTo(width * px, ceilH);
    ctx.lineTo(width * px, height);
    ctx.stroke();
  }

  // Afficheur ASVA central ligne 7
  const bw = Math.min(390, width * 0.44);
  const bh = Math.max(36, ceilH * 0.56);
  const bx = (width - bw) * 0.5;
  const by = (ceilH - bh) * 0.5;
  ctx.fillStyle = '#090D16';
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, 7);
  ctx.fill();
  ctx.strokeStyle = M7_COLORS.linePink;
  ctx.lineWidth = 1.6;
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
