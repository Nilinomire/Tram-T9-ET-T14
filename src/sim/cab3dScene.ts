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
  t14Only?: boolean;
}

export interface Cab3dHitResult {
  controlId: Cab3dControlId;
  t: number;
  u: number;
  v: number;
  worldPoint: Vec3;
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

  // Aile latérale droite inclinée (boutons physiques 3D)
  rightWingTop: Cab3dQuad;
  rightWingInnerSide: Cab3dQuad;
  rightWingFront: Cab3dQuad;
  rightWingOuterSide: Cab3dQuad;

  // Espace jambes ouvert & grille plancher
  footwellBackWall: Cab3dQuad;
  footwellLeftWall: Cab3dQuad;
  footwellRightWall: Cab3dQuad;
  footwellGrille: Cab3dQuad;

  // Moniteur quai 3D suspendu au montant A droit
  mirrorHousingFront: Cab3dQuad;
  mirrorHousingBack: Cab3dQuad;
  mirrorScreenQuad: Cab3dQuad;
  mirrorBracket: Cab3dQuad;

  // Commandes interactives raycastables
  controls: Cab3dControlSpec[];
}

let cachedGeometry: Cab3dGeometry | null = null;

/**
 * Construit le modèle 3D complet du poste de conduite Alstom Citadis 405 (T9 / T14).
 * Coordonnées calibrées pour FOV 70° (1262×658, focal ≈ 901 px, horizon 0.44*H) :
 * les deux montants A, le moniteur quai, les 3 écrans, les 3 rotatifs gauches,
 * le manipulateur en T et toute l'aile droite restent entièrement visibles au centre.
 */
export function getCab3dGeometry(): Cab3dGeometry {
  if (cachedGeometry) return cachedGeometry;

  // === 1. MONTANTS A 3D & VISIÈRE PAVILLON ===
  const leftPillarInner: Cab3dQuad = {
    p0: { x: -0.69, y: 0.56, z: 1.22 },
    p1: { x: -0.58, y: 0.56, z: 1.25 },
    p2: { x: -0.77, y: -0.38, z: 1.24 },
    p3: { x: -0.90, y: -0.38, z: 1.19 },
  };
  const leftPillarDepth: Cab3dQuad = {
    p0: { x: -0.58, y: 0.56, z: 1.25 },
    p1: { x: -0.56, y: 0.56, z: 1.33 },
    p2: { x: -0.75, y: -0.38, z: 1.32 },
    p3: { x: -0.77, y: -0.38, z: 1.24 },
  };
  const rightPillarInner: Cab3dQuad = {
    p0: { x: 0.58, y: 0.56, z: 1.25 },
    p1: { x: 0.69, y: 0.56, z: 1.22 },
    p2: { x: 0.90, y: -0.38, z: 1.19 },
    p3: { x: 0.77, y: -0.38, z: 1.24 },
  };
  const rightPillarDepth: Cab3dQuad = {
    p0: { x: 0.56, y: 0.56, z: 1.33 },
    p1: { x: 0.58, y: 0.56, z: 1.25 },
    p2: { x: 0.77, y: -0.38, z: 1.24 },
    p3: { x: 0.75, y: -0.38, z: 1.32 },
  };
  const roofVisorQuad: Cab3dQuad = {
    p0: { x: -1.45, y: 0.74, z: 0.86 },
    p1: { x: 1.45, y: 0.74, z: 0.86 },
    p2: { x: 1.32, y: 0.425, z: 1.22 },
    p3: { x: -1.32, y: 0.425, z: 1.22 },
  };

  // === 2. CONSOLE LATÉRALE GAUCHE (Accoudoir 3D + Manipulateur + Rotatifs) ===
  // Bord arrière strictement SOUS la face des écrans (y=-0.286 vs -0.282) => zéro masquage !
  // x=-0.71 à z=1.075 reste entièrement dans le champ visible à FOV 70°.
  const leftArmrestTop: Cab3dQuad = {
    p0: { x: -0.68, y: -0.286, z: 1.075 },
    p1: { x: -0.17, y: -0.288, z: 1.075 },
    p2: { x: -0.15, y: -0.344, z: 0.875 },
    p3: { x: -0.57, y: -0.338, z: 0.88 },
  };
  const leftArmrestInnerSide: Cab3dQuad = {
    p0: { x: -0.17, y: -0.288, z: 1.075 },
    p1: { x: -0.15, y: -0.344, z: 0.875 },
    p2: { x: -0.15, y: -0.72, z: 0.875 },
    p3: { x: -0.17, y: -0.72, z: 1.075 },
  };
  const leftArmrestFront: Cab3dQuad = {
    p0: { x: -0.68, y: -0.286, z: 1.075 },
    p1: { x: -0.17, y: -0.288, z: 1.075 },
    p2: { x: -0.17, y: -0.72, z: 1.075 },
    p3: { x: -0.68, y: -0.72, z: 1.075 },
  };
  // Panneau incliné gauche accueillant les 3 boutons rotatifs + leurs étiquettes à droite
  const leftArmrestRotaryPanel = makeSubQuad(leftArmrestTop, 0.05, 0.05, 0.44, 0.94, 0.005).quad;
  // Repose-poignet devant la glissière du manipulateur
  const leftCushion = makeSubQuad(leftArmrestTop, 0.50, 0.77, 0.95, 0.96, 0.014).quad;
  // Glissière 3D du manipulateur de traction / freinage
  const manipulatorSlotQuad = makeSubQuad(leftArmrestTop, 0.51, 0.08, 0.92, 0.74, 0.006).quad;

  // === 3. ARCHE FRONTALE GRIS-BLEU MAT (Sous le pare-brise) ===
  const binnacleTopCowl: Cab3dQuad = {
    p0: { x: -0.82, y: -0.092, z: 1.42 },
    p1: { x: 0.82, y: -0.092, z: 1.42 },
    p2: { x: 0.72, y: -0.106, z: 1.13 },
    p3: { x: -0.72, y: -0.106, z: 1.13 },
  };
  const binnacleFrontFace: Cab3dQuad = {
    p0: { x: -0.72, y: -0.106, z: 1.13 },
    p1: { x: 0.72, y: -0.106, z: 1.13 },
    p2: { x: 0.69, y: -0.282, z: 1.08 },
    p3: { x: -0.69, y: -0.282, z: 1.08 },
  };
  const binnacleLeftCheek: Cab3dQuad = {
    p0: { x: -0.82, y: -0.092, z: 1.42 },
    p1: { x: -0.72, y: -0.106, z: 1.13 },
    p2: { x: -0.69, y: -0.282, z: 1.08 },
    p3: { x: -0.82, y: -0.32, z: 1.38 },
  };
  const binnacleRightCheek: Cab3dQuad = {
    p0: { x: 0.72, y: -0.106, z: 1.13 },
    p1: { x: 0.82, y: -0.092, z: 1.42 },
    p2: { x: 0.82, y: -0.32, z: 1.38 },
    p3: { x: 0.69, y: -0.282, z: 1.08 },
  };
  const binnacleUnderLip: Cab3dQuad = {
    p0: { x: -0.69, y: -0.282, z: 1.08 },
    p1: { x: 0.69, y: -0.282, z: 1.08 },
    p2: { x: 0.69, y: -0.32, z: 1.18 },
    p3: { x: -0.69, y: -0.32, z: 1.18 },
  };

  // Sous-zones d'écrans 100 % dégagées (aucune jauge d'effort traction/freinage !)
  const leftDiagPanelQuad = makeSubQuad(binnacleFrontFace, 0.035, 0.07, 0.225, 0.93, 0.005).quad;
  const centerScreenQuad = makeSubQuad(binnacleFrontFace, 0.25, 0.06, 0.665, 0.94, 0.006).quad;
  const saeivScreenQuad = makeSubQuad(binnacleFrontFace, 0.69, 0.07, 0.965, 0.93, 0.006).quad;

  // === 4. AILE LATÉRALE DROITE INCLINÉE (Boutons physiques 3D) ===
  const rightWingTop: Cab3dQuad = {
    p0: { x: 0.14, y: -0.288, z: 1.075 },
    p1: { x: 0.68, y: -0.286, z: 1.075 },
    p2: { x: 0.57, y: -0.338, z: 0.88 },
    p3: { x: 0.15, y: -0.344, z: 0.875 },
  };
  const rightWingInnerSide: Cab3dQuad = {
    p0: { x: 0.14, y: -0.288, z: 1.075 },
    p1: { x: 0.15, y: -0.344, z: 0.875 },
    p2: { x: 0.15, y: -0.72, z: 0.875 },
    p3: { x: 0.14, y: -0.72, z: 1.075 },
  };
  const rightWingFront: Cab3dQuad = {
    p0: { x: 0.14, y: -0.288, z: 1.075 },
    p1: { x: 0.68, y: -0.286, z: 1.075 },
    p2: { x: 0.68, y: -0.72, z: 1.075 },
    p3: { x: 0.14, y: -0.72, z: 1.075 },
  };
  const rightWingOuterSide: Cab3dQuad = {
    p0: { x: 0.68, y: -0.286, z: 1.075 },
    p1: { x: 0.57, y: -0.338, z: 0.88 },
    p2: { x: 0.57, y: -0.72, z: 0.88 },
    p3: { x: 0.68, y: -0.72, z: 1.075 },
  };

  // === 5. ESPACE JAMBES OUVERT & GRILLE MÉTALLIQUE ===
  const footwellBackWall: Cab3dQuad = {
    p0: { x: -0.19, y: -0.285, z: 1.18 },
    p1: { x: 0.16, y: -0.285, z: 1.18 },
    p2: { x: 0.16, y: -0.68, z: 1.18 },
    p3: { x: -0.19, y: -0.68, z: 1.18 },
  };
  const footwellLeftWall: Cab3dQuad = {
    p0: { x: -0.19, y: -0.285, z: 1.18 },
    p1: { x: -0.15, y: -0.344, z: 0.875 },
    p2: { x: -0.15, y: -0.68, z: 0.875 },
    p3: { x: -0.19, y: -0.68, z: 1.18 },
  };
  const footwellRightWall: Cab3dQuad = {
    p0: { x: 0.15, y: -0.344, z: 0.875 },
    p1: { x: 0.16, y: -0.285, z: 1.18 },
    p2: { x: 0.16, y: -0.68, z: 1.18 },
    p3: { x: 0.15, y: -0.68, z: 0.875 },
  };
  const footwellGrille: Cab3dQuad = {
    p0: { x: -0.15, y: -0.335, z: 1.14 },
    p1: { x: 0.13, y: -0.335, z: 1.14 },
    p2: { x: 0.13, y: -0.46, z: 0.90 },
    p3: { x: -0.16, y: -0.46, z: 0.90 },
  };

  // === 6. MONITEUR QUAI 3D SUSPENDU AU MONTANT A DROIT ===
  const mirrorHousingFront: Cab3dQuad = {
    p0: { x: 0.39, y: 0.34, z: 1.16 },
    p1: { x: 0.72, y: 0.33, z: 1.23 },
    p2: { x: 0.72, y: 0.088, z: 1.23 },
    p3: { x: 0.39, y: 0.092, z: 1.16 },
  };
  const mirrorHousingBack: Cab3dQuad = {
    p0: { x: 0.39, y: 0.34, z: 1.20 },
    p1: { x: 0.72, y: 0.33, z: 1.27 },
    p2: { x: 0.72, y: 0.088, z: 1.27 },
    p3: { x: 0.39, y: 0.092, z: 1.20 },
  };
  const mirrorScreenQuad = makeSubQuad(mirrorHousingFront, 0.045, 0.16, 0.955, 0.92, 0.005).quad;
  const mirrorBracket: Cab3dQuad = {
    p0: { x: 0.71, y: 0.24, z: 1.22 },
    p1: { x: 0.84, y: 0.24, z: 1.24 },
    p2: { x: 0.84, y: 0.185, z: 1.24 },
    p3: { x: 0.71, y: 0.185, z: 1.22 },
  };

  // === 7. TOUTES LES COMMANDES 3D INTERACTIVES (RAYCASTABLES) ===
  const controls: Cab3dControlSpec[] = [];

  const pushBtn = (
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

  // Manipulateur 3D (glissière interactive) + touche Neutre 0
  pushBtn(leftArmrestTop, 'MANIPULATOR', 'TRACTION', 0.50, 0.08, 0.92, 0.74, {
    kind: 'slot',
    heightM: 0.002,
    lift: 0.006,
    baseColor: '#0A0D12',
  });
  pushBtn(leftArmrestTop, 'MANIP_NEUTRAL', '0', 0.43, 0.36, 0.485, 0.48, {
    kind: 'button',
    heightM: 0.006,
    baseColor: '#334155',
    activeColor: '#94A3B8',
  });

  // Rotatifs gauche (Cabine, Salle, Clim) : disques à gauche, libellés dégagés à droite !
  pushBtn(leftArmrestRotaryPanel, 'CAB_LIGHT', 'CAB', 0.06, 0.05, 0.36, 0.30, {
    kind: 'rotary',
    heightM: 0.014,
    baseColor: '#1E293B',
    activeColor: '#FDE047',
  });
  pushBtn(leftArmrestRotaryPanel, 'SALOON_LIGHT', 'SALLE', 0.06, 0.36, 0.36, 0.62, {
    kind: 'rotary',
    heightM: 0.014,
    baseColor: '#1E293B',
    activeColor: '#38BDF8',
  });
  pushBtn(leftArmrestRotaryPanel, 'HVAC', 'CLIM', 0.06, 0.68, 0.36, 0.94, {
    kind: 'rotary',
    heightM: 0.014,
    baseColor: '#1E293B',
    activeColor: '#2DD4BF',
  });

  // Inverseur (panneau gauche de l'arche frontale)
  pushBtn(leftDiagPanelQuad, 'REVERSER', 'INV', 0.22, 0.14, 0.78, 0.48, {
    kind: 'rotary',
    heightM: 0.013,
    baseColor: '#1E293B',
    activeColor: '#38BDF8',
    lift: 0.007,
  });

  // Écrans interactifs
  pushBtn(binnacleFrontFace, 'CENTER_SCREEN', 'ÉCRAN', 0.25, 0.06, 0.665, 0.94, {
    kind: 'screen',
    heightM: 0.002,
    lift: 0.006,
  });
  pushBtn(binnacleFrontFace, 'SAEIV_SCREEN', 'SAEIV', 0.69, 0.07, 0.965, 0.93, {
    kind: 'screen',
    heightM: 0.002,
    lift: 0.006,
  });

  // Bouton de bascule caméra quai sur le cadre supérieur droit du moniteur 3D
  pushBtn(mirrorHousingFront, 'MIRROR_MODE', 'AUTO', 0.72, 0.03, 0.96, 0.14, {
    kind: 'button',
    heightM: 0.005,
    lift: 0.006,
    baseColor: '#1E293B',
    activeColor: '#38BDF8',
  });

  // === AILE DROITE : 4 rangées de touches physiques 3D ===
  // Rangée 0 (haut) : Portes G, Forçage Fermeture, Portes D, Mode OUV, Ferm. Auto, Ouv. Forcée
  pushBtn(rightWingTop, 'DOOR_LEFT', 'PT G', 0.03, 0.05, 0.17, 0.22, {
    activeColor: '#22C55E',
    baseColor: '#1E3A2F',
  });
  pushBtn(rightWingTop, 'DOOR_FORCE_CLOSE', 'FORC.', 0.185, 0.05, 0.34, 0.22, {
    activeColor: '#F59E0B',
    baseColor: '#3A2E1A',
  });
  pushBtn(rightWingTop, 'DOOR_RIGHT', 'PT D', 0.355, 0.05, 0.495, 0.22, {
    activeColor: '#22C55E',
    baseColor: '#1E3A2F',
  });
  pushBtn(rightWingTop, 'DOOR_OPEN_MODE', 'OUV.', 0.515, 0.05, 0.655, 0.22, {
    activeColor: '#38BDF8',
  });
  pushBtn(rightWingTop, 'DOOR_AUTO_CLOSE', 'AUTO', 0.67, 0.05, 0.81, 0.22, {
    activeColor: '#38BDF8',
  });
  pushBtn(rightWingTop, 'DOOR_FORCE_OPEN', 'INV.', 0.825, 0.05, 0.965, 0.22, {
    activeColor: '#FB923C',
  });

  // Rangée 1 : Sablage, Essuie-glace, Lave-glace, Dégivrage, Feux croisement, Feux route
  pushBtn(rightWingTop, 'SANDING', 'SABL', 0.03, 0.26, 0.17, 0.43, {
    activeColor: '#FBBF24',
  });
  pushBtn(rightWingTop, 'WIPER', 'ESS.', 0.185, 0.26, 0.34, 0.43, {
    activeColor: '#38BDF8',
  });
  pushBtn(rightWingTop, 'WASHER', 'LAVE', 0.355, 0.26, 0.495, 0.43, {
    activeColor: '#60A5FA',
  });
  pushBtn(rightWingTop, 'DEFOGGER', 'DÉG.', 0.515, 0.26, 0.655, 0.43, {
    activeColor: '#F97316',
  });
  pushBtn(rightWingTop, 'HEADLIGHTS', 'FEUX', 0.67, 0.26, 0.81, 0.43, {
    activeColor: '#4ADE80',
  });
  pushBtn(rightWingTop, 'HIGH_BEAMS', 'ROUTE', 0.825, 0.26, 0.965, 0.43, {
    activeColor: '#38BDF8',
  });

  // Rangée 2 : VACMA, Radio PCC, Vitesse Imposée 15 / 20 / 40 / OFF
  pushBtn(rightWingTop, 'VACMA', 'VACMA', 0.03, 0.47, 0.21, 0.65, {
    activeColor: '#34D399',
  });
  pushBtn(rightWingTop, 'RADIO', 'RADIO', 0.225, 0.47, 0.39, 0.65, {
    activeColor: '#F59E0B',
  });
  pushBtn(rightWingTop, 'VI_15', '15', 0.42, 0.47, 0.545, 0.65, {
    baseColor: '#CBD5E1',
    activeColor: '#34D399',
  });
  pushBtn(rightWingTop, 'VI_20', '20', 0.56, 0.47, 0.685, 0.65, {
    baseColor: '#CBD5E1',
    activeColor: '#34D399',
  });
  pushBtn(rightWingTop, 'VI_40', '40', 0.70, 0.47, 0.825, 0.65, {
    baseColor: '#CBD5E1',
    activeColor: '#34D399',
  });
  pushBtn(rightWingTop, 'VI_OFF', 'OFF', 0.84, 0.47, 0.965, 0.65, {
    baseColor: '#94A3B8',
    activeColor: '#E2E8F0',
  });

  // Rangée 3 (bas) : T14 (25kV / DJ / PMR) ou espace + Klaxon rouge + Gong jaune + Champignon FU rouge/jaune
  pushBtn(rightWingTop, 'T14_VOLTAGE', '25kV', 0.03, 0.71, 0.175, 0.90, {
    t14Only: true,
    activeColor: '#2DD4BF',
  });
  pushBtn(rightWingTop, 'T14_DJ', 'DJ', 0.19, 0.71, 0.315, 0.90, {
    t14Only: true,
    activeColor: '#38BDF8',
  });
  pushBtn(rightWingTop, 'T14_PMR', 'PMR', 0.33, 0.71, 0.46, 0.90, {
    t14Only: true,
    activeColor: '#A78BFA',
  });
  pushBtn(rightWingTop, 'HORN', 'KLX', 0.49, 0.72, 0.62, 0.91, {
    kind: 'round',
    heightM: 0.013,
    baseColor: '#DC2626',
    activeColor: '#EF4444',
  });
  pushBtn(rightWingTop, 'GONG', 'GNG', 0.64, 0.72, 0.77, 0.91, {
    kind: 'round',
    heightM: 0.013,
    baseColor: '#EAB308',
    activeColor: '#FDE047',
  });
  pushBtn(rightWingTop, 'FU', 'FU', 0.795, 0.69, 0.965, 0.94, {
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
    footwellBackWall,
    footwellLeftWall,
    footwellRightWall,
    footwellGrille,
    mirrorHousingFront,
    mirrorHousingBack,
    mirrorScreenQuad,
    mirrorBracket,
    controls,
  };
  return cachedGeometry;
}

/**
 * Lance un rayon 3D depuis le pixel écran (sx, sy) à travers la caméra cabine
 * et retourne la commande 3D la plus proche touchée (ou null si pare-brise vide).
 */
export function raycastCabControls(
  sx: number,
  sy: number,
  cam: Cab3dCameraState,
  isT14Line = false
): Cab3dHitResult | null {
  const ray = castCabRay(sx, sy, cam);
  const geom = getCab3dGeometry();
  let best: Cab3dHitResult | null = null;

  for (const ctrl of geom.controls) {
    if (ctrl.t14Only && !isT14Line) continue;
    // Teste la face supérieure extrudée (plus fidèle visuellement aux touches en relief)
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
 * Calcule la commande de traction/freinage pendant un glisser 3D du levier
 * en projetant le rayon écran sur le plan incliné de la glissière du manipulateur.
 */
export function raycastManipulatorDrag(
  sx: number,
  sy: number,
  cam: Cab3dCameraState
): { command: number; zone: 'TRACTION' | 'NEUTRE' | 'FREIN' | 'URGENCE'; triggerEmergency: boolean } | null {
  const ray = castCabRay(sx, sy, cam);
  const geom = getCab3dGeometry();
  const hit = rayIntersectQuadPlaneUV(ray, geom.manipulatorSlotQuad);
  if (!hit) return null;
  return manipulatorVToCommand(hit.v);
}
