export const HAPTIC_STORAGE_KEY = 't9_haptic_enabled';
export const HAPTIC_EVENT_NAME = 't9_haptic_changed';

export function isHapticEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(HAPTIC_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setHapticEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HAPTIC_STORAGE_KEY, String(enabled));
    window.dispatchEvent(new CustomEvent(HAPTIC_EVENT_NAME));
  } catch {
    // Ignore storage restrictions
  }
}

let lastHapticTimestamp = 0;

export type HapticPatternType =
  | 'NOTCH'
  | 'NEUTRAL'
  | 'INTERFACE'
  | 'CONTROL'
  | 'VALIDATION'
  | 'HORN'
  | 'EMERGENCY';

export function triggerHaptic(pattern: HapticPatternType): void {
  if (typeof window === 'undefined') return;
  if (!isHapticEnabled()) return;
  const nav = window.navigator as Navigator & { vibrate?: (pattern: number | number[]) => boolean };
  if (!nav || typeof nav.vibrate !== 'function') return;

  const now = performance.now();

  try {
    switch (pattern) {
      case 'NOTCH':
        // Micro-impulsion très douce de 2 ms, délai min 150 ms entre deux vibrations
        if (now - lastHapticTimestamp < 150) return;
        lastHapticTimestamp = now;
        nav.vibrate(2);
        break;
      case 'NEUTRAL':
        // Impulsion douce de 6 ms au passage par le point 0 (neutre)
        if (now - lastHapticTimestamp < 130) return;
        lastHapticTimestamp = now;
        nav.vibrate(6);
        break;
      case 'INTERFACE':
        // Vibration sèche de 10 ms (menus, caméras)
        if (now - lastHapticTimestamp < 40) return;
        lastHapticTimestamp = now;
        nav.vibrate(10);
        break;
      case 'CONTROL':
        // Vibration douce de 12 ms (portes, phares, annonces, essuie-glaces, commandes)
        if (now - lastHapticTimestamp < 60) return;
        lastHapticTimestamp = now;
        nav.vibrate(12);
        break;
      case 'VALIDATION':
        // Double impulsion douce [15, 30, 15]
        if (now - lastHapticTimestamp < 80) return;
        lastHapticTimestamp = now;
        nav.vibrate([15, 30, 15]);
        break;
      case 'HORN':
        // Vibration douce de 40 ms (klaxon, gong, sablière)
        if (now - lastHapticTimestamp < 80) return;
        lastHapticTimestamp = now;
        nav.vibrate(40);
        break;
      case 'EMERGENCY':
        // Vibration forte d'urgence [120, 50, 180] avec anti-rebond de 500 ms
        if (now - lastHapticTimestamp < 500) return;
        lastHapticTimestamp = now;
        nav.vibrate([120, 50, 180]);
        break;
    }
  } catch {
    // Ignore vibration failure on restricted browsers/devices
  }
}
