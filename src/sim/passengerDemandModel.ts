/**
 * Modèle pur d'affluence voyageurs selon le créneau horaire (pointe / journée / creuse / nuit).
 * En heure de pointe, davantage de voyageurs arrivent et beaucoup plus fréquemment ;
 * en heure creuse / nuit, les arrivées sont moins denses et plus espacées.
 * Les ordres de grandeur sont calibrés pour rester équilibrés avec les fréquences T9
 * (3 min pointe matin, 4 min pointe soir, 5 min journée, 8 min soirée/matin tôt).
 */

export type DemandPeriod = 'PEAK_AM' | 'PEAK_PM' | 'MIDDAY' | 'OFF_PEAK' | 'NIGHT';

export interface PassengerDemandProfile {
  period: DemandPeriod;
  /** Multiplicateur de débit horaire par rapport à la référence de journée (1.0) */
  rateMultiplier: number;
  /** Intervalle (en secondes) entre deux vagues d'arrivées sur le quai */
  tickIntervalSec: number;
}

export function getPassengerDemandProfile(hourDecimal: number): PassengerDemandProfile {
  const h = ((hourDecimal % 24) + 24) % 24;
  if (h >= 7 && h < 9) {
    // Pointe matin (fréquence T9 : 3 min)
    return { period: 'PEAK_AM', rateMultiplier: 2.6, tickIntervalSec: 10 };
  }
  if (h >= 16 && h < 20) {
    // Pointe soir (fréquence T9 : 4 min)
    return { period: 'PEAK_PM', rateMultiplier: 2.15, tickIntervalSec: 12 };
  }
  if (h >= 9 && h < 16) {
    // Journée / inter-pointe (fréquence T9 : 5 min)
    return { period: 'MIDDAY', rateMultiplier: 1.0, tickIntervalSec: 20 };
  }
  if ((h >= 6 && h < 7) || (h >= 20 && h < 22.5)) {
    // Matin tôt / début de soirée (fréquence T9 : 8 min)
    return { period: 'OFF_PEAK', rateMultiplier: 0.55, tickIntervalSec: 30 };
  }
  // Nuit / très creuse (22h30–06h00, fréquence T9 : 8 min)
  return { period: 'NIGHT', rateMultiplier: 0.34, tickIntervalSec: 40 };
}

export interface ArrivingPassengersInput {
  paxPer30Sec: number;
  hourDecimal: number;
  aiFactor: number;
  disruptionFactor: number;
  demandMultiplier: number;
  jitter?: number; // ~0.85..1.15
}

export function computeArrivingPassengersPerTick(input: ArrivingPassengersInput): number {
  const profile = getPassengerDemandProfile(input.hourDecimal);
  const clampedDemand = Math.max(0.25, Math.min(3.0, input.demandMultiplier));
  const jitter = input.jitter ?? 1.0;
  const basePerTick = Math.max(0, input.paxPer30Sec) * (profile.tickIntervalSec / 30);
  const raw = basePerTick * profile.rateMultiplier * input.aiFactor * input.disruptionFactor * clampedDemand * jitter;
  return Math.max(0, Math.round(raw));
}

export function computeSeedPlatformPassengers(
  paxPer30Sec: number,
  gapPhysicalSec: number,
  clockMultiplier: number,
  hourDecimal: number,
  jitter = 1.0,
  cap = 320
): number {
  const profile = getPassengerDemandProfile(hourDecimal);
  const intervals30s = Math.max(0.15, (Math.max(0, gapPhysicalSec) * clockMultiplier) / 30);
  return Math.min(cap, Math.round(Math.max(0, paxPer30Sec) * intervals30s * profile.rateMultiplier * jitter));
}
