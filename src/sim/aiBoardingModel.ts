/**
 * Rôle : Modèle pur de temps d'arrêt, d'embarquement continu jusqu'à capacité maximale
 *        et de probabilité réaliste de blocage de porte pour les rames IA.
 * Lit : Réutilise directement computeDoorBlockProbability de ./doorBlockingModel.
 * Modifie : Aucun état (fonctions pures).
 * Ne doit pas : Importer audioEngine, React, le DOM ou muter des entités moteur.
 */
import {
  MAX_DOOR_BLOCK_PROB,
  computeDoorBlockProbability,
} from './doorBlockingModel';

export interface AiDwellInput {
  alighting: number;
  boarding: number;
  remainingPlatformPassengers: number;
  isCatchup?: boolean;
  isDisrupted?: boolean;
}

/**
 * Calcule une durée d'ouverture réaliste permettant aux voyageurs de descendre
 * et de monter jusqu'à ce que le quai soit vide ou la rame pleine.
 */
export function computeAiFullBoardDwellSec(input: AiDwellInput): number {
  const moved = Math.max(0, input.alighting) + Math.max(0, input.boarding);
  const flowPaxPerSec = input.isCatchup ? 5.0 : 3.6;
  const basePadSec = input.isCatchup ? 8.5 : 11.5;
  const minSec = input.isCatchup ? 9.0 : 12.5;
  const maxSec = input.isCatchup ? 42.0 : 55.0;
  const disruptedPad = input.isDisrupted ? 2.0 : 0;

  let dwell = basePadSec + moved / flowPaxPerSec + disruptedPad;
  // Si des voyageurs restent encore à quai à cause d'une forte affluence, laisser une petite marge
  if (input.remainingPlatformPassengers > 0) {
    dwell += Math.min(6.0, input.remainingPlatformPassengers * 0.08);
  }
  return Math.max(minSec, Math.min(maxSec, dwell));
}

export interface AiBoardingStepInput {
  currentPassengers: number;
  maxPassengers: number;
  availablePlatformPassengers: number;
  dt: number;
  ratePerSec?: number;
}

export interface AiBoardingStepResult {
  boarded: number;
  nextPassengerCount: number;
  nextPlatformPassengers: number;
  isFull: boolean;
}

/**
 * Embarque progressivement les voyageurs du quai pendant que les portes sont ouvertes,
 * jusqu'à ce que la rame soit pleine (maxPassengers) ou que le quai soit vide.
 */
export function computeAiContinuousBoardStep(
  input: AiBoardingStepInput
): AiBoardingStepResult {
  const maxPax = Math.max(1, input.maxPassengers);
  const cur = Math.max(0, input.currentPassengers);
  const avail = Math.max(0, input.availablePlatformPassengers);
  const freeCap = Math.max(0, maxPax - cur);

  if (freeCap <= 0 || avail <= 0 || input.dt <= 0) {
    return {
      boarded: 0,
      nextPassengerCount: Math.min(maxPax, cur),
      nextPlatformPassengers: avail,
      isFull: cur >= maxPax,
    };
  }

  const rate = Math.max(1, input.ratePerSec ?? 11.5);
  const wanted = Math.max(1, Math.round(rate * input.dt));
  const boarded = Math.min(freeCap, avail, wanted);
  const nextPassengerCount = cur + boarded;
  const nextPlatformPassengers = avail - boarded;

  return {
    boarded,
    nextPassengerCount,
    nextPlatformPassengers,
    isFull: nextPassengerCount >= maxPax,
  };
}

export interface AiDoorCloseBlockInput {
  passengerCount: number;
  maxPassengers: number;
  platformPassengers: number;
  doorOpenDurationSec: number;
  reopenCountAtStop: number;
  crowdLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  autoIncidentsEnabled: boolean;
  incidentFrequency?: 'OFF' | 'LOW' | 'NORMAL' | 'HIGH';
  closingWarningAnnounced?: boolean;
}

export interface AiDoorCloseBlockResult {
  probability: number;
  shouldBlock: boolean;
  blockedDoorsCount: number;
  reopenDelaySec: number;
}

/**
 * Évalue la probabilité réelle de blocage de porte à la fermeture d'une rame IA
 * en réutilisant exactement la formule de doorBlockingModel (charge, quai restant,
 * temps d'ouverture, annonce préventive et atténuation ÷2 par réouverture).
 */
export function evaluateAiDoorCloseBlock(
  input: AiDoorCloseBlockInput,
  rng: () => number = Math.random
): AiDoorCloseBlockResult {
  const freq = input.incidentFrequency ?? 'NORMAL';
  if (!input.autoIncidentsEnabled || freq === 'OFF') {
    return { probability: 0, shouldBlock: false, blockedDoorsCount: 0, reopenDelaySec: 0 };
  }

  const baseProb = computeDoorBlockProbability({
    passengerCount: input.passengerCount,
    maxPassengers: input.maxPassengers,
    platformPassengers: input.platformPassengers,
    doorOpenDurationSec: input.doorOpenDurationSec,
    closingWarningAnnounced: input.closingWarningAnnounced ?? true,
    reopenCountAtStop: input.reopenCountAtStop,
    crowdLevel: input.crowdLevel,
  });

  const freqScale = freq === 'HIGH' ? 1.35 : freq === 'LOW' ? 0.55 : 1.0;
  const probability = Math.min(MAX_DOOR_BLOCK_PROB, Math.max(0, baseProb * freqScale));
  const shouldBlock = rng() < probability;
  if (!shouldBlock) {
    return { probability, shouldBlock: false, blockedDoorsCount: 0, reopenDelaySec: 0 };
  }

  const blockedDoorsCount = probability >= 0.48 ? 2 : 1;
  const reopenDelaySec = (blockedDoorsCount > 1 ? 7.5 : 5.0) + rng() * 3.5;
  return {
    probability,
    shouldBlock: true,
    blockedDoorsCount,
    reopenDelaySec,
  };
}
