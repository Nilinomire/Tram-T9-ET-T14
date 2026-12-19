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
  linePinkDark: '#C05678',
  jadeGreen: '#009E73',
  jadeDark: '#006B4E',
  bodyWhite: '#F1F5F9',
  bodyGrey: '#CBD5E1',
  maskBlack: '#0F172A',
  tunnelDark: '#090D12',
  tunnelConcrete: '#1E2530',
  tunnelBrick: '#262C36',
  tileWhite: '#E2E8F0',
  tileShade: '#CBD5E1',
  ratpBlue: '#1E3A8A',
  sortieBlue: '#0055A4',
  thirdRailCover: '#A16207',
  thirdRailSteel: '#94A3B8',
  ballast: '#334155',
  ledCool: '#F0F9FF',
};

const m7SignCache = new Map<string, HTMLCanvasElement>();

/**
 * Dessine un panneau SIEL Métro RATP Ligne 7 avec indication claire de la destination
 * (crucial pour distinguer Villejuif – Louis Aragon et Mairie d'Ivry après Maison Blanche).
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

  // Boîtier noir anthracite RATP SIEL
  ctx.fillStyle = '#0B1220';
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, radius);
  ctx.fill();
  ctx.strokeStyle = interruptedZone ? '#EF4444' : endOfService ? '#F59E0B' : M7_COLORS.linePink;
  ctx.lineWidth = Math.max(1, h * 0.025);
  ctx.stroke();

  // En-tête blanc/bleu avec pastille ronde rose ligne 7
  const headerH = h * 0.28;
  ctx.fillStyle = '#111C33';
  ctx.fillRect(bx + 1, by + 1, w - 2, headerH);

  const badgeR = Math.max(6, headerH * 0.36);
  const badgeCx = bx + badgeR + w * 0.03;
  const badgeCy = by + headerH * 0.5;
  ctx.fillStyle = M7_COLORS.linePink;
  ctx.beginPath();
  ctx.arc(badgeCx, badgeCy, badgeR, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#111827';
  ctx.font = `900 ${Math.max(8, Math.round(badgeR * 1.25))}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('7', badgeCx, badgeCy + 0.5);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${Math.max(7, Math.round(headerH * 0.38))}px sans-serif`;
  ctx.textAlign = 'left';
  const truncSt = stationName.length > 20 ? stationName.slice(0, 19) + '…' : stationName;
  ctx.fillText(truncSt, badgeCx + badgeR + w * 0.03, badgeCy + 0.5);

  ctx.fillStyle = '#93C5FD';
  ctx.font = `700 ${Math.max(7, Math.round(headerH * 0.34))}px monospace`;
  ctx.textAlign = 'right';
  ctx.fillText(clockLabel, bx + w - w * 0.03, badgeCy + 0.5);

  // Corps : 2 prochains passages avec destination mise en avant
  const bodyTop = by + headerH + h * 0.05;
  const bodyH = h - headerH - h * 0.08;

  if (endOfService) {
    ctx.fillStyle = '#FBBF24';
    ctx.font = `900 ${Math.max(9, Math.round(bodyH * 0.28))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('FIN DE SERVICE', bx + w * 0.5, bodyTop + bodyH * 0.42);
    ctx.fillStyle = '#CBD5E1';
    ctx.font = `600 ${Math.max(7, Math.round(bodyH * 0.18))}px sans-serif`;
    ctx.fillText('Reprise à 05h30 · Ligne 7', bx + w * 0.5, bodyTop + bodyH * 0.72);
    ctx.restore();
    return;
  }

  if (interruptedZone) {
    ctx.fillStyle = '#F87171';
    ctx.font = `900 ${Math.max(8, Math.round(bodyH * 0.26))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('TRAFIC INTERROMPU', bx + w * 0.5, bodyTop + bodyH * 0.38);
    ctx.fillStyle = '#FECACA';
    ctx.font = `600 ${Math.max(6, Math.round(bodyH * 0.17))}px sans-serif`;
    ctx.fillText(
      (lineDisruptionMessage ?? 'Incident exploitation').slice(0, 32),
      bx + w * 0.5,
      bodyTop + bodyH * 0.7
    );
    ctx.restore();
    return;
  }

  const rows = arrivals.slice(0, 2);
  if (rows.length === 0) {
    ctx.fillStyle = '#FBBF24';
    ctx.font = `700 ${Math.max(8, Math.round(bodyH * 0.23))}px sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(fallbackDest.slice(0, 24), bx + w * 0.04, bodyTop + bodyH * 0.45);
    ctx.textAlign = 'right';
    ctx.fillText('— min', bx + w - w * 0.04, bodyTop + bodyH * 0.45);
  } else {
    rows.forEach((arr, idx) => {
      const ry = bodyTop + (idx + 0.5) * (bodyH * 0.48);
      const isFlash = (Math.floor(timeMs / 500) % 2) === 0;
      const destShort = arr.destinationLabel.length > 22
        ? arr.destinationLabel.slice(0, 21) + '…'
        : arr.destinationLabel;

      // Petite pastille branche
      const isVjf = arr.destinationLabel.toLowerCase().includes('villejuif');
      const isIvr = arr.destinationLabel.toLowerCase().includes('ivry');
      ctx.fillStyle = isVjf ? '#F472B6' : isIvr ? '#38BDF8' : '#A7F3D0';
      ctx.fillRect(bx + w * 0.03, ry - bodyH * 0.12, Math.max(3, w * 0.014), bodyH * 0.24);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = `700 ${Math.max(7, Math.round(bodyH * 0.22))}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(destShort, bx + w * 0.065, ry);

      const minText = arr.atPlatform
        ? isFlash ? 'À quai' : 'Départ'
        : arr.approaching
          ? 'Approche'
          : `${Math.max(0, Math.round(arr.etaMinutes))} min`;
      ctx.fillStyle = arr.atPlatform || arr.approaching ? '#FDE047' : '#FBBF24';
      ctx.font = `800 ${Math.max(8, Math.round(bodyH * 0.24))}px monospace`;
      ctx.textAlign = 'right';
      ctx.fillText(minText, bx + w - w * 0.035, ry);
    });
  }

  ctx.restore();
}

/**
 * Plaque nominative émaillée bleue RATP de station avec bordure blanche et badge rose ligne 7.
 */
export function getM7StationSignTexture(stationName: string, subtitle?: string): HTMLCanvasElement {
  const key = `m7|${stationName}|${subtitle ?? ''}`;
  const cached = m7SignCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const c = canvas.getContext('2d')!;

  c.fillStyle = '#FFFFFF';
  c.fillRect(0, 0, 512, 128);
  c.fillStyle = '#1E3A8A';
  c.fillRect(8, 8, 496, 112);
  c.strokeStyle = '#93C5FD';
  c.lineWidth = 2;
  c.strokeRect(12, 12, 488, 104);

  // Pastille ligne 7
  c.fillStyle = M7_COLORS.linePink;
  c.beginPath();
  c.arc(58, 64, 30, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#0F172A';
  c.font = '900 38px sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('7', 58, 66);

  // Nom de la station
  c.fillStyle = '#FFFFFF';
  const fontSize = stationName.length > 26 ? 26 : stationName.length > 18 ? 32 : 38;
  c.font = `700 ${fontSize}px sans-serif`;
  c.textAlign = 'center';
  c.fillText(stationName, 290, subtitle ? 52 : 66, 385);

  if (subtitle) {
    c.fillStyle = '#FBCFE8';
    c.font = '600 18px sans-serif';
    c.fillText(subtitle, 290, 88, 385);
  }

  m7SignCache.set(key, canvas);
  return canvas;
}

/**
 * Fond tunnel souterrain (remplace intégralement le ciel en surface).
 */
export function drawM7UndergroundBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  horizonY: number,
  inStation: boolean
) {
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  if (inStation) {
    grad.addColorStop(0, '#1B2432');
    grad.addColorStop(0.5, '#111827');
    grad.addColorStop(1, '#0B1018');
  } else {
    grad.addColorStop(0, '#05080D');
    grad.addColorStop(0.45, '#0B1017');
    grad.addColorStop(1, '#141B24');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Halo lointain de profondeur tunnel
  const glow = ctx.createRadialGradient(
    width * 0.5,
    horizonY,
    8,
    width * 0.5,
    horizonY,
    Math.max(width, height) * 0.35
  );
  glow.addColorStop(0, inStation ? 'rgba(226,232,240,0.22)' : 'rgba(148,163,184,0.10)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Palette de décor thématique pour les stations emblématiques et courantes.
 */
function getStationPalette(scenery: SceneryTheme): {
  wall: string;
  accent: string;
  vault: string;
  stripe: string;
  tileLines: boolean;
  labelTag?: string;
} {
  switch (scenery) {
    case 'M7_THEMATIC_CHAUSSEE':
      return {
        wall: '#ECE7DC',
        accent: '#B91C1C',
        vault: '#D7E0EE',
        stripe: '#1D4ED8',
        tileLines: false,
        labelTag: 'Fresque 1989',
      };
    case 'M7_THEMATIC_LOUVRE':
      return {
        wall: '#F5EFE6',
        accent: '#7F1D1D',
        vault: '#E7DED1',
        stripe: '#92400E',
        tileLines: true,
        labelTag: 'Musée du Louvre',
      };
    case 'M7_THEMATIC_PONT_NEUF':
      return {
        wall: '#E2E8F0',
        accent: '#CA8A04',
        vault: '#CBD5E1',
        stripe: '#854D0E',
        tileLines: true,
        labelTag: 'Hôtel de la Monnaie',
      };
    case 'M7_THEMATIC_SULLY':
      return {
        wall: '#D8E3E7',
        accent: '#0F766E',
        vault: '#C8D6DC',
        stripe: '#334155',
        tileLines: false,
        labelTag: 'Quais minéraux',
      };
    case 'M7_THEMATIC_PLACE_ITALIE':
      return {
        wall: '#EFEAE4',
        accent: '#C2410C',
        vault: '#E2E8F0',
        stripe: '#0D9488',
        tileLines: true,
        labelTag: 'Céramiques',
      };
    case 'M7_HUB_GRAND':
      return {
        wall: '#EEF2F6',
        accent: '#1E3A8A',
        vault: '#DCE3EC',
        stripe: M7_COLORS.linePink,
        tileLines: true,
      };
    case 'M7_BIFURCATION_MB':
      return {
        wall: '#E2E8F0',
        accent: M7_COLORS.linePinkDark,
        vault: '#CBD5E1',
        stripe: '#1E3A8A',
        tileLines: true,
        labelTag: 'BIFURCATION VJF / IVR',
      };
    case 'M7_BOX_CONCRETE':
      return {
        wall: '#D1D5DB',
        accent: '#374151',
        vault: '#9CA3AF',
        stripe: M7_COLORS.linePink,
        tileLines: false,
      };
    case 'M7_TERMINUS_MODERN':
      return {
        wall: '#E5E7EB',
        accent: M7_COLORS.linePinkDark,
        vault: '#CBD5E1',
        stripe: M7_COLORS.jadeGreen,
        tileLines: false,
      };
    case 'M7_DEPOT_YARD':
      return {
        wall: '#64748B',
        accent: M7_COLORS.jadeGreen,
        vault: '#475569',
        stripe: '#F59E0B',
        tileLines: false,
      };
    default:
      return {
        wall: M7_COLORS.tileWhite,
        accent: '#1E3A8A',
        vault: M7_COLORS.tileShade,
        stripe: M7_COLORS.linePink,
        tileLines: true,
      };
  }
}

/**
 * Dessine une tranche de tunnel souterrain (voûte en berceau ou cadre béton),
 * avec câbles latéraux, éclairage ponctuel, 3e rail 750 V et bifurcation Maison Blanche.
 */
export function drawM7TunnelSlice(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  s0: number,
  s1: number,
  inStation: StationSliceInfo | null,
  style: 'VAULT' | 'BOX',
  direction: Direction,
  routeLengthM: number,
  activeBranch: M7Branch
) {
  const worldS = direction === 'SOUTHBOUND' ? (s0 + s1) * 0.5 : routeLengthM - (s0 + s1) * 0.5;
  const isBifurcZone = Math.abs(worldS - M7_BIFURCATION_WORLD_S) < 220 && worldS > M7_BIFURCATION_WORLD_S - 120;
  const nearChoisy = activeBranch === 'IVRY' && Math.abs(worldS - M7_CHOISY_DEPOT_WORLD_S) < 160;

  const baseHalfLeft = inStation ? 7.4 : isBifurcZone ? 9.5 : M7_OPPOSITE_TRACK_OFFSET_M - 2.35;
  const baseHalfRight = inStation ? 4.35 : isBifurcZone || nearChoisy ? 5.8 : 2.55;
  const wallH = inStation ? 5.4 : isBifurcZone ? 5.0 : 4.25;
  const archTopY = inStation ? 6.6 : isBifurcZone ? 5.8 : 4.95;

  const p0BL = cam.project(baseHalfLeft, 0, s0);
  const p1BL = cam.project(baseHalfLeft, 0, s1);
  const p0BR = cam.project(baseHalfRight, 0, s0);
  const p1BR = cam.project(baseHalfRight, 0, s1);
  const p0TL = cam.project(baseHalfLeft, wallH, s0);
  const p1TL = cam.project(baseHalfLeft, wallH, s1);
  const p0TR = cam.project(baseHalfRight, wallH, s0);
  const p1TR = cam.project(baseHalfRight, wallH, s1);
  const p0C = cam.project((baseHalfLeft + baseHalfRight) * 0.5, archTopY, s0);
  const p1C = cam.project((baseHalfLeft + baseHalfRight) * 0.5, archTopY, s1);

  if (!p0BL || !p1BL || !p0BR || !p1BR || !p0TL || !p1TL || !p0TR || !p1TR || !p0C || !p1C) {
    return;
  }

  const distFade = Math.max(0.18, Math.min(1, 1 - p0BL.rz / 195));
  const rib = Math.floor(s0 / 8) % 2 === 0;

  if (inStation) {
    const pal = getStationPalette(inStation.scenery);
    // Murs latéraux station (carrelage blanc ou décor thématique)
    ctx.fillStyle = pal.wall;
    ctx.globalAlpha = distFade * 0.96;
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

    // Voûte / plafond lumineux station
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

    // Bandeau couleur ligne / décor thématique sur les murs
    const p0SB1 = cam.project(baseHalfRight - 0.04, 2.3, s0);
    const p1SB1 = cam.project(baseHalfRight - 0.04, 2.3, s1);
    const p0SB2 = cam.project(baseHalfRight - 0.04, 2.85, s0);
    const p1SB2 = cam.project(baseHalfRight - 0.04, 2.85, s1);
    if (p0SB1 && p1SB1 && p0SB2 && p1SB2) {
      ctx.fillStyle = pal.accent;
      ctx.beginPath();
      ctx.moveTo(p0SB1.x, p0SB1.y);
      ctx.lineTo(p1SB1.x, p1SB1.y);
      ctx.lineTo(p1SB2.x, p1SB2.y);
      ctx.lineTo(p0SB2.x, p0SB2.y);
      ctx.closePath();
      ctx.fill();
    }

    // Détails thématiques emblématiques
    if (inStation.scenery === 'M7_THEMATIC_PONT_NEUF' && Math.floor(s0 / 12) % 2 === 0) {
      const coinP = cam.project(baseHalfRight - 0.06, 3.65, (s0 + s1) * 0.5);
      if (coinP && coinP.scale > 4) {
        const cr = Math.min(28, coinP.scale * 0.55);
        ctx.fillStyle = '#EAB308';
        ctx.strokeStyle = '#854D0E';
        ctx.lineWidth = Math.max(1, cr * 0.14);
        ctx.beginPath();
        ctx.arc(coinP.x, coinP.y, cr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (inStation.scenery === 'M7_THEMATIC_CHAUSSEE') {
      const f0 = cam.project((baseHalfLeft + baseHalfRight) * 0.5 - 2.2, archTopY - 0.3, s0);
      const f1 = cam.project((baseHalfLeft + baseHalfRight) * 0.5 + 2.2, archTopY - 0.3, s1);
      if (f0 && f1) {
        ctx.fillStyle = rib ? 'rgba(29,78,216,0.35)' : 'rgba(185,28,28,0.32)';
        ctx.fillRect(Math.min(f0.x, f1.x), Math.min(f0.y, f1.y), Math.abs(f1.x - f0.x) + 12, Math.max(4, Math.abs(f1.y - f0.y) + 8));
      }
    } else if (inStation.scenery === 'M7_THEMATIC_PLACE_ITALIE' && rib) {
      const m0 = cam.project(baseHalfRight - 0.05, 1.8, s0);
      const m1 = cam.project(baseHalfRight - 0.05, 1.8, s1);
      if (m0 && m1) {
        ctx.strokeStyle = '#0D9488';
        ctx.lineWidth = Math.max(2, m0.scale * 0.18);
        ctx.beginPath();
        ctx.moveTo(m0.x, m0.y);
        ctx.lineTo(m1.x, m1.y);
        ctx.stroke();
      }
    }

    // Rampe lumineuse LED continue au plafond de la station
    const l0 = cam.project((baseHalfLeft + baseHalfRight) * 0.5, archTopY - 0.25, s0);
    const l1 = cam.project((baseHalfLeft + baseHalfRight) * 0.5, archTopY - 0.25, s1);
    if (l0 && l1) {
      ctx.strokeStyle = '#F0F9FF';
      ctx.lineWidth = Math.max(1.5, l0.scale * 0.22);
      ctx.beginPath();
      ctx.moveTo(l0.x, l0.y);
      ctx.lineTo(l1.x, l1.y);
      ctx.stroke();
    }

    // Joints de carrelage discrets
    if (pal.tileLines && rib) {
      ctx.strokeStyle = 'rgba(100,116,139,0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(p0BR.x, p0BR.y);
      ctx.lineTo(p0TR.x, p0TR.y);
      ctx.moveTo(p0BL.x, p0BL.y);
      ctx.lineTo(p0TL.x, p0TL.y);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
  } else {
    // Tunnel courant (béton / maçonnerie sombre avec néons périodiques)
    ctx.fillStyle = rib ? M7_COLORS.tunnelBrick : M7_COLORS.tunnelConcrete;
    ctx.globalAlpha = Math.max(0.28, distFade);

    // Mur gauche
    ctx.beginPath();
    ctx.moveTo(p0BL.x, p0BL.y);
    ctx.lineTo(p1BL.x, p1BL.y);
    ctx.lineTo(p1TL.x, p1TL.y);
    ctx.lineTo(p0TL.x, p0TL.y);
    ctx.closePath();
    ctx.fill();

    // Mur droit
    ctx.beginPath();
    ctx.moveTo(p0BR.x, p0BR.y);
    ctx.lineTo(p1BR.x, p1BR.y);
    ctx.lineTo(p1TR.x, p1TR.y);
    ctx.lineTo(p0TR.x, p0TR.y);
    ctx.closePath();
    ctx.fill();

    // Voûte / plafond
    ctx.fillStyle = rib ? '#131922' : '#18202B';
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

    // Chemins de câbles latéraux
    const cR0 = cam.project(baseHalfRight - 0.08, 1.85, s0);
    const cR1 = cam.project(baseHalfRight - 0.08, 1.85, s1);
    if (cR0 && cR1) {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = Math.max(1, cR0.scale * 0.14);
      ctx.beginPath();
      ctx.moveTo(cR0.x, cR0.y);
      ctx.lineTo(cR1.x, cR1.y);
      ctx.stroke();
    }

    // Éclairages muraux périodiques (repère fort de vitesse en tunnel)
    if (Math.floor(s0 / 24) !== Math.floor(s1 / 24)) {
      const lmR = cam.project(baseHalfRight - 0.12, 3.05, s0);
      const lmL = cam.project(baseHalfLeft + 0.12, 3.05, s0);
      if (lmR && lmR.scale > 2) {
        const lr = Math.min(11, lmR.scale * 0.22);
        ctx.fillStyle = 'rgba(254, 243, 199, 0.92)';
        ctx.beginPath();
        ctx.arc(lmR.x, lmR.y, lr, 0, Math.PI * 2);
        ctx.fill();
      }
      if (lmL && lmL.scale > 2) {
        const lr = Math.min(9, lmL.scale * 0.18);
        ctx.fillStyle = 'rgba(226, 232, 240, 0.7)';
        ctx.beginPath();
        ctx.arc(lmL.x, lmL.y, lr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // Ballast sombre & 3e rail 750 V CC continu (des deux côtés)
  const tr0 = cam.project(1.06, 0.2, s0);
  const tr1 = cam.project(1.06, 0.2, s1);
  if (tr0 && tr1) {
    ctx.strokeStyle = M7_COLORS.thirdRailCover;
    ctx.lineWidth = Math.max(1.2, tr0.scale * 0.16);
    ctx.beginPath();
    ctx.moveTo(tr0.x, tr0.y);
    ctx.lineTo(tr1.x, tr1.y);
    ctx.stroke();
    ctx.strokeStyle = M7_COLORS.thirdRailSteel;
    ctx.lineWidth = Math.max(0.8, tr0.scale * 0.05);
    ctx.beginPath();
    ctx.moveTo(tr0.x, tr0.y + 1);
    ctx.lineTo(tr1.x, tr1.y + 1);
    ctx.stroke();
  }

  const oppTrX = M7_OPPOSITE_TRACK_OFFSET_M - 1.06;
  const otr0 = cam.project(oppTrX, 0.2, s0);
  const otr1 = cam.project(oppTrX, 0.2, s1);
  if (otr0 && otr1) {
    ctx.strokeStyle = M7_COLORS.thirdRailCover;
    ctx.lineWidth = Math.max(1, otr0.scale * 0.14);
    ctx.beginPath();
    ctx.moveTo(otr0.x, otr0.y);
    ctx.lineTo(otr1.x, otr1.y);
    ctx.stroke();
  }

  // Rails secondaires visibles à la bifurcation Maison Blanche
  if (isBifurcZone) {
    const otherBranch: M7Branch = activeBranch === 'VILLEJUIF' ? 'IVRY' : 'VILLEJUIF';
    const ox0 = evaluateM7BifurcationBranchOffsetX(s0, direction, routeLengthM, otherBranch);
    const ox1 = evaluateM7BifurcationBranchOffsetX(s1, direction, routeLengthM, otherBranch);
    const r0 = cam.project(ox0, 0.05, s0);
    const r1 = cam.project(ox1, 0.05, s1);
    if (r0 && r1) {
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = Math.max(1.4, r0.scale * 0.14);
      ctx.beginPath();
      ctx.moveTo(r0.x, r0.y);
      ctx.lineTo(r1.x, r1.y);
      ctx.stroke();
    }
  }

  // Embranchement visuel vers les Ateliers de Choisy
  if (nearChoisy) {
    const cx0 = evaluateM7ChoisyDepotX(s0, direction, routeLengthM);
    const cx1 = evaluateM7ChoisyDepotX(s1, direction, routeLengthM);
    const r0 = cam.project(cx0, 0.05, s0);
    const r1 = cam.project(cx1, 0.05, s1);
    if (r0 && r1) {
      ctx.strokeStyle = M7_COLORS.jadeGreen;
      ctx.lineWidth = Math.max(1.6, r0.scale * 0.18);
      ctx.beginPath();
      ctx.moveTo(r0.x, r0.y);
      ctx.lineTo(r1.x, r1.y);
      ctx.stroke();
    }
  }
}

export interface StationSliceInfo {
  id: string;
  name: string;
  scenery: SceneryTheme;
  startS: number;
  endS: number;
}

/**
 * Signalétique bleue « Sortie » suspendue + portique bifurcation Maison Blanche.
 */
export function drawM7StationSignage(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  st: RouteStation,
  bifurcation: M7BifurcationState | null
) {
  const sideX = st.platformSide === 'RIGHT' ? 2.8 : -6.2;
  const pSign = cam.project(sideX, 3.15, st.s);
  if (pSign && pSign.rz > 3 && pSign.rz < 120) {
    const sw = Math.min(180, Math.max(36, pSign.scale * 3.1));
    const sh = sw * 0.25;
    const tex = getM7StationSignTexture(
      st.name,
      st.m7Branch === 'VILLEJUIF'
        ? 'Branche Villejuif'
        : st.m7Branch === 'IVRY'
          ? "Branche Mairie d'Ivry"
          : st.id === 'm7-maison-blanche'
            ? 'Bifurcation · Villejuif / Mairie d’Ivry'
            : undefined
    );
    ctx.drawImage(tex, pSign.x - sw * 0.5, pSign.y - sh * 0.5, sw, sh);
  }

  // Panneau bleu « Sortie » typique du métro de Paris
  const pSortie = cam.project(sideX, 3.85, st.s + 18);
  if (pSortie && pSortie.rz > 4 && pSortie.rz < 110) {
    const w = Math.min(82, Math.max(20, pSortie.scale * 1.4));
    const h = w * 0.34;
    ctx.save();
    ctx.fillStyle = M7_COLORS.sortieBlue;
    ctx.fillRect(pSortie.x - w * 0.5, pSortie.y - h * 0.5, w, h);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(0.8, h * 0.08);
    ctx.strokeRect(pSortie.x - w * 0.5, pSortie.y - h * 0.5, w, h);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${Math.max(7, Math.round(h * 0.52))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Sortie', pSortie.x, pSortie.y + 0.5);
    ctx.restore();
  }

  // Signalétique spéciale à Maison Blanche
  if (st.id === 'm7-maison-blanche' && bifurcation) {
    const pBif = cam.project(-1.5, 4.1, st.s + 42);
    if (pBif && pBif.rz > 5 && pBif.rz < 140) {
      const w = Math.min(240, Math.max(60, pBif.scale * 4.4));
      const h = w * 0.22;
      ctx.save();
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.roundRect(pBif.x - w * 0.5, pBif.y - h * 0.5, w, h, 4);
      ctx.fill();
      ctx.strokeStyle = M7_COLORS.linePink;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = `800 ${Math.max(6, Math.round(h * 0.32))}px sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = bifurcation.activeBranchSouth === 'VILLEJUIF' ? '#4ADE80' : '#94A3B8';
      ctx.fillText('← VILLEJUIF', pBif.x - w * 0.44, pBif.y);
      ctx.textAlign = 'right';
      ctx.fillStyle = bifurcation.activeBranchSouth === 'IVRY' ? '#4ADE80' : '#94A3B8';
      ctx.fillText("MAIRIE D'IVRY →", pBif.x + w * 0.44, pBif.y);
      ctx.restore();
    }
  }
}

/**
 * Signal lumineux métro RATP (Rouge, Vert, Blanc, Violet de manœuvre).
 */
export function drawM7MetroSignal3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  sPos: number,
  lateralX: number,
  aspect: 'GREEN' | 'RED' | 'WHITE' | 'VIOLET'
) {
  const pBase = cam.project(lateralX, 0, sPos);
  const pHead = cam.project(lateralX, 2.55, sPos);
  if (!pBase || !pHead || pBase.rz < 2 || pBase.rz > 210) return;

  const r = Math.min(13, Math.max(2.5, pHead.scale * 0.24));
  ctx.save();
  // Mât
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = Math.max(1.5, r * 0.4);
  ctx.beginPath();
  ctx.moveTo(pBase.x, pBase.y);
  ctx.lineTo(pHead.x, pHead.y);
  ctx.stroke();

  // Boîtier cible noire
  ctx.fillStyle = '#090D12';
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(pHead.x - r * 1.15, pHead.y - r * 2.2, r * 2.3, r * 4.4, r * 0.8);
  ctx.fill();
  ctx.stroke();

  const colorMap: Record<typeof aspect, string> = {
    GREEN: '#22C55E',
    RED: '#EF4444',
    WHITE: '#F8FAFC',
    VIOLET: '#A855F7',
  };
  const lit = colorMap[aspect];
  const ly = aspect === 'GREEN' ? pHead.y - r * 1.1 : aspect === 'WHITE' ? pHead.y : pHead.y + r * 1.1;

  ctx.shadowColor = lit;
  ctx.shadowBlur = r * 2.2;
  ctx.fillStyle = lit;
  ctx.beginPath();
  ctx.arc(pHead.x, ly, r * 0.72, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Face avant / arrière réaliste du matériel fer MF 77 rénové (blanc & vert jade IDFM,
 * profil galbé, masque frontal noir, girouette LED ambre, phares/feux rouges).
 */
export function drawMf77EndMask3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  noseS: number,
  centerX: number,
  facingCamera: boolean,
  destinationLabel: string,
  headlightsOn: boolean
) {
  const halfWBot = 1.16;
  const halfWWaist = 1.24; // profil galbé caractéristique MF 77 (2,46 m)
  const halfWTop = 1.11;

  const pBL = cam.project(centerX - halfWBot, 0.42, noseS);
  const pBR = cam.project(centerX + halfWBot, 0.42, noseS);
  const pML = cam.project(centerX - halfWWaist, 1.85, noseS);
  const pMR = cam.project(centerX + halfWWaist, 1.85, noseS);
  const pTL = cam.project(centerX - halfWTop, 3.22, noseS);
  const pTR = cam.project(centerX + halfWTop, 3.22, noseS);
  const pRoof = cam.project(centerX, 3.46, noseS);
  if (!pBL || !pBR || !pML || !pMR || !pTL || !pTR || !pRoof) return;

  ctx.save();
  // Carrosserie blanche galbée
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

  // Bande vert jade IDFM / RATP caractéristique en bas de caisse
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

  // Masque frontal noir MF 77
  const wL = cam.project(centerX - 0.96, 2.75, noseS);
  const wR = cam.project(centerX + 0.96, 2.75, noseS);
  const wBL = cam.project(centerX - 0.96, 1.55, noseS);
  const wBR = cam.project(centerX + 0.96, 1.55, noseS);
  if (wL && wR && wBL && wBR) {
    ctx.fillStyle = M7_COLORS.maskBlack;
    ctx.beginPath();
    ctx.moveTo(wBL.x, wBL.y);
    ctx.lineTo(wL.x, wL.y);
    ctx.lineTo(wR.x, wR.y);
    ctx.lineTo(wBR.x, wBR.y);
    ctx.closePath();
    ctx.fill();

    // Pare-brise vitré légèrement bleuté
    ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
    const glassW = (wR.x - wL.x) * 0.86;
    const glassH = (wBL.y - wL.y) * 0.62;
    ctx.fillRect(wL.x + (wR.x - wL.x) * 0.07, wL.y + (wBL.y - wL.y) * 0.25, glassW, glassH);

    // Girouette LED destination ambre en haut du masque
    const gText = destinationLabel.toUpperCase().slice(0, 18);
    if (glassW > 26) {
      ctx.fillStyle = '#020617';
      ctx.fillRect(wL.x + glassW * 0.08, wL.y + 2, glassW * 0.84, Math.max(8, glassH * 0.28));
      ctx.fillStyle = '#FBBF24';
      ctx.font = `800 ${Math.max(6, Math.round(glassH * 0.22))}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(gText, (wL.x + wR.x) * 0.5, wL.y + 2 + Math.max(8, glassH * 0.28) * 0.52);
    }
  }

  // Phares avant / feux rouges arrière
  const hlL = cam.project(centerX - 0.78, 0.96, noseS);
  const hlR = cam.project(centerX + 0.78, 0.96, noseS);
  const lightCol = facingCamera
    ? (headlightsOn ? '#FEF9C3' : '#CBD5E1')
    : '#EF4444';
  for (const hp of [hlL, hlR]) {
    if (!hp) continue;
    const lr = Math.max(2, Math.min(10, hp.scale * 0.16));
    ctx.shadowColor = lightCol;
    ctx.shadowBlur = headlightsOn || !facingCamera ? lr * 2.1 : 0;
    ctx.fillStyle = lightCol;
    ctx.beginPath();
    ctx.arc(hp.x, hp.y, lr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;

  // Cartouche rose « 7 » discret en façade
  const pBadge = cam.project(centerX, 1.38, noseS);
  if (pBadge && pBadge.scale > 6) {
    const br = Math.min(11, Math.max(4, pBadge.scale * 0.16));
    ctx.fillStyle = M7_COLORS.linePink;
    ctx.beginPath();
    ctx.arc(pBadge.x, pBadge.y, br, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0F172A';
    ctx.font = `900 ${Math.max(7, Math.round(br * 1.25))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('7', pBadge.x, pBadge.y + 0.5);
  }
  ctx.restore();
}

/**
 * Texture du bandeau intérieur SIVE / ASVA rénové de la ligne 7 (plafond résille + LED T8).
 */
export function drawMf77InteriorBanner(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  nextStationName: string,
  destinationLabel: string
) {
  ctx.save();
  // Plafond en résille métallique subtile en haut de vue intérieure
  const ceilH = Math.round(height * 0.11);
  ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
  ctx.fillRect(0, 0, width, ceilH);

  // Motifs résille métallique
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1;
  for (let x = 0; x < width; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 12, ceilH);
    ctx.stroke();
  }

  // Tubes LED T8 lumineux
  ctx.fillStyle = 'rgba(240, 249, 255, 0.88)';
  ctx.fillRect(width * 0.12, ceilH * 0.36, width * 0.24, 5);
  ctx.fillRect(width * 0.64, ceilH * 0.36, width * 0.24, 5);

  // Afficheur central ASVA ligne 7
  const bw = Math.min(360, width * 0.44);
  const bh = Math.max(30, ceilH * 0.58);
  const bx = (width - bw) * 0.5;
  const by = (ceilH - bh) * 0.5;
  ctx.fillStyle = '#0B1220';
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, 6);
  ctx.fill();
  ctx.strokeStyle = M7_COLORS.linePink;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = M7_COLORS.linePink;
  ctx.beginPath();
  ctx.arc(bx + bh * 0.5, by + bh * 0.5, bh * 0.32, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0F172A';
  ctx.font = `900 ${Math.round(bh * 0.4)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('7', bx + bh * 0.5, by + bh * 0.52);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${Math.round(bh * 0.32)}px sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText(`→ ${destinationLabel.slice(0, 22)}`, bx + bh * 0.95, by + bh * 0.36);
  ctx.fillStyle = '#FBCFE8';
  ctx.font = `600 ${Math.round(bh * 0.25)}px sans-serif`;
  ctx.fillText(`Prochain : ${nextStationName.slice(0, 24)}`, bx + bh * 0.95, by + bh * 0.7);
  ctx.restore();
}
