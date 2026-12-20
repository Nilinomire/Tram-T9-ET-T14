import {
  Direction,
  LineId,
  M7Branch,
  M7SecondaryBranchTrain,
  RegulationPaceMode,
  RouteStation,
  StationDef,
} from './types';
import {
  M7_BIFURCATION_WORLD_S,
  M7_CHOISY_DEPOT_WORLD_S,
  M7_OPPOSITE_TRACK_OFFSET_M,
  getM7BranchDestinationName,
} from './m7LineData';

export { M7_BIFURCATION_WORLD_S };

export const MF77_CAR_COUNT = 5;
export const MF77_CAR_LEN_M = 15.1;
export const MF77_GAP_LEN_M = 0.4;
export const MF77_LENGTH_M = 77.5;
export const MF77_DOOR_COUNT = 15;

export const MF77_DOOR_CENTERS_M: number[] = Array.from(
  { length: MF77_CAR_COUNT },
  (_, carIdx) =>
    [0, 1, 2].map((d) =>
      Number((0.2 + carIdx * (MF77_CAR_LEN_M + MF77_GAP_LEN_M) + (d + 0.5) * (MF77_CAR_LEN_M / 3)).toFixed(2))
    )
).flat();

export const M7_STATION_START_OFFSET_M = -78;
export const M7_STATION_END_OFFSET_M = 3;
export const M7_PLATFORM_TOP_Y = 1.02;
export const M7_EYE_HEIGHT_M = 1.7;
export const M7_PLATFORM_EYE_Y = 2.72; // M7_PLATFORM_TOP_Y + M7_EYE_HEIGHT_M
export const M7_TRACK_EYE_Y = 1.72;
export const M7_BENCH_EYE_Y = 2.18;

/**
 * Shared longitudinal offsets relative to `pStart = st.s + M7_STATION_START_OFFSET_M`
 * so 3D rendered geometry and walking collision hitboxes match 1:1 with zero drift.
 */
export const M7_BENCH_OFFSETS_M = [16, 32, 49, 65] as const;
export const M7_TRASH_BIN_OFFSETS_M = [9, 40.5, 72] as const;
export const M7_SOS_BOX_OFFSETS_M = [24, 57] as const;
export const M7_ROUTE_MAP_OFFSETS_M = [13, 68] as const;
export const M7_NAMEPLATE_OFFSETS_M = [18, 40.5, 63] as const;
export const M7_EXIT_ALCOVE_OFFSETS_M = [10, 71] as const;

export function getM7PlatformBounds() {
  return {
    rightEdgeX: 1.36,
    rightWallX: 4.48,
    leftEdgeX: M7_OPPOSITE_TRACK_OFFSET_M - 1.36, // -5.21
    leftWallX: M7_OPPOSITE_TRACK_OFFSET_M - 4.48, // -8.33
    tunnelLeftX: M7_OPPOSITE_TRACK_OFFSET_M - 2.05, // -5.90
    tunnelRightX: 2.05,
  };
}

export function isPointOnM7Platform(
  stations: Pick<RouteStation, 's'>[],
  worldS: number,
  worldX: number
): boolean {
  const b = getM7PlatformBounds();
  const inRightPlat = worldX >= b.rightEdgeX && worldX <= b.rightWallX + 0.08;
  const inLeftPlat = worldX <= b.leftEdgeX && worldX >= b.leftWallX - 0.08;
  if (!inRightPlat && !inLeftPlat) return false;
  return stations.some(
    (st) => worldS >= st.s + M7_STATION_START_OFFSET_M - 0.5 && worldS <= st.s + M7_STATION_END_OFFSET_M + 0.5
  );
}

export function getM7GroundElevationAt(
  stations: Pick<RouteStation, 's'>[],
  worldS: number,
  worldX: number
): number {
  return isPointOnM7Platform(stations, worldS, worldX) ? M7_PLATFORM_EYE_Y : M7_TRACK_EYE_Y;
}

export interface M7WalkCollisionInput {
  s: number;
  x: number;
  stations: Pick<RouteStation, 's' | 'order' | 'name' | 'platformPassengers'>[];
  intersections: { s: number; id: string }[];
  bifurcationS: number | null;
  direction: Direction;
  routeLengthM: number;
  activeBranch: M7Branch;
  originS: number;
  physicalEndS: number;
}

/**
 * Resolves physical walking collisions on Metro Line 7 against the exact same
 * offsets and dimensions used by m7Renderer.ts:
 * - Tunnel walls, station tiled walls & bifurcation vault walls
 * - Thick end-of-platform concrete bulkheads (open only at Track 1 & Track 2 portals)
 * - 4 RATP benches per platform, Vigipirate trash bins, wall-mounted SOS boxes
 * - End-of-platform safety guardrails, mirror housings, 'T' stop boards, and BAL signal masts
 * - 750V DC third-rail protective covers & track buffer stops
 */
export function resolveM7WalkCollision(input: M7WalkCollisionInput): { s: number; x: number } {
  let ws = Math.max(input.originS - 190, Math.min(input.physicalEndS + 140, input.s));
  let wx = input.x;
  const PLAYER_R = 0.25;
  const b = getM7PlatformBounds();

  const worldS = input.direction === 'SOUTHBOUND' ? ws : input.routeLengthM - ws;
  const inBifurcZone =
    worldS > M7_BIFURCATION_WORLD_S - 110 && worldS < M7_BIFURCATION_WORLD_S + 260;
  const nearChoisy =
    input.activeBranch === 'IVRY' && Math.abs(worldS - M7_CHOISY_DEPOT_WORLD_S) < 160;

  let activeStation: Pick<RouteStation, 's' | 'order' | 'name' | 'platformPassengers'> | null = null;
  for (const st of input.stations) {
    if (ws >= st.s + M7_STATION_START_OFFSET_M - 0.5 && ws <= st.s + M7_STATION_END_OFFSET_M + 0.5) {
      activeStation = st;
      break;
    }
  }

  const pushAABB = (x0: number, x1: number, s0: number, s1: number) => {
    const minX = Math.min(x0, x1) - PLAYER_R;
    const maxX = Math.max(x0, x1) + PLAYER_R;
    const minS = Math.min(s0, s1) - PLAYER_R;
    const maxS = Math.max(s0, s1) + PLAYER_R;
    if (wx > minX && wx < maxX && ws > minS && ws < maxS) {
      const penLeft = wx - minX;
      const penRight = maxX - wx;
      const penBack = ws - minS;
      const penFront = maxS - ws;
      const minPen = Math.min(penLeft, penRight, penBack, penFront);
      if (minPen === penLeft) wx = minX;
      else if (minPen === penRight) wx = maxX;
      else if (minPen === penBack) ws = minS;
      else ws = maxS;
    }
  };

  const pushCircle = (cx: number, cs: number, radius: number) => {
    const diffX = wx - cx;
    const diffS = ws - cs;
    const d = Math.hypot(diffX, diffS);
    const minD = radius + PLAYER_R;
    if (d < minD) {
      if (d < 0.001) {
        wx = cx + minD;
      } else {
        wx = cx + (diffX / d) * minD;
        ws = cs + (diffS / d) * minD;
      }
    }
  };

  // 1. Murs latéraux stricts (station large vs tunnel étroit vs bifurcation élargie)
  const wallLeft = activeStation
    ? b.leftWallX
    : inBifurcZone
      ? M7_OPPOSITE_TRACK_OFFSET_M - 6.8
      : b.tunnelLeftX;
  const wallRight = activeStation
    ? b.rightWallX
    : inBifurcZone || nearChoisy
      ? 6.2
      : b.tunnelRightX;
  wx = Math.max(wallLeft + PLAYER_R, Math.min(wallRight - PLAYER_R, wx));

  // 2. Tympans de bout de quai (ouverts UNIQUEMENT aux portails de Voie 1 et Voie 2) & mobilier de station
  for (const st of input.stations) {
    if (Math.abs(ws - st.s) > 92) continue;
    const pStart = st.s + M7_STATION_START_OFFSET_M; // st.s - 78
    const pEnd = st.s + M7_STATION_END_OFFSET_M; // st.s + 3

    // Tympans béton épais aux extrémités de station (seuls les gabarits voies restent ouverts)
    for (const portalS of [pStart, pEnd]) {
      pushAABB(b.leftWallX - 0.3, M7_OPPOSITE_TRACK_OFFSET_M - 1.38, portalS - 0.28, portalS + 0.28);
      pushAABB(M7_OPPOSITE_TRACK_OFFSET_M + 1.38, -1.38, portalS - 0.28, portalS + 0.28);
      pushAABB(1.38, b.rightWallX + 0.3, portalS - 0.28, portalS + 0.28);
    }

    // 4 bancs RATP sur chacun des deux quais (mêmes positions que m7Renderer)
    for (const off of M7_BENCH_OFFSETS_M) {
      const bPos = pStart + off;
      for (const bx of [3.62, M7_OPPOSITE_TRACK_OFFSET_M - 3.62]) {
        pushAABB(bx - 0.34, bx + 0.34, bPos - 1.35, bPos + 1.35);
      }
    }

    // Corbeilles Vigipirate inox + sac sur chacun des deux quais
    for (const off of M7_TRASH_BIN_OFFSETS_M) {
      const binPos = pStart + off;
      const pushBin = (cx: number, cs: number, inwardDir: number) => {
        const diffX = wx - cx;
        const diffS = ws - cs;
        const d = Math.hypot(diffX, diffS);
        const minD = 0.26 + PLAYER_R;
        if (d < minD) {
          if (d < 0.001) {
            wx = cx + inwardDir * minD;
          } else {
            wx = cx + (diffX / d) * minD;
            ws = cs + (diffS / d) * minD;
          }
        }
      };
      pushBin(3.8, binPos, -1);
      pushBin(M7_OPPOSITE_TRACK_OFFSET_M - 3.8, binPos, 1);
    }

    // Bornes SOS / extincteur plaquées aux piédroits
    for (const off of M7_SOS_BOX_OFFSETS_M) {
      const sosPos = pStart + off;
      pushAABB(4.12, 4.48, sosPos - 0.42, sosPos + 0.42);
      pushAABB(M7_OPPOSITE_TRACK_OFFSET_M - 4.48, M7_OPPOSITE_TRACK_OFFSET_M - 4.12, sosPos - 0.42, sosPos + 0.42);
    }

    // Garde-corps d'extrémité de quai (côté bordure avant le tunnel) + boîtiers miroirs + poteaux « T »
    pushAABB(1.42, 2.75, pEnd - 0.62, pEnd - 0.36);
    pushAABB(M7_OPPOSITE_TRACK_OFFSET_M - 2.75, M7_OPPOSITE_TRACK_OFFSET_M - 1.42, pStart + 0.36, pStart + 0.62);
    pushCircle(1.88, pEnd - 0.5, 0.16);
    pushCircle(1.88 + 0.68, pEnd - 0.5, 0.14);
    pushCircle(M7_OPPOSITE_TRACK_OFFSET_M - 1.88, pStart + 0.5, 0.16);
    pushCircle(M7_OPPOSITE_TRACK_OFFSET_M - 1.88 - 0.68, pStart + 0.5, 0.14);
  }

  // 3. Mâts de signaux BAL & signaux Maison Blanche
  for (const ix of input.intersections) {
    if (Math.abs(ix.s - ws) > 12) continue;
    pushCircle(1.98, ix.s, 0.22);
    pushCircle(M7_OPPOSITE_TRACK_OFFSET_M - 1.98, ix.s, 0.22);
  }
  if (input.bifurcationS !== null && Math.abs(ws - (input.bifurcationS - 28)) < 8) {
    pushCircle(-1.42, input.bifurcationS - 28, 0.22);
    pushCircle(1.98, input.bifurcationS - 28, 0.22);
  }

  // 4. Capots de 3e rail 750 V CC en tunnel (évite traversée dans les piédroits/rails électriques)
  if (!activeStation && !inBifurcZone) {
    pushAABB(0.98, 1.18, ws - 2, ws + 2);
    pushAABB(M7_OPPOSITE_TRACK_OFFSET_M - 1.18, M7_OPPOSITE_TRACK_OFFSET_M - 0.98, ws - 2, ws + 2);
  }

  // 5. Heurtoirs physiques d'extrémité
  pushAABB(-1.15, 1.15, input.originS - 189.2, input.originS - 187.4);
  pushAABB(
    M7_OPPOSITE_TRACK_OFFSET_M - 1.15,
    M7_OPPOSITE_TRACK_OFFSET_M + 1.15,
    input.physicalEndS + 137.4,
    input.physicalEndS + 139.2
  );

  // Réappliquer le serrage mur au cas où un pushAABB pousse vers une paroi
  wx = Math.max(wallLeft + PLAYER_R, Math.min(wallRight - PLAYER_R, wx));

  return { s: ws, x: wx };
}

/**
 * Empêche le joueur debout à l'intérieur d'une rame MF 77 de traverser les parois,
 * les banquettes / coins salons latéraux ou les cloisons d'intercirculation.
 */
export function resolveMf77InteriorWalkCollision(relX: number, relS: number): { x: number; s: number } {
  const halfCarWidthM = 1.16; // MF 77 = 2.40 m extérieur, ~2.32 m intérieur
  const seatDepthM = 0.44;
  const maxS = MF77_LENGTH_M - 1.8;
  const minS = 1.8;
  let cs = Math.max(minS, Math.min(maxS, relS));
  // Corridor central dégagé entre les banquettes/coins salons (larg. ~1.44 m),
  // légèrement élargi face aux portes coulissantes.
  const localMod = ((cs - 0.2) % (MF77_CAR_LEN_M + MF77_GAP_LEN_M));
  const nearDoor =
    Math.abs(localMod - 2.52) < 0.85 ||
    Math.abs(localMod - 7.55) < 0.85 ||
    Math.abs(localMod - 12.58) < 0.85;
  const limitX = nearDoor ? halfCarWidthM - 0.14 : halfCarWidthM - seatDepthM;
  let cx = Math.max(-limitX, Math.min(limitX, relX));
  return { x: cx, s: cs };
}

/**
 * Génère les rames actives sur la branche sud secondaire (Villejuif ou Ivry)
 * afin que toute la ligne 7 soit exploitée simultanément des deux côtés de la bifurcation.
 */
export function createInitialM7SecondaryTrains(
  secBranch: M7Branch,
  secDefs: Pick<StationDef, 'id' | 'name' | 'distanceM'>[],
  headwayMin: number
): M7SecondaryBranchTrain[] {
  const secDestSouth = getM7BranchDestinationName(secBranch);
  const secMaxDist = Math.max(
    800,
    ...secDefs.map((d) => Math.max(0, d.distanceM - M7_BIFURCATION_WORLD_S))
  );
  const baseTrains: {
    suffix: string;
    direction: Direction;
    frac: number;
    speedMs: number;
    doorState: M7SecondaryBranchTrain['doorState'];
    dwellTimer: number;
    delaySec: number;
  }[] = [
    { suffix: 'S1', direction: 'SOUTHBOUND', frac: 0.18, speedMs: 12.5, doorState: 'CLOSED', dwellTimer: 0, delaySec: 0 },
    { suffix: 'S2', direction: 'SOUTHBOUND', frac: 0.64, speedMs: 10.8, doorState: 'CLOSED', dwellTimer: 0, delaySec: 60 },
    { suffix: 'N1', direction: 'NORTHBOUND', frac: 0.42, speedMs: 11.8, doorState: 'CLOSED', dwellTimer: 0, delaySec: 0 },
    { suffix: 'N2', direction: 'NORTHBOUND', frac: 0.88, speedMs: 0, doorState: 'OPEN', dwellTimer: 8, delaySec: 0 },
  ];
  if (headwayMin <= 2) {
    baseTrains.push({
      suffix: 'S3',
      direction: 'SOUTHBOUND',
      frac: 0.41,
      speedMs: 13.0,
      doorState: 'CLOSED',
      dwellTimer: 0,
      delaySec: 0,
    });
  }

  return baseTrains.map((cfg) => {
    const branchDistM = Math.round(secMaxDist * cfg.frac);
    let nearestName = secDefs[0]?.name ?? secDestSouth;
    let bestD = Infinity;
    for (const d of secDefs) {
      const dist = Math.abs(Math.max(0, d.distanceM - M7_BIFURCATION_WORLD_S) - branchDistM);
      if (dist < bestD) {
        bestD = dist;
        nearestName = d.name;
      }
    }
    return {
      id: `m7-sec-${secBranch}-${cfg.suffix}`,
      branch: secBranch,
      direction: cfg.direction,
      worldS: M7_BIFURCATION_WORLD_S + branchDistM,
      branchDistM,
      speedMs: cfg.speedMs,
      doorState: cfg.doorState,
      dwellTimer: cfg.dwellTimer,
      currentStationName: nearestName,
      destinationLabel: cfg.direction === 'SOUTHBOUND' ? secDestSouth : 'La Courneuve',
      waitingAtBifurcation: false,
      scheduleDelaySec: cfg.delaySec,
      paceMode: 'NORMAL',
      plannedHoldSec: 0,
      skipNextStop: false,
      skipTargetStationId: null,
      skipTargetStationName: null,
      lastServedStationId: null,
    };
  });
}

/**
 * Avance d'un pas physique une rame de la branche secondaire M7 en respectant :
 * - L'espacement de sécurité avec la rame précédente de la même voie
 * - Les ordres manuels PCC (retenue +60s, libération, allure 30 km/h / rattrapage, saut d'arrêt)
 * - L'anti-conflit de Maison Blanche si le joueur verrouille la bifurcation
 */
export function stepM7SecondaryBranchTrain(
  stTrain: M7SecondaryBranchTrain,
  allBranchTrains: M7SecondaryBranchTrain[],
  secStations: { id: string; name: string; distanceM: number; branch: M7Branch }[],
  secMaxDist: number,
  secBranch: M7Branch,
  secInterrupted: boolean,
  playerLocksBif: boolean,
  dt: number
): void {
  const secDestSouth = getM7BranchDestinationName(secBranch);
  const pace: RegulationPaceMode = stTrain.paceMode ?? 'NORMAL';

  if (secInterrupted) {
    stTrain.speedMs = Math.max(0, stTrain.speedMs - 1.3 * dt);
    return;
  }

  if ((stTrain.plannedHoldSec ?? 0) > 0) {
    stTrain.plannedHoldSec = Math.max(0, (stTrain.plannedHoldSec ?? 0) - dt);
  }

  if (stTrain.dwellTimer > 0) {
    stTrain.dwellTimer = Math.max(0, stTrain.dwellTimer - dt);
    stTrain.doorState = stTrain.dwellTimer > 2.5 ? 'OPEN' : 'CLOSING';
    stTrain.speedMs = 0;
    return;
  }
  stTrain.doorState = 'CLOSED';

  const nearBifNorthbound = stTrain.direction === 'NORTHBOUND' && stTrain.branchDistM < 180;
  if (nearBifNorthbound && playerLocksBif) {
    stTrain.waitingAtBifurcation = true;
    stTrain.speedMs = Math.max(0, stTrain.speedMs - 1.2 * dt);
    return;
  }
  stTrain.waitingAtBifurcation = false;

  // Espacement de cantonnement avec la rame devant sur la même voie de la branche secondaire
  let leaderDistGap = Infinity;
  for (const other of allBranchTrains) {
    if (other.id === stTrain.id || other.direction !== stTrain.direction) continue;
    const rawGap =
      stTrain.direction === 'SOUTHBOUND'
        ? other.branchDistM - stTrain.branchDistM
        : stTrain.branchDistM - other.branchDistM;
    if (rawGap > 0 && rawGap < leaderDistGap) {
      leaderDistGap = rawGap;
    }
  }

  if (leaderDistGap < 115) {
    stTrain.speedMs = Math.max(0, stTrain.speedMs - 1.4 * dt);
    if (leaderDistGap < 95) {
      stTrain.speedMs = 0;
      return;
    }
  }

  const baseMaxSpd =
    pace === 'SLOW'
      ? 8.33 // 30 km/h
      : pace === 'CATCHUP'
        ? 18.8 // ~68 km/h
        : stTrain.branchDistM < 220
          ? 11.5
          : 15.8;
  const signalCapSpd = leaderDistGap < 220 ? Math.min(baseMaxSpd, 9.5) : baseMaxSpd;

  if (stTrain.speedMs < signalCapSpd) {
    stTrain.speedMs = Math.min(signalCapSpd, stTrain.speedMs + 0.81 * dt);
  } else {
    stTrain.speedMs = Math.max(signalCapSpd, stTrain.speedMs - 1.0 * dt);
  }

  const dirSign = stTrain.direction === 'SOUTHBOUND' ? 1 : -1;
  const prevDist = stTrain.branchDistM;
  stTrain.branchDistM += dirSign * stTrain.speedMs * dt;
  stTrain.worldS = M7_BIFURCATION_WORLD_S + stTrain.branchDistM;

  for (const sDef of secStations) {
    const stBranchDist = Math.max(0, sDef.distanceM - M7_BIFURCATION_WORLD_S);
    const crossed =
      (dirSign > 0 && prevDist < stBranchDist && stTrain.branchDistM >= stBranchDist) ||
      (dirSign < 0 && prevDist > stBranchDist && stTrain.branchDistM <= stBranchDist);
    if (!crossed) continue;

    if (stTrain.skipNextStop && stTrain.skipTargetStationId === sDef.id) {
      stTrain.skipNextStop = false;
      stTrain.skipTargetStationId = null;
      stTrain.skipTargetStationName = null;
      stTrain.currentStationName = sDef.name;
      stTrain.lastServedStationId = sDef.id;
      break;
    }

    stTrain.branchDistM = stBranchDist;
    stTrain.worldS = sDef.distanceM;
    stTrain.speedMs = 0;
    const baseDwell = pace === 'CATCHUP' ? 7 : 11 + (sDef.name.length % 5);
    stTrain.dwellTimer = baseDwell;
    stTrain.doorState = 'OPEN';
    stTrain.currentStationName = sDef.name;
    stTrain.lastServedStationId = sDef.id;
    break;
  }

  if (stTrain.branchDistM >= secMaxDist) {
    stTrain.branchDistM = secMaxDist;
    stTrain.worldS = M7_BIFURCATION_WORLD_S + secMaxDist;
    stTrain.direction = 'NORTHBOUND';
    stTrain.destinationLabel = 'La Courneuve';
    stTrain.speedMs = 0;
    stTrain.dwellTimer = pace === 'CATCHUP' ? 8 : 14;
    stTrain.doorState = 'OPEN';
    stTrain.skipNextStop = false;
    stTrain.skipTargetStationId = null;
    stTrain.skipTargetStationName = null;
  } else if (stTrain.branchDistM <= 45) {
    stTrain.branchDistM = 45;
    stTrain.worldS = M7_BIFURCATION_WORLD_S + 45;
    stTrain.direction = 'SOUTHBOUND';
    stTrain.destinationLabel = secDestSouth;
    stTrain.speedMs = 0;
    stTrain.dwellTimer = pace === 'CATCHUP' ? 6 : 10;
    stTrain.doorState = 'OPEN';
    stTrain.skipNextStop = false;
    stTrain.skipTargetStationId = null;
    stTrain.skipTargetStationName = null;
  }
}

/**
 * Les annonces vocales d'arrivée en station sont supprimées sur la Ligne 7 ;
 * sur T9 et T14, les annonces d'approche restent actives SANS mention "gauche/droite".
 */
export function shouldPlayStationArrivalAnnouncement(lineId: LineId): boolean {
  return lineId !== 'M7';
}

export function formatApproachAnnouncement(
  lineId: LineId,
  stationName: string,
  connections: string[]
): string | null {
  if (lineId === 'M7') return null;
  const corr = connections.length > 0 ? ` Correspondance : ${connections.join(', ')}.` : '';
  return `Arrivée prochaine à ${stationName}.${corr}`;
}
