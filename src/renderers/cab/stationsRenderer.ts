/**
 * Rôle : Dessine les quais T9/T14, abris, totems, valideurs Navigo, automates DAT, panneaux SIEL, repères 45m et voyageurs 3D en attente (dans les deux sens).
 * Lit : renderer (CabViewRenderer), cam (Camera3D), engine (stations, direction, météo, voyageurs par quai), passenger3D, CabViewRenderer (drawT9SielBoard), t14Renderer.
 * Modifie : Uniquement le contexte CanvasRenderingContext2D, le tableau items et le cache de textures d'enseignes de renderer.
 * Ne doit pas : Modifier l'état de la simulation, ignorer la symétrie aller/retour ou appeler React.
 */
import type { CabViewRenderer } from '../CabViewRenderer';
import { Camera3D, CameraOverride, CLOUD_PUFFS, NEAR_Z, ProjectedPoint, RainDrop } from './cabTypes';
import { drawStandingPassenger3D } from './passenger3D';
import { drawT9SielBoard } from '../CabViewRenderer';
import {
  getFullLineVerticalMapTexture,
  getStationInfoPosterTexture,
  getStationSafetyPosterTexture,
} from './lineMapsAndPosters';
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

export function pushT14PlatformToItemsImpl(renderer: CabViewRenderer, items: { dist: number; draw: () => void }[], maxDrawDist: number, ctx: CanvasRenderingContext2D, cam: Camera3D, st: RouteStation, sStart: number, sEnd: number, xTrackEdge: number, xOuterEdge: number, isActivePlayerPlatform: boolean, timeMs: number, platformRole: 'NORMAL' | 'ARRIVAL_ONLY' | 'TERMINUS_DEPARTURE', returnBoardedDone: boolean, rainIntensity: number, destinationLabel: string, dayFactor: number, sielInfo?: StationSielInfo, isOppositePlatform = false) {
    const dirSign = xOuterEdge > xTrackEdge ? 1 : -1;
    const span = sEnd - sStart;
    const middleS = (sStart + sEnd) * 0.5;
    const platformX = (xTrackEdge + xOuterEdge) * 0.5;
    const addItem = (s: number, x: number, y: number, draw: () => void, bias = 0) => {
      const p = cam.projectRaw(x, y, s);
      if (p.rz >= -42 && p.rz <= maxDrawDist + 65) {
        items.push({ dist: p.rz + bias, draw });
      }
    };

    // 1. Rampes PMR d'accès + Tablier béton du quai avec bande podotactile & muret extérieur
    addItem(
      sStart - 2.5,
      platformX,
      0.18,
      () => {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xTrackEdge, 0.04, sStart - 5),
            cam.projectRaw(xOuterEdge, 0.04, sStart - 5),
            cam.projectRaw(xOuterEdge, 0.38, sStart),
            cam.projectRaw(xTrackEdge, 0.38, sStart),
          ],
          renderer.shadeHex('#B8C0C4', dayFactor)
        );
      },
      3.5
    );
    addItem(
      sEnd + 2.5,
      platformX,
      0.18,
      () => {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xTrackEdge, 0.38, sEnd),
            cam.projectRaw(xOuterEdge, 0.38, sEnd),
            cam.projectRaw(xOuterEdge, 0.04, sEnd + 5),
            cam.projectRaw(xTrackEdge, 0.04, sEnd + 5),
          ],
          renderer.shadeHex('#B8C0C4', dayFactor)
        );
      },
      3.5
    );

    addItem(
      middleS,
      platformX,
      0.2,
      () => {
        const slices = 8;
        for (let i = 0; i < slices; i++) {
          const s0 = sStart + (span * i) / slices;
          const s1 = sStart + (span * (i + 1)) / slices;
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(xTrackEdge, 0.38, s1),
              cam.projectRaw(xOuterEdge, 0.38, s1),
              cam.projectRaw(xOuterEdge, 0.38, s0),
              cam.projectRaw(xTrackEdge, 0.38, s0),
            ],
            renderer.shadeHex(i % 2 === 0 ? '#C9D0D3' : '#D8DEDF', dayFactor)
          );
        }
        // Joue verticale côté voie ferrée
        renderer.drawClippedQuad4(
          ctx,
          cam,
          cam.projectRaw(xTrackEdge, 0.38, sEnd),
          cam.projectRaw(xTrackEdge, 0.03, sEnd),
          cam.projectRaw(xTrackEdge, 0.03, sStart),
          cam.projectRaw(xTrackEdge, 0.38, sStart),
          '#252C34'
        );
        // Bande podotactile jaune de sécurité
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xTrackEdge, 0.4, sEnd),
            cam.projectRaw(xTrackEdge + dirSign * 0.42, 0.4, sEnd),
            cam.projectRaw(xTrackEdge + dirSign * 0.42, 0.4, sStart),
            cam.projectRaw(xTrackEdge, 0.4, sStart),
          ],
          '#E7B93F'
        );
        // Bordure basse extérieure 3D (ouvert aux extrémités sStart..sStart+3.5 & sEnd-3.5..sEnd)
        renderer.drawWorldBox(
          ctx,
          cam,
          xOuterEdge - dirSign * 0.12,
          xOuterEdge + dirSign * 0.1,
          0.38,
          0.66,
          sStart + 3.5,
          sEnd - 3.5,
          renderer.shadeHex('#94A3B8', dayFactor),
          renderer.shadeHex('#64748B', dayFactor),
          renderer.shadeHex('#CBD5E1', dayFactor)
        );
      },
      3.5
    );

    // 2. Abri voyageur Transilien décalé vers l'extérieur (2.80..5.10m, large passage libre devant) + vraie 3D
    const shelterStart = sStart + span * 0.3;
    const shelterEnd = sStart + span * 0.7;
    const shelterInnerX = xTrackEdge + dirSign * 1.45;
    const shelterOuterX = xOuterEdge - dirSign * 0.25;
    addItem(
      (shelterStart + shelterEnd) * 0.5,
      (shelterInnerX + shelterOuterX) * 0.5,
      1.6,
      () => {
        // Paroi vitrée arrière 3D
        renderer.drawWorldBox(
          ctx,
          cam,
          shelterOuterX - 0.04,
          shelterOuterX + 0.04,
          0.46,
          2.98,
          shelterStart,
          shelterEnd,
          'rgba(148, 197, 233, 0.36)',
          'rgba(71, 85, 105, 0.72)',
          '#334155',
          '#475569',
          0.9
        );
        // Plan complet T14 et affiche infos voyageurs fixés sur la paroi arrière de l'abri
        const t14Eng = renderer.lastEngine;
        const t14Stations = t14Eng?.stations ?? [];
        const shMidS = (shelterStart + shelterEnd) * 0.5;
        const shPosterDist = Math.abs(shMidS - cam.camS);
        const posterFaceX = shelterOuterX - dirSign * 0.055;
        if (t14Stations.length > 0 && shPosterDist < 54) {
          const t14CurIdx = Math.max(0, t14Stations.findIndex((x) => x.id === st.id));
          const mapTex = getFullLineVerticalMapTexture(renderer, 'T14', t14Stations, t14CurIdx, 192, 288);
          const infoTex = getStationInfoPosterTexture(renderer, 'T14');
          const slices = shPosterDist > 24 ? 1 : 2;
          renderer.drawTexturedQuadVertical(ctx, cam, mapTex, posterFaceX, shelterStart + 1.1, shMidS - 0.7, 0.92, 2.38, slices);
          renderer.drawTexturedQuadVertical(ctx, cam, infoTex, posterFaceX, shMidS + 0.7, shelterEnd - 1.1, 0.92, 2.38, slices);
        }
        // Poteaux porteurs 3D
        for (const supportS of [shelterStart, (shelterStart + shelterEnd) * 0.5, shelterEnd]) {
          for (const px of [shelterInnerX, shelterOuterX]) {
            renderer.drawWorldBox(
              ctx,
              cam,
              px - 0.07,
              px + 0.07,
              0.38,
              3.04,
              supportS - 0.07,
              supportS + 0.07,
              '#475569',
              '#334155',
              '#64748B'
            );
          }
        }
        // Dalle de toiture 3D épaisse (0.16 m)
        renderer.drawWorldBox(
          ctx,
          cam,
          Math.min(shelterInnerX - dirSign * 0.3, shelterOuterX + dirSign * 0.24),
          Math.max(shelterInnerX - dirSign * 0.3, shelterOuterX + dirSign * 0.24),
          3.02,
          3.18,
          shelterStart - 0.28,
          shelterEnd + 0.28,
          '#475569',
          '#334155',
          '#647C7C',
          '#1E293B',
          0.9
        );
      },
      0.5
    );

    // 3. Banc bois 3D avec piètement et dossier + Poubelle 3D sous/près de l'abri
    for (const benchS of [shelterStart + (shelterEnd - shelterStart) * 0.28, shelterStart + (shelterEnd - shelterStart) * 0.72]) {
      const benchX = shelterOuterX - dirSign * 0.48;
      addItem(benchS, benchX, 0.72, () => {
        for (const legS of [benchS - 1.1, benchS + 1.1]) {
          renderer.drawWorldBox(
            ctx,
            cam,
            benchX - 0.18,
            benchX + 0.18,
            0.38,
            0.84,
            legS - 0.065,
            legS + 0.065,
            '#334155',
            '#1E293B',
            '#475569'
          );
        }
        renderer.drawWorldBox(
          ctx,
          cam,
          benchX - 0.28,
          benchX + 0.28,
          0.84,
          0.93,
          benchS - 1.55,
          benchS + 1.55,
          '#755A42',
          '#5C432F',
          '#8F7054'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          benchX + dirSign * 0.19 - 0.045,
          benchX + dirSign * 0.19 + 0.045,
          0.96,
          1.34,
          benchS - 1.55,
          benchS + 1.55,
          '#755A42',
          '#5C432F',
          '#8F7054'
        );
      });
    }

    const binS = shelterEnd + 1.25;
    const binX = shelterOuterX - dirSign * 0.52;
    addItem(binS, binX, 0.92, () => {
      renderer.drawWorldBox(
        ctx,
        cam,
        binX - 0.24,
        binX + 0.24,
        0.38,
        1.32,
        binS - 0.24,
        binS + 0.24,
        '#1E293B',
        '#0F172A',
        '#334155'
      );
      renderer.drawWorldBox(
        ctx,
        cam,
        binX - 0.25,
        binX + 0.25,
        1.32,
        1.44,
        binS - 0.25,
        binS + 0.25,
        '#00A88F',
        '#0F766E',
        '#2DD4BF'
      );
    });

    // Valideurs Navigo IDFM sur pied (T14) + Automate de vente DAT
    const t14ValTex = renderer.getWorldSignTexture('PLAT_NAVIGO:T14', 128, 192, (c, cw, ch) => {
      c.fillStyle = '#008C7E';
      c.fillRect(0, 0, cw, ch);
      c.fillStyle = '#0B172A';
      c.beginPath();
      c.roundRect(10, 10, cw - 20, 48, 8);
      c.fill();
      c.fillStyle = '#22C55E';
      c.beginPath();
      c.roundRect(18, 20, cw - 36, 12, 6);
      c.fill();
      c.fillStyle = '#F8FAFC';
      c.font = '800 15px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.fillText('NAVIGO', cw * 0.5, 50);
      c.fillStyle = '#14B8A6';
      c.beginPath();
      c.roundRect(12, 70, cw - 24, 98, 16);
      c.fill();
      c.fillStyle = '#FFFFFF';
      c.beginPath();
      c.arc(cw * 0.5, 119, 30, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#008C7E';
      c.lineWidth = 4;
      for (const rad of [10, 17, 24]) {
        c.beginPath();
        c.arc(cw * 0.5, 121, rad, -Math.PI * 0.78, -Math.PI * 0.22);
        c.stroke();
      }
    });
    for (const valS of [sStart + 5.8, shelterEnd + 3.2]) {
      const valX = xOuterEdge - dirSign * 0.95;
      addItem(valS, valX, 1.0, () => {
        renderer.drawWorldBox(
          ctx,
          cam,
          valX - 0.14,
          valX + 0.14,
          0.38,
          1.12,
          valS - 0.11,
          valS + 0.11,
          '#0F766E',
          '#115E59',
          '#14B8A6'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          valX - 0.19,
          valX + 0.19,
          1.12,
          1.64,
          valS - 0.13,
          valS + 0.13,
          '#008C7E',
          '#0F172A',
          '#2DD4BF',
          '#14B8A6',
          0.8
        );
        const fS = cam.camS < valS ? valS - 0.136 : valS + 0.136;
        renderer.drawTexturedQuadCross(ctx, cam, t14ValTex, fS, valX - 0.18, valX + 0.18, 1.14, 1.62, 1);
      });
    }

    const t14DatS = shelterStart - 2.6;
    const t14DatX = xOuterEdge - dirSign * 0.68;
    addItem(t14DatS, t14DatX, 1.35, () => {
      const dProj = cam.project(t14DatX, 1.35, t14DatS);
      if (!dProj || dProj.scale * 0.5 < 1.3) return;
      renderer.drawWorldBox(
        ctx,
        cam,
        t14DatX - 0.44,
        t14DatX + 0.44,
        0.38,
        2.16,
        t14DatS - 0.34,
        t14DatS + 0.34,
        '#1E293B',
        '#0F172A',
        '#334155',
        '#475569',
        0.9
      );
      renderer.drawWorldBox(
        ctx,
        cam,
        t14DatX - 0.48,
        t14DatX + 0.48,
        2.16,
        2.34,
        t14DatS - 0.44,
        t14DatS + 0.44,
        '#008C7E',
        '#0F766E',
        '#2DD4BF'
      );
      const t14DatTex = renderer.getWorldSignTexture('IDFM_DAT:T14', 160, 224, (c, cw, ch) => {
        c.fillStyle = '#0F172A';
        c.fillRect(0, 0, cw, ch);
        c.fillStyle = '#008C7E';
        c.fillRect(0, 0, cw, 38);
        c.fillStyle = '#FFFFFF';
        c.font = '800 18px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.fillText('BILLETS · NAVIGO', cw * 0.5, 25);
        c.fillStyle = '#38BDF8';
        c.beginPath();
        c.roundRect(18, 56, cw - 36, 78, 8);
        c.fill();
        c.fillStyle = '#0C4A6E';
        c.font = '700 14px "Outfit", sans-serif';
        c.fillText('ACHAT / RECHARGE', cw * 0.5, 98);
        c.fillStyle = '#334155';
        c.fillRect(24, 152, 52, 22);
        c.fillStyle = '#22C55E';
        c.fillRect(92, 152, 42, 12);
        c.fillStyle = '#020617';
        c.fillRect(24, 190, cw - 48, 22);
      });
      const dfS = cam.camS < t14DatS ? t14DatS - 0.346 : t14DatS + 0.346;
      renderer.drawTexturedQuadCross(ctx, cam, t14DatTex, dfS, t14DatX - 0.42, t14DatX + 0.42, 0.72, 2.12, 1);
    });

    // 4. Écran SNCF INFOGARE 3D bien centré dans le quai (boardX = 4.20m) sur double piètement acier
    const boardS = sStart + span * 0.8;
    const boardX = xOuterEdge - dirSign * 1.15;
    addItem(boardS, boardX, 2.0, () => {
      const bProj = cam.project(boardX, 2.1, boardS);
      if (!bProj || bProj.scale * 0.45 < 1.5) return;

      for (const lx of [boardX - 0.54, boardX + 0.54]) {
        renderer.drawWorldBox(
          ctx,
          cam,
          lx - 0.055,
          lx + 0.055,
          0.38,
          1.28,
          boardS - 0.055,
          boardS + 0.055,
          '#475569',
          '#334155',
          '#64748B'
        );
      }

      const depthHalf = 0.11;
      renderer.drawWorldBox(
        ctx,
        cam,
        boardX - 0.86,
        boardX + 0.86,
        1.26,
        2.94,
        boardS - depthHalf,
        boardS + depthHalf,
        '#0B2447',
        '#19376D',
        '#334155',
        '#00A88F',
        1.2
      );

      if (bProj.rz <= 145) {
        const arrivals = sielInfo
          ? (sielInfo.combinedArrivals && sielInfo.combinedArrivals.length > 0
              ? sielInfo.combinedArrivals
              : sielInfo.dir1Label.toLowerCase().includes(destinationLabel.toLowerCase())
                ? sielInfo.dir1Arrivals
                : sielInfo.dir2Arrivals
            ).slice(0, 4)
          : [];
        const boardTexture = renderer.getSielBoardTexture(
          sielInfo?.stationName ?? st.name,
          destinationLabel,
          arrivals,
          sielInfo?.clockLabel ?? '08H00',
          sielInfo?.lineDisruptionMessage ?? null,
          timeMs,
          Boolean(sielInfo?.interruptedZone),
          Boolean(sielInfo?.endOfService),
          sielInfo?.endOfServiceMessage ?? null
        );
        const lcdFaceS = cam.camS < boardS ? boardS - depthHalf - 0.006 : boardS + depthHalf + 0.006;
        renderer.drawTexturedQuadCross(
          ctx,
          cam,
          boardTexture,
          lcdFaceS,
          boardX - 0.78,
          boardX + 0.78,
          1.38,
          2.82,
          2
        );
      }
    });

    // 5. Plaques de gare SNCF Transilien 3D décalées sur la bordure extérieure (x = 4.99m, jamais au milieu du quai)
    const signX = xOuterEdge - dirSign * 0.36;
    for (const signS of [sStart + 9, sEnd - 9]) {
      addItem(signS, signX, 2.3, () => {
        for (const ps of [signS - 1.15, signS + 1.15]) {
          renderer.drawWorldBox(
            ctx,
            cam,
            signX - 0.055,
            signX + 0.055,
            0.38,
            2.12,
            ps - 0.055,
            ps + 0.055,
            '#334155',
            '#1E293B',
            '#475569'
          );
        }
        const halfThickX = 0.06;
        renderer.drawWorldBox(
          ctx,
          cam,
          signX - halfThickX,
          signX + halfThickX,
          2.08,
          2.76,
          signS - 1.48,
          signS + 1.48,
          '#0B2447',
          '#19376D',
          '#334155',
          '#1E3A8A',
          1.0
        );
        const bendSign = cam.curveLookup(signS - cam.camS);
        const texFaceX =
          cam.camX < signX + bendSign ? signX - halfThickX - 0.006 : signX + halfThickX + 0.006;
        renderer.drawTexturedQuadVertical(
          ctx,
          cam,
          getT14StationSignTexture(st.name, destinationLabel),
          texFaceX,
          signS - 1.44,
          signS + 1.44,
          2.1,
          2.74,
          2
        );
      });
    }

    const passengerCount = renderer.getVisiblePlatformPassengerCount(
      st,
      isActivePlayerPlatform,
      platformRole,
      returnBoardedDone,
      isOppositePlatform
    );
    for (let i = 0; i < passengerCount; i++) {
      const t = (i + 1) / (passengerCount + 1);
      const passengerS = sStart + 3 + t * (span - 6);
      const passengerX = xTrackEdge + dirSign * (0.9 + (i % 3) * 0.34);
      addItem(passengerS, passengerX, 1.1, () => {
        drawStandingPassenger3D(renderer, ctx, cam, passengerX, passengerS, 0.34, i + st.order * 13, timeMs, {
          rainIntensity,
          dayFactor,
        });
      });
    }
  }

export function pushPlatformToItemsImpl(renderer: CabViewRenderer, items: { dist: number; draw: () => void }[], maxDrawDist: number, ctx: CanvasRenderingContext2D, cam: Camera3D, st: RouteStation, sStart: number, sEnd: number, xTrackEdge: number, xOuterEdge: number, isActivePlayerPlatform: boolean, isPlayerDockedHere: boolean, playerDwellProgress: number, timeMs: number, platformRole: 'NORMAL' | 'ARRIVAL_ONLY' | 'TERMINUS_DEPARTURE' = 'NORMAL', returnBoardedDone = false, rainIntensity = 0, destinationLabel = 'Orly – Gaston Viens', dayFactor = 1, sielInfo?: StationSielInfo, isOppositePlatform = false) {
    if (renderer.lastEngine?.lineId === 'T14') {
      renderer.pushT14PlatformToItems(
        items,
        maxDrawDist,
        ctx,
        cam,
        st,
        sStart,
        sEnd,
        xTrackEdge,
        xOuterEdge,
        isActivePlayerPlatform,
        timeMs,
        platformRole,
        returnBoardedDone,
        rainIntensity,
        destinationLabel,
        dayFactor,
        sielInfo,
        isOppositePlatform
      );
      return;
    }
    const dirSign = xOuterEdge > xTrackEdge ? 1 : -1;
    const isRightPlat = dirSign > 0;
    const isNightLit = dayFactor < 0.72;
    const totalSpan = sEnd - sStart;
    const platMidX = (xTrackEdge + xOuterEdge) * 0.5;
    const platMidDist = Math.abs((sStart + sEnd) * 0.5 - cam.camS);
    const sliceCount = platMidDist > 120 ? 6 : platMidDist > 55 ? 8 : 12;
    const drawTileBorders = platMidDist < 65;

    const addItem = (sProp: number, xProp: number, yProp: number, draw: () => void, distBias = 0) => {
      const pr = cam.projectRaw(xProp, yProp, sProp);
      if (pr.rz < -42 || pr.rz > maxDrawDist + 65) return;
      items.push({ dist: pr.rz + distBias, draw });
    };

    // 1. Rampes PMR d'entrée et sortie + Dallage découpé en 4 tronçons triés au sol (évite de recouvrir rames/objets proches)
    addItem(
      sStart - 2.5,
      platMidX,
      0.18,
      () => {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xTrackEdge, 0.04, sStart - 5),
            cam.projectRaw(xOuterEdge, 0.04, sStart - 5),
            cam.projectRaw(xOuterEdge, 0.38, sStart),
            cam.projectRaw(xTrackEdge, 0.38, sStart),
          ],
          renderer.shadeHex('#B8BEC6', dayFactor)
        );
      },
      3.5
    );
    addItem(
      sEnd + 2.5,
      platMidX,
      0.18,
      () => {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xTrackEdge, 0.38, sEnd),
            cam.projectRaw(xOuterEdge, 0.38, sEnd),
            cam.projectRaw(xOuterEdge, 0.04, sEnd + 5),
            cam.projectRaw(xTrackEdge, 0.04, sEnd + 5),
          ],
          renderer.shadeHex('#B8BEC6', dayFactor)
        );
      },
      3.5
    );

    const deckGroups = 4;
    const slicesPerGroup = Math.max(1, Math.ceil(sliceCount / deckGroups));
    for (let g = 0; g < deckGroups; g++) {
      const iStart = g * slicesPerGroup;
      const iEnd = Math.min(sliceCount, (g + 1) * slicesPerGroup);
      if (iStart >= iEnd) continue;
      const gs0 = sStart + (iStart / sliceCount) * totalSpan;
      const gs1 = sStart + (iEnd / sliceCount) * totalSpan;
      const gMidS = (gs0 + gs1) * 0.5;
      addItem(
        gMidS,
        platMidX,
        0.2,
        () => {
          for (let i = iStart; i < iEnd; i++) {
            const s0 = sStart + (i / sliceCount) * totalSpan;
            const s1 = sStart + ((i + 1) / sliceCount) * totalSpan;
            const fIn = cam.projectRaw(xTrackEdge, 0.38, s1);
            const fOut = cam.projectRaw(xOuterEdge, 0.38, s1);
            const nOut = cam.projectRaw(xOuterEdge, 0.38, s0);
            const nIn = cam.projectRaw(xTrackEdge, 0.38, s0);

            renderer.drawClippedQuad(
              ctx,
              cam,
              [fIn, fOut, nOut, nIn],
              renderer.shadeHex(i % 2 === 0 ? '#D4D8DD' : '#C9CED5', dayFactor),
              drawTileBorders ? 'rgba(100, 116, 139, 0.32)' : undefined,
              drawTileBorders ? 0.9 : 0
            );

            const curbOut = xTrackEdge + dirSign * 0.18;
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(xTrackEdge, 0.384, s1),
                cam.projectRaw(curbOut, 0.384, s1),
                cam.projectRaw(curbOut, 0.384, s0),
                cam.projectRaw(xTrackEdge, 0.384, s0),
              ],
              renderer.shadeHex('#E5E7EB', dayFactor)
            );
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                fIn,
                cam.projectRaw(xTrackEdge, 0.03, s1),
                cam.projectRaw(xTrackEdge, 0.03, s0),
                nIn,
              ],
              '#252C34'
            );

            const tacIn = xTrackEdge + dirSign * 0.28;
            const tacOut = xTrackEdge + dirSign * 0.72;
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(tacIn, 0.388, s1),
                cam.projectRaw(tacOut, 0.388, s1),
                cam.projectRaw(tacOut, 0.388, s0),
                cam.projectRaw(tacIn, 0.388, s0),
              ],
              renderer.shadeHex(i % 2 === 0 ? '#3F454C' : '#363C42', dayFactor),
              drawTileBorders ? 'rgba(30, 41, 59, 0.5)' : undefined,
              drawTileBorders ? 0.8 : 0
            );

            if (i >= 1 && i <= sliceCount - 2) {
              const wallIn = xOuterEdge - dirSign * 0.16;
              const wallOut = xOuterEdge + dirSign * 0.14;
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(wallIn, 0.72, s1),
                  cam.projectRaw(wallOut, 0.72, s1),
                  cam.projectRaw(wallOut, 0.72, s0),
                  cam.projectRaw(wallIn, 0.72, s0),
                ],
                renderer.shadeHex('#E4DFD6', dayFactor),
                drawTileBorders ? '#64748B' : undefined,
                drawTileBorders ? 0.7 : 0
              );
              renderer.drawClippedQuad4(
                ctx,
                cam,
                cam.projectRaw(wallIn, 0.38, s1),
                cam.projectRaw(wallIn, 0.72, s1),
                cam.projectRaw(wallIn, 0.72, s0),
                cam.projectRaw(wallIn, 0.38, s0),
                renderer.shadeHex('#9CA3AF', dayFactor)
              );
            }
          }
        },
        3.5
      );

      // Garde-corps du quai trié sur le bord extérieur
      if (sliceCount >= 3) {
        const railWallIn = xOuterEdge - dirSign * 0.16;
        addItem(
          gMidS,
          railWallIn,
          0.95,
          () => {
            ctx.strokeStyle = renderer.shadeHex('#374151', Math.max(0.65, dayFactor));
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            for (let i = Math.max(1, iStart); i < Math.min(sliceCount - 1, iEnd); i++) {
              const s0 = sStart + (i / sliceCount) * totalSpan;
              const s1 = sStart + ((i + 1) / sliceCount) * totalSpan;
              renderer.appendClippedLineToPath(
                ctx,
                cam,
                cam.projectRaw(railWallIn, 1.38, s0),
                cam.projectRaw(railWallIn, 1.38, s1)
              );
              if (platMidDist <= 130) {
                for (let b = 0; b < 3; b++) {
                  const sb = s0 + (b / 3) * (s1 - s0);
                  renderer.appendClippedLineToPath(
                    ctx,
                    cam,
                    cam.projectRaw(railWallIn, 0.72, sb),
                    cam.projectRaw(railWallIn, 1.38, sb)
                  );
                }
              }
            }
            ctx.stroke();

            ctx.strokeStyle = renderer.shadeHex('#4B5563', Math.max(0.65, dayFactor));
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            for (let i = Math.max(1, iStart); i < Math.min(sliceCount - 1, iEnd); i++) {
              const s0 = sStart + (i / sliceCount) * totalSpan;
              const s1 = sStart + ((i + 1) / sliceCount) * totalSpan;
              renderer.appendClippedLineToPath(
                ctx,
                cam,
                cam.projectRaw(railWallIn, 0.98, s0),
                cam.projectRaw(railWallIn, 0.98, s1)
              );
            }
            ctx.stroke();
          },
          0.3
        );
      }
    }

    // Symétrie centrale exacte sur les deux quais autour du centre géométrique de la station
    const shStart = isRightPlat ? sEnd - 35 : sStart + 12;
    const shEnd = isRightPlat ? sEnd - 12 : sStart + 35;
    const shBackX = xOuterEdge - dirSign * 0.44;
    const shFrontX = xTrackEdge + dirSign * 1.32;

    // (a) Grand Bloc Courbe Billetterie & Plan Réseau « Tickets - navigo » (symétrie centrale : début quai D vs fin quai G)
    const kioskS = isRightPlat ? sStart + 8.5 : sEnd - 8.5;
    const kioskBackX = xOuterEdge - dirSign * 0.25;
    const kioskFrontX = xOuterEdge - dirSign * 0.92;
    const faceX = kioskFrontX + dirSign * 0.32;
    addItem(kioskS, faceX, 1.6, () => {
      const kSpan = 4.6;
      const ks0 = kioskS - kSpan * 0.5;
      const ks1 = kioskS + kSpan * 0.5;
      const midS = kioskS;

      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(kioskBackX, 0.38, ks1 + 0.18),
          cam.projectRaw(kioskBackX, 2.98, ks1 + 0.18),
          cam.projectRaw(kioskBackX, 2.98, ks0 - 0.18),
          cam.projectRaw(kioskBackX, 0.38, ks0 - 0.18),
        ],
        renderer.shadeHex('#242A30', dayFactor),
        '#111827',
        1.2
      );
      for (const edgeS of [ks0 - 0.16, ks1 + 0.16]) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(kioskBackX, 0.38, edgeS),
            cam.projectRaw(kioskFrontX, 0.38, edgeS),
            cam.projectRaw(kioskFrontX, 2.92, edgeS),
            cam.projectRaw(kioskBackX, 2.98, edgeS),
          ],
          renderer.shadeHex('#262C33', dayFactor)
        );
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(kioskFrontX + dirSign * 0.04, 0.42, edgeS),
          cam.projectRaw(kioskFrontX + dirSign * 0.04, 2.9, edgeS),
          '#1D75D8',
          2.6
        );
      }
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(kioskBackX, 3.04, ks1 + 0.16),
          cam.projectRaw(kioskFrontX, 2.94, ks1 + 0.16),
          cam.projectRaw(kioskFrontX, 2.94, ks0 - 0.16),
          cam.projectRaw(kioskBackX, 3.04, ks0 - 0.16),
        ],
        renderer.shadeHex('#2B323A', dayFactor)
      );

      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX, 0.4, ks1),
          cam.projectRaw(faceX, 2.86, ks1),
          cam.projectRaw(faceX, 2.86, ks0),
          cam.projectRaw(faceX, 0.4, ks0),
        ],
        renderer.shadeHex('#E8E3E1', dayFactor),
        '#1D75D8',
        1.6
      );

      // Bandeau supérieur noir nom de station + panneau texturé sans superposition z-fighting
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.015, 2.5, ks1),
          cam.projectRaw(faceX - dirSign * 0.015, 2.86, ks1),
          cam.projectRaw(faceX - dirSign * 0.015, 2.86, ks0),
          cam.projectRaw(faceX - dirSign * 0.015, 2.5, ks0),
        ],
        '#14181D'
      );

      // Moitié Plan du réseau & Moitié Distributeur inversées en symétrie centrale entre quai droit et quai gauche
      const planA = isRightPlat ? ks0 + 0.18 : midS + 0.15;
      const planB = isRightPlat ? midS - 0.15 : ks1 - 0.18;
      const tktA = isRightPlat ? midS + 0.18 : ks0 + 0.12;
      const tktB = isRightPlat ? ks1 - 0.12 : midS - 0.18;

      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.03, 0.96, planB),
          cam.projectRaw(faceX - dirSign * 0.03, 2.34, planB),
          cam.projectRaw(faceX - dirSign * 0.03, 2.34, planA),
          cam.projectRaw(faceX - dirSign * 0.03, 0.96, planA),
        ],
        '#11161C'
      );
      const kEng = renderer.lastEngine;
      const kStations = kEng?.stations ?? [];
      const kPlanDist = Math.abs((planA + planB) * 0.5 - cam.camS);
      if (kStations.length > 0 && kPlanDist < 54) {
        const kCurIdx = Math.max(0, kStations.findIndex((x) => x.id === st.id));
        const kMapTex = getFullLineVerticalMapTexture(
          renderer,
          kEng?.lineId ?? 'T9',
          kStations,
          kCurIdx,
          192,
          288
        );
        renderer.drawTexturedQuadVertical(
          ctx,
          cam,
          kMapTex,
          faceX - dirSign * 0.048,
          planA + 0.25,
          planB - 0.2,
          1.06,
          2.24,
          kPlanDist > 24 ? 1 : 2
        );
      } else {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(faceX - dirSign * 0.045, 1.06, planB - 0.2),
            cam.projectRaw(faceX - dirSign * 0.045, 2.24, planB - 0.2),
            cam.projectRaw(faceX - dirSign * 0.045, 2.24, planA + 0.25),
            cam.projectRaw(faceX - dirSign * 0.045, 1.06, planA + 0.25),
          ],
          '#EFECE9'
        );
      }

      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.03, 2.1, tktB),
          cam.projectRaw(faceX - dirSign * 0.03, 2.46, tktB),
          cam.projectRaw(faceX - dirSign * 0.03, 2.46, tktA),
          cam.projectRaw(faceX - dirSign * 0.03, 2.1, tktA),
        ],
        '#553D8B'
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.03, 0.42, tktB - 0.03),
          cam.projectRaw(faceX - dirSign * 0.03, 1.25, tktB - 0.03),
          cam.projectRaw(faceX - dirSign * 0.03, 1.25, tktA + 0.02),
          cam.projectRaw(faceX - dirSign * 0.03, 0.42, tktA + 0.02),
        ],
        '#2D3238'
      );
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.03, 1.25, tktB - 0.03),
          cam.projectRaw(faceX - dirSign * 0.03, 2.08, tktB - 0.03),
          cam.projectRaw(faceX - dirSign * 0.03, 2.08, tktA + 0.02),
          cam.projectRaw(faceX - dirSign * 0.03, 1.25, tktA + 0.02),
        ],
        '#D1D5DB'
      );
      const scrA = isRightPlat ? midS + 0.48 : midS - 1.15;
      const scrB = isRightPlat ? midS + 1.15 : midS - 0.48;
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(faceX - dirSign * 0.055, 1.32, scrB),
          cam.projectRaw(faceX - dirSign * 0.055, 1.72, scrB),
          cam.projectRaw(faceX - dirSign * 0.055, 1.72, scrA),
          cam.projectRaw(faceX - dirSign * 0.055, 1.32, scrA),
        ],
        '#FEF9C3',
        '#334155',
        1.1
      );
      if (Math.abs(midS - cam.camS) <= 115) {
        renderer.drawTexturedQuadVertical(
          ctx,
          cam,
          renderer.getStationBannerTexture(st.name, destinationLabel),
          faceX - dirSign * 0.055,
          midS - 1.55,
          midS + 1.55,
          2.5,
          2.86,
          Math.abs(midS - cam.camS) > 45 ? 1 : 2
        );
      }
    });

    // (b) Grande Aubette / Abri T9 : fond vitré & arches latérales (séparés du toit pour éviter tout masquage du SIEL)
    addItem(
      (shStart + shEnd) * 0.5,
      shBackX,
      1.6,
      () => {
        for (const archS of [shStart, shEnd]) {
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(shBackX, 0.38, archS),
              cam.projectRaw(shBackX, 3.16, archS),
              cam.projectRaw(shFrontX + dirSign * 0.55, 2.98, archS),
              cam.projectRaw(shFrontX + dirSign * 0.55, 0.38, archS),
            ],
            renderer.shadeHex('#262D34', dayFactor),
            '#111827',
            1.2
          );
          const archOutS = archS === shStart ? archS - 0.32 : archS + 0.32;
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(shFrontX + dirSign * 0.55, 0.38, archS),
              cam.projectRaw(shFrontX + dirSign * 0.55, 2.98, archS),
              cam.projectRaw(shFrontX + dirSign * 0.55, 2.98, archOutS),
              cam.projectRaw(shFrontX + dirSign * 0.55, 0.38, archOutS),
            ],
            renderer.shadeHex('#1E242B', dayFactor)
          );
        }

        for (let k = 0; k < 4; k++) {
          const symK = isRightPlat ? k : 3 - k;
          const g0 = shStart + 0.4 + k * 5.55;
          const g1 = g0 + 5.25;
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(shBackX, 0.44, g1),
              cam.projectRaw(shBackX, 2.88, g1),
              cam.projectRaw(shBackX, 2.88, g0),
              cam.projectRaw(shBackX, 0.44, g0),
            ],
            'rgba(148, 197, 233, 0.16)',
            'rgba(71, 85, 105, 0.65)',
            1.1
          );
          renderer.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(shBackX - dirSign * 0.015, 1.56, g0 + 0.2),
            cam.projectRaw(shBackX - dirSign * 0.015, 1.56, g1 - 0.2),
            'rgba(248, 250, 252, 0.48)',
            2.0
          );
          // Bandeau noir supérieur (sous le panneau texturé, hauteurs disjointes)
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(shBackX - dirSign * 0.015, 2.48, g1),
              cam.projectRaw(shBackX - dirSign * 0.015, 2.9, g1),
              cam.projectRaw(shBackX - dirSign * 0.015, 2.9, g0),
              cam.projectRaw(shBackX - dirSign * 0.015, 2.48, g0),
            ],
            '#14181D'
          );
          if ((symK === 0 || symK === 2) && Math.abs((g0 + g1) * 0.5 - cam.camS) <= 115) {
            const gMid = (g0 + g1) * 0.5;
            renderer.drawTexturedQuadVertical(
              ctx,
              cam,
              renderer.getStationBannerTexture(st.name, destinationLabel),
              shBackX - dirSign * 0.055,
              gMid - 1.55,
              gMid + 1.55,
              2.49,
              2.89,
              Math.abs(gMid - cam.camS) > 45 ? 1 : 2
            );
          }
          // Affiches informatives voyageurs (horaires, tarifs, correspondances, sécurité) sous le bandeau supérieur
          if (symK === 1 || symK === 2) {
            const pEng = renderer.lastEngine;
            const pLineId = pEng?.lineId ?? 'T9';
            const posterMidS = (g0 + g1) * 0.5;
            const posterDist = Math.abs(posterMidS - cam.camS);
            if (posterDist < 52) {
              const posterTex =
                symK === 1
                  ? getStationInfoPosterTexture(renderer, pLineId)
                  : getStationSafetyPosterTexture(renderer, pLineId);
              renderer.drawTexturedQuadVertical(
                ctx,
                cam,
                posterTex,
                shBackX - dirSign * 0.055,
                g0 + 0.8,
                g1 - 0.8,
                0.9,
                2.32,
                posterDist > 24 ? 1 : 2
              );
            } else {
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(shBackX - dirSign * 0.05, 0.9, g1 - 0.8),
                  cam.projectRaw(shBackX - dirSign * 0.05, 2.32, g1 - 0.8),
                  cam.projectRaw(shBackX - dirSign * 0.05, 2.32, g0 + 0.8),
                  cam.projectRaw(shBackX - dirSign * 0.05, 0.9, g0 + 0.8),
                ],
                'rgba(241, 245, 249, 0.94)',
                '#1E293B',
                1.2
              );
            }
          }
        }
      },
      0.5
    );

    // Toiture vitrée & poutrelles découpées en 3 travées (évite de masquer le SIEL ou les rames)
    for (let rb = 0; rb < 3; rb++) {
      const k0 = rb * 2;
      const k1 = k0 + 2;
      const rbMidS = shStart + ((rb + 0.5) / 3) * (shEnd - shStart);
      addItem(
        rbMidS,
        (shBackX + shFrontX) * 0.5,
        3.28,
        () => {
          for (let k = k0; k < k1; k++) {
            const a0 = shStart + (k / 6) * (shEnd - shStart);
            const a1 = shStart + ((k + 1) / 6) * (shEnd - shStart);
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(shBackX, 3.16, a1),
                cam.projectRaw(shFrontX, 3.46, a1),
                cam.projectRaw(shFrontX, 3.46, a0),
                cam.projectRaw(shBackX, 3.16, a0),
              ],
              'rgba(186, 230, 253, 0.24)',
              'rgba(71, 85, 105, 0.85)',
              1.2
            );
          }
          const pEndIdx = rb === 2 ? k1 : k1 - 1;
          for (let p = k0; p <= pEndIdx; p++) {
            const sP = shStart + (p / 6) * (shEnd - shStart);
            const pb = cam.project(shBackX, 0.38, sP);
            const pt = cam.project(shBackX, 3.16, sP);
            const pf = cam.project(shFrontX, 3.46, sP);
            if (pb && pt) {
              ctx.strokeStyle = renderer.shadeHex('#374151', Math.max(0.65, dayFactor));
              ctx.lineWidth = Math.max(2, pb.scale * 0.12);
              ctx.beginPath();
              ctx.moveTo(pb.x, pb.y);
              ctx.lineTo(pt.x, pt.y);
              if (pf) ctx.lineTo(pf.x, pf.y);
              ctx.stroke();
            }
          }
          if (isNightLit) {
            const ls0 = shStart + (k0 / 6) * (shEnd - shStart) + (rb === 0 ? 0.4 : 0);
            const ls1 = shStart + (k1 / 6) * (shEnd - shStart) - (rb === 2 ? 0.4 : 0);
            renderer.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(shFrontX - dirSign * 0.35, 3.32, ls0),
              cam.projectRaw(shFrontX - dirSign * 0.35, 3.32, ls1),
              'rgba(254, 243, 199, 0.88)',
              2.2
            );
          }
        },
        0.75
      );
    }

    // (c) Bancs en pierre claire 3D avec socle intégrés le long de l'abri (symétriques et rehaussés)
    for (const benchS of [shStart + 4.5, shStart + 11.5, shStart + 18.5]) {
      const benchX = shBackX - dirSign * 0.5;
      addItem(benchS, benchX, 0.72, () => {
        renderer.drawWorldBox(
          ctx,
          cam,
          benchX - 0.22,
          benchX + 0.22,
          0.38,
          0.76,
          benchS - 1.45,
          benchS + 1.45,
          renderer.shadeHex('#94A3B8', dayFactor),
          renderer.shadeHex('#64748B', dayFactor),
          renderer.shadeHex('#94A3B8', dayFactor)
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          benchX - 0.32,
          benchX + 0.32,
          0.76,
          0.91,
          benchS - 1.7,
          benchS + 1.7,
          renderer.shadeHex('#BFB8AD', dayFactor),
          renderer.shadeHex('#A8A29E', dayFactor),
          renderer.shadeHex('#CFC8BE', dayFactor),
          '#64748B',
          0.9
        );
      });
    }

    // (d) Poubelles cylindriques sombres Vigipirate 3D aux extrémités de l'abri
    for (const binS of [shStart - 1.2, shEnd + 1.2]) {
      const binX = shBackX - dirSign * 0.92;
      addItem(binS, binX, 0.92, () => {
        renderer.drawWorldBox(
          ctx,
          cam,
          binX - 0.25,
          binX + 0.25,
          0.38,
          1.3,
          binS - 0.25,
          binS + 0.25,
          renderer.shadeHex('#262B31', dayFactor),
          renderer.shadeHex('#1A1E24', dayFactor),
          '#334155'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          binX - 0.26,
          binX + 0.26,
          1.3,
          1.44,
          binS - 0.26,
          binS + 0.26,
          '#94A3B8',
          '#64748B',
          '#CBD5E1'
        );
      });
    }

    // (d2) Valideurs Navigo IDFM sur pied bien visibles sur le quai T9 (entrées & abri)
    const platNavigoTex = renderer.getWorldSignTexture('PLAT_NAVIGO:T9', 128, 192, (c, cw, ch) => {
      c.fillStyle = '#0055A4';
      c.fillRect(0, 0, cw, ch);
      c.fillStyle = '#0B172A';
      c.beginPath();
      c.roundRect(10, 10, cw - 20, 48, 8);
      c.fill();
      c.fillStyle = '#22C55E';
      c.beginPath();
      c.roundRect(18, 20, cw - 36, 12, 6);
      c.fill();
      c.fillStyle = '#F8FAFC';
      c.font = '800 15px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.fillText('NAVIGO', cw * 0.5, 50);
      c.fillStyle = '#00A9E0';
      c.beginPath();
      c.roundRect(12, 70, cw - 24, 98, 16);
      c.fill();
      c.fillStyle = '#FFFFFF';
      c.beginPath();
      c.arc(cw * 0.5, 119, 30, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#0055A4';
      c.lineWidth = 4;
      for (const rad of [10, 17, 24]) {
        c.beginPath();
        c.arc(cw * 0.5, 121, rad, -Math.PI * 0.78, -Math.PI * 0.22);
        c.stroke();
      }
    });
    for (const valS of [sStart + 5.2, sEnd - 12.2]) {
      const valX = xOuterEdge - dirSign * 1.1;
      addItem(valS, valX, 1.0, () => {
        const vp = cam.project(valX, 1.25, valS);
        if (!vp || vp.scale * 0.35 < 1.1) return;
        renderer.drawWorldBox(
          ctx,
          cam,
          valX - 0.14,
          valX + 0.14,
          0.38,
          1.12,
          valS - 0.12,
          valS + 0.12,
          '#004282',
          '#0B2545',
          '#0077CC'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          valX - 0.21,
          valX + 0.21,
          1.12,
          1.66,
          valS - 0.14,
          valS + 0.14,
          '#0055A4',
          '#0B172A',
          '#38BDF8',
          '#00A9E0',
          0.8
        );
        const fS = cam.camS < valS ? valS - 0.146 : valS + 0.146;
        renderer.drawTexturedQuadCross(ctx, cam, platNavigoTex, fS, valX - 0.2, valX + 0.2, 1.14, 1.64, 1);
      });
    }

    // (d3) Automate de vente IDFM (DAT) + Panneau plan/horaires rétroéclairé (MUPI)
    const datS = isRightPlat ? shStart - 4.2 : shEnd + 4.2;
    const datX = shBackX - dirSign * 0.65;
    addItem(datS, datX, 1.4, () => {
      const dp = cam.project(datX, 1.4, datS);
      if (!dp || dp.scale * 0.55 < 1.3) return;
      renderer.drawWorldBox(
        ctx,
        cam,
        datX - 0.48,
        datX + 0.48,
        0.38,
        2.22,
        datS - 0.36,
        datS + 0.36,
        '#1E293B',
        '#0F172A',
        '#334155',
        '#475569',
        0.9
      );
      renderer.drawWorldBox(
        ctx,
        cam,
        datX - 0.52,
        datX + 0.52,
        2.22,
        2.4,
        datS - 0.46,
        datS + 0.46,
        '#0055A4',
        '#003B73',
        '#38BDF8'
      );
      const datTex = renderer.getWorldSignTexture('IDFM_DAT:T9', 160, 224, (c, cw, ch) => {
        c.fillStyle = '#0F172A';
        c.fillRect(0, 0, cw, ch);
        c.fillStyle = '#0055A4';
        c.fillRect(0, 0, cw, 38);
        c.fillStyle = '#FFFFFF';
        c.font = '800 18px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.fillText('BILLETS · NAVIGO', cw * 0.5, 25);
        c.fillStyle = '#38BDF8';
        c.beginPath();
        c.roundRect(18, 56, cw - 36, 78, 8);
        c.fill();
        c.fillStyle = '#0C4A6E';
        c.font = '700 14px "Outfit", sans-serif';
        c.fillText('ACHAT / RECHARGE', cw * 0.5, 98);
        c.fillStyle = '#334155';
        c.fillRect(24, 152, 52, 22);
        c.fillStyle = '#22C55E';
        c.fillRect(92, 152, 42, 12);
        c.fillStyle = '#020617';
        c.fillRect(24, 190, cw - 48, 22);
      });
      const dfS = cam.camS < datS ? datS - 0.366 : datS + 0.366;
      renderer.drawTexturedQuadCross(ctx, cam, datTex, dfS, datX - 0.46, datX + 0.46, 0.72, 2.18, 1);
    });

    const mupiS = isRightPlat ? shEnd + 4.4 : shStart - 4.4;
    const mupiX = shBackX - dirSign * 0.62;
    addItem(mupiS, mupiX, 1.5, () => {
      const mp = cam.project(mupiX, 1.5, mupiS);
      if (!mp || mp.scale * 0.6 < 1.2) return;
      renderer.drawWorldBox(
        ctx,
        cam,
        mupiX - 0.62,
        mupiX + 0.62,
        0.38,
        2.56,
        mupiS - 0.14,
        mupiS + 0.14,
        '#1E293B',
        '#0F172A',
        '#475569',
        '#64748B',
        0.9
      );
      const mupiDist = Math.abs(mupiS - cam.camS);
      if (mupiDist < 54) {
        const mEng = renderer.lastEngine;
        const mStations = mEng?.stations ?? [];
        const mCurIdx = Math.max(0, mStations.findIndex((x) => x.id === st.id));
        const mupiTex = getFullLineVerticalMapTexture(
          renderer,
          mEng?.lineId ?? 'T9',
          mStations.length > 0 ? mStations : [st],
          mCurIdx,
          192,
          288
        );
        const mfS = cam.camS < mupiS ? mupiS - 0.146 : mupiS + 0.146;
        renderer.drawTexturedQuadCross(ctx, cam, mupiTex, mfS, mupiX - 0.56, mupiX + 0.56, 0.72, 2.48, 1);
      }
    });

    // (e) Afficheur dynamique SIEL 3D suspendu au centre de chaque abri (double face & caisson épais)
    const sielS = (shStart + shEnd) * 0.5;
    const sielX = shFrontX - dirSign * 0.45;
    addItem(
      sielS,
      sielX,
      2.68,
      () => {
        const bCenter = cam.project(sielX, 2.68, sielS);
        if (!bCenter || bCenter.scale * 0.58 < 2) return;

        for (const ox of [-0.45, 0.45]) {
          renderer.drawWorldBox(
            ctx,
            cam,
            sielX + ox - 0.03,
            sielX + ox + 0.03,
            2.98,
            3.38,
            sielS - 0.03,
            sielS + 0.03,
            '#374151',
            '#1F2937',
            '#4B5563'
          );
        }

        const depthHalf = 0.11;
        renderer.drawWorldBox(
          ctx,
          cam,
          sielX - 0.9,
          sielX + 0.9,
          2.36,
          3.0,
          sielS - depthHalf,
          sielS + depthHalf,
          '#0B1117',
          '#1E293B',
          '#334155',
          '#475569',
          1.0
        );

        const sielFaceS = cam.camS < sielS ? sielS - depthHalf - 0.006 : sielS + depthHalf + 0.006;
        if (bCenter.rz > 140 || !sielInfo) {
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(sielX - 0.87, 2.39, sielFaceS),
              cam.projectRaw(sielX + 0.87, 2.39, sielFaceS),
              cam.projectRaw(sielX + 0.87, 2.97, sielFaceS),
              cam.projectRaw(sielX - 0.87, 2.97, sielFaceS),
            ],
            '#0F172A'
          );
          return;
        }

        const isTrack2Plat = xTrackEdge < -2;
        const platDest = isTrack2Plat
          ? (sielInfo.dir2Label ?? destinationLabel)
          : (sielInfo.dir1Label ?? destinationLabel);
        const platArrivals = (
          isTrack2Plat ? sielInfo.dir2Arrivals : sielInfo.dir1Arrivals
        )?.slice(0, 2) ?? [];

        const platEndOfService = isTrack2Plat
          ? Boolean(sielInfo.dir2EndOfService)
          : Boolean(sielInfo.dir1EndOfService);

        const sielTex = renderer.getSielBoardTexture(
          sielInfo.stationName,
          platDest,
          platArrivals,
          sielInfo.clockLabel ?? '08H00',
          sielInfo.lineDisruptionMessage ?? null,
          timeMs,
          Boolean(sielInfo.interruptedZone),
          platEndOfService,
          sielInfo.endOfServiceMessage ?? null
        );
        renderer.drawTexturedQuadCross(
          ctx,
          cam,
          sielTex,
          sielFaceS,
          sielX - 0.87,
          sielX + 0.87,
          2.39,
          2.97,
          2
        );
      },
      -0.3
    );

    // (f) Grand Totem vertical T9 Île-de-France Mobilités 3D (monolithe épais)
    const totemS = isRightPlat ? sEnd - 8.2 : sStart + 8.2;
    const totemX = xOuterEdge - dirSign * 0.62;
    addItem(totemS, totemX, 3.0, () => {
      const b = cam.project(totemX, 3.0, totemS);
      if (!b || b.scale * 0.52 < 1.2) return;
      const depthHalf = 0.16;
      renderer.drawWorldBox(
        ctx,
        cam,
        totemX - 0.26,
        totemX + 0.26,
        0.38,
        6.1,
        totemS - depthHalf,
        totemS + depthHalf,
        '#24333C',
        '#1A252C',
        '#334155'
      );
      const tex = renderer.getWorldSignTexture(`TOTEM:${dirSign}`, 64, 360, (c, w, h) => {
        c.fillStyle = '#24333C';
        c.fillRect(0, 0, w, h);
        c.fillStyle = '#38BDF8';
        c.fillRect(dirSign > 0 ? w * 0.64 : 0, h * 0.05, w * 0.34, h * 0.52);
        c.fillStyle = '#F8FAFC';
        c.fillRect(0, h * 0.76, w, h * 0.22);
        c.fillStyle = '#0F172A';
        c.font = '800 28px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('T9', w * 0.5, h * 0.87);
      });
      const totemFaceS = cam.camS < totemS ? totemS - depthHalf - 0.006 : totemS + depthHalf + 0.006;
      renderer.drawTexturedQuadCross(
        ctx,
        cam,
        tex,
        totemFaceS,
        totemX - 0.26,
        totemX + 0.26,
        0.38,
        6.1,
        1
      );
    });

    // (g) Voyageurs sur le quai : chacun trié individuellement en espace monde global
    const visibleCount = renderer.getVisiblePlatformPassengerCount(
      st,
      isActivePlayerPlatform,
      platformRole,
      returnBoardedDone,
      isOppositePlatform
    );

    for (let p = 0; p < visibleCount; p++) {
      const frac = visibleCount > 1 ? p / (visibleCount - 1) : 0.5;
      const pzBase = isRightPlat ? sStart + 3.5 + frac * 48 : sEnd - 3.5 - frac * 48;
      const pz = pzBase + ((p % 3) - 1) * 0.45;
      const px = xTrackEdge + dirSign * (0.90 + ((p * 37) % 14) * 0.15);
      addItem(pz, px, 1.1, () => {
        drawStandingPassenger3D(renderer, ctx, cam, px, pz, 0.34, p + st.order * 17 + (isRightPlat ? 0 : 7), timeMs, {
          rainIntensity,
          dayFactor,
        });
      });
    }

    // (h) Repère lumineux de précision d'arrêt "ARRÊT 45m" en 3D épaisse (symétrie centrale)
    if (Math.abs(cam.camS - st.s) < 155) {
      const stopMarkS = isRightPlat ? sEnd - 6 : sStart + 6;
      const stopMarkX = xTrackEdge + dirSign * 0.32;
      addItem(stopMarkS, stopMarkX, 1.4, () => {
        const pTop = cam.project(stopMarkX, 1.55, stopMarkS);
        if (!pTop || pTop.scale * 0.56 < 2) return;
        renderer.drawWorldBox(
          ctx,
          cam,
          stopMarkX - 0.035,
          stopMarkX + 0.035,
          0.34,
          1.4,
          stopMarkS - 0.035,
          stopMarkS + 0.035,
          '#FACC15',
          '#CA8A04',
          '#FEF08A'
        );
        const depthHalf = 0.04;
        renderer.drawWorldBox(
          ctx,
          cam,
          stopMarkX - 0.28,
          stopMarkX + 0.28,
          1.4,
          1.7,
          stopMarkS - depthHalf,
          stopMarkS + depthHalf,
          '#0B1117',
          '#1E293B',
          '#334155',
          '#FACC15',
          0.9
        );
        const tex45 = renderer.getWorldSignTexture('PLAT:45M', 160, 88, (c, w, h) => {
          c.fillStyle = '#0B1117';
          c.fillRect(0, 0, w, h);
          c.strokeStyle = '#FACC15';
          c.lineWidth = 7;
          c.strokeRect(3, 3, w - 6, h - 6);
          c.fillStyle = '#FACC15';
          c.font = '800 48px "JetBrains Mono", monospace';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText('45m', w * 0.5, h * 0.52);
        });
        const faceS = cam.camS < stopMarkS ? stopMarkS - depthHalf - 0.005 : stopMarkS + depthHalf + 0.005;
        renderer.drawTexturedQuadCross(
          ctx,
          cam,
          tex45,
          faceS,
          stopMarkX - 0.28,
          stopMarkX + 0.28,
          1.4,
          1.7,
          1
        );
      });
    }

    // (i) Grand panneau d'identification T9 texturé en 3D en bout de quai (symétrie centrale stricte)
    const signZ = isRightPlat ? sEnd - 3.6 : sStart + 3.6;
    const signX0 = xTrackEdge + dirSign * 0.38;
    const signX1 = xTrackEdge + dirSign * 2.98;
    addItem(signZ, (signX0 + signX1) * 0.5, 2.4, () => {
      for (const pxPost of [signX0 + dirSign * 0.25, signX1 - dirSign * 0.25]) {
        renderer.drawWorldBox(
          ctx,
          cam,
          pxPost - 0.045,
          pxPost + 0.045,
          0.38,
          2.42,
          signZ - 0.045,
          signZ + 0.045,
          '#374151',
          '#1F2937',
          '#4B5563'
        );
      }
      const depthHalf = 0.06;
      renderer.drawWorldBox(
        ctx,
        cam,
        Math.min(signX0, signX1),
        Math.max(signX0, signX1),
        2.38,
        2.94,
        signZ - depthHalf,
        signZ + depthHalf,
        '#0F172A',
        '#1E293B',
        '#334155'
      );
      const signFaceS = cam.camS < signZ ? signZ - depthHalf - 0.006 : signZ + depthHalf + 0.006;
      renderer.drawTexturedQuadCross(
        ctx,
        cam,
        renderer.getStationBannerTexture(st.name, destinationLabel),
        signFaceS,
        signX0,
        signX1,
        2.38,
        2.94,
        4
      );
    });
  }

export function getVisiblePlatformPassengerCountImpl(renderer: CabViewRenderer, st: RouteStation | undefined, isActivePlayerPlatform: boolean, platformRole: 'NORMAL' | 'ARRIVAL_ONLY' | 'TERMINUS_DEPARTURE', suppressWaiting: boolean, isOppositePlatform = false) : number {
    if (!st || suppressWaiting || platformRole === 'ARRIVAL_ONLY') {
      return 0;
    }
    const rawPassengers = Math.max(
      0,
      isOppositePlatform
        ? (st.oppositePlatformPassengers ?? 0)
        : (st.platformPassengers ?? 0)
    );
    const basePassengers =
      rawPassengers === 0
        ? 0
        : Math.min(
            36,
            Math.max(
              1,
              Math.round(rawPassengers <= 12 ? rawPassengers : 12 + (rawPassengers - 12) * 0.28)
            )
          );
    if (platformRole === 'TERMINUS_DEPARTURE') {
      return basePassengers;
    }
    if (isActivePlayerPlatform) {
      return basePassengers;
    }
    return basePassengers === 0 ? 0 : Math.max(1, Math.round(basePassengers * 0.55));
  }
