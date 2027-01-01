import { shouldBlockStationExitR17 } from './collisionProcedure';

/**
 * Machine à états pure et calculs de temporisation pour la signalisation tramway (R17 / SAC / R25).
 * Conforme aux spécifications exactes :
 *  - Détection aléatoire entre 70 m et 100 m inclus à chaque début de partie (sauf STATION_EXIT).
 *  - Tous les signaux à l'allumage : losange (◇) clignotant -> ◇ + ! clignotants (toujours 3 s / 3 battements) -> VERTICAL.
 *  - Tous les signaux à la fermeture auto : ! clignotant 4× (4 s) -> disque (4 s) -> HORIZONTAL.
 *  - Seuls les signaux d'entrée de station (STATION_ENTRY) peuvent rarement avoir un minimum de 3 s de losange.
 *  - Intersections avec voitures : MIN_CAR_GREEN = 7 s, jaune = 3 s, rouge intégral = 2 s, +10 s si avance > 2 min.
 *  - Traversées piétonnes R25 : 85 % (losange -> 2,5 s -> ! pendant 3 s -> ouverture, STOP clignotant dès détection),
 *    15 % (attente 10 à 12 s avant STOP piéton et ouverture).
 *  - Dégagement arrière : retour direct à HORIZONTAL sans ! ni disque.
 */

export const MIN_CAR_GREEN_SEC = 7;
export const CAR_AMBER_SEC = 3;
export const CAR_ALL_RED_SEC = 2;
export const EARLY_REGULATION_PENALTY_SEC = 10;
export const EARLY_REGULATION_THRESHOLD_SEC = 120;
export const PRE_OPEN_EXCLAMATION_SEC = 3;

export const R25_PRE_EXCL_DELAY_SEC = 2.5;
export const R25_EXCL_DURATION_SEC = 3.0;
export const R25_SYNC_PROBABILITY = 0.15;
export const R25_SYNC_MIN_SEC = 10;
export const R25_SYNC_MAX_SEC = 12;

export const SIGNAL_OPEN_MIN_SEC = 8;
export const SIGNAL_OPEN_MAX_SEC = 10;
export const SIGNAL_CLOSE_EXCL_SEC = 2.5;
export const SIGNAL_CLOSE_DISC_SEC = 2.0;
export const SIGNAL_CLOSE_TOTAL_SEC = SIGNAL_CLOSE_EXCL_SEC + SIGNAL_CLOSE_DISC_SEC;

export const STATION_ENTRY_DETECT_RANGE_M = 285;
export const STATION_ENTRY_EXCL_RANGE_M = 140;
export const SPACING_SWITCH_DETECT_RANGE_M = 190;

export const STATION_ENTRY_MIN_WAIT_SEC = 3.0;
export const STATION_ENTRY_RARE_MIN_PROB = 0.12;
export const STATION_ENTRY_NORMAL_MIN_SEC = 4.2;
export const STATION_ENTRY_NORMAL_MAX_SEC = 6.8;

export const SPACING_SWITCH_MIN_WAIT_SEC = 3.8;
export const SPACING_SWITCH_MAX_WAIT_SEC = 5.6;

/**
 * Tire une distance de détection entière aléatoire entre 70 m et 100 m inclus.
 */
export function rollSignalDetectionRangeM(rng: () => number = Math.random): number {
  const clamped = Math.max(0, Math.min(0.999999, rng()));
  return 70 + Math.floor(clamped * 31); // 70..100 inclus
}

/**
 * Calcule la durée totale du losange (waitTime) pour une intersection avec voitures.
 * Formule exacte :
 *   waitTime = Math.max(0, 7 - carGreenTimer) + 3 + 2 (+ 10 si avance SAEIV > 120 s)
 */
export function computeIntersectionWaitTimeSec(
  carGreenTimerSec: number,
  tramAdvanceSec: number
): number {
  const safeGreen = Math.max(0, carGreenTimerSec);
  const baseWait =
    Math.max(0, MIN_CAR_GREEN_SEC - safeGreen) + CAR_AMBER_SEC + CAR_ALL_RED_SEC;
  const penalty =
    tramAdvanceSec > EARLY_REGULATION_THRESHOLD_SEC ? EARLY_REGULATION_PENALTY_SEC : 0;
  return baseWait + penalty;
}

/**
 * Durée d'attente avant ouverture pour un signal d'entrée de station (STATION_ENTRY).
 * Rarement (12 %), le minimum absolu de 3 s (3 clignotements de ◇ + !) est appliqué ;
 * sinon attente normale de 4,2 à 6,8 s (dont les 3 dernières secondes avec !).
 */
export function computeStationEntryWaitTimeSec(rng: () => number = Math.random): number {
  const r = Math.max(0, Math.min(0.999999, rng()));
  if (r < STATION_ENTRY_RARE_MIN_PROB) {
    return STATION_ENTRY_MIN_WAIT_SEC;
  }
  const t = (r - STATION_ENTRY_RARE_MIN_PROB) / (1 - STATION_ENTRY_RARE_MIN_PROB);
  return (
    STATION_ENTRY_NORMAL_MIN_SEC +
    t * (STATION_ENTRY_NORMAL_MAX_SEC - STATION_ENTRY_NORMAL_MIN_SEC)
  );
}

/**
 * Durée d'attente avant ouverture pour un signal d'espacement / aiguillage (toujours > 3 s).
 */
export function computeSpacingSwitchWaitTimeSec(rng: () => number = Math.random): number {
  const clamped = Math.max(0, Math.min(1, rng()));
  return (
    SPACING_SWITCH_MIN_WAIT_SEC +
    clamped * (SPACING_SWITCH_MAX_WAIT_SEC - SPACING_SWITCH_MIN_WAIT_SEC)
  );
}

/**
 * Détermine la phase du feu voiture à partir du temps d'attente restant avant ouverture tram.
 */
export function getCarPhaseFromRemainingWait(
  remainingWaitSec: number
): 'ROAD_GREEN' | 'ROAD_AMBER' | 'ALL_RED_CLEARANCE' {
  if (remainingWaitSec <= CAR_ALL_RED_SEC) {
    return 'ALL_RED_CLEARANCE';
  }
  if (remainingWaitSec <= CAR_ALL_RED_SEC + CAR_AMBER_SEC) {
    return 'ROAD_AMBER';
  }
  return 'ROAD_GREEN';
}

/**
 * Vrai lorsque le point d'exclamation (!) doit s'allumer pendant l'attente pré-ouverture (<= 3 s).
 */
export function isPreOpenExclamationActive(remainingWaitSec: number): boolean {
  return remainingWaitSec > 0 && remainingWaitSec <= PRE_OPEN_EXCLAMATION_SEC;
}

/**
 * Pour les signaux d'entrée de station (STATION_ENTRY) détectés de loin (◇ dès 155 m),
 * le point d'exclamation (!) n'apparaît que lorsque la rame est suffisamment proche
 * (<= 95 m) et dans les dernières secondes avant l'ouverture.
 */
export function shouldShowPreOpenExclamation(
  remainingWaitSec: number,
  nearestApproachDistM: number,
  isStationEntry: boolean
): boolean {
  if (!isPreOpenExclamationActive(remainingWaitSec)) return false;
  if (!isStationEntry) return true;
  return nearestApproachDistM <= STATION_ENTRY_EXCL_RANGE_M;
}

/**
 * Tire le scénario d'attente pour une traversée piétonne isolée R25.
 * - 85 % : pas d'attente sync (0 s), losange -> 2,5 s -> ! pendant 3 s -> ouverture.
 * - 15 % : attente de 10 à 12 s avant d'allumer STOP piéton et d'ouvrir le feu tram.
 */
export function rollR25Sequence(rng: () => number = Math.random): {
  isDelayedSync: boolean;
  syncDelaySec: number;
  preExclDelaySec: number;
  exclDurationSec: number;
} {
  const isDelayedSync = rng() < R25_SYNC_PROBABILITY;
  if (isDelayedSync) {
    const syncDelaySec =
      R25_SYNC_MIN_SEC + Math.max(0, Math.min(1, rng())) * (R25_SYNC_MAX_SEC - R25_SYNC_MIN_SEC);
    return {
      isDelayedSync: true,
      syncDelaySec,
      preExclDelaySec: 0,
      exclDurationSec: R25_EXCL_DURATION_SEC,
    };
  }
  return {
    isDelayedSync: false,
    syncDelaySec: 0,
    preExclDelaySec: R25_PRE_EXCL_DELAY_SEC,
    exclDurationSec: R25_EXCL_DURATION_SEC,
  };
}

/**
 * Tire la durée totale d'ouverture automatique d'un signal entre 12 et 14 s inclus
 * (incluant 4 s de point d'exclamation 4× puis 4 s de disque avant fermeture).
 */
export function rollSignalOpenDurationSec(rng: () => number = Math.random): number {
  const clamped = Math.max(0, Math.min(1, rng()));
  return SIGNAL_OPEN_MIN_SEC + clamped * (SIGNAL_OPEN_MAX_SEC - SIGNAL_OPEN_MIN_SEC);
}

/**
 * Retourne l'état d'affichage attendu pendant la fenêtre d'ouverture automatique (aucun tram passé).
 * Pour une durée totale T dans [12, 14] s :
 *   - [0, T - 8)     : VERTICAL seul
 *   - [T - 8, T - 4) : VERTICAL + point d'exclamation (!) pendant 4 s (4 clignotements)
 *   - [T - 4, T)     : DISC pendant 4 s
 *   - >= T           : HORIZONTAL (fermé)
 */
export function getAutoCloseStage(
  elapsedSec: number,
  totalOpenDurationSec: number
): {
  stage: 'OPEN' | 'WARN_EXCL' | 'DISC' | 'CLOSED';
  r17: 'VERTICAL' | 'DISC' | 'HORIZONTAL';
  exclamationActive: boolean;
} {
  const discStart = Math.max(0, totalOpenDurationSec - SIGNAL_CLOSE_DISC_SEC);
  const exclStart = Math.max(0, discStart - SIGNAL_CLOSE_EXCL_SEC);

  if (elapsedSec >= totalOpenDurationSec) {
    return { stage: 'CLOSED', r17: 'HORIZONTAL', exclamationActive: false };
  }
  if (elapsedSec >= discStart) {
    return { stage: 'DISC', r17: 'DISC', exclamationActive: false };
  }
  if (elapsedSec >= exclStart) {
    return { stage: 'WARN_EXCL', r17: 'VERTICAL', exclamationActive: true };
  }
  return { stage: 'OPEN', r17: 'VERTICAL', exclamationActive: false };
}

/**
 * Durée d'attente fixe avant ouverture d'un signal de sortie de station (STATION_EXIT).
 * Pas de cycle feu voiture : 5 s de losange (◇) seul puis 3 s de ◇ + ! avant passage au VERTICAL.
 */
export const STATION_EXIT_WAIT_SEC = 8.0;

export function computeStationExitWaitTimeSec(): number {
  return STATION_EXIT_WAIT_SEC;
}

/**
 * Niveaux d'échelon de perturbation trafic :
 *  - NONE           : trafic nominal
 *  - DISRUPTED      : « Trafic perturbé » (seuil WARNING / ambre)
 *  - VERY_DISRUPTED : « Trafic très perturbé » (seuil CRITICAL / rouge)
 */
export type DisruptionLevel = 'NONE' | 'DISRUPTED' | 'VERY_DISRUPTED';

export interface DisruptionEvaluationInput {
  hwSec: number;
  maxGapSec: number;
  delayedCount: number;
  maxTramDelaySec: number;
  totalTramDelaySec: number;
  pccMode: string;
  hasHoldIncident: boolean;
  hasAccidentOrCollision: boolean;
}

export const DISRUPTION_DELAY_THRESHOLD_SEC = 300; // 5 min (conservation compatibilité)
export const VERY_DISRUPTED_DELAY_THRESHOLD_SEC = 600; // 10 min (conservation compatibilité)
export const DISRUPTED_GAP_DIFF_SEC = 240; // +4 min au-dessus de la fréquence théorique (ex. 4 -> 8 min, 8 -> 12 min)
export const VERY_DISRUPTED_GAP_DIFF_SEC = 300; // +5 min au-dessus de la fréquence théorique
export const DISRUPTED_TOTAL_DELAY_THRESHOLD_SEC = 600; // > 10 min cumulées sur l'ensemble des rames
export const VERY_DISRUPTED_TOTAL_DELAY_THRESHOLD_SEC = 1200; // > 20 min cumulées sur l'ensemble des rames

export function evaluateDisruptionLevel(input: DisruptionEvaluationInput): {
  level: DisruptionLevel;
  label: string;
  severity: 'WARNING' | 'CRITICAL';
} {
  const hw = Math.max(60, input.hwSec);
  const gapDiffSec = input.maxGapSec - hw;
  const totalDelaySec = Math.max(0, input.totalTramDelaySec);

  const isVeryDisrupted =
    input.pccMode === 'TRAFFIC_INTERRUPTED' ||
    input.hasAccidentOrCollision ||
    totalDelaySec > VERY_DISRUPTED_TOTAL_DELAY_THRESHOLD_SEC ||
    gapDiffSec > VERY_DISRUPTED_GAP_DIFF_SEC;

  if (isVeryDisrupted) {
    return {
      level: 'VERY_DISRUPTED',
      label: 'Trafic très perturbé',
      severity: 'CRITICAL',
    };
  }

  const isDisrupted =
    input.pccMode === 'PROVISIONAL_TERMINUS' ||
    input.hasHoldIncident ||
    totalDelaySec > DISRUPTED_TOTAL_DELAY_THRESHOLD_SEC ||
    gapDiffSec > DISRUPTED_GAP_DIFF_SEC;

  if (isDisrupted) {
    return {
      level: 'DISRUPTED',
      label: 'Trafic perturbé',
      severity: 'WARNING',
    };
  }

  return {
    level: 'NONE',
    label: 'Trafic nominal',
    severity: 'WARNING',
  };
}

/**
 * Décide si le passage arrière d'un tramway doit refermer directement un signal ouvert
 * à HORIZONTAL / ROAD_GREEN.
 * Empêche un tramway en sens inverse (ou précédent) de refermer le signal au nez d'un
 * autre tramway déjà en approche active ou proche dans la boucle de détection.
 */
export function shouldResetSignalOnRearClear(params: {
  rearCleared: boolean;
  anyTramInBox: boolean;
  track1Demand: boolean;
  track2Demand: boolean;
  anyCloseMovingApproach: boolean;
  timedOutAwaitingRedetect: boolean;
}): boolean {
  if (!params.rearCleared || params.anyTramInBox) {
    return false;
  }
  if (params.anyCloseMovingApproach) {
    return false;
  }
  if (!params.timedOutAwaitingRedetect && (params.track1Demand || params.track2Demand)) {
    return false;
  }
  return true;
}

/**
 * Retourne la coordonnée longitudinale de la face la plus proche de la caméra
 * pour un véhicule parallèle et indique s'il s'agit de sa face avant (phares)
 * ou de sa face arrière (feux rouges).
 */
export function resolveParallelVehicleFace(
  s: number,
  dir: 1 | -1,
  len: number,
  camS: number
): { sFront: number; sRear: number; faceS: number; seeingFront: boolean } {
  const half = len * 0.5;
  const sFront = s + dir * half;
  const sRear = s - dir * half;
  const seeingFront = Math.abs(sFront - camS) < Math.abs(sRear - camS);
  return {
    sFront,
    sRear,
    faceS: seeingFront ? sFront : sRear,
    seeingFront,
  };
}

/**
 * Projette un vecteur de direction monde (worldDx, worldDs) sur l'axe horizontal
 * écran de la caméra (cosYaw, sinYaw) afin que les véhicules transversaux regardent
 * toujours dans leur sens réel de marche, même en Cabine B (yaw = π) ou à pied.
 */
export function resolveScreenVehicleDir(
  worldDx: number,
  worldDs: number,
  cosYaw: number,
  sinYaw: number
): { screenDx: number; faceSign: 1 | -1; foreshorten: number } {
  const screenDx = worldDx * cosYaw - worldDs * sinYaw;
  return {
    screenDx,
    faceSign: screenDx >= 0 ? 1 : -1,
    foreshorten: Math.max(0.45, Math.abs(screenDx)),
  };
}

// --- Signalisation avancée R17 / R18 / SAC (IISR 6e partie, STRMTG, Île-de-France T9) ---

export type R17FaultKind = 'FLASHING_DISC' | 'DARK';
export type R17EffectiveAspect = 'HORIZONTAL' | 'DISC' | 'VERTICAL' | R17FaultKind;
export type SwitchBarDirection = 'STOP' | 'STRAIGHT' | 'LEFT' | 'RIGHT';

export const R17_DEGRADED_MAX_KMH = 10;
export const R17_DEGRADED_TOLERANCE_KMH = 12;
export const STRMTG_REF_SPEED_MS = 10.0;
export const R17_FLASHING_DISC_PERIOD_MS = 840; // ~1,2 Hz (cycle 50 % allumé / 50 % éteint)

/**
 * Tire le mode de dérangement réaliste d'un signal R17 en panne :
 *  - ~65 % : Disque clignotant (dérangement carrefour — franchissement ≤ 10 km/h + feux de détresse sans arrêt obligatoire).
 *  - ~35 % : Signal éteint (panne d'alimentation — arrêt strict obligatoire type Stop, feux de détresse, ≤ 10 km/h).
 */
export function rollR17FaultMode(rng: () => number = Math.random): R17FaultKind {
  return rng() < 0.65 ? 'FLASHING_DISC' : 'DARK';
}

/**
 * Retourne l'aspect réellement affiché sur la tête R17 compte tenu d'une éventuelle panne active.
 */
export function resolveR17DisplayAspect(
  baseAspect: 'HORIZONTAL' | 'DISC' | 'VERTICAL',
  faultTimerSec: number | undefined,
  faultMode?: R17FaultKind | null
): R17EffectiveAspect {
  if ((faultTimerSec ?? 0) > 0) {
    return faultMode === 'DARK' ? 'DARK' : 'FLASHING_DISC';
  }
  return baseAspect;
}

/**
 * Calcule le temps de dégagement réglementaire (Td) d'un carrefour tramway
 * selon la vitesse de référence STRMTG de 10 m/s.
 */
export function computeR17ClearanceSec(crossingWidthM: number, tramLengthM = 45): number {
  const safeWidth = Math.max(0, crossingWidthM);
  const safeLen = Math.max(0, tramLengthM);
  return (safeWidth + safeLen) / STRMTG_REF_SPEED_MS;
}

/**
 * Vérifie le respect de la réglementation Île-de-France / IISR 6e partie lors du franchissement
 * d'un signal R17 en mode dégradé (disque clignotant ou signal éteint).
 */
export function evaluateR17FaultPassageRule(params: {
  displayAspect: R17EffectiveAspect;
  speedKmh: number;
  hazardsOn: boolean;
  madeFullStop: boolean;
}): {
  isFaultMode: boolean;
  compliant: boolean;
  reason: string | null;
  requiresFullStop: boolean;
  maxSpeedKmh: number;
} {
  const { displayAspect, speedKmh, hazardsOn, madeFullStop } = params;
  if (displayAspect !== 'FLASHING_DISC' && displayAspect !== 'DARK') {
    return {
      isFaultMode: false,
      compliant: true,
      reason: null,
      requiresFullStop: false,
      maxSpeedKmh: Infinity,
    };
  }
  const requiresFullStop = displayAspect === 'DARK';
  const issues: string[] = [];
  if (requiresFullStop && !madeFullStop) {
    issues.push('arrêt strict non marqué');
  }
  if (!hazardsOn) {
    issues.push('feux de détresse éteints');
  }
  if (speedKmh > R17_DEGRADED_TOLERANCE_KMH) {
    issues.push(`${Math.round(speedKmh)} km/h (max ${R17_DEGRADED_MAX_KMH} km/h)`);
  }
  return {
    isFaultMode: true,
    compliant: issues.length === 0,
    reason: issues.length > 0 ? issues.join(' · ') : null,
    requiresFullStop,
    maxSpeedKmh: R17_DEGRADED_MAX_KMH,
  };
}

/**
 * Calcule les extrémités locales (x0, y0) -> (x1, y1) d'une barre lumineuse de signal d'aiguillage
 * (R18 / manœuvre tiroir / dépôt) en tenant compte de l'orientation du mât :
 *  - faceDir = -1 (vu en Cabine A, regard vers +s) : +x monde = DROITE écran.
 *  - faceDir = +1 (vu en Cabine B, regard vers -s) : +x monde = GAUCHE écran.
 * Ainsi :
 *  - LEFT  (\) penche toujours en haut à GAUCHE à l'écran,
 *  - RIGHT (/) penche toujours en haut à DROITE à l'écran.
 */
export function computeSwitchSignalBarEndpoints(
  faceDir: 1 | -1,
  direction: SwitchBarDirection,
  barHalf = 0.21
): { x0: number; y0: number; x1: number; y1: number } {
  if (direction === 'STOP') {
    return { x0: -barHalf, y0: 0, x1: barHalf, y1: 0 };
  }
  if (direction === 'STRAIGHT') {
    return { x0: 0, y0: -barHalf, x1: 0, y1: barHalf };
  }
  const d = barHalf * 0.85;
  const screenRightWorldSign = faceDir === -1 ? 1 : -1;
  if (direction === 'RIGHT') {
    // Barre oblique / : bas-gauche -> haut-droite à l'écran
    return {
      x0: -screenRightWorldSign * d,
      y0: -d,
      x1: screenRightWorldSign * d,
      y1: d,
    };
  }
  // LEFT : barre oblique \ : bas-droite -> haut-gauche à l'écran
  return {
    x0: screenRightWorldSign * d,
    y0: -d,
    x1: -screenRightWorldSign * d,
    y1: d,
  };
}

/**
 * Formate un identifiant de plaque d'identification réaliste pour un mât R17 (style réseau T9 ÎDF).
 */
export function formatR17SignalPlaqueId(ix: {
  id: string;
  kind: string;
  isRoundabout?: boolean;
  isT3aCrossing?: boolean;
  isLevelCrossing?: boolean;
}, reverseTrack = false): string {
  const prefix = ix.isT3aCrossing
    ? 'J'
    : ix.isLevelCrossing
      ? 'PN'
      : ix.isRoundabout
        ? 'G'
        : ix.kind === 'PEDESTRIAN_R25'
          ? 'R25'
          : ix.kind === 'STATION_EXIT'
            ? 'S'
            : ix.kind === 'STATION_ENTRY'
              ? 'E'
              : ix.kind === 'SPACING_SWITCH'
                ? 'A'
                : 'C';
  // Extrait un hash numérique déterministe court (01..99) depuis l'identifiant
  let hash = 0;
  for (let i = 0; i < ix.id.length; i++) {
    hash = (hash * 31 + ix.id.charCodeAt(i)) % 97;
  }
  const num = String((hash % 98) + 1).padStart(2, '0');
  const trackTag = reverseTrack ? '2' : '1';
  return `${prefix}-${num}${ix.isLevelCrossing ? '' : `.${trackTag}`}`;
}

/**
 * Détermine de façon strictement symétrique (Voie 1 / Cab A et Voie 2 / Cab B)
 * si un signal de sortie de station peut être armé lors de la fermeture des portes,
 * sans jamais dépendre d'un drapeau partagé entre les deux sens.
 */
export function canArmStationExitSignal(params: {
  diamondActive: boolean;
  aspect: 'HORIZONTAL' | 'DISC' | 'VERTICAL';
}): boolean {
  return !params.diamondActive && params.aspect !== 'VERTICAL' && params.aspect !== 'DISC';
}

export interface StationExitDirectionInput {
  playerAtExit: boolean;
  playerPassedExit: boolean;
  playerInActiveDirection: boolean;
  playerDistAhead: number;
  playerSpeedKmh: number;
  playerPowered: boolean;
  playerUnattendedParked: boolean;
  playerNoPax: boolean;
  playerNoPaxApproaching: boolean;
  playerDoorsOpenOrUnlocked: boolean;
  playerDoorClosingUnblocked: boolean;
  playerDoorsClosedLockedUnblocked: boolean;
  playerMovedSinceTimeout: boolean;
  aiAtExitExists: boolean;
  aiNoPaxApproaching: boolean;
  aiDwelling: boolean;
  aiReadyToDepart: boolean;
  aiTakesPrecedence: boolean;
  playerStoppedAtPlatformSec: number;
  exitSigArmedHere: boolean;
  exitSigTimedOutHere: boolean;
  exitSigElapsedSec: number;
  signalClosedAndIdle: boolean;
  inBox: boolean;
  ixInterrupted: boolean;
  dt: number;
}

export interface StationExitDirectionResult {
  clearArmed: boolean;
  clearTimedOut: boolean;
  setArmed: boolean;
  setTimedOut: boolean;
  nextExitSigElapsedSec: number;
  nextPlayerStoppedAtPlatformSec: number;
  playerArmedForExit: boolean;
  playerReadyToDepart: boolean;
  blockingDwelling: boolean;
  hasDemand: boolean;
  holdOpenWhileClosing: boolean;
  shouldResetIdle: boolean;
}

/**
 * Évalue la mécanique complète d'un signal de sortie de station de façon
 * STRICTEMENT IDENTIQUE pour les deux sens de circulation :
 *  - Sens +s (Cabine A) sur un signal STATION_EXIT
 *  - Sens -s (Cabine B) sur un signal STATION_ENTRY
 */
export function evaluateStationExitDirection(
  input: StationExitDirectionInput
): StationExitDirectionResult {
  let clearArmed = false;
  let clearTimedOut = false;
  let setArmed = false;
  let setTimedOut = false;
  let nextExitSigElapsedSec = input.exitSigElapsedSec;
  let nextPlayerStoppedAtPlatformSec = input.playerStoppedAtPlatformSec;

  if (!input.playerAtExit) {
    if (input.exitSigArmedHere && (!input.playerInActiveDirection || input.playerPassedExit)) {
      clearArmed = true;
      nextExitSigElapsedSec = 0;
    }
    if (input.exitSigTimedOutHere && (!input.playerInActiveDirection || input.playerPassedExit)) {
      clearTimedOut = true;
    }
  }

  let armedNow = input.exitSigArmedHere && !clearArmed;
  let timedOutNow = input.exitSigTimedOutHere && !clearTimedOut;

  // Réactivation automatique après expiration : portes fermées & verrouillées, sans blocage, légère avancée
  if (
    input.playerAtExit &&
    timedOutNow &&
    input.playerDoorsClosedLockedUnblocked &&
    input.playerMovedSinceTimeout
  ) {
    clearTimedOut = true;
    timedOutNow = false;
    setArmed = true;
    armedNow = true;
    nextExitSigElapsedSec = 0;
  }

  // Timeout identique de 22 s si le feu reste fermé sans demande/losange actif
  if (input.playerAtExit && armedNow) {
    if (!input.inBox && input.playerSpeedKmh < 1.5 && input.signalClosedAndIdle) {
      nextExitSigElapsedSec += input.dt;
      if (nextExitSigElapsedSec >= 22) {
        clearArmed = true;
        armedNow = false;
        nextExitSigElapsedSec = 0;
        setTimedOut = true;
        timedOutNow = true;
      }
    } else {
      nextExitSigElapsedSec = 0;
    }
  }

  if (input.playerAtExit) {
    if (input.playerSpeedKmh <= 0.25) {
      nextPlayerStoppedAtPlatformSec += input.dt;
    } else if (input.playerSpeedKmh > 0.6) {
      nextPlayerStoppedAtPlatformSec = 0;
    }
  } else if (!armedNow && Math.abs(input.playerDistAhead) > 18) {
    nextPlayerStoppedAtPlatformSec = 0;
  }

  const playerArmedForExit =
    (armedNow || (input.playerNoPax && !input.playerUnattendedParked)) &&
    input.playerPowered;
  const playerReadyToDepart =
    (input.playerAtExit && playerArmedForExit) || input.playerNoPaxApproaching;

  const blockingDwelling = shouldBlockStationExitR17({
    playerAtExit: input.playerAtExit,
    playerReadyToDepart,
    playerDoorsOpenOrUnlocked: input.playerDoorsOpenOrUnlocked,
    playerExitSigArmed: armedNow,
    playerNoPax: input.playerNoPax,
    playerStoppedAtPlatformSec: nextPlayerStoppedAtPlatformSec,
    aheadAtExitExists: input.aiAtExitExists,
    aheadTakesPrecedence: input.aiTakesPrecedence,
    aheadDwelling: input.aiDwelling,
  });

  const holdOpenWhileClosing =
    armedNow && input.playerInActiveDirection && input.playerDoorClosingUnblocked;

  const shouldResetIdle =
    !blockingDwelling &&
    !(playerReadyToDepart || input.aiReadyToDepart) &&
    !input.playerAtExit &&
    !input.aiAtExitExists &&
    !input.playerNoPaxApproaching &&
    !input.aiNoPaxApproaching;

  const hasDemand =
    !input.ixInterrupted &&
    !blockingDwelling &&
    (playerReadyToDepart || input.aiReadyToDepart || input.inBox);

  return {
    clearArmed,
    clearTimedOut,
    setArmed,
    setTimedOut,
    nextExitSigElapsedSec,
    nextPlayerStoppedAtPlatformSec,
    playerArmedForExit,
    playerReadyToDepart,
    blockingDwelling,
    hasDemand,
    holdOpenWhileClosing,
    shouldResetIdle,
  };
}
