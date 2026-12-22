import {
  Direction,
  IntersectionState,
  OrlyDepotSignal,
  RailStructureLandmark,
  RoadVehicle,
  RouteStation,
  SignalKind,
  SpeedZone,
  StationDef,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
} from './types';

export const T14_TOTAL_LINE_LENGTH_M = 9900;

export const T14_STATIONS: StationDef[] = [
  {
    id: 'esbly',
    index: 1,
    name: 'Esbly',
    city: 'Esbly',
    distanceM: 0,
    connections: ['Ligne P'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'ESBLY_GARE_P',
    dwellSeconds: 30,
    crowdLevel: 'MEDIUM',
    platformPassengers: 6,
    paxPer30Sec: 0.7,
    announcementNote: 'Correspondance Transilien ligne P (Paris-Est – Meaux).',
  },
  {
    id: 'montry-conde',
    index: 2,
    name: 'Montry - Condé',
    city: 'Montry',
    distanceM: 1800,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'BRIE_VILLAGE',
    dwellSeconds: 22,
    crowdLevel: 'LOW',
    platformPassengers: 3,
    paxPer30Sec: 0.35,
  },
  {
    id: 'couilly-saint-germain-quincy',
    index: 3,
    name: 'Couilly - Saint-Germain - Quincy',
    city: 'Couilly-Pont-aux-Dames',
    distanceM: 4300,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'BRIE_VILLAGE',
    dwellSeconds: 26,
    crowdLevel: 'MEDIUM',
    platformPassengers: 5,
    paxPer30Sec: 0.55,
    announcementNote: 'Halte de la vallée du Grand Morin.',
  },
  {
    id: 'villiers-montbarbin',
    index: 4,
    name: 'Villiers - Montbarbin',
    city: 'Villiers-sur-Morin',
    distanceM: 7000,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'VALLEE_GRAND_MORIN',
    dwellSeconds: 20,
    crowdLevel: 'LOW',
    platformPassengers: 2,
    paxPer30Sec: 0.18,
  },
  {
    id: 'crecy-la-chapelle',
    index: 5,
    name: 'Crécy-la-Chapelle',
    city: 'Crécy-la-Chapelle',
    distanceM: 9900,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'CRECY_HISTORIQUE',
    dwellSeconds: 30,
    crowdLevel: 'LOW',
    platformPassengers: 4,
    paxPer30Sec: 0.45,
    announcementNote: 'Terminus de la ligne T14. Descente de tous les voyageurs.',
  },
];

const RAW_T14_STRUCTURES: RailStructureLandmark[] = [
  {
    id: 't14-line-p-esbly',
    kind: 'LINE_P_CORRIDOR',
    label: 'Voies Transilien Ligne P (Paris – Meaux)',
    startS: -180,
    endS: 320,
  },
  {
    id: 't14-canal-chalifert',
    kind: 'CANAL_BRIDGE',
    label: 'Pont métallique · Canal de Meaux à Chalifert',
    startS: 960,
    endS: 1085,
  },
  {
    id: 't14-d5d-viaduct',
    kind: 'D5D_VIADUCT',
    label: 'Viaduc routier D5D',
    startS: 2945,
    endS: 2980,
  },
  {
    id: 't14-a4-viaduct',
    kind: 'A4_VIADUCT',
    label: 'Viaduc Autoroute A4',
    startS: 5370,
    endS: 5422,
  },
  {
    id: 't14-morin-bridge',
    kind: 'MORIN_RIVER_BRIDGE',
    label: 'Pont sur le Grand Morin',
    startS: 5930,
    endS: 6045,
  },
];

export function getT14StructuresForDirection(
  direction: Direction
): RailStructureLandmark[] {
  return RAW_T14_STRUCTURES.map((st) => {
    if (direction === 'SOUTHBOUND') return { ...st };
    const s1 = T14_TOTAL_LINE_LENGTH_M - st.startS;
    const s2 = T14_TOTAL_LINE_LENGTH_M - st.endS;
    return {
      ...st,
      startS: Math.min(s1, s2),
      endS: Math.max(s1, s2),
    };
  }).sort((a, b) => a.startS - b.startS);
}

interface RawT14SignalDef {
  id: string;
  name: string;
  kind: SignalKind;
  distanceM: number;
  widthM: number;
  loopRangeM: number;
  hasSwitchIndicator?: boolean;
  isLevelCrossing?: boolean;
}

const RAW_T14_LEVEL_CROSSINGS: RawT14SignalDef[] = [
  { id: 't14-pn1', name: 'PN n°1 · Sortie Esbly (D934)', kind: 'INTERSECTION', distanceM: 520, widthM: 10, loopRangeM: 185, isLevelCrossing: true },
  { id: 't14-pn2', name: 'PN n°2 · Rue de Condé (Montry)', kind: 'INTERSECTION', distanceM: 1490, widthM: 9, loopRangeM: 175, isLevelCrossing: true },
  { id: 't14-pn3', name: 'PN n°3 · Vallée du Grand Morin', kind: 'INTERSECTION', distanceM: 2420, widthM: 9, loopRangeM: 185, isLevelCrossing: true },
  { id: 't14-pn4', name: 'PN n°4 · Pont-aux-Dames (Couilly)', kind: 'INTERSECTION', distanceM: 3720, widthM: 10, loopRangeM: 180, isLevelCrossing: true },
  { id: 't14-pn5', name: 'PN n°5 · Route de Saint-Germain', kind: 'INTERSECTION', distanceM: 4860, widthM: 9, loopRangeM: 185, isLevelCrossing: true },
  { id: 't14-pn6', name: 'PN n°6 · Route de Villiers', kind: 'INTERSECTION', distanceM: 7820, widthM: 9, loopRangeM: 185, isLevelCrossing: true },
  { id: 't14-pn7', name: 'PN n°7 · Avenue de Crécy', kind: 'INTERSECTION', distanceM: 8960, widthM: 10, loopRangeM: 180, isLevelCrossing: true },
];


const RAW_T14_SPEED_ZONES: SpeedZone[] = [
  { startS: -55, endS: 170, limitKmh: 40, label: 'Gare d’Esbly · Voie en impasse' },
  { startS: 170, endS: 680, limitKmh: 60, label: 'Courbe serrée Esbly · PN n°1' },
  { startS: 680, endS: 1320, limitKmh: 65, label: 'Rampe & Pont Canal de Chalifert' },
  { startS: 1320, endS: 2380, limitKmh: 85, label: 'Montry - Condé · Vallée' },
  { startS: 2380, endS: 3250, limitKmh: 65, label: 'Descente & Courbe Grand Morin' },
  { startS: 3250, endS: 3980, limitKmh: 80, label: 'Approche Couilly' },
  { startS: 3980, endS: 4620, limitKmh: 60, label: 'Traversée de Couilly - St-Germain - Quincy' },
  { startS: 4620, endS: 5180, limitKmh: 70, label: 'Courbe & Descente Vallée Grand Morin' },
  { startS: 5180, endS: 6820, limitKmh: 90, label: 'Viaduc A4 · Pont sur le Grand Morin' },
  { startS: 6820, endS: 7260, limitKmh: 75, label: 'Halte Villiers - Montbarbin' },
  { startS: 7260, endS: 8050, limitKmh: 90, label: 'Plaine briarde · Montée plateau' },
  { startS: 8050, endS: 8780, limitKmh: 70, label: 'Courbe du Bocage briard' },
  { startS: 8780, endS: 9420, limitKmh: 80, label: 'Descente vers Crécy' },
  { startS: 9420, endS: 9740, limitKmh: 60, label: 'Entrée Crécy-la-Chapelle' },
  { startS: 9740, endS: 9960, limitKmh: 40, label: 'Terminus Crécy · Heurtoir' },
];

const RAW_T14_SEGMENTS: TrackSegment[] = [
  { startS: -200, endS: 340, curvature: 0.0008, gradePerMille: 0, grassTrack: false, scenery: 'ESBLY_GARE_P' },
  { startS: 340, endS: 820, curvature: 0.0041, gradePerMille: -18, grassTrack: false, scenery: 'ESBLY_GARE_P' },
  { startS: 820, endS: 1280, curvature: -0.0022, gradePerMille: 22, grassTrack: false, scenery: 'CANAL_CHALIFERT' },
  { startS: 1280, endS: 1920, curvature: 0.0014, gradePerMille: 16, grassTrack: false, scenery: 'BRIE_VILLAGE' },
  { startS: 1920, endS: 2450, curvature: -0.0019, gradePerMille: -14, grassTrack: false, scenery: 'BRIE_VILLAGE' },
  { startS: 2450, endS: 3250, curvature: -0.0044, gradePerMille: -26, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 3250, endS: 3980, curvature: 0.0034, gradePerMille: 18, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 3980, endS: 4620, curvature: -0.0011, gradePerMille: 4, grassTrack: false, scenery: 'BRIE_VILLAGE' },
  { startS: 4620, endS: 5280, curvature: 0.0046, gradePerMille: -28, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 5280, endS: 5860, curvature: -0.0025, gradePerMille: 14, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 5860, endS: 6820, curvature: -0.0018, gradePerMille: 28, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 6820, endS: 7420, curvature: 0.0012, gradePerMille: 12, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 7420, endS: 8050, curvature: -0.0021, gradePerMille: 22, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 8050, endS: 8780, curvature: 0.0042, gradePerMille: -19, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 8780, endS: 9460, curvature: -0.0028, gradePerMille: -15, grassTrack: false, scenery: 'CRECY_HISTORIQUE' },
  { startS: 9460, endS: 10120, curvature: 0, gradePerMille: 0, grassTrack: false, scenery: 'CRECY_HISTORIQUE' },
];

const COUNTRY_CAR_COLORS = ['#E2E8F0', '#475569', '#1E3A8A', '#7F1D1D', '#365314', '#92400E'];

function makeLevelCrossingVehicles(idx: number): RoadVehicle[] {
  if (idx % 2 === 1) return [];
  return [
    {
      id: `t14-v-${idx}-a`,
      lane: 0,
      lateralPos: -22 - (idx % 3) * 6,
      speedMs: 12.5,
      maxSpeedMs: 14,
      lengthM: 4.3,
      color: COUNTRY_CAR_COLORS[idx % COUNTRY_CAR_COLORS.length],
      type: idx % 4 === 0 ? 'VAN' : 'SEDAN',
      braking: false,
      honkedAt: false,
    },
  ];
}

export interface BuiltT14Route {
  stations: RouteStation[];
  intersections: IntersectionState[];
  terminusSwitch: TerminusSwitchSignal | null;
  originSwitch: TerminusSwitchSignal | null;
  orlyDepotSignal: OrlyDepotSignal | null;
  signs: TrackSign[];
  speedZones: SpeedZone[];
  segments: TrackSegment[];
  structures: RailStructureLandmark[];
  routeLengthM: number;
  startS: number;
}

const T14_LEG_TRAVEL_SEC: Record<string, number> = {
  'esbly|montry-conde': 178,
  'montry-conde|couilly-saint-germain-quincy': 217,
  'couilly-saint-germain-quincy|villiers-montbarbin': 228,
  'villiers-montbarbin|crecy-la-chapelle': 246,
};

function getT14LegTravelSec(fromId: string, toId: string, distM: number): number {
  const keyA = `${fromId}|${toId}`;
  const keyB = `${toId}|${fromId}`;
  return T14_LEG_TRAVEL_SEC[keyA] ?? T14_LEG_TRAVEL_SEC[keyB] ?? Math.round(distM / 12.2 + 24);
}

export function buildT14RouteData(
  direction: Direction,
  startStationOrder = 0
): BuiltT14Route {
  const orderedDefs =
    direction === 'SOUTHBOUND' ? [...T14_STATIONS] : [...T14_STATIONS].reverse();

  const mapS = (southboundDist: number) =>
    direction === 'SOUTHBOUND'
      ? southboundDist
      : T14_TOTAL_LINE_LENGTH_M - southboundDist;

  // ~15 min de parcours commercial sur 9,9 km (calibré sur les vitesses 30/50/70/80, PN et arrêts)
  const initialDepSec = 15;
  let accumSec = initialDepSec;
  const stations: RouteStation[] = orderedDefs.map((def, idx) => {
    const s = mapS(def.distanceM);
    if (idx > 0) {
      const prevDef = orderedDefs[idx - 1];
      const prevS = mapS(prevDef.distanceM);
      const dist = Math.abs(s - prevS);
      const travelSec = getT14LegTravelSec(prevDef.id, def.id, dist);
      accumSec += (idx > 1 ? prevDef.dwellSeconds : 0) + travelSec;
    }
    return {
      id: def.id,
      order: idx + 1,
      name: def.name,
      city: def.city,
      s,
      connections: def.connections,
      platformSide: 'RIGHT',
      scenery: def.scenery,
      isExtension: false,
      scheduledArrivalSec: idx === 0 ? 0 : accumSec,
      scheduledDepartureSec: idx === 0 ? initialDepSec : accumSec + def.dwellSeconds,
      actualArrivalSec: idx === 0 ? 0 : null,
      actualDepartureSec: null,
      served: false,
      stopErrorM: null,
      dwellSeconds: def.dwellSeconds,
      crowdLevel: def.crowdLevel,
      platformPassengers: def.platformPassengers,
      oppositePlatformPassengers: def.platformPassengers,
      paxPer30Sec: def.paxPer30Sec,
      paxAccumTimerSec: (idx * 9.5) % 30,
      paxAccumOppTimerSec: ((idx + 2) * 9.5) % 30,
      lastServedSimSec: 0,
    };
  });

  const clampedStartIdx = Math.max(0, Math.min(stations.length - 2, startStationOrder));
  const startS = stations[clampedStartIdx].s;
  const baseSched = stations[clampedStartIdx].scheduledArrivalSec;
  for (let i = 0; i < stations.length; i++) {
    stations[i].scheduledArrivalSec -= baseSched;
    stations[i].scheduledDepartureSec =
      i === clampedStartIdx
        ? Math.max(10, stations[i].scheduledDepartureSec - baseSched)
        : stations[i].scheduledDepartureSec - baseSched;
    if (i < clampedStartIdx) {
      stations[i].served = true;
    }
  }

  const intersections: IntersectionState[] = RAW_T14_LEVEL_CROSSINGS.map((sig, idx) => {
    const s = mapS(sig.distanceM);
    return {
      id: sig.id,
      name: sig.name,
      kind: 'INTERSECTION' as const,
      s,
      widthM: sig.widthM,
      loopRangeM: sig.loopRangeM,
      minRoadGreenLeft: 1.4,
      isLevelCrossing: true,
      barrierCloseFrac: 0,
      phase: 'ROAD_GREEN' as const,
      phaseTimer: 8 + (idx % 4) * 2,
      tramActiveElapsed: 0,
      r17: 'HORIZONTAL' as const,
      sacDiamond: false,
      sacExclamation: false,
      sacBlinkPhase: 0,
      loopTriggered: false,
      clearanceTimeLeft: 0,
      vehicles: makeLevelCrossingVehicles(idx),
      pedestriansOffset: 0,
      spawnCooldown: 3.5 + (idx % 3) * 2,
      violationLogged: false,
    };
  }).sort((a, b) => a.s - b.s);

  const signs: TrackSign[] = [];
  stations.forEach((st, idx) => {
    if (idx > 0) {
      signs.push({
        id: `t14-stop-${st.id}`,
        s: st.s,
        kind: 'STOP_45M',
        label: '42m',
        lateralX: -1.75,
        faceDir: -1,
      });
    }
    if (idx < stations.length - 1) {
      signs.push({
        id: `t14-stop-${st.id}-rev`,
        s: st.s - 42,
        kind: 'STOP_45M',
        label: '42m',
        lateralX: -1.75,
        faceDir: 1,
      });
    }
  });

  // Panneaux S (Sifflet ferroviaire SNCF) placés avant chaque passage à niveau dans les 2 sens, hors emprise des quais et des signaux
  const isInsideT14Station = (sPos: number) =>
    stations.some((st) => sPos >= st.s - 62 && sPos <= st.s + 14);
  const isNearT14Signal = (sPos: number) =>
    intersections.some((ix) => Math.abs(sPos - ix.s) < ix.widthM * 0.5 + 18);

  const nudgeT14SignS = (rawS: number, dirSign: 1 | -1): number => {
    let sPos = rawS;
    for (let step = 0; step < 6; step++) {
      if (!isInsideT14Station(sPos) && !isNearT14Signal(sPos)) return sPos;
      sPos += dirSign * 22;
    }
    return sPos;
  };

  intersections.forEach((sig) => {
    if (sig.s > 130) {
      const sSb = nudgeT14SignS(sig.s - 120, -1);
      if (sSb > 20 && !isInsideT14Station(sSb)) {
        signs.push({
          id: `t14-sifflet-${sig.id}-sb`,
          s: sSb,
          kind: 'GONG',
          label: 'S',
          lateralX: 2.35,
          faceDir: -1,
        });
      }
    }
    if (sig.s < T14_TOTAL_LINE_LENGTH_M - 130) {
      const sNb = nudgeT14SignS(sig.s + 120, 1);
      if (sNb < T14_TOTAL_LINE_LENGTH_M - 20 && !isInsideT14Station(sNb)) {
        signs.push({
          id: `t14-sifflet-${sig.id}-nb`,
          s: sNb,
          kind: 'GONG',
          label: 'S',
          lateralX: -2.35,
          faceDir: 1,
        });
      }
    }
  });
  signs.sort((a, b) => a.s - b.s);

  const speedZones: SpeedZone[] = RAW_T14_SPEED_ZONES.map((z) => {
    const s1 = mapS(z.startS);
    const s2 = mapS(z.endS);
    return {
      startS: Math.min(s1, s2),
      endS: Math.max(s1, s2),
      limitKmh: z.limitKmh,
      label: z.label,
    };
  }).sort((a, b) => a.startS - b.startS);

  const segments: TrackSegment[] = RAW_T14_SEGMENTS.map((seg) => {
    const s1 = mapS(seg.startS);
    const s2 = mapS(seg.endS);
    return {
      startS: Math.min(s1, s2),
      endS: Math.max(s1, s2),
      curvature: direction === 'SOUTHBOUND' ? seg.curvature : -seg.curvature,
      gradePerMille: direction === 'SOUTHBOUND' ? seg.gradePerMille : -seg.gradePerMille,
      grassTrack: false,
      scenery: seg.scenery,
    };
  }).sort((a, b) => a.startS - b.startS);

  if (segments.length > 0) {
    segments[0].startS = Math.min(segments[0].startS, -240);
    segments[segments.length - 1].endS = Math.max(
      segments[segments.length - 1].endS,
      T14_TOTAL_LINE_LENGTH_M + 240
    );
  }

  return {
    stations,
    intersections,
    terminusSwitch: null,
    originSwitch: null,
    orlyDepotSignal: null,
    signs,
    speedZones,
    segments,
    structures: getT14StructuresForDirection(direction),
    routeLengthM: T14_TOTAL_LINE_LENGTH_M,
    startS,
  };
}

/**
 * Voie unique intégrale de bout en bout (0 m d'offset partout).
 * Un seul tramway sur la ligne, aucun 2e tramway fantôme.
 */
export function getT14OppositeTrackOffsetAt(
  _stations: RouteStation[],
  _s: number
): number {
  return 0;
}

/**
 * Cadencement officiel T14 : 15-20 min en heure de pointe, 30 min en heure creuse.
 */
export function getT14HeadwayMinutesAtHour(hour24: number): number {
  const h = ((hour24 % 24) + 24) % 24;
  if (h >= 6 && h < 9) return 15;
  if (h >= 16 && h < 20) return 20;
  return 30;
}
