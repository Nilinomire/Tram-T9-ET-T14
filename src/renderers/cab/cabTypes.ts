/**
 * Rôle : Définit les types et constantes internes partagés entre les sous-modules de rendu cabine (Camera3D, ProjectedPoint, CameraOverride, RainDrop).
 * Lit : Aucune dépendance.
 * Modifie : Aucun état (types et constantes de géométrie de rendu).
 * Ne doit pas : Importer la simulation, l'audio, React ou exécuter du dessin Canvas.
 */
export interface RainDrop {
  x: number;
  y: number;
  r: number;
  alpha: number;
  vy: number;
  streak: number;
  clearedAt: number; // timestamp when wiped away, 0 if active
  regrowDelay: number;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  scale: number;
  rx: number;
  ry: number;
  rz: number;
  wy: number;
}

export interface Camera3D {
  camS: number;
  camX: number;
  camY: number;
  yaw: number;
  cosYaw: number;
  sinYaw: number;
  cosPitch: number;
  sinPitch: number;
  focal: number;
  centerX: number;
  centerY: number;
  horizonY: number;
  curveLookup: (dz: number) => number;
  projectRaw: (worldX: number, worldY: number, worldS: number) => ProjectedPoint;
  project: (worldX: number, worldY: number, worldS: number) => ProjectedPoint | null;
}

export interface CameraOverride {
  camS: number;
  camX: number;
  camY: number;
  yaw: number;
  pitch: number;
  rollRad?: number;
  focalPx?: number;
  horizonRatio?: number;
  maxDrawDist?: number;
  isMirrorView?: boolean;
}

export const NEAR_Z = 0.38;
export const CLOUD_PUFFS: readonly [number, number, number, number][] = [
  [-0.46, 0.12, 0.44, 0.58],
  [-0.18, -0.22, 0.52, 0.78],
  [0.16, -0.18, 0.48, 0.72],
  [0.45, 0.14, 0.4, 0.54],
];
