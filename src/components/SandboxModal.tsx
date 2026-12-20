import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Compass,
  Gauge,
  MapPin,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  TrainFront,
  User,
  Wind,
  X,
} from 'lucide-react';
import {
  FPS_EVENT_NAME,
  FPS_OPTIONS,
  getSavedTargetFps,
  saveTargetFps,
  TargetFpsOption,
} from '../sim/displaySettings';
import {
  HAPTIC_EVENT_NAME,
  isHapticEnabled,
  setHapticEnabled,
  triggerHaptic,
} from '../sim/hapticUtility';
import { formatServiceClock } from '../sim/t9LineData';
import {
  BackgroundIncidentKind,
  M7Branch,
  SandboxSettings,
  SimulationSnapshot,
  WeatherMode,
} from '../sim/types';

interface SandboxModalProps {
  snapshot: SimulationSnapshot;
  onClose: () => void;
  onSetTimeScale: (scale: 1 | 2 | 4 | 6 | 8 | 12 | 16 | 20) => void;
  onSetTimeOfDayMinute: (minute: number) => void;
  onSetWeather: (mode: WeatherMode) => void;
  onUpdateSandbox: (partial: Partial<SandboxSettings>) => void;
  onTeleportTram: (stationIdx: number) => void;
  onTeleportWalk: (stationIdx: number) => void;
  onTeleportM7BranchStation?: (branch: M7Branch, stationId: string) => void;
  onSwitchCab: (cab: 'A' | 'B') => void;
  onSpawnAiTram: (kind: 'BEHIND' | 'OPPOSITE') => void;
  onSpawnIncident: (kind: BackgroundIncidentKind) => void;
  onClearAllIncidents: () => void;
}

const TIME_PRESETS: { label: string; tag: string; minute: number }[] = [
  { label: '05:30', tag: 'Aube', minute: 330 },
  { label: '08:00', tag: 'Pointe', minute: 480 },
  { label: '12:30', tag: 'Jour', minute: 750 },
  { label: '18:30', tag: 'Soir', minute: 1110 },
  { label: '23:00', tag: 'Nuit', minute: 1380 },
];

const WEATHER_BUTTONS: { id: WeatherMode; label: string; icon: React.ReactNode }[] = [
  { id: 'DYNAMIC', label: 'Évolutive', icon: <Compass className="h-3.5 w-3.5 text-sky-400" /> },
  { id: 'DRY', label: 'Sec', icon: <Sun className="h-3.5 w-3.5 text-amber-400" /> },
  { id: 'LIGHT_RAIN', label: 'Pluie fine', icon: <CloudRain className="h-3.5 w-3.5 text-sky-300" /> },
  { id: 'STORM', label: 'Orage', icon: <CloudLightning className="h-3.5 w-3.5 text-indigo-300" /> },
  { id: 'FOG', label: 'Brouillard', icon: <Wind className="h-3.5 w-3.5 text-slate-300" /> },
  { id: 'ICE', label: 'Verglas', icon: <CloudSnow className="h-3.5 w-3.5 text-cyan-200" /> },
];

const INCIDENT_BUTTONS: { kind: BackgroundIncidentKind; label: string }[] = [
  { kind: 'COLIS_SUSPECT', label: 'Colis suspect' },
  { kind: 'MALAISE_VOYAGEUR', label: 'Malaise voyageur' },
  { kind: 'SIGNAL_DEFAILLANT', label: 'Signal R17 HS' },
  { kind: 'DEFAUT_PORTE', label: 'Défaut porte' },
  { kind: 'ENCOMBREMENT_VOIE', label: 'Encombrement voie' },
];

export const SandboxModal: React.FC<SandboxModalProps> = ({
  snapshot,
  onClose,
  onSetTimeScale,
  onSetTimeOfDayMinute,
  onSetWeather,
  onUpdateSandbox,
  onTeleportTram,
  onTeleportWalk,
  onTeleportM7BranchStation,
  onSwitchCab,
  onSpawnAiTram,
  onSpawnIncident,
  onClearAllIncidents,
}) => {
  const [selectedStationKey, setSelectedStationKey] = useState(() =>
    String(Math.max(0, Math.min(snapshot.stations.length - 1, snapshot.nextStationIndex)))
  );
  const [targetFps, setTargetFps] = useState<TargetFpsOption>(() => getSavedTargetFps());
  const [hapticEnabled, setHapticState] = useState<boolean>(() => isHapticEnabled());

  useEffect(() => {
    const syncFps = () => setTargetFps(getSavedTargetFps());
    const syncHaptic = () => setHapticState(isHapticEnabled());
    window.addEventListener(FPS_EVENT_NAME, syncFps);
    window.addEventListener(HAPTIC_EVENT_NAME, syncHaptic);
    return () => {
      window.removeEventListener(FPS_EVENT_NAME, syncFps);
      window.removeEventListener(HAPTIC_EVENT_NAME, syncHaptic);
    };
  }, []);

  const currentMinuteOfDay = Math.round(snapshot.currentHourDecimal * 60) % 1440;
  const sliderMinute = currentMinuteOfDay < 300 ? currentMinuteOfDay + 1440 : currentMinuteOfDay;
  const formattedClock = formatServiceClock(
    snapshot.startMinuteOfDay,
    snapshot.telemetry.clockTimeSec,
    false
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#0F1722] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-800 bg-[#121D2B] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0066CC]/25 text-sky-400">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Bac à Sable {snapshot.lineShortCode ?? 'T9'} · Temps illimité
              </h2>
              <p className="text-[11px] text-slate-400">
                Contrôle libre de l’heure, météo, trafic IA et position sur la ligne (rôle & fréquence dans IA Régulation)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le Bac à Sable"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="saeiv-scroll flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* 1. Horloge, Luminosité & Vitesse */}
          <section className="space-y-3 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-sky-400" />
                <span className="text-xs font-bold text-white">
                  Horloge réseau & luminosité
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono-tabular rounded-md bg-[#0066CC]/25 px-2.5 py-0.5 text-xs font-bold text-sky-200">
                  {formattedClock}
                  {snapshot.sandbox.fastClockEnabled ? ' (Horloge ×6)' : ''} · 1 tram / {snapshot.headwayMinutes} min
                </span>
                <div className="flex items-center overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
                  {([1, 2, 4, 6, 8, 12, 16, 20] as const).map((scale) => (
                    <button
                      key={scale}
                      type="button"
                      onClick={() => onSetTimeScale(scale)}
                      className={`font-mono-tabular px-2 py-1 text-[11px] font-bold transition ${
                        snapshot.sandbox.timeScale === scale
                          ? 'bg-[#0066CC] text-white'
                          : 'text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      ×{scale}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <input
              type="range"
              min={300}
              max={1470}
              step={5}
              value={Math.max(300, Math.min(1470, sliderMinute))}
              onChange={(e) => onSetTimeOfDayMinute(Number(e.target.value))}
              aria-label="Régler l'heure du réseau"
              className="h-2 w-full cursor-pointer accent-[#0066CC]"
            />

            <div className="grid grid-cols-5 gap-1.5">
              {TIME_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => onSetTimeOfDayMinute(p.minute)}
                  className="flex flex-col items-center justify-center rounded-lg border border-slate-800 bg-[#111923] px-2 py-1.5 text-center transition hover:border-sky-400/60 hover:bg-slate-800"
                >
                  <span className="font-mono-tabular text-xs font-bold text-white">{p.label}</span>
                  <span className="text-[10px] text-slate-400">{p.tag}</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5">
              <div className="flex items-center gap-2">
                <Gauge className="h-4 w-4 text-amber-400" />
                <span className="text-xs font-semibold text-slate-200">
                  Images par seconde (Batterie)
                </span>
              </div>
              <div className="flex items-center overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
                {FPS_OPTIONS.map((fps) => (
                  <button
                    key={fps}
                    type="button"
                    onClick={() => {
                      setTargetFps(fps);
                      saveTargetFps(fps);
                    }}
                    className={`font-mono-tabular px-2.5 py-1 text-[11px] font-bold transition ${
                      targetFps === fps
                        ? 'bg-[#0066CC] text-white'
                        : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {fps}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 2. Météo instantanée */}
          <section className="space-y-2.5 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">Météo & adhérence rail</span>
              <span className="font-mono-tabular text-[11px] text-sky-300">
                μ = {snapshot.weather.effectiveMu.toFixed(2)}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {WEATHER_BUTTONS.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => onSetWeather(w.id)}
                  className={`flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition ${
                    snapshot.weather.mode === w.id
                      ? 'border-sky-400 bg-sky-500/20 text-white'
                      : 'border-slate-800 bg-[#111923] text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {w.icon}
                  <span>{w.label}</span>
                </button>
              ))}
            </div>
          </section>

          {/* 3. Règles & options Bac à Sable */}
          <section className="space-y-2.5 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span>Règles & options de simulation</span>
              </div>
              <span className="text-[11px] text-slate-400">
                Rôle & fréquence : panneau IA Régulation
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#111923] px-3 py-2.5 text-xs">
                <span className="text-slate-200">Veille automatique VACMA</span>
                <input
                  type="checkbox"
                  checked={snapshot.sandbox.vacmaEnabled}
                  onChange={(e) => onUpdateSandbox({ vacmaEnabled: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-[#0066CC]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#111923] px-3 py-2.5 text-xs">
                <span className="text-slate-200">Aléas & incidents auto</span>
                <input
                  type="checkbox"
                  checked={snapshot.sandbox.autoIncidentsEnabled}
                  onChange={(e) => onUpdateSandbox({ autoIncidentsEnabled: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-[#0066CC]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#111923] px-3 py-2.5 text-xs">
                <div>
                  <div className="text-slate-200">Pilote auto ma rame à pied</div>
                  <div className="text-[10px] text-slate-400">
                    Sinon les trams font la queue
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={snapshot.sandbox.aiPlayerTramAutopilot}
                  onChange={(e) => onUpdateSandbox({ aiPlayerTramAutopilot: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-[#0066CC]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#111923] px-3 py-2.5 text-xs">
                <span className="text-slate-200">Annonces vocales quais SIEL</span>
                <input
                  type="checkbox"
                  checked={snapshot.sandbox.stationVoiceEnabled !== false}
                  onChange={(e) => onUpdateSandbox({ stationVoiceEnabled: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-[#0066CC]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#111923] px-3 py-2.5 text-xs">
                <span className="text-slate-200">Vibrations haptiques</span>
                <input
                  type="checkbox"
                  checked={hapticEnabled}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setHapticEnabled(next);
                    setHapticState(next);
                    if (next) triggerHaptic('CONTROL');
                  }}
                  className="h-4 w-4 shrink-0 accent-[#00A88F]"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 pt-1">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#111923] px-3 py-2 text-xs">
                <span className="text-slate-300">Affluence quais</span>
                <div className="flex gap-1">
                  {([0.5, 1, 1.5, 2] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onUpdateSandbox({ passengerDemandMultiplier: m })}
                      className={`font-mono-tabular rounded px-1.5 py-0.5 text-[11px] font-bold transition ${
                        (snapshot.sandbox.passengerDemandMultiplier ?? 1) === m
                          ? 'bg-[#0066CC] text-white'
                          : 'text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      ×{m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#111923] px-3 py-2 text-xs">
                <span className="text-slate-300">Fréq. incidents</span>
                <div className="flex gap-1">
                  {(
                    [
                      { id: 'OFF', label: '0' },
                      { id: 'LOW', label: 'Bas' },
                      { id: 'NORMAL', label: 'Std' },
                      { id: 'HIGH', label: 'Fort' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onUpdateSandbox({ incidentFrequency: f.id })}
                      className={`rounded px-1.5 py-0.5 text-[11px] font-bold transition ${
                        (snapshot.sandbox.incidentFrequency ?? 'NORMAL') === f.id
                          ? 'bg-[#0066CC] text-white'
                          : 'text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#111923] px-3 py-2 text-xs">
                <span className="text-slate-300">Arrêt min. quai</span>
                <div className="flex gap-1">
                  {([6, 10, 15, 22] as const).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => onUpdateSandbox({ minStationDwellSec: sec })}
                      className={`font-mono-tabular rounded px-1.5 py-0.5 text-[11px] font-bold transition ${
                        (snapshot.sandbox.minStationDwellSec ?? 10) === sec
                          ? 'bg-[#0066CC] text-white'
                          : 'text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#111923] px-3 py-2 text-xs sm:col-span-1 lg:col-span-1">
                <span className="text-slate-300">Conduite IA</span>
                <div className="flex gap-1">
                  {(
                    [
                      { id: 'ECO', label: 'Éco' },
                      { id: 'NORMAL', label: 'Normal' },
                      { id: 'SPORT', label: 'Sport' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => onUpdateSandbox({ aiDrivingStyle: st.id })}
                      className={`rounded px-1.5 py-0.5 text-[11px] font-bold transition ${
                        (snapshot.sandbox.aiDrivingStyle ?? 'NORMAL') === st.id
                          ? 'bg-[#0066CC] text-white'
                          : 'text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#111923] px-3 py-2 text-xs sm:col-span-2">
                <span className="text-slate-300">Priorité feux R17</span>
                <div className="flex gap-1">
                  {(
                    [
                      { id: 'NORMAL', label: 'Normale' },
                      { id: 'ABSOLUTE', label: 'Absolue' },
                      { id: 'DEGRADED', label: 'Dégradée' },
                    ] as const
                  ).map((pr) => (
                    <button
                      key={pr.id}
                      type="button"
                      onClick={() => onUpdateSandbox({ signalPriorityMode: pr.id })}
                      className={`rounded px-2 py-0.5 text-[11px] font-bold transition ${
                        (snapshot.sandbox.signalPriorityMode ?? 'NORMAL') === pr.id
                          ? 'bg-[#0066CC] text-white'
                          : 'text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      {pr.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 4. Téléportation & Cabine */}
          <section className="space-y-2.5 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <MapPin className="h-4 w-4 text-sky-400" />
                <span>Téléportation station & changement de cabine</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSwitchCab('A')}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                    snapshot.tram.activeCab === 'A'
                      ? 'border-sky-400 bg-[#0066CC]/30 text-white'
                      : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Cabine A
                </button>
                <button
                  type="button"
                  onClick={() => onSwitchCab('B')}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                    snapshot.tram.activeCab === 'B'
                      ? 'border-sky-400 bg-[#0066CC]/30 text-white'
                      : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Cabine B
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                value={selectedStationKey}
                onChange={(e) => setSelectedStationKey(e.target.value)}
                aria-label="Station cible pour téléportation"
                className="min-h-[40px] flex-1 rounded-lg border border-slate-700 bg-[#111923] px-3 text-xs font-medium text-white outline-none focus:border-sky-400"
              >
                {snapshot.lineId === 'M7' ? (
                  <>
                    <optgroup label="Tronc commun" className="bg-[#0B1117]">
                      {snapshot.stations
                        .map((st, idx) => ({ st, idx }))
                        .filter(({ st }) => !st.m7Branch || st.m7Branch === 'TRUNK')
                        .map(({ st, idx }) => (
                          <option key={st.id} value={String(idx)} className="bg-[#0B1117]">
                            {String(idx + 1).padStart(2, '0')} · {st.name} ({st.city})
                          </option>
                        ))}
                    </optgroup>
                    <optgroup
                      label={`Branche ${snapshot.m7Branch === 'IVRY' ? 'Ivry' : 'Villejuif'} (active)`}
                      className="bg-[#0B1117]"
                    >
                      {snapshot.stations
                        .map((st, idx) => ({ st, idx }))
                        .filter(({ st }) => st.m7Branch === 'VILLEJUIF' || st.m7Branch === 'IVRY')
                        .map(({ st, idx }) => (
                          <option key={st.id} value={String(idx)} className="bg-[#0B1117]">
                            {String(idx + 1).padStart(2, '0')} · {st.name} ({st.city})
                          </option>
                        ))}
                    </optgroup>
                    {snapshot.m7SecondaryBranchStations && snapshot.m7SecondaryBranchStations.length > 0 && (
                      <optgroup
                        label={`Branche ${snapshot.m7SecondaryBranchStations[0].branch === 'IVRY' ? 'Ivry' : 'Villejuif'}`}
                        className="bg-[#0B1117]"
                      >
                        {snapshot.m7SecondaryBranchStations.map((sec) => (
                          <option
                            key={sec.id}
                            value={`M7SEC:${sec.branch}:${sec.id}`}
                            className="bg-[#0B1117]"
                          >
                            {sec.branch === 'IVRY' ? 'IVR' : 'VJF'} · {sec.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </>
                ) : (
                  snapshot.stations.map((st, idx) => (
                    <option key={st.id} value={String(idx)} className="bg-[#0B1117]">
                      {String(idx + 1).padStart(2, '0')} · {st.name} ({st.city})
                    </option>
                  ))
                )}
              </select>

              <button
                type="button"
                disabled={selectedStationKey.startsWith('M7SEC:')}
                onClick={() => {
                  if (!selectedStationKey.startsWith('M7SEC:')) {
                    onTeleportTram(Number(selectedStationKey));
                    onClose();
                  }
                }}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#0066CC] px-3.5 text-xs font-bold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <TrainFront className="h-3.5 w-3.5" />
                <span>Téléporter ma rame ici</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (selectedStationKey.startsWith('M7SEC:')) {
                    const [, branchStr, stationId] = selectedStationKey.split(':');
                    onTeleportM7BranchStation?.(branchStr as M7Branch, stationId);
                  } else {
                    onTeleportWalk(Number(selectedStationKey));
                  }
                  onClose();
                }}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/15 px-3.5 text-xs font-bold text-sky-100 transition hover:bg-sky-500/25 whitespace-nowrap shrink-0"
              >
                <User className="h-3.5 w-3.5" />
                <span>Me téléporter à pied ici</span>
              </button>
            </div>
          </section>

          {/* 5. Trafic IA & Incidents */}
          <section className="space-y-2.5 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <span>Trafic IA & déclencheur d’incidents</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSpawnAiTram('BEHIND')}
                  className="flex items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Rame derrière (queue)</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSpawnAiTram('OPPOSITE')}
                  className="flex items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Rame en face</span>
                </button>
                <button
                  type="button"
                  onClick={onClearAllIncidents}
                  className="flex items-center gap-1 rounded-lg border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Tout dégager</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {INCIDENT_BUTTONS.map((inc) => (
                <button
                  key={inc.kind}
                  type="button"
                  onClick={() => {
                    onSpawnIncident(inc.kind);
                    onClose();
                  }}
                  className="rounded-lg border border-amber-500/40 bg-amber-950/35 px-3 py-1.5 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-900/50"
                >
                  {inc.label}
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
