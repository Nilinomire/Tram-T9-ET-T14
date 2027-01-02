import React from 'react';
import { DoorOpenMode, DoorSide, DoorState, TramState } from '../sim/types';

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
  blockedDoorIndices?: number[];
  blockedDoorSide?: DoorSide | null;
  doorBlockMode?: TramState['doorBlockMode'];
  isDualis?: boolean;
  onToggleCabDoor?: (side: DoorSide) => void;
  compact?: boolean;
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
  blockedDoorIndices,
  blockedDoorSide = null,
  doorBlockMode = 'NONE',
  isDualis,
  onToggleCabDoor,
  compact = false,
}) => {
  // Citadis Dualis (4 modules / 4 pairs of doors) or Citadis 405 (7 modules / 6 pairs of doors)
  const is4Doors = doorLeftOpenings.length === 4;
  const useDualisStyle = isDualis ?? is4Doors;
  const doorXs = is4Doors ? [52, 98, 144, 190] : [48, 74, 102, 130, 158, 184];
  const doorCount = is4Doors ? 4 : 6;
  const blockedList =
    blockedDoorIndices && blockedDoorIndices.length > 0
      ? blockedDoorIndices
      : blockedDoorIndex !== null
        ? [blockedDoorIndex]
        : [];
  const blockedSet = new Set(blockedList);
  const hasBlocked = blockedSet.size > 0 && blockedDoorSide !== null;
  const isJammed = doorBlockMode === 'JAMMED';
  const blockedLabels = hasBlocked
    ? [...blockedSet]
        .map((idx) => doorCount - idx)
        .sort((a, b) => a - b)
        .map((num) => `${blockedDoorSide === 'LEFT' ? 'G' : 'D'}${num}`)
    : [];
  const activeSideRef = openSide ?? authorizedSide;
  const sideLabelFull =
    activeSideRef === 'BOTH' ? 'G + D' : activeSideRef === 'LEFT' ? 'GAUCHE' : 'DROITE';
  const sideLabelShort =
    activeSideRef === 'BOTH' ? 'G+D' : activeSideRef === 'LEFT' ? 'G' : 'D';

  const globalLabel = hasBlocked
    ? blockedLabels.length > 1
      ? `PORTES ${blockedLabels.join(', ')} BLOQUÉES`
      : `PORTE ${blockedLabels[0]} BLOQUÉE`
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
    ? isJammed
      ? 'text-red-400 animate-pulse'
      : 'text-orange-400 animate-pulse'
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
      blockedSet.has(idx) &&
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
      leafFill = isJammed ? '#EF4444' : '#F97316';
      leafStroke = isJammed ? '#FECACA' : '#FFEDD5';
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

    const doorNum = doorCount - idx; // Front door = 1, rear door = 4 (Dualis) or 6 (Citadis 405)
    const isCabDoor = idx === doorCount - 1 && Boolean(onToggleCabDoor);
    const doorSide: DoorSide = isLeftSide ? 'LEFT' : 'RIGHT';
    const handleCabDoorClick = isCabDoor
      ? (e: React.MouseEvent | React.KeyboardEvent) => {
          if ('key' in e && e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          e.stopPropagation();
          onToggleCabDoor?.(doorSide);
        }
      : undefined;

    return (
      <g
        key={`${isLeftSide ? 'L' : 'R'}-${idx}`}
        role={isCabDoor ? 'button' : undefined}
        tabIndex={isCabDoor ? 0 : undefined}
        aria-label={
          isCabDoor
            ? `${status === 'OPEN' || status === 'OPENING' ? 'Fermer' : 'Ouvrir'} porte cabine ${isLeftSide ? 'G1' : 'D1'}`
            : undefined
        }
        onClick={handleCabDoorClick}
        onKeyDown={handleCabDoorClick}
        className={isCabDoor ? 'cursor-pointer focus:outline-none' : undefined}
      >
        {isCabDoor && (
          <title>
            {status === 'OPEN' || status === 'OPENING'
              ? `Fermer porte cabine ${isLeftSide ? 'G1' : 'D1'}`
              : `Ouvrir porte cabine ${isLeftSide ? 'G1' : 'D1'} (sortie conducteur)`}
          </title>
        )}

        {/* Zone tactile agrandie + contour discret pour la 1re porte derrière la cabine (G1 / D1) */}
        {isCabDoor && (
          <>
            <rect
              x={cx - 10}
              y={isLeftSide ? wallY - 14 : wallY - 6}
              width={20}
              height={20}
              rx={3}
              fill="transparent"
            />
            <rect
              x={cx - 7.5}
              y={wallY - 4.2 + outDir * (slideOut * 0.4)}
              width={15}
              height={8.4}
              rx={2}
              fill="none"
              stroke={status === 'OPEN' || status === 'OPENING' ? '#34D399' : '#38BDF8'}
              strokeWidth={1.1}
              strokeDasharray="2.5 1.8"
              opacity={0.85}
            />
          </>
        )}

        {/* Open doorway void highlight when partially/fully open */}
        {effectiveProgress > 0.05 && (
          <rect
            x={cx - 5.5}
            y={wallY - 2}
            width={11}
            height={4}
            rx={1}
            fill={
              status === 'BLOCKED'
                ? isJammed
                  ? '#EF4444'
                  : '#F97316'
                : status === 'OPEN'
                  ? '#22C55E'
                  : '#EAB308'
            }
            opacity={0.85}
          />
        )}

        {/* Left & Right sliding door leaves */}
        <rect
          x={cx - 5.5 - gapHalf}
          y={wallY - 2 + outDir * slideOut}
          width={5.2}
          height={4}
          rx={1}
          fill={leafFill}
          stroke={leafStroke}
          strokeWidth={0.9}
        />
        <rect
          x={cx + 0.3 + gapHalf}
          y={wallY - 2 + outDir * slideOut}
          width={5.2}
          height={4}
          rx={1}
          fill={leafFill}
          stroke={leafStroke}
          strokeWidth={0.9}
        />

        {/* Passenger button press request indicator (manual mode / reopen) */}
        {isRequested && !isIsolated && (
          <circle
            cx={cx}
            cy={isLeftSide ? wallY - 6 : wallY + 6}
            r={2.2}
            fill="#38BDF8"
            stroke="#E0F2FE"
            strokeWidth={0.7}
          />
        )}

        {/* Isolated door cross marker */}
        {status === 'ISOLATED' && (
          <path
            d={`M ${cx - 4.5} ${wallY - 2} L ${cx + 4.5} ${wallY + 2} M ${cx - 4.5} ${wallY + 2} L ${cx + 4.5} ${wallY - 2}`}
            stroke="#F8FAFC"
            strokeWidth={1.1}
            strokeLinecap="round"
          />
        )}

        {/* Direction chevron while moving (clean clearance between open door leaf and platform edge) */}
        {(status === 'OPENING' || status === 'CLOSING') && (
          <path
            d={
              status === 'OPENING'
                ? isLeftSide
                  ? `M ${cx - 3.2} 10 L ${cx} 6.2 L ${cx + 3.2} 10`
                  : `M ${cx - 3.2} 66 L ${cx} 69.8 L ${cx + 3.2} 66`
                : isLeftSide
                  ? `M ${cx - 3.2} 6.2 L ${cx} 10 L ${cx + 3.2} 6.2`
                  : `M ${cx - 3.2} 69.8 L ${cx} 66 L ${cx + 3.2} 69.8`
            }
            fill="none"
            stroke="#FDE047"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Door index micro label */}
        <text
          x={cx}
          y={isLeftSide ? 32 : 48}
          fill={status === 'ISOLATED' ? '#64748B' : isRequested ? '#38BDF8' : '#94A3B8'}
          fontSize="6.5"
          fontWeight="600"
          fontFamily="JetBrains Mono, monospace"
          textAnchor="middle"
        >
          {isLeftSide ? `G${doorNum}` : `D${doorNum}`}
        </text>
      </g>
    );
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      className={`flex flex-col justify-between rounded-lg border ${
        compact ? 'w-full px-2 py-1' : 'w-[312px] sm:w-[340px] rounded-xl px-3 py-1.5'
      } ${
        useDualisStyle
          ? 'border-[#00A88F]/35 bg-[#09141F]'
          : 'border-slate-700/80 bg-[#0B131E]'
      }`}
    >
      {/* Top Status Strip */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <span className="text-[10px] font-semibold text-slate-400">
            PORTES
          </span>
          {useDualisStyle && (
            <span className="rounded bg-[#00A88F]/20 px-1 py-0.5 font-mono-tabular text-[8px] font-bold text-teal-300">
              DUALIS
            </span>
          )}
          <span
            className={`rounded px-1 py-0.5 font-mono-tabular text-[8.5px] font-bold ${
              doorOpenMode === 'MANUAL'
                ? 'bg-sky-500/20 text-sky-300'
                : 'bg-slate-800 text-slate-300'
            }`}
          >
            {doorOpenMode === 'MANUAL' ? 'MAN.' : 'AUTO'}
          </span>
          <span
            className={`rounded px-1 py-0.5 font-mono-tabular text-[8.5px] font-bold ${
              doorAutoCloseEnabled
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-slate-800 text-slate-500'
            }`}
          >
            F.{doorAutoCloseEnabled ? 'ON' : 'OFF'}
          </span>
        </div>
        <span className={`font-mono-tabular text-[10px] font-bold ${globalColor}`}>
          {globalLabel}
        </span>
      </div>

      {/* Full Citadis Door Schematic (zoomé + porte cabine G1/D1 cliquable) */}
      <div className="relative my-0.5 flex items-center justify-center">
        <svg viewBox="2 0 252 76" className={compact ? 'h-[62px] w-full' : 'h-[88px] w-full'}>
          {/* Side Indicators */}
          <text
            x="4"
            y="10"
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
            y="72"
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
              x1="34"
              y1="3.5"
              x2="210"
              y2="3.5"
              stroke="#38BDF8"
              strokeWidth="2"
              strokeDasharray="4 3"
              opacity="0.7"
            />
          )}
          {platformSideHint === 'RIGHT' && (
            <line
              x1="34"
              y1="72.5"
              x2="210"
              y2="72.5"
              stroke="#38BDF8"
              strokeWidth="2"
              strokeDasharray="4 3"
              opacity="0.7"
            />
          )}

          {/* Articulated Modules Outline: Citadis Dualis (4 caisses) or Citadis 405 (7 caisses) */}
          {is4Doors ? (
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
            fill={useDualisStyle ? '#2DD4BF' : '#38BDF8'}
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
        {onToggleCabDoor ? (
          <span className="font-mono-tabular text-[9px] font-bold text-sky-300">
            G1/D1 : sortie
          </span>
        ) : (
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
        )}
      </div>
    </div>
  );
});

