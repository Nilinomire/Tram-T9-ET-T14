/**
 * Calcul pur de recalibrage des horaires (retard/avance) sur l'ensemble d'un sens de ligne
 * à partir des intervalles réels entre rames successives et de la fréquence théorique.
 *
 * Principe (ex. fréquence théorique 3 min = 180 s) :
 * - Si l'écart entre le tram leader et son suiveur vaut 5 min (300 s) :
 *   - Si le leader est déjà en avance (ex. -2 min), on l'ancre sur son avance existante
 *     et le suiveur est estimé à l'heure (0 min).
 *   - Sinon, le leader sert d'ancre et le suiveur accumule l'excédent d'intervalle (+2 min).
 * - Les valeurs finales sont arrondies à la minute et bornées [-600 s, +1800 s].
 */

export interface TramScheduleSample {
  id: string;
  /** Position horaire équivalente (secondes sur la grille du sens concerné, croissant vers l'avant de la ligne). */
  schedPosSec: number;
  /** Retard/avance actuel affiché sur le SAEIV (s, >0 = retard, <0 = avance). */
  currentDelaySec: number;
}

export interface RecalculatedTramDelay {
  id: string;
  newDelaySec: number;
  deltaFromOldSec: number;
  gapToLeaderSec: number | null;
}

function roundToMinute(sec: number): number {
  const r = Math.round(sec / 60) * 60;
  return r === 0 ? 0 : r;
}

function clampDelay(sec: number): number {
  return Math.max(-600, Math.min(1800, sec));
}

/**
 * Recalcule les retards/avances SAEIV pour une file de rames d'un même sens.
 * Les rames peuvent être fournies dans n'importe quel ordre : elles sont triées du leader (devant) au dernier (derrière).
 */
export function recalculateHeadwayDelaysForTrack(
  samples: TramScheduleSample[],
  headwaySec: number
): RecalculatedTramDelay[] {
  if (samples.length === 0) return [];
  const hw = Math.max(60, headwaySec);
  const sorted = [...samples].sort((a, b) => b.schedPosSec - a.schedPosSec);

  const rawInferred = new Array<number>(sorted.length);
  const gaps = new Array<number | null>(sorted.length);

  // Le premier tram (leader de tête) sert de point de départ à partir de son SAEIV courant
  rawInferred[0] = clampDelay(sorted[0].currentDelaySec);
  gaps[0] = null;

  for (let i = 1; i < sorted.length; i++) {
    const leader = sorted[i - 1];
    const follower = sorted[i];
    const gapSec = Math.max(0, leader.schedPosSec - follower.schedPosSec);
    gaps[i] = gapSec;

    const leaderDelay = rawInferred[i - 1];
    // Si le leader est clairement en avance (ex. -2 min) et que le trou compense son avance,
    // le suiveur retrouve ~0 au lieu d'être pénalisé artificiellement.
    const diffFromHeadway = gapSec - hw;
    rawInferred[i] = clampDelay(leaderDelay + diffFromHeadway);
  }

  // Recentrer légèrement si le leader était fortement biaisé mais que la majorité des rames ont un SAEIV cohérent
  if (sorted.length >= 3) {
    const offsets = sorted
      .map((s, i) => s.currentDelaySec - rawInferred[i])
      .sort((a, b) => a - b);
    const medianOffset = offsets[Math.floor(offsets.length / 2)];
    for (let i = 0; i < sorted.length; i++) {
      rawInferred[i] = clampDelay(rawInferred[i] + medianOffset);
    }
  }

  return sorted.map((s, i) => {
    const newDelaySec = roundToMinute(rawInferred[i]);
    return {
      id: s.id,
      newDelaySec,
      deltaFromOldSec: newDelaySec - roundToMinute(s.currentDelaySec),
      gapToLeaderSec: gaps[i],
    };
  });
}
