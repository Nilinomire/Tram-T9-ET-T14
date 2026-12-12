export type TargetFpsOption = 30 | 45 | 60 | 90 | 120;

export const FPS_OPTIONS: readonly TargetFpsOption[] = [30, 45, 60, 90, 120];
export const FPS_STORAGE_KEY = 't9_target_fps';
export const FPS_EVENT_NAME = 't9-fps-changed';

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
