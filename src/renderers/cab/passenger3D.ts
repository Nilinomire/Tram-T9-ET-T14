/**
 * Rôle : Dessine les voyageurs articulés en 3D (debout sur quai/en rame et assis strictement sur leurs sièges) avec LOD distance et sans shadowBlur coûteux.
 * Lit : renderer (CabViewRenderer), cam (Camera3D), coordonnées/graine/météo/luminosité transmises en paramètres.
 * Modifie : Uniquement le contexte CanvasRenderingContext2D (aucun état persistant).
 * Ne doit pas : Modifier l'état de la simulation, utiliser shadowBlur ou importer React.
 */
import type { Camera3D } from './cabTypes';
import type { CabViewRenderer } from '../CabViewRenderer';
import { computePassengerJoltLean } from '../../sim/immersionPhysics';

const COAT_PALETTE = [
  '#0EA5E9', '#E2E8F0', '#F59E0B', '#10B981', '#EC4899',
  '#6366F1', '#475569', '#334155', '#FB7185', '#14B8A6',
  '#7C3AED', '#B45309',
];
const PANTS_PALETTE = ['#1E293B', '#0F172A', '#334155', '#3B4859', '#1E3A5F', '#3F3F46'];
const SKIN_PALETTE = ['#FDBA74', '#E0AC69', '#8D5524', '#F1C27D', '#C68642'];
const HAIR_PALETTE = ['#1C1917', '#44403C', '#78350F', '#92400E', '#D97706', '#292524'];
const UMBRELLA_PALETTE = ['#0EA5E9', '#E11D48', '#1E293B', '#10B981', '#F59E0B'];

const shadeCache = new Map<string, string>();
function shadeColor(hex: string, factor: number): string {
  const q = Math.round(factor * 20);
  const key = `${hex}|${q}`;
  const hit = shadeCache.get(key);
  if (hit) return hit;
  const f = q * 0.05;
  const num = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.max(0, Math.round(((num >> 16) & 255) * f)));
  const g = Math.min(255, Math.max(0, Math.round(((num >> 8) & 255) * f)));
  const b = Math.min(255, Math.max(0, Math.round((num & 255) * f)));
  const val = `rgb(${r},${g},${b})`;
  if (shadeCache.size < 512) shadeCache.set(key, val);
  return val;
}

/**
 * Draw a true 3D articulated standing passenger (legs, shoes, torso box with side shading,
 * arms with optional pole grab, head with hair cap, optional bag/umbrella) anchored at groundY.
 */
export function drawStandingPassenger3D(
  renderer: CabViewRenderer,
  ctx: CanvasRenderingContext2D,
  cam: Camera3D,
  worldX: number,
  worldS: number,
  groundY: number,
  seed: number,
  timeMs: number,
  opts: {
    holdsPoleSide?: -1 | 0 | 1;
    rainIntensity?: number;
    dayFactor?: number;
    heightScale?: number;
    accelMs2?: number;
    curvatureAbs?: number;
    speedMs?: number;
  } = {}
) {
  const jolt = computePassengerJoltLean({
    accelMs2: opts.accelMs2 ?? 0,
    curvatureAbs: opts.curvatureAbs ?? 0,
    speedMs: opts.speedMs ?? 0,
    seed,
  });
  const pFoot = cam.project(worldX, groundY, worldS);
  const hScale = opts.heightScale ?? (0.94 + ((seed * 7) % 11) * 0.012);
  const pHead = cam.project(worldX + jolt.leanX, groundY + 1.72 * hScale, worldS + jolt.leanS);
  if (!pFoot || !pHead) return;
  if (pFoot.x < -80 || pFoot.x > ctx.canvas.width + 80) return;
  const hPx = pFoot.y - pHead.y;
  if (hPx < 4) return;

  const df = Math.max(0.45, Math.min(1.05, opts.dayFactor ?? 1));
  const coatHex = COAT_PALETTE[Math.abs(seed) % COAT_PALETTE.length];
  const pantsHex = PANTS_PALETTE[Math.abs(seed * 3) % PANTS_PALETTE.length];
  const skinHex = SKIN_PALETTE[Math.abs(seed * 5) % SKIN_PALETTE.length];
  const hairHex = HAIR_PALETTE[Math.abs(seed * 7) % HAIR_PALETTE.length];
  const coat = shadeColor(coatHex, df);
  const coatDark = shadeColor(coatHex, df * 0.72);
  const pants = shadeColor(pantsHex, df);
  const pantsDark = shadeColor(pantsHex, df * 0.70);
  const skin = shadeColor(skinHex, df);
  const hair = shadeColor(hairHex, df);

  // Subtle breathing/weight shift + dynamic inertial lean on jolt/braking/curve
  const sway = Math.sin(timeMs * 0.002 + seed * 1.9) * 0.018;
  const baseX = worldX + sway;
  const upperX = baseX + jolt.leanX;
  const upperS = worldS + jolt.leanS;

  // Ground contact shadow ellipse
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.beginPath();
  ctx.ellipse(pFoot.x, pFoot.y, Math.max(2, hPx * 0.17), Math.max(1, hPx * 0.045), 0, 0, Math.PI * 2);
  ctx.fill();

  // Simplified crisp silhouette when far away (< 36px) to avoid heavy 3D box churn
  if (hPx < 36) {
    ctx.fillStyle = pants;
    ctx.fillRect(pFoot.x - hPx * 0.11, pHead.y + hPx * 0.54, hPx * 0.095, hPx * 0.46);
    ctx.fillRect(pFoot.x + hPx * 0.015, pHead.y + hPx * 0.54, hPx * 0.095, hPx * 0.46);
    ctx.fillStyle = coat;
    ctx.fillRect(pFoot.x - hPx * 0.16, pHead.y + hPx * 0.19, hPx * 0.32, hPx * 0.38);
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(pFoot.x, pHead.y + hPx * 0.10, Math.max(1.5, hPx * 0.095), 0, Math.PI * 2);
    ctx.fill();
    if (hPx >= 18) {
      ctx.fillStyle = hair;
      ctx.beginPath();
      ctx.arc(pFoot.x, pHead.y + hPx * 0.085, Math.max(1.5, hPx * 0.098), Math.PI * 0.92, Math.PI * 2.08);
      ctx.closePath();
      ctx.fill();
    }
    return;
  }

  // True 3D box-articulated body (depth along s, width along x)
  const yHip = groundY + 0.86 * hScale;
  const yShoulder = groundY + 1.44 * hScale;
  const yNeck = groundY + 1.50 * hScale;

  // Legs (left & right 3D boxes + shoes)
  for (const side of [-1, 1] as const) {
    const legCx = baseX + side * 0.095;
    const legShiftS = side * (seed % 2 === 0 ? 0.025 : -0.025);
    renderer.drawWorldBox(
      ctx,
      cam,
      legCx - 0.068,
      legCx + 0.068,
      groundY + 0.06,
      yHip,
      worldS + legShiftS - 0.068,
      worldS + legShiftS + 0.068,
      side > 0 ? pants : pantsDark,
      pantsDark,
      pants
    );
    // Shoe
    renderer.drawWorldBox(
      ctx,
      cam,
      legCx - 0.072,
      legCx + 0.072,
      groundY,
      groundY + 0.07,
      worldS + legShiftS - 0.09,
      worldS + legShiftS + 0.11,
      '#0B0F19',
      '#020617',
      '#1E293B'
    );
  }

  // Torso (3D jacket block shifted by inertial lean)
  renderer.drawWorldBox(
    ctx,
    cam,
    upperX - 0.195,
    upperX + 0.195,
    yHip - 0.04,
    yShoulder,
    upperS - 0.105,
    upperS + 0.105,
    coat,
    coatDark,
    coatDark
  );

  // Arms (left & right, optionally raised to hold vertical stanchion pole or brace on jolt)
  const holdsSide: -1 | 0 | 1 =
    opts.holdsPoleSide
      ? opts.holdsPoleSide
      : jolt.isBracing
        ? seed % 2 === 0
          ? 1
          : -1
        : 0;
  for (const side of [-1, 1] as const) {
    const armX = upperX + side * 0.245;
    if (holdsSide === side) {
      renderer.drawWorldBox(
        ctx,
        cam,
        armX - 0.052,
        armX + 0.052,
        yShoulder - 0.08,
        yShoulder + 0.34,
        upperS - 0.052,
        upperS + 0.052,
        coatDark,
        coat,
        coat
      );
      const handP = cam.project(armX + side * 0.04, yShoulder + 0.36, upperS);
      if (handP) {
        ctx.fillStyle = skin;
        ctx.beginPath();
        ctx.arc(handP.x, handP.y, Math.max(1.5, hPx * 0.036), 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      renderer.drawWorldBox(
        ctx,
        cam,
        armX - 0.05,
        armX + 0.05,
        yHip + 0.02,
        yShoulder - 0.02,
        upperS - 0.052,
        upperS + 0.052,
        side > 0 ? coat : coatDark,
        coatDark,
        coat
      );
      const handP = cam.project(armX, yHip, upperS);
      if (handP) {
        ctx.fillStyle = skin;
        ctx.beginPath();
        ctx.arc(handP.x, handP.y, Math.max(1.5, hPx * 0.032), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Optional backpack on back of some commuters
  if (seed % 4 === 1) {
    renderer.drawWorldBox(
      ctx,
      cam,
      upperX - 0.14,
      upperX + 0.14,
      yHip + 0.10,
      yShoulder - 0.06,
      upperS - 0.19,
      upperS - 0.105,
      '#1E293B',
      '#0F172A',
      '#334155'
    );
  }

  // Neck + 3D Head sphere + Hair cap (follows torso lean)
  const pNeck = cam.project(upperX, yNeck, upperS);
  const pHeadC = cam.project(upperX, groundY + 1.60 * hScale, upperS);
  if (pNeck && pHeadC) {
    const r = Math.max(2, hPx * 0.088);
    ctx.fillStyle = skin;
    ctx.fillRect(pNeck.x - r * 0.36, pHeadC.y, r * 0.72, Math.max(2, pNeck.y - pHeadC.y + r * 0.4));
    ctx.beginPath();
    ctx.arc(pHeadC.x, pHeadC.y, r, 0, Math.PI * 2);
    ctx.fill();
    // Hair cap sculpted upper hemisphere
    ctx.fillStyle = hair;
    ctx.beginPath();
    ctx.arc(pHeadC.x, pHeadC.y - r * 0.14, r * 1.03, Math.PI * 0.92, Math.PI * 2.08);
    ctx.closePath();
    ctx.fill();
  }

  // Umbrella in rain
  if ((opts.rainIntensity ?? 0) > 0.35 && seed % 2 === 0) {
    const pTop = cam.project(baseX, groundY + 1.88 * hScale, worldS);
    if (pTop) {
      const umbCol = UMBRELLA_PALETTE[Math.abs(seed) % UMBRELLA_PALETTE.length];
      ctx.fillStyle = shadeColor(umbCol, df);
      ctx.beginPath();
      ctx.arc(pTop.x, pTop.y, Math.max(4, hPx * 0.28), Math.PI, 0);
      ctx.closePath();
      ctx.fill();
    }
  }
}

/**
 * Draw a true 3D articulated seated passenger explicitly anchored on an actual rendered seat.
 * Matches draw3DSeat geometry exactly:
 *   seat center: (cSeat + side * 0.93, seatS)
 *   seat cushion top: y = 0.74, seat floor: y = 0.36
 *   backrest at sBack = seatS - facingSign * 0.22
 */
export function drawSeatedPassenger3D(
  renderer: CabViewRenderer,
  ctx: CanvasRenderingContext2D,
  cam: Camera3D,
  centerX: number,
  seatS: number,
  side: -1 | 1,
  facingSign: 1 | -1,
  seed: number,
  dayFactor = 1
) {
  const px = centerX + side * 0.93;
  const sHip = seatS - facingSign * 0.06;
  const sKnee = seatS + facingSign * 0.27;
  const pRef = cam.project(px, 1.05, sHip);
  if (!pRef) return;
  if (pRef.x < -80 || pRef.x > ctx.canvas.width + 80) return;
  const sc = pRef.scale;
  if (sc < 6) return;

  const df = Math.max(0.45, Math.min(1.05, dayFactor));
  const coatHex = COAT_PALETTE[Math.abs(seed) % COAT_PALETTE.length];
  const pantsHex = PANTS_PALETTE[Math.abs(seed * 3) % PANTS_PALETTE.length];
  const skinHex = SKIN_PALETTE[Math.abs(seed * 5) % SKIN_PALETTE.length];
  const hairHex = HAIR_PALETTE[Math.abs(seed * 7) % HAIR_PALETTE.length];
  const coat = shadeColor(coatHex, df);
  const coatDark = shadeColor(coatHex, df * 0.72);
  const pants = shadeColor(pantsHex, df);
  const pantsDark = shadeColor(pantsHex, df * 0.70);
  const skin = shadeColor(skinHex, df);
  const hair = shadeColor(hairHex, df);

  // Far/Mid LOD inside saloon: skip 11 drawWorldBox calls per seated passenger when small on screen
  if (sc < 34) {
    const pHeadMid = cam.project(px, 1.44, seatS - facingSign * 0.08);
    const pFloorMid = cam.project(px, 0.42, sKnee);
    if (pHeadMid && pFloorMid) {
      const r = Math.max(2, sc * 0.105);
      // Lower legs block
      ctx.fillStyle = pantsDark;
      ctx.fillRect(pRef.x - sc * 0.15, pRef.y + sc * 0.12, sc * 0.30, Math.max(2, pFloorMid.y - (pRef.y + sc * 0.12)));
      // Torso jacket block
      ctx.fillStyle = coat;
      ctx.fillRect(pRef.x - sc * 0.19, pHeadMid.y + r * 0.85, sc * 0.38, Math.max(4, pRef.y + sc * 0.22 - (pHeadMid.y + r * 0.85)));
      // Head + hair
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.arc(pHeadMid.x, pHeadMid.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hair;
      ctx.beginPath();
      ctx.arc(pHeadMid.x, pHeadMid.y - r * 0.14, r * 1.04, Math.PI * 0.90, Math.PI * 2.10);
      ctx.closePath();
      ctx.fill();
    }
    return;
  }

  // Legs resting on cushion (thighs) + dropping down to tram floor (calves + shoes)
  for (const legSide of [-1, 1] as const) {
    const lx = px + legSide * 0.095;
    // Thigh on seat cushion (y = 0.74..0.88)
    renderer.drawWorldBox(
      ctx,
      cam,
      lx - 0.072,
      lx + 0.072,
      0.74,
      0.88,
      Math.min(sHip, sKnee),
      Math.max(sHip, sKnee),
      pants,
      pantsDark,
      pants
    );
    // Lower leg (calf) from knee to floor
    renderer.drawWorldBox(
      ctx,
      cam,
      lx - 0.065,
      lx + 0.065,
      0.38,
      0.82,
      sKnee - 0.055,
      sKnee + 0.055,
      pantsDark,
      pants,
      pantsDark
    );
    // Shoe planted on tram floor
    renderer.drawWorldBox(
      ctx,
      cam,
      lx - 0.068,
      lx + 0.068,
      0.36,
      0.43,
      Math.min(sKnee - facingSign * 0.04, sKnee + facingSign * 0.12),
      Math.max(sKnee - facingSign * 0.04, sKnee + facingSign * 0.12),
      '#0B0F19',
      '#020617',
      '#1E293B'
    );
  }

  // Torso resting cleanly against seat backrest
  const sTorsoCenter = seatS - facingSign * 0.10;
  renderer.drawWorldBox(
    ctx,
    cam,
    px - 0.195,
    px + 0.195,
    0.78,
    1.30,
    sTorsoCenter - 0.10,
    sTorsoCenter + 0.10,
    coat,
    coatDark,
    coatDark
  );

  // Bent forearms resting comfortably on lap / armrests
  for (const armSide of [-1, 1] as const) {
    const ax = px + armSide * 0.21;
    renderer.drawWorldBox(
      ctx,
      cam,
      ax - 0.045,
      ax + 0.045,
      0.88,
      1.26,
      sTorsoCenter - 0.05,
      sTorsoCenter + 0.06,
      coatDark,
      coat,
      coat
    );
    const sFore0 = Math.min(sTorsoCenter, seatS + facingSign * 0.16);
    const sFore1 = Math.max(sTorsoCenter, seatS + facingSign * 0.16);
    renderer.drawWorldBox(
      ctx,
      cam,
      ax - 0.042,
      ax + 0.042,
      0.86,
      0.94,
      sFore0,
      sFore1,
      coat,
      coatDark,
      coat
    );
  }

  // Head resting just ahead of backrest headrest (y ~ 1.44)
  const sHead = seatS - facingSign * 0.08;
  const pHeadC = cam.project(px, 1.44, sHead);
  if (pHeadC) {
    const r = Math.max(2, sc * 0.105);
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(pHeadC.x, pHeadC.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = hair;
    ctx.beginPath();
    ctx.arc(pHeadC.x, pHeadC.y - r * 0.14, r * 1.04, Math.PI * 0.90, Math.PI * 2.10);
    ctx.closePath();
    ctx.fill();
  }
}
