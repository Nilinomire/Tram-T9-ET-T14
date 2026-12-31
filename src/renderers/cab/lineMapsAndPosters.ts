/**
 * Rôle : Générateurs de textures canvas mises en cache pour les plans de ligne complets (bandeau rame, borne/kiosque station, MUPI) et les affiches informatives d'abri de station (T9 et T14).
 * Lit : CabViewRenderer.getWorldSignTexture (cache interne), RouteStation[], lineId.
 * Modifie : Uniquement le cache de textures de rendu du CabViewRenderer.
 * Ne doit pas : Utiliser shadowBlur ni muter l'état de simulation.
 */
import type { CabViewRenderer } from '../CabViewRenderer';
import type { RouteStation } from '../../sim/types';

function shortenName(name: string, maxLen = 20): string {
  const clean = name.replace(/\s+[–-]\s+/g, ' - ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trim()}…`;
}

function getLineTheme(lineId: string) {
  if (lineId === 'T14') {
    return {
      code: 'T14',
      title: 'TRAM-TRAIN T14 · Île-de-France Mobilités',
      primary: '#00A88F',
      dark: '#064E3B',
      accent: '#C91933',
      soft: '#ECFDF5',
      hours: '05:15 – 00:40',
      peakFreq: '10–15 min',
      offPeakFreq: '20–30 min',
      routeInfo: 'Esbly ↔ Crécy-la-Chapelle · Marne-la-Vallée',
      lengthInfo: '9,9 km · Tram-train Dualis 25 kV / 750 V',
    };
  }
  return {
    code: 'T9',
    title: 'TRAM T9 · Île-de-France Mobilités',
    primary: '#0055A4',
    dark: '#0B2545',
    accent: '#0099D5',
    soft: '#EFF6FF',
    hours: '05:30 – 00:30',
    peakFreq: '4–5 min',
    offPeakFreq: '7–8 min',
    routeInfo: 'Porte de Choisy ↔ Orly - Gaston Viens',
    lengthInfo: '10,3 km · 19 stations · Citadis 405',
  };
}

function drawCorrPill(
  c: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  fontSize: number
): number {
  const clean = label.trim().slice(0, 7);
  let bg = '#334155';
  if (/^M\d|^7/i.test(clean)) bg = '#FA9EBA';
  if (/^M7/i.test(clean)) bg = '#EC8BB5';
  if (/^RER\s*C|^C$/i.test(clean)) bg = '#FCD34D';
  if (/^RER\s*A|^A$/i.test(clean)) bg = '#E11D48';
  if (/^T\d/i.test(clean)) bg = '#0284C7';
  if (/^P$/i.test(clean) || /Transilien/i.test(clean)) bg = '#65A30D';
  if (/Orly/i.test(clean)) bg = '#0EA5E9';
  const fg = bg === '#FCD34D' || bg === '#FA9EBA' || bg === '#EC8BB5' ? '#0F172A' : '#FFFFFF';
  c.font = `800 ${fontSize}px "Outfit", sans-serif`;
  const w = Math.max(fontSize * 1.4, c.measureText(clean).width + 6);
  const h = fontSize + 4;
  c.fillStyle = bg;
  c.beginPath();
  c.roundRect(x, y, w, h, 3);
  c.fill();
  c.fillStyle = fg;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(clean, x + w * 0.5, y + h * 0.5 + 0.5);
  return w + 3;
}

/**
 * Plan de ligne papier complet horizontal (bandeau au-dessus des vitres dans la rame).
 */
export function getFullLineStripMapTexture(
  renderer: CabViewRenderer,
  lineId: string,
  stations: RouteStation[],
  currentStationIdx: number
): HTMLCanvasElement {
  const theme = getLineTheme(lineId);
  const key = `LINE_STRIP:${lineId}:${stations.length}:${currentStationIdx}`;
  return renderer.getWorldSignTexture(key, 640, 128, (c, w, h) => {
    c.fillStyle = '#F8FAFC';
    c.fillRect(0, 0, w, h);

    // En-tête de couleur ligne
    c.fillStyle = theme.primary;
    c.fillRect(0, 0, w, 28);
    c.fillStyle = theme.accent;
    c.fillRect(0, 25, w, 3);

    // Pastille T9 / T14
    c.fillStyle = '#FFFFFF';
    c.beginPath();
    c.roundRect(8, 4, 34, 20, 4);
    c.fill();
    c.fillStyle = theme.primary;
    c.font = '900 13px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(theme.code, 25, 14.5);

    c.fillStyle = '#FFFFFF';
    c.font = '700 12px "Outfit", sans-serif';
    c.textAlign = 'left';
    c.fillText(`PLAN DE LIGNE · ${theme.routeInfo}`, 50, 14.5);

    c.textAlign = 'right';
    c.font = '600 10px "JetBrains Mono", monospace';
    c.fillStyle = '#DBEAFE';
    c.fillText(theme.hours, w - 10, 14.5);

    const n = Math.max(2, stations.length);
    const leftX = 32;
    const rightX = w - 32;
    const lineY = 76;

    // Ligne continue horizontale
    c.fillStyle = theme.accent;
    c.fillRect(leftX, lineY - 4, rightX - leftX, 8);

    // Points et noms de toutes les stations (en quinconce haut/bas pour rester lisible)
    for (let i = 0; i < n; i++) {
      const st = stations[i];
      const t = n === 1 ? 0 : i / (n - 1);
      const sx = leftX + t * (rightX - leftX);
      const isTerm = i === 0 || i === n - 1;
      const isCurrent = i === currentStationIdx;

      if (isCurrent) {
        c.fillStyle = '#EF4444';
        c.beginPath();
        c.arc(sx, lineY, 9, 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = isTerm ? theme.dark : '#FFFFFF';
      c.strokeStyle = isCurrent ? '#FFFFFF' : theme.primary;
      c.lineWidth = isTerm ? 2.5 : 2;
      c.beginPath();
      c.arc(sx, lineY, isTerm ? 6.5 : 4.5, 0, Math.PI * 2);
      c.fill();
      c.stroke();

      // Label en alternance au-dessus / en-dessous
      const above = i % 2 === 0;
      const ly = above ? lineY - 12 : lineY + 13;
      c.save();
      c.translate(sx, ly);
      c.rotate(above ? -0.45 : 0.45);
      c.fillStyle = isCurrent ? '#B91C1C' : isTerm ? '#0F172A' : '#334155';
      c.font = `${isTerm || isCurrent ? '800' : '600'} ${n > 12 ? 7.5 : 9}px "Outfit", sans-serif`;
      c.textAlign = above ? 'left' : 'left';
      c.textBaseline = 'middle';
      c.fillText(shortenName(st?.name ?? '', 15), 0, 0);
      c.restore();
    }

    // Pied de bande
    c.fillStyle = '#E2E8F0';
    c.fillRect(0, h - 14, w, 14);
    c.fillStyle = '#475569';
    c.font = '600 8.5px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(`Île-de-France Mobilités · Validation obligatoire · ${theme.lengthInfo}`, w * 0.5, h - 7);
  });
}

/**
 * Plan de ligne complet vertical (kiosque station, MUPI et panneau plan d'abri).
 */
export function getFullLineVerticalMapTexture(
  renderer: CabViewRenderer,
  lineId: string,
  stations: RouteStation[],
  currentStationIdx: number,
  width = 256,
  height = 384
): HTMLCanvasElement {
  const theme = getLineTheme(lineId);
  const key = `LINE_VMAP:${lineId}:${stations.length}:${currentStationIdx}:${width}x${height}`;
  return renderer.getWorldSignTexture(key, width, height, (c, w, h) => {
    c.fillStyle = '#F8FAFC';
    c.fillRect(0, 0, w, h);

    // En-tête
    const hdrH = Math.round(h * 0.14);
    c.fillStyle = theme.primary;
    c.fillRect(0, 0, w, hdrH);
    c.fillStyle = theme.accent;
    c.fillRect(0, hdrH - 4, w, 4);

    // Badge ligne
    c.fillStyle = '#FFFFFF';
    c.beginPath();
    c.roundRect(10, 10, 44, hdrH - 22, 5);
    c.fill();
    c.fillStyle = theme.primary;
    c.font = '900 20px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(theme.code, 32, hdrH * 0.5 - 1);

    c.fillStyle = '#FFFFFF';
    c.textAlign = 'left';
    c.font = '800 13px "Outfit", sans-serif';
    c.fillText('PLAN DE LA LIGNE', 64, Math.round(hdrH * 0.36));
    c.font = '600 10px "Outfit", sans-serif';
    c.fillStyle = '#DBEAFE';
    c.fillText(shortenName(theme.routeInfo, 30), 64, Math.round(hdrH * 0.68));

    // Liste thermomètre verticale complète
    const n = Math.max(2, stations.length);
    const topY = hdrH + 18;
    const botY = h - 42;
    const lineX = 28;
    const stepY = n > 1 ? (botY - topY) / (n - 1) : 0;

    c.fillStyle = theme.accent;
    c.fillRect(lineX - 3.5, topY, 7, botY - topY);

    for (let i = 0; i < n; i++) {
      const st = stations[i];
      const sy = topY + i * stepY;
      const isTerm = i === 0 || i === n - 1;
      const isCur = i === currentStationIdx;

      if (isCur) {
        c.fillStyle = 'rgba(239, 68, 68, 0.16)';
        c.fillRect(6, sy - Math.min(10, stepY * 0.48), w - 12, Math.min(20, stepY * 0.96));
        c.fillStyle = '#EF4444';
        c.beginPath();
        c.arc(lineX, sy, 6.5, 0, Math.PI * 2);
        c.fill();
      }

      c.fillStyle = isTerm ? theme.dark : '#FFFFFF';
      c.strokeStyle = isCur ? '#FFFFFF' : theme.primary;
      c.lineWidth = 2;
      c.beginPath();
      c.arc(lineX, sy, isTerm ? 5 : isCur ? 4 : 3.5, 0, Math.PI * 2);
      c.fill();
      c.stroke();

      const fontSize = n > 14 ? 8.5 : n > 8 ? 10 : 11;
      c.fillStyle = isCur ? '#B91C1C' : isTerm ? '#0F172A' : '#1E293B';
      c.font = `${isTerm || isCur ? '800' : '600'} ${fontSize}px "Outfit", sans-serif`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      const stLabel = isCur ? `▶ ${shortenName(st?.name ?? '', 21)}` : shortenName(st?.name ?? '', 22);
      c.fillText(stLabel, lineX + 12, sy);

      // Correspondances compactes à droite
      if (st?.connections && st.connections.length > 0 && stepY >= 12) {
        let cx = w - 10;
        const maxBadges = Math.min(2, st.connections.length);
        for (let b = maxBadges - 1; b >= 0; b--) {
          const clean = st.connections[b].trim().slice(0, 5);
          c.font = '800 7px "Outfit", sans-serif';
          const bw = Math.max(13, c.measureText(clean).width + 5);
          cx -= bw;
          drawCorrPill(c, clean, cx, sy - 5, 6.5);
          cx -= 2;
        }
      }
    }

    // Bandeau horaire en bas
    c.fillStyle = '#0F172A';
    c.fillRect(8, h - 32, w - 16, 24);
    c.fillStyle = '#38BDF8';
    c.font = '700 10px "JetBrains Mono", monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(`1er/Der : ${theme.hours} · Fréq. ${theme.peakFreq}`, w * 0.5, h - 20);
  });
}

/**
 * Affiche informations pratiques (horaires, fréquences, tarifs, correspondances, infos ligne).
 */
export function getStationInfoPosterTexture(
  renderer: CabViewRenderer,
  lineId: string
): HTMLCanvasElement {
  const theme = getLineTheme(lineId);
  const key = `STATION_POSTER_INFO:${lineId}`;
  return renderer.getWorldSignTexture(key, 256, 360, (c, w, h) => {
    c.fillStyle = '#F8FAFC';
    c.fillRect(0, 0, w, h);

    // En-tête
    c.fillStyle = theme.primary;
    c.fillRect(0, 0, w, 54);
    c.fillStyle = theme.accent;
    c.fillRect(0, 50, w, 4);
    c.fillStyle = '#FFFFFF';
    c.font = '900 15px "Outfit", sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(`INFOS VOYAGEURS · ${theme.code}`, 12, 22);
    c.font = '600 10px "Outfit", sans-serif';
    c.fillStyle = '#DBEAFE';
    c.fillText('Horaires · Tarifs · Correspondances', 12, 39);

    let y = 70;
    const drawSection = (title: string, lines: string[], accent: string) => {
      c.fillStyle = accent;
      c.fillRect(12, y, 4, 16);
      c.fillStyle = '#0F172A';
      c.font = '800 12px "Outfit", sans-serif';
      c.textAlign = 'left';
      c.fillText(title, 22, y + 8);
      y += 22;
      c.fillStyle = '#334155';
      c.font = '600 10.5px "Outfit", sans-serif';
      for (const ln of lines) {
        c.fillText(ln, 16, y);
        y += 15;
      }
      y += 8;
    };

    drawSection(
      'HORAIRES & FRÉQUENCES',
      [
        `Service : tous les jours ${theme.hours}`,
        `Heures de pointe : toutes les ${theme.peakFreq}`,
        `Heures creuses : toutes les ${theme.offPeakFreq}`,
        'Week-end & soir : 10–15 min',
      ],
      theme.primary
    );

    drawSection(
      'TITRES & VALIDATION',
      [
        'Passe Navigo (Zones 1–5 / Liberté+)',
        'Ticket Bus-Tram : validation obligatoire',
        'à chaque montée sur les valideurs',
        'en station ou à bord des rames.',
      ],
      '#0EA5E9'
    );

    drawSection(
      'CORRESPONDANCES',
      lineId === 'T14'
        ? [
            'Transilien P à Esbly (Paris-Est)',
            'RER A à Marne-la-Vallée Chessy',
            'Lignes de bus locales Brie & Val d’Europe',
          ]
        : [
            'M7 & T3a à Porte de Choisy',
            'RER C à Choisy-le-Roi',
            'Orlyval / Bus 183 / T7 à Orly',
          ],
      '#10B981'
    );

    // Carte d'info ligne en bas
    c.fillStyle = theme.soft;
    c.strokeStyle = theme.primary;
    c.lineWidth = 1.5;
    c.beginPath();
    c.roundRect(12, h - 62, w - 24, 48, 6);
    c.fill();
    c.stroke();

    c.fillStyle = theme.dark;
    c.font = '800 10.5px "Outfit", sans-serif';
    c.textAlign = 'center';
    c.fillText(theme.title, w * 0.5, h - 44);
    c.fillStyle = '#475569';
    c.font = '600 9.5px "Outfit", sans-serif';
    c.fillText(theme.lengthInfo, w * 0.5, h - 28);
  });
}

/**
 * Affiche sécurité & bon usage à quai et sur la plateforme tramway.
 */
export function getStationSafetyPosterTexture(
  renderer: CabViewRenderer,
  lineId: string
): HTMLCanvasElement {
  const theme = getLineTheme(lineId);
  const key = `STATION_POSTER_SAFETY:${lineId}`;
  return renderer.getWorldSignTexture(key, 256, 360, (c, w, h) => {
    c.fillStyle = '#0F172A';
    c.fillRect(0, 0, w, h);

    // Bandeau alerte sécurité jaune / ambre
    c.fillStyle = '#F59E0B';
    c.fillRect(0, 0, w, 54);
    c.fillStyle = '#0F172A';
    c.font = '900 16px "Outfit", sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(`SÉCURITÉ · ${theme.code}`, 12, 22);
    c.font = '700 10.5px "Outfit", sans-serif';
    c.fillText('Voyager sereinement en station', 12, 40);

    const rules: Array<{ badge: string; title: string; sub: string; color: string }> = [
      {
        badge: '1',
        title: 'Bande podotactile',
        sub: 'Restez derrière la ligne de sécurité à l’approche du tram.',
        color: '#F59E0B',
      },
      {
        badge: '2',
        title: 'Montée / Descente',
        sub: 'Laissez descendre les voyageurs avant de monter à bord.',
        color: '#38BDF8',
      },
      {
        badge: '3',
        title: 'Fermeture des portes',
        sub: 'Ne bloquez pas les portes après le signal sonore.',
        color: '#EF4444',
      },
      {
        badge: '4',
        title: 'Traversée des voies',
        sub: 'Regardez des deux côtés · priorité absolue au tram.',
        color: '#10B981',
      },
      {
        badge: '5',
        title: 'Accès PMR & poussettes',
        sub: 'Espaces réservés signalés aux portes centrales.',
        color: '#A855F7',
      },
    ];

    let y = 70;
    for (const r of rules) {
      c.fillStyle = '#1E293B';
      c.beginPath();
      c.roundRect(12, y, w - 24, 48, 6);
      c.fill();

      c.fillStyle = r.color;
      c.beginPath();
      c.arc(32, y + 24, 12, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#0F172A';
      c.font = '900 13px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.fillText(r.badge, 32, y + 24.5);

      c.textAlign = 'left';
      c.fillStyle = '#F8FAFC';
      c.font = '800 11px "Outfit", sans-serif';
      c.fillText(r.title, 52, y + 16);
      c.fillStyle = '#CBD5E1';
      c.font = '500 9px "Outfit", sans-serif';
      c.fillText(r.sub.slice(0, 34), 52, y + 30);
      if (r.sub.length > 34) {
        c.fillText(r.sub.slice(34).trim(), 52, y + 40);
      }
      y += 55;
    }

    c.fillStyle = '#94A3B8';
    c.font = '600 9px "JetBrains Mono", monospace';
    c.textAlign = 'center';
    c.fillText('Urgence : 112 / Interphone quai', w * 0.5, h - 10);
  });
}
