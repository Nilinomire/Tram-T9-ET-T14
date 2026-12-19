import React, { useState } from 'react';
import {
  Clock,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Compass,
  Gauge,
  Megaphone,
  Moon,
  Play,
  Settings,
  Shuffle,
  Smartphone,
  Sun,
  TrainFront,
  User,
  Volume2,
  VolumeX,
  Wind,
  X,
} from 'lucide-react';
import { audioEngine } from '../sim/audioEngine';
import {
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
import {
  formatServiceClock,
} from '../sim/t9LineData';
import {
  buildRouteForLine,
  getHeadwayMinutesAtHourForLine,
  getLineConfig,
} from '../sim/lineRegistry';
import {
  Direction,
  LineId,
  M7BranchMode,
  M7DepotId,
  PlayerRole,
  RealismLevel,
  WeatherMode,
} from '../sim/types';
import { PWAInstallButton } from './PWAInstallButton';

interface BriefingScreenProps {
  lineId: LineId;
  direction: Direction;
  weatherMode: WeatherMode;
  startStationIdx: number;
  startMinuteOfDay: number;
  realismLevel: RealismLevel;
  playerRole: PlayerRole;
  fastClockEnabled: boolean;
  m7BranchMode?: M7BranchMode;
  m7StartDepot?: M7DepotId | null;
  onChangeLine: (l: LineId) => void;
  onChangeDirection: (d: Direction) => void;
  onChangeWeather: (w: WeatherMode) => void;
  onChangeStartIdx: (idx: number) => void;
  onChangeStartMinute: (min: number) => void;
  onChangeRealismLevel: (r: RealismLevel) => void;
  onChangePlayerRole: (r: PlayerRole) => void;
  onChangeFastClock: (enabled: boolean) => void;
  onChangeM7BranchMode?: (m: M7BranchMode) => void;
  onChangeM7StartDepot?: (d: M7DepotId | null) => void;
  onStart: () => void;
}

const WEATHER_OPTIONS: {
  id: WeatherMode;
  label: string;
  mu: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    id: 'DYNAMIC',
    label: 'Météo évolutive',
    mu: 'μ variable',
    desc: 'Cycle sec, pluie, orage, brouillard et gel',
    icon: <Compass className="h-4 w-4 text-sky-400" />,
  },
  {
    id: 'DRY',
    label: 'Temps sec',
    mu: 'μ = 0.25',
    desc: 'Adhérence nominale · Visibilité 950 m',
    icon: <Sun className="h-4 w-4 text-amber-400" />,
  },
  {
    id: 'LIGHT_RAIN',
    label: 'Pluie fine',
    mu: 'μ = 0.14',
    desc: 'Rails humides · Risque de patinage',
    icon: <CloudRain className="h-4 w-4 text-sky-300" />,
  },
  {
    id: 'STORM',
    label: 'Orage fort',
    mu: 'μ = 0.09',
    desc: 'Freinage allongé · Essuie-glaces requis',
    icon: <CloudLightning className="h-4 w-4 text-indigo-300" />,
  },
  {
    id: 'FOG',
    label: 'Brouillard dense',
    mu: 'μ = 0.16',
    desc: 'Visibilité 130 m · Anticipation R17',
    icon: <Wind className="h-4 w-4 text-slate-300" />,
  },
  {
    id: 'ICE',
    label: 'Verglas / Gel',
    mu: 'μ = 0.06',
    desc: 'Adhérence critique · Sablière indispensable',
    icon: <CloudSnow className="h-4 w-4 text-cyan-200" />,
  },
];

const TIME_PRESETS: { label: string; minuteOfDay: number; tag: string }[] = [
  { label: '05:30', minuteOfDay: 330, tag: 'Aube · 8 min' },
  { label: '08:00', minuteOfDay: 480, tag: 'Pointe · 3 min' },
  { label: '12:30', minuteOfDay: 750, tag: 'Jour · 5 min' },
  { label: '18:00', minuteOfDay: 1080, tag: 'Soir · 4 min' },
  { label: '22:00', minuteOfDay: 1320, tag: 'Nuit · 8 min' },
];

function getTimeLightingLabel(hourDecimal: number): { label: string; isNight: boolean } {
  const h = ((hourDecimal % 24) + 24) % 24;
  if (h >= 5 && h < 7) return { label: 'Aube & lever du jour', isNight: false };
  if (h >= 7 && h < 17.5) return { label: 'Lumière du jour', isNight: false };
  if (h >= 17.5 && h < 20.5) return { label: 'Crépuscule doré', isNight: true };
  return { label: 'Service de nuit (éclairage urbain)', isNight: true };
}

export const BriefingScreen: React.FC<BriefingScreenProps> = ({
  lineId,
  direction,
  weatherMode,
  startStationIdx,
  startMinuteOfDay,
  realismLevel,
  playerRole,
  fastClockEnabled,
  m7BranchMode = 'AUTO',
  m7StartDepot = null,
  onChangeLine,
  onChangeDirection,
  onChangeWeather,
  onChangeStartIdx,
  onChangeStartMinute,
  onChangeRealismLevel,
  onChangePlayerRole,
  onChangeFastClock,
  onChangeM7BranchMode,
  onChangeM7StartDepot,
  onStart,
}) => {
  const [showSettings, setShowSettings] = useState(false);
  const [ambientVol, setAmbientVol] = useState(() => audioEngine.getAmbientVolume());
  const [voiceVol, setVoiceVol] = useState(() => audioEngine.getVoiceVolume());
  const [targetFps, setTargetFps] = useState<TargetFpsOption>(() => getSavedTargetFps());
  const [hapticEnabled, setHapticState] = useState<boolean>(() => isHapticEnabled());

  React.useEffect(() => {
    const syncHaptic = () => setHapticState(isHapticEnabled());
    window.addEventListener(HAPTIC_EVENT_NAME, syncHaptic);
    return () => window.removeEventListener(HAPTIC_EVENT_NAME, syncHaptic);
  }, []);

  const isFirstMorningOrlyStart = lineId === 'T9' && startMinuteOfDay <= 300;

  React.useEffect(() => {
    if (isFirstMorningOrlyStart) {
      if (direction !== 'NORTHBOUND') {
        onChangeDirection('NORTHBOUND');
      }
      if (startStationIdx !== 0) {
        onChangeStartIdx(0);
      }
    }
  }, [isFirstMorningOrlyStart, direction, startStationIdx, onChangeDirection, onChangeStartIdx]);

  const lineCfg = getLineConfig(lineId);
  const hourDecimal = (startMinuteOfDay / 60) % 24;
  const activeHeadwayMin = getHeadwayMinutesAtHourForLine(lineId, hourDecimal);
  const lightingInfo = getTimeLightingLabel(hourDecimal);
  const formattedClock = formatServiceClock(startMinuteOfDay, 0, false);

  const handleAmbientChange = (val: number) => {
    setAmbientVol(val);
    audioEngine.setAmbientVolume(val);
  };

  const handleVoiceChange = (val: number) => {
    setVoiceVol(val);
    audioEngine.setVoiceVolume(val);
  };

  const handleTargetFpsChange = (fps: TargetFpsOption) => {
    setTargetFps(fps);
    saveTargetFps(fps);
  };

  const handleToggleHaptic = () => {
    const next = !hapticEnabled;
    setHapticEnabled(next);
    setHapticState(next);
    if (next) {
      triggerHaptic('CONTROL');
    }
  };

  const effectiveM7PreviewBranch = m7BranchMode === 'IVRY' ? 'IVRY' : 'VILLEJUIF';
  const builtRoute = buildRouteForLine(lineId, direction, startStationIdx, effectiveM7PreviewBranch);
  const orderedStations = builtRoute.stations;

  const safeStartIdx = Math.max(0, Math.min(orderedStations.length - 2, startStationIdx));
  const departureStation = orderedStations[safeStartIdx];
  const terminusStation = orderedStations[orderedStations.length - 1];
  const remainingStationsCount = orderedStations.length - safeStartIdx;
  const remainingDistanceKm = (
    Math.abs(terminusStation.s - departureStation.s) / 1000
  ).toFixed(2);

  const handleSelectDirection = (nextDir: Direction) => {
    if (isFirstMorningOrlyStart && nextDir !== 'NORTHBOUND') return;
    if (nextDir !== direction) {
      onChangeDirection(nextDir);
      onChangeStartIdx(0);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-[#0B1117] text-slate-100">
      {/* Clean 3-Zone Top Bar */}
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-6 border-b border-slate-800/80 px-5 py-3.5">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
          <span
            className="rounded px-2 py-0.5 font-display text-sm font-bold text-white"
            style={{ backgroundColor: lineCfg.colorHex }}
          >
            {lineCfg.shortCode}
          </span>
          <span className="font-display text-lg font-bold tracking-tight text-white">
            {lineCfg.fullName}
          </span>
        </div>

        <div className="hidden items-center gap-4 text-xs text-slate-400 md:flex">
          <span>{lineCfg.rollingStockShort}</span>
          <span aria-hidden="true">·</span>
          <span>{lineCfg.lengthLabel}</span>
          <span aria-hidden="true">·</span>
          <span>{lineCfg.topologyLabel}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/90 px-3 py-1.5 text-xs font-semibold text-slate-100 transition hover:bg-slate-700"
          >
            <Settings className="h-3.5 w-3.5 text-sky-400" />
            <span>Réglages</span>
          </button>
          <PWAInstallButton />
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-5 py-6 lg:grid-cols-12">
        {/* Left Column: Mission Setup */}
        <section className="space-y-5 lg:col-span-7">
          <div>
            <h1 className="font-display text-2xl font-bold text-white sm:text-3xl" style={{ textWrap: 'balance' }}>
              Bac à Sable · {lineCfg.fullName}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-300">
              Simulateur libre à temps illimité : conduisez votre {lineCfg.rollingStockName}, levez-vous à tout moment pour marcher sur les quais, asseyez-vous dans les rames IA, consultez les écrans voyageurs des gares et réglez heure, météo ou trafic à la volée.
            </p>
          </div>

          {/* Line Selector Card */}
          <div className="space-y-2">
            <label className="text-xs font-semibold tracking-wide text-slate-300">
              Sélection de la ligne
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {(['T9', 'T14', 'M7'] as LineId[]).map((l) => {
                const cfg = getLineConfig(l);
                const isSel = lineId === l;
                return (
                  <button
                    key={l}
                    type="button"
                    onClick={() => {
                      onChangeLine(l);
                      onChangeStartIdx(0);
                    }}
                    className={`flex min-h-[68px] flex-col items-start justify-center rounded-xl border p-3 text-left transition ${
                      isSel
                        ? 'text-white'
                        : 'border-slate-800 bg-[#111923] text-slate-300 hover:border-slate-700'
                    }`}
                    style={
                      isSel
                        ? {
                            borderColor: cfg.colorHex,
                            backgroundColor: `${cfg.colorHex}33`,
                          }
                        : undefined
                    }
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 font-display text-xs font-bold ${l === 'M7' ? 'rounded-full text-slate-950' : 'rounded text-white'}`}
                        style={{ backgroundColor: cfg.colorHex }}
                      >
                        {cfg.shortCode}
                      </span>
                      <span className="font-display text-xs font-bold text-white line-clamp-1">
                        {l === 'M7' ? 'Métro Ligne 7' : cfg.routeLabel}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400">{cfg.rollingStockShort}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {lineId === 'M7' && (
            <div className="space-y-3 rounded-xl border border-[#F3A4BA]/35 bg-[#111923] p-3.5">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold tracking-wide text-[#F3A4BA]">
                  Branche sud (Bifurcation Maison Blanche)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'AUTO', label: 'Alternance PCC', desc: 'Villejuif / Ivry' },
                      { id: 'VILLEJUIF', label: 'Villejuif', desc: 'Louis Aragon' },
                      { id: 'IVRY', label: "Mairie d'Ivry", desc: 'Porte de Choisy' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        onChangeM7BranchMode?.(opt.id);
                        onChangeStartIdx(0);
                      }}
                      className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition ${
                        m7BranchMode === opt.id
                          ? 'border-[#F3A4BA] bg-[#F3A4BA]/20 text-white'
                          : 'border-slate-800 bg-[#0B1117] text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className="text-xs font-bold">{opt.label}</span>
                      <span className="text-[10px] text-slate-400">{opt.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold tracking-wide text-emerald-300">
                  Point de départ (Station ou Atelier jouable)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: null, label: 'En ligne', desc: 'Station choisie' },
                      { id: 'CHOISY', label: 'Ateliers Choisy', desc: 'Sortie MF 77' },
                      { id: 'LA_COURNEUVE', label: 'La Courneuve', desc: 'Centre dépannage' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={String(opt.id)}
                      type="button"
                      onClick={() => onChangeM7StartDepot?.(opt.id)}
                      className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition ${
                        m7StartDepot === opt.id
                          ? 'border-[#009E73] bg-[#009E73]/25 text-white'
                          : 'border-slate-800 bg-[#0B1117] text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className="text-xs font-bold">{opt.label}</span>
                      <span className="text-[10px] text-slate-400">{opt.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Direction Selector */}
          <div className="space-y-2">
            <label className="text-xs font-semibold tracking-wide text-slate-300">
              Direction de la mission
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={isFirstMorningOrlyStart}
                onClick={() => handleSelectDirection('SOUTHBOUND')}
                className={`flex min-h-[54px] flex-col items-start justify-center rounded-xl border px-4 py-2.5 text-left transition ${
                  isFirstMorningOrlyStart
                    ? 'cursor-not-allowed border-slate-800/60 bg-[#0D131A] text-slate-500 opacity-55'
                    : direction === 'SOUTHBOUND'
                      ? 'border-white/40 text-white'
                      : 'border-slate-800 bg-[#121B24] text-slate-300 hover:border-slate-700'
                }`}
                style={{
                  backgroundColor:
                    !isFirstMorningOrlyStart && direction === 'SOUTHBOUND'
                      ? lineCfg.colorHex + '40'
                      : undefined,
                  borderColor:
                    !isFirstMorningOrlyStart && direction === 'SOUTHBOUND'
                      ? lineCfg.colorHex
                      : undefined,
                }}
              >
                <div className="text-xs font-bold text-white">{lineCfg.southboundLabel}</div>
                <div className="text-[11px] text-slate-300">
                  {isFirstMorningOrlyStart
                    ? 'Indisponible à 05h00 (sortie dépôt d’Orly)'
                    : `Terminus : ${lineCfg.southboundDestName}`}
                </div>
              </button>
              <button
                type="button"
                onClick={() => handleSelectDirection('NORTHBOUND')}
                className={`flex min-h-[54px] flex-col items-start justify-center rounded-xl border px-4 py-2.5 text-left transition ${
                  direction === 'NORTHBOUND'
                    ? 'border-white/40 text-white'
                    : 'border-slate-800 bg-[#121B24] text-slate-300 hover:border-slate-700'
                }`}
                style={{
                  backgroundColor: direction === 'NORTHBOUND' ? lineCfg.colorHex + '40' : undefined,
                  borderColor: direction === 'NORTHBOUND' ? lineCfg.colorHex : undefined,
                }}
              >
                <div className="text-xs font-bold text-white">{lineCfg.northboundLabel}</div>
                <div className="text-[11px] text-slate-300">Terminus : {lineCfg.northboundDestName}</div>
              </button>
            </div>
            {isFirstMorningOrlyStart && (
              <p className="text-[11px] font-medium text-sky-300">
                Début de service à 05h00 : vous sortez seul en première rame depuis le dépôt d’Orly (direction Orly → Porte de Choisy), puis les autres rames sortent progressivement selon la fréquence.
              </p>
            )}
          </div>


          {/* Departure Station Picker (All starting stations for active direction) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="departure-station-select"
                className="text-xs font-semibold tracking-wide text-slate-300"
              >
                Arrêt de départ (vers {direction === 'SOUTHBOUND' ? lineCfg.southboundDestName : lineCfg.northboundDestName})
              </label>
              <span className="font-mono-tabular text-xs text-sky-300">
                {remainingStationsCount} stations · {remainingDistanceKm} km
              </span>
            </div>

            <select
              id="departure-station-select"
              value={isFirstMorningOrlyStart ? 0 : safeStartIdx}
              disabled={isFirstMorningOrlyStart}
              onChange={(e) => onChangeStartIdx(Number(e.target.value))}
              className="min-h-[46px] w-full rounded-xl border border-slate-700 bg-[#121B24] px-3.5 py-2.5 text-sm font-medium text-white outline-none transition focus:border-sky-400 disabled:cursor-not-allowed disabled:opacity-65"
            >
              {isFirstMorningOrlyStart ? (
                <option value={0} className="bg-[#0B1117] text-slate-100">
                  00 · Dépôt d’Orly → Aéroport d’Orly (Premier départ 05h00)
                </option>
              ) : (
                orderedStations.slice(0, -1).map((st, idx) => {
                  const distKm = (Math.abs(terminusStation.s - st.s) / 1000).toFixed(1);
                  const stopsLeft = orderedStations.length - idx;
                  const corr = st.connections.length > 0 ? ` [${st.connections.join(', ')}]` : '';
                  return (
                    <option key={st.id} value={idx} className="bg-[#0B1117] text-slate-100">
                      {String(idx + 1).padStart(2, '0')} · {st.name}
                      {corr} — {stopsLeft} arrêts ({distKm} km)
                    </option>
                  );
                })
              )}
            </select>
          </div>

          {/* Service Time & Headway Selector */}
          <div className="space-y-2.5 rounded-xl border border-slate-800 bg-[#111923] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-sky-400" />
                <span className="text-xs font-semibold tracking-wide text-slate-200">
                  Heure de départ & luminosité
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    // Choisit une heure aléatoire par tranches de 15 min entre 05:00 (300) et 00:15 (1455)
                    const slotCount = Math.floor((1455 - 300) / 15) + 1;
                    let nextMin = 300 + Math.floor(Math.random() * slotCount) * 15;
                    if (nextMin === startMinuteOfDay) {
                      nextMin = 300 + ((Math.floor((nextMin - 300) / 15) + 7) % slotCount) * 15;
                    }
                    onChangeStartMinute(nextMin);
                  }}
                  title="Choisir une heure de prise de service aléatoire"
                  className="flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-200 transition hover:border-sky-400 hover:bg-sky-500/25"
                >
                  <Shuffle className="h-3 w-3 text-sky-300" />
                  <span>Heure aléatoire</span>
                </button>
                <span className="flex items-center gap-1 rounded-md border border-slate-700 bg-[#0B1117] px-2 py-0.5 text-[11px] text-slate-300">
                  {lightingInfo.isNight ? (
                    <Moon className="h-3 w-3 text-indigo-300" />
                  ) : (
                    <Sun className="h-3 w-3 text-amber-300" />
                  )}
                  <span>{lightingInfo.label}</span>
                </span>
                <span className="font-mono-tabular rounded-md bg-[#0066CC]/25 px-2.5 py-0.5 text-xs font-bold text-sky-200">
                  {formattedClock} · 1 tram / {activeHeadwayMin} min
                </span>
              </div>
            </div>

            <input
              type="range"
              min={300}
              max={1515}
              step={15}
              value={startMinuteOfDay}
              onChange={(e) => onChangeStartMinute(Number(e.target.value))}
              aria-label="Heure de prise de service"
              className="h-2 w-full cursor-pointer accent-[#0066CC]"
            />

            <div className="grid grid-cols-5 gap-1.5">
              {TIME_PRESETS.map((p) => {
                const isSelected = Math.abs(startMinuteOfDay - p.minuteOfDay) < 15;
                return (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => onChangeStartMinute(p.minuteOfDay)}
                    className={`flex flex-col items-center justify-center rounded-lg border px-1.5 py-1.5 text-center transition ${
                      isSelected
                        ? 'border-sky-400 bg-sky-500/20 text-white'
                        : 'border-slate-800 bg-[#0B1117] text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <span className="font-mono-tabular text-xs font-bold">{p.label}</span>
                    <span className="text-[9px] text-slate-400">
                      {lineId === 'T14'
                        ? `Intervalle ~${getHeadwayMinutesAtHourForLine(lineId, p.minuteOfDay / 60)} min`
                        : p.tag}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="text-[10px] text-slate-400">
              {lineId === 'M7'
                ? 'Service Ligne 7 (MF 77) : pointe ~2 min (07h–09h30 / 16h30–20h) · creux ~4 min · soirée ~6 min · ~32 min bout en bout.'
                : lineId === 'T14'
                  ? 'Fréquence T14 : environ 30 min en journée, renforcée aux heures de pointe.'
                  : 'Service T9 : 05h00 sortie dépôt Orly · 05h–07h (8 min) · 07h–09h (3 min) · 09h–16h (5 min) · 16h–20h (4 min) · 20h–01h (8 min · fin vers 01h30)'}
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/90 bg-[#0B1117] px-3 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <span>Horloge rapide (10 s réelles = 1 min jeu)</span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold ${
                      fastClockEnabled
                        ? 'bg-sky-500/25 text-sky-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {fastClockEnabled ? '×6 ACTIF' : '×1 RÉEL'}
                  </span>
                </div>
                <p className="mt-0.5 text-[10px] leading-snug text-slate-400">
                  Accélère uniquement l’horloge (SAEIV / horaire), la météo et la fréquence horaire, tout en gardant les trams, les retards et les temps d’attente en station en minutes réelles.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={fastClockEnabled}
                onClick={() => onChangeFastClock(!fastClockEnabled)}
                className={`min-h-[34px] shrink-0 rounded-lg border px-3 py-1 text-xs font-bold transition ${
                  fastClockEnabled
                    ? 'border-sky-400 bg-sky-500/25 text-sky-200'
                    : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {fastClockEnabled ? 'Activée' : 'Normale'}
              </button>
            </div>
          </div>

          {/* Weather & Rail Adhesion Selector */}
          <div className="space-y-2">
            <label className="text-xs font-semibold tracking-wide text-slate-300">
              Conditions météo & adhérence rail
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {WEATHER_OPTIONS.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => onChangeWeather(w.id)}
                  className={`flex min-h-[68px] flex-col justify-between rounded-xl border p-3 text-left transition ${
                    weatherMode === w.id
                      ? 'border-sky-400 bg-sky-500/15 text-white'
                      : 'border-slate-800 bg-[#121B24] text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    {w.icon}
                    <span className="font-mono-tabular text-[10px] text-slate-400">
                      {w.mu}
                    </span>
                  </div>
                  <div className="mt-1.5">
                    <div className="text-xs font-semibold">{w.label}</div>
                    <div className="mt-0.5 text-[10px] leading-tight text-slate-400">
                      {w.desc}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Exploitation & Incidents Level Selector */}
          <div className="space-y-2">
            <label className="text-xs font-semibold tracking-wide text-slate-300">
              Intensité d’exploitation & aléas (VACMA, travaux, PCC)
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'CALM',
                    label: 'Service fluide',
                    desc: 'Aléas rares · Découverte de la ligne',
                  },
                  {
                    id: 'REALISTIC',
                    label: `Réaliste ${lineId}`,
                    desc: 'Trafic, travaux LTV 25 et appels PCC',
                  },
                  {
                    id: 'INTENSE',
                    label: 'Pointe & aléas',
                    desc: 'Pannes SAC, véhicules prioritaires, SAI',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeRealismLevel(opt.id)}
                  className={`flex min-h-[58px] flex-col justify-between rounded-xl border p-2.5 text-left transition ${
                    realismLevel === opt.id
                      ? 'border-sky-400 bg-sky-500/15 text-white'
                      : 'border-slate-800 bg-[#121B24] text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.label}</div>
                  <div className="mt-0.5 text-[10px] leading-tight text-slate-400">
                    {opt.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Starting Sandbox Role Selector */}
          <div className="space-y-2">
            <label className="text-xs font-semibold tracking-wide text-slate-300">
              Mode de départ (Bac à Sable illimité)
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onChangePlayerRole('DRIVER')}
                className={`flex min-h-[54px] items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
                  playerRole === 'DRIVER'
                    ? 'border-[#0066CC] bg-[#0066CC]/20 text-white'
                    : 'border-slate-800 bg-[#121B24] text-slate-300 hover:border-slate-700'
                }`}
              >
                <TrainFront className="h-5 w-5 shrink-0 text-sky-400" />
                <div>
                  <div className="font-display text-sm font-bold">Conducteur en cabine</div>
                  <div className="text-[11px] text-slate-400">
                    Conduite libre · Se lever à tout moment (L)
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onChangePlayerRole('PASSENGER')}
                className={`flex min-h-[54px] items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
                  playerRole === 'PASSENGER'
                    ? 'border-emerald-400 bg-emerald-500/15 text-white'
                    : 'border-slate-800 bg-[#121B24] text-slate-300 hover:border-slate-700'
                }`}
              >
                <User className="h-5 w-5 shrink-0 text-emerald-400" />
                <div>
                  <div className="font-display text-sm font-bold">Voyageur libre sur le quai</div>
                  <div className="text-[11px] text-slate-400">
                    Montez dans les trams IA · Rame auto ou manuelle
                  </div>
                </div>
              </button>
            </div>
          </div>

          <div className="pt-1">
            <button
              type="button"
              onClick={onStart}
              className="flex min-h-[52px] w-full items-center justify-center gap-2.5 rounded-xl bg-[#0066CC] px-6 py-3 font-display text-base font-bold text-white shadow-lg transition hover:bg-blue-500 active:scale-[0.99]"
            >
              <Play className="h-5 w-5 fill-current" />
              {playerRole === 'PASSENGER'
                ? `Explorer en voyageur (${formattedClock}${fastClockEnabled ? ' · ×6' : ''}) · ${departureStation.name}`
                : `Prendre le service (${formattedClock}${fastClockEnabled ? ' · ×6' : ''}) · ${departureStation.name} → ${terminusStation.name}`}
            </button>
          </div>
        </section>

        {/* Right Column: Line Overview & Controls Reference */}
        <aside className="flex flex-col gap-4 lg:col-span-5">
          <div className="rounded-xl border border-slate-800 bg-[#111923] p-4">
            <h2 className="font-display text-sm font-bold text-white">
              Signalisation & Commandes
            </h2>
            <div className="mt-3 space-y-2.5 text-xs text-slate-300">
              <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 pb-2">
                <span>Traction / Freinage</span>
                <span className="font-mono-tabular text-right text-slate-400">
                  Glisser pouce gauche ou Z / S / Flèches
                </span>
              </div>
              <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 pb-2">
                <span>Freinage d’Urgence (FU)</span>
                <span className="font-mono-tabular text-right text-slate-400">
                  Bouton rouge FU ou Espace
                </span>
              </div>
              <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 pb-2">
                <span>Portes · Gong · Sablière · Essuie-glaces</span>
                <span className="font-mono-tabular text-right text-slate-400">
                  D · G · X · W
                </span>
              </div>
              <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 pb-2">
                <span>Veille VACMA · Radio PCC</span>
                <span className="font-mono-tabular text-right text-slate-400">
                  V · R
                </span>
              </div>
              <div className="text-[11px] leading-relaxed text-slate-400">
                Signal R17 (de haut en bas) : <strong className="text-white">Barre horizontale</strong> (arrêt),{' '}
                <strong className="text-white">Disque</strong> (avertissement),{' '}
                <strong className="text-white">Barre verticale</strong> (voie libre). Dessous :{' '}
                <strong className="text-orange-400">Losange (◊)</strong> prise en compte et{' '}
                <strong className="text-blue-400">Point d’exclamation (!)</strong> changement imminent (clignote 3× avant fermeture).
              </div>
            </div>
          </div>

          <div className="flex-1 rounded-xl border border-slate-800 bg-[#111923] p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-white">
                {direction === 'SOUTHBOUND'
                  ? `Sens ${lineCfg.southboundDestName} (${orderedStations.length} stations)`
                  : `Sens ${lineCfg.northboundDestName} (${orderedStations.length} stations)`}
              </h2>
              <span className="font-mono-tabular text-xs text-slate-400">
                Cliquez pour départ
              </span>
            </div>
            <div className="saeiv-scroll mt-3 max-h-[260px] space-y-1 overflow-y-auto pr-1">
              {orderedStations.map((st, idx) => {
                const isTerminus = idx === orderedStations.length - 1;
                const isSelectedDeparture = idx === safeStartIdx;
                const isServedSegment = idx >= safeStartIdx;
                return (
                  <button
                    key={st.id}
                    type="button"
                    disabled={isTerminus}
                    onClick={() => !isTerminus && onChangeStartIdx(idx)}
                    className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs transition ${
                      isSelectedDeparture
                        ? 'bg-[#0066CC]/25 text-white ring-1 ring-sky-400/60'
                        : isServedSegment
                          ? 'text-slate-200 hover:bg-slate-800/70'
                          : 'text-slate-600 hover:bg-slate-800/40'
                    } ${isTerminus ? 'cursor-default' : 'cursor-pointer'}`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="font-mono-tabular text-[10px] text-slate-500">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="truncate font-medium">{st.name}</span>
                      {isSelectedDeparture && (
                        <span className="text-[10px] font-semibold text-sky-400">
                          · Départ
                        </span>
                      )}
                      {isTerminus && (
                        <span className="text-[10px] font-semibold text-emerald-400">
                          · Terminus
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-500 shrink-0">{st.city}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </main>

      {/* Modal Réglages Audio (Son ambiant & Voix voyageurs) */}
      {showSettings && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setShowSettings(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#111923] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Settings className="h-4 w-4 text-sky-400" />
                <h2 className="font-display text-base font-bold text-white">
                  Réglages
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                aria-label="Fermer les réglages"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-5">
              {/* Son ambiant (tram, accélération, freinage, gong, portes) */}
              <div className="space-y-2 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {ambientVol === 0 ? (
                      <VolumeX className="h-4 w-4 text-red-400" />
                    ) : (
                      <Volume2 className="h-4 w-4 text-sky-400" />
                    )}
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Son ambiant du tramway
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Moteur, accélération, roulement, gong, portes
                      </div>
                    </div>
                  </div>
                  <span className="font-mono-tabular rounded bg-slate-800 px-2 py-0.5 text-xs font-bold text-sky-300">
                    {ambientVol === 0 ? 'Muet (0%)' : `${ambientVol}%`}
                  </span>
                </div>

                <div className="flex items-center gap-3 pt-1">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={ambientVol}
                    onChange={(e) => handleAmbientChange(Number(e.target.value))}
                    aria-label="Volume du son ambiant"
                    className="h-2 flex-1 cursor-pointer accent-[#0066CC]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      audioEngine.init();
                      audioEngine.playGong();
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                  >
                    Tester
                  </button>
                </div>
              </div>

              {/* Son de la voix (annonces voyageurs) */}
              <div className="space-y-2 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Megaphone
                      className={`h-4 w-4 ${voiceVol === 0 ? 'text-red-400' : 'text-emerald-400'}`}
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Volume de la voix
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Annonces des stations et correspondances
                      </div>
                    </div>
                  </div>
                  <span className="font-mono-tabular rounded bg-slate-800 px-2 py-0.5 text-xs font-bold text-emerald-300">
                    {voiceVol === 0 ? 'Muet (0%)' : `${voiceVol}%`}
                  </span>
                </div>

                <div className="flex items-center gap-3 pt-1">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={voiceVol}
                    onChange={(e) => handleVoiceChange(Number(e.target.value))}
                    aria-label="Volume de la voix"
                    className="h-2 flex-1 cursor-pointer accent-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      audioEngine.init();
                      audioEngine.speakAnnouncement(
                        `Ligne ${lineId}, test des annonces voyageurs.`,
                        false,
                        true
                      );
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                  >
                    Tester
                  </button>
                </div>
              </div>

              {/* Fréquence d'images (FPS / Économie de batterie) */}
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Gauge className="h-4 w-4 text-amber-400" />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Images par seconde (Batterie)
                      </div>
                      <div className="text-[11px] text-slate-400">
                        30–45 fps économise la batterie · 90–120 fps fluidité maximale
                      </div>
                    </div>
                  </div>
                  <span className="font-mono-tabular rounded bg-slate-800 px-2 py-0.5 text-xs font-bold text-amber-300">
                    {targetFps} fps
                  </span>
                </div>

                <div className="grid grid-cols-5 gap-1.5 pt-1">
                  {FPS_OPTIONS.map((fps) => {
                    const active = targetFps === fps;
                    return (
                      <button
                        key={fps}
                        type="button"
                        onClick={() => handleTargetFpsChange(fps)}
                        className={`font-mono-tabular min-h-[38px] rounded-lg border text-xs font-bold transition ${
                          active
                            ? 'border-sky-400 bg-[#0066CC]/35 text-white'
                            : 'border-slate-800 bg-[#111923] text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {fps} fps
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Vibrations / Retour haptique */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
                <div className="flex items-center gap-2.5">
                  <Smartphone
                    className={`h-4 w-4 ${hapticEnabled ? 'text-teal-400' : 'text-slate-500'}`}
                  />
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Vibrations (Retour haptique)
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Micro-impulsions douces sur commandes, portes et manipulateur
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={hapticEnabled}
                  onClick={handleToggleHaptic}
                  className={`min-h-[34px] shrink-0 rounded-lg border px-3 py-1 text-xs font-bold transition ${
                    hapticEnabled
                      ? 'border-teal-400 bg-teal-500/25 text-teal-200'
                      : 'border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700'
                  }`}
                >
                  {hapticEnabled ? 'Activées' : 'Désactivées'}
                </button>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="flex min-h-[40px] items-center justify-center rounded-xl bg-[#0066CC] px-5 py-2 text-xs font-bold text-white transition hover:bg-blue-500"
              >
                Valider et fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
