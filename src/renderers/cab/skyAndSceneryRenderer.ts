/**
 * Rôle : Dessine le ciel, les nuages volumétriques, le soleil/lune/étoiles, les tranches de décor urbain et les terminus remarquables (dont Aéroport d'Orly reconstruit).
 * Lit : renderer (CabViewRenderer), cam (Camera3D), engine (météo, heure, stations, segments), cabTypes, t9LineData, t14Renderer.
 * Modifie : Uniquement le contexte CanvasRenderingContext2D et le tableau items (tri de profondeur).
 * Ne doit pas : Modifier l'état de simulation, coder en dur des positions de station hors RouteStation, ni appeler React.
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

export function drawGroundRainSplashesImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, rainIntensity: number, timeMs: number, dayFactor: number) {
    const count = Math.round(rainIntensity * 26);
    const tSec = timeMs * 0.001;
    const baseAlpha = (rainIntensity * (0.24 + dayFactor * 0.18)).toFixed(2);
    ctx.save();
    ctx.strokeStyle = `rgba(226, 232, 240, ${baseAlpha})`;
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const life = (tSec * 2.8 + i * 0.37) % 1;
      const bucket = Math.floor(tSec * 2.8 + i * 0.37);
      const dz = 2.5 + (((i * 73 + bucket * 41) % 320) / 10);
      const wx = -12 + (((i * 59 + bucket * 97) % 240) / 10);
      const ws = cam.camS + dz;
      const p = cam.project(wx, 0.04, ws);
      if (!p) continue;
      const rx = Math.max(0.9, p.scale * (0.04 + life * 0.12));
      const ry = Math.max(0.4, rx * 0.32);
      ctx.moveTo(p.x + rx, p.y);
      ctx.ellipse(p.x, p.y, rx, ry, 0, 0, Math.PI * 2);
    }
    ctx.stroke();
    ctx.restore();
  }

export function projectSkyPointImpl(renderer: CabViewRenderer, cam: Camera3D, azWorld: number, elWorld: number) : { x: number; y: number; scale: number; rz: number } | null {
    const dAz = azWorld - cam.yaw;
    const cosEl = Math.cos(elWorld);
    const sinEl = Math.sin(elWorld);
    const rz0 = Math.cos(dAz) * cosEl;
    const rx = Math.sin(dAz) * cosEl;
    const ry = sinEl * cam.cosPitch - rz0 * cam.sinPitch;
    const rz = rz0 * cam.cosPitch + sinEl * cam.sinPitch;
    if (rz <= 0.06) return null;
    const scale = cam.focal / rz;
    return {
      x: cam.centerX + rx * scale,
      y: cam.centerY - ry * scale,
      scale,
      rz,
    };
  }

export function drawSkyImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, width: number, height: number, activeWeather: string, timeMs: number, hourDecimal: number, tod: {
      daylight: number;
      twilight: number;
      nightAmount: number;
      dayFactor: number;
      isDawn: boolean;
      goldenHour?: number;
    }, stormFlashIntensity = 0, orlyPlaneProgress = -1, rainIntensity = 0, fogIntensity = 0, frostIntensity = 0, isMirrorView = false, isT14Line = false) {
    const skyTopY = -260;
    const hSky = Math.min(height + 260, Math.max(skyTopY + 4, cam.horizonY + 4));
    const gradTop = Math.min(skyTopY, cam.horizonY - cam.focal * 0.92);
    const overcast = Math.max(
      rainIntensity * 0.88,
      fogIntensity * 0.72,
      activeWeather === 'STORM' ? 0.95 : activeWeather === 'LIGHT_RAIN' ? 0.68 : 0
    );
    const skyKey = `${Math.round(gradTop)}|${Math.round(hSky)}|${activeWeather}|${tod.nightAmount > 0.72 ? 'N' : tod.twilight > 0.22 ? (tod.isDawn ? 'D' : 'E') : 'DAY'}|${Math.round(overcast * 10)}|${Math.round(fogIntensity * 5)}|${Math.round(frostIntensity * 5)}`;
    let grad = renderer.skyGradCache;
    if (!grad || renderer.skyGradCacheKey !== skyKey) {
      grad = ctx.createLinearGradient(0, gradTop, 0, Math.max(gradTop + 40, cam.horizonY + 4));
      if (tod.nightAmount > 0.72) {
        grad.addColorStop(0, '#020617');
        grad.addColorStop(0.58, activeWeather === 'FOG' ? '#1E293B' : '#081124');
        grad.addColorStop(1, activeWeather === 'STORM' ? '#0F172A' : '#1E253D');
      } else if (tod.twilight > 0.22) {
        if (tod.isDawn) {
          grad.addColorStop(0, overcast > 0.5 ? '#263147' : '#182B54');
          grad.addColorStop(0.45, overcast > 0.5 ? '#554E68' : '#7D5A82');
          grad.addColorStop(0.78, overcast > 0.5 ? '#7E656B' : '#E2856E');
          grad.addColorStop(1, overcast > 0.5 ? '#64748B' : '#FCD38D');
        } else {
          grad.addColorStop(0, overcast > 0.5 ? '#1B2236' : '#161B4D');
          grad.addColorStop(0.45, overcast > 0.5 ? '#4C3B58' : '#8A245C');
          grad.addColorStop(0.78, overcast > 0.5 ? '#6E4B49' : '#DF5E34');
          grad.addColorStop(1, overcast > 0.5 ? '#475569' : '#FDBA74');
        }
      } else if (activeWeather === 'STORM' || rainIntensity > 0.72) {
        grad.addColorStop(0, '#0C1423');
        grad.addColorStop(0.55, '#1F2C3D');
        grad.addColorStop(1, '#3B4A5E');
      } else if (activeWeather === 'LIGHT_RAIN' || rainIntensity > 0.28) {
        grad.addColorStop(0, '#2C3D53');
        grad.addColorStop(0.55, '#4A5E76');
        grad.addColorStop(1, '#71859D');
      } else if (activeWeather === 'FOG' || fogIntensity > 0.5) {
        grad.addColorStop(0, '#64748B');
        grad.addColorStop(0.6, '#94A3B8');
        grad.addColorStop(1, '#CBD5E1');
      } else if (activeWeather === 'ICE' || frostIntensity > 0.5) {
        grad.addColorStop(0, '#3C516A');
        grad.addColorStop(0.55, '#829CB5');
        grad.addColorStop(1, '#D7E3EE');
      } else {
        grad.addColorStop(0, '#0E3F96');
        grad.addColorStop(0.52, '#2B78D4');
        grad.addColorStop(0.86, '#87C4F8');
        grad.addColorStop(1, '#C9E7FE');
      }
      renderer.skyGradCache = grad;
      renderer.skyGradCacheKey = skyKey;
    }
    ctx.fillStyle = grad;
    ctx.fillRect(-260, skyTopY, width + 520, hSky - skyTopY);

    ctx.save();
    ctx.beginPath();
    ctx.rect(-260, skyTopY, width + 520, hSky - skyTopY);
    ctx.clip();

    // 1a. Étoiles scintillantes & Lune ancrées dans le ciel monde (azimut & élévation fixes)
    const skyClarity = Math.max(0.08, 1 - overcast * 0.92);
    if (tod.nightAmount > 0.35) {
      const starAlphaBase = Math.min(1, (tod.nightAmount - 0.3) * 1.45) * skyClarity;
      if (!isMirrorView && starAlphaBase > 0.04) {
        for (let i = 0; i < 160; i++) {
          const az = ((i * 2.399963) % (Math.PI * 2));
          const el = 0.045 + (((i * 37 + 13) % 100) / 100) * 0.92;
          const sp = renderer.projectSkyPoint(cam, az, el);
          if (!sp || sp.x < -20 || sp.x > width + 20 || sp.y < -120 || sp.y > hSky) continue;
          const horizonFade = Math.min(1, el / 0.22);
          const twinkle = 0.58 + 0.42 * Math.sin(timeMs * (0.0018 + (i % 5) * 0.0007) + i * 2.1);
          const alpha = starAlphaBase * horizonFade * twinkle;
          if (alpha <= 0.03) continue;
          const tint = i % 7 === 0 ? '191, 219, 254' : i % 11 === 0 ? '254, 240, 138' : '241, 245, 249';
          const sz = i % 9 === 0 ? 2.1 : i % 3 === 0 ? 1.5 : 1.1;
          ctx.fillStyle = `rgba(${tint}, ${alpha.toFixed(3)})`;
          ctx.fillRect(sp.x, sp.y, sz, sz);
        }
      }

      // Lune réaliste ancrée dans l'espace monde
      const nightHours = hourDecimal >= 18 ? hourDecimal - 18 : hourDecimal + 6;
      const moonProgress = Math.max(0.08, Math.min(0.92, nightHours / 13));
      const moonAz = -1.25 + moonProgress * 2.5;
      const moonEl = 0.09 + Math.sin(moonProgress * Math.PI) * 0.44;
      const moonP = renderer.projectSkyPoint(cam, moonAz, moonEl);
      const moonVis = Math.min(1, (tod.nightAmount - 0.35) * 1.55) * Math.max(0.15, skyClarity);

      if (moonP && moonVis > 0.06) {
        const moonR = Math.max(8, moonP.scale * 0.024);
        ctx.save();
        ctx.translate(moonP.x, moonP.y);
        const mKey = `${Math.round(moonR)}_${Math.round(moonVis * 20)}`;
        if (!renderer.moonHaloCache || renderer.moonHaloCacheKey !== mKey) {
          const moonHalo = ctx.createRadialGradient(0, 0, moonR * 0.6, 0, 0, moonR * 5.2);
          moonHalo.addColorStop(0, `rgba(226, 232, 240, ${(0.34 * moonVis).toFixed(3)})`);
          moonHalo.addColorStop(0.4, `rgba(148, 163, 184, ${(0.12 * moonVis).toFixed(3)})`);
          moonHalo.addColorStop(1, 'rgba(148, 163, 184, 0)');
          renderer.moonHaloCache = moonHalo;
          renderer.moonHaloCacheKey = mKey;
        }
        ctx.fillStyle = renderer.moonHaloCache;
        ctx.beginPath();
        ctx.arc(0, 0, moonR * 5.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(0, 0, moonR, 0, Math.PI * 2);
        ctx.clip();

        ctx.fillStyle = `rgba(241, 245, 249, ${(0.95 * moonVis).toFixed(3)})`;
        ctx.fillRect(-moonR, -moonR, moonR * 2, moonR * 2);

        ctx.fillStyle = `rgba(148, 163, 184, ${(0.34 * moonVis).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(-moonR * 0.25, -moonR * 0.18, moonR * 0.34, 0, Math.PI * 2);
        ctx.arc(moonR * 0.18, moonR * 0.12, moonR * 0.28, 0, Math.PI * 2);
        ctx.arc(-moonR * 0.05, moonR * 0.36, moonR * 0.22, 0, Math.PI * 2);
        ctx.fill();

        if (!renderer.moonShadowCache || renderer.moonShadowCacheKey !== mKey) {
          const moonShadow = ctx.createRadialGradient(
            -moonR * 0.35,
            -moonR * 0.25,
            moonR * 0.2,
            moonR * 0.15,
            moonR * 0.1,
            moonR * 1.25
          );
          moonShadow.addColorStop(0, 'rgba(255, 255, 255, 0)');
          moonShadow.addColorStop(1, `rgba(15, 23, 42, ${(0.48 * moonVis).toFixed(3)})`);
          renderer.moonShadowCache = moonShadow;
          renderer.moonShadowCacheKey = mKey;
        }
        ctx.fillStyle = renderer.moonShadowCache;
        ctx.fillRect(-moonR, -moonR, moonR * 2, moonR * 2);
        ctx.restore();
      }
    }

    // 1b. Soleil ancré dans l'espace monde (azimut & élévation selon l'heure)
    const sunProgress = Math.max(0, Math.min(1, (hourDecimal - 5.35) / 14.8));
    const sunAz = -1.35 + sunProgress * 2.7;
    const sunEl = 0.03 + Math.sin(sunProgress * Math.PI) * 0.56;
    const sunElevation = Math.sin(sunProgress * Math.PI);
    const sunP = renderer.projectSkyPoint(cam, sunAz, sunEl);
    const sunVisible = tod.daylight > 0.04 || tod.twilight > 0.2;

    if (sunP && sunVisible && hourDecimal >= 5.2 && hourDecimal <= 20.5) {
      const sunStrength = Math.max(0.12, 1 - overcast * 0.85) * Math.min(1, tod.daylight + tod.twilight * 0.55);
      const lowSun = 1 - sunElevation;
      const coreR = Math.max(8, sunP.scale * (0.02 + lowSun * 0.009));
      const outerR = Math.max(coreR * 8, sunP.scale * (0.28 + lowSun * 0.14));
      const isWarmSun = lowSun > 0.48 || tod.twilight > 0.25 ? 1 : 0;
      const sKey = `${Math.round(outerR)}_${isWarmSun}_${Math.round(sunStrength * 20)}`;
      if (!renderer.sunGradCache || renderer.sunGradCacheKey !== sKey) {
        const sunGrad = ctx.createRadialGradient(0, 0, coreR * 0.3, 0, 0, outerR);
        if (isWarmSun) {
          sunGrad.addColorStop(0, `rgba(255, 247, 214, ${(0.9 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(0.14, `rgba(253, 186, 116, ${(0.58 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(0.45, `rgba(251, 146, 60, ${(0.22 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
        } else {
          sunGrad.addColorStop(0, `rgba(255, 253, 240, ${(0.88 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(0.16, `rgba(254, 240, 138, ${(0.42 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(0.48, `rgba(254, 249, 195, ${(0.14 * sunStrength).toFixed(3)})`);
          sunGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        }
        renderer.sunGradCache = sunGrad;
        renderer.sunGradCacheKey = sKey;
      }
      ctx.save();
      ctx.translate(sunP.x, sunP.y);
      ctx.fillStyle = renderer.sunGradCache;
      ctx.beginPath();
      ctx.arc(0, 0, outerR, 0, Math.PI * 2);
      ctx.fill();

      if (overcast < 0.78) {
        const discAlpha = Math.max(0.1, (1 - overcast * 1.1) * Math.min(1, tod.daylight + tod.twilight * 0.45));
        ctx.fillStyle =
          lowSun > 0.55
            ? `rgba(253, 186, 116, ${(discAlpha * 0.28).toFixed(3)})`
            : `rgba(254, 240, 138, ${(discAlpha * 0.26).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, coreR * 1.85, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle =
          lowSun > 0.55
            ? `rgba(255, 237, 179, ${discAlpha.toFixed(3)})`
            : `rgba(255, 253, 242, ${discAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, coreR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 1c. Nuages volumétriques multicouches en azimut/élévation monde
    renderer.drawVolumetricClouds(
      ctx,
      cam,
      width,
      activeWeather,
      timeMs,
      tod,
      rainIntensity,
      fogIntensity,
      frostIntensity,
      stormFlashIntensity,
      sunAz,
      sunEl,
      isMirrorView
    );

    // Avion en approche / décollage d'Orly ancré en coordonnées monde
    if (orlyPlaneProgress >= 0 && orlyPlaneProgress <= 1) {
      const planeAz = -0.9 + orlyPlaneProgress * 1.8;
      const planeEl = 0.14 + Math.sin(orlyPlaneProgress * Math.PI * 0.8) * 0.18;
      const pp = renderer.projectSkyPoint(cam, planeAz, planeEl);
      if (pp) {
        const ps = pp.scale * 0.016;
        ctx.save();
        ctx.translate(pp.x, pp.y);
        ctx.rotate(-0.08);
        if (activeWeather === 'DRY' && tod.daylight > 0.35) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
          ctx.lineWidth = Math.max(1, ps * 0.16);
          ctx.beginPath();
          ctx.moveTo(-ps * 4.2, ps * 0.18);
          ctx.lineTo(-ps * 0.9, 0);
          ctx.stroke();
        }
        ctx.fillStyle = tod.nightAmount > 0.6 ? '#CBD5E1' : '#334155';
        ctx.beginPath();
        ctx.moveTo(-ps, 0);
        ctx.lineTo(ps, -ps * 0.09);
        ctx.lineTo(ps * 1.25, ps * 0.05);
        ctx.lineTo(-ps, ps * 0.18);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-ps * 0.09, 0);
        ctx.lineTo(-ps * 0.64, -ps * 0.64);
        ctx.lineTo(-ps * 0.36, -ps * 0.64);
        ctx.lineTo(ps * 0.27, 0);
        ctx.closePath();
        ctx.fill();
        if (Math.floor(timeMs / 420) % 2 === 0) {
          ctx.fillStyle = '#EF4444';
          ctx.beginPath();
          ctx.arc(0, ps * 0.05, Math.max(1.2, ps * 0.19), 0, Math.PI * 2);
          ctx.fill();
        }
        if (tod.nightAmount > 0.45) {
          ctx.fillStyle = '#FEF9C3';
          ctx.beginPath();
          ctx.arc(ps * 1.15, ps * 0.05, Math.max(1.1, ps * 0.18), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Silhouette urbaine parisienne lointaine ancrée sur 360° en azimut monde (T9 uniquement)
    if (!isMirrorView) {
      const horizonHazeCol =
        tod.nightAmount > 0.7
          ? 'rgba(15, 23, 42, 0.34)'
          : tod.twilight > 0.25
            ? 'rgba(251, 146, 60, 0.22)'
            : activeWeather === 'FOG'
              ? 'rgba(203, 213, 225, 0.55)'
              : 'rgba(191, 219, 254, 0.26)';
      ctx.fillStyle = horizonHazeCol;
      ctx.fillRect(-260, cam.horizonY - 22, width + 520, 26);

      if (!isT14Line) {
        const skySilCol =
          tod.nightAmount > 0.65
            ? 'rgba(15, 23, 42, 0.52)'
            : tod.twilight > 0.25
              ? 'rgba(67, 56, 78, 0.32)'
              : 'rgba(71, 85, 105, 0.24)';
        const sectorCount = 72;
        const sectorStep = (Math.PI * 2) / sectorCount;
        const fogScale = 1 - fogIntensity * 0.45;
        ctx.fillStyle = skySilCol;
        ctx.beginPath();
        for (let i = 0; i < sectorCount; i++) {
          const az0 = i * sectorStep;
          const az1 = az0 + sectorStep * 0.84;
          const p0 = renderer.projectSkyPoint(cam, az0, 0);
          const p1 = renderer.projectSkyPoint(cam, az1, 0);
          if (!p0 || !p1) continue;
          const minX = Math.min(p0.x, p1.x);
          const maxX = Math.max(p0.x, p1.x);
          if (maxX < -60 || minX > width + 60 || maxX - minX > width * 0.8) continue;
          const hEl = (i % 7 === 0 ? 0.056 : i % 5 === 0 ? 0.041 : i % 3 === 0 ? 0.025 : 0.017) * fogScale;
          const pTop0 = renderer.projectSkyPoint(cam, az0, hEl);
          const pTop1 = renderer.projectSkyPoint(cam, az1, hEl);
          if (!pTop0 || !pTop1) continue;
          ctx.moveTo(p0.x, p0.y + 3);
          ctx.lineTo(pTop0.x, pTop0.y);
          ctx.lineTo(pTop1.x, pTop1.y);
          ctx.lineTo(p1.x, p1.y + 3);
          ctx.closePath();
        }
        ctx.fill();

        if (tod.nightAmount > 0.5) {
          ctx.fillStyle = Math.floor(timeMs / 750) % 2 === 0 ? '#EF4444' : '#7F1D1D';
          ctx.beginPath();
          for (let i = 0; i < sectorCount; i += 7) {
            const azMid = (i + 0.42) * sectorStep;
            const pBeacon = renderer.projectSkyPoint(cam, azMid, 0.058 * fogScale);
            if (!pBeacon || pBeacon.x < -30 || pBeacon.x > width + 30) continue;
            ctx.rect(pBeacon.x - 1, pBeacon.y - 2, 2, 2);
          }
          ctx.fill();
        }
      }
    }

    // Éclair d'orage et lueur céleste ancré en monde
    if (stormFlashIntensity > 0.02) {
      ctx.fillStyle = `rgba(224, 242, 254, ${(stormFlashIntensity * 0.46).toFixed(3)})`;
      ctx.fillRect(-260, skyTopY, width + 520, hSky - skyTopY);
      if (stormFlashIntensity > 0.42) {
        const boltAz = -0.65 + (((Math.floor(timeMs / 900) * 37) % 100) / 100) * 1.3;
        const bpTop = renderer.projectSkyPoint(cam, boltAz, 0.48);
        const bpBot = renderer.projectSkyPoint(cam, boltAz, 0.05);
        if (bpTop && bpBot) {
          ctx.strokeStyle = `rgba(240, 249, 255, ${Math.min(1, stormFlashIntensity).toFixed(2)})`;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(bpTop.x, bpTop.y);
          ctx.lineTo((bpTop.x + bpBot.x) * 0.5 - 16, bpTop.y + (bpBot.y - bpTop.y) * 0.34);
          ctx.lineTo((bpTop.x + bpBot.x) * 0.5 + 10, bpTop.y + (bpBot.y - bpTop.y) * 0.62);
          ctx.lineTo(bpBot.x - 12, bpBot.y);
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  }

export function drawVolumetricCloudsImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, width: number, activeWeather: string, timeMs: number, tod: { daylight: number; twilight: number; nightAmount: number; dayFactor: number; isDawn: boolean }, rainIntensity: number, fogIntensity: number, frostIntensity: number, stormFlashIntensity: number, sunAz: number, sunEl: number, isMirrorView = false) {
    const cloudiness = Math.min(
      1,
      Math.max(
        activeWeather === 'DRY' ? 0.34 : 0.65,
        rainIntensity * 0.95,
        fogIntensity * 0.72,
        frostIntensity * 0.7
      )
    );
    const cloudCount = Math.max(8, Math.round((16 + cloudiness * 16) * (isMirrorView ? 0.55 : 1)));
    const windAngularSpeed = activeWeather === 'STORM' ? 0.000018 : 0.000006;

    for (let i = 0; i < cloudCount; i++) {
      const layer = i % 2;
      const az = (i * ((Math.PI * 2) / cloudCount) + timeMs * windAngularSpeed * (layer === 0 ? 0.65 : 1.15)) % (Math.PI * 2);
      const el = 0.065 + ((i * 37) % 58) * 0.0062;
      const cp = renderer.projectSkyPoint(cam, az, el);
      if (!cp || cp.x < -width * 0.35 || cp.x > width * 1.35) continue;

      const scaleW = cp.scale * (layer === 0 ? 0.12 : 0.17) * (0.85 + cloudiness * 0.45);
      const scaleH = cp.scale * (layer === 0 ? 0.028 : 0.042) * (0.8 + cloudiness * 0.42);

      const dSunAz = Math.atan2(Math.sin(az - sunAz), Math.cos(az - sunAz));
      const angDistSun = Math.hypot(dSunAz, el - sunEl);
      const nearSun = Math.max(0, 1 - angDistSun / 0.85);
      let topCol: string;
      let bellyCol: string;
      const alpha = (layer === 0 ? 0.42 : 0.66) * (0.55 + cloudiness * 0.45);

      if (tod.nightAmount > 0.68) {
        topCol = stormFlashIntensity > 0.15 ? `rgba(148, 163, 184, ${alpha})` : `rgba(30, 41, 59, ${alpha})`;
        bellyCol = `rgba(15, 23, 42, ${Math.min(0.85, alpha + 0.14)})`;
      } else if (activeWeather === 'STORM' || rainIntensity > 0.65) {
        const flashBoost = Math.round(stormFlashIntensity * 110);
        topCol = `rgba(${78 + flashBoost}, ${90 + flashBoost}, ${108 + flashBoost}, ${Math.min(0.92, alpha + 0.15)})`;
        bellyCol = `rgba(${34 + Math.round(flashBoost * 0.5)}, ${42 + Math.round(flashBoost * 0.5)}, ${55 + Math.round(flashBoost * 0.5)}, ${Math.min(0.94, alpha + 0.2)})`;
      } else if (tod.twilight > 0.25) {
        const rTop = Math.round(245 - rainIntensity * 95);
        const gTop = Math.round((tod.isDawn ? 195 : 158) - rainIntensity * 70 + nearSun * 25);
        const bTop = Math.round((tod.isDawn ? 175 : 148) - rainIntensity * 40);
        topCol = `rgba(${rTop}, ${gTop}, ${bTop}, ${alpha})`;
        bellyCol = `rgba(${Math.round(98 - rainIntensity * 30)}, ${Math.round(74 - rainIntensity * 20)}, 104, ${alpha})`;
      } else if (rainIntensity > 0.22 || fogIntensity > 0.45) {
        topCol = `rgba(195, 206, 218, ${alpha})`;
        bellyCol = `rgba(116, 130, 148, ${Math.min(0.88, alpha + 0.1)})`;
      } else {
        const rimGold = Math.round(nearSun * 14);
        topCol = `rgba(${255}, ${252 + Math.min(3, rimGold)}, ${245 - rimGold}, ${alpha})`;
        bellyCol = `rgba(196, 210, 226, ${alpha * 0.92})`;
      }

      ctx.fillStyle = bellyCol;
      ctx.beginPath();
      ctx.ellipse(cp.x, cp.y + scaleH * 0.24, scaleW * 0.76, scaleH * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = topCol;
      ctx.beginPath();
      for (let p = 0; p < CLOUD_PUFFS.length; p++) {
        const puff = CLOUD_PUFFS[p];
        const px = cp.x + puff[0] * scaleW;
        const py = cp.y + puff[1] * scaleH;
        const rx = scaleW * puff[2];
        const ry = scaleH * puff[3];
        ctx.moveTo(px + rx, py);
        ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }

export function drawScenerySliceImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, sPos: number, theme: SceneryTheme, daylight = 1, rainIntensity = 0, isMirrorView = false, onlySide?: -1 | 1, suppressStreetFurniture = false, suppressBuilding = false) {
    const hash = Math.abs(Math.sin(sPos * 0.173) * 10000) % 1;
    const sides: readonly (-1 | 1)[] = onlySide !== undefined ? [onlySide] : [-1, 1];
    const dayFactor = 0.24 + daylight * 0.76;
    const lampsOn = daylight < 0.72;

    for (const side of sides) {
      // Lampadaire urbain moderne T9 tous les 24m (masqué près des quais et des signaux pour dégager la vue)
      const poleBase = !suppressStreetFurniture ? cam.project(side * 14.8, 0.14, sPos) : null;
      const poleTop = !suppressStreetFurniture ? cam.project(side * 14.8, 5.9, sPos) : null;
      const lampTip = !suppressStreetFurniture ? cam.project(side * 13.2, 6.05, sPos) : null;
      if (poleBase && poleTop && lampTip) {
        const poleScale = (poleBase.scale + poleTop.scale) * 0.5;
        const tipScale = lampTip.scale;
        ctx.strokeStyle = renderer.shadeHex('#334155', dayFactor);
        ctx.lineWidth = Math.max(0.8, poleScale * 0.1);
        ctx.beginPath();
        ctx.moveTo(poleBase.x, poleBase.y);
        ctx.lineTo(poleTop.x, poleTop.y);
        ctx.lineTo(lampTip.x, lampTip.y);
        ctx.stroke();

        const bulbR = Math.max(0.8, tipScale * 0.14);
        if (lampsOn && lampTip.rz < 155) {
          const atm = renderer.currentAtmosphere;
          const haloR = Math.max(4, tipScale * (1.85 + atm.bloomStrength * 1.45));
          const lampAlpha = Math.min(0.88, (1 - daylight) * 0.62 + atm.fogIntensity * 0.28 + rainIntensity * 0.14);
          renderer.drawLightBloom(ctx, lampTip.x, lampTip.y, haloR, 'warm', lampAlpha);
          if (tipScale > 5.5 && atm.nightAmount > 0.3) {
            renderer.drawLightBloom(ctx, lampTip.x, lampTip.y, haloR * 1.15, 'warm', atm.nightAmount * 0.22, 1.8, 0.35);
          }

          // Nappe lumineuse chaude fixe au sol en espace monde
          if (!isMirrorView && lampTip.rz < 105) {
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(side * 12.6 - 2.1, 0.022, sPos + 2.1),
                cam.projectRaw(side * 12.6 + 2.1, 0.022, sPos + 2.1),
                cam.projectRaw(side * 12.6 + 2.1, 0.022, sPos - 2.1),
                cam.projectRaw(side * 12.6 - 2.1, 0.022, sPos - 2.1),
              ],
              `rgba(254, 240, 138, ${((1 - daylight) * 0.09).toFixed(3)})`
            );
          }

          // Reflet sur chaussée mouillée la nuit sous la pluie (quad 3D fixe au sol)
          if (!isMirrorView && rainIntensity > 0.28 && lampTip.rz < 90) {
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(side * 12.2 - 0.18, 0.024, sPos + 0.9),
                cam.projectRaw(side * 12.2 + 0.18, 0.024, sPos + 0.9),
                cam.projectRaw(side * 12.2 + 0.18, 0.024, sPos - 0.9),
                cam.projectRaw(side * 12.2 - 0.18, 0.024, sPos - 0.9),
              ],
              `rgba(253, 224, 71, ${(rainIntensity * 0.18 * (1 - daylight)).toFixed(3)})`
            );
          }
        }

        ctx.fillStyle = lampsOn ? '#FEF08A' : '#94A3B8';
        ctx.beginPath();
        ctx.arc(lampTip.x, lampTip.y, bulbR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Arbres volumétriques multi-houppes + bacs granit le long de l'avenue
      if (theme === 'GREEN_AVENUE' || hash > 0.24) {
        const treeX = side * 16.55;
        const base = cam.project(treeX, 0.14, sPos);
        const top = cam.project(treeX, 6.4 + hash * 2.8, sPos);
        if (base && top) {
          const treeScale = (base.scale + top.scale) * 0.5;
          const crownW = treeScale * (hash > 0.72 ? 1.95 : 2.55);
          const crownH = Math.max(1.5, Math.abs(base.y - top.y) * 0.68);
          if (crownW >= 1.5) {
            if (base.rz < 65 && !isMirrorView) {
              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(treeX - 1.75, 0.146, sPos + 1.75),
                  cam.projectRaw(treeX + 1.95, 0.146, sPos + 1.75),
                  cam.projectRaw(treeX + 1.95, 0.146, sPos - 1.75),
                  cam.projectRaw(treeX - 1.75, 0.146, sPos - 1.75),
                ],
                'rgba(2, 6, 23, 0.22)'
              );

              renderer.drawClippedQuad(
                ctx,
                cam,
                [
                  cam.projectRaw(treeX - 0.58, 0.148, sPos + 0.58),
                  cam.projectRaw(treeX + 0.58, 0.148, sPos + 0.58),
                  cam.projectRaw(treeX + 0.58, 0.148, sPos - 0.58),
                  cam.projectRaw(treeX - 0.58, 0.148, sPos - 0.58),
                ],
                renderer.shadeHex('#3B2F23', dayFactor)
              );
            }

            // Tronc + fourche ramifiée
            ctx.strokeStyle = renderer.shadeHex(hash > 0.68 ? '#9CA3AF' : '#3F2E21', dayFactor);
            ctx.lineWidth = Math.max(0.9, treeScale * 0.26);
            ctx.beginPath();
            ctx.moveTo(base.x, base.y);
            ctx.lineTo(top.x, top.y + crownH * 0.5);
            if (crownW >= 7 && base.rz < 75) {
              ctx.moveTo(top.x, top.y + crownH * 0.65);
              ctx.lineTo(top.x - crownW * 0.28, top.y + crownH * 0.42);
              ctx.moveTo(top.x, top.y + crownH * 0.62);
              ctx.lineTo(top.x + crownW * 0.25, top.y + crownH * 0.4);
            }
            ctx.stroke();

            // 1) Ombre inférieure du feuillage
            const deepShadeHex = hash < 0.34 ? '#113318' : hash < 0.68 ? '#1B4B24' : '#132C1A';
            ctx.fillStyle = renderer.shadeHex(deepShadeHex, dayFactor);
            ctx.beginPath();
            ctx.ellipse(top.x + crownW * 0.08, top.y + crownH * 0.46, crownW * 0.96, crownH * 0.46, 0, 0, Math.PI * 2);
            ctx.fill();

            // 2) Houppes principales
            const foliageBaseHex =
              hash < 0.34
                ? side < 0
                  ? '#1E5227'
                  : '#266631'
                : hash < 0.68
                  ? '#32783C'
                  : '#1E4628';
            ctx.fillStyle = renderer.shadeHex(foliageBaseHex, dayFactor);
            ctx.beginPath();
            ctx.ellipse(top.x, top.y + crownH * 0.33, crownW, crownH * 0.53, 0, 0, Math.PI * 2);
            ctx.fill();

            // 3) Volume supérieur ensoleillé
            if (crownW >= 5.5 && base.rz < 105) {
              ctx.fillStyle = renderer.shadeHex(hash < 0.68 ? '#4A9654' : '#327240', dayFactor);
              ctx.beginPath();
              ctx.ellipse(
                top.x - crownW * 0.22,
                top.y + crownH * 0.18,
                crownW * 0.58,
                crownH * 0.35,
                0,
                0,
                Math.PI * 2
              );
              ctx.fill();
            }
          }
        }
      }

      // Objets urbains 3D fixes sur trottoirs : bancs, potelets, corbeilles (hors zones stations/métro pour éviter tout chevauchement)
      if (!isMirrorView && theme !== 'AIRPORT_CORRIDOR' && !suppressStreetFurniture) {
        const objDist = Math.abs(sPos + 8.5 - cam.camS);
        if (objDist < 62) {
          const ox = side * 16.45;
          const os = sPos + 8.5;
          if (hash > 0.55) {
            // Banc de trottoir 3D orienté le long de l'avenue
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(ox - 0.24, 0.52, os + 0.72),
                cam.projectRaw(ox + 0.24, 0.52, os + 0.72),
                cam.projectRaw(ox + 0.24, 0.52, os - 0.72),
                cam.projectRaw(ox - 0.24, 0.52, os - 0.72),
              ],
              renderer.shadeHex('#78350F', dayFactor)
            );
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(ox, 0.14, os + 0.64),
                cam.projectRaw(ox, 0.52, os + 0.64),
                cam.projectRaw(ox, 0.52, os - 0.64),
                cam.projectRaw(ox, 0.14, os - 0.64),
              ],
              renderer.shadeHex('#334155', dayFactor)
            );
          } else {
            // Corbeille urbaine Vigipirate 3D
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(ox - 0.21, 0.14, os + 0.21),
                cam.projectRaw(ox + 0.21, 0.14, os + 0.21),
                cam.projectRaw(ox + 0.21, 0.88, os + 0.21),
                cam.projectRaw(ox - 0.21, 0.88, os + 0.21),
              ],
              renderer.shadeHex('#475569', dayFactor)
            );
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(ox - 0.21, 0.74, os - 0.21),
                cam.projectRaw(ox + 0.21, 0.74, os - 0.21),
                cam.projectRaw(ox + 0.21, 0.9, os - 0.21),
                cam.projectRaw(ox - 0.21, 0.9, os - 0.21),
              ],
              renderer.shadeHex('#0EA5E9', dayFactor)
            );
          }
        }
        // Potelets anti-stationnement en 3D
        const bolBase = cam.project(side * 14.58, 0.14, sPos + 4);
        if (bolBase && bolBase.rz > 2 && bolBase.rz < 48) {
          renderer.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(side * 14.58, 0.14, sPos + 4),
            cam.projectRaw(side * 14.58, 0.88, sPos + 4),
            renderer.shadeHex('#334155', dayFactor),
            Math.max(1.4, bolBase.scale * 0.11)
          );
          renderer.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(side * 14.58, 0.78, sPos + 4),
            cam.projectRaw(side * 14.58, 0.88, sPos + 4),
            '#E2E8F0',
            Math.max(1.4, bolBase.scale * 0.11)
          );
        }
      }

      // Haies & clôtures paysagères le long des avenues vertes ou abords aéroport/dépôt
      if (!isMirrorView && !suppressStreetFurniture) {
        if (theme === 'GREEN_AVENUE' && hash < 0.72) {
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(side * 15.2, 0.14, sPos + 14),
              cam.projectRaw(side * 15.9, 0.14, sPos + 14),
              cam.projectRaw(side * 15.9, 1.05, sPos + 2),
              cam.projectRaw(side * 15.2, 1.05, sPos + 2),
            ],
            renderer.shadeHex('#1E5227', dayFactor)
          );
        } else if (theme === 'AIRPORT_CORRIDOR') {
          renderer.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(side * 15.4, 1.65, sPos),
            cam.projectRaw(side * 15.4, 1.65, sPos + 18),
            renderer.shadeHex('#64748B', dayFactor),
            1.4
          );
          const fp0 = cam.project(side * 15.4, 0.14, sPos + 4);
          const fp1 = cam.project(side * 15.4, 1.85, sPos + 4);
          if (fp0 && fp1 && fp0.rz < 70) {
            ctx.strokeStyle = renderer.shadeHex('#475569', dayFactor);
            ctx.lineWidth = Math.max(1, fp0.scale * 0.08);
            ctx.beginPath();
            ctx.moveTo(fp0.x, fp0.y);
            ctx.lineTo(fp1.x, fp1.y);
            ctx.stroke();
          }
        }
      }

      // Bâtiments / Aérogares en vrais volumes 3D clippés (ne disparaissent plus à proximité !)
      if (suppressBuilding) continue;
      if (theme === 'AIRPORT_CORRIDOR' && side > 0 && hash > 0.52) {
        const bHeight = 9.8;
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(20, 0, sPos),
            cam.projectRaw(36, 0, sPos),
            cam.projectRaw(36, bHeight, sPos),
            cam.projectRaw(20, bHeight, sPos),
          ],
          renderer.shadeHex('#334155', dayFactor)
        );
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(20, bHeight * 0.57, sPos - 0.04),
            cam.projectRaw(36, bHeight * 0.57, sPos - 0.04),
            cam.projectRaw(36, bHeight * 0.75, sPos - 0.04),
            cam.projectRaw(20, bHeight * 0.75, sPos - 0.04),
          ],
          lampsOn ? '#38BDF8' : '#0EA5E9'
        );
        continue;
      }

      const isHaussmann = theme === 'PARIS_HAUSSMANN';
      const is13eDalle = theme === 'PARIS_13E_DALLE';
      const bDist = isHaussmann ? 18.2 : is13eDalle ? 18.8 : 20.5;
      const bWidth = 11 + hash * 6;
      const bHeight = isHaussmann
        ? 16.5 + hash * 4.5
        : is13eDalle
          ? 18 + hash * 13
          : theme === 'URBAN_RD5'
            ? 10.5 + hash * 8
            : 7.5 + hash * 5;
      const bLen = 14;
      const sBack = sPos + bLen;
      const xIn = side * bDist;
      const xOut = side * (bDist + bWidth);

      const palette = isHaussmann
        ? ['#D6CFC4', '#C8C0B4', '#C2C7CF']
        : is13eDalle
          ? ['#A8B0BA', '#8D96A3', '#B8B2A6']
          : theme === 'URBAN_RD5'
            ? ['#6E7B8C', '#86786F', '#566374']
            : ['#586270', '#707882', '#5C616B'];
      const baseHex = palette[Math.floor(hash * 10) % palette.length];
      const wallCol = renderer.shadeHex(baseHex, dayFactor);
      const sideWallCol = renderer.shadeHex(baseHex, dayFactor * 0.86);

      // Flanc longeant l'avenue
      const flankQuad = [
        cam.projectRaw(xIn, 0, sBack),
        cam.projectRaw(xIn, bHeight, sBack),
        cam.projectRaw(xIn, bHeight, sPos),
        cam.projectRaw(xIn, 0, sPos),
      ];
      renderer.drawClippedQuad(ctx, cam, flankQuad, sideWallCol);

      // Pignon avant / arrière
      const faceS = cam.camS > sPos + bLen * 0.5 ? sBack : sPos;
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(xIn, 0, faceS),
          cam.projectRaw(xOut, 0, faceS),
          cam.projectRaw(xOut, bHeight, faceS),
          cam.projectRaw(xIn, bHeight, faceS),
        ],
        wallCol
      );

      // Ombre de contact d'occlusion au pied de la façade
      const midProj = cam.projectRaw(xIn, 0, sPos);
      const winDist = midProj.rz;
      if (!isMirrorView && winDist < 75) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn - side * 0.45, 0.142, sBack),
            cam.projectRaw(xIn, 0.142, sBack),
            cam.projectRaw(xIn, 0.142, sPos),
            cam.projectRaw(xIn - side * 0.45, 0.142, sPos),
          ],
          'rgba(2, 6, 23, 0.28)'
        );
        if (isHaussmann && winDist < 48) {
          const pats = renderer.getSurfacePatterns(ctx);
          if (pats.stone) {
            ctx.globalAlpha = 0.18;
            renderer.drawClippedQuad(ctx, cam, flankQuad, pats.stone);
            ctx.globalAlpha = 1;
          }
        }
      }

      // Architecture Paris 13e : Podium dalle Olympiades & Tour en retrait
      if (is13eDalle && winDist < 120) {
        // Corniche dalle béton au niveau R+1 (y = 3.9m)
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn - side * 0.25, 3.65, sBack),
            cam.projectRaw(xIn - side * 0.25, 4.15, sBack),
            cam.projectRaw(xIn - side * 0.25, 4.15, sPos),
            cam.projectRaw(xIn - side * 0.25, 3.65, sPos),
          ],
          renderer.shadeHex('#CBD5E1', dayFactor)
        );
        // Trumeaux verticaux béton style Olympiades
        if (!isMirrorView && winDist < 72) {
          for (let col = 0; col < 3; col++) {
            const rs = sPos + 2.5 + col * 4.2;
            renderer.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(xIn - side * 0.05, 4.2, rs),
              cam.projectRaw(xIn - side * 0.05, bHeight - 0.5, rs),
              renderer.shadeHex('#64748B', dayFactor),
              1.6
            );
          }
        }
      }

      // Rez-de-chaussée commerces variés (Boulangerie, Pharmacie, Café, Tabac, Supermarché / Asie 13e)
      if (theme !== 'AIRPORT_CORRIDOR') {
        const shopType = Math.abs(Math.floor(sPos / 24) + (side > 0 ? 2 : 0)) % 5;
        const shopFasciaColors = is13eDalle
          ? ['#B91C1C', '#0F766E', '#B45309', '#991B1B', '#15803D']
          : ['#92400E', '#0F766E', '#881337', '#1E3A8A', '#166534'];
        const fasciaCol = renderer.shadeHex(shopFasciaColors[shopType], dayFactor);
        const shopH = Math.min(3.55, bHeight * 0.24);
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn, 0, sBack),
            cam.projectRaw(xIn, shopH, sBack),
            cam.projectRaw(xIn, shopH, sPos),
            cam.projectRaw(xIn, 0, sPos),
          ],
          renderer.shadeHex('#1E293B', dayFactor)
        );
        // Bandeau enseigne coloré du commerce
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn - side * 0.04, shopH * 0.72, sBack - 0.5),
            cam.projectRaw(xIn - side * 0.04, shopH * 0.98, sBack - 0.5),
            cam.projectRaw(xIn - side * 0.04, shopH * 0.98, sPos + 0.5),
            cam.projectRaw(xIn - side * 0.04, shopH * 0.72, sPos + 0.5),
          ],
          fasciaCol
        );
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn, 0, faceS),
            cam.projectRaw(xOut, 0, faceS),
            cam.projectRaw(xOut, shopH, faceS),
            cam.projectRaw(xIn, shopH, faceS),
          ],
          renderer.shadeHex('#1E293B', dayFactor)
        );

        // Lanternes rouges & dorées du Triangle de Choisy (Paris 13e)
        if (is13eDalle && !isMirrorView && winDist > 3 && winDist < 55) {
          for (const ls of [sPos + 3.5, sPos + 9.5]) {
            const lP = cam.project(xIn - side * 0.65, shopH * 0.78, ls);
            if (lP && lP.rz > 2) {
              const lr = Math.max(2, lP.scale * 0.22);
              ctx.fillStyle = lampsOn ? '#EF4444' : '#B91C1C';
              ctx.beginPath();
              ctx.ellipse(lP.x, lP.y, lr * 0.85, lr * 1.1, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = '#FACC15';
              ctx.fillRect(lP.x - lr * 0.5, lP.y - lr * 1.15, lr, Math.max(1, lr * 0.24));
            }
          }
        }

        // Croix verte LED Pharmacie ou carotte rouge Tabac en saillie 3D fixe sur façade
        if (!isMirrorView && (shopType === 1 || shopType === 3) && winDist > 2 && winDist < 75) {
          const sx0 = xIn - side * 0.2;
          const sx1 = xIn - side * 0.9;
          const sy = shopH * 0.9;
          if (shopType === 1) {
            const colG = lampsOn ? '#22C55E' : '#16A34A';
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(sx0, sy - 0.14, sPos + 4),
                cam.projectRaw(sx1, sy - 0.14, sPos + 4),
                cam.projectRaw(sx1, sy + 0.14, sPos + 4),
                cam.projectRaw(sx0, sy + 0.14, sPos + 4),
              ],
              colG
            );
            const sxMid = (sx0 + sx1) * 0.5;
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(sxMid - 0.12, sy - 0.42, sPos + 4),
                cam.projectRaw(sxMid + 0.12, sy - 0.42, sPos + 4),
                cam.projectRaw(sxMid + 0.12, sy + 0.42, sPos + 4),
                cam.projectRaw(sxMid - 0.12, sy + 0.42, sPos + 4),
              ],
              colG
            );
          } else {
            const sxMid = (sx0 + sx1) * 0.5;
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(sxMid, sy - 0.46, sPos + 4),
                cam.projectRaw(sx1, sy, sPos + 4),
                cam.projectRaw(sxMid, sy + 0.46, sPos + 4),
                cam.projectRaw(sx0, sy, sPos + 4),
              ],
              lampsOn ? '#EF4444' : '#DC2626'
            );
          }
        }
      }

      // Toit zinc Haussmann + corniches + garde-corps fer forgé + cheminées
      if (isHaussmann) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn, bHeight * 0.84, sBack),
            cam.projectRaw(xIn, bHeight, sBack),
            cam.projectRaw(xIn, bHeight, sPos),
            cam.projectRaw(xIn, bHeight * 0.84, sPos),
          ],
          renderer.shadeHex('#3E4754', dayFactor)
        );
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn, bHeight * 0.84, faceS),
            cam.projectRaw(xOut, bHeight * 0.84, faceS),
            cam.projectRaw(xOut, bHeight, faceS),
            cam.projectRaw(xIn, bHeight, faceS),
          ],
          renderer.shadeHex('#374151', dayFactor)
        );
        if (!isMirrorView && winDist < 85) {
          // Balcons continus haussmanniens 2e & 5e étages + corniche pierre
          for (const balRatio of [0.39, 0.72, 0.83]) {
            const by = bHeight * balRatio;
            renderer.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(xIn - side * 0.12, by, sPos),
              cam.projectRaw(xIn - side * 0.12, by, sBack),
              balRatio === 0.83 ? renderer.shadeHex('#E2D9C8', dayFactor) : renderer.shadeHex('#1E293B', dayFactor),
              balRatio === 0.83 ? 2.2 : 1.5
            );
          }
          // Souches de cheminée parisiennes en 3D
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(xIn + side * 1.0, bHeight, sPos + 4.5),
              cam.projectRaw(xIn + side * 1.9, bHeight, sPos + 4.5),
              cam.projectRaw(xIn + side * 1.9, bHeight + 1.4, sPos + 4.5),
              cam.projectRaw(xIn + side * 1.0, bHeight + 1.4, sPos + 4.5),
            ],
            renderer.shadeHex('#9A6B52', dayFactor)
          );
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(xIn + side * 1.0, bHeight, sPos + 5.2),
              cam.projectRaw(xIn + side * 1.0, bHeight + 1.4, sPos + 5.2),
              cam.projectRaw(xIn + side * 1.0, bHeight + 1.4, sPos + 3.8),
              cam.projectRaw(xIn + side * 1.0, bHeight, sPos + 3.8),
            ],
            renderer.shadeHex('#855842', dayFactor)
          );
        }
      } else if (is13eDalle && winDist < 95) {
        // Couronnement technique & balise aviation éventuelle sur grandes tours Olympiades
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xIn + side * 0.8, bHeight, sBack - 1.5),
            cam.projectRaw(xIn + side * 0.8, bHeight + 1.8, sBack - 1.5),
            cam.projectRaw(xIn + side * 0.8, bHeight + 1.8, sPos + 1.5),
            cam.projectRaw(xIn + side * 0.8, bHeight, sPos + 1.5),
          ],
          renderer.shadeHex('#475569', dayFactor)
        );
      }

      if (winDist > 2 && winDist < (isMirrorView ? 40 : 95)) {
        const rows = is13eDalle ? (winDist < 55 ? 5 : 3) : winDist < 52 ? 3 : 2;
        const cols = winDist < 52 ? 3 : 2;
        const unlitCol = is13eDalle ? 'rgba(30, 58, 95, 0.72)' : 'rgba(15, 23, 42, 0.68)';
        const strokeWin = (isHaussmann || is13eDalle) && winDist < 45;
        const winX = xIn - side * 0.04;
        const sPosFloor = Math.floor(sPos);

        // Fenêtres éteintes batchées en un seul chemin par façade
        let hasUnlit = false;
        ctx.beginPath();
        for (let r = 0; r < rows; r++) {
          const wy0 = bHeight * (0.27 + r * (0.52 / rows));
          const wy1 = wy0 + bHeight * (is13eDalle ? 0.068 : 0.095);
          for (let c = 0; c < cols; c++) {
            const winHash = ((sPosFloor * 13 + r * 7 + c * 5) % 11) / 11;
            if (lampsOn && winHash > 0.42) continue;
            const ws0 = sPos + 1.3 + c * (11 / cols);
            const ws1 = ws0 + 2.15;
            renderer.quad4Buf[0] = cam.projectRaw(winX, wy0, ws1);
            renderer.quad4Buf[1] = cam.projectRaw(winX, wy1, ws1);
            renderer.quad4Buf[2] = cam.projectRaw(winX, wy1, ws0);
            renderer.quad4Buf[3] = cam.projectRaw(winX, wy0, ws0);
            if (renderer.appendClippedQuadToPath(ctx, cam, renderer.quad4Buf)) {
              hasUnlit = true;
            }
          }
        }
        if (hasUnlit) {
          ctx.fillStyle = unlitCol;
          ctx.fill();
          if (strokeWin) {
            ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
            ctx.lineWidth = 0.8;
            ctx.stroke();
          }
        }

        // Fenêtres éclairées la nuit batchées également
        if (lampsOn) {
          let hasLit = false;
          ctx.beginPath();
          for (let r = 0; r < rows; r++) {
            const wy0 = bHeight * (0.27 + r * (0.52 / rows));
            const wy1 = wy0 + bHeight * (is13eDalle ? 0.068 : 0.095);
            for (let c = 0; c < cols; c++) {
              const winHash = ((sPosFloor * 13 + r * 7 + c * 5) % 11) / 11;
              if (winHash <= 0.42) continue;
              const ws0 = sPos + 1.3 + c * (11 / cols);
              const ws1 = ws0 + 2.15;
              renderer.quad4Buf[0] = cam.projectRaw(winX, wy0, ws1);
              renderer.quad4Buf[1] = cam.projectRaw(winX, wy1, ws1);
              renderer.quad4Buf[2] = cam.projectRaw(winX, wy1, ws0);
              renderer.quad4Buf[3] = cam.projectRaw(winX, wy0, ws0);
              if (renderer.appendClippedQuadToPath(ctx, cam, renderer.quad4Buf)) {
                hasLit = true;
              }
            }
          }
          if (hasLit) {
            ctx.fillStyle = `rgba(253, 224, 138, ${(0.38 + (1 - daylight) * 0.48).toFixed(2)})`;
            ctx.fill();
            if (strokeWin) {
              ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
              ctx.lineWidth = 0.8;
              ctx.stroke();
            }
          }
        }
        // Vitrines éclairées en rez-de-chaussée le soir / la nuit (ou vitrines chaudes boulangerie/café)
        if (theme !== 'AIRPORT_CORRIDOR' && winDist < 68 && (lampsOn || hash > 0.35)) {
          const windowGlowAlpha = lampsOn
            ? (0.34 + (1 - daylight) * 0.35).toFixed(2)
            : '0.16';
          renderer.drawClippedQuad4(
            ctx,
            cam,
            cam.projectRaw(xIn - side * 0.05, 0.35, sPos + bLen - 1.6),
            cam.projectRaw(xIn - side * 0.05, 2.25, sPos + bLen - 1.6),
            cam.projectRaw(xIn - side * 0.05, 2.25, sPos + 1.6),
            cam.projectRaw(xIn - side * 0.05, 0.35, sPos + 1.6),
            `rgba(254, 240, 185, ${windowGlowAlpha})`
          );
        }
      }
    }
  }

export function drawCyclistOnBikeLaneImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, worldS: number, worldX: number, dir: 1 | -1, seed: number, daylight: number, timeMs: number) {
    const pFoot = cam.project(worldX, 0.15, worldS);
    if (!pFoot || pFoot.rz < 1.5) return;
    const scale = pFoot.scale;
    const hPx = scale * 1.62;
    const wPx = scale * 1.45;
    if (hPx < 4) return;
    const dayFactor = 0.28 + daylight * 0.72;
    const jacketCols = ['#0EA5E9', '#F59E0B', '#10B981', '#E11D48', '#A855F7'];
    const jacket = renderer.shadeHex(jacketCols[Math.floor(seed * 20) % jacketCols.length], dayFactor);
    const wheelR = Math.max(1.5, hPx * 0.21);

    // Roues du vélo
    ctx.strokeStyle = renderer.shadeHex('#1E293B', dayFactor);
    ctx.lineWidth = Math.max(1, wheelR * 0.22);
    ctx.beginPath();
    ctx.arc(pFoot.x - wPx * 0.16, pFoot.y - wheelR, wheelR, 0, Math.PI * 2);
    ctx.moveTo(pFoot.x + wPx * 0.16 + wheelR, pFoot.y - wheelR);
    ctx.arc(pFoot.x + wPx * 0.16, pFoot.y - wheelR, wheelR, 0, Math.PI * 2);
    ctx.stroke();

    // Cadre & cycliste
    const pedalBob = Math.sin(timeMs * 0.008 + seed * 12) * hPx * 0.03;
    ctx.strokeStyle = renderer.shadeHex('#CBD5E1', dayFactor);
    ctx.lineWidth = Math.max(1, hPx * 0.05);
    ctx.beginPath();
    ctx.moveTo(pFoot.x - wPx * 0.15, pFoot.y - wheelR);
    ctx.lineTo(pFoot.x + wPx * 0.14, pFoot.y - wheelR * 1.7);
    ctx.lineTo(pFoot.x + wPx * 0.16, pFoot.y - wheelR);
    ctx.stroke();

    ctx.fillStyle = jacket;
    ctx.fillRect(pFoot.x - hPx * 0.14, pFoot.y - hPx * 0.78 + pedalBob, hPx * 0.28, hPx * 0.42);
    ctx.fillStyle = renderer.shadeHex('#F8FAFC', dayFactor);
    ctx.beginPath();
    ctx.arc(pFoot.x, pFoot.y - hPx * 0.87 + pedalBob, Math.max(1.5, hPx * 0.11), 0, Math.PI * 2);
    ctx.fill();

    // Feux vélo visibles de nuit / crépuscule
    if (daylight < 0.72) {
      const goingAway = (cam.cosYaw >= 0 && dir === 1) || (cam.cosYaw < 0 && dir === -1);
      ctx.fillStyle = goingAway ? '#EF4444' : '#FEF9C3';
      ctx.beginPath();
      ctx.arc(
        pFoot.x + dir * wPx * 0.16,
        pFoot.y - wheelR * 1.45,
        Math.max(1.2, wheelR * 0.28),
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }

export function drawSidewalkPedestrianImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, worldS: number, worldX: number, seed: number, daylight: number, timeMs: number) {
    const pFoot = cam.project(worldX, 0.14, worldS);
    const pHead = cam.project(worldX, 1.82, worldS);
    if (!pFoot || !pHead || pFoot.rz < 1.5) return;
    const ph = pFoot.y - pHead.y;
    if (ph < 4) return;
    const dayFactor = 0.28 + daylight * 0.72;
    const coats = ['#334155', '#1D4ED8', '#B91C1C', '#0F766E', '#7C3AED', '#CA8A04'];
    const coat = renderer.shadeHex(coats[Math.floor(seed * 31) % coats.length], dayFactor);
    const stride = Math.sin(timeMs * 0.0055 + seed * 19) * ph * 0.06;

    // Jambes animées
    ctx.strokeStyle = renderer.shadeHex('#1E293B', dayFactor);
    ctx.lineWidth = Math.max(1, ph * 0.08);
    ctx.beginPath();
    ctx.moveTo(pFoot.x - ph * 0.05, pFoot.y - ph * 0.38);
    ctx.lineTo(pFoot.x - ph * 0.07 - stride, pFoot.y);
    ctx.moveTo(pFoot.x + ph * 0.05, pFoot.y - ph * 0.38);
    ctx.lineTo(pFoot.x + ph * 0.07 + stride, pFoot.y);
    ctx.stroke();

    // Manteau / buste
    ctx.fillStyle = coat;
    ctx.fillRect(pFoot.x - ph * 0.14, pHead.y + ph * 0.21, ph * 0.28, ph * 0.44);

    // Tête
    ctx.fillStyle = renderer.shadeHex('#FDBA74', dayFactor);
    ctx.beginPath();
    ctx.arc(pFoot.x, pHead.y + ph * 0.12, Math.max(1.3, ph * 0.1), 0, Math.PI * 2);
    ctx.fill();
  }

export function drawCatenaryMastImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, sPos: number, oppCenter: number, gantryMode: 'DUAL' | 'OUTER_RIGHT' | 'OUTER_LEFT_SINGLE', curvature = 0) {
    // Rappel radial LAC adapté aux courbes (anti-cheminement et tirage vers l'extérieur de la courbe)
    const pullOff = Math.max(-0.32, Math.min(0.32, curvature * 68));
    const tightCurve = Math.abs(curvature) > 0.002;

    if (gantryMode === 'OUTER_LEFT_SINGLE') {
      const postX = oppCenter - 3.3 - (curvature > 0.002 ? 0.35 : 0);
      const postBase = cam.project(postX, 0.03, sPos);
      const postTop = cam.project(postX, 6.1, sPos);
      const wireL = cam.project(oppCenter + pullOff * 0.45, 5.4, sPos);
      if (!postBase || !postTop) return;

      const mastScale = (postBase.scale + postTop.scale) * 0.5;
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = Math.max(0.9, mastScale * 0.17);
      ctx.beginPath();
      ctx.moveTo(postBase.x, postBase.y);
      ctx.lineTo(postTop.x, postTop.y);
      if (wireL) ctx.lineTo(wireL.x, wireL.y);
      ctx.stroke();

      if (tightCurve && wireL) {
        const braceAnchor = cam.project(postX, 4.9, sPos);
        if (braceAnchor) {
          ctx.lineWidth = Math.max(0.65, mastScale * 0.08);
          ctx.beginPath();
          ctx.moveTo(braceAnchor.x, braceAnchor.y);
          ctx.lineTo(wireL.x, wireL.y);
          ctx.stroke();
        }
      }
      return;
    }

    if (gantryMode === 'OUTER_RIGHT') {
      // Portique extérieur hors aiguillage pour ne jamais encombrer l'entrevoie
      const postBase = cam.project(3.35, 0.03, sPos);
      const postTop = cam.project(3.35, 6.1, sPos);
      const farTop = cam.project(oppCenter - 1.8, 6.1, sPos);
      const wireR = cam.project(pullOff * 0.45, 5.4, sPos);
      if (!postBase || !postTop) return;

      const mastScale = (postBase.scale + postTop.scale) * 0.5;
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = Math.max(0.9, mastScale * 0.17);
      ctx.beginPath();
      ctx.moveTo(postBase.x, postBase.y);
      ctx.lineTo(postTop.x, postTop.y);
      if (farTop) ctx.lineTo(farTop.x, farTop.y);
      ctx.stroke();

      if (wireR) {
        ctx.lineWidth = Math.max(0.7, mastScale * 0.08);
        ctx.beginPath();
        ctx.moveTo(wireR.x, postTop.y);
        ctx.lineTo(wireR.x, wireR.y);
        ctx.stroke();
      }
      return;
    }

    // En virage serré, décalage léger du mât central vers l'extérieur pour limiter la tension du bras
    const midX = oppCenter * 0.5 - (tightCurve ? Math.sign(curvature) * 0.18 : 0);
    const base = cam.project(midX, 0.03, sPos);
    const top = cam.project(midX, 6.1, sPos);
    const armRight = cam.project(0.12 + pullOff * 0.5, 5.4, sPos);
    const armLeft = cam.project(oppCenter - 0.12 + pullOff * 0.5, 5.4, sPos);
    if (!base || !top) return;

    const mastScale = (base.scale + top.scale) * 0.5;
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = Math.max(0.9, mastScale * 0.18);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();

    ctx.lineWidth = Math.max(0.7, mastScale * 0.1);
    ctx.beginPath();
    if (armRight) {
      ctx.moveTo(top.x, top.y + (base.y - top.y) * 0.12);
      ctx.lineTo(armRight.x, armRight.y);
      if (tightCurve) {
        ctx.moveTo(top.x, top.y + (base.y - top.y) * 0.25);
        ctx.lineTo(armRight.x, armRight.y);
      }
    }
    if (armLeft) {
      ctx.moveTo(top.x, top.y + (base.y - top.y) * 0.12);
      ctx.lineTo(armLeft.x, armLeft.y);
      if (tightCurve) {
        ctx.moveTo(top.x, top.y + (base.y - top.y) * 0.25);
        ctx.lineTo(armLeft.x, armLeft.y);
      }
    }
    ctx.stroke();
  }

export function drawSpeedSignImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, sPos: number, limitKmh: number, xPos = 2.6, faceDir: 1 | -1 = -1) {
    const top = cam.project(xPos, 2.7, sPos);
    if (!top || top.scale * 0.42 < 1.5) return;

    const hw = 0.42;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - 0.045,
      xPos + 0.045,
      0.02,
      2.28,
      sPos - 0.045,
      sPos + 0.045,
      '#94A3B8',
      '#64748B',
      '#CBD5E1'
    );

    const depthHalf = 0.035;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      2.7 - hw,
      2.7 + hw,
      sPos - depthHalf,
      sPos + depthHalf,
      '#334155',
      '#64748B',
      '#475569',
      '#1E293B',
      1.0
    );

    const frontFacing = renderer.isSignalFrontFacing(cam, sPos, faceDir);
    if (!frontFacing) return;

    const isLowSpeed = limitKmh <= 40;
    const tex = renderer.getWorldSignTexture(`TIV:${limitKmh}`, 128, 128, (c, w, h) => {
      c.fillStyle = '#0F172A';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = isLowSpeed ? '#F59E0B' : '#F8FAFC';
      c.lineWidth = 10;
      c.strokeRect(5, 5, w - 10, h - 10);
      if (isLowSpeed) {
        c.fillStyle = '#F59E0B';
        c.fillRect(10, 10, w - 20, 22);
        c.fillStyle = '#0F172A';
        c.font = '800 16px "Outfit", sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('ZONE LENTE', w * 0.5, 22);
      }
      c.fillStyle = isLowSpeed ? '#FDE68A' : '#FFFFFF';
      c.font = `800 ${isLowSpeed ? 58 : 66}px "JetBrains Mono", monospace`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(limitKmh), w * 0.5, isLowSpeed ? h * 0.62 : h * 0.52);
    });
    const faceS = sPos + faceDir * (depthHalf + 0.005);
    renderer.drawTexturedQuadCross(ctx, cam, tex, faceS, xPos - hw, xPos + hw, 2.7 - hw, 2.7 + hw, 1);
  }

export function drawTrackSignImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, sign: TrackSign) {
    const xPos =
      sign.lateralX ?? (sign.kind === 'STOP_45M' || sign.kind === 'TIROIR_STOP' ? 1.85 : 2.5);
    const heightM = sign.kind === 'STOP_45M' || sign.kind === 'TIROIR_STOP' ? 2.15 : 2.55;
    const top = cam.project(xPos, heightM, sign.s);
    if (!top || top.scale * 0.34 < 1.5) return;

    const hw =
      sign.kind === 'TIROIR_STOP' ? 0.52 : sign.kind === 'STOP_45M' ? 0.39 : 0.34;
    const hh =
      sign.kind === 'TIROIR_STOP' || sign.kind === 'STOP_45M' ? 0.29 : 0.34;

    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - 0.04,
      xPos + 0.04,
      0.02,
      heightM - hh,
      sign.s - 0.04,
      sign.s + 0.04,
      '#94A3B8',
      '#64748B',
      '#CBD5E1'
    );

    const depthHalf = 0.032;
    const plateHalfW = sign.kind === 'SWITCH_AHEAD' ? hw * 0.85 : hw;
    const plateHalfH = sign.kind === 'SWITCH_AHEAD' ? hh * 0.85 : hh;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - plateHalfW,
      xPos + plateHalfW,
      heightM - plateHalfH,
      heightM + plateHalfH,
      sign.s - depthHalf,
      sign.s + depthHalf,
      '#334155',
      '#64748B',
      '#475569',
      '#1E293B',
      1.0
    );

    const faceDir: 1 | -1 = sign.faceDir ?? (sign.kind === 'TIROIR_STOP' ? 1 : -1);
    const frontFacing = renderer.isSignalFrontFacing(cam, sign.s, faceDir);
    if (!frontFacing) return;

    const tex =
      sign.kind === 'GONG'
        ? sign.label === 'S'
          ? renderer.getWorldSignTexture('SIGN:S', 128, 128, (c, w, h) => {
              c.fillStyle = '#0F172A';
              c.fillRect(0, 0, w, h);
              c.strokeStyle = '#F8FAFC';
              c.lineWidth = 10;
              c.strokeRect(5, 5, w - 10, h - 10);
              c.fillStyle = '#FFFFFF';
              c.font = '900 80px "JetBrains Mono", monospace';
              c.textAlign = 'center';
              c.textBaseline = 'middle';
              c.fillText('S', w * 0.5, h * 0.54);
            })
          : renderer.getWorldSignTexture('SIGN:GONG', 128, 128, (c, w, h) => {
              c.fillStyle = '#FACC15';
              c.fillRect(0, 0, w, h);
              c.strokeStyle = '#0F172A';
              c.lineWidth = 10;
              c.strokeRect(5, 5, w - 10, h - 10);
              c.fillStyle = '#0F172A';
              c.font = '900 76px "JetBrains Mono", monospace';
              c.textAlign = 'center';
              c.textBaseline = 'middle';
              c.fillText('G', w * 0.5, h * 0.52);
            })
        : sign.kind === 'STOP_45M'
          ? (() => {
              const stopText = sign.label ?? '45m';
              return renderer.getWorldSignTexture(`SIGN:${stopText}`, 160, 120, (c, w, h) => {
                c.fillStyle = '#0F172A';
                c.fillRect(0, 0, w, h);
                c.strokeStyle = '#38BDF8';
                c.lineWidth = 9;
                c.strokeRect(4, 4, w - 8, h - 8);
                c.fillStyle = '#F8FAFC';
                c.font = '800 54px "JetBrains Mono", monospace';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText(stopText, w * 0.5, h * 0.52);
              });
            })()
          : sign.kind === 'TIROIR_STOP'
            ? renderer.getWorldSignTexture('SIGN:TIROIR', 192, 108, (c, w, h) => {
                c.fillStyle = '#0F172A';
                c.fillRect(0, 0, w, h);
                c.strokeStyle = '#F59E0B';
                c.lineWidth = 9;
                c.strokeRect(4, 4, w - 8, h - 8);
                c.fillStyle = '#FACC15';
                c.font = '900 44px "JetBrains Mono", monospace';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText('TIROIR', w * 0.5, h * 0.52);
              })
            : sign.kind === 'VOLTAGE_CHANGE'
              ? (() => {
                  const lbl = sign.label ?? '25kV';
                  return renderer.getWorldSignTexture(`SIGN:VOLT:${lbl}`, 192, 120, (c, w, h) => {
                    c.fillStyle = '#0B172A';
                    c.fillRect(0, 0, w, h);
                    c.strokeStyle = '#2DD4BF';
                    c.lineWidth = 10;
                    c.strokeRect(5, 5, w - 10, h - 10);
                    c.fillStyle = '#FACC15';
                    c.font = '900 32px "JetBrains Mono", monospace';
                    c.textAlign = 'center';
                    c.textBaseline = 'middle';
                    c.fillText('CHG TENSION', w * 0.5, h * 0.3);
                    c.fillStyle = '#5EEAD4';
                    c.font = '900 42px "JetBrains Mono", monospace';
                    c.fillText(lbl, w * 0.5, h * 0.68);
                  });
                })()
              : sign.kind === 'SPT_CUT'
                ? renderer.getWorldSignTexture('SIGN:SPT_CUT', 160, 128, (c, w, h) => {
                    c.fillStyle = '#0369A1';
                    c.fillRect(0, 0, w, h);
                    c.strokeStyle = '#F8FAFC';
                    c.lineWidth = 10;
                    c.strokeRect(5, 5, w - 10, h - 10);
                    c.fillStyle = '#FFFFFF';
                    c.font = '900 36px "JetBrains Mono", monospace';
                    c.textAlign = 'center';
                    c.textBaseline = 'middle';
                    c.fillText('COUPER', w * 0.5, h * 0.36);
                    c.font = '900 30px "JetBrains Mono", monospace';
                    c.fillStyle = '#BAE6FD';
                    c.fillText('COURANT', w * 0.5, h * 0.7);
                  })
                : sign.kind === 'TIV_LIMIT'
                  ? (() => {
                      const lbl = sign.label ?? '70';
                      return renderer.getWorldSignTexture(`SIGN:TIV:${lbl}`, 144, 144, (c, w, h) => {
                        c.clearRect(0, 0, w, h);
                        c.translate(w * 0.5, h * 0.5);
                        c.rotate(Math.PI / 4);
                        c.fillStyle = '#FACC15';
                        c.fillRect(-48, -48, 96, 96);
                        c.strokeStyle = '#0F172A';
                        c.lineWidth = 8;
                        c.strokeRect(-48, -48, 96, 96);
                        c.rotate(-Math.PI / 4);
                        c.fillStyle = '#0F172A';
                        c.font = '900 44px "JetBrains Mono", monospace';
                        c.textAlign = 'center';
                        c.textBaseline = 'middle';
                        c.fillText(lbl, 0, 2);
                      });
                    })()
                  : sign.kind === 'SNCF_AVERT'
                    ? renderer.getWorldSignTexture('SIGN:SNCF_AVERT', 128, 128, (c, w, h) => {
                        c.fillStyle = '#0F172A';
                        c.fillRect(0, 0, w, h);
                        c.strokeStyle = '#CBD5E1';
                        c.lineWidth = 6;
                        c.strokeRect(4, 4, w - 8, h - 8);
                        c.fillStyle = '#F59E0B';
                        c.beginPath();
                        c.arc(w * 0.5, h * 0.5, 36, 0, Math.PI * 2);
                        c.fill();
                      })
                    : sign.kind === 'SNCF_CARRE'
                      ? renderer.getWorldSignTexture('SIGN:SNCF_CARRE', 128, 128, (c, w, h) => {
                          c.fillStyle = '#0F172A';
                          c.fillRect(0, 0, w, h);
                          c.strokeStyle = '#F8FAFC';
                          c.lineWidth = 8;
                          c.strokeRect(4, 4, w - 8, h - 8);
                          c.fillStyle = '#EF4444';
                          c.beginPath();
                          c.arc(w * 0.34, h * 0.34, 18, 0, Math.PI * 2);
                          c.arc(w * 0.66, h * 0.66, 18, 0, Math.PI * 2);
                          c.fill();
                        })
                      : renderer.getWorldSignTexture('SIGN:AIG', 128, 128, (c, w, h) => {
                          c.clearRect(0, 0, w, h);
                          c.translate(w * 0.5, h * 0.5);
                          c.rotate(Math.PI / 4);
                          c.fillStyle = '#0F172A';
                          c.fillRect(-42, -42, 84, 84);
                          c.strokeStyle = '#F59E0B';
                          c.lineWidth = 7;
                          c.strokeRect(-42, -42, 84, 84);
                          c.rotate(-Math.PI / 4);
                          c.fillStyle = '#F59E0B';
                          c.font = '800 34px "JetBrains Mono", monospace';
                          c.textAlign = 'center';
                          c.textBaseline = 'middle';
                          c.fillText('AIG', 0, 2);
                        });

    const faceS = sign.s + faceDir * (depthHalf + 0.005);
    renderer.drawTexturedQuadCross(
      ctx,
      cam,
      tex,
      faceS,
      xPos - hw,
      xPos + hw,
      heightM - hh,
      heightM + hh,
      1
    );
  }

export function pushTerminusSceneryToItemsImpl(renderer: CabViewRenderer, items: { dist: number; draw: () => void }[], maxDrawDist: number, ctx: CanvasRenderingContext2D, cam: Camera3D, st: RouteStation, isDestinationTerminus: boolean, timeMs: number) {
    const isOrly = st.id === 'aeroport-orly-t4';
    const pulse = 0.55 + 0.45 * Math.sin(timeMs * 0.0045);
    const pushTermItem = (worldS: number, worldX: number, worldY: number, draw: () => void, bias = 0) => {
      const p = cam.projectRaw(worldX, worldY, worldS);
      if (p.rz < -65 || p.rz > maxDrawDist + 120) return;
      items.push({ dist: p.rz + bias, draw });
    };

    if (isOrly) {
      const df = renderer.currentAtmosphere?.daylight ?? 1;
      const isDuskOrNight = df < 0.72;
      const winGlow = isDuskOrNight ? 'rgba(253, 224, 71, 0.42)' : 'rgba(125, 211, 252, 0.34)';
      const winDeep = isDuskOrNight ? 'rgba(251, 191, 36, 0.25)' : 'rgba(14, 165, 233, 0.22)';

      // 1. Avion en approche / décollage sculpté en 3D (fuselage, ailes en flèche, dérive, réacteurs, feux nav)
      const sPlane = st.s + 115;
      const planeCycle = (timeMs * 0.000055) % 1;
      const planeX = -46 + planeCycle * 92;
      const planeY = 20 + planeCycle * 11;
      pushTermItem(sPlane, planeX, planeY, () => {
        const pPlane = cam.project(planeX, planeY, sPlane);
        if (!pPlane) return;
        const ps = pPlane.scale * 2.1;
        if (ps < 3) return;
        ctx.save();
        ctx.translate(pPlane.x, pPlane.y);
        ctx.rotate(-0.11);
        // Contrail faint streak
        ctx.strokeStyle = 'rgba(241, 245, 249, 0.22)';
        ctx.lineWidth = Math.max(1, ps * 0.07);
        ctx.beginPath();
        ctx.moveTo(-ps * 1.4, ps * 0.02);
        ctx.lineTo(-ps * 4.2, ps * 0.06);
        ctx.stroke();
        // Far wing behind fuselage
        ctx.fillStyle = '#CBD5E1';
        ctx.beginPath();
        ctx.moveTo(ps * 0.25, -ps * 0.04);
        ctx.lineTo(-ps * 0.65, -ps * 0.34);
        ctx.lineTo(-ps * 0.35, -ps * 0.02);
        ctx.closePath();
        ctx.fill();
        // Tail stabilizer (airline navy blue)
        ctx.fillStyle = '#0369A1';
        ctx.beginPath();
        ctx.moveTo(-ps * 1.05, -ps * 0.05);
        ctx.lineTo(-ps * 1.48, -ps * 0.68);
        ctx.lineTo(-ps * 1.18, -ps * 0.68);
        ctx.lineTo(-ps * 0.72, -ps * 0.05);
        ctx.closePath();
        ctx.fill();
        // Horizontal tailplane
        ctx.fillStyle = '#94A3B8';
        ctx.beginPath();
        ctx.moveTo(-ps * 1.0, ps * 0.02);
        ctx.lineTo(-ps * 1.38, ps * 0.14);
        ctx.lineTo(-ps * 1.15, ps * 0.04);
        ctx.closePath();
        ctx.fill();
        // Sculpted fuselage (white upper + slate lower belly)
        ctx.fillStyle = '#F8FAFC';
        ctx.beginPath();
        ctx.moveTo(ps * 1.55, 0);
        ctx.quadraticCurveTo(ps * 1.25, -ps * 0.19, ps * 0.65, -ps * 0.19);
        ctx.lineTo(-ps * 1.15, -ps * 0.15);
        ctx.lineTo(-ps * 1.38, -ps * 0.02);
        ctx.lineTo(-ps * 1.15, ps * 0.13);
        ctx.lineTo(ps * 0.75, ps * 0.14);
        ctx.quadraticCurveTo(ps * 1.32, ps * 0.12, ps * 1.55, 0);
        ctx.closePath();
        ctx.fill();
        // Lower belly shadow + blue airline cheatline
        ctx.fillStyle = '#0284C7';
        ctx.fillRect(-ps * 1.05, -ps * 0.01, ps * 2.1, Math.max(1, ps * 0.04));
        // Cockpit windscreen
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.moveTo(ps * 1.36, -ps * 0.06);
        ctx.lineTo(ps * 1.16, -ps * 0.11);
        ctx.lineTo(ps * 1.14, -ps * 0.04);
        ctx.lineTo(ps * 1.38, -ps * 0.02);
        ctx.closePath();
        ctx.fill();
        // Near swept wing + turbofan engine pod
        ctx.fillStyle = '#E2E8F0';
        ctx.beginPath();
        ctx.moveTo(ps * 0.35, ps * 0.04);
        ctx.lineTo(-ps * 0.55, ps * 0.44);
        ctx.lineTo(-ps * 0.25, ps * 0.04);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#475569';
        ctx.beginPath();
        ctx.roundRect(-ps * 0.08, ps * 0.15, ps * 0.34, ps * 0.12, ps * 0.05);
        ctx.fill();
        // Landing gear tiny struts if low
        if (planeY < 26) {
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = Math.max(1, ps * 0.03);
          ctx.beginPath();
          ctx.moveTo(ps * 0.9, ps * 0.12);
          ctx.lineTo(ps * 0.9, ps * 0.26);
          ctx.moveTo(-ps * 0.1, ps * 0.12);
          ctx.lineTo(-ps * 0.1, ps * 0.26);
          ctx.stroke();
        }
        // Strobe & landing lights
        if (Math.sin(timeMs * 0.011) > 0.35) {
          ctx.fillStyle = '#EF4444';
          ctx.beginPath();
          ctx.arc(-ps * 0.55, ps * 0.44, Math.max(1.2, ps * 0.06), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#FEF08A';
        ctx.beginPath();
        ctx.arc(ps * 1.1, ps * 0.08, Math.max(1.2, ps * 0.05), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      // 2. Parvis minéral aéroportuaire + voie dépose-minute taxis + passage piéton + bornes acier
      const sPlaza0 = st.s - 28;
      const sPlaza1 = st.s + 42;
      pushTermItem(st.s + 6, 12.0, 0.08, () => {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(5.4, 0.05, sPlaza0),
            cam.projectRaw(28.0, 0.05, sPlaza0),
            cam.projectRaw(28.0, 0.05, sPlaza1),
            cam.projectRaw(5.4, 0.05, sPlaza1),
          ],
          renderer.shadeHex('#CBD5E1', df)
        );
        // Voie dépose-minute (asphalte sombre)
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(6.2, 0.06, sPlaza0),
            cam.projectRaw(10.4, 0.06, sPlaza0),
            cam.projectRaw(10.4, 0.06, sPlaza1),
            cam.projectRaw(6.2, 0.06, sPlaza1),
          ],
          renderer.shadeHex('#334155', df)
        );
        // Passage piéton zébré reliant le quai T9 au terminal
        for (let z = 0; z < 6; z++) {
          const zs0 = st.s - 12 + z * 1.5;
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(6.4, 0.07, zs0),
              cam.projectRaw(10.2, 0.07, zs0),
              cam.projectRaw(10.2, 0.07, zs0 + 0.72),
              cam.projectRaw(6.4, 0.07, zs0 + 0.72),
            ],
            renderer.shadeHex('#F1F5F9', df)
          );
        }
        // Tarmac aéroportuaire en arrière-plan
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(22.0, 0.04, st.s + 14),
            cam.projectRaw(56.0, 0.04, st.s + 14),
            cam.projectRaw(56.0, 0.04, st.s + 72),
            cam.projectRaw(22.0, 0.04, st.s + 72),
          ],
          renderer.shadeHex('#475569', df)
        );
      }, 600);
      // Balisage bleu de taxiway en bordure du tarmac (trié individuellement)
      for (let l = 0; l < 6; l++) {
        const ls = st.s + 22 + l * 8;
        pushTermItem(ls, 27.5, 0.22, () => {
          const lp = cam.project(27.5, 0.22, ls);
          if (lp && lp.scale > 0.6) {
            ctx.fillStyle = isDuskOrNight ? '#38BDF8' : '#0284C7';
            ctx.beginPath();
            ctx.arc(lp.x, lp.y, Math.max(1.2, lp.scale * 0.09), 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }
      // Bornes de sécurité inox alignées le long du trottoir (triées individuellement)
      for (let b = 0; b < 7; b++) {
        const bs = st.s - 20 + b * 6.5;
        pushTermItem(bs, 5.8, 0.5, () => {
          renderer.drawWorldBox(
            ctx, cam, 5.72, 5.88, 0.06, 0.92, bs - 0.08, bs + 0.08,
            '#94A3B8', '#64748B', '#E2E8F0'
          );
        });
      }

      // 3. Tour de contrôle emblématique d'Orly (fût évasé en 3 étages + vigie octogonale vitrée + radar)
      const sTower = st.s + 54;
      const tX = 24.5;
      pushTermItem(sTower, tX, 8, () => {
        // Socle technique
        renderer.drawWorldBox(
          ctx, cam, tX - 2.8, tX + 2.8, 0, 2.8, sTower - 2.8, sTower + 2.8,
          renderer.shadeHex('#CBD5E1', df), renderer.shadeHex('#94A3B8', df), renderer.shadeHex('#E2E8F0', df)
        );
        // Fût béton architectural étagé
        renderer.drawWorldBox(
          ctx, cam, tX - 1.55, tX + 1.55, 2.8, 13.5, sTower - 1.55, sTower + 1.55,
          renderer.shadeHex('#94A3B8', df), renderer.shadeHex('#64748B', df), renderer.shadeHex('#CBD5E1', df)
        );
        // Anneau / collerette d'observation extérieure
        renderer.drawWorldBox(
          ctx, cam, tX - 2.7, tX + 2.7, 13.5, 14.5, sTower - 2.7, sTower + 2.7,
          renderer.shadeHex('#E2E8F0', df), renderer.shadeHex('#94A3B8', df), '#F8FAFC'
        );
        // Vigie panoramique vitrée (halo ambre/cyan la nuit)
        renderer.drawWorldBox(
          ctx, cam, tX - 3.05, tX + 3.05, 14.5, 17.6, sTower - 3.05, sTower + 3.05,
          isDuskOrNight ? '#0C4A6E' : '#0F172A',
          '#1E293B',
          '#334155',
          isDuskOrNight ? '#38BDF8' : '#7DD3FC',
          1.2
        );
        // Casquette supérieure de la tour
        renderer.drawWorldBox(
          ctx, cam, tX - 3.4, tX + 3.4, 17.6, 18.4, sTower - 3.4, sTower + 3.4,
          renderer.shadeHex('#F8FAFC', df), renderer.shadeHex('#94A3B8', df), '#FFFFFF'
        );
        // Mât radar & balise rouge aéronautique
        const tCab = cam.project(tX, 18.4, sTower);
        if (tCab) {
          const tw = tCab.scale * 2.0;
          const radSpan = Math.max(3, tw * 0.85 * Math.cos(timeMs * 0.0028));
          ctx.strokeStyle = '#E2E8F0';
          ctx.lineWidth = Math.max(1.2, tw * 0.14);
          ctx.beginPath();
          ctx.moveTo(tCab.x, tCab.y);
          ctx.lineTo(tCab.x, tCab.y - Math.max(6, tw * 0.9));
          ctx.stroke();
          ctx.lineWidth = Math.max(1.5, tw * 0.16);
          ctx.beginPath();
          ctx.moveTo(tCab.x - radSpan, tCab.y - Math.max(5, tw * 0.65));
          ctx.lineTo(tCab.x + radSpan, tCab.y - Math.max(5, tw * 0.65));
          ctx.stroke();
          ctx.fillStyle = pulse > 0.55 ? '#EF4444' : '#7F1D1D';
          ctx.beginPath();
          ctx.arc(tCab.x, tCab.y - Math.max(8, tw * 1.0), Math.max(1.5, tw * 0.13), 0, Math.PI * 2);
          ctx.fill();
        }
      });

      // 4. Terminal principal AÉROPORT D'ORLY (mur-rideau vitré, bandeaux alu brossé, auvent cantilever, enseigne rétroéclairée)
      const sTerm0 = st.s + 6;
      const sTerm1 = st.s + 26;
      pushTermItem(sTerm0 + 10, 17.5, 5.4, () => {
        // Corps principal du terminal (béton clair & acier sombre)
        renderer.drawWorldBox(
          ctx, cam, 11.4, 24.5, 0.1, 10.6, sTerm0, sTerm1,
          renderer.shadeHex('#1E293B', df),
          renderer.shadeHex('#0F172A', df),
          renderer.shadeHex('#475569', df)
        );
        // Bandeau horizontal intermédiaire aluminium brossé (signature Orly)
        renderer.drawWorldBox(
          ctx, cam, 10.9, 24.7, 4.1, 5.3, sTerm0 - 0.15, sTerm1 + 0.15,
          renderer.shadeHex('#E2E8F0', df),
          renderer.shadeHex('#94A3B8', df),
          renderer.shadeHex('#F8FAFC', df)
        );
        // Auvent cantilever aérien au-dessus du parvis
        renderer.drawWorldBox(
          ctx, cam, 7.6, 25.0, 10.4, 11.2, sTerm0 - 1.2, sTerm1 + 1.2,
          renderer.shadeHex('#F1F5F9', df),
          renderer.shadeHex('#64748B', df),
          renderer.shadeHex('#FFFFFF', df)
        );
        // Piliers porteurs métalliques élancés sous l'auvent
        for (const pS of [sTerm0 + 1.5, sTerm0 + 10.0, sTerm1 - 1.5]) {
          renderer.drawWorldBox(
            ctx, cam, 8.9, 9.25, 0.06, 10.4, pS - 0.18, pS + 0.18,
            '#CBD5E1', '#64748B', '#F8FAFC'
          );
        }
        // Spots lumineux encastrés sous l'auvent
        for (let i = 0; i < 4; i++) {
          const sxL = 9.2 + i * 0.7;
          const pSpot = cam.project(sxL, 10.35, sTerm0 + 0.8);
          if (pSpot && pSpot.scale > 0.8) {
            ctx.fillStyle = isDuskOrNight ? '#FEF08A' : 'rgba(255,255,255,0.75)';
            ctx.beginPath();
            ctx.arc(pSpot.x, pSpot.y, Math.max(1.4, pSpot.scale * 0.14), 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Façade vitrée avant (sTerm0) + meneaux verticaux en acier
        const glassS = cam.camS < sTerm0 ? sTerm0 - 0.02 : sTerm1 + 0.02;
        // Niveau Arrivées (rez-de-chaussée)
        renderer.drawClippedQuad(
          ctx, cam,
          [
            cam.projectRaw(11.8, 0.25, glassS),
            cam.projectRaw(24.0, 0.25, glassS),
            cam.projectRaw(24.0, 4.05, glassS),
            cam.projectRaw(11.8, 4.05, glassS),
          ],
          winGlow
        );
        // Niveau Départs (double hauteur mur-rideau)
        renderer.drawClippedQuad(
          ctx, cam,
          [
            cam.projectRaw(11.8, 5.35, glassS),
            cam.projectRaw(24.0, 5.35, glassS),
            cam.projectRaw(24.0, 10.3, glassS),
            cam.projectRaw(11.8, 10.3, glassS),
          ],
          winDeep
        );
        // Reflet oblique architectural sur la verrière
        renderer.drawClippedQuad(
          ctx, cam,
          [
            cam.projectRaw(13.2, 5.35, glassS),
            cam.projectRaw(16.4, 5.35, glassS),
            cam.projectRaw(18.6, 10.3, glassS),
            cam.projectRaw(15.4, 10.3, glassS),
          ],
          'rgba(224, 242, 254, 0.22)'
        );
        // Meneaux verticaux régulièrement espacés
        for (let m = 0; m <= 8; m++) {
          const mx = 11.8 + m * ((24.0 - 11.8) / 8);
          renderer.drawClippedLine(
            ctx, cam,
            cam.projectRaw(mx, 0.2, glassS),
            cam.projectRaw(mx, 10.4, glassS),
            '#334155',
            1.6
          );
        }
        // Enseigne architecturale rétroéclairée "AÉROPORT D'ORLY" (fixée sur le bandeau alu)
        const termTex = renderer.getWorldSignTexture('TERM:ORLY_CLEAN', 640, 96, (c, w, h) => {
          c.fillStyle = '#003B73';
          c.fillRect(0, 0, w, h);
          c.fillStyle = '#00AEEF';
          c.fillRect(0, 0, 18, h);
          c.fillRect(0, h - 8, w, 8);
          // Icône avion stylisée
          c.fillStyle = '#FFFFFF';
          c.beginPath();
          c.moveTo(64, h * 0.48);
          c.lineTo(106, h * 0.26);
          c.lineTo(94, h * 0.48);
          c.lineTo(108, h * 0.68);
          c.closePath();
          c.fill();
          c.font = '800 42px "Outfit", sans-serif';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText("AÉROPORT D'ORLY", w * 0.56, h * 0.49);
        });
        const signS = cam.camS < sTerm0 ? sTerm0 - 0.18 : sTerm1 + 0.18;
        renderer.drawTexturedQuadCross(ctx, cam, termTex, signS, 11.1, 24.4, 4.18, 5.26, 4);

        // Passerelle télescopique (Jetway) côté tarmac
        renderer.drawWorldBox(
          ctx, cam, 24.5, 31.0, 3.6, 5.8, sTerm0 + 9.5, sTerm0 + 11.8,
          renderer.shadeHex('#E2E8F0', df), renderer.shadeHex('#64748B', df), '#FFFFFF'
        );
      });

      // 5. Aéronef stationné au contact de la passerelle sur le tarmac
      const sParked = st.s + 22;
      pushTermItem(sParked, 35.5, 3.2, () => {
        // Fuselage blanc/bleu
        renderer.drawWorldBox(
          ctx, cam, 31.2, 43.5, 2.7, 5.1, sParked - 1.5, sParked + 1.5,
          renderer.shadeHex('#F8FAFC', df), renderer.shadeHex('#CBD5E1', df), '#FFFFFF'
        );
        // Dérive verticale bleue
        renderer.drawWorldBox(
          ctx, cam, 42.2, 44.2, 5.1, 9.2, sParked - 0.25, sParked + 0.25,
          '#0369A1', '#075985', '#0284C7'
        );
        // Aile horizontale + réacteur
        renderer.drawWorldBox(
          ctx, cam, 34.5, 37.8, 2.9, 3.25, sParked - 7.5, sParked + 7.5,
          renderer.shadeHex('#E2E8F0', df), renderer.shadeHex('#94A3B8', df), '#F8FAFC'
        );
        renderer.drawWorldBox(
          ctx, cam, 35.2, 37.1, 1.9, 2.9, sParked - 3.9, sParked - 2.6,
          '#475569', '#1E293B', '#64748B'
        );
      });
    } else if (st.id === 'place-ditalie') {
      const sMon = isDestinationTerminus ? st.s + 24 : st.s - 22;
      const monX = 11.4;
      pushTermItem(sMon, monX, 3.0, () => {
        const bBase = cam.project(monX, 0.14, sMon);
        if (bBase && bBase.rz > 2) {
          const mScale = bBase.scale;
          const basinW = mScale * 4.2;
          if (basinW >= 4) {
            ctx.fillStyle = '#64748B';
            ctx.beginPath();
            ctx.ellipse(bBase.x, bBase.y, basinW * 0.56, Math.max(2, basinW * 0.16), 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#0EA5E9';
            ctx.beginPath();
            ctx.ellipse(bBase.x, bBase.y - Math.max(1, basinW * 0.03), basinW * 0.44, Math.max(1.5, basinW * 0.11), 0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        renderer.drawWorldBox(
          ctx,
          cam,
          monX - 0.58,
          monX + 0.58,
          0.14,
          10.75,
          sMon - 0.58,
          sMon + 0.58,
          '#D6CFC4',
          '#B8B0A4',
          '#E7E0D5'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          monX - 0.82,
          monX + 0.82,
          10.75,
          11.25,
          sMon - 0.82,
          sMon + 0.82,
          '#78716C',
          '#57534E',
          '#A8A29E'
        );
        const colTop = cam.project(monX, 11.55, sMon);
        if (colTop && colTop.scale * 0.52 > 1.5) {
          ctx.fillStyle = '#B45309';
          ctx.beginPath();
          ctx.arc(colTop.x, colTop.y, colTop.scale * 0.52, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      const sMetro = isDestinationTerminus ? st.s + 10 : st.s - 12;
      pushTermItem(sMetro, 8.0, 1.0, () => {
        renderer.drawWorldBox(
          ctx,
          cam,
          6.8,
          9.5,
          0.02,
          0.16,
          sMetro,
          sMetro + 4.8,
          '#0F172A',
          '#1E293B',
          '#334155'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          6.45 - 0.055,
          6.45 + 0.055,
          0.04,
          2.1,
          sMetro - 0.055,
          sMetro + 0.055,
          '#475569',
          '#334155',
          '#64748B'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          6.45 - 0.25,
          6.45 + 0.25,
          2.1,
          2.6,
          sMetro - 0.05,
          sMetro + 0.05,
          '#1E293B',
          '#334155',
          '#475569',
          '#FACC15',
          1.0
        );
        const metroTex = renderer.getWorldSignTexture('METRO_M', 64, 64, (c, w, h) => {
          c.fillStyle = '#1E293B';
          c.fillRect(0, 0, w, h);
          c.strokeStyle = '#FACC15';
          c.lineWidth = 4;
          c.strokeRect(2, 2, w - 4, h - 4);
          c.fillStyle = '#FACC15';
          c.font = '800 40px "Outfit", sans-serif';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText('M', w * 0.5, h * 0.54);
        });
        const mFaceS = cam.camS < sMetro ? sMetro - 0.056 : sMetro + 0.056;
        renderer.drawTexturedQuadCross(ctx, cam, metroTex, mFaceS, 6.2, 6.7, 2.1, 2.6, 1);
      });
    } else {
      const sMetro = isDestinationTerminus ? st.s + 10 : st.s - 20;
      pushTermItem(sMetro, 7.8, 1.0, () => {
        renderer.drawWorldBox(
          ctx,
          cam,
          6.6,
          9.4,
          0.02,
          0.16,
          sMetro,
          sMetro + 4.8,
          '#0F172A',
          '#1E293B',
          '#334155'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          6.35 - 0.055,
          6.35 + 0.055,
          0.04,
          2.02,
          sMetro - 0.055,
          sMetro + 0.055,
          '#475569',
          '#334155',
          '#64748B'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          6.35 - 0.24,
          6.35 + 0.24,
          2.01,
          2.49,
          sMetro - 0.05,
          sMetro + 0.05,
          '#1E293B',
          '#334155',
          '#475569',
          '#FACC15',
          1.0
        );
        const metroTex = renderer.getWorldSignTexture('METRO_M', 64, 64, (c, w, h) => {
          c.fillStyle = '#1E293B';
          c.fillRect(0, 0, w, h);
          c.strokeStyle = '#FACC15';
          c.lineWidth = 4;
          c.strokeRect(2, 2, w - 4, h - 4);
          c.fillStyle = '#FACC15';
          c.font = '800 40px "Outfit", sans-serif';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText('M', w * 0.5, h * 0.54);
        });
        const mFaceS = cam.camS < sMetro ? sMetro - 0.056 : sMetro + 0.056;
        renderer.drawTexturedQuadCross(ctx, cam, metroTex, mFaceS, 6.11, 6.59, 2.01, 2.49, 1);
      });
    }

    if (isDestinationTerminus && st.id === 'place-ditalie') {
      pushTermItem(st.s + 158, 0, 0.5, () => renderer.drawBufferStop(ctx, cam, st.s + 158, 0, timeMs));
    }
  }

export function drawOrlyDepotYardImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, engine: TramSimulationEngine, _timeMs: number, daylight: number) {
    const isSB = engine.direction === 'SOUTHBOUND';
    const dayFactor = 0.28 + daylight * 0.72;
    const trackCx = isSB ? 4.0 : -7.6;
    const sideShift = isSB ? 4.4 : -4.4; // voie atelier parallèle
    const hallLeft = Math.min(trackCx, trackCx + sideShift) - 2.6;
    const hallRight = Math.max(trackCx, trackCx + sideShift) + 2.6;
    const sPortal = isSB ? engine.routeLengthM + 434 : -484;
    const sRear = isSB ? engine.routeLengthM + 524 : -574;
    const sFar = isSB ? sRear : sPortal;
    const sNear = isSB ? sPortal : sRear;

    // Dalle béton de l'atelier du Dépôt T9 d'Orly
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(hallLeft - 1.5, 0.036, sFar),
        cam.projectRaw(hallRight + 1.5, 0.036, sFar),
        cam.projectRaw(hallRight + 1.5, 0.036, sNear),
        cam.projectRaw(hallLeft - 1.5, 0.036, sNear),
      ],
      renderer.shadeHex('#334155', dayFactor)
    );

    // Voie de garage parallèle à l'intérieur du dépôt
    const stabledCx = trackCx + sideShift;
    for (const rOff of [-0.72, 0.72]) {
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(stabledCx + rOff, 0.055, sNear),
        cam.projectRaw(stabledCx + rOff, 0.055, sFar),
        '#94A3B8',
        1.8
      );
    }

    // Rame Citadis garée en maintenance sur la voie voisine
    const stabledNearS = isSB ? engine.routeLengthM + 446 : -496;
    const stabledFarS = isSB ? engine.routeLengthM + 491 : -541;
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(stabledCx - 1.32, 3.35, stabledFarS),
        cam.projectRaw(stabledCx + 1.32, 3.35, stabledFarS),
        cam.projectRaw(stabledCx + 1.32, 0.32, stabledNearS),
        cam.projectRaw(stabledCx - 1.32, 0.32, stabledNearS),
      ],
      renderer.shadeHex('#CBD5E1', dayFactor * 0.9)
    );
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(stabledCx - 1.05, 2.75, stabledNearS),
        cam.projectRaw(stabledCx + 1.05, 2.75, stabledNearS),
        cam.projectRaw(stabledCx + 1.05, 1.05, stabledNearS),
        cam.projectRaw(stabledCx - 1.05, 1.05, stabledNearS),
      ],
      '#0F172A'
    );

    // Murs latéraux et toiture de la halle de maintenance
    const roofH = 6.9;
    const wallCol = renderer.shadeHex('#1E293B', dayFactor);
    const roofCol = renderer.shadeHex('#0F172A', dayFactor);
    for (const wx of [hallLeft, hallRight]) {
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(wx, roofH, sFar),
          cam.projectRaw(wx, roofH, sNear),
          cam.projectRaw(wx, 0.04, sNear),
          cam.projectRaw(wx, 0.04, sFar),
        ],
        wallCol
      );
    }
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(hallLeft, roofH, sFar),
        cam.projectRaw(hallRight, roofH, sFar),
        cam.projectRaw(hallRight, roofH, sNear),
        cam.projectRaw(hallLeft, roofH, sNear),
      ],
      roofCol
    );

    // Bandeau lumineux 3D fixe d'entrée "DÉPÔT T9 · ORLY" au portail
    const depotSignTex = renderer.getWorldSignTexture('DEPOT:PORTAL', 512, 104, (c, w, h) => {
      c.fillStyle = '#0F172A';
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#0EA5E9';
      c.fillRect(0, h * 0.78, w, h * 0.22);
      c.fillStyle = '#F8FAFC';
      c.font = '800 42px "Outfit", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('DÉPÔT T9 · ORLY', w * 0.5, h * 0.42);
    });
    renderer.drawTexturedQuadCross(ctx, cam, depotSignTex, sPortal, hallLeft, hallRight, 5.2, roofH, 2);
  }

export function drawWorkZoneMarkerImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, wz: WorkZoneState, sCone: number, timeMs: number) {
    for (const cx of [-2.05, 2.05]) {
      const pBase = cam.project(cx, 0.04, sCone);
      const pTop = cam.project(cx, 0.88, sCone);
      if (!pBase || !pTop) continue;
      const cScale = pBase.scale;
      const w = cScale * 0.36;
      const h = pBase.y - pTop.y;
      if (w < 1.5 || h < 2) continue;
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.moveTo(pTop.x, pTop.y);
      ctx.lineTo(pBase.x + w * 0.5, pBase.y);
      ctx.lineTo(pBase.x - w * 0.5, pBase.y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(pBase.x - w * 0.28, pTop.y + h * 0.42, w * 0.56, Math.max(1, h * 0.18));
      if (Math.round((sCone - wz.startS) / 16) % 2 === 0 && Math.floor(timeMs / 420) % 2 === 0) {
        ctx.fillStyle = '#FBBF24';
        ctx.beginPath();
        ctx.arc(pTop.x, pTop.y - 2, Math.max(1.2, w * 0.25), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Panneau temporaire TIV Chantier en 3D fixe avec épaisseur au début de la zone
    if (Math.abs(sCone - wz.startS) < 2) {
      const pt = cam.project(2.55, 2.15, wz.startS);
      if (pt && pt.scale * 0.45 >= 2) {
        renderer.drawWorldBox(
          ctx,
          cam,
          2.55 - 0.04,
          2.55 + 0.04,
          0.04,
          1.7,
          wz.startS - 0.04,
          wz.startS + 0.04,
          '#94A3B8',
          '#64748B',
          '#CBD5E1'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          2.1,
          3.0,
          1.7,
          2.6,
          wz.startS - 0.03,
          wz.startS + 0.03,
          '#334155',
          '#64748B',
          '#475569'
        );
        const tivTex = renderer.getWorldSignTexture(`WZTIV:${wz.limitKmh}`, 128, 128, (c, cw, ch) => {
          c.clearRect(0, 0, cw, ch);
          c.fillStyle = '#F59E0B';
          c.beginPath();
          c.arc(cw * 0.5, ch * 0.5, cw * 0.46, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = '#0F172A';
          c.lineWidth = 7;
          c.stroke();
          c.fillStyle = '#0F172A';
          c.font = '800 54px "JetBrains Mono", monospace';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(String(wz.limitKmh), cw * 0.5, ch * 0.53);
        });
        const wzFaceS = cam.camS < wz.startS ? wz.startS - 0.036 : wz.startS + 0.036;
        renderer.drawTexturedQuadCross(ctx, cam, tivTex, wzFaceS, 2.1, 3.0, 1.7, 2.6, 1);
      }
    }
  }

export function drawParallelVehicleImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, pv: ParallelVehicle, daylight: number, rainIntensity = 0) {
    const isBus = pv.type === 'BUS_RATP';
    const isVan = pv.type === 'VAN';
    const len = isBus ? 11.4 : isVan ? 5.2 : 4.35;
    const widthM = isBus ? 2.48 : 1.88;
    const heightM = isBus ? 3.02 : isVan ? 2.08 : 1.48;
    const dayFactor = 0.28 + daylight * 0.72;

    const sFront = pv.s + pv.dir * (len * 0.5);
    const sRear = pv.s - pv.dir * (len * 0.5);
    const xL = pv.laneX - widthM * 0.5;
    const xR = pv.laneX + widthM * 0.5;

    const faceS = pv.s < cam.camS ? sFront : sRear;
    const fBL = cam.project(xL, 0.16, faceS);
    const fBR = cam.project(xR, 0.16, faceS);
    const fTL = cam.project(xL, heightM, faceS);
    const fTR = cam.project(xR, heightM, faceS);

    const bodyCol = isBus ? '#F1F5F9' : pv.color;
    const innerX = pv.laneX < 0 ? xR : xL;

    // Ombre sous le véhicule sur la chaussée
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xL - 0.12, 0.03, sFront),
        cam.projectRaw(xR + 0.12, 0.03, sFront),
        cam.projectRaw(xR + 0.12, 0.03, sRear),
        cam.projectRaw(xL - 0.12, 0.03, sRear),
      ],
      'rgba(0, 0, 0, 0.45)'
    );

    // Toit profilé + blocs HVAC sur les bus RATP
    const roofInset = isBus ? 0.08 : 0.22;
    const sRoofF = isBus ? sFront : pv.s + pv.dir * (len * 0.22);
    const sRoofR = isBus ? sRear : pv.s - pv.dir * (len * 0.28);
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(xL + roofInset, heightM, sRoofF),
        cam.projectRaw(xR - roofInset, heightM, sRoofF),
        cam.projectRaw(xR - roofInset, heightM, sRoofR),
        cam.projectRaw(xL + roofInset, heightM, sRoofR),
      ],
      renderer.shadeHex(isBus ? '#00AA91' : bodyCol, Math.min(1.05, dayFactor * 0.92))
    );
    if (isBus) {
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(xL + 0.55, heightM + 0.18, pv.s + pv.dir * 2.5),
          cam.projectRaw(xR - 0.55, heightM + 0.18, pv.s + pv.dir * 2.5),
          cam.projectRaw(xR - 0.55, heightM + 0.18, pv.s - pv.dir * 1.5),
          cam.projectRaw(xL + 0.55, heightM + 0.18, pv.s - pv.dir * 1.5),
        ],
        renderer.shadeHex('#CBD5E1', dayFactor)
      );
    }

    // Flanc intérieur orienté vers la voie du tramway (carrosserie + vitres + roues)
    const beltY = isBus ? 1.15 : isVan ? 1.12 : 0.88;
    renderer.drawClippedQuad(
      ctx,
      cam,
      [
        cam.projectRaw(innerX, 0.2, sFront),
        cam.projectRaw(innerX, beltY, sFront),
        cam.projectRaw(innerX, beltY, sRear),
        cam.projectRaw(innerX, 0.2, sRear),
      ],
      renderer.shadeHex(isBus ? '#00AA91' : bodyCol, dayFactor * 0.86)
    );

    // Zone vitrée latérale avec montants (et passagers visibles dans les bus RATP)
    if (isBus) {
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(innerX, beltY, sFront),
          cam.projectRaw(innerX, heightM - 0.18, sFront),
          cam.projectRaw(innerX, heightM - 0.18, sRear),
          cam.projectRaw(innerX, beltY, sRear),
        ],
        renderer.shadeHex('#E2E8F0', dayFactor)
      );
      for (let b = 0; b < 5; b++) {
        const ws0 = sRear + pv.dir * (0.4 + b * 2.15);
        const ws1 = ws0 + pv.dir * 1.75;
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(innerX, beltY + 0.08, ws1),
            cam.projectRaw(innerX, heightM - 0.34, ws1),
            cam.projectRaw(innerX, heightM - 0.34, ws0),
            cam.projectRaw(innerX, beltY + 0.08, ws0),
          ],
          daylight < 0.65 ? 'rgba(254, 243, 199, 0.38)' : '#0F172A'
        );
        const pPax = cam.project(innerX, 1.85, (ws0 + ws1) * 0.5);
        if (pPax && pPax.scale > 4.5 && b % 2 === 0) {
          ctx.fillStyle = 'rgba(203, 213, 225, 0.65)';
          ctx.beginPath();
          ctx.arc(pPax.x, pPax.y, Math.max(1.5, pPax.scale * 0.09), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      // Flanc habitacle vitré profilé (berline / van)
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(innerX, beltY, sRoofF),
          cam.projectRaw(innerX - (pv.laneX < 0 ? 0.16 : -0.16), heightM - 0.04, sRoofF - pv.dir * 0.35),
          cam.projectRaw(innerX - (pv.laneX < 0 ? 0.16 : -0.16), heightM - 0.04, sRoofR + pv.dir * 0.25),
          cam.projectRaw(innerX, beltY, sRoofR),
        ],
        '#0F172A',
        renderer.shadeHex(bodyCol, dayFactor * 0.8),
        1.1
      );
    }

    // Roues latérales visibles sur le flanc
    for (const wS of [sFront - pv.dir * (len * 0.22), sRear + pv.dir * (len * 0.22)]) {
      const pw = cam.project(innerX, 0.34, wS);
      if (pw && pw.scale > 4) {
        const wr = Math.max(2, pw.scale * (isBus ? 0.44 : 0.32));
        ctx.fillStyle = '#090D12';
        ctx.beginPath();
        ctx.ellipse(pw.x, pw.y, wr * 0.65, wr, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#94A3B8';
        ctx.beginPath();
        ctx.ellipse(pw.x, pw.y, wr * 0.3, wr * 0.48, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Face frontale / arrière sculptée (uniquement si sa face est devant NEAR_Z, sans faire disparaître le véhicule entier)
    if (fBL && fBR && fTL && fTR) {
      const vx = Math.min(fBL.x, fBR.x);
      const vw = Math.abs(fBR.x - fBL.x);
      const vh = fBL.y - fTL.y;
      if (vw < 2 || vh < 2) return;
      const seeingFront = (pv.s > cam.camS && pv.dir < 0) || (pv.s < cam.camS && pv.dir > 0);

      // Pneus vus de face/arrière
      const tireW = Math.max(1, vw * 0.16);
      const tireH = Math.max(1, vh * 0.18);
      ctx.fillStyle = '#090D12';
      ctx.fillRect(vx + vw * 0.05, fBL.y - tireH * 0.5, tireW, tireH);
      ctx.fillRect(vx + vw * 0.95 - tireW, fBL.y - tireH * 0.5, tireW, tireH);

      // Bas de carrosserie + pare-chocs + habitacle trapézoïdal
      ctx.fillStyle = renderer.shadeHex(isBus ? '#F8FAFC' : bodyCol, dayFactor);
      ctx.beginPath();
      if (isBus) {
        ctx.roundRect(vx, fTL.y, vw, vh, Math.min(3, vw * 0.1));
      } else {
        ctx.moveTo(vx, fBL.y);
        ctx.lineTo(vx, fTL.y + vh * 0.44);
        ctx.lineTo(vx + vw * 0.14, fTL.y);
        ctx.lineTo(vx + vw * 0.86, fTL.y);
        ctx.lineTo(vx + vw, fTL.y + vh * 0.44);
        ctx.lineTo(vx + vw, fBL.y);
        ctx.closePath();
      }
      ctx.fill();

      // Pare-chocs inférieur sombre
      ctx.fillStyle = '#111827';
      ctx.fillRect(vx, fBL.y - vh * 0.14, vw, vh * 0.14);

      if (isBus) {
        ctx.fillStyle = '#00AA91';
        ctx.fillRect(vx, fTL.y + vh * 0.62, vw, vh * 0.25);
        ctx.fillStyle = '#0066CC';
        ctx.fillRect(vx, fTL.y, vw, vh * 0.08);
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(vx + vw * 0.08, fTL.y + vh * 0.18, vw * 0.84, vh * 0.4);
        ctx.fillStyle = '#090D12';
        ctx.fillRect(vx + vw * 0.14, fTL.y + vh * 0.07, vw * 0.72, Math.max(1.5, vh * 0.09));
        if (seeingFront && vw >= 30) {
          const busLedTex = renderer.getWorldSignTexture('BUS:183ORLY', 192, 32, (c, w, h) => {
            c.fillStyle = '#090D12';
            c.fillRect(0, 0, w, h);
            c.fillStyle = '#F59E0B';
            c.font = '800 22px "JetBrains Mono", monospace';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText('183 ORLY', w * 0.5, h * 0.54);
          });
          ctx.drawImage(busLedTex, vx + vw * 0.14, fTL.y + vh * 0.07, vw * 0.72, Math.max(2, vh * 0.09));
        }
      } else {
        ctx.fillStyle = '#0B131E';
        ctx.beginPath();
        ctx.moveTo(vx + vw * 0.09, fTL.y + vh * 0.44);
        ctx.lineTo(vx + vw * 0.18, fTL.y + vh * 0.08);
        ctx.lineTo(vx + vw * 0.82, fTL.y + vh * 0.08);
        ctx.lineTo(vx + vw * 0.91, fTL.y + vh * 0.44);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(186, 230, 253, 0.18)';
        ctx.fillRect(vx + vw * 0.22, fTL.y + vh * 0.12, vw * 0.18, vh * 0.28);

        if (seeingFront) {
          ctx.fillStyle = '#090D12';
          ctx.fillRect(vx + vw * 0.28, fBL.y - vh * 0.32, vw * 0.44, vh * 0.15);
        }
        if (vw > 16) {
          ctx.fillStyle = '#F8FAFC';
          ctx.fillRect(vx + vw * 0.37, fBL.y - vh * 0.18, vw * 0.26, Math.max(2, vh * 0.065));
        }
      }

      const lr = Math.max(2, vw * 0.12);
      const ly = fBL.y - vh * 0.34;
      if (seeingFront) {
        const lit = daylight < 0.82 || rainIntensity > 0.28;
        if (lit) {
          ctx.fillStyle = 'rgba(254, 240, 138, 0.32)';
          ctx.fillRect(vx + vw * 0.05, ly - lr * 0.3, lr * 1.45, lr * 1.3);
          ctx.fillRect(vx + vw * 0.95 - lr * 1.45, ly - lr * 0.3, lr * 1.45, lr * 1.3);
        }
        ctx.fillStyle = lit ? '#FEF9C3' : '#E2E8F0';
        ctx.fillRect(vx + vw * 0.07, ly, lr, lr * 0.65);
        ctx.fillRect(vx + vw * 0.93 - lr, ly, lr, lr * 0.65);
      } else {
        const isBraking = Boolean(pv.braking);
        if (isBraking || daylight < 0.78) {
          ctx.fillStyle = isBraking ? 'rgba(239, 68, 68, 0.44)' : 'rgba(239, 68, 68, 0.26)';
          ctx.fillRect(vx + vw * 0.04, ly - lr * 0.35, lr * 1.6, lr * 1.35);
          ctx.fillRect(vx + vw * 0.96 - lr * 1.6, ly - lr * 0.35, lr * 1.6, lr * 1.35);
        }
        ctx.fillStyle = isBraking ? '#FF3B30' : daylight < 0.78 ? '#EF4444' : '#B91C1C';
        ctx.fillRect(vx + vw * 0.07, ly, lr * 1.15, lr * 0.68);
        ctx.fillRect(vx + vw * 0.93 - lr * 1.15, ly, lr * 1.15, lr * 0.68);
        if (!isBus && vw > 16) {
          ctx.fillStyle = isBraking ? '#FF453A' : '#991B1B';
          ctx.fillRect(vx + vw * 0.38, fTL.y + vh * 0.09, vw * 0.24, Math.max(1.5, vh * (isBraking ? 0.04 : 0.025)));
        }
      }
    }
  }
