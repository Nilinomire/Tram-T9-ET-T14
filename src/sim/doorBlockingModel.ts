/**
 * Modèle pur de calcul de probabilité et de sélection multi-portes
 * pour le blocage des portes lors de leur fermeture en station.
 */

export const MAX_DOOR_BLOCK_PROB = 0.8; // Plafonné à 80 % max
export const CLOSING_WARNING_WINDOW_SEC = 18; // Fenêtre d'efficacité de l'annonce préventive
export const CLOSING_WARNING_FACTOR = 0.82; // Réduction légère (-18 %) après annonce préventive

export interface DoorBlockProbabilityInput {
  passengerCount: number;
  maxPassengers: number;
  platformPassengers: number;
  doorOpenDurationSec: number;
  closingWarningAnnounced: boolean;
  reopenCountAtStop: number;
  crowdLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
}

export interface DoorBlockProbabilityBreakdown {
  probability: number; // 0..0.80
  loadRatio: number;
  loadRisk: number;
  platformRisk: number;
  openTimeAdj: number;
  warningFactor: number;
  reopenFactor: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Calcule le risque de blocage des portes à la fermeture en combinant :
 * - Charge voyageurs à bord (%) : croissance exponentielle au-delà de 75–80 %
 * - Voyageurs restant à quai : risque croissant avec la foule en attente
 * - Temps d'ouverture des portes : forte pénalité si < 8 s avec du monde à quai, réduction à >= 15 s
 * - Annonce sonore préventive ("Attention à la fermeture des portes") : légère réduction
 * - Atténuation après réouverture : divisé par 2 à chaque réouverture sur le même arrêt
 * Plafonné strictement à 80 % max.
 */
export function computeDoorBlockProbabilityBreakdown(
  input: DoorBlockProbabilityInput
): DoorBlockProbabilityBreakdown {
  const maxPax = Math.max(1, input.maxPassengers);
  const onboard = Math.max(0, input.passengerCount);
  const paxOnPlat = Math.max(0, input.platformPassengers);
  const openSec = Math.max(0, input.doorOpenDurationSec);
  const reopenCount = Math.max(0, Math.floor(input.reopenCountAtStop));

  const loadRatio = clamp(onboard / maxPax, 0, 1.2);

  // Charge à bord : faible sous 75 %, croissance exponentielle au-delà de 75–80 %
  let loadRisk: number;
  if (loadRatio <= 0.75) {
    loadRisk = (loadRatio / 0.75) * 0.05;
  } else {
    const excess = clamp((loadRatio - 0.75) / 0.25, 0, 1.4);
    const expNorm = (Math.exp(3.4 * excess) - 1) / (Math.exp(3.4) - 1);
    loadRisk = 0.05 + 0.43 * expNorm;
  }

  // Nombre de voyageurs restant sur le quai
  const platformRisk = paxOnPlat > 0 ? 0.34 * (1 - Math.exp(-paxOnPlat / 18)) : 0;

  // Temps d'ouverture des portes
  let openTimeAdj = 0;
  if (openSec < 8 && paxOnPlat > 0) {
    const earlyRatio = clamp((8 - openSec) / 8, 0, 1);
    const crowdScale = clamp(0.45 + paxOnPlat / 18, 0, 1);
    openTimeAdj = (0.14 + 0.28 * earlyRatio) * crowdScale;
  } else if (openSec >= 15) {
    openTimeAdj = -0.1;
  } else if (openSec > 8) {
    openTimeAdj = -((openSec - 8) / 7) * 0.08;
  }

  const crowdBonus =
    input.crowdLevel === 'HIGH' ? 0.04 : input.crowdLevel === 'MEDIUM' ? 0.015 : 0;

  const baseProb = Math.max(0, 0.015 + loadRisk + platformRisk + openTimeAdj + crowdBonus);
  const warningFactor = input.closingWarningAnnounced ? CLOSING_WARNING_FACTOR : 1.0;
  const reopenFactor = Math.pow(0.5, reopenCount);

  const probability = clamp(baseProb * warningFactor * reopenFactor, 0, MAX_DOOR_BLOCK_PROB);

  return {
    probability,
    loadRatio,
    loadRisk,
    platformRisk,
    openTimeAdj,
    warningFactor,
    reopenFactor,
  };
}

export function computeDoorBlockProbability(input: DoorBlockProbabilityInput): number {
  return computeDoorBlockProbabilityBreakdown(input).probability;
}

/**
 * Probabilité qu'une fermeture forcée échoue à dégager l'obstacle et coince la porte en position.
 */
export function computeForcedCloseJamProbability(input: DoorBlockProbabilityInput): number {
  const baseBlock = computeDoorBlockProbability(input);
  // Une fermeture forcée réussit plus souvent qu'une fermeture normale, mais peut rester bloquée si la rame/quai est chargé
  return clamp(0.18 + baseBlock * 0.55, 0.12, 0.65);
}

/**
 * Détecte si le texte d'une annonce correspond à l'annonce préventive de fermeture des portes.
 */
export function isClosingWarningAnnouncement(text: string): boolean {
  const normalized = text.toLowerCase();
  return (
    normalized.includes('fermeture') &&
    (normalized.includes('porte') || normalized.includes('seuil'))
  );
}

/**
 * Sélectionne une ou plusieurs portes à bloquer parmi les portes non isolées et actives.
 * Plus la probabilité de blocage est élevée, plus plusieurs portes peuvent bloquer simultanément.
 */
export function selectBlockedDoorIndices(
  doorCount: number,
  isolatedFlags: boolean[],
  candidateStates: string[],
  blockProb: number,
  rng: () => number = Math.random
): number[] {
  const eligible: number[] = [];
  for (let d = 0; d < doorCount; d++) {
    if (!isolatedFlags[d] && candidateStates[d] !== 'CLOSED') {
      eligible.push(d);
    }
  }
  if (eligible.length === 0) {
    for (let d = 0; d < doorCount; d++) {
      if (!isolatedFlags[d]) eligible.push(d);
    }
  }
  if (eligible.length === 0) return [];

  // Privilégie légèrement les portes centrales (indices 1..n-2) lors du mélange
  const weightedPool = [...eligible];
  const pickOne = (): number => {
    const idx = Math.min(weightedPool.length - 1, Math.floor(rng() * weightedPool.length));
    return weightedPool.splice(idx, 1)[0];
  };

  let targetCount = 1;
  if (eligible.length >= 2 && blockProb >= 0.3) {
    const chance2 = clamp((blockProb - 0.22) * 0.95, 0, 0.65);
    if (rng() < chance2) targetCount = 2;
  }
  if (eligible.length >= 3 && targetCount === 2 && blockProb >= 0.55) {
    const chance3 = clamp((blockProb - 0.45) * 0.85, 0, 0.45);
    if (rng() < chance3) targetCount = 3;
  }

  const picked: number[] = [];
  for (let i = 0; i < targetCount && weightedPool.length > 0; i++) {
    picked.push(pickOne());
  }
  picked.sort((a, b) => a - b);
  return picked;
}
