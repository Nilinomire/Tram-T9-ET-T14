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
  timeMs: number
) {
  ctx.save();
  const radius = Math.min(6, h * 0.1);

  // 1. Châssis métallique bleu nuit SNCF Transilien
  ctx.fillStyle = T14_COLORS.sncfNavy;
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, radius);
  ctx.fill();

  ctx.strokeStyle = '#38BDF8';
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

  // 3. Tableau des départs LCD (Lignes alternées blanc sur bleu nuit)
  const tableY = by + headerH + 2;
  const tableH = h - headerH - h * 0.22;
  const rowH = tableH / 2;

  // Affichage de gare T14 : destination, voie et heure d'arrivée.
  for (let r = 0; r < 2; r++) {
    const arr = arrivals[r];
    const ry = tableY + r * rowH;
    const isOdd = r % 2 === 1;

    // Fond de ligne
    ctx.fillStyle = isOdd ? 'rgba(25, 55, 109, 0.45)' : 'rgba(11, 36, 71, 0.65)';
    ctx.fillRect(bx + 2, ry, w - 4, rowH - 1);

    const dest = arr?.destinationLabel || fallbackDest;
    const missionCode = 'T14';
    const voieLabel = stationName.includes('Couilly') ? (r === 0 ? 'V.1' : 'V.2') : 'V.1';

    // Mission Code (ex: IENA / FAGE)
    const fontPx = Math.max(7, Math.round(rowH * 0.46));
    ctx.font = `800 ${fontPx}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillStyle = T14_COLORS.lineAccent;
    ctx.fillText(missionCode, bx + 6, ry + rowH * 0.54);

    // Voie
    ctx.fillStyle = '#94A3B8';
    ctx.font = `600 ${Math.max(6, Math.round(rowH * 0.4))}px "Outfit", sans-serif`;
    ctx.fillText(voieLabel, bx + w * 0.22, ry + rowH * 0.54);

    // Destination
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${fontPx}px "Outfit", sans-serif`;
    const cleanDest = dest.replace(/^Vers\s+/i, '');
    ctx.fillText(cleanDest, bx + w * 0.36, ry + rowH * 0.54, w * 0.36);

    // Temps d'attente / Statut
    ctx.textAlign = 'right';
    if (arr) {
      if (arr.atPlatform) {
        ctx.fillStyle = '#34D399';
        ctx.font = `800 ${fontPx}px "Outfit", sans-serif`;
        ctx.fillText('À quai', bx + w - 8, ry + rowH * 0.54);
      } else if (arr.approaching) {
        ctx.fillStyle = '#FDE047';
        ctx.font = `800 ${fontPx}px "Outfit", sans-serif`;
        ctx.fillText('À l’approche', bx + w - 8, ry + rowH * 0.54);
      } else if (arr.delayed) {
        ctx.fillStyle = '#F87171';
        ctx.font = `700 ${Math.max(6, Math.round(fontPx * 0.85))}px "Outfit", sans-serif`;
        ctx.fillText('Retardé', bx + w - 8, ry + rowH * 0.54);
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

  // 4. Bandeau inférieur de défilement / Info trafic
  const footerY = by + h - h * 0.2;
  const footerH = h * 0.18;
  ctx.fillStyle = '#061325';
  ctx.fillRect(bx + 1, footerY, w - 2, footerH);

  ctx.font = `600 ${Math.max(6, Math.round(footerH * 0.65))}px "Outfit", sans-serif`;
  ctx.textAlign = 'left';
  if (lineDisruptionMessage) {
    ctx.fillStyle = '#FBBF24';
    ctx.fillText(`⚠ T14 : ${lineDisruptionMessage}`, bx + 6, footerY + footerH * 0.62, w - 12);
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
  isAtStop: boolean
): HTMLCanvasElement {
  const key = `t14_pis_${isAtStop ? 'at_stop_' + stopDisplayName : nextStationName}_${clockStr}_${Math.round(speedKmh)}`;
  let canvas = t14TextureCache.get('t14_pis_canvas');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 180;
    t14TextureCache.set('t14_pis_canvas', canvas);
  }
  const c = canvas.getContext('2d');
  if (!c) return canvas;

  const w = canvas.width;
  const h = canvas.height;

  // Fond bleu nuit profond
  c.fillStyle = '#061325';
  c.fillRect(0, 0, w, h);

  // Bandeau supérieur turquoise T14
  c.fillStyle = T14_COLORS.lineTurquoise;
  c.fillRect(0, 0, w, 44);

  // Badge T14
  c.fillStyle = '#FFFFFF';
  c.beginPath();
  c.roundRect(10, 6, 52, 32, 4);
  c.fill();
  c.fillStyle = T14_COLORS.lineTurquoise;
  c.font = '900 22px "Outfit", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('T14', 36, 23);

  // Titre ligne
  c.fillStyle = '#FFFFFF';
  c.font = '800 20px "Outfit", sans-serif';
  c.textAlign = 'left';
  c.fillText('TRAMWAY T14 · ESBLY ↔ CRÉCY', 74, 23);

  // Horloge & Vitesse en haut à droite
  c.font = '700 18px "JetBrains Mono", monospace';
  c.textAlign = 'right';
  c.fillText(`${clockStr}  ·  ${Math.round(speedKmh)} km/h`, w - 14, 23);

  if (isAtStop) {
    // Mode À quai
    c.fillStyle = '#0F2942';
    c.fillRect(10, 52, w - 20, h - 62);

    c.fillStyle = T14_COLORS.lineAccent;
    c.font = '800 22px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.fillText('ARRÊT EN GARE', w * 0.5, 84);

    c.fillStyle = '#FFFFFF';
    c.font = '900 36px "Outfit", sans-serif';
    c.fillText(stopDisplayName.toUpperCase(), w * 0.5, 134, w - 40);
  } else {
    // Mode En route : Prochain arrêt + Thermomètre simplifié
    c.fillStyle = '#FFFFFF';
    c.font = '700 17px "Outfit", sans-serif';
    c.textAlign = 'left';
    c.fillText(`Prochain arrêt : `, 18, 74);
    c.fillStyle = T14_COLORS.lineAccent;
    c.font = '900 24px "Outfit", sans-serif';
    c.fillText(nextStationName, 150, 74, w - 170);

    // Ligne thermomètre des 5 gares
    const stationsList = ['Esbly', 'Montry - Condé', 'Couilly', 'Villiers', 'Crécy'];
    const lineY = 132;
    const startX = 40;
    const endX = w - 40;
    c.strokeStyle = '#1E3A8A';
    c.lineWidth = 6;
    c.beginPath();
    c.moveTo(startX, lineY);
    c.lineTo(endX, lineY);
    c.stroke();

    const segW = (endX - startX) / (stationsList.length - 1);
    stationsList.forEach((stName, idx) => {
      const cx = startX + idx * segW;
      const isNext = nextStationName.toLowerCase().includes(stName.toLowerCase().slice(0, 5));
      c.fillStyle = isNext ? '#FACC15' : '#38BDF8';
      c.beginPath();
      c.arc(cx, lineY, isNext ? 8 : 5, 0, Math.PI * 2);
      c.fill();

      c.fillStyle = isNext ? '#FDE047' : '#94A3B8';
      c.font = isNext ? '800 13px "Outfit", sans-serif' : '600 11px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.fillText(stName, cx, lineY + 22, segW - 4);
    });
  }

  // Cadre fin
  c.strokeStyle = '#1E3A8A';
  c.lineWidth = 3;
  c.strokeRect(1, 1, w - 2, h - 2);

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
  drawClippedLine: (ctx: CanvasRenderingContext2D, cam: Camera3DLike, p0: CameraPoint, p1: CameraPoint, stroke: string, width: number) => void
) {
  const hash = Math.abs(Math.sin((sPos + side * 17) * 0.317) * 10000) % 1;
  const dayFactor = 0.28 + daylight * 0.72;

  // 1. Petite route de campagne (D-road) qui longe ou croise les voies de temps en temps
  const roadHash = Math.abs(Math.sin((sPos + side * 41) * 0.173) * 1000) % 1;
  const hasCountryRoad = roadHash > 0.88;
  if (hasCountryRoad) {
    const roadX = side * (8.5 + roadHash * 2.5);
    const roadW = 4.2; // ~4 mètres de largeur (petite route à 2 voies)
    const s0 = sPos;
    const s1 = sPos + 18;

    // Chaussée goudronnée campagnarde
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(roadX - roadW * 0.5, 0.02, s1),
        cam.projectRaw(roadX + roadW * 0.5, 0.02, s1),
        cam.projectRaw(roadX + roadW * 0.5, 0.02, s0),
        cam.projectRaw(roadX - roadW * 0.5, 0.02, s0),
      ],
      daylight < 0.6 ? '#1E293B' : '#334155'
    );

    // Ligne centrale blanche discontinue de la petite route
    if (Math.floor(sPos / 5) % 2 === 0) {
      drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(roadX, 0.025, s0),
        cam.projectRaw(roadX, 0.025, s1),
        'rgba(248, 250, 252, 0.6)',
        1.2
      );
    }
  }

  // 2. Clôtures champêtres en bois et murets de pierre briarde longeant le talus
  const fenceX = side * 4.8;
  const fenceH = 1.1;
  if (hash > 0.2) {
    // Piquets de clôture en bois
    const pBase = cam.project(fenceX, 0.1, sPos);
    const pTop = cam.project(fenceX, fenceH, sPos);
    if (pBase && pTop && pBase.scale > 0.5) {
      ctx.strokeStyle = '#573312';
      ctx.lineWidth = Math.max(1, pBase.scale * 0.12);
      ctx.beginPath();
      ctx.moveTo(pBase.x, pBase.y);
      ctx.lineTo(pTop.x, pTop.y);
      ctx.stroke();
    }
  }

  // 3. Arbres champêtres de la vallée du Morin (chênes, saules, peupliers)
  if (hash > 0.48) {
    const treeX = side * (7.2 + hash * 6.5);
    const treeH = 7.5 + hash * 5.0;
    const base = cam.project(treeX, 0.1, sPos);
    const top = cam.project(treeX, treeH, sPos);

    if (base && top && base.scale > 0.4) {
      const crownW = base.scale * (2.8 + hash * 1.5);
      const crownH = Math.abs(base.y - top.y) * 0.65;

      // Tronc
      ctx.strokeStyle = '#3D2817';
      ctx.lineWidth = Math.max(1.2, base.scale * 0.28);
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(top.x, top.y + crownH * 0.4);
      ctx.stroke();

      // Feuillage dense champêtre
      const greenBase = hash < 0.5 ? '#1C4B27' : '#2D5E34';
      ctx.fillStyle = greenBase;
      ctx.beginPath();
      ctx.ellipse(top.x, top.y + crownH * 0.35, crownW * 0.9, crownH * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();

      // Houppe supérieure éclairée
      ctx.fillStyle = hash < 0.5 ? '#3B7A45' : '#4E9259';
      ctx.beginPath();
      ctx.ellipse(top.x - crownW * 0.15, top.y + crownH * 0.2, crownW * 0.55, crownH * 0.35, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 4. Maisons briardes traditionnelles (pierre meulière, toit en tuiles terre cuite à 45°, lucarnes)
  // Apparaissent à distance moyenne (14m à 26m) pour recréer les bourgs de Montry, Couilly, Villiers et Crécy
  const isVillage = theme === 'ESBLY_GARE_P' || theme === 'BRIE_VILLAGE' || theme === 'CRECY_HISTORIQUE';
  const hasBriardHouse = isVillage && hash > 0.78 && hash < 0.94;
  if (hasBriardHouse) {
    const houseDist = 16.0 + (hash * 8);
    const houseX = side * houseDist;
    const houseW = 8.5;
    const wallH = 4.8;
    const roofPeakH = 8.2;
    const houseLen = 10.0;
    const s0 = sPos + 2;
    const s1 = s0 + houseLen;

    const stoneColor = hash > 0.7 ? T14_COLORS.briardStone : '#E5D5C5';
    const roofColor = hash > 0.7 ? T14_COLORS.tileRoofRed : T14_COLORS.tileRoofTerracotta;

    // Façade principale en pierre briarde
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(houseX, 0, s1),
        cam.projectRaw(houseX, wallH, s1),
        cam.projectRaw(houseX, wallH, s0),
        cam.projectRaw(houseX, 0, s0),
      ],
      stoneColor
    );

    // Toit à 45° en tuiles terre cuite (pente vers la voie)
    const roofEaveX = houseX - side * 0.6;
    const roofRidgeX = houseX + side * 4.5;
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(roofEaveX, wallH - 0.1, s1),
        cam.projectRaw(roofRidgeX, roofPeakH, s1),
        cam.projectRaw(roofRidgeX, roofPeakH, s0),
        cam.projectRaw(roofEaveX, wallH - 0.1, s0),
      ],
      roofColor
    );

    // Fenêtres avec volets battants en bois
    const winProj = cam.project(houseX - side * 0.1, 2.2, s0 + 3.2);
    if (winProj && winProj.scale > 1.2) {
      const ww = winProj.scale * 0.5;
      const wh = winProj.scale * 0.7;
      ctx.fillStyle = daylight < 0.6 ? '#FEF08A' : '#1E293B';
      ctx.fillRect(winProj.x - ww * 0.5, winProj.y - wh * 0.5, ww, wh);

      // Volets bleus ou verts pastel briards
      ctx.fillStyle = '#475569';
      ctx.fillRect(winProj.x - ww * 0.9, winProj.y - wh * 0.5, ww * 0.35, wh);
      ctx.fillRect(winProj.x + ww * 0.55, winProj.y - wh * 0.5, ww * 0.35, wh);
    }
  }
}

/**
 * Dessine un passage à niveau automatique PN (Passage à Niveau n° 1 à 7 du T14).
 * - Demi-barrières peintes en bandes diagonales rouge/blanc oscillantes (baissées quand le tram approche)
 * - Mât avec Croix de Saint-André
 * - Feux clignotants rouges R24
 * - Dalle de traversée routière en enrobé avec contre-rails
 */
export function drawT14LevelCrossing3D(
  ctx: CanvasRenderingContext2D,
  cam: Camera3DLike,
  ix: IntersectionState,
  timeMs: number
) {
  const s = ix.s;
  const barrierCloseFrac = ix.barrierCloseFrac ?? 0;
  const isClosingOrClosed = barrierCloseFrac > 0.05;
  const blinkRed = Math.floor(timeMs / 320) % 2 === 0;

  // Deux barrières de chaque côté de la voie unique (G et D)
  const barrierSides: (-1 | 1)[] = [-1, 1];

  for (const bSide of barrierSides) {
    const postX = bSide * 3.4;
    const postBase = cam.project(postX, 0.05, s);
    const postTop = cam.project(postX, 2.4, s);

    if (!postBase || !postTop) continue;

    // 1. Poteau métallique du PN
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = Math.max(2, postBase.scale * 0.18);
    ctx.beginPath();
    ctx.moveTo(postBase.x, postBase.y);
    ctx.lineTo(postTop.x, postTop.y);
    ctx.stroke();

    // 2. Croix de Saint-André (X rouge et blanc au sommet)
    const crossSize = Math.max(6, postBase.scale * 0.4);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1.8, postBase.scale * 0.08);
    ctx.beginPath();
    ctx.moveTo(postTop.x - crossSize, postTop.y - crossSize);
    ctx.lineTo(postTop.x + crossSize, postTop.y + crossSize);
    ctx.moveTo(postTop.x - crossSize, postTop.y + crossSize);
    ctx.lineTo(postTop.x + crossSize, postTop.y - crossSize);
    ctx.stroke();

    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = Math.max(1.0, postBase.scale * 0.04);
    ctx.stroke();

    // 3. Feu rouge clignotant R24
    const lightY = postTop.y + crossSize * 0.8;
    const lightR = Math.max(2.5, postBase.scale * 0.16);
    ctx.fillStyle = isClosingOrClosed && blinkRed ? '#EF4444' : '#450A0A';
    ctx.beginPath();
    ctx.arc(postTop.x, lightY, lightR, 0, Math.PI * 2);
    ctx.fill();

    if (isClosingOrClosed && blinkRed) {
      ctx.strokeStyle = '#FCA5A5';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 4. Lisse de demi-barrière mobile (descend de 90° verticale à 0° horizontale)
    const pivotY = 1.05;
    const barLenM = 3.6;
    // Angle en radians : 0 = horizontale baissée barrant la route, PI/2 = verticale levée
    const barAngleRad = (1 - barrierCloseFrac) * (Math.PI * 0.48);
    const tipX = postX + Math.sin(barAngleRad) * (bSide * -1) * barLenM * 0.2;
    const tipY = pivotY + Math.sin(barAngleRad) * barLenM;
    const tipH = pivotY - Math.cos(barAngleRad) * barLenM * 0.1;

    const pivotProj = cam.project(postX, pivotY, s);
    const tipProj = cam.project(
      postX - bSide * Math.cos(barAngleRad) * barLenM,
      pivotY + Math.sin(barAngleRad) * barLenM,
      s
    );

    if (pivotProj && tipProj) {
      // Barrière rayée rouge et blanc
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(2.2, postBase.scale * 0.14);
      ctx.beginPath();
      ctx.moveTo(pivotProj.x, pivotProj.y);
      ctx.lineTo(tipProj.x, tipProj.y);
      ctx.stroke();

      ctx.strokeStyle = '#DC2626';
      ctx.setLineDash([Math.max(4, postBase.scale * 0.3), Math.max(4, postBase.scale * 0.3)]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

/**
 * Rendu des grands ouvrages d'art spécifiques au T14 :
 * - Pont métallique sur le Canal de Meaux à Chalifert (startS: 960, endS: 1085)
 * - Viaduc autoroutier A4 (startS: 5370, endS: 5422)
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
    // 1. Eau du canal ou de la rivière sous le pont ferroviaire (y = -2.8m)
    const waterColor = kind === 'CANAL_BRIDGE' ? '#1E3A5F' : '#0F766E';
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(-18, -2.8, endS),
        cam.projectRaw(18, -2.8, endS),
        cam.projectRaw(18, -2.8, startS),
        cam.projectRaw(-18, -2.8, startS),
      ],
      waterColor
    );

    // 2. Tablier métallique en poutres treillis vertes ou grises SNCF
    const trussColor = kind === 'CANAL_BRIDGE' ? '#334155' : '#28536B';
    const trussH = 3.6;

    // Treillis latéral gauche et droit
    for (const side of [-1, 1] as const) {
      const tx = side * 2.6;
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(tx, -0.6, endS),
          cam.projectRaw(tx, trussH, endS),
          cam.projectRaw(tx, trussH, startS),
          cam.projectRaw(tx, -0.6, startS),
        ],
        trussColor
      );

      // Barres diagonales du treillis
      const spanLen = endS - startS;
      const bayCount = Math.max(3, Math.round(spanLen / 12));
      const bayStep = spanLen / bayCount;
      for (let b = 0; b < bayCount; b++) {
        const bs0 = startS + b * bayStep;
        const bs1 = bs0 + bayStep;
        drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(tx, 0, bs0),
          cam.projectRaw(tx, trussH, bs1),
          '#64748B',
          2
        );
        drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(tx, trussH, bs0),
          cam.projectRaw(tx, 0, bs1),
          '#64748B',
          2
        );
      }
    }
  } else if (kind === 'A4_VIADUCT' || kind === 'D5D_VIADUCT') {
    // Viaduc autoroutier ou routier passant au-dessus des voies du T14 (hauteur libre y = 5.8m à 7.4m)
    const deckY = 6.2;
    const deckThickness = 1.4;
    const viaductColor = '#475569';

    // Tablier béton traversant la voie
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(-24, deckY + deckThickness, endS),
        cam.projectRaw(24, deckY + deckThickness, endS),
        cam.projectRaw(24, deckY + deckThickness, startS),
        cam.projectRaw(-24, deckY + deckThickness, startS),
      ],
      viaductColor
    );

    // Face avant du viaduc
    drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(-24, deckY, startS),
        cam.projectRaw(24, deckY, startS),
        cam.projectRaw(24, deckY + deckThickness, startS),
        cam.projectRaw(-24, deckY + deckThickness, startS),
      ],
      '#64748B'
    );

    // Piliers béton de chaque côté
    for (const pSide of [-1, 1] as const) {
      const px = pSide * 4.6;
      drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(px - 0.7, 0, (startS + endS) * 0.5 + 1.2),
          cam.projectRaw(px + 0.7, 0, (startS + endS) * 0.5 + 1.2),
          cam.projectRaw(px + 0.7, deckY, (startS + endS) * 0.5 + 1.2),
          cam.projectRaw(px - 0.7, deckY, (startS + endS) * 0.5 + 1.2),
        ],
        '#94A3B8'
      );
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
  oppOffset: number
) {
  // En voie unique, mât implanté à gauche (x = -3.2m), potence s'étendant au-dessus du rail (x = 0m)
  const mastX = -3.2;
  const mastBase = cam.project(mastX, 0.05, sPos);
  const mastTop = cam.project(mastX, 6.4, sPos);
  const wirePoint = cam.project(0, 5.8, sPos);

  if (!mastBase || !mastTop || !wirePoint) return;

  const mastScale = (mastBase.scale + mastTop.scale) * 0.5;

  // 1. Mât profilé IPE acier SNCF gris galva
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = Math.max(1.4, mastScale * 0.16);
  ctx.beginPath();
  ctx.moveTo(mastBase.x, mastBase.y);
  ctx.lineTo(mastTop.x, mastTop.y);
  ctx.stroke();

  // 2. Bras de rappel et console caténaire vers le fil de contact
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = Math.max(1.0, mastScale * 0.1);
  ctx.beginPath();
  ctx.moveTo(mastTop.x, mastTop.y);
  ctx.lineTo(wirePoint.x, wirePoint.y);
  ctx.lineTo(wirePoint.x + (oppOffset !== 0 ? oppOffset * wirePoint.scale * 0.3 : 0), wirePoint.y);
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
  const pBottom = cam.project(cx, 0.35, sPos);
  const pTop = cam.project(cx, tramH, sPos);
  if (!pBottom || !pTop) return;

  const scale = (pBottom.scale + pTop.scale) * 0.5;
  const wPx = halfW * 2 * scale;
  const hPx = Math.abs(pBottom.y - pTop.y);

  ctx.save();
  ctx.translate(pBottom.x, pBottom.y);

  // 1. Carrosserie aérodynamique arrondie (gris clair IDFM)
  ctx.fillStyle = '#E2E8F0';
  ctx.beginPath();
  ctx.roundRect(-wPx * 0.5, -hPx, wPx, hPx, [wPx * 0.28, wPx * 0.28, wPx * 0.08, wPx * 0.08]);
  ctx.fill();

  // 2. Bandeau noir continu pare-brise
  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.roundRect(-wPx * 0.44, -hPx * 0.88, wPx * 0.88, hPx * 0.48, [wPx * 0.18, wPx * 0.18, 2, 2]);
  ctx.fill();

  // 3. Liseré rouge Carmillon SNCF sous pare-brise
  ctx.fillStyle = T14_COLORS.sncfCarmillon;
  ctx.fillRect(-wPx * 0.44, -hPx * 0.38, wPx * 0.88, Math.max(2, hPx * 0.035));

  // 4. Cartouche T14 turquoise IDFM central
  const badgeW = wPx * 0.24;
  const badgeH = hPx * 0.09;
  ctx.fillStyle = T14_COLORS.lineTurquoise;
  ctx.beginPath();
  ctx.roundRect(-badgeW * 0.5, -hPx * 0.33, badgeW, badgeH, 2);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 ${Math.max(6, Math.round(badgeH * 0.65))}px "Outfit", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('T14', 0, -hPx * 0.285);

  // 5. Girouette frontale LED ambre
  if (opts.destLabel) {
    ctx.fillStyle = '#050505';
    ctx.fillRect(-wPx * 0.35, -hPx * 0.84, wPx * 0.7, hPx * 0.1);
    ctx.fillStyle = '#FBBF24';
    ctx.font = `800 ${Math.max(6, Math.round(hPx * 0.065))}px "JetBrains Mono", monospace`;
    ctx.fillText(`T14 ${opts.destLabel.toUpperCase().slice(0, 16)}`, 0, -hPx * 0.79);
  }

  // 6. Phares inclinés Dualis (feux avant blancs ou feux arrière rouges)
  const lampY = -hPx * 0.22;
  const lampX = wPx * 0.32;
  const lampW = wPx * 0.11;
  const lampH = hPx * 0.065;

  if (opts.headlightsOn) {
    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.ellipse(-lampX, lampY, lampW, lampH, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(lampX, lampY, lampW, lampH, 0.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (opts.taillightsOn) {
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.ellipse(-lampX, lampY, lampW * 0.8, lampH * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(lampX, lampY, lampW * 0.8, lampH * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 7. Trappe attelage Scharfenberg central
  ctx.fillStyle = '#334155';
  ctx.beginPath();
  ctx.roundRect(-wPx * 0.14, -hPx * 0.12, wPx * 0.28, hPx * 0.1, 2);
  ctx.fill();

  ctx.restore();
}
