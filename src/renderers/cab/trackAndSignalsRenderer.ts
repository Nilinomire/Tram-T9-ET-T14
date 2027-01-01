/**
 * Rôle : Dessine les rails, traverses, ballast/gazon, caténaires/LAC, signaux R17/R25/TIV, passages à niveau T14, aiguillages et halos lumineux.
 * Lit : renderer (CabViewRenderer), cam (Camera3D), engine (segments, intersections, signs, speedZones, terminusSwitch, originSwitch, météo), t9LineData, t14Renderer.
 * Modifie : Uniquement le contexte CanvasRenderingContext2D, le tableau items et le cache de textures de panneaux.
 * Ne doit pas : Calculer les changements d'état de signalisation (lecture seule), modifier engine ou appeler React.
 */
import type { CabViewRenderer } from '../CabViewRenderer';
import { Camera3D, CameraOverride, CLOUD_PUFFS, NEAR_Z, ProjectedPoint, RainDrop } from './cabTypes';
import {
  R17_FLASHING_DISC_PERIOD_MS,
  computeSwitchSignalBarEndpoints,
  formatR17SignalPlaqueId,
  resolveR17DisplayAspect,
  resolveScreenVehicleDir,
  type SwitchBarDirection,
} from '../../sim/signalStateMachine';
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

export function drawTerminusTurnoutRailsImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, terminusS: number, diagonalActive: boolean, tiroirShuntOpen: boolean, branch2Active = false, includeTiroirCrossover = true) {
    // 1. Aiguillage diagonal d'entrée (30m avant le quai -> début du quai : terminusS - 76 .. terminusS - 46) — NE PAS MODIFIER
    const steps = 10;
    const sStart = terminusS - 76;
    const sEnd = terminusS - 46;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = sStart + (i / steps) * (sEnd - sStart);
        const sb = sStart + ((i + 1) / steps) * (sEnd - sStart);
        const xa = evaluateDiagonalTurnoutX(sa, terminusS) + railOffset;
        const xb = evaluateDiagonalTurnoutX(sb, terminusS) + railOffset;
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          diagonalActive ? '#E2E8F0' : '#94A3B8',
          diagonalActive ? 2.6 : 1.9
        );
      }
    }
    // Boîtier moteur d'aiguillage au sol + voyant bleu de contrôle de lame verrouillée
    const mot = cam.project(1.35, 0.14, sStart);
    if (mot) {
      const mw = mot.scale * 0.35;
      if (mw >= 1.5) {
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(mot.x - mw * 0.5, mot.y - mw * 0.5, mw, mw * 0.7);
        ctx.fillStyle = diagonalActive ? '#38BDF8' : '#E2E8F0';
        ctx.beginPath();
        ctx.arc(mot.x, mot.y - mw * 0.55, Math.max(1.2, mw * 0.22), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (!includeTiroirCrossover) return;

    // 2. Crossover de sortie du tiroir (zone commune terminusS + 42 -> Voie 2 départ terminusS + 6)
    const cStart = terminusS + 6;
    const cEnd = terminusS + 42;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = cStart + (i / steps) * (cEnd - cStart);
        const sb = cStart + ((i + 1) / steps) * (cEnd - cStart);
        const xa = evaluateTiroirCrossoverX(sa, terminusS) + railOffset;
        const xb = evaluateTiroirCrossoverX(sb, terminusS) + railOffset;
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          tiroirShuntOpen ? '#FBBF24' : '#EF4444',
          tiroirShuntOpen ? 2.8 : 2.1
        );
      }
    }
    // Aiguillage physique du tiroir (moteur au sol + lanterne d'occupation de la voie de départ)
    const motTiroir = cam.project(1.35, 0.14, cEnd);
    if (motTiroir) {
      const mw = motTiroir.scale * 0.42;
      if (mw >= 1.5) {
        ctx.fillStyle = tiroirShuntOpen ? '#F59E0B' : '#DC2626';
        ctx.fillRect(motTiroir.x - mw * 0.5, motTiroir.y - mw * 0.5, mw, mw * 0.75);
        ctx.fillStyle = tiroirShuntOpen ? '#22C55E' : '#EF4444';
        ctx.beginPath();
        ctx.arc(motTiroir.x, motTiroir.y - mw * 0.55, Math.max(1.8, mw * 0.34), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Faisceau en Y vers Tiroir parallèle gauche (Branche 2 : terminusS + 52 .. +86)
    const yStart = terminusS + 52;
    const yEnd = terminusS + 86;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = yStart + (i / steps) * (yEnd - yStart);
        const sb = yStart + ((i + 1) / steps) * (yEnd - yStart);
        const xa = evaluateTerminusTiroirBranchX(sa, terminusS, 2) + railOffset;
        const xb = evaluateTerminusTiroirBranchX(sb, terminusS, 2) + railOffset;
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          branch2Active ? '#FBBF24' : '#94A3B8',
          branch2Active ? 2.6 : 1.9
        );
      }
    }
    const motY = cam.project(-0.95, 0.14, yStart);
    if (motY) {
      const mw = motY.scale * 0.38;
      if (mw >= 1.5) {
        ctx.fillStyle = branch2Active ? '#F59E0B' : '#334155';
        ctx.fillRect(motY.x - mw * 0.5, motY.y - mw * 0.5, mw, mw * 0.75);
        ctx.fillStyle = branch2Active ? '#F97316' : '#22C55E';
        ctx.beginPath();
        ctx.arc(motY.x, motY.y - mw * 0.55, Math.max(1.8, mw * 0.34), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

export function drawOriginTurnoutRailsImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, originS: number, diagonalActive: boolean, tiroirShuntOpen: boolean, includeTiroirCrossover = true, branch2Active = false) {
    const steps = 10;
    // 1. Aiguillage diagonal d'entrée à l'origine (Voie 2 arrivée -> Voie 1 départ : originS + 54 .. originS + 24) — NE PAS MODIFIER
    const dStart = originS + 24;
    const dEnd = originS + 54;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = dStart + (i / steps) * (dEnd - dStart);
        const sb = dStart + ((i + 1) / steps) * (dEnd - dStart);
        const xa = evaluateOriginDiagonalTurnoutX(sa, originS) + railOffset;
        const xb = evaluateOriginDiagonalTurnoutX(sb, originS) + railOffset;
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          diagonalActive ? '#E2E8F0' : '#94A3B8',
          diagonalActive ? 2.6 : 1.9
        );
      }
    }
    const motDiag = cam.project(-2.25, 0.14, dEnd);
    if (motDiag) {
      const mw = motDiag.scale * 0.35;
      if (mw >= 1.5) {
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(motDiag.x - mw * 0.5, motDiag.y - mw * 0.5, mw, mw * 0.7);
        ctx.fillStyle = diagonalActive ? '#38BDF8' : '#E2E8F0';
        ctx.beginPath();
        ctx.arc(motDiag.x, motDiag.y - mw * 0.55, Math.max(1.2, mw * 0.22), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (!includeTiroirCrossover) return;

    // 2. Crossover de sortie du tiroir origine (zone commune originS - 96 -> Voie 1 départ originS - 60)
    const cStart = originS - 96;
    const cEnd = originS - 60;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = cStart + (i / steps) * (cEnd - cStart);
        const sb = cStart + ((i + 1) / steps) * (cEnd - cStart);
        const xa = evaluateOriginTiroirCrossoverX(sa, originS) + railOffset;
        const xb = evaluateOriginTiroirCrossoverX(sb, originS) + railOffset;
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          tiroirShuntOpen ? '#FBBF24' : '#EF4444',
          tiroirShuntOpen ? 2.8 : 2.1
        );
      }
    }
    const motOrig = cam.project(-2.25, 0.14, cStart);
    if (motOrig) {
      const mw = motOrig.scale * 0.42;
      if (mw >= 1.5) {
        ctx.fillStyle = tiroirShuntOpen ? '#F59E0B' : '#DC2626';
        ctx.fillRect(motOrig.x - mw * 0.5, motOrig.y - mw * 0.5, mw, mw * 0.75);
        ctx.fillStyle = tiroirShuntOpen ? '#22C55E' : '#EF4444';
        ctx.beginPath();
        ctx.arc(motOrig.x, motOrig.y - mw * 0.55, Math.max(1.8, mw * 0.34), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Faisceau en Y vers Tiroir parallèle droit (Branche 2 : originS - 106 .. -140)
    const yEnd = originS - 106;
    const yStart = originS - 140;
    for (const railOffset of [-0.72, 0.72]) {
      for (let i = 0; i < steps; i++) {
        const sa = yStart + (i / steps) * (yEnd - yStart);
        const sb = yStart + ((i + 1) / steps) * (yEnd - yStart);
        const xa = evaluateOriginTiroirBranchX(sa, originS, 2) + railOffset;
        const xb = evaluateOriginTiroirBranchX(sb, originS, 2) + railOffset;
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xa, 0.058, sa),
          cam.projectRaw(xb, 0.058, sb),
          branch2Active ? '#FBBF24' : '#94A3B8',
          branch2Active ? 2.6 : 1.9
        );
      }
    }
    const motOrigY = cam.project(-2.55, 0.14, yEnd);
    if (motOrigY) {
      const mw = motOrigY.scale * 0.38;
      if (mw >= 1.5) {
        ctx.fillStyle = branch2Active ? '#F59E0B' : '#334155';
        ctx.fillRect(motOrigY.x - mw * 0.5, motOrigY.y - mw * 0.5, mw, mw * 0.75);
        ctx.fillStyle = branch2Active ? '#F97316' : '#22C55E';
        ctx.beginPath();
        ctx.arc(motOrigY.x, motOrigY.y - mw * 0.55, Math.max(1.8, mw * 0.34), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

export function drawTerminusSwitchSignalImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, sw: TerminusSwitchSignal, xPos = 2.25, faceDir: 1 | -1 = -1) {
    const mastTop = cam.project(xPos, 3.35, sw.s);
    if (!mastTop || mastTop.scale * 0.66 < 2) return;

    const hw = 0.33;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - 0.065,
      xPos + 0.065,
      0.02,
      3.35 - hw,
      sw.s - 0.065,
      sw.s + 0.065,
      '#94A3B8',
      '#64748B',
      '#CBD5E1'
    );

    const depthHalf = 0.12;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      3.35 - hw,
      3.35 + hw,
      sw.s - depthHalf,
      sw.s + depthHalf,
      '#090D12',
      '#1E293B',
      '#334155',
      '#94A3B8',
      1.1
    );

    // Visière pare-soleil supérieure + socle béton
    const swVisor0 = faceDir > 0 ? sw.s + depthHalf : sw.s - depthHalf - 0.14;
    const swVisor1 = faceDir > 0 ? sw.s + depthHalf + 0.14 : sw.s - depthHalf;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      3.35 + hw - 0.05,
      3.35 + hw + 0.03,
      swVisor0,
      swVisor1,
      '#0F172A',
      '#1E293B',
      '#334155'
    );

    const frontFacing = renderer.isSignalFrontFacing(cam, sw.s, faceDir);
    if (!frontFacing) return;

    const faceS = sw.s + faceDir * (depthHalf + 0.006);
    const barDir: SwitchBarDirection =
      sw.aspect === 'RED_HORIZONTAL'
        ? 'STOP'
        : sw.aspect === 'GREEN_VERTICAL'
          ? 'STRAIGHT'
          : 'LEFT';
    const aspectColor =
      barDir === 'STOP'
        ? '#EF4444'
        : barDir === 'STRAIGHT'
          ? '#22C55E'
          : '#F97316';
    const aspectGlow =
      barDir === 'STOP'
        ? 'rgba(239, 68, 68, 0.28)'
        : barDir === 'STRAIGHT'
          ? 'rgba(34, 197, 94, 0.28)'
          : 'rgba(249, 115, 22, 0.28)';
    const barHalf = hw * 0.64;
    const ep = computeSwitchSignalBarEndpoints(faceDir, barDir, barHalf);
    const pA = cam.projectRaw(xPos + ep.x0, 3.35 + ep.y0, faceS);
    const pB = cam.projectRaw(xPos + ep.x1, 3.35 + ep.y1, faceS);
    const boxPx = mastTop.scale * hw * 2;
    renderer.drawClippedLine(ctx, cam, pA, pB, aspectGlow, Math.max(2.6, boxPx * 0.34));
    renderer.drawClippedLine(ctx, cam, pA, pB, aspectColor, Math.max(1.2, boxPx * 0.16));
    const atm = renderer.currentAtmosphere;
    if (atm.bloomStrength > 0.08) {
      const pc = cam.project(xPos, 3.35, faceS);
      if (pc) {
        const bKey = barDir === 'STOP' ? 'red' : barDir === 'STRAIGHT' ? 'green' : 'orange';
        renderer.drawLightBloom(ctx, pc.x, pc.y, Math.max(6, boxPx * (1.25 + atm.bloomStrength * 1.15)), bKey, atm.bloomStrength * 0.62);
      }
    }
  }

export function drawTiroirShuntSignalImpl(
  renderer: CabViewRenderer,
  ctx: CanvasRenderingContext2D,
  cam: Camera3D,
  sPos: number,
  shuntOpen: boolean,
  xPos = -1.95,
  faceDir: 1 | -1 = 1,
  branchTag = 'AIG',
  routeKind: 'STRAIGHT' | 'LEFT' | 'RIGHT' = 'LEFT'
) {
    const mastTop = cam.project(xPos, 2.35, sPos);
    if (!mastTop || mastTop.scale * 0.78 < 2) return;

    const hw = 0.39;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - 0.06,
      xPos + 0.06,
      0.03,
      2.35 - hw,
      sPos - 0.06,
      sPos + 0.06,
      '#64748B',
      '#475569',
      '#94A3B8'
    );

    const depthHalf = 0.12;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      2.35 - hw,
      2.35 + hw,
      sPos - depthHalf,
      sPos + depthHalf,
      '#090D12',
      '#1E293B',
      '#334155',
      '#94A3B8',
      1.1
    );

    const tagDepthHalf = 0.06;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - 0.56,
      xPos + 0.56,
      2.35 - hw - 0.36,
      2.35 - hw - 0.04,
      sPos - tagDepthHalf,
      sPos + tagDepthHalf,
      '#0F172A',
      '#1E293B',
      '#334155'
    );

    const frontFacing = renderer.isSignalFrontFacing(cam, sPos, faceDir);
    if (!frontFacing) return;

    const faceS = sPos + faceDir * (depthHalf + 0.006);
    const barHalf = hw * 0.62;
    const barDir: SwitchBarDirection = shuntOpen ? routeKind : 'STOP';
    const isStraightOpen = shuntOpen && routeKind === 'STRAIGHT';
    const barColor = !shuntOpen ? '#EF4444' : isStraightOpen ? '#34D399' : '#F97316';
    const barGlow = !shuntOpen
      ? 'rgba(239, 68, 68, 0.28)'
      : isStraightOpen
        ? 'rgba(52, 211, 153, 0.30)'
        : 'rgba(249, 115, 22, 0.28)';
    const ep = computeSwitchSignalBarEndpoints(faceDir, barDir, barHalf);
    const pA = cam.projectRaw(xPos + ep.x0, 2.35 + ep.y0, faceS);
    const pB = cam.projectRaw(xPos + ep.x1, 2.35 + ep.y1, faceS);
    const boxPx = mastTop.scale * hw * 2;
    renderer.drawClippedLine(ctx, cam, pA, pB, barGlow, Math.max(2.6, boxPx * 0.34));
    renderer.drawClippedLine(ctx, cam, pA, pB, barColor, Math.max(1.4, boxPx * 0.16));
    const atm = renderer.currentAtmosphere;
    if (atm.bloomStrength > 0.08) {
      const pc = cam.project(xPos, 2.35, faceS);
      if (pc) {
        renderer.drawLightBloom(
          ctx,
          pc.x,
          pc.y,
          Math.max(6, boxPx * (1.2 + atm.bloomStrength * 1.1)),
          !shuntOpen ? 'red' : isStraightOpen ? 'green' : 'orange',
          atm.bloomStrength * 0.58
        );
      }
    }

    const tagKey = `SHUNT:${branchTag}:${shuntOpen ? routeKind : 'STOP'}`;
    const tagTex = renderer.getWorldSignTexture(tagKey, 192, 56, (c, w, h) => {
      c.fillStyle = '#0F172A';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = !shuntOpen ? '#EF4444' : isStraightOpen ? '#10B981' : '#F59E0B';
      c.lineWidth = 4;
      c.strokeRect(2, 2, w - 4, h - 4);
      c.fillStyle = !shuntOpen ? '#FCA5A5' : isStraightOpen ? '#6EE7B7' : '#FDE047';
      c.font = '800 24px "JetBrains Mono", monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(shuntOpen ? `${branchTag} · LIBRE` : `${branchTag} · FERMÉ`, w * 0.5, h * 0.54, w - 12);
    });
    const tagFaceS = sPos + faceDir * (tagDepthHalf + 0.006);
    renderer.drawTexturedQuadCross(
      ctx,
      cam,
      tagTex,
      tagFaceS,
      xPos - 0.56,
      xPos + 0.56,
      2.35 - hw - 0.36,
      2.35 - hw - 0.04,
      1
    );
  }

export function drawTiroirEntrySignalImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, sPos: number, aspect: TerminusSwitchAspect, xPos = 1.65, faceDir: 1 | -1 = -1) {
    const mastTop = cam.project(xPos, 2.55, sPos);
    if (!mastTop || mastTop.scale * 0.8 < 2) return;

    const hw = 0.4;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - 0.06,
      xPos + 0.06,
      0.03,
      2.55 - hw,
      sPos - 0.06,
      sPos + 0.06,
      '#64748B',
      '#475569',
      '#94A3B8'
    );

    const depthHalf = 0.12;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      2.55 - hw,
      2.55 + hw,
      sPos - depthHalf,
      sPos + depthHalf,
      '#090D12',
      '#1E293B',
      '#334155',
      '#94A3B8',
      1.1
    );

    const tagDepthHalf = 0.06;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - 0.64,
      xPos + 0.64,
      2.55 - hw - 0.36,
      2.55 - hw - 0.04,
      sPos - tagDepthHalf,
      sPos + tagDepthHalf,
      '#0F172A',
      '#1E293B',
      '#334155'
    );

    const frontFacing = renderer.isSignalFrontFacing(cam, sPos, faceDir);
    if (!frontFacing) return;

    const faceS = sPos + faceDir * (depthHalf + 0.006);
    const isGreen = aspect === 'GREEN_VERTICAL';
    const isOrange = aspect === 'ORANGE_DIAGONAL';
    const barHalf = hw * 0.64;
    const barDir: SwitchBarDirection = isGreen ? 'STRAIGHT' : isOrange ? 'LEFT' : 'STOP';
    const ep = computeSwitchSignalBarEndpoints(faceDir, barDir, barHalf);
    const pA = cam.projectRaw(xPos + ep.x0, 2.55 + ep.y0, faceS);
    const pB = cam.projectRaw(xPos + ep.x1, 2.55 + ep.y1, faceS);
    const boxPx = mastTop.scale * hw * 2;
    renderer.drawClippedLine(
      ctx,
      cam,
      pA,
      pB,
      isGreen ? 'rgba(52, 211, 153, 0.30)' : isOrange ? 'rgba(249, 115, 22, 0.30)' : 'rgba(239, 68, 68, 0.30)',
      Math.max(2.6, boxPx * 0.34)
    );
    renderer.drawClippedLine(
      ctx,
      cam,
      pA,
      pB,
      isGreen ? '#34D399' : isOrange ? '#F97316' : '#EF4444',
      Math.max(1.4, boxPx * 0.17)
    );
    const atm = renderer.currentAtmosphere;
    if (atm.bloomStrength > 0.08) {
      const pc = cam.project(xPos, 2.55, faceS);
      if (pc) {
        renderer.drawLightBloom(ctx, pc.x, pc.y, Math.max(6, boxPx * (1.25 + atm.bloomStrength * 1.15)), isGreen ? 'green' : isOrange ? 'orange' : 'red', atm.bloomStrength * 0.62);
      }
    }

    const tagTex = renderer.getWorldSignTexture(`TENTRY:${aspect}`, 208, 56, (c, w, h) => {
      c.fillStyle = '#0F172A';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = isGreen ? '#10B981' : isOrange ? '#F97316' : '#EF4444';
      c.lineWidth = 4;
      c.strokeRect(2, 2, w - 4, h - 4);
      c.fillStyle = isGreen ? '#6EE7B7' : isOrange ? '#FDBA74' : '#FCA5A5';
      c.font = '800 22px "JetBrains Mono", monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(
        isGreen ? 'TIROIR · T1' : isOrange ? 'TIROIR · T2' : 'TIROIR · OCCUPÉ',
        w * 0.5,
        h * 0.54,
        w - 12
      );
    });
    const tagFaceS = sPos + faceDir * (tagDepthHalf + 0.006);
    renderer.drawTexturedQuadCross(
      ctx,
      cam,
      tagTex,
      tagFaceS,
      xPos - 0.64,
      xPos + 0.64,
      2.55 - hw - 0.36,
      2.55 - hw - 0.04,
      1
    );
  }

export function drawBufferStopImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, sBuf: number, centerX: number, timeMs: number) {
    const pulse = 0.55 + 0.45 * Math.sin(timeMs * 0.0045);
    const pAnchor = cam.project(centerX, 0.5, sBuf);
    if (!pAnchor) return;

    renderer.drawWorldBox(
      ctx,
      cam,
      centerX - 1.0,
      centerX + 1.0,
      0.04,
      1.02,
      sBuf - 0.45,
      sBuf + 0.45,
      '#DC2626',
      '#991B1B',
      '#B91C1C',
      '#FACC15',
      1.2
    );
    renderer.drawWorldBox(
      ctx,
      cam,
      centerX - 1.08,
      centerX + 1.08,
      0.76,
      0.98,
      sBuf - 0.5,
      sBuf + 0.5,
      '#DC2626',
      '#991B1B',
      '#FACC15'
    );
    for (const bx of [centerX - 0.54, centerX + 0.54]) {
      renderer.drawWorldBox(
        ctx,
        cam,
        bx - 0.14,
        bx + 0.14,
        0.44,
        0.68,
        sBuf - 0.58,
        sBuf + 0.58,
        '#1E293B',
        '#0F172A',
        '#334155'
      );
    }

    const lampFaceS = cam.camS < sBuf ? sBuf - 0.51 : sBuf + 0.51;
    const lampL = cam.project(centerX - 0.42, 0.87, lampFaceS);
    const lampR = cam.project(centerX + 0.42, 0.87, lampFaceS);
    if (lampL && lampR) {
      const r = Math.max(1.2, lampL.scale * 0.12);
      ctx.fillStyle = pulse > 0.35 ? '#FF3B30' : '#7F1D1D';
      ctx.beginPath();
      ctx.arc(lampL.x, lampL.y, r, 0, Math.PI * 2);
      ctx.arc(lampR.x, lampR.y, r, 0, Math.PI * 2);
      ctx.fill();
      if (pulse > 0.35 && renderer.currentAtmosphere.bloomStrength > 0.08) {
        const bAlpha = renderer.currentAtmosphere.bloomStrength * (0.45 + 0.25 * pulse);
        const bRad = Math.max(5, r * (4.2 + renderer.currentAtmosphere.bloomStrength * 2.5));
        renderer.drawLightBloom(ctx, lampL.x, lampL.y, bRad, 'red', bAlpha);
        renderer.drawLightBloom(ctx, lampR.x, lampR.y, bRad, 'red', bAlpha);
      }
    }
  }

export function drawOrlyDepotSignalImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, cam: Camera3D, sig: OrlyDepotSignal, xPos: number, faceDir: 1 | -1) {
    const mastTop = cam.project(xPos, 2.85, sig.s);
    if (!mastTop || mastTop.scale * 0.72 < 2) return;

    const hw = 0.36;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - 0.06,
      xPos + 0.06,
      0.03,
      2.85 - hw,
      sig.s - 0.06,
      sig.s + 0.06,
      '#64748B',
      '#475569',
      '#94A3B8'
    );

    const depthHalf = 0.12;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - hw,
      xPos + hw,
      2.85 - hw,
      2.85 + hw,
      sig.s - depthHalf,
      sig.s + depthHalf,
      '#090D12',
      '#1E293B',
      '#334155',
      '#94A3B8',
      1.1
    );

    const tagDepthHalf = 0.06;
    renderer.drawWorldBox(
      ctx,
      cam,
      xPos - 0.64,
      xPos + 0.64,
      2.85 - hw - 0.36,
      2.85 - hw - 0.04,
      sig.s - tagDepthHalf,
      sig.s + tagDepthHalf,
      '#0F172A',
      '#1E293B',
      '#334155'
    );

    const frontFacing = renderer.isSignalFrontFacing(cam, sig.s, faceDir);
    if (!frontFacing) return;

    const faceS = sig.s + faceDir * (depthHalf + 0.006);
    const isDepot = sig.aspect === 'TO_DEPOT';
    const isLine = sig.aspect === 'TO_LINE';
    const aspectColor = isDepot ? '#F97316' : isLine ? '#22C55E' : '#EF4444';
    const aspectGlow = isDepot
      ? 'rgba(249, 115, 22, 0.30)'
      : isLine
        ? 'rgba(34, 197, 94, 0.30)'
        : 'rgba(239, 68, 68, 0.30)';
    const barHalf = hw * 0.64;
    const barDir: SwitchBarDirection = isDepot ? 'RIGHT' : isLine ? 'STRAIGHT' : 'STOP';
    const ep = computeSwitchSignalBarEndpoints(faceDir, barDir, barHalf);
    const pA = cam.projectRaw(xPos + ep.x0, 2.85 + ep.y0, faceS);
    const pB = cam.projectRaw(xPos + ep.x1, 2.85 + ep.y1, faceS);
    const boxPx = mastTop.scale * hw * 2;
    renderer.drawClippedLine(ctx, cam, pA, pB, aspectGlow, Math.max(2.6, boxPx * 0.34));
    renderer.drawClippedLine(ctx, cam, pA, pB, aspectColor, Math.max(1.4, boxPx * 0.17));
    const atm = renderer.currentAtmosphere;
    if (atm.bloomStrength > 0.08) {
      const pc = cam.project(xPos, 2.85, faceS);
      if (pc) {
        renderer.drawLightBloom(ctx, pc.x, pc.y, Math.max(6, boxPx * (1.25 + atm.bloomStrength * 1.15)), isDepot ? 'orange' : isLine ? 'green' : 'red', atm.bloomStrength * 0.6);
      }
    }

    const tagTex = renderer.getWorldSignTexture(`DEPOT:${sig.aspect}`, 208, 56, (c, w, h) => {
      c.fillStyle = '#0F172A';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = aspectColor;
      c.lineWidth = 4;
      c.strokeRect(2, 2, w - 4, h - 4);
      c.fillStyle = isDepot ? '#FDBA74' : isLine ? '#86EFAC' : '#FCA5A5';
      c.font = '800 22px "JetBrains Mono", monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(isDepot ? 'DÉPÔT T9' : isLine ? 'TIROIR' : 'OCCUPÉ', w * 0.5, h * 0.54, w - 12);
    });
    const tagFaceS = sig.s + faceDir * (tagDepthHalf + 0.006);
    renderer.drawTexturedQuadCross(
      ctx,
      cam,
      tagTex,
      tagFaceS,
      xPos - 0.64,
      xPos + 0.64,
      2.85 - hw - 0.36,
      2.85 - hw - 0.04,
      1
    );
  }

export function drawIntersectionSurfaceImpl(renderer: CabViewRenderer, ctx: CanvasRenderingContext2D, ix: IntersectionState, cam: Camera3D) {
    const sNear = ix.s - ix.widthM * 0.5;
    const sFar = ix.s + ix.widthM * 0.5;

    if (ix.isT3aCrossing) {
      // Jonction ferroviaire Boulevard Masséna : croisement en losange T9 × T3a
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(-58, 0.036, ix.s + 4.4),
          cam.projectRaw(58, 0.036, ix.s + 4.4),
          cam.projectRaw(58, 0.036, ix.s - 4.4),
          cam.projectRaw(-58, 0.036, ix.s - 4.4),
        ],
        '#2C343F'
      );
      // Quais T3a Porte de Choisy visibles sur le Boulevard Masséna (gauche & droite)
      for (const [qx0, qx1, qs0, qs1] of [
        [-42, -16.5, ix.s - 7.1, ix.s - 4.35],
        [15.5, 41, ix.s + 4.35, ix.s + 7.1],
      ] as const) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(qx0, 0.34, qs1),
            cam.projectRaw(qx1, 0.34, qs1),
            cam.projectRaw(qx1, 0.34, qs0),
            cam.projectRaw(qx0, 0.34, qs0),
          ],
          '#CBD5E1'
        );
      }
      // 4 rails acier perpendiculaires du Tramway T3a
      for (const sRail of [ix.s - 2.85, ix.s - 1.35, ix.s + 1.35, ix.s + 2.85]) {
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(-58, 0.056, sRail),
          cam.projectRaw(58, 0.056, sRail),
          '#CBD5E1',
          2.2
        );
      }
      // Cœurs d'aiguillage / croisements en acier moulé sur Voie 1 et Voie 2
      for (const cx of [-3.6, 0]) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(cx - 0.95, 0.044, ix.s + 3.2),
            cam.projectRaw(cx + 0.95, 0.044, ix.s + 3.2),
            cam.projectRaw(cx + 0.95, 0.044, ix.s - 3.2),
            cam.projectRaw(cx - 0.95, 0.044, ix.s - 3.2),
          ],
          '#475569'
        );
      }
      // Lignes d'arrêt R17 T3a (avant la traversée des voies T9)
      for (const [stopX, s0, s1] of [
        [-7.6, ix.s - 3.5, ix.s - 0.5],
        [4.3, ix.s + 0.5, ix.s + 3.5],
      ] as const) {
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(stopX, 0.056, s0),
          cam.projectRaw(stopX, 0.056, s1),
          'rgba(248, 250, 252, 0.85)',
          2.4
        );
      }
    } else if (ix.kind === 'INTERSECTION') {
      if (ix.isLevelCrossing) {
        // Chaussée routière départementale continue (-48m .. +48m) sous les voitures et barrières PN
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(-48, 0.033, sFar),
            cam.projectRaw(48, 0.033, sFar),
            cam.projectRaw(48, 0.033, sNear),
            cam.projectRaw(-48, 0.033, sNear),
          ],
          '#2E3744'
        );
        // Lignes axiales routières discontinues de part et d'autre du passage à niveau
        for (const [rx0, rx1] of [
          [-44, -36],
          [-30, -22],
          [-16, -8.5],
          [8.5, 16],
          [22, 30],
          [36, 44],
        ] as const) {
          renderer.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(rx0, 0.037, ix.s),
            cam.projectRaw(rx1, 0.037, ix.s),
            'rgba(226, 232, 240, 0.52)',
            1.6
          );
        }
        // Platelage caoutchouc/bois entre les rails de la voie unique (-1.05m .. +1.05m)
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(-1.05, 0.039, sFar),
            cam.projectRaw(1.05, 0.039, sFar),
            cam.projectRaw(1.05, 0.039, sNear),
            cam.projectRaw(-1.05, 0.039, sNear),
          ],
          '#1E293B'
        );
        // Lignes blanches d'arrêt automobilistes avant les barrières SAL-2 (à -6.8m et +6.8m)
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(-6.8, 0.041, sNear + 0.35),
          cam.projectRaw(-6.8, 0.041, sFar - 0.35),
          '#FFFFFF',
          2.6
        );
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(6.8, 0.041, sNear + 0.35),
          cam.projectRaw(6.8, 0.041, sFar - 0.35),
          '#FFFFFF',
          2.6
        );
      } else if (ix.isRoundabout) {
        // Tabliers de traversée nord et sud du grand rond-point 2 voies sur la plateforme [-5.8, +2.2]
        const R = ix.roundaboutRadiusM ?? 38;
        const cx = ROUNDABOUT_CENTER_X;
        const midLaneR = R * 0.72;
        const bandHalf = Math.min(9.5, R * 0.2);
        for (const sMid of [ix.s + midLaneR, ix.s - midLaneR]) {
          renderer.rbRampQuadScratch[0] = cam.projectRaw(-5.8, 0.036, sMid + bandHalf);
          renderer.rbRampQuadScratch[1] = cam.projectRaw(2.2, 0.036, sMid + bandHalf);
          renderer.rbRampQuadScratch[2] = cam.projectRaw(2.2, 0.036, sMid - bandHalf);
          renderer.rbRampQuadScratch[3] = cam.projectRaw(-5.8, 0.036, sMid - bandHalf);
          renderer.drawClippedQuad(ctx, cam, renderer.rbRampQuadScratch, '#2C333D');

          // Lignes de cédez-le-passage discontinues + triangles blancs avant le gabarit tram
          const xStop = sMid > ix.s ? 2.85 : -6.45;
          const xPoint = sMid > ix.s ? 2.15 : -5.75;
          for (let ds = -bandHalf + 0.8; ds <= bandHalf - 0.8; ds += 1.45) {
            renderer.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(xStop, 0.041, sMid + ds - 0.42),
              cam.projectRaw(xStop, 0.041, sMid + ds + 0.42),
              'rgba(248, 250, 252, 0.90)',
              2.4
            );
          }
          for (let ds = -4.2; ds <= 4.2; ds += 2.8) {
            renderer.rbRampQuadScratch[0] = cam.projectRaw(xStop + (sMid > ix.s ? 0.9 : -0.9), 0.042, sMid + ds - 0.48);
            renderer.rbRampQuadScratch[1] = cam.projectRaw(xStop + (sMid > ix.s ? 0.9 : -0.9), 0.042, sMid + ds + 0.48);
            renderer.rbRampQuadScratch[2] = cam.projectRaw(xPoint, 0.042, sMid + ds);
            renderer.rbRampQuadScratch[3] = renderer.rbRampQuadScratch[2];
            renderer.drawClippedQuad(ctx, cam, renderer.rbRampQuadScratch, 'rgba(248, 250, 252, 0.84)');
          }
        }
        // Îlot central en béton traversé entre les deux arcs de circulation
        const rIsl = R * 0.44;
        renderer.rbRampQuadScratch[0] = cam.projectRaw(-5.8, 0.029, ix.s + rIsl * 0.78);
        renderer.rbRampQuadScratch[1] = cam.projectRaw(2.2, 0.029, ix.s + rIsl * 0.78);
        renderer.rbRampQuadScratch[2] = cam.projectRaw(2.2, 0.029, ix.s - rIsl * 0.78);
        renderer.rbRampQuadScratch[3] = cam.projectRaw(-5.8, 0.029, ix.s - rIsl * 0.78);
        renderer.drawClippedQuad(ctx, cam, renderer.rbRampQuadScratch, '#3B4654');

        // Séparateur concentrique des 2 voies sur l'anneau + cédez-le-passage en bout de bretelle
        for (let k = 0; k < 24; k++) {
          const a0 = (k / 24) * Math.PI * 2;
          const a1 = ((k + 0.46) / 24) * Math.PI * 2;
          const x0 = cx + Math.cos(a0) * midLaneR;
          const x1 = cx + Math.cos(a1) * midLaneR;
          if ((x0 < -6.2 && x1 < -6.2) || (x0 > 2.6 && x1 > 2.6)) {
            renderer.drawClippedLine(
              ctx,
              cam,
              cam.projectRaw(x0, 0.026, ix.s + Math.sin(a0) * midLaneR),
              cam.projectRaw(x1, 0.026, ix.s + Math.sin(a1) * midLaneR),
              'rgba(226, 232, 240, 0.60)',
              1.9
            );
          }
        }
        // Marquage cédez-le-passage aux entrées des bretelles Ouest & Est
        const outerLaneR = getRoundaboutLaneRadius(R, 0);
        for (const sideSign of [-1, 1] as const) {
          evaluateRoundaboutRampPoint(R, sideSign, 'APPROACH', outerLaneR, 0.92, renderer.rbSampleA);
          const nx = -Math.sin(renderer.rbSampleA.headingRad) * 2.9;
          const ns = Math.cos(renderer.rbSampleA.headingRad) * 2.9;
          renderer.drawClippedLine(
            ctx,
            cam,
            cam.projectRaw(renderer.rbSampleA.x + nx, 0.029, ix.s + renderer.rbSampleA.sOff + ns),
            cam.projectRaw(renderer.rbSampleA.x - nx, 0.029, ix.s + renderer.rbSampleA.sOff - ns),
            'rgba(248, 250, 252, 0.84)',
            2.2
          );
        }
        // Chevrons blancs bleutés + massifs arbustifs légers sur le pourtour de l'îlot central
        const chevR = rIsl + 0.85;
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2 + 0.2;
          const chX = cx + Math.cos(a) * chevR;
          const chS = ix.s + Math.sin(a) * chevR;
          if (chX < -6.3 || chX > 2.7) {
            const pSign = cam.project(chX, 0.62, chS);
            if (pSign && pSign.scale * 0.45 >= 2) {
              const sw = pSign.scale * 0.56;
              const sh = pSign.scale * 0.36;
              ctx.fillStyle = '#0F172A';
              ctx.fillRect(pSign.x - sw * 0.5, pSign.y - sh * 0.5, sw, sh);
              ctx.fillStyle = '#F8FAFC';
              ctx.beginPath();
              ctx.moveTo(pSign.x - sw * 0.26, pSign.y);
              ctx.lineTo(pSign.x + sw * 0.2, pSign.y - sh * 0.28);
              ctx.lineTo(pSign.x + sw * 0.2, pSign.y + sh * 0.28);
              ctx.closePath();
              ctx.fill();
            }
          }
          if (k % 2 === 0) {
            const shrubX = cx + Math.cos(a) * (rIsl * 0.56);
            const shrubS = ix.s + Math.sin(a) * (rIsl * 0.56);
            if (shrubX < -6.5 || shrubX > 2.9) {
              const pShrub = cam.project(shrubX, 0.55, shrubS);
              if (pShrub && pShrub.scale >= 2.2) {
                ctx.fillStyle = '#1E5228';
                ctx.beginPath();
                ctx.arc(pShrub.x, pShrub.y, Math.max(2, pShrub.scale * 0.95), 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
        }
      } else {
        // Tablier routier propre uniquement sur le gabarit tramway [-5.8, +2.2] à y=0.036 (au-dessus du gazon, sous les rails y=0.055)
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(-5.8, 0.036, sFar),
            cam.projectRaw(2.2, 0.036, sFar),
            cam.projectRaw(2.2, 0.036, sNear),
            cam.projectRaw(-5.8, 0.036, sNear),
          ],
          '#2C333D'
        );
        // Passages piétons latéraux et ligne de cédez-le-passage routier de part et d'autre des voies
        for (const sBand of [sNear + 0.9, sFar - 0.9]) {
          for (let xStripe = -13.5; xStripe <= -6.8; xStripe += 1.55) {
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(xStripe, 0.024, sBand + 0.6),
                cam.projectRaw(xStripe + 0.72, 0.024, sBand + 0.6),
                cam.projectRaw(xStripe + 0.72, 0.024, sBand - 0.6),
                cam.projectRaw(xStripe, 0.024, sBand - 0.6),
              ],
              'rgba(226, 232, 240, 0.45)'
            );
          }
          for (let xStripe = 3.0; xStripe <= 13.0; xStripe += 1.55) {
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(xStripe, 0.024, sBand + 0.6),
                cam.projectRaw(xStripe + 0.72, 0.024, sBand + 0.6),
                cam.projectRaw(xStripe + 0.72, 0.024, sBand - 0.6),
                cam.projectRaw(xStripe, 0.024, sBand - 0.6),
              ],
              'rgba(226, 232, 240, 0.45)'
            );
          }
        }
      }
    } else if (ix.kind === 'PEDESTRIAN' || ix.kind === 'PEDESTRIAN_R25') {
      const isSinglePed = renderer.lastEngine?.isSingleTrack ?? false;
      const trackL = isSinglePed ? -3.0 : -5.8;
      const trackR = isSinglePed ? 3.0 : 2.2;
      // Traversée piétonne tramway : enrobé noir uni sans zébra sur les voies
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(trackL, 0.038, sFar),
          cam.projectRaw(trackR, 0.038, sFar),
          cam.projectRaw(trackR, 0.038, sNear),
          cam.projectRaw(trackL, 0.038, sNear),
        ],
        '#1F2937'
      );
      // Passages piétons zébrés blancs alignés au même s sur les chaussées routières adjacentes
      if (!isSinglePed) {
        for (let xStripe = -13.6; xStripe <= -6.6; xStripe += 1.45) {
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(xStripe, 0.026, sFar - 0.35),
              cam.projectRaw(xStripe + 0.68, 0.026, sFar - 0.35),
              cam.projectRaw(xStripe + 0.68, 0.026, sNear + 0.35),
              cam.projectRaw(xStripe, 0.026, sNear + 0.35),
            ],
            'rgba(241, 245, 249, 0.78)'
          );
        }
        for (let xStripe = 2.8; xStripe <= 13.4; xStripe += 1.45) {
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(xStripe, 0.026, sFar - 0.35),
              cam.projectRaw(xStripe + 0.68, 0.026, sFar - 0.35),
              cam.projectRaw(xStripe + 0.68, 0.026, sNear + 0.35),
              cam.projectRaw(xStripe, 0.026, sNear + 0.35),
            ],
            'rgba(241, 245, 249, 0.78)'
          );
        }
      }
      if (ix.kind === 'PEDESTRIAN_R25') {
        // Chicanes piétonnes blanches métalliques de part et d'autre de la plateforme
        for (const bX of isSinglePed ? [-3.4, 3.4] : [-5.2, 2.5]) {
          for (const sOff of [-ix.widthM * 0.5 - 1.2, ix.widthM * 0.5 + 1.2]) {
            const bs = ix.s + sOff;
            renderer.drawWorldBox(
              ctx,
              cam,
              bX - 0.05,
              bX + 0.05,
              0.02,
              1.05,
              bs - 0.9,
              bs + 0.9,
              '#F8FAFC',
              '#E2E8F0',
              '#94A3B8'
            );
          }
        }
      }
    } else if (ix.kind === 'SPACING_SWITCH' && !ix.hasSwitchIndicator && !(renderer.lastEngine?.isSingleTrack ?? false)) {
      // Traversée piétonne interstation associée aux feux routiers autonomes (enrobé noir uni sur les voies)
      renderer.drawClippedQuad(
        ctx,
        cam,
        [
          cam.projectRaw(-5.8, 0.038, sFar),
          cam.projectRaw(2.2, 0.038, sFar),
          cam.projectRaw(2.2, 0.038, sNear),
          cam.projectRaw(-5.8, 0.038, sNear),
        ],
        '#1F2937'
      );
      for (let xStripe = -13.6; xStripe <= -6.6; xStripe += 1.45) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xStripe, 0.026, sFar - 0.35),
            cam.projectRaw(xStripe + 0.68, 0.026, sFar - 0.35),
            cam.projectRaw(xStripe + 0.68, 0.026, sNear + 0.35),
            cam.projectRaw(xStripe, 0.026, sNear + 0.35),
          ],
          'rgba(241, 245, 249, 0.78)'
        );
      }
      for (let xStripe = 2.8; xStripe <= 13.4; xStripe += 1.45) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xStripe, 0.026, sFar - 0.35),
            cam.projectRaw(xStripe + 0.68, 0.026, sFar - 0.35),
            cam.projectRaw(xStripe + 0.68, 0.026, sNear + 0.35),
            cam.projectRaw(xStripe, 0.026, sNear + 0.35),
          ],
          'rgba(241, 245, 249, 0.78)'
        );
      }
    }

    renderer.drawClippedLine(
      ctx,
      cam,
      cam.projectRaw(-1.4, 0.055, sNear),
      cam.projectRaw(1.4, 0.055, sNear),
      'rgba(255,255,255,0.78)',
      2.6
    );
  }

export function pushIntersectionToItemsImpl(renderer: CabViewRenderer, items: { dist: number; draw: () => void }[], maxDrawDist: number, ctx: CanvasRenderingContext2D, cam: Camera3D, ix: IntersectionState, timeMs = 0, daylight = 1, rainIntensity = 0, isEmergency = false, isBlocking = false, t3aTrams: T3aCrossingTram[] = [], t3aSignalAspect: R17Aspect = 'HORIZONTAL') {
    const pushIxItem = (worldS: number, worldX: number, worldY: number, draw: () => void, bias = 0) => {
      const p = cam.projectRaw(worldX, worldY, worldS);
      if (p.rz < -36 || p.rz > maxDrawDist + 35) return;
      items.push({ dist: p.rz + bias, draw });
    };

    if (ix.isT3aCrossing) {
      const dayFactor = 0.28 + daylight * 0.72;
      for (const t of t3aTrams) {
        const sTrack = t.sTrack ?? (t.dir === 1 ? ix.s - 2.1 : ix.s + 2.1);
        const noseX = t.x;
        const tailX = t.x - t.dir * 31.5;
        const cLeft = Math.min(noseX, tailX);
        const cRight = Math.max(noseX, tailX);
        const midX = (cLeft + cRight) * 0.5;
        pushIxItem(sTrack, midX, 1.5, () => {
          renderer.drawClippedQuad(
            ctx,
            cam,
            [
              cam.projectRaw(cLeft - 0.2, 0.052, sTrack + 1.35),
              cam.projectRaw(cRight + 0.2, 0.052, sTrack + 1.35),
              cam.projectRaw(cRight + 0.2, 0.052, sTrack - 1.35),
              cam.projectRaw(cLeft - 0.2, 0.052, sTrack - 1.35),
            ],
            'rgba(2, 6, 23, 0.45)'
          );
          const numMods = 5;
          for (let m = 0; m < numMods; m++) {
            const m0 = cLeft + (m / numMods) * (cRight - cLeft) + 0.16;
            const m1 = cLeft + ((m + 1) / numMods) * (cRight - cLeft) - 0.16;
            const faceS = cam.camS < sTrack ? sTrack - 1.18 : sTrack + 1.18;
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(m0, 0.34, faceS),
                cam.projectRaw(m0, 3.22, faceS),
                cam.projectRaw(m1, 3.22, faceS),
                cam.projectRaw(m1, 0.34, faceS),
              ],
              renderer.shadeHex('#E2E8F0', dayFactor)
            );
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(m0, 0.34, faceS),
                cam.projectRaw(m0, 1.05, faceS),
                cam.projectRaw(m1, 1.05, faceS),
                cam.projectRaw(m1, 0.34, faceS),
              ],
              renderer.shadeHex('#00A88F', dayFactor)
            );
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(m0 + 0.22, 1.18, faceS),
                cam.projectRaw(m0 + 0.22, 2.58, faceS),
                cam.projectRaw(m1 - 0.22, 2.58, faceS),
                cam.projectRaw(m1 - 0.22, 1.18, faceS),
              ],
              daylight < 0.65 ? 'rgba(254, 240, 185, 0.42)' : '#0F172A'
            );
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(m0, 3.22, sTrack + 1.18),
                cam.projectRaw(m1, 3.22, sTrack + 1.18),
                cam.projectRaw(m1, 3.22, sTrack - 1.18),
                cam.projectRaw(m0, 3.22, sTrack - 1.18),
              ],
              renderer.shadeHex('#CBD5E1', dayFactor * 0.92)
            );
          }
          const pMid = (cLeft + cRight) * 0.5;
          const pPantoB = cam.project(pMid, 3.24, sTrack);
          const pPantoT = cam.project(pMid, 5.4, sTrack);
          if (pPantoB && pPantoT) {
            ctx.strokeStyle = '#94A3B8';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(pPantoB.x, pPantoB.y);
            ctx.lineTo(pPantoT.x, pPantoT.y);
            ctx.stroke();
          }
          const pNose = cam.project(noseX, 0.92, sTrack);
          if (pNose && pNose.rz > 1) {
            const ns = pNose.scale;
            ctx.fillStyle = '#FEF08A';
            ctx.beginPath();
            ctx.arc(pNose.x, pNose.y, Math.max(1.5, ns * 0.18), 0, Math.PI * 2);
            ctx.fill();
          }
          const pTail = cam.project(tailX, 0.92, sTrack);
          if (pTail && pTail.rz > 1) {
            const ts = pTail.scale;
            ctx.fillStyle = '#EF4444';
            ctx.beginPath();
            ctx.arc(pTail.x, pTail.y, Math.max(1.5, ts * 0.16), 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }
    } else if (ix.kind === 'INTERSECTION') {
      const rbR = ix.isRoundabout ? (ix.roundaboutRadiusM ?? 28) : 0;
      for (const v of ix.vehicles) {
        const isRoundaboutArm =
          ix.isRoundabout && (v.roundaboutPhase === 'APPROACH' || v.roundaboutPhase === 'EXIT');
        const isCirc = ix.isRoundabout && !isRoundaboutArm && v.roundaboutAngleRad !== undefined;
        const ang = v.roundaboutAngleRad ?? 0;
        const laneR = isCirc
          ? (v.roundaboutRingRadiusM ?? getRoundaboutLaneRadius(rbR, v.roundaboutLaneIdx ?? 0))
          : 0;
        const vx = isCirc ? ROUNDABOUT_CENTER_X + Math.cos(ang) * laneR : v.lateralPos;
        const sLane = isRoundaboutArm
          ? ix.s + (v.roundaboutArmS ?? (v.lane === 0 ? -3.1 : 3.1))
          : isCirc
            ? ix.s + (v.roundaboutArmS ?? Math.sin(ang) * laneR)
            : ix.s + (v.lane === 0 ? -2.3 : 2.3);
        const headRad = v.roundaboutHeadingRad;
        let worldDx: number;
        let worldDs: number;
        if (ix.isRoundabout && headRad !== undefined) {
          worldDx = Math.cos(headRad);
          worldDs = Math.sin(headRad);
        } else if (isRoundaboutArm) {
          worldDx = v.roundaboutPhase === 'APPROACH'
            ? (v.roundaboutArmSide === 1 ? -1 : 1)
            : (v.roundaboutArmSide === 1 ? 1 : -1);
          worldDs = 0;
        } else if (isCirc) {
          worldDx = -Math.sin(ang);
          worldDs = Math.cos(ang);
        } else {
          worldDx = v.lane === 0 ? 1 : -1;
          worldDs = 0;
        }
        const { faceSign, foreshorten: rawForeshorten } = resolveScreenVehicleDir(
          worldDx,
          worldDs,
          cam.cosYaw,
          cam.sinYaw
        );
        const foreshorten = ix.isRoundabout ? rawForeshorten : 1.0;
        pushIxItem(sLane, vx, 0.8, () => {
          const pBase = cam.project(vx, 0.05, sLane);
          if (!pBase) return;
          const vScale = pBase.scale;
          const wPx =
            vScale * (v.type === 'BUS' ? 7.4 : v.type === 'VAN' ? 4.8 : 4.1) * foreshorten;
          const hPx = vScale * (v.type === 'BUS' ? 2.95 : v.type === 'VAN' ? 2.15 : v.type === 'SUV' ? 1.72 : 1.52);
          if (wPx < 2 || hPx < 1.5) return;
          const hazardOn = v.strandedOnRails && Math.floor(timeMs / 280) % 2 === 0;

          renderer.drawDetailedSideProfileVehicle(
            ctx,
            pBase.x,
            pBase.y,
            wPx,
            hPx,
            faceSign,
            {
              kind: v.type,
              color: v.color,
              braking: v.braking,
              daylight,
              rainIntensity,
              hazardFlash: hazardOn,
              girouette: v.type === 'BUS' ? '183' : undefined,
            }
          );

          if (v.strandedOnRails && wPx >= 42 && pBase.rz < 55) {
            const bw = wPx * 0.55;
            const bh = bw * 0.21;
            if (bw >= 34 && bh >= 8) {
              ctx.fillStyle = hazardOn ? 'rgba(245, 158, 11, 0.94)' : 'rgba(180, 83, 9, 0.9)';
              ctx.beginPath();
              ctx.roundRect(pBase.x - bw * 0.5, pBase.y - hPx - bh - 4, bw, bh, Math.max(2, bh * 0.2));
              ctx.fill();
              ctx.fillStyle = '#0F172A';
              ctx.font = `800 ${Math.round(bh * 0.6)}px "Outfit", sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('! KLAXON (H)', pBase.x, pBase.y - hPx - bh * 0.5 - 4, bw - 6);
            }
          }
        });
      }

      if (isEmergency) {
        const oscX = Math.sin(timeMs * 0.0022) * 5.2;
        const emWorldDx = Math.cos(timeMs * 0.0022) >= 0 ? 1 : -1;
        const { faceSign: emFaceSign } = resolveScreenVehicleDir(emWorldDx, 0, cam.cosYaw, cam.sinYaw);
        pushIxItem(ix.s + 0.3, oscX, 0.9, () => {
          const pEm = cam.project(oscX, 0.06, ix.s + 0.3);
          if (!pEm) return;
          const eScale = pEm.scale;
          const wPx = eScale * 4.9;
          const hPx = eScale * 2.25;
          if (wPx >= 2.5) {
            const flashA = Math.floor(timeMs / 130) % 2 === 0;
            renderer.drawDetailedSideProfileVehicle(ctx, pEm.x, pEm.y, wPx, hPx, emFaceSign, {
              kind: 'SAMU',
              color: '#F8FAFC',
              braking: false,
              daylight,
              rainIntensity,
              emergencyFlash: flashA,
            });
          }
        });
      }

      if (isBlocking) {
        const { faceSign: blkFaceSign } = resolveScreenVehicleDir(1, 0, cam.cosYaw, cam.sinYaw);
        pushIxItem(ix.s - 0.8, -1.55, 0.8, () => {
          const pBlk = cam.project(-1.55, 0.06, ix.s - 0.8);
          if (!pBlk) return;
          const bScale = pBlk.scale;
          const wPx = bScale * 3.9;
          const hPx = bScale * 1.55;
          if (wPx >= 2.5) {
            renderer.drawDetailedSideProfileVehicle(ctx, pBlk.x, pBlk.y, wPx, hPx, blkFaceSign, {
              kind: 'SUV',
              color: '#475569',
              braking: true,
              daylight,
              rainIntensity,
              hazardFlash: Math.floor(timeMs / 360) % 2 === 0,
            });
          }
        });
      }
    } else if ((ix.kind === 'PEDESTRIAN' || ix.kind === 'PEDESTRIAN_R25') && !ix.r25Active && ix.phase === 'ROAD_GREEN') {
      for (let p = 0; p < 2; p++) {
        const px = -5.5 + ((ix.pedestriansOffset + p * 4.5) % 10);
        const pz = ix.s + (p === 0 ? -0.7 : 0.7);
        pushIxItem(pz, px, 0.8, () => {
          const pFoot = cam.project(px, 0.05, pz);
          const pHead = cam.project(px, 1.72, pz);
          if (!pFoot || !pHead) return;
          const ph = pFoot.y - pHead.y;
          if (ph > 4) {
            ctx.fillStyle = p === 0 ? '#E2E8F0' : '#38BDF8';
            ctx.fillRect(pFoot.x - ph * 0.14, pHead.y + ph * 0.22, ph * 0.28, ph * 0.78);
            ctx.fillStyle = '#FDBA74';
            ctx.beginPath();
            ctx.arc(pFoot.x, pHead.y + ph * 0.14, ph * 0.12, 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }
    }

    const rbSignalR = ix.isRoundabout ? (ix.roundaboutRadiusM ?? 38) : 0;
    const sSignal = ix.isRoundabout ? ix.s - rbSignalR - 3.5 : ix.s - ix.widthM * 0.5 - 2.5;
    const sSignalRev = ix.isRoundabout ? ix.s + rbSignalR + 3.5 : ix.s + ix.widthM * 0.5 + 2.5;

    const isAutoRoadLightSpacing =
      ix.kind === 'SPACING_SWITCH' &&
      !ix.hasSwitchIndicator &&
      !(renderer.lastEngine?.isSingleTrack ?? false);

    const drawRoadOrPedPost = (xPost: number, sPost: number, faceDir: 1 | -1) => {
      const frontFacing = renderer.isSignalFrontFacing(cam, sPost, faceDir);
      if (ix.kind === 'INTERSECTION' || isAutoRoadLightSpacing) {
        const roadPoleTop = cam.project(xPost, 3.6, sPost);
        if (roadPoleTop && roadPoleTop.scale > 4.5) {
          renderer.drawWorldBox(
            ctx,
            cam,
            xPost - 0.06,
            xPost + 0.06,
            0.02,
            2.76,
            sPost - 0.06,
            sPost + 0.06,
            '#334155',
            '#1E293B',
            '#475569'
          );
          const depthHalf = 0.11;
          renderer.drawWorldBox(
            ctx,
            cam,
            xPost - 0.34,
            xPost + 0.34,
            2.76,
            4.44,
            sPost - depthHalf,
            sPost + depthHalf,
            '#0B1117',
            '#1E293B',
            '#334155',
            '#475569',
            0.9
          );
          if (!frontFacing) return;

          const faceS = sPost + faceDir * (depthHalf + 0.006);
          // Feux routiers autonomes (non impactés par le tram) sur les interstations SPACING_SWITCH
          let roadRed: boolean;
          let roadAmber: boolean;
          let roadGreen: boolean;
          if (isAutoRoadLightSpacing) {
            const cycleSec = ((timeMs * 0.001 + Math.abs(ix.s) * 0.13) % 22 + 22) % 22;
            roadGreen = cycleSec < 11;
            roadAmber = cycleSec >= 11 && cycleSec < 14;
            roadRed = cycleSec >= 14;
          } else {
            roadRed = ix.phase !== 'ROAD_GREEN' && ix.phase !== 'ROAD_AMBER';
            roadAmber = ix.phase === 'ROAD_AMBER';
            roadGreen = ix.phase === 'ROAD_GREEN';
          }
          const lenses: [number, string, boolean, 'red' | 'amber' | 'green'][] = [
            [4.08, roadRed ? '#EF4444' : '#3F1D1D', roadRed, 'red'],
            [3.6, roadAmber ? '#F59E0B' : '#3B2F13', roadAmber, 'amber'],
            [3.12, roadGreen ? '#10B981' : '#143326', roadGreen, 'green'],
          ];
          const atm = renderer.currentAtmosphere;
          for (const [ly, col, active, bKey] of lenses) {
            const pl = cam.project(xPost, ly, faceS);
            if (pl) {
              const lr = Math.max(1.0, pl.scale * 0.18);
              ctx.fillStyle = col;
              ctx.beginPath();
              ctx.arc(pl.x, pl.y, lr, 0, Math.PI * 2);
              ctx.fill();
              if (active && atm.bloomStrength > 0.08 && Math.abs(sPost - cam.camS) <= 110) {
                renderer.drawLightBloom(
                  ctx,
                  pl.x,
                  pl.y,
                  Math.max(5.5, lr * (4.0 + atm.bloomStrength * 3.2)),
                  bKey,
                  atm.bloomStrength * 0.68
                );
              }
            }
          }
        }
      } else if (ix.kind === 'PEDESTRIAN_R25') {
        const px = xPost;
        const pedTop = cam.project(px, 2.75, sPost);
        if (pedTop && pedTop.scale > 4.2) {
          // Socle d'ancrage au sol
          renderer.drawWorldBox(
            ctx,
            cam,
            px - 0.14,
            px + 0.14,
            0.02,
            0.14,
            sPost - 0.14,
            sPost + 0.14,
            '#64748B',
            '#475569',
            '#94A3B8'
          );
          // Mât métallique 3D avec épaisseur
          renderer.drawWorldBox(
            ctx,
            cam,
            px - 0.06,
            px + 0.06,
            0.14,
            2.22,
            sPost - 0.06,
            sPost + 0.06,
            '#475569',
            '#334155',
            '#64748B'
          );
          // Caisson R25 3D épais (0.48 × 1.04 × 0.24 m)
          const depthHalf = 0.12;
          renderer.drawWorldBox(
            ctx,
            cam,
            px - 0.24,
            px + 0.24,
            2.22,
            3.26,
            sPost - depthHalf,
            sPost + depthHalf,
            '#0B1117',
            '#1E293B',
            '#334155',
            '#475569',
            0.9
          );
          // Visière pare-soleil supérieure en 3D
          const visorS0 = faceDir > 0 ? sPost + depthHalf : sPost - depthHalf - 0.14;
          const visorS1 = faceDir > 0 ? sPost + depthHalf + 0.14 : sPost - depthHalf;
          renderer.drawWorldBox(
            ctx,
            cam,
            px - 0.24,
            px + 0.24,
            3.18,
            3.26,
            visorS0,
            visorS1,
            '#1E293B',
            '#0F172A',
            '#334155'
          );
          // Balise sonore piétonne R25 (petit capot haut-parleur latéral réglementaire)
          renderer.drawWorldBox(
            ctx,
            cam,
            px - 0.16,
            px + 0.16,
            3.26,
            3.36,
            sPost - 0.08,
            sPost + 0.08,
            '#334155',
            '#1E293B',
            '#64748B'
          );
          if (!frontFacing) return;
          const faceS = sPost + faceDir * (depthHalf + 0.006);
          // Signal Piéton R25 (norme STRMTG / Île-de-France T9) :
          // Au repos : caisson totalement éteint (aucun bonhomme vert).
          // À l'approche du tram : bonhomme rouge clignotant + mention lumineuse rouge "STOP".
          const isR25Active = Boolean(ix.r25Active);
          const r25BlinkOn = isR25Active && Math.floor(timeMs / 400) % 2 === 0;

          const r25Tex = renderer.getWorldSignTexture(
            `R25:${isR25Active ? (r25BlinkOn ? 2 : 1) : 0}`,
            96,
            128,
            (c, cw, ch) => {
              c.fillStyle = '#070B0E';
              c.fillRect(0, 0, cw, ch);
              c.strokeStyle = isR25Active && r25BlinkOn ? '#7F1D1D' : '#334155';
              c.lineWidth = 3;
              c.strokeRect(2, 2, cw - 4, ch - 4);

              const uCx = cw * 0.5;
              const uCy = ch * 0.34;
              if (isR25Active) {
                if (r25BlinkOn) {
                  // Halo lumineux économique sans shadowBlur (dégradé radial très léger)
                  const haloGrad = c.createRadialGradient(uCx, uCy, 4, uCx, uCy, 36);
                  haloGrad.addColorStop(0, 'rgba(239, 68, 68, 0.45)');
                  haloGrad.addColorStop(0.6, 'rgba(239, 68, 68, 0.12)');
                  haloGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
                  c.fillStyle = haloGrad;
                  c.beginPath();
                  c.arc(uCx, uCy, 36, 0, Math.PI * 2);
                  c.fill();
                }
                c.fillStyle = r25BlinkOn ? '#EF4444' : '#3B0A0A';
                c.beginPath();
                c.arc(uCx, uCy - 17, 7.5, 0, Math.PI * 2);
                c.fill();
                c.fillRect(uCx - 5.5, uCy - 8, 11, 18);
                c.fillRect(uCx - 6.5, uCy + 10, 4.5, 16);
                c.fillRect(uCx + 2, uCy + 10, 4.5, 16);
                c.fillRect(uCx - 11, uCy - 6, 3.5, 14);
                c.fillRect(uCx + 7.5, uCy - 6, 3.5, 14);
              } else {
                // Totalement éteint au repos (aucun bonhomme vert)
                c.fillStyle = '#11161D';
                c.beginPath();
                c.arc(uCx, uCy - 17, 7.5, 0, Math.PI * 2);
                c.fill();
                c.fillRect(uCx - 5.5, uCy - 8, 11, 18);
                c.fillRect(uCx - 6.5, uCy + 10, 4.5, 16);
                c.fillRect(uCx + 2, uCy + 10, 4.5, 16);
              }

              // Mention lumineuse rouge "STOP" clignotante
              const lY = ch * 0.76;
              c.fillStyle = isR25Active ? (r25BlinkOn ? '#EF4444' : '#3B0A0A') : '#141B24';
              c.font = '900 28px "JetBrains Mono", Arial, sans-serif';
              c.textAlign = 'center';
              c.textBaseline = 'middle';
              c.fillText('STOP', cw * 0.5, lY);
            }
          );
          renderer.drawTexturedQuadCross(ctx, cam, r25Tex, faceS, px - 0.22, px + 0.22, 2.24, 3.24, 1);
        }
      } else if (ix.kind === 'PEDESTRIAN') {
        const px = xPost * 0.52;
        const pedTop = cam.project(px, 2.75, sPost);
        if (pedTop && pedTop.scale > 5.0) {
          renderer.drawWorldBox(
            ctx,
            cam,
            px - 0.045,
            px + 0.045,
            0.02,
            2.25,
            sPost - 0.045,
            sPost + 0.045,
            '#475569',
            '#334155',
            '#64748B'
          );
          const depthHalf = 0.09;
          renderer.drawWorldBox(
            ctx,
            cam,
            px - 0.23,
            px + 0.23,
            2.25,
            3.25,
            sPost - depthHalf,
            sPost + depthHalf,
            '#090D12',
            '#1E293B',
            '#334155'
          );
          if (!frontFacing) return;
          const faceS = sPost + faceDir * (depthHalf + 0.006);
          const pedGreen = ix.phase === 'ROAD_GREEN';
          const atm = renderer.currentAtmosphere;
          for (const [ly, col, active, bKey] of [
            [2.96, !pedGreen ? '#EF4444' : '#3F1D1D', !pedGreen, 'red'],
            [2.54, pedGreen ? '#10B981' : '#143326', pedGreen, 'green'],
          ] as const) {
            const pl = cam.project(px, ly, faceS);
            if (pl) {
              const pr = Math.max(1.0, pl.scale * 0.135);
              ctx.fillStyle = col;
              ctx.beginPath();
              ctx.arc(pl.x, pl.y, pr, 0, Math.PI * 2);
              ctx.fill();
              if (active && atm.bloomStrength > 0.08) {
                renderer.drawLightBloom(
                  ctx,
                  pl.x,
                  pl.y,
                  Math.max(4.5, pr * (3.8 + atm.bloomStrength * 2.8)),
                  bKey,
                  atm.bloomStrength * 0.56
                );
              }
            }
          }
        }
      }
    };

    const drawR17SacMast = (
      xMast: number,
      sMast: number,
      faceDir: 1 | -1,
      r17Aspect: IntersectionState['r17'],
      sacDiamond: boolean,
      sacExclamation: boolean,
      switchArrow: string
    ) => {
      const mastBase = cam.project(xMast, 0, sMast);
      const mastTop = cam.project(xMast, 3.85, sMast);
      if (!mastBase || !mastTop) return;

      const mScale = mastTop.scale;
      if (mScale * 0.56 < 2) return;

      // Socle d'ancrage en béton au pied du mât
      renderer.drawWorldBox(
        ctx,
        cam,
        xMast - 0.17,
        xMast + 0.17,
        0.02,
        0.15,
        sMast - 0.17,
        sMast + 0.17,
        '#64748B',
        '#475569',
        '#94A3B8'
      );

      renderer.drawWorldBox(
        ctx,
        cam,
        xMast - 0.075,
        xMast + 0.075,
        0.15,
        3.85,
        sMast - 0.075,
        sMast + 0.075,
        '#94A3B8',
        '#64748B',
        '#CBD5E1'
      );

      // Caisson principal R17 (0.26m d'épaisseur) + casquette pare-soleil + caisson SAC (0.20m)
      const r17HalfD = 0.13;
      renderer.drawWorldBox(
        ctx,
        cam,
        xMast - 0.28,
        xMast + 0.28,
        3.12,
        4.44,
        sMast - r17HalfD,
        sMast + r17HalfD,
        '#090D12',
        '#1E293B',
        '#334155',
        '#64748B',
        1.0
      );
      const visorS0 = faceDir > 0 ? sMast + r17HalfD : sMast - r17HalfD - 0.16;
      const visorS1 = faceDir > 0 ? sMast + r17HalfD + 0.16 : sMast - r17HalfD;
      renderer.drawWorldBox(
        ctx,
        cam,
        xMast - 0.28,
        xMast + 0.28,
        4.39,
        4.46,
        visorS0,
        visorS1,
        '#0F172A',
        '#1E293B',
        '#334155'
      );
      const sacHalfD = 0.1;
      renderer.drawWorldBox(
        ctx,
        cam,
        xMast - 0.28,
        xMast + 0.28,
        2.42,
        3.06,
        sMast - sacHalfD,
        sMast + sacHalfD,
        '#090D12',
        '#1E293B',
        '#334155',
        '#64748B',
        1.0
      );
      if (ix.hasSwitchIndicator) {
        renderer.drawWorldBox(
          ctx,
          cam,
          xMast - 0.28,
          xMast + 0.28,
          1.94,
          2.36,
          sMast - 0.08,
          sMast + 0.08,
          '#090D12',
          '#1E293B',
          '#334155',
          '#64748B',
          1.0
        );
      }

      const frontFacing = renderer.isSignalFrontFacing(cam, sMast, faceDir);
      if (!frontFacing) {
        const backS = sMast - faceDir * (r17HalfD + 0.004);
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xMast - 0.18, 4.15, backS),
          cam.projectRaw(xMast + 0.18, 4.15, backS),
          '#475569',
          Math.max(1, mScale * 0.08)
        );
        renderer.drawClippedLine(
          ctx,
          cam,
          cam.projectRaw(xMast - 0.18, 3.55, backS),
          cam.projectRaw(xMast + 0.18, 3.55, backS),
          '#475569',
          Math.max(1, mScale * 0.08)
        );
        return;
      }

      const displayAspect = resolveR17DisplayAspect(r17Aspect, ix.faultTimer, ix.faultMode);
      const isFlashingDiscOn =
        displayAspect === 'FLASHING_DISC' &&
        Math.floor(timeMs / (R17_FLASHING_DISC_PERIOD_MS * 0.5)) % 2 === 0;
      const isDiscLit = displayAspect === 'DISC' || isFlashingDiscOn;
      const isHorizLit = displayAspect === 'HORIZONTAL';
      const isVertLit = displayAspect === 'VERTICAL';
      const isDarkFault = displayAspect === 'DARK';

      const faceS = sMast + faceDir * (r17HalfD + 0.006);
      if (isHorizLit) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.22, 4.3, faceS),
            cam.projectRaw(xMast + 0.22, 4.3, faceS),
            cam.projectRaw(xMast + 0.22, 4.08, faceS),
            cam.projectRaw(xMast - 0.22, 4.08, faceS),
          ],
          'rgba(255, 255, 255, 0.24)'
        );
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.19, 4.26, faceS),
            cam.projectRaw(xMast + 0.19, 4.26, faceS),
            cam.projectRaw(xMast + 0.19, 4.12, faceS),
            cam.projectRaw(xMast - 0.19, 4.12, faceS),
          ],
          '#FFFFFF'
        );
      } else {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.18, 4.24, faceS),
            cam.projectRaw(xMast + 0.18, 4.24, faceS),
            cam.projectRaw(xMast + 0.18, 4.14, faceS),
            cam.projectRaw(xMast - 0.18, 4.14, faceS),
          ],
          isDarkFault ? 'rgba(148, 163, 184, 0.05)' : 'rgba(255, 255, 255, 0.1)'
        );
      }
      const pDisc = cam.project(xMast, 3.78, faceS);
      if (pDisc) {
        const dScale = pDisc.scale;
        if (isDiscLit) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
          ctx.beginPath();
          ctx.arc(pDisc.x, pDisc.y, Math.max(1.2, dScale * 0.135), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = isDiscLit
          ? '#FFFFFF'
          : isDarkFault
            ? 'rgba(148, 163, 184, 0.05)'
            : 'rgba(255,255,255,0.1)';
        ctx.beginPath();
        ctx.arc(pDisc.x, pDisc.y, Math.max(1.0, dScale * 0.095), 0, Math.PI * 2);
        ctx.fill();
      }
      if (isVertLit) {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.09, 3.58, faceS),
            cam.projectRaw(xMast + 0.09, 3.58, faceS),
            cam.projectRaw(xMast + 0.09, 3.18, faceS),
            cam.projectRaw(xMast - 0.09, 3.18, faceS),
          ],
          'rgba(255, 255, 255, 0.24)'
        );
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.065, 3.54, faceS),
            cam.projectRaw(xMast + 0.065, 3.54, faceS),
            cam.projectRaw(xMast + 0.065, 3.22, faceS),
            cam.projectRaw(xMast - 0.065, 3.22, faceS),
          ],
          '#FFFFFF'
        );
      } else {
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.055, 3.52, faceS),
            cam.projectRaw(xMast + 0.055, 3.52, faceS),
            cam.projectRaw(xMast + 0.055, 3.24, faceS),
            cam.projectRaw(xMast - 0.055, 3.24, faceS),
          ],
          isDarkFault ? 'rgba(148, 163, 184, 0.05)' : 'rgba(255, 255, 255, 0.1)'
        );
      }

      const sacDiamEff = !isDarkFault && sacDiamond;
      const sacExclEff = !isDarkFault && sacExclamation;
      const diamondBlinkOn = sacDiamEff && ix.sacBlinkPhase < 0.5;
      const sacKey = `SAC:${diamondBlinkOn ? 2 : sacDiamEff ? 1 : 0}:${sacExclEff ? 1 : 0}`;
      const sacTex = renderer.getWorldSignTexture(sacKey, 128, 128, (c, cw, ch) => {
        c.fillStyle = '#090D12';
        c.fillRect(0, 0, cw, ch);
        c.strokeStyle = '#64748B';
        c.lineWidth = 4;
        c.strokeRect(2, 2, cw - 4, ch - 4);
        // Cloison centrale entre les deux compartiments optiques SAC
        c.fillStyle = '#1E293B';
        c.fillRect(cw * 0.49, 4, 3, ch - 8);
        const dCx = cw * 0.27;
        const dCy = ch * 0.5;
        const dR = cw * 0.18;
        c.beginPath();
        c.moveTo(dCx, dCy - dR);
        c.lineTo(dCx + dR, dCy);
        c.lineTo(dCx, dCy + dR);
        c.lineTo(dCx - dR, dCy);
        c.closePath();
        c.fillStyle = diamondBlinkOn
          ? '#F97316'
          : sacDiamEff
            ? 'rgba(249, 115, 22, 0.22)'
            : 'rgba(249, 115, 22, 0.08)';
        c.fill();
        if (sacExclEff) {
          c.fillStyle = '#1E3A8A';
          c.fillRect(cw * 0.55, ch * 0.14, cw * 0.35, ch * 0.72);
          c.fillStyle = '#60A5FA';
        } else {
          c.fillStyle = 'rgba(30, 64, 175, 0.22)';
        }
        c.font = '800 76px "JetBrains Mono", monospace';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('!', cw * 0.725, ch * 0.54);
      });
      const sacFaceS = sMast + faceDir * (sacHalfD + 0.006);
      renderer.drawTexturedQuadCross(ctx, cam, sacTex, sacFaceS, xMast - 0.28, xMast + 0.28, 2.42, 3.06, 1);

      // Plaque d'identification réglementaire du mât (ex. C-14.1, S-03.2, E-08.1)
      if (mScale > 4.5) {
        const plaqueId = formatR17SignalPlaqueId(ix, faceDir === 1);
        const plaqueTex = renderer.getWorldSignTexture(`PLQ:${plaqueId}`, 112, 40, (c, cw, ch) => {
          c.fillStyle = '#0F172A';
          c.fillRect(0, 0, cw, ch);
          c.strokeStyle = '#CBD5E1';
          c.lineWidth = 3;
          c.strokeRect(2, 2, cw - 4, ch - 4);
          c.fillStyle = '#F8FAFC';
          c.font = '700 22px "JetBrains Mono", monospace';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(plaqueId, cw * 0.5, ch * 0.54, cw - 10);
        });
        const pYTop = ix.hasSwitchIndicator ? 1.88 : 2.34;
        renderer.drawTexturedQuadCross(
          ctx,
          cam,
          plaqueTex,
          sMast + faceDir * 0.088,
          xMast - 0.23,
          xMast + 0.23,
          pYTop - 0.2,
          pYTop,
          1
        );
      }

      // Halos lumineux / éblouissement doux la nuit, au crépuscule, pluie ou brouillard (sprite pré-calculé sans shadowBlur)
      const atm = renderer.currentAtmosphere;
      if (atm.bloomStrength > 0.08 && !isDarkFault) {
        const bStr = atm.bloomStrength;
        const pHBar = isHorizLit ? cam.project(xMast, 4.19, faceS) : null;
        if (pHBar) {
          const r = Math.max(7, pHBar.scale * (0.68 + bStr * 0.72));
          renderer.drawLightBloom(ctx, pHBar.x, pHBar.y, r, 'white', bStr * 0.68, 1.45, 0.85);
        }
        if (isDiscLit && pDisc) {
          const r = Math.max(7, pDisc.scale * (0.65 + bStr * 0.72));
          renderer.drawLightBloom(ctx, pDisc.x, pDisc.y, r, 'white', bStr * 0.72);
        }
        const pVBar = isVertLit ? cam.project(xMast, 3.38, faceS) : null;
        if (pVBar) {
          const r = Math.max(7, pVBar.scale * (0.68 + bStr * 0.72));
          renderer.drawLightBloom(ctx, pVBar.x, pVBar.y, r, 'white', bStr * 0.7, 0.85, 1.4);
        }
        if (diamondBlinkOn) {
          const pDiam = cam.project(xMast - 0.12, 2.74, sacFaceS);
          if (pDiam) {
            renderer.drawLightBloom(
              ctx,
              pDiam.x,
              pDiam.y,
              Math.max(6, pDiam.scale * (0.58 + bStr * 0.55)),
              'orange',
              bStr * 0.62
            );
          }
        }
        if (sacExclEff) {
          const pExc = cam.project(xMast + 0.12, 2.74, sacFaceS);
          if (pExc) {
            renderer.drawLightBloom(
              ctx,
              pExc.x,
              pExc.y,
              Math.max(6, pExc.scale * (0.56 + bStr * 0.5)),
              'blue',
              bStr * 0.56
            );
          }
        }
      }

      if (ix.hasSwitchIndicator) {
        const swTex = renderer.getWorldSignTexture(`SW:${switchArrow}`, 96, 72, (c, cw, ch) => {
          c.fillStyle = '#090D12';
          c.fillRect(0, 0, cw, ch);
          c.strokeStyle = '#64748B';
          c.lineWidth = 4;
          c.strokeRect(2, 2, cw - 4, ch - 4);
          c.fillStyle = '#E2E8F0';
          c.font = '700 50px "JetBrains Mono", monospace';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(switchArrow, cw * 0.5, ch * 0.52);
        });
        renderer.drawTexturedQuadCross(ctx, cam, swTex, sMast + faceDir * 0.086, xMast - 0.28, xMast + 0.28, 1.94, 2.36, 1);
      }

      if (rainIntensity > 0.3 && daylight < 0.85 && mastBase.rz < 95 && !isDarkFault) {
        const refCol = isHorizLit
          ? `rgba(248, 113, 113, ${(rainIntensity * 0.16).toFixed(2)})`
          : sacDiamEff
            ? `rgba(251, 146, 60, ${(rainIntensity * 0.14).toFixed(2)})`
            : `rgba(255, 255, 255, ${(rainIntensity * 0.1).toFixed(2)})`;
        renderer.drawClippedQuad(
          ctx,
          cam,
          [
            cam.projectRaw(xMast - 0.18, 0.02, sMast - 0.9),
            cam.projectRaw(xMast + 0.18, 0.02, sMast - 0.9),
            cam.projectRaw(xMast + 0.18, 0.02, sMast + 0.2),
            cam.projectRaw(xMast - 0.18, 0.02, sMast + 0.2),
          ],
          refCol
        );
      }
    };

    if (ix.isT3aCrossing) {
      for (const [tx, ts] of [
        [-8.2, ix.s - 4.3],
        [4.8, ix.s + 4.3],
      ] as const) {
        pushIxItem(ts, tx, 2.0, () => {
          const tt = cam.project(tx, 3.65, ts);
          if (tt && tt.scale * 0.48 >= 2) {
            renderer.drawWorldBox(
              ctx,
              cam,
              tx - 0.055,
              tx + 0.055,
              0.02,
              3.2,
              ts - 0.055,
              ts + 0.055,
              '#64748B',
              '#475569',
              '#94A3B8'
            );
            renderer.drawWorldBox(
              ctx,
              cam,
              tx - 0.11,
              tx + 0.11,
              3.2,
              4.1,
              ts - 0.24,
              ts + 0.24,
              '#1E293B',
              '#090D12',
              '#334155',
              '#00A88F',
              1.0
            );
            const bendT = cam.curveLookup(ts - cam.camS);
            const faceTx = cam.camX < tx + bendT ? tx - 0.115 : tx + 0.115;
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(faceTx, 3.96, ts - 0.16),
                cam.projectRaw(faceTx, 3.96, ts + 0.16),
                cam.projectRaw(faceTx, 3.84, ts + 0.16),
                cam.projectRaw(faceTx, 3.84, ts - 0.16),
              ],
              t3aSignalAspect === 'HORIZONTAL' ? '#FFFFFF' : 'rgba(255,255,255,0.12)'
            );
            renderer.drawClippedQuad(
              ctx,
              cam,
              [
                cam.projectRaw(faceTx, 3.55, ts - 0.06),
                cam.projectRaw(faceTx, 3.55, ts + 0.06),
                cam.projectRaw(faceTx, 3.28, ts + 0.06),
                cam.projectRaw(faceTx, 3.28, ts - 0.06),
              ],
              t3aSignalAspect === 'VERTICAL' ? '#FFFFFF' : 'rgba(255,255,255,0.12)'
            );
          }
        });
      }
    } else {
      if (!ix.isLevelCrossing) {
        if (ix.isRoundabout) {
          const R = ix.roundaboutRadiusM ?? 38;
          pushIxItem(ix.s + R + 1.4, 3.45, 2.0, () => drawRoadOrPedPost(3.45, ix.s + R + 1.4, -1));
          pushIxItem(ix.s - R - 1.4, -7.05, 2.0, () => drawRoadOrPedPost(-7.05, ix.s - R - 1.4, 1));
          // Panneaux de pré-signalisation / direction sur l'accotement extérieur des bretelles Est & Ouest
          for (const [signX, signS] of [
            [ROUNDABOUT_CENTER_X - R - 24, ix.s - 9.5],
            [ROUNDABOUT_CENTER_X + R + 24, ix.s + 9.5],
          ] as const) {
            pushIxItem(signS, signX, 1.5, () => {
              const pS = cam.project(signX, 2.2, signS);
              if (!pS || pS.scale * 0.9 < 4) return;
              const pBase = cam.project(signX, 0.02, signS);
              if (pBase) {
                ctx.strokeStyle = '#64748B';
                ctx.lineWidth = Math.max(1.4, pS.scale * 0.08);
                ctx.beginPath();
                ctx.moveTo(pBase.x, pBase.y);
                ctx.lineTo(pS.x, pS.y);
                ctx.stroke();
              }
              const tex = renderer.getWorldSignTexture('RB:DIR', 160, 128, (c, w, h) => {
                c.fillStyle = '#0F172A';
                c.fillRect(0, 0, w, h);
                c.fillStyle = '#0055A4';
                c.fillRect(4, 4, w - 8, 52);
                c.fillStyle = '#FFFFFF';
                c.font = '800 24px "Outfit", sans-serif';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText('GIRATOIRE', w * 0.5, 30);
                c.fillStyle = '#FFFFFF';
                c.fillRect(4, 60, w - 8, 62);
                c.fillStyle = '#0F172A';
                c.font = '800 20px "Outfit", sans-serif';
                c.fillText('TRAM PRIORITAIRE', w * 0.5, 92);
              });
              const sw = pS.scale * 1.15;
              const sh = pS.scale * 0.92;
              ctx.drawImage(tex, pS.x - sw * 0.5, pS.y - sh * 0.5, sw, sh);
            });
          }
        } else if (ix.kind === 'PEDESTRIAN_R25') {
          const isSingleR25 = renderer.lastEngine?.isSingleTrack ?? false;
          const r25RightX = isSingleR25 ? 3.1 : 3.55;
          const r25LeftX = isSingleR25 ? -3.1 : -7.15;
          const r25NearS = ix.s - ix.widthM * 0.5 - 0.9;
          const r25FarS = ix.s + ix.widthM * 0.5 + 0.9;
          // Feux R25 en 3D de part et d'autre des voies, alignés sur les hitboxes sans chevaucher les mâts R17
          pushIxItem(r25NearS, r25RightX, 2.0, () => drawRoadOrPedPost(r25RightX, r25NearS, -1));
          pushIxItem(r25NearS, r25LeftX, 2.0, () => drawRoadOrPedPost(r25LeftX, r25NearS, -1));
          pushIxItem(r25FarS, r25RightX, 2.0, () => drawRoadOrPedPost(r25RightX, r25FarS, 1));
          pushIxItem(r25FarS, r25LeftX, 2.0, () => drawRoadOrPedPost(r25LeftX, r25FarS, 1));
        } else if (isAutoRoadLightSpacing) {
          // Feux routiers autonomes (rouge/orange/vert indépendants du tram) sur les chaussées latérales
          pushIxItem(sSignal, -7.6, 2.0, () => drawRoadOrPedPost(-7.6, sSignal, -1));
          pushIxItem(sSignalRev, 4.2, 2.0, () => drawRoadOrPedPost(4.2, sSignalRev, 1));
        } else if (ix.kind !== 'SPACING_SWITCH') {
          pushIxItem(sSignal, -4.8, 2.0, () => drawRoadOrPedPost(-4.8, sSignal, -1));
          pushIxItem(sSignalRev, 2.65, 2.0, () => drawRoadOrPedPost(2.65, sSignalRev, 1));
        }
      }
    }

    const isSingle = renderer.lastEngine?.isSingleTrack ?? false;
    const revMastX = isSingle ? -2.25 : -5.85;
    const fwdMastX = 2.25;

    // Ligne blanche d'effet de signal R17 + boucle inductive de détection au sol
    const drawTrackLoopAndStopLine = (centerX: number, sStop: number, dirSign: 1 | -1) => {
      renderer.drawClippedLine(
        ctx,
        cam,
        cam.projectRaw(centerX - 1.15, 0.056, sStop),
        cam.projectRaw(centerX + 1.15, 0.056, sStop),
        'rgba(248, 250, 252, 0.85)',
        2.4
      );
      if (ix.kind === 'INTERSECTION' || ix.kind === 'PEDESTRIAN_R25') {
        const sLoop = sStop + dirSign * 2.2;
        const hwL = 0.56;
        const hlL = 0.95;
        const col = 'rgba(203, 213, 225, 0.42)';
        renderer.drawClippedLine(ctx, cam, cam.projectRaw(centerX - hwL, 0.052, sLoop - hlL), cam.projectRaw(centerX + hwL, 0.052, sLoop - hlL), col, 1.2);
        renderer.drawClippedLine(ctx, cam, cam.projectRaw(centerX + hwL, 0.052, sLoop - hlL), cam.projectRaw(centerX + hwL, 0.052, sLoop + hlL), col, 1.2);
        renderer.drawClippedLine(ctx, cam, cam.projectRaw(centerX + hwL, 0.052, sLoop + hlL), cam.projectRaw(centerX - hwL, 0.052, sLoop + hlL), col, 1.2);
        renderer.drawClippedLine(ctx, cam, cam.projectRaw(centerX - hwL, 0.052, sLoop + hlL), cam.projectRaw(centerX - hwL, 0.052, sLoop - hlL), col, 1.2);
      }
    };
    if (!ix.isLevelCrossing && !ix.isT3aCrossing) {
      pushIxItem(sSignal, 0, 0.05, () => drawTrackLoopAndStopLine(0, sSignal, -1), -2);
      pushIxItem(sSignalRev, isSingle ? 0 : -3.6, 0.05, () => drawTrackLoopAndStopLine(isSingle ? 0 : -3.6, sSignalRev, 1), -2);
    }

    // Armoire SLT de régulation carrefour à côté du mât R17 principal (détail urbain authentique)
    if (ix.kind === 'INTERSECTION' && !ix.isLevelCrossing && !ix.isT3aCrossing) {
      const cabX = fwdMastX + 1.05;
      const cabS = sSignal - 0.6;
      pushIxItem(cabS, cabX, 0.65, () => {
        const pCab = cam.project(cabX, 0.7, cabS);
        if (!pCab || pCab.scale * 0.6 < 2.2) return;
        renderer.drawWorldBox(
          ctx,
          cam,
          cabX - 0.34,
          cabX + 0.34,
          0.02,
          0.14,
          cabS - 0.24,
          cabS + 0.24,
          '#475569',
          '#334155',
          '#64748B'
        );
        renderer.drawWorldBox(
          ctx,
          cam,
          cabX - 0.29,
          cabX + 0.29,
          0.14,
          1.34,
          cabS - 0.2,
          cabS + 0.2,
          '#64748B',
          '#475569',
          '#94A3B8',
          '#334155',
          0.8
        );
        // Petite LED de veille sur l'armoire SLT (éteinte en cas de panne alimentation DARK)
        const faultDark = (ix.faultTimer ?? 0) > 0 && ix.faultMode === 'DARK';
        const pLed = cam.project(cabX, 1.08, cabS - 0.205);
        if (pLed && pLed.scale > 5 && !faultDark) {
          ctx.fillStyle = (ix.faultTimer ?? 0) > 0 ? '#F59E0B' : '#22C55E';
          ctx.beginPath();
          ctx.arc(pLed.x, pLed.y, Math.max(1.0, pLed.scale * 0.03), 0, Math.PI * 2);
          ctx.fill();
        }
      });
    }

    pushIxItem(sSignalRev, revMastX, 2.5, () =>
      drawR17SacMast(
        revMastX,
        sSignalRev,
        1,
        ix.r17Rev ?? ix.r17,
        ix.sacDiamondRev ?? ix.sacDiamond,
        ix.sacExclamationRev ?? ix.sacExclamation,
        '↓'
      )
    );
    pushIxItem(sSignal, fwdMastX, 2.5, () =>
      drawR17SacMast(fwdMastX, sSignal, -1, ix.r17, ix.sacDiamond, ix.sacExclamation, '↑')
    );

    if (ix.isRoundabout) {
      const sMid = ix.s;
      pushIxItem(sMid, revMastX, 2.5, () =>
        drawR17SacMast(
          revMastX,
          sMid,
          1,
          ix.r17Rev ?? ix.r17,
          ix.sacDiamondRev ?? ix.sacDiamond,
          ix.sacExclamationRev ?? ix.sacExclamation,
          '↓'
        )
      );
      pushIxItem(sMid, fwdMastX, 2.5, () =>
        drawR17SacMast(fwdMastX, sMid, -1, ix.r17, ix.sacDiamond, ix.sacExclamation, '↑')
      );
    }
  }
