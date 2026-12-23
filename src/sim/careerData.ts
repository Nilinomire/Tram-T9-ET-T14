import { Direction, LineId, RealismLevel, WeatherMode } from './types';

export interface CareerRankDef {
  level: 1 | 2 | 3 | 4 | 5;
  title: string;
  minXp: number;
  badgeColor: string;
  description: string;
}

export const CAREER_RANKS: CareerRankDef[] = [
  {
    level: 1,
    title: 'Élève Conducteur',
    minXp: 0,
    badgeColor: '#64748B',
    description: 'Formation initiale sur T9 et prise en main du Citadis 405.',
  },
  {
    level: 2,
    title: 'Conducteur T9',
    minXp: 550,
    badgeColor: '#0066CC',
    description: 'Habilitation commerciale double voie et gestion des terminus provisoires.',
  },
  {
    level: 3,
    title: 'Conducteur Tram-Train T14',
    minXp: 1450,
    badgeColor: '#00A88F',
    description: 'Habilitation voie unique, passages à niveau et Citadis Dualis.',
  },
  {
    level: 4,
    title: 'Conducteur Référent',
    minXp: 2700,
    badgeColor: '#D97706',
    description: 'Conduite en conditions dégradées, météo sévère et gestion de crise.',
  },
  {
    level: 5,
    title: 'Régulateur PCC',
    minXp: 4200,
    badgeColor: '#7C3AED',
    description: 'Maîtrise complète du réseau T9 / T14 et supervision opérationnelle.',
  },
];

export const MAX_SAFETY_POINTS = 12;
export const RECYCLING_PASS_SCORE = 75;
export const RECYCLING_RESTORE_POINTS = 6;
export const CAREER_STORAGE_KEY = 'tram_career_profile_v1';

export type CareerGrade = 'S' | 'A' | 'B' | 'C';
export type CareerMissionDifficulty = 'Formation' | 'Standard' | 'Soutenu' | 'Expert';
export type CareerStartType = 'PLATFORM' | 'DEPOT' | 'RELIEF';

export interface CareerMissionDef {
  id: string;
  code: string;
  title: string;
  subtitle: string;
  lineId: LineId;
  direction: Direction;
  startStationIdx: number;
  startStationName: string;
  targetTerminusStationId: string;
  targetTerminusName: string;
  isProvisionalTerminus: boolean;
  startMinuteOfDay: number;
  clockLabel: string;
  estimatedMinutes: number;
  weatherMode: WeatherMode;
  weatherLabel: string;
  realismLevel: RealismLevel;
  difficulty: CareerMissionDifficulty;
  xpReward: number;
  briefingNote: string;
  objectives: string[];
  requiredMissionIds: string[];
  requiredRankLevel?: number;
  unlocksLine?: LineId;
  isRecycling?: boolean;
  startsFromDepot?: boolean;
  endsAtDepot?: boolean;
  startType?: CareerStartType;
}

export const RECYCLING_MISSION: CareerMissionDef = {
  id: 'recyclage-securite',
  code: 'REC-01',
  title: 'Service de Recyclage / Évaluation',
  subtitle: 'Remise à niveau réglementaire obligatoire',
  lineId: 'T9',
  direction: 'SOUTHBOUND',
  startStationIdx: 5,
  startStationName: 'Porte de Choisy',
  targetTerminusStationId: 'mairie-de-vitry',
  targetTerminusName: 'Mairie de Vitry-sur-Seine',
  isProvisionalTerminus: true,
  startMinuteOfDay: 630, // 10:30
  clockLabel: '10:30',
  estimatedMinutes: 9,
  weatherMode: 'DRY',
  weatherLabel: 'Temps sec',
  realismLevel: 'CALM',
  difficulty: 'Formation',
  xpReward: 120,
  briefingNote:
    'Votre Capital Sécurité est tombé à 0. Effectuez ce parcours encadré sans aucune faute grave (0 feu R17 franchi, 0 collision, note minimale 75/100) pour récupérer 6 points.',
  objectives: [
    '0 franchissement de feu R17 / Carré rouge',
    '0 collision et respect strict des vitesses',
    'Obtenir au moins 75/100 à la feuille d’évaluation',
  ],
  requiredMissionIds: [],
  isRecycling: true,
};

export const CAREER_MISSIONS: CareerMissionDef[] = [
  {
    id: 't9-sortie-depot-matin',
    code: 'T9-01',
    title: 'Sortie dépôt & mise en ligne',
    subtitle: 'Premier service du matin vers Rouget de Lisle',
    lineId: 'T9',
    direction: 'NORTHBOUND',
    startStationIdx: 0,
    startStationName: "Aéroport d'Orly T4",
    targetTerminusStationId: 'rouget-de-lisle',
    targetTerminusName: 'Rouget de Lisle',
    isProvisionalTerminus: true,
    startMinuteOfDay: 315, // 05:15
    clockLabel: '05:15',
    estimatedMinutes: 11,
    weatherMode: 'DRY',
    weatherLabel: 'Aube sèche',
    realismLevel: 'CALM',
    difficulty: 'Formation',
    xpReward: 260,
    briefingNote:
      'Sortie matinale depuis le secteur d’Orly. Rejoignez le terminus provisoire de Rouget de Lisle avec une conduite souple et ponctuelle pour ouvrir l’exploitation de l’aube.',
    objectives: [
      'Arrêter la rame à ±50 cm des repères 45m',
      'Respecter l’horaire et l’allumage des feux',
      'Terminer au terminus provisoire Rouget de Lisle',
    ],
    requiredMissionIds: [],
    startsFromDepot: true,
    startType: 'DEPOT',
  },
  {
    id: 't9-pointe-am-choisy',
    code: 'T9-02',
    title: 'Renfort pointe matinale',
    subtitle: 'Charge élevée · Porte de Choisy → Mairie de Vitry',
    lineId: 'T9',
    direction: 'SOUTHBOUND',
    startStationIdx: 5,
    startStationName: 'Porte de Choisy',
    targetTerminusStationId: 'mairie-de-vitry',
    targetTerminusName: 'Mairie de Vitry-sur-Seine',
    isProvisionalTerminus: true,
    startMinuteOfDay: 480, // 08:00
    clockLabel: '08:00',
    estimatedMinutes: 10,
    weatherMode: 'DRY',
    weatherLabel: 'Temps sec',
    realismLevel: 'REALISTIC',
    difficulty: 'Standard',
    xpReward: 320,
    briefingNote:
      'Fréquence 3 minutes et quais très chargés. Utilisez les annonces sonores avant la fermeture des portes pour limiter les blocages et préserver le confort.',
    objectives: [
      'Réaliser une annonce préventive avant fermeture',
      'Éviter les freinages brusques avec rame pleine',
      'Terminer au terminus provisoire Mairie de Vitry',
    ],
    requiredMissionIds: ['t9-sortie-depot-matin'],
  },
  {
    id: 't9-pluie-vitry-rouget',
    code: 'T9-03',
    title: 'Navette sous pluie fine',
    subtitle: 'Adhérence réduite · Vitry → Rouget de Lisle',
    lineId: 'T9',
    direction: 'SOUTHBOUND',
    startStationIdx: 12,
    startStationName: 'Mairie de Vitry-sur-Seine',
    targetTerminusStationId: 'rouget-de-lisle',
    targetTerminusName: 'Rouget de Lisle',
    isProvisionalTerminus: true,
    startMinuteOfDay: 560, // 09:20
    clockLabel: '09:20',
    estimatedMinutes: 9,
    weatherMode: 'LIGHT_RAIN',
    weatherLabel: 'Pluie fine',
    realismLevel: 'REALISTIC',
    difficulty: 'Standard',
    xpReward: 340,
    briefingNote:
      'Les rails humides augmentent les distances d’arrêt. Anticipez les freinages en entrée de station et actionnez la sablière en cas d’enrayage.',
    objectives: [
      'Maîtriser le freinage progressif sur rail humide',
      'Zéro excès de vitesse en courbe et approche quai',
      'Desserte complète jusqu’à Rouget de Lisle',
    ],
    requiredMissionIds: ['t9-pointe-am-choisy'],
  },
  {
    id: 't9-midi-rouget-orly',
    code: 'T9-04',
    title: 'Relève Val-de-Marne',
    subtitle: 'Service méridien · Rouget de Lisle → Aéroport Orly T4',
    lineId: 'T9',
    direction: 'SOUTHBOUND',
    startStationIdx: 18,
    startStationName: 'Rouget de Lisle',
    targetTerminusStationId: 'aeroport-orly-t4',
    targetTerminusName: "Aéroport d'Orly T4",
    isProvisionalTerminus: false,
    startMinuteOfDay: 750, // 12:30
    clockLabel: '12:30',
    estimatedMinutes: 12,
    weatherMode: 'DRY',
    weatherLabel: 'Temps sec',
    realismLevel: 'REALISTIC',
    difficulty: 'Standard',
    xpReward: 360,
    briefingNote:
      'Section rapide du corridor sud jusqu’à l’aéroport. Maintenez la régularité horaire et respectez scrupuleusement les zones TIV et le giratoire.',
    objectives: [
      'Maintenir un retard inférieur à 2 minutes',
      'Franchir le giratoire et les signaux sans infraction',
      'Assurer l’arrivée propre à Orly T4',
    ],
    requiredMissionIds: ['t9-pluie-vitry-rouget'],
    startType: 'RELIEF',
  },
  {
    id: 't9-pointe-soir-paris13',
    code: 'T9-05',
    title: 'Pointe soir Paris 13e',
    subtitle: 'Corridor dense · Place d’Italie → Porte de Choisy',
    lineId: 'T9',
    direction: 'SOUTHBOUND',
    startStationIdx: 0,
    startStationName: "Place d'Italie",
    targetTerminusStationId: 'porte-de-choisy',
    targetTerminusName: 'Porte de Choisy',
    isProvisionalTerminus: true,
    startMinuteOfDay: 1035, // 17:15
    clockLabel: '17:15',
    estimatedMinutes: 9,
    weatherMode: 'DRY',
    weatherLabel: 'Crépuscule',
    realismLevel: 'REALISTIC',
    difficulty: 'Soutenu',
    xpReward: 390,
    briefingNote:
      'Circulation urbaine très dense dans le 13e arrondissement (correspondances M5/M6/M7/M14 et croisement T3a). Vigilance absolue sur les passages piétons et feux R17.',
    objectives: [
      'Anticipation stricte des traversées piétonnes R25',
      'Gestion des fortes affluences aux pôles d’échange',
      'Terminer au terminus provisoire Porte de Choisy',
    ],
    requiredMissionIds: ['t9-midi-rouget-orly'],
  },
  {
    id: 't9-brouillard-incidents',
    code: 'T9-06',
    title: 'Brouillard & aléas PCC',
    subtitle: 'Conditions dégradées · Habilitation T14 à la clé',
    lineId: 'T9',
    direction: 'NORTHBOUND',
    startStationIdx: 0,
    startStationName: "Aéroport d'Orly T4",
    targetTerminusStationId: 'rouget-de-lisle',
    targetTerminusName: 'Rouget de Lisle',
    isProvisionalTerminus: true,
    startMinuteOfDay: 1140, // 19:00
    clockLabel: '19:00',
    estimatedMinutes: 12,
    weatherMode: 'FOG',
    weatherLabel: 'Brouillard dense',
    realismLevel: 'INTENSE',
    difficulty: 'Expert',
    xpReward: 500,
    briefingNote:
      'Visibilité réduite à 130 m et forte probabilité d’incidents radio (bagage, malaise, signal). Appliquez les procédures et validez ce service pour débloquer le Tram-Train T14.',
    objectives: [
      'Gérer correctement tout incident PCC / radio',
      'Adapter votre vitesse dans le brouillard dense',
      'Débloquer la ligne Tram-Train T14',
    ],
    requiredMissionIds: ['t9-pointe-soir-paris13'],
    unlocksLine: 'T14',
  },
  {
    id: 't14-habilitation-esbly',
    code: 'T14-01',
    title: 'Habilitation Dualis T14',
    subtitle: 'Découverte voie unique · Esbly → Couilly',
    lineId: 'T14',
    direction: 'SOUTHBOUND',
    startStationIdx: 0,
    startStationName: 'Esbly',
    targetTerminusStationId: 'couilly-saint-germain-quincy',
    targetTerminusName: 'Couilly - Saint-Germain - Quincy',
    isProvisionalTerminus: true,
    startMinuteOfDay: 600, // 10:00
    clockLabel: '10:00',
    estimatedMinutes: 8,
    weatherMode: 'DRY',
    weatherLabel: 'Temps sec',
    realismLevel: 'CALM',
    difficulty: 'Standard',
    xpReward: 420,
    briefingNote:
      'Première prise en main du Citadis Dualis sur la voie unique du T14. Observez les vitesses élevées (70/80 km/h), les panneaux S et la fermeture des passages à niveau.',
    objectives: [
      'Actionner le signal sonore aux panneaux S',
      'Respecter les limites de vitesse entre gares',
      'Arriver à Couilly - Saint-Germain sans faute',
    ],
    requiredMissionIds: ['t9-brouillard-incidents'],
    startsFromDepot: true,
    startType: 'DEPOT',
  },
  {
    id: 't14-vallee-morin-express',
    code: 'T14-02',
    title: 'Vallée du Grand Morin',
    subtitle: 'Parcours intégral · Esbly → Crécy-la-Chapelle',
    lineId: 'T14',
    direction: 'SOUTHBOUND',
    startStationIdx: 0,
    startStationName: 'Esbly',
    targetTerminusStationId: 'crecy-la-chapelle',
    targetTerminusName: 'Crécy-la-Chapelle',
    isProvisionalTerminus: false,
    startMinuteOfDay: 870, // 14:30
    clockLabel: '14:30',
    estimatedMinutes: 15,
    weatherMode: 'LIGHT_RAIN',
    weatherLabel: 'Pluie fine',
    realismLevel: 'REALISTIC',
    difficulty: 'Soutenu',
    xpReward: 560,
    briefingNote:
      'Mission intégrale de 9,9 km ponctuée de 7 passages à niveau sur rails humides. Soignez le confort et la précision en gare.',
    objectives: [
      'Franchir les 7 passages à niveau en sécurité',
      'Assurer des arrêts doux à chaque gare',
      'Boucler le parcours en 15 min avec ponctualité',
    ],
    requiredMissionIds: ['t14-habilitation-esbly'],
  },
  {
    id: 't14-orage-crecy-retour',
    code: 'T14-03',
    title: 'Retour Crécy sous l’orage',
    subtitle: 'Mission experte · Crécy-la-Chapelle → Esbly',
    lineId: 'T14',
    direction: 'NORTHBOUND',
    startStationIdx: 0,
    startStationName: 'Crécy-la-Chapelle',
    targetTerminusStationId: 'esbly',
    targetTerminusName: 'Esbly',
    isProvisionalTerminus: false,
    startMinuteOfDay: 1110, // 18:30
    clockLabel: '18:30',
    estimatedMinutes: 15,
    weatherMode: 'STORM',
    weatherLabel: 'Orage fort',
    realismLevel: 'INTENSE',
    difficulty: 'Expert',
    xpReward: 680,
    briefingNote:
      'Orage violent et faible adhérence (μ = 0,09) au crépuscule sur le trajet retour. Gérez vos freinages bien en amont des gares et des passages à niveau.',
    objectives: [
      'Éviter tout freinage d’urgence sous l’orage',
      'Gérer les incidents sans perdre de points sécurité',
      'Ramener la rame à Esbly pour la correspondance Ligne P',
    ],
    requiredMissionIds: ['t14-vallee-morin-express'],
    startType: 'RELIEF',
  },
  {
    id: 't9-rentree-depot-nuit',
    code: 'T9-07',
    title: 'Dernière navette & rentrée dépôt',
    subtitle: 'Fin de service nocturne · Rouget → Dépôt d’Orly',
    lineId: 'T9',
    direction: 'SOUTHBOUND',
    startStationIdx: 18,
    startStationName: 'Rouget de Lisle',
    targetTerminusStationId: 'aeroport-orly-t4',
    targetTerminusName: "Aéroport d'Orly T4",
    isProvisionalTerminus: false,
    startMinuteOfDay: 1335, // 22:15
    clockLabel: '22:15',
    estimatedMinutes: 12,
    weatherMode: 'DRY',
    weatherLabel: 'Nuit claire',
    realismLevel: 'REALISTIC',
    difficulty: 'Soutenu',
    xpReward: 520,
    briefingNote:
      'Service de soirée à faible trafic. Vérifiez la vitesse, effectuez les annonces de fin de service et assurez la rentrée en douceur vers le dépôt d’Orly.',
    objectives: [
      'Maintenir une ponctualité irréprochable de nuit',
      'Effectuer l’annonce aux voyageurs avant le terminus',
      'Terminer la journée avec un score ≥ 80/100',
    ],
    requiredMissionIds: ['t14-orage-crecy-retour'],
    endsAtDepot: true,
  },
];

export interface CareerServiceRecord {
  id: string;
  missionId: string;
  missionCode: string;
  missionTitle: string;
  lineId: LineId;
  completedAtIso: string;
  score: number;
  grade: CareerGrade;
  xpEarned: number;
  safetyDelta: number;
  passed: boolean;
  isRecycling?: boolean;
  r17Infractions: number;
  collisions: number;
  instructorActive?: boolean;
  ecoScorePct?: number;
}

export interface CareerProfile {
  driverName: string;
  xp: number;
  safetyPoints: number;
  recyclageRequired: boolean;
  completedMissionIds: string[];
  bestScores: Record<string, number>;
  bestGrades: Record<string, CareerGrade>;
  totalServices: number;
  totalDistanceKm: number;
  totalIncidentsResolved: number;
  unlockedLines: LineId[];
  history: CareerServiceRecord[];
}

export function createDefaultCareerProfile(): CareerProfile {
  return {
    driverName: 'Conducteur',
    xp: 0,
    safetyPoints: MAX_SAFETY_POINTS,
    recyclageRequired: false,
    completedMissionIds: [],
    bestScores: {},
    bestGrades: {},
    totalServices: 0,
    totalDistanceKm: 0,
    totalIncidentsResolved: 0,
    unlockedLines: ['T9'],
    history: [],
  };
}

export function getRankForXp(xp: number): CareerRankDef {
  let current = CAREER_RANKS[0];
  for (const rank of CAREER_RANKS) {
    if (xp >= rank.minXp) {
      current = rank;
    }
  }
  return current;
}

export function getNextRankForXp(xp: number): CareerRankDef | null {
  for (const rank of CAREER_RANKS) {
    if (rank.minXp > xp) {
      return rank;
    }
  }
  return null;
}

export function isMissionUnlocked(
  mission: CareerMissionDef,
  profile: CareerProfile
): boolean {
  if (mission.isRecycling) {
    return profile.recyclageRequired || profile.safetyPoints <= 0;
  }
  if (profile.recyclageRequired || profile.safetyPoints <= 0) {
    return false;
  }
  if (mission.requiredRankLevel) {
    const rank = getRankForXp(profile.xp);
    if (rank.level < mission.requiredRankLevel) return false;
  }
  return mission.requiredMissionIds.every((id) =>
    profile.completedMissionIds.includes(id)
  );
}

export function getCareerMissionById(id: string): CareerMissionDef | undefined {
  if (id === RECYCLING_MISSION.id) return RECYCLING_MISSION;
  return CAREER_MISSIONS.find((m) => m.id === id);
}

export function loadCareerProfile(): CareerProfile {
  try {
    if (typeof localStorage === 'undefined') return createDefaultCareerProfile();
    const raw = localStorage.getItem(CAREER_STORAGE_KEY);
    if (!raw) return createDefaultCareerProfile();
    const parsed = JSON.parse(raw) as Partial<CareerProfile>;
    const defaults = createDefaultCareerProfile();
    const safetyPoints =
      typeof parsed.safetyPoints === 'number'
        ? Math.max(0, Math.min(MAX_SAFETY_POINTS, Math.round(parsed.safetyPoints)))
        : defaults.safetyPoints;
    const unlockedLines: LineId[] = Array.isArray(parsed.unlockedLines)
      ? Array.from(
          new Set<LineId>([
            'T9',
            ...parsed.unlockedLines.filter((l): l is LineId => l === 'T9' || l === 'T14'),
          ])
        )
      : ['T9'];
    return {
      driverName:
        typeof parsed.driverName === 'string' && parsed.driverName.trim().length > 0
          ? parsed.driverName.trim().slice(0, 32)
          : defaults.driverName,
      xp: typeof parsed.xp === 'number' && Number.isFinite(parsed.xp) ? Math.max(0, Math.round(parsed.xp)) : 0,
      safetyPoints,
      recyclageRequired: Boolean(parsed.recyclageRequired) || safetyPoints <= 0,
      completedMissionIds: Array.isArray(parsed.completedMissionIds)
        ? parsed.completedMissionIds.filter((x): x is string => typeof x === 'string')
        : [],
      bestScores: parsed.bestScores && typeof parsed.bestScores === 'object' ? parsed.bestScores : {},
      bestGrades: parsed.bestGrades && typeof parsed.bestGrades === 'object' ? parsed.bestGrades : {},
      totalServices: typeof parsed.totalServices === 'number' ? Math.max(0, parsed.totalServices) : 0,
      totalDistanceKm: typeof parsed.totalDistanceKm === 'number' ? Math.max(0, parsed.totalDistanceKm) : 0,
      totalIncidentsResolved:
        typeof parsed.totalIncidentsResolved === 'number'
          ? Math.max(0, parsed.totalIncidentsResolved)
          : 0,
      unlockedLines,
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 15) : [],
    };
  } catch {
    return createDefaultCareerProfile();
  }
}

export function saveCareerProfile(profile: CareerProfile): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CAREER_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore quota or privacy mode errors
  }
}

export function resetCareerProfile(): CareerProfile {
  const fresh = createDefaultCareerProfile();
  saveCareerProfile(fresh);
  return fresh;
}
