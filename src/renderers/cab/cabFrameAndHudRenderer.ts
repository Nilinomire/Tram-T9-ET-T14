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
    ctx.translate(swayX * 0.65, swayY * 0.65);

    const wiperActive = wiperLevel > 0 || wiperAngle > 0.02;
    const sweep = Math.sin(wiperAngle * Math.PI) * 1.18 - 0.56;
    const pivotBases = [width * 0.32, width * 0.68];
    const pivotY = height + 12;
    const bladeLen = height * 0.66;

    // 1. Mise à jour & rendu optimisé (batché) des gouttes d'eau sur le pare-brise
    if (rainIntensity > 0.08) {
      const activeCount = Math.min(
        renderer.glassDrops.length,
        Math.max(10, Math.round(renderer.glassDrops.length * (0.28 + rainIntensity * 0.72)))
      );

      const visibleDrops: { x: number; y: number; r: number; streak: number }[] = [];
      for (let i = 0; i < activeCount; i++) {
        const d = renderer.glassDrops[i];

        if (d.clearedAt > 0) {
          const elapsed = (timeMs - d.clearedAt) * 0.001;
          const regrowT = d.regrowDelay / Math.max(0.35, rainIntensity);
          if (elapsed >= regrowT) {
            d.clearedAt = 0;
            d.x = 0.04 + Math.random() * 0.92;
            d.y = 0.04 + Math.random() * 0.88;
            d.r = 1.2 + Math.random() * 2.9;
            d.streak = 0;
          }
          continue;
        }

        if (d.r > 2.05 || rainIntensity > 0.45) {
          const flowSpeed = (d.vy + speedKmh * 0.00055) * (0.45 + rainIntensity * 0.85);
          d.y += flowSpeed * dt;
          d.x += speedKmh > 18 ? (d.x - 0.5) * 0.018 * dt : 0;
          d.streak = Math.min(18, d.streak + flowSpeed * height * dt * 0.85);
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
            d.regrowDelay = 0.75 + Math.random() * 2.1;
            continue;
          }
        }

        visibleDrops.push({ x: dx, y: dy, r: d.r, streak: d.streak });
      }

      if (visibleDrops.length > 0) {
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.2)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (const vd of visibleDrops) {
          if (vd.streak > 1.5) {
            ctx.moveTo(vd.x, vd.y);
            ctx.lineTo(vd.x, Math.max(0, vd.y - vd.streak));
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

    // 2. Essuie-glaces doubles articulés Citadis 405
    if (wiperActive) {
      ctx.lineCap = 'round';
      for (const px of pivotBases) {
        const elbowX = px + Math.sin(sweep * 0.86) * (bladeLen * 0.42);
        const elbowY = pivotY - Math.cos(sweep * 0.86) * (bladeLen * 0.42);
        const tipX = px + Math.sin(sweep) * bladeLen;
        const tipY = pivotY - Math.cos(sweep) * bladeLen;

        // Sillage léger d'eau repoussée le long du balai
        if (rainIntensity > 0.2) {
          ctx.strokeStyle = `rgba(226, 232, 240, ${(rainIntensity * 0.14).toFixed(3)})`;
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.moveTo(elbowX, elbowY);
          ctx.lineTo(tipX, tipY);
          ctx.stroke();
        }

        // Bras métallique articulé
        ctx.strokeStyle = '#1E293B';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(px, pivotY);
        ctx.lineTo(elbowX, elbowY);
        ctx.stroke();

        // Lame caoutchouc principale
        ctx.strokeStyle = '#090D12';
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(elbowX, elbowY);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
      }
    }

    // Effets pare-brise Tram-Train T14 : buée / désembuage, flash d'arc DJ, plein phare
    const liveTram = renderer.lastEngine?.tram;
    if (liveTram) {
      const fog = liveTram.windshieldFog ?? 0;
      if (fog > 0.04) {
        const fogGrad = ctx.createLinearGradient(0, 0, 0, height);
        const topAlpha = Math.min(0.62, fog * 0.65);
        const bottomAlpha = liveTram.defoggerOn
          ? Math.max(0, fog * 0.14)
          : Math.min(0.54, fog * 0.52);
        fogGrad.addColorStop(0, `rgba(218, 232, 244, ${topAlpha.toFixed(3)})`);
        fogGrad.addColorStop(0.62, `rgba(208, 224, 240, ${(topAlpha * 0.72).toFixed(3)})`);
        fogGrad.addColorStop(1, `rgba(198, 218, 236, ${bottomAlpha.toFixed(3)})`);
        ctx.fillStyle = fogGrad;
        ctx.fillRect(0, 0, width, height);
      }
      if (liveTram.highBeamsOn) {
        const beamGrad = ctx.createRadialGradient(
          width * 0.5,
          height * 0.58,
          width * 0.02,
          width * 0.5,
          height * 0.58,
          width * 0.42
        );
        beamGrad.addColorStop(0, 'rgba(255, 252, 228, 0.24)');
        beamGrad.addColorStop(1, 'rgba(255, 252, 228, 0)');
        ctx.fillStyle = beamGrad;
        ctx.fillRect(0, 0, width, height);
      }
      const arc = liveTram.djArcFlashTimer ?? 0;
      if (arc > 0.02) {
        ctx.fillStyle = `rgba(125, 211, 252, ${Math.min(0.65, arc * 0.75).toFixed(3)})`;
        ctx.fillRect(0, 0, width, height);
      }
    }
    ctx.restore();
  }

export function drawCabFrameImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, width: number, height: number, powered: boolean, activeCab: 'A' | 'B', swayX = 0, swayY = 0, daylight = 1, damaged = false, rollRad = 0) {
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

    // Arche de pavillon supérieure arrondie & joint souple pare-brise
    ctx.fillStyle = '#0B1117';
    ctx.beginPath();
    ctx.moveTo(-width * 0.6, -height * 0.4);
    ctx.lineTo(width * 1.6, -height * 0.4);
    ctx.lineTo(width * 1.6, height * 0.04);
    ctx.quadraticCurveTo(width * 0.5, -height * 0.004, -width * 0.6, height * 0.04);
    ctx.closePath();
    ctx.fill();

    // Léger reflet du pupitre sur le bas du pare-brise la nuit / au crépuscule
    if (daylight < 0.65 && powered) {
      ctx.fillStyle = `rgba(148, 163, 184, ${((0.65 - daylight) * 0.055).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.85);
      ctx.quadraticCurveTo(width * 0.5, height * 0.82, width, height * 0.85);
      ctx.lineTo(width, height * 1.05);
      ctx.lineTo(0, height * 1.05);
      ctx.closePath();
      ctx.fill();
    }

    // Montants de pare-brise arrondis et profilés gauche & droite (avec courbures haut/bas panoramiques)
    const pTopL = width * 0.044;
    const pBotL = width * 0.022;
    ctx.fillStyle = '#0B1117';
    ctx.beginPath();
    ctx.moveTo(-width * 0.6, -height * 0.4);
    ctx.lineTo(width * 0.14, -height * 0.4);
    ctx.quadraticCurveTo(width * 0.085, height * 0.022, pTopL, height * 0.095);
    ctx.bezierCurveTo(width * 0.026, height * 0.36, width * 0.022, height * 0.7, pBotL, height * 0.91);
    ctx.quadraticCurveTo(width * 0.042, height * 0.97, width * 0.12, height * 1.18);
    ctx.lineTo(-width * 0.6, height * 1.4);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(71, 85, 105, 0.42)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(width * 0.115, height * 0.014);
    ctx.quadraticCurveTo(width * 0.062, height * 0.024, pTopL, height * 0.095);
    ctx.bezierCurveTo(width * 0.026, height * 0.36, width * 0.022, height * 0.7, pBotL, height * 0.91);
    ctx.stroke();

    const pTopR = width * 0.956;
    const pBotR = width * 0.978;
    ctx.fillStyle = '#0B1117';
    ctx.beginPath();
    ctx.moveTo(width * 1.6, -height * 0.4);
    ctx.lineTo(width * 0.86, -height * 0.4);
    ctx.quadraticCurveTo(width * 0.915, height * 0.022, pTopR, height * 0.095);
    ctx.bezierCurveTo(width * 0.974, height * 0.36, width * 0.978, height * 0.7, pBotR, height * 0.91);
    ctx.quadraticCurveTo(width * 0.958, height * 0.97, width * 0.88, height * 1.18);
    ctx.lineTo(width * 1.6, height * 1.4);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(width * 0.885, height * 0.014);
    ctx.quadraticCurveTo(width * 0.938, height * 0.024, pTopR, height * 0.095);
    ctx.bezierCurveTo(width * 0.974, height * 0.36, width * 0.978, height * 0.7, pBotR, height * 0.91);
    ctx.stroke();

    // Casquette inférieure de pupitre adoucie et arrondie (n'obstrue pas la voie, rejoint le pupitre bas)
    if (!renderer.cowlGradCache || renderer.cowlGradCacheH !== roundedH) {
      const cg = ctx.createLinearGradient(0, height * 0.92, 0, height * 1.08);
      cg.addColorStop(0, '#16202E');
      cg.addColorStop(0.45, '#0E1621');
      cg.addColorStop(1, '#080D14');
      renderer.cowlGradCache = cg;
      renderer.cowlGradCacheH = roundedH;
    }
    ctx.fillStyle = renderer.cowlGradCache;
    ctx.beginPath();
    ctx.moveTo(-width * 0.15, height * 1.12);
    ctx.lineTo(-width * 0.15, height * 0.95);
    ctx.quadraticCurveTo(width * 0.5, height * 0.918, width * 1.15, height * 0.95);
    ctx.lineTo(width * 1.15, height * 1.12);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(100, 116, 139, 0.36)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(width * 0.025, height * 0.946);
    ctx.quadraticCurveTo(width * 0.5, height * 0.918, width * 0.975, height * 0.946);
    ctx.stroke();

    // Rétroviseurs extérieurs profilés arrondis gauche & droite
    const mirrorW = Math.max(18, width * 0.028);
    const mirrorH = Math.max(36, height * 0.088);
    const mirrorY = height * 0.135;
    // Bras + coque gauche discrète
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(width * 0.028, mirrorY + mirrorH * 0.45);
    ctx.quadraticCurveTo(width * 0.015, mirrorY + mirrorH * 0.42, width * 0.006, mirrorY + mirrorH * 0.48);
    ctx.stroke();
    ctx.fillStyle = '#182230';
    ctx.beginPath();
    ctx.roundRect(width * 0.006, mirrorY, mirrorW * 0.82, mirrorH, 8);
    ctx.fill();
    // Bras + coque droite principale
    ctx.beginPath();
    ctx.moveTo(width * 0.968, mirrorY + mirrorH * 0.45);
    ctx.quadraticCurveTo(width * 0.978, mirrorY + mirrorH * 0.4, width * 0.988, mirrorY + mirrorH * 0.48);
    ctx.stroke();
    ctx.fillStyle = '#182230';
    ctx.beginPath();
    ctx.roundRect(width * 0.955, mirrorY, mirrorW, mirrorH, 9);
    ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.roundRect(width * 0.958, mirrorY + 4, mirrorW * 0.74, mirrorH - 8, 6);
    ctx.fill();

    // Discret badge cabine active en haut à gauche du pare-brise (stylisé Citadis Dualis sur T14)
    const isT14 = renderer.lastEngine?.lineId === 'T14';
    const liveT14 = isT14 ? renderer.lastEngine : null;
    const t14Volt = liveT14?.tram.voltageMode === '750V' ? '750V' : '25kV';
    const t14Code = liveT14?.t14MissionCode ?? 'T14-A';
    const djOff = Boolean(isT14 && liveT14?.tram.djTripped);
    const kvbWarn = Boolean(isT14 && liveT14?.tram.kvbWarning);
    const badgeW = isT14 ? 210 : 96;
    ctx.fillStyle =
      damaged || djOff
        ? 'rgba(127, 29, 29, 0.9)'
        : powered
          ? isT14
            ? 'rgba(10, 26, 46, 0.9)'
            : 'rgba(15, 23, 42, 0.65)'
          : 'rgba(127, 29, 29, 0.78)';
    ctx.beginPath();
    ctx.roundRect(width * 0.056, 12, badgeW, 22, 8);
    ctx.fill();
    if (isT14) {
      ctx.strokeStyle = damaged || djOff ? '#F87171' : kvbWarn ? '#FACC15' : '#00A88F';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
    ctx.fillStyle =
      damaged || djOff
        ? '#FECACA'
        : kvbWarn
          ? '#FEF08A'
          : powered
            ? isT14
              ? '#2DD4BF'
              : '#93C5FD'
            : '#FCA5A5';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lineTag = isT14 ? `${t14Code} · ${t14Volt}` : 'T9';
    ctx.fillText(
      damaged
        ? `${lineTag} · CAB ${activeCab} · CHOC`
        : djOff
          ? `${lineTag} · DJ OUVERT`
          : kvbWarn
            ? `${lineTag} · KVB !`
            : powered
              ? `${lineTag} · CABINE ${activeCab}`
              : `${lineTag} · CAB ${activeCab} · OFF`,
      width * 0.056 + badgeW * 0.5,
      23
    );

    // Repère "Épaule" côté droit (cabine T14) pour alignement d'arrêt au quai
    if (isT14 && liveT14) {
      const nextSt = liveT14.stations[liveT14.nextStationIndex];
      const stopRefS = nextSt
        ? activeCab === 'B'
          ? nextSt.s - 42
          : nextSt.s
        : null;
      const distStop = stopRefS !== null ? Math.abs(stopRefS - liveT14.tram.s) : 999;
      if (distStop <= 60) {
        const alignOk = distStop <= 2.5;
        const markerY = height * 0.66;
        const markerX = width * 0.915;
        ctx.strokeStyle = alignOk ? '#22C55E' : '#FACC15';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(markerX - 18, markerY);
        ctx.lineTo(markerX + 18, markerY);
        ctx.stroke();
        ctx.fillStyle = alignOk ? 'rgba(20, 83, 45, 0.88)' : 'rgba(15, 23, 42, 0.82)';
        ctx.beginPath();
        ctx.roundRect(markerX - 42, markerY - 22, 84, 18, 5);
        ctx.fill();
        ctx.fillStyle = alignOk ? '#86EFAC' : '#FEF08A';
        ctx.font = '700 9px "JetBrains Mono", monospace';
        ctx.fillText(alignOk ? 'ÉPAULE OK' : `ÉPAULE ${Math.round(distStop)}m`, markerX, markerY - 13);
      }
    }

    ctx.restore();
  }
