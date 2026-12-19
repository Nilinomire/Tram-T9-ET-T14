import {
  ROUNDABOUT_CENTER_X,
  buildCurveLookup,
  evaluateDiagonalTurnoutX,
  evaluateOriginDiagonalTurnoutX,
  evaluateOrlyDepotBranchX,
  evaluateOriginTiroirBranchX,
  evaluateOriginTiroirCrossoverX,
  evaluateRoundaboutRampPoint,
  evaluateTerminusTiroirBranchX,
  evaluateTiroirCrossoverX,
  getOppositeTrackCenterOffsetAt,
  getRoundaboutLaneRadius,
  getSceneryAt,
} from '../sim/t9LineData';
import { TramSimulationEngine } from '../sim/tramEngine';

export class OverheadMapRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    engine: TramSimulationEngine
  ) {
    if (width <= 0 || height <= 0) return;

    const { tram, stations, intersections, segments } = engine;
    const pixelsPerMeter = Math.max(1.4, Math.min(2.6, height / 115));

    // Background
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, width, height);

    const centerX = width * 0.5;
    // Place tram nose around 32% from bottom so driver sees far ahead
    const noseScreenY = height * 0.68;

    const getCurveOffset = buildCurveLookup(segments, tram.s, 180, 4);
    const trackXAt = (sTarget: number) => {
      const ds = sTarget - tram.s;
      return centerX + getCurveOffset(ds) * 0.65 * pixelsPerMeter;
    };

    const yAt = (sTarget: number) => noseScreenY - (sTarget - tram.s) * pixelsPerMeter;

    const sMin = tram.s - 70;
    const sMax = tram.s + 140;

    // 1. Road Corridor & Grass/Ballast Trackbed
    const steps = 28;
    for (let i = 0; i < steps; i++) {
      const s0 = sMin + (i / steps) * (sMax - sMin);
      const s1 = sMin + ((i + 1) / steps) * (sMax - sMin);
      const seg = getSceneryAt(segments, (s0 + s1) * 0.5);
      const x0 = trackXAt(s0);
      const y0 = yAt(s0);
      const x1 = trackXAt(s1);
      const y1 = yAt(s1);

      if (engine.lineId === 'M7') {
        // Tunnel souterrain sombre ligne 7
        ctx.strokeStyle = '#090D12';
        ctx.lineWidth = 28 * pixelsPerMeter;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        ctx.strokeStyle = '#1E293B';
        ctx.lineWidth = 9.5 * pixelsPerMeter;
        ctx.beginPath();
        ctx.moveTo(x0 - 1.9 * pixelsPerMeter, y0);
        ctx.lineTo(x1 - 1.9 * pixelsPerMeter, y1);
        ctx.stroke();

        // Liseré rose officiel ligne 7
        ctx.strokeStyle = 'rgba(243, 164, 186, 0.32)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      } else if (engine.lineId === 'T14') {
        // Natural countryside grass
        ctx.strokeStyle = '#2D5A27';
        ctx.lineWidth = 32 * pixelsPerMeter;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        // Ballast bed (single track ~3.8m or passing loop at Couilly)
        const oppOff = engine.getOppTrackOffsetAt((s0 + s1) * 0.5);
        const bedCenterShift = (oppOff * 0.5) * pixelsPerMeter;
        const bedWidth = (Math.abs(oppOff) > 0.5 ? Math.abs(oppOff) + 4.0 : 3.8) * pixelsPerMeter;
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = bedWidth;
        ctx.beginPath();
        ctx.moveTo(x0 + bedCenterShift, y0);
        ctx.lineTo(x1 + bedCenterShift, y1);
        ctx.stroke();
      } else {
        const sMidCorridor = (s0 + s1) * 0.5;
        let inRbCorridor = false;
        for (const ix of intersections) {
          if (ix.isRoundabout) {
            const rbR = ix.roundaboutRadiusM ?? 38;
            if (Math.abs(sMidCorridor - ix.s) < rbR + 5) {
              inRbCorridor = true;
              break;
            }
          }
        }

        // Adjacent road lanes (coupées dans l'emprise circulaire des grands ronds-points)
        if (!inRbCorridor) {
          ctx.strokeStyle = '#1E293B';
          ctx.lineWidth = 24 * pixelsPerMeter;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        }

        // Tramway dedicated bed spanning both tracks
        const oppOff = engine.getOppTrackOffsetAt(sMidCorridor);
        const bedCenterShift = (oppOff * 0.5) * pixelsPerMeter;
        const bedWidth = (Math.abs(oppOff) + 4.2) * pixelsPerMeter;
        ctx.strokeStyle = seg.grassTrack ? '#1E4629' : '#334155';
        ctx.lineWidth = bedWidth;
        ctx.beginPath();
        ctx.moveTo(x0 + bedCenterShift, y0);
        ctx.lineTo(x1 + bedCenterShift, y1);
        ctx.stroke();
      }
    }

    // 2. Intersections, Pedestrian Crossings, Block Signals & Road Vehicles
    for (const ix of intersections) {
      if (ix.s < sMin - 20 || ix.s > sMax + 20) continue;
      const iy = yAt(ix.s);
      const ixCenter = trackXAt(ix.s);
      const roadH = ix.widthM * pixelsPerMeter;

      if (ix.kind === 'INTERSECTION') {
        if (ix.isRoundabout) {
          const R = ix.roundaboutRadiusM ?? 38;
          const rbCx = ixCenter + ROUNDABOUT_CENTER_X * pixelsPerMeter;
          const rbR = R * pixelsPerMeter;
          const apronR = (R + 4.8) * pixelsPerMeter;
          const outerLaneR = getRoundaboutLaneRadius(R, 0);
          const sOutA = { x: 0, sOff: 0, headingRad: 0 };

          // Collier de trottoir / esplanade circulaire autour du giratoire
          ctx.fillStyle = '#334155';
          ctx.beginPath();
          ctx.arc(rbCx, iy, apronR, 0, Math.PI * 2);
          ctx.fill();

          // Évasements nord & sud raccordant le boulevard droit à l'anneau giratoire
          for (const endSign of [-1, 1] as const) {
            const yJoin = iy + endSign * (R + 12) * pixelsPerMeter;
            const yNeck = iy + endSign * (R * 0.78) * pixelsPerMeter;
            const halfBlvd = 12 * pixelsPerMeter;
            const halfFlare = R * 0.62 * pixelsPerMeter;
            ctx.fillStyle = '#1E293B';
            ctx.beginPath();
            ctx.moveTo(ixCenter - halfBlvd, yJoin);
            ctx.lineTo(ixCenter + halfBlvd, yJoin);
            ctx.lineTo(rbCx + halfFlare, yNeck);
            ctx.lineTo(rbCx - halfFlare, yNeck);
            ctx.closePath();
            ctx.fill();
          }

          // Voies d'accès est-ouest uniquement à l'extérieur du cercle + bretelles tangentielles courbes
          const armH = 12.8 * pixelsPerMeter;
          ctx.fillStyle = '#273244';
          const westEnd = Math.max(0, rbCx - rbR + 2);
          if (westEnd > 0) ctx.fillRect(0, iy - armH * 0.5, westEnd, armH);
          const eastStart = Math.min(width, rbCx + rbR - 2);
          if (eastStart < width) ctx.fillRect(eastStart, iy - armH * 0.5, width - eastStart, armH);
          for (const sideSign of [-1, 1] as const) {
            for (const kind of ['APPROACH', 'EXIT'] as const) {
              ctx.beginPath();
              for (let k = 0; k <= 8; k++) {
                evaluateRoundaboutRampPoint(R, sideSign, kind, outerLaneR, k / 8, sOutA);
                const px = ixCenter + sOutA.x * pixelsPerMeter;
                const py = iy - sOutA.sOff * pixelsPerMeter;
                if (k === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
              }
              ctx.lineWidth = 7.4 * pixelsPerMeter;
              ctx.strokeStyle = '#273244';
              ctx.lineCap = 'round';
              ctx.stroke();
            }
          }

          // Anneau giratoire 2 voies imposant
          ctx.fillStyle = '#273244';
          ctx.beginPath();
          ctx.arc(rbCx, iy, rbR, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#64748B';
          ctx.lineWidth = 1.8;
          ctx.stroke();

          // Séparateur 2 voies en pointillés sur l'anneau
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(rbCx, iy, rbR * 0.72, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();

          // Îlot central paysager
          ctx.fillStyle = '#1E4629';
          ctx.beginPath();
          ctx.arc(rbCx, iy, rbR * 0.44, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#94A3B8';
          ctx.lineWidth = 1.2;
          ctx.stroke();

          // Traversées tramway nettes sur les deux arcs nord et sud
          const oppOffMid = engine.getOppTrackOffsetAt(ix.s);
          const bedCx = ixCenter + oppOffMid * 0.5 * pixelsPerMeter;
          const bedW = (Math.abs(oppOffMid) + 4.2) * pixelsPerMeter;
          const bandH = Math.min(9.5, R * 0.2) * 2 * pixelsPerMeter;
          ctx.fillStyle = '#2C333D';
          ctx.fillRect(bedCx - bedW * 0.5, iy - rbR * 0.72 - bandH * 0.5, bedW, bandH);
          ctx.fillRect(bedCx - bedW * 0.5, iy + rbR * 0.72 - bandH * 0.5, bedW, bandH);
        } else {
          // Cross street asphalt
          ctx.fillStyle = '#273244';
          ctx.fillRect(0, iy - roadH * 0.5, width, roadH);

          // Zebra crosswalks
          ctx.fillStyle = 'rgba(226, 232, 240, 0.45)';
          for (let z = -3; z <= 3; z++) {
            ctx.fillRect(ixCenter - 10 * pixelsPerMeter, iy + z * 2.1 * pixelsPerMeter, 2 * pixelsPerMeter, 1 * pixelsPerMeter);
            ctx.fillRect(ixCenter + 8 * pixelsPerMeter, iy + z * 2.1 * pixelsPerMeter, 2 * pixelsPerMeter, 1 * pixelsPerMeter);
          }
        }

        // Road traffic light bars OR SAL-2 PN barriers at stop lines
        if (ix.isLevelCrossing) {
          const closeFrac = ix.barrierCloseFrac ?? 0;
          ctx.strokeStyle = closeFrac > 0.1 ? '#EF4444' : '#64748B';
          ctx.lineWidth = 2.6;
          // Left PN barrier (-4.55m across lane 0) & Right PN barrier (+4.55m across lane 1)
          ctx.beginPath();
          ctx.moveTo(ixCenter - 4.55 * pixelsPerMeter, iy + 4.7 * pixelsPerMeter);
          ctx.lineTo(ixCenter - 4.55 * pixelsPerMeter, iy + (4.7 - 4.8 * closeFrac) * pixelsPerMeter);
          ctx.moveTo(ixCenter + 4.55 * pixelsPerMeter, iy - 4.7 * pixelsPerMeter);
          ctx.lineTo(ixCenter + 4.55 * pixelsPerMeter, iy - (4.7 - 4.8 * closeFrac) * pixelsPerMeter);
          ctx.stroke();
        } else {
          const roadColor =
            ix.phase === 'ROAD_GREEN'
              ? '#10B981'
              : ix.phase === 'ROAD_AMBER'
                ? '#F59E0B'
                : '#EF4444';
          ctx.fillStyle = roadColor;
          if (ix.isRoundabout) {
            const outerLaneR = getRoundaboutLaneRadius(ix.roundaboutRadiusM ?? 28, 0);
            ctx.fillRect(ixCenter - 6.8 * pixelsPerMeter, iy + (outerLaneR - 6) * pixelsPerMeter, 2.0, 12 * pixelsPerMeter);
            ctx.fillRect(ixCenter + 3.2 * pixelsPerMeter, iy - (outerLaneR + 6) * pixelsPerMeter, 2.0, 12 * pixelsPerMeter);
          } else {
            ctx.fillRect(ixCenter - 8 * pixelsPerMeter, iy - roadH * 0.5, 1.5, roadH * 0.5);
            ctx.fillRect(ixCenter + 8 * pixelsPerMeter, iy, 1.5, roadH * 0.5);
          }
        }

        // Draw vehicles
        const rbR = ix.isRoundabout ? (ix.roundaboutRadiusM ?? 28) : 0;
        for (const v of ix.vehicles) {
          const isRoundaboutArm =
            ix.isRoundabout && (v.roundaboutPhase === 'APPROACH' || v.roundaboutPhase === 'EXIT');
          const isCirc = ix.isRoundabout && !isRoundaboutArm && v.roundaboutAngleRad !== undefined;
          const ang = v.roundaboutAngleRad ?? 0;
          const laneR = isCirc
            ? (v.roundaboutRingRadiusM ?? getRoundaboutLaneRadius(rbR, v.roundaboutLaneIdx ?? 0))
            : 0;
          const vxWorld = isCirc ? ROUNDABOUT_CENTER_X + Math.cos(ang) * laneR : v.lateralPos;
          const vsOffset = isRoundaboutArm
            ? (v.roundaboutArmS ?? (v.lane === 0 ? -3.1 : 3.1))
            : isCirc
              ? (v.roundaboutArmS ?? Math.sin(ang) * laneR)
              : v.lane === 0
                ? -3.2
                : 3.2;
          const vx = ixCenter + vxWorld * pixelsPerMeter;
          const vy = iy - vsOffset * pixelsPerMeter;
          const vw = v.lengthM * pixelsPerMeter;
          const vh = 2.0 * pixelsPerMeter;

          if (ix.isRoundabout && v.roundaboutHeadingRad !== undefined) {
            ctx.save();
            ctx.translate(vx, vy);
            ctx.rotate(-v.roundaboutHeadingRad);
            ctx.fillStyle = v.type === 'BUS' ? '#0066CC' : v.color;
            ctx.fillRect(-vw * 0.5, -vh * 0.5, vw, vh);
            if (v.braking) {
              ctx.fillStyle = '#EF4444';
              ctx.fillRect(-vw * 0.5, -vh * 0.4, 2, vh * 0.8);
            }
            ctx.restore();
          } else {
            ctx.fillStyle = v.type === 'BUS' ? '#0066CC' : v.color;
            ctx.fillRect(vx - vw * 0.5, vy - vh * 0.5, vw, vh);
            if (v.braking) {
              ctx.fillStyle = '#EF4444';
              const tailX = v.lane === 0 ? vx - vw * 0.5 : vx + vw * 0.5 - 2;
              ctx.fillRect(tailX, vy - vh * 0.4, 2, vh * 0.8);
            }
          }
          if (v.strandedOnRails && Math.floor(performance.now() / 280) % 2 === 0) {
            ctx.strokeStyle = '#F59E0B';
            ctx.lineWidth = 1.8;
            ctx.strokeRect(vx - vw * 0.5 - 2, vy - vh * 0.5 - 2, vw + 4, vh + 4);
          }
        }
      } else if (ix.kind === 'PEDESTRIAN') {
        // Passage piéton zébré
        ctx.fillStyle = 'rgba(226, 232, 240, 0.45)';
        for (let xOff = -7; xOff <= 3; xOff += 1.6) {
          ctx.fillRect(
            ixCenter + xOff * pixelsPerMeter,
            iy - 1.8 * pixelsPerMeter,
            0.8 * pixelsPerMeter,
            3.6 * pixelsPerMeter
          );
        }
      }

      // R17 & SAC Mini Indicator beside track (Haut = Horizontale, Milieu = Disque, Bas = Verticale)
      const isSingle = engine.lineId === 'T14';
      const sigX = ixCenter + (isSingle ? 2.6 : 5.6) * pixelsPerMeter;
      const sigOffsetY = ix.isRoundabout ? (ix.roundaboutRadiusM ?? 38) * pixelsPerMeter + 12 : roadH * 0.5 + 8;
      const sigY = iy + sigOffsetY;
      ctx.fillStyle = '#090D12';
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1;
      ctx.fillRect(sigX - 7, sigY - 12, 14, 24);
      ctx.strokeRect(sigX - 7, sigY - 12, 14, 24);

      const dispR17 = tram.activeCab === 'B' ? (ix.r17Rev ?? ix.r17) : ix.r17;
      const dispDiamond = tram.activeCab === 'B' ? (ix.sacDiamondRev ?? ix.sacDiamond) : ix.sacDiamond;
      const dispExcl = tram.activeCab === 'B' ? (ix.sacExclamationRev ?? ix.sacExclamation) : ix.sacExclamation;

      ctx.fillStyle = dispR17 === 'HORIZONTAL' ? '#FFFFFF' : 'rgba(255,255,255,0.16)';
      ctx.fillRect(sigX - 4.5, sigY - 9.5, 9, 2.5);

      ctx.beginPath();
      ctx.arc(sigX, sigY, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = dispR17 === 'DISC' ? '#FFFFFF' : 'rgba(255,255,255,0.16)';
      ctx.fill();

      ctx.fillStyle = dispR17 === 'VERTICAL' ? '#FFFFFF' : 'rgba(255,255,255,0.16)';
      ctx.fillRect(sigX - 1.25, sigY + 4, 2.5, 6);

      if (dispDiamond) {
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(sigX - 12, sigY - 2, 4, 4);
      }
      if (dispExcl) {
        ctx.fillStyle = '#F59E0B';
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.fillText('!', sigX + 9, sigY + 4);
      }
    }

    // 3. Draw Dual Steel Rails (Active + Flared Opposite Track)
    const railSpecs = [
      { base: -0.72, isOpp: false },
      { base: 0.72, isOpp: false },
      { base: -0.72, isOpp: true },
      { base: 0.72, isOpp: true },
    ];
    for (const spec of railSpecs) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i <= 28; i++) {
        const s = sMin + (i / 28) * (sMax - sMin);
        const oppOff = spec.isOpp ? engine.getOppTrackOffsetAt(s) : 0;
        if (spec.isOpp && engine.lineId === 'T14' && Math.abs(oppOff) < 0.5) {
          continue;
        }
        const x = trackXAt(s) + (oppOff + spec.base) * pixelsPerMeter;
        const y = yAt(s);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = !spec.isOpp ? '#CBD5E1' : '#94A3B8';
      ctx.lineWidth = !spec.isOpp ? 1.4 : 1.1;
      ctx.stroke();
    }

    if (engine.lineId !== 'T14') {
    // 3a. Parallel Y-Branch Tiroirs & Crossovers at Termini
    const termS = engine.getActiveTerminusS();
    if (sMax >= termS + 4 && sMin <= termS + 165) {
      const tStart = Math.max(sMin, termS + 6);
      const tEnd = Math.min(sMax, termS + 160);
      if (tEnd > tStart) {
        // Crossover exit to Departure track (-3.6)
        if (tStart <= termS + 42 && tEnd >= termS + 6) {
          const cs0 = Math.max(tStart, termS + 6);
          const cs1 = Math.min(tEnd, termS + 42);
          for (const rOff of [-0.72, 0.72]) {
            ctx.beginPath();
            for (let i = 0; i <= 10; i++) {
              const s = cs0 + (i / 10) * (cs1 - cs0);
              const x = trackXAt(s) + (evaluateTiroirCrossoverX(s, termS) + rOff) * pixelsPerMeter;
              const y = yAt(s);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = '#38BDF8';
            ctx.lineWidth = 1.3;
            ctx.stroke();
          }
        }
        // Branch 1 (right, x = 0) & Branch 2 (left parallel, x = -3.6)
        for (const branch of [1, 2] as const) {
          const bs0 = Math.max(tStart, termS + (branch === 2 ? 52 : 6));
          const bs1 = Math.min(tEnd, termS + 160);
          if (bs1 > bs0) {
            for (const rOff of [-0.72, 0.72]) {
              ctx.beginPath();
              for (let i = 0; i <= 14; i++) {
                const s = bs0 + (i / 14) * (bs1 - bs0);
                const x = trackXAt(s) + (evaluateTerminusTiroirBranchX(s, termS, branch) + rOff) * pixelsPerMeter;
                const y = yAt(s);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.strokeStyle = '#38BDF8';
              ctx.lineWidth = 1.4;
              ctx.stroke();
            }
          }
        }
      }
    }
    if (sMax >= -212 && sMin <= -54) {
      const oStart = Math.max(sMin, -210);
      const oEnd = Math.min(sMax, -56);
      if (oEnd > oStart) {
        if (oEnd >= -96 && oStart <= -60) {
          const cs0 = Math.max(oStart, -96);
          const cs1 = Math.min(oEnd, -60);
          for (const rOff of [-0.72, 0.72]) {
            ctx.beginPath();
            for (let i = 0; i <= 10; i++) {
              const s = cs0 + (i / 10) * (cs1 - cs0);
              const x = trackXAt(s) + (evaluateOriginTiroirCrossoverX(s, 0) + rOff) * pixelsPerMeter;
              const y = yAt(s);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = '#38BDF8';
            ctx.lineWidth = 1.3;
            ctx.stroke();
          }
        }
        for (const branch of [1, 2] as const) {
          const bs0 = Math.max(oStart, -210);
          const bs1 = Math.min(oEnd, branch === 2 ? -106 : -56);
          if (bs1 > bs0) {
            for (const rOff of [-0.72, 0.72]) {
              ctx.beginPath();
              for (let i = 0; i <= 14; i++) {
                const s = bs0 + (i / 14) * (bs1 - bs0);
                const x = trackXAt(s) + (evaluateOriginTiroirBranchX(s, 0, branch) + rOff) * pixelsPerMeter;
                const y = yAt(s);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.strokeStyle = '#38BDF8';
              ctx.lineWidth = 1.4;
              ctx.stroke();
            }
          }
        }
      }
    }

    // 3a-bis. Bretelles diagonales fixes et feux d'aiguillage aux terminus provisoires
    for (const co of engine.getCrossoverSignals()) {
      if (co.s < sMin - 110 || co.s > sMax + 110) continue;
      if (co.s > 5) {
        for (const rOff of [-0.72, 0.72]) {
          ctx.beginPath();
          for (let i = 0; i <= 10; i++) {
            const s = co.s - 76 + (i / 10) * 30;
            const x = trackXAt(s) + (evaluateDiagonalTurnoutX(s, co.s) + rOff) * pixelsPerMeter;
            const y = yAt(s);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = co.vo1DiagActive ? '#F59E0B' : '#64748B';
          ctx.lineWidth = co.vo1DiagActive ? 1.8 : 1.1;
          ctx.stroke();
        }
        const sv1x = trackXAt(co.vo1SignalS) + 2.25 * pixelsPerMeter;
        const sv1y = yAt(co.vo1SignalS);
        ctx.fillStyle =
          co.vo1Aspect === 'RED_HORIZONTAL'
            ? '#EF4444'
            : co.vo1Aspect === 'ORANGE_DIAGONAL'
              ? '#F97316'
              : '#22C55E';
        ctx.beginPath();
        ctx.arc(sv1x, sv1y, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const rOff of [-0.72, 0.72]) {
        ctx.beginPath();
        for (let i = 0; i <= 10; i++) {
          const s = co.s + 24 + (i / 10) * 30;
          const x = trackXAt(s) + (evaluateOriginDiagonalTurnoutX(s, co.s) + rOff) * pixelsPerMeter;
          const y = yAt(s);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = co.vo2DiagActive ? '#F59E0B' : '#64748B';
        ctx.lineWidth = co.vo2DiagActive ? 1.8 : 1.1;
        ctx.stroke();
      }
      if (co.s > 5) {
        const sv2x = trackXAt(co.vo2SignalS) - 5.85 * pixelsPerMeter;
        const sv2y = yAt(co.vo2SignalS);
        ctx.fillStyle =
          co.vo2Aspect === 'RED_HORIZONTAL'
            ? '#EF4444'
            : co.vo2Aspect === 'ORANGE_DIAGONAL'
              ? '#F97316'
              : '#22C55E';
        ctx.beginPath();
        ctx.arc(sv2x, sv2y, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3b. Orly Depot Branch Track & Maintenance Hall Footprint
    const orlyIsSB = engine.direction === 'SOUTHBOUND';
    const depotMinS = orlyIsSB ? engine.routeLengthM + 115 : -518;
    const depotMaxS = orlyIsSB ? engine.routeLengthM + 468 : -170;
    if (sMax >= depotMinS - 10 && sMin <= depotMaxS + 10) {
      const drawStart = Math.max(depotMinS, sMin);
      const drawEnd = Math.min(depotMaxS, sMax);
      if (drawEnd > drawStart) {
        const depotXAt = (sVal: number) =>
          trackXAt(sVal) +
          evaluateOrlyDepotBranchX(sVal, orlyIsSB ? engine.routeLengthM : 0, engine.direction) *
            pixelsPerMeter;

        // Ballast bed along depot branch
        ctx.strokeStyle = '#3D3A37';
        ctx.lineWidth = 4.2 * pixelsPerMeter;
        ctx.beginPath();
        for (let i = 0; i <= 18; i++) {
          const s = drawStart + (i / 18) * (drawEnd - drawStart);
          const x = depotXAt(s);
          const y = yAt(s);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Rails
        for (const rOff of [-0.72, 0.72]) {
          ctx.beginPath();
          for (let i = 0; i <= 18; i++) {
            const s = drawStart + (i / 18) * (drawEnd - drawStart);
            const x = depotXAt(s) + rOff * pixelsPerMeter;
            const y = yAt(s);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle =
            engine.orlyDepotSignal?.aspect === 'TO_DEPOT' ? '#FBBF24' : '#94A3B8';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }

        // Depot hall rectangle when within range
        const hallS0 = orlyIsSB ? engine.routeLengthM + 382 : -515;
        const hallS1 = orlyIsSB ? engine.routeLengthM + 465 : -432;
        if (sMax >= hallS0 && sMin <= hallS1) {
          const hx = depotXAt((hallS0 + hallS1) * 0.5);
          const hy0 = yAt(hallS1);
          const hy1 = yAt(hallS0);
          const hw = 9.2 * pixelsPerMeter;
          ctx.fillStyle = 'rgba(30, 41, 59, 0.88)';
          ctx.strokeStyle = '#38BDF8';
          ctx.lineWidth = 1.5;
          ctx.fillRect(hx - hw * 0.5, hy0, hw, hy1 - hy0);
          ctx.strokeRect(hx - hw * 0.5, hy0, hw, hy1 - hy0);
          ctx.fillStyle = '#E0F2FE';
          ctx.font = '700 9px "Outfit", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('DÉPÔT T9 · ORLY', hx, (hy0 + hy1) * 0.5);
        }
      }
    }
    }

    if (engine.lineId === 'T14') {
      // Single-track terminus buffer stops at Esbly (-60) and Crécy-la-Chapelle (9924)
      for (const bufS of [-60, 9924]) {
        if (bufS >= sMin && bufS <= sMax) {
          const bx = trackXAt(bufS);
          const by = yAt(bufS);
          ctx.fillStyle = '#DC2626';
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = 1.5;
          ctx.fillRect(bx - 1.4 * pixelsPerMeter, by - 3, 2.8 * pixelsPerMeter, 6);
          ctx.strokeRect(bx - 1.4 * pixelsPerMeter, by - 3, 2.8 * pixelsPerMeter, 6);
        }
      }
    }

    // 4. Dual Station Platforms (or single +x 42m platform on T14) & Stopping Zone Marker
    const isT14Map = engine.lineId === 'T14';
    const platLenMap = isT14Map ? 44 : 46;
    for (const st of stations) {
      if (st.s < sMin - 15 || st.s > sMax + 55) continue;
      const yFront = yAt(st.s);
      const yTail = yAt(st.s - platLenMap);
      const midS = st.s - platLenMap * 0.5;
      const centerTrackX = trackXAt(midS);

      if (isT14Map) {
        // Single right-hand (+x) platform serving both Cab A and Cab B on T14
        const xR = centerTrackX + 2.9 * pixelsPerMeter;
        const platW = 2.8 * pixelsPerMeter;
        ctx.fillStyle = '#CBD5E1';
        ctx.fillRect(xR - platW * 0.5, yFront, platW, yTail - yFront);
        ctx.fillStyle = '#00A88F';
        ctx.fillRect(xR - platW * 0.5, yFront, 2.5, yTail - yFront);

        ctx.fillStyle = '#E2E8F0';
        ctx.font = '600 10px "Outfit", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(st.name, xR + platW * 0.65, (yFront + yTail) * 0.5);
      } else if (st.platformSide === 'RIGHT') {
        // Player's right platform (+1.45 .. +4.4)
        const xR = centerTrackX + 2.9 * pixelsPerMeter;
        const platW = 2.8 * pixelsPerMeter;
        ctx.fillStyle = '#CBD5E1';
        ctx.fillRect(xR - platW * 0.5, yFront, platW, yTail - yFront);
        ctx.fillStyle = '#334155';
        ctx.fillRect(xR - platW * 0.5, yFront, 2, yTail - yFront);

        // Opposite direction outer platform (-5.05 .. -8.0)
        const xL = centerTrackX - 6.5 * pixelsPerMeter;
        ctx.fillStyle = '#CBD5E1';
        ctx.fillRect(xL - platW * 0.5, yFront, platW, yTail - yFront);
        ctx.fillStyle = '#334155';
        ctx.fillRect(xL + platW * 0.5 - 2, yFront, 2, yTail - yFront);

        ctx.fillStyle = '#E2E8F0';
        ctx.font = '600 10px "Outfit", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(st.name, xR + platW * 0.65, (yFront + yTail) * 0.5);
      } else {
        // Central shared island platform between Track 1 (0) and flared Track 2 (-6.3)
        const xIsland = centerTrackX - 3.15 * pixelsPerMeter;
        const islandW = 3.2 * pixelsPerMeter;
        ctx.fillStyle = '#CBD5E1';
        ctx.fillRect(xIsland - islandW * 0.5, yFront, islandW, yTail - yFront);
        // Dark anthracite tactile edges on both sides
        ctx.fillStyle = '#334155';
        ctx.fillRect(xIsland - islandW * 0.5, yFront, 2, yTail - yFront);
        ctx.fillRect(xIsland + islandW * 0.5 - 2, yFront, 2, yTail - yFront);

        ctx.fillStyle = '#E2E8F0';
        ctx.font = '600 10px "Outfit", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(st.name, centerTrackX + 2.2 * pixelsPerMeter, (yFront + yTail) * 0.5);
      }

      // Stopping target bracket at st.s (or st.s - lengthM when in Cab B)
      const targetS = tram.activeCab === 'B' ? st.s - tram.lengthM : st.s;
      const yStop = yAt(targetS);
      const aligned = Math.abs(tram.s - targetS) <= 4.5;
      ctx.strokeStyle = aligned ? '#10B981' : '#38BDF8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(trackXAt(targetS) - 2.2 * pixelsPerMeter, yStop);
      ctx.lineTo(trackXAt(targetS) + 2.2 * pixelsPerMeter, yStop);
      ctx.stroke();
    }

    // 5. Draw Articulated Tramway (42m Citadis Dualis on T14 vs 45m Citadis 405 on T9)
    const moduleCount = engine.lineId === 'T14' ? 4 : 7;
    const modLen = tram.lengthM / moduleCount;
    const tramW = 2.65 * pixelsPerMeter;

    // Headlight cone
    if (tram.headlights) {
      const hx = trackXAt(tram.s);
      const hy = yAt(tram.s);
      const beamGrad = ctx.createLinearGradient(hx, hy, hx, hy - 34 * pixelsPerMeter);
      beamGrad.addColorStop(0, 'rgba(254, 240, 138, 0.28)');
      beamGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(hx - tramW * 0.4, hy);
      ctx.lineTo(hx - tramW * 1.9, hy - 34 * pixelsPerMeter);
      ctx.lineTo(hx + tramW * 1.9, hy - 34 * pixelsPerMeter);
      ctx.lineTo(hx + tramW * 0.4, hy);
      ctx.closePath();
      ctx.fill();
    }

    for (let m = 0; m < moduleCount; m++) {
      const sFront = tram.s - m * modLen;
      const sBack = sFront - (modLen - 0.35);
      const tF = m / moduleCount;
      const tB = (m + 0.95) / moduleCount;
      const latF = (tram.lateralX + (tram.tailLateralX - tram.lateralX) * tF) * pixelsPerMeter;
      const latB = (tram.lateralX + (tram.tailLateralX - tram.lateralX) * tB) * pixelsPerMeter;
      const pF = { x: trackXAt(sFront) + latF, y: yAt(sFront) };
      const pB = { x: trackXAt(sBack) + latB, y: yAt(sBack) };
      const angle = Math.atan2(pB.y - pF.y, pB.x - pF.x) - Math.PI / 2;
      const segPxLen = Math.hypot(pB.x - pF.x, pB.y - pF.y);

      ctx.save();
      ctx.translate((pF.x + pB.x) * 0.5, (pF.y + pB.y) * 0.5);
      ctx.rotate(angle);

      // Module body (white/silver + IDFM livery)
      ctx.fillStyle = m === 0 || m === moduleCount - 1 ? '#E2E8F0' : '#CBD5E1';
      ctx.beginPath();
      ctx.roundRect(-tramW * 0.5, -segPxLen * 0.5, tramW, segPxLen, 2);
      ctx.fill();

      // Roof stripe (T14 turquoise #00A88F vs T9 blue #0066CC)
      ctx.fillStyle = engine.lineId === 'T14' ? '#00A88F' : '#0066CC';
      ctx.fillRect(-tramW * 0.22, -segPxLen * 0.5, tramW * 0.44, segPxLen);

      // Windshield on lead cab
      if (m === 0) {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(-tramW * 0.42, -segPxLen * 0.46, tramW * 0.84, segPxLen * 0.28);
      }

      // Open door glow indicators
      if (tram.doorState !== 'CLOSED' && tram.openSide && m > 0 && m < moduleCount - 1) {
        ctx.fillStyle = '#10B981';
        const dx = tram.openSide === 'RIGHT' ? tramW * 0.5 : -tramW * 0.5 - 2.5;
        ctx.fillRect(dx, -segPxLen * 0.3, 2.5, segPxLen * 0.6);
      }

      ctx.restore();
    }

    // 5b. Draw Opposite-Direction & Ahead 7-Module AI Trams
    for (const opp of engine.oppositeTrams) {
      if (opp.s < sMin - 55 || opp.s > sMax + 55) continue;
      if (opp.headlights) {
        const ohx = trackXAt(opp.s) + engine.getOppositeTramCenterX(opp, opp.s) * pixelsPerMeter;
        const ohy = yAt(opp.s);
        const beamGrad = ctx.createLinearGradient(ohx, ohy, ohx, ohy + 28 * pixelsPerMeter);
        beamGrad.addColorStop(0, 'rgba(254, 240, 138, 0.25)');
        beamGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(ohx - tramW * 0.4, ohy);
        ctx.lineTo(ohx - tramW * 1.6, ohy + 28 * pixelsPerMeter);
        ctx.lineTo(ohx + tramW * 1.6, ohy + 28 * pixelsPerMeter);
        ctx.lineTo(ohx + tramW * 0.4, ohy);
        ctx.closePath();
        ctx.fill();
      }

      for (let m = 0; m < moduleCount; m++) {
        const sFront = opp.s + m * modLen;
        const sBack = sFront + (modLen - 0.35);
        const oppOffF = engine.getOppositeTramCenterX(opp, sFront) * pixelsPerMeter;
        const oppOffB = engine.getOppositeTramCenterX(opp, sBack) * pixelsPerMeter;
        const pF = { x: trackXAt(sFront) + oppOffF, y: yAt(sFront) };
        const pB = { x: trackXAt(sBack) + oppOffB, y: yAt(sBack) };
        const angle = Math.atan2(pB.y - pF.y, pB.x - pF.x) - Math.PI / 2;
        const segPxLen = Math.hypot(pB.x - pF.x, pB.y - pF.y);

        ctx.save();
        ctx.translate((pF.x + pB.x) * 0.5, (pF.y + pB.y) * 0.5);
        ctx.rotate(angle);

        ctx.fillStyle = m === 0 || m === moduleCount - 1 ? '#CBD5E1' : '#94A3B8';
        ctx.beginPath();
        ctx.roundRect(-tramW * 0.5, -segPxLen * 0.5, tramW, segPxLen, 2);
        ctx.fill();

        ctx.fillStyle =
          engine.lineId === 'M7'
            ? '#009E73'
            : engine.lineId === 'T14'
              ? '#00A88F'
              : '#0055A4';
        ctx.fillRect(-tramW * 0.22, -segPxLen * 0.5, tramW * 0.44, segPxLen);

        if (m === 0) {
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(-tramW * 0.42, -segPxLen * 0.46, tramW * 0.84, segPxLen * 0.28);
        }

        if (opp.doorState !== 'CLOSED' && m > 0 && m < moduleCount - 1) {
          ctx.fillStyle = '#10B981';
          ctx.fillRect(tramW * 0.5, -segPxLen * 0.3, 2.5, segPxLen * 0.6);
        }

        ctx.restore();
      }
    }

    for (const ahead of engine.aheadTrams) {
      if (ahead.s < sMin - 55 || ahead.s > sMax + 55) continue;
      for (let m = 0; m < moduleCount; m++) {
        const sFront = ahead.s - m * modLen;
        const sBack = sFront - (modLen - 0.35);
        const aOffF = engine.getAheadTramCenterX(ahead, sFront) * pixelsPerMeter;
        const aOffB = engine.getAheadTramCenterX(ahead, sBack) * pixelsPerMeter;
        const pF = { x: trackXAt(sFront) + aOffF, y: yAt(sFront) };
        const pB = { x: trackXAt(sBack) + aOffB, y: yAt(sBack) };
        const angle = Math.atan2(pB.y - pF.y, pB.x - pF.x) - Math.PI / 2;
        const segPxLen = Math.hypot(pB.x - pF.x, pB.y - pF.y);

        ctx.save();
        ctx.translate((pF.x + pB.x) * 0.5, (pF.y + pB.y) * 0.5);
        ctx.rotate(angle);

        ctx.fillStyle = m === 0 || m === moduleCount - 1 ? '#CBD5E1' : '#94A3B8';
        ctx.beginPath();
        ctx.roundRect(-tramW * 0.5, -segPxLen * 0.5, tramW, segPxLen, 2);
        ctx.fill();

        ctx.fillStyle = '#0284C7';
        ctx.fillRect(-tramW * 0.22, -segPxLen * 0.5, tramW * 0.44, segPxLen);

        if (m === 0) {
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(-tramW * 0.42, -segPxLen * 0.46, tramW * 0.84, segPxLen * 0.28);
        }

        ctx.restore();
      }
    }

    // Affichage complet bifurcation Maison Blanche + branche secondaire live sur la carte M7
    if (engine.lineId === 'M7' && engine.m7Bifurcation) {
      const bifS = engine.m7Bifurcation.bifurcationS;
      const by = yAt(bifS);
      const bx = trackXAt(bifS);
      const secBranch = engine.m7SecondaryBranch;
      const secStations = engine.m7SecondaryBranchStations;
      const secTrains = engine.m7SecondaryBranchTrains;
      const secSide = secBranch === 'IVRY' ? 1 : -1;

      if (bifS >= sMin - 4000 && bifS <= sMax + 4000) {
        ctx.save();
        // Tracé complet de la branche secondaire en Y
        const maxBranchM = Math.max(
          2600,
          ...secStations.map((st) => Math.max(0, st.distanceM - 16740))
        );
        const branchPxPerM = pixelsPerMeter * 0.85;
        const endX = bx + secSide * Math.min(92, maxBranchM * 0.032);
        const endY = by - (engine.direction === 'SOUTHBOUND' ? 1 : -1) * maxBranchM * branchPxPerM;

        ctx.strokeStyle = 'rgba(243, 164, 186, 0.55)';
        ctx.lineWidth = Math.max(2.2, 5 * pixelsPerMeter);
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo(bx + secSide * 38, by - (engine.direction === 'SOUTHBOUND' ? 1 : -1) * 45, endX, endY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Stations de la branche secondaire
        for (const st of secStations) {
          const d = Math.max(0, st.distanceM - 16740);
          const t = Math.min(1, d / maxBranchM);
          const sx = bx + secSide * (Math.min(92, maxBranchM * 0.032) * t);
          const sy = by - (engine.direction === 'SOUTHBOUND' ? 1 : -1) * d * branchPxPerM;
          if (sy < -20 || sy > height + 20) continue;
          ctx.fillStyle = '#0F172A';
          ctx.strokeStyle = '#F3A4BA';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(sx, sy, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#FBCFE8';
          ctx.font = '600 9px sans-serif';
          ctx.textAlign = secSide > 0 ? 'left' : 'right';
          ctx.fillText(st.name.replace('Villejuif – ', 'V. ').replace("Mairie d'Ivry", 'Ivry'), sx + secSide * 7, sy + 3);
        }

        // Rames MF 77 LIVE circulant sur la branche secondaire !
        for (const tr of secTrains) {
          const t = Math.max(0, Math.min(1, tr.branchDistM / maxBranchM));
          const tx = bx + secSide * (Math.min(92, maxBranchM * 0.032) * t);
          const ty = by - (engine.direction === 'SOUTHBOUND' ? 1 : -1) * tr.branchDistM * branchPxPerM;
          if (ty < -20 || ty > height + 20) continue;
          ctx.fillStyle = '#FFFFFF';
          ctx.strokeStyle = '#00A59B';
          ctx.lineWidth = 1.6;
          ctx.fillRect(tx - 5, ty - 8, 10, 16);
          ctx.strokeRect(tx - 5, ty - 8, 10, 16);
          if (tr.waitingAtBifurcation) {
            ctx.fillStyle = '#EF4444';
            ctx.beginPath();
            ctx.arc(tx, ty - 11, 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Légendes Y courtes (VJF / IVR)
        ctx.fillStyle = '#F8FAFC';
        ctx.font = '700 9px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(
          secBranch === 'VILLEJUIF' ? 'VILLEJUIF LIVE' : 'IVRY LIVE',
          bx + secSide * 48,
          by + (engine.direction === 'SOUTHBOUND' ? -24 : 28)
        );
        ctx.restore();
      }
    }

    // Mini Top-Left Legend Pill-Free Telemetry
    ctx.fillStyle = 'rgba(11, 17, 23, 0.85)';
    ctx.fillRect(8, 8, engine.lineId === 'M7' ? 235 : 128, 22);
    ctx.fillStyle = engine.lineId === 'M7' ? '#F3A4BA' : '#94A3B8';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(
      engine.lineId === 'M7'
        ? `M7 ${engine.m7Branch === 'VILLEJUIF' ? 'VJF' : 'IVR'} + ${engine.m7SecondaryBranch === 'VILLEJUIF' ? 'VJF' : 'IVR'} (${engine.m7SecondaryBranchTrains.length}) · PK ${(tram.s / 1000).toFixed(2)}`
        : `TRACÉ AÉRIEN · PK ${(tram.s / 1000).toFixed(2)}`,
      14,
      22
    );
  }
}
