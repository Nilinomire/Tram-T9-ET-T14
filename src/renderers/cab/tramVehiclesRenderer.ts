/**
 * Rôle : Dessine la rame joueur (extérieur, intérieur, cabines isolées étanches, pupitre/siège, écrans PIS 3D épais, voyageurs 3D assis/debout), les rames IA, les véhicules routiers et les scènes d'incident.
 * Lit : renderer (CabViewRenderer), cam (Camera3D), engine (tram, aheadTrams, oppositeTrams, parallelCars, visibleIncidents), cabBulkhead, cabPrimitives, passenger3D, t14Renderer.
 * Modifie : Uniquement le contexte CanvasRenderingContext2D, le tableau items et les caches d'animation visuelle PIS/textures sur renderer.
 * Ne doit pas : Modifier la physique/collision de la simulation, plaquer des rectangles 2D hors perspective sur les vitres ou appeler React.
 */
import type { CabViewRenderer } from '../CabViewRenderer';
import { Camera3D, CameraOverride, CLOUD_PUFFS, NEAR_Z, ProjectedPoint, RainDrop } from './cabTypes';
import type { SaloonPisInfo } from './cabPrimitives';
import { drawSeatedPassenger3D, drawStandingPassenger3D } from './passenger3D';
import { getFullLineStripMapTexture } from './lineMapsAndPosters';
import { getPlayerSaeivDirectionStatus } from '../../sim/collisionProcedure';
import {
  CAB_DEPTH_M,
  CAB_DESK_HALF_DEPTH_M,
  CAB_DESK_HALF_WIDTH_M,
  CAB_DESK_OFFSET_FROM_NOSE_M,
  CAB_DOOR_HALF_W,
  CAB_DOOR_SLIDE_MAX_M,
  CAB_INTERIOR_HALF_W,
  CAB_SEAT_HALF_DEPTH_M,
  CAB_SEAT_HALF_WIDTH_M,
  CAB_SEAT_OFFSET_FROM_BULKHEAD_M,
  CAB_WALL_HEIGHT_SOLID_M,
  CAB_WALL_HEIGHT_TOP_M,
  easeCabDoorSlide,
} from '../../sim/cabBulkhead';
import {
  formatSaloonPisDepartureLabel,
  isApproachingOrangeSwitchForStation,
  resolveExpectedPlatformSide,
} from '../../sim/doorSideAndPis';
import {
  ROUNDABOUT_CENTER_X,
  RoundaboutRampSample,
  evaluateDiagonalTurnoutX,
  evaluateOrlyDepotBranchX,
  evaluateOriginDiagonalTurnoutX,
  evaluateOriginTiroirBranchX,
  evaluateOriginTiroirCrossoverX,
  evaluateRoundaboutRampPoint,
  evaluateTerminusTiroirBranchX,
  evaluateTiroirCrossoverX,
  getOppositeTrackCenterOffsetAt,
  getRoundaboutLaneRadius,
  getSceneryAt,
  getSmoothCurvatureAt,
} from '../../sim/t9LineData';
import {
  T14_COLORS,
  drawT14CatenaryMast,
  drawT14DualisEndMask3D,
  drawT14InfogareBoard,
  drawT14LevelCrossing3D,
  drawT14SaloonPisTexture,
  drawT14ScenerySlice,
  drawT14Structure3D,
  getT14StationSignTexture,
} from '../t14Renderer';
import { TramSimulationEngine } from '../../sim/tramEngine';
import {
  AheadTram,
  DoorState,
  IntersectionState,
  OppositeTram,
  OrlyDepotSignal,
  ParallelVehicle,
  R17Aspect,
  RouteStation,
  SceneryTheme,
  StationArrivalEntry,
  StationSielInfo,
  T3aCrossingTram,
  TerminusSwitchAspect,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
  TrafficInterruptionElement,
  VisibleIncidentScene,
  WorkZoneState,
} from '../../sim/types';

export function buildPlayerCenterXLookupImpl(renderer: CabViewRenderer, engine: TramSimulationEngine) : (worldS: number) => number {
    const { tram } = engine;
    const terminusS = engine.getActiveTerminusS();
    return (worldS: number): number => {
      if (
        engine.direction === 'SOUTHBOUND' &&
        !tram.onDepartureTrack &&
        worldS >= engine.routeLengthM + 165 &&
        (engine.orlyDepotSignal?.aspect === 'TO_DEPOT' || tram.s > engine.routeLengthM + 168)
      ) {
        return evaluateOrlyDepotBranchX(worldS, engine.routeLengthM, 'SOUTHBOUND');
      }
      if (
        engine.direction === 'NORTHBOUND' &&
        !tram.onDepartureTrack &&
        worldS <= -215 &&
        (engine.orlyDepotSignal?.aspect === 'TO_DEPOT' || tram.s < -220)
      ) {
        return evaluateOrlyDepotBranchX(worldS, 0, 'NORTHBOUND');
      }
      if (Math.abs(tram.lateralX - tram.tailLateralX) < 0.04) {
        return tram.lateralX;
      }
      if (tram.activeCab === 'A') {
        if (tram.s <= -40) {
          if ((tram.tiroirBranch ?? 1) === 2 && worldS <= -102 && !tram.onDepartureTrack) {
            return evaluateOriginTiroirBranchX(worldS, 0, 2);
          }
          return evaluateOriginTiroirCrossoverX(worldS, 0);
        }
        if ((tram.tiroirBranch ?? 1) === 2 && worldS >= terminusS + 48 && !tram.onDepartureTrack) {
          return evaluateTerminusTiroirBranchX(worldS, terminusS, 2);
        }
        return evaluateDiagonalTurnoutX(worldS, terminusS);
      }
      if (tram.onDepartureTrack && tram.s <= 60) {
        return evaluateOriginDiagonalTurnoutX(worldS, 0);
      }
      if (tram.s <= -40 && (tram.tiroirBranch ?? 1) === 2 && worldS <= -102 && !tram.onDepartureTrack) {
        return evaluateOriginTiroirBranchX(worldS, 0, 2);
      }
      if ((tram.tiroirBranch ?? 1) === 2 && worldS >= terminusS + 48 && !tram.onDepartureTrack) {
        return evaluateTerminusTiroirBranchX(worldS, terminusS, 2);
      }
      return evaluateTiroirCrossoverX(worldS, terminusS);
    };
  }

export function drawPlayerCitadis405Impl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, engine: TramSimulationEngine, timeMs: number, forceExterior = false) {
    const { tram, walk, stations, nextStationIndex } = engine;
    const cabPos = engine.getCabWorldPositions();

    // Mode Vue Intérieure (lorsqu'on marche dans la rame Citadis 405 du joueur)
    if (!forceExterior && walk.insideTram && (!walk.ridingTramId || walk.ridingTramId === 'PLAYER')) {
      const getCenterX = renderer.buildPlayerCenterXLookup(engine);
      const worldNegXDoors =
        tram.activeCab === 'A'
          ? tram.doorLeftOpenings
          : [...tram.doorRightOpenings].reverse();
      const worldPosXDoors =
        tram.activeCab === 'A'
          ? tram.doorRightOpenings
          : [...tram.doorLeftOpenings].reverse();
      const playerDestInfo = engine.getPlayerDestinationInfo();
      const destStation = playerDestInfo.station;
      const nextStationName = stations[nextStationIndex]?.name ?? destStation?.name ?? `Ligne ${engine.lineId}`;
      const isCabB = tram.activeCab === 'B';
      const atPlat = stations.find(
        (st) =>
          Math.abs((isCabB ? st.s - tram.lengthM : st.s) - tram.s) <= 10.5 &&
          Math.abs(tram.speedKmh) < 2.2
      );
      const nextStObj = stations[nextStationIndex];
      const nextTargetS = nextStObj ? (isCabB ? nextStObj.s - tram.lengthM : nextStObj.s) : tram.s;
      const distToNextM = Math.abs(nextTargetS - tram.s);
      const upcomingStops: string[] = [];
      const upcomingStopsConnections: string[][] = [];
      if (isCabB) {
        for (let si = nextStationIndex; si >= 0 && upcomingStops.length < 4; si--) {
          const st = stations[si];
          if (destStation && st.s < destStation.s - 5) break;
          upcomingStops.push(st.name);
          upcomingStopsConnections.push(st.connections ?? []);
        }
      } else {
        for (let si = nextStationIndex; si < stations.length && upcomingStops.length < 4; si++) {
          const st = stations[si];
          if (destStation && st.s > destStation.s + 5) break;
          upcomingStops.push(st.name);
          upcomingStopsConnections.push(st.connections ?? []);
        }
      }
      const prevStObj = isCabB ? stations[nextStationIndex + 1] : stations[nextStationIndex - 1];
      const segSpan = prevStObj && nextStObj ? Math.max(80, Math.abs(nextStObj.s - prevStObj.s)) : 500;
      const progressFrac = Math.max(0.05, Math.min(0.98, 1 - distToNextM / segSpan));
      const playerNoPaxDisp = engine.getPlayerNoPassengersDisplay();
      const saeivDirStatus = getPlayerSaeivDirectionStatus({
        serviceMode: tram.serviceMode,
        activeCab: tram.activeCab,
        evacuatedEmptyRun: engine.evacuatedEmptyRun,
        powered: tram.powered,
      });
      const isWrongDir = saeivDirStatus === 'WRONG_DIRECTION';
      const displayRev =
        tram.serviceMode === 'COMMERCIAL_REV'
          ? true
          : tram.serviceMode === 'COMMERCIAL_FWD'
            ? false
            : isCabB;
      const wrongTermName = (displayRev ? stations[0]?.name : stations[stations.length - 1]?.name) ?? destStation?.name ?? `Ligne ${engine.lineId}`;
      const pisDestName = playerNoPaxDisp ?? (isWrongDir ? wrongTermName : destStation?.name ?? 'Orly');
      const pisNextName = playerNoPaxDisp ?? (isWrongDir ? wrongTermName : nextStationName);
      const pisStopName = playerNoPaxDisp ?? (isWrongDir ? wrongTermName : atPlat?.name ?? nextStationName);
      const pisUpcoming = playerNoPaxDisp
        ? [playerNoPaxDisp]
        : isWrongDir
          ? [wrongTermName]
          : upcomingStops;
      const pisUpcomingConns = isWrongDir ? [[]] : upcomingStopsConnections;
      const isStoppingOrAtStop =
        !playerNoPaxDisp &&
        !isWrongDir &&
        (tram.doorState !== 'CLOSED' ||
          Boolean(atPlat) ||
          (distToNextM <= 135 &&
            tram.terminusPhase !== 'IN_TIROIR' &&
            tram.terminusPhase !== 'TO_DEPOT'));
      const refStObj = atPlat ?? nextStObj;
      const willCrossDiag =
        refStObj !== undefined &&
        isApproachingOrangeSwitchForStation({
          activeCab: tram.activeCab,
          tramS: tram.s,
          tramOnDepartureTrack: tram.onDepartureTrack,
          stationS: refStObj.s,
          switchSignal: tram.activeCab === 'A' ? engine.terminusSwitch : engine.originSwitch,
        });
      const activeDoorSide: 'LEFT' | 'RIGHT' | null =
        tram.openSide === 'LEFT' || tram.openSide === 'RIGHT'
          ? tram.openSide
          : refStObj
            ? resolveExpectedPlatformSide({
                activeCab: tram.activeCab,
                currentLateralX: tram.lateralX,
                stationPlatformSide: refStObj.platformSide,
                willCrossDiagonalToDeparture: willCrossDiag,
              })
            : null;
      const departureCountdownLabel = formatSaloonPisDepartureLabel({
        isAtDeparturePlatform: tram.terminusPhase === 'AT_DEPARTURE_PLATFORM',
        returnDepartureSimSec: tram.returnDepartureSimSec,
        departureCountdownSec: tram.departureCountdownSec,
        simTimeSec: engine.telemetry.simTimeSec,
      });
      renderer.drawCitadisSaloonInterior(
        ctx,
        cam,
        cabPos.cabBS,
        cabPos.cabAS,
        getCenterX,
        tram.powered,
        tram.passengerCount,
        engine.getCurrentHourDecimal(),
        pisDestName,
        pisNextName,
        timeMs,
        worldNegXDoors,
        worldPosXDoors,
        {
          upcomingStops: pisUpcoming,
          upcomingStopsConnections: pisUpcomingConns,
          isStoppingOrAtStop,
          stopDisplayName: pisStopName,
          distToNextM: isWrongDir ? 0 : distToNextM,
          progressFrac: isWrongDir ? 0.05 : progressFrac,
          nextConnections: isWrongDir ? [] : nextStObj?.connections ?? [],
          doorSide: activeDoorSide,
          paxRatio: tram.passengerCount / Math.max(1, tram.maxPassengers),
          speedKmh: tram.speedKmh,
          serviceModeLabel: playerNoPaxDisp ?? (isWrongDir ? 'DIR. INVERSÉE' : null),
          timeMs,
          departureCountdownLabel,
          travelDir: displayRev ? -1 : 1,
        }
      );
      return;
    }

    const drawItems: { dist: number; draw: () => void }[] = [];
    renderer.pushPlayerCitadisToItems(drawItems, ctx, cam, engine, timeMs, forceExterior, 9999);
    drawItems.sort((a, b) => b.dist - a.dist);
    for (const it of drawItems) it.draw();
  }

export function pushPlayerCitadisToItemsImpl(renderer: CabViewRenderer, items: { dist: number; draw: () => void }[], ctx: CanvasRenderingContext2D, cam: Camera3D, engine: TramSimulationEngine, timeMs: number, forceExterior = false, maxDrawDist = 9999) {
    const { tram } = engine;
    const cabPos = engine.getCabWorldPositions();
    const tod = renderer.getTimeOfDayLighting(engine.getCurrentHourDecimal());
    const getCenterX = renderer.buildPlayerCenterXLookup(engine);

    const worldNegXDoors =
      tram.activeCab === 'A'
        ? tram.doorLeftOpenings
        : [...tram.doorRightOpenings].reverse();
    const worldPosXDoors =
      tram.activeCab === 'A'
        ? tram.doorRightOpenings
        : [...tram.doorLeftOpenings].reverse();
    const doorCentersFromCabB = engine.getDoorCentersFromCabB();

    const playerDestInfo = engine.getPlayerDestinationInfo();
    const canonDest = playerDestInfo.label;
    const destLabel =
      engine.getPlayerNoPassengersDisplay() ?? `${engine.lineId} ${canonDest.toUpperCase()}`;
    const moduleCount = engine.lineId === 'T14' ? 4 : 7;
    const moduleStride = tram.lengthM / moduleCount;
    const liveryMain = engine.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC';
    const liveryAccent = engine.lineId === 'T14' ? T14_COLORS.sncfCarmillon : '#00AEEF';

    const halfW = 1.32;
    const tramH = 3.35;
    const visExtPaxRatio = Math.min(1, tram.passengerCount / Math.max(1, tram.maxPassengers * 0.72));

    for (let m = 0; m < moduleCount; m++) {
      const s0 = cabPos.cabBS + m * moduleStride;
      const s1 = Math.min(cabPos.cabAS, s0 + moduleStride - 0.27);
      const midS = (s0 + s1) * 0.5;
      const midCx = getCenterX(midS);
      const pMod = cam.projectRaw(midCx, 1.5, midS);
      if (pMod.rz > -14 && pMod.rz < maxDrawDist + 20) {
        const modDist = Math.hypot(midCx - cam.camX, midS - cam.camS);
        items.push({
          dist: pMod.rz,
          draw: () => {
            const cx0 = getCenterX(s0);
            const cx1 = getCenterX(s1);

            // Ombre sous caisse
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW * 1.08, 0.05, s1),
                cam.projectRaw(cx1 + halfW * 1.08, 0.05, s1),
                cam.projectRaw(cx0 + halfW * 1.08, 0.05, s0),
                cam.projectRaw(cx0 - halfW * 1.08, 0.05, s0),
              ],
              'rgba(0, 0, 0, 0.48)'
            );

            // Plancher / dessous de caisse fermé
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW, 0.28, s1),
                cam.projectRaw(cx1 + halfW, 0.28, s1),
                cam.projectRaw(cx0 + halfW, 0.28, s0),
                cam.projectRaw(cx0 - halfW, 0.28, s0),
              ],
              '#1E293B'
            );

            // Intérieur voyageur visible à travers les baies de portes ouvertes (vue extérieure)
            const anyDoorOpenInMod = doorCentersFromCabB.some((dc, dIdx) => {
              const dw = cabPos.cabBS + dc;
              if (dw < s0 || dw > s1) return false;
              return (worldNegXDoors[dIdx] ?? 0) > 0.06 || (worldPosXDoors[dIdx] ?? 0) > 0.06;
            });
            if (anyDoorOpenInMod && modDist < 85) {
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(cx1 - halfW + 0.06, 0.36, s1),
                  cam.projectRaw(cx1 + halfW - 0.06, 0.36, s1),
                  cam.projectRaw(cx0 + halfW - 0.06, 0.36, s0),
                  cam.projectRaw(cx0 - halfW + 0.06, 0.36, s0),
                ],
                '#475569'
              );
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(cx1 - halfW + 0.06, 2.72, s1),
                  cam.projectRaw(cx1 + halfW - 0.06, 2.72, s1),
                  cam.projectRaw(cx0 + halfW - 0.06, 2.72, s0),
                  cam.projectRaw(cx0 - halfW + 0.06, 2.72, s0),
                ],
                tram.powered ? '#FEF9C3' : '#1E293B'
              );
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(midCx, 0.36, midS),
                cam.projectRaw(midCx, 2.7, midS),
                '#FACC15',
                2.2
              );
              // (Sièges intérieurs modélisés en vraie 3D dans la vue intérieure)
            }

            // Flancs gauche (-1) et droit (+1) : élague la paroi cachée si aucune porte n'est ouverte sur ce module
            const sideOrder: (-1 | 1)[] = midCx <= cam.camX ? [-1, 1] : [1, -1];
            for (const side of sideOrder) {
              if (!anyDoorOpenInMod && side === sideOrder[0]) {
                if (cam.camY < tramH) {
                  renderer.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW, tramH, s1),
                      cam.projectRaw(cx1 + halfW, tramH, s1),
                      cam.projectRaw(cx0 + halfW, tramH, s0),
                      cam.projectRaw(cx0 - halfW, tramH, s0),
                    ],
                    '#334155'
                  );
                }
                continue;
              }
              const wallCol = renderer.shadeHex(
                m % 2 === 0 ? '#ECEFF4' : '#E2E8F0',
                Math.max(0.5, tod.dayFactor)
              );
              const openings = side < 0 ? worldNegXDoors : worldPosXDoors;
              const sideOpenSpans: [number, number][] = [];
              for (let dIdx = 0; dIdx < doorCentersFromCabB.length; dIdx++) {
                const dWorldS = cabPos.cabBS + doorCentersFromCabB[dIdx];
                if (dWorldS + 0.65 < s0 || dWorldS - 0.65 > s1) continue;
                if ((openings[dIdx] ?? 0) > 0.06) {
                  sideOpenSpans.push([dWorldS - 0.65, dWorldS + 0.65]);
                }
              }

              // Bas de jupe continu (0.30..0.36) et bandeau toiture continu (2.42..tramH)
              const wallX0 = cx0 + side * halfW;
              const wallX1 = cx1 + side * halfW;
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wallX1, 0.3, s1),
                  cam.projectRaw(wallX1, 0.36, s1),
                  cam.projectRaw(wallX0, 0.36, s0),
                  cam.projectRaw(wallX0, 0.3, s0),
                ],
                wallCol,
                '#CBD5E1',
                0.6
              );
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wallX1, 2.42, s1),
                  cam.projectRaw(wallX1, tramH, s1),
                  cam.projectRaw(wallX0, tramH, s0),
                  cam.projectRaw(wallX0, 2.42, s0),
                ],
                wallCol,
                '#CBD5E1',
                0.6
              );

              // Paroi centrale (0.36..2.42) et bandeaux IDFM découpés autour des portes ouvertes
              const solidSpans = renderer.subtractOpenDoorSpans(s0, s1, sideOpenSpans);
              for (const [sp0, sp1] of solidSpans) {
                const wx0 = getCenterX(sp0) + side * halfW;
                const wx1 = getCenterX(sp1) + side * halfW;
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wx1, 0.36, sp1),
                    cam.projectRaw(wx1, 2.42, sp1),
                    cam.projectRaw(wx0, 2.42, sp0),
                    cam.projectRaw(wx0, 0.36, sp0),
                  ],
                  wallCol,
                  '#CBD5E1',
                  0.6
                );
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wx1, 0.65, sp1),
                    cam.projectRaw(wx1, 1.04, sp1),
                    cam.projectRaw(wx0, 1.04, sp0),
                    cam.projectRaw(wx0, 0.65, sp0),
                  ],
                  liveryMain
                );
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wx1, 0.96, sp1),
                    cam.projectRaw(wx1, 1.05, sp1),
                    cam.projectRaw(wx0, 1.05, sp0),
                    cam.projectRaw(wx0, 0.96, sp0),
                  ],
                  liveryAccent
                );
              }

              // Bandeau gris sombre supérieur autour de la ligne de vitres
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wallX1, 2.54, s1),
                  cam.projectRaw(wallX1, 2.66, s1),
                  cam.projectRaw(wallX0, 2.66, s0),
                  cam.projectRaw(wallX0, 2.54, s0),
                ],
                '#1E293B'
              );

              // Baies vitrées distinctes séparées par des montants de carrosserie
              const extWinCount = moduleCount === 4 ? 5 : 3;
              for (let k = 0; k < extWinCount; k++) {
                const ws0 = s0 + 0.34 + k * 1.92;
                const ws1 = Math.min(s1 - 0.34, ws0 + 1.48);
                if (ws1 <= ws0 + 0.3) continue;
                const wMid = (ws0 + ws1) * 0.5;
                const overlapsDoor = doorCentersFromCabB.some(
                  (dc) => Math.abs(cabPos.cabBS + dc - wMid) < 1.24
                );
                if (overlapsDoor) continue;

                const wx0 = getCenterX(ws0) + side * (halfW + 0.004);
                const wx1 = getCenterX(ws1) + side * (halfW + 0.004);

                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wx1, 1.16, ws1),
                    cam.projectRaw(wx1, 2.52, ws1),
                    cam.projectRaw(wx0, 2.52, ws0),
                    cam.projectRaw(wx0, 1.16, ws0),
                  ],
                  tram.powered ? 'rgba(18, 34, 52, 0.86)' : 'rgba(10, 15, 22, 0.94)',
                  '#0F172A',
                  1.2
                );

                if (tram.powered) {
                  renderer.drawClippedLine(
                    ctx,
                    cam,
                    cam.projectRaw(wx0, 2.44, ws0 + 0.08),
                    cam.projectRaw(wx1, 2.44, ws1 - 0.08),
                    'rgba(254, 243, 199, 0.65)',
                    2.2
                  );
                  const kmx = getCenterX(wMid) + side * (halfW - 0.01);
                  renderer.drawClippedLine(
                    ctx,
                    cam,
                    cam.projectRaw(kmx, 1.2, ws0 + 0.22),
                    cam.projectRaw(kmx, 2.48, ws0 + 0.22),
                    'rgba(250, 204, 21, 0.68)',
                    1.4
                  );
                  // Pas de carrés 2D plaqués sur la vitre : les sièges/voyageurs ne doivent pas déborder du flanc en vue oblique
                  void visExtPaxRatio;
                }
              }

              // Portes doubles réalistes situées dans ce module + bande LED T9 en haut
              for (let dIdx = 0; dIdx < doorCentersFromCabB.length; dIdx++) {
                const dWorldS = cabPos.cabBS + doorCentersFromCabB[dIdx];
                if (dWorldS < s0 || dWorldS > s1) continue;
                const opening = openings[dIdx] ?? 0;
                const dCenterX = getCenterX(dWorldS);

                const matchesCabSide =
                  tram.blockedDoorSide ===
                  (tram.activeCab === 'A'
                    ? side < 0
                      ? 'LEFT'
                      : 'RIGHT'
                    : side < 0
                      ? 'RIGHT'
                      : 'LEFT');
                const expectedDIdx =
                  tram.blockedDoorIndex !== null
                    ? tram.activeCab === 'A'
                      ? tram.blockedDoorIndex
                      : Math.max(0, worldNegXDoors.length - 1 - tram.blockedDoorIndex)
                    : -1;
                const isFaultyDoor =
                  matchesCabSide &&
                  dIdx === expectedDIdx &&
                  tram.doorManualFixNeeded &&
                  tram.doorManualPhase !== 'DONE' &&
                  tram.doorManualPhase !== 'NONE';

                renderer.drawCitadisSlidingDoor(
                  ctx,
                  cam,
                  dCenterX + side * halfW,
                  dWorldS,
                  side,
                  opening,
                  tram.powered,
                  isFaultyDoor,
                  timeMs,
                  !tram.doorsLocked && tram.speedKmh < 0.8
                );

                if (isFaultyDoor) {
                  const lampOn = Math.floor(timeMs / 320) % 2 === 0;
                  if (tram.doorManualPhase === 'UNBLOCK_PAX') {
                    const pFoot = cam.project(dCenterX + side * (halfW + 0.42), 0.36, dWorldS);
                    const pHead = cam.project(dCenterX + side * (halfW + 0.42), 2.02, dWorldS);
                    if (pFoot && pHead && pFoot.rz < 40) {
                      const ph = Math.max(4, pFoot.y - pHead.y);
                      ctx.fillStyle = '#EA580C';
                      ctx.beginPath();
                      ctx.roundRect(pFoot.x - ph * 0.16, pHead.y + ph * 0.24, ph * 0.32, ph * 0.72, 4);
                      ctx.fill();
                      ctx.fillStyle = '#FDBA74';
                      ctx.beginPath();
                      ctx.arc(pFoot.x, pHead.y + ph * 0.13, ph * 0.12, 0, Math.PI * 2);
                      ctx.fill();
                      const bw = ph * 1.25;
                      const bh = ph * 0.22;
                      if (bw >= 32 && bh >= 8) {
                        ctx.fillStyle = 'rgba(124, 45, 18, 0.92)';
                        ctx.beginPath();
                        ctx.roundRect(pFoot.x - bw * 0.5, pHead.y - bh - 4, bw, bh, Math.max(2, bh * 0.2));
                        ctx.fill();
                        ctx.fillStyle = '#FED7AA';
                        ctx.font = `700 ${Math.round(bh * 0.52)}px "Outfit", sans-serif`;
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(`DÉGAGER P${tram.doorLeftOpenings.length - (tram.blockedDoorIndex ?? 0)}`, pFoot.x, pHead.y - bh * 0.5 - 4, bw - 6);
                      }
                    }
                  } else if (tram.doorManualPhase === 'KEY_ISOLATE') {
                    const pKey = cam.project(dCenterX + side * (halfW + 0.16), 1.42, dWorldS);
                    if (pKey && pKey.rz < 35) {
                      const kSc = pKey.scale;
                      const bw = kSc * 1.25;
                      const bh = kSc * 0.26;
                      if (bw >= 34 && bh >= 8) {
                        ctx.fillStyle = lampOn ? 'rgba(245, 158, 11, 0.95)' : 'rgba(217, 119, 6, 0.92)';
                        ctx.beginPath();
                        ctx.roundRect(pKey.x - bw * 0.5, pKey.y - bh * 0.5, bw, bh, Math.max(2, bh * 0.22));
                        ctx.fill();
                        ctx.strokeStyle = '#FEF3C7';
                        ctx.lineWidth = Math.max(1, bh * 0.07);
                        ctx.stroke();
                        ctx.fillStyle = '#0F172A';
                        ctx.font = `800 ${Math.round(bh * 0.44)}px "Outfit", sans-serif`;
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(`CARRÉ PORTE P${tram.doorLeftOpenings.length - (tram.blockedDoorIndex ?? 0)}`, pKey.x, pKey.y, bw - 6);
                      }
                    }
                  }
                }
              }

              if (cam.camY < tramH && side === sideOrder[0]) {
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(cx1 - halfW, tramH, s1),
                    cam.projectRaw(cx1 + halfW, tramH, s1),
                    cam.projectRaw(cx0 + halfW, tramH, s0),
                    cam.projectRaw(cx0 - halfW, tramH, s0),
                  ],
                  '#334155'
                );
              }
            }

            if (cam.camY >= tramH) {
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(cx1 - halfW, tramH, s1),
                  cam.projectRaw(cx1 + halfW, tramH, s1),
                  cam.projectRaw(cx0 + halfW, tramH, s0),
                  cam.projectRaw(cx0 - halfW, tramH, s0),
                ],
                '#334155'
              );
              if (m % 2 === 0) {
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(cx1 - 0.68, tramH + 0.24, s1 - 1.1),
                    cam.projectRaw(cx1 + 0.68, tramH + 0.24, s1 - 1.1),
                    cam.projectRaw(cx0 + 0.68, tramH + 0.24, s0 + 1.1),
                    cam.projectRaw(cx0 - 0.68, tramH + 0.24, s0 + 1.1),
                  ],
                  '#64748B',
                  '#1E293B',
                  0.7
                );
              }
            }

            // Pantographe sur les caisses M2 & M6
            if (m === 1 || m === moduleCount - 2) {
              const sPanto = (s0 + s1) * 0.5;
              const pCx = getCenterX(sPanto);
              const topH = tram.powered ? 5.4 : 3.82;
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.45, tramH, sPanto),
                cam.projectRaw(pCx, topH, sPanto),
                '#94A3B8',
                2.2
              );
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx + 0.45, tramH, sPanto),
                cam.projectRaw(pCx, topH, sPanto),
                '#94A3B8',
                2.2
              );
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.65, topH, sPanto),
                cam.projectRaw(pCx + 0.65, topH, sPanto),
                '#CBD5E1',
                2.6
              );
            }

            if (
              tram.damaged &&
              ((m === 0 &&
                (tram.damagedWorldEnd === 'NEG_S' ||
                  tram.damagedWorldEnd === 'BOTH' ||
                  (!tram.damagedWorldEnd && tram.activeCab === 'B'))) ||
                (m === moduleCount - 1 &&
                  (tram.damagedWorldEnd === 'POS_S' ||
                    tram.damagedWorldEnd === 'BOTH' ||
                    (!tram.damagedWorldEnd && tram.activeCab === 'A'))))
            ) {
              renderer.drawDamagedModuleOverlay(
                ctx,
                cam,
                cx0,
                cx1,
                s0,
                s1,
                halfW,
                tramH,
                m === 0 ? 'NEG_S' : 'POS_S'
              );
            }
          },
        });
      }

      // Soufflet d'articulation 3D en retrait, trié indépendamment derrière la caisse avant
      if (m < moduleCount - 1) {
        const gS0 = s1;
        const gS1 = Math.min(cabPos.cabAS, s1 + 0.27);
        const jMidS = (gS0 + gS1) * 0.5;
        const jMidX = getCenterX(jMidS);
        const pGw = cam.projectRaw(jMidX, 1.5, jMidS);
        if (pGw.rz > -10 && pGw.rz < maxDrawDist + 20) {
          items.push({
            dist: pGw.rz + 0.18,
            draw: () =>
              renderer.drawCitadisGangway3D(
                ctx,
                cam,
                getCenterX(gS0),
                getCenterX(gS1),
                gS0,
                gS1,
                halfW * 0.78,
                tramH * 0.89
              ),
          });
        }
      }
    }

    // Masques avant/arrière Citadis 405 Cabine A & Cabine B (triés avec les modules)
    for (const end of [
      { s: cabPos.cabBS, x: cabPos.cabBX, isCabB: true },
      { s: cabPos.cabAS, x: cabPos.cabAX, isCabB: false },
    ]) {
      const pEnd = cam.projectRaw(end.x, 1.5, end.s);
      if (pEnd.rz > -10 && pEnd.rz < maxDrawDist + 20) {
        items.push({
          dist: pEnd.rz,
          draw: () => {
            const endDamaged =
              tram.damaged &&
              (tram.damagedWorldEnd === 'BOTH' ||
                (end.isCabB
                  ? tram.damagedWorldEnd === 'NEG_S' ||
                    (!tram.damagedWorldEnd && tram.activeCab === 'B')
                  : tram.damagedWorldEnd === 'POS_S' ||
                    (!tram.damagedWorldEnd && tram.activeCab === 'A')));
            renderer.drawCitadisEndMask3D(ctx, cam, end.x, end.s, halfW, tramH, {
              destText: destLabel,
              isHeadEnd: (end.isCabB && tram.activeCab === 'B') || (!end.isCabB && tram.activeCab === 'A'),
              headlightsOn: tram.powered && tram.headlights,
              powered: tram.powered,
              braking: tram.speedMs < 0.2,
              hasDriver: false,
              hazardFlash: Boolean((tram.hazardsOn || tram.damaged) && Math.floor(timeMs / 320) % 2 === 0),
              daylight: tod.daylight,
              damaged: endDamaged,
            });

            const targetCabIsB = tram.activeCab === 'A';
            if (!forceExterior && end.isCabB === targetCabIsB) {
              const markerY = tramH + 0.56;
              const marker = cam.project(end.x, markerY, end.s);
              if (marker && marker.rz < 42) {
                const mSc = marker.scale;
                const bw = mSc * 0.95;
                const bh = mSc * 0.28;
                if (bw >= 28 && bh >= 8) {
                  ctx.fillStyle = engine.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC';
                  ctx.strokeStyle = engine.lineId === 'T14' ? T14_COLORS.lineAccent : '#38BDF8';
                  ctx.lineWidth = Math.max(1, bh * 0.07);
                  ctx.beginPath();
                  ctx.roundRect(marker.x - bw * 0.5, marker.y - bh * 0.5, bw, bh, bh * 0.22);
                  ctx.fill();
                  ctx.stroke();
                  ctx.fillStyle = '#FFFFFF';
                  ctx.font = `700 ${Math.round(bh * 0.48)}px "Outfit", sans-serif`;
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  ctx.fillText(end.isCabB ? 'CABINE B' : 'CABINE A', marker.x, marker.y);
                }
              }
            }
          },
        });
      }
    }
  }

export function drawCitadisGangway3DImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, cx0: number, cx1: number, s0: number, s1: number, gwHalfW: number, gwTopY: number) {
    const gwBotY = 0.36;
    // Plancher & plafond du soufflet (gris ardoise sobre en retrait de la caisse)
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(cx1 - gwHalfW, gwBotY, s1),
        cam.projectRaw(cx1 + gwHalfW, gwBotY, s1),
        cam.projectRaw(cx0 + gwHalfW, gwBotY, s0),
        cam.projectRaw(cx0 - gwHalfW, gwBotY, s0),
      ],
      '#18202B'
    );
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(cx1 - gwHalfW, gwTopY, s1),
        cam.projectRaw(cx1 + gwHalfW, gwTopY, s1),
        cam.projectRaw(cx0 + gwHalfW, gwTopY, s0),
        cam.projectRaw(cx0 - gwHalfW, gwTopY, s0),
      ],
      '#1E2733'
    );
    // Paroi éloignée -> cloison plissée médiane -> paroi proche (zéro bloc noir débordant)
    const midCx = (cx0 + cx1) * 0.5;
    const gSides: (-1 | 1)[] = midCx <= cam.camX ? [-1, 1] : [1, -1];
    const drawSide = (side: -1 | 1) => {
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx1 + side * gwHalfW, gwBotY, s1),
          cam.projectRaw(cx1 + side * gwHalfW, gwTopY, s1),
          cam.projectRaw(cx0 + side * gwHalfW, gwTopY, s0),
          cam.projectRaw(cx0 + side * gwHalfW, gwBotY, s0),
        ],
        '#1E2733',
        '#334155',
        0.75
      );
    };
    drawSide(gSides[0]);
    const jS = (s0 + s1) * 0.5;
    const jCx = (cx0 + cx1) * 0.5;
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(jCx - gwHalfW, gwBotY, jS),
        cam.projectRaw(jCx + gwHalfW, gwBotY, jS),
        cam.projectRaw(jCx + gwHalfW, gwTopY, jS),
        cam.projectRaw(jCx - gwHalfW, gwTopY, jS),
      ],
      '#161D26'
    );
    renderer.drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(jCx, gwBotY + 0.1, jS),
      cam.projectRaw(jCx, gwTopY - 0.1, jS),
      '#273240',
      1.2
    );
    drawSide(gSides[1]);
  }

export function drawCitadisEndMask3DImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, centerX: number, sPos: number, halfW: number, tramH: number, opts: {
      destText: string;
      isHeadEnd: boolean;
      headlightsOn: boolean;
      powered: boolean;
      braking: boolean;
      hasDriver: boolean;
      hazardFlash: boolean;
      daylight: number;
      damaged?: boolean;
    }) {
    if (renderer.lastEngine?.lineId === 'T14') {
      drawT14DualisEndMask3D(ctx, cam, centerX, sPos, halfW, tramH, {
        headlightsOn: opts.powered && opts.headlightsOn && opts.isHeadEnd,
        taillightsOn: opts.powered && !opts.isHeadEnd,
        destLabel: opts.destText.replace(/^T14\s*/i, ''),
      });
      return;
    }

    const dayFactor = Math.max(0.5, 0.28 + opts.daylight * 0.72);
    // 1. Géométrie 3D clippée NEAR_Z : ne disparaît jamais même en passant tout près du nez
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW, 0.26, sPos),
        cam.projectRaw(centerX + halfW, 0.26, sPos),
        cam.projectRaw(centerX + halfW, tramH, sPos),
        cam.projectRaw(centerX - halfW, tramH, sPos),
      ],
      renderer.shadeHex('#F1F5F9', dayFactor),
      '#CBD5E1',
      0.8
    );

    // Jupe sombre + attelage Scharfenberg
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW * 0.92, 0.25, sPos),
        cam.projectRaw(centerX + halfW * 0.92, 0.25, sPos),
        cam.projectRaw(centerX + halfW * 0.92, 0.62, sPos),
        cam.projectRaw(centerX - halfW * 0.92, 0.62, sPos),
      ],
      '#1E293B'
    );
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - 0.22, 0.22, sPos),
        cam.projectRaw(centerX + 0.22, 0.22, sPos),
        cam.projectRaw(centerX + 0.22, 0.55, sPos),
        cam.projectRaw(centerX - 0.22, 0.55, sPos),
      ],
      '#0F172A'
    );

    // Bandeau bleu Île-de-France Mobilités + filet turquoise
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW, 0.65, sPos),
        cam.projectRaw(centerX + halfW, 0.65, sPos),
        cam.projectRaw(centerX + halfW, 1.04, sPos),
        cam.projectRaw(centerX - halfW, 1.04, sPos),
      ],
      '#0066CC'
    );
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW, 1.04, sPos),
        cam.projectRaw(centerX + halfW, 1.04, sPos),
        cam.projectRaw(centerX + halfW, 1.12, sPos),
        cam.projectRaw(centerX - halfW, 1.12, sPos),
      ],
      '#00AEEF'
    );

    // Pare-brise panoramique Citadis 405
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW * 0.82, 1.28, sPos),
        cam.projectRaw(centerX + halfW * 0.82, 1.28, sPos),
        cam.projectRaw(centerX + halfW * 0.82, 2.92, sPos),
        cam.projectRaw(centerX - halfW * 0.82, 2.92, sPos),
      ],
      '#0B131E',
      '#334155',
      1.0
    );

    // Bandeau girouette LED ambre en haut du pavillon
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(centerX - halfW * 0.8, 3.0, sPos),
        cam.projectRaw(centerX + halfW * 0.8, 3.0, sPos),
        cam.projectRaw(centerX + halfW * 0.8, 3.28, sPos),
        cam.projectRaw(centerX - halfW * 0.8, 3.28, sPos),
      ],
      '#090D12'
    );

    // 2. Détails haute résolution proportionnels (texte girouette, optiques LED, essuie-glace, conducteur)
    const bL = cam.project(centerX - halfW, 0.26, sPos);
    const bR = cam.project(centerX + halfW, 0.26, sPos);
    const tL = cam.project(centerX - halfW, tramH, sPos);
    if (!bL || !bR || !tL) return;

    const fx = Math.min(bL.x, bR.x);
    const fW = Math.abs(bR.x - bL.x);
    const fH = bL.y - tL.y;
    const fy = tL.y;
    if (fW < 3 || fH < 4) return;

    const gx = fx + fW * 0.09;
    const gy = fy + fH * 0.14;
    const gw = fW * 0.82;
    const gh = fH * 0.5;

    if (opts.hasDriver && gw >= 14) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.38)';
      ctx.beginPath();
      ctx.arc(fx + fW * 0.5, gy + gh * 0.48, Math.max(1.5, fW * 0.075), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(30, 58, 138, 0.65)';
      ctx.fillRect(fx + fW * 0.38, gy + gh * 0.58, fW * 0.24, gh * 0.32);
    }

    if (gw >= 12) {
      ctx.fillStyle = 'rgba(186, 230, 253, 0.16)';
      ctx.beginPath();
      ctx.moveTo(gx + gw * 0.08, gy + gh * 0.1);
      ctx.lineTo(gx + gw * 0.34, gy + gh * 0.1);
      ctx.lineTo(gx + gw * 0.16, gy + gh * 0.88);
      ctx.lineTo(gx + gw * 0.06, gy + gh * 0.88);
      ctx.closePath();
      ctx.fill();
    }

    if (gw >= 18) {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = Math.max(1, fW * 0.018);
      ctx.beginPath();
      ctx.moveTo(fx + fW * 0.5, gy + gh * 0.92);
      ctx.lineTo(fx + fW * 0.3, gy + gh * 0.32);
      ctx.stroke();
    }

    // Bandeau girouette LED ambre 3D fixe (ancré dans le plan du masque frontal, ne suit jamais la caméra)
    const ledFaceS = cam.camS < sPos ? sPos - 0.012 : sPos + 0.012;
    const ledKey = `CITADIS_LED:${opts.powered ? 'ON' : 'OFF'}:${opts.destText.slice(0, 28)}`;
    const ledTex = renderer.getWorldSignTexture(ledKey, 512, 64, (c, w, h) => {
      c.fillStyle = '#070B10';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = '#1E293B';
      c.lineWidth = 4;
      c.strokeRect(2, 2, w - 4, h - 4);
      c.fillStyle = opts.powered ? '#F59E0B' : '#334155';
      c.font = '800 34px "JetBrains Mono", monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(opts.destText, w * 0.5, h * 0.54, w - 24);
    });
    renderer.drawTexturedQuadCross(
      ctx,
      cam,
      ledTex,
      ledFaceS,
      centerX - halfW * 0.78,
      centerX + halfW * 0.78,
      3.00,
      3.28,
      3
    );

    if (opts.powered) {
      const lr = Math.max(1.2, fW * 0.068);
      const ly = fy + fH * 0.84;
      if (opts.isHeadEnd) {
        // Signature LED en L du Alstom Citadis 405
        ctx.strokeStyle = opts.headlightsOn ? '#E0F2FE' : '#94A3B8';
        ctx.lineWidth = Math.max(1, fW * 0.025);
        ctx.beginPath();
        ctx.moveTo(fx + fW * 0.14, ly - lr * 1.4);
        ctx.lineTo(fx + fW * 0.14, ly + lr * 0.6);
        ctx.lineTo(fx + fW * 0.28, ly + lr * 0.6);
        ctx.moveTo(fx + fW * 0.86, ly - lr * 1.4);
        ctx.lineTo(fx + fW * 0.86, ly + lr * 0.6);
        ctx.lineTo(fx + fW * 0.72, ly + lr * 0.6);
        ctx.stroke();

        const atm = renderer.currentAtmosphere;
        if (opts.headlightsOn) {
          const bAlpha = Math.min(0.9, 0.3 + atm.bloomStrength * 0.65);
          const bRad = Math.max(4, lr * (3.2 + atm.bloomStrength * 2.8));
          renderer.drawLightBloom(ctx, fx + fW * 0.2, ly, bRad, 'warm', bAlpha);
          renderer.drawLightBloom(ctx, fx + fW * 0.8, ly, bRad, 'warm', bAlpha);
          if (atm.nightAmount > 0.25 && fW > 30) {
            renderer.drawLightBloom(ctx, fx + fW * 0.2, ly, bRad * 1.1, 'white', atm.nightAmount * 0.25, 1.9, 0.32);
            renderer.drawLightBloom(ctx, fx + fW * 0.8, ly, bRad * 1.1, 'white', atm.nightAmount * 0.25, 1.9, 0.32);
          }
          ctx.fillStyle = '#FEF9C3';
        } else {
          ctx.fillStyle = '#E2E8F0';
        }
        ctx.beginPath();
        ctx.arc(fx + fW * 0.2, ly, lr, 0, Math.PI * 2);
        ctx.arc(fx + fW * 0.8, ly, lr, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(fx + fW * 0.44, fy + fH * 0.015, fW * 0.12, Math.max(1, fH * 0.02));
      } else {
        const atm = renderer.currentAtmosphere;
        if (opts.braking || atm.bloomStrength > 0.2) {
          const tAlpha = opts.braking
            ? Math.min(0.85, 0.32 + atm.bloomStrength * 0.55)
            : atm.bloomStrength * 0.34;
          const tRad = Math.max(3.5, lr * (opts.braking ? 3.4 : 2.3));
          renderer.drawLightBloom(ctx, fx + fW * 0.2, ly, tRad, 'red', tAlpha);
          renderer.drawLightBloom(ctx, fx + fW * 0.8, ly, tRad, 'red', tAlpha);
        }
        ctx.fillStyle = opts.braking ? '#FF3B30' : '#DC2626';
        ctx.beginPath();
        ctx.arc(fx + fW * 0.2, ly, lr, 0, Math.PI * 2);
        ctx.arc(fx + fW * 0.8, ly, lr, 0, Math.PI * 2);
        ctx.fill();
        if (opts.braking) {
          ctx.fillRect(fx + fW * 0.36, fy + fH * 0.62, fW * 0.28, Math.max(1.2, fH * 0.03));
        }
        if (opts.hazardFlash) {
          renderer.drawLightBloom(ctx, fx + fW * 0.13, fy + fH * 0.76, Math.max(3.5, lr * 2.8), 'amber', Math.min(0.75, 0.3 + atm.bloomStrength * 0.45));
          renderer.drawLightBloom(ctx, fx + fW * 0.87, fy + fH * 0.76, Math.max(3.5, lr * 2.8), 'amber', Math.min(0.75, 0.3 + atm.bloomStrength * 0.45));
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.arc(fx + fW * 0.13, fy + fH * 0.76, lr * 0.85, 0, Math.PI * 2);
          ctx.arc(fx + fW * 0.87, fy + fH * 0.76, lr * 0.85, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    if (opts.damaged) {
      // Dégâts visibles sur le masque avant/arrière Citadis : pare-chocs tordu, tôle enfoncée, vitre étoilée et optique cassée
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(centerX - halfW * 0.96, 0.22, sPos),
          cam.projectRaw(centerX + halfW * 0.78, 0.44, sPos),
          cam.projectRaw(centerX + halfW * 0.86, 0.82, sPos),
          cam.projectRaw(centerX - halfW * 0.88, 0.56, sPos),
        ],
        '#1E293B',
        '#64748B',
        1.2
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(centerX - halfW * 0.55, 0.76, sPos),
          cam.projectRaw(centerX + halfW * 0.38, 0.92, sPos),
          cam.projectRaw(centerX + halfW * 0.24, 1.32, sPos),
          cam.projectRaw(centerX - halfW * 0.68, 1.18, sPos),
        ],
        'rgba(15, 23, 42, 0.78)',
        '#475569',
        1.0
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(centerX + 0.12, 0.34, sPos),
          cam.projectRaw(centerX + halfW * 0.92, 0.52, sPos),
          cam.projectRaw(centerX + halfW * 0.82, 1.05, sPos),
          cam.projectRaw(centerX + 0.04, 0.78, sPos),
        ],
        'rgba(51, 65, 85, 0.74)'
      );

      if (gw >= 8) {
        // Étoilage / fissures de pare-brise en toile d'araignée
        const impactX = gx + gw * 0.38;
        const impactY = gy + gh * 0.62;
        ctx.save();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.86)';
        ctx.lineWidth = Math.max(0.8, fW * 0.014);
        const rays: [number, number][] = [
          [-0.32, -0.45],
          [-0.12, -0.54],
          [0.16, -0.48],
          [0.44, -0.28],
          [0.52, 0.06],
          [0.36, 0.28],
          [-0.08, 0.32],
          [-0.31, 0.18],
        ];
        for (const [rx, ry] of rays) {
          ctx.beginPath();
          ctx.moveTo(impactX, impactY);
          ctx.lineTo(impactX + gw * rx * 0.52, impactY + gh * ry * 0.45);
          ctx.lineTo(impactX + gw * rx, impactY + gh * ry);
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.62)';
        ctx.lineWidth = Math.max(0.6, fW * 0.009);
        ctx.beginPath();
        ctx.arc(impactX, impactY, Math.max(2, gw * 0.12), 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(impactX, impactY, Math.max(4, gw * 0.24), 0.3, Math.PI * 1.65);
        ctx.stroke();

        // Essuie-glace arraché / pendant de travers
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = Math.max(1.2, fW * 0.02);
        ctx.beginPath();
        ctx.moveTo(fx + fW * 0.5, gy + gh * 0.92);
        ctx.lineTo(fx + fW * 0.72, gy + gh * 1.08);
        ctx.stroke();

        // Optique gauche fracassée / noircie
        ctx.fillStyle = '#090D12';
        ctx.beginPath();
        ctx.arc(fx + fW * 0.2, fy + fH * 0.84, Math.max(2, fW * 0.09), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

export function drawDamagedModuleOverlayImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, cx0: number, cx1: number, s0: number, s1: number, halfW: number, tramH: number, endTag: 'NEG_S' | 'POS_S') {
    const spanLen = Math.max(1.5, s1 - s0);
    const d0 = endTag === 'NEG_S' ? s0 : Math.max(s0, s1 - Math.min(3.8, spanLen * 0.65));
    const d1 = endTag === 'NEG_S' ? Math.min(s1, s0 + Math.min(3.8, spanLen * 0.65)) : s1;
    const t0 = (d0 - s0) / spanLen;
    const t1 = (d1 - s0) / spanLen;
    const x0 = cx0 + (cx1 - cx0) * t0;
    const x1 = cx0 + (cx1 - cx0) * t1;
    const midX = (x0 + x1) * 0.5;
    const nearSide: -1 | 1 = midX <= cam.camX ? -1 : 1;

    // Tôle froissée / déformée débordant légèrement du flanc impacté
    const wx0 = x0 + nearSide * (halfW + (endTag === 'NEG_S' ? 0.14 : 0.02));
    const wx1 = x1 + nearSide * (halfW + (endTag === 'POS_S' ? 0.14 : 0.02));
    const wxMid = (wx0 + wx1) * 0.5 + nearSide * 0.09;
    const sMid = (d0 + d1) * 0.5;
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wx0, 0.34, d0),
        cam.projectRaw(wxMid, 1.32, sMid),
        cam.projectRaw(wx1, 1.08, d1),
        cam.projectRaw(wx0, 0.96, d0),
      ],
      '#334155',
      '#0F172A',
      1.1
    );
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wx0, 1.24, d0),
        cam.projectRaw(wx1, 1.62, d1),
        cam.projectRaw(wxMid, 2.38, sMid),
        cam.projectRaw(wx0, 2.15, d0),
      ],
      'rgba(15, 23, 42, 0.68)',
      '#94A3B8',
      0.9
    );

    // Cornière / carénage de toiture soulevé par le choc
    const edgeS = endTag === 'NEG_S' ? d0 : d1;
    const edgeX = endTag === 'NEG_S' ? x0 : x1;
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(edgeX - halfW * 0.72, tramH - 0.04, edgeS),
        cam.projectRaw(edgeX + halfW * 0.55, tramH + 0.28, edgeS),
        cam.projectRaw(x1 + halfW * 0.42, tramH + 0.04, sMid),
        cam.projectRaw(x0 - halfW * 0.58, tramH - 0.02, sMid),
      ],
      '#475569',
      '#1E293B',
      1.0
    );

    // Balafres sombres & lignes de vitre fissurée
    renderer.drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(wx0 + nearSide * 0.02, 1.35, d0),
      cam.projectRaw(wx1 + nearSide * 0.02, 2.35, d1),
      '#E2E8F0',
      1.3
    );
    renderer.drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(wxMid + nearSide * 0.02, 1.25, sMid),
      cam.projectRaw(wx0 + nearSide * 0.02, 2.45, d0),
      '#94A3B8',
      1.0
    );
  }

export function drawCitadisSlidingDoorImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, wallX: number, dWorldS: number, side: -1 | 1, opening: number, powered: boolean, isFaultyDoor = false, timeMs = 0, doorsUnlocked = false) {
    const lineBandColor =
      renderer.lastEngine?.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC';
    // 1. Baie d'ouverture de porte : réellement transparente lorsqu'elle est ouverte (seul le seuil métallique reste)
    if (opening > 0.06) {
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wallX - side * 0.02, 0.28, dWorldS + 0.65),
          cam.projectRaw(wallX - side * 0.02, 0.37, dWorldS + 0.65),
          cam.projectRaw(wallX - side * 0.02, 0.37, dWorldS - 0.65),
          cam.projectRaw(wallX - side * 0.02, 0.28, dWorldS - 0.65),
        ],
        '#475569',
        '#1E293B',
        1.0
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(wallX - side * 0.01, 0.36, dWorldS - 0.65),
        cam.projectRaw(wallX - side * 0.01, 2.42, dWorldS - 0.65),
        '#1E293B',
        1.2
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(wallX - side * 0.01, 0.36, dWorldS + 0.65),
        cam.projectRaw(wallX - side * 0.01, 2.42, dWorldS + 0.65),
        '#1E293B',
        1.2
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(wallX - side * 0.01, 2.42, dWorldS - 0.65),
        cam.projectRaw(wallX - side * 0.01, 2.42, dWorldS + 0.65),
        '#1E293B',
        1.2
      );
    } else {
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wallX - side * 0.02, 0.36, dWorldS + 0.66),
          cam.projectRaw(wallX - side * 0.02, 2.42, dWorldS + 0.66),
          cam.projectRaw(wallX - side * 0.02, 2.42, dWorldS - 0.66),
          cam.projectRaw(wallX - side * 0.02, 0.36, dWorldS - 0.66),
        ],
        '#0B1117',
        '#1E293B',
        1.1
      );
    }

    // 2. Deux vantaux coulissants réalistes (bas blanc + bande bleue IDFM + vitre haute + joint caoutchouc central)
    const leafOut = Math.min(0.08, opening * 0.14);
    const leafSplit = opening * 0.6;
    const dWall = wallX + side * (0.025 + leafOut);

    for (const leafSign of [-1, 1] as const) {
      const ls0 = dWorldS + leafSign * (0.02 + leafSplit);
      const ls1 = dWorldS + leafSign * (0.64 + leafSplit);
      const a = Math.min(ls0, ls1);
      const b = Math.max(ls0, ls1);

      // Corps du vantail (blanc perle)
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(dWall, 0.36, b),
          cam.projectRaw(dWall, 2.38, b),
          cam.projectRaw(dWall, 2.38, a),
          cam.projectRaw(dWall, 0.36, a),
        ],
        '#F1F5F9',
        '#334155',
        1.0
      );
      // Continuité du bandeau bleu Île-de-France Mobilités sur le bas de porte
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(dWall + side * 0.004, 0.65, b - 0.02),
          cam.projectRaw(dWall + side * 0.004, 1.04, b - 0.02),
          cam.projectRaw(dWall + side * 0.004, 1.04, a + 0.02),
          cam.projectRaw(dWall + side * 0.004, 0.65, a + 0.02),
        ],
        lineBandColor
      );
      // Vitre de porte encadrée
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(dWall + side * 0.005, 1.16, b - 0.07),
          cam.projectRaw(dWall + side * 0.005, 2.26, b - 0.07),
          cam.projectRaw(dWall + side * 0.005, 2.26, a + 0.07),
          cam.projectRaw(dWall + side * 0.005, 1.16, a + 0.07),
        ],
        'rgba(15, 23, 42, 0.86)',
        '#475569',
        0.7
      );

      // Bouton d'ouverture voyageur sur le vantail (couronne lumineuse verte si déverrouillée, rouge/éteinte sinon)
      const btnWorldS = dWorldS + leafSign * (0.14 + leafSplit);
      const pBtn = cam.project(dWall + side * 0.012, 1.07, btnWorldS);
      if (pBtn && pBtn.rz > 0.4 && pBtn.rz < 36) {
        const br = Math.max(2.0, pBtn.scale * 0.055);
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(pBtn.x, pBtn.y, br * 1.25, 0, Math.PI * 2);
        ctx.fill();

        const btnLit = doorsUnlocked && powered && !isFaultyDoor && opening < 0.15;
        ctx.strokeStyle = btnLit ? '#22C55E' : isFaultyDoor ? '#F59E0B' : '#475569';
        ctx.lineWidth = Math.max(1.2, br * 0.28);
        ctx.beginPath();
        ctx.arc(pBtn.x, pBtn.y, br * 0.92, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = btnLit ? '#86EFAC' : '#94A3B8';
        ctx.beginPath();
        ctx.arc(pBtn.x, pBtn.y, br * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Signature T9 : Bandeau LED au-dessus de la porte (VERT si ouvert/ouverture, ROUGE si fermé)
    const ledFlash = isFaultyDoor && Math.floor(timeMs / 260) % 2 === 0;
    const isDoorOpen = opening > 0.08 && !isFaultyDoor;
    const ledCol = isFaultyDoor
      ? ledFlash
        ? '#F59E0B'
        : '#EF4444'
      : isDoorOpen
        ? '#22C55E'
        : '#EF4444';
    const ledGlow = isFaultyDoor
      ? '#FB923C'
      : isDoorOpen
        ? '#4ADE80'
        : '#F87171';

    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wallX + side * 0.02, 2.7, dWorldS + 0.56),
        cam.projectRaw(wallX + side * 0.02, 2.82, dWorldS + 0.56),
        cam.projectRaw(wallX + side * 0.02, 2.82, dWorldS - 0.56),
        cam.projectRaw(wallX + side * 0.02, 2.7, dWorldS - 0.56),
      ],
      '#0F172A'
    );
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wallX + side * 0.03, 2.72, dWorldS + 0.5),
        cam.projectRaw(wallX + side * 0.03, 2.8, dWorldS + 0.5),
        cam.projectRaw(wallX + side * 0.03, 2.8, dWorldS - 0.5),
        cam.projectRaw(wallX + side * 0.03, 2.72, dWorldS - 0.5),
      ],
      ledCol
    );
    renderer.drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(wallX + side * 0.035, 2.76, dWorldS - 0.48),
      cam.projectRaw(wallX + side * 0.035, 2.76, dWorldS + 0.48),
      ledGlow,
      2.6
    );
  }

export function drawTramModuleWallInteriorAndWindowsImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, getWallX: (ws: number) => number, s0: number, s1: number, mIdx: number, paxRatio: number, daylight: number, doorWorlds: number[] = [], doorSide: -1 | 1 = 1, doorOpening = 0, timeMs = 0) {
    const lineBandColor =
      renderer.lastEngine?.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC';
    const lineAccentColor =
      renderer.lastEngine?.lineId === 'T14' ? T14_COLORS.sncfCarmillon : '#00AEEF';
    const bodyCol = renderer.shadeHex(
      mIdx % 2 === 0 ? '#E2E8F0' : '#CBD5E1',
      Math.max(0.5, 0.26 + daylight * 0.74)
    );
    const openSpans: [number, number][] = [];
    if (doorOpening > 0.06) {
      for (const dw of doorWorlds) {
        if (dw + 0.65 >= s0 && dw - 0.65 <= s1) {
          openSpans.push([dw - 0.65, dw + 0.65]);
        }
      }
    }

    const wx0 = getWallX(s0);
    const wx1 = getWallX(s1);

    // Jupe inférieure & bandeau toiture continus
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wx1, 0.18, s1),
        cam.projectRaw(wx1, 0.36, s1),
        cam.projectRaw(wx0, 0.36, s0),
        cam.projectRaw(wx0, 0.18, s0),
      ],
      bodyCol
    );
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wx1, 2.42, s1),
        cam.projectRaw(wx1, 3.35, s1),
        cam.projectRaw(wx0, 3.35, s0),
        cam.projectRaw(wx0, 2.42, s0),
      ],
      bodyCol
    );

    // Paroi centrale (0.36..2.42) et bandeaux IDFM découpés autour des portes ouvertes
    for (const [sp0, sp1] of renderer.subtractOpenDoorSpans(s0, s1, openSpans)) {
      const wsp0 = getWallX(sp0);
      const wsp1 = getWallX(sp1);
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wsp1, 0.36, sp1),
          cam.projectRaw(wsp1, 2.42, sp1),
          cam.projectRaw(wsp0, 2.42, sp0),
          cam.projectRaw(wsp0, 0.36, sp0),
        ],
        bodyCol
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wsp1, 0.72, sp1),
          cam.projectRaw(wsp1, 1.05, sp1),
          cam.projectRaw(wsp0, 1.05, sp0),
          cam.projectRaw(wsp0, 0.72, sp0),
        ],
        lineBandColor
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wsp1, 0.99, sp1),
          cam.projectRaw(wsp1, 1.06, sp1),
          cam.projectRaw(wsp0, 1.06, sp0),
          cam.projectRaw(wsp0, 0.99, sp0),
        ],
        lineAccentColor
      );
    }
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(wx1, 2.54, s1),
        cam.projectRaw(wx1, 2.66, s1),
        cam.projectRaw(wx0, 2.66, s0),
        cam.projectRaw(wx0, 2.54, s0),
      ],
      '#1E293B'
    );

    // Baies vitrées distinctes avec montants pleins (en évitant les emplacements de portes)
    for (let b = 0; b < 3; b++) {
      const ws0 = s0 + 0.32 + b * 1.92;
      const ws1 = Math.min(s1 - 0.32, ws0 + 1.48);
      if (ws1 <= ws0 + 0.3) continue;
      const wm = (ws0 + ws1) * 0.5;
      if (doorWorlds.some((dw) => Math.abs(dw - wm) < 1.24)) continue;

      const ww0 = getWallX(ws0);
      const ww1 = getWallX(ws1);
      const wwm = getWallX(wm);

      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(ww1, 1.16, ws1),
          cam.projectRaw(ww1, 2.52, ws1),
          cam.projectRaw(ww0, 2.52, ws0),
          cam.projectRaw(ww0, 1.16, ws0),
        ],
        daylight < 0.65 ? 'rgba(18, 34, 52, 0.85)' : '#0F172A',
        '#1E293B',
        1.0
      );

      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(ww0, 2.44, ws0 + 0.08),
        cam.projectRaw(ww1, 2.44, ws1 - 0.08),
        daylight < 0.72 ? 'rgba(254, 243, 199, 0.72)' : 'rgba(254, 249, 195, 0.35)',
        2.0
      );

      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(ww0, 1.18, ws0 + 0.2),
        cam.projectRaw(ww0, 2.5, ws0 + 0.2),
        'rgba(250, 204, 21, 0.55)',
        1.2
      );
      // Projection plane de la vitre : pas de carrés 2D plaqués hors perspective
      void paxRatio;
    }

    // Portes doubles coulissantes + LED T9 verte/rouge sur les modules qui en sont dotés
    for (const dw of doorWorlds) {
      if (dw < s0 || dw > s1) continue;
      renderer.drawCitadisSlidingDoor(ctx, cam, getWallX(dw), dw, doorSide, doorOpening, true, false, timeMs);
    }
  }

export function pushOppositeTramToItemsImpl(renderer: CabViewRenderer, items: { dist: number; draw: () => void }[], ctx: CanvasRenderingContext2D, cam: Camera3D, opp: OppositeTram, engine: TramSimulationEngine, timeMs = 0, daylight = 1, maxDrawDist = 9999) {
    const getCenterX = (worldS: number) => engine.getOppositeTramCenterX(opp, worldS);
    const halfW = 1.32;
    const tramH = 3.35;
    const moduleCount = engine.lineId === 'T14' ? 4 : 7;
    const tramLength = engine.getTramLengthM();
    const modStride = tramLength / moduleCount;
    const modLen = modStride - 0.27;
    const sHead = opp.s;
    const sTail = opp.s + tramLength;
    const oppHash = opp.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    const oppPaxRatio =
      opp.passengerCount !== undefined
        ? Math.min(1, opp.passengerCount / Math.max(1, (opp.maxPassengers ?? 300) * 0.72))
        : 0.28 + (oppHash % 6) * 0.11;
    const doorCenters = engine
      .getDoorCentersFromCabB()
      .map((dc) => opp.s + dc)
      .filter((doorS) => doorS < sTail);
    const oppDoorOpen = renderer.computeAiDoorOpening(opp.doorState, opp.dwellTimer);
    const midCenter = getCenterX(opp.s + tramLength * 0.5);
    const oppDoorSide: -1 | 1 = midCenter > -1.8 ? 1 : -1;

    for (let m = 0; m < moduleCount; m++) {
      const s0 = opp.s + m * modStride;
      const s1 = Math.min(sTail, s0 + modLen);
      const midS = (s0 + s1) * 0.5;
      const cx0 = getCenterX(s0);
      const cx1 = getCenterX(s1);
      const cxMid = getCenterX(midS);
      const pMod = cam.projectRaw(cxMid, 1.5, midS);
      if (pMod.rz > -14 && pMod.rz < maxDrawDist + 20) {
        const sideOrder: (-1 | 1)[] = cxMid <= cam.camX ? [-1, 1] : [1, -1];
        const oppModDist = Math.hypot(cxMid - cam.camX, midS - cam.camS);
        items.push({
          dist: pMod.rz,
          draw: () => {
            const oppFastLod = oppModDist > (cam.focal < 450 ? 85 : 135);
            // Ombre sous caisse
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW * 1.06, 0.04, s1),
                cam.projectRaw(cx1 + halfW * 1.06, 0.04, s1),
                cam.projectRaw(cx0 + halfW * 1.06, 0.04, s0),
                cam.projectRaw(cx0 - halfW * 1.06, 0.04, s0),
              ],
              'rgba(0, 0, 0, 0.44)'
            );

            // Plancher inférieur fermé
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW, 0.26, s1),
                cam.projectRaw(cx1 + halfW, 0.26, s1),
                cam.projectRaw(cx0 + halfW, 0.26, s0),
                cam.projectRaw(cx0 - halfW, 0.26, s0),
              ],
              '#1E293B'
            );

            if (oppFastLod) {
              const nearSide = sideOrder[1];
              const wx0 = cx0 + nearSide * halfW;
              const wx1 = cx1 + nearSide * halfW;
              const fastCol = renderer.shadeHex(m % 2 === 0 ? '#E2E8F0' : '#CBD5E1', Math.max(0.5, 0.26 + daylight * 0.74));
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 0.28, s1),
                  cam.projectRaw(wx1, tramH, s1),
                  cam.projectRaw(wx0, tramH, s0),
                  cam.projectRaw(wx0, 0.28, s0),
                ],
                fastCol
              );
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 0.72, s1),
                  cam.projectRaw(wx1, 1.05, s1),
                  cam.projectRaw(wx0, 1.05, s0),
                  cam.projectRaw(wx0, 0.72, s0),
                ],
                engine.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC'
              );
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 1.16, s1),
                  cam.projectRaw(wx1, 2.52, s1),
                  cam.projectRaw(wx0, 2.52, s0),
                  cam.projectRaw(wx0, 1.16, s0),
                ],
                '#0F172A'
              );
              if (cam.camY < tramH) {
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(cx1 - halfW, tramH, s1),
                    cam.projectRaw(cx1 + halfW, tramH, s1),
                    cam.projectRaw(cx0 + halfW, tramH, s0),
                    cam.projectRaw(cx0 - halfW, tramH, s0),
                  ],
                  '#334155'
                );
              }
            } else {
              // Les deux flancs triés du plus éloigné au plus proche (+ élague paroi cachée si portes fermées)
              const oppHasOpenDoorInMod =
                oppDoorOpen > 0.06 && doorCenters.some((dw) => dw >= s0 && dw <= s1);
              for (const side of sideOrder) {
                if (!oppHasOpenDoorInMod && side === sideOrder[0]) {
                  if (cam.camY < tramH) {
                    renderer.drawClippedQuad(
                      ctx,
                      cam,
                      [
                        cam.projectRaw(cx1 - halfW, tramH, s1),
                        cam.projectRaw(cx1 + halfW, tramH, s1),
                        cam.projectRaw(cx0 + halfW, tramH, s0),
                        cam.projectRaw(cx0 - halfW, tramH, s0),
                      ],
                      '#334155'
                    );
                  }
                  continue;
                }
                if (oppHasOpenDoorInMod && side === sideOrder[1]) {
                  renderer.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW + 0.06, 0.36, s1),
                      cam.projectRaw(cx1 + halfW - 0.06, 0.36, s1),
                      cam.projectRaw(cx0 + halfW - 0.06, 0.36, s0),
                      cam.projectRaw(cx0 - halfW + 0.06, 0.36, s0),
                    ],
                    '#475569'
                  );
                  renderer.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW + 0.06, 2.72, s1),
                      cam.projectRaw(cx1 + halfW - 0.06, 2.72, s1),
                      cam.projectRaw(cx0 + halfW - 0.06, 2.72, s0),
                      cam.projectRaw(cx0 - halfW + 0.06, 2.72, s0),
                    ],
                    '#FEF9C3'
                  );
                  renderer.drawClippedLine(
                    ctx,
                    cam,
                    cam.projectRaw(cxMid, 0.36, midS),
                    cam.projectRaw(cxMid, 2.7, midS),
                    '#FACC15',
                    2.0
                  );
                }
                renderer.drawTramModuleWallInteriorAndWindows(
                  ctx,
                  cam,
                  (ws) => getCenterX(ws) + side * halfW,
                  s0,
                  s1,
                  m,
                  oppPaxRatio,
                  daylight,
                  doorCenters,
                  side,
                  side === oppDoorSide ? oppDoorOpen : 0,
                  timeMs
                );
                if (cam.camY < tramH && side === sideOrder[0]) {
                  renderer.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW, tramH, s1),
                      cam.projectRaw(cx1 + halfW, tramH, s1),
                      cam.projectRaw(cx0 + halfW, tramH, s0),
                      cam.projectRaw(cx0 - halfW, tramH, s0),
                    ],
                    '#334155'
                  );
                }
              }
            }

            // Toit + climatisation HVAC (au-dessus de la paroi proche si caméra haute)
            if (cam.camY >= tramH) {
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(cx1 - halfW, tramH, s1),
                  cam.projectRaw(cx1 + halfW, tramH, s1),
                  cam.projectRaw(cx0 + halfW, tramH, s0),
                  cam.projectRaw(cx0 - halfW, tramH, s0),
                ],
                '#334155'
              );
              if (m % 2 === 0) {
                const hs0 = s0 + 1.2;
                const hs1 = s1 - 1.2;
                const hcx0 = getCenterX(hs0);
                const hcx1 = getCenterX(hs1);
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(hcx1 - 0.65, tramH + 0.22, hs1),
                    cam.projectRaw(hcx1 + 0.65, tramH + 0.22, hs1),
                    cam.projectRaw(hcx0 + 0.65, tramH + 0.22, hs0),
                    cam.projectRaw(hcx0 - 0.65, tramH + 0.22, hs0),
                  ],
                  '#64748B'
                );
              }
            }

            // Pantographe sur les modules 1 et 5
            if (m === 1 || m === moduleCount - 2) {
              const sPanto = (s0 + s1) * 0.5;
              const pCx = getCenterX(sPanto);
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.45, tramH, sPanto),
                cam.projectRaw(pCx, 5.4, sPanto),
                '#94A3B8',
                2.0
              );
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx + 0.45, tramH, sPanto),
                cam.projectRaw(pCx, 5.4, sPanto),
                '#94A3B8',
                2.0
              );
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.65, 5.4, sPanto),
                cam.projectRaw(pCx + 0.65, 5.4, sPanto),
                '#CBD5E1',
                2.4
              );
            }

            if (
              opp.damaged &&
              ((m === 0 && (opp.damagedWorldEnd === 'NEG_S' || opp.damagedWorldEnd === 'BOTH' || !opp.damagedWorldEnd)) ||
                (m === moduleCount - 1 && (opp.damagedWorldEnd === 'POS_S' || opp.damagedWorldEnd === 'BOTH')))
            ) {
              renderer.drawDamagedModuleOverlay(
                ctx,
                cam,
                cx0,
                cx1,
                s0,
                s1,
                halfW,
                tramH,
                m === 0 ? 'NEG_S' : 'POS_S'
              );
            }
          },
        });
      }

      // Soufflet d'articulation 3D en retrait, trié indépendamment
      if (m < moduleCount - 1) {
        const gS0 = s1;
        const gS1 = Math.min(sTail, s1 + 0.27);
        const jMidS = (gS0 + gS1) * 0.5;
        const jMidX = getCenterX(jMidS);
        const pGw = cam.projectRaw(jMidX, 1.5, jMidS);
        if (pGw.rz > -10 && pGw.rz < maxDrawDist + 20) {
          items.push({
            dist: pGw.rz + 0.18,
            draw: () =>
              renderer.drawCitadisGangway3D(
                ctx,
                cam,
                getCenterX(gS0),
                getCenterX(gS1),
                gS0,
                gS1,
                halfW * 0.78,
                tramH * 0.89
              ),
          });
        }
      }
    }

    const oppStopped = opp.braking || opp.doorState !== 'CLOSED' || opp.speedMs < 0.4;
    const oppHazardFlash = Boolean((opp.delayedReason || opp.damaged) && Math.floor(timeMs / 320) % 2 === 0);
    const oppNegEndDamaged = Boolean(
      opp.damaged && (opp.damagedWorldEnd === 'NEG_S' || opp.damagedWorldEnd === 'BOTH' || !opp.damagedWorldEnd)
    );
    const oppPosEndDamaged = Boolean(
      opp.damaged && (opp.damagedWorldEnd === 'POS_S' || opp.damagedWorldEnd === 'BOTH')
    );
    const headX = getCenterX(sHead);
    const tailX = getCenterX(sTail);
    const isShuntingOut = opp.turnaroundPhase === 'SHUNT_TO_DEPARTURE';
    const oppDestText =
      engine.getAiNoPassengersDisplay(opp) ?? `${engine.lineId} ${opp.destinationLabel}`;
    const pHead = cam.projectRaw(headX, 1.5, sHead);
    if (pHead.rz > -10 && pHead.rz < maxDrawDist + 20) {
      items.push({
        dist: pHead.rz,
        draw: () => {
          renderer.drawCitadisEndMask3D(ctx, cam, headX, sHead, halfW, tramH, {
            destText: oppDestText,
            isHeadEnd: !isShuntingOut,
            headlightsOn: opp.headlights,
            powered: true,
            braking: oppStopped,
            hasDriver: !isShuntingOut,
            hazardFlash: oppHazardFlash,
            daylight,
            damaged: oppNegEndDamaged,
          });
        },
      });
    }
    const pTail = cam.projectRaw(tailX, 1.5, sTail);
    if (pTail.rz > -10 && pTail.rz < maxDrawDist + 20) {
      items.push({
        dist: pTail.rz,
        draw: () => {
          renderer.drawCitadisEndMask3D(ctx, cam, tailX, sTail, halfW, tramH, {
            destText: oppDestText,
            isHeadEnd: isShuntingOut,
            headlightsOn: isShuntingOut && opp.headlights,
            powered: true,
            braking: oppStopped,
            hasDriver: isShuntingOut,
            hazardFlash: oppHazardFlash,
            daylight,
            damaged: oppPosEndDamaged,
          });
        },
      });
    }
  }

export function pushAheadTramToItemsImpl(renderer: CabViewRenderer, items: { dist: number; draw: () => void }[], ctx: CanvasRenderingContext2D, cam: Camera3D, ahead: AheadTram, engine: TramSimulationEngine, timeMs = 0, daylight = 1, maxDrawDist = 9999) {
    const getCenterX = (worldS: number) => engine.getAheadTramCenterX(ahead, worldS);
    const moduleCount = engine.lineId === 'T14' ? 4 : 7;
    const tramLength = engine.getTramLengthM();
    const sRear = ahead.s - tramLength;
    const sFront = ahead.s;
    const halfW = 1.32;
    const tramH = 3.35;
    const modStride = tramLength / moduleCount;
    const modLen = modStride - 0.27;
    const paxRatio = Math.min(1, ahead.passengerCount / Math.max(1, ahead.maxPassengers * 0.72));
    const doorWorlds = [8.5, 14.5, 20.0, 25.0, 30.5, 36.5]
      .map((dc) => sRear + (dc * tramLength) / 45)
      .filter((doorS) => doorS < sFront);
    const aheadDoorOpen = renderer.computeAiDoorOpening(ahead.doorState, ahead.dwellTimer);
    const midCenter = getCenterX(ahead.s - tramLength * 0.5);
    const nearSt = engine.stations.find((st) => Math.abs(st.s - ahead.s) < 60);
    const aheadDoorSide: -1 | 1 =
      midCenter < -1.8 ? -1 : nearSt?.platformSide === 'LEFT' ? -1 : 1;

    for (let m = 0; m < moduleCount; m++) {
      const s0 = sRear + m * modStride;
      const s1 = Math.min(sFront, s0 + modLen);
      const midS = (s0 + s1) * 0.5;
      const cx0 = getCenterX(s0);
      const cx1 = getCenterX(s1);
      const cxMid = getCenterX(midS);
      const pMod = cam.projectRaw(cxMid, 1.5, midS);
      if (pMod.rz > -14 && pMod.rz < maxDrawDist + 20) {
        const sideOrder: (-1 | 1)[] = cxMid <= cam.camX ? [-1, 1] : [1, -1];
        const aheadModDist = Math.hypot(cxMid - cam.camX, midS - cam.camS);
        items.push({
          dist: pMod.rz,
          draw: () => {
            const aheadFastLod = aheadModDist > (cam.focal < 450 ? 85 : 135);
            // Ombre sous caisse
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW * 1.06, 0.04, s1),
                cam.projectRaw(cx1 + halfW * 1.06, 0.04, s1),
                cam.projectRaw(cx0 + halfW * 1.06, 0.04, s0),
                cam.projectRaw(cx0 - halfW * 1.06, 0.04, s0),
              ],
              'rgba(0, 0, 0, 0.44)'
            );

            // Plancher inférieur fermé
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx1 - halfW, 0.26, s1),
                cam.projectRaw(cx1 + halfW, 0.26, s1),
                cam.projectRaw(cx0 + halfW, 0.26, s0),
                cam.projectRaw(cx0 - halfW, 0.26, s0),
              ],
              '#1E293B'
            );

            if (aheadFastLod) {
              const nearSide = sideOrder[1];
              const wx0 = cx0 + nearSide * halfW;
              const wx1 = cx1 + nearSide * halfW;
              const fastCol = renderer.shadeHex(m % 2 === 0 ? '#E2E8F0' : '#CBD5E1', Math.max(0.5, 0.26 + daylight * 0.74));
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 0.28, s1),
                  cam.projectRaw(wx1, tramH, s1),
                  cam.projectRaw(wx0, tramH, s0),
                  cam.projectRaw(wx0, 0.28, s0),
                ],
                fastCol
              );
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 0.72, s1),
                  cam.projectRaw(wx1, 1.05, s1),
                  cam.projectRaw(wx0, 1.05, s0),
                  cam.projectRaw(wx0, 0.72, s0),
                ],
                engine.lineId === 'T14' ? T14_COLORS.lineTurquoise : '#0066CC'
              );
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wx1, 1.16, s1),
                  cam.projectRaw(wx1, 2.52, s1),
                  cam.projectRaw(wx0, 2.52, s0),
                  cam.projectRaw(wx0, 1.16, s0),
                ],
                '#0F172A'
              );
              if (cam.camY < tramH) {
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(cx1 - halfW, tramH, s1),
                    cam.projectRaw(cx1 + halfW, tramH, s1),
                    cam.projectRaw(cx0 + halfW, tramH, s0),
                    cam.projectRaw(cx0 - halfW, tramH, s0),
                  ],
                  '#334155'
                );
              }
            } else {
              // Les deux flancs triés du plus éloigné au plus proche (+ élague paroi cachée si portes fermées)
              const aheadHasOpenDoorInMod =
                aheadDoorOpen > 0.06 && doorWorlds.some((dw) => dw >= s0 && dw <= s1);
              for (const side of sideOrder) {
                if (!aheadHasOpenDoorInMod && side === sideOrder[0]) {
                  if (cam.camY < tramH) {
                    renderer.drawClippedQuad(
                      ctx,
                      cam,
                      [
                        cam.projectRaw(cx1 - halfW, tramH, s1),
                        cam.projectRaw(cx1 + halfW, tramH, s1),
                        cam.projectRaw(cx0 + halfW, tramH, s0),
                        cam.projectRaw(cx0 - halfW, tramH, s0),
                      ],
                      '#334155'
                    );
                  }
                  continue;
                }
                if (aheadHasOpenDoorInMod && side === sideOrder[1]) {
                  renderer.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW + 0.06, 0.36, s1),
                      cam.projectRaw(cx1 + halfW - 0.06, 0.36, s1),
                      cam.projectRaw(cx0 + halfW - 0.06, 0.36, s0),
                      cam.projectRaw(cx0 - halfW + 0.06, 0.36, s0),
                    ],
                    '#475569'
                  );
                  renderer.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW + 0.06, 2.72, s1),
                      cam.projectRaw(cx1 + halfW - 0.06, 2.72, s1),
                      cam.projectRaw(cx0 + halfW - 0.06, 2.72, s0),
                      cam.projectRaw(cx0 - halfW + 0.06, 2.72, s0),
                    ],
                    '#FEF9C3'
                  );
                  renderer.drawClippedLine(
                    ctx,
                    cam,
                    cam.projectRaw(cxMid, 0.36, midS),
                    cam.projectRaw(cxMid, 2.7, midS),
                    '#FACC15',
                    2.0
                  );
                }
                renderer.drawTramModuleWallInteriorAndWindows(
                  ctx,
                  cam,
                  (ws) => getCenterX(ws) + side * halfW,
                  s0,
                  s1,
                  m,
                  paxRatio,
                  daylight,
                  doorWorlds,
                  side,
                  side === aheadDoorSide ? aheadDoorOpen : 0,
                  timeMs
                );
                if (cam.camY < tramH && side === sideOrder[0]) {
                  renderer.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(cx1 - halfW, tramH, s1),
                      cam.projectRaw(cx1 + halfW, tramH, s1),
                      cam.projectRaw(cx0 + halfW, tramH, s0),
                      cam.projectRaw(cx0 - halfW, tramH, s0),
                    ],
                    '#334155'
                  );
                }
              }
            }

            // Toit + HVAC (au-dessus de la paroi proche si caméra haute)
            if (cam.camY >= tramH) {
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(cx1 - halfW, tramH, s1),
                  cam.projectRaw(cx1 + halfW, tramH, s1),
                  cam.projectRaw(cx0 + halfW, tramH, s0),
                  cam.projectRaw(cx0 - halfW, tramH, s0),
                ],
                '#334155'
              );
              if (m % 2 === 0) {
                const hs0 = s0 + 1.2;
                const hs1 = s1 - 1.2;
                const hcx0 = getCenterX(hs0);
                const hcx1 = getCenterX(hs1);
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(hcx1 - 0.65, tramH + 0.22, hs1),
                    cam.projectRaw(hcx1 + 0.65, tramH + 0.22, hs1),
                    cam.projectRaw(hcx0 + 0.65, tramH + 0.22, hs0),
                    cam.projectRaw(hcx0 - 0.65, tramH + 0.22, hs0),
                  ],
                  '#64748B'
                );
              }
            }

            if (m === 1 || m === moduleCount - 2) {
              const sPanto = (s0 + s1) * 0.5;
              const pCx = getCenterX(sPanto);
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.45, tramH, sPanto),
                cam.projectRaw(pCx, 5.4, sPanto),
                '#94A3B8',
                2.0
              );
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx + 0.45, tramH, sPanto),
                cam.projectRaw(pCx, 5.4, sPanto),
                '#94A3B8',
                2.0
              );
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(pCx - 0.65, 5.4, sPanto),
                cam.projectRaw(pCx + 0.65, 5.4, sPanto),
                '#CBD5E1',
                2.4
              );
            }

            if (
              ahead.damaged &&
              ((m === 0 && (ahead.damagedWorldEnd === 'NEG_S' || ahead.damagedWorldEnd === 'BOTH')) ||
                (m === moduleCount - 1 && (ahead.damagedWorldEnd === 'POS_S' || ahead.damagedWorldEnd === 'BOTH' || !ahead.damagedWorldEnd)))
            ) {
              renderer.drawDamagedModuleOverlay(
                ctx,
                cam,
                cx0,
                cx1,
                s0,
                s1,
                halfW,
                tramH,
                m === 0 ? 'NEG_S' : 'POS_S'
              );
            }
          },
        });
      }

      // Soufflet d'articulation 3D en retrait, trié indépendamment
      if (m < moduleCount - 1) {
        const gS0 = s1;
        const gS1 = Math.min(sFront, s1 + 0.27);
        const jMidS = (gS0 + gS1) * 0.5;
        const jMidX = getCenterX(jMidS);
        const pGw = cam.projectRaw(jMidX, 1.5, jMidS);
        if (pGw.rz > -10 && pGw.rz < maxDrawDist + 20) {
          items.push({
            dist: pGw.rz + 0.18,
            draw: () =>
              renderer.drawCitadisGangway3D(
                ctx,
                cam,
                getCenterX(gS0),
                getCenterX(gS1),
                gS0,
                gS1,
                halfW * 0.78,
                tramH * 0.89
              ),
          });
        }
      }
    }

    const stopActive = ahead.braking || ahead.doorState !== 'CLOSED' || ahead.speedMs < 0.5;
    const hazardFlash = Boolean((ahead.delayedReason || ahead.damaged) && Math.floor(timeMs / 320) % 2 === 0);
    const aheadNegEndDamaged = Boolean(
      ahead.damaged && (ahead.damagedWorldEnd === 'NEG_S' || ahead.damagedWorldEnd === 'BOTH')
    );
    const aheadPosEndDamaged = Boolean(
      ahead.damaged && (ahead.damagedWorldEnd === 'POS_S' || ahead.damagedWorldEnd === 'BOTH' || !ahead.damagedWorldEnd)
    );
    const rearX = getCenterX(sRear);
    const frontX = getCenterX(sFront);

    const aheadDestText =
      engine.getAiNoPassengersDisplay(ahead) ?? `${engine.lineId} ${ahead.destinationLabel}`;
    const pRear = cam.projectRaw(rearX, 1.5, sRear);
    if (pRear.rz > -10 && pRear.rz < maxDrawDist + 20) {
      items.push({
        dist: pRear.rz,
        draw: () => {
          renderer.drawCitadisEndMask3D(ctx, cam, rearX, sRear, halfW, tramH, {
            destText: aheadDestText,
            isHeadEnd: false,
            headlightsOn: false,
            powered: true,
            braking: stopActive,
            hasDriver: false,
            hazardFlash,
            daylight,
            damaged: aheadNegEndDamaged,
          });
        },
      });
    }
    const pFront = cam.projectRaw(frontX, 1.5, sFront);
    if (pFront.rz > -10 && pFront.rz < maxDrawDist + 20) {
      items.push({
        dist: pFront.rz,
        draw: () => {
          renderer.drawCitadisEndMask3D(ctx, cam, frontX, sFront, halfW, tramH, {
            destText: aheadDestText,
            isHeadEnd: true,
            headlightsOn: true,
            powered: true,
            braking: stopActive,
            hasDriver: true,
            hazardFlash,
            daylight,
            damaged: aheadPosEndDamaged,
          });
        },
      });
    }
  }

export function drawCitadisSaloonInteriorImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, rearS: number, frontS: number, getCenterX: (worldS: number) => number, powered: boolean, passengerCount: number, hourDecimal: number, destName: string, nextStationName: string, timeMs: number, doorNegXOpenings: number[] = [0, 0, 0, 0, 0, 0], doorPosXOpenings: number[] = [0, 0, 0, 0, 0, 0], pisInfo?: SaloonPisInfo) {
    const tramLen = Math.max(10, frontS - rearS);
    const moduleCount = renderer.lastEngine?.lineId === 'T14' ? 4 : 7;
    const doorCentersFromCabB =
      renderer.lastEngine?.getDoorCentersFromCabB() ??
      [8.5, 14.5, 20.0, 25.0, 30.5, 36.5].map((distance) => (distance * tramLen) / 45);
    const moduleStride = tramLen / moduleCount;
    const sliceCount = moduleCount === 4 ? 32 : 26;
    const slices: { idx: number; s0: number; s1: number; dist: number }[] = [];
    for (let i = 0; i < sliceCount; i++) {
      const s0 = rearS + 0.6 + (i / sliceCount) * (tramLen - 1.2);
      const s1 = rearS + 0.6 + ((i + 1) / sliceCount) * (tramLen - 1.2);
      slices.push({ idx: i, s0, s1, dist: Math.abs((s0 + s1) * 0.5 - cam.camS) });
    }
    slices.sort((a, b) => b.dist - a.dist);

    const renderedSeats: Array<{ seatS: number; side: -1 | 1; facingSign: 1 | -1 }> = [];
    const draw3DSeat = (seatS: number, side: -1 | 1, facingSign: 1 | -1) => {
      renderedSeats.push({ seatS, side, facingSign });
      const cSeat = getCenterX(seatS);
      const xWall = cSeat + side * 1.18;
      const xAisle = cSeat + side * 0.68;
      const sBack = seatS - facingSign * 0.22;
      const sFront = seatS + facingSign * 0.22;
      const seatShade = powered
        ? renderer.lastEngine?.lineId === 'T14' ? '#007F73' : '#0055A4'
        : '#0B2F59';
      const seatDarkSide = powered
        ? renderer.lastEngine?.lineId === 'T14' ? '#0F5E56' : '#093B75'
        : '#081D3B';
      const seatEdge = powered
        ? renderer.lastEngine?.lineId === 'T14' ? '#2DD4BF' : '#0284C7'
        : '#1E3A5F';

      const pSeatDist = cam.projectRaw(cSeat + side * 0.93, 0.9, seatS).rz;
      if (pSeatDist <= 0.1 || pSeatDist > 34) return;
      const closeSeat = pSeatDist < 15;
      const farSeat = pSeatDist >= 24;

      // Piètement métallique 3D sous l'assise (uniquement proche)
      if (closeSeat) {
        renderer.drawWorldBox(
          ctx,
          cam,
          cSeat + side * 0.93 - 0.055,
          cSeat + side * 0.93 + 0.055,
          0.36,
          0.64,
          seatS - 0.045,
          seatS + 0.045,
          '#475569',
          '#334155',
          '#64748B'
        );
      }

      // Assise 3D épaisse (sans contour superflu à distance)
      renderer.drawWorldBox(
        ctx,
        cam,
        xWall,
        xAisle,
        0.64,
        0.74,
        sBack,
        sFront,
        seatDarkSide,
        '#0F172A',
        seatShade,
        closeSeat ? seatEdge : undefined,
        0.7
      );

      // Dossier 3D épais
      renderer.drawWorldBox(
        ctx,
        cam,
        xWall,
        xAisle,
        0.74,
        1.25,
        sBack - facingSign * 0.045,
        sBack + facingSign * 0.045,
        seatShade,
        seatDarkSide,
        seatEdge,
        closeSeat ? seatEdge : undefined,
        0.7
      );

      // Appui-tête et accoudoir (proche / moyen uniquement)
      if (!farSeat) {
        renderer.drawWorldBox(
          ctx,
          cam,
          xWall - side * 0.04,
          xAisle + side * 0.04,
          1.25,
          1.40,
          sBack - facingSign * 0.055,
          sBack + facingSign * 0.035,
          '#1E293B',
          '#0F172A',
          '#334155'
        );
        if (closeSeat) {
          renderer.drawWorldBox(
            ctx,
            cam,
            xAisle - 0.024,
            xAisle + 0.024,
            0.85,
            0.91,
            sBack,
            sFront - facingSign * 0.04,
            '#475569',
            '#334155',
            '#64748B'
          );
        }
      }
    };

    for (const sl of slices) {
      const cx0 = getCenterX(sl.s0);
      const cx1 = getCenterX(sl.s1);
      const sMid = (sl.s0 + sl.s1) * 0.5;
      const localM = sMid - rearS;

      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx1 - 1.24, 0.36, sl.s1),
          cam.projectRaw(cx1 + 1.24, 0.36, sl.s1),
          cam.projectRaw(cx0 + 1.24, 0.36, sl.s0),
          cam.projectRaw(cx0 - 1.24, 0.36, sl.s0),
        ],
        '#27303C'
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx1 - 0.54, 0.365, sl.s1),
          cam.projectRaw(cx1 + 0.54, 0.365, sl.s1),
          cam.projectRaw(cx0 + 0.54, 0.365, sl.s0),
          cam.projectRaw(cx0 - 0.54, 0.365, sl.s0),
        ],
        '#334155'
      );

      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx1 - 1.22, 2.74, sl.s1),
          cam.projectRaw(cx1 + 1.22, 2.74, sl.s1),
          cam.projectRaw(cx0 + 1.22, 2.74, sl.s0),
          cam.projectRaw(cx0 - 1.22, 2.74, sl.s0),
        ],
        powered ? '#E2E8F0' : '#475569'
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cx1 - 0.28, 2.73, sl.s1),
          cam.projectRaw(cx1 + 0.28, 2.73, sl.s1),
          cam.projectRaw(cx0 + 0.28, 2.73, sl.s0),
          cam.projectRaw(cx0 - 0.28, 2.73, sl.s0),
        ],
        powered ? '#FEF9C3' : '#1E293B'
      );

      const nearDoor = doorCentersFromCabB.some((dc) => Math.abs(dc - localM) < 0.96);
      const slDepth = cam.projectRaw(getCenterX(sMid), 1.5, sMid).rz;
      const drawWallStroke = slDepth > 0.1 && slDepth < 20;

      for (const side of [-1, 1] as const) {
        const openings = side < 0 ? doorNegXOpenings : doorPosXOpenings;
        const sideOpenSpans: [number, number][] = [];
        for (let dIdx = 0; dIdx < doorCentersFromCabB.length; dIdx++) {
          const dw = rearS + doorCentersFromCabB[dIdx];
          if (dw + 0.64 < sl.s0 || dw - 0.64 > sl.s1) continue;
          if ((openings[dIdx] ?? 0) > 0.06) {
            sideOpenSpans.push([dw - 0.64, dw + 0.64]);
          }
        }
        const solidWallSpans = renderer.subtractOpenDoorSpans(sl.s0, sl.s1, sideOpenSpans);

        // Bas de caisse intérieur plein & baies/trumeaux découpés autour des portes ouvertes
        for (const [sp0, sp1] of solidWallSpans) {
          const wcx0 = getCenterX(sp0);
          const wcx1 = getCenterX(sp1);
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(wcx1 + side * 1.26, 0.36, sp1),
              cam.projectRaw(wcx1 + side * 1.26, 1.12, sp1),
              cam.projectRaw(wcx0 + side * 1.26, 1.12, sp0),
              cam.projectRaw(wcx0 + side * 1.26, 0.36, sp0),
            ],
            '#CBD5E1'
          );
          if (!nearDoor) {
            if (sl.idx % 3 === 0) {
              // Montant / trumeau de paroi pleine entre les fenêtres
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wcx1 + side * 1.26, 1.12, sp1),
                  cam.projectRaw(wcx1 + side * 1.26, 2.54, sp1),
                  cam.projectRaw(wcx0 + side * 1.26, 2.54, sp0),
                  cam.projectRaw(wcx0 + side * 1.26, 1.12, sp0),
                ],
                '#DCE3EC',
                drawWallStroke ? '#94A3B8' : undefined,
                0.8
              );
            } else {
              // Baie vitrée encadrée
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wcx1 + side * 1.26, 1.12, sp1),
                  cam.projectRaw(wcx1 + side * 1.26, 2.54, sp1),
                  cam.projectRaw(wcx0 + side * 1.26, 2.54, sp0),
                  cam.projectRaw(wcx0 + side * 1.26, 1.12, sp0),
                ],
                'rgba(186, 230, 253, 0.08)',
                drawWallStroke ? '#334155' : undefined,
                1.2
              );
            }
          }
        }
        // Imposte supérieure
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(cx1 + side * 1.26, 2.54, sl.s1),
            cam.projectRaw(cx1 + side * 1.26, 2.74, sl.s1),
            cam.projectRaw(cx0 + side * 1.26, 2.74, sl.s0),
            cam.projectRaw(cx0 + side * 1.26, 2.54, sl.s0),
          ],
          '#E2E8F0'
        );
      }

      const inIsolatedCabZone = localM < CAB_DEPTH_M + 0.25 || localM > tramLen - CAB_DEPTH_M - 0.25;
      if (!nearDoor && !inIsolatedCabZone) {
        const facingSign: 1 | -1 = sl.idx % 2 === 0 ? 1 : -1;
        draw3DSeat(sMid, -1, facingSign);
        draw3DSeat(sMid, 1, facingSign);
      }

      if (slDepth > 0.2 && slDepth < 16) {
        for (const railX of [-0.54, 0.54]) {
          renderer.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(cx0 + railX, 2.24, sl.s0),
            cam.projectRaw(cx1 + railX, 2.24, sl.s1),
            '#FACC15',
            2.4
          );
          const strapX = getCenterX(sMid) + railX;
          const pStrapTop = cam.project(strapX, 2.24, sMid);
          const pStrapBot = cam.project(strapX, 1.97, sMid);
          if (pStrapTop && pStrapBot) {
            const stSc = (pStrapTop.scale + pStrapBot.scale) * 0.5;
            ctx.strokeStyle = '#94A3B8';
            ctx.lineWidth = Math.max(0.8, stSc * 0.015);
            ctx.beginPath();
            ctx.moveTo(pStrapTop.x, pStrapTop.y);
            ctx.lineTo(pStrapBot.x, pStrapBot.y);
            ctx.stroke();
            ctx.strokeStyle = '#FACC15';
            ctx.lineWidth = Math.max(1.0, stSc * 0.025);
            ctx.beginPath();
            ctx.arc(pStrapBot.x, pStrapBot.y, Math.max(1.4, stSc * 0.055), 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      } else {
        for (const railX of [-0.54, 0.54]) {
          renderer.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(cx0 + railX, 2.24, sl.s0),
            cam.projectRaw(cx1 + railX, 2.24, sl.s1),
            '#FACC15',
            2.0
          );
        }
      }

      if (sl.idx % 2 === 0 || nearDoor) {
        for (const side of [-0.54, 0.54]) {
          renderer.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(getCenterX(sMid) + side, 0.36, sMid),
            cam.projectRaw(getCenterX(sMid) + side, 2.68, sMid),
            '#FACC15',
            2.5
          );
        }
      }
    }

    const saloonDecorItems: { dist: number; draw: () => void }[] = [];

    // Collerettes d'articulation aux joints entre caisses.
    for (let m = 0; m < moduleCount - 1; m++) {
      const jS0 = rearS + (m + 1) * moduleStride - 0.27;
      const jS1 = Math.min(frontS - 0.6, jS0 + 0.27);
      if (jS1 <= jS0) continue;
      const jMid = (jS0 + jS1) * 0.5;
      const jCx = getCenterX(jMid);
      const pJoint = cam.projectRaw(jCx, 1.5, jMid);
      if (pJoint.rz > -2 && pJoint.rz < 34) {
        const jointStroke = pJoint.rz < 18 ? '#1E293B' : undefined;
        saloonDecorItems.push({
          dist: pJoint.rz,
          draw: () => {
            const jc0 = getCenterX(jS0);
            const jc1 = getCenterX(jS1);
            for (const side of [-1, 1] as const) {
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(jc1 + side * 1.14, 0.38, jS1),
                  cam.projectRaw(jc1 + side * 1.14, 2.68, jS1),
                  cam.projectRaw(jc0 + side * 1.14, 2.68, jS0),
                  cam.projectRaw(jc0 + side * 1.14, 0.38, jS0),
                ],
                '#283548',
                jointStroke,
                0.8
              );
            }
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(jc1 - 1.14, 2.68, jS1),
                cam.projectRaw(jc1 + 1.14, 2.68, jS1),
                cam.projectRaw(jc0 + 1.14, 2.68, jS0),
                cam.projectRaw(jc0 - 1.14, 2.68, jS0),
              ],
              '#1E293B'
            );
          },
        });
      }
    }

    // Portes intérieures animées + bandeau LED vert (ouvert) / rouge (fermé) au-dessus de chaque porte
    for (let dIdx = 0; dIdx < doorCentersFromCabB.length; dIdx++) {
      const dS = rearS + doorCentersFromCabB[dIdx];
      const cxD = getCenterX(dS);
      const pDoorItem = cam.projectRaw(cxD, 1.5, dS);
      if (pDoorItem.rz > -2 && pDoorItem.rz < 34) {
        const doorDetailed = pDoorItem.rz < 18;
        saloonDecorItems.push({
          dist: pDoorItem.rz,
          draw: () => {
            for (const side of [-1, 1] as const) {
              const op = side < 0 ? (doorNegXOpenings[dIdx] ?? 0) : (doorPosXOpenings[dIdx] ?? 0);
              const wX = cxD + side * 1.25;
              const leafSplit = op * 0.58;
              const isOpen = op > 0.08;

              for (const leafSign of [-1, 1] as const) {
                const ls0 = dS + leafSign * (0.02 + leafSplit);
                const ls1 = dS + leafSign * (0.63 + leafSplit);
                const a = Math.min(ls0, ls1);
                const b = Math.max(ls0, ls1);
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wX, 0.36, b),
                    cam.projectRaw(wX, 2.38, b),
                    cam.projectRaw(wX, 2.38, a),
                    cam.projectRaw(wX, 0.36, a),
                  ],
                  '#E2E8F0',
                  doorDetailed ? '#334155' : undefined,
                  1.0
                );
                if (doorDetailed) {
                  renderer.drawClippedQuad(
                    ctx,
                    cam,
                    [
                      cam.projectRaw(wX - side * 0.01, 1.15, b - 0.06),
                      cam.projectRaw(wX - side * 0.01, 2.26, b - 0.06),
                      cam.projectRaw(wX - side * 0.01, 2.26, a + 0.06),
                      cam.projectRaw(wX - side * 0.01, 1.15, a + 0.06),
                    ],
                    'rgba(186, 230, 253, 0.16)',
                    '#475569',
                    0.8
                  );
                }
              }

              // LED intérieure au-dessus de l'imposte (vert = ouvert, rouge = fermé)
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wX - side * 0.02, 2.56, dS + 0.45),
                  cam.projectRaw(wX - side * 0.02, 2.65, dS + 0.45),
                  cam.projectRaw(wX - side * 0.02, 2.65, dS - 0.45),
                  cam.projectRaw(wX - side * 0.02, 2.56, dS - 0.45),
                ],
                isOpen ? '#22C55E' : '#EF4444'
              );

              // Seuil de porte antidérapant IDFM (bande jaune + liseré bleu)
              if (doorDetailed) {
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(wX - side * 0.02, 0.368, dS + 0.62),
                    cam.projectRaw(wX - side * 0.24, 0.368, dS + 0.62),
                    cam.projectRaw(wX - side * 0.24, 0.368, dS - 0.62),
                    cam.projectRaw(wX - side * 0.02, 0.368, dS - 0.62),
                  ],
                  '#FACC15',
                  '#0055A4',
                  0.7
                );
              }
            }
          },
        });
      }
    }

    // Mobilier & équipements Île-de-France Mobilités (valideurs Navigo, cloisons pare-vent, appuis ischiatiques, espace PMR, corbeilles, plans de ligne)
    const isT14Interior = renderer.lastEngine?.lineId === 'T14';
    const idfmPrimary = isT14Interior ? '#008C7E' : '#0055A4';
    const idfmAccent = isT14Interior ? '#14B8A6' : '#00A9E0';
    const idfmRibbon = isT14Interior ? '#00A896' : '#0099D5';

    const navigoFaceTex = renderer.getWorldSignTexture(
      `IDFM_VALIDATOR:${isT14Interior ? 'T14' : 'T9'}:${powered ? 1 : 0}`,
      128,
      192,
      (c, cw, ch) => {
        // Corps principal bleu IDFM / turquoise Navigo
        c.fillStyle = idfmPrimary;
        c.fillRect(0, 0, cw, ch);
        c.fillStyle = '#0B172A';
        c.beginPath();
        c.roundRect(10, 10, cw - 20, 48, 8);
        c.fill();
        // Bande LED d'état (vert = actif)
        c.fillStyle = powered ? '#22C55E' : '#334155';
        c.beginPath();
        c.roundRect(18, 22, cw - 36, 10, 5);
        c.fill();
        c.fillStyle = powered ? '#E2E8F0' : '#475569';
        c.font = '700 13px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.fillText('NAVIGO', cw * 0.5, 50);

        // Cible NFC sans contact
        c.fillStyle = idfmAccent;
        c.beginPath();
        c.roundRect(12, 72, cw - 24, 92, 16);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.92)';
        c.beginPath();
        c.arc(cw * 0.5, 118, 28, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = idfmPrimary;
        c.lineWidth = 4;
        for (const rad of [10, 17, 24]) {
          c.beginPath();
          c.arc(cw * 0.5, 120, rad, -Math.PI * 0.78, -Math.PI * 0.22);
          c.stroke();
        }
        c.fillStyle = '#0F172A';
        c.fillRect(16, 172, cw - 32, 10);
      }
    );

    const pmrFloorTex = renderer.getWorldSignTexture('IDFM_PMR_FLOOR', 128, 128, (c, cw, ch) => {
      c.fillStyle = '#0284C7';
      c.beginPath();
      c.roundRect(4, 4, cw - 8, ch - 8, 14);
      c.fill();
      c.strokeStyle = '#FFFFFF';
      c.lineWidth = 6;
      c.beginPath();
      c.roundRect(12, 12, cw - 24, ch - 24, 10);
      c.stroke();
      // Pictogramme fauteuil roulant stylisé
      c.fillStyle = '#FFFFFF';
      c.beginPath();
      c.arc(54, 34, 9, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#FFFFFF';
      c.lineWidth = 8;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(52, 46);
      c.lineTo(52, 74);
      c.lineTo(76, 74);
      c.lineTo(86, 94);
      c.stroke();
      c.lineWidth = 7;
      c.beginPath();
      c.arc(56, 78, 20, Math.PI * 0.25, Math.PI * 1.15);
      c.stroke();
    });

    for (let dIdx = 0; dIdx < doorCentersFromCabB.length; dIdx++) {
      const dS = rearS + doorCentersFromCabB[dIdx];
      const cxD = getCenterX(dS);
      const pVest = cam.projectRaw(cxD, 1.15, dS);
      if (pVest.rz <= 0.2 || pVest.rz > 18) continue;
      const vestStroke = pVest.rz < 11;

      const isPmrDoor = dIdx === Math.floor(doorCentersFromCabB.length / 2) - 1 || dIdx === Math.floor(doorCentersFromCabB.length / 2);

      saloonDecorItems.push({
        dist: pVest.rz + 0.05,
        draw: () => {
          for (const side of [-1, 1] as const) {
              // Cloisons pare-vent vitrées 3D encadrant le vestibule de porte
            for (const endSign of [-1, 1] as const) {
              const partS = dS + endSign * 0.72;
              const pCx = getCenterX(partS);
              const xOuter = pCx + side * 1.22;
              const xInner = pCx + side * 0.86;
              // Montant vertical anthracite 3D
              renderer.drawWorldBox(
                ctx,
                cam,
                xInner - 0.025,
                xInner + 0.025,
                0.36,
                2.08,
                partS - 0.025,
                partS + 0.025,
                '#334155',
                '#1E293B',
                '#475569'
              );
              // Vitre feuilletée translucide
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(xOuter, 0.76, partS),
                  cam.projectRaw(xInner, 0.76, partS),
                  cam.projectRaw(xInner, 2.02, partS),
                  cam.projectRaw(xOuter, 2.02, partS),
                ],
                'rgba(186, 230, 253, 0.16)',
                '#475569',
                0.85
              );
              // Bande signalétique IDFM sur la cloison vitrée
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(xOuter, 1.22, partS),
                  cam.projectRaw(xInner, 1.22, partS),
                  cam.projectRaw(xInner, 1.32, partS),
                  cam.projectRaw(xOuter, 1.32, partS),
                ],
                idfmRibbon,
                '#FFFFFF',
                0.55
              );
              // Traverse supérieure & caisson bas plein 3D
              renderer.drawWorldBox(
                ctx,
                cam,
                xOuter,
                xInner,
                2.02,
                2.08,
                partS - 0.022,
                partS + 0.022,
                '#334155',
                '#1E293B',
                '#475569'
              );
              renderer.drawWorldBox(
                ctx,
                cam,
                xOuter,
                xInner,
                0.36,
                0.76,
                partS - 0.028,
                partS + 0.028,
                '#1E293B',
                '#0F172A',
                '#334155',
                vestStroke ? '#475569' : undefined,
                0.7
              );
            }

            // Valideur Navigo / IDFM monté sur poteau vertical 3D près de chaque porte
            const valS = dS + (dIdx % 2 === 0 ? -0.92 : 0.92);
            const vCx = getCenterX(valS);
            const poleX = vCx + side * 0.94;
            renderer.drawWorldBox(
              ctx,
              cam,
              poleX - 0.025,
              poleX + 0.025,
              0.36,
              2.66,
              valS - 0.025,
              valS + 0.025,
              '#EAB308',
              '#CA8A04',
              '#FEF08A'
            );
            // Bouton d'ouverture / arrêt demandé sur le poteau
            const btnP = cam.project(poleX - side * 0.03, 1.18, valS - 0.02);
            if (btnP && btnP.rz > 0.3 && btnP.rz < 16) {
              const bSc = Math.max(1.8, btnP.scale * 0.055);
              ctx.fillStyle = idfmPrimary;
              ctx.fillRect(btnP.x - bSc * 0.75, btnP.y - bSc * 1.1, bSc * 1.5, bSc * 2.2);
              ctx.fillStyle = powered ? '#22C55E' : '#475569';
              ctx.beginPath();
              ctx.arc(btnP.x, btnP.y, bSc * 0.48, 0, Math.PI * 2);
              ctx.fill();
            }

            // Boîtier 3D agrandi & bien visible du valideur Navigo (fix xMin/xMax inversé pour side < 0)
            const vBoxX = vCx + side * 0.94;
            const vHalfW = 0.14;
            const vFaceS0 = valS - 0.13;
            const vFaceS1 = valS + 0.13;
            const vBot = 0.86;
            const vTop = 1.40;
            const vx0 = vBoxX - vHalfW;
            const vx1 = vBoxX + vHalfW;
            renderer.drawWorldBox(
              ctx,
              cam,
              vx0,
              vx1,
              vBot,
              vTop,
              vFaceS0,
              vFaceS1,
              idfmPrimary,
              '#0B2545',
              idfmAccent,
              vestStroke ? '#0F172A' : undefined,
              0.9
            );
            // Face texturée Navigo orientée dans l'axe du couloir (visible de près; au-delà le boîtier coloré suffit)
            const pValFace = cam.project(vBoxX, (vBot + vTop) * 0.5, valS);
            if (pValFace && pValFace.rz > 0.25 && pValFace.rz < 12) {
              const fS = cam.camS < valS ? vFaceS0 - 0.008 : vFaceS1 + 0.008;
              renderer.drawTexturedQuadCross(
                ctx,
                cam,
                navigoFaceTex,
                fS,
                Math.min(vx0 + 0.01, vx1 - 0.01),
                Math.max(vx0 + 0.01, vx1 - 0.01),
                vBot + 0.02,
                vTop - 0.02,
                1
              );
              // Bandeau LED vert + pastille NFC également visibles sur la face latérale (face aux portes)
              const sideFaceX = side > 0 ? vx0 - 0.005 : vx1 + 0.005;
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(sideFaceX, vTop - 0.12, vFaceS1 - 0.03),
                  cam.projectRaw(sideFaceX, vTop - 0.05, vFaceS1 - 0.03),
                  cam.projectRaw(sideFaceX, vTop - 0.05, vFaceS0 + 0.03),
                  cam.projectRaw(sideFaceX, vTop - 0.12, vFaceS0 + 0.03),
                ],
                powered ? '#22C55E' : '#475569'
              );
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(sideFaceX, vBot + 0.1, vFaceS1 - 0.035),
                  cam.projectRaw(sideFaceX, vTop - 0.17, vFaceS1 - 0.035),
                  cam.projectRaw(sideFaceX, vTop - 0.17, vFaceS0 + 0.035),
                  cam.projectRaw(sideFaceX, vBot + 0.1, vFaceS0 + 0.035),
                ],
                idfmAccent,
                '#FFFFFF',
                0.7
              );
            }

            // Corbeille de propreté IDFM 3D compacte près des portes paires
            if (dIdx % 2 === 1 && vestStroke) {
              const binS = dS + 1.08;
              const bCx = getCenterX(binS);
              const bx0 = bCx + side * 1.19;
              const bx1 = bCx + side * 1.02;
              renderer.drawWorldBox(
                ctx,
                cam,
                bx0,
                bx1,
                0.36,
                0.82,
                binS - 0.11,
                binS + 0.11,
                '#334155',
                '#1E293B',
                '#475569',
                '#0F172A',
                0.7
              );
              renderer.drawWorldBox(
                ctx,
                cam,
                bx0,
                bx1,
                0.82,
                0.88,
                binS - 0.12,
                binS + 0.12,
                idfmPrimary,
                '#0B2545',
                idfmAccent,
                '#0F172A',
                0.6
              );
            }

            // Bandeau plan de ligne papier complet IDFM au-dessus des vitres latérales
            const mapS0 = dS - 1.62;
            const mapS1 = dS - 0.80;
            if (mapS0 > rearS + 1.4 && mapS1 < frontS - 1.4) {
              const mc0 = getCenterX(mapS0);
              const mcMid = (mc0 + getCenterX(mapS1)) * 0.5;
              const eng = renderer.lastEngine;
              const lineStations = eng?.stations ?? [];
              const curIdx = eng ? Math.max(0, Math.min(lineStations.length - 1, eng.nextStationIndex)) : 0;
              const stripTex =
                lineStations.length > 0
                  ? getFullLineStripMapTexture(renderer, eng?.lineId ?? 'T9', lineStations, curIdx)
                  : null;
              if (stripTex && Math.abs((mapS0 + mapS1) * 0.5 - cam.camS) < 26) {
                renderer.drawTexturedQuadVertical(
                  ctx,
                  cam,
                  stripTex,
                  mcMid + side * 1.242,
                  mapS0,
                  mapS1,
                  2.40,
                  2.56,
                  2
                );
              } else {
                const mc1 = getCenterX(mapS1);
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(mc1 + side * 1.245, 2.40, mapS1),
                    cam.projectRaw(mc1 + side * 1.245, 2.56, mapS1),
                    cam.projectRaw(mc0 + side * 1.245, 2.56, mapS0),
                    cam.projectRaw(mc0 + side * 1.245, 2.40, mapS0),
                  ],
                  '#F8FAFC',
                  '#94A3B8',
                  0.55
                );
                renderer.drawClippedLine(
                  ctx,
                  cam,
                  cam.projectRaw(mc0 + side * 1.24, 2.48, mapS0 + 0.06),
                  cam.projectRaw(mc1 + side * 1.24, 2.48, mapS1 - 0.06),
                  idfmRibbon,
                  2.4
                );
              }
            }

            // Appuis ischiatiques & marquage espace PMR dans les modules centraux
            if (isPmrDoor && side < 0) {
              const leanS0 = dS - 1.85;
              const leanS1 = dS - 0.92;
              const lc0 = getCenterX(leanS0);
              const lc1 = getCenterX(leanS1);
              // Barre inox horizontale
              renderer.drawClippedLine(
                ctx,
                cam,
                cam.projectRaw(lc0 + side * 1.06, 0.94, leanS0),
                cam.projectRaw(lc1 + side * 1.06, 0.94, leanS1),
                '#CBD5E1',
                2.4
              );
              // Coussin rembourré bleu IDFM
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(lc1 + side * 1.14, 0.86, leanS1),
                  cam.projectRaw(lc1 + side * 1.14, 1.04, leanS1),
                  cam.projectRaw(lc0 + side * 1.14, 1.04, leanS0),
                  cam.projectRaw(lc0 + side * 1.14, 0.86, leanS0),
                ],
                idfmPrimary,
                idfmAccent,
                0.7
              );
              // Marquage au sol bleu PMR
              const pmrS = (leanS0 + leanS1) * 0.5;
              const pmrCx = getCenterX(pmrS);
              const pPmr = cam.project(pmrCx - 0.62, 0.37, pmrS);
              if (pPmr && pPmr.rz > 0.3 && pPmr.rz < 26) {
                renderer.drawClippedQuad(
                  ctx,
                  cam,
                  [
                    cam.projectRaw(pmrCx - 0.92, 0.37, pmrS + 0.34),
                    cam.projectRaw(pmrCx - 0.32, 0.37, pmrS + 0.34),
                    cam.projectRaw(pmrCx - 0.32, 0.37, pmrS - 0.34),
                    cam.projectRaw(pmrCx - 0.92, 0.37, pmrS - 0.34),
                  ],
                  '#0284C7',
                  '#FFFFFF',
                  0.85
                );
                // Pictogramme fauteuil roulant sur le marquage
                const pTex = cam.project(pmrCx - 0.62, 0.372, pmrS);
                if (pTex && pTex.scale > 6) {
                  const sz = Math.min(34, pTex.scale * 0.42);
                  ctx.drawImage(pmrFloorTex, pTex.x - sz * 0.5, pTex.y - sz * 0.5, sz, sz);
                }
              }
            }
          }
        },
      });
    }

    const visPaxInside =
      passengerCount <= 0
        ? 0
        : Math.min(76, Math.max(2, Math.round(passengerCount * 0.34)));
    if (visPaxInside > 0) {
      // 1. Placer les voyageurs assis STRICTEMENT sur des vrais sièges distincts (jamais dans le vide)
      const seatCount = renderedSeats.length;
      const seatedQuota = Math.min(visPaxInside, seatCount);
      for (let p = 0; p < seatedQuota; p++) {
        const seatIdx = Math.min(seatCount - 1, Math.floor((p * seatCount) / Math.max(1, seatedQuota)));
        const picked = renderedSeats[seatIdx];
        if (!picked) continue;
        const worldX = getCenterX(picked.seatS) + picked.side * 0.93;
        const pPaxDepth = cam.projectRaw(worldX, 1.1, picked.seatS);
        if (pPaxDepth.rz < 0.75 || pPaxDepth.rz > 34) continue;

        saloonDecorItems.push({
          dist: pPaxDepth.rz,
          draw: () => {
            drawSeatedPassenger3D(
              renderer,
              ctx,
              cam,
              getCenterX(picked.seatS),
              picked.seatS,
              picked.side,
              picked.facingSign,
              p * 11 + seatIdx,
              powered ? 1.0 : 0.72
            );
          },
        });
      }

      // 2. Placer les voyageurs debout dans le couloir / vestibules (hors cabines isolées)
      const standTotal = Math.max(0, visPaxInside - seatedQuota);
      for (let standIdx = 0; standIdx < standTotal; standIdx++) {
        const p = seatedQuota + standIdx;
        const hash = Math.sin(standIdx * 12.9898 + 78.233) * 43758.5453;
        const jitter = hash - Math.floor(hash);
        const baseFrac = (standIdx + 0.35 + jitter * 0.3) / Math.max(1, standTotal);
        let pS = rearS + CAB_DEPTH_M + 0.55 + Math.min(0.99, Math.max(0.01, baseFrac)) * Math.max(1, tramLen - 2 * (CAB_DEPTH_M + 0.55));
        pS = Math.max(rearS + CAB_DEPTH_M + 0.55, Math.min(frontS - CAB_DEPTH_M - 0.55, pS));
        const localM = pS - rearS;
        const nearDoor = doorCentersFromCabB.some((dc) => Math.abs(dc - localM) < 1.2);
        const laneHash = Math.sin(standIdx * 41.13 + 9.7) * 19341.2;
        const laneFrac = laneHash - Math.floor(laneHash);
        const laneSpread = nearDoor ? 0.62 : 0.42;
        const latX = (laneFrac * 2 - 1) * laneSpread;

        const worldX = getCenterX(pS) + latX;
        const pPaxDepth = cam.projectRaw(worldX, 1.1, pS);
        if (pPaxDepth.rz < 0.95 || pPaxDepth.rz > 34) continue;

        const holdsPoleSide: -1 | 0 | 1 = standIdx % 3 === 0 ? (latX < 0 ? 1 : -1) : 0;
        const engLive = renderer.lastEngine;
        const paxAccel = engLive?.tram.accelMs2 ?? 0;
        const paxSpeedMs = engLive?.tram.speedMs ?? 0;
        const paxCurv = engLive ? Math.abs(getSmoothCurvatureAt(engLive.segments, pS)) : 0;
        saloonDecorItems.push({
          dist: pPaxDepth.rz,
          draw: () => {
            drawStandingPassenger3D(renderer, ctx, cam, worldX, pS, 0.36, p * 7 + 5, timeMs, {
              holdsPoleSide,
              dayFactor: powered ? 1.0 : 0.72,
              accelMs2: paxAccel,
              curvatureAbs: paxCurv,
              speedMs: paxSpeedMs,
            });
          },
        });
      }
    }

    const hh = Math.floor(hourDecimal) % 24;
    const mm = Math.floor((hourDecimal - Math.floor(hourDecimal)) * 60);
    const clockStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

    const upcomingStops =
      pisInfo?.upcomingStops && pisInfo.upcomingStops.length > 0
        ? pisInfo.upcomingStops.slice(0, 4)
        : [nextStationName];
    const isStoppingOrAtStop = pisInfo?.isStoppingOrAtStop ?? false;
    const stopDisplayName = pisInfo?.stopDisplayName || nextStationName;

    // Évaluer la visibilité des écrans PIS en coordonnées 3D avant d'avancer les transitions
    let anyScreenVisible = false;
    const screenPositions: { sScr: number; cx: number; rz: number }[] = [];
    const screenLocalOffsets = moduleCount === 4 ? [8.2, 18.6, 28.8] : [11.5, 22.5, 33.5];
    for (const scrLocal of screenLocalOffsets) {
      const sScr = rearS + scrLocal;
      const cx = getCenterX(sScr);
      const pScrRaw = cam.projectRaw(cx, 2.38, sScr);
      screenPositions.push({ sScr, cx, rz: pScrRaw.rz });
      if (powered) {
        const pScr = cam.project(cx, 2.38, sScr);
        if (
          pScr &&
          pScr.rz > 0.3 &&
          pScr.scale * 1.18 >= 36 &&
          pScr.x + pScr.scale * 0.65 > 0 &&
          pScr.x - pScr.scale * 0.65 < ctx.canvas.width &&
          pScr.y + pScr.scale * 0.25 > 0 &&
          pScr.y - pScr.scale * 0.25 < ctx.canvas.height
        ) {
          anyScreenVisible = true;
        }
      }
    }

    if (anyScreenVisible) {
      const dtPis =
        renderer.saloonPisLastFrameMs > 0
          ? Math.min(0.1, Math.max(0, (timeMs - renderer.saloonPisLastFrameMs) / 1000))
          : 0.016;
      renderer.saloonPisLastFrameMs = timeMs;
      renderer.saloonPisClockSec = (renderer.saloonPisClockSec + dtPis) % 10.65;
      const targetStopBlend = isStoppingOrAtStop ? 1 : 0;
      if (renderer.saloonPisStopBlend < targetStopBlend) {
        renderer.saloonPisStopBlend = Math.min(1, renderer.saloonPisStopBlend + dtPis / 0.55);
      } else if (renderer.saloonPisStopBlend > targetStopBlend) {
        renderer.saloonPisStopBlend = Math.max(0, renderer.saloonPisStopBlend - dtPis / 0.55);
      }
    } else {
      renderer.saloonPisLastFrameMs = 0;
    }

    const easeInOutCubic = (t: number) =>
      t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const cycleDur = 3.55;
    const dwellDur = 3.0;
    const slideIdx = Math.floor(renderer.saloonPisClockSec / cycleDur) % 3;
    const slideLocal = renderer.saloonPisClockSec % cycleDur;
    const transT =
      slideLocal > dwellDur
        ? easeInOutCubic(Math.min(1, (slideLocal - dwellDur) / (cycleDur - dwellDur)))
        : 0;
    const stopEase = easeInOutCubic(renderer.saloonPisStopBlend);

    const isAtStop = renderer.saloonPisStopBlend > 0.4;
    const isT14Line = renderer.lastEngine?.lineId === 'T14';
    const travelDirForPis: 1 | -1 =
      pisInfo?.travelDir ?? (renderer.lastEngine?.tram.activeCab === 'B' ? -1 : 1);
    const firstVisScr = screenPositions.find((p) => p.rz > 0.1);
    const viewingAlongCab = firstVisScr
      ? travelDirForPis === 1
        ? cam.camS < firstVisScr.sScr
        : cam.camS > firstVisScr.sScr
      : true;
    const orientedDoorSide: 'LEFT' | 'RIGHT' | null =
      pisInfo?.doorSide === 'LEFT'
        ? viewingAlongCab
          ? 'LEFT'
          : 'RIGHT'
        : pisInfo?.doorSide === 'RIGHT'
          ? viewingAlongCab
            ? 'RIGHT'
            : 'LEFT'
          : null;
    const orientedPisInfo = pisInfo ? { ...pisInfo, doorSide: orientedDoorSide } : undefined;

    let pisTex: HTMLCanvasElement | null = null;
    if (powered && anyScreenVisible) {
      const t14MissionCode = isT14Line ? (renderer.lastEngine?.t14MissionCode ?? 'T14-A') : '';
      const t14Express = Boolean(isT14Line && renderer.lastEngine?.t14ExpressMode);
      const pisKey = `${isT14Line ? '14' : '9'}|${t14MissionCode}|${t14Express ? 1 : 0}|${destName}|${nextStationName}|${stopDisplayName}|${isAtStop ? 1 : 0}|${orientedDoorSide ?? ''}|${clockStr}|${pisInfo?.departureCountdownLabel ?? ''}|${pisInfo?.serviceModeLabel ?? ''}`;
      const shouldRedrawPis =
        !renderer.saloonPisCachedTex ||
        renderer.saloonPisCacheKey !== pisKey ||
        timeMs - renderer.saloonPisLastDrawMs >= 85;
      if (shouldRedrawPis) {
        renderer.saloonPisCacheKey = pisKey;
        renderer.saloonPisLastDrawMs = timeMs;
        renderer.saloonPisCachedTex = isT14Line
          ? drawT14SaloonPisTexture(
              destName,
              nextStationName,
              clockStr,
              renderer.lastEngine?.tram.speedKmh ?? 0,
              stopDisplayName,
              isAtStop,
              {
                doorSide: orientedDoorSide,
                serviceModeLabel: pisInfo?.serviceModeLabel,
                timeMs,
                distToNextM: pisInfo?.distToNextM,
                progressFrac: pisInfo?.progressFrac,
                departureCountdownLabel: pisInfo?.departureCountdownLabel,
                missionCode: t14MissionCode,
                isExpress: t14Express,
              }
            )
          : renderer.renderSaloonPisTexture(
              destName,
              nextStationName,
              upcomingStops,
              clockStr,
              stopDisplayName,
              slideIdx,
              transT,
              stopEase,
              orientedPisInfo
            );
      }
      pisTex = renderer.saloonPisCachedTex;
    }

    for (const { sScr, cx, rz } of screenPositions) {
      if (rz <= 0.1) continue;
      const housingHalfD = 0.055; // 11 cm thick double-sided extruded chassis
      const screenFaceS = cam.camS < sScr ? sScr - housingHalfD - 0.005 : sScr + housingHalfD + 0.005;
      const bezelFaceS = cam.camS < sScr ? sScr - housingHalfD - 0.002 : sScr + housingHalfD + 0.002;
      saloonDecorItems.push({
        dist: rz,
        draw: () => {
          // Twin rigid aluminum suspension struts anchoring the chassis to the ceiling
          for (const sx of [-0.36, 0.36]) {
            renderer.drawWorldBox(
              ctx,
              cam,
              cx + sx - 0.025,
              cx + sx + 0.025,
              2.56,
              2.72,
              sScr - 0.032,
              sScr + 0.032,
              '#475569',
              '#1E293B',
              '#64748B',
              '#94A3B8',
              0.5
            );
          }
          // Solid 3D extruded casing (gives unmistakable depth from every angle)
          renderer.drawWorldBox(
            ctx,
            cam,
            cx - 0.625,
            cx + 0.625,
            2.185,
            2.575,
            sScr - housingHalfD,
            sScr + housingHalfD,
            '#1E293B',
            '#0F172A',
            '#334155',
            '#475569',
            0.9
          );
          // Metallic accent bevel frame on the visible face
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(cx - 0.605, 2.555, bezelFaceS),
              cam.projectRaw(cx + 0.605, 2.555, bezelFaceS),
              cam.projectRaw(cx + 0.605, 2.205, bezelFaceS),
              cam.projectRaw(cx - 0.605, 2.205, bezelFaceS),
            ],
            '#0B1220',
            '#64748B',
            1.1
          );
          if (pisTex) {
            renderer.drawTexturedQuadCross(ctx, cam, pisTex, screenFaceS, cx - 0.57, cx + 0.57, 2.22, 2.54, 2);
          } else {
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(cx - 0.57, 2.54, screenFaceS),
                cam.projectRaw(cx + 0.57, 2.54, screenFaceS),
                cam.projectRaw(cx + 0.57, 2.22, screenFaceS),
                cam.projectRaw(cx - 0.57, 2.22, screenFaceS),
              ],
              powered ? '#082F49' : '#090D12'
            );
          }
        },
      });
    }

    saloonDecorItems.sort((a, b) => b.dist - a.dist);
    for (const item of saloonDecorItems) {
      item.draw();
    }

    // --- Isolated driver cabs (desk, windshield frame, swivel seat) + tinted-glass bulkhead & animated sliding door ---
    const engTram = renderer.lastEngine?.tram;
    const isPlayerInterior =
      Boolean(renderer.lastEngine?.walk.insideTram) &&
      (!renderer.lastEngine?.walk.ridingTramId || renderer.lastEngine?.walk.ridingTramId === 'PLAYER');
    const cabConfigs: Array<{ cab: 'A' | 'B'; sBulk: number; sNose: number; dirSign: 1 | -1; opening: number; label: string }> = [
      {
        cab: 'B',
        sBulk: rearS + CAB_DEPTH_M,
        sNose: rearS,
        dirSign: -1,
        opening: isPlayerInterior ? (engTram?.cabBDoorOpening ?? 0) : 0,
        label: 'CABINE B',
      },
      {
        cab: 'A',
        sBulk: frontS - CAB_DEPTH_M,
        sNose: frontS,
        dirSign: 1,
        opening: isPlayerInterior ? (engTram?.cabADoorOpening ?? 0) : 0,
        label: 'CABINE A',
      },
    ];

    const isT14Accent = renderer.lastEngine?.lineId === 'T14';
    const dduScreenCol = powered ? (isT14Accent ? '#14B8A6' : '#0EA5E9') : '#0F172A';

    // Draw each cab's sealed shell + desk/windshield/seat furniture matching exact collision hitboxes
    for (const cCfg of cabConfigs) {
      const sDesk = cCfg.sNose - cCfg.dirSign * CAB_DESK_OFFSET_FROM_NOSE_M;
      const cxDesk = getCenterX(sDesk);
      const sSeat = cCfg.sBulk + cCfg.dirSign * CAB_SEAT_OFFSET_FROM_BULKHEAD_M;
      const cxSeat = getCenterX(sSeat);
      const sGlass = cCfg.sNose - cCfg.dirSign * 0.08;
      const cxGlass = getCenterX(sGlass);
      const cxBulk = getCenterX(cCfg.sBulk);
      const nearCabDist = Math.abs(cam.camS - cCfg.sNose);
      if (nearCabDist > 52) continue;

      // Dark non-slip rubber driver cab floor mat (sealed edge-to-edge)
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cxBulk - CAB_INTERIOR_HALF_W, 0.368, cCfg.sBulk),
          cam.projectRaw(cxBulk + CAB_INTERIOR_HALF_W, 0.368, cCfg.sBulk),
          cam.projectRaw(cxGlass + CAB_INTERIOR_HALF_W, 0.368, sGlass),
          cam.projectRaw(cxGlass - CAB_INTERIOR_HALF_W, 0.368, sGlass),
        ],
        '#111827',
        '#1F2937',
        0.8
      );

      // Sealed cab ceiling cap (eliminates roof openings inside cab)
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cxBulk - CAB_INTERIOR_HALF_W, CAB_WALL_HEIGHT_TOP_M, cCfg.sBulk),
          cam.projectRaw(cxBulk + CAB_INTERIOR_HALF_W, CAB_WALL_HEIGHT_TOP_M, cCfg.sBulk),
          cam.projectRaw(cxGlass + CAB_INTERIOR_HALF_W, CAB_WALL_HEIGHT_TOP_M, sGlass),
          cam.projectRaw(cxGlass - CAB_INTERIOR_HALF_W, CAB_WALL_HEIGHT_TOP_M, sGlass),
        ],
        '#1E293B',
        '#334155',
        0.8
      );

      // Sealed left & right interior cab side walls + side windows (zero side gaps)
      for (const side of [-1, 1] as const) {
        const xBulkW = cxBulk + side * CAB_INTERIOR_HALF_W;
        const xGlassW = cxGlass + side * CAB_INTERIOR_HALF_W;
        // Lower solid composite side panel
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xBulkW, 0.36, cCfg.sBulk),
            cam.projectRaw(xGlassW, 0.36, sGlass),
            cam.projectRaw(xGlassW, 1.12, sGlass),
            cam.projectRaw(xBulkW, 1.12, cCfg.sBulk),
          ],
          '#1F2937',
          '#334155',
          1.0
        );
        // Upper side frieze header
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xBulkW, 2.34, cCfg.sBulk),
            cam.projectRaw(xGlassW, 2.34, sGlass),
            cam.projectRaw(xGlassW, CAB_WALL_HEIGHT_TOP_M, sGlass),
            cam.projectRaw(xBulkW, CAB_WALL_HEIGHT_TOP_M, cCfg.sBulk),
          ],
          '#1E293B',
          '#334155',
          0.9
        );
        // Tinted cab side window glass
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xBulkW, 1.12, cCfg.sBulk),
            cam.projectRaw(xGlassW, 1.12, sGlass),
            cam.projectRaw(xGlassW, 2.34, sGlass),
            cam.projectRaw(xBulkW, 2.34, cCfg.sBulk),
          ],
          'rgba(100, 150, 195, 0.22)',
          '#334155',
          1.1
        );
        // Thick A-pillar corner post sealing front corner seamlessly
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xGlassW - side * 0.14, 0.36, sGlass),
            cam.projectRaw(xGlassW, 0.36, sGlass),
            cam.projectRaw(xGlassW, CAB_WALL_HEIGHT_TOP_M, sGlass),
            cam.projectRaw(xGlassW - side * 0.14, CAB_WALL_HEIGHT_TOP_M, sGlass),
          ],
          '#0F172A',
          '#334155',
          0.8
        );
      }

      // Sealed lower front inner nose wall (closes gap completely below windshield)
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cxGlass - CAB_INTERIOR_HALF_W, 0.36, sGlass),
          cam.projectRaw(cxGlass + CAB_INTERIOR_HALF_W, 0.36, sGlass),
          cam.projectRaw(cxGlass + CAB_INTERIOR_HALF_W, 1.14, sGlass),
          cam.projectRaw(cxGlass - CAB_INTERIOR_HALF_W, 1.14, sGlass),
        ],
        '#0F172A',
        '#334155',
        1.0
      );

      // Sloped panoramic windshield mullions & tinted sun visor band
      for (const side of [-1, 1] as const) {
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(cxDesk + side * 1.12, 1.04, sDesk),
          cam.projectRaw(cxGlass + side * 1.10, 2.54, sGlass),
          '#1E293B',
          4.2
        );
      }
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cxGlass - CAB_INTERIOR_HALF_W, 2.26, sGlass),
          cam.projectRaw(cxGlass + CAB_INTERIOR_HALF_W, 2.26, sGlass),
          cam.projectRaw(cxGlass + CAB_INTERIOR_HALF_W, CAB_WALL_HEIGHT_TOP_M, sGlass),
          cam.projectRaw(cxGlass - CAB_INTERIOR_HALF_W, CAB_WALL_HEIGHT_TOP_M, sGlass),
        ],
        'rgba(15, 23, 42, 0.90)'
      );
      // Light windshield glass tint (meets lower wall & upper visor cleanly)
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cxGlass - (CAB_INTERIOR_HALF_W - 0.12), 1.14, sGlass),
          cam.projectRaw(cxGlass + (CAB_INTERIOR_HALF_W - 0.12), 1.14, sGlass),
          cam.projectRaw(cxGlass + (CAB_INTERIOR_HALF_W - 0.12), 2.26, sGlass),
          cam.projectRaw(cxGlass - (CAB_INTERIOR_HALF_W - 0.12), 2.26, sGlass),
        ],
        'rgba(148, 200, 235, 0.14)',
        '#334155',
        1.1
      );

      // Driver desk / pupitre shroud (exact match to CAB_DESK_* hitbox)
      renderer.drawWorldBox(
        ctx,
        cam,
        cxDesk - CAB_DESK_HALF_WIDTH_M,
        cxDesk + CAB_DESK_HALF_WIDTH_M,
        0.38,
        1.04,
        sDesk - CAB_DESK_HALF_DEPTH_M,
        sDesk + CAB_DESK_HALF_DEPTH_M,
        '#1E293B',
        '#0F172A',
        '#334155',
        '#475569',
        0.9
      );
      // Upper console binnacle & glowing DDU mini screen
      const scrS = sDesk + cCfg.dirSign * 0.04;
      renderer.drawWorldBox(
        ctx,
        cam,
        cxDesk - 0.42,
        cxDesk + 0.42,
        1.04,
        1.22,
        scrS - 0.15,
        scrS + 0.15,
        '#0F172A',
        '#020617',
        '#1E293B',
        '#334155',
        0.7
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(cxDesk - 0.28, 1.07, scrS - cCfg.dirSign * 0.16),
          cam.projectRaw(cxDesk + 0.28, 1.07, scrS - cCfg.dirSign * 0.16),
          cam.projectRaw(cxDesk + 0.28, 1.19, scrS - cCfg.dirSign * 0.16),
          cam.projectRaw(cxDesk - 0.28, 1.19, scrS - cCfg.dirSign * 0.16),
        ],
        dduScreenCol
      );
      // Manipulator (left) & Emergency mushroom stop (right)
      renderer.drawWorldBox(
        ctx,
        cam,
        cxDesk - 0.72,
        cxDesk - 0.58,
        1.04,
        1.22,
        sDesk - 0.08,
        sDesk + 0.08,
        '#0F172A',
        '#1E293B',
        '#475569',
        '#64748B',
        0.6
      );
      renderer.drawWorldBox(
        ctx,
        cam,
        cxDesk + 0.54,
        cxDesk + 0.66,
        1.04,
        1.14,
        sDesk - 0.06,
        sDesk + 0.06,
        '#DC2626',
        '#991B1B',
        '#EF4444',
        '#FCA5A5',
        0.6
      );

      // Driver swivel seat pedestal + ergonomic seat (exact match to CAB_SEAT_* hitbox)
      renderer.drawWorldBox(
        ctx,
        cam,
        cxSeat - 0.11,
        cxSeat + 0.11,
        0.36,
        0.72,
        sSeat - 0.11,
        sSeat + 0.11,
        '#334155',
        '#1E293B',
        '#475569',
        '#64748B',
        0.6
      );
      renderer.drawWorldBox(
        ctx,
        cam,
        cxSeat - CAB_SEAT_HALF_WIDTH_M,
        cxSeat + CAB_SEAT_HALF_WIDTH_M,
        0.72,
        0.82,
        sSeat - CAB_SEAT_HALF_DEPTH_M,
        sSeat + CAB_SEAT_HALF_DEPTH_M,
        '#0F294A',
        '#091A30',
        '#1E40AF',
        '#3B82F6',
        0.7
      );
      const seatBackS = sSeat - cCfg.dirSign * (CAB_SEAT_HALF_DEPTH_M - 0.03);
      renderer.drawWorldBox(
        ctx,
        cam,
        cxSeat - (CAB_SEAT_HALF_WIDTH_M - 0.02),
        cxSeat + (CAB_SEAT_HALF_WIDTH_M - 0.02),
        0.82,
        1.42,
        seatBackS - 0.055,
        seatBackS + 0.055,
        '#1E3A8A',
        '#0F294A',
        '#1E40AF',
        '#60A5FA',
        0.7
      );

      // Overhead cab LED strip
      if (powered) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(getCenterX(cCfg.sBulk) - 0.22, 2.66, cCfg.sBulk + cCfg.dirSign * 0.3),
            cam.projectRaw(getCenterX(cCfg.sBulk) + 0.22, 2.66, cCfg.sBulk + cCfg.dirSign * 0.3),
            cam.projectRaw(cxDesk + 0.22, 2.66, sDesk),
            cam.projectRaw(cxDesk - 0.22, 2.66, sDesk),
          ],
          'rgba(224, 242, 254, 0.72)'
        );
      }

      // Now draw the isolating bulkhead wall with tinted upper safety glass & animated sliding door!
      const bS = cCfg.sBulk;
      const bCx = getCenterX(bS);
      const hw = CAB_INTERIOR_HALF_W;
      const dhw = CAB_DOOR_HALF_W;
      const yFloor = 0.36;
      const yMid = CAB_WALL_HEIGHT_SOLID_M;
      const yTop = CAB_WALL_HEIGHT_TOP_M;
      const easedSlide = easeCabDoorSlide(cCfg.opening);
      const doorShiftX = easedSlide * CAB_DOOR_SLIDE_MAX_M;
      const isOpenEnough = cCfg.opening >= 0.65;

      // Left & Right solid lower composite panels
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(bCx - hw, yFloor, bS),
          cam.projectRaw(bCx - dhw, yFloor, bS),
          cam.projectRaw(bCx - dhw, yMid, bS),
          cam.projectRaw(bCx - hw, yMid, bS),
        ],
        '#1E293B',
        '#475569',
        1.2
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(bCx + dhw, yFloor, bS),
          cam.projectRaw(bCx + hw, yFloor, bS),
          cam.projectRaw(bCx + hw, yMid, bS),
          cam.projectRaw(bCx + dhw, yMid, bS),
        ],
        '#1E293B',
        '#475569',
        1.2
      );
      // Brushed metallic dado rail strip
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(bCx - hw, yMid, bS),
        cam.projectRaw(bCx - dhw, yMid, bS),
        '#94A3B8',
        2.4
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(bCx + dhw, yMid, bS),
        cam.projectRaw(bCx + hw, yMid, bS),
        '#94A3B8',
        2.4
      );

      // Left & Right tinted upper safety glass panels (semi-transparent so saloon & cab see each other!)
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(bCx - hw, yMid, bS),
          cam.projectRaw(bCx - dhw, yMid, bS),
          cam.projectRaw(bCx - dhw, yTop, bS),
          cam.projectRaw(bCx - hw, yTop, bS),
        ],
        'rgba(12, 27, 42, 0.56)',
        '#475569',
        1.4
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(bCx + dhw, yMid, bS),
          cam.projectRaw(bCx + hw, yMid, bS),
          cam.projectRaw(bCx + hw, yTop, bS),
          cam.projectRaw(bCx + dhw, yTop, bS),
        ],
        'rgba(12, 27, 42, 0.56)',
        '#475569',
        1.4
      );
      // Soft diagonal glass reflections on wings
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(bCx - hw + 0.14, yMid + 0.12, bS),
        cam.projectRaw(bCx - dhw - 0.14, yTop - 0.12, bS),
        'rgba(186, 230, 253, 0.20)',
        2.2
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(bCx + dhw + 0.14, yMid + 0.12, bS),
        cam.projectRaw(bCx + hw - 0.14, yTop - 0.12, bS),
        'rgba(186, 230, 253, 0.20)',
        2.2
      );

      // Upper bulkhead transom beam + brushed aluminum sliding rail track
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(bCx - hw, yTop, bS),
          cam.projectRaw(bCx + hw, yTop, bS),
          cam.projectRaw(bCx + hw, 2.74, bS),
          cam.projectRaw(bCx - hw, 2.74, bS),
        ],
        '#0F172A',
        '#334155',
        1.2
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(bCx - dhw - 0.08, yTop - 0.01, bS),
        cam.projectRaw(bCx + hw - 0.04, yTop - 0.01, bS),
        '#CBD5E1',
        3.2
      );
      // Stainless threshold floor strip
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(bCx - dhw, yFloor + 0.01, bS),
        cam.projectRaw(bCx + dhw, yFloor + 0.01, bS),
        '#94A3B8',
        2.4
      );
      // Vertical doorway jamb posts
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(bCx - dhw, yFloor, bS),
        cam.projectRaw(bCx - dhw, yTop, bS),
        '#64748B',
        2.4
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(bCx + dhw, yFloor, bS),
        cam.projectRaw(bCx + dhw, yTop, bS),
        '#64748B',
        2.4
      );

      // Lock indicator LED mounted on left jamb (green = open, red = locked)
      const pLed = cam.project(bCx - dhw - 0.08, 1.38, bS);
      if (pLed && pLed.rz > 0.25 && pLed.rz < 18) {
        ctx.fillStyle = isOpenEnough ? '#10B981' : '#EF4444';
        ctx.beginPath();
        ctx.arc(pLed.x, pLed.y, Math.max(2.2, pLed.scale * 0.025), 0, Math.PI * 2);
        ctx.fill();
      }

      // Single sliding tinted-glass cab door (offset slightly toward saloon plane so it overlaps the right wing cleanly)
      const doorPlaneS = bS - cCfg.dirSign * 0.035;
      const dCx = getCenterX(doorPlaneS);
      const dLeft = dCx - dhw + doorShiftX;
      const dRight = dCx + dhw + doorShiftX;
      const dClampedRight = Math.min(dCx + hw - 0.03, dRight);

      // Solid lower composite kick panel on sliding door
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(dLeft, yFloor + 0.02, doorPlaneS),
          cam.projectRaw(dClampedRight, yFloor + 0.02, doorPlaneS),
          cam.projectRaw(dClampedRight, yMid - 0.02, doorPlaneS),
          cam.projectRaw(dLeft, yMid - 0.02, doorPlaneS),
        ],
        '#243244',
        '#64748B',
        1.4
      );
      // Tinted upper safety glass on sliding door
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(dLeft, yMid - 0.02, doorPlaneS),
          cam.projectRaw(dClampedRight, yMid - 0.02, doorPlaneS),
          cam.projectRaw(dClampedRight, yTop - 0.04, doorPlaneS),
          cam.projectRaw(dLeft, yTop - 0.04, doorPlaneS),
        ],
        'rgba(8, 22, 36, 0.62)',
        '#94A3B8',
        1.8
      );
      // Door diagonal glass highlight
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(dLeft + 0.08, yMid + 0.14, doorPlaneS),
        cam.projectRaw(dClampedRight - 0.08, yTop - 0.18, doorPlaneS),
        'rgba(224, 242, 254, 0.28)',
        2.0
      );
      // Vertical brushed stainless grab handle
      const handleX = Math.min(dClampedRight - 0.05, dLeft + 0.09);
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(handleX, 1.02, doorPlaneS),
        cam.projectRaw(handleX, 1.56, doorPlaneS),
        '#E2E8F0',
        3.2
      );

      // Frosted identification badge riding on the upper glass of the sliding door
      const badgeMidX = (dLeft + dClampedRight) * 0.5;
      const pDoorBadge = cam.project(badgeMidX, 1.98, doorPlaneS);
      if (pDoorBadge && pDoorBadge.rz > 0.3 && pDoorBadge.rz < 42 && dClampedRight - dLeft > 0.36) {
        const badgeAccent = isT14Accent ? '#00A88F' : '#006EB6';
        const tex = renderer.getWorldSignTexture(`CABPLAQUE2:${cCfg.label}:${badgeAccent}`, 192, 52, (c, cw, ch) => {
          c.fillStyle = 'rgba(15, 23, 42, 0.86)';
          c.beginPath();
          c.roundRect(0, 0, cw, ch, 8);
          c.fill();
          c.strokeStyle = badgeAccent;
          c.lineWidth = 3;
          c.stroke();
          c.fillStyle = '#F8FAFC';
          c.font = '800 24px "Outfit", sans-serif';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(cCfg.label, cw * 0.5, ch * 0.52);
        });
        const bx0 = Math.max(dLeft + 0.04, badgeMidX - 0.26);
        const bx1 = Math.min(dClampedRight - 0.04, badgeMidX + 0.26);
        if (bx1 - bx0 > 0.16) {
          renderer.drawTexturedQuadCross(ctx, cam, tex, doorPlaneS, bx0, bx1, 1.90, 2.06, 1);
        }
      }
    }
  }

export function drawDetailedSideProfileVehicleImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cx: number, groundY: number, wPx: number, hPx: number, dirSign: 1 | -1, opts: {
      kind: 'SEDAN' | 'SUV' | 'VAN' | 'BUS' | 'POLICE' | 'SAMU' | 'WORK_VAN';
      color: string;
      braking?: boolean;
      daylight?: number;
      rainIntensity?: number;
      hazardFlash?: boolean;
      emergencyFlash?: boolean;
      beaconFlash?: boolean;
      girouette?: string;
    }) {
    const daylight = opts.daylight ?? 1;
    const rainIntensity = opts.rainIntensity ?? 0;
    const dayFactor = 0.28 + daylight * 0.72;
    const xL = cx - wPx * 0.5;
    const xR = cx + wPx * 0.5;
    const topY = groundY - hPx;

    ctx.save();
    // Ombre de contact sous véhicule
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.ellipse(cx, groundY - 1, wPx * 0.54, Math.max(2, hPx * 0.11), 0, 0, Math.PI * 2);
    ctx.fill();

    // Profil de caisse selon la catégorie
    const bodyBase =
      opts.kind === 'BUS'
        ? '#F8FAFC'
        : opts.kind === 'POLICE' || opts.kind === 'SAMU' || opts.kind === 'WORK_VAN'
          ? '#F8FAFC'
          : opts.color;
    const chassisBottomY = groundY - hPx * 0.14;
    const bodyBotCol = renderer.shadeHex(bodyBase, Math.max(0.32, dayFactor * 0.72));
    if (wPx > 28) {
      const bodyTopCol = renderer.shadeHex(bodyBase, Math.min(1.08, dayFactor + 0.14));
      const y0 = Math.round(topY / 8) * 8;
      const y1 = Math.round(groundY / 8) * 8;
      let ctxGradMap = renderer.roadBodyGradCache.get(ctx);
      if (!ctxGradMap) {
        ctxGradMap = new Map<string, CanvasGradient>();
        renderer.roadBodyGradCache.set(ctx, ctxGradMap);
      }
      const gradKey = `${y0}|${y1}|${bodyTopCol}|${bodyBotCol}`;
      let bodyGrad = ctxGradMap.get(gradKey);
      if (!bodyGrad) {
        bodyGrad = ctx.createLinearGradient(0, y0, 0, y1);
        bodyGrad.addColorStop(0, bodyTopCol);
        bodyGrad.addColorStop(1, bodyBotCol);
        if (ctxGradMap.size >= 128) {
          ctxGradMap.clear();
        }
        ctxGradMap.set(gradKey, bodyGrad);
      }
      ctx.fillStyle = bodyGrad;
    } else {
      ctx.fillStyle = renderer.shadeHex(bodyBase, Math.min(1.04, dayFactor * 0.94));
    }
    ctx.beginPath();
    if (opts.kind === 'BUS') {
      ctx.roundRect(xL, topY + hPx * 0.04, wPx, chassisBottomY - (topY + hPx * 0.04), [
        Math.max(3, wPx * 0.04),
        Math.max(3, wPx * 0.04),
        2,
        2,
      ]);
      ctx.fill();
      // Bandeau turquoise RATP + bleu IDFM
      ctx.fillStyle = '#00AA91';
      ctx.fillRect(xL, groundY - hPx * 0.38, wPx, hPx * 0.18);
      ctx.fillStyle = '#0066CC';
      ctx.fillRect(xL, topY + hPx * 0.05, wPx, hPx * 0.08);
      // Blocs climatisation toiture
      ctx.fillStyle = renderer.shadeHex('#CBD5E1', dayFactor);
      ctx.fillRect(xL + wPx * 0.18, topY - hPx * 0.03, wPx * 0.24, hPx * 0.07);
      ctx.fillRect(xL + wPx * 0.56, topY - hPx * 0.03, wPx * 0.22, hPx * 0.07);
    } else if (opts.kind === 'VAN' || opts.kind === 'SAMU' || opts.kind === 'WORK_VAN') {
      const noseSlope = wPx * 0.13;
      if (dirSign > 0) {
        ctx.moveTo(xL, chassisBottomY);
        ctx.lineTo(xL, topY + hPx * 0.08);
        ctx.lineTo(xR - noseSlope * 1.4, topY + hPx * 0.08);
        ctx.lineTo(xR - noseSlope * 0.35, topY + hPx * 0.45);
        ctx.lineTo(xR, topY + hPx * 0.54);
        ctx.lineTo(xR, chassisBottomY);
      } else {
        ctx.moveTo(xL, chassisBottomY);
        ctx.lineTo(xL, topY + hPx * 0.54);
        ctx.lineTo(xL + noseSlope * 0.35, topY + hPx * 0.45);
        ctx.lineTo(xL + noseSlope * 1.4, topY + hPx * 0.08);
        ctx.lineTo(xR, topY + hPx * 0.08);
        ctx.lineTo(xR, chassisBottomY);
      }
      ctx.closePath();
      ctx.fill();
    } else {
      // SEDAN, SUV, POLICE : capot avant profilé + habitacle vitré + hayon/coffre
      const isSuv = opts.kind === 'SUV' || opts.kind === 'POLICE';
      const hoodLen = wPx * 0.24;
      const rearSlope = wPx * (isSuv ? 0.12 : 0.2);
      if (dirSign > 0) {
        ctx.moveTo(xL, chassisBottomY);
        ctx.lineTo(xL + wPx * 0.02, topY + hPx * 0.44);
        ctx.lineTo(xL + rearSlope, topY + hPx * 0.05);
        ctx.lineTo(xR - hoodLen - wPx * 0.12, topY + hPx * 0.05);
        ctx.lineTo(xR - hoodLen, topY + hPx * 0.43);
        ctx.lineTo(xR - wPx * 0.02, topY + hPx * 0.52);
        ctx.lineTo(xR, chassisBottomY);
      } else {
        ctx.moveTo(xL, chassisBottomY);
        ctx.lineTo(xL + wPx * 0.02, topY + hPx * 0.52);
        ctx.lineTo(xL + hoodLen, topY + hPx * 0.43);
        ctx.lineTo(xL + hoodLen + wPx * 0.12, topY + hPx * 0.05);
        ctx.lineTo(xR - rearSlope, topY + hPx * 0.05);
        ctx.lineTo(xR - wPx * 0.02, topY + hPx * 0.44);
        ctx.lineTo(xR, chassisBottomY);
      }
      ctx.closePath();
      ctx.fill();
    }

    // Livrées spéciales (Police, SAMU, Chantier RATP)
    if (opts.kind === 'POLICE') {
      ctx.fillStyle = '#1D4ED8';
      ctx.fillRect(xL + wPx * 0.04, groundY - hPx * 0.42, wPx * 0.92, hPx * 0.16);
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(xL + wPx * 0.04, groundY - hPx * 0.27, wPx * 0.92, hPx * 0.04);
    } else if (opts.kind === 'SAMU') {
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(xL + wPx * 0.03, groundY - hPx * 0.42, wPx * 0.94, hPx * 0.17);
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(xL + wPx * 0.2, topY + hPx * 0.24, wPx * 0.34, hPx * 0.12);
    } else if (opts.kind === 'WORK_VAN') {
      ctx.fillStyle = '#F97316';
      ctx.fillRect(xL + wPx * 0.03, groundY - hPx * 0.42, wPx * 0.94, hPx * 0.16);
    }

    // Pare-chocs bas sombre
    ctx.fillStyle = '#111827';
    ctx.fillRect(xL, chassisBottomY - hPx * 0.04, wPx, hPx * 0.09);

    // Vitrages profilés + montants + reflets ciel
    ctx.fillStyle = '#0F172A';
    if (opts.kind === 'BUS') {
      const winY = topY + hPx * 0.16;
      const winH = hPx * 0.41;
      for (let b = 0; b < 5; b++) {
        const bx = xL + wPx * (0.05 + b * 0.185);
        const bw = wPx * 0.155;
        ctx.fillStyle = daylight < 0.7 ? 'rgba(254, 243, 199, 0.28)' : '#0F172A';
        ctx.fillRect(bx, winY, bw, winH);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(bx, winY, bw, winH);
      }
      if (opts.girouette && wPx > 28) {
        const gx = dirSign > 0 ? xR - wPx * 0.2 : xL + wPx * 0.04;
        ctx.fillStyle = '#090D12';
        ctx.fillRect(gx, topY + hPx * 0.06, wPx * 0.16, hPx * 0.09);
        ctx.fillStyle = '#F59E0B';
        ctx.font = `700 ${Math.max(6, Math.round(hPx * 0.085))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(opts.girouette, gx + wPx * 0.08, topY + hPx * 0.105);
      }
    } else {
      const isVan = opts.kind === 'VAN' || opts.kind === 'SAMU' || opts.kind === 'WORK_VAN';
      const winStart = dirSign > 0 ? xL + wPx * (isVan ? 0.56 : 0.18) : xL + wPx * 0.14;
      const winEnd = dirSign > 0 ? xR - wPx * 0.14 : xR - wPx * (isVan ? 0.56 : 0.18);
      const winTop = topY + hPx * 0.12;
      const winBot = topY + hPx * 0.44;
      ctx.beginPath();
      ctx.moveTo(winStart, winBot);
      ctx.lineTo(winStart + (dirSign > 0 ? wPx * 0.06 : wPx * 0.04), winTop);
      ctx.lineTo(winEnd - (dirSign > 0 ? wPx * 0.04 : wPx * 0.06), winTop);
      ctx.lineTo(winEnd, winBot);
      ctx.closePath();
      ctx.fill();

      // Reflet diagonal sur vitre + montant central B
      ctx.fillStyle = 'rgba(186, 230, 253, 0.2)';
      ctx.beginPath();
      ctx.moveTo(winStart + (winEnd - winStart) * 0.18, winTop + 1);
      ctx.lineTo(winStart + (winEnd - winStart) * 0.34, winTop + 1);
      ctx.lineTo(winStart + (winEnd - winStart) * 0.22, winBot - 1);
      ctx.lineTo(winStart + (winEnd - winStart) * 0.09, winBot - 1);
      ctx.closePath();
      ctx.fill();

      if (!isVan && winEnd - winStart > 10) {
        ctx.fillStyle = bodyBotCol;
        ctx.fillRect((winStart + winEnd) * 0.5 - 1, winTop, Math.max(1.5, wPx * 0.025), winBot - winTop);
        // Ligne de portière & rétroviseur latéral
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.36)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo((winStart + winEnd) * 0.5, winBot);
        ctx.lineTo((winStart + winEnd) * 0.5, chassisBottomY - hPx * 0.08);
        ctx.stroke();
        const mirrorX = dirSign > 0 ? winEnd - wPx * 0.04 : winStart + wPx * 0.04;
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(mirrorX - wPx * 0.015, winBot - hPx * 0.04, wPx * 0.032, hPx * 0.075);
      }
    }

    // Roues réalistes (passages de roue + pneu caoutchouc + jante alliage à bâtons)
    const wheelR = Math.max(2.2, Math.min(hPx * 0.24, wPx * 0.105));
    const wheelXs =
      opts.kind === 'BUS'
        ? [xL + wPx * 0.18, xL + wPx * 0.52, xR - wPx * 0.18]
        : [xL + wPx * 0.22, xR - wPx * 0.22];
    const wheelY = groundY - wheelR * 0.88;
    for (const wx of wheelXs) {
      ctx.fillStyle = '#090D12';
      ctx.beginPath();
      ctx.arc(wx, wheelY, wheelR * 1.18, Math.PI, 0);
      ctx.fill();

      ctx.fillStyle = '#111827';
      ctx.beginPath();
      ctx.arc(wx, wheelY, wheelR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.arc(wx, wheelY, wheelR * 0.54, 0, Math.PI * 2);
      ctx.fill();

      if (wheelR >= 5) {
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = Math.max(0.8, wheelR * 0.1);
        ctx.beginPath();
        ctx.moveTo(wx - wheelR * 0.44, wheelY);
        ctx.lineTo(wx + wheelR * 0.44, wheelY);
        ctx.moveTo(wx, wheelY - wheelR * 0.44);
        ctx.lineTo(wx, wheelY + wheelR * 0.44);
        ctx.stroke();
      }

      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.arc(wx, wheelY, wheelR * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Phares avant & feux stop arrière
    const frontX = dirSign > 0 ? xR - Math.max(2, wPx * 0.03) : xL + Math.max(2, wPx * 0.03);
    const rearX = dirSign > 0 ? xL + Math.max(2, wPx * 0.03) : xR - Math.max(2, wPx * 0.03);
    const lightY = groundY - hPx * 0.34;
    const lr = Math.max(1.8, hPx * 0.09);

    ctx.fillStyle = daylight < 0.8 || rainIntensity > 0.3 ? '#FEF9C3' : '#E2E8F0';
    ctx.beginPath();
    ctx.arc(frontX, lightY, lr, 0, Math.PI * 2);
    ctx.fill();
    if (daylight < 0.7 || rainIntensity > 0.35) {
      const coneLen = wPx * 0.52;
      ctx.fillStyle = 'rgba(254, 249, 195, 0.16)';
      ctx.beginPath();
      ctx.moveTo(frontX, lightY - lr);
      ctx.lineTo(frontX + dirSign * coneLen, lightY - lr * 3.4);
      ctx.lineTo(frontX + dirSign * coneLen, lightY + lr * 4.4);
      ctx.lineTo(frontX, lightY + lr);
      ctx.closePath();
      ctx.fill();
    }

    if (opts.braking) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.3)';
      ctx.beginPath();
      ctx.arc(rearX, lightY, lr * 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = opts.braking ? '#FF3B30' : '#B91C1C';
    ctx.beginPath();
    ctx.arc(rearX, lightY, lr, 0, Math.PI * 2);
    ctx.fill();

    // Feux de détresse & gyrophares sans shadowBlur
    if (opts.hazardFlash) {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.32)';
      ctx.beginPath();
      ctx.arc(frontX, lightY + lr * 0.9, lr * 1.9, 0, Math.PI * 2);
      ctx.arc(rearX, lightY + lr * 0.9, lr * 1.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.arc(frontX, lightY + lr * 0.9, lr * 0.85, 0, Math.PI * 2);
      ctx.arc(rearX, lightY + lr * 0.9, lr * 0.85, 0, Math.PI * 2);
      ctx.fill();
    }

    if (opts.kind === 'POLICE' || opts.kind === 'SAMU') {
      const barY = topY - Math.max(2, hPx * 0.04);
      const flashA = opts.emergencyFlash ?? false;
      const br = Math.max(2.5, wPx * 0.05);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.34)';
      ctx.beginPath();
      ctx.arc(cx + (flashA ? -1 : 1) * wPx * 0.12, barY, br * 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = flashA ? '#60A5FA' : '#1E3A8A';
      ctx.beginPath();
      ctx.arc(cx - wPx * 0.12, barY, br, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = !flashA ? '#60A5FA' : '#1E3A8A';
      ctx.beginPath();
      ctx.arc(cx + wPx * 0.12, barY, br, 0, Math.PI * 2);
      ctx.fill();
    } else if (opts.kind === 'WORK_VAN' && opts.beaconFlash) {
      const br = Math.max(2.5, wPx * 0.055);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.32)';
      ctx.beginPath();
      ctx.arc(cx, topY - 2, br * 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.arc(cx, topY - 2, br, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

export function drawTrafficInterruptionElementImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, elem: TrafficInterruptionElement, timeMs: number) {
    const sPos = elem.s;
    const blinkA = Math.floor(timeMs / 260) % 2 === 0;

    if (elem.kind === 'MAINTENANCE_CREW') {
      for (const cx of [-0.9, 0.0, 0.9]) {
        const p = cam.project(cx, 0.05, sPos - 3);
        if (p) {
          const cScale = p.scale;
          const w = cScale * 0.34;
          const h = cScale * 0.56;
          if (w >= 1.5 && h >= 2) {
            ctx.fillStyle = '#F97316';
            ctx.beginPath();
            ctx.moveTo(p.x - w * 0.5, p.y);
            ctx.lineTo(p.x + w * 0.5, p.y);
            ctx.lineTo(p.x, p.y - h);
            ctx.closePath();
            ctx.fill();
          }
        }
      }
      for (const [ax, az] of [
        [-0.45, sPos + 2],
        [0.65, sPos + 4.5],
      ]) {
        const pf = cam.project(ax, 0.05, az);
        const ph = cam.project(ax, 1.82, az);
        if (pf && ph) {
          const phPx = pf.y - ph.y;
          if (phPx > 4) {
            ctx.fillStyle = '#1E293B';
            ctx.fillRect(pf.x - phPx * 0.14, ph.y + phPx * 0.56, phPx * 0.28, phPx * 0.44);
            ctx.fillStyle = '#FACC15';
            ctx.fillRect(pf.x - phPx * 0.17, ph.y + phPx * 0.22, phPx * 0.34, phPx * 0.38);
            ctx.fillStyle = '#F8FAFC';
            ctx.beginPath();
            ctx.arc(pf.x, ph.y + phPx * 0.1, phPx * 0.11, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      const pb = cam.project(-1.35, 1.25, sPos - 2);
      if (pb && blinkA) {
        const bSc = pb.scale;
        const r = bSc * 0.16;
        if (r >= 1.2) {
          ctx.fillStyle = 'rgba(245, 158, 11, 0.3)';
          ctx.beginPath();
          ctx.arc(pb.x, pb.y, r * 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.arc(pb.x, pb.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (elem.kind === 'POLICE_BARRIER') {
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(-1.9, 1.05, sPos - 1.5),
          cam.projectRaw(1.9, 1.05, sPos - 1.5),
          cam.projectRaw(1.9, 0.2, sPos - 1.5),
          cam.projectRaw(-1.9, 0.2, sPos - 1.5),
        ],
        '#1D4ED8',
        '#F8FAFC',
        1.6
      );
      const pL = cam.project(-1.6, 1.35, sPos - 1.5);
      const pR = cam.project(1.6, 1.35, sPos - 1.5);
      if (pL && blinkA) {
        const rL = pL.scale * 0.18;
        if (rL >= 1.2) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
          ctx.beginPath();
          ctx.arc(pL.x, pL.y, rL * 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#38BDF8';
          ctx.beginPath();
          ctx.arc(pL.x, pL.y, rL, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (pR && !blinkA) {
        const rR = pR.scale * 0.18;
        if (rR >= 1.2) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
          ctx.beginPath();
          ctx.arc(pR.x, pR.y, rR * 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#38BDF8';
          ctx.beginPath();
          ctx.arc(pR.x, pR.y, rR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      // ROAD_ACCIDENT : véhicule immobilisé profilé en travers + triangle de signalisation + warning orange
      const pCar = cam.project(0.25, 0.05, sPos + 1.3);
      if (pCar) {
        const cScale = pCar.scale;
        const wPx = cScale * 3.8;
        const hPx = cScale * 1.5;
        if (wPx >= 2.5 && hPx >= 1.5) {
          renderer.drawDetailedSideProfileVehicle(ctx, pCar.x, pCar.y, wPx, hPx, -1, {
            kind: 'SEDAN',
            color: '#991B1B',
            braking: true,
            hazardFlash: blinkA,
            daylight: 0.75,
          });
        }
      }
      const pTri = cam.project(0.2, 0.45, sPos - 3.5);
      if (pTri) {
        const s = pTri.scale * 0.45;
        if (s >= 2) {
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = Math.max(1, s * 0.16);
          ctx.beginPath();
          ctx.moveTo(pTri.x - s * 0.6, pTri.y);
          ctx.lineTo(pTri.x + s * 0.6, pTri.y);
          ctx.lineTo(pTri.x, pTri.y - s);
          ctx.closePath();
          ctx.stroke();
        }
      }
    }
  }

export function drawVisibleIncidentSceneImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, sc: VisibleIncidentScene, timeMs: number) {
    const blinkA = Math.floor(timeMs / 240) % 2 === 0;
    const blinkFast = Math.floor(timeMs / 130) % 2 === 0;
    const pulse = 0.55 + 0.45 * Math.sin(timeMs * 0.008);

    if (sc.kind === 'BLOCKING_VEHICLE') {
      const baseP = cam.project(sc.lateralX, 0.04, sc.s);
      if (!baseP) return;
      const vScale = baseP.scale;
      const wPx = vScale * 3.1;
      const hPx = vScale * 1.95;
      if (wPx >= 2.5) {
        renderer.drawDetailedSideProfileVehicle(ctx, baseP.x, baseP.y, wPx, hPx, 1, {
          kind: 'WORK_VAN',
          color: '#F8FAFC',
          braking: true,
          hazardFlash: blinkA,
          beaconFlash: blinkA,
        });
      }

      const pTri = cam.project(sc.lateralX - 0.15, 0.05, sc.s - 3.5);
      if (pTri) {
        const ts = pTri.scale * 0.5;
        if (ts >= 2) {
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = Math.max(1, ts * 0.18);
          ctx.beginPath();
          ctx.moveTo(pTri.x - ts * 0.55, pTri.y);
          ctx.lineTo(pTri.x + ts * 0.55, pTri.y);
          ctx.lineTo(pTri.x, pTri.y - ts);
          ctx.closePath();
          ctx.stroke();
        }
      }
      return;
    }

    if (sc.kind === 'POLICE_INTERVENTION' || sc.kind === 'SAMU_AMBULANCE') {
      const isPolice = sc.kind === 'POLICE_INTERVENTION';
      const pVeh = cam.project(sc.lateralX, 0.05, sc.s);
      if (pVeh) {
        const vScale = pVeh.scale;
        const wPx = vScale * (isPolice ? 3.5 : 4.2);
        const hPx = vScale * (isPolice ? 1.6 : 2.2);
        if (wPx >= 2.5) {
          renderer.drawDetailedSideProfileVehicle(ctx, pVeh.x, pVeh.y, wPx, hPx, -1, {
            kind: isPolice ? 'POLICE' : 'SAMU',
            color: '#F8FAFC',
            braking: true,
            emergencyFlash: blinkFast,
            hazardFlash: blinkA,
          });
        }
      }

      for (const [dx, dz] of [
        [-1.15, -1.6],
        [1.05, -0.8],
      ]) {
        const pf = cam.project(sc.lateralX + dx, 0.05, sc.s + dz);
        const ph = cam.project(sc.lateralX + dx, 1.82, sc.s + dz);
        if (!pf || !ph) continue;
        const hp = pf.y - ph.y;
        if (hp < 4) continue;
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(pf.x - hp * 0.13, ph.y + hp * 0.56, hp * 0.26, hp * 0.44);
        ctx.fillStyle = isPolice ? '#1D4ED8' : '#EF4444';
        ctx.fillRect(pf.x - hp * 0.16, ph.y + hp * 0.22, hp * 0.32, hp * 0.36);
        ctx.fillStyle = isPolice ? '#38BDF8' : '#FACC15';
        ctx.fillRect(pf.x - hp * 0.16, ph.y + hp * 0.36, hp * 0.32, hp * 0.08);
        ctx.fillStyle = '#FDBA74';
        ctx.beginPath();
        ctx.arc(pf.x, ph.y + hp * 0.11, hp * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    if (sc.kind === 'SIGNAL_TECH_CREW') {
      const pVan = cam.project(sc.lateralX + 0.85, 0.05, sc.s - 2.2);
      if (pVan) {
        const vScale = pVan.scale;
        const wPx = vScale * 3.1;
        const hPx = vScale * 1.9;
        if (wPx >= 2.5) {
          renderer.drawDetailedSideProfileVehicle(ctx, pVan.x, pVan.y, wPx, hPx, 1, {
            kind: 'BUS',
            color: '#F8FAFC',
            beaconFlash: blinkA,
            girouette: 'SLT',
          });
        }
      }
      for (const [dx, dz] of [
        [-0.75, 0.2],
        [-0.2, 1.4],
      ]) {
        const pf = cam.project(sc.lateralX + dx, 0.05, sc.s + dz);
        const ph = cam.project(sc.lateralX + dx, 1.82, sc.s + dz);
        if (!pf || !ph) continue;
        const hp = pf.y - ph.y;
        if (hp < 4) continue;
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(pf.x - hp * 0.13, ph.y + hp * 0.56, hp * 0.26, hp * 0.44);
        ctx.fillStyle = '#FACC15';
        ctx.fillRect(pf.x - hp * 0.16, ph.y + hp * 0.22, hp * 0.32, hp * 0.36);
        ctx.fillStyle = '#F8FAFC';
        ctx.beginPath();
        ctx.arc(pf.x, ph.y + hp * 0.11, hp * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    const baseY = Math.abs(sc.lateralX) >= 1.35 && Math.abs(sc.lateralX) <= 5.5 ? 0.38 : 0.06;

    if (sc.kind === 'SUSPECT_BAG') {
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(sc.lateralX - 0.31, baseY, sc.s),
          cam.projectRaw(sc.lateralX - 0.31, baseY + 0.46, sc.s),
          cam.projectRaw(sc.lateralX + 0.31, baseY + 0.46, sc.s),
          cam.projectRaw(sc.lateralX + 0.31, baseY, sc.s),
        ],
        '#111827',
        '#334155',
        1.0
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(sc.lateralX - 0.26, baseY + 0.06, sc.s),
          cam.projectRaw(sc.lateralX - 0.26, baseY + 0.4, sc.s),
          cam.projectRaw(sc.lateralX + 0.26, baseY + 0.4, sc.s),
          cam.projectRaw(sc.lateralX + 0.26, baseY + 0.06, sc.s),
        ],
        '#DC2626'
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(sc.lateralX - 0.11, baseY + 0.46, sc.s),
        cam.projectRaw(sc.lateralX - 0.11, baseY + 0.56, sc.s),
        '#94A3B8',
        1.4
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(sc.lateralX + 0.11, baseY + 0.46, sc.s),
        cam.projectRaw(sc.lateralX + 0.11, baseY + 0.56, sc.s),
        '#94A3B8',
        1.4
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(sc.lateralX - 0.11, baseY + 0.56, sc.s),
        cam.projectRaw(sc.lateralX + 0.11, baseY + 0.56, sc.s),
        '#94A3B8',
        1.4
      );

      const pAlert = cam.project(sc.lateralX, baseY + 0.74, sc.s);
      if (pAlert) {
        const ar = pAlert.scale * 0.18;
        if (ar >= 1.8) {
          ctx.save();
          ctx.fillStyle = `rgba(239, 68, 68, ${pulse.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(pAlert.x, pAlert.y, ar, 0, Math.PI * 2);
          ctx.fill();
          if (ar >= 6) {
            ctx.fillStyle = '#FFFFFF';
            ctx.font = `800 ${Math.round(ar * 1.3)}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('!', pAlert.x, pAlert.y);
          }
          ctx.restore();
        }
      }
      return;
    }

    if (sc.kind === 'PAX_DISTRESS') {
      const pf = cam.project(sc.lateralX, baseY, sc.s);
      const ph = cam.project(sc.lateralX, baseY + 1.05, sc.s);
      if (!pf || !ph) return;
      const hp = pf.y - ph.y;
      if (hp < 3) return;
      // Voyageur assis/accroupi
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(pf.x - hp * 0.3, pf.y - hp * 0.42, hp * 0.6, hp * 0.42);
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(pf.x - hp * 0.22, pf.y - hp * 0.78, hp * 0.44, hp * 0.4);
      ctx.fillStyle = '#FDBA74';
      ctx.beginPath();
      ctx.arc(pf.x, pf.y - hp * 0.92, hp * 0.16, 0, Math.PI * 2);
      ctx.fill();

      // Témoin à côté faisant signe
      const hf = cam.project(sc.lateralX + 0.55, baseY, sc.s + 0.4);
      const hh = cam.project(sc.lateralX + 0.55, baseY + 1.72, sc.s + 0.4);
      if (hf && hh) {
        const h2 = hf.y - hh.y;
        if (h2 >= 3) {
          ctx.fillStyle = '#0EA5E9';
          ctx.fillRect(hf.x - h2 * 0.14, hh.y + h2 * 0.22, h2 * 0.28, h2 * 0.45);
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(hf.x - h2 * 0.12, hh.y + h2 * 0.65, h2 * 0.24, h2 * 0.35);
          ctx.fillStyle = '#FDBA74';
          ctx.beginPath();
          ctx.arc(hf.x, hh.y + h2 * 0.11, h2 * 0.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Croix médicale pulsante
      ctx.save();
      const bx = pf.x;
      const by = ph.y - hp * 0.55;
      const br = Math.max(2, hp * 0.24);
      ctx.fillStyle = `rgba(220, 38, 38, ${pulse.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(bx - br * 0.55, by - br * 0.16, br * 1.1, br * 0.32);
      ctx.fillRect(bx - br * 0.16, by - br * 0.55, br * 0.32, br * 1.1);
      ctx.restore();
      return;
    }

    if (sc.kind === 'CRASH_DEBRIS') {
      // Trace de choc / freinage d'urgence au sol
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(sc.lateralX - 1.35, 0.045, sc.s - 3.6),
          cam.projectRaw(sc.lateralX + 1.35, 0.045, sc.s - 3.6),
          cam.projectRaw(sc.lateralX + 1.45, 0.045, sc.s + 3.6),
          cam.projectRaw(sc.lateralX - 1.45, 0.045, sc.s + 3.6),
        ],
        'rgba(15, 23, 42, 0.56)'
      );

      // Morceaux de carénage et tôle Citadis 405 (blanc / bleu IDFM / gris ardoise) projetés au sol
      const panels: { dx: number; ds: number; w: number; l: number; h: number; col: string }[] = [
        { dx: -1.48, ds: -1.1, w: 0.72, l: 1.05, h: 0.16, col: '#E2E8F0' },
        { dx: 1.42, ds: -0.5, w: 0.68, l: 0.94, h: 0.22, col: '#0066CC' },
        { dx: -1.32, ds: 1.35, w: 0.58, l: 0.85, h: 0.12, col: '#1E293B' },
        { dx: 1.56, ds: 1.15, w: 0.64, l: 0.88, h: 0.14, col: '#CBD5E1' },
        { dx: 0.18, ds: -0.25, w: 0.92, l: 0.52, h: 0.28, col: '#334155' },
        { dx: -0.55, ds: 0.65, w: 0.54, l: 0.66, h: 0.11, col: '#00AEEF' },
      ];
      for (const pn of panels) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(sc.lateralX + pn.dx - pn.w * 0.5, 0.06, sc.s + pn.ds - pn.l * 0.5),
            cam.projectRaw(sc.lateralX + pn.dx + pn.w * 0.48, 0.06 + pn.h * 0.6, sc.s + pn.ds - pn.l * 0.35),
            cam.projectRaw(sc.lateralX + pn.dx + pn.w * 0.5, 0.06 + pn.h, sc.s + pn.ds + pn.l * 0.5),
            cam.projectRaw(sc.lateralX + pn.dx - pn.w * 0.42, 0.06 + pn.h * 0.3, sc.s + pn.ds + pn.l * 0.42),
          ],
          pn.col,
          '#0F172A',
          0.9
        );
      }

      // Traverse métallique / élément d'attelage tordu sur la voie
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(sc.lateralX - 1.58, 0.12, sc.s - 0.85),
        cam.projectRaw(sc.lateralX + 1.48, 0.18, sc.s + 0.72),
        '#94A3B8',
        3.2
      );
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(sc.lateralX - 1.28, 0.14, sc.s + 1.6),
        cam.projectRaw(sc.lateralX + 1.15, 0.11, sc.s + 0.9),
        '#64748B',
        2.6
      );

      // Éclats de pare-brise trempé dispersés
      const shards: [number, number][] = [
        [-1.35, -2.1],
        [1.3, -1.8],
        [-1.65, 0.25],
        [1.62, 0.35],
        [-1.18, 2.1],
        [1.28, 2.35],
        [-0.45, -1.4],
        [0.42, 1.45],
      ];
      for (const [sx, ss] of shards) {
        const ps = cam.project(sc.lateralX + sx, 0.07, sc.s + ss);
        if (!ps) continue;
        const sr = Math.max(1.2, ps.scale * 0.09);
        ctx.fillStyle = 'rgba(224, 242, 254, 0.85)';
        ctx.beginPath();
        ctx.moveTo(ps.x - sr, ps.y);
        ctx.lineTo(ps.x + sr * 0.4, ps.y - sr * 0.75);
        ctx.lineTo(ps.x + sr, ps.y + sr * 0.45);
        ctx.closePath();
        ctx.fill();
      }

      // Cônes orange de balisage du périmètre d'accident
      for (const [cxOff, csOff] of [
        [-1.78, -2.8],
        [1.78, -2.8],
        [-1.78, 2.8],
        [1.78, 2.8],
      ]) {
        const pcBase = cam.project(sc.lateralX + cxOff, 0.06, sc.s + csOff);
        const pcTop = cam.project(sc.lateralX + cxOff, 0.62, sc.s + csOff);
        if (!pcBase || !pcTop) continue;
        const ch = pcBase.y - pcTop.y;
        if (ch < 2.5) continue;
        ctx.fillStyle = '#EA580C';
        ctx.beginPath();
        ctx.moveTo(pcBase.x - ch * 0.34, pcBase.y);
        ctx.lineTo(pcTop.x, pcTop.y);
        ctx.lineTo(pcBase.x + ch * 0.34, pcBase.y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(pcBase.x - ch * 0.18, pcTop.y + ch * 0.42, ch * 0.36, Math.max(1, ch * 0.18));
      }
      return;
    }

    // DOOR_TECH_INTERVENTION : Agent RATP / Secouriste en gilet fluo
    const pf = cam.project(sc.lateralX, baseY, sc.s);
    const ph = cam.project(sc.lateralX, baseY + 1.78, sc.s);
    if (pf && ph) {
      const hp = pf.y - ph.y;
      if (hp > 5) {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(pf.x - hp * 0.13, ph.y + hp * 0.56, hp * 0.26, hp * 0.44);
        ctx.fillStyle = sc.incidentKind === 'MALAISE_VOYAGEUR' ? '#EF4444' : '#FACC15';
        ctx.fillRect(pf.x - hp * 0.16, ph.y + hp * 0.22, hp * 0.32, hp * 0.36);
        ctx.fillStyle = '#FDBA74';
        ctx.beginPath();
        ctx.arc(pf.x, ph.y + hp * 0.11, hp * 0.1, 0, Math.PI * 2);
        ctx.fill();
        if (blinkA) {
          ctx.fillStyle = '#38BDF8';
          ctx.beginPath();
          ctx.arc(pf.x, ph.y - hp * 0.14, Math.max(1.5, hp * 0.08), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
