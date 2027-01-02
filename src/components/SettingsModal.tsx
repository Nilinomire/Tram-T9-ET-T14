import React, { useState } from 'react';
import {
  Eye,
  Gauge,
  Megaphone,
  RefreshCw,
  Settings,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { audioEngine } from '../sim/audioEngine';
import {
  DEFAULT_FOV_DEG,
  FPS_OPTIONS,
  MAX_FOV_DEG,
  MIN_FOV_DEG,
  TargetFpsOption,
  getSavedFovDeg,
  getSavedTargetFps,
  saveFovDeg,
  saveTargetFps,
} from '../sim/displaySettings';
import { isHapticEnabled, setHapticEnabled } from '../sim/hapticUtility';
import type { LineId } from '../sim/types';

interface SettingsModalProps {
  lineId?: LineId;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ lineId = 'T9', onClose }) => {
  const [ambientVol, setAmbientVol] = useState<number>(() => audioEngine.getAmbientVolume());
  const [voiceVol, setVoiceVol] = useState<number>(() => audioEngine.getVoiceVolume());
  const [targetFps, setTargetFps] = useState<TargetFpsOption>(() => getSavedTargetFps());
  const [fovDeg, setFovDeg] = useState<number>(() => getSavedFovDeg());
  const [hapticOn, setHapticOn] = useState<boolean>(() => isHapticEnabled());
  const [refreshing, setRefreshing] = useState(false);

  const handleForceRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      }
      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => false)));
      }
    } catch {
      // Poursuit le rechargement même si le cache est inaccessible
    }
    const url = new URL(window.location.href);
    url.searchParams.set('v', String(Date.now()));
    window.location.replace(url.toString());
  };

  const handleAmbientChange = (val: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    setAmbientVol(clamped);
    audioEngine.setAmbientVolume(clamped);
    if (clamped > 0 && audioEngine.isMuted()) {
      audioEngine.setMuted(false);
    }
  };

  const handleVoiceChange = (val: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    setVoiceVol(clamped);
    audioEngine.setVoiceVolume(clamped);
    if (clamped > 0 && audioEngine.isMuted()) {
      audioEngine.setMuted(false);
    }
  };

  const handleTargetFpsChange = (fps: TargetFpsOption) => {
    setTargetFps(fps);
    saveTargetFps(fps);
  };

  const handleFovChange = (val: number) => {
    const clamped = Math.max(MIN_FOV_DEG, Math.min(MAX_FOV_DEG, Math.round(val)));
    setFovDeg(clamped);
    saveFovDeg(clamped);
  };

  const handleToggleHaptic = () => {
    const next = !hapticOn;
    setHapticOn(next);
    setHapticEnabled(next);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-700 bg-[#111923] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-sky-400" />
            <h2 className="font-display text-base font-bold text-white">Paramètres & Réglages</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer les réglages"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {/* Champ de vision (FOV) */}
          <div className="space-y-2 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-cyan-400" />
                <div>
                  <div className="text-xs font-semibold text-white">Champ de vision (FOV)</div>
                  <div className="text-[11px] text-slate-400">
                    Plus bas = zoom signaux · Plus haut = vue large cabine
                  </div>
                </div>
              </div>
              <span className="font-mono-tabular shrink-0 whitespace-nowrap rounded bg-slate-800 px-2 py-0.5 text-xs font-bold text-cyan-300">
                {fovDeg}°
              </span>
            </div>
            <div className="flex items-center gap-3 pt-1">
              <span className="font-mono-tabular text-[10px] text-slate-500">{MIN_FOV_DEG}°</span>
              <input
                type="range"
                min={MIN_FOV_DEG}
                max={MAX_FOV_DEG}
                step={1}
                value={fovDeg}
                onChange={(e) => handleFovChange(Number(e.target.value))}
                aria-label="Champ de vision (FOV)"
                className="h-2 flex-1 cursor-pointer accent-cyan-400"
              />
              <span className="font-mono-tabular text-[10px] text-slate-500">{MAX_FOV_DEG}°</span>
              <button
                type="button"
                onClick={() => handleFovChange(DEFAULT_FOV_DEG)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
              >
                {DEFAULT_FOV_DEG}°
              </button>
            </div>
          </div>

          {/* Son ambiant */}
          <div className="space-y-2 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {ambientVol === 0 ? (
                  <VolumeX className="h-4 w-4 text-red-400" />
                ) : (
                  <Volume2 className="h-4 w-4 text-sky-400" />
                )}
                <div>
                  <div className="text-xs font-semibold text-white">Son ambiant du tramway</div>
                  <div className="text-[11px] text-slate-400">
                    Moteur, accélération, roulement, gong, portes
                  </div>
                </div>
              </div>
              <span className="font-mono-tabular shrink-0 whitespace-nowrap rounded bg-slate-800 px-2 py-0.5 text-xs font-bold text-sky-300">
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

          {/* Son de la voix */}
          <div className="space-y-2 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Megaphone
                  className={`h-4 w-4 ${voiceVol === 0 ? 'text-red-400' : 'text-emerald-400'}`}
                />
                <div>
                  <div className="text-xs font-semibold text-white">Volume de la voix</div>
                  <div className="text-[11px] text-slate-400">
                    Annonces des stations et correspondances
                  </div>
                </div>
              </div>
              <span className="font-mono-tabular shrink-0 whitespace-nowrap rounded bg-slate-800 px-2 py-0.5 text-xs font-bold text-emerald-300">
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
                  <div className="text-xs font-semibold text-white">Images par seconde (Batterie)</div>
                  <div className="text-[11px] text-slate-400">
                    30–45 fps économise la batterie · 90–120 fps fluidité maximale
                  </div>
                </div>
              </div>
              <span className="font-mono-tabular shrink-0 whitespace-nowrap rounded bg-slate-800 px-2 py-0.5 text-xs font-bold text-amber-300">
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
                className={`h-4 w-4 ${hapticOn ? 'text-teal-400' : 'text-slate-500'}`}
              />
              <div>
                <div className="text-xs font-semibold text-white">Vibrations (Retour haptique)</div>
                <div className="text-[11px] text-slate-400">
                  Micro-impulsions douces sur commandes, portes et manipulateur
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={hapticOn}
              onClick={handleToggleHaptic}
              className={`min-h-[34px] shrink-0 rounded-lg border px-3 py-1 text-xs font-bold transition ${
                hapticOn
                  ? 'border-teal-400 bg-teal-500/25 text-teal-200'
                  : 'border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}
            >
              {hapticOn ? 'Activées' : 'Désactivées'}
            </button>
          </div>

          {/* Forcer la mise à jour / rafraîchissement de la page */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0B1117] p-3.5">
            <div className="flex items-center gap-2.5">
              <RefreshCw
                className={`h-4 w-4 text-sky-400 ${refreshing ? 'animate-spin' : ''}`}
              />
              <div>
                <div className="text-xs font-semibold text-white">
                  Forcer le rafraîchissement
                </div>
                <div className="text-[11px] text-slate-400">
                  Vide le cache local et recharge la dernière version du jeu
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={refreshing}
              onClick={handleForceRefresh}
              className="flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-sky-400/70 bg-sky-500/20 px-3 py-1 text-xs font-bold text-sky-100 transition hover:bg-sky-500/35 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Actualisation…' : 'Actualiser'}</span>
            </button>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[40px] items-center justify-center rounded-xl bg-[#0066CC] px-5 py-2 text-xs font-bold text-white transition hover:bg-blue-500"
          >
            Valider et fermer
          </button>
        </div>
      </div>
    </div>
  );
};
