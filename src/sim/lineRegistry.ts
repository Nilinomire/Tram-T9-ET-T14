import {
  buildRouteData as buildT9RouteData,
  formatServiceClock,
  getHeadwayMinutesAtHour as getT9HeadwayMinutesAtHour,
  getOppositeTrackCenterOffsetAt as getT9OppositeTrackOffsetAt,
  getSceneryAt,
  getScheduledPositionAtTime,
  getScheduledTimeAtPosition,
  getSmoothCurvatureAt,
  getSpeedLimitAt,
  T9_STATIONS,
  TOTAL_LINE_LENGTH_M as T9_TOTAL_LINE_LENGTH_M,
  buildCurveLookup,
} from './t9LineData';
import {
  buildT14RouteData,
  getT14HeadwayMinutesAtHour,
  getT14OppositeTrackOffsetAt,
  T14_MISSION_META,
  T14_STATIONS,
  T14_TOTAL_LINE_LENGTH_M,
} from './t14LineData';
import {
  Direction,
  LineId,
  ManualSwitchFault,
  OrlyDepotSignal,
  PowerSectionZone,
  RailStructureLandmark,
  RouteStation,
  SceneryTheme,
  SpeedZone,
  StationDef,
  T14MissionCode,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
  IntersectionState,
  VoltageMode,
} from './types';

export interface LineConfig {
  id: LineId;
  shortCode: string;
  fullName: string;
  routeLabel: string;
  colorHex: string;
  accentHex: string;
  rollingStockName: string;
  rollingStockShort: string;
  tramLengthM: number;
  moduleCount: number;
  isSingleTrack: boolean;
  hasDepotAndTiroirs: boolean;
  totalLengthM: number;
  lengthLabel: string;
  topologyLabel: string;
  defaultHeadwayMin: number;
  stations: StationDef[];
  southboundLabel: string;
  northboundLabel: string;
  southboundDestName: string;
  northboundDestName: string;
}

export const LINE_REGISTRY: Record<LineId, LineConfig> = {
  T9: {
    id: 'T9',
    shortCode: 'T9',
    fullName: 'Tramway T9 · Paris – Orly',
    routeLabel: "Place d'Italie ↔ Aéroport d'Orly",
    colorHex: '#0066CC',
    accentHex: '#38BDF8',
    rollingStockName: 'Alstom Citadis 405 (45 m · 7 caisses)',
    rollingStockShort: 'Citadis 405 · 45 m',
    tramLengthM: 45,
    moduleCount: 7,
    isSingleTrack: false,
    hasDepotAndTiroirs: true,
    totalLengthM: T9_TOTAL_LINE_LENGTH_M,
    lengthLabel: '15,2 km · 27 stations',
    topologyLabel: 'Double voie urbaine (Porte de Choisy – Orly)',
    defaultHeadwayMin: 5,
    stations: T9_STATIONS,
    southboundLabel: "Vers Aéroport d'Orly",
    northboundLabel: "Vers Place d'Italie",
    southboundDestName: "Aéroport d'Orly",
    northboundDestName: "Place d'Italie",
  },
  T14: {
    id: 'T14',
    shortCode: 'T14',
    fullName: 'Tram-train T14 · Esbly – Crécy / Chessy',
    routeLabel: 'Crécy ↔ Esbly ↔ MLV – Chessy',
    colorHex: '#00A88F',
    accentHex: '#2DD4BF',
    rollingStockName: 'Alstom Citadis Dualis U 53600 (42 m · 4 caisses bi-mode)',
    rollingStockShort: 'Citadis Dualis · 25kV/750V',
    tramLengthM: 42,
    moduleCount: 4,
    isSingleTrack: true,
    hasDepotAndTiroirs: false,
    totalLengthM: T14_TOTAL_LINE_LENGTH_M,
    lengthLabel: '18,9 km · 10 gares (en Y)',
    topologyLabel: '25 kV Ferroviaire (évitement Couilly) & 750 V Urbain (Chessy)',
    defaultHeadwayMin: 15,
    stations: T14_STATIONS,
    southboundLabel: 'Vers Crécy-la-Chapelle',
    northboundLabel: 'Vers Esbly (Ligne P)',
    southboundDestName: 'Crécy-la-Chapelle',
    northboundDestName: 'Esbly',
  },
};

export interface GenericBuiltRoute {
  stations: RouteStation[];
  intersections: IntersectionState[];
  terminusSwitch: TerminusSwitchSignal | null;
  originSwitch: TerminusSwitchSignal | null;
  orlyDepotSignal: OrlyDepotSignal | null;
  signs: TrackSign[];
  speedZones: SpeedZone[];
  segments: TrackSegment[];
  structures: RailStructureLandmark[];
  powerSections?: PowerSectionZone[];
  manualSwitchFaults?: ManualSwitchFault[];
  initialVoltageMode?: VoltageMode;
  routeLengthM: number;
  startS: number;
}

export function getLineConfig(lineId: LineId): LineConfig {
  return LINE_REGISTRY[lineId] ?? LINE_REGISTRY.T9;
}

export function buildRouteForLine(
  lineId: LineId,
  direction: Direction,
  startStationOrder = 0,
  t14MissionCode: T14MissionCode = 'T14-A',
  t14ExpressMode = false
): GenericBuiltRoute {
  if (lineId === 'T14') {
    return buildT14RouteData(direction, startStationOrder, t14MissionCode, t14ExpressMode);
  }
  const t9 = buildT9RouteData(direction, startStationOrder);
  return {
    ...t9,
    structures: [],
    powerSections: [],
    manualSwitchFaults: [],
    initialVoltageMode: '750V',
  };
}

export function getOppositeTrackCenterOffsetForLine(
  lineId: LineId,
  stations: RouteStation[],
  s: number
): number {
  if (lineId === 'T14') {
    return getT14OppositeTrackOffsetAt(stations, s);
  }
  return getT9OppositeTrackOffsetAt(stations, s);
}

export function getHeadwayMinutesAtHourForLine(
  lineId: LineId,
  hour24: number,
  t14MissionCode: T14MissionCode = 'T14-A'
): number {
  if (lineId === 'T14') {
    return getT14HeadwayMinutesAtHour(hour24, t14MissionCode);
  }
  return getT9HeadwayMinutesAtHour(hour24);
}

export function getSceneryLabelForTheme(theme: SceneryTheme): string {
  switch (theme) {
    case 'PARIS_HAUSSMANN':
      return 'Boulevard urbain · Paris 13e';
    case 'PARIS_13E_DALLE':
      return 'Paris 13e · Olympiades & Av. de Choisy';
    case 'URBAN_RD5':
      return 'Avenue RD5 · Tissu urbain';
    case 'GREEN_AVENUE':
      return 'Plateforme engazonnée · Val-de-Marne';
    case 'AIRPORT_CORRIDOR':
      return "Corridor Aéroport d'Orly";
    case 'ESBLY_GARE_P':
      return 'Gare d’Esbly · Bifurcation & Ligne P';
    case 'CANAL_CHALIFERT':
      return 'Canal de Meaux à Chalifert · Passerelle';
    case 'VALLEE_GRAND_MORIN':
      return 'Vallée du Grand Morin · 25 kV';
    case 'BRIE_VILLAGE':
      return 'Bourg briard · Montry / Couilly';
    case 'FOREST_BRIE':
      return 'Forêt briarde · Section 25 kV';
    case 'CRECY_HISTORIQUE':
      return 'Crécy-la-Chapelle · Terminus Nord-Est';
    case 'SUBURBAN_AVENUE':
      return 'Avenue périurbaine · Site propre 750 V';
    case 'VAL_DEUROPE_MALL':
      return "Val d'Europe – Serris · Pôle commercial & RER A";
    case 'CHESSY_PARVIS':
      return 'Marne-la-Vallée – Chessy · Parvis RER A / TGV / Ouigo';
  }
}

export {
  buildCurveLookup,
  formatServiceClock,
  getSceneryAt,
  getScheduledPositionAtTime,
  getScheduledTimeAtPosition,
  getSmoothCurvatureAt,
  getSpeedLimitAt,
  T14_MISSION_META,
};
