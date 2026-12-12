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
    dwellSeconds: 18,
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
    dwellSeconds: 9,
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
    connections: ['Évitement'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'BRIE_VILLAGE',
    dwellSeconds: 14,
    crowdLevel: 'MEDIUM',
    platformPassengers: 5,
    paxPer30Sec: 0.55,
    announcementNote: 'Gare de croisement de la vallée du Grand Morin.',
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
    dwellSeconds: 8,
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
    dwellSeconds: 18,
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

const RAW_T14_BLOCK_SIGNALS: RawT14SignalDef[] = [
  { id: 't14-blk-1', name: 'Canton Canal de Chalifert', kind: 'SPACING_SWITCH', distanceM: 1210, widthM: 2, loopRangeM: 160 },
  { id: 't14-blk-couilly-n', name: 'Aiguille Nord · Évitement Couilly', kind: 'SPACING_SWITCH', distanceM: 4145, widthM: 2, loopRangeM: 110, hasSwitchIndicator: true },
  { id: 't14-blk-couilly-s', name: 'Aiguille Sud · Évitement Couilly', kind: 'SPACING_SWITCH', distanceM: 4455, widthM: 2, loopRangeM: 110, hasSwitchIndicator: true },
  { id: 't14-blk-2', name: 'Canton Grand Morin · A4', kind: 'SPACING_SWITCH', distanceM: 6320, widthM: 2, loopRangeM: 160 },
  { id: 't14-blk-3', name: 'Approche Crécy-la-Chapelle', kind: 'SPACING_SWITCH', distanceM: 9580, widthM: 2, loopRangeM: 120 },
];

const RAW_T14_SPEED_ZONES: SpeedZone[] = [
  { startS: -55, endS: 170, limitKmh: 30, label: 'Gare d’Esbly · Voie en impasse' },
  { startS: 170, endS: 1320, limitKmh: 50, label: 'Courbe Esbly & Pont Canal de Chalifert' },
  { startS: 1320, endS: 3980, limitKmh: 70, label: 'Montry - Condé · Vallée du Grand Morin' },
  { startS: 3980, endS: 4620, limitKmh: 40, label: 'Évitement Couilly - St-Germain - Quincy' },
  { startS: 4620, endS: 6820, limitKmh: 80, label: 'Grand Morin · Viaduc A4' },
  { startS: 6820, endS: 7260, limitKmh: 70, label: 'Halte Villiers - Montbarbin' },
  { startS: 7260, endS: 9420, limitKmh: 80, label: 'Plaine briarde vers Crécy' },
  { startS: 9420, endS: 9740, limitKmh: 45, label: 'Entrée Crécy-la-Chapelle' },
  { startS: 9740, endS: 9960, limitKmh: 30, label: 'Terminus Crécy · Heurtoir' },
];

const RAW_T14_SEGMENTS: TrackSegment[] = [
  { startS: -200, endS: 340, curvature: 0.0005, gradePerMille: 0, grassTrack: false, scenery: 'ESBLY_GARE_P' },
  { startS: 340, endS: 920, curvature: 0.0021, gradePerMille: -6, grassTrack: false, scenery: 'ESBLY_GARE_P' },
  { startS: 920, endS: 1620, curvature: -0.0011, gradePerMille: 4, grassTrack: false, scenery: 'CANAL_CHALIFERT' },
  { startS: 1620, endS: 2350, curvature: 0.0007, gradePerMille: 6, grassTrack: false, scenery: 'BRIE_VILLAGE' },
  { startS: 2350, endS: 3450, curvature: -0.0024, gradePerMille: -7, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 3450, endS: 4020, curvature: 0.0019, gradePerMille: 5, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 4020, endS: 4640, curvature: 0, gradePerMille: 0, grassTrack: false, scenery: 'BRIE_VILLAGE' },
  { startS: 4640, endS: 5750, curvature: 0.0026, gradePerMille: -8, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 5750, endS: 6820, curvature: -0.0016, gradePerMille: 9, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 6820, endS: 7520, curvature: 0.0006, gradePerMille: 4, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 7520, endS: 8780, curvature: 0.0018, gradePerMille: -5, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 8780, endS: 9460, curvature: -0.0012, gradePerMille: 3, grassTrack: false, scenery: 'CRECY_HISTORIQUE' },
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

  // ~13 min de parcours commercial sur 9,9 km (~45 km/h commercial incluant arrêts et PN)
  let accumSec = 0;
  const stations: RouteStation[] = orderedDefs.map((def, idx) => {
    const s = mapS(def.distanceM);
    if (idx > 0) {
      const prevS = mapS(orderedDefs[idx - 1].distanceM);
      const dist = Math.abs(s - prevS);
      const travelSec = Math.round(dist / 13.8 + 18);
      accumSec += orderedDefs[idx - 1].dwellSeconds + travelSec;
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
      scheduledDepartureSec: idx === 0 ? 12 : accumSec + def.dwellSeconds,
      actualArrivalSec: idx === 0 ? 0 : null,
      actualDepartureSec: null,
      served: false,
      stopErrorM: null,
      dwellSeconds: def.dwellSeconds,
      crowdLevel: def.crowdLevel,
      platformPassengers: def.platformPassengers,
      paxPer30Sec: def.paxPer30Sec,
      paxAccumTimerSec: (idx * 9.5) % 30,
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

  const rawSignals: RawT14SignalDef[] = [
    ...RAW_T14_LEVEL_CROSSINGS,
    ...RAW_T14_BLOCK_SIGNALS,
  ];

  const baseSignals: IntersectionState[] = rawSignals.map((sig, idx) => {
    const s = mapS(sig.distanceM);
    return {
      id: sig.id,
      name: sig.name,
      kind: sig.kind,
      s,
      widthM: sig.widthM,
      loopRangeM: sig.loopRangeM,
      minRoadGreenLeft: sig.isLevelCrossing ? 1.4 : 0.4,
      hasSwitchIndicator: sig.hasSwitchIndicator,
      isLevelCrossing: Boolean(sig.isLevelCrossing),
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
      vehicles: sig.isLevelCrossing ? makeLevelCrossingVehicles(idx) : [],
      pedestriansOffset: 0,
      spawnCooldown: 3.5 + (idx % 3) * 2,
      violationLogged: false,
    };
  });

  // Signaux ferroviaires d'entrée/sortie de gare (cantonnement voie unique + évitement Couilly)
  const stationSignals: IntersectionState[] = [];
  stations.forEach((st, idx) => {
    if (idx > 0) {
      stationSignals.push({
        id: `t14-in-${st.id}`,
        name: `Entrée ${st.name}`,
        kind: 'STATION_ENTRY',
        stationId: st.id,
        s: st.s - 68,
        widthM: 2,
        loopRangeM: 120,
        minRoadGreenLeft: 0.3,
        phase: 'ROAD_GREEN',
        phaseTimer: 10,
        tramActiveElapsed: 0,
        r17: 'HORIZONTAL',
        sacDiamond: false,
        sacExclamation: false,
        sacBlinkPhase: 0,
        loopTriggered: false,
        clearanceTimeLeft: 0,
        vehicles: [],
        pedestriansOffset: 0,
        spawnCooldown: 0,
        violationLogged: false,
      });
    }
    if (idx < stations.length - 1) {
      stationSignals.push({
        id: `t14-out-${st.id}`,
        name: `Départ ${st.name}`,
        kind: 'STATION_EXIT',
        stationId: st.id,
        s: st.s + 24,
        widthM: 2,
        loopRangeM: 32,
        minRoadGreenLeft: 0.8,
        phase: 'ROAD_GREEN',
        phaseTimer: 12,
        tramActiveElapsed: 0,
        r17: 'HORIZONTAL',
        sacDiamond: false,
        sacExclamation: false,
        sacBlinkPhase: 0,
        loopTriggered: false,
        clearanceTimeLeft: 0,
        vehicles: [],
        pedestriansOffset: 0,
        spawnCooldown: 0,
        violationLogged: false,
      });
    }
  });

  const intersections: IntersectionState[] = [...baseSignals, ...stationSignals].sort(
    (a, b) => a.s - b.s
  );

  const signs: TrackSign[] = [];
  stations.forEach((st, idx) => {
    if (idx > 0) {
      signs.push({
        id: `t14-stop-${st.id}`,
        s: st.s,
        kind: 'STOP_45M',
        label: '42m',
      });
    }
  });
  intersections.forEach((sig) => {
    if (sig.isLevelCrossing && sig.s > 80) {
      signs.push({
        id: `t14-sifflet-${sig.id}`,
        s: sig.s - 95,
        kind: 'GONG',
        label: 'S',
      });
    } else if (sig.hasSwitchIndicator && sig.s > 75) {
      signs.push({
        id: `t14-aig-${sig.id}`,
        s: sig.s - 55,
        kind: 'SWITCH_AHEAD',
        label: 'AIG',
      });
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
 * Voie unique sur presque toute la ligne (0 m d'offset),
 * avec évitement double voie uniquement autour de Couilly - Saint-Germain - Quincy (-3.6 m).
 */
export function getT14OppositeTrackOffsetAt(
  stations: RouteStation[],
  s: number
): number {
  const couilly = stations.find((st) => st.id === 'couilly-saint-germain-quincy');
  if (!couilly) return 0;
  const cS = couilly.s;
  const entryStart = cS - 125;
  const entryEnd = cS - 65;
  const exitStart = cS + 25;
  const exitEnd = cS + 85;
  if (s <= entryStart || s >= exitEnd) return 0;
  if (s >= entryEnd && s <= exitStart) return -3.6;
  if (s < entryEnd) {
    const t = (s - entryStart) / (entryEnd - entryStart);
    const smooth = t * t * (3 - 2 * t);
    return -3.6 * smooth;
  }
  const t = (exitEnd - s) / (exitEnd - exitStart);
  const smooth = t * t * (3 - 2 * t);
  return -3.6 * smooth;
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
