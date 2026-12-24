import React from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Home,
  Leaf,
  Play,
  RotateCcw,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { CareerEvaluationSummary } from '../sim/careerScoring';
import { SimulationSnapshot } from '../sim/types';
import { SettingsModal } from './SettingsModal';

interface MissionSummaryModalProps {
  snapshot: SimulationSnapshot;
  isPause: boolean;
  careerEvaluation?: CareerEvaluationSummary | null;
  onResume?: () => void;
  onRestart: () => void;
  onBackToMenu: () => void;
}

const CRITERION_LABELS: Record<string, string> = {
  SECURITY: 'Sécurité',
  COMFORT: 'Confort',
  PRECISION: 'Précision & Ponctualité',
  PROCEDURES: 'Procédures',
};

export const MissionSummaryModal: React.FC<MissionSummaryModalProps> = ({
  snapshot,
  isPause,
  careerEvaluation,
  onResume,
  onRestart,
  onBackToMenu,
}) => {
  const [showSettings, setShowSettings] = React.useState(false);
  const { telemetry } = snapshot;

  const mins = Math.floor(telemetry.elapsedRunSec / 60);
  const secs = Math.floor(telemetry.elapsedRunSec % 60);
  const avgStopErrorM =
    telemetry.precisionStopsCount > 0
      ? telemetry.stopErrorSumM / telemetry.precisionStopsCount
      : null;

  // Feuille d'Évaluation Officielle (Mode Carrière, fin de service)
  if (!isPause && careerEvaluation) {
    const ev = careerEvaluation;
    const gradeTone =
      ev.grade === 'S'
        ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
        : ev.grade === 'A'
          ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
          : ev.grade === 'B'
            ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
            : 'border-red-400/70 bg-red-500/20 text-red-200';

    const formatSigned = (n: number) => (n > 0 ? `+${n}` : `${n}`);

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-5">
        <div className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-[#121B25] p-5 shadow-2xl sm:p-6">
          {/* En-tête officiel */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                <Award className="h-3.5 w-3.5" />
                Feuille d’Évaluation Officielle
              </div>
              <h2 className="mt-0.5 font-display text-xl font-bold text-white">
                {ev.missionCode} · {ev.missionTitle}
              </h2>
              <p className="text-xs text-slate-400">
                Ligne {ev.lineId} · {ev.distanceKm.toFixed(2)} km · {mins}m{' '}
                {String(secs).padStart(2, '0')}s
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <div className="text-right">
                <div className="font-mono-tabular text-2xl font-extrabold text-white">
                  {ev.totalScore}
                  <span className="text-sm font-medium text-slate-400">/100</span>
                </div>
                <div
                  className={`text-[11px] font-bold uppercase ${
                    ev.passed ? 'text-emerald-300' : 'text-red-300'
                  }`}
                >
                  {ev.isRecycling
                    ? ev.recyclingPassed
                      ? 'Recyclage validé'
                      : 'Recyclage échoué'
                    : ev.passed
                      ? 'Service validé'
                      : 'Service non validé'}
                </div>
              </div>
              <span
                className={`rounded-xl border px-3 py-1.5 font-display text-xl font-extrabold ${gradeTone}`}
              >
                {ev.grade}
              </span>
            </div>
          </div>

          {/* Alertes / Promotions / Déblocages */}
          {(ev.instructorActive ||
            ev.recyclageTriggered ||
            ev.recyclingPassed ||
            ev.rankedUp ||
            ev.unlockedLine ||
            ev.newlyUnlockedMissions.length > 0) && (
            <div className="mt-4 space-y-2">
              {ev.instructorActive && (
                <div className="flex items-center justify-between gap-2.5 rounded-xl border border-indigo-400/60 bg-indigo-950/45 px-3.5 py-2.5 text-xs font-semibold text-indigo-100">
                  <div className="flex items-center gap-2">
                    <ClipboardCheck className="h-4 w-4 shrink-0 text-indigo-300" />
                    <span>
                      <strong>Contrôle Qualité / Instructeur</strong> présent à bord (tolérances renforcées).
                    </span>
                  </div>
                  <span className="shrink-0 rounded bg-indigo-500/30 px-2 py-0.5 font-mono-tabular text-[11px] font-bold text-indigo-100">
                    {ev.instructorBonusXp > 0 ? `×2 XP (+${ev.instructorBonusXp})` : 'Bonus ×2 non validé'}
                  </span>
                </div>
              )}
              {ev.recyclageTriggered && (
                <div className="flex items-center gap-2.5 rounded-xl border border-red-500/60 bg-red-950/45 px-3.5 py-2.5 text-xs font-semibold text-red-100">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-red-400" />
                  <span>
                    Capital Sécurité épuisé (0/12). Un <strong>Service de Recyclage</strong> est
                    requis avant de reprendre l’exploitation normale.
                  </span>
                </div>
              )}
              {ev.recyclingPassed && (
                <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/60 bg-emerald-950/45 px-3.5 py-2.5 text-xs font-semibold text-emerald-100">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>
                    Recyclage réussi ! <strong>+6 points</strong> ont été restitués à votre Capital
                    Sécurité.
                  </span>
                </div>
              )}
              {ev.rankedUp && (
                <div className="flex items-center gap-2.5 rounded-xl border border-amber-400/60 bg-amber-950/45 px-3.5 py-2.5 text-xs font-semibold text-amber-100">
                  <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
                  <span>
                    Promotion ! Vous êtes désormais{' '}
                    <strong>
                      Grade {ev.newRank.level} · {ev.newRank.title}
                    </strong>
                    .
                  </span>
                </div>
              )}
              {(ev.unlockedLine || ev.newlyUnlockedMissions.length > 0) && (
                <div className="flex items-start gap-2.5 rounded-xl border border-teal-500/55 bg-teal-950/40 px-3.5 py-2.5 text-xs text-teal-100">
                  <Unlock className="mt-0.5 h-4 w-4 shrink-0 text-teal-300" />
                  <div>
                    {ev.unlockedLine && (
                      <div className="font-bold">
                        Nouvelle ligne débloquée : Tram-Train {ev.unlockedLine} !
                      </div>
                    )}
                    {ev.newlyUnlockedMissions.length > 0 && (
                      <div>
                        Service(s) débloqué(s) : {ev.newlyUnlockedMissions.join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Synthèse des 4 critères */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              { key: 'SECURITY', label: 'Sécurité', val: ev.breakdown.security },
              { key: 'COMFORT', label: 'Confort', val: ev.breakdown.comfort },
              { key: 'PRECISION', label: 'Précision', val: ev.breakdown.precision },
              { key: 'PROCEDURES', label: 'Procédures', val: ev.breakdown.procedures },
            ].map((c) => (
              <div
                key={c.key}
                className="rounded-xl border border-slate-800 bg-[#0B1117] px-3 py-2.5"
              >
                <div className="text-[10px] uppercase tracking-wide text-slate-400">
                  {c.label}
                </div>
                <div
                  className={`mt-1 font-mono-tabular text-lg font-extrabold ${
                    c.val > 0
                      ? 'text-emerald-400'
                      : c.val < 0
                        ? 'text-red-400'
                        : 'text-slate-200'
                  }`}
                >
                  {formatSigned(c.val)} pt
                </div>
              </div>
            ))}
          </div>

          {/* XP & Capital Sécurité */}
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#0B1117] px-3.5 py-2.5">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-400">
                  Gain d’expérience
                </div>
                <div className="font-mono-tabular text-base font-bold text-sky-300">
                  +{ev.xpEarned} XP
                </div>
              </div>
              <div className="text-right font-mono-tabular text-[11px] text-slate-400">
                {ev.previousXp} → <strong className="text-white">{ev.newXp} XP</strong>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#0B1117] px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                {ev.safetyDelta < 0 ? (
                  <AlertTriangle className="h-4 w-4 text-red-400" />
                ) : (
                  <Shield className="h-4 w-4 text-emerald-400" />
                )}
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-slate-400">
                    Capital Sécurité
                  </div>
                  <div
                    className={`font-mono-tabular text-base font-bold ${
                      ev.safetyDelta > 0
                        ? 'text-emerald-300'
                        : ev.safetyDelta < 0
                          ? 'text-red-300'
                          : 'text-slate-200'
                    }`}
                  >
                    {ev.safetyDelta !== 0 ? `${formatSigned(ev.safetyDelta)} pt` : 'Inchangé'}
                  </div>
                </div>
              </div>
              <div className="text-right font-mono-tabular text-[11px] text-slate-400">
                {ev.previousSafetyPoints} →{' '}
                <strong className="text-white">{ev.newSafetyPoints}/12</strong>
              </div>
            </div>
          </div>

          {/* Éco-conduite (kWh & Marche sur l'erre) */}
          <div className="mt-3 rounded-xl border border-emerald-800/60 bg-emerald-950/20 p-3.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-300">
                <Leaf className="h-3.5 w-3.5" />
                Éco-conduite & Énergie
              </div>
              <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-emerald-200">
                {ev.ecoSummary.ecoRating} · {ev.ecoSummary.ecoScorePct}/100
                {ev.ecoSummary.ecoXpBonus > 0 ? ` (+${ev.ecoSummary.ecoXpBonus} XP)` : ''}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-lg border border-slate-800/90 bg-[#0B1117]/80 px-2.5 py-2">
                <div className="text-[10px] text-slate-400">Consommée</div>
                <div className="font-mono-tabular font-bold text-amber-200">
                  {ev.ecoSummary.energyConsumedKwh.toFixed(2)} kWh
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/90 bg-[#0B1117]/80 px-2.5 py-2">
                <div className="text-[10px] text-slate-400">Régénérée</div>
                <div className="font-mono-tabular font-bold text-emerald-300">
                  {ev.ecoSummary.energyRegeneratedKwh.toFixed(2)} kWh{' '}
                  <span className="text-[10px] font-normal text-slate-400">
                    ({ev.ecoSummary.regenPct}%)
                  </span>
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/90 bg-[#0B1117]/80 px-2.5 py-2">
                <div className="text-[10px] text-slate-400">Bilan net</div>
                <div className="font-mono-tabular font-bold text-sky-200">
                  {ev.ecoSummary.netEnergyKwh.toFixed(2)} kWh
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/90 bg-[#0B1117]/80 px-2.5 py-2">
                <div className="text-[10px] text-slate-400">Marche sur l’erre</div>
                <div className="font-mono-tabular font-bold text-emerald-200">
                  {ev.ecoSummary.coastingPct}%{' '}
                  <span className="text-[10px] font-normal text-slate-400">
                    ({ev.ecoSummary.coastingSec}s)
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Détail des bonus / malus */}
          <div className="mt-4">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-300">
              Relevé détaillé des bonus & malus ({ev.events.length})
            </h3>
            <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-800 bg-[#0B1117]">
              {ev.events.length === 0 ? (
                <div className="px-4 py-5 text-center text-xs text-emerald-300">
                  Conduite neutre et sans incident : aucun malus enregistré sur ce service.
                </div>
              ) : (
                <ul className="divide-y divide-slate-800/70 text-xs">
                  {ev.events.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2"
                    >
                      <div className="min-w-0">
                        <span className="mr-2 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-slate-300">
                          {CRITERION_LABELS[item.criterion] ?? item.criterion}
                        </span>
                        <span className="text-slate-200">{item.label}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 font-mono-tabular font-bold">
                        {item.xpDelta > 0 && (
                          <span className="text-[10px] text-sky-300">+{item.xpDelta} XP</span>
                        )}
                        {item.safetyDelta < 0 && (
                          <span className="text-[10px] text-red-400">
                            {item.safetyDelta} Séc.
                          </span>
                        )}
                        <span
                          className={
                            item.scoreDelta > 0
                              ? 'text-emerald-400'
                              : item.scoreDelta < 0
                                ? 'text-red-400'
                                : 'text-slate-400'
                          }
                        >
                          {formatSigned(item.scoreDelta)} pt
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={onBackToMenu}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold text-white hover:brightness-110"
              style={{ backgroundColor: ev.lineId === 'T14' ? '#00A88F' : '#0066CC' }}
            >
              <Home className="h-4 w-4" />
              Retour au dossier Carrière
            </button>
            <button
              type="button"
              onClick={onRestart}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
            >
              <RotateCcw className="h-4 w-4" />
              Recommencer
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Vue standard (Pause ou Bac à sable)
  const gradeScore =
    telemetry.punctualityScore * 0.45 +
    telemetry.comfortScore * 0.45 -
    telemetry.r17Infractions * 12 -
    telemetry.vacmaTrips * 8 +
    Math.min(10, telemetry.incidentsResolved * 2);
  const driverGrade =
    gradeScore >= 90 ? 'S' : gradeScore >= 76 ? 'A' : gradeScore >= 60 ? 'B' : 'C';
  const gradeTone =
    driverGrade === 'S'
      ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300'
      : driverGrade === 'A'
        ? 'border-sky-400/60 bg-sky-500/20 text-sky-300'
        : driverGrade === 'B'
          ? 'border-amber-400/60 bg-amber-500/20 text-amber-300'
          : 'border-red-400/60 bg-red-500/20 text-red-300';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-[#121B25] p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2 className="font-display text-xl font-bold text-white">
              {isPause ? 'Service en pause' : 'Fin de service — Bilan de conduite'}
            </h2>
            <p className="text-xs text-slate-400">
              Ligne {snapshot.lineShortCode ?? 'T9'} · {snapshot.rollingStockName}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!isPause && (
              <span
                className={`rounded-lg border px-2.5 py-1 font-display text-sm font-extrabold ${gradeTone}`}
                title="Note de conduite"
              >
                Rang {driverGrade}
              </span>
            )}
            <span
              className="rounded px-2.5 py-1 font-display text-sm font-bold text-white"
              style={{ backgroundColor: snapshot.lineColorHex ?? '#0066CC' }}
            >
              {snapshot.lineShortCode ?? 'T9'}
            </span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-3">
            <div className="text-[11px] text-slate-400">Arrêts desservis</div>
            <div className="mt-1 font-mono-tabular text-lg font-bold text-white">
              {telemetry.stationsServed}/{telemetry.totalStations}
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-3">
            <div className="text-[11px] text-slate-400">Ponctualité</div>
            <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-400">
              {Math.round(telemetry.punctualityScore)}%
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-3">
            <div className="text-[11px] text-slate-400">Confort voyageurs</div>
            <div className="mt-1 font-mono-tabular text-lg font-bold text-sky-400">
              {Math.round(telemetry.comfortScore)}%
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-3">
            <div className="text-[11px] text-slate-400">Précision à quai</div>
            <div className="mt-1 font-mono-tabular text-lg font-bold text-amber-300">
              {avgStopErrorM !== null ? `±${avgStopErrorM.toFixed(1)} m` : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-3">
            <div className="text-[11px] text-slate-400">Infractions R17</div>
            <div
              className={`mt-1 font-mono-tabular text-lg font-bold ${
                telemetry.r17Infractions > 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {telemetry.r17Infractions}
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-3">
            <div className="text-[11px] text-slate-400">Aléas PCC · VACMA</div>
            <div className="mt-1 font-mono-tabular text-lg font-bold text-slate-100">
              {telemetry.incidentsResolved}
              <span className="text-xs font-normal text-slate-400">
                {' '}
                · {telemetry.vacmaTrips} FU
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-3">
            <div className="text-[11px] text-slate-400">Temps de parcours</div>
            <div className="mt-1 font-mono-tabular text-lg font-bold text-white">
              {mins}m {String(secs).padStart(2, '0')}s
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#0B1117] p-3 sm:col-span-2">
            <div className="text-[11px] text-slate-400">Distance parcourue</div>
            <div className="mt-1 flex items-baseline gap-3 font-mono-tabular text-lg font-bold">
              <span className="text-sky-300">
                {telemetry.distanceKm.toFixed(2)} km
              </span>
              <span className="text-xs font-medium text-slate-400">
                · Vitesse max {Math.round(telemetry.maxSpeedReachedKmh)} km/h
              </span>
            </div>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2.5">
          {isPause && onResume && (
            <button
              type="button"
              onClick={onResume}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold text-white hover:brightness-110"
              style={{ backgroundColor: snapshot.lineColorHex ?? '#0066CC' }}
            >
              <Play className="h-4 w-4 fill-current" />
              Reprendre
            </button>
          )}
          <button
            type="button"
            onClick={onRestart}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
          >
            <RotateCcw className="h-4 w-4" />
            Recommencer
          </button>
          {isPause && (
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-sky-500/45 bg-sky-950/50 px-4 py-2 text-sm font-semibold text-sky-100 hover:bg-sky-900/60"
            >
              <Settings className="h-4 w-4 text-sky-300" />
              Paramètres
            </button>
          )}
          <button
            type="button"
            onClick={onBackToMenu}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-700 bg-transparent px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
          >
            <Home className="h-4 w-4" />
            Briefing
          </button>
        </div>
      </div>
      {showSettings && (
        <SettingsModal
          lineId={snapshot.lineId}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
};
