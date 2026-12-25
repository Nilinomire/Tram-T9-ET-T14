import {
  Direction,
  IntersectionState,
  ManualSwitchFault,
  OrlyDepotSignal,
  PowerSectionZone,
  RailStructureLandmark,
  RoadVehicle,
  RouteStation,
  SignalKind,
  SpeedZone,
  StationDef,
  T14MissionCode,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
  VoltageMode,
} from './types';

// Branche 1 (Nord-Est — 25 kV Ferroviaire champêtre) : Esbly (0 m) -> Crécy-la-Chapelle (9 900 m)
export const T14_CRECY_BRANCH_LENGTH_M = 9900;
// Branche 2 (Sud-Ouest — 750 V Urbain/Périurbain moderne) : Esbly (0 m) -> Marne-la-Vallée – Chessy (9 000 m)
export const T14_CHESSY_BRANCH_LENGTH_M = 9000;
// Longueur de référence par défaut (rétrocompatibilité)
export const T14_TOTAL_LINE_LENGTH_M = 9900;

export const T14_ESBLY_STATION: StationDef = {
  id: 'esbly',
  index: 1,
  name: 'Esbly',
  city: 'Esbly',
  distanceM: 0,
  connections: ['Ligne P'],
  platformSideSouthbound: 'RIGHT',
  scenery: 'ESBLY_GARE_P',
  dwellSeconds: 34,
  crowdLevel: 'HIGH',
  platformPassengers: 9,
  paxPer30Sec: 0.95,
  announcementNote: 'Pôle de bifurcation T14. Correspondance Transilien ligne P (Paris-Est – Meaux).',
  branchId: 'HUB',
  voltageZone: '25kV',
  hasPassingLoop: true,
};

// Stations Branche 1 (Esbly -> Crécy-la-Chapelle, 9,9 km, 25 kV)
export const T14_CRECY_STATIONS: StationDef[] = [
  { ...T14_ESBLY_STATION },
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
    branchId: 'CRECY',
    voltageZone: '25kV',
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
    dwellSeconds: 28,
    crowdLevel: 'MEDIUM',
    platformPassengers: 5,
    paxPer30Sec: 0.55,
    announcementNote: 'Voie d’évitement et croisement T14. Halte de la vallée du Grand Morin.',
    branchId: 'CRECY',
    voltageZone: '25kV',
    hasPassingLoop: true,
  },
  {
    id: 'villiers-montbarbin',
    index: 4,
    name: 'Villiers - Montbarbin',
    city: 'Villiers-sur-Morin',
    distanceM: 7000,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'FOREST_BRIE',
    dwellSeconds: 20,
    crowdLevel: 'LOW',
    platformPassengers: 2,
    paxPer30Sec: 0.2,
    branchId: 'CRECY',
    voltageZone: '25kV',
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
    announcementNote: 'Terminus de la branche Nord-Est T14. Descente de tous les voyageurs.',
    branchId: 'CRECY',
    voltageZone: '25kV',
  },
];

// Stations Branche 2 (Esbly -> Marne-la-Vallée – Chessy, 9,0 km, 750 V)
export const T14_CHESSY_STATIONS: StationDef[] = [
  { ...T14_ESBLY_STATION, voltageZone: '750V' },
  {
    id: 'lesches-canal-chalifert',
    index: 2,
    name: 'Lesches - Canal de Chalifert',
    city: 'Lesches',
    distanceM: 1900,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'CANAL_CHALIFERT',
    dwellSeconds: 22,
    crowdLevel: 'MEDIUM',
    platformPassengers: 5,
    paxPer30Sec: 0.55,
    branchId: 'CHESSY',
    voltageZone: '750V',
  },
  {
    id: 'coupvray-chateau',
    index: 3,
    name: 'Coupvray - Château',
    city: 'Coupvray',
    distanceM: 3700,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'SUBURBAN_AVENUE',
    dwellSeconds: 24,
    crowdLevel: 'MEDIUM',
    platformPassengers: 6,
    paxPer30Sec: 0.65,
    branchId: 'CHESSY',
    voltageZone: '750V',
  },
  {
    id: 'chessy-bourg',
    index: 4,
    name: 'Chessy - Bourg',
    city: 'Chessy',
    distanceM: 5400,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'SUBURBAN_AVENUE',
    dwellSeconds: 24,
    crowdLevel: 'MEDIUM',
    platformPassengers: 7,
    paxPer30Sec: 0.78,
    branchId: 'CHESSY',
    voltageZone: '750V',
    hasTourists: true,
  },
  {
    id: 'val-deurope-serris',
    index: 5,
    name: "Val d'Europe - Serris",
    city: 'Serris',
    distanceM: 7200,
    connections: ['RER A'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'VAL_DEUROPE_MALL',
    dwellSeconds: 32,
    crowdLevel: 'HIGH',
    platformPassengers: 14,
    paxPer30Sec: 1.45,
    announcementNote: 'Centre commercial Val d’Europe. Correspondance RER ligne A.',
    branchId: 'CHESSY',
    voltageZone: '750V',
    hasTourists: true,
  },
  {
    id: 'marne-la-vallee-chessy',
    index: 6,
    name: 'Marne-la-Vallée – Chessy',
    city: 'Chessy',
    distanceM: 9000,
    connections: ['RER A', 'TGV', 'Ouigo'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'CHESSY_PARVIS',
    dwellSeconds: 36,
    crowdLevel: 'HIGH',
    platformPassengers: 18,
    paxPer30Sec: 1.85,
    announcementNote: 'Terminus Marne-la-Vallée – Chessy. Correspondances RER A, TGV et Ouigo.',
    branchId: 'CHESSY',
    voltageZone: '750V',
    hasTourists: true,
  },
];

// Export par défaut (rétrocompatibilité)
export const T14_STATIONS: StationDef[] = T14_CRECY_STATIONS;

export interface T14MissionMeta {
  code: T14MissionCode;
  label: string;
  routeLabel: string;
  southboundLabel: string;
  northboundLabel: string;
  southboundDest: string;
  northboundDest: string;
  voltageSummary: string;
  lengthKm: number;
  supportsExpress: boolean;
}

export const T14_MISSION_META: Record<T14MissionCode, T14MissionMeta> = {
  'T14-A': {
    code: 'T14-A',
    label: 'Branche Nord-Est · 25 kV',
    routeLabel: 'Esbly ↔ Crécy-la-Chapelle',
    southboundLabel: 'Vers Crécy-la-Chapelle',
    northboundLabel: 'Vers Esbly (Ligne P)',
    southboundDest: 'Crécy-la-Chapelle',
    northboundDest: 'Esbly',
    voltageSummary: '25 kV Ferroviaire',
    lengthKm: 9.9,
    supportsExpress: true,
  },
  'T14-B': {
    code: 'T14-B',
    label: 'Navette Sud-Ouest · 750 V',
    routeLabel: 'Esbly ↔ Marne-la-Vallée – Chessy',
    southboundLabel: 'Vers Marne-la-Vallée – Chessy',
    northboundLabel: 'Vers Esbly (Ligne P)',
    southboundDest: 'Marne-la-Vallée – Chessy',
    northboundDest: 'Esbly',
    voltageSummary: '750 V Urbain',
    lengthKm: 9.0,
    supportsExpress: false,
  },
  'T14-C': {
    code: 'T14-C',
    label: 'Mission Longue Bi-Mode · Y',
    routeLabel: 'Crécy-la-Chapelle ↔ Marne-la-Vallée – Chessy',
    southboundLabel: 'Crécy → Chessy (via Esbly)',
    northboundLabel: 'Chessy → Crécy (via Esbly)',
    southboundDest: 'Marne-la-Vallée – Chessy',
    northboundDest: 'Crécy-la-Chapelle',
    voltageSummary: '25 kV ↔ 750 V (Esbly)',
    lengthKm: 18.9,
    supportsExpress: false,
  },
};

export function getT14MissionStations(
  missionCode: T14MissionCode,
  direction: Direction
): { defs: StationDef[]; totalLengthM: number; esblyDistM: number } {
  if (missionCode === 'T14-B') {
    const base = T14_CHESSY_STATIONS;
    const total = T14_CHESSY_BRANCH_LENGTH_M;
    return {
      defs: direction === 'SOUTHBOUND' ? [...base] : [...base].reverse(),
      totalLengthM: total,
      esblyDistM: direction === 'SOUTHBOUND' ? 0 : total,
    };
  }
  if (missionCode === 'T14-C') {
    // Southbound = Crécy (0m) -> Esbly (9900m) -> Chessy (18900m)
    const crecyRev = [...T14_CRECY_STATIONS]
      .reverse()
      .slice(0, -1) // sans doublon Esbly
      .map((st, idx) => ({
        ...st,
        index: idx + 1,
        distanceM: T14_CRECY_BRANCH_LENGTH_M - st.distanceM,
      }));
    const chessyFwd = T14_CHESSY_STATIONS.map((st, idx) => ({
      ...st,
      index: crecyRev.length + idx + 1,
      distanceM: T14_CRECY_BRANCH_LENGTH_M + st.distanceM,
      voltageZone: st.id === 'esbly' ? ('25kV' as VoltageMode) : st.voltageZone,
    }));
    const full = [...crecyRev, ...chessyFwd];
    const total = T14_CRECY_BRANCH_LENGTH_M + T14_CHESSY_BRANCH_LENGTH_M;
    return {
      defs: direction === 'SOUTHBOUND' ? full : [...full].reverse(),
      totalLengthM: total,
      esblyDistM: direction === 'SOUTHBOUND' ? T14_CRECY_BRANCH_LENGTH_M : T14_CHESSY_BRANCH_LENGTH_M,
    };
  }
  // T14-A (default)
  const base = T14_CRECY_STATIONS;
  const total = T14_CRECY_BRANCH_LENGTH_M;
  return {
    defs: direction === 'SOUTHBOUND' ? [...base] : [...base].reverse(),
    totalLengthM: total,
    esblyDistM: direction === 'SOUTHBOUND' ? 0 : total,
  };
}

// Structures (ouvrages d'art & pôles majeurs)
const RAW_CRECY_STRUCTURES: RailStructureLandmark[] = [
  { id: 't14-line-p-esbly', kind: 'LINE_P_CORRIDOR', label: 'Voies Transilien Ligne P (Paris – Meaux)', startS: -180, endS: 320 },
  { id: 't14-canal-chalifert', kind: 'CANAL_BRIDGE', label: 'Pont métallique · Canal de Meaux à Chalifert', startS: 960, endS: 1085 },
  { id: 't14-d5d-viaduct', kind: 'D5D_VIADUCT', label: 'Viaduc routier D5D', startS: 2945, endS: 2980 },
  { id: 't14-a4-viaduct', kind: 'A4_VIADUCT', label: 'Viaduc Autoroute A4', startS: 5370, endS: 5422 },
  { id: 't14-morin-bridge', kind: 'MORIN_RIVER_BRIDGE', label: 'Pont sur le Grand Morin', startS: 5930, endS: 6045 },
];

const RAW_CHESSY_STRUCTURES: RailStructureLandmark[] = [
  { id: 't14-line-p-esbly-sw', kind: 'LINE_P_CORRIDOR', label: 'Bifurcation Esbly · Corresp. Ligne P', startS: -180, endS: 320 },
  { id: 't14-canal-lesches', kind: 'CANAL_BRIDGE', label: 'Passerelle · Canal de Chalifert (Lesches)', startS: 1420, endS: 1525 },
  { id: 't14-val-deurope-complex', kind: 'VAL_DEUROPE_COMPLEX', label: "Centre commercial Val d'Europe", startS: 6960, endS: 7420 },
  { id: 't14-chessy-plaza', kind: 'CHESSY_PLAZA', label: 'Parvis Gare RER A / TGV / Ouigo', startS: 8780, endS: 9120 },
];

export function getT14StructuresForDirection(direction: Direction): RailStructureLandmark[] {
  return mapStructures(RAW_CRECY_STRUCTURES, direction, T14_CRECY_BRANCH_LENGTH_M);
}

function mapStructures(
  raw: RailStructureLandmark[],
  direction: Direction,
  totalLen: number
): RailStructureLandmark[] {
  return raw
    .map((st) => {
      if (direction === 'SOUTHBOUND') return { ...st };
      const s1 = totalLen - st.startS;
      const s2 = totalLen - st.endS;
      return { ...st, startS: Math.min(s1, s2), endS: Math.max(s1, s2) };
    })
    .sort((a, b) => a.startS - b.startS);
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

const RAW_CRECY_LEVEL_CROSSINGS: RawT14SignalDef[] = [
  { id: 't14-pn1', name: 'PN n°1 · Sortie Esbly (D934)', kind: 'INTERSECTION', distanceM: 520, widthM: 10, loopRangeM: 185, isLevelCrossing: true },
  { id: 't14-pn2', name: 'PN n°2 · Rue de Condé (Montry)', kind: 'INTERSECTION', distanceM: 1490, widthM: 9, loopRangeM: 175, isLevelCrossing: true },
  { id: 't14-pn3', name: 'PN n°3 · Vallée du Grand Morin', kind: 'INTERSECTION', distanceM: 2420, widthM: 9, loopRangeM: 185, isLevelCrossing: true },
  { id: 't14-pn4', name: 'PN n°4 · Pont-aux-Dames (Couilly)', kind: 'INTERSECTION', distanceM: 3720, widthM: 10, loopRangeM: 180, isLevelCrossing: true },
  { id: 't14-pn5', name: 'PN n°5 · Route de Saint-Germain', kind: 'INTERSECTION', distanceM: 4860, widthM: 9, loopRangeM: 185, isLevelCrossing: true },
  { id: 't14-pn6', name: 'PN n°6 · Route de Villiers', kind: 'INTERSECTION', distanceM: 7820, widthM: 9, loopRangeM: 185, isLevelCrossing: true },
  { id: 't14-pn7', name: 'PN n°7 · Avenue de Crécy', kind: 'INTERSECTION', distanceM: 8960, widthM: 10, loopRangeM: 180, isLevelCrossing: true },
];

// Branche Chessy (750 V Urbain/Périurbain) : carrefours R17 et traversées piétonnes R25
const RAW_CHESSY_SIGNALS: RawT14SignalDef[] = [
  { id: 't14-ch-r17-1', name: 'Carrefour Lesches · D934', kind: 'INTERSECTION', distanceM: 1120, widthM: 12, loopRangeM: 95 },
  { id: 't14-ch-r25-1', name: 'Traversée piétonne · Canal Chalifert', kind: 'PEDESTRIAN_R25', distanceM: 2460, widthM: 6, loopRangeM: 85 },
  { id: 't14-ch-r17-2', name: 'Avenue de Coupvray', kind: 'INTERSECTION', distanceM: 3180, widthM: 12, loopRangeM: 95 },
  { id: 't14-ch-r17-3', name: 'Carrefour Chessy - Bourg', kind: 'INTERSECTION', distanceM: 4850, widthM: 12, loopRangeM: 95 },
  { id: 't14-ch-r25-2', name: "Parvis Val d'Europe · Piétons", kind: 'PEDESTRIAN_R25', distanceM: 6420, widthM: 8, loopRangeM: 90 },
  { id: 't14-ch-r17-4', name: "Cours du Danube · Val d'Europe", kind: 'INTERSECTION', distanceM: 7650, widthM: 14, loopRangeM: 100 },
  { id: 't14-ch-r25-3', name: 'Parvis RER A / TGV · Chessy', kind: 'PEDESTRIAN_R25', distanceM: 8420, widthM: 10, loopRangeM: 95 },
];

const RAW_CRECY_SPEED_ZONES: SpeedZone[] = [
  { startS: -55, endS: 170, limitKmh: 40, label: "Gare d’Esbly · Bifurcation bi-mode" },
  { startS: 170, endS: 680, limitKmh: 60, label: 'Courbe Esbly · PN n°1' },
  { startS: 680, endS: 1320, limitKmh: 70, label: 'Pont Canal de Chalifert (TIV 70)' },
  { startS: 1320, endS: 2380, limitKmh: 90, label: 'Montry - Condé · Section rapide 25 kV' },
  { startS: 2380, endS: 3250, limitKmh: 40, label: 'Zone dégradée · Courbe Grand Morin (40 km/h)' },
  { startS: 3250, endS: 3980, limitKmh: 80, label: 'Approche évitement Couilly' },
  { startS: 3980, endS: 4620, limitKmh: 60, label: 'Croisement Couilly - St-Germain - Quincy' },
  { startS: 4620, endS: 5180, limitKmh: 70, label: 'Courbe Vallée Grand Morin' },
  { startS: 5180, endS: 6820, limitKmh: 100, label: 'Viaduc A4 · Ligne droite 25 kV (TIV 100)' },
  { startS: 6820, endS: 7260, limitKmh: 75, label: 'Halte Villiers - Montbarbin' },
  { startS: 7260, endS: 8050, limitKmh: 95, label: 'Forêt briarde · Montée plateau' },
  { startS: 8050, endS: 8780, limitKmh: 70, label: 'Courbe du Bocage briard' },
  { startS: 8780, endS: 9420, limitKmh: 80, label: 'Descente vers Crécy' },
  { startS: 9420, endS: 9740, limitKmh: 60, label: 'Entrée Crécy-la-Chapelle' },
  { startS: 9740, endS: 9960, limitKmh: 40, label: 'Terminus Crécy · Heurtoir' },
];

const RAW_CHESSY_SPEED_ZONES: SpeedZone[] = [
  { startS: -55, endS: 190, limitKmh: 40, label: 'Esbly · Sectionnement 750 V' },
  { startS: 190, endS: 1650, limitKmh: 60, label: 'Sortie Esbly · Lesches' },
  { startS: 1650, endS: 3420, limitKmh: 70, label: 'Site propre gazonné · Coupvray' },
  { startS: 3420, endS: 5100, limitKmh: 65, label: 'Avenue périurbaine · Chessy' },
  { startS: 5100, endS: 6880, limitKmh: 60, label: "Approche Val d'Europe · R17/R25" },
  { startS: 6880, endS: 7750, limitKmh: 45, label: "Zone commerciale Val d'Europe" },
  { startS: 7750, endS: 8680, limitKmh: 55, label: 'Boulevard du Grand Fossé' },
  { startS: 8680, endS: 9080, limitKmh: 35, label: 'Parvis Marne-la-Vallée – Chessy' },
];

const RAW_CRECY_SEGMENTS: TrackSegment[] = [
  { startS: -200, endS: 340, curvature: 0.0008, gradePerMille: 0, grassTrack: false, scenery: 'ESBLY_GARE_P' },
  { startS: 340, endS: 820, curvature: 0.0041, gradePerMille: -18, grassTrack: false, scenery: 'ESBLY_GARE_P' },
  { startS: 820, endS: 1280, curvature: -0.0022, gradePerMille: 22, grassTrack: false, scenery: 'CANAL_CHALIFERT' },
  { startS: 1280, endS: 1920, curvature: 0.0014, gradePerMille: 16, grassTrack: false, scenery: 'BRIE_VILLAGE' },
  { startS: 1920, endS: 2450, curvature: -0.0019, gradePerMille: -14, grassTrack: false, scenery: 'BRIE_VILLAGE' },
  { startS: 2450, endS: 3250, curvature: -0.0044, gradePerMille: -26, grassTrack: false, scenery: 'FOREST_BRIE' },
  { startS: 3250, endS: 3980, curvature: 0.0034, gradePerMille: 18, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 3980, endS: 4620, curvature: -0.0011, gradePerMille: 4, grassTrack: false, scenery: 'BRIE_VILLAGE' },
  { startS: 4620, endS: 5280, curvature: 0.0046, gradePerMille: -28, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 5280, endS: 5860, curvature: -0.0025, gradePerMille: 14, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 5860, endS: 6820, curvature: -0.0018, gradePerMille: 28, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 6820, endS: 7420, curvature: 0.0012, gradePerMille: 12, grassTrack: false, scenery: 'FOREST_BRIE' },
  { startS: 7420, endS: 8050, curvature: -0.0021, gradePerMille: 22, grassTrack: false, scenery: 'FOREST_BRIE' },
  { startS: 8050, endS: 8780, curvature: 0.0042, gradePerMille: -19, grassTrack: false, scenery: 'VALLEE_GRAND_MORIN' },
  { startS: 8780, endS: 9460, curvature: -0.0028, gradePerMille: -15, grassTrack: false, scenery: 'CRECY_HISTORIQUE' },
  { startS: 9460, endS: 10120, curvature: 0, gradePerMille: 0, grassTrack: false, scenery: 'CRECY_HISTORIQUE' },
];

const RAW_CHESSY_SEGMENTS: TrackSegment[] = [
  { startS: -200, endS: 420, curvature: -0.0011, gradePerMille: 0, grassTrack: false, scenery: 'ESBLY_GARE_P' },
  { startS: 420, endS: 1400, curvature: 0.0018, gradePerMille: 8, grassTrack: true, scenery: 'SUBURBAN_AVENUE' },
  { startS: 1400, endS: 2350, curvature: -0.0012, gradePerMille: 10, grassTrack: true, scenery: 'CANAL_CHALIFERT' },
  { startS: 2350, endS: 4100, curvature: 0.0015, gradePerMille: 6, grassTrack: true, scenery: 'SUBURBAN_AVENUE' },
  { startS: 4100, endS: 5900, curvature: -0.0016, gradePerMille: -8, grassTrack: true, scenery: 'SUBURBAN_AVENUE' },
  { startS: 5900, endS: 6850, curvature: 0.0009, gradePerMille: 0, grassTrack: false, scenery: 'SUBURBAN_AVENUE' },
  { startS: 6850, endS: 7850, curvature: -0.0006, gradePerMille: 0, grassTrack: false, scenery: 'VAL_DEUROPE_MALL' },
  { startS: 7850, endS: 8650, curvature: 0.0014, gradePerMille: -4, grassTrack: true, scenery: 'SUBURBAN_AVENUE' },
  { startS: 8650, endS: 9220, curvature: 0, gradePerMille: 0, grassTrack: false, scenery: 'CHESSY_PARVIS' },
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
  powerSections: PowerSectionZone[];
  manualSwitchFaults: ManualSwitchFault[];
  routeLengthM: number;
  startS: number;
  initialVoltageMode: VoltageMode;
}

const T14_LEG_TRAVEL_SEC: Record<string, number> = {
  'esbly|montry-conde': 168,
  'montry-conde|couilly-saint-germain-quincy': 210,
  'couilly-saint-germain-quincy|villiers-montbarbin': 218,
  'villiers-montbarbin|crecy-la-chapelle': 234,
  'esbly|lesches-canal-chalifert': 165,
  'lesches-canal-chalifert|coupvray-chateau': 152,
  'coupvray-chateau|chessy-bourg': 148,
  'chessy-bourg|val-deurope-serris': 168,
  'val-deurope-serris|marne-la-vallee-chessy': 176,
};

function getT14LegTravelSec(fromId: string, toId: string, distM: number): number {
  return (
    T14_LEG_TRAVEL_SEC[`${fromId}|${toId}`] ??
    T14_LEG_TRAVEL_SEC[`${toId}|${fromId}`] ??
    Math.round(distM / 12.2 + 24)
  );
}

export function buildT14RouteData(
  direction: Direction,
  startStationOrder = 0,
  missionCode: T14MissionCode = 'T14-A',
  expressMode = false
): BuiltT14Route {
  const { defs: orderedDefs, totalLengthM, esblyDistM } = getT14MissionStations(
    missionCode,
    direction
  );

  // Calcul des coordonnées S selon la mission (T14-A / T14-B / T14-C)
  const mapBranchS = (branchId: 'CRECY' | 'CHESSY', branchDistM: number): number => {
    if (missionCode === 'T14-A') {
      return direction === 'SOUTHBOUND' ? branchDistM : totalLengthM - branchDistM;
    }
    if (missionCode === 'T14-B') {
      return direction === 'SOUTHBOUND' ? branchDistM : totalLengthM - branchDistM;
    }
    // T14-C : Crécy (0..9900) <-> Esbly (9900) <-> Chessy (9900..18900)
    const sbPos =
      branchId === 'CRECY'
        ? T14_CRECY_BRANCH_LENGTH_M - branchDistM
        : T14_CRECY_BRANCH_LENGTH_M + branchDistM;
    return direction === 'SOUTHBOUND' ? sbPos : totalLengthM - sbPos;
  };

  const initialDepSec = 15;
  let accumSec = initialDepSec;
  const stations: RouteStation[] = orderedDefs.map((def, idx) => {
    const s =
      missionCode === 'T14-C'
        ? direction === 'SOUTHBOUND'
          ? def.distanceM
          : totalLengthM - def.distanceM
        : direction === 'SOUTHBOUND'
          ? def.distanceM
          : totalLengthM - def.distanceM;

    if (idx > 0) {
      const prevDef = orderedDefs[idx - 1];
      const prevS =
        direction === 'SOUTHBOUND' ? prevDef.distanceM : totalLengthM - prevDef.distanceM;
      const dist = Math.abs(s - prevS);
      const travelSec = getT14LegTravelSec(prevDef.id, def.id, dist);
      accumSec += (idx > 1 ? prevDef.dwellSeconds : 0) + travelSec;
    }

    const isSkippedExpress =
      missionCode === 'T14-A' &&
      expressMode &&
      (def.id === 'montry-conde' || def.id === 'villiers-montbarbin');

    const pmrChanceSeed = Math.abs(Math.sin((idx + 1) * 12.9898 + (missionCode === 'T14-B' ? 4.2 : 1.7)));
    const pmrWaiting =
      !isSkippedExpress &&
      idx > 0 &&
      idx < orderedDefs.length - 1 &&
      (def.id === 'esbly' ||
        def.id === 'val-deurope-serris' ||
        def.id === 'couilly-saint-germain-quincy' ||
        pmrChanceSeed > 0.72);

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
      served: isSkippedExpress,
      stopErrorM: null,
      dwellSeconds: def.dwellSeconds,
      crowdLevel: def.crowdLevel,
      platformPassengers: def.platformPassengers,
      oppositePlatformPassengers: def.platformPassengers,
      paxPer30Sec: def.paxPer30Sec,
      paxAccumTimerSec: (idx * 9.5) % 30,
      paxAccumOppTimerSec: ((idx + 2) * 9.5) % 30,
      lastServedSimSec: 0,
      branchId: def.branchId,
      voltageZone: def.voltageZone,
      hasTourists: def.hasTourists,
      hasPassingLoop: def.hasPassingLoop,
      pmrWaiting,
      pmrBoardedThisStop: false,
      isSkippedExpress,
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

  // Intersections & Passages à niveau (SAL sur Crécy, R17/R25 sur Chessy)
  const rawIntersections: IntersectionState[] = [];
  const pushSignals = (
    defs: RawT14SignalDef[],
    branchId: 'CRECY' | 'CHESSY'
  ) => {
    defs.forEach((sig, idx) => {
      const s = mapBranchS(branchId, sig.distanceM);
      rawIntersections.push({
        id: sig.id,
        name: sig.name,
        kind: sig.kind,
        s,
        widthM: sig.widthM,
        loopRangeM: sig.loopRangeM,
        minRoadGreenLeft: sig.isLevelCrossing ? 1.4 : 2.0,
        isLevelCrossing: sig.isLevelCrossing,
        barrierCloseFrac: sig.isLevelCrossing ? 0 : undefined,
        phase: 'ROAD_GREEN',
        phaseTimer: 8 + (idx % 4) * 2,
        tramActiveElapsed: 0,
        r17: 'HORIZONTAL',
        sacDiamond: false,
        sacExclamation: false,
        sacBlinkPhase: 0,
        loopTriggered: false,
        clearanceTimeLeft: 0,
        vehicles: sig.isLevelCrossing ? makeLevelCrossingVehicles(idx) : [],
        pedestriansOffset: 0,
        spawnCooldown: 3.5 + (idx % 3) * 2,
        violationLogged: false,
      });
    });
  };
  if (missionCode === 'T14-A' || missionCode === 'T14-C') {
    pushSignals(RAW_CRECY_LEVEL_CROSSINGS, 'CRECY');
  }
  if (missionCode === 'T14-B' || missionCode === 'T14-C') {
    pushSignals(RAW_CHESSY_SIGNALS, 'CHESSY');
  }
  const intersections = rawIntersections.sort((a, b) => a.s - b.s);

  // Zones de vitesse
  const mapZones = (raw: SpeedZone[], branchId: 'CRECY' | 'CHESSY'): SpeedZone[] =>
    raw.map((z) => {
      const s1 = mapBranchS(branchId, z.startS);
      const s2 = mapBranchS(branchId, z.endS);
      return {
        startS: Math.min(s1, s2),
        endS: Math.max(s1, s2),
        limitKmh: z.limitKmh,
        label: z.label,
      };
    });

  const speedZones: SpeedZone[] = [];
  if (missionCode === 'T14-A' || missionCode === 'T14-C') {
    speedZones.push(...mapZones(RAW_CRECY_SPEED_ZONES, 'CRECY'));
  }
  if (missionCode === 'T14-B' || missionCode === 'T14-C') {
    speedZones.push(...mapZones(RAW_CHESSY_SPEED_ZONES, 'CHESSY'));
  }
  speedZones.sort((a, b) => a.startS - b.startS);

  // Segments de voie & décors
  const mapSegments = (raw: TrackSegment[], branchId: 'CRECY' | 'CHESSY'): TrackSegment[] => {
    const flip =
      (branchId === 'CRECY' && ((missionCode === 'T14-A' && direction === 'NORTHBOUND') || (missionCode === 'T14-C' && direction === 'SOUTHBOUND'))) ||
      (branchId === 'CHESSY' && direction === 'NORTHBOUND');
    return raw.map((seg) => {
      const s1 = mapBranchS(branchId, seg.startS);
      const s2 = mapBranchS(branchId, seg.endS);
      return {
        startS: Math.min(s1, s2),
        endS: Math.max(s1, s2),
        curvature: flip ? -seg.curvature : seg.curvature,
        gradePerMille: flip ? -seg.gradePerMille : seg.gradePerMille,
        grassTrack: seg.grassTrack,
        scenery: seg.scenery,
      };
    });
  };
  const segments: TrackSegment[] = [];
  if (missionCode === 'T14-A' || missionCode === 'T14-C') {
    segments.push(...mapSegments(RAW_CRECY_SEGMENTS, 'CRECY'));
  }
  if (missionCode === 'T14-B' || missionCode === 'T14-C') {
    segments.push(...mapSegments(RAW_CHESSY_SEGMENTS, 'CHESSY'));
  }
  segments.sort((a, b) => a.startS - b.startS);
  if (segments.length > 0) {
    segments[0].startS = Math.min(segments[0].startS, -240);
    segments[segments.length - 1].endS = Math.max(segments[segments.length - 1].endS, totalLengthM + 240);
  }

  // Ouvrages d'art & complexes majeurs
  const mapStructBranch = (raw: RailStructureLandmark[], branchId: 'CRECY' | 'CHESSY') =>
    raw.map((st) => {
      const s1 = mapBranchS(branchId, st.startS);
      const s2 = mapBranchS(branchId, st.endS);
      return { ...st, startS: Math.min(s1, s2), endS: Math.max(s1, s2) };
    });
  const structures: RailStructureLandmark[] = [];
  if (missionCode === 'T14-A' || missionCode === 'T14-C') {
    structures.push(...mapStructBranch(RAW_CRECY_STRUCTURES, 'CRECY'));
  }
  if (missionCode === 'T14-B' || missionCode === 'T14-C') {
    structures.push(...mapStructBranch(RAW_CHESSY_STRUCTURES, 'CHESSY'));
  }
  structures.sort((a, b) => a.startS - b.startS);

  // Zones de sectionnement électrique (SPT) & Changement de tension 25kV ↔ 750V à Esbly
  const powerSections: PowerSectionZone[] = [];
  if (missionCode === 'T14-C') {
    const fromV: VoltageMode = direction === 'SOUTHBOUND' ? '25kV' : '750V';
    const toV: VoltageMode = direction === 'SOUTHBOUND' ? '750V' : '25kV';
    powerSections.push({
      id: 't14-esbly-changeover',
      kind: 'CHANGEOVER_25KV_750V',
      startS: esblyDistM + 65,
      endS: esblyDistM + 115,
      signS: esblyDistM + 58,
      fromVoltage: fromV,
      toVoltage: toV,
      label: `Esbly · Changement ${fromV} → ${toV}`,
    });
  } else if (missionCode === 'T14-B') {
    powerSections.push({
      id: 't14-esbly-750-start',
      kind: 'SECTIONING_SPT',
      startS: Math.min(totalLengthM - 180, esblyDistM + (direction === 'SOUTHBOUND' ? 140 : -180)),
      endS: Math.min(totalLengthM - 140, esblyDistM + (direction === 'SOUTHBOUND' ? 180 : -140)),
      signS: Math.min(totalLengthM - 190, esblyDistM + (direction === 'SOUTHBOUND' ? 132 : -188)),
      fromVoltage: '750V',
      toVoltage: '750V',
      label: 'Sortie Esbly · Coupure LAC',
    });
  }
  if (missionCode === 'T14-A' || missionCode === 'T14-C') {
    const spt1 = mapBranchS('CRECY', 2840);
    const spt2 = mapBranchS('CRECY', 6320);
    powerSections.push(
      {
        id: 't14-spt-morin-1',
        kind: 'SECTIONING_SPT',
        startS: spt1 - 18,
        endS: spt1 + 18,
        signS: spt1 - 24,
        fromVoltage: '25kV',
        toVoltage: '25kV',
        label: 'SPT Vallée du Grand Morin',
      },
      {
        id: 't14-spt-morin-2',
        kind: 'SECTIONING_SPT',
        startS: spt2 - 18,
        endS: spt2 + 18,
        signS: spt2 - 24,
        fromVoltage: '25kV',
        toVoltage: '25kV',
        label: 'SPT Viaduc A4 / Villiers',
      }
    );
  }
  if (missionCode === 'T14-B' || missionCode === 'T14-C') {
    const sptCh1 = mapBranchS('CHESSY', 4280);
    powerSections.push({
      id: 't14-spt-chessy-1',
      kind: 'SECTIONING_SPT',
      startS: sptCh1 - 18,
      endS: sptCh1 + 18,
      signS: sptCh1 - 24,
      fromVoltage: '750V',
      toVoltage: '750V',
      label: 'SPT Coupvray / Chessy-Bourg',
    });
  }
  powerSections.sort((a, b) => a.startS - b.startS);

  // Panneaux de voie (repères 42m, panneaux S, sectionnements SPT, changement de tension, signaux SNCF TIV/Avert)
  const signs: TrackSign[] = [];
  stations.forEach((st, idx) => {
    if (st.isSkippedExpress) return;
    if (idx > 0) {
      signs.push({ id: `t14-stop-${st.id}`, s: st.s, kind: 'STOP_45M', label: '42m', lateralX: -1.75, faceDir: -1 });
    }
    if (idx < stations.length - 1) {
      signs.push({ id: `t14-stop-${st.id}-rev`, s: st.s - 42, kind: 'STOP_45M', label: '42m', lateralX: -1.75, faceDir: 1 });
    }
  });

  powerSections.forEach((ps) => {
    signs.push({
      id: `sign-${ps.id}`,
      s: ps.signS,
      kind: ps.kind === 'CHANGEOVER_25KV_750V' ? 'VOLTAGE_CHANGE' : 'SPT_CUT',
      label: ps.kind === 'CHANGEOVER_25KV_750V' ? `${ps.fromVoltage}→${ps.toVoltage}` : 'SPT',
      lateralX: 2.55,
      faceDir: -1,
    });
  });

  // Signaux SNCF TIV / Avertissement sur branche Crécy 25 kV
  if (missionCode === 'T14-A' || missionCode === 'T14-C') {
    const tivPositions = [
      { distM: 640, label: '70', kind: 'TIV_LIMIT' as const },
      { distM: 2320, label: '40', kind: 'TIV_LIMIT' as const },
      { distM: 3820, label: '60', kind: 'SNCF_AVERT' as const },
      { distM: 5120, label: '100', kind: 'TIV_LIMIT' as const },
      { distM: 9360, label: '60', kind: 'SNCF_AVERT' as const },
    ];
    for (const tp of tivPositions) {
      signs.push({
        id: `t14-sncf-${tp.distM}`,
        s: mapBranchS('CRECY', tp.distM),
        kind: tp.kind,
        label: tp.label,
        lateralX: 2.65,
        faceDir: -1,
      });
    }
  }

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
  intersections
    .filter((ix) => ix.isLevelCrossing)
    .forEach((sig) => {
      if (sig.s > 130) {
        const sSb = nudgeT14SignS(sig.s - 120, -1);
        if (sSb > 20 && !isInsideT14Station(sSb)) {
          signs.push({ id: `t14-sifflet-${sig.id}-sb`, s: sSb, kind: 'GONG', label: 'S', lateralX: 2.35, faceDir: -1 });
        }
      }
      if (sig.s < totalLengthM - 130) {
        const sNb = nudgeT14SignS(sig.s + 120, 1);
        if (sNb < totalLengthM - 20 && !isInsideT14Station(sNb)) {
          signs.push({ id: `t14-sifflet-${sig.id}-nb`, s: sNb, kind: 'GONG', label: 'S', lateralX: -2.35, faceDir: 1 });
        }
      }
    });
  signs.sort((a, b) => a.s - b.s);

  // Aiguillages manuels (bifurcation Esbly + évitement Couilly)
  const manualSwitchFaults: ManualSwitchFault[] = [
    {
      id: 'sw-esbly-bif',
      name: 'Aiguillage bifurcation Esbly',
      s: Math.min(totalLengthM - 100, Math.max(85, esblyDistM + (esblyDistM === 0 ? 115 : -115))),
      lateralX: 2.2,
      stationId: 'esbly',
      targetBranch: missionCode === 'T14-B' ? 'CHESSY' : missionCode === 'T14-C' ? (direction === 'SOUTHBOUND' ? 'CHESSY' : 'CRECY') : 'CRECY',
      state: 'NORMAL',
    },
  ];
  if (missionCode === 'T14-A' || missionCode === 'T14-C') {
    const couillyS = mapBranchS('CRECY', 4155);
    manualSwitchFaults.push({
      id: 'sw-couilly-loop',
      name: 'Aiguillage évitement Couilly',
      s: couillyS,
      lateralX: 2.2,
      stationId: 'couilly-saint-germain-quincy',
      targetBranch: 'CRECY',
      state: 'NORMAL',
    });
  }

  const initialVoltageMode: VoltageMode =
    missionCode === 'T14-B'
      ? '750V'
      : missionCode === 'T14-C' && direction === 'NORTHBOUND'
        ? '750V'
        : '25kV';

  return {
    stations,
    intersections,
    terminusSwitch: null,
    originSwitch: null,
    orlyDepotSignal: null,
    signs,
    speedZones,
    segments,
    structures,
    powerSections,
    manualSwitchFaults,
    routeLengthM: totalLengthM,
    startS,
    initialVoltageMode,
  };
}

/**
 * Calcule l'écartement de la voie opposée (-3.6 m en double voie / évitement, 0 m en voie unique) :
 * - Branche Chessy (750 V) : double voie moderne continue (-3.6 m).
 * - Branche Crécy (25 kV) : voie unique (0 m), SAUF à l'évitement de Couilly - St-Germain - Quincy
 *   et au pôle de bifurcation d'Esbly (-3.6 m avec raccordement progressif).
 */
export function getT14OppositeTrackOffsetAt(
  stations: RouteStation[],
  s: number
): number {
  for (const st of stations) {
    // Branche Chessy : double voie moderne sur tout le tronçon urbain
    if (st.branchId === 'CHESSY') {
      const esbly = stations.find((x) => x.id === 'esbly');
      if (!esbly) return -3.6;
      const chessyEnd = stations
        .filter((x) => x.branchId === 'CHESSY')
        .reduce((acc, cur) => (Math.abs(cur.s - esbly.s) > Math.abs(acc.s - esbly.s) ? cur : acc), st);
      const minC = Math.min(esbly.s, chessyEnd.s);
      const maxC = Math.max(esbly.s, chessyEnd.s);
      if (s >= minC - 120 && s <= maxC + 120) {
        return -3.6;
      }
      break;
    }
  }

  // Évitement de croisement à Couilly - St-Germain - Quincy et gare d'Esbly
  for (const st of stations) {
    if (!st.hasPassingLoop) continue;
    const halfCore = st.id === 'esbly' ? 95 : 105;
    const ramp = 55;
    const dist = Math.abs(s - st.s);
    if (dist <= halfCore) return -3.6;
    if (dist < halfCore + ramp) {
      const t = 1 - (dist - halfCore) / ramp;
      const smooth = t * t * (3 - 2 * t);
      return -3.6 * smooth;
    }
  }
  return 0;
}

/**
 * Cadencement officiel T14 : 10-15 min en heure de pointe, 20-30 min en heure creuse.
 */
export function getT14HeadwayMinutesAtHour(
  hour24: number,
  missionCode: T14MissionCode = 'T14-A'
): number {
  const h = ((hour24 % 24) + 24) % 24;
  if (missionCode === 'T14-B') {
    if ((h >= 6.5 && h < 9.5) || (h >= 16 && h < 20.5)) return 8;
    return 15;
  }
  if (h >= 6 && h < 9) return 15;
  if (h >= 16 && h < 20) return 20;
  return 30;
}
