/**
 * Géométrie 3D réelle du poste de conduite Alstom Citadis 405 (T9 / T14)
 * et lancer de rayon 3D (Raycasting) exact dans le repère de la caméra
 * à la première personne du conducteur.
 *
 * Repère local cabine (en mètres, origine = yeux du conducteur) :
 *   +X = droite, +Y = haut, +Z = avant (pare-brise)
 *
 * Cette projection partage EXACTEMENT les mêmes équations trigonométriques
 * (cosYaw/sinYaw, cosPitch/sinPitch, focal/rz) que `createCameraImpl` dans
 * `cabPrimitives.ts`, garantissant un verrouillage 3D parfait entre le décor
 * extérieur (rails, immeubles, voyageurs) et la cabine 3D.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Cab3dQuad {
  /** 4 sommets dans l'ordre : Haut-Gauche (p0), Haut-Droite (p1), Bas-Droite (p2), Bas-Gauche (p3) */
  p0: Vec3;
  p1: Vec3;
  p2: Vec3;
  p3: Vec3;
}

export interface Cab3dCameraState {
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  focal: number;
  yawOffsetRad: number;   // cabMotion.yawOffsetRad + cabLookYaw
  pitchRad: number;       // effPitch (look + bump pitch)
  rollRad: number;        // cabMotion.rollRad
  bounceY: number;        // cabMotion.bounceY (m)
  swayX: number;          // petit décalage latéral tête (m)
}

export interface ProjectedCabPoint {
  x: number;
  y: number;
  rz: number;
  scale: number;
}

export interface Cab3dRay {
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
}

export type Cab3dControlId =
  | 'MANIPULATOR'
  | 'MANIP_NEUTRAL'
  | 'REVERSER'
  | 'CAB_LIGHT'
  | 'SALOON_LIGHT'
  | 'HVAC'
  | 'DOOR_LEFT'
  | 'DOOR_FORCE_CLOSE'
  | 'DOOR_RIGHT'
  | 'DOOR_OPEN_MODE'
  | 'DOOR_AUTO_CLOSE'
  | 'DOOR_FORCE_OPEN'
  | 'SANDING'
  | 'WIPER'
  | 'WASHER'
  | 'DEFOGGER'
  | 'HEADLIGHTS'
  | 'HIGH_BEAMS'
  | 'VACMA'
  | 'RADIO'
  | 'VI_15'
  | 'VI_20'
  | 'VI_40'
  | 'VI_OFF'
  | 'HORN'
  | 'GONG'
  | 'FU'
  | 'T14_VOLTAGE'
  | 'T14_DJ'
  | 'T14_PMR'
  | 'MIRROR_MODE'
  | 'SAEIV_SCREEN'
  | 'CENTER_SCREEN';

export interface Cab3dControlSpec {
  id: Cab3dControlId;
  label: string;
  subLabel?: string;
  quad: Cab3dQuad;
  /** Normale pointant hors de la surface du pupitre (épaisseur 3D des touches) */
  normal: Vec3;
  /** Hauteur d'extrusion 3D du bouton (mètres) */
  heightM: number;
  kind: 'button' | 'round' | 'mushroom' | 'rotary' | 'screen' | 'slot';
  baseColor: string;
  activeColor?: string;
  /** Couleur de la bague lumineuse des boutons disques uniformes (style Citadis 405) */
  ringColor?: string;
  t14Only?: boolean;
}

export interface Cab3dGroupSpec {
  id: string;
  title: string;
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  accent: string;
}

export interface Cab3dHitResult {
  controlId: Cab3dControlId;
  t: number;
  u: number;
  v: number;
  worldPoint: Vec3;
}

/** Rayon 3D unique (en mètres) partagé par TOUS les boutons disques (référence = GONG) */
export const ROUND_DISC_RADIUS_M = 0.0135;

/** Hauteur du centre de la poignée du manipulateur au-dessus de la glissière (mètres) */
export const MANIPULATOR_HANDLE_HEIGHT_M = 0.054;

/** Convertit la commande throttle [-1..+1] / FU en position normalisée v ∈ [0..1] sur la glissière */
export function commandToManipulatorV(throttleCommand: number, isEmergencyBrake: boolean): number {
  if (isEmergencyBrake) return 0.94;
  const clamped = Math.max(-1, Math.min(1, throttleCommand));
  return ((1 - clamped) / 2) * 0.89;
}

export const CAB_3D_NEAR_Z = 0.08;

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-9) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/** Interpolation bilinéaire sur un quad 3D : u=0..1 (gauche→droite), v=0..1 (haut→bas) */
export function evalQuadUV(q: Cab3dQuad, u: number, v: number): Vec3 {
  const top = lerp3(q.p0, q.p1, u);
  const bot = lerp3(q.p3, q.p2, u);
  return lerp3(top, bot, v);
}

/** Extrude un sous-rectangle (u0..u1, v0..v1) posé sur un plan incliné 3D */
export function makeSubQuad(
  parent: Cab3dQuad,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  lift = 0.004
): { quad: Cab3dQuad; normal: Vec3 } {
  const e1 = sub(parent.p1, parent.p0);
  const e2 = sub(parent.p3, parent.p0);
  const rawN = cross(e1, e2);
  let n = normalize(rawN);
  // Oriente la normale vers +Y / -Z (vers les yeux du conducteur)
  if (n.y * 0.7 - n.z * 0.7 < 0) {
    n = { x: -n.x, y: -n.y, z: -n.z };
  }
  const offset = (p: Vec3): Vec3 => ({
    x: p.x + n.x * lift,
    y: p.y + n.y * lift,
    z: p.z + n.z * lift,
  });
  return {
    quad: {
      p0: offset(evalQuadUV(parent, u0, v0)),
      p1: offset(evalQuadUV(parent, u1, v0)),
      p2: offset(evalQuadUV(parent, u1, v1)),
      p3: offset(evalQuadUV(parent, u0, v1)),
    },
    normal: n,
  };
}

export function clampRoll(rollRad: number): number {
  return Math.max(-0.025, Math.min(0.025, rollRad * 0.24));
}

/**
 * Projette un point 3D local cabine (origine = yeux conducteur, mètres)
 * vers les coordonnées écran (px) en utilisant la caméra 3D exacte.
 */
export function projectCabPoint(p: Vec3, cam: Cab3dCameraState): ProjectedCabPoint | null {
  const lx = p.x - cam.swayX;
  const ly = p.y - cam.bounceY;
  const lz = p.z;

  const cosY = Math.cos(cam.yawOffsetRad);
  const sinY = Math.sin(cam.yawOffsetRad);
  const cosP = Math.cos(cam.pitchRad);
  const sinP = Math.sin(cam.pitchRad);

  const rz0 = lz * cosY + lx * sinY;
  const rx = lx * cosY - lz * sinY;
  const ry = ly * cosP - rz0 * sinP;
  const rz = rz0 * cosP + ly * sinP;

  if (rz < CAB_3D_NEAR_Z) return null;
  const scale = cam.focal / rz;
  let sx = cam.centerX + rx * scale;
  let sy = cam.centerY - ry * scale;

  const r = clampRoll(cam.rollRad);
  if (Math.abs(r) > 0.0002) {
    const px = cam.width * 0.5;
    const py = cam.height * 0.65;
    const dx = sx - px;
    const dy = sy - py;
    const cr = Math.cos(r);
    const sr = Math.sin(r);
    sx = px + dx * cr - dy * sr;
    sy = py + dx * sr + dy * cr;
  }

  return { x: sx, y: sy, rz, scale };
}

/** Projette même si derrière la caméra (utile pour le clipping Near-Z) */
export function projectCabPointRaw(
  p: Vec3,
  cam: Cab3dCameraState
): { rx: number; ry: number; rz: number } {
  const lx = p.x - cam.swayX;
  const ly = p.y - cam.bounceY;
  const lz = p.z;
  const cosY = Math.cos(cam.yawOffsetRad);
  const sinY = Math.sin(cam.yawOffsetRad);
  const cosP = Math.cos(cam.pitchRad);
  const sinP = Math.sin(cam.pitchRad);
  const rz0 = lz * cosY + lx * sinY;
  const rx = lx * cosY - lz * sinY;
  const ry = ly * cosP - rz0 * sinP;
  const rz = rz0 * cosP + ly * sinP;
  return { rx, ry, rz };
}

/** Transforme une coordonnée caméra (rx, ry, rz) vers écran (px) avec roulis */
export function camSpaceToScreen(
  rx: number,
  ry: number,
  rz: number,
  cam: Cab3dCameraState
): ProjectedCabPoint {
  const safeZ = Math.max(CAB_3D_NEAR_Z, rz);
  const scale = cam.focal / safeZ;
  let sx = cam.centerX + rx * scale;
  let sy = cam.centerY - ry * scale;
  const r = clampRoll(cam.rollRad);
  if (Math.abs(r) > 0.0002) {
    const px = cam.width * 0.5;
    const py = cam.height * 0.65;
    const dx = sx - px;
    const dy = sy - py;
    const cr = Math.cos(r);
    const sr = Math.sin(r);
    sx = px + dx * cr - dy * sr;
    sy = py + dx * sr + dy * cr;
  }
  return { x: sx, y: sy, rz: safeZ, scale };
}

/**
 * Inverse exact de `projectCabPoint` : construit le rayon 3D dans le repère
 * local cabine partant de l'œil du conducteur et traversant le pixel (sx, sy).
 */
export function castCabRay(sx: number, sy: number, cam: Cab3dCameraState): Cab3dRay {
  let ux = sx;
  let uy = sy;
  const r = clampRoll(cam.rollRad);
  if (Math.abs(r) > 0.0002) {
    const px = cam.width * 0.5;
    const py = cam.height * 0.65;
    const dx = ux - px;
    const dy = uy - py;
    const cr = Math.cos(-r);
    const sr = Math.sin(-r);
    ux = px + dx * cr - dy * sr;
    uy = py + dx * sr + dy * cr;
  }

  // Direction caméra (rx, ry, rz=1)
  const rx = (ux - cam.centerX) / Math.max(1, cam.focal);
  const ry = (cam.centerY - uy) / Math.max(1, cam.focal);
  const rz = 1;

  // Inverse pitch (rotation -pitchRad autour de X)
  const cosP = Math.cos(cam.pitchRad);
  const sinP = Math.sin(cam.pitchRad);
  const ly = ry * cosP + rz * sinP;
  const rz0 = -ry * sinP + rz * cosP;

  // Inverse yaw (rotation -yawOffsetRad autour de Y)
  const cosY = Math.cos(cam.yawOffsetRad);
  const sinY = Math.sin(cam.yawOffsetRad);
  const lx = rx * cosY + rz0 * sinY;
  const lz = -rx * sinY + rz0 * cosY;

  const dir = normalize({ x: lx, y: ly, z: lz });
  return {
    ox: cam.swayX,
    oy: cam.bounceY,
    oz: 0,
    dx: dir.x,
    dy: dir.y,
    dz: dir.z,
  };
}

/** Intersection rayon-triangle (Möller–Trumbore) */
function intersectTriangle(
  ray: Cab3dRay,
  v0: Vec3,
  v1: Vec3,
  v2: Vec3
): { t: number; bu: number; bv: number } | null {
  const e1 = sub(v1, v0);
  const e2 = sub(v2, v0);
  const dir: Vec3 = { x: ray.dx, y: ray.dy, z: ray.dz };
  const h = cross(dir, e2);
  const a = dot(e1, h);
  if (Math.abs(a) < 1e-7) return null;
  const f = 1 / a;
  const s = sub({ x: ray.ox, y: ray.oy, z: ray.oz }, v0);
  const bu = f * dot(s, h);
  if (bu < -1e-4 || bu > 1 + 1e-4) return null;
  const q = cross(s, e1);
  const bv = f * dot(dir, q);
  if (bv < -1e-4 || bu + bv > 1 + 1e-4) return null;
  const t = f * dot(e2, q);
  if (t < CAB_3D_NEAR_Z) return null;
  return { t, bu, bv };
}

/** Intersection exacte d'un rayon 3D avec un quad (p0,p1,p2,p3), retournant (t, u, v) */
export function rayIntersectQuad(
  ray: Cab3dRay,
  q: Cab3dQuad
): { t: number; u: number; v: number; worldPoint: Vec3 } | null {
  // Triangle 1 : (p0, p1, p2) -> u = bu + bv, v = bv
  const h1 = intersectTriangle(ray, q.p0, q.p1, q.p2);
  if (h1) {
    const u = Math.max(0, Math.min(1, h1.bu + h1.bv));
    const v = Math.max(0, Math.min(1, h1.bv));
    return {
      t: h1.t,
      u,
      v,
      worldPoint: {
        x: ray.ox + ray.dx * h1.t,
        y: ray.oy + ray.dy * h1.t,
        z: ray.oz + ray.dz * h1.t,
      },
    };
  }
  // Triangle 2 : (p0, p2, p3) -> u = bu, v = bu + bv
  const h2 = intersectTriangle(ray, q.p0, q.p2, q.p3);
  if (h2) {
    const u = Math.max(0, Math.min(1, h2.bu));
    const v = Math.max(0, Math.min(1, h2.bu + h2.bv));
    return {
      t: h2.t,
      u,
      v,
      worldPoint: {
        x: ray.ox + ray.dx * h2.t,
        y: ray.oy + ray.dy * h2.t,
        z: ray.oz + ray.dz * h2.t,
      },
    };
  }
  return null;
}

/**
 * Projette un rayon 3D sur le plan infini d'un quad et résout exactement (u, v)
 * par inversion de la matrice de Gram 2×2 (précis même sur les quads trapézoïdaux).
 */
export function rayIntersectQuadPlaneUV(
  ray: Cab3dRay,
  q: Cab3dQuad
): { u: number; v: number; t: number } | null {
  const eU = sub(q.p1, q.p0);
  const eV = sub(q.p3, q.p0);
  const n = cross(eU, eV);
  const denom = ray.dx * n.x + ray.dy * n.y + ray.dz * n.z;
  if (Math.abs(denom) < 1e-6) return null;
  const diff = sub(q.p0, { x: ray.ox, y: ray.oy, z: ray.oz });
  const t = dot(diff, n) / denom;
  if (t < CAB_3D_NEAR_Z) return null;
  const hit: Vec3 = {
    x: ray.ox + ray.dx * t,
    y: ray.oy + ray.dy * t,
    z: ray.oz + ray.dz * t,
  };
  const rel = sub(hit, q.p0);
  const g11 = dot(eU, eU);
  const g12 = dot(eU, eV);
  const g22 = dot(eV, eV);
  const det = g11 * g22 - g12 * g12;
  if (Math.abs(det) < 1e-9) return null;
  const r1 = dot(rel, eU);
  const r2 = dot(rel, eV);
  const u = (g22 * r1 - g12 * r2) / det;
  const v = (g11 * r2 - g12 * r1) / det;
  return { u, v, t };
}

/** Convertit la coordonnée v ∈ [0..1] de la glissière manipulateur en commande [-1..+1] */
export function manipulatorVToCommand(v: number): {
  command: number;
  zone: 'TRACTION' | 'NEUTRE' | 'FREIN' | 'URGENCE';
  triggerEmergency: boolean;
} {
  const clamped = Math.max(0, Math.min(1, v));
  if (clamped >= 0.90) {
    return { command: -1, zone: 'URGENCE', triggerEmergency: true };
  }
  const active = Math.max(0, Math.min(1, clamped / 0.89));
  const raw = 1 - active * 2;
  const dead = 0.075;
  if (Math.abs(raw) <= dead) {
    return { command: 0, zone: 'NEUTRE', triggerEmergency: false };
  }
  const norm = raw > 0 ? (raw - dead) / (1 - dead) : (raw + dead) / (1 - dead);
  const command = Math.max(-1, Math.min(1, Number(norm.toFixed(3))));
  return {
    command,
    zone: command > 0 ? 'TRACTION' : 'FREIN',
    triggerEmergency: false,
  };
}

export interface Cab3dGeometry {
  // Architecture cabine 3D
  leftPillarInner: Cab3dQuad;
  leftPillarDepth: Cab3dQuad;
  rightPillarInner: Cab3dQuad;
  rightPillarDepth: Cab3dQuad;
  roofVisorQuad: Cab3dQuad;

  // Console latérale gauche (accoudoir + manipulateur + rotatifs)
  leftArmrestTop: Cab3dQuad;
  leftArmrestInnerSide: Cab3dQuad;
  leftArmrestFront: Cab3dQuad;
  leftArmrestRotaryPanel: Cab3dQuad;
  leftCushion: Cab3dQuad;
  manipulatorSlotQuad: Cab3dQuad;

  // Arche frontale courbée gris-bleu mat (sous pare-brise)
  binnacleTopCowl: Cab3dQuad;
  binnacleFrontFace: Cab3dQuad;
  binnacleLeftCheek: Cab3dQuad;
  binnacleRightCheek: Cab3dQuad;
  binnacleUnderLip: Cab3dQuad;

  // Écrans encastrés 3D (aucune jauge d'effort !)
  leftDiagPanelQuad: Cab3dQuad;
  centerScreenQuad: Cab3dQuad;
  saeivScreenQuad: Cab3dQuad;

  // Aile latérale droite inclinée (disques uniformes groupés)
  rightWingTop: Cab3dQuad;
  rightWingInnerSide: Cab3dQuad;
  rightWingFront: Cab3dQuad;
  rightWingOuterSide: Cab3dQuad;
  rightWingGroups: Cab3dGroupSpec[];

  // Espace jambes ouvert, flancs fermés & grille plancher
  footwellBackWall: Cab3dQuad;
  footwellLeftWall: Cab3dQuad;
  footwellRightWall: Cab3dQuad;
  footwellGrille: Cab3dQuad;
  leftCabApron: Cab3dQuad;
  rightCabApron: Cab3dQuad;
  lowerFrontSkirt: Cab3dQuad;

  // Moniteur quai 3D suspendu au montant A droit
  mirrorHousingFront: Cab3dQuad;
  mirrorHousingBack: Cab3dQuad;
  mirrorScreenQuad: Cab3dQuad;
  mirrorBracket: Cab3dQuad;

  // Commandes interactives raycastables
  controls: Cab3dControlSpec[];
}

/**
 * Calcule la matrice CSS `matrix3d(...)` exacte (homographie 3×3) projetant
 * le rectangle logique DOM `[0..srcW]×[0..srcH]` sur les 4 sommets écran
 * `(TL, TR, BR, BL)` d'un quad 3D. Retourne null si dégénéré.
 */
export function computeQuadHomographyMatrix3d(
  srcW: number,
  srcH: number,
  dst: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ]
): string | null {
  if (srcW <= 1 || srcH <= 1) return null;
  const src: Array<[number, number]> = [
    [0, 0],
    [srcW, 0],
    [srcW, srcH],
    [0, srcH],
  ];

  // Système linéaire 8×8 : A * h = b pour h = [h11, h12, h13, h21, h22, h23, h31, h32]
  const M: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [sx, sy] = src[i];
    const dx = dst[i].x;
    const dy = dst[i].y;
    M.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy, dx]);
    M.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy, dy]);
  }

  // Élimination de Gauss avec pivot partiel
  for (let col = 0; col < 8; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < 8; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const pivot = M[col][col];
    for (let c = col; c <= 8; c++) M[col][c] /= pivot;
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let c = col; c <= 8; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  const h11 = M[0][8];
  const h12 = M[1][8];
  const h13 = M[2][8];
  const h21 = M[3][8];
  const h22 = M[4][8];
  const h23 = M[5][8];
  const h31 = M[6][8];
  const h32 = M[7][8];

  const vals = [h11, h21, 0, h31, h12, h22, 0, h32, 0, 0, 1, 0, h13, h23, 0, 1];
  if (vals.some((v) => !Number.isFinite(v))) return null;
  return `matrix3d(${vals.map((v) => Number(v.toFixed(7))).join(',')})`;
}

let cachedGeometry: Cab3dGeometry | null = null;

/**
 * Construit un sous-quad carré centré en (cu, cv) avec la même taille 3D réelle
 * que le disque de référence GONG (r = ROUND_DISC_RADIUS_M).
 */
function makeUniformDiscQuad(
  parent: Cab3dQuad,
  cu: number,
  cv: number,
  radiusM = ROUND_DISC_RADIUS_M,
  lift = 0.005
): { quad: Cab3dQuad; normal: Vec3 } {
  const center = evalQuadUV(parent, cu, cv);
  const eU = sub(parent.p1, parent.p0);
  const eV = sub(parent.p3, parent.p0);
  const uAxis = normalize(eU);
  // Orthogonalise vAxis dans le plan du panneau
  let vRaw = sub(eV, {
    x: uAxis.x * dot(eV, uAxis),
    y: uAxis.y * dot(eV, uAxis),
    z: uAxis.z * dot(eV, uAxis),
  });
  const vAxis = normalize(vRaw);
  let n = normalize(cross(uAxis, vAxis));
  if (n.y * 0.7 - n.z * 0.7 < 0) {
    n = { x: -n.x, y: -n.y, z: -n.z };
  }
  const makePt = (du: number, dv: number): Vec3 => ({
    x: center.x + uAxis.x * du + vAxis.x * dv + n.x * lift,
    y: center.y + uAxis.y * du + vAxis.y * dv + n.y * lift,
    z: center.z + uAxis.z * du + vAxis.z * dv + n.z * lift,
  });
  return {
    quad: {
      p0: makePt(-radiusM, -radiusM),
      p1: makePt(radiusM, -radiusM),
      p2: makePt(radiusM, radiusM),
      p3: makePt(-radiusM, radiusM),
    },
    normal: n,
  };
}

/**
 * Construit le modèle 3D rapproché du poste de conduite Alstom Citadis 405 (T9 / T14).
 * Coordonnées calibrées pour FOV 70° (1262×658, focal ≈ 901 px, horizon 0.44*H) :
 * - Pupitre nettement plus proche du conducteur (z = 0.67..0.90 m au lieu de 0.87..1.13 m)
 * - Écran droit dimensionné pour héberger le vrai SAEIV classique en perspective 3D
 * - Tous les boutons poussoirs en disques uniformes de la taille exacte du bouton GONG
 * - Rangement clair par 4 groupes fonctionnels (PORTES, VISIBILITÉ, VI / SÉC., ALERTES)
 */
export function getCab3dGeometry(): Cab3dGeometry {
  if (cachedGeometry) return cachedGeometry;

  // === 1. MONTANTS A 3D & VISIÈRE PAVILLON (rapprochés, continus jusqu'au pupitre) ===
  const leftPillarInner: Cab3dQuad = {
    p0: { x: -0.58, y: 0.45, z: 0.86 },
    p1: { x: -0.49, y: 0.45, z: 0.89 },
    p2: { x: -0.535, y: -0.22, z: 0.82 },
    p3: { x: -0.66, y: -0.22, z: 0.78 },
  };
  const leftPillarDepth: Cab3dQuad = {
    p0: { x: -0.49, y: 0.45, z: 0.89 },
    p1: { x: -0.47, y: 0.45, z: 0.96 },
    p2: { x: -0.515, y: -0.22, z: 0.90 },
    p3: { x: -0.535, y: -0.22, z: 0.82 },
  };
  const rightPillarInner: Cab3dQuad = {
    p0: { x: 0.49, y: 0.45, z: 0.89 },
    p1: { x: 0.58, y: 0.45, z: 0.86 },
    p2: { x: 0.66, y: -0.22, z: 0.78 },
    p3: { x: 0.535, y: -0.22, z: 0.82 },
  };
  const rightPillarDepth: Cab3dQuad = {
    p0: { x: 0.47, y: 0.45, z: 0.96 },
    p1: { x: 0.49, y: 0.45, z: 0.89 },
    p2: { x: 0.535, y: -0.22, z: 0.82 },
    p3: { x: 0.515, y: -0.22, z: 0.90 },
  };
  const roofVisorQuad: Cab3dQuad = {
    p0: { x: -1.16, y: 0.58, z: 0.58 },
    p1: { x: 1.16, y: 0.58, z: 0.58 },
    p2: { x: 1.06, y: 0.34, z: 0.87 },
    p3: { x: -1.06, y: 0.34, z: 0.87 },
  };

  // === 2. CONSOLE LATÉRALE GAUCHE TRÈS RAPPROCHÉE (Accoudoir + Manipulateur + Rotatifs) ===
  // Attachée directement sous l'arche frontale (z=0.77, y=-0.205) et plonge vers le conducteur (z=0.54, y=-0.232)
  const leftArmrestTop: Cab3dQuad = {
    p0: { x: -0.515, y: -0.205, z: 0.77 },
    p1: { x: -0.105, y: -0.205, z: 0.77 },
    p2: { x: -0.095, y: -0.232, z: 0.54 },
    p3: { x: -0.395, y: -0.232, z: 0.54 },
  };
  const leftArmrestInnerSide: Cab3dQuad = {
    p0: { x: -0.105, y: -0.205, z: 0.77 },
    p1: { x: -0.095, y: -0.232, z: 0.54 },
    p2: { x: -0.095, y: -0.78, z: 0.54 },
    p3: { x: -0.105, y: -0.78, z: 0.77 },
  };
  const leftArmrestFront: Cab3dQuad = {
    p0: { x: -0.515, y: -0.205, z: 0.77 },
    p1: { x: -0.105, y: -0.205, z: 0.77 },
    p2: { x: -0.105, y: -0.78, z: 0.77 },
    p3: { x: -0.515, y: -0.78, z: 0.77 },
  };
  // Panneau incliné gauche accueillant les 3 boutons rotatifs + libellés à droite
  const leftArmrestRotaryPanel = makeSubQuad(leftArmrestTop, 0.03, 0.05, 0.39, 0.94, 0.005).quad;
  // Repose-poignet ergonomique juste derrière la glissière du manipulateur
  const leftCushion = makeSubQuad(leftArmrestTop, 0.56, 0.79, 0.95, 0.96, 0.015).quad;
  // Glissière 3D généreuse du manipulateur de traction / freinage
  const manipulatorSlotQuad = makeSubQuad(leftArmrestTop, 0.56, 0.07, 0.94, 0.76, 0.006).quad;

  // === 3. ARCHE FRONTALE GRIS-BLEU MAT (légèrement rapprochée sous pare-brise) ===
  const binnacleTopCowl: Cab3dQuad = {
    p0: { x: -0.68, y: -0.062, z: 1.04 },
    p1: { x: 0.68, y: -0.062, z: 1.04 },
    p2: { x: 0.535, y: -0.070, z: 0.805 },
    p3: { x: -0.535, y: -0.070, z: 0.805 },
  };
  const binnacleFrontFace: Cab3dQuad = {
    p0: { x: -0.535, y: -0.070, z: 0.805 },
    p1: { x: 0.535, y: -0.070, z: 0.805 },
    p2: { x: 0.525, y: -0.205, z: 0.77 },
    p3: { x: -0.525, y: -0.205, z: 0.77 },
  };
  const binnacleLeftCheek: Cab3dQuad = {
    p0: { x: -0.68, y: -0.062, z: 1.04 },
    p1: { x: -0.535, y: -0.070, z: 0.805 },
    p2: { x: -0.525, y: -0.205, z: 0.77 },
    p3: { x: -0.68, y: -0.26, z: 0.98 },
  };
  const binnacleRightCheek: Cab3dQuad = {
    p0: { x: 0.535, y: -0.070, z: 0.805 },
    p1: { x: 0.68, y: -0.062, z: 1.04 },
    p2: { x: 0.68, y: -0.26, z: 0.98 },
    p3: { x: 0.525, y: -0.205, z: 0.77 },
  };
  const binnacleUnderLip: Cab3dQuad = {
    p0: { x: -0.525, y: -0.205, z: 0.77 },
    p1: { x: 0.525, y: -0.205, z: 0.77 },
    p2: { x: 0.525, y: -0.245, z: 0.85 },
    p3: { x: -0.525, y: -0.245, z: 0.85 },
  };

  // 3 écrans frontaux légèrement rapprochés : diag gauche, écran central héros, SAEIV classique droit
  const leftDiagPanelQuad = makeSubQuad(binnacleFrontFace, 0.02, 0.07, 0.175, 0.93, 0.005).quad;
  const centerScreenQuad = makeSubQuad(binnacleFrontFace, 0.195, 0.055, 0.585, 0.945, 0.006).quad;
  const saeivScreenQuad = makeSubQuad(binnacleFrontFace, 0.605, 0.045, 0.982, 0.955, 0.007).quad;

  // === 4. AILE LATÉRALE DROITE TRÈS RAPPROCHÉE (disques uniformes + groupes rangés) ===
  // Attachée directement sous l'arche frontale (z=0.77, y=-0.205) et plonge vers la main droite (z=0.54, y=-0.232)
  const rightWingTop: Cab3dQuad = {
    p0: { x: 0.105, y: -0.205, z: 0.77 },
    p1: { x: 0.515, y: -0.205, z: 0.77 },
    p2: { x: 0.395, y: -0.232, z: 0.54 },
    p3: { x: 0.095, y: -0.232, z: 0.54 },
  };
  const rightWingInnerSide: Cab3dQuad = {
    p0: { x: 0.105, y: -0.205, z: 0.77 },
    p1: { x: 0.095, y: -0.232, z: 0.54 },
    p2: { x: 0.095, y: -0.78, z: 0.54 },
    p3: { x: 0.105, y: -0.78, z: 0.77 },
  };
  const rightWingFront: Cab3dQuad = {
    p0: { x: 0.105, y: -0.205, z: 0.77 },
    p1: { x: 0.515, y: -0.205, z: 0.77 },
    p2: { x: 0.515, y: -0.78, z: 0.77 },
    p3: { x: 0.105, y: -0.78, z: 0.77 },
  };
  const rightWingOuterSide: Cab3dQuad = {
    p0: { x: 0.515, y: -0.205, z: 0.77 },
    p1: { x: 0.395, y: -0.232, z: 0.54 },
    p2: { x: 0.395, y: -0.78, z: 0.54 },
    p3: { x: 0.515, y: -0.78, z: 0.77 },
  };

  // Groupes visuels clairs et espacés sur l'aile droite (style Alstom Citadis 405)
  const rightWingGroups: Cab3dGroupSpec[] = [
    { id: 'doors', title: 'PORTES', u0: 0.015, u1: 0.285, v0: 0.04, v1: 0.96, accent: '#22C55E' },
    { id: 'visibility', title: 'VISIBILITÉ', u0: 0.298, u1: 0.568, v0: 0.04, v1: 0.96, accent: '#38BDF8' },
    { id: 'speed_sec', title: 'VI · SÉCURITÉ', u0: 0.581, u1: 0.840, v0: 0.04, v1: 0.96, accent: '#CBD5E1' },
    { id: 'alerts', title: 'ALERTES', u0: 0.853, u1: 0.988, v0: 0.04, v1: 0.96, accent: '#EF4444' },
  ];

  // === 5. ESPACE JAMBES FERMÉ, FLANCS CABINE & GRILLE MÉTALLIQUE ===
  const footwellBackWall: Cab3dQuad = {
    p0: { x: -0.14, y: -0.205, z: 0.85 },
    p1: { x: 0.14, y: -0.205, z: 0.85 },
    p2: { x: 0.14, y: -0.78, z: 0.85 },
    p3: { x: -0.14, y: -0.78, z: 0.85 },
  };
  const footwellLeftWall: Cab3dQuad = {
    p0: { x: -0.14, y: -0.205, z: 0.85 },
    p1: { x: -0.095, y: -0.232, z: 0.54 },
    p2: { x: -0.095, y: -0.78, z: 0.54 },
    p3: { x: -0.14, y: -0.78, z: 0.85 },
  };
  const footwellRightWall: Cab3dQuad = {
    p0: { x: 0.095, y: -0.232, z: 0.54 },
    p1: { x: 0.14, y: -0.205, z: 0.85 },
    p2: { x: 0.14, y: -0.78, z: 0.85 },
    p3: { x: 0.095, y: -0.78, z: 0.54 },
  };
  const footwellGrille: Cab3dQuad = {
    p0: { x: -0.105, y: -0.27, z: 0.81 },
    p1: { x: 0.105, y: -0.27, z: 0.81 },
    p2: { x: 0.095, y: -0.39, z: 0.56 },
    p3: { x: -0.095, y: -0.39, z: 0.56 },
  };
  // Carénages latéraux bas et tablier avant qui ferment complètement le bas de la cabine
  const leftCabApron: Cab3dQuad = {
    p0: { x: -1.15, y: -0.205, z: 0.42 },
    p1: { x: -0.515, y: -0.205, z: 0.77 },
    p2: { x: -0.515, y: -0.82, z: 0.77 },
    p3: { x: -1.15, y: -0.82, z: 0.42 },
  };
  const rightCabApron: Cab3dQuad = {
    p0: { x: 0.515, y: -0.205, z: 0.77 },
    p1: { x: 1.15, y: -0.205, z: 0.42 },
    p2: { x: 1.15, y: -0.82, z: 0.42 },
    p3: { x: 0.515, y: -0.82, z: 0.77 },
  };
  const lowerFrontSkirt: Cab3dQuad = {
    p0: { x: -1.05, y: -0.205, z: 0.80 },
    p1: { x: 1.05, y: -0.205, z: 0.80 },
    p2: { x: 1.05, y: -0.86, z: 0.80 },
    p3: { x: -1.05, y: -0.86, z: 0.80 },
  };

  // === 6. MONITEUR QUAI 3D SUSPENDU AU MONTANT A DROIT (rapproché) ===
  const mirrorHousingFront: Cab3dQuad = {
    p0: { x: 0.29, y: 0.265, z: 0.83 },
    p1: { x: 0.535, y: 0.255, z: 0.88 },
    p2: { x: 0.535, y: 0.072, z: 0.88 },
    p3: { x: 0.29, y: 0.078, z: 0.83 },
  };
  const mirrorHousingBack: Cab3dQuad = {
    p0: { x: 0.29, y: 0.265, z: 0.87 },
    p1: { x: 0.535, y: 0.255, z: 0.92 },
    p2: { x: 0.535, y: 0.072, z: 0.92 },
    p3: { x: 0.29, y: 0.078, z: 0.87 },
  };
  const mirrorScreenQuad = makeSubQuad(mirrorHousingFront, 0.045, 0.16, 0.955, 0.92, 0.005).quad;
  const mirrorBracket: Cab3dQuad = {
    p0: { x: 0.515, y: 0.185, z: 0.87 },
    p1: { x: 0.62, y: 0.185, z: 0.89 },
    p2: { x: 0.62, y: 0.145, z: 0.89 },
    p3: { x: 0.515, y: 0.145, z: 0.87 },
  };

  // === 7. TOUTES LES COMMANDES 3D INTERACTIVES ===
  const controls: Cab3dControlSpec[] = [];

  const pushRect = (
    parent: Cab3dQuad,
    id: Cab3dControlId,
    label: string,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    opts: {
      subLabel?: string;
      kind?: Cab3dControlSpec['kind'];
      heightM?: number;
      baseColor?: string;
      activeColor?: string;
      t14Only?: boolean;
      lift?: number;
    } = {}
  ) => {
    const subQ = makeSubQuad(parent, u0, v0, u1, v1, opts.lift ?? 0.004);
    controls.push({
      id,
      label,
      subLabel: opts.subLabel,
      quad: subQ.quad,
      normal: subQ.normal,
      heightM: opts.heightM ?? 0.009,
      kind: opts.kind ?? 'button',
      baseColor: opts.baseColor ?? '#253142',
      activeColor: opts.activeColor ?? '#38BDF8',
      t14Only: opts.t14Only,
    });
  };

  /** Ajoute un bouton disque uniforme de la taille exacte du GONG */
  const pushDisc = (
    parent: Cab3dQuad,
    id: Cab3dControlId,
    label: string,
    cu: number,
    cv: number,
    opts: {
      ringColor: string;
      baseColor?: string;
      activeColor?: string;
      heightM?: number;
      t14Only?: boolean;
      lift?: number;
    }
  ) => {
    const disc = makeUniformDiscQuad(parent, cu, cv, ROUND_DISC_RADIUS_M, opts.lift ?? 0.005);
    controls.push({
      id,
      label,
      quad: disc.quad,
      normal: disc.normal,
      heightM: opts.heightM ?? 0.011,
      kind: 'round',
      baseColor: opts.baseColor ?? '#1B2533',
      activeColor: opts.activeColor ?? opts.ringColor,
      ringColor: opts.ringColor,
      t14Only: opts.t14Only,
    });
  };

  // Manipulateur 3D (glissière interactive) + touche Neutre 0 en disque uniforme
  pushRect(leftArmrestTop, 'MANIPULATOR', 'TRACTION', 0.56, 0.06, 0.94, 0.75, {
    kind: 'slot',
    heightM: 0.002,
    lift: 0.006,
    baseColor: '#0A0D12',
  });
  pushDisc(leftArmrestTop, 'MANIP_NEUTRAL', '0', 0.485, 0.87, {
    ringColor: '#94A3B8',
    baseColor: '#1E293B',
    activeColor: '#CBD5E1',
    heightM: 0.009,
  });

  // Boutons T14 en disques uniformes (colonne entre rotatifs et levier, visible uniquement sur T14)
  pushDisc(leftArmrestTop, 'T14_VOLTAGE', '25kV', 0.48, 0.20, {
    ringColor: '#2DD4BF',
    t14Only: true,
  });
  pushDisc(leftArmrestTop, 'T14_DJ', 'DJ', 0.48, 0.44, {
    ringColor: '#38BDF8',
    t14Only: true,
  });
  pushDisc(leftArmrestTop, 'T14_PMR', 'PMR', 0.48, 0.67, {
    ringColor: '#A78BFA',
    t14Only: true,
  });

  // Rotatifs gauche (Cabine, Salle, Clim) : disques rotatifs + libellés nets à droite
  pushRect(leftArmrestRotaryPanel, 'CAB_LIGHT', 'CAB', 0.06, 0.05, 0.38, 0.30, {
    kind: 'rotary',
    heightM: 0.014,
    baseColor: '#1E293B',
    activeColor: '#FDE047',
  });
  pushRect(leftArmrestRotaryPanel, 'SALOON_LIGHT', 'SALLE', 0.06, 0.36, 0.38, 0.62, {
    kind: 'rotary',
    heightM: 0.014,
    baseColor: '#1E293B',
    activeColor: '#38BDF8',
  });
  pushRect(leftArmrestRotaryPanel, 'HVAC', 'CLIM', 0.06, 0.68, 0.38, 0.94, {
    kind: 'rotary',
    heightM: 0.014,
    baseColor: '#1E293B',
    activeColor: '#2DD4BF',
  });

  // Inverseur (panneau gauche de l'arche frontale)
  pushRect(leftDiagPanelQuad, 'REVERSER', 'INV', 0.20, 0.14, 0.80, 0.48, {
    kind: 'rotary',
    heightM: 0.013,
    baseColor: '#1E293B',
    activeColor: '#38BDF8',
    lift: 0.007,
  });

  // Écrans interactifs
  pushRect(binnacleFrontFace, 'CENTER_SCREEN', 'ÉCRAN', 0.205, 0.06, 0.585, 0.94, {
    kind: 'screen',
    heightM: 0.002,
    lift: 0.006,
  });
  pushRect(binnacleFrontFace, 'SAEIV_SCREEN', 'SAEIV', 0.605, 0.045, 0.978, 0.955, {
    kind: 'screen',
    heightM: 0.002,
    lift: 0.006,
  });

  // Bouton de bascule caméra quai sur le cadre supérieur droit du moniteur 3D (disque uniforme)
  pushDisc(mirrorHousingFront, 'MIRROR_MODE', 'CAM', 0.87, 0.085, {
    ringColor: '#38BDF8',
    baseColor: '#1E293B',
    activeColor: '#38BDF8',
    heightM: 0.007,
    lift: 0.006,
  });

  // === AILE DROITE : TOUS LES BOUTONS EN DISQUES UNIFORMES (TAILLE EXACT GONG) ===
  // 3 rangées propres (v = 0.315, 0.565, 0.815) avec marge nette sous les titres de groupe (v = 0.03..0.145)
  const r0 = 0.315;
  const r1 = 0.565;
  const r2 = 0.815;

  // Groupe 1 — PORTES (cols 0–1)
  pushDisc(rightWingTop, 'DOOR_LEFT', 'PT G', 0.083, r0, {
    ringColor: '#22C55E',
    baseColor: '#14261E',
    activeColor: '#22C55E',
  });
  pushDisc(rightWingTop, 'DOOR_RIGHT', 'PT D', 0.217, r0, {
    ringColor: '#22C55E',
    baseColor: '#14261E',
    activeColor: '#22C55E',
  });
  pushDisc(rightWingTop, 'DOOR_OPEN_MODE', 'OUV.', 0.083, r1, {
    ringColor: '#38BDF8',
    baseColor: '#142233',
    activeColor: '#38BDF8',
  });
  pushDisc(rightWingTop, 'DOOR_AUTO_CLOSE', 'AUTO', 0.217, r1, {
    ringColor: '#38BDF8',
    baseColor: '#142233',
    activeColor: '#38BDF8',
  });
  pushDisc(rightWingTop, 'DOOR_FORCE_CLOSE', 'FORC.', 0.083, r2, {
    ringColor: '#F59E0B',
    baseColor: '#2D2212',
    activeColor: '#F59E0B',
  });
  pushDisc(rightWingTop, 'DOOR_FORCE_OPEN', 'INV.', 0.217, r2, {
    ringColor: '#FB923C',
    baseColor: '#2E1E14',
    activeColor: '#FB923C',
  });

  // Groupe 2 — VISIBILITÉ & ÉCLAIRAGE (cols 2–3)
  pushDisc(rightWingTop, 'HEADLIGHTS', 'FEUX', 0.366, r0, {
    ringColor: '#4ADE80',
    baseColor: '#15251D',
    activeColor: '#4ADE80',
  });
  pushDisc(rightWingTop, 'HIGH_BEAMS', 'ROUTE', 0.500, r0, {
    ringColor: '#38BDF8',
    baseColor: '#152333',
    activeColor: '#38BDF8',
  });
  pushDisc(rightWingTop, 'WIPER', 'ESS.', 0.366, r1, {
    ringColor: '#60A5FA',
    baseColor: '#162232',
    activeColor: '#60A5FA',
  });
  pushDisc(rightWingTop, 'WASHER', 'LAVE', 0.500, r1, {
    ringColor: '#67E8F9',
    baseColor: '#15262E',
    activeColor: '#67E8F9',
  });
  pushDisc(rightWingTop, 'DEFOGGER', 'DÉG.', 0.366, r2, {
    ringColor: '#F97316',
    baseColor: '#2B1D14',
    activeColor: '#F97316',
  });
  pushDisc(rightWingTop, 'SANDING', 'SABL', 0.500, r2, {
    ringColor: '#FBBF24',
    baseColor: '#2B2413',
    activeColor: '#FBBF24',
  });

  // Groupe 3 — VITESSE & SÉCURITÉ (cols 4–5)
  pushDisc(rightWingTop, 'VI_15', '15', 0.646, r0, {
    ringColor: '#E2E8F0',
    baseColor: '#2B3646',
    activeColor: '#34D399',
  });
  pushDisc(rightWingTop, 'VI_20', '20', 0.775, r0, {
    ringColor: '#E2E8F0',
    baseColor: '#2B3646',
    activeColor: '#34D399',
  });
  pushDisc(rightWingTop, 'VI_40', '40', 0.646, r1, {
    ringColor: '#E2E8F0',
    baseColor: '#2B3646',
    activeColor: '#34D399',
  });
  pushDisc(rightWingTop, 'VI_OFF', 'OFF', 0.775, r1, {
    ringColor: '#94A3B8',
    baseColor: '#1E2733',
    activeColor: '#E2E8F0',
  });
  pushDisc(rightWingTop, 'VACMA', 'VAC', 0.646, r2, {
    ringColor: '#34D399',
    baseColor: '#132620',
    activeColor: '#34D399',
  });
  pushDisc(rightWingTop, 'RADIO', 'PCC', 0.775, r2, {
    ringColor: '#F59E0B',
    baseColor: '#2B2113',
    activeColor: '#F59E0B',
  });

  // Groupe 4 — ALERTES (col 6) : KLX + GNG (disques de référence) + Champignon FU
  pushDisc(rightWingTop, 'HORN', 'KLX', 0.920, r0, {
    ringColor: '#EF4444',
    baseColor: '#3B1519',
    activeColor: '#EF4444',
    heightM: 0.011,
  });
  pushDisc(rightWingTop, 'GONG', 'GNG', 0.920, r1, {
    ringColor: '#FACC15',
    baseColor: '#38300F',
    activeColor: '#FDE047',
    heightM: 0.011,
  });
  pushRect(rightWingTop, 'FU', 'FU', 0.864, 0.68, 0.976, 0.92, {
    kind: 'mushroom',
    heightM: 0.022,
    baseColor: '#DC2626',
    activeColor: '#EF4444',
  });

  cachedGeometry = {
    leftPillarInner,
    leftPillarDepth,
    rightPillarInner,
    rightPillarDepth,
    roofVisorQuad,
    leftArmrestTop,
    leftArmrestInnerSide,
    leftArmrestFront,
    leftArmrestRotaryPanel,
    leftCushion,
    manipulatorSlotQuad,
    binnacleTopCowl,
    binnacleFrontFace,
    binnacleLeftCheek,
    binnacleRightCheek,
    binnacleUnderLip,
    leftDiagPanelQuad,
    centerScreenQuad,
    saeivScreenQuad,
    rightWingTop,
    rightWingInnerSide,
    rightWingFront,
    rightWingOuterSide,
    rightWingGroups,
    footwellBackWall,
    footwellLeftWall,
    footwellRightWall,
    footwellGrille,
    leftCabApron,
    rightCabApron,
    lowerFrontSkirt,
    mirrorHousingFront,
    mirrorHousingBack,
    mirrorScreenQuad,
    mirrorBracket,
    controls,
  };
  return cachedGeometry;
}

/** Construit la boîte/hitbox écran de la poignée 3D surélevée du manipulateur */
function hitTestManipulatorHandle(
  ray: Cab3dRay,
  slotQuad: Cab3dQuad,
  throttleCommand: number,
  isEmergencyBrake: boolean
): { t: number; v: number; worldPoint: Vec3 } | null {
  const vPos = commandToManipulatorV(throttleCommand, isEmergencyBrake);
  const basePos = evalQuadUV(slotQuad, 0.50, vPos);
  const tiltZ = (0.445 - vPos) * 0.055;
  const topPos: Vec3 = {
    x: basePos.x,
    y: basePos.y + MANIPULATOR_HANDLE_HEIGHT_M,
    z: basePos.z + tiltZ,
  };

  // Hitbox généreuse couvrant le dessus et la face avant de la poignée sculptée
  const hw = 0.064;
  const hd = 0.038;
  const hh = 0.044;
  const topQuad: Cab3dQuad = {
    p0: { x: topPos.x - hw, y: topPos.y + hh, z: topPos.z + hd },
    p1: { x: topPos.x + hw, y: topPos.y + hh, z: topPos.z + hd },
    p2: { x: topPos.x + hw, y: topPos.y + hh, z: topPos.z - hd },
    p3: { x: topPos.x - hw, y: topPos.y + hh, z: topPos.z - hd },
  };
  const frontQuad: Cab3dQuad = {
    p0: { x: topPos.x - hw, y: topPos.y + hh, z: topPos.z - hd },
    p1: { x: topPos.x + hw, y: topPos.y + hh, z: topPos.z - hd },
    p2: { x: topPos.x + hw, y: basePos.y - 0.005, z: basePos.z - hd },
    p3: { x: topPos.x - hw, y: basePos.y - 0.005, z: basePos.z - hd },
  };
  const sideLQuad: Cab3dQuad = {
    p0: { x: topPos.x - hw, y: topPos.y + hh, z: topPos.z + hd },
    p1: { x: topPos.x - hw, y: topPos.y + hh, z: topPos.z - hd },
    p2: { x: topPos.x - hw, y: basePos.y - 0.005, z: basePos.z - hd },
    p3: { x: topPos.x - hw, y: basePos.y - 0.005, z: basePos.z + hd },
  };
  const sideRQuad: Cab3dQuad = {
    p0: { x: topPos.x + hw, y: topPos.y + hh, z: topPos.z - hd },
    p1: { x: topPos.x + hw, y: topPos.y + hh, z: topPos.z + hd },
    p2: { x: topPos.x + hw, y: basePos.y - 0.005, z: basePos.z + hd },
    p3: { x: topPos.x + hw, y: basePos.y - 0.005, z: basePos.z - hd },
  };

  let best: { t: number; v: number; worldPoint: Vec3 } | null = null;
  for (const q of [topQuad, frontQuad, sideLQuad, sideRQuad]) {
    const h = rayIntersectQuad(ray, q);
    if (h && (!best || h.t < best.t)) {
      best = { t: h.t, v: vPos, worldPoint: h.worldPoint };
    }
  }
  return best;
}

/**
 * Lance un rayon 3D depuis le pixel écran (sx, sy) à travers la caméra cabine
 * et retourne la commande 3D la plus proche touchée (ou null si pare-brise vide).
 * Teste aussi directement la poignée 3D surélevée du manipulateur de traction.
 */
export function raycastCabControls(
  sx: number,
  sy: number,
  cam: Cab3dCameraState,
  isT14Line = false,
  manipState?: { throttleCommand: number; isEmergencyBrake: boolean }
): Cab3dHitResult | null {
  const ray = castCabRay(sx, sy, cam);
  const geom = getCab3dGeometry();
  let best: Cab3dHitResult | null = null;

  // Priorité naturelle : poignée 3D surélevée du manipulateur (plus proche des yeux)
  const handleHit = hitTestManipulatorHandle(
    ray,
    geom.manipulatorSlotQuad,
    manipState?.throttleCommand ?? 0,
    manipState?.isEmergencyBrake ?? false
  );
  if (handleHit) {
    best = {
      controlId: 'MANIPULATOR',
      t: handleHit.t,
      u: 0.5,
      v: handleHit.v,
      worldPoint: handleHit.worldPoint,
    };
  }

  for (const ctrl of geom.controls) {
    if (ctrl.t14Only && !isT14Line) continue;
    const n = ctrl.normal;
    const h = ctrl.heightM;
    const topQuad: Cab3dQuad = {
      p0: { x: ctrl.quad.p0.x + n.x * h, y: ctrl.quad.p0.y + n.y * h, z: ctrl.quad.p0.z + n.z * h },
      p1: { x: ctrl.quad.p1.x + n.x * h, y: ctrl.quad.p1.y + n.y * h, z: ctrl.quad.p1.z + n.z * h },
      p2: { x: ctrl.quad.p2.x + n.x * h, y: ctrl.quad.p2.y + n.y * h, z: ctrl.quad.p2.z + n.z * h },
      p3: { x: ctrl.quad.p3.x + n.x * h, y: ctrl.quad.p3.y + n.y * h, z: ctrl.quad.p3.z + n.z * h },
    };
    const hit = rayIntersectQuad(ray, topQuad) ?? rayIntersectQuad(ray, ctrl.quad);
    if (!hit) continue;
    if (!best || hit.t < best.t) {
      best = {
        controlId: ctrl.id,
        t: hit.t,
        u: hit.u,
        v: hit.v,
        worldPoint: hit.worldPoint,
      };
    }
  }
  return best;
}

/**
 * Calcule la coordonnée v ∈ [0..1] sur la glissière du manipulateur pour un pixel écran.
 * Supporte `planeHeightOffset` afin d'ancrer le glisser directement sur le plan de la poignée.
 */
export function raycastManipulatorRawV(
  sx: number,
  sy: number,
  cam: Cab3dCameraState,
  planeHeightOffset = 0
): number | null {
  const ray = castCabRay(sx, sy, cam);
  const geom = getCab3dGeometry();
  const baseQ = geom.manipulatorSlotQuad;
  const q: Cab3dQuad =
    planeHeightOffset > 0
      ? {
          p0: { x: baseQ.p0.x, y: baseQ.p0.y + planeHeightOffset, z: baseQ.p0.z },
          p1: { x: baseQ.p1.x, y: baseQ.p1.y + planeHeightOffset, z: baseQ.p1.z },
          p2: { x: baseQ.p2.x, y: baseQ.p2.y + planeHeightOffset, z: baseQ.p2.z },
          p3: { x: baseQ.p3.x, y: baseQ.p3.y + planeHeightOffset, z: baseQ.p3.z },
        }
      : baseQ;
  const hit = rayIntersectQuadPlaneUV(ray, q);
  if (!hit) return null;
  return hit.v;
}

/**
 * Calcule la commande de traction/freinage pendant un glisser 3D du levier
 * en projetant le rayon écran sur le plan incliné de la glissière du manipulateur.
 */
export function raycastManipulatorDrag(
  sx: number,
  sy: number,
  cam: Cab3dCameraState,
  grabOffsetV = 0,
  planeHeightOffset = 0
): { command: number; zone: 'TRACTION' | 'NEUTRE' | 'FREIN' | 'URGENCE'; triggerEmergency: boolean; rawV: number } | null {
  const rawV = raycastManipulatorRawV(sx, sy, cam, planeHeightOffset);
  if (rawV === null) return null;
  const effectiveV = rawV + grabOffsetV;
  const res = manipulatorVToCommand(effectiveV);
  return { ...res, rawV };
}
