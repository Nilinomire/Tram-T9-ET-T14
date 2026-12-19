import {
  Direction,
  IntersectionState,
  M7Branch,
  M7DepotId,
  OrlyDepotSignal,
  RailStructureLandmark,
  RouteStation,
  SpeedZone,
  StationDef,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
} from './types';

export const M7_TOTAL_LINE_LENGTH_M = 22500;
export const M7_LINE_COLOR_HEX = '#F3A4BA';
export const M7_LINE_ACCENT_HEX = '#EC4899';
export const M7_OPPOSITE_TRACK_OFFSET_M = -3.85;
export const M7_BIFURCATION_WORLD_S = 16740;
export const M7_CHOISY_DEPOT_WORLD_S = 17960;
export const M7_LA_COURNEUVE_DEPOT_WORLD_S = -220;

export const M7_PHYSICS = {
  lengthM: 77.5,
  widthM: 2.46,
  heightM: 3.46,
  carCount: 5,
  doorsPerCarPerSide: 3,
  maxTheoreticalKmh: 100,
  serviceMaxKmh: 70,
  avgAccelMs2: 0.81,
  avgDecelMs2: 1.0,
  emergencyDecelMs2: 1.45,
  regenMinKmh: 3.5,
  nominalAirBar: 7.5,
  minAirBar: 6.4,
  maxAirBar: 8.1,
  voltageDc: 750,
};

/**
 * Référentiel complet des 38 stations de la ligne 7 du métro de Paris.
 * - 1 terminus nord (La Courneuve – 8 Mai 1945)
 * - 28 stations de tronc commun jusqu'à Maison Blanche (bifurcation)
 * - 4 stations branche Villejuif – Louis Aragon
 * - 5 stations branche Mairie d'Ivry
 * Total = 38 stations.
 */
export const M7_ALL_STATIONS: StationDef[] = [
  // --- Terminus Nord & Tronc Commun (29 stations) ---
  {
    id: 'm7-la-courneuve',
    index: 1,
    name: 'La Courneuve – 8 Mai 1945',
    city: 'La Courneuve',
    distanceM: 0,
    connections: ['T1'],
    platformSideSouthbound: 'LEFT',
    scenery: 'M7_TERMINUS_MODERN',
    dwellSeconds: 18,
    crowdLevel: 'HIGH',
    platformPassengers: 14,
    paxPer30Sec: 2.2,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'BOX',
    m7DecorNote: 'Terminus nord à 3 voies, accès direct au centre de dépannage de La Courneuve.',
    announcementNote: 'Correspondance tramway T1.',
  },
  {
    id: 'm7-fort-aubervilliers',
    index: 2,
    name: "Fort d'Aubervilliers",
    city: 'Aubervilliers',
    distanceM: 780,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_BOX_CONCRETE',
    dwellSeconds: 13,
    crowdLevel: 'MEDIUM',
    platformPassengers: 9,
    paxPer30Sec: 1.4,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'BOX',
  },
  {
    id: 'm7-quatre-chemins',
    index: 3,
    name: 'Aubervilliers – Pantin – Quatre Chemins',
    city: 'Aubervilliers / Pantin',
    distanceM: 1620,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_BOX_CONCRETE',
    dwellSeconds: 14,
    crowdLevel: 'HIGH',
    platformPassengers: 12,
    paxPer30Sec: 1.9,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'BOX',
  },
  {
    id: 'm7-porte-villette',
    index: 4,
    name: 'Porte de la Villette',
    city: 'Paris 19e',
    distanceM: 2480,
    connections: ['T3b'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 15,
    crowdLevel: 'HIGH',
    platformPassengers: 11,
    paxPer30Sec: 1.8,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    announcementNote: 'Cité des sciences et de l’industrie · Correspondance T3b.',
  },
  {
    id: 'm7-corentin-cariou',
    index: 5,
    name: 'Corentin Cariou',
    city: 'Paris 19e',
    distanceM: 3080,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 7,
    paxPer30Sec: 1.1,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-crimee',
    index: 6,
    name: 'Crimée',
    city: 'Paris 19e',
    distanceM: 3680,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 8,
    paxPer30Sec: 1.2,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-riquet',
    index: 7,
    name: 'Riquet',
    city: 'Paris 19e',
    distanceM: 4240,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 7,
    paxPer30Sec: 1.1,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-stalingrad',
    index: 8,
    name: 'Stalingrad',
    city: 'Paris 10e / 19e',
    distanceM: 4820,
    connections: ['M2', 'M5'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 15,
    crowdLevel: 'HIGH',
    platformPassengers: 13,
    paxPer30Sec: 2.0,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    announcementNote: 'Correspondances lignes 2 et 5.',
  },
  {
    id: 'm7-louis-blanc',
    index: 9,
    name: 'Louis Blanc',
    city: 'Paris 10e',
    distanceM: 5340,
    connections: ['M7bis'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 13,
    crowdLevel: 'MEDIUM',
    platformPassengers: 8,
    paxPer30Sec: 1.2,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    announcementNote: 'Correspondance ligne 7bis.',
  },
  {
    id: 'm7-chateau-landon',
    index: 10,
    name: 'Château-Landon',
    city: 'Paris 10e',
    distanceM: 5860,
    connections: ['RER E'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 7,
    paxPer30Sec: 1.1,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-gare-est',
    index: 11,
    name: "Gare de l'Est",
    city: 'Paris 10e',
    distanceM: 6380,
    connections: ['M4', 'M5', 'RER E', 'Ligne P'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_HUB_GRAND',
    dwellSeconds: 19,
    crowdLevel: 'HIGH',
    platformPassengers: 18,
    paxPer30Sec: 2.9,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    m7DecorNote: 'Grand pôle ferroviaire SNCF · forte affluence.',
    announcementNote: 'Correspondances lignes 4, 5, Transilien P et grandes lignes.',
  },
  {
    id: 'm7-poissonniere',
    index: 12,
    name: 'Poissonnière',
    city: 'Paris 9e / 10e',
    distanceM: 6960,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 7,
    paxPer30Sec: 1.1,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-cadet',
    index: 13,
    name: 'Cadet',
    city: 'Paris 9e',
    distanceM: 7480,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 8,
    paxPer30Sec: 1.2,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-le-peletier',
    index: 14,
    name: 'Le Peletier',
    city: 'Paris 9e',
    distanceM: 7980,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 7,
    paxPer30Sec: 1.0,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-chaussee-antin',
    index: 15,
    name: "Chaussée d'Antin – La Fayette",
    city: 'Paris 9e',
    distanceM: 8520,
    connections: ['M9'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_THEMATIC_CHAUSSEE',
    dwellSeconds: 16,
    crowdLevel: 'HIGH',
    platformPassengers: 14,
    paxPer30Sec: 2.3,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    m7DecorNote: 'Fresque murale du bicentenaire de la Révolution française (1989).',
    announcementNote: 'Correspondance ligne 9.',
  },
  {
    id: 'm7-opera',
    index: 16,
    name: 'Opéra',
    city: 'Paris 2e / 9e',
    distanceM: 9040,
    connections: ['M3', 'M8', 'RER A'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_HUB_GRAND',
    dwellSeconds: 18,
    crowdLevel: 'HIGH',
    platformPassengers: 17,
    paxPer30Sec: 2.7,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    m7DecorNote: 'Grand nœud de correspondance · Palais Garnier.',
    announcementNote: 'Correspondances lignes 3, 8 et RER A.',
  },
  {
    id: 'm7-pyramides',
    index: 17,
    name: 'Pyramides',
    city: 'Paris 1er',
    distanceM: 9620,
    connections: ['M14'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 15,
    crowdLevel: 'HIGH',
    platformPassengers: 12,
    paxPer30Sec: 1.9,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    announcementNote: 'Correspondance ligne 14.',
  },
  {
    id: 'm7-palais-royal',
    index: 18,
    name: 'Palais-Royal – Musée du Louvre',
    city: 'Paris 1er',
    distanceM: 10180,
    connections: ['M1'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_THEMATIC_LOUVRE',
    dwellSeconds: 17,
    crowdLevel: 'HIGH',
    platformPassengers: 15,
    paxPer30Sec: 2.4,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    m7DecorNote: 'Habillage culturel musée du Louvre & Kiosque des Noctambules.',
    announcementNote: 'Musée du Louvre · Correspondance ligne 1.',
  },
  {
    id: 'm7-pont-neuf',
    index: 19,
    name: 'Pont-Neuf',
    city: 'Paris 1er',
    distanceM: 10740,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_THEMATIC_PONT_NEUF',
    dwellSeconds: 13,
    crowdLevel: 'MEDIUM',
    platformPassengers: 9,
    paxPer30Sec: 1.3,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    m7DecorNote: 'Décor thématique Hôtel de la Monnaie : grands médaillons de pièces dorées.',
  },
  {
    id: 'm7-chatelet',
    index: 20,
    name: 'Châtelet',
    city: 'Paris 1er / 4e',
    distanceM: 11280,
    connections: ['M1', 'M4', 'M11', 'M14', 'RER A', 'RER B', 'RER D'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_HUB_GRAND',
    dwellSeconds: 20,
    crowdLevel: 'HIGH',
    platformPassengers: 20,
    paxPer30Sec: 3.1,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    m7DecorNote: 'Plus grand pôle souterrain de correspondance de la ligne 7.',
    announcementNote: 'Correspondances lignes 1, 4, 11, 14 et RER A, B, D.',
  },
  {
    id: 'm7-pont-marie',
    index: 21,
    name: 'Pont Marie',
    city: 'Paris 4e',
    distanceM: 11920,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 7,
    paxPer30Sec: 1.0,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-sully-morland',
    index: 22,
    name: 'Sully-Morland',
    city: 'Paris 4e',
    distanceM: 12460,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_THEMATIC_SULLY',
    dwellSeconds: 13,
    crowdLevel: 'MEDIUM',
    platformPassengers: 7,
    paxPer30Sec: 1.0,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    m7DecorNote: 'Quais modernisés aux tons minéraux et habillage épuré.',
  },
  {
    id: 'm7-jussieu',
    index: 23,
    name: 'Jussieu',
    city: 'Paris 5e',
    distanceM: 13180,
    connections: ['M10'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 15,
    crowdLevel: 'HIGH',
    platformPassengers: 13,
    paxPer30Sec: 2.0,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    announcementNote: 'Traversée sous la Seine · Correspondance ligne 10.',
  },
  {
    id: 'm7-place-monge',
    index: 24,
    name: 'Place Monge',
    city: 'Paris 5e',
    distanceM: 13760,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 8,
    paxPer30Sec: 1.2,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-censier-daubenton',
    index: 25,
    name: 'Censier-Daubenton',
    city: 'Paris 5e',
    distanceM: 14320,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 8,
    paxPer30Sec: 1.2,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-les-gobelins',
    index: 26,
    name: 'Les Gobelins',
    city: 'Paris 5e / 13e',
    distanceM: 14880,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 13,
    crowdLevel: 'MEDIUM',
    platformPassengers: 9,
    paxPer30Sec: 1.3,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-place-italie',
    index: 27,
    name: "Place d'Italie",
    city: 'Paris 13e',
    distanceM: 15480,
    connections: ['M5', 'M6'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_THEMATIC_PLACE_ITALIE',
    dwellSeconds: 17,
    crowdLevel: 'HIGH',
    platformPassengers: 16,
    paxPer30Sec: 2.5,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    m7DecorNote: 'Céramiques polychromes & pôle de correspondance du 13e.',
    announcementNote: 'Correspondances lignes 5 et 6.',
  },
  {
    id: 'm7-tolbiac',
    index: 28,
    name: 'Tolbiac',
    city: 'Paris 13e',
    distanceM: 16040,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 13,
    crowdLevel: 'MEDIUM',
    platformPassengers: 9,
    paxPer30Sec: 1.4,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-maison-blanche',
    index: 29,
    name: 'Maison Blanche',
    city: 'Paris 13e',
    distanceM: 16640,
    connections: ['M14'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_BIFURCATION_MB',
    dwellSeconds: 17,
    crowdLevel: 'HIGH',
    platformPassengers: 14,
    paxPer30Sec: 2.2,
    m7Branch: 'TRUNK',
    m7TunnelStyle: 'VAULT',
    m7DecorNote: 'Station de bifurcation sud · vérifiez la destination Villejuif ou Ivry.',
    announcementNote: 'Attention à la destination : bifurcation vers Villejuif ou Ivry. Correspondance ligne 14.',
  },

  // --- Branche Villejuif – Louis Aragon (4 stations) ---
  {
    id: 'm7-kremlin-bicetre',
    index: 30,
    name: 'Le Kremlin-Bicêtre',
    city: 'Le Kremlin-Bicêtre',
    distanceM: 17420,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_BOX_CONCRETE',
    dwellSeconds: 13,
    crowdLevel: 'MEDIUM',
    platformPassengers: 9,
    paxPer30Sec: 1.3,
    m7Branch: 'VILLEJUIF',
    m7TunnelStyle: 'BOX',
  },
  {
    id: 'm7-villejuif-leo-lagrange',
    index: 31,
    name: 'Villejuif – Léo Lagrange',
    city: 'Villejuif',
    distanceM: 18260,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_BOX_CONCRETE',
    dwellSeconds: 13,
    crowdLevel: 'MEDIUM',
    platformPassengers: 8,
    paxPer30Sec: 1.2,
    m7Branch: 'VILLEJUIF',
    m7TunnelStyle: 'BOX',
  },
  {
    id: 'm7-villejuif-pvc',
    index: 32,
    name: 'Villejuif – Paul Vaillant-Couturier',
    city: 'Villejuif',
    distanceM: 19060,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_BOX_CONCRETE',
    dwellSeconds: 13,
    crowdLevel: 'MEDIUM',
    platformPassengers: 8,
    paxPer30Sec: 1.2,
    m7Branch: 'VILLEJUIF',
    m7TunnelStyle: 'BOX',
  },
  {
    id: 'm7-villejuif-louis-aragon',
    index: 33,
    name: 'Villejuif – Louis Aragon',
    city: 'Villejuif',
    distanceM: 19920,
    connections: ['T7'],
    platformSideSouthbound: 'LEFT',
    scenery: 'M7_TERMINUS_MODERN',
    dwellSeconds: 20,
    crowdLevel: 'HIGH',
    platformPassengers: 13,
    paxPer30Sec: 2.0,
    m7Branch: 'VILLEJUIF',
    m7TunnelStyle: 'BOX',
    announcementNote: 'Terminus de la branche Villejuif · Correspondance tramway T7.',
  },

  // --- Branche Mairie d'Ivry (5 stations) ---
  {
    id: 'm7-porte-italie',
    index: 34,
    name: "Porte d'Italie",
    city: 'Paris 13e',
    distanceM: 17220,
    connections: ['T3a'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 14,
    crowdLevel: 'MEDIUM',
    platformPassengers: 10,
    paxPer30Sec: 1.5,
    m7Branch: 'IVRY',
    m7TunnelStyle: 'VAULT',
    announcementNote: 'Correspondance T3a.',
  },
  {
    id: 'm7-porte-choisy',
    index: 35,
    name: 'Porte de Choisy',
    city: 'Paris 13e',
    distanceM: 17820,
    connections: ['T3a', 'T9'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 15,
    crowdLevel: 'HIGH',
    platformPassengers: 12,
    paxPer30Sec: 1.8,
    m7Branch: 'IVRY',
    m7TunnelStyle: 'VAULT',
    m7DecorNote: 'Accès aux Ateliers de Choisy (maintenance MF 77).',
    announcementNote: 'Correspondances tramways T3a et T9.',
  },
  {
    id: 'm7-porte-ivry',
    index: 36,
    name: "Porte d'Ivry",
    city: 'Paris 13e',
    distanceM: 18420,
    connections: ['T3a'],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 13,
    crowdLevel: 'MEDIUM',
    platformPassengers: 9,
    paxPer30Sec: 1.3,
    m7Branch: 'IVRY',
    m7TunnelStyle: 'VAULT',
    announcementNote: 'Correspondance T3a.',
  },
  {
    id: 'm7-pierre-marie-curie',
    index: 37,
    name: 'Pierre et Marie Curie',
    city: 'Ivry-sur-Seine',
    distanceM: 19060,
    connections: [],
    platformSideSouthbound: 'RIGHT',
    scenery: 'M7_VAULT_WHITE',
    dwellSeconds: 12,
    crowdLevel: 'MEDIUM',
    platformPassengers: 7,
    paxPer30Sec: 1.1,
    m7Branch: 'IVRY',
    m7TunnelStyle: 'VAULT',
  },
  {
    id: 'm7-mairie-ivry',
    index: 38,
    name: "Mairie d'Ivry",
    city: 'Ivry-sur-Seine',
    distanceM: 19680,
    connections: [],
    platformSideSouthbound: 'LEFT',
    scenery: 'M7_TERMINUS_MODERN',
    dwellSeconds: 20,
    crowdLevel: 'HIGH',
    platformPassengers: 11,
    paxPer30Sec: 1.7,
    m7Branch: 'IVRY',
    m7TunnelStyle: 'VAULT',
    announcementNote: 'Terminus branche Ivry.',
  },
];

export const M7_TRUNK_STATIONS = M7_ALL_STATIONS.filter((s) => s.m7Branch === 'TRUNK');
export const M7_VILLEJUIF_STATIONS = M7_ALL_STATIONS.filter((s) => s.m7Branch === 'VILLEJUIF');
export const M7_IVRY_STATIONS = M7_ALL_STATIONS.filter((s) => s.m7Branch === 'IVRY');

export function getM7StationsForBranch(branch: M7Branch): StationDef[] {
  return [
    ...M7_TRUNK_STATIONS,
    ...(branch === 'VILLEJUIF' ? M7_VILLEJUIF_STATIONS : M7_IVRY_STATIONS),
  ];
}

export function getM7BranchDestinationName(branch: M7Branch): string {
  return branch === 'VILLEJUIF' ? 'Villejuif' : 'Ivry';
}

export function formatM7DirectionLabel(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes('courneuve')) return 'La Courneuve';
  if (lower.includes('villejuif') && lower.includes('aragon')) return 'Villejuif';
  if (lower.includes('mairie') && lower.includes('ivry')) return 'Ivry';
  return name;
}

export function getM7BranchShortCode(branch: M7Branch): string {
  return branch === 'VILLEJUIF' ? 'VJF' : 'IVR';
}

/**
 * Fréquences officielles adaptées (pointe ~2 min, creux ~4 min, soirée ~6 min).
 */
export function getM7HeadwayMinutesAtHour(hour24: number): number {
  const h = ((hour24 % 24) + 24) % 24;
  if ((h >= 7 && h < 9.5) || (h >= 16.5 && h < 20)) return 2;
  if (h >= 6 && h < 16.5) return 4;
  return 6;
}

export function getM7OppositeTrackOffsetAt(_stations: RouteStation[], _s: number): number {
  return M7_OPPOSITE_TRACK_OFFSET_M;
}

/**
 * Décalage latéral de la branche secondaire visible à la bifurcation de Maison Blanche.
 */
export function evaluateM7BifurcationBranchOffsetX(
  routeS: number,
  direction: Direction,
  routeLengthM: number,
  branch: M7Branch
): number {
  const worldS = direction === 'SOUTHBOUND' ? routeS : routeLengthM - routeS;
  const distFromSplit = worldS - M7_BIFURCATION_WORLD_S;
  if (distFromSplit <= 0) return 0;
  const t = Math.min(1, distFromSplit / 260);
  const eased = t * t * (3 - 2 * t);
  const sideSign = branch === 'VILLEJUIF' ? -1 : 1;
  return sideSign * (11.5 * eased + Math.max(0, distFromSplit - 260) * 0.045);
}

/**
 * Décalage latéral de la voie d'accès aux Ateliers de Choisy (branche Ivry).
 */
export function evaluateM7ChoisyDepotX(
  routeS: number,
  direction: Direction,
  routeLengthM: number
): number {
  const worldS = direction === 'SOUTHBOUND' ? routeS : routeLengthM - routeS;
  const dist = worldS - M7_CHOISY_DEPOT_WORLD_S;
  if (dist <= 0) return 0;
  const t = Math.min(1, dist / 180);
  return 7.8 * (t * t * (3 - 2 * t));
}

/**
 * Décalage latéral de l'accès au Centre de dépannage de La Courneuve (nord).
 */
export function evaluateM7LaCourneuveDepotX(
  routeS: number,
  direction: Direction,
  routeLengthM: number
): number {
  const worldS = direction === 'SOUTHBOUND' ? routeS : routeLengthM - routeS;
  if (worldS >= -10) return 0;
  const dist = Math.abs(worldS + 10);
  const t = Math.min(1, dist / 180);
  return -6.5 * (t * t * (3 - 2 * t));
}

/**
 * Retourne les stations propres à la branche sud NON sélectionnée par le joueur,
 * afin que TOUTE la ligne 7 (Villejuif + Mairie d'Ivry) soit simulée simultanément.
 */
export function getM7OtherBranchDefs(activeBranch: M7Branch): StationDef[] {
  const other: M7Branch = activeBranch === 'VILLEJUIF' ? 'IVRY' : 'VILLEJUIF';
  return getM7StationsForBranch(other).filter((s) => s.m7Branch === other);
}

/**
 * Temps de parcours physique réaliste MF 77 entre deux stations (m, km/h, m/s²),
 * avec marge de régulation pour garantir des horaires 100 % tenables.
 */
function computeRealisticM7RunSec(
  distM: number,
  cruiseKmh: number,
  recoveryMarginSec: number
): number {
  const ac = M7_PHYSICS.avgAccelMs2; // 0,81 m/s²
  const dc = M7_PHYSICS.avgDecelMs2; // 1,00 m/s²
  const v = Math.max(8, cruiseKmh / 3.6);
  const dAcc = (v * v) / (2 * ac);
  const dDec = (v * v) / (2 * dc);
  let tRun: number;
  if (distM >= dAcc + dDec) {
    tRun = v / ac + v / dc + (distM - dAcc - dDec) / v;
  } else {
    const vp = Math.sqrt((2 * distM) / (1 / ac + 1 / dc));
    tRun = vp / ac + vp / dc;
  }
  return Math.max(32, Math.round(tRun + recoveryMarginSec));
}

export function buildM7RouteData(
  direction: Direction,
  startStationOrder = 0,
  branch: M7Branch = 'VILLEJUIF',
  _startDepot: M7DepotId | null = null
): {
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
  bifurcationS: number;
} {
  const activeDefs = getM7StationsForBranch(branch);
  const routeLengthM = activeDefs[activeDefs.length - 1].distanceM;
  const orderedDefs =
    direction === 'SOUTHBOUND' ? activeDefs : [...activeDefs].reverse();

  // Horaires réalistes et 100 % tenables calculés sur la cinématique réelle MF 77
  // (0,81 m/s², -1,0 m/s², VL 70 / 60 Seine / 45 Maison Blanche / 40 terminus + marge 7 s)
  let elapsedSec = 0;
  const stations: RouteStation[] = orderedDefs.map((def, idx) => {
    const s =
      direction === 'SOUTHBOUND' ? def.distanceM : routeLengthM - def.distanceM;
    if (idx > 0) {
      const prevDef = orderedDefs[idx - 1];
      const segDist = Math.abs(def.distanceM - prevDef.distanceM);
      const midWorldS = (def.distanceM + prevDef.distanceM) * 0.5;
      const isSeine = midWorldS > 12450 && midWorldS < 13250;
      const isBifurc = Math.abs(midWorldS - M7_BIFURCATION_WORLD_S) < 380;
      const isTerminusApproach = idx === 1 || idx === orderedDefs.length - 1;
      const cruiseKmh = isBifurc
        ? 45
        : isTerminusApproach
          ? 52
          : isSeine
            ? 60
            : 68;
      elapsedSec += computeRealisticM7RunSec(segDist, cruiseKmh, 7);
    }
    const scheduledArrivalSec = elapsedSec;
    const dwell = idx === 0 ? 15 : idx === orderedDefs.length - 1 ? 20 : Math.max(14, def.dwellSeconds);
    const scheduledDepartureSec = scheduledArrivalSec + dwell;
    elapsedSec = scheduledDepartureSec;

    return {
      id: def.id,
      order: idx,
      name: def.name,
      city: def.city,
      s,
      connections: def.connections,
      platformSide:
        direction === 'SOUTHBOUND'
          ? def.platformSideSouthbound
          : def.platformSideSouthbound === 'LEFT'
            ? 'RIGHT'
            : 'LEFT',
      scenery: def.scenery,
      scheduledArrivalSec,
      scheduledDepartureSec,
      actualArrivalSec: null,
      actualDepartureSec: null,
      served: false,
      stopErrorM: null,
      dwellSeconds: dwell,
      crowdLevel: def.crowdLevel,
      platformPassengers: def.platformPassengers,
      paxPer30Sec: def.paxPer30Sec,
      paxAccumTimerSec: 0,
      lastServedSimSec: -999,
      m7Branch: def.m7Branch,
      m7TunnelStyle: def.m7TunnelStyle,
      m7DecorNote: def.m7DecorNote,
    };
  });

  const safeStartIdx = Math.max(0, Math.min(stations.length - 1, startStationOrder));
  const startS = stations[safeStartIdx]?.s ?? 0;

  // Segments de voie souterraine avec vraies lignes droites, courbes franches, S-bends et rampes
  const segments: TrackSegment[] = [];
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    const minS = Math.min(a.s, b.s);
    const maxS = Math.max(a.s, b.s);
    const len = maxS - minS;
    const midWorldS =
      direction === 'SOUTHBOUND' ? (minS + maxS) * 0.5 : routeLengthM - (minS + maxS) * 0.5;
    const isSeine = midWorldS > 12450 && midWorldS < 13250;
    const isBifurc = Math.abs(midWorldS - M7_BIFURCATION_WORLD_S) < 380;

    // 1. Alignement droit dans la zone de station + entrée/sortie de quai
    const p1 = minS + Math.min(95, len * 0.18);
    const p2 = minS + len * 0.5;
    const p3 = maxS - Math.min(95, len * 0.18);

    const pattern = i % 6;
    let c1 = 0;
    let c2 = 0;
    if (isBifurc) {
      c1 = branch === 'VILLEJUIF' ? -0.0031 : 0.0031;
      c2 = branch === 'VILLEJUIF' ? -0.0022 : 0.0022;
    } else if (isSeine) {
      c1 = 0.0026;
      c2 = -0.0024;
    } else if (pattern === 0) {
      // Grande ligne droite rapide
      c1 = 0;
      c2 = 0;
    } else if (pattern === 1) {
      // Virage ample à droite puis redressement
      c1 = 0.0028;
      c2 = 0.0014;
    } else if (pattern === 2) {
      // Courbe serrée à gauche (type Opéra / Pyramides)
      c1 = -0.0034;
      c2 = -0.0008;
    } else if (pattern === 3) {
      // S-bend réaliste
      c1 = 0.0027;
      c2 = -0.0027;
    } else if (pattern === 4) {
      // Ligne droite longue
      c1 = 0;
      c2 = 0;
    } else {
      // Courbe modérée à droite
      c1 = -0.0021;
      c2 = -0.0029;
    }

    const gradeDip = isSeine
      ? -28
      : isBifurc
        ? 18
        : i % 4 === 1
          ? -14
          : i % 4 === 3
            ? 14
            : ((i % 3) - 1) * 6;

    segments.push({
      startS: minS,
      endS: p1,
      curvature: 0,
      gradePerMille: 0,
      grassTrack: false,
      scenery: a.scenery,
    });
    segments.push({
      startS: p1,
      endS: p2,
      curvature: c1,
      gradePerMille: gradeDip,
      grassTrack: false,
      scenery: a.scenery,
    });
    segments.push({
      startS: p2,
      endS: p3,
      curvature: c2,
      gradePerMille: isSeine ? 26 : -gradeDip * 0.65,
      grassTrack: false,
      scenery: b.scenery,
    });
    segments.push({
      startS: p3,
      endS: maxS,
      curvature: 0,
      gradePerMille: 0,
      grassTrack: false,
      scenery: b.scenery,
    });
  }

  // Zones de vitesse (exploitation courante ~70 km/h max, ralentissements bifurcation & courbes serrées)
  const speedZones: SpeedZone[] = [
    { startS: -600, endS: routeLengthM + 600, limitKmh: 70, label: 'VL 70' },
  ];
  const bifurcationS =
    direction === 'SOUTHBOUND'
      ? M7_BIFURCATION_WORLD_S
      : routeLengthM - M7_BIFURCATION_WORLD_S;
  speedZones.push({
    startS: bifurcationS - 180,
    endS: bifurcationS + 260,
    limitKmh: 45,
    label: 'Bifurcation Maison Blanche · VL 45',
  });
  speedZones.push({
    startS: -600,
    endS: 120,
    limitKmh: 40,
    label: 'Approche terminus / atelier · VL 40',
  });
  speedZones.push({
    startS: routeLengthM - 160,
    endS: routeLengthM + 600,
    limitKmh: 40,
    label: 'Approche terminus · VL 40',
  });
  const seineCenterS =
    direction === 'SOUTHBOUND' ? 12820 : routeLengthM - 12820;
  speedZones.push({
    startS: seineCenterS - 240,
    endS: seineCenterS + 240,
    limitKmh: 60,
    label: 'Sous-fluvial Seine · VL 60',
  });

  // Signaux de cantonnement métro BAL (Vert / Jaune / Rouge) : sortie de quai + signal intermédiaire
  const intersections: IntersectionState[] = [];
  for (let i = 0; i < stations.length - 1; i++) {
    const prev = stations[i];
    const curr = stations[i + 1];
    const span = curr.s - prev.s;
    const exitS = prev.s + Math.min(54, span * 0.16);
    intersections.push({
      id: `m7-bal-exit-${prev.id}`,
      name: `C${String(i * 2 + 1).padStart(2, '0')} · Sortie ${prev.name}`,
      kind: 'STATION_EXIT',
      s: exitS,
      widthM: 2,
      loopRangeM: 90,
      minRoadGreenLeft: 0,
      stationId: prev.id,
      phase: 'TRAM_ACTIVE',
      phaseTimer: 0,
      tramActiveElapsed: 0,
      r17: 'VERTICAL',
      sacDiamond: false,
      sacExclamation: false,
      sacBlinkPhase: 0,
      r17Rev: 'VERTICAL',
      loopTriggered: false,
      clearanceTimeLeft: 0,
      vehicles: [],
      pedestriansOffset: 0,
      spawnCooldown: 999,
      violationLogged: false,
    });
    if (span >= 460) {
      intersections.push({
        id: `m7-bal-mid-${prev.id}`,
        name: `C${String(i * 2 + 2).padStart(2, '0')} · Tunnel ${prev.name}`,
        kind: 'SPACING_SWITCH',
        s: prev.s + span * 0.56,
        widthM: 2,
        loopRangeM: 90,
        minRoadGreenLeft: 0,
        stationId: curr.id,
        phase: 'TRAM_ACTIVE',
        phaseTimer: 0,
        tramActiveElapsed: 0,
        r17: 'VERTICAL',
        sacDiamond: false,
        sacExclamation: false,
        sacBlinkPhase: 0,
        r17Rev: 'VERTICAL',
        loopTriggered: false,
        clearanceTimeLeft: 0,
        vehicles: [],
        pedestriansOffset: 0,
        spawnCooldown: 999,
        violationLogged: false,
      });
    }
  }

  // Repères d'arrêt pile en toute fin de quai (juste avant le tympan du tunnel!)
  const signs: TrackSign[] = [];
  for (const st of stations) {
    signs.push({
      id: `m7-stop-${st.id}`,
      s: st.s + 2.5,
      kind: 'STOP_45M',
      label: 'T',
      lateralX: st.platformSide === 'RIGHT' ? 1.95 : -1.95,
    });
  }
  signs.push({
    id: 'm7-bif-sign',
    s: bifurcationS - 110,
    kind: 'SWITCH_AHEAD',
    label: branch === 'VILLEJUIF' ? 'VILLEJUIF' : 'IVRY',
    lateralX: 2.0,
  });

  // Ouvrages remarquables souterrains
  const structures: RailStructureLandmark[] = [
    {
      id: 'm7-bifurcation-pc',
      kind: 'M7_BIFURCATION_PETITE_CEINTURE',
      label: 'Ouvrage de bifurcation · Petite Ceinture (Maison Blanche)',
      startS: bifurcationS - 120,
      endS: bifurcationS + 260,
    },
    {
      id: 'm7-seine-crossing',
      kind: 'M7_SEINE_CROSSING_TUNNEL',
      label: 'Traversée sous la Seine (Sully-Morland – Jussieu)',
      startS: seineCenterS - 280,
      endS: seineCenterS + 280,
    },
  ];
  if (branch === 'IVRY') {
    const choisys =
      direction === 'SOUTHBOUND'
        ? M7_CHOISY_DEPOT_WORLD_S
        : routeLengthM - M7_CHOISY_DEPOT_WORLD_S;
    structures.push({
      id: 'm7-choisy-portal',
      kind: 'M7_CHOISY_WORKSHOP_PORTAL',
      label: 'Raccordement Ateliers de Choisy (MF 77)',
      startS: choisys - 90,
      endS: choisys + 140,
    });
  }
  const lcPortalS =
    direction === 'SOUTHBOUND' ? -80 : routeLengthM + 80;
  structures.push({
    id: 'm7-lc-depot-portal',
    kind: 'M7_LA_COURNEUVE_DEPOT_PORTAL',
    label: 'Centre de dépannage de La Courneuve',
    startS: Math.min(lcPortalS - 120, lcPortalS + 120),
    endS: Math.max(lcPortalS - 120, lcPortalS + 120),
  });

  // Signaux de retournement terminus & dépôt Choisy / La Courneuve
  const terminusSwitch: TerminusSwitchSignal = {
    id: 'm7-term-switch',
    name: `Manœuvre terminus ${stations[stations.length - 1].name}`,
    s: routeLengthM - 70,
    switchStartS: routeLengthM - 45,
    switchEndS: routeLengthM,
    aspect: 'GREEN_VERTICAL',
    occupiedTimer: 0,
    directToDeparture: true,
    violationLogged: false,
  };
  const originSwitch: TerminusSwitchSignal = {
    id: 'm7-orig-switch',
    name: `Manœuvre terminus ${stations[0].name}`,
    s: 70,
    switchStartS: 45,
    switchEndS: 0,
    aspect: 'GREEN_VERTICAL',
    occupiedTimer: 0,
    directToDeparture: true,
    violationLogged: false,
  };
  const orlyDepotSignal: OrlyDepotSignal = {
    id: 'm7-depot-sig',
    name:
      branch === 'IVRY'
        ? 'Raccordement Ateliers de Choisy'
        : 'Centre de dépannage La Courneuve',
    s:
      branch === 'IVRY'
        ? direction === 'SOUTHBOUND'
          ? M7_CHOISY_DEPOT_WORLD_S - 60
          : routeLengthM - M7_CHOISY_DEPOT_WORLD_S - 60
        : -60,
    switchStartS:
      branch === 'IVRY'
        ? direction === 'SOUTHBOUND'
          ? M7_CHOISY_DEPOT_WORLD_S
          : routeLengthM - M7_CHOISY_DEPOT_WORLD_S
        : -10,
    depotEndS:
      branch === 'IVRY'
        ? direction === 'SOUTHBOUND'
          ? M7_CHOISY_DEPOT_WORLD_S + 260
          : routeLengthM - M7_CHOISY_DEPOT_WORLD_S + 260
        : -260,
    routedToDepot: false,
    aspect: 'TO_LINE',
  };

  return {
    stations,
    intersections,
    terminusSwitch,
    originSwitch,
    orlyDepotSignal,
    signs,
    speedZones,
    segments,
    structures,
    routeLengthM,
    startS,
    bifurcationS,
  };
}
