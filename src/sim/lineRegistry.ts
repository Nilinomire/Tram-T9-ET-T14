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
  T14_STATIONS,
  T14_TOTAL_LINE_LENGTH_M,
} from './t14LineData';
import {
  Direction,
  LineId,
  OrlyDepotSignal,
  RailStructureLandmark,
  RouteStation,
  SceneryTheme,
  SpeedZone,
  StationDef,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
  IntersectionState,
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
    routeLabel: "Place d'Italie ↔ Aéroport d'Orly T4",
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
    southboundLabel: "Vers Aéroport d'Orly T4",
    northboundLabel: "Vers Place d'Italie",
    southboundDestName: "Aéroport d'Orly T4",
    northboundDestName: "Place d'Italie",
  },
  T14: {
    id: 'T14',
    shortCode: 'T14',
    fullName: 'Tram-train T14 · Esbly – Crécy-la-Chapelle',
    routeLabel: 'Esbly ↔ Crécy-la-Chapelle',
    colorHex: '#00A88F',
    accentHex: '#2DD4BF',
    rollingStockName: 'Alstom Citadis Dualis U 53600 (42 m · 4 caisses)',
    rollingStockShort: 'Citadis Dualis · 42 m',
    tramLengthM: 42,
    moduleCount: 4,
    isSingleTrack: true,
    hasDepotAndTiroirs: false,
    totalLengthM: T14_TOTAL_LINE_LENGTH_M,
    lengthLabel: '9,9 km · 5 gares',
    topologyLabel: 'Voie unique intégrale · 7 Passages à niveau (PN)',
    defaultHeadwayMin: 30,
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
  routeLengthM: number;
  startS: number;
}

export function getLineConfig(lineId: LineId): LineConfig {
  return LINE_REGISTRY[lineId] ?? LINE_REGISTRY.T9;
}

export function buildRouteForLine(
  lineId: LineId,
  direction: Direction,
  startStationOrder = 0
): GenericBuiltRoute {
  if (lineId === 'T14') {
    return buildT14RouteData(direction, startStationOrder);
  }
  const t9 = buildT9RouteData(direction, startStationOrder);
  return {
    ...t9,
    structures: [],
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
  hour24: number
): number {
  if (lineId === 'T14') {
    return getT14HeadwayMinutesAtHour(hour24);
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
      return 'Gare d’Esbly · Correspondance Ligne P';
    case 'CANAL_CHALIFERT':
      return 'Canal de Meaux à Chalifert · Pont métallique';
    case 'VALLEE_GRAND_MORIN':
      return 'Vallée du Grand Morin · Voie unique';
    case 'BRIE_VILLAGE':
      return 'Bourg briard · Montry / Couilly';
    case 'CRECY_HISTORIQUE':
      return 'Crécy-la-Chapelle · Terminus historique';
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
};
