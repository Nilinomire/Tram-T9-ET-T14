/**
 * Rôle : Dessine la couche 2D de premier plan en cabine (pluie/neige sur pare-brise, essuie-glaces, montants, rétroviseurs extérieurs et effets lumineux/vignette).
 * Lit : renderer (CabViewRenderer), cam (Camera3D), engine (tram, weather, cabMotion), cabTypes, t14Renderer.
 * Modifie : Uniquement le contexte CanvasRenderingContext2D et les caches de rendu internes de renderer.
 * Ne doit pas : Modifier l'état de simulation dans engine ni déclencher de mises à jour React.
 */
import type { CabViewRenderer } from '../CabViewRenderer';
import { Camera3D, CameraOverride, CLOUD_PUFFS, NEAR_Z, ProjectedPoint, RainDrop } from './cabTypes';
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

export function drawPrecipitationImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, width: number, height: number, intensity: number, isSnow: boolean, speedKmh: number, timeMs: number, isMirrorView = false) {
    const count = Math.round(intensity * (isSnow ? 64 : 110) * (isMirrorView ? 0.45 : 1));
    const speedFactor = 1 + speedKmh * 0.045;
    ctx.save();
    if (isSnow) {
      ctx.fillStyle = 'rgba(241, 245, 249, 0.68)';
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const seed = i * 97.13;
        const depth = 0.6 + (i % 4) * 0.22;
        const x = ((seed * 13 + timeMs * 0.04 * speedFactor * depth) % (width + 90)) - 45;
        const y = ((seed * 29 + timeMs * 0.14 * speedFactor * depth) % (height + 50)) - 25;
        const rad = 1.5 + (i % 3) * 0.75;
        ctx.moveTo(x + rad, y);
        ctx.arc(x, y, rad, 0, Math.PI * 2);
      }
      ctx.fill();
    } else {
      for (let pass = 0; pass < 2; pass++) {
        const depthBase = pass === 0 ? 0.75 : 1.15;
        ctx.strokeStyle = `rgba(219, 234, 254, ${(0.18 + intensity * (pass === 0 ? 0.18 : 0.28)).toFixed(2)})`;
        ctx.lineWidth = pass === 0 ? 1.0 : 1.45;
        ctx.beginPath();
        for (let i = pass; i < count; i += 2) {
          const seed = i * 97.13;
          const depth = depthBase + (i % 3) * 0.12;
          const x = ((seed * 13 + timeMs * 0.21 * speedFactor * depth) % (width + 90)) - 45;
          const y = ((seed * 29 + timeMs * 0.96 * speedFactor * depth) % (height + 50)) - 25;
          const len = (13 + speedKmh * 0.24) * depth;
          const slant = (3.5 + speedKmh * 0.14) * depth;
          ctx.moveTo(x, y);
          ctx.lineTo(x - slant, y + len);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

export function drawWindshieldAndWipersImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, width: number, height: number, rainIntensity: number, wiperLevel: 0 | 1 | 2, wiperAngle: number, swayX = 0, swayY = 0, timeMs = 0, speedKmh = 0) {
    const dt =
      renderer.lastDropUpdateMs > 0
        ? Math.min(0.05, Math.max(0.001, (timeMs - renderer.lastDropUpdateMs) * 0.001))
        : 0.016;
    renderer.lastDropUpdateMs = timeMs;

    ctx.save();
    ctx.translate(swayX, swayY);

    const wiperActive = wiperLevel > 0 || wiperAngle > 0.02;
    const restAngle = -1.08;
    const sweep = wiperActive
      ? Math.sin(wiperAngle * Math.PI) * 1.56 + restAngle
      : restAngle;
    const pivotBases = [width * 0.435];
    const pivotY = height * 0.675;
    const bladeLen = height * 0.56;

    // 1. Mise à jour & rendu optimisé (batché) des gouttes d'eau sur le pare-brise
    if (rainIntensity > 0.08) {
      const activeCount = Math.min(
        renderer.glassDrops.length,
        Math.max(10, Math.round(renderer.glassDrops.length * (0.28 + rainIntensity * 0.72)))
      );

      const visibleDrops: { x: number; y: number; r: number; streak: number; vx: number; vy: number }[] = [];
      const highWind = speedKmh > 20;
      const windFactor = highWind ? Math.min(1, (speedKmh - 20) / 52) : 0;
      for (let i = 0; i < activeCount; i++) {
        const d = renderer.glassDrops[i];

        if (d.clearedAt > 0) {
          const elapsed = (timeMs - d.clearedAt) * 0.001;
          const regrowT = d.regrowDelay / Math.max(0.35, rainIntensity);
          if (elapsed >= regrowT) {
            d.clearedAt = 0;
            d.x = 0.04 + Math.random() * 0.92;
            d.y = 0.04 + Math.random() * 0.88;
            d.r = 1.1 + Math.random() * 2.8;
            d.streak = 0;
          }
          continue;
        }

        let dirX = 0;
        let dirY = -1;
        if (highWind) {
          // À haute vitesse, le vent plaque et étire les gouttes radialement vers le haut / les bords du pare-brise
          const ox = d.x - 0.5;
          const oy = d.y - 0.58;
          const mag = Math.max(0.18, Math.hypot(ox, oy));
          const radSpeed = (0.045 + windFactor * 0.42 + d.vy * 0.65) * (0.5 + rainIntensity * 0.7);
          const vx = (ox / mag) * radSpeed;
          const vy = (oy / mag - 0.35 * windFactor) * radSpeed;
          d.x += vx * dt;
          d.y += vy * dt;
          dirX = -vx;
          dirY = -vy;
          const dMag = Math.max(0.001, Math.hypot(dirX, dirY));
          dirX /= dMag;
          dirY /= dMag;
          d.streak = Math.min(52, d.streak + radSpeed * height * dt * (1.2 + windFactor * 1.4));
          if (d.y < 0.02 || d.y > 0.98 || d.x < 0.02 || d.x > 0.98) {
            d.x = 0.14 + Math.random() * 0.72;
            d.y = 0.22 + Math.random() * 0.64;
            d.streak = 0;
          }
        } else if (d.r > 2.05 || rainIntensity > 0.45) {
          const flowSpeed = (d.vy + speedKmh * 0.00055) * (0.45 + rainIntensity * 0.85);
          d.y += flowSpeed * dt;
          d.x += speedKmh > 10 ? (d.x - 0.5) * 0.015 * dt : 0;
          d.streak = Math.min(20, d.streak + flowSpeed * height * dt * 0.85);
          if (d.y > 0.99 || d.x < 0.02 || d.x > 0.98) {
            d.y = 0.03 + Math.random() * 0.14;
            d.x = 0.05 + Math.random() * 0.9;
            d.streak = 0;
          }
        }

        const dx = d.x * width;
        const dy = d.y * height;

        if (wiperActive) {
          let hitByBlade = false;
          for (const px of pivotBases) {
            const rx = dx - px;
            const ry = pivotY - dy;
            const dist = Math.hypot(rx, ry);
            if (dist >= height * 0.07 && dist <= bladeLen * 1.03) {
              const dropAngle = Math.atan2(rx, ry);
              if (Math.abs(dropAngle - sweep) < 0.16) {
                hitByBlade = true;
                break;
              }
            }
          }
          if (hitByBlade) {
            d.clearedAt = timeMs;
            d.streak = 0;
            d.regrowDelay = (highWind ? 0.42 : 0.75) + Math.random() * (highWind ? 1.1 : 2.1);
            continue;
          }
        }

        visibleDrops.push({ x: dx, y: dy, r: d.r, streak: d.streak, vx: dirX, vy: dirY });
      }

      if (visibleDrops.length > 0) {
        ctx.strokeStyle = highWind ? 'rgba(226, 232, 240, 0.28)' : 'rgba(203, 213, 225, 0.2)';
        ctx.lineWidth = highWind ? 1.35 : 1.2;
        ctx.beginPath();
        for (const vd of visibleDrops) {
          if (vd.streak > 1.5) {
            ctx.moveTo(vd.x, vd.y);
            ctx.lineTo(vd.x + vd.vx * vd.streak, vd.y + vd.vy * vd.streak);
          }
        }
        ctx.stroke();

        ctx.fillStyle = 'rgba(226, 232, 240, 0.34)';
        ctx.beginPath();
        for (const vd of visibleDrops) {
          ctx.moveTo(vd.x + vd.r, vd.y);
          ctx.arc(vd.x, vd.y, vd.r, 0, Math.PI * 2);
        }
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
        ctx.beginPath();
        for (const vd of visibleDrops) {
          const sr = Math.max(0.6, vd.r * 0.34);
          const sx = vd.x - vd.r * 0.28;
          const sy = vd.y - vd.r * 0.28;
          ctx.moveTo(sx + sr, sy);
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    }

    // 2. Essuie-glace central articulé Citadis / Dualis (toujours visible au repos sur le capot + balayage actif)
    const washerTimer = renderer.lastEngine?.tram.washerActiveTimer ?? 0;
    if (washerTimer > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.42)';
      ctx.lineWidth = 1.6;
      for (let j = 0; j < 7; j++) {
        const fan = -0.35 + j * 0.11;
        const sprayX = width * 0.435 + Math.sin(fan) * (height * 0.24);
        const sprayY = pivotY - Math.cos(fan) * (height * 0.24);
        ctx.beginPath();
        ctx.moveTo(width * 0.435, pivotY - 4);
        ctx.lineTo(sprayX, sprayY);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.lineCap = 'round';
    for (const px of pivotBases) {
      const elbowX = px + Math.sin(sweep * 0.88) * (bladeLen * 0.44);
      const elbowY = pivotY - Math.cos(sweep * 0.88) * (bladeLen * 0.44);
      const tipX = px + Math.sin(sweep) * bladeLen;
      const tipY = pivotY - Math.cos(sweep) * bladeLen;

      // Sillage léger d'eau repoussée le long du balai
      if (wiperActive && (rainIntensity > 0.2 || washerTimer > 0)) {
        ctx.strokeStyle = `rgba(226, 232, 240, ${(Math.max(rainIntensity, washerTimer > 0 ? 0.5 : 0) * 0.16).toFixed(3)})`;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(elbowX, elbowY);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
      }

      // Embase pivot sur la casquette du pupitre
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(px, pivotY, 4.5, 0, Math.PI * 2);
      ctx.fill();

      // Bras métallique articulé
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.moveTo(px, pivotY);
      ctx.lineTo(elbowX, elbowY);
      ctx.stroke();

      // Lame caoutchouc principale
      ctx.strokeStyle = '#090D12';
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.moveTo(elbowX, elbowY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
    }

    ctx.restore();
  }

export function drawCabFrameImpl(
  renderer: CabViewRenderer,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  powered: boolean,
  activeCab: 'A' | 'B',
  swayX = 0,
  swayY = 0,
  daylight = 1,
  damaged = false,
  rollRad = 0,
  tunnelFactor = 0,
  timeMs = 0
) {
    // Voile de mise hors tension quand le tram est éteint
    if (!powered) {
      ctx.fillStyle = 'rgba(5, 10, 18, 0.38)';
      ctx.fillRect(0, 0, width, height);
    }

    ctx.save();
    ctx.translate(swayX, swayY);
    const frameRoll = Math.max(-0.025, Math.min(0.025, rollRad * 0.24));
    if (Math.abs(frameRoll) > 0.0002) {
      ctx.translate(width * 0.5, height * 0.65);
      ctx.rotate(frameRoll);
      ctx.translate(-width * 0.5, -height * 0.65);
    }

    if (damaged) {
      // Pare-brise étoilé & trace d'impact vus depuis la cabine conducteur
      const cx = width * 0.42;
      const cy = height * 0.56;
      ctx.save();
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.72)';
      ctx.lineWidth = 2.1;
      const webAngles = [-2.7, -2.15, -1.6, -0.95, -0.35, 0.2, 0.75, 1.35, 1.95, 2.55];
      for (const ang of webAngles) {
        const midR = Math.min(width, height) * 0.24;
        const farR = Math.max(width, height) * 0.72;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(ang + 0.08) * midR, cy + Math.sin(ang + 0.08) * midR);
        ctx.lineTo(cx + Math.cos(ang - 0.05) * farR, cy + Math.sin(ang - 0.05) * farR);
        ctx.stroke();
      }
      for (const rRing of [36, 84, 158, 255]) {
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.42)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(cx, cy, rRing, 0.15, Math.PI * 1.82);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(15, 23, 42, 0.48)';
      ctx.beginPath();
      ctx.arc(cx, cy, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Visière pare-soleil supérieure arrondie + sérigraphie douce vitrage Citadis / Dualis
    const roundedH = Math.round(height);
    if (!renderer.visorGradCache || renderer.visorGradCacheH !== roundedH) {
      const vg = ctx.createLinearGradient(0, -height * 0.28, 0, height * 0.12);
      vg.addColorStop(0, 'rgba(7, 11, 16, 0.96)');
      vg.addColorStop(0.68, 'rgba(11, 17, 23, 0.42)');
      vg.addColorStop(1, 'rgba(7, 11, 16, 0)');
      renderer.visorGradCache = vg;
      renderer.visorGradCacheH = roundedH;
    }
    ctx.fillStyle = renderer.visorGradCache;
    ctx.beginPath();
    ctx.moveTo(-width * 0.6, -height * 0.4);
    ctx.lineTo(width * 1.6, -height * 0.4);
    ctx.lineTo(width * 1.6, height * 0.11);
    ctx.quadraticCurveTo(width * 0.5, height * 0.045, -width * 0.6, height * 0.11);
    ctx.closePath();
    ctx.fill();

    // Arche de pavillon supérieure arrondie + store pare-soleil gris anthracite avec poignée centrale
    ctx.fillStyle = '#0B1117';
    ctx.beginPath();
    ctx.moveTo(-width * 0.6, -height * 0.4);
    ctx.lineTo(width * 1.6, -height * 0.4);
    ctx.lineTo(width * 1.6, height * 0.045);
    ctx.quadraticCurveTo(width * 0.5, height * 0.015, -width * 0.6, height * 0.045);
    ctx.closePath();
    ctx.fill();

    // Barre rigide de store pare-soleil & poignée U centrale
    ctx.fillStyle = '#1F2937';
    ctx.fillRect(width * 0.09, height * 0.025, width * 0.82, 4);
    ctx.strokeStyle = '#090D12';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(width * 0.486, height * 0.026, width * 0.028, 10, 4);
    ctx.stroke();

    // Reflets subtils de nuit / sous tunnel : voyants du pupitre + image fantôme de la cabine & des voyageurs
    if (daylight < 0.68 && powered) {
      const nightRefl = Math.min(1, (0.68 - daylight) / 0.62);
      const eng = renderer.lastEngine;
      const tr = eng?.tram;
      const cabLightMult = tr?.cabLightLevel === 0 ? 0.35 : tr?.cabLightLevel === 2 ? 1.5 : 1.0;
      const saloonLightMult = tr?.saloonLightLevel === 0 ? 0.15 : tr?.saloonLightLevel === 1 ? 0.65 : 1.15;

      // 1. Reflet discret du pupitre sur la base du pare-brise (sans voiler les couleurs extérieures)
      ctx.fillStyle = `rgba(100, 116, 139, ${(nightRefl * 0.045 * cabLightMult).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.66);
      ctx.quadraticCurveTo(width * 0.5, height * 0.63, width, height * 0.66);
      ctx.lineTo(width, height * 1.05);
      ctx.lineTo(0, height * 1.05);
      ctx.closePath();
      ctx.fill();

      // 2. Reflets chromatiques des voyants du tableau de bord dans le pare-brise
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const baseReflY = height * 0.65;
      const lampSpecs: Array<{ rx: number; r: number; color: string; a: number }> = [
        { rx: 0.72, r: 34, color: eng?.lineId === 'T14' ? '45, 212, 191' : '56, 189, 248', a: 0.095 },
        {
          rx: 0.48,
          r: 24,
          color: (tr?.throttleCommand ?? 0) > 0.08
            ? '52, 211, 153'
            : (tr?.throttleCommand ?? 0) < -0.08
              ? '251, 191, 36'
              : '96, 165, 250',
          a: 0.11,
        },
        {
          rx: 0.24,
          r: 26,
          color: tr?.isEmergencyBrake
            ? '239, 68, 68'
            : tr && tr.doorState !== 'CLOSED'
              ? '251, 146, 60'
              : '52, 211, 153',
          a: tr?.isEmergencyBrake || (tr && tr.doorState !== 'CLOSED') ? 0.14 : 0.075,
        },
      ];
      for (const ls of lampSpecs) {
        const lx = width * ls.rx;
        const g = ctx.createRadialGradient(lx, baseReflY, 2, lx, baseReflY, ls.r * 1.9);
        g.addColorStop(0, `rgba(${ls.color}, ${(ls.a * nightRefl * cabLightMult).toFixed(3)})`);
        g.addColorStop(1, `rgba(${ls.color}, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(lx, baseReflY, ls.r * 2.1, ls.r * 0.72, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 3. Reflet très léger des néons de plafond & des silhouettes voyageurs derrière la cloison vitrée
      const shimmer = 0.88 + 0.12 * Math.sin(timeMs * 0.004);
      const paxCount = tr?.passengerCount ?? 0;
      const interiorAlpha = (0.042 + Math.min(0.055, paxCount * 0.00028)) * nightRefl * shimmer * saloonLightMult;
      if (interiorAlpha > 0.015) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.fillStyle = `rgba(254, 240, 199, ${(interiorAlpha * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.roundRect(width * 0.24, height * 0.12, width * 0.17, 4, 2);
        ctx.roundRect(width * 0.59, height * 0.12, width * 0.17, 4, 2);
        ctx.fill();
        ctx.fillStyle = `rgba(254, 243, 199, ${(interiorAlpha * 0.48).toFixed(3)})`;
        ctx.beginPath();
        ctx.roundRect(width * 0.28, height * 0.22, width * 0.13, 3, 1.5);
        ctx.roundRect(width * 0.59, height * 0.22, width * 0.13, 3, 1.5);
        ctx.fill();
        ctx.strokeStyle = `rgba(203, 213, 225, ${(interiorAlpha * 0.55).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(width * 0.17, height * 0.12);
        ctx.lineTo(width * 0.14, height * 0.72);
        ctx.moveTo(width * 0.83, height * 0.12);
        ctx.lineTo(width * 0.86, height * 0.72);
        ctx.stroke();
        ctx.restore();

        const silhouetteCount = Math.min(5, Math.floor(paxCount / 22));
        if (silhouetteCount > 0) {
          ctx.save();
          ctx.fillStyle = `rgba(148, 163, 184, ${(interiorAlpha * 0.42).toFixed(3)})`;
          for (let i = 0; i < silhouetteCount; i++) {
            const side = i % 2 === 0 ? -1 : 1;
            const slot = Math.floor(i / 2);
            const sx = width * (0.5 + side * (0.28 + slot * 0.065));
            const sy = height * (0.52 + (slot % 2) * 0.03);
            ctx.beginPath();
            ctx.arc(sx, sy - 20, 8, 0, Math.PI * 2);
            ctx.ellipse(sx, sy + 12, 13, 24, 0, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      }
    }

    // Montants de pare-brise fins et profilés : vitres latérales 100 % ouvertes sur l'extérieur (aucun bord noir massif)
    // Montant A gauche (incliné vers l'intérieur du pavillon, bordure joint caoutchouc + arête métallique)
    const lpTopIn = width * 0.145;
    const lpTopOut = width * 0.105;
    const lpBotIn = width * 0.068;
    const lpBotOut = width * 0.018;
    const lpBaseY = height * 1.12;

    const leftPillarGrad = ctx.createLinearGradient(lpTopOut, 0, lpTopIn, 0);
    leftPillarGrad.addColorStop(0, '#101824');
    leftPillarGrad.addColorStop(0.55, '#1D293B');
    leftPillarGrad.addColorStop(1, '#0A1019');
    ctx.fillStyle = leftPillarGrad;
    ctx.beginPath();
    ctx.moveTo(lpTopOut, -height * 0.35);
    ctx.lineTo(lpTopIn, -height * 0.35);
    ctx.lineTo(lpBotIn, lpBaseY);
    ctx.lineTo(lpBotOut, lpBaseY);
    ctx.closePath();
    ctx.fill();

    // Joint vitrage & reflet intérieur du montant gauche
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.5)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(lpTopIn - 2, height * 0.025);
    ctx.lineTo(lpBotIn - 2, lpBaseY);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(lpTopOut + 1, height * 0.025);
    ctx.lineTo(lpBotOut + 1, lpBaseY);
    ctx.stroke();

    // Montant A droit symétrique
    const rpTopIn = width * 0.855;
    const rpTopOut = width * 0.895;
    const rpBotIn = width * 0.932;
    const rpBotOut = width * 0.982;

    const rightPillarGrad = ctx.createLinearGradient(rpTopIn, 0, rpTopOut, 0);
    rightPillarGrad.addColorStop(0, '#0A1019');
    rightPillarGrad.addColorStop(0.45, '#1D293B');
    rightPillarGrad.addColorStop(1, '#101824');
    ctx.fillStyle = rightPillarGrad;
    ctx.beginPath();
    ctx.moveTo(rpTopIn, -height * 0.35);
    ctx.lineTo(rpTopOut, -height * 0.35);
    ctx.lineTo(rpBotOut, lpBaseY);
    ctx.lineTo(rpBotIn, lpBaseY);
    ctx.closePath();
    ctx.fill();

    // Joint vitrage & reflet intérieur du montant droit
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.5)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(rpTopIn + 2, height * 0.025);
    ctx.lineTo(rpBotIn + 2, lpBaseY);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(rpTopOut - 1, height * 0.025);
    ctx.lineTo(rpBotOut - 1, lpBaseY);
    ctx.stroke();

    // Fin cadre vitre latérale supérieure (jonction pavillon <-> vitres de côté)
    ctx.fillStyle = '#0F1724';
    ctx.fillRect(-width * 0.5, -height * 0.35, width * 2.0, height * 0.375);

    // Rétroviseurs extérieurs profilés montés hors des montants A fins
    const mirrorW = Math.max(18, width * 0.025);
    const mirrorH = Math.max(36, height * 0.085);
    const mirrorY = height * 0.16;
    // Bras + coque gauche
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(width * 0.102, mirrorY + mirrorH * 0.45);
    ctx.quadraticCurveTo(width * 0.06, mirrorY + mirrorH * 0.42, width * 0.032, mirrorY + mirrorH * 0.48);
    ctx.stroke();
    ctx.fillStyle = '#182230';
    ctx.beginPath();
    ctx.roundRect(width * 0.015, mirrorY, mirrorW * 0.85, mirrorH, 8);
    ctx.fill();
    // Bras + coque droite
    ctx.beginPath();
    ctx.moveTo(width * 0.898, mirrorY + mirrorH * 0.45);
    ctx.quadraticCurveTo(width * 0.94, mirrorY + mirrorH * 0.4, width * 0.968, mirrorY + mirrorH * 0.48);
    ctx.stroke();
    ctx.fillStyle = '#182230';
    ctx.beginPath();
    ctx.roundRect(width * 0.96, mirrorY, mirrorW * 0.9, mirrorH, 9);
    ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.roundRect(width * 0.962, mirrorY + 4, mirrorW * 0.68, mirrorH - 8, 6);
    ctx.fill();

    // Discret badge cabine active en haut à gauche du pare-brise (dégagé du montant incliné)
    const isT14 = renderer.lastEngine?.lineId === 'T14';
    const liveT14 = isT14 ? renderer.lastEngine : null;
    const t14Code = liveT14?.t14MissionCode ?? 'T14-A';
    const badgeW = isT14 ? 148 : 96;
    const badgeX = width * 0.158;
    ctx.fillStyle =
      damaged
        ? 'rgba(127, 29, 29, 0.9)'
        : powered
          ? isT14
            ? 'rgba(10, 26, 46, 0.88)'
            : 'rgba(15, 23, 42, 0.68)'
          : 'rgba(127, 29, 29, 0.78)';
    ctx.beginPath();
    ctx.roundRect(badgeX, 14, badgeW, 22, 8);
    ctx.fill();
    if (isT14) {
      ctx.strokeStyle = damaged ? '#F87171' : '#00A88F';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
    ctx.fillStyle =
      damaged
        ? '#FECACA'
        : powered
          ? isT14
            ? '#2DD4BF'
            : '#93C5FD'
          : '#FCA5A5';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lineTag = isT14 ? t14Code : 'T9';
    const inTunnelBadge = tunnelFactor >= 0.45;
    ctx.fillText(
      damaged
        ? `${lineTag} · CAB ${activeCab} · CHOC`
        : !powered
          ? `${lineTag} · CAB ${activeCab} · OFF`
          : inTunnelBadge
            ? `${lineTag} · CAB ${activeCab} · TUNNEL`
            : `${lineTag} · CABINE ${activeCab}`,
      badgeX + badgeW * 0.5,
      25
    );

    ctx.restore();
  }
