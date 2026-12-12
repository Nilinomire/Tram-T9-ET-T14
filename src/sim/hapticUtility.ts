export const HAPTIC_STORAGE_KEY = 't9_haptic_enabled';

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
        // Micro-impulsion minimale de 5 ms, délai min 120 ms entre deux vibrations
        if (now - lastHapticTimestamp < 120) return;
        lastHapticTimestamp = now;
        nav.vibrate(5);
        break;
      case 'NEUTRAL':
        // Impulsion un peu plus marquée de 12 ms au passage par le point 0 (neutre)
        if (now - lastHapticTimestamp < 120) return;
        lastHapticTimestamp = now;
        nav.vibrate(12);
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
