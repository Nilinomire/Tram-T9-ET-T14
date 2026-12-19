import React from 'react';
import { DoorOpenMode, DoorSide, DoorState } from '../sim/types';

interface DoorSynopticPanelProps {
  doorState: DoorState;
  openSide: DoorSide | 'BOTH' | null;
  authorizedSide?: DoorSide | 'BOTH' | null;
  doorOpenMode?: DoorOpenMode;
  doorAutoCloseEnabled?: boolean;
  doorsLocked?: boolean;
  doorLeftOpenings: number[]; // 6 values 0..1
  doorRightOpenings: number[]; // 6 values 0..1
  doorLeftStates?: DoorState[];
  doorRightStates?: DoorState[];
  doorLeftRequests?: boolean[];
  doorRightRequests?: boolean[];
  isolatedLeftDoors?: boolean[];
  isolatedRightDoors?: boolean[];
  platformSideHint?: DoorSide | null;
  blockedDoorIndex?: number | null;
  blockedDoorSide?: DoorSide | null;
  isDualis?: boolean;
}

type LeafVisualStatus = 'CLOSED' | 'OPENING' | 'OPEN' | 'CLOSING' | 'BLOCKED' | 'ISOLATED';

function getLeafStatus(progress: number, leafState: DoorState): LeafVisualStatus {
  if (leafState === 'CLOSING') return 'CLOSING';
  if (leafState === 'OPENING') return 'OPENING';
  if (leafState === 'OPEN' || progress >= 0.92) return 'OPEN';
  if (leafState === 'CLOSED' && progress <= 0.04) return 'CLOSED';
  return progress > 0.5 ? 'OPEN' : 'CLOSED';
}

export const DoorSynopticPanel: React.FC<DoorSynopticPanelProps> = React.memo(({
  doorState,
  openSide,
  authorizedSide = null,
  doorOpenMode = 'AUTO',
  doorAutoCloseEnabled = false,
  doorsLocked = true,
  doorLeftOpenings,
  doorRightOpenings,
  doorLeftStates,
  doorRightStates,
  doorLeftRequests,
  doorRightRequests,
  isolatedLeftDoors,
  isolatedRightDoors,
  platformSideHint,
  blockedDoorIndex = null,
  blockedDoorSide = null,
  isDualis,
}) => {
  // Citadis Dualis (4 doors), Citadis 405 (6 doors), or Metro MF 77 (5 cars x 3 doors = 15 doors)
  const isM7 = doorLeftOpenings.length === 15;
  const is4Doors = doorLeftOpenings.length === 4;
  const useDualisStyle = isDualis ?? is4Doors;
  const doorXs = isM7
    ? Array.from({ length: 15 }, (_, idx) => 28 + idx * 13.4)
    : is4Doors
      ? [52, 98, 144, 190]
      : [48, 74, 102, 130, 158, 184];
  const doorCount = isM7 ? 15 : is4Doors ? 4 : 6;
  const hasBlocked = blockedDoorIndex !== null && blockedDoorSide !== null;
  const blockedDoorLabel = hasBlocked
    ? `${blockedDoorSide === 'LEFT' ? 'G' : 'D'}${doorCount - blockedDoorIndex!}`
    : null;
  const activeSideRef = openSide ?? authorizedSide;
  const sideLabelFull =
    activeSideRef === 'BOTH' ? 'G + D' : activeSideRef === 'LEFT' ? 'GAUCHE' : 'DROITE';
  const sideLabelShort =
    activeSideRef === 'BOTH' ? 'G+D' : activeSideRef === 'LEFT' ? 'G' : 'D';

  const globalLabel = hasBlocked
    ? `PORTE ${blockedDoorLabel} BLOQUÉE`
    : doorState === 'CLOSED'
      ? doorsLocked
        ? 'VERROUILLÉES'
        : authorizedSide !== null
          ? `AUTOR. (${sideLabelShort})`
          : 'NON VERROU.'
      : doorState === 'OPEN'
        ? `OUVERTES (${sideLabelFull})`
        : doorState === 'OPENING'
          ? `OUVERTURE (${sideLabelShort})`
          : `FERMETURE (${sideLabelShort})`;

  const globalColor = hasBlocked
    ? 'text-orange-400 animate-pulse'
    : doorState === 'CLOSED'
      ? doorsLocked
        ? 'text-red-400'
        : authorizedSide !== null
          ? 'text-sky-300'
          : 'text-amber-300'
      : doorState === 'OPEN'
        ? 'text-emerald-400'
        : 'text-yellow-300';

  const hasIsolated =
    Boolean(isolatedLeftDoors?.some(Boolean)) || Boolean(isolatedRightDoors?.some(Boolean));

  const renderDoorLeaf = (
    cx: number,
    isLeftSide: boolean,
    progress: number,
    idx: number
  ) => {
    const isIsolated = isLeftSide
      ? Boolean(isolatedLeftDoors?.[idx])
      : Boolean(isolatedRightDoors?.[idx]);
    const isThisBlocked =
      hasBlocked &&
      blockedDoorIndex === idx &&
      ((isLeftSide && blockedDoorSide === 'LEFT') || (!isLeftSide && blockedDoorSide === 'RIGHT'));

    const leafDoorState: DoorState =
      (isLeftSide ? doorLeftStates?.[idx] : doorRightStates?.[idx]) ?? doorState;
    const isRequested = isLeftSide
      ? Boolean(doorLeftRequests?.[idx])
      : Boolean(doorRightRequests?.[idx]);
    const sideAuthorized =
      authorizedSide === 'BOTH' ||
      (isLeftSide ? authorizedSide === 'LEFT' : authorizedSide === 'RIGHT');

    const status: LeafVisualStatus = isIsolated
      ? 'ISOLATED'
      : isThisBlocked
        ? 'BLOCKED'
        : getLeafStatus(progress, leafDoorState);
    // Top edge of car = Left side (y = 22), Bottom edge of car = Right side (y = 54)
    const wallY = isLeftSide ? 22 : 54;
    const outDir = isLeftSide ? -1 : 1;
    const effectiveProgress = isIsolated ? 0 : progress;
    const slideOut = effectiveProgress * 7.5; // projects outside body when open
    const gapHalf = effectiveProgress * 5.2; // horizontal sliding split of double leaves

    let leafFill = '#DC2626';
    let leafStroke = '#FCA5A5';
    if (status === 'ISOLATED') {
      leafFill = '#334155';
      leafStroke = '#94A3B8';
    } else if (status === 'BLOCKED') {
      leafFill = '#F97316';
      leafStroke = '#FFEDD5';
    } else if (status === 'OPENING' || status === 'CLOSING') {
      leafFill = '#EAB308';
      leafStroke = '#FEF08A';
    } else if (status === 'OPEN') {
      leafFill = '#22C55E';
      leafStroke = '#86EFAC';
    } else if (!doorsLocked && (sideAuthorized || authorizedSide === null)) {
      leafFill = '#D97706';
      leafStroke = '#FDE68A';
    }

    const doorNum = doorCount - idx; // Front door = 1, rear door = 4 / 6 / 15
    const leafW = isM7 ? 3.2 : 5.2;
    const leafHalf = isM7 ? 3.4 : 5.5;
    const leafGap = isM7 ? 0.2 : 0.3;
    const showLabel = !isM7 || doorNum === 1 || doorNum === 15 || doorNum % 3 === 1;

    return (
      <g key={`${isLeftSide ? 'L' : 'R'}-${idx}`}>
        {/* Open doorway void highlight when partially/fully open */}
        {effectiveProgress > 0.05 && (
          <rect
            x={cx - leafHalf}
            y={wallY - 2}
            width={leafHalf * 2}
            height={4}
            rx={1}
            fill={status === 'BLOCKED' ? '#F97316' : status === 'OPEN' ? '#22C55E' : '#EAB308'}
            opacity={0.85}
          />
        )}

        {/* Left & Right sliding door leaves */}
        <rect
          x={cx - leafHalf - gapHalf * (isM7 ? 0.55 : 1)}
          y={wallY - 2 + outDir * slideOut}
          width={leafW}
          height={4}
          rx={isM7 ? 0.7 : 1}
          fill={leafFill}
          stroke={leafStroke}
          strokeWidth={isM7 ? 0.7 : 0.9}
        />
        <rect
          x={cx + leafGap + gapHalf * (isM7 ? 0.55 : 1)}
          y={wallY - 2 + outDir * slideOut}
          width={leafW}
          height={4}
          rx={isM7 ? 0.7 : 1}
          fill={leafFill}
          stroke={leafStroke}
          strokeWidth={isM7 ? 0.7 : 0.9}
        />

        {/* Passenger button press request indicator (manual mode / reopen) */}
        {isRequested && !isIsolated && (
          <circle
            cx={cx}
            cy={isLeftSide ? wallY - 6 : wallY + 6}
            r={isM7 ? 1.8 : 2.2}
            fill="#38BDF8"
            stroke="#E0F2FE"
            strokeWidth={0.7}
          />
        )}

        {/* Isolated door cross marker */}
        {status === 'ISOLATED' && (
          <path
            d={`M ${cx - leafW} ${wallY - 2} L ${cx + leafW} ${wallY + 2} M ${cx - leafW} ${wallY + 2} L ${cx + leafW} ${wallY - 2}`}
            stroke="#F8FAFC"
            strokeWidth={1.1}
            strokeLinecap="round"
          />
        )}

        {/* Direction chevron while moving */}
        {(status === 'OPENING' || status === 'CLOSING') && (
          <path
            d={
              status === 'OPENING'
                ? isLeftSide
                  ? `M ${cx - 2.6} ${wallY - 9} L ${cx} ${wallY - 12.5} L ${cx + 2.6} ${wallY - 9}`
                  : `M ${cx - 2.6} ${wallY + 9} L ${cx} ${wallY + 12.5} L ${cx + 2.6} ${wallY + 9}`
                : isLeftSide
                  ? `M ${cx - 2.6} ${wallY - 12.5} L ${cx} ${wallY - 9} L ${cx + 2.6} ${wallY - 12.5}`
                  : `M ${cx - 2.6} ${wallY + 12.5} L ${cx} ${wallY + 9} L ${cx + 2.6} ${wallY + 12.5}`
            }
            fill="none"
            stroke="#FDE047"
            strokeWidth={1.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Door index micro label */}
        {showLabel && (
          <text
            x={cx}
            y={isLeftSide ? 31.5 : 48.5}
            fill={status === 'ISOLATED' ? '#64748B' : isRequested ? '#38BDF8' : '#94A3B8'}
            fontSize={isM7 ? '5.6' : '6.5'}
            fontWeight="600"
            fontFamily="JetBrains Mono, monospace"
            textAnchor="middle"
          >
            {isLeftSide ? `G${doorNum}` : `D${doorNum}`}
          </text>
        )}
      </g>
    );
  };

  return (
    <div
      className={`flex w-[280px] sm:w-[292px] flex-col justify-between rounded-xl border px-3 py-2 ${
        useDualisStyle
          ? 'border-[#00A88F]/35 bg-[#0A1724]'
          : 'border-slate-800 bg-[#0D151E]'
      }`}
    >
      {/* Top Status Strip */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <span className="text-[11px] font-semibold text-slate-400">
            PORTES
          </span>
          {useDualisStyle && (
            <span className="rounded bg-[#00A88F]/20 px-1 py-0.5 font-mono-tabular text-[9px] font-bold text-teal-300">
              DUALIS
            </span>
          )}
          <span
            className={`rounded px-1 py-0.5 font-mono-tabular text-[9px] font-bold ${
              doorOpenMode === 'MANUAL'
                ? 'bg-sky-500/20 text-sky-300'
                : 'bg-slate-800 text-slate-300'
            }`}
          >
            {doorOpenMode === 'MANUAL' ? 'MAN.' : 'AUTO'}
          </span>
          <span
            className={`rounded px-1 py-0.5 font-mono-tabular text-[9px] font-bold ${
              doorAutoCloseEnabled
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-slate-800 text-slate-500'
            }`}
          >
            F.{doorAutoCloseEnabled ? 'ON' : 'OFF'}
          </span>
        </div>
        <span className={`font-mono-tabular text-[11px] font-bold ${globalColor}`}>
          {globalLabel}
        </span>
      </div>

      {/* Full 7-Module Citadis 405 Door Schematic */}
      <div className="relative my-0.5 flex items-center justify-center">
        <svg viewBox="0 0 256 76" className="h-[74px] w-[252px]">
          {/* Side Indicators */}
          <text
            x="4"
            y="14"
            fill={
              openSide === 'LEFT' ||
              openSide === 'BOTH' ||
              authorizedSide === 'LEFT' ||
              authorizedSide === 'BOTH' ||
              platformSideHint === 'LEFT'
                ? '#38BDF8'
                : '#64748B'
            }
            fontSize="7.5"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
          >
            GAUCHE
          </text>
          <text
            x="4"
            y="69"
            fill={
              openSide === 'RIGHT' ||
              openSide === 'BOTH' ||
              authorizedSide === 'RIGHT' ||
              authorizedSide === 'BOTH' ||
              platformSideHint === 'RIGHT'
                ? '#38BDF8'
                : '#64748B'
            }
            fontSize="7.5"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
          >
            DROITE
          </text>

          {/* Platform Side Proximity Highlight */}
          {platformSideHint === 'LEFT' && (
            <line
              x1="30"
              y1="8"
              x2="210"
              y2="8"
              stroke="#38BDF8"
              strokeWidth="2"
              strokeDasharray="4 3"
              opacity="0.7"
            />
          )}
          {platformSideHint === 'RIGHT' && (
            <line
              x1="30"
              y1="68"
              x2="210"
              y2="68"
              stroke="#38BDF8"
              strokeWidth="2"
              strokeDasharray="4 3"
              opacity="0.7"
            />
          )}

          {/* Articulated Modules Outline: MF 77 (5 caisses), Citadis Dualis (4 caisses) or Citadis 405 (7 caisses) */}
          {isM7 ? (
            <>
              {[18, 60, 102, 144, 186].map((mx, i) => (
                <rect
                  key={i}
                  x={mx}
                  y={22}
                  width={39}
                  height={32}
                  rx={i === 0 || i === 4 ? 5 : 2}
                  fill={i === 4 ? '#16282A' : '#1A2838'}
                  stroke={i === 4 ? '#F3A4BA' : '#009E73'}
                  strokeWidth={i === 4 ? '1.5' : '1.1'}
                />
              ))}
            </>
          ) : is4Doors ? (
            <>
              {/* Rear Cab */}
              <path
                d="M 14 28 Q 14 22 22 22 L 68 22 L 68 54 L 22 54 Q 14 54 14 48 Z"
                fill="#162230"
                stroke="#475569"
                strokeWidth="1.2"
              />
              {/* 2 Intermediate Modules */}
              {[70, 124].map((mx, i) => (
                <rect
                  key={i}
                  x={mx}
                  y={22}
                  width={52}
                  height={32}
                  rx={2}
                  fill="#1A2838"
                  stroke="#475569"
                  strokeWidth="1.2"
                />
              ))}
              {/* Front Cab (AV ->) with Dualis nose */}
              <path
                d="M 178 22 L 208 22 Q 226 22 232 32 L 232 44 Q 226 54 208 54 L 178 54 Z"
                fill="#162A28"
                stroke="#00A88F"
                strokeWidth="1.5"
              />
            </>
          ) : (
            <>
              {/* Rear Cab */}
              <path
                d="M 14 28 Q 14 22 22 22 L 36 22 L 36 54 L 22 54 Q 14 54 14 48 Z"
                fill="#162230"
                stroke="#475569"
                strokeWidth="1.2"
              />
              {/* 5 Passenger Modules */}
              {[38, 68, 98, 128, 158, 188].slice(0, 5).map((mx, i) => (
                <rect
                  key={i}
                  x={mx}
                  y={22}
                  width={28}
                  height={32}
                  rx={2}
                  fill="#1A2838"
                  stroke="#475569"
                  strokeWidth="1.2"
                />
              ))}
              {/* Front Cab (AV ->) */}
              <path
                d="M 188 22 L 214 22 Q 228 22 232 32 L 232 44 Q 228 54 214 54 L 188 54 Z"
                fill="#1E3046"
                stroke="#0066CC"
                strokeWidth="1.5"
              />
            </>
          )}
          {/* Forward Direction Arrow */}
          <text
            x="240"
            y="40"
            fill={isM7 ? '#F3A4BA' : useDualisStyle ? '#2DD4BF' : '#38BDF8'}
            fontSize="8"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
            dominantBaseline="middle"
          >
            AV▸
          </text>

          {/* 6 Left Doors (G1..G6) & 6 Right Doors (D1..D6) */}
          {doorXs.map((cx, idx) => (
            <React.Fragment key={idx}>
              {renderDoorLeaf(cx, true, doorLeftOpenings[idx] ?? 0, idx)}
              {renderDoorLeaf(cx, false, doorRightOpenings[idx] ?? 0, idx)}
            </React.Fragment>
          ))}
        </svg>
      </div>

      {/* Clear Legend Strip */}
      <div className="flex items-center justify-between gap-1.5 border-t border-slate-800/80 pt-1 text-[10px] text-slate-400">
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2.5 rounded-xs border border-red-300 bg-red-600" />
          Verrou.
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2.5 rounded-xs border border-yellow-200 bg-yellow-500" />
          Mouv.
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2.5 rounded-xs border border-emerald-200 bg-emerald-500" />
          Ouverte
        </span>
        <span className="flex items-center gap-1">
          <span
            className={`inline-block h-2 w-2.5 rounded-xs border ${
              hasIsolated
                ? 'border-slate-300 bg-slate-600'
                : !doorsLocked
                  ? 'border-amber-200 bg-amber-600'
                  : 'border-orange-200 bg-orange-500'
            }`}
          />
          {hasIsolated ? 'Isolée' : !doorsLocked ? 'Déverr.' : 'Bloquée'}
        </span>
      </div>
    </div>
  );
});

