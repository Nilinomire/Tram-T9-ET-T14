export type TargetFpsOption = 30 | 45 | 60 | 90 | 120;

export const FPS_OPTIONS: readonly TargetFpsOption[] = [30, 45, 60, 90, 120];
export const FPS_STORAGE_KEY = 't9_target_fps';
export const FPS_EVENT_NAME = 't9-fps-changed';

export const DEFAULT_FOV_DEG = 70;
export const MIN_FOV_DEG = 50;
export const MAX_FOV_DEG = 95;
export const FOV_STORAGE_KEY = 't9_camera_fov_deg';
export const FOV_EVENT_NAME = 't9-fov-changed';

export function isTargetFpsOption(val: number): val is TargetFpsOption {
  return val === 30 || val === 45 || val === 60 || val === 90 || val === 120;
}

export function getSavedTargetFps(): TargetFpsOption {
  if (typeof window === 'undefined') return 60;
  try {
    const raw = window.localStorage.getItem(FPS_STORAGE_KEY);
    if (!raw) return 60;
    const parsed = Number(raw);
    return isTargetFpsOption(parsed) ? parsed : 60;
  } catch {
    return 60;
  }
}

export function saveTargetFps(fps: TargetFpsOption): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FPS_STORAGE_KEY, String(fps));
    window.dispatchEvent(new CustomEvent<TargetFpsOption>(FPS_EVENT_NAME, { detail: fps }));
  } catch {
    // Ignore storage restriction
  }
}

export function clampFovDeg(fov: number): number {
  if (!Number.isFinite(fov)) return DEFAULT_FOV_DEG;
  return Math.max(MIN_FOV_DEG, Math.min(MAX_FOV_DEG, Math.round(fov)));
}

export function getSavedFovDeg(): number {
  if (typeof window === 'undefined') return DEFAULT_FOV_DEG;
  try {
    const raw = window.localStorage.getItem(FOV_STORAGE_KEY);
    if (!raw) return DEFAULT_FOV_DEG;
    return clampFovDeg(Number(raw));
  } catch {
    return DEFAULT_FOV_DEG;
  }
}

export function saveFovDeg(fovDeg: number): void {
  const clamped = clampFovDeg(fovDeg);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FOV_STORAGE_KEY, String(clamped));
    window.dispatchEvent(new CustomEvent<number>(FOV_EVENT_NAME, { detail: clamped }));
  } catch {
    // Ignore storage restriction
  }
}

export function computeFocalPxFromFov(width: number, fovDeg: number): number {
  const clamped = clampFovDeg(fovDeg);
  const halfRad = (clamped * Math.PI) / 360;
  return (width * 0.5) / Math.max(0.25, Math.tan(halfRad));
}
