import type {
  ActiveWeather,
  ManualSwitchFault,
  PmrRampState,
  PowerSectionZone,
  VoltageMode,
} from './types';

export interface PowerSectionCheckResult {
  tripped: boolean;
  arcTriggered: boolean;
  reason: string | null;
  newVoltageMode: VoltageMode;
  newTargetVoltageMode: VoltageMode;
}

/**
 * Évalue le franchissement d'une zone de sectionnement électrique (SPT)
 * ou d'un changement de tension 25 kV ↔ 750 V à Esbly.
 */
export function evaluatePowerSectionEntry(params: {
  zone: PowerSectionZone;
  throttleCommand: number;
  currentVoltageMode: VoltageMode;
  speedKmh: number;
}): PowerSectionCheckResult {
  const { zone, throttleCommand, currentVoltageMode, speedKmh } = params;
  const isDrawingPower = throttleCommand > 0.06;

  if (zone.kind === 'CHANGEOVER_25KV_750V') {
    if (currentVoltageMode !== zone.toVoltage) {
      return {
        tripped: true,
        arcTriggered: true,
        reason: `Disjonction : entrée en zone ${zone.toVoltage} sans bascule préalable du sélecteur de tension (position ${currentVoltageMode}).`,
        newVoltageMode: currentVoltageMode,
        newTargetVoltageMode: zone.toVoltage,
      };
    }
    if (isDrawingPower && Math.abs(speedKmh) > 2) {
      return {
        tripped: true,
        arcTriggered: true,
        reason: `Disjonction : franchissement du changement de tension (${zone.toVoltage}) sous traction ! Mettez le manipulateur sur 0 (erre).`,
        newVoltageMode: zone.toVoltage,
        newTargetVoltageMode: zone.toVoltage,
      };
    }
    return {
      tripped: false,
      arcTriggered: false,
      reason: null,
      newVoltageMode: zone.toVoltage,
      newTargetVoltageMode: zone.toVoltage,
    };
  }

  // Zone de sectionnement électrique bleue (SPT / Coupure LAC)
  if (isDrawingPower && Math.abs(speedKmh) > 3) {
    return {
      tripped: true,
      arcTriggered: true,
      reason: `Arc électrique & disjonction : sectionnement SPT (${zone.label}) franchi en tirant de la puissance !`,
      newVoltageMode: currentVoltageMode,
      newTargetVoltageMode: zone.toVoltage,
    };
  }

  return {
    tripped: false,
    arcTriggered: false,
    reason: null,
    newVoltageMode: currentVoltageMode,
    newTargetVoltageMode: zone.toVoltage,
  };
}

/**
 * Calcule l'évolution progressive de la buée pare-brise (0..1)
 * selon la météo, l'heure (froid matinal/nocturne) et le bouton Désembuage.
 */
export function stepWindshieldFogLevel(params: {
  currentFog: number;
  dt: number;
  weather: ActiveWeather;
  hourDecimal: number;
  defoggerOn: boolean;
}): number {
  const { currentFog, dt, weather, hourDecimal, defoggerOn } = params;
  const h = ((hourDecimal % 24) + 24) % 24;
  const isColdHour = h < 7.5 || h >= 20.5;

  if (defoggerOn) {
    return Math.max(0, Math.min(1, currentFog - dt * 0.22));
  }

  let rate = -0.025;
  if (weather === 'ICE') rate = 0.048;
  else if (weather === 'STORM') rate = 0.036;
  else if (weather === 'LIGHT_RAIN') rate = 0.022;
  else if (weather === 'FOG') rate = 0.026;
  else if (isColdHour) rate = 0.008;

  return Math.max(0, Math.min(0.88, currentFog + rate * dt));
}

export interface PmrStepResult {
  rampState: PmrRampState;
  rampProgress: number;
  boardingActive: boolean;
  boardingProgress: number;
  boardingJustCompleted: boolean;
  antiDepartureLock: boolean;
}

/**
 * Fait évoluer la cinématique de la palette PMR porte 1
 * et la montée du voyageur en fauteuil roulant.
 */
export function stepPmrRampSystem(params: {
  rampState: PmrRampState;
  rampProgress: number;
  boardingActive: boolean;
  boardingProgress: number;
  pmrWaiting: boolean;
  door1Open: boolean;
  dt: number;
}): PmrStepResult {
  let { rampState, rampProgress, boardingActive, boardingProgress } = params;
  const { pmrWaiting, door1Open, dt } = params;
  let boardingJustCompleted = false;

  if (rampState === 'DEPLOYING') {
    if (!door1Open) {
      rampState = 'RETRACTING';
    } else {
      rampProgress = Math.min(1, rampProgress + dt * 0.65);
      if (rampProgress >= 1) {
        rampState = 'DEPLOYED';
        if (pmrWaiting && !boardingActive && boardingProgress < 1) {
          boardingActive = true;
        }
      }
    }
  } else if (rampState === 'DEPLOYED') {
    rampProgress = 1;
    if (boardingActive) {
      boardingProgress = Math.min(1, boardingProgress + dt * 0.22);
      if (boardingProgress >= 1) {
        boardingActive = false;
        boardingJustCompleted = true;
      }
    }
  } else if (rampState === 'RETRACTING') {
    boardingActive = false;
    rampProgress = Math.max(0, rampProgress - dt * 0.72);
    if (rampProgress <= 0) {
      rampState = 'RETRACTED';
      boardingProgress = 0;
    }
  } else {
    rampProgress = 0;
    boardingActive = false;
  }

  return {
    rampState,
    rampProgress,
    boardingActive,
    boardingProgress,
    boardingJustCompleted,
    antiDepartureLock: rampState !== 'RETRACTED' || rampProgress > 0.02,
  };
}

/**
 * Détermine si un défaut d'aiguillage bloque le départ du tramway
 * tant que le conducteur n'est pas descendu le basculer manuellement.
 */
export function isSwitchFaultBlockingAhead(
  faults: ManualSwitchFault[],
  tramFrontS: number,
  maxAheadDistM = 18
): ManualSwitchFault | null {
  for (const f of faults) {
    if (f.state !== 'FAULTED') continue;
    const dist = f.s - tramFrontS;
    if (dist >= -6 && dist <= maxAheadDistM) {
      return f;
    }
  }
  return null;
}

/**
 * Calcule l'écart (en mètres) entre le repère "Épaule" de la cabine droite
 * et le repère d'arrêt quai (42 m / 45 m) :
 * 0 = alignement parfait au centimètre près.
 */
export function computeShoulderStopOffsetM(
  tramFrontS: number,
  stationStopS: number
): number {
  return Number((tramFrontS - stationStopS).toFixed(2));
}

/**
 * Multiplicateur de risque de blocage portes lié aux touristes avec valises
 * (Marne-la-Vallée – Chessy / Val d'Europe).
 */
export function applyTouristLuggageRiskBoost(
  baseProbability: number,
  hasTourists: boolean
): number {
  if (!hasTourists) return baseProbability;
  return Math.min(0.8, baseProbability * 1.28 + 0.05);
}

/**
 * Vitesse Imposée (VI) : borne la commande de traction lorsque le régulateur
 * de vitesse est actif sans empêcher le freinage manuel.
 */
export function applyCruiseControlLimit(params: {
  cruiseKmh: number | null;
  currentSpeedKmh: number;
  requestedThrottle: number;
}): number {
  const { cruiseKmh, currentSpeedKmh, requestedThrottle } = params;
  if (cruiseKmh === null || requestedThrottle < 0) return requestedThrottle;
  const err = cruiseKmh - currentSpeedKmh;
  if (err <= -1.2) return Math.max(-0.35, err * 0.14);
  if (err <= 0.3) return 0;
  return Math.min(requestedThrottle, Math.max(0.08, err * 0.18));
}

/**
 * Retourne le profil sonore d'avertisseur selon la tension active :
 * - 25 kV Ferroviaire : Klaxon SNCF bi-ton
 * - 750 V Urbain : Gong tramway
 */
export function getHornModeForVoltage(
  voltageMode: VoltageMode
): 'BI_TONE_SNCF' | 'TRAM_GONG' {
  return voltageMode === '25kV' ? 'BI_TONE_SNCF' : 'TRAM_GONG';
}

/**
 * Alerte KVB légère en mode ferroviaire 25 kV lorsqu'on dépasse la consigne TIV.
 */
export function shouldTriggerKvbOverspeedWarning(params: {
  voltageMode: VoltageMode;
  speedKmh: number;
  limitKmh: number;
}): boolean {
  if (params.voltageMode !== '25kV') return false;
  return params.speedKmh > params.limitKmh + 3;
}
