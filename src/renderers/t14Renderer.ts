import {
  Direction,
  IntersectionState,
  RailStructureLandmark,
  RouteStation,
  SceneryTheme,
  StationArrivalEntry,
} from '../sim/types';

/**
 * t14Renderer.ts
 *
 * Moteur de rendu graphique 2D/3D dédié exclusivement à la ligne T14
 * (Tram-Train Esbly ↔ Crécy-la-Chapelle, ancienne branche de la Ligne P).
 *
 * Sépare complètement le code visuel T14 du T9 pour garantir :
 * - Voie unique ferroviaire (ballast, traverses, rails Vignole, évitement Couilly)
 * - Décors ruraux / péri-urbains de la Vallée du Grand Morin (villages briards, petites routes, champs, vergers)
 * - Passages à niveau PN n°1 à 7 avec demi-barrières oscillantes, feux clignotants et croix St-André
 * - Ouvrages d'art (Pont métallique Canal de Chalifert, Viaducs D5D & A4, Pont sur le Grand Morin)
 * - Écrans de gare SNCF Transilien INFOGARE / IENA (LCD bleu/blanc)
 * - Écrans SIVE/PIS voyageurs embarqués Citadis Dualis (4 gares, logo T14 turquoise #00A88F)
 * - Matériel roulant Alstom Citadis Dualis U 53600 (4 caisses, 4 portes, nez profilé, attelage Scharfenberg)
 */

export interface Camera3DLike {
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
  project: (x: number, y: number, s: number) => {
    x: number;
    y: number;
    scale: number;
    rx: number;
    ry: number;
    rz: number;
    wy: number;
  } | null;
  projectRaw: (x: number, y: number, s: number) => {
    x: number;
    y: number;
    scale: number;
    rx: number;
    ry: number;
    rz: number;
    wy: number;
  };
}

type CameraPoint = ReturnType<Camera3DLike['projectRaw']>;

// Couleurs officielles IDFM & SNCF Transilien pour T14
export const T14_COLORS = {
  lineTurquoise: '#00A88F',
  lineAccent: '#2DD4BF',
  sncfNavy: '#0B2447',
  sncfBlueHeader: '#19376D',
  sncfCarmillon: '#C8102E',
  ballastGrey: '#475569',
  sleeperConcrete: '#94A3B8',
  sleeperWood: '#451A03',
  countryAsphalt: '#334155',
  grassEmbankment: '#2D5A27',
  briardStone: '#D4C5B9',
  tileRoofRed: '#9A3412',
  tileRoofTerracotta: '#B45309',
};

// Cache des textures générées
const t14TextureCache = new Map<string, HTMLCanvasElement>();

/**
 * Dessine un écran de gare SNCF Transilien INFOGARE / IENA (LCD bleu/blanc avec cartouche T14 turquoise).
 * Remplace intégralement le panneau SIEL T9 sur les stations du T14.
 */
export function drawT14InfogareBoard(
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
  endOfService = false,
  endOfServiceMessage: string | null = null
) {
  ctx.save();
  const radius = Math.min(6, h * 0.1);

  // 1. Châssis métallique bleu nuit SNCF Transilien
  ctx.fillStyle = T14_COLORS.sncfNavy;
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, radius);
  ctx.fill();

  ctx.strokeStyle = interruptedZone ? '#EF4444' : endOfService ? '#F59E0B' : '#38BDF8';
  ctx.lineWidth = Math.max(0.8, h * 0.022);
  ctx.stroke();

  // 2. Bandeau supérieur d'information (En-tête bleu avec logo T14 et horloge)
  const headerH = h * 0.26;
  ctx.fillStyle = T14_COLORS.sncfBlueHeader;
  ctx.fillRect(bx + 1, by + 1, w - 2, headerH);

  // Logo carré turquoise T14
  const badgeSize = Math.max(10, headerH * 0.72);
  const badgeX = bx + 6;
  const badgeY = by + (headerH - badgeSize) * 0.5;
  ctx.fillStyle = T14_COLORS.lineTurquoise;
  ctx.beginPath();
  ctx.roundRect(badgeX, badgeY, badgeSize, badgeSize, 2);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 ${Math.max(7, Math.round(badgeSize * 0.58))}px "Outfit", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('T14', badgeX + badgeSize * 0.5, badgeY + badgeSize * 0.54);

  // Nom de la gare dans le bandeau
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${Math.max(7, Math.round(headerH * 0.44))}px "Outfit", sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText(stationName.toUpperCase(), badgeX + badgeSize + 6, by + headerH * 0.54);

  // Horloge numérique blanche en haut à droite
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${Math.max(7, Math.round(headerH * 0.44))}px "JetBrains Mono", monospace`;
  ctx.textAlign = 'right';
  ctx.fillText(clockLabel, bx + w - 8, by + headerH * 0.54);

  // 3. Tableau des départs LCD (ou panneau TRAFIC INTERROMPU / FIN DE SERVICE)
  const tableY = by + headerH + 2;
  const tableH = h - headerH - h * 0.22;

  if (interruptedZone) {
    ctx.fillStyle = 'rgba(127, 29, 29, 0.85)';
    ctx.fillRect(bx + 6, tableY + 4, w - 12, Math.max(16, tableH - 8));
    ctx.strokeStyle = '#F87171';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx + 6, tableY + 4, w - 12, Math.max(16, tableH - 8));

    const titlePx = Math.max(11, Math.min(26, Math.round(tableH * 0.34)));
    ctx.fillStyle = '#FEF08A';
    ctx.font = `800 ${titlePx}px "Outfit", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TRAFIC INTERROMPU', bx + w * 0.5, tableY + tableH * 0.4, w - 24);

    const subPx = Math.max(8, Math.min(14, Math.round(tableH * 0.18)));
    ctx.fillStyle = '#FCA5A5';
    ctx.font = `600 ${subPx}px "Outfit", sans-serif`;
    ctx.fillText('Desserte suspendue sur ce tronçon', bx + w * 0.5, tableY + tableH * 0.72, w - 24);
  } else if (endOfService) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(bx + 6, tableY + 4, w - 12, Math.max(16, tableH - 8));
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx + 6, tableY + 4, w - 12, Math.max(16, tableH - 8));

    const titlePx = Math.max(11, Math.min(26, Math.round(tableH * 0.34)));
    ctx.fillStyle = '#FBBF24';
    ctx.font = `800 ${titlePx}px "Outfit", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FIN DE SERVICE', bx + w * 0.5, tableY + tableH * 0.38, w - 24);

    const subPx = Math.max(8, Math.min(14, Math.round(tableH * 0.18)));
    ctx.fillStyle = '#E2E8F0';
    ctx.font = `600 ${subPx}px "Outfit", sans-serif`;
    ctx.fillText('Dernier train passé · Reprise demain matin', bx + w * 0.5, tableY + tableH * 0.71, w - 24);
  } else {
    const rowCount = Math.min(4, Math.max(2, arrivals.length));
    const rowH = tableH / rowCount;

    for (let r = 0; r < rowCount; r++) {
      const arr = arrivals[r];
      const ry = tableY + r * rowH;
      const isOdd = r % 2 === 1;

      // Fond de ligne
      ctx.fillStyle = isOdd ? 'rgba(25, 55, 109, 0.45)' : 'rgba(11, 36, 71, 0.65)';
      ctx.fillRect(bx + 2, ry, w - 4, rowH - 1);

      const dest = arr?.destinationLabel || fallbackDest;
      const missionCode = arr?.isLastTram ? 'DER.' : 'T14';
      const voieLabel = 'V.1';

      const fontPx = Math.max(7, Math.min(18, Math.round(rowH * (rowCount >= 4 ? 0.56 : 0.48))));
      ctx.font = `800 ${fontPx}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.fillStyle = arr?.isLastTram ? '#FBBF24' : T14_COLORS.lineAccent;
      ctx.fillText(missionCode, bx + 6, ry + rowH * 0.54);

      // Voie
      ctx.fillStyle = '#94A3B8';
      ctx.font = `600 ${Math.max(6, Math.round(fontPx * 0.84))}px "Outfit", sans-serif`;
      ctx.fillText(voieLabel, bx + w * 0.17, ry + rowH * 0.54);

      // Destination
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${fontPx}px "Outfit", sans-serif`;
      const cleanDest = dest.replace(/^Vers\s+/i, '');
      ctx.fillText(
        arr?.isLastTram ? `${cleanDest} (Dernier)` : cleanDest,
        bx + w * 0.28,
        ry + rowH * 0.54,
        w * 0.46
      );

      // Temps d'attente / Statut
      ctx.textAlign = 'right';
      if (arr) {
        if (arr.departingImminent) {
          ctx.fillStyle = '#34D399';
          ctx.font = `800 ${Math.max(7, Math.round(fontPx * 0.92))}px "Outfit", sans-serif`;
          ctx.fillText('Dép. imm.', bx + w - 8, ry + rowH * 0.54);
        } else if (arr.atPlatform) {
          ctx.fillStyle = '#34D399';
          ctx.font = `800 ${fontPx}px "Outfit", sans-serif`;
          ctx.fillText('À quai', bx + w - 8, ry + rowH * 0.54);
        } else if (arr.approaching) {
          ctx.fillStyle = '#FDE047';
          ctx.font = `800 ${Math.max(7, Math.round(fontPx * 0.9))}px "Outfit", sans-serif`;
          ctx.fillText('À l’approche', bx + w - 8, ry + rowH * 0.54);
        } else if (arr.delayed) {
          ctx.fillStyle = '#F87171';
          ctx.font = `700 ${Math.max(6, Math.round(fontPx * 0.85))}px "Outfit", sans-serif`;
          ctx.fillText(
            arr.etaMinutes >= 2 ? `Ret. ${arr.etaMinutes} min` : 'Retardé',
            bx + w - 8,
            ry + rowH * 0.54
          );
        } else {
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `800 ${fontPx}px "JetBrains Mono", monospace`;
          ctx.fillText(`${arr.etaMinutes} min`, bx + w - 8, ry + rowH * 0.54);
        }
      } else {
        ctx.fillStyle = '#64748B';
        ctx.fillText('--', bx + w - 8, ry + rowH * 0.54);
      }
    }
  }

  // 4. Bandeau inférieur de défilement / Info trafic / Fin de service
  const footerY = by + h - h * 0.2;
  const footerH = h * 0.18;
  ctx.fillStyle = '#061325';
  ctx.fillRect(bx + 1, footerY, w - 2, footerH);

  ctx.font = `600 ${Math.max(6, Math.round(footerH * 0.65))}px "Outfit", sans-serif`;
  ctx.textAlign = 'left';
  if (lineDisruptionMessage) {
    ctx.fillStyle = '#FBBF24';
    ctx.fillText(`⚠ T14 : ${lineDisruptionMessage}`, bx + 6, footerY + footerH * 0.62, w - 12);
  } else if (endOfService || endOfServiceMessage) {
    ctx.fillStyle = '#FBBF24';
    ctx.fillText(
      endOfService
        ? 'FIN DE SERVICE · DERNIER TRAIN PASSÉ SUR LA LIGNE T14'
        : 'DERNIER TRAIN EN CIRCULATION · FIN DE SERVICE T14',
      bx + 6,
      footerY + footerH * 0.62,
      w - 12
    );
  } else {
    ctx.fillStyle = '#94A3B8';
    ctx.fillText('Desserte : Esbly • Montry-Condé • Couilly • Villiers • Crécy', bx + 6, footerY + footerH * 0.62, w - 12);
  }

  ctx.restore();
}

/**
 * Crée la texture de plaque de gare officielle SNCF Transilien pour le T14.
 * Bleu nuit `#0B2447`, typographie blanche propre et cartouche turquoise T14.
 */
export function getT14StationSignTexture(stationName: string, destLabel: string): HTMLCanvasElement {
  const key = `t14_sign_${stationName}_${destLabel}`;
  const cached = t14TextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 200;
  const c = canvas.getContext('2d');
  if (c) {
    // Fond bleu nuit SNCF
    c.fillStyle = T14_COLORS.sncfNavy;
    c.fillRect(0, 0, canvas.width, canvas.height);

    // Filet supérieur blanc SNCF Transilien
    c.fillStyle = '#FFFFFF';
    c.fillRect(0, 0, canvas.width, 10);

    // Logo carré turquoise T14 sur la gauche
    const badgeW = 160;
    const badgeH = 160;
    const badgeX = 24;
    const badgeY = 20;
    c.fillStyle = T14_COLORS.lineTurquoise;
    c.beginPath();
    c.roundRect(badgeX, badgeY, badgeW, badgeH, 12);
    c.fill();

    c.fillStyle = '#FFFFFF';
    c.font = '900 86px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('T14', badgeX + badgeW * 0.5, badgeY + badgeH * 0.54);

    // Nom de la gare SNCF en grand
    const textX = badgeX + badgeW + 36;
    c.fillStyle = '#FFFFFF';
    c.font = '800 68px "Outfit", sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(stationName.toUpperCase(), textX, 76, canvas.width - textX - 24);

    // Mention Transilien Ligne P / Direction
    c.fillStyle = T14_COLORS.lineAccent;
    c.font = '700 36px "Outfit", sans-serif';
    c.fillText(`→ Direction ${destLabel}`, textX, 146, canvas.width - textX - 24);

    // Cadre extérieur
    c.strokeStyle = '#1E3A8A';
    c.lineWidth = 6;
    c.strokeRect(3, 3, canvas.width - 6, canvas.height - 6);
  }

  t14TextureCache.set(key, canvas);
  return canvas;
}

/**
 * Crée l'écran SIVE / PIS de plafond intérieur voyageur pour le Citadis Dualis T14.
 * Logo T14 turquoise, thermomètre avec les 5 gares de la ligne.
 */
export function drawT14SaloonPisTexture(
  destName: string,
  nextStationName: string,
  clockStr: string,
  speedKmh: number,
  stopDisplayName: string,
  isAtStop: boolean,
  extras?: {
    doorSide?: 'LEFT' | 'RIGHT' | null;
    serviceModeLabel?: string | null;
    timeMs?: number;
    distToNextM?: number;
    progressFrac?: number;
    departureCountdownLabel?: string | null;
    missionCode?: string | null;
    isExpress?: boolean;
  }
): HTMLCanvasElement {
  let canvas = t14TextureCache.get('t14_pis_canvas');
  if (!canvas || canvas.height !== 184) {
    canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 184;
    t14TextureCache.set('t14_pis_canvas', canvas);
  }
  const c = canvas.getContext('2d');
  if (!c) return canvas;

  const w = canvas.width;
  const h = canvas.height;
  const tSec = (extras?.timeMs ?? performance.now()) * 0.001;
  const pulse = 0.5 + 0.5 * Math.sin(tSec * 4.2);

  // Deep teal-navy gradient backdrop
  const bg = c.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#042227');
  bg.addColorStop(0.55, '#072F38');
  bg.addColorStop(1, '#041E26');
  c.fillStyle = bg;
  c.fillRect(0, 0, w, h);

  // Animated diagonal sheen
  const sheenX = ((tSec * 85) % (w + 220)) - 110;
  const sheen = c.createLinearGradient(sheenX - 60, 0, sheenX + 60, h);
  sheen.addColorStop(0, 'rgba(45, 212, 191, 0)');
  sheen.addColorStop(0.5, 'rgba(153, 246, 228, 0.075)');
  sheen.addColorStop(1, 'rgba(45, 212, 191, 0)');
  c.fillStyle = sheen;
  c.fillRect(0, 0, w, h);

  // Top IDFM T14 Turquoise Bar
  const hdr = c.createLinearGradient(0, 0, w, 0);
  hdr.addColorStop(0, T14_COLORS.lineTurquoise);
  hdr.addColorStop(0.65, '#0D9488');
  hdr.addColorStop(1, '#115E59');
  c.fillStyle = hdr;
  c.fillRect(0, 0, w, 42);
  c.fillStyle = '#5EEAD4';
  c.fillRect(0, 40, w, 2);

  // Badge T14 / Mission (T14-A, T14-B, T14-C)
  const missionLabel = extras?.missionCode || 'T14';
  const badgeW = missionLabel.length > 3 ? 78 : 56;
  c.fillStyle = '#FFFFFF';
  c.beginPath();
  c.roundRect(12, 7, badgeW, 28, 6);
  c.fill();
  c.fillStyle = extras?.isExpress ? '#D97706' : T14_COLORS.lineTurquoise;
  c.font = missionLabel.length > 3 ? '900 17px "Outfit", sans-serif' : '900 20px "Outfit", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(missionLabel, 12 + badgeW * 0.5, 22);

  // Direction label
  c.fillStyle = '#CCFBF1';
  c.font = '700 12px "Outfit", sans-serif';
  c.textAlign = 'left';
  c.fillText(
    extras?.serviceModeLabel
      ? 'INFORMATION'
      : extras?.isExpress
        ? 'DIRECTION · DIRECT'
        : 'DIRECTION',
    badgeW + 24,
    14
  );
  c.fillStyle = '#FFFFFF';
  c.font = '800 18px "Outfit", sans-serif';
  c.fillText(
    extras?.serviceModeLabel ? 'RAME NON ACCESSIBLE' : destName.toUpperCase(),
    badgeW + 24,
    29,
    w - 250
  );

  // Clock
  c.fillStyle = '#FEF08A';
  c.font = '800 21px "JetBrains Mono", monospace';
  c.textAlign = 'right';
  c.fillText(clockStr, w - 14, 22);

  if (extras?.serviceModeLabel) {
    c.fillStyle = '#F59E0B';
    c.beginPath();
    c.roundRect(w * 0.5 - 190, 62, 380, 74, 14);
    c.fill();
    c.fillStyle = '#0F172A';
    c.font = '900 32px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.fillText(extras.serviceModeLabel.toUpperCase(), w * 0.5, 99, 350);
    c.fillStyle = '#FDE68A';
    c.font = '700 16px "Outfit", sans-serif';
    c.fillText('Merci de ne pas monter à bord', w * 0.5, 158);
    return canvas;
  }

  if (isAtStop) {
    const depLabel = extras?.departureCountdownLabel ?? null;
    if (depLabel) {
      const isImminent = depLabel.toLowerCase().includes('imminent');
      c.save();
      c.font = '800 15px "Outfit", sans-serif';
      const badgeW = Math.min(w - 190, Math.max(195, c.measureText(depLabel.toUpperCase()).width + 32));
      const badgeX = w * 0.5 - badgeW * 0.5;
      c.fillStyle = isImminent ? 'rgba(245, 158, 11, 0.96)' : 'rgba(20, 184, 166, 0.96)';
      c.strokeStyle = isImminent ? '#FEF08A' : '#CCFBF1';
      c.lineWidth = 1.8;
      c.beginPath();
      c.roundRect(badgeX, 50, badgeW, 24, 12);
      c.fill();
      c.stroke();
      c.fillStyle = isImminent ? '#0F172A' : '#042227';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(depLabel.toUpperCase(), w * 0.5, 62.5);
      c.restore();
    } else {
      c.fillStyle = '#5EEAD4';
      c.font = '800 16px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.fillText('ARRÊT EN GARE', w * 0.5, 70);
    }

    c.fillStyle = '#FFFFFF';
    c.font = '900 36px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.fillText(stopDisplayName.toUpperCase(), w * 0.5, 110, w - 190);

    if (extras?.doorSide === 'LEFT' || extras?.doorSide === 'RIGHT') {
      const isLeft = extras.doorSide === 'LEFT';
      const boxX = isLeft ? 16 : w - 74;
      const shift = Math.sin(tSec * 6.5) * 3.2;
      const dir = isLeft ? -1 : 1;
      c.save();
      c.fillStyle = 'rgba(16, 185, 129, 0.22)';
      c.strokeStyle = 'rgba(52, 211, 153, 0.65)';
      c.lineWidth = 2;
      c.beginPath();
      c.roundRect(boxX, 72, 58, 66, 12);
      c.fill();
      c.stroke();
      const centerX = boxX + 29 + dir * shift;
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
      c.fillText(isLeft ? 'DESCENTE À GAUCHE' : 'DESCENTE À DROITE', w * 0.5, 160);
    }
  } else {
    c.fillStyle = 'rgba(20, 184, 166, 0.16)';
    c.beginPath();
    c.roundRect(14, 52, w - 28, 52, 10);
    c.fill();
    c.fillStyle = '#99F6E4';
    c.font = '700 13px "Outfit", sans-serif';
    c.textAlign = 'left';
    c.fillText('PROCHAIN ARRÊT', 28, 66);
    c.fillStyle = '#FFFFFF';
    c.font = '900 26px "Outfit", sans-serif';
    c.fillText(nextStationName, 28, 88, w - 190);

    if (extras?.distToNextM !== undefined) {
      const dM = Math.max(0, Math.round(extras.distToNextM));
      c.fillStyle = '#FEF08A';
      c.font = '800 17px "JetBrains Mono", monospace';
      c.textAlign = 'right';
      c.fillText(dM >= 1000 ? `${(dM / 1000).toFixed(1)} km` : `${dM} m`, w - 28, 78);
    } else {
      c.fillStyle = '#FEF08A';
      c.font = '800 17px "JetBrains Mono", monospace';
      c.textAlign = 'right';
      c.fillText(`${Math.round(Math.abs(speedKmh))} km/h`, w - 28, 78);
    }

    // Animated 5-station thermometer
    const stationsList = ['Esbly', 'Montry - Condé', 'Couilly', 'Villiers', 'Crécy'];
    const lineY = 136;
    const startX = 56;
    const endX = w - 56;
    const segW = (endX - startX) / (stationsList.length - 1);

    c.fillStyle = 'rgba(94, 234, 212, 0.25)';
    c.beginPath();
    c.roundRect(startX, lineY - 4, endX - startX, 8, 4);
    c.fill();

    let nextIdx = stationsList.findIndex((s) =>
      nextStationName.toLowerCase().includes(s.toLowerCase().slice(0, 5))
    );
    if (nextIdx < 0) nextIdx = 0;

    // Animated pulse at next stop
    const activeX = startX + nextIdx * segW;
    c.strokeStyle = `rgba(254, 240, 138, ${0.4 + pulse * 0.5})`;
    c.lineWidth = 3;
    c.beginPath();
    c.arc(activeX, lineY, 12 + pulse * 4, 0, Math.PI * 2);
    c.stroke();

    stationsList.forEach((stName, idx) => {
      const cx = startX + idx * segW;
      const isNext = idx === nextIdx;
      c.fillStyle = isNext ? '#FEF08A' : '#FFFFFF';
      c.beginPath();
      c.arc(cx, lineY, isNext ? 9 : 6, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = T14_COLORS.lineTurquoise;
      c.lineWidth = 2;
      c.stroke();

      c.fillStyle = isNext ? '#FEF08A' : '#CCFBF1';
      c.font = isNext ? '800 14px "Outfit", sans-serif' : '700 12px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.fillText(stName, cx, lineY + 26, segW - 4);
    });
  }

  c.strokeStyle = '#5EEAD4';
  c.globalAlpha = 0.5;
  c.lineWidth = 2;
  c.strokeRect(1, 1, w - 2, h - 2);
  c.globalAlpha = 1;
  return canvas;
}

/**
 * Rendu d'une tranche de décor rural authentique Seine-et-Marne (Vallée du Grand Morin).
 * Pas de grands immeubles parisiens ni d'avenues à 4 voies :
 * - Talus ferroviaires engazonnés
 * - Petites routes de campagne goudronnées à 2 voies (petites routes)
 * - Haies champêtres et bocages
 * - Arbres denses (saules, chênes, peupliers)
 * - Petites maisons briardes en pierre meulière ou enduit clair avec toits 45° en tuiles terre cuite
 * - Murets de pierre sèche et clôtures champêtres
 */
export function drawT14ScenerySlice(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  sPos: number,
  theme: SceneryTheme,
  daylight: number,
  rainIntensity: number,
  side: -1 | 1,
  drawClippedQuad: (ctx: CanvasRenderingContext2D, cam: Camera3DLike, quad: CameraPoint[], fill: string) => void,
  drawClippedLine: (ctx: CanvasRenderingContext2D, cam: Camera3DLike, p0: CameraPoint, p1: CameraPoint, stroke: string, width: number) => void,
  suppressRightFence = false
) {
  const hash = Math.abs(Math.sin((sPos * 0.317 + side * 17.3)) * 10000) % 1;
  const hash2 = Math.abs(Math.sin((sPos * 0.719 + side * 31.1)) * 10000) % 1;
  const dayFactor = 0.28 + daylight * 0.72;
  const sNext = sPos + 24;
  const isVillage =
    theme === 'ESBLY_GARE_P' || theme === 'BRIE_VILLAGE' || theme === 'CRECY_HISTORIQUE';
  const isUrbanChessy =
    theme === 'SUBURBAN_AVENUE' || theme === 'VAL_DEUROPE_MALL' || theme === 'CHESSY_PARVIS';
  const isForestBrie = theme === 'FOREST_BRIE';

  const shade = (r: number, g: number, b: number) =>
    `rgb(${Math.round(r * dayFactor)}, ${Math.round(g * dayFactor)}, ${Math.round(b * dayFactor)})`;

  // 0. Branche moderne 750 V (Esbly ↔ MLV-Chessy) : Canal de Chalifert, Villas & Boulevards, Val d'Europe Néo-Haussmannien, Grand Parvis TGV/RER A
  if (theme === 'CANAL_CHALIFERT') {
    const canalX0 = side * 6.8;
    const canalX1 = side * 24.0;
    const minCX = Math.min(canalX0, canalX1);
    const maxCX = Math.max(canalX0, canalX1);
    // Chemin de halage pierre claire
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(side * 4.4, 0.04, sNext),
        cam.projectRaw(side * 6.8, 0.04, sNext),
        cam.projectRaw(side * 6.8, 0.04, sPos),
        cam.projectRaw(side * 4.4, 0.04, sPos),
      ],
      shade(182, 174, 158)
    );
    // Eau calme bleu-vert avec reflet du ciel
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(minCX, -0.35, sNext),
        cam.projectRaw(maxCX, -0.35, sNext),
        cam.projectRaw(maxCX, -0.35, sPos),
        cam.projectRaw(minCX, -0.35, sPos),
      ],
      shade(48, 108, 128)
    );
    // Reflet lumineux sur l'eau
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(minCX + 2.5, -0.32, sPos + 18),
        cam.projectRaw(minCX + 5.8, -0.32, sPos + 18),
        cam.projectRaw(minCX + 5.8, -0.32, sPos + 4),
        cam.projectRaw(minCX + 2.5, -0.32, sPos + 4),
      ],
      daylight < 0.45 ? 'rgba(253, 224, 71, 0.22)' : 'rgba(186, 230, 253, 0.28)'
    );
    // Garde-corps métallique berge
    drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(side * 6.7, 0.92, sPos),
      cam.projectRaw(side * 6.7, 0.92, sNext),
      shade(51, 65, 85),
      1.8
    );
    if (hash > 0.35) {
      const tx = side * 25.5;
      const tBase = cam.project(tx, 0.02, sPos + 11);
      const tTop = cam.project(tx, 10.2 + hash2 * 3.8, sPos + 11);
      if (tBase && tTop && tBase.scale > 0.3) {
        ctx.fillStyle = shade(46, 98, 56);
        ctx.beginPath();
        ctx.ellipse(tTop.x, tTop.y + Math.abs(tBase.y - tTop.y) * 0.35, tBase.scale * 3.6, Math.abs(tBase.y - tTop.y) * 0.48, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }

  if (isUrbanChessy) {
    const roadX0 = side * 5.8;
    const roadX1 = side * 14.8;
    const roadMin = Math.min(roadX0, roadX1);
    const roadMax = Math.max(roadX0, roadX1);
    // Chaussée / Parvis pierre claire MLV-Chessy / Avenue bordée d'arbres
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(roadMin, 0.015, sNext),
        cam.projectRaw(roadMax, 0.015, sNext),
        cam.projectRaw(roadMax, 0.015, sPos),
        cam.projectRaw(roadMin, 0.015, sPos),
      ],
      theme === 'CHESSY_PARVIS'
        ? shade(204, 198, 188)
        : theme === 'VAL_DEUROPE_MALL'
          ? shade(176, 170, 160)
          : shade(72, 78, 88)
    );

    if (theme === 'VAL_DEUROPE_MALL') {
      // Architecture néo-haussmannienne Cours du Tage (pierre calcaire crème, arcades rez-de-chaussée, toits mansardés zinc) & grande verrière XIXe
      const bX = side * 15.2;
      const bD = 10.5;
      const isGlassHall = hash > 0.56;
      const bH = isGlassHall ? 13.8 : 11.4 + hash2 * 1.8;
      // Trottoir clair bordé de pavés
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(Math.min(side * 12.6, bX), 0.14, sNext),
          cam.projectRaw(Math.max(side * 12.6, bX), 0.14, sNext),
          cam.projectRaw(Math.max(side * 12.6, bX), 0.14, sPos),
          cam.projectRaw(Math.min(side * 12.6, bX), 0.14, sPos),
        ],
        shade(212, 206, 194)
      );
      if (isGlassHall) {
        // Grande halle commerciale verrière & fer forgé inspirée de Val d'Europe
        drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(bX, 0, sPos + 22),
            cam.projectRaw(bX, bH, sPos + 22),
            cam.projectRaw(bX, bH, sPos + 1),
            cam.projectRaw(bX, 0, sPos + 1),
          ],
          shade(224, 218, 204)
        );
        // Baies vitrées cintrées
        for (let k = 0; k < 3; k++) {
          const zs0 = sPos + 2.5 + k * 6.5;
          const zs1 = zs0 + 4.8;
          drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(bX - side * 0.08, 1.0, zs1),
              cam.projectRaw(bX - side * 0.08, bH - 2.2, zs1),
              cam.projectRaw(bX - side * 0.08, bH - 2.2, zs0),
              cam.projectRaw(bX - side * 0.08, 1.0, zs0),
            ],
            daylight < 0.55 ? 'rgba(253, 224, 71, 0.52)' : shade(120, 172, 204)
          );
        }
        // Verrière cintrée supérieure (toit acier/verre)
        drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(Math.min(bX - side * 0.4, bX + side * bD), bH, sPos + 22),
            cam.projectRaw(Math.max(bX - side * 0.4, bX + side * bD), bH, sPos + 22),
            cam.projectRaw(Math.max(bX - side * 0.4, bX + side * bD), bH + 3.2, sPos + 1),
            cam.projectRaw(Math.min(bX - side * 0.4, bX + side * bD), bH + 3.2, sPos + 1),
          ],
          shade(116, 152, 176)
        );
        // Enseigne bordeaux/or sobre
        drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(bX - side * 0.12, 4.4, sPos + 18),
            cam.projectRaw(bX - side * 0.12, 5.5, sPos + 18),
            cam.projectRaw(bX - side * 0.12, 5.5, sPos + 5),
            cam.projectRaw(bX - side * 0.12, 4.4, sPos + 5),
          ],
          shade(136, 38, 48)
        );
      } else {
        // Immeuble pierre calcaire crème + arcades + toit mansardé zinc
        drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(bX, 0, sPos + 22),
            cam.projectRaw(bX, bH, sPos + 22),
            cam.projectRaw(bX, bH, sPos + 1.5),
            cam.projectRaw(bX, 0, sPos + 1.5),
          ],
          shade(232, 222, 200)
        );
        // Toit mansardé en zinc gris-bleu
        drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(bX - side * 0.15, bH, sPos + 22),
            cam.projectRaw(bX + side * 1.4, bH + 3.0, sPos + 22),
            cam.projectRaw(bX + side * 1.4, bH + 3.0, sPos + 1.5),
            cam.projectRaw(bX - side * 0.15, bH, sPos + 1.5),
          ],
          shade(84, 98, 114)
        );
        // Vitrines rez-de-chaussée sous arcades chaleureuses
        drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(bX - side * 0.08, 0.3, sPos + 20.5),
            cam.projectRaw(bX - side * 0.08, 3.6, sPos + 20.5),
            cam.projectRaw(bX - side * 0.08, 3.6, sPos + 3.0),
            cam.projectRaw(bX - side * 0.08, 0.3, sPos + 3.0),
          ],
          daylight < 0.6 ? 'rgba(254, 215, 130, 0.68)' : shade(78, 92, 108)
        );
        // Corniche horizontale filante + balcon fer forgé
        drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(bX - side * 0.18, 4.1, sPos + 1.5),
          cam.projectRaw(bX - side * 0.18, 4.1, sPos + 22),
          shade(182, 170, 148),
          2.2
        );
        drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(bX - side * 0.18, bH - 0.1, sPos + 1.5),
          cam.projectRaw(bX - side * 0.18, bH - 0.1, sPos + 22),
          shade(164, 154, 136),
          2.2
        );
        // Fenêtres régulières 2 étages
        for (const fy of [5.2, 8.2]) {
          for (let k = 0; k < 4; k++) {
            const ws = sPos + 3.2 + k * 4.5;
            drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(bX - side * 0.06, fy, ws + 2.2),
                cam.projectRaw(bX - side * 0.06, fy + 2.0, ws + 2.2),
                cam.projectRaw(bX - side * 0.06, fy + 2.0, ws),
                cam.projectRaw(bX - side * 0.06, fy, ws),
              ],
              daylight < 0.5 && (k + Math.round(fy)) % 2 === 0
                ? 'rgba(253, 230, 138, 0.72)'
                : shade(56, 72, 92)
            );
          }
        }
      }
      // Arbre d'alignement élégant en bac pierre
      if (hash2 > 0.3) {
        const tx = side * 9.8;
        const tb = cam.project(tx, 0.15, sPos + 12);
        const tt = cam.project(tx, 6.2, sPos + 12);
        if (tb && tt && tb.scale > 0.35) {
          ctx.strokeStyle = shade(88, 66, 48);
          ctx.lineWidth = Math.max(1.2, tb.scale * 0.22);
          ctx.beginPath();
          ctx.moveTo(tb.x, tb.y);
          ctx.lineTo(tt.x, tt.y + Math.abs(tb.y - tt.y) * 0.38);
          ctx.stroke();
          ctx.fillStyle = shade(58, 114, 58);
          ctx.beginPath();
          ctx.ellipse(tt.x, tt.y + Math.abs(tb.y - tt.y) * 0.3, tb.scale * 1.9, Math.abs(tb.y - tt.y) * 0.38, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (theme === 'CHESSY_PARVIS') {
      // Grand parvis Marne-la-Vallée – Chessy (Gare TGV / RER A / Ouigo) : grande verrière acier/verre, dallage granit clair, totems & skyline
      const bX = side * 15.8;
      const bH = 15.5 + hash * 4.5;
      // Grande façade hall TGV / RER A verre & acier cintré
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(bX, 0, sPos + 22),
          cam.projectRaw(bX, bH, sPos + 22),
          cam.projectRaw(bX, bH, sPos + 1),
          cam.projectRaw(bX, 0, sPos + 1),
        ],
        daylight < 0.5 ? shade(42, 62, 88) : shade(172, 198, 224)
      );
      // Nervures métalliques verticales style gare TGV
      for (let k = 0; k < 5; k++) {
        const rs = sPos + 2 + k * 4.8;
        drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(bX - side * 0.14, 0, rs),
          cam.projectRaw(bX - side * 0.14, bH + 1.2, rs),
          shade(226, 232, 240),
          2.1
        );
      }
      // Grande marquise vitrée en porte-à-faux au-dessus du parvis
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(Math.min(bX - side * 4.5, bX), 5.6, sPos + 22),
          cam.projectRaw(Math.max(bX - side * 4.5, bX), 5.6, sPos + 22),
          cam.projectRaw(Math.max(bX - side * 4.5, bX), 6.2, sPos + 1),
          cam.projectRaw(Math.min(bX - side * 4.5, bX), 6.2, sPos + 1),
        ],
        daylight < 0.55 ? 'rgba(254, 240, 138, 0.36)' : 'rgba(186, 230, 253, 0.42)'
      );
      // Bandeau bordeaux/bleu SNCF TGV-RER A lumineux
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(bX - side * 0.16, 6.2, sPos + 18),
          cam.projectRaw(bX - side * 0.16, 7.2, sPos + 18),
          cam.projectRaw(bX - side * 0.16, 7.2, sPos + 4),
          cam.projectRaw(bX - side * 0.16, 6.2, sPos + 4),
        ],
        shade(180, 24, 58)
      );
      // Jardinière minérale & bornes lumineuses sur le parvis
      if (hash > 0.35) {
        drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(Math.min(side * 8.4, side * 10.6), 0.5, sPos + 16),
            cam.projectRaw(Math.max(side * 8.4, side * 10.6), 0.5, sPos + 16),
            cam.projectRaw(Math.max(side * 8.4, side * 10.6), 0.5, sPos + 7),
            cam.projectRaw(Math.min(side * 8.4, side * 10.6), 0.5, sPos + 7),
          ],
          shade(58, 120, 62)
        );
      }
    } else {
      // SUBURBAN_AVENUE (Coupvray / Chessy-Bourg) : villas & petits immeubles crème/ocre, toits ardoise/tuile, haies & platanes
      const bX = side * 14.8;
      const bH = 6.8 + hash * 4.2;
      const wallCol = hash2 > 0.55 ? shade(228, 214, 188) : shade(216, 206, 194);
      const roofCol = hash > 0.5 ? shade(128, 62, 46) : shade(74, 86, 102);
      // Bande verte gazonnée le long de la voie
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(Math.min(side * 4.6, side * 6.2), 0.08, sNext),
          cam.projectRaw(Math.max(side * 4.6, side * 6.2), 0.08, sNext),
          cam.projectRaw(Math.max(side * 4.6, side * 6.2), 0.08, sPos),
          cam.projectRaw(Math.min(side * 4.6, side * 6.2), 0.08, sPos),
        ],
        shade(56, 108, 52)
      );
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(bX, 0, sPos + 18),
          cam.projectRaw(bX, bH, sPos + 18),
          cam.projectRaw(bX, bH, sPos + 3.5),
          cam.projectRaw(bX, 0, sPos + 3.5),
        ],
        wallCol
      );
      // Toiture inclinée ardoise ou tuile
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(bX - side * 0.2, bH, sPos + 18),
          cam.projectRaw(bX + side * 2.2, bH + 2.4, sPos + 18),
          cam.projectRaw(bX + side * 2.2, bH + 2.4, sPos + 3.5),
          cam.projectRaw(bX - side * 0.2, bH, sPos + 3.5),
        ],
        roofCol
      );
      // Fenêtres résidentielles chaleureuses
      for (let k = 0; k < 3; k++) {
        const ws = sPos + 5 + k * 4.2;
        drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(bX - side * 0.06, 2.2, ws + 2.0),
            cam.projectRaw(bX - side * 0.06, 4.1, ws + 2.0),
            cam.projectRaw(bX - side * 0.06, 4.1, ws),
            cam.projectRaw(bX - side * 0.06, 2.2, ws),
          ],
          daylight < 0.55 ? 'rgba(253, 224, 132, 0.72)' : shade(64, 82, 104)
        );
      }
      // Platane d'avenue
      if (hash > 0.25) {
        const tx = side * 12.6;
        const tb = cam.project(tx, 0.05, sPos + 11);
        const tt = cam.project(tx, 7.2 + hash2 * 1.8, sPos + 11);
        if (tb && tt && tb.scale > 0.35) {
          ctx.strokeStyle = shade(94, 76, 56);
          ctx.lineWidth = Math.max(1.2, tb.scale * 0.22);
          ctx.beginPath();
          ctx.moveTo(tb.x, tb.y);
          ctx.lineTo(tt.x, tt.y + Math.abs(tb.y - tt.y) * 0.35);
          ctx.stroke();
          ctx.fillStyle = shade(52, 112, 48);
          ctx.beginPath();
          ctx.ellipse(tt.x, tt.y + Math.abs(tb.y - tt.y) * 0.28, tb.scale * 2.1, Math.abs(tb.y - tt.y) * 0.4, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Mât d'éclairage urbain moderne
    if (hash > 0.32) {
      drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(side * 5.6, 0, sPos + 12),
        cam.projectRaw(side * 5.6, 6.2, sPos + 12),
        shade(100, 116, 139),
        1.8
      );
      if (daylight < 0.65) {
        const lamp = cam.project(side * 5.4, 6.25, sPos + 12);
        if (lamp && lamp.scale > 0.25) {
          ctx.fillStyle = 'rgba(254, 240, 138, 0.85)';
          ctx.beginPath();
          ctx.arc(lamp.x, lamp.y, Math.max(2, lamp.scale * 0.22), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    return;
  }

  // 0b. Forêt dense de la Brie sur la branche 25 kV
  if (isForestBrie) {
    const fX0 = side * 6.0;
    const fX1 = side * 34.0;
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(Math.min(fX0, fX1), 0.01, sNext),
        cam.projectRaw(Math.max(fX0, fX1), 0.01, sNext),
        cam.projectRaw(Math.max(fX0, fX1), 0.01, sPos),
        cam.projectRaw(Math.min(fX0, fX1), 0.01, sPos),
      ],
      shade(38, 72, 34)
    );
    for (let k = 0; k < 2; k++) {
      const tx = side * (7.2 + k * 5.2 + hash * 2.1);
      const ts = sPos + 5 + k * 11;
      const tBase = cam.project(tx, 0.05, ts);
      const tTop = cam.project(tx, 10.5 + hash2 * 5.0, ts);
      if (tBase && tTop && tBase.scale > 0.35) {
        ctx.strokeStyle = shade(56, 38, 24);
        ctx.lineWidth = Math.max(1.2, tBase.scale * 0.25);
        ctx.beginPath();
        ctx.moveTo(tBase.x, tBase.y);
        ctx.lineTo(tTop.x, tTop.y + Math.abs(tBase.y - tTop.y) * 0.35);
        ctx.stroke();
        ctx.fillStyle = k === 0 ? shade(28, 76, 38) : shade(38, 92, 46);
        ctx.beginPath();
        ctx.ellipse(
          tTop.x,
          tTop.y + Math.abs(tBase.y - tTop.y) * 0.3,
          tBase.scale * 3.4,
          Math.abs(tBase.y - tTop.y) * 0.45,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
    }
    return;
  }

  // 1. Parcelles agricoles / prairies de la Brie & haies bocagères à l'arrière-plan (x = ±24..±46m)
  if (!isVillage && hash2 > 0.35) {
    const fieldX0 = side * 23.5;
    const fieldX1 = side * 46;
    const xMin = Math.min(fieldX0, fieldX1);
    const xMax = Math.max(fieldX0, fieldX1);
    const fieldCol =
      hash2 > 0.72
        ? shade(142, 134, 72) // Blé / chaume doré
        : hash2 > 0.52
          ? shade(56, 108, 48) // Pâture vert tendre
          : shade(72, 92, 54); // Culture bocagère
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xMin, 0.008, sNext),
        cam.projectRaw(xMax, 0.008, sNext),
        cam.projectRaw(xMax, 0.008, sPos),
        cam.projectRaw(xMin, 0.008, sPos),
      ],
      fieldCol
    );
    if (hash > 0.45) {
      // Haie bocagère basse en bordure de champ (géométrie légère)
      const hx0 = side * 14.2;
      const hx1 = side * 15.6;
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(Math.min(hx0, hx1), 0.04, sPos + 19),
          cam.projectRaw(Math.max(hx0, hx1), 0.04, sPos + 19),
          cam.projectRaw(Math.max(hx0, hx1), 1.35, sPos + 3),
          cam.projectRaw(Math.min(hx0, hx1), 1.35, sPos + 3),
        ],
        shade(42, 86, 40)
      );
    }
  }

  // 2. Clôture champêtre continue (en campagne) ou muret briard (en bourg) à x = ±4.9m (hors emprise quai côté +4.9m)
  const fenceX = side * 4.9;
  const drawFenceHere = !(side > 0 && suppressRightFence);
  if (drawFenceHere) {
  if (isVillage) {
    // Muret bas en pierre meulière le long des jardins
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(fenceX, 0.02, sNext),
        cam.projectRaw(fenceX, 0.92, sNext),
        cam.projectRaw(fenceX, 0.92, sPos),
        cam.projectRaw(fenceX, 0.02, sPos),
      ],
      shade(172, 158, 138)
    );
    drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(fenceX, 0.94, sPos),
      cam.projectRaw(fenceX, 0.94, sNext),
      shade(128, 114, 96),
      1.6
    );
  } else {
    // Clôture bois 2 lisses + piquets tous les 6m
    for (const railH of [0.55, 0.95]) {
      drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(fenceX, railH, sPos),
        cam.projectRaw(fenceX, railH, sNext),
        shade(104, 68, 36),
        1.5
      );
    }
    for (let off = 0; off < 24; off += 6) {
      const pBase = cam.project(fenceX, 0.02, sPos + off);
      const pTop = cam.project(fenceX, 1.08, sPos + off);
      if (pBase && pTop && pBase.scale > 0.45) {
        ctx.strokeStyle = shade(88, 54, 24);
        ctx.lineWidth = Math.max(1, pBase.scale * 0.11);
        ctx.beginPath();
        ctx.moveTo(pBase.x, pBase.y);
        ctx.lineTo(pTop.x, pTop.y);
        ctx.stroke();
      }
    }
  }
  }

  // 3. Maisons briardes traditionnelles 3D (façade + pignon + toit tuiles + cheminée)
  const hasBriardHouse = isVillage && hash > 0.62;
  if (hasBriardHouse) {
    const houseX = side * (16.5 + hash2 * 4.5);
    const houseDepth = 7.5;
    const wallH = 4.6 + (hash - 0.62) * 3.0;
    const roofPeakH = wallH + 3.1;
    const s0 = sPos + 4;
    const s1 = sPos + 16.5;

    const stoneCol = hash > 0.8 ? shade(212, 196, 178) : shade(224, 210, 192);
    const gableCol = shade(182, 166, 148);
    const roofCol =
      hash2 > 0.5 ? shade(158, 56, 26) : shade(122, 62, 42);
    const roofPeakX = houseX + side * (houseDepth * 0.5);
    const eaveX = houseX - side * 0.45;

    // Pignon visible côté approche (s0)
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(houseX, 0, s0),
        cam.projectRaw(houseX + side * houseDepth, 0, s0),
        cam.projectRaw(houseX + side * houseDepth, wallH, s0),
        cam.projectRaw(houseX, wallH, s0),
      ],
      gableCol
    );
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(houseX, wallH, s0),
        cam.projectRaw(houseX + side * houseDepth, wallH, s0),
        cam.projectRaw(roofPeakX, roofPeakH, s0),
        cam.projectRaw(roofPeakX, roofPeakH, s0),
      ],
      gableCol
    );

    // Pignon opposé (pour vue Cab B)
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(houseX, 0, s1),
        cam.projectRaw(houseX + side * houseDepth, 0, s1),
        cam.projectRaw(houseX + side * houseDepth, wallH, s1),
        cam.projectRaw(houseX, wallH, s1),
      ],
      gableCol
    );
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(houseX, wallH, s1),
        cam.projectRaw(houseX + side * houseDepth, wallH, s1),
        cam.projectRaw(roofPeakX, roofPeakH, s1),
        cam.projectRaw(roofPeakX, roofPeakH, s1),
      ],
      gableCol
    );

    // Façade principale face à la voie
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(houseX, 0, s1),
        cam.projectRaw(houseX, wallH, s1),
        cam.projectRaw(houseX, wallH, s0),
        cam.projectRaw(houseX, 0, s0),
      ],
      stoneCol
    );

    // Versant de toiture en tuiles terre cuite
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(eaveX, wallH - 0.15, s1 + 0.35),
        cam.projectRaw(roofPeakX, roofPeakH, s1 + 0.35),
        cam.projectRaw(roofPeakX, roofPeakH, s0 - 0.35),
        cam.projectRaw(eaveX, wallH - 0.15, s0 - 0.35),
      ],
      roofCol
    );

    // Souche de cheminée
    const chimS = (s0 + s1) * 0.5;
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(roofPeakX - side * 0.45, roofPeakH - 0.3, chimS + 0.5),
        cam.projectRaw(roofPeakX + side * 0.45, roofPeakH - 0.3, chimS + 0.5),
        cam.projectRaw(roofPeakX + side * 0.45, roofPeakH + 1.1, chimS + 0.5),
        cam.projectRaw(roofPeakX - side * 0.45, roofPeakH + 1.1, chimS + 0.5),
      ],
      shade(128, 72, 54)
    );

    // Fenêtres & volets briards sur la façade
    for (const ws of [s0 + 3.2, s0 + 8.6]) {
      const winProj = cam.project(houseX - side * 0.06, 2.2, ws);
      if (winProj && winProj.scale > 1.1) {
        const ww = winProj.scale * 0.65;
        const wh = winProj.scale * 0.85;
        ctx.fillStyle = daylight < 0.65 ? '#FDE68A' : '#1E293B';
        ctx.fillRect(winProj.x - ww * 0.5, winProj.y - wh * 0.5, ww, wh);
        ctx.fillStyle = shade(82, 114, 134);
        ctx.fillRect(winProj.x - ww * 0.88, winProj.y - wh * 0.5, ww * 0.34, wh);
        ctx.fillRect(winProj.x + ww * 0.54, winProj.y - wh * 0.5, ww * 0.34, wh);
      }
    }
  }

  // 4. Haies bocagères basses & arbres de la vallée du Grand Morin (bande distincte 7.4..13m)
  const treeSlot = !hasBriardHouse || hash < 0.86;
  if (treeSlot && hash > 0.32) {
    const treeX = side * (7.8 + hash2 * 5.2);
    const isPoplar = hash2 > 0.66 && !isVillage;
    const treeH = isPoplar ? 11.5 + hash * 4.5 : 7.0 + hash * 4.2;
    const base = cam.project(treeX, 0.05, sPos + 10);
    const top = cam.project(treeX, treeH, sPos + 10);

    if (base && top && base.scale > 0.38) {
      const hPx = Math.abs(base.y - top.y);
      const crownW = isPoplar ? base.scale * 1.6 : base.scale * (2.6 + hash * 1.4);
      const crownH = isPoplar ? hPx * 0.78 : hPx * 0.62;
      const wetDim = 1 - rainIntensity * 0.14;

      // Tronc
      ctx.strokeStyle = shade(66, 44, 24);
      ctx.lineWidth = Math.max(1.2, base.scale * 0.24);
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(top.x, top.y + crownH * 0.45);
      ctx.stroke();

      // Feuillage ombré + cime
      ctx.fillStyle =
        hash < 0.55
          ? shade(Math.round(30 * wetDim), Math.round(78 * wetDim), Math.round(42 * wetDim))
          : shade(Math.round(44 * wetDim), Math.round(96 * wetDim), Math.round(52 * wetDim));
      ctx.beginPath();
      ctx.ellipse(top.x, top.y + crownH * 0.38, crownW * 0.9, crownH * 0.54, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle =
        hash < 0.55
          ? shade(Math.round(58 * wetDim), Math.round(122 * wetDim), Math.round(66 * wetDim))
          : shade(Math.round(74 * wetDim), Math.round(138 * wetDim), Math.round(78 * wetDim));
      ctx.beginPath();
      ctx.ellipse(
        top.x - crownW * 0.14,
        top.y + crownH * 0.22,
        crownW * 0.58,
        crownH * 0.36,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }
}

const T14_NEAR_Z = 0.45;

function drawT14ClippedQuad(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  pts: CameraPoint[],
  fillStyle: string,
  strokeStyle?: string,
  strokeWidth = 0.8
) {
  const poly: CameraPoint[] = [];
  for (let i = 0; i < pts.length; i++) {
    const cur = pts[i];
    const prev = pts[(i + pts.length - 1) % pts.length];
    const curIn = cur.rz >= T14_NEAR_Z;
    const prevIn = prev.rz >= T14_NEAR_Z;
    if (curIn !== prevIn) {
      const t = (T14_NEAR_Z - prev.rz) / (cur.rz - prev.rz);
      const rx = prev.rx + (cur.rx - prev.rx) * t;
      const ry = prev.ry + (cur.ry - prev.ry) * t;
      const scale = cam.focal / T14_NEAR_Z;
      poly.push({
        x: cam.centerX + rx * scale,
        y: cam.centerY - ry * scale,
        scale,
        rx,
        ry,
        rz: T14_NEAR_Z,
        wy: prev.wy + (cur.wy - prev.wy) * t,
      });
    }
    if (curIn) poly.push(cur);
  }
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

function drawT14Box3D(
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
  strokeCol?: string
) {
  const bendMid = cam.curveLookup((sMin + sMax) * 0.5 - cam.camS);
  if (cam.camX < xMin + bendMid) {
    drawT14ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xMin, yBot, sMin),
        cam.projectRaw(xMin, yBot, sMax),
        cam.projectRaw(xMin, yTop, sMax),
        cam.projectRaw(xMin, yTop, sMin),
      ],
      colSide,
      strokeCol
    );
  } else if (cam.camX > xMax + bendMid) {
    drawT14ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xMax, yBot, sMin),
        cam.projectRaw(xMax, yBot, sMax),
        cam.projectRaw(xMax, yTop, sMax),
        cam.projectRaw(xMax, yTop, sMin),
      ],
      colSide,
      strokeCol
    );
  }
  if (cam.camY > yTop) {
    drawT14ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xMin, yTop, sMax),
        cam.projectRaw(xMax, yTop, sMax),
        cam.projectRaw(xMax, yTop, sMin),
        cam.projectRaw(xMin, yTop, sMin),
      ],
      colTopBot,
      strokeCol
    );
  } else if (cam.camY < yBot) {
    drawT14ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xMin, yBot, sMax),
        cam.projectRaw(xMax, yBot, sMax),
        cam.projectRaw(xMax, yBot, sMin),
        cam.projectRaw(xMin, yBot, sMin),
      ],
      colTopBot,
      strokeCol
    );
  }
  if (cam.camS < sMin) {
    drawT14ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xMin, yBot, sMin),
        cam.projectRaw(xMax, yBot, sMin),
        cam.projectRaw(xMax, yTop, sMin),
        cam.projectRaw(xMin, yTop, sMin),
      ],
      colFrontBack,
      strokeCol
    );
  } else if (cam.camS > sMax) {
    drawT14ClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xMin, yBot, sMax),
        cam.projectRaw(xMax, yBot, sMax),
        cam.projectRaw(xMax, yTop, sMax),
        cam.projectRaw(xMin, yTop, sMax),
      ],
      colFrontBack,
      strokeCol
    );
  }
}

/**
 * Dessine un passage à niveau automatique SAL-2 (PN n° 1 à 7 du T14) :
 * - Socle motorisé, mât, boîtier R24, croix de Saint-André et contrepoids avec vraie épaisseur 3D
 * - Deux demi-barrières parallèles à la voie ferrée (x = -4.55m côté gauche / x = +4.55m côté droit)
 */
export function drawT14LevelCrossing3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  ix: IntersectionState,
  timeMs: number,
  onlySide?: 'NEG_S' | 'POS_S'
) {
  const s = ix.s;
  const barrierCloseFrac = Math.max(0, Math.min(1, ix.barrierCloseFrac ?? 0));
  const isActive = barrierCloseFrac > 0.03;
  const blinkAlt = Math.floor(timeMs / 340) % 2 === 0;

  const units: { id: 'NEG_S' | 'POS_S'; postX: number; postS: number; swingDirS: 1 | -1 }[] = [
    { id: 'NEG_S', postX: -4.55, postS: s - 4.75, swingDirS: 1 },
    { id: 'POS_S', postX: 4.55, postS: s + 4.75, swingDirS: -1 },
  ];
  const filtered = onlySide ? units.filter((u) => u.id === onlySide) : units;

  filtered.sort((a, b) => {
    const za = cam.projectRaw(a.postX, 0, a.postS).rz;
    const zb = cam.projectRaw(b.postX, 0, b.postS).rz;
    return zb - za;
  });

  for (const { postX, postS, swingDirS } of filtered) {
    const postBase = cam.project(postX, 0.04, postS);
    const postTop = cam.project(postX, 3.05, postS);
    if (!postBase || !postTop || postBase.scale < 0.7) continue;

    const sc = postBase.scale;

    // 1. Socle béton & coffret moteur SAL-2 en prisme 3D
    drawT14Box3D(
      ctx,
      cam,
      postX - 0.24,
      postX + 0.24,
      0.02,
      1.16,
      postS - 0.24,
      postS + 0.24,
      '#334155',
      '#1E293B',
      '#64748B',
      '#475569'
    );

    // 2. Mât vertical principal 3D + boîtier sonnerie 3D
    drawT14Box3D(
      ctx,
      cam,
      postX - 0.075,
      postX + 0.075,
      1.16,
      3.06,
      postS - 0.075,
      postS + 0.075,
      '#CBD5E1',
      '#94A3B8',
      '#E2E8F0'
    );

    drawT14Box3D(
      ctx,
      cam,
      postX - 0.13,
      postX + 0.13,
      2.76,
      3.0,
      postS - 0.12,
      postS + 0.12,
      '#475569',
      '#334155',
      '#64748B'
    );

    // 3. Croix de Saint-André blanche à pointes rouges (y = 2.48m) sur plan épais
    const crossFaceS = cam.camS < postS ? postS - 0.095 : postS + 0.095;
    drawT14Box3D(
      ctx,
      cam,
      postX - 0.14,
      postX + 0.14,
      2.34,
      2.62,
      postS - 0.09,
      postS + 0.09,
      '#334155',
      '#1E293B',
      '#475569'
    );
    const crossP = cam.project(postX, 2.48, crossFaceS);
    if (crossP) {
      const cw = Math.max(4.5, crossP.scale * 0.36);
      const ch = cw * 0.72;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#F8FAFC';
      ctx.lineWidth = Math.max(2.4, crossP.scale * 0.11);
      ctx.beginPath();
      ctx.moveTo(crossP.x - cw, crossP.y - ch);
      ctx.lineTo(crossP.x + cw, crossP.y + ch);
      ctx.moveTo(crossP.x - cw, crossP.y + ch);
      ctx.lineTo(crossP.x + cw, crossP.y - ch);
      ctx.stroke();

      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = Math.max(1.2, crossP.scale * 0.055);
      ctx.beginPath();
      ctx.moveTo(crossP.x - cw, crossP.y - ch);
      ctx.lineTo(crossP.x - cw * 0.55, crossP.y - ch * 0.55);
      ctx.moveTo(crossP.x + cw, crossP.y - ch);
      ctx.lineTo(crossP.x + cw * 0.55, crossP.y - ch * 0.55);
      ctx.moveTo(crossP.x - cw, crossP.y + ch);
      ctx.lineTo(crossP.x - cw * 0.55, crossP.y + ch * 0.55);
      ctx.moveTo(crossP.x + cw, crossP.y + ch);
      ctx.lineTo(crossP.x + cw * 0.55, crossP.y + ch * 0.55);
      ctx.stroke();
    }

    // 4. Double feu rouge clignotant R24 dans caisson 3D (0.22m d'épaisseur)
    drawT14Box3D(
      ctx,
      cam,
      postX - 0.32,
      postX + 0.32,
      1.71,
      2.05,
      postS - 0.11,
      postS + 0.11,
      '#090D12',
      '#1E293B',
      '#334155',
      '#CBD5E1'
    );
    const lightFaceS = cam.camS < postS ? postS - 0.115 : postS + 0.115;
    const lightC = cam.project(postX, 1.88, lightFaceS);
    if (lightC) {
      const ls = lightC.scale;
      const boxW = Math.max(6, ls * 0.62);
      const lr = Math.max(1.6, ls * 0.11);
      const lxOff = boxW * 0.24;
      const leftOn = isActive && blinkAlt;
      const rightOn = isActive && !blinkAlt;

      ctx.fillStyle = leftOn ? '#EF4444' : '#450A0A';
      ctx.beginPath();
      ctx.arc(lightC.x - lxOff, lightC.y, lr, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = rightOn ? '#EF4444' : '#450A0A';
      ctx.beginPath();
      ctx.arc(lightC.x + lxOff, lightC.y, lr, 0, Math.PI * 2);
      ctx.fill();

      if (isActive) {
        const activeX = blinkAlt ? lightC.x - lxOff : lightC.x + lxOff;
        ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
        ctx.beginPath();
        ctx.arc(activeX, lightC.y, lr * 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Lisse de demi-barrière oscillante le long de l'axe S (parallèle à la voie à x = ±4.55m)
    const pivotY = 1.05;
    const armLenM = 4.65;
    const counterLenM = 1.15;
    const barAngleRad = (1 - barrierCloseFrac) * (Math.PI * 0.48);
    const cosA = Math.cos(barAngleRad);
    const sinA = Math.sin(barAngleRad);

    const pivotProj = cam.project(postX, pivotY, postS);
    const counterProj = cam.project(
      postX,
      pivotY - sinA * counterLenM,
      postS - swingDirS * cosA * counterLenM
    );

    if (pivotProj && counterProj) {
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = Math.max(2.6, sc * 0.16);
      ctx.beginPath();
      ctx.moveTo(counterProj.x, counterProj.y);
      ctx.lineTo(pivotProj.x, pivotProj.y);
      ctx.stroke();
    }

    const segments = 6;
    for (let segIdx = 0; segIdx < segments; segIdx++) {
      const d0 = (segIdx / segments) * armLenM;
      const d1 = ((segIdx + 1) / segments) * armLenM;
      const pA = cam.project(postX, pivotY + sinA * d0, postS + swingDirS * cosA * d0);
      const pB = cam.project(postX, pivotY + sinA * d1, postS + swingDirS * cosA * d1);
      if (!pA || !pB) continue;
      ctx.strokeStyle = segIdx % 2 === 0 ? '#DC2626' : '#F8FAFC';
      ctx.lineWidth = Math.max(2.2, ((pA.scale + pB.scale) * 0.5) * 0.13);
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();
    }
  }
}

/**
 * Rendu des grands ouvrages d'art spécifiques au T14 :
 * - Pont métallique ouvert sur le Canal de Meaux à Chalifert (startS: 960, endS: 1085)
 * - Viaducs D5D & A4
 * - Pont franchissant le Grand Morin (startS: 5930, endS: 6045)
 */
export function drawT14Structure3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  st: RailStructureLandmark,
  drawClippedQuad: (ctx: CanvasRenderingContext2D, cam: Camera3DLike, quad: CameraPoint[], fill: string) => void,
  drawClippedLine: (ctx: CanvasRenderingContext2D, cam: Camera3DLike, p0: CameraPoint, p1: CameraPoint, stroke: string, width: number) => void
) {
  const { kind, startS, endS } = st;

  if (kind === 'CANAL_BRIDGE' || kind === 'MORIN_RIVER_BRIDGE') {
    const steelMain = kind === 'CANAL_BRIDGE' ? '#334155' : '#28536B';
    const steelHighlight = kind === 'CANAL_BRIDGE' ? '#64748B' : '#4E829C';
    const trussH = 2.45; // Poutre treillis latérale ouverte (ne croise jamais la LAC à 5.4m)

    // Culées en pierre aux deux extrémités du pont (y = -2.8..0.04)
    for (const abutS of [startS, endS]) {
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(-3.4, -2.8, abutS),
          cam.projectRaw(3.4, -2.8, abutS),
          cam.projectRaw(3.4, 0.04, abutS),
          cam.projectRaw(-3.4, 0.04, abutS),
        ],
        '#64748B'
      );
    }

    // Poutres treillis ouvertes à gauche & à droite (membrures + montants + diagonales sans mur opaque)
    const spanLen = endS - startS;
    const bayCount = Math.max(4, Math.round(spanLen / 9));
    const bayStep = spanLen / bayCount;

    for (const side of [-1, 1] as const) {
      const tx = side * 2.55;

      // Longeron inférieur métallique sous le niveau du ballast
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(tx, -0.55, endS),
          cam.projectRaw(tx, 0.14, endS),
          cam.projectRaw(tx, 0.14, startS),
          cam.projectRaw(tx, -0.55, startS),
        ],
        steelMain
      );

      // Membrure supérieure & barres treillis ajourées
      for (let b = 0; b < bayCount; b++) {
        const bs0 = startS + b * bayStep;
        const bs1 = bs0 + bayStep;

        // Lisse supérieure
        drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(tx, trussH, bs0),
          cam.projectRaw(tx, trussH, bs1),
          steelMain,
          4
        );
        // Montants verticaux
        drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(tx, 0.05, bs0),
          cam.projectRaw(tx, trussH, bs0),
          steelMain,
          3
        );
        // Croix de treillis
        drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(tx, 0.05, bs0),
          cam.projectRaw(tx, trussH, bs1),
          steelHighlight,
          2.2
        );
        drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(tx, trussH, bs0),
          cam.projectRaw(tx, 0.05, bs1),
          steelHighlight,
          2.2
        );
      }
      drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(tx, 0.05, endS),
        cam.projectRaw(tx, trussH, endS),
        steelMain,
        3
      );
    }
  } else if (kind === 'A4_VIADUCT' || kind === 'D5D_VIADUCT') {
    const deckY = 6.1;
    const deckThickness = 1.45;
    const parapetH = 0.75;

    // Sous-face & tablier béton au-dessus des voies (hauteur libre 6.1m)
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(-26, deckY, endS),
        cam.projectRaw(26, deckY, endS),
        cam.projectRaw(26, deckY, startS),
        cam.projectRaw(-26, deckY, startS),
      ],
      '#334155'
    );

    // Poutre frontale & parapet (côté Cab A et côté Cab B)
    for (const faceS of [startS, endS]) {
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(-26, deckY, faceS),
          cam.projectRaw(26, deckY, faceS),
          cam.projectRaw(26, deckY + deckThickness, faceS),
          cam.projectRaw(-26, deckY + deckThickness, faceS),
        ],
        '#64748B'
      );
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(-26, deckY + deckThickness, faceS),
          cam.projectRaw(26, deckY + deckThickness, faceS),
          cam.projectRaw(26, deckY + deckThickness + parapetH, faceS),
          cam.projectRaw(-26, deckY + deckThickness + parapetH, faceS),
        ],
        '#94A3B8'
      );
    }

    // Piliers béton latéraux hors gabarit voie unique
    const midS = (startS + endS) * 0.5;
    for (const pSide of [-1, 1] as const) {
      const px = pSide * 5.2;
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(px - 0.75, 0, midS + 1.2),
          cam.projectRaw(px + 0.75, 0, midS + 1.2),
          cam.projectRaw(px + 0.75, deckY, midS + 1.2),
          cam.projectRaw(px - 0.75, deckY, midS + 1.2),
        ],
        '#94A3B8'
      );
    }
  } else if (kind === 'VAL_DEUROPE_COMPLEX' || kind === 'CHESSY_PLAZA') {
    const isChessy = kind === 'CHESSY_PLAZA';
    const canopyY = isChessy ? 8.2 : 6.8;
    // Grande verrière / auvent moderne côté pôle RER A / TGV / Centre commercial
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(-14, canopyY, endS),
        cam.projectRaw(14, canopyY, endS),
        cam.projectRaw(14, canopyY, startS),
        cam.projectRaw(-14, canopyY, startS),
      ],
      isChessy ? 'rgba(56, 189, 248, 0.38)' : 'rgba(251, 191, 36, 0.28)'
    );
    // Arche d'entrée frontale
    drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(-14, 0, startS),
      cam.projectRaw(-14, canopyY, startS),
      '#CBD5E1',
      4.5
    );
    drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(14, 0, startS),
      cam.projectRaw(14, canopyY, startS),
      '#CBD5E1',
      4.5
    );
    drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(-14, canopyY, startS),
      cam.projectRaw(14, canopyY, startS),
      isChessy ? '#38BDF8' : '#F59E0B',
      4.5
    );
    // Panneau totem RER A / TGV / Val d'Europe
    const signP = cam.project(0, canopyY + 1.4, (startS + endS) * 0.5);
    if (signP && signP.scale > 0.6) {
      ctx.save();
      ctx.fillStyle = isChessy ? '#0F172A' : '#1E293B';
      const sw = Math.max(88, signP.scale * 9);
      const sh = Math.max(22, signP.scale * 2.2);
      ctx.beginPath();
      ctx.roundRect(signP.x - sw * 0.5, signP.y - sh * 0.5, sw, sh, 6);
      ctx.fill();
      ctx.strokeStyle = isChessy ? '#38BDF8' : '#F59E0B';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.max(10, Math.round(sh * 0.54))}px "Outfit", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        isChessy ? 'MLV–CHESSY · RER A · TGV' : "VAL D'EUROPE · RER A",
        signP.x,
        signP.y
      );
      ctx.restore();
    }
  }
}

/**
 * Dessine les poteaux caténaires ferroviaires SNCF pour voie unique T14
 * (Mâts latéraux gris avec potence en acier au lieu des portiques centraux urbains T9).
 */
export function drawT14CatenaryMast(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  sPos: number,
  oppOffset: number,
  curvature = 0
) {
  // En voie unique, mât implanté à l'extérieur ou côté gauche avec console adaptée à la courbe
  const tightCurve = Math.abs(curvature) > 0.0018;
  const pullOff = Math.max(-0.28, Math.min(0.28, curvature * 62));
  const mastX = curvature < -0.0022 ? 3.2 : -3.2;
  const mastBase = cam.project(mastX, 0.05, sPos);
  const mastTop = cam.project(mastX, 6.4, sPos);
  const wirePoint = cam.project(pullOff * 0.5, 5.8, sPos);

  if (!mastBase || !mastTop || !wirePoint) return;

  const mastScale = (mastBase.scale + mastTop.scale) * 0.5;

  // 1. Socle béton + Mât profilé IPE acier SNCF 3D gris galva
  drawT14Box3D(
    ctx,
    cam,
    mastX - 0.18,
    mastX + 0.18,
    0.02,
    0.34,
    sPos - 0.18,
    sPos + 0.18,
    '#64748B',
    '#475569',
    '#94A3B8'
  );
  drawT14Box3D(
    ctx,
    cam,
    mastX - 0.09,
    mastX + 0.09,
    0.34,
    6.4,
    sPos - 0.09,
    sPos + 0.09,
    '#475569',
    '#334155',
    '#64748B'
  );

  // 2. Bras de rappel et console caténaire vers le fil de contact (hauban renforcé en courbe)
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = Math.max(1.0, mastScale * 0.1);
  ctx.beginPath();
  ctx.moveTo(mastTop.x, mastTop.y);
  ctx.lineTo(wirePoint.x, wirePoint.y);
  ctx.lineTo(wirePoint.x + (oppOffset !== 0 ? oppOffset * wirePoint.scale * 0.3 : 0), wirePoint.y);
  if (tightCurve) {
    const lowerAnchor = cam.project(mastX, 5.15, sPos);
    if (lowerAnchor) {
      ctx.moveTo(lowerAnchor.x, lowerAnchor.y);
      ctx.lineTo(wirePoint.x, wirePoint.y);
    }
  }
  ctx.stroke();

  // 3. Isolateur électrique en céramique marron
  ctx.fillStyle = '#78350F';
  ctx.beginPath();
  ctx.arc((mastTop.x + wirePoint.x) * 0.5, (mastTop.y + wirePoint.y) * 0.5, Math.max(1.5, mastScale * 0.12), 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Dessine le masque d'extrémité profilé du tram-train Alstom Citadis Dualis U 53600
 * (Nez profilé et arrondi, double optique inclinée, liseré Carmillon #C8102E, cartouche T14 #00A88F, attelage Scharfenberg).
 */
/**
 * Dessine le pôle majeur d'aiguillages d'Esbly :
 * - 3 voies parallèles : Voie 1 (-4.8m, MLV alternance), Voie 2 (0m, Crécy entourée de 2 quais), Voie 3 (+4.8m, MLV alternance)
 * - 2 quais centraux (Quai 1 à -2.4m, Quai 2 à +2.4m) avec marquises, bandes podotactiles jaunes et signalétique V1/V2/V3
 * - Éventail d'aiguillages en X côté double-voie Marne-la-Vallée et convergence monovoie côté Crécy-la-Chapelle
 */
export function drawEsblyHub3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  esblyS: number,
  daylight: number,
  drawClippedQuad: (ctx: CanvasRenderingContext2D, cam: Camera3DLike, quad: CameraPoint[], fill: string) => void,
  drawClippedLine: (ctx: CanvasRenderingContext2D, cam: Camera3DLike, p0: CameraPoint, p1: CameraPoint, stroke: string, width: number) => void,
  hubState?: { v1Occupied?: boolean; v2Occupied?: boolean; v3Occupied?: boolean; nextMlvTrack?: 1 | 3 } | null
) {
  const dayFactor = 0.28 + daylight * 0.72;
  const shade = (r: number, g: number, b: number) =>
    `rgb(${Math.round(r * dayFactor)}, ${Math.round(g * dayFactor)}, ${Math.round(b * dayFactor)})`;
  const railColor = shade(196, 204, 214);
  const ballastColor = shade(82, 86, 94);
  const platTop = shade(164, 170, 178);
  const platEdge = shade(234, 179, 8);
  const platSide = shade(92, 100, 112);

  const pS0 = esblyS - 32;
  const pS1 = esblyS + 26;

  // Lit de ballast large couvrant les 3 voies + zone d'aiguillages
  drawClippedQuad(
    ctx,
    cam,
    [
      cam.projectRaw(-7.2, 0.005, pS1 + 52),
      cam.projectRaw(7.2, 0.005, pS1 + 52),
      cam.projectRaw(7.2, 0.005, pS0 - 52),
      cam.projectRaw(-7.2, 0.005, pS0 - 52),
    ],
    ballastColor
  );

  // Helper pour tracer une paire de rails entre (x0,s0) et (x1,s1)
  const drawRailPair = (x0: number, s0: number, x1: number, s1: number, w = 2.0, col = railColor) => {
    drawClippedLine(ctx, cam, cam.projectRaw(x0 - 0.72, 0.06, s0), cam.projectRaw(x1 - 0.72, 0.06, s1), col, w);
    drawClippedLine(ctx, cam, cam.projectRaw(x0 + 0.72, 0.06, s0), cam.projectRaw(x1 + 0.72, 0.06, s1), col, w);
  };

  // Les 3 voies parallèles en gare d'Esbly : V1 (-4.8), V2 (0.0 Crécy), V3 (+4.8)
  for (const [tx, active] of [
    [-4.8, hubState?.nextMlvTrack === 1],
    [0.0, true],
    [4.8, hubState?.nextMlvTrack === 3],
  ] as const) {
    drawRailPair(tx, pS0 - 8, tx, pS1 + 8, active ? 2.6 : 1.9, active ? '#E2E8F0' : railColor);
  }

  // Éventail d'aiguillages en X côté Marne-la-Vallée (s < pS0) : double voie (±2.2) <-> Voie 1 (-4.8) & Voie 3 (+4.8)
  const mlvFar = pS0 - 62;
  const mlvNear = pS0 - 8;
  drawRailPair(-2.2, mlvFar, -4.8, mlvNear, 2.2);
  drawRailPair(2.2, mlvFar, 4.8, mlvNear, 2.2);
  // Diagonales X-crossover entre les 2 voies MLV et les 2 quais terminaux
  drawRailPair(-2.2, mlvFar + 10, 4.8, mlvNear - 6, hubState?.nextMlvTrack === 3 ? 2.4 : 1.6, hubState?.nextMlvTrack === 3 ? '#5EEAD4' : railColor);
  drawRailPair(2.2, mlvFar + 10, -4.8, mlvNear - 6, hubState?.nextMlvTrack === 1 ? 2.4 : 1.6, hubState?.nextMlvTrack === 1 ? '#5EEAD4' : railColor);

  // Convergence côté Crécy monorail (s > pS1) : V1 (-4.8), V2 (0.0), V3 (+4.8) -> monovoie (0.0)
  const crecyNear = pS1 + 8;
  const crecyFar = pS1 + 60;
  drawRailPair(0.0, crecyNear, 0.0, crecyFar, 2.5);
  drawRailPair(-4.8, crecyNear, 0.0, crecyFar - 6, 1.8);
  drawRailPair(4.8, crecyNear, 0.0, crecyFar - 6, 1.8);

  // Les 2 quais centraux (Quai 1 entre V1/V2 à x=-2.4, Quai 2 entre V2/V3 à x=+2.4)
  for (const [qx, label] of [
    [-2.4, 'Q1 · V1 MLV | V2 CRÉCY'],
    [2.4, 'Q2 · V2 CRÉCY | V3 MLV'],
  ] as const) {
    const hw = 1.08;
    drawT14Box3D(ctx, cam, qx - hw, qx + hw, 0.02, 0.88, pS0, pS1, platSide, platSide, platTop);
    // Bandes jaunes de sécurité sur les DEUX bords de chaque quai central
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(qx - hw + 0.06, 0.895, pS1),
        cam.projectRaw(qx - hw + 0.22, 0.895, pS1),
        cam.projectRaw(qx - hw + 0.22, 0.895, pS0),
        cam.projectRaw(qx - hw + 0.06, 0.895, pS0),
      ],
      platEdge
    );
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(qx + hw - 0.22, 0.895, pS1),
        cam.projectRaw(qx + hw - 0.06, 0.895, pS1),
        cam.projectRaw(qx + hw - 0.06, 0.895, pS0),
        cam.projectRaw(qx + hw - 0.22, 0.895, pS0),
      ],
      platEdge
    );
    // Marquise acier & verre au centre du quai
    for (const ps of [pS0 + 10, pS0 + 28, pS1 - 10]) {
      drawT14Box3D(ctx, cam, qx - 0.08, qx + 0.08, 0.88, 3.65, ps - 0.1, ps + 0.1, shade(30, 41, 59), shade(51, 65, 85), shade(71, 85, 105));
    }
    drawT14Box3D(ctx, cam, qx - 0.96, qx + 0.96, 3.65, 3.82, pS0 + 6, pS1 - 6, shade(15, 38, 66), shade(25, 55, 109), shade(30, 64, 124));
    // Panneau signalétique directionnel fixe au-dessus du quai
    const signP = cam.project(qx, 3.35, pS0 + 8);
    if (signP && signP.scale > 2.2) {
      const sw = Math.max(58, Math.min(180, signP.scale * 3.1));
      const sh = Math.max(14, Math.min(34, signP.scale * 0.56));
      ctx.save();
      ctx.fillStyle = '#0B2447';
      ctx.strokeStyle = '#00A88F';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(signP.x - sw * 0.5, signP.y - sh * 0.5, sw, sh, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.max(7, Math.round(sh * 0.44))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, signP.x, signP.y, sw - 6);
      ctx.restore();
    }
  }
}

export function drawT14DualisEndMask3D(

  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  cx: number,
  sPos: number,
  halfW: number,
  tramH: number,
  opts: {
    headlightsOn: boolean;
    taillightsOn: boolean;
    destLabel?: string;
  }
) {
  const bL = cam.projectRaw(cx - halfW, 0.35, sPos);
  const bR = cam.projectRaw(cx + halfW, 0.35, sPos);
  const tR = cam.projectRaw(cx + halfW, tramH, sPos);
  const tL = cam.projectRaw(cx - halfW, tramH, sPos);
  if (bL.rz < 0.3 && bR.rz < 0.3) return;
  const midZ = Math.max(0.5, (bL.rz + bR.rz) * 0.5);
  const wPx = (halfW * 2 * cam.focal) / midZ;
  if (wPx < 3) return;

  const drawPlaneQuad = (
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    fill: string,
    stroke?: string,
    lw = 1
  ) => {
    const p0 = cam.projectRaw(cx + x0, y0, sPos);
    const p1 = cam.projectRaw(cx + x1, y0, sPos);
    const p2 = cam.projectRaw(cx + x1, y1, sPos);
    const p3 = cam.projectRaw(cx + x0, y1, sPos);
    if (p0.rz < 0.25 && p1.rz < 0.25 && p2.rz < 0.25 && p3.rz < 0.25) return;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.lineTo(p3.x, p3.y);
    ctx.closePath();
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  };

  // 1. Carrosserie 3D fixée dans le plan du nez Dualis
  drawPlaneQuad(-halfW, halfW, 0.35, tramH, '#E2E8F0', '#CBD5E1', 0.8);
  // 2. Bandeau noir pare-brise
  drawPlaneQuad(-halfW * 0.88, halfW * 0.88, tramH * 0.42, tramH * 0.88, '#0F172A');
  // 3. Liseré Carmillon SNCF
  drawPlaneQuad(-halfW * 0.88, halfW * 0.88, tramH * 0.35, tramH * 0.40, T14_COLORS.sncfCarmillon);
  // 4. Trappe attelage Scharfenberg
  drawPlaneQuad(-halfW * 0.28, halfW * 0.28, 0.35, 0.65, '#334155');

  // 5. Girouette LED + cartouche T14 en texture 3D affinée dans le plan exact du nez (ne suit pas la caméra)
  const destKey = `T14_FACE:${opts.destLabel ?? ''}`;
  let faceTex = t14TextureCache.get(destKey);
  if (!faceTex) {
    faceTex = document.createElement('canvas');
    faceTex.width = 512;
    faceTex.height = 192;
    const c = faceTex.getContext('2d');
    if (c) {
      c.clearRect(0, 0, 512, 192);
      // Bandeau girouette LED ambre
      c.fillStyle = '#05080D';
      c.fillRect(36, 10, 440, 62);
      c.strokeStyle = '#334155';
      c.lineWidth = 4;
      c.strokeRect(36, 10, 440, 62);
      if (opts.destLabel) {
        c.fillStyle = '#FBBF24';
        c.font = '800 34px "JetBrains Mono", monospace';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(`T14 ${opts.destLabel.toUpperCase().slice(0, 16)}`, 256, 43, 412);
      }
      // Cartouche T14 turquoise
      c.fillStyle = T14_COLORS.lineTurquoise;
      c.fillRect(190, 128, 132, 54);
      c.fillStyle = '#FFFFFF';
      c.font = '800 36px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('T14', 256, 156);
    }
    t14TextureCache.set(destKey, faceTex);
  }
  const q0 = cam.projectRaw(cx - halfW * 0.88, tramH * 0.28, sPos);
  const q1 = cam.projectRaw(cx + halfW * 0.88, tramH * 0.28, sPos);
  const q2 = cam.projectRaw(cx + halfW * 0.88, tramH * 0.90, sPos);
  const q3 = cam.projectRaw(cx - halfW * 0.88, tramH * 0.90, sPos);
  const rawLeft = q0.rx <= q1.rx ? [q3, q2, q0, q1] : [q2, q3, q1, q0];
  const [pTopA, pTopB, pBotA, pBotB] = rawLeft;
  if (pTopA.rz > 0.3 && pTopB.rz > 0.3 && pBotA.rz > 0.3 && pBotB.rz > 0.3) {
    const texW = faceTex.width;
    const texH = faceTex.height;
    const drawTri = (
      x0: number, y0: number, x1: number, y1: number, x2: number, y2: number,
      a: number, b: number, c: number, d: number, e: number, f: number
    ) => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.closePath();
      ctx.clip();
      ctx.transform(a, b, c, d, e, f);
      ctx.drawImage(faceTex!, 0, 0, texW, texH, 0, 0, texW, texH);
      ctx.restore();
    };
    drawTri(
      pTopA.x, pTopA.y, pTopB.x, pTopB.y, pBotA.x, pBotA.y,
      (pTopB.x - pTopA.x) / texW, (pTopB.y - pTopA.y) / texW,
      (pBotA.x - pTopA.x) / texH, (pBotA.y - pTopA.y) / texH,
      pTopA.x, pTopA.y
    );
    const c2 = (pBotB.x - pTopB.x) / texH;
    const d2 = (pBotB.y - pTopB.y) / texH;
    drawTri(
      pTopB.x, pTopB.y, pBotB.x, pBotB.y, pBotA.x, pBotA.y,
      (pBotB.x - pBotA.x) / texW, (pBotB.y - pBotA.y) / texW,
      c2, d2,
      pBotA.x - c2 * texH, pBotA.y - d2 * texH
    );
  }

  // 6. Optiques avant / arrière ancrées dans le plan 3D
  const lampColor = opts.headlightsOn ? '#FEF08A' : opts.taillightsOn ? '#EF4444' : null;
  if (lampColor) {
    drawPlaneQuad(-halfW * 0.78, -halfW * 0.50, 0.78, 1.02, lampColor);
    drawPlaneQuad(halfW * 0.50, halfW * 0.78, 0.78, 1.02, lampColor);
  }
}
