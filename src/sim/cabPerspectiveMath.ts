/**
 * Fonctions mathématiques pures pour la caméra libre en cabine,
 * la synchronisation 60 FPS du pupitre en perspective, le manipulateur à fente
 * et les sélecteurs rotatifs du poste de conduite.
 */

export const CAB_LOOK_LIMITS = {
  minYaw: -0.78,
  maxYaw: 0.78,
  minPitch: -0.38,
  maxPitch: 0.34,
  offCenterThreshold: 0.04,
} as const;

export const CAB_PARALLAX_COEFFS = {
  // Séparation stricte caméra-joueur / meuble-tram :
  // quand la tête tourne (yaw/pitch), tout le poste CabInteriorRig reste fixé au train
  // et sort naturellement du champ de vision.
  yawRatio: 0.72,
  pitchRatio: 0.85,
  deskPitchDropRatio: 1.95,
  deskPitchLiftRatio: 0.72,
  deskMaxYawDeg: 32,
  rollScale: 0.24,
  maxRollRad: 0.025,
} as const;

export function clampNumber(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function clampCabLook(yaw: number, pitch: number): { yaw: number; pitch: number } {
  return {
    yaw: clampNumber(yaw, CAB_LOOK_LIMITS.minYaw, CAB_LOOK_LIMITS.maxYaw),
    pitch: clampNumber(pitch, CAB_LOOK_LIMITS.minPitch, CAB_LOOK_LIMITS.maxPitch),
  };
}

export function isCabLookOffCenter(yaw: number, pitch: number): boolean {
  return (
    Math.abs(yaw) > CAB_LOOK_LIMITS.offCenterThreshold ||
    Math.abs(pitch) > CAB_LOOK_LIMITS.offCenterThreshold
  );
}

/**
 * Détermine si l'écran central affiche la visualisation des portes (rame à l'arrêt
 * ou portes non verrouillées / ouvertes) au lieu du compteur de vitesse numérique.
 */
export function shouldShowStationaryDoorView(
  speedKmh: number,
  doorState: string,
  doorsLocked: boolean
): boolean {
  if (doorState !== 'CLOSED' || !doorsLocked) return true;
  return Math.abs(speedKmh) < 0.8;
}

export interface CabParallaxParams {
  cabLookYaw: number;
  cabLookPitch: number;
  cabSwayX: number;
  cabSwayY: number;
  microSwayX: number;
  microSwayY: number;
  rollRad: number;
  viewportW: number;
  viewportH: number;
}

export interface CabOverlayTransformResult {
  frameTranslateX: number;
  frameTranslateY: number;
  deskTranslateX: number;
  deskTranslateY: number;
  deskRotateXDeg: number;
  deskRotateYDeg: number;
  upperHoodRotateXDeg: number;
  lowerDeckRotateXDeg: number;
  rotateDeg: number;
  canvasSwayX: number;
  canvasSwayY: number;
}

/**
 * Calcule la projection caméra-tête du joueur par rapport au repère fixe du tramway :
 * le cadre pare-brise (montants, visière, essuie-glaces), le boîtier gauche, le moniteur quai
 * et le meuble physique CabInteriorRig restent soudés entre eux dans l'espace de la cabine.
 */
export function computeCabOverlayTransform(params: CabParallaxParams): CabOverlayTransformResult {
  const {
    cabLookYaw,
    cabLookPitch,
    cabSwayX,
    cabSwayY,
    microSwayX,
    microSwayY,
    rollRad,
    viewportW,
    viewportH,
  } = params;

  const clampedLook = clampCabLook(cabLookYaw, cabLookPitch);
  const lookParallaxX = -clampedLook.yaw * viewportW * CAB_PARALLAX_COEFFS.yawRatio;
  const lookParallaxY = clampedLook.pitch * viewportH * CAB_PARALLAX_COEFFS.pitchRatio;

  const canvasSwayX = cabSwayX + lookParallaxX + microSwayX * 0.85;
  const canvasSwayY = cabSwayY + lookParallaxY + microSwayY * 0.85;

  // Quand le conducteur lève la tête (pitch > 0), le pupitre s'abaisse franchement et quitte l'écran.
  // Quand il baisse la tête (pitch < 0), le meuble remonte pour dégager l'intégralité du tablier bas.
  const deskLookY =
    clampedLook.pitch >= 0
      ? clampedLook.pitch * viewportH * CAB_PARALLAX_COEFFS.deskPitchDropRatio
      : clampedLook.pitch * viewportH * CAB_PARALLAX_COEFFS.deskPitchLiftRatio;

  // Rotation 3D du meuble fixe vue depuis la tête qui pivote (Gauche/Droite & Haut/Bas)
  const deskRotateXDeg = clampNumber(-clampedLook.pitch * 34, -15, 18);
  const deskRotateYDeg = clampNumber(
    (-clampedLook.yaw / CAB_LOOK_LIMITS.maxYaw) * CAB_PARALLAX_COEFFS.deskMaxYawDeg,
    -CAB_PARALLAX_COEFFS.deskMaxYawDeg,
    CAB_PARALLAX_COEFFS.deskMaxYawDeg
  );

  // Plans soudés au châssis du pupitre Alstom Citadis 405 :
  // - Casquette supérieure (~10° au neutre)
  // - Tablier inférieur incliné (~22° au neutre, se redresse vers 6° quand on regarde en bas)
  const pitchFactor = clampedLook.pitch;
  const upperHoodRotateXDeg = clampNumber(10 + pitchFactor * 18, 2, 20);
  const lowerDeckRotateXDeg = clampNumber(22 + pitchFactor * 42, 6, 42);

  const clampedRollRad = clampNumber(
    rollRad * CAB_PARALLAX_COEFFS.rollScale,
    -CAB_PARALLAX_COEFFS.maxRollRad,
    CAB_PARALLAX_COEFFS.maxRollRad
  );

  return {
    frameTranslateX: canvasSwayX,
    frameTranslateY: canvasSwayY,
    deskTranslateX: cabSwayX + lookParallaxX,
    deskTranslateY: cabSwayY + deskLookY,
    deskRotateXDeg: Number(deskRotateXDeg.toFixed(2)),
    deskRotateYDeg: Number(deskRotateYDeg.toFixed(2)),
    upperHoodRotateXDeg: Number(upperHoodRotateXDeg.toFixed(2)),
    lowerDeckRotateXDeg: Number(lowerDeckRotateXDeg.toFixed(2)),
    rotateDeg: (clampedRollRad * 180) / Math.PI,
    canvasSwayX,
    canvasSwayY,
  };
}

export type ManipulatorZone = 'TRACTION' | 'NEUTRE' | 'FREIN' | 'URGENCE';

export interface ManipulatorDragResult {
  command: number;
  zone: ManipulatorZone;
  triggerEmergency: boolean;
  /** 0 = haut du rail (traction max), 1 = tout en bas (zone urgence) */
  handleRatio: number;
}

/**
 * Convertit une coordonnée verticale dans la glissière du manipulateur
 * (haut = +1.0 TRACTION, centre ~46% = 0.0 NEUTRE, bas = -1.0 FREIN, >93% = URGENCE).
 */
export function mapManipulatorPointerToCommand(params: {
  pointerY: number;
  trackTop: number;
  trackHeight: number;
}): ManipulatorDragResult {
  const { pointerY, trackTop, trackHeight } = params;
  const safeH = Math.max(24, trackHeight);
  const rawRatio = clampNumber((pointerY - trackTop) / safeH, 0, 1);

  // Zone d'urgence tout en bas du cran (> 93%)
  if (rawRatio >= 0.93) {
    return {
      command: -1,
      zone: 'URGENCE',
      triggerEmergency: true,
      handleRatio: 0.96,
    };
  }

  // Remap [0 .. 0.91] -> command [+1.0 .. -1.0] avec neutre centré sur 0.455
  const activeRatio = clampNumber(rawRatio / 0.91, 0, 1);
  const rawCmd = 1 - activeRatio * 2;
  const neutralDeadband = 0.055;
  if (Math.abs(rawCmd) <= neutralDeadband) {
    return {
      command: 0,
      zone: 'NEUTRE',
      triggerEmergency: false,
      handleRatio: 0.455,
    };
  }

  const normalized =
    rawCmd > 0
      ? (rawCmd - neutralDeadband) / (1 - neutralDeadband)
      : (rawCmd + neutralDeadband) / (1 - neutralDeadband);
  const command = clampNumber(Number(normalized.toFixed(3)), -1, 1);

  return {
    command,
    zone: command > 0 ? 'TRACTION' : 'FREIN',
    triggerEmergency: false,
    handleRatio: ((1 - command) / 2) * 0.91,
  };
}

export function commandToHandleRatio(throttleCommand: number, isEmergencyBrake: boolean): number {
  if (isEmergencyBrake) return 0.95;
  const clamped = clampNumber(throttleCommand, -1, 1);
  return ((1 - clamped) / 2) * 0.91;
}

export function detectManipulatorHaptic(
  prevCommand: number,
  nextCommand: number,
  triggerEmergency: boolean
): 'EMERGENCY' | 'NEUTRAL' | 'NOTCH' | null {
  if (triggerEmergency) return 'EMERGENCY';
  if (prevCommand !== 0 && nextCommand === 0) return 'NEUTRAL';
  if (prevCommand === nextCommand) return null;
  const prevPct = Math.round(prevCommand * 100);
  const currPct = Math.round(nextCommand * 100);
  const notches = [-100, -75, -50, -25, 25, 50, 75, 100];
  for (const n of notches) {
    if ((prevPct < n && currPct >= n) || (prevPct > n && currPct <= n)) {
      return 'NOTCH';
    }
  }
  return null;
}

export function cycleRotaryIndex(currentIndex: number, stepCount: number, delta = 1): number {
  if (stepCount <= 0) return 0;
  const next = (currentIndex + delta) % stepCount;
  return next < 0 ? next + stepCount : next;
}

export function computeRotaryAngleDeg(
  index: number,
  stepCount: number,
  startDeg = -110,
  endDeg = 110
): number {
  if (stepCount <= 1) return 0;
  const safeIdx = clampNumber(index, 0, stepCount - 1);
  const t = safeIdx / (stepCount - 1);
  return startDeg + t * (endDeg - startDeg);
}

export interface EffortGaugeState {
  normalized: number; // -1..+1
  needleAngleDeg: number; // -125..+125 (0 = haut = neutre)
  polarity: 'TRACTION' | 'FREIN' | 'NEUTRE';
}

export function computeEffortGaugeState(tractionForceKn: number, maxKn = 115): EffortGaugeState {
  const safeMax = Math.max(10, maxKn);
  const normalized = clampNumber(tractionForceKn / safeMax, -1, 1);
  const polarity: EffortGaugeState['polarity'] =
    tractionForceKn > 2 ? 'TRACTION' : tractionForceKn < -2 ? 'FREIN' : 'NEUTRE';
  return {
    normalized,
    needleAngleDeg: normalized * 122,
    polarity,
  };
}
