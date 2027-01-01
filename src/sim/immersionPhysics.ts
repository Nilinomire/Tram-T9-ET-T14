/**
 * Module pur de physique d'immersion et d'acoustique cabine/voyageurs (testable via node:test).
 * Regroupe :
 *  1. Crissement de boudin en courbe serrée (plus fort à basse vitesse).
 *  2. Classification du revêtement de voie et couche sonore de roulement continue.
 *  3. Zones de tunnels / passages sous voûte (transition lumière & acoustique).
 *  4. Profil d'écho/réverbération des annonces (quai ouvert, tunnel, rame vide/pleine).
 *  5. Micro-mouvements et respiration du conducteur.
 *  6. Inertie ressort-amortisseur de l'aiguille du tachymètre (léger dépassement).
 *  7. Réaction physique des voyageurs debout aux secousses (accélération/freinage/courbe).
 *  8. Délai réaliste (~0,5 s) d'enclenchement contacteur en début de traction uniquement.
 */

export type TrackSurfaceKind = 'PAVE' | 'BALLAST' | 'BETON' | 'GAZON';

export interface TunnelZone {
  id: string;
  label: string;
  startS: number;
  endS: number;
  /** 'TUNNEL' = galerie fermée sombre, 'VAULT' = passage voûté / trémie couverte */
  kind: 'TUNNEL' | 'VAULT';
  /** Largeur intérieure approx. en m (pour le rendu 3D et le timbre acoustique) */
  halfWidthM: number;
  /** Hauteur sous voûte en m */
  heightM: number;
}

export type AnnouncementAcousticEnv =
  | 'TUNNEL'
  | 'OPEN_PLATFORM'
  | 'EMPTY_TRAM'
  | 'FULL_TRAM';

export interface CurveSquealProfile {
  active: boolean;
  rumbleGain: number;
  rubGain: number;
  flangeGain: number;
  flangeFreqHz: number;
  rubFreqHz: number;
}

export interface RollingBedProfile {
  surface: TrackSurfaceKind;
  gain: number;
  filterFreqHz: number;
  resonanceQ: number;
}

export interface AnnouncementAcoustics {
  env: AnnouncementAcousticEnv;
  echoDelaySec: number;
  echoFeedback: number;
  echoMix: number;
  filterFreqHz: number;
  speechPitch: number;
  speechRateScale: number;
}

export interface DriverMicroMotion {
  breathY: number;
  swayX: number;
  swayY: number;
  leverJitterX: number;
  leverJitterY: number;
}

export interface NeedleInertiaState {
  value: number;
  velocity: number;
}

export interface PassengerJoltLean {
  /** Inclinaison longitudinale en mètres (positif = vers l'avant lors d'un freinage) */
  leanS: number;
  /** Inclinaison latérale en mètres (force centrifuge en courbe) */
  leanX: number;
  /** Intensité 0..1 incitant le voyageur à se tenir à la barre */
  braceIntensity: number;
  isBracing: boolean;
}

export interface TractionDelayState {
  /** Commande effective envoyée aux moteurs (0..1) */
  appliedThrottle: number;
  /** Compte à rebours restant avant enclenchement initial de traction (s) */
  delayRemainingSec: number;
  /** Vrai si le contacteur est actuellement en phase d'enclenchement initial */
  engaging: boolean;
  /** Vrai si la rame était déjà en mode traction (jamais de délai en cours de traction) */
  wasInTraction: boolean;
}

/** Délai électromécanique réaliste de début de traction au départ de station (en secondes). */
export const TRACTION_START_DELAY_SEC = 1.5;

/**
 * 1. Crissement en courbe serrée :
 * Plus intense dans les virages étroits et particulièrement audible à faible vitesse (3–26 km/h).
 */
export function computeCurveSquealProfile(params: {
  curvatureAbs: number;
  speedKmh: number;
  rainIntensity: number;
  s: number;
}): CurveSquealProfile {
  const { curvatureAbs, speedKmh, rainIntensity, s } = params;
  const inCurve = curvatureAbs > 0.0007 && speedKmh > 2.0;
  if (!inCurve) {
    return {
      active: false,
      rumbleGain: 0,
      rubGain: 0,
      flangeGain: 0,
      flangeFreqHz: 1100,
      rubFreqHz: 520,
    };
  }

  const curveRatio = Math.min(1, (curvatureAbs - 0.0007) / 0.0032);
  // La pluie lubrifie partiellement le rail mais ne supprime jamais tout le frottement
  const wetLubrication = Math.max(0.32, 1 - rainIntensity * 0.62);
  // En courbe serrée de tramway, le crissement de boudin est maximal à faible vitesse (8–22 km/h)
  const lowSpeedPeak =
    speedKmh <= 22
      ? Math.min(1, (speedKmh - 2) / 7)
      : Math.max(0.28, 1 - (speedKmh - 22) / 48);
  const stickSlip = 0.62 + 0.38 * Math.sin(s * 0.78) * Math.cos(s * 0.34);

  const speedNorm = Math.min(1, speedKmh / 70);
  const rumbleGain = (0.042 + curveRatio * 0.125) * Math.min(1, speedKmh / 14);
  const rubGain = (0.026 + curveRatio * 0.09) * lowSpeedPeak * stickSlip;
  const flangeTight = curvatureAbs > 0.0016;
  const flangeGain = flangeTight
    ? Math.min(
        0.075,
        (curvatureAbs - 0.0016) * 26 * lowSpeedPeak * wetLubrication * stickSlip
      )
    : 0;

  return {
    active: true,
    rumbleGain,
    rubGain,
    flangeGain,
    flangeFreqHz: 1180 + curveRatio * 480 + Math.sin(s * 0.42) * 115,
    rubFreqHz: 480 + speedNorm * 220 + Math.sin(s * 0.31) * 65,
  };
}

/**
 * 5. Classification du revêtement de voie selon la ligne, le thème et le segment engazonné.
 */
export function classifyTrackSurface(params: {
  lineId: 'T9' | 'T14';
  grassTrack: boolean;
  scenery: string;
  inTunnel?: boolean;
}): TrackSurfaceKind {
  const { lineId, grassTrack, scenery, inTunnel } = params;
  if (inTunnel) return 'BETON';
  if (grassTrack) return 'GAZON';
  if (lineId === 'T14') {
    if (scenery === 'VAL_DEUROPE_MALL' || scenery === 'CHESSY_PARVIS') return 'PAVE';
    if (scenery === 'SUBURBAN_AVENUE') return 'BETON';
    return 'BALLAST';
  }
  if (
    scenery === 'PARIS_HAUSSMANN' ||
    scenery === 'PLACE_ITALIE' ||
    scenery === 'PORTE_CHOISY'
  ) {
    return 'PAVE';
  }
  if (scenery === 'ORLY_AIRPORT' || scenery === 'BRIDGE_DEPOT') return 'BETON';
  return 'BETON';
}

/**
 * 5. Couche sonore continue de roulement selon vitesse et revêtement.
 */
export function computeRollingBedProfile(
  surface: TrackSurfaceKind,
  speedKmh: number,
  inTunnelFactor = 0
): RollingBedProfile {
  const absSpd = Math.max(0, speedKmh);
  if (absSpd < 0.4) {
    return { surface, gain: 0, filterFreqHz: 220, resonanceQ: 0.7 };
  }
  const speedRatio = Math.min(1, absSpd / 75);
  const tunnelBoost = 1 + inTunnelFactor * 0.55;

  switch (surface) {
    case 'PAVE':
      return {
        surface,
        gain: Math.min(0.30, (0.058 + speedRatio * 0.185) * tunnelBoost),
        filterFreqHz: 185 + speedRatio * 420,
        resonanceQ: 1.5,
      };
    case 'BALLAST':
      return {
        surface,
        gain: Math.min(0.32, (0.07 + speedRatio * 0.20) * tunnelBoost),
        filterFreqHz: 280 + speedRatio * 560,
        resonanceQ: 1.1,
      };
    case 'GAZON':
      return {
        surface,
        gain: Math.min(0.18, (0.03 + speedRatio * 0.11) * tunnelBoost),
        filterFreqHz: 155 + speedRatio * 290,
        resonanceQ: 0.75,
      };
    case 'BETON':
    default:
      return {
        surface,
        gain: Math.min(0.28, (0.048 + speedRatio * 0.16) * tunnelBoost),
        filterFreqHz: 240 + speedRatio * 610,
        resonanceQ: 1.25,
      };
  }
}

/**
 * 6. Tunnels et passages sous voûte par ligne (T14 : passages couverts/voûtés ; T9 : trémies couvertes).
 */
export function buildTunnelZonesForLine(
  lineId: 'T9' | 'T14',
  routeLengthM: number,
  t14MissionCode: 'T14-A' | 'T14-B' | 'T14-C' = 'T14-A',
  direction: 'SOUTHBOUND' | 'NORTHBOUND' = 'SOUTHBOUND'
): TunnelZone[] {
  const mirrorIfNorthbound = (zones: TunnelZone[]): TunnelZone[] => {
    if (direction !== 'NORTHBOUND') return zones;
    return zones
      .map((z) => ({
        ...z,
        startS: Math.max(0, routeLengthM - z.endS),
        endS: Math.max(0, routeLengthM - z.startS),
      }))
      .sort((a, b) => a.startS - b.startS);
  };
  if (lineId === 'T14') {
    if (t14MissionCode === 'T14-B') {
      return mirrorIfNorthbound([
        {
          id: 't14-vault-chalifert',
          label: 'Passage voûté Canal de Chalifert',
          startS: 1450,
          endS: 1680,
          kind: 'VAULT',
          halfWidthM: 5.2,
          heightM: 5.5,
        },
        {
          id: 't14-tunnel-val-deurope',
          label: "Trémie couverte Val d'Europe",
          startS: 6760,
          endS: 7040,
          kind: 'TUNNEL',
          halfWidthM: 5.4,
          heightM: 5.4,
        },
        {
          id: 't14-vault-chessy',
          label: 'Voûte souterraine Marne-la-Vallée – Chessy',
          startS: Math.max(7800, routeLengthM - 420),
          endS: Math.max(7980, routeLengthM - 160),
          kind: 'TUNNEL',
          halfWidthM: 5.8,
          heightM: 5.7,
        },
      ]);
    }
    if (t14MissionCode === 'T14-C') {
      return mirrorIfNorthbound([
        {
          id: 't14c-vault-morin',
          label: 'Passage sous voûte · Grand Morin',
          startS: 3650,
          endS: 3860,
          kind: 'VAULT',
          halfWidthM: 4.8,
          heightM: 5.4,
        },
        {
          id: 't14c-tunnel-val-deurope',
          label: "Trémie couverte Val d'Europe",
          startS: Math.max(4800, routeLengthM - 2240),
          endS: Math.max(5020, routeLengthM - 1960),
          kind: 'TUNNEL',
          halfWidthM: 5.4,
          heightM: 5.4,
        },
      ]);
    }
    // T14-A : Esbly ↔ Crécy-la-Chapelle
    return mirrorIfNorthbound([
      {
        id: 't14a-vault-esbly',
        label: 'Voûte ferrée · Sortie Esbly',
        startS: 920,
        endS: 1120,
        kind: 'VAULT',
        halfWidthM: 4.8,
        heightM: 5.4,
      },
      {
        id: 't14a-tunnel-villiers',
        label: 'Tunnel de Villiers-sur-Morin',
        startS: 5940,
        endS: 6260,
        kind: 'TUNNEL',
        halfWidthM: 4.7,
        heightM: 5.3,
      },
    ]);
  }

  // T9 : tronçons dégagés sans station ni carrefour (validés dans les deux sens)
  return mirrorIfNorthbound([
    {
      id: 't9-vault-choisy',
      label: 'Passage couvert · Maison Blanche',
      startS: 1980,
      endS: 2160,
      kind: 'VAULT',
      halfWidthM: 6.4,
      heightM: 5.6,
    },
    {
      id: 't9-tunnel-orly',
      label: "Trémie couverte · Aéroport d'Orly",
      startS: Math.max(3000, routeLengthM - 830),
      endS: Math.max(3180, routeLengthM - 560),
      kind: 'TUNNEL',
      halfWidthM: 6.2,
      heightM: 5.6,
    },
  ]);
}

export function findActiveTunnelZone(
  zones: TunnelZone[],
  s: number
): TunnelZone | null {
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (s >= z.startS && s <= z.endS) return z;
  }
  return null;
}

export interface TunnelBoxBounds {
  minX: number;
  maxX: number;
  minS: number;
  maxS: number;
}

export interface TunnelGeometryMetrics {
  centerRefX: number;
  innerHalfW: number;
  wallThick: number;
  outerHalfW: number;
  hWall: number;
  roofThick: number;
  portalDepth: number;
  portalPierW: number;
  banquetteW: number;
  banquetteH: number;
  sliceStep: number;
  lampSpacing: number;
  leftWall: TunnelBoxBounds;
  rightWall: TunnelBoxBounds;
  portalPiers: TunnelBoxBounds[];
}

/**
 * Source de vérité unique des dimensions, épaisseurs et positions fixes
 * des tunnels et trémies couvertes (rendu 3D + hitboxes/collisions piéton).
 */
export function getTunnelGeometryMetrics(
  tz: TunnelZone,
  isSingleTrack: boolean
): TunnelGeometryMetrics {
  const centerRefX = isSingleTrack ? 0 : -1.8;
  const innerHalfW = tz.halfWidthM;
  const wallThick = 0.72;
  const outerHalfW = innerHalfW + wallThick;
  const hWall = tz.heightM;
  const roofThick = 0.78;
  const portalDepth = 1.25;
  const portalPierW = 0.85;
  const banquetteW = 0.48;
  const banquetteH = 0.36;
  const sliceStep = 28;
  const lampSpacing = 28;

  const leftWall: TunnelBoxBounds = {
    minX: centerRefX - outerHalfW,
    maxX: centerRefX - innerHalfW,
    minS: tz.startS,
    maxS: tz.endS,
  };
  const rightWall: TunnelBoxBounds = {
    minX: centerRefX + innerHalfW,
    maxX: centerRefX + outerHalfW,
    minS: tz.startS,
    maxS: tz.endS,
  };
  const portalPiers: TunnelBoxBounds[] = [
    // Portail d'entrée (startS)
    {
      minX: centerRefX - outerHalfW - portalPierW,
      maxX: centerRefX - innerHalfW,
      minS: tz.startS - portalDepth * 0.5,
      maxS: tz.startS + portalDepth * 0.5,
    },
    {
      minX: centerRefX + innerHalfW,
      maxX: centerRefX + outerHalfW + portalPierW,
      minS: tz.startS - portalDepth * 0.5,
      maxS: tz.startS + portalDepth * 0.5,
    },
    // Portail de sortie (endS)
    {
      minX: centerRefX - outerHalfW - portalPierW,
      maxX: centerRefX - innerHalfW,
      minS: tz.endS - portalDepth * 0.5,
      maxS: tz.endS + portalDepth * 0.5,
    },
    {
      minX: centerRefX + innerHalfW,
      maxX: centerRefX + outerHalfW + portalPierW,
      minS: tz.endS - portalDepth * 0.5,
      maxS: tz.endS + portalDepth * 0.5,
    },
  ];

  return {
    centerRefX,
    innerHalfW,
    wallThick,
    outerHalfW,
    hWall,
    roofThick,
    portalDepth,
    portalPierW,
    banquetteW,
    banquetteH,
    sliceStep,
    lampSpacing,
    leftWall,
    rightWall,
    portalPiers,
  };
}

/** Retourne 0 (plein air) .. 1 (plein tunnel) avec transition courte de 10 m aux têtes de tunnel. */
export function computeTunnelFactor(
  zones: TunnelZone[],
  s: number,
  rampM = 10
): number {
  let maxF = 0;
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (s < z.startS - rampM || s > z.endS + rampM) continue;
    let f = 1;
    if (s < z.startS) f = (s - (z.startS - rampM)) / rampM;
    else if (s > z.endS) f = (z.endS + rampM - s) / rampM;
    if (f > maxF) maxF = f;
  }
  return Math.max(0, Math.min(1, maxF));
}

/**
 * 10. Acoustique des annonces parlées selon le lieu (tunnel, quai ouvert, rame vide ou pleine).
 */
export function computeAnnouncementAcoustics(params: {
  inTunnel: boolean;
  walkingOutside: boolean;
  passengerCount: number;
  maxPassengers: number;
}): AnnouncementAcoustics {
  const { inTunnel, walkingOutside, passengerCount, maxPassengers } = params;
  const load = Math.min(1, Math.max(0, passengerCount / Math.max(1, maxPassengers)));

  if (inTunnel) {
    return {
      env: 'TUNNEL',
      echoDelaySec: 0.165,
      echoFeedback: 0.42,
      echoMix: 0.46,
      filterFreqHz: 1850,
      speechPitch: 0.96,
      speechRateScale: 0.95,
    };
  }
  if (walkingOutside) {
    return {
      env: 'OPEN_PLATFORM',
      echoDelaySec: 0.125,
      echoFeedback: 0.24,
      echoMix: 0.3,
      filterFreqHz: 2600,
      speechPitch: 1.02,
      speechRateScale: 0.98,
    };
  }
  if (load >= 0.48) {
    return {
      env: 'FULL_TRAM',
      echoDelaySec: 0.038,
      echoFeedback: 0.08,
      echoMix: 0.1,
      filterFreqHz: 2150,
      speechPitch: 1.01,
      speechRateScale: 1.0,
    };
  }
  return {
    env: 'EMPTY_TRAM',
    echoDelaySec: 0.078,
    echoFeedback: 0.18,
    echoMix: 0.22,
    filterFreqHz: 2950,
    speechPitch: 1.04,
    speechRateScale: 0.99,
  };
}

/**
 * 4. Respiration et micro-mouvements subtils du conducteur (plus marqués en forte traction/freinage).
 */
export function computeDriverMicroMotion(params: {
  timeSec: number;
  throttleAbs: number;
  speedKmh: number;
}): DriverMicroMotion {
  const { timeSec, throttleAbs, speedKmh } = params;
  const clampedThr = Math.max(0, Math.min(1, throttleAbs));
  const effortGain = 1 + clampedThr * 1.45 + Math.min(0.6, speedKmh / 100);
  const breathY = Math.sin(timeSec * 1.65) * 1.35;
  const swayX = (Math.sin(timeSec * 0.78) * 0.9 + Math.sin(timeSec * 3.1) * 0.32 * clampedThr) * effortGain;
  const swayY = breathY + Math.cos(timeSec * 2.4) * 0.45 * clampedThr * effortGain;
  const leverJitterX = Math.sin(timeSec * 7.8) * 1.15 * clampedThr;
  const leverJitterY = Math.cos(timeSec * 6.3) * 1.35 * clampedThr;

  return { breathY, swayX, swayY, leverJitterX, leverJitterY };
}

/**
 * 8. Inertie ressort-amortisseur (légèrement sous-amortie : overshoot discret puis stabilisation).
 */
export function stepNeedleInertia(
  state: NeedleInertiaState,
  target: number,
  dt: number,
  stiffness = 135,
  damping = 14.5
): NeedleInertiaState {
  const safeDt = Math.max(0.001, Math.min(0.04, dt));
  const force = (target - state.value) * stiffness - state.velocity * damping;
  const velocity = state.velocity + force * safeDt;
  const value = state.value + velocity * safeDt;
  if (Math.abs(target - value) < 0.03 && Math.abs(velocity) < 0.08) {
    return { value: target, velocity: 0 };
  }
  return { value, velocity };
}

/**
 * 9. Réaction physique des voyageurs debout aux secousses (accélération, freinage brusque, courbe).
 */
export function computePassengerJoltLean(params: {
  accelMs2: number;
  curvatureAbs: number;
  speedMs: number;
  seed: number;
}): PassengerJoltLean {
  const { accelMs2, curvatureAbs, speedMs, seed } = params;
  // Freinage fort (accel < 0) => les voyageurs basculent vers l'avant (leanS > 0)
  const rawLong = Math.max(-0.28, Math.min(0.32, -accelMs2 * 0.145));
  // Force centrifuge en courbe (v² * courbure)
  const latAccel = Math.min(2.4, speedMs * speedMs * curvatureAbs);
  const sideSign = seed % 2 === 0 ? 1 : -1;
  const rawLat = Math.max(-0.18, Math.min(0.18, latAccel * 0.068 * sideSign));
  const stiffnessVar = 0.85 + (Math.abs(seed) % 5) * 0.09;
  const leanS = rawLong * stiffnessVar;
  const leanX = rawLat * stiffnessVar;
  const braceIntensity = Math.min(1, Math.max(0, Math.abs(accelMs2) / 1.55 + latAccel / 2.6));
  return {
    leanS,
    leanX,
    braceIntensity,
    isBracing: braceIntensity >= 0.48,
  };
}

/**
 * 11. Délai réaliste (~0,5 s) d'enclenchement contacteur UNIQUEMENT au démarrage de la traction.
 * Jamais de délai lors d'un freinage, retour au neutre ou ré-accélération en cours de traction.
 */
export function stepTractionEngagementDelay(
  state: TractionDelayState,
  requestedThrottle: number,
  dt: number
): TractionDelayState {
  const safeDt = Math.max(0, Math.min(0.1, dt));
  const req = Math.max(-1, Math.min(1, requestedThrottle));

  // Freinage ou neutre : réponse IMMÉDIATE (sécurité ferroviaire absolue)
  if (req <= 0.02) {
    return {
      appliedThrottle: req,
      delayRemainingSec: 0,
      engaging: false,
      wasInTraction: false,
    };
  }

  // Déjà en phase de traction : aucune latence lors d'une ré-accélération / modulation
  if (state.wasInTraction && !state.engaging) {
    return {
      appliedThrottle: req,
      delayRemainingSec: 0,
      engaging: false,
      wasInTraction: true,
    };
  }

  // Début de traction depuis le neutre ou le freinage -> délai de 0,5 s
  const rem = state.engaging
    ? Math.max(0, state.delayRemainingSec - safeDt)
    : Math.max(0, TRACTION_START_DELAY_SEC - safeDt);

  if (rem > 1e-6) {
    return {
      appliedThrottle: 0,
      delayRemainingSec: rem,
      engaging: true,
      wasInTraction: false,
    };
  }

  return {
    appliedThrottle: req,
    delayRemainingSec: 0,
    engaging: false,
    wasInTraction: true,
  };
}
