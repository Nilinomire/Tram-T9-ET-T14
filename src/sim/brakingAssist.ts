import type { BrakingAssistState, BrakingAssistStatus } from './types';

export type BrakingAssistLineId = 'M7' | 'T9' | 'T14';

export interface BrakingAssistInput {
  /** Remaining distance to the exact target stop point in meters (> 0 when approaching). */
  distToStopM: number;
  /** Signed or unsigned current speed in km/h (absolute value is used). */
  speedKmh: number;
  /** Active speed limit in km/h. */
  speedLimitKmh: number;
  /** Track grade in per-mille (‰): negative = downhill (harder to brake), positive = uphill. */
  gradePerMille: number;
  /** Line identifier to tune comfortable deceleration profile. */
  lineId: BrakingAssistLineId;
  /** True when the train is properly docked at the platform. */
  atPlatform: boolean;
  /** Current signed stopping error in meters when stopped/dwelling (optional). */
  platformErrorM?: number;
  /** True when the player explicitly enabled optional automatic braking assist. */
  autoBrakeEnabled: boolean;
}

const GRAVITY_MS2 = 9.81;

/**
 * Pure physics helper computing smooth, slope-compensated station braking & stop assistance
 * shared by Metro Line 7 (MF 77) and Tramways T9 / T14.
 */
export function computeBrakingAssist(input: BrakingAssistInput): BrakingAssistState {
  const speedKmh = Math.max(0, Number.isFinite(input.speedKmh) ? Math.abs(input.speedKmh) : 0);
  const speedMs = speedKmh / 3.6;
  const speedLimitKmh = Math.max(5, Number.isFinite(input.speedLimitKmh) ? input.speedLimitKmh : 50);
  const grade = Number.isFinite(input.gradePerMille) ? input.gradePerMille : 0;
  const distToStopM = Number.isFinite(input.distToStopM) ? input.distToStopM : 9999;

  // Comfortable baseline service deceleration (m/s²): smooth, realistic, neither brutal nor mushy.
  const baseComfortDecel = input.lineId === 'M7' ? 0.85 : 0.88;
  // Slightly higher ceiling for hard/late braking detection (still within service/max pneumatic range).
  const maxSafeDecel = input.lineId === 'M7' ? 1.28 : 1.38;
  // Stopping buffer before the exact mark so drivers land smoothly in front of the stop board.
  const stopBufferM = input.lineId === 'M7' ? 1.15 : 0.75;

  // Slope adjustment: downhill (grade < 0) fights braking, uphill helps braking.
  const slopeAccel = GRAVITY_MS2 * (grade / 1000);
  const effectiveDecelMs2 =
    slopeAccel < 0
      ? Math.max(0.32, baseComfortDecel + slopeAccel)
      : Math.min(1.32, baseComfortDecel + slopeAccel * 0.65);

  const effectiveMaxDecelMs2 =
    slopeAccel < 0
      ? Math.max(0.65, maxSafeDecel + slopeAccel)
      : Math.min(1.75, maxSafeDecel + slopeAccel * 0.65);

  // Approach activation window: show guidance early enough to glide in from line speed.
  const approachWindowM = input.lineId === 'M7' ? 280 : 195;

  // Handle docked/stopped state cleanly.
  if (input.atPlatform || (Math.abs(distToStopM) <= 3.8 && speedKmh < 1.2)) {
    const err = input.platformErrorM ?? -distToStopM;
    const isPerfect = Math.abs(err) <= 1.2;
    return {
      active: true,
      distToStopM: Math.round(distToStopM * 10) / 10,
      targetSpeedKmh: 0,
      speedDeltaKmh: Math.round(speedKmh * 10) / 10,
      status: 'STOPPED_OK',
      label: isPerfect ? 'Arrêt parfait' : 'Arrêt validé',
      requiredDecelMs2: 0,
      effectiveDecelMs2: Math.round(effectiveDecelMs2 * 100) / 100,
      progress: 1,
      autoBrakeCommand: 0,
      gradePerMille: Math.round(grade * 10) / 10,
    };
  }

  // Handle overshoot past the stop mark.
  if (distToStopM < -2.2) {
    const overM = Math.abs(distToStopM);
    const overLabel =
      overM > 10 ? `Repère dépassé (+${Math.round(overM)} m)` : `Dépassé de ${overM.toFixed(1).replace('.', ',')} m`;
    return {
      active: true,
      distToStopM: Math.round(distToStopM * 10) / 10,
      targetSpeedKmh: 0,
      speedDeltaKmh: Math.round(speedKmh * 10) / 10,
      status: 'OVERSHOT',
      label: overLabel,
      requiredDecelMs2: Math.round(effectiveMaxDecelMs2 * 100) / 100,
      effectiveDecelMs2: Math.round(effectiveDecelMs2 * 100) / 100,
      progress: 1,
      autoBrakeCommand: input.autoBrakeEnabled && speedKmh > 0.5 ? 0.95 : 0,
      gradePerMille: Math.round(grade * 10) / 10,
    };
  }

  // Outside the approach window: stay discreet/inactive.
  if (distToStopM > approachWindowM) {
    return {
      active: false,
      distToStopM: Math.round(distToStopM),
      targetSpeedKmh: Math.round(speedLimitKmh),
      speedDeltaKmh: Math.round((speedKmh - speedLimitKmh) * 10) / 10,
      status: 'FAR',
      label: `Arrêt dans ${Math.round(distToStopM)} m`,
      requiredDecelMs2: 0,
      effectiveDecelMs2: Math.round(effectiveDecelMs2 * 100) / 100,
      progress: 0,
      autoBrakeCommand: 0,
      gradePerMille: Math.round(grade * 10) / 10,
    };
  }

  const usableDistM = Math.max(0, distToStopM - stopBufferM);
  const rawTargetMs = Math.sqrt(Math.max(0, 2 * effectiveDecelMs2 * usableDistM));
  // Smooth creep near the stop board so the final 8 m remain gentle and predictable.
  const targetSpeedKmh = Math.max(0, Math.min(speedLimitKmh, rawTargetMs * 3.6));
  const speedDeltaKmh = speedKmh - targetSpeedKmh;

  // Kinematic deceleration required right now to stop cleanly at distToStopM (assuming constant decel).
  const stopDenom = Math.max(0.8, distToStopM - 0.25);
  const requiredDecelMs2 = speedMs > 0.2 ? (speedMs * speedMs) / (2 * stopDenom) : 0;

  let status: BrakingAssistStatus;
  let label: string;

  const roundedTarget = Math.max(0, Math.round(targetSpeedKmh / 1) * 1);
  const roundedDist = Math.max(0, Math.round(distToStopM));

  if (requiredDecelMs2 > effectiveMaxDecelMs2 + 0.14 && speedKmh > 6) {
    status = 'TOO_LATE';
    label = distToStopM <= 18 ? 'Trop tard · Freinage fort' : 'Trop tard · Freine fort !';
  } else if (speedDeltaKmh > 6.5 && speedKmh > 5) {
    status = 'TOO_FAST';
    label =
      distToStopM <= 25
        ? `Trop vite · Arrêt dans ${roundedDist} m`
        : `Trop vite · Freine vers ${roundedTarget} km/h`;
  } else if (speedDeltaKmh > 1.8 && speedKmh > 3) {
    status = 'BRAKE_GENTLE';
    label =
      distToStopM <= 16
        ? `Arrêt dans ${roundedDist} m`
        : `Freine vers ${roundedTarget} km/h`;
  } else if (speedKmh <= 1.2 && distToStopM <= 3.8) {
    status = 'STOPPED_OK';
    label = `Arrêt dans ${distToStopM.toFixed(1).replace('.', ',')} m`;
  } else if (speedDeltaKmh < -7 && distToStopM > 28) {
    status = 'COAST';
    label = distToStopM <= 45 ? `Maintiens ${Math.max(8, Math.round(speedKmh))} km/h` : `Arrêt dans ${roundedDist} m`;
  } else {
    status = 'ON_PACE';
    if (distToStopM <= 14) {
      label = `Arrêt dans ${roundedDist} m`;
    } else if (speedKmh >= 8 && speedKmh <= 22 && distToStopM <= 45) {
      label = `Maintiens ${Math.round(speedKmh)} km/h`;
    } else {
      label = `Bon rythme · ${roundedDist} m`;
    }
  }

  // Optional automatic braking assist command (strictly 0 when disabled or moving gently below curve).
  let autoBrakeCommand = 0;
  if (input.autoBrakeEnabled && speedKmh > 0.25) {
    if (distToStopM <= 1.6 && speedKmh < 12) {
      autoBrakeCommand = 0.62;
    } else if (speedDeltaKmh > 0.6 || requiredDecelMs2 > effectiveDecelMs2 * 0.96) {
      const ratio = requiredDecelMs2 / Math.max(0.4, effectiveMaxDecelMs2);
      const excessBoost = Math.max(0, speedDeltaKmh) * 0.042;
      autoBrakeCommand = Math.max(0.18, Math.min(0.95, ratio * 0.85 + excessBoost));
    }
  }

  const progress = Math.max(0, Math.min(1, 1 - distToStopM / approachWindowM));

  return {
    active: true,
    distToStopM: Math.round(distToStopM * 10) / 10,
    targetSpeedKmh: Math.round(targetSpeedKmh),
    speedDeltaKmh: Math.round(speedDeltaKmh * 10) / 10,
    status,
    label,
    requiredDecelMs2: Math.round(requiredDecelMs2 * 100) / 100,
    effectiveDecelMs2: Math.round(effectiveDecelMs2 * 100) / 100,
    progress: Math.round(progress * 1000) / 1000,
    autoBrakeCommand: Math.round(autoBrakeCommand * 100) / 100,
    gradePerMille: Math.round(grade * 10) / 10,
  };
}
