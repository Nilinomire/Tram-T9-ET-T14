/**
 * Rôle : Gère les profils physiques météo (adhérence μ, visibilité, pluie, brouillard, gel), le cycle dynamique et la temporisation des éclairs/tonnerres.
 * Lit : ActiveWeather, WeatherMode, WeatherState (types.ts).
 * Modifie : L'objet WeatherState transmis ainsi que ses propres compteurs internes (dynamicIdx, stormThunderTimer, targetWeather).
 * Ne doit pas : Importer TramSimulationEngine, dessiner, jouer directement des sons (l'appelant joue le tonnerre) ou accéder à React/DOM.
 */
import { ActiveWeather, WeatherMode, WeatherState } from '../types';

export interface WeatherProfile {
  mu: number;
  vis: number;
  rain: number;
  fog: number;
  frost: number;
}

export const WEATHER_PROFILES: Record<ActiveWeather, WeatherProfile> = {
  DRY: { mu: 0.25, vis: 950, rain: 0, fog: 0, frost: 0 },
  LIGHT_RAIN: { mu: 0.14, vis: 520, rain: 0.45, fog: 0.15, frost: 0 },
  STORM: { mu: 0.095, vis: 260, rain: 1.0, fog: 0.32, frost: 0 },
  FOG: { mu: 0.16, vis: 130, rain: 0.05, fog: 0.88, frost: 0.1 },
  ICE: { mu: 0.06, vis: 440, rain: 0.12, fog: 0.25, frost: 0.9 },
};

export const WEATHER_CYCLE_SEQUENCE: ActiveWeather[] = [
  'DRY',
  'LIGHT_RAIN',
  'STORM',
  'FOG',
  'LIGHT_RAIN',
  'ICE',
  'DRY',
];

export const WEATHER_LABELS: Record<ActiveWeather, string> = {
  DRY: 'Éclaircie — Rails secs',
  LIGHT_RAIN: 'Averse — Adhérence réduite',
  STORM: 'Orage fort — Risque d’enrayage élevé',
  FOG: 'Brouillard dense — Visibilité réduite',
  ICE: 'Gel sur les rails — Adhérence critique',
};

export class WeatherManager {
  public weather: WeatherState;
  public targetWeather: ActiveWeather;
  public dynamicIdx = 0;
  public stormThunderTimer = 14;
  public stormFlashIntensity = 0;

  constructor(mode: WeatherMode = 'DRY') {
    const active: ActiveWeather = mode === 'DYNAMIC' ? 'DRY' : mode;
    const prof = WEATHER_PROFILES[active];
    this.weather = {
      mode,
      active,
      adhesionMu: prof.mu,
      effectiveMu: prof.mu,
      visibilityM: prof.vis,
      rainIntensity: prof.rain,
      fogIntensity: prof.fog,
      frostIntensity: prof.frost,
      windStrength: active === 'STORM' ? 0.85 : active === 'LIGHT_RAIN' ? 0.35 : 0.1,
      nextChangeInSec: 260,
    };
    this.targetWeather = active;
  }

  public createWeatherState(mode: WeatherMode): WeatherState {
    const active: ActiveWeather = mode === 'DYNAMIC' ? 'DRY' : mode;
    const prof = WEATHER_PROFILES[active];
    this.targetWeather = active;
    this.dynamicIdx = 0;
    this.stormThunderTimer = 14;
    this.stormFlashIntensity = 0;
    this.weather = {
      mode,
      active,
      adhesionMu: prof.mu,
      effectiveMu: prof.mu,
      visibilityM: prof.vis,
      rainIntensity: prof.rain,
      fogIntensity: prof.fog,
      frostIntensity: prof.frost,
      windStrength: active === 'STORM' ? 0.85 : active === 'LIGHT_RAIN' ? 0.35 : 0.1,
      nextChangeInSec: 260,
    };
    return this.weather;
  }

  public applyActiveWeather(active: ActiveWeather, targetWeatherState = this.weather): void {
    const prof = WEATHER_PROFILES[active];
    this.targetWeather = active;
    targetWeatherState.active = active;
    targetWeatherState.adhesionMu = prof.mu;
    targetWeatherState.visibilityM = prof.vis;
    targetWeatherState.rainIntensity = prof.rain;
    targetWeatherState.fogIntensity = prof.fog;
    targetWeatherState.frostIntensity = prof.frost;
    targetWeatherState.windStrength =
      active === 'STORM' ? 0.85 : active === 'LIGHT_RAIN' ? 0.35 : 0.1;
  }

  public setMode(mode: WeatherMode, targetWeatherState = this.weather): void {
    const active: ActiveWeather = mode === 'DYNAMIC' ? targetWeatherState.active : mode;
    targetWeatherState.mode = mode;
    this.applyActiveWeather(active, targetWeatherState);
  }

  public update(
    dt: number,
    clockDt: number,
    isFastScale: boolean,
    targetWeatherState = this.weather,
    onWeatherChanged?: (label: string) => void
  ): { thunder: boolean; flashIntensity: number } {
    let playThunder = false;

    if (!isFastScale && targetWeatherState.mode === 'DYNAMIC') {
      targetWeatherState.nextChangeInSec -= clockDt;
      if (targetWeatherState.nextChangeInSec <= 0) {
        this.dynamicIdx = (this.dynamicIdx + 1) % WEATHER_CYCLE_SEQUENCE.length;
        const nextW = WEATHER_CYCLE_SEQUENCE[this.dynamicIdx];
        this.targetWeather = nextW;
        targetWeatherState.active = nextW;
        targetWeatherState.windStrength =
          nextW === 'STORM' ? 0.85 : nextW === 'LIGHT_RAIN' ? 0.35 : 0.1;
        targetWeatherState.nextChangeInSec = 240 + Math.random() * 150;
        if (onWeatherChanged) {
          onWeatherChanged(WEATHER_LABELS[nextW]);
        }
      }

      const targetProf = WEATHER_PROFILES[this.targetWeather];
      const blendRate = Math.min(1, clockDt * 0.08);
      targetWeatherState.adhesionMu += (targetProf.mu - targetWeatherState.adhesionMu) * blendRate;
      targetWeatherState.visibilityM += (targetProf.vis - targetWeatherState.visibilityM) * blendRate;
      targetWeatherState.rainIntensity +=
        (targetProf.rain - targetWeatherState.rainIntensity) * blendRate;
      targetWeatherState.fogIntensity +=
        (targetProf.fog - targetWeatherState.fogIntensity) * blendRate;
      targetWeatherState.frostIntensity +=
        (targetProf.frost - targetWeatherState.frostIntensity) * blendRate;
    }

    this.stormFlashIntensity = Math.max(0, this.stormFlashIntensity - dt * 2.6);
    if (!isFastScale && targetWeatherState.active === 'STORM') {
      this.stormThunderTimer -= dt;
      if (this.stormThunderTimer <= 0) {
        this.stormThunderTimer = 18 + Math.random() * 16;
        this.stormFlashIntensity = 0.9;
        playThunder = true;
      }
    }

    return { thunder: playThunder, flashIntensity: this.stormFlashIntensity };
  }
}
