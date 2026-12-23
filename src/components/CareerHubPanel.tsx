import React, { useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Clock,
  CloudFog,
  CloudLightning,
  CloudRain,
  History,
  Lock,
  Pencil,
  Play,
  RotateCcw,
  Shield,
  ShieldAlert,
  Sun,
  Trophy,
  UserCheck,
} from 'lucide-react';
import {
  CAREER_MISSIONS,
  CAREER_RANKS,
  CareerMissionDef,
  CareerProfile,
  MAX_SAFETY_POINTS,
  RECYCLING_MISSION,
  isMissionUnlocked,
} from '../sim/careerData';
import { getXpProgressInfo } from '../sim/careerScoring';
import { LineId, WeatherMode } from '../sim/types';

interface CareerHubPanelProps {
  profile: CareerProfile;
  onUpdateDriverName: (name: string) => void;
  onResetProfile: () => void;
  onStartMission: (mission: CareerMissionDef) => void;
}

function WeatherMiniIcon({ mode }: { mode: WeatherMode }) {
  if (mode === 'STORM') return <CloudLightning className="h-3.5 w-3.5 text-indigo-300" />;
  if (mode === 'LIGHT_RAIN') return <CloudRain className="h-3.5 w-3.5 text-sky-300" />;
  if (mode === 'FOG') return <CloudFog className="h-3.5 w-3.5 text-slate-300" />;
  return <Sun className="h-3.5 w-3.5 text-amber-300" />;
}

export const CareerHubPanel: React.FC<CareerHubPanelProps> = ({
  profile,
  onUpdateDriverName,
  onResetProfile,
  onStartMission,
}) => {
  const [lineFilter, setLineFilter] = useState<'ALL' | LineId>('ALL');
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(profile.driverName);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const xpInfo = getXpProgressInfo(profile.xp);
  const safetyPct = (profile.safetyPoints / MAX_SAFETY_POINTS) * 100;
  const safetyColorClass =
    profile.safetyPoints >= 8
      ? 'bg-emerald-400'
      : profile.safetyPoints >= 4
        ? 'bg-amber-400'
        : 'bg-red-500';
  const safetyTextClass =
    profile.safetyPoints >= 8
      ? 'text-emerald-300'
      : profile.safetyPoints >= 4
        ? 'text-amber-300'
        : 'text-red-300';

  const completedCount = profile.completedMissionIds.length;
  const filteredMissions = CAREER_MISSIONS.filter((m) =>
    lineFilter === 'ALL' ? true : m.lineId === lineFilter
  );

  const handleSaveName = () => {
    const clean = draftName.trim().slice(0, 32);
    if (clean.length > 0) {
      onUpdateDriverName(clean);
    } else {
      setDraftName(profile.driverName);
    }
    setEditingName(false);
  };

  return (
    <div className="space-y-6">
      {/* Dossier Conducteur */}
      <section className="rounded-2xl border border-slate-800 bg-[#121B25] p-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          {/* Identité & Grade */}
          <div className="flex items-start gap-4">
            <div
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-white/15 font-display text-xl font-extrabold text-white shadow-inner"
              style={{ backgroundColor: xpInfo.currentRank.badgeColor }}
              aria-hidden="true"
            >
              {xpInfo.currentRank.level}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {editingName ? (
                  <div className="flex items-center gap-1.5">
                    <label htmlFor="career-driver-name" className="sr-only">
                      Nom du conducteur
                    </label>
                    <input
                      id="career-driver-name"
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveName();
                        if (e.key === 'Escape') {
                          setDraftName(profile.driverName);
                          setEditingName(false);
                        }
                      }}
                      maxLength={32}
                      className="rounded-lg border border-sky-500/60 bg-[#0B1117] px-2.5 py-1 text-sm font-semibold text-white outline-none focus:border-sky-400"
                    />
                    <button
                      type="button"
                      onClick={handleSaveName}
                      aria-label="Enregistrer le nom"
                      className="rounded-lg bg-sky-600 p-1.5 text-white hover:bg-sky-500"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <h2 className="font-display text-xl font-bold text-white">
                      {profile.driverName}
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftName(profile.driverName);
                        setEditingName(true);
                      }}
                      aria-label="Modifier le nom du conducteur"
                      className="rounded-lg border border-slate-700 bg-slate-800/70 p-1 text-slate-300 hover:bg-slate-700 hover:text-white"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
                <span
                  className="rounded-md px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white"
                  style={{ backgroundColor: xpInfo.currentRank.badgeColor }}
                >
                  Grade {xpInfo.currentRank.level} · {xpInfo.currentRank.title}
                </span>
              </div>
              <p className="text-xs text-slate-400">{xpInfo.currentRank.description}</p>

              {/* Barre d'XP */}
              <div className="mt-2 max-w-sm">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-mono-tabular font-semibold text-sky-300">
                    {profile.xp} XP
                  </span>
                  <span className="text-slate-400">
                    {xpInfo.nextRank
                      ? `${xpInfo.xpToNext} XP avant ${xpInfo.nextRank.title}`
                      : 'Grade maximal atteint'}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${xpInfo.progressPct}%`,
                      backgroundColor: xpInfo.currentRank.badgeColor,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Capital Sécurité & Stats */}
          <div className="flex flex-wrap items-center gap-4">
            <div className="min-w-[210px] rounded-xl border border-slate-800 bg-[#0B1117] px-4 py-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                  {profile.safetyPoints <= 3 ? (
                    <ShieldAlert className="h-4 w-4 text-red-400" />
                  ) : (
                    <Shield className="h-4 w-4 text-emerald-400" />
                  )}
                  Capital Sécurité
                </span>
                <span className={`font-mono-tabular text-sm font-extrabold ${safetyTextClass}`}>
                  {profile.safetyPoints} / {MAX_SAFETY_POINTS}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-12 gap-1" aria-label={`Capital sécurité ${profile.safetyPoints} sur ${MAX_SAFETY_POINTS}`}>
                {Array.from({ length: MAX_SAFETY_POINTS }).map((_, idx) => (
                  <span
                    key={idx}
                    className={`h-2.5 rounded-sm transition-colors ${
                      idx < profile.safetyPoints ? safetyColorClass : 'bg-slate-800'
                    }`}
                  />
                ))}
              </div>
              <div className="mt-1.5 text-[10px] text-slate-400">
                {safetyPct === 0
                  ? 'Services bloqués · Recyclage obligatoire'
                  : profile.safetyPoints <= 4
                    ? 'Alerte sécurité · Conduite irréprochable requise'
                    : 'Dossier réglementaire conforme'}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-slate-800 bg-[#0B1117] px-3 py-2.5">
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Services</div>
                <div className="mt-0.5 font-mono-tabular text-base font-bold text-white">
                  {completedCount}/{CAREER_MISSIONS.length}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#0B1117] px-3 py-2.5">
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Distance</div>
                <div className="mt-0.5 font-mono-tabular text-base font-bold text-sky-300">
                  {profile.totalDistanceKm.toFixed(1)}
                </div>
                <div className="text-[9px] text-slate-500">km</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#0B1117] px-3 py-2.5">
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Lignes</div>
                <div className="mt-1 flex items-center justify-center gap-1">
                  <span className="rounded bg-[#0066CC] px-1.5 py-0.5 text-[10px] font-bold text-white">
                    T9
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      profile.unlockedLines.includes('T14')
                        ? 'bg-[#00A88F] text-white'
                        : 'bg-slate-800 text-slate-500'
                    }`}
                  >
                    T14
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Barre des grades + actions dossier */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {CAREER_RANKS.map((r) => {
              const reached = profile.xp >= r.minXp;
              return (
                <span
                  key={r.level}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
                    reached
                      ? 'border-slate-600 bg-slate-800 text-slate-100'
                      : 'border-slate-800/80 bg-[#0B1117] text-slate-500'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: reached ? r.badgeColor : '#334155' }}
                  />
                  {r.level}. {r.title}
                </span>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {profile.history.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                <History className="h-3.5 w-3.5" />
                {showHistory ? 'Masquer l’historique' : `Historique (${profile.history.length})`}
              </button>
            )}
            {confirmReset ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onResetProfile();
                    setConfirmReset(false);
                  }}
                  className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-red-500"
                >
                  Confirmer RAZ
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                >
                  Annuler
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-transparent px-2.5 py-1.5 text-xs text-slate-400 hover:border-slate-700 hover:text-slate-200"
              >
                <RotateCcw className="h-3 w-3" />
                Réinitialiser
              </button>
            )}
          </div>
        </div>

        {/* Historique compact */}
        {showHistory && profile.history.length > 0 && (
          <div className="mt-3 overflow-x-auto rounded-xl border border-slate-800 bg-[#0B1117]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wide text-slate-400">
                  <th className="px-3 py-2">Service</th>
                  <th className="px-3 py-2">Ligne</th>
                  <th className="px-3 py-2">Score</th>
                  <th className="px-3 py-2">Rang</th>
                  <th className="px-3 py-2">XP</th>
                  <th className="px-3 py-2">Sécurité</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {profile.history.map((h) => (
                  <tr key={h.id} className="text-slate-200">
                    <td className="px-3 py-2 font-medium">
                      {h.missionCode} · {h.missionTitle}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
                        style={{
                          backgroundColor: h.lineId === 'T14' ? '#00A88F' : '#0066CC',
                        }}
                      >
                        {h.lineId}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono-tabular font-bold">{h.score}/100</td>
                    <td className="px-3 py-2 font-bold">{h.grade}</td>
                    <td className="px-3 py-2 font-mono-tabular text-sky-300">+{h.xpEarned}</td>
                    <td
                      className={`px-3 py-2 font-mono-tabular font-semibold ${
                        h.safetyDelta > 0
                          ? 'text-emerald-300'
                          : h.safetyDelta < 0
                            ? 'text-red-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {h.safetyDelta > 0 ? `+${h.safetyDelta}` : h.safetyDelta} pt
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Bloc Recyclage obligatoire si Capital Sécurité == 0 */}
      {(profile.recyclageRequired || profile.safetyPoints <= 0) && (
        <section className="rounded-2xl border-2 border-red-500/70 bg-red-950/35 p-5 shadow-lg">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide text-red-200">
                <AlertTriangle className="h-5 w-5 text-red-400" />
                Suspension des services commerciaux · Capital Sécurité à 0
              </div>
              <h3 className="font-display text-lg font-bold text-white">
                {RECYCLING_MISSION.code} · {RECYCLING_MISSION.title}
              </h3>
              <p className="max-w-2xl text-xs text-red-100/90">
                {RECYCLING_MISSION.briefingNote}
              </p>
              <div className="flex flex-wrap gap-3 pt-1 text-[11px] text-red-200/90">
                {RECYCLING_MISSION.objectives.map((obj) => (
                  <span key={obj} className="inline-flex items-center gap-1">
                    <UserCheck className="h-3.5 w-3.5 text-red-300" />
                    {obj}
                  </span>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onStartMission(RECYCLING_MISSION)}
              className="flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-xl bg-red-600 px-5 py-3 text-sm font-bold text-white shadow hover:bg-red-500"
            >
              <Play className="h-4 w-4 fill-current" />
              Lancer le service de recyclage
            </button>
          </div>
        </section>
      )}

      {/* Planning de services */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-white">
              Planning des services (8 à 15 min par niveau)
            </h3>
            <p className="text-xs text-slate-400">
              Progression réaliste entre sorties dépôt, terminus provisoires T9 et voie unique T14.
            </p>
          </div>
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-[#121B25] p-1">
            {(['ALL', 'T9', 'T14'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setLineFilter(tab)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  lineFilter === tab
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {tab === 'ALL' ? 'Toutes' : tab}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredMissions.map((mission) => {
            const unlocked = isMissionUnlocked(mission, profile);
            const completed = profile.completedMissionIds.includes(mission.id);
            const bestScore = profile.bestScores[mission.id];
            const bestGrade = profile.bestGrades[mission.id];
            const lineColor = mission.lineId === 'T14' ? '#00A88F' : '#0066CC';

            return (
              <article
                key={mission.id}
                className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                  !unlocked
                    ? 'border-slate-800/70 bg-[#0F1620]/70 opacity-75'
                    : completed
                      ? 'border-emerald-500/40 bg-[#121B25]'
                      : 'border-slate-700 bg-[#121B25] hover:border-sky-500/60'
                }`}
              >
                <div className="space-y-3">
                  {/* Header row */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="rounded px-2 py-0.5 font-display text-xs font-bold text-white"
                        style={{ backgroundColor: lineColor }}
                      >
                        {mission.code}
                      </span>
                      <span className="rounded border border-slate-700 bg-[#0B1117] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                        {mission.difficulty}
                      </span>
                      {mission.startType === 'DEPOT' && (
                        <span className="rounded border border-sky-500/45 bg-sky-950/55 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                          Dépôt · Check-list
                        </span>
                      )}
                      {mission.startType === 'RELIEF' && (
                        <span className="rounded border border-indigo-400/45 bg-indigo-950/55 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                          Relève à quai
                        </span>
                      )}
                      {mission.isProvisionalTerminus && (
                        <span className="rounded border border-amber-500/40 bg-amber-950/50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                          Terminus prov.
                        </span>
                      )}
                      {mission.unlocksLine && (
                        <span className="rounded border border-teal-500/50 bg-teal-950/60 px-1.5 py-0.5 text-[10px] font-bold text-teal-200">
                          Débloque {mission.unlocksLine}
                        </span>
                      )}
                    </div>

                    {completed && bestGrade ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/50 bg-emerald-500/15 px-2 py-0.5 font-mono-tabular text-[11px] font-bold text-emerald-300">
                        <Trophy className="h-3 w-3" />
                        {bestGrade} · {bestScore}/100
                      </span>
                    ) : !unlocked ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                        <Lock className="h-3.5 w-3.5" />
                        Verrouillé
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-300">
                        <Award className="h-3.5 w-3.5" />+{mission.xpReward} XP
                      </span>
                    )}
                  </div>

                  {/* Title & route */}
                  <div>
                    <h4 className="font-display text-base font-bold text-white">
                      {mission.title}
                    </h4>
                    <p className="mt-0.5 text-xs font-medium text-sky-200/90">
                      {mission.startStationName} → {mission.targetTerminusName}
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                      {mission.briefingNote}
                    </p>
                  </div>

                  {/* Meta badges */}
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                    <span className="inline-flex items-center gap-1 font-mono-tabular">
                      <Clock className="h-3.5 w-3.5 text-slate-400" />
                      {mission.clockLabel} · ~{mission.estimatedMinutes} min
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <WeatherMiniIcon mode={mission.weatherMode} />
                      {mission.weatherLabel}
                    </span>
                  </div>

                  {/* Objectives */}
                  <ul className="space-y-1 border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-300">
                    {mission.objectives.map((obj) => (
                      <li key={obj} className="flex items-start gap-1.5">
                        <CheckCircle2
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            completed ? 'text-emerald-400' : 'text-slate-500'
                          }`}
                        />
                        <span>{obj}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Action */}
                <div className="mt-4">
                  <button
                    type="button"
                    disabled={!unlocked}
                    onClick={() => onStartMission(mission)}
                    className={`flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                      unlocked
                        ? 'text-white hover:brightness-110'
                        : 'cursor-not-allowed border border-slate-800 bg-slate-900 text-slate-500'
                    }`}
                    style={unlocked ? { backgroundColor: lineColor } : undefined}
                  >
                    {unlocked ? (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" />
                        {completed ? 'Refaire ce service' : 'Prendre ce service'}
                      </>
                    ) : (
                      <>
                        <Lock className="h-3.5 w-3.5" />
                        {profile.recyclageRequired || profile.safetyPoints <= 0
                          ? 'Recyclage sécurité requis'
                          : 'Terminez le service précédent'}
                      </>
                    )}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
