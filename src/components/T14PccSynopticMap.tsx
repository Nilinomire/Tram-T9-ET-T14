import React from 'react';
import {
  T14_CHESSY_BRANCH_LEN_M,
  T14_CHESSY_STATION_STOPS,
  T14_COUILLY_LOOP_M,
  T14_CRECY_BRANCH_LEN_M,
  T14_CRECY_STATION_STOPS,
  type EsblyHubSnapshot,
  type T14BranchTramState,
} from '../sim/t14HubLogic';
import type { SimulationSnapshot } from '../sim/types';

interface T14PccSynopticMapProps {
  snapshot: SimulationSnapshot;
  selectedStationId: string | null;
  onSelectStation: (stationId: string) => void;
}

const W = 1320;
const H = 310;

// Esbly 3-track / 2-platform central hub coordinates
const ESBLY_X0 = 148;
const ESBLY_X1 = 306;
const Y_V1 = 104; // MLV–Chessy alternating track A (top outer)
const Y_V2 = 152; // Crécy monorail (center, flanked by Q1 & Q2)
const Y_V3 = 200; // MLV–Chessy alternating track B (bottom outer)

const BRANCH_START_X = 430;
const BRANCH_END_X = 1236;

// Upper branch: Crécy-la-Chapelle (single track + Couilly passing loop)
const Y_CRECY = 76;
// Lower branch: Marne-la-Vallée – Chessy (double track)
const Y_MLV_OUT = 216;
const Y_MLV_IN = 246;

function distToBranchX(distM: number, maxLen: number): number {
  const frac = Math.max(0, Math.min(1, distM / maxLen));
  return BRANCH_START_X + frac * (BRANCH_END_X - BRANCH_START_X);
}

export const T14PccSynopticMap: React.FC<T14PccSynopticMapProps> = ({
  snapshot,
  selectedStationId,
  onSelectStation,
}) => {
  const hub: EsblyHubSnapshot = snapshot.esblyHub ?? {
    v1Occupied: false,
    v2Occupied: false,
    v3Occupied: false,
    nextMlvTrack: 1,
    mlvEntrySwitchTarget: 1,
    crecySwitchAligned: true,
    lastAssignedTrackByBranch: { CRECY: 2, CHESSY: 1 },
  };
  const branchTrams: T14BranchTramState[] = snapshot.t14BranchTrams ?? [];
  const missionCode = snapshot.t14MissionCode ?? 'T14-A';
  const playerBranch: 'CRECY' | 'CHESSY' = missionCode === 'T14-B' ? 'CHESSY' : 'CRECY';
  const activeRouteIds = new Set(snapshot.stations.map((s) => s.id));

  // Couilly passing loop position
  const couillyX = distToBranchX(T14_COUILLY_LOOP_M, T14_CRECY_BRANCH_LEN_M);

  // Player tram live position along active branch
  const playerDistFromEsbly = Math.max(
    0,
    Math.min(
      playerBranch === 'CRECY' ? T14_CRECY_BRANCH_LEN_M : T14_CHESSY_BRANCH_LEN_M,
      snapshot.tram.s
    )
  );
  const playerX =
    playerDistFromEsbly <= 35
      ? (ESBLY_X0 + ESBLY_X1) * 0.5
      : distToBranchX(
          playerDistFromEsbly,
          playerBranch === 'CRECY' ? T14_CRECY_BRANCH_LEN_M : T14_CHESSY_BRANCH_LEN_M
        );
  const playerY =
    playerDistFromEsbly <= 35
      ? playerBranch === 'CRECY'
        ? Y_V2
        : Y_V1
      : playerBranch === 'CRECY'
        ? Y_CRECY
        : snapshot.direction === 'SOUTHBOUND'
          ? Y_MLV_OUT
          : Y_MLV_IN;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-300">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-semibold text-teal-300">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-teal-400" />
            Branche Crécy (25 kV · Voie unique + évitement Couilly)
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-sky-300">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-sky-400" />
            Branche Marne-la-Vallée – Chessy (750 V · Double voie)
          </span>
          <span className="inline-flex items-center gap-1.5 text-amber-200">
            <span className="inline-block h-2.5 w-2.5 rounded-full border border-amber-300 bg-cyan-400" />
            Votre rame ({missionCode})
          </span>
        </div>
        <span className="rounded border border-teal-500/40 bg-teal-950/50 px-2 py-0.5 font-mono text-[10px] text-teal-200">
          Esbly · Prochaine réception MLV : Voie {hub.nextMlvTrack} · Crécy : Voie 2
        </span>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-800/90 bg-[#080F18] p-1">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-[270px] w-full min-w-[980px] select-none"
          role="img"
          aria-label="Schéma complet en Y de la ligne T14 avec pôle d'aiguillages d'Esbly à 3 voies et 2 quais"
        >
          {/* Background zone labels */}
          <rect x={14} y={18} width={108} height={272} rx={8} fill="#0F172A" stroke="#334155" strokeDasharray="4 3" />
          <text x={68} y={140} fill="#94A3B8" fontSize="10" fontWeight="700" textAnchor="middle">
            TRANSILIEN
          </text>
          <text x={68} y={156} fill="#38BDF8" fontSize="12" fontWeight="800" textAnchor="middle">
            LIGNE P
          </text>
          <text x={68} y={173} fill="#64748B" fontSize="9" textAnchor="middle">
            Paris-Est ↔ Meaux
          </text>
          <line x1={38} y1={186} x2={98} y2={186} stroke="#475569" strokeWidth={2} />
          <line x1={38} y1={194} x2={98} y2={194} stroke="#475569" strokeWidth={2} />

          {/* Esbly 3-Track / 2-Platform Hub Frame */}
          <rect
            x={ESBLY_X0 - 16}
            y={58}
            width={ESBLY_X1 - ESBLY_X0 + 32}
            height={186}
            rx={10}
            fill="#0D1F33"
            stroke="#00A88F"
            strokeWidth={1.6}
          />
          <text
            x={(ESBLY_X0 + ESBLY_X1) * 0.5}
            y={46}
            fill="#2DD4BF"
            fontSize="12"
            fontWeight="800"
            textAnchor="middle"
          >
            PÔLE ESBLY · 3 VOIES / 2 QUAIS
          </text>

          {/* Island Platform 1 (between V1 & V2) */}
          <rect
            x={ESBLY_X0 + 6}
            y={Y_V1 + 11}
            width={ESBLY_X1 - ESBLY_X0 - 12}
            height={26}
            rx={4}
            fill="#334155"
            stroke="#EAB308"
            strokeWidth={1.2}
          />
          <text x={(ESBLY_X0 + ESBLY_X1) * 0.5} y={Y_V1 + 27} fill="#F8FAFC" fontSize="9" fontWeight="700" textAnchor="middle">
            QUAI 1 · V1 MLV ↔ V2 CRÉCY
          </text>

          {/* Island Platform 2 (between V2 & V3) */}
          <rect
            x={ESBLY_X0 + 6}
            y={Y_V2 + 11}
            width={ESBLY_X1 - ESBLY_X0 - 12}
            height={26}
            rx={4}
            fill="#334155"
            stroke="#EAB308"
            strokeWidth={1.2}
          />
          <text x={(ESBLY_X0 + ESBLY_X1) * 0.5} y={Y_V2 + 27} fill="#F8FAFC" fontSize="9" fontWeight="700" textAnchor="middle">
            QUAI 2 · V2 CRÉCY ↔ V3 MLV
          </text>

          {/* Esbly 3 parallel tracks */}
          {[
            { y: Y_V1, label: 'V1 (MLV)', occ: hub.v1Occupied, color: '#38BDF8' },
            { y: Y_V2, label: 'V2 (CRÉCY)', occ: hub.v2Occupied, color: '#2DD4BF' },
            { y: Y_V3, label: 'V3 (MLV)', occ: hub.v3Occupied, color: '#38BDF8' },
          ].map((tr) => (
            <g key={tr.label}>
              <line
                x1={ESBLY_X0}
                y1={tr.y}
                x2={ESBLY_X1}
                y2={tr.y}
                stroke={tr.occ ? '#FBBF24' : tr.color}
                strokeWidth={tr.occ ? 5.5 : 3.5}
              />
              <text
                x={ESBLY_X0 - 22}
                y={tr.y + 4}
                fill={tr.occ ? '#FDE047' : '#CBD5E1'}
                fontSize="8.5"
                fontWeight="700"
                textAnchor="end"
              >
                {tr.label}
              </text>
            </g>
          ))}

          {/* Switch throat: Crécy monorail convergence (V1/V2/V3 -> single track Y_CRECY) */}
          <path d={`M ${ESBLY_X1} ${Y_V2} C 365 ${Y_V2}, 372 ${Y_CRECY}, ${BRANCH_START_X} ${Y_CRECY}`} fill="none" stroke="#2DD4BF" strokeWidth={3.5} />
          <path d={`M ${ESBLY_X1} ${Y_V1} C 360 ${Y_V1}, 374 ${Y_CRECY}, ${BRANCH_START_X} ${Y_CRECY}`} fill="none" stroke="#1E4B5A" strokeWidth={2} strokeDasharray="5 3" />
          <circle cx={380} cy={112} r={4} fill="#2DD4BF" />

          {/* Switch throat: MLV X-crossover fan connecting V1 & V3 to double-track MLV */}
          <path
            d={`M ${ESBLY_X1} ${Y_V1} C 368 ${Y_V1}, 368 ${Y_MLV_OUT}, ${BRANCH_START_X} ${Y_MLV_OUT}`}
            fill="none"
            stroke={hub.nextMlvTrack === 1 ? '#38BDF8' : '#1E3A5F'}
            strokeWidth={hub.nextMlvTrack === 1 ? 3.5 : 2.2}
          />
          <path
            d={`M ${ESBLY_X1} ${Y_V3} C 365 ${Y_V3}, 375 ${Y_MLV_IN}, ${BRANCH_START_X} ${Y_MLV_IN}`}
            fill="none"
            stroke={hub.nextMlvTrack === 3 ? '#38BDF8' : '#1E3A5F'}
            strokeWidth={hub.nextMlvTrack === 3 ? 3.5 : 2.2}
          />
          {/* X-crossover diagonals */}
          <line
            x1={ESBLY_X1 + 10}
            y1={Y_V1 + 8}
            x2={BRANCH_START_X - 18}
            y2={Y_MLV_IN - 4}
            stroke={hub.nextMlvTrack === 1 ? '#5EEAD4' : '#334155'}
            strokeWidth={2}
            strokeDasharray="4 2"
          />
          <line
            x1={ESBLY_X1 + 10}
            y1={Y_V3 + 2}
            x2={BRANCH_START_X - 18}
            y2={Y_MLV_OUT + 2}
            stroke={hub.nextMlvTrack === 3 ? '#5EEAD4' : '#334155'}
            strokeWidth={2}
            strokeDasharray="4 2"
          />
          <text x={368} y={266} fill="#7DD3FC" fontSize="8.5" fontWeight="700" textAnchor="middle">
            AIGUILLAGES EN X (V1 ↔ V3)
          </text>

          {/* Upper Branch Rail: Crécy (single track + Couilly passing loop) */}
          <line x1={BRANCH_START_X} y1={Y_CRECY} x2={BRANCH_END_X} y2={Y_CRECY} stroke="#00A88F" strokeWidth={4} />
          {/* Couilly Passing Loop */}
          <path
            d={`M ${couillyX - 46} ${Y_CRECY} L ${couillyX - 28} ${Y_CRECY - 22} L ${couillyX + 28} ${Y_CRECY - 22} L ${couillyX + 46} ${Y_CRECY}`}
            fill="none"
            stroke="#5EEAD4"
            strokeWidth={2.5}
          />
          <text x={couillyX} y={Y_CRECY - 29} fill="#5EEAD4" fontSize="8.5" fontWeight="700" textAnchor="middle">
            Voie d’évitement (croisement)
          </text>
          <text x={BRANCH_START_X + 6} y={26} fill="#2DD4BF" fontSize="10.5" fontWeight="800">
            BRANCHE NORD-EST · 25 kV · ESBLY ↔ CRÉCY-LA-CHAPELLE (9,9 km)
          </text>

          {/* Lower Branch Rails: Marne-la-Vallée – Chessy (double track) */}
          <line x1={BRANCH_START_X} y1={Y_MLV_OUT} x2={BRANCH_END_X} y2={Y_MLV_OUT} stroke="#38BDF8" strokeWidth={3.5} />
          <line x1={BRANCH_START_X} y1={Y_MLV_IN} x2={BRANCH_END_X} y2={Y_MLV_IN} stroke="#818CF8" strokeWidth={3.5} />
          <text x={BRANCH_START_X + 6} y={292} fill="#7DD3FC" fontSize="10.5" fontWeight="800">
            BRANCHE SUD-OUEST · 750 V · ESBLY ↔ MARNE-LA-VALLÉE – CHESSY (9,0 km)
          </text>

          {/* Crécy branch stations */}
          {T14_CRECY_STATION_STOPS.filter((s) => s.id !== 'esbly').map((st) => {
            const x = distToBranchX(st.distanceM, T14_CRECY_BRANCH_LEN_M);
            const selectable = activeRouteIds.has(st.id);
            const selected = selectedStationId === st.id;
            return (
              <g
                key={st.id}
                onClick={() => selectable && onSelectStation(st.id)}
                style={{ cursor: selectable ? 'pointer' : 'default' }}
              >
                <circle
                  cx={x}
                  cy={Y_CRECY}
                  r={selected ? 8 : 6}
                  fill={selected ? '#FDE047' : '#0F172A'}
                  stroke="#2DD4BF"
                  strokeWidth={2.5}
                />
                <text x={x} y={Y_CRECY + 20} fill="#E2E8F0" fontSize="9.5" fontWeight="700" textAnchor="middle">
                  {st.name}
                </text>
              </g>
            );
          })}

          {/* MLV–Chessy branch stations */}
          {T14_CHESSY_STATION_STOPS.filter((s) => s.id !== 'esbly').map((st) => {
            const x = distToBranchX(st.distanceM, T14_CHESSY_BRANCH_LEN_M);
            const selectable = activeRouteIds.has(st.id);
            const selected = selectedStationId === st.id;
            return (
              <g
                key={st.id}
                onClick={() => selectable && onSelectStation(st.id)}
                style={{ cursor: selectable ? 'pointer' : 'default' }}
              >
                <circle
                  cx={x}
                  cy={(Y_MLV_OUT + Y_MLV_IN) * 0.5}
                  r={selected ? 8 : 6}
                  fill={selected ? '#FDE047' : '#0F172A'}
                  stroke="#38BDF8"
                  strokeWidth={2.5}
                />
                <text x={x} y={Y_MLV_OUT - 16} fill="#E2E8F0" fontSize="9.5" fontWeight="700" textAnchor="middle">
                  {st.name.replace('Marne-la-Vallée – ', 'MLV – ')}
                </text>
              </g>
            );
          })}

          {/* Live AI Trams on BOTH branches simultaneously */}
          {branchTrams.map((tr) => {
            const isCrecy = tr.branch === 'CRECY';
            const atHub = tr.distanceFromEsblyM <= 35;
            const maxLen = isCrecy ? T14_CRECY_BRANCH_LEN_M : T14_CHESSY_BRANCH_LEN_M;
            const tx = atHub
              ? (ESBLY_X0 + ESBLY_X1) * 0.5 + (tr.esblyTrack === 1 ? -28 : tr.esblyTrack === 3 ? 28 : 0)
              : distToBranchX(tr.distanceFromEsblyM, maxLen);
            const ty = atHub
              ? tr.esblyTrack === 1
                ? Y_V1
                : tr.esblyTrack === 3
                  ? Y_V3
                  : Y_V2
              : isCrecy
                ? tr.loopSide === 'LOOP'
                  ? Y_CRECY - 22
                  : Y_CRECY
                : tr.direction === 'TO_TERMINUS'
                  ? Y_MLV_OUT
                  : Y_MLV_IN;
            const fill = isCrecy ? '#14B8A6' : '#3B82F6';
            const arrow = tr.direction === 'TO_TERMINUS' ? '▶' : '◀';
            return (
              <g key={tr.id}>
                <rect x={tx - 16} y={ty - 8} width={32} height={16} rx={4} fill={fill} stroke="#F8FAFC" strokeWidth={1.3} />
                <text x={tx} y={ty + 3} fill="#FFFFFF" fontSize="7.5" fontWeight="800" textAnchor="middle">
                  {arrow} {tr.ramId.slice(-3)}
                </text>
              </g>
            );
          })}

          {/* Player tram marker */}
          <g>
            <circle cx={playerX} cy={playerY} r={14} fill="rgba(34, 211, 238, 0.25)" stroke="#FDE047" strokeWidth={2.2} />
            <rect x={playerX - 18} y={playerY - 9} width={36} height={18} rx={4} fill="#06B6D4" stroke="#FEF08A" strokeWidth={1.8} />
            <text x={playerX} y={playerY + 3.5} fill="#042227" fontSize="8" fontWeight="900" textAnchor="middle">
              MOI
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
};
