import {
  Direction,
  IntersectionState,
  OrlyDepotSignal,
  RoadVehicle,
  RouteStation,
  SceneryTheme,
  SignalKind,
  SpeedZone,
  StationDef,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
} from './types';

/**
 * Données réelles des 19 stations de la ligne T9 d'Île-de-France (Porte de Choisy -> Orly - Gaston Viens),
 * prolongées au nord de 5 stations dans Paris 13e jusqu'à Place d'Italie (boucle Olympiades / M7 / M14)
 * et au sud de 3 stations vers l'Aéroport d'Orly (total : 27 stations, 15 190 m).
 */
export const NORTH_EXTENSION_M = 2350;

export const PROVISIONAL_CROSSOVER_STATION_IDS = [
  'porte-de-choisy',
  'mairie-de-vitry',
  'rouget-de-lisle',
  'les-saules',
] as const;

const BASE_T9_STATIONS: StationDef[] = [
  {
    id: 'place-ditalie',
    index: 1,
    name: "Place d'Italie",
    city: 'Paris 13e',
    distanceM: 0,
    connections: ['M5', 'M6', 'M7'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'PARIS_HAUSSMANN',
    isExtension: true,
    dwellSeconds: 26,
    crowdLevel: 'HIGH',
    platformPassengers: 54,
    paxPer30Sec: 13.0,
    announcementNote: "Correspondance métro lignes 5, 6 et 7.",
  },
  {
    id: 'place-jeanne-darc',
    index: 2,
    name: "Place Jeanne-d'Arc · Nationale",
    city: 'Paris 13e',
    distanceM: 480,
    connections: ['M6'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'PARIS_HAUSSMANN',
    isExtension: true,
    dwellSeconds: 16,
    crowdLevel: 'MEDIUM',
    platformPassengers: 22,
    paxPer30Sec: 5.0,
  },
  {
    id: 'olympiades',
    index: 3,
    name: 'Olympiades · Rue de Tolbiac',
    city: 'Paris 13e',
    distanceM: 960,
    connections: ['M14'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'PARIS_13E_DALLE',
    isExtension: true,
    dwellSeconds: 22,
    crowdLevel: 'HIGH',
    platformPassengers: 44,
    paxPer30Sec: 10.2,
    announcementNote: "Quartier des Olympiades et avenue d'Ivry.",
  },
  {
    id: 'tolbiac-av-choisy',
    index: 4,
    name: 'Tolbiac · Avenue de Choisy',
    city: 'Paris 13e',
    distanceM: 1440,
    connections: ['M7'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'PARIS_13E_DALLE',
    isExtension: true,
    dwellSeconds: 19,
    crowdLevel: 'HIGH',
    platformPassengers: 38,
    paxPer30Sec: 8.6,
  },
  {
    id: 'maison-blanche',
    index: 5,
    name: 'Maison Blanche · Choisy',
    city: 'Paris 13e',
    distanceM: 1890,
    connections: ['M7', 'M14'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'PARIS_13E_DALLE',
    isExtension: true,
    dwellSeconds: 21,
    crowdLevel: 'HIGH',
    platformPassengers: 40,
    paxPer30Sec: 9.2,
  },
  {
    id: 'porte-de-choisy',
    index: 6,
    name: 'Porte de Choisy',
    city: 'Paris 13e',
    distanceM: 0,
    connections: ['M7', 'T3a'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'PARIS_HAUSSMANN',
    dwellSeconds: 24,
    crowdLevel: 'HIGH',
    platformPassengers: 48,
    paxPer30Sec: 12.5,
  },
  {
    id: 'chateaudun-barbes',
    index: 2,
    name: 'Châteaudun - Barbès',
    city: 'Ivry-sur-Seine',
    distanceM: 490,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'PARIS_HAUSSMANN',
    dwellSeconds: 15,
    crowdLevel: 'MEDIUM',
    platformPassengers: 18,
    paxPer30Sec: 4.2,
  },
  {
    id: 'cimetiere-ivry',
    index: 3,
    name: "Cimetière Parisien d'Ivry",
    city: 'Ivry-sur-Seine',
    distanceM: 960,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'URBAN_RD5',
    dwellSeconds: 10,
    crowdLevel: 'LOW',
    platformPassengers: 4,
    paxPer30Sec: 0.9,
  },
  {
    id: 'la-briqueterie',
    index: 4,
    name: 'La Briqueterie',
    city: 'Ivry-sur-Seine',
    distanceM: 1420,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'URBAN_RD5',
    dwellSeconds: 15,
    crowdLevel: 'MEDIUM',
    platformPassengers: 20,
    paxPer30Sec: 4.6,
  },
  {
    id: 'germaine-tailleferre',
    index: 5,
    name: 'Germaine Tailleferre',
    city: 'Vitry-sur-Seine',
    distanceM: 1930,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'URBAN_RD5',
    dwellSeconds: 11,
    crowdLevel: 'LOW',
    platformPassengers: 6,
    paxPer30Sec: 1.3,
  },
  {
    id: 'beethoven-concorde',
    index: 6,
    name: 'Beethoven - Concorde',
    city: 'Vitry-sur-Seine',
    distanceM: 2490,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'URBAN_RD5',
    dwellSeconds: 12,
    crowdLevel: 'LOW',
    platformPassengers: 8,
    paxPer30Sec: 1.8,
  },
  {
    id: 'musee-mac-val',
    index: 7,
    name: 'Musée MAC VAL',
    city: 'Vitry-sur-Seine',
    distanceM: 2960,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'GREEN_AVENUE',
    dwellSeconds: 17,
    crowdLevel: 'MEDIUM',
    platformPassengers: 22,
    paxPer30Sec: 4.8,
    announcementNote: "Musée d'art contemporain du Val-de-Marne.",
  },
  {
    id: 'mairie-de-vitry',
    index: 8,
    name: 'Mairie de Vitry-sur-Seine',
    city: 'Vitry-sur-Seine',
    distanceM: 3440,
    connections: ['M15 (en corr.)'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'URBAN_RD5',
    dwellSeconds: 23,
    crowdLevel: 'HIGH',
    platformPassengers: 42,
    paxPer30Sec: 9.5,
  },
  {
    id: 'camille-groult',
    index: 9,
    name: 'Camille Groult',
    city: 'Vitry-sur-Seine',
    distanceM: 3960,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'URBAN_RD5',
    dwellSeconds: 15,
    crowdLevel: 'MEDIUM',
    platformPassengers: 18,
    paxPer30Sec: 4.0,
  },
  {
    id: 'constant-coquelin',
    index: 10,
    name: 'Constant Coquelin',
    city: 'Vitry-sur-Seine',
    distanceM: 4390,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'URBAN_RD5',
    dwellSeconds: 11,
    crowdLevel: 'LOW',
    platformPassengers: 6,
    paxPer30Sec: 1.4,
  },
  {
    id: 'watteau-rondenay',
    index: 11,
    name: 'Watteau - Rondenay',
    city: 'Vitry-sur-Seine',
    distanceM: 4950,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'GREEN_AVENUE',
    dwellSeconds: 12,
    crowdLevel: 'LOW',
    platformPassengers: 9,
    paxPer30Sec: 2.0,
  },
  {
    id: 'trois-communes',
    index: 12,
    name: 'Trois Communes',
    city: 'Vitry · Choisy · Thiais',
    distanceM: 5620,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'GREEN_AVENUE',
    dwellSeconds: 15,
    crowdLevel: 'MEDIUM',
    platformPassengers: 20,
    paxPer30Sec: 4.4,
  },
  {
    id: 'verdun-hoche',
    index: 13,
    name: 'Verdun - Hoche',
    city: 'Choisy-le-Roi',
    distanceM: 6180,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'URBAN_RD5',
    dwellSeconds: 11,
    crowdLevel: 'LOW',
    platformPassengers: 6,
    paxPer30Sec: 1.3,
  },
  {
    id: 'rouget-de-lisle',
    index: 14,
    name: 'Rouget de Lisle',
    city: 'Choisy-le-Roi',
    distanceM: 6760,
    connections: ['RER C', 'TVM'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'URBAN_RD5',
    dwellSeconds: 25,
    crowdLevel: 'HIGH',
    platformPassengers: 48,
    paxPer30Sec: 11.5,
  },
  {
    id: 'carle-darthe',
    index: 15,
    name: 'Carle - Darthé',
    city: 'Choisy-le-Roi',
    distanceM: 7390,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'GREEN_AVENUE',
    dwellSeconds: 11,
    crowdLevel: 'LOW',
    platformPassengers: 6,
    paxPer30Sec: 1.4,
  },
  {
    id: 'four-peary',
    index: 16,
    name: 'Four - Peary',
    city: 'Thiais',
    distanceM: 8030,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'GREEN_AVENUE',
    dwellSeconds: 10,
    crowdLevel: 'LOW',
    platformPassengers: 5,
    paxPer30Sec: 1.0,
  },
  {
    id: 'christophe-colomb',
    index: 17,
    name: 'Christophe Colomb',
    city: 'Thiais / Orly',
    distanceM: 8660,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'GREEN_AVENUE',
    dwellSeconds: 12,
    crowdLevel: 'LOW',
    platformPassengers: 8,
    paxPer30Sec: 1.9,
  },
  {
    id: 'les-saules',
    index: 18,
    name: 'Les Saules',
    city: 'Orly',
    distanceM: 9420,
    connections: ['RER C'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'GREEN_AVENUE',
    dwellSeconds: 22,
    crowdLevel: 'HIGH',
    platformPassengers: 36,
    paxPer30Sec: 8.2,
  },
  {
    id: 'orly-gaston-viens',
    index: 19,
    name: 'Orly - Gaston Viens',
    city: 'Orly Centre',
    distanceM: 10280,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'URBAN_RD5',
    dwellSeconds: 20,
    crowdLevel: 'HIGH',
    platformPassengers: 32,
    paxPer30Sec: 7.2,
  },
  {
    id: 'parc-melies',
    index: 20,
    name: 'Parc Méliès',
    city: 'Orly (Extension)',
    distanceM: 11090,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'GREEN_AVENUE',
    isExtension: true,
    dwellSeconds: 10,
    crowdLevel: 'LOW',
    platformPassengers: 5,
    paxPer30Sec: 1.2,
  },
  {
    id: 'coeur-dorly',
    index: 21,
    name: "Cœur d'Orly",
    city: 'Paray-Vieille-Poste',
    distanceM: 11920,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'AIRPORT_CORRIDOR',
    isExtension: true,
    dwellSeconds: 16,
    crowdLevel: 'MEDIUM',
    platformPassengers: 20,
    paxPer30Sec: 4.5,
  },
  {
    id: 'aeroport-orly-t4',
    index: 22,
    name: "Aéroport d'Orly",
    city: 'Orly Aéroport',
    distanceM: 12840,
    connections: ['M14', 'T7', 'Orlyval'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'AIRPORT_CORRIDOR',
    isExtension: true,
    dwellSeconds: 26,
    crowdLevel: 'HIGH',
    platformPassengers: 46,
    paxPer30Sec: 11.0,
  },
];

export const T9_STATIONS: StationDef[] = BASE_T9_STATIONS.map((st, idx) => ({
  ...st,
  index: idx + 1,
  distanceM: idx < 5 ? st.distanceM : st.distanceM + NORTH_EXTENSION_M,
}));

export const TOTAL_LINE_LENGTH_M = 12840 + NORTH_EXTENSION_M;

interface RawSignalDef {
  id: string;
  name: string;
  kind: SignalKind;
  distanceM: number;
  widthM: number;
  loopRangeM: number;
  hasSwitchIndicator?: boolean;
  isT3aCrossing?: boolean;
  isRoundabout?: boolean;
  roundaboutRadiusM?: number;
}

export const ROUNDABOUT_CENTER_X = -1.8;
export const ROUNDABOUT_JOIN_ALPHA = 0.38;

export function getRoundaboutLaneRadius(R: number, laneIdx: 0 | 1): number {
  return R * (laneIdx === 1 ? 0.62 : 0.79);
}

export interface RoundaboutRampSample {
  x: number;
  sOff: number;
  headingRad: number;
}

export function evaluateRoundaboutRampPoint(
  R: number,
  side: -1 | 1,
  kind: 'APPROACH' | 'EXIT',
  laneR: number,
  uRaw: number,
  out: RoundaboutRampSample
): void {
  const u = uRaw < 0 ? 0 : uRaw > 1 ? 1 : uRaw;
  const omt = 1 - u;
  const alpha = ROUNDABOUT_JOIN_ALPHA;
  const cosA = Math.cos(alpha);
  const sinA = Math.sin(alpha);
  const dxFar = R + 34;
  const tanLen = Math.max(12, R * 0.42);
  const armTan = Math.max(14, R * 0.48);

  let p0x: number;
  let p0s: number;
  let c0x: number;
  let c0s: number;
  let c1x: number;
  let c1s: number;
  let p1x: number;
  let p1s: number;

  if (kind === 'APPROACH') {
    p0x = dxFar;
    p0s = 3.3;
    c0x = dxFar - armTan;
    c0s = 3.3;
    p1x = laneR * cosA;
    p1s = laneR * sinA;
    c1x = p1x + sinA * tanLen;
    c1s = p1s - cosA * tanLen;
  } else {
    p0x = laneR * cosA;
    p0s = -laneR * sinA;
    c0x = p0x + sinA * tanLen;
    c0s = p0s + cosA * tanLen;
    p1x = dxFar;
    p1s = -3.3;
    c1x = dxFar - armTan;
    c1s = -3.3;
  }

  const b0 = omt * omt * omt;
  const b1 = 3 * omt * omt * u;
  const b2 = 3 * omt * u * u;
  const b3 = u * u * u;

  const lx = b0 * p0x + b1 * c0x + b2 * c1x + b3 * p1x;
  const ls = b0 * p0s + b1 * c0s + b2 * c1s + b3 * p1s;

  const d0 = 3 * omt * omt;
  const d1 = 6 * omt * u;
  const d2 = 3 * u * u;
  const tx = d0 * (c0x - p0x) + d1 * (c1x - c0x) + d2 * (p1x - c1x);
  const ts = d0 * (c0s - p0s) + d1 * (c1s - c0s) + d2 * (p1s - c1s);

  if (side === 1) {
    out.x = ROUNDABOUT_CENTER_X + lx;
    out.sOff = ls;
    out.headingRad = Math.atan2(ts, tx);
  } else {
    out.x = ROUNDABOUT_CENTER_X - lx;
    out.sOff = -ls;
    out.headingRad = Math.atan2(-ts, -tx);
  }
}

const RAW_INTERSECTIONS: RawSignalDef[] = [
  // Prolongement Paris 13e (Place d'Italie -> Porte de Choisy)
  { id: 'ix-p1', name: "Rond-Point Place d'Italie", kind: 'INTERSECTION', distanceM: 225, widthM: 48, loopRangeM: 160, isRoundabout: true, roundaboutRadiusM: 42.0 },
  { id: 'ix-p2', name: 'Bd Vincent-Auriol · Nationale', kind: 'INTERSECTION', distanceM: 710, widthM: 15, loopRangeM: 160 },
  { id: 'ix-p3', name: 'Carrefour Tolbiac · Ivry', kind: 'INTERSECTION', distanceM: 1210, widthM: 16, loopRangeM: 160 },
  { id: 'ix-p4', name: 'Av. de Choisy · Tolbiac', kind: 'INTERSECTION', distanceM: 1670, widthM: 14, loopRangeM: 160 },
  { id: 'ix-t3a', name: 'Croisement Tramway T3a · Bd Masséna', kind: 'INTERSECTION', distanceM: 2235, widthM: 16, loopRangeM: 160, isT3aCrossing: true },

  // Ligne historique T9 + Orly (décalée de +NORTH_EXTENSION_M)
  { id: 'ix-1', name: 'Carrefour Bd Masséna Sud', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 220, widthM: 16, loopRangeM: 160 },
  { id: 'ix-2', name: 'Av. Maurice Thorez', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 710, widthM: 14, loopRangeM: 160 },
  { id: 'ix-3', name: 'Rue Paul Vaillant-Couturier', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 1190, widthM: 12, loopRangeM: 160 },
  { id: 'ix-4', name: 'Carrefour La Briqueterie', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 1660, widthM: 14, loopRangeM: 160 },
  { id: 'ix-5', name: 'Av. Eugène Pelletan', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 2180, widthM: 13, loopRangeM: 160 },
  { id: 'ix-6', name: 'Rond-Point de la Libération', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 2740, widthM: 44, loopRangeM: 160, isRoundabout: true, roundaboutRadiusM: 38.0 },
  { id: 'ix-7', name: 'Carrefour MAC VAL', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 3190, widthM: 14, loopRangeM: 160 },
  { id: 'ix-8', name: 'Av. Youri Gagarine', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 3710, widthM: 14, loopRangeM: 160 },
  { id: 'ix-9', name: 'Rue Camille Groult', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 4180, widthM: 11, loopRangeM: 160 },
  { id: 'ix-10', name: 'Carrefour RD5 / Balzac', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 4680, widthM: 14, loopRangeM: 160 },
  { id: 'ix-11', name: 'Av. de la République', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 5280, widthM: 15, loopRangeM: 160 },
  { id: 'ix-12', name: 'Rond-Point Trois Communes', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 5900, widthM: 46, loopRangeM: 160, isRoundabout: true, roundaboutRadiusM: 40.0 },
  { id: 'ix-13', name: 'Av. Victor Hugo', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 6460, widthM: 13, loopRangeM: 160 },
  { id: 'ix-14', name: 'Carrefour Rouget de Lisle', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 7020, widthM: 18, loopRangeM: 160 },
  { id: 'ix-15', name: 'Rue du Docteur Roux', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 7690, widthM: 12, loopRangeM: 160 },
  { id: 'ix-16', name: 'Carrefour Av. de Versailles', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 8350, widthM: 15, loopRangeM: 160 },
  { id: 'ix-17', name: 'Voie des Saules', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 9040, widthM: 13, loopRangeM: 160 },
  { id: 'ix-18', name: 'Rue du Maréchal de Lattre', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 9840, widthM: 14, loopRangeM: 160 },
  { id: 'ix-19', name: 'Rond-Point du Fer à Cheval', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 10660, widthM: 47, loopRangeM: 160, isRoundabout: true, roundaboutRadiusM: 41.5 },
  { id: 'ix-20', name: 'Av. de l’Aérodrome', kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 11490, widthM: 14, loopRangeM: 160 },
  { id: 'ix-21', name: "Giratoire Cœur d'Orly", kind: 'INTERSECTION', distanceM: NORTH_EXTENSION_M + 12360, widthM: 50, loopRangeM: 160, isRoundabout: true, roundaboutRadiusM: 44.0 },
];

// Traversées piétonnes isolées protégées par R17 + SAC + Signal Piéton R25
const RAW_PEDESTRIAN_SIGNALS: RawSignalDef[] = [
  { id: 'ped-p1', name: "Parvis Place d'Italie", kind: 'PEDESTRIAN_R25', distanceM: 365, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-p2', name: 'Esplanade Dalle Olympiades', kind: 'PEDESTRIAN_R25', distanceM: 865, widthM: 5.0, loopRangeM: 150 },
  { id: 'ped-p3', name: 'Accès Parc de Choisy', kind: 'PEDESTRIAN_R25', distanceM: 1790, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-1', name: 'Passage piéton Masséna', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 380, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-2', name: 'Traversée Square Barbès', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 860, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-3', name: 'Accès Cimetière Ivry', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 1320, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-4', name: 'Traversée Groupe Scolaire', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 2380, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-5', name: 'Esplanade MAC VAL', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 2880, widthM: 5.0, loopRangeM: 150 },
  { id: 'ped-6', name: 'Parvis Mairie de Vitry', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 3360, widthM: 5.0, loopRangeM: 150 },
  { id: 'ped-7', name: 'Passage Jean-Jaurès', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 4840, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-8', name: 'Traversée Parc Watteau', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 5520, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-9', name: 'Passage Piéton Choisy', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 6660, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-10', name: 'Traversée Parc Interdépartemental', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 7920, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-11', name: 'Accès Gare Les Saules', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 9320, widthM: 5.0, loopRangeM: 150 },
  { id: 'ped-12', name: 'Traversée Parc Méliès', kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 10980, widthM: 4.5, loopRangeM: 150 },
  { id: 'ped-13', name: "Parvis Cœur d'Orly", kind: 'PEDESTRIAN_R25', distanceM: NORTH_EXTENSION_M + 11820, widthM: 5.0, loopRangeM: 150 },
];

// Signaux d'espacement de canton / sortie de station / protection d'aiguillage (typiques T9)
const RAW_SPACING_SIGNALS: RawSignalDef[] = [
  { id: 'sp-0a', name: "Aiguille Place d'Italie", kind: 'SPACING_SWITCH', distanceM: 85, widthM: 2, loopRangeM: 65, hasSwitchIndicator: true },
  { id: 'sp-0b', name: 'Canton Olympiades', kind: 'SPACING_SWITCH', distanceM: 1060, widthM: 2, loopRangeM: 120 },
  { id: 'sp-1', name: 'Aiguille Porte de Choisy', kind: 'SPACING_SWITCH', distanceM: NORTH_EXTENSION_M + 85, widthM: 2, loopRangeM: 75, hasSwitchIndicator: true },
  { id: 'sp-2', name: 'Canton Ivry-Briqueterie', kind: 'SPACING_SWITCH', distanceM: NORTH_EXTENSION_M + 1520, widthM: 2, loopRangeM: 130 },
  { id: 'sp-3', name: 'Aiguille Vitry Centre', kind: 'SPACING_SWITCH', distanceM: NORTH_EXTENSION_M + 3530, widthM: 2, loopRangeM: 85, hasSwitchIndicator: true },
  { id: 'sp-4', name: 'Canton Constant Coquelin', kind: 'SPACING_SWITCH', distanceM: NORTH_EXTENSION_M + 4480, widthM: 2, loopRangeM: 120 },
  { id: 'sp-5', name: 'Aiguille Rouget de Lisle', kind: 'SPACING_SWITCH', distanceM: NORTH_EXTENSION_M + 6860, widthM: 2, loopRangeM: 75, hasSwitchIndicator: true },
  { id: 'sp-6', name: 'Canton Carle - Darthé', kind: 'SPACING_SWITCH', distanceM: NORTH_EXTENSION_M + 7490, widthM: 2, loopRangeM: 145 },
  { id: 'sp-7', name: 'Canton Christophe Colomb', kind: 'SPACING_SWITCH', distanceM: NORTH_EXTENSION_M + 8760, widthM: 2, loopRangeM: 130 },
  { id: 'sp-8', name: 'Aiguille Les Saules', kind: 'SPACING_SWITCH', distanceM: NORTH_EXTENSION_M + 9520, widthM: 2, loopRangeM: 80, hasSwitchIndicator: true },
  { id: 'sp-9', name: 'Canton Orly Centre', kind: 'SPACING_SWITCH', distanceM: NORTH_EXTENSION_M + 10370, widthM: 2, loopRangeM: 115 },
  { id: 'sp-10', name: 'Approche Terminus', kind: 'SPACING_SWITCH', distanceM: NORTH_EXTENSION_M + 12630, widthM: 2, loopRangeM: 70, hasSwitchIndicator: false },
];

const RAW_SPEED_ZONES: SpeedZone[] = [
  { startS: 0, endS: 360, limitKmh: 40, label: "Rond-Point Place d'Italie" },
  { startS: 360, endS: 920, limitKmh: 60, label: 'Paris 13e · Bd Vincent-Auriol' },
  { startS: 920, endS: 1420, limitKmh: 45, label: 'Courbe serrée Olympiades · Tolbiac' },
  { startS: 1420, endS: 2120, limitKmh: 60, label: 'Av. de Choisy · Descente Masséna' },
  { startS: 2120, endS: NORTH_EXTENSION_M + 40, limitKmh: 45, label: 'Croisement T3a · Porte de Choisy' },
  { startS: NORTH_EXTENSION_M + 40, endS: NORTH_EXTENSION_M + 1200, limitKmh: 65, label: 'Porte de Choisy · RD5 Ivry' },
  { startS: NORTH_EXTENSION_M + 1200, endS: NORTH_EXTENSION_M + 1650, limitKmh: 55, label: 'Courbe La Briqueterie' },
  { startS: NORTH_EXTENSION_M + 1650, endS: NORTH_EXTENSION_M + 2580, limitKmh: 65, label: 'Vitry Nord · Descente RD5' },
  { startS: NORTH_EXTENSION_M + 2580, endS: NORTH_EXTENSION_M + 3320, limitKmh: 45, label: 'Rond-Point Libération & Virage MAC VAL' },
  { startS: NORTH_EXTENSION_M + 3320, endS: NORTH_EXTENSION_M + 4850, limitKmh: 65, label: 'Avenue de Choisy · Vitry Centre' },
  { startS: NORTH_EXTENSION_M + 4850, endS: NORTH_EXTENSION_M + 5450, limitKmh: 55, label: 'Descente & Courbe Watteau' },
  { startS: NORTH_EXTENSION_M + 5450, endS: NORTH_EXTENSION_M + 5760, limitKmh: 70, label: 'Corridor Trois Communes' },
  { startS: NORTH_EXTENSION_M + 5760, endS: NORTH_EXTENSION_M + 6100, limitKmh: 45, label: 'Rond-Point Trois Communes' },
  { startS: NORTH_EXTENSION_M + 6100, endS: NORTH_EXTENSION_M + 6600, limitKmh: 65, label: 'Choisy · Verdun - Hoche' },
  { startS: NORTH_EXTENSION_M + 6600, endS: NORTH_EXTENSION_M + 7160, limitKmh: 50, label: 'Virage & Pôle Rouget de Lisle' },
  { startS: NORTH_EXTENSION_M + 7160, endS: NORTH_EXTENSION_M + 8600, limitKmh: 80, label: 'Corridor Choisy · Thiais' },
  { startS: NORTH_EXTENSION_M + 8600, endS: NORTH_EXTENSION_M + 9100, limitKmh: 60, label: 'Courbe Christophe Colomb' },
  { startS: NORTH_EXTENSION_M + 9100, endS: NORTH_EXTENSION_M + 10020, limitKmh: 75, label: 'Corridor Les Saules · Orly' },
  { startS: NORTH_EXTENSION_M + 10020, endS: NORTH_EXTENSION_M + 10820, limitKmh: 45, label: 'Courbe Orly & Rond-Point Fer à Cheval' },
  { startS: NORTH_EXTENSION_M + 10820, endS: NORTH_EXTENSION_M + 12180, limitKmh: 85, label: "Rampe & Voie rapide Cœur d'Orly" },
  { startS: NORTH_EXTENSION_M + 12180, endS: NORTH_EXTENSION_M + 12560, limitKmh: 45, label: "Giratoire Cœur d'Orly" },
  { startS: NORTH_EXTENSION_M + 12560, endS: NORTH_EXTENSION_M + 13060, limitKmh: 55, label: "Approche Aéroport d'Orly" },
];

const RAW_TRACK_SEGMENTS: TrackSegment[] = [
  // Paris 13e : Place d'Italie -> Jeanne-d'Arc -> courbe serrée Olympiades -> Tolbiac/Choisy -> Maison Blanche -> Porte de Choisy
  { startS: 0, endS: 380, curvature: 0.0024, gradePerMille: 6, grassTrack: false, scenery: 'PARIS_HAUSSMANN' },
  { startS: 380, endS: 760, curvature: -0.0018, gradePerMille: 18, grassTrack: false, scenery: 'PARIS_HAUSSMANN' },
  { startS: 760, endS: 1220, curvature: 0.0046, gradePerMille: 22, grassTrack: false, scenery: 'PARIS_13E_DALLE' },
  { startS: 1220, endS: 1680, curvature: -0.0042, gradePerMille: -16, grassTrack: false, scenery: 'PARIS_13E_DALLE' },
  { startS: 1680, endS: 2120, curvature: 0.0022, gradePerMille: -22, grassTrack: true, scenery: 'PARIS_13E_DALLE' },
  { startS: 2120, endS: NORTH_EXTENSION_M + 420, curvature: 0.0006, gradePerMille: -8, grassTrack: false, scenery: 'PARIS_HAUSSMANN' },
  { startS: NORTH_EXTENSION_M + 420, endS: NORTH_EXTENSION_M + 950, curvature: -0.0022, gradePerMille: 14, grassTrack: true, scenery: 'URBAN_RD5' },
  { startS: NORTH_EXTENSION_M + 950, endS: NORTH_EXTENSION_M + 1650, curvature: 0.0038, gradePerMille: -18, grassTrack: false, scenery: 'URBAN_RD5' },
  { startS: NORTH_EXTENSION_M + 1650, endS: NORTH_EXTENSION_M + 2250, curvature: -0.0016, gradePerMille: -20, grassTrack: false, scenery: 'URBAN_RD5' },
  { startS: NORTH_EXTENSION_M + 2250, endS: NORTH_EXTENSION_M + 2860, curvature: -0.0044, gradePerMille: 12, grassTrack: true, scenery: 'GREEN_AVENUE' },
  { startS: NORTH_EXTENSION_M + 2860, endS: NORTH_EXTENSION_M + 3380, curvature: 0.0048, gradePerMille: 6, grassTrack: true, scenery: 'GREEN_AVENUE' },
  { startS: NORTH_EXTENSION_M + 3380, endS: NORTH_EXTENSION_M + 4250, curvature: -0.0012, gradePerMille: 24, grassTrack: false, scenery: 'URBAN_RD5' },
  { startS: NORTH_EXTENSION_M + 4250, endS: NORTH_EXTENSION_M + 4850, curvature: 0.0015, gradePerMille: 16, grassTrack: false, scenery: 'URBAN_RD5' },
  { startS: NORTH_EXTENSION_M + 4850, endS: NORTH_EXTENSION_M + 5450, curvature: -0.0035, gradePerMille: -24, grassTrack: true, scenery: 'GREEN_AVENUE' },
  { startS: NORTH_EXTENSION_M + 5450, endS: NORTH_EXTENSION_M + 6150, curvature: 0.0026, gradePerMille: -12, grassTrack: true, scenery: 'GREEN_AVENUE' },
  { startS: NORTH_EXTENSION_M + 6150, endS: NORTH_EXTENSION_M + 6560, curvature: 0.0008, gradePerMille: -14, grassTrack: true, scenery: 'GREEN_AVENUE' },
  { startS: NORTH_EXTENSION_M + 6560, endS: NORTH_EXTENSION_M + 7120, curvature: -0.0051, gradePerMille: 14, grassTrack: false, scenery: 'URBAN_RD5' },
  { startS: NORTH_EXTENSION_M + 7120, endS: NORTH_EXTENSION_M + 7950, curvature: 0.0014, gradePerMille: -18, grassTrack: true, scenery: 'GREEN_AVENUE' },
  { startS: NORTH_EXTENSION_M + 7950, endS: NORTH_EXTENSION_M + 8550, curvature: -0.0018, gradePerMille: 10, grassTrack: true, scenery: 'GREEN_AVENUE' },
  { startS: NORTH_EXTENSION_M + 8550, endS: NORTH_EXTENSION_M + 9120, curvature: 0.0036, gradePerMille: 20, grassTrack: true, scenery: 'GREEN_AVENUE' },
  { startS: NORTH_EXTENSION_M + 9120, endS: NORTH_EXTENSION_M + 10020, curvature: -0.0012, gradePerMille: -10, grassTrack: true, scenery: 'GREEN_AVENUE' },
  { startS: NORTH_EXTENSION_M + 10020, endS: NORTH_EXTENSION_M + 10780, curvature: 0.0052, gradePerMille: 28, grassTrack: false, scenery: 'URBAN_RD5' },
  { startS: NORTH_EXTENSION_M + 10780, endS: NORTH_EXTENSION_M + 11550, curvature: -0.0019, gradePerMille: 16, grassTrack: true, scenery: 'GREEN_AVENUE' },
  { startS: NORTH_EXTENSION_M + 11550, endS: NORTH_EXTENSION_M + 12180, curvature: 0.0024, gradePerMille: -22, grassTrack: false, scenery: 'AIRPORT_CORRIDOR' },
  { startS: NORTH_EXTENSION_M + 12180, endS: NORTH_EXTENSION_M + 12620, curvature: -0.0038, gradePerMille: 8, grassTrack: false, scenery: 'AIRPORT_CORRIDOR' },
  { startS: NORTH_EXTENSION_M + 12620, endS: NORTH_EXTENSION_M + 13060, curvature: 0.0005, gradePerMille: 0, grassTrack: false, scenery: 'AIRPORT_CORRIDOR' },
];

const CAR_COLORS = ['#E2E8F0', '#334155', '#1E40AF', '#B91C1C', '#475569', '#0F766E', '#D97706'];

function makeInitialVehicles(
  ixIndex: number,
  startGreen: boolean,
  isRoundabout = false,
  roundaboutRadiusM = 28
): RoadVehicle[] {
  const vehicles: RoadVehicle[] = [];
  if (isRoundabout) {
    const sample: RoundaboutRampSample = { x: 0, sOff: 0, headingRad: 0 };
    const angles = [0.22, 1.32, 2.38, 3.45, 4.48, 5.48];
    angles.forEach((ang, idx) => {
      const laneIdx: 0 | 1 = idx % 2 === 0 ? 0 : 1;
      const laneR = getRoundaboutLaneRadius(roundaboutRadiusM, laneIdx);
      const type: RoadVehicle['type'] =
        (ixIndex + idx) % 6 === 0 ? 'BUS' : idx % 3 === 1 ? 'SUV' : 'SEDAN';
      vehicles.push({
        id: `v-${ixIndex}-rb-${idx}`,
        lane: Math.sin(ang) >= 0 ? 1 : 0,
        lateralPos: ROUNDABOUT_CENTER_X + Math.cos(ang) * laneR,
        roundaboutAngleRad: ang,
        roundaboutPhase: 'RING',
        roundaboutLaneIdx: laneIdx,
        roundaboutRingRadiusM: laneR,
        roundaboutHeadingRad: ang + Math.PI * 0.5,
        roundaboutRingDistM: (idx * 19) % Math.max(28, laneR * 2.4),
        speedMs: 6.8 + (idx % 3) * 0.7,
        maxSpeedMs: type === 'BUS' ? 7.6 : 9.2,
        lengthM: type === 'BUS' ? 9.2 : 4.3,
        color: CAR_COLORS[(ixIndex + idx) % CAR_COLORS.length],
        type,
        braking: false,
        honkedAt: false,
      });
    });
    for (const armSide of [1, -1] as const) {
      const laneIdx: 0 | 1 = armSide === 1 ? 0 : 1;
      const laneR = getRoundaboutLaneRadius(roundaboutRadiusM, laneIdx);
      const uInit = armSide === 1 ? 0.35 : 0.22;
      evaluateRoundaboutRampPoint(roundaboutRadiusM, armSide, 'APPROACH', laneR, uInit, sample);
      vehicles.push({
        id: `v-${ixIndex}-rb-app-${armSide}`,
        lane: armSide === 1 ? 1 : 0,
        lateralPos: sample.x,
        roundaboutPhase: 'APPROACH',
        roundaboutArmSide: armSide,
        roundaboutArmProgress: uInit,
        roundaboutArmS: sample.sOff,
        roundaboutLaneIdx: laneIdx,
        roundaboutRingRadiusM: laneR,
        roundaboutHeadingRad: sample.headingRad,
        speedMs: 8.6,
        maxSpeedMs: 10.6,
        lengthM: 4.3,
        color: CAR_COLORS[(ixIndex + (armSide === 1 ? 3 : 4)) % CAR_COLORS.length],
        type: armSide === 1 ? 'SEDAN' : 'SUV',
        braking: false,
        honkedAt: false,
      });
    }
    return vehicles;
  }
  if (startGreen) {
    vehicles.push({
      id: `v-${ixIndex}-a`,
      lane: 0,
      lateralPos: -14 - (ixIndex % 3) * 5,
      speedMs: 11,
      maxSpeedMs: 12.5,
      lengthM: 4.4,
      color: CAR_COLORS[ixIndex % CAR_COLORS.length],
      type: ixIndex % 5 === 0 ? 'BUS' : 'SEDAN',
      braking: false,
      honkedAt: false,
    });
    vehicles.push({
      id: `v-${ixIndex}-b`,
      lane: 1,
      lateralPos: 18 + (ixIndex % 2) * 7,
      speedMs: 10.5,
      maxSpeedMs: 12,
      lengthM: 4.8,
      color: CAR_COLORS[(ixIndex + 2) % CAR_COLORS.length],
      type: ixIndex % 4 === 0 ? 'VAN' : 'SUV',
      braking: false,
      honkedAt: false,
    });
  }
  return vehicles;
}

export interface BuiltRoute {
  stations: RouteStation[];
  intersections: IntersectionState[];
  terminusSwitch: TerminusSwitchSignal;
  originSwitch: TerminusSwitchSignal;
  orlyDepotSignal: OrlyDepotSignal;
  signs: TrackSign[];
  speedZones: SpeedZone[];
  segments: TrackSegment[];
  routeLengthM: number;
  startS: number;
}

export function buildRouteData(
  direction: Direction,
  startStationOrder = 0
): BuiltRoute {
  const orderedDefs =
    direction === 'SOUTHBOUND' ? [...T9_STATIONS] : [...T9_STATIONS].reverse();

  const mapS = (southboundDist: number) =>
    direction === 'SOUTHBOUND'
      ? southboundDist
      : TOTAL_LINE_LENGTH_M - southboundDist;

  // Calculate realistic scheduled timetable (~42 min total for the 27 stations)
  let accumSec = 0;
  const stations: RouteStation[] = orderedDefs.map((def, idx) => {
    const s = mapS(def.distanceM);
    if (idx > 0) {
      const prevS = mapS(orderedDefs[idx - 1].distanceM);
      const dist = Math.abs(s - prevS);
      // Marche horaire SAEIV tendue (~26 km/h commerciale avec arrêts)
      const travelSec = Math.round(dist / 8.2 + 12);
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
      isExtension: def.isExtension,
      scheduledArrivalSec: idx === 0 ? 0 : accumSec,
      scheduledDepartureSec: idx === 0 ? 10 : accumSec + def.dwellSeconds,
      actualArrivalSec: idx === 0 ? 0 : null,
      actualDepartureSec: null,
      served: false,
      stopErrorM: null,
      dwellSeconds: def.dwellSeconds,
      crowdLevel: def.crowdLevel,
      platformPassengers: def.platformPassengers,
      oppositePlatformPassengers: def.platformPassengers,
      paxPer30Sec: def.paxPer30Sec,
      paxAccumTimerSec: (idx * 7.3) % 30,
      paxAccumOppTimerSec: ((idx + 3) * 7.3) % 30,
      lastServedSimSec: 0,
    };
  });

  const clampedStartIdx = Math.max(0, Math.min(stations.length - 2, startStationOrder));
  const startS = stations[clampedStartIdx].s;
  // Re-baseline schedule if starting mid-line (keep negative offsets before startStation so full-line traffic aligns)
  const baseSched = stations[clampedStartIdx].scheduledArrivalSec;
  for (let i = 0; i < stations.length; i++) {
    stations[i].scheduledArrivalSec = stations[i].scheduledArrivalSec - baseSched;
    stations[i].scheduledDepartureSec =
      i === clampedStartIdx
        ? Math.max(8, stations[i].scheduledDepartureSec - baseSched)
        : stations[i].scheduledDepartureSec - baseSched;
    if (i < clampedStartIdx) {
      stations[i].served = true;
    }
  }

  const allRawSignals: RawSignalDef[] = [
    ...RAW_INTERSECTIONS,
    ...RAW_PEDESTRIAN_SIGNALS,
    ...RAW_SPACING_SIGNALS,
  ];

  const baseSignals: IntersectionState[] = allRawSignals.map((sig, idx) => {
    const s = mapS(sig.distanceM);
    // Stagger initial road green wait (0s .. 4.5s) so some intersections turn immediately
    // while others require the tram to wait briefly for cross traffic
    const minGreen =
      sig.kind === 'SPACING_SWITCH'
        ? idx % 3 === 0
          ? 2.2
          : 0
        : sig.isRoundabout
          ? 5.6 + (idx % 3) * 0.9
          : (idx % 4) * 1.4;
    return {
      id: sig.id,
      name: sig.name,
      kind: sig.kind,
      s,
      widthM: sig.widthM,
      loopRangeM: sig.loopRangeM,
      minRoadGreenLeft: minGreen,
      hasSwitchIndicator: sig.hasSwitchIndicator,
      isT3aCrossing: sig.isT3aCrossing,
      isRoundabout: sig.isRoundabout,
      roundaboutRadiusM: sig.roundaboutRadiusM,
      phase: 'ROAD_GREEN' as const,
      phaseTimer: 6 + (idx % 5) * 2.5,
      tramActiveElapsed: 0,
      r17: 'HORIZONTAL' as const,
      sacDiamond: false,
      sacExclamation: false,
      sacBlinkPhase: 0,
      loopTriggered: false,
      clearanceTimeLeft: 0,
      vehicles:
        sig.kind === 'INTERSECTION' && !sig.isT3aCrossing
          ? makeInitialVehicles(idx, true, sig.isRoundabout, sig.roundaboutRadiusM)
          : [],
      pedestriansOffset: 0,
      spawnCooldown: 1.5 + (idx % 3),
      violationLogged: false,
      carGreenElapsed: (idx % 6) * 1.5,
      r25Active: false,
    };
  });

  // Signaux obligatoires à chaque entrée et sortie de station (le terminus final possède sa propre signalisation d'aiguillage à 50m)
  const stationSignals: IntersectionState[] = [];
  stations.forEach((st, idx) => {
    // Signal d'entrée de station (juste avant le quai, hors départ et hors terminus final)
    if (idx > 0 && idx < stations.length - 1) {
      stationSignals.push({
        id: `st-in-${st.id}`,
        name: `Entrée ${st.name}`,
        kind: 'STATION_ENTRY',
        stationId: st.id,
        s: st.s - 56,
        widthM: 2,
        loopRangeM: 95,
        minRoadGreenLeft: 0.4,
        phase: 'ROAD_GREEN' as const,
        phaseTimer: 10,
        tramActiveElapsed: 0,
        r17: 'HORIZONTAL' as const,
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
    // Signal de sortie de station (placé à +18m après le point d'arrêt pour rester bien visible depuis le pare-brise)
    if (idx < stations.length - 1) {
      stationSignals.push({
        id: `st-out-${st.id}`,
        name: `Sortie ${st.name}`,
        kind: 'STATION_EXIT',
        stationId: st.id,
        s: st.s + 18,
        widthM: 2,
        loopRangeM: 20,
        minRoadGreenLeft: 0.9 + (idx % 5) * 0.95,
        phase: 'ROAD_GREEN' as const,
        phaseTimer: 12,
        tramActiveElapsed: 0,
        r17: 'HORIZONTAL' as const,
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

  const originStation = stations[0];
  const originSwitch: TerminusSwitchSignal = {
    id: `orig-sw-${originStation.id}`,
    name: `Aiguille Terminus ${originStation.name}`,
    s: originStation.s + 74, // Mât orienté vers les rames arrivant sur Voie 2 (-s)
    switchStartS: originStation.s + 54,
    switchEndS: originStation.s + 24,
    aspect: 'GREEN_VERTICAL',
    occupiedTimer: 0,
    directToDeparture: false,
    violationLogged: false,
  };

  const terminusStation = stations[stations.length - 1];
  const platformStartS = terminusStation.s - 46;
  const terminusSwitch: TerminusSwitchSignal = {
    id: `term-sw-${terminusStation.id}`,
    name: `Aiguille Terminus ${terminusStation.name}`,
    s: platformStartS - 50, // 50 m avant le début du quai
    switchStartS: platformStartS - 30, // Aiguillage 30 m avant le début du quai
    switchEndS: platformStartS, // Rejoint la voie de départ dès l'entrée du quai
    aspect: 'GREEN_VERTICAL',
    occupiedTimer: 0,
    directToDeparture: false,
    violationLogged: false,
  };

  // Signal de bifurcation vers le dépôt d'Orly après les 2 emplacements du tiroir (~360 m jusqu'au faisceau ateliers)
  const orlyDepotSignal: OrlyDepotSignal =
    direction === 'SOUTHBOUND'
      ? {
          id: 'orly-depot-sw',
          name: "Aiguille Dépôt d'Orly",
          s: TOTAL_LINE_LENGTH_M + 158,
          switchStartS: TOTAL_LINE_LENGTH_M + 168,
          depotEndS: TOTAL_LINE_LENGTH_M + 518,
          routedToDepot: false,
          aspect: 'TO_LINE',
        }
      : {
          id: 'orly-depot-sw',
          name: "Aiguille Dépôt d'Orly",
          s: -210,
          switchStartS: -220,
          depotEndS: -568,
          routedToDepot: false,
          aspect: 'TO_LINE',
        };

  const intersections: IntersectionState[] = [...baseSignals, ...stationSignals].sort(
    (a, b) => a.s - b.s
  );

  // Build fixed ground-anchored track signs (GONG before crossings, CC, Switch, Tiroir 1 & 2; 45m stop marks are already rendered at each platform edge)
  const signs: TrackSign[] = [];
  // Repères d'arrêt TIROIR 1 (fond) & TIROIR 2 (entrée) sur les deux tiroirs (terminus aval et origine amont)
  signs.push(
    {
      id: 'tiroir-stop-terminus-1',
      s: terminusStation.s + 148,
      kind: 'TIROIR_STOP',
      label: 'TIROIR 1',
      lateralX: 1.85,
      faceDir: -1,
    },
    {
      id: 'tiroir-stop-terminus-2',
      s: terminusStation.s + 96,
      kind: 'TIROIR_STOP',
      label: 'TIROIR 2',
      lateralX: 1.85,
      faceDir: -1,
    },
    {
      id: 'tiroir-stop-origin-1',
      s: originStation.s - 200,
      kind: 'TIROIR_STOP',
      label: 'TIROIR 1',
      lateralX: -1.75,
      faceDir: 1,
    },
    {
      id: 'tiroir-stop-origin-2',
      s: originStation.s - 148,
      kind: 'TIROIR_STOP',
      label: 'TIROIR 2',
      lateralX: -1.75,
      faceDir: 1,
    }
  );
  const isTrackSignClear = (sCandidate: number): boolean => {
    for (const st of stations) {
      if (sCandidate >= st.s - 62 && sCandidate <= st.s + 14) return false;
    }
    for (const ix of intersections) {
      const halfPad = ix.isRoundabout
        ? (ix.roundaboutRadiusM ?? 38) + 10
        : ix.widthM * 0.5 + 14;
      if (Math.abs(sCandidate - ix.s) < halfPad) return false;
    }
    return true;
  };
  intersections.forEach((sig) => {
    if (sig.kind === 'PEDESTRIAN' || sig.kind === 'PEDESTRIAN_R25') {
      if (sig.s > 40) {
        const sCand = sig.s - 32;
        if (isTrackSignClear(sCand)) {
          signs.push({
            id: `gong-${sig.id}`,
            s: sCand,
            kind: 'GONG',
            label: 'G',
            lateralX: 2.5,
            faceDir: -1,
          });
        }
      }
      if (sig.s < TOTAL_LINE_LENGTH_M - 40) {
        const sCandRev = sig.s + 32;
        if (isTrackSignClear(sCandRev)) {
          signs.push({
            id: `gong-${sig.id}-rev`,
            s: sCandRev,
            kind: 'GONG',
            label: 'G',
            lateralX: -6.1,
            faceDir: 1,
          });
        }
      }
    } else if (sig.hasSwitchIndicator) {
      if (sig.s > 55) {
        let sCand = sig.s - 42;
        if (!isTrackSignClear(sCand)) {
          sCand = sig.s - 68;
        }
        if (isTrackSignClear(sCand)) {
          signs.push({
            id: `sw-${sig.id}`,
            s: sCand,
            kind: 'SWITCH_AHEAD',
            label: 'AIG',
            lateralX: 2.5,
            faceDir: -1,
          });
        }
      }
      if (sig.s < TOTAL_LINE_LENGTH_M - 55) {
        let sCandRev = sig.s + 42;
        if (!isTrackSignClear(sCandRev)) {
          sCandRev = sig.s + 68;
        }
        if (isTrackSignClear(sCandRev)) {
          signs.push({
            id: `sw-${sig.id}-rev`,
            s: sCandRev,
            kind: 'SWITCH_AHEAD',
            label: 'AIG',
            lateralX: -6.1,
            faceDir: 1,
          });
        }
      }
    }
  });
  signs.sort((a, b) => a.s - b.s);

  const originSlowEnd = 12;
  const terminusSlowStart = TOTAL_LINE_LENGTH_M - 95;
  const speedZones: SpeedZone[] = RAW_SPEED_ZONES.map((z) => {
    const s1 = mapS(z.startS);
    const s2 = mapS(z.endS);
    const zoneStart = Math.max(originSlowEnd, Math.min(s1, s2));
    const zoneEnd = Math.min(terminusSlowStart, Math.max(s1, s2));
    return {
      startS: zoneStart,
      endS: Math.max(zoneStart, zoneEnd),
      limitKmh: z.limitKmh,
      label: z.label,
    };
  })
    .filter((z) => z.endS > z.startS);

  speedZones.push(
    {
      startS: direction === 'NORTHBOUND' ? -590 : -230,
      endS: originSlowEnd,
      limitKmh: 20,
      label: direction === 'NORTHBOUND' ? "Zone manœuvre & Dépôt d'Orly" : 'Zone manœuvre Terminus Origine',
    },
    {
      startS: terminusSlowStart,
      endS: direction === 'SOUTHBOUND' ? TOTAL_LINE_LENGTH_M + 540 : TOTAL_LINE_LENGTH_M + 260,
      limitKmh: 20,
      label: direction === 'SOUTHBOUND' ? "Zone manœuvre & Dépôt d'Orly" : 'Zone manœuvre Terminus',
    }
  );
  speedZones.sort((a, b) => a.startS - b.startS);

  const segments: TrackSegment[] = RAW_TRACK_SEGMENTS.map((seg) => {
    const s1 = mapS(seg.startS);
    const s2 = mapS(seg.endS);
    return {
      startS: Math.min(s1, s2),
      endS: Math.max(s1, s2),
      curvature: direction === 'SOUTHBOUND' ? seg.curvature : -seg.curvature,
      gradePerMille: direction === 'SOUTHBOUND' ? seg.gradePerMille : -seg.gradePerMille,
      grassTrack: seg.grassTrack,
      scenery: seg.scenery,
    };
  }).sort((a, b) => a.startS - b.startS);
  if (segments.length > 0) {
    segments[0].startS = Math.min(segments[0].startS, direction === 'NORTHBOUND' ? -590 : -240);
    segments[segments.length - 1].endS = Math.max(
      segments[segments.length - 1].endS,
      direction === 'SOUTHBOUND' ? TOTAL_LINE_LENGTH_M + 540 : TOTAL_LINE_LENGTH_M + 260
    );
  }

  return {
    stations,
    intersections,
    terminusSwitch,
    originSwitch,
    orlyDepotSignal,
    signs,
    speedZones,
    segments,
    routeLengthM: TOTAL_LINE_LENGTH_M,
    startS,
  };
}

export function getSceneryAt(segments: TrackSegment[], s: number): TrackSegment {
  const n = segments.length;
  if (n === 0) {
    throw new Error('segments array is empty');
  }
  if (s <= segments[0].endS) return segments[0];
  if (s >= segments[n - 1].startS) return segments[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = segments[mid];
    if (s < seg.startS) {
      hi = mid - 1;
    } else if (s > seg.endS) {
      lo = mid + 1;
    } else {
      return seg;
    }
  }
  return segments[Math.max(0, Math.min(n - 1, lo))];
}

/**
 * Courbure continue (C1 smoothstep aux jonctions de tronçons sur 90 m)
 * afin d'éviter tout saut latéral des signaux ou poteaux lors du passage de frontière.
 */
export function getSmoothCurvatureAt(segments: TrackSegment[], s: number): number {
  const n = segments.length;
  if (n === 0) return 0;
  let idx = n - 1;
  if (s <= segments[0].endS) {
    idx = 0;
  } else if (s < segments[n - 1].startS) {
    let lo = 0;
    let hi = n - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const seg = segments[mid];
      if (s <= seg.endS) {
        idx = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
  }
  const seg = segments[idx];
  const blendHalf = 35;
  if (idx < n - 1 && s > seg.endS - blendHalf) {
    const nextSeg = segments[idx + 1];
    const t = Math.max(0, Math.min(1, (s - (seg.endS - blendHalf)) / (blendHalf * 2)));
    const smooth = t * t * (3 - 2 * t);
    return seg.curvature * (1 - smooth) + nextSeg.curvature * smooth;
  }
  if (idx > 0 && s < seg.startS + blendHalf) {
    const prevSeg = segments[idx - 1];
    const t = Math.max(0, Math.min(1, (s - (seg.startS - blendHalf)) / (blendHalf * 2)));
    const smooth = t * t * (3 - 2 * t);
    return prevSeg.curvature * (1 - smooth) + seg.curvature * smooth;
  }
  return seg.curvature;
}

/**
 * Déclivité continue (C1 smoothstep aux jonctions de tronçons) pour des transitions
 * progressives de rampe/pente sur la physique de traction et le relief 3D.
 */
export function getSmoothGradePerMilleAt(segments: TrackSegment[], s: number): number {
  const n = segments.length;
  if (n === 0) return 0;
  let idx = n - 1;
  if (s <= segments[0].endS) {
    idx = 0;
  } else if (s < segments[n - 1].startS) {
    let lo = 0;
    let hi = n - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const seg = segments[mid];
      if (s <= seg.endS) {
        idx = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
  }
  const seg = segments[idx];
  const blendHalf = 35;
  if (idx < n - 1 && s > seg.endS - blendHalf) {
    const nextSeg = segments[idx + 1];
    const t = Math.max(0, Math.min(1, (s - (seg.endS - blendHalf)) / (blendHalf * 2)));
    const smooth = t * t * (3 - 2 * t);
    return seg.gradePerMille * (1 - smooth) + nextSeg.gradePerMille * smooth;
  }
  if (idx > 0 && s < seg.startS + blendHalf) {
    const prevSeg = segments[idx - 1];
    const t = Math.max(0, Math.min(1, (s - (seg.startS - blendHalf)) / (blendHalf * 2)));
    const smooth = t * t * (3 - 2 * t);
    return prevSeg.gradePerMille * (1 - smooth) + seg.gradePerMille * smooth;
  }
  return seg.gradePerMille;
}

/**
 * Pré-calcule par intégration géométrique la déflexion latérale x(z) par rapport à la tangente du tramway.
 * dx/dz = theta(z), d(theta)/dz = k(s + z) => garantit des objets fixes ancrés au sol sans glissement.
 */
export function buildCurveLookup(
  segments: TrackSegment[],
  originS: number,
  maxZ: number,
  stepM = 5
): (z: number) => number {
  const count = Math.ceil(maxZ / stepM) + 2;
  const offsets = new Float64Array(count);
  let theta = 0;
  let x = 0;
  offsets[0] = 0;
  for (let i = 1; i < count; i++) {
    const zMid = (i - 0.5) * stepM;
    const k = getSmoothCurvatureAt(segments, originS + zMid) * 1.45;
    x += (theta + 0.5 * k * stepM) * stepM;
    theta += k * stepM;
    offsets[i] = x;
  }

  return (z: number) => {
    if (z <= 0) {
      // Linearly extrapolate smoothly behind camera without discontinuity
      const k0 = getSmoothCurvatureAt(segments, originS) * 1.45;
      return 0.5 * k0 * z * z;
    }
    const idxFloat = z / stepM;
    const idx = Math.min(count - 2, Math.floor(idxFloat));
    const frac = idxFloat - idx;
    return offsets[idx] * (1 - frac) + offsets[idx + 1] * frac;
  };
}

export function getSpeedLimitAt(zones: SpeedZone[], s: number): number {
  const n = zones.length;
  if (n === 0) return 50;
  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const z = zones[mid];
    if (s < z.startS) {
      hi = mid - 1;
    } else if (s > z.endS) {
      lo = mid + 1;
    } else {
      return z.limitKmh;
    }
  }
  return 50;
}

export function getSceneryLabel(theme: SceneryTheme): string {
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
    default:
      return 'Plateforme tramway';
  }
}

/**
 * Déport latéral constant de la voie opposée (-3.6 m) :
 * toutes les stations disposent de quais latéraux externes (gauche et droite), sans quai central.
 */
export function getOppositeTrackCenterOffsetAt(
  _stations: RouteStation[],
  _s: number
): number {
  return -3.6;
}

/**
 * Géométrie exacte de l'aiguillage d'entrée au terminus (30 m avant le début du quai -> début du quai)
 */
export function evaluateDiagonalTurnoutX(s: number, terminusS: number): number {
  const startS = terminusS - 76; // 30m avant début du quai (terminusS - 46)
  const endS = terminusS - 46;
  if (s <= startS) return 0;
  if (s >= endS) return -3.6;
  const t = (s - startS) / (endS - startS);
  const smooth = t * t * (3 - 2 * t);
  return -3.6 * smooth;
}

/**
 * Géométrie exacte de l'aiguillage de sortie du tiroir (voie de rangement -> voie de départ)
 * Lorsque la rame recule en cabine B depuis le tiroir (s décroissant de +42 à +4),
 * elle passe de x = 0 à x = -3.6 avant d'entrer à quai de départ.
 */
export function evaluateTiroirCrossoverX(s: number, terminusS: number): number {
  const startFromTiroir = terminusS + 42;
  const endAtPlatform = terminusS + 6;
  if (s >= startFromTiroir) return 0;
  if (s <= endAtPlatform) return -3.6;
  const t = (startFromTiroir - s) / (startFromTiroir - endAtPlatform);
  const smooth = t * t * (3 - 2 * t);
  return -3.6 * smooth;
}

/**
 * Aiguillage de sortie du tiroir origine (Voie 2 tiroir -> Voie 1 départ) :
 * lorsque la rame repart en sens croissant (+s) depuis s = -103 vers le quai de départ [-45, 0],
 * elle passe de x = -3.6 (entre s = -96 et s = -60) à x = 0.0 avant d'entrer en station.
 */
export function evaluateOriginTiroirCrossoverX(s: number, originS = 0): number {
  const startS = originS - 96;
  const endS = originS - 60;
  if (s <= startS) return -3.6;
  if (s >= endS) return 0;
  const t = (s - startS) / (endS - startS);
  const smooth = t * t * (3 - 2 * t);
  return -3.6 * (1 - smooth);
}

/**
 * Aiguillage diagonal d'entrée au terminus origine (Voie 2 arrivée -> Voie 1 départ) :
 * pour une rame arrivant en sens décroissant (-s) entre s = +54 et s = +24,
 * elle passe de x = -3.6 à x = 0.0 avant le quai de départ.
 */
export function evaluateOriginDiagonalTurnoutX(s: number, originS = 0): number {
  const startS = originS + 54;
  const endS = originS + 24;
  if (s >= startS) return -3.6;
  if (s <= endS) return 0;
  const t = (startS - s) / (startS - endS);
  const smooth = t * t * (3 - 2 * t);
  return -3.6 * (1 - smooth);
}

export function evaluateTerminusTiroirBranchX(
  s: number,
  terminusS: number,
  branch: 1 | 2
): number {
  if (branch === 1) return 0;
  const splitStart = terminusS + 52;
  const splitEnd = terminusS + 86;
  if (s <= splitStart) return 0;
  if (s >= splitEnd) return -3.6;
  const t = (s - splitStart) / (splitEnd - splitStart);
  const smooth = t * t * (3 - 2 * t);
  return -3.6 * smooth;
}

export function evaluateOriginTiroirBranchX(
  s: number,
  originS: number,
  branch: 1 | 2
): number {
  if (branch === 1) return -3.6;
  const splitStart = originS - 106;
  const splitEnd = originS - 140;
  if (s >= splitStart) return -3.6;
  if (s <= splitEnd) return 0;
  const t = (splitStart - s) / (splitStart - splitEnd);
  const smooth = t * t * (3 - 2 * t);
  return -3.6 * (1 - smooth);
}

/**
 * Voie de raccordement au dépôt d'Orly après les 2 emplacements du tiroir (~360 m jusqu'au faisceau ateliers).
 * SOUTHBOUND : s = orlyS + 168 .. orlyS + 218 bifurque de x = 0 à x = +4.0 puis file tout droit jusqu'au dépôt (+518).
 * NORTHBOUND : s = -220 .. -270 bifurque de x = -3.6 à x = -7.6 puis file jusqu'au dépôt (-568).
 */
export function evaluateOrlyDepotBranchX(
  s: number,
  orlyS: number,
  direction: Direction
): number {
  if (direction === 'SOUTHBOUND') {
    const startS = orlyS + 168;
    const endS = orlyS + 218;
    if (s <= startS) return 0;
    if (s >= endS) return 4.0;
    const t = (s - startS) / (endS - startS);
    const smooth = t * t * (3 - 2 * t);
    return 4.0 * smooth;
  }
  const startS = orlyS - 220;
  const endS = orlyS - 270;
  if (s >= startS) return -3.6;
  if (s <= endS) return -7.6;
  const t = (startS - s) / (startS - endS);
  const smooth = t * t * (3 - 2 * t);
  return -3.6 - 4.0 * smooth;
}

/**
 * Intervalle officiel entre rames T9 selon l'heure de la journée :
 * 5h–7h : 8 min | 7h–9h : 3 min | 9h–16h : 5 min | 16h–20h : 4 min | 20h–1h : 8 min
 */
export function getHeadwayMinutesAtHour(hour24: number): number {
  const h = ((hour24 % 24) + 24) % 24;
  if (h >= 5 && h < 7) return 8;
  if (h >= 7 && h < 9) return 3;
  if (h >= 9 && h < 16) return 5;
  if (h >= 16 && h < 20) return 4;
  return 8;
}

/**
 * Calcule l'abscisse s théorique correspondant à un temps horaire donné (en secondes depuis le départ du joueur).
 */
export function getScheduledPositionAtTime(
  stations: RouteStation[],
  targetTimeSec: number
): number | null {
  if (stations.length < 2) return null;
  const maxTime = stations[stations.length - 1].scheduledArrivalSec;
  if (targetTimeSec <= stations[0].scheduledDepartureSec) return stations[0].s;
  if (targetTimeSec >= maxTime) return null;

  for (let i = 0; i < stations.length - 1; i++) {
    const cur = stations[i];
    const next = stations[i + 1];
    if (targetTimeSec <= cur.scheduledDepartureSec) {
      return cur.s;
    }
    if (targetTimeSec <= next.scheduledArrivalSec) {
      const span = Math.max(1, next.scheduledArrivalSec - cur.scheduledDepartureSec);
      const frac = (targetTimeSec - cur.scheduledDepartureSec) / span;
      return cur.s + (next.s - cur.s) * Math.max(0, Math.min(1, frac));
    }
  }
  return null;
}

/**
 * Calcule le temps horaire théorique (en secondes) correspondant à une abscisse s sur la ligne.
 */
export function getScheduledTimeAtPosition(
  stations: RouteStation[],
  targetS: number
): number {
  const n = stations.length;
  if (n === 0) return 0;
  if (targetS <= stations[0].s) {
    return stations[0].scheduledDepartureSec - (stations[0].s - targetS) / 9.0;
  }
  const last = stations[n - 1];
  if (targetS >= last.s) {
    return last.scheduledArrivalSec + (targetS - last.s) / 9.0;
  }
  let lo = 0;
  let hi = n - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cur = stations[mid];
    const next = stations[mid + 1];
    if (targetS < cur.s) {
      hi = mid - 1;
    } else if (targetS > next.s) {
      lo = mid + 1;
    } else {
      const span = Math.max(1, next.s - cur.s);
      const frac = Math.max(0, Math.min(1, (targetS - cur.s) / span));
      return (
        cur.scheduledDepartureSec +
        (next.scheduledArrivalSec - cur.scheduledDepartureSec) * frac
      );
    }
  }
  return last.scheduledArrivalSec + (targetS - last.s) / 9.0;
}

export function formatServiceClock(
  startMinuteOfDay: number,
  offsetSec: number,
  withSeconds = false
): string {
  const totalSec = ((Math.round(startMinuteOfDay * 60 + offsetSec) % 86400) + 86400) % 86400;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (withSeconds) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
