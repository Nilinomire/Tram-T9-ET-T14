import React from 'react';
import { RotateCcw, Play, Home } from 'lucide-react';
import { SimulationSnapshot } from '../sim/types';

interface MissionSummaryModalProps {
  snapshot: SimulationSnapshot;
  isPause: boolean;
  onResume?: () => void;
  onRestart: () => void;
  onBackToMenu: () => void;
}

export const MissionSummaryModal: React.FC<MissionSummaryModalProps> = ({
  snapshot,
  isPause,
  onResume,
  onRestart,
  onBackToMenu,
}) => {
  const { telemetry } = snapshot;

  const mins = Math.floor(telemetry.elapsedRunSec / 60);
  const secs = Math.floor(telemetry.elapsedRunSec % 60);
  const avgStopErrorM =
    telemetry.precisionStopsCount > 0
      ? telemetry.stopErrorSumM / telemetry.precisionStopsCount
      : null;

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
            <span             className="rounded px-2.5 py-1 font-display text-sm font-bold text-white"
            style={{ backgroundColor: snapshot.lineColorHex ?? '#0066CC' }}>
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
    </div>
  );
};
