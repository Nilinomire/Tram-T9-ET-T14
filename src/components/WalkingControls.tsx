import React, { useEffect, useRef } from 'react';
import {
  Armchair,
  Compass,
  Footprints,
  Hand,
  SlidersHorizontal,
  TrainFront,
} from 'lucide-react';
import { triggerHaptic } from '../sim/hapticUtility';
import {
  InteractActionInfo,
  LineId,
  M7Branch,
  PlayerRole,
  PlayerWalkState,
  RouteStation,
  SimulationSnapshot,
  StationSielInfo,
} from '../sim/types';

interface WalkingControlsProps {
  walk: PlayerWalkState;
  activeCab: 'A' | 'B';
  cabBDistanceM: number;
  doorManualTarget?: SimulationSnapshot['doorManualTarget'];
  interactAction: InteractActionInfo | null;
  playerRole: PlayerRole;
  lineId: LineId;
  nearbyStationSiel: StationSielInfo | null;
  behindQueueCount: number;
  closestBehindDistanceM: number | null;
  stations: RouteStation[];
  m7Branch?: M7Branch;
  m7SecondaryBranchStations?: SimulationSnapshot['m7SecondaryBranchStations'];
  onWalkInput: (forward: number, strafe: number) => void;
  onInteract: () => void;
  onRecenterLook: () => void;
  onToggleSit: () => void;
  onOpenSandbox: () => void;
  onTeleportWalk: (stationIdx: number) => void;
  onTeleportM7BranchStation?: (branch: M7Branch, stationId: string) => void;
  onReturnToDrive: () => void;
}

export const WalkingControls: React.FC<WalkingControlsProps> = React.memo(({
  walk,
  activeCab,
  cabBDistanceM,
  doorManualTarget,
  interactAction,
  playerRole,
  lineId,
  nearbyStationSiel,
  behindQueueCount,
  closestBehindDistanceM,
  stations,
  m7Branch,
  m7SecondaryBranchStations,
  onWalkInput,
  onInteract,
  onRecenterLook,
  onToggleSit,
  onOpenSandbox,
  onTeleportWalk,
  onTeleportM7BranchStation,
  onReturnToDrive,
}) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const pendingPtrRef = useRef<{ x: number; y: number } | null>(null);
  const stickRafRef = useRef<number | null>(null);

  const maxRadius = 58;
  const targetCabLabel = activeCab === 'A' ? 'Cabine B' : 'Cabine A';
  const doorRepairActive =
    Boolean(doorManualTarget) &&
    doorManualTarget!.phase !== 'NONE' &&
    doorManualTarget!.phase !== 'DONE';
  const isT14 = lineId === 'T14';
  const isM7 = lineId === 'M7';
  const vehicleName = isM7 ? 'MF 77' : isT14 ? 'Citadis Dualis' : 'Citadis 405';
  const lineAccentClass = isM7 ? 'text-pink-300' : isT14 ? 'text-teal-300' : 'text-sky-400';

  const ridingAi =
    walk.insideTram && walk.ridingTramId && walk.ridingTramId !== 'PLAYER';
  const locationLabel = walk.seated
    ? walk.seatKind === 'TRAM_SEAT'
      ? `Assis dans la rame ${vehicleName}`
      : 'Assis sur le banc de la station'
    : ridingAi
      ? `À bord d’une rame ${lineId} (IA)`
      : walk.insideTram
        ? `À bord de votre ${vehicleName}`
        : 'Sur le quai / le long de la ligne';

  const applyStickFromPointer = (clientX: number, clientY: number) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }
    if (knobRef.current) {
      knobRef.current.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    }
    onWalkInput(-dy / maxRadius, dx / maxRadius);
  };

  const scheduleStickUpdate = (clientX: number, clientY: number) => {
    pendingPtrRef.current = { x: clientX, y: clientY };
    if (stickRafRef.current !== null) return;
    stickRafRef.current = window.requestAnimationFrame(() => {
      stickRafRef.current = null;
      const pending = pendingPtrRef.current;
      if (!pending || activePointerRef.current === null) return;
      pendingPtrRef.current = null;
      applyStickFromPointer(pending.x, pending.y);
    });
  };

  const resetStick = () => {
    activePointerRef.current = null;
    pendingPtrRef.current = null;
    if (stickRafRef.current !== null) {
      window.cancelAnimationFrame(stickRafRef.current);
      stickRafRef.current = null;
    }
    if (knobRef.current) {
      knobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    }
    onWalkInput(0, 0);
  };

  useEffect(() => {
    return () => {
      if (stickRafRef.current !== null) {
        window.cancelAnimationFrame(stickRafRef.current);
        stickRafRef.current = null;
      }
    };
  }, []);

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      className="pointer-events-none absolute inset-0 z-20 flex select-none flex-col justify-between p-3"
    >
      {/* Top Sandbox / Walking HUD */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          {/* Left: Status + Queue Alert */}
          <div className="flex flex-col items-start gap-1.5">
            <div className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-slate-700/90 bg-[#0E1622]/90 px-3 py-2 text-xs text-slate-100 shadow-lg">
              <Footprints
                className={`h-4 w-4 shrink-0 ${
                  doorRepairActive
                    ? 'text-amber-400'
                    : playerRole === 'PASSENGER'
                      ? 'text-emerald-400'
                      : lineAccentClass
                }`}
              />
              <div>
                <div className="flex items-center gap-2 font-display font-bold text-white">
                  <span>{locationLabel}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      playerRole === 'PASSENGER'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : isT14
                          ? 'bg-teal-500/20 text-teal-200'
                          : 'bg-[#0066CC]/30 text-sky-200'
                    }`}
                  >
                    {playerRole === 'PASSENGER' ? 'Voyageur libre' : 'Conducteur debout'}
                  </span>
                </div>
                <div
                  className={`font-mono-tabular text-[11px] ${
                    doorRepairActive ? 'text-amber-300' : isT14 ? 'text-teal-300' : 'text-sky-300'
                  }`}
                >
                  {doorRepairActive && doorManualTarget
                    ? `${doorManualTarget.phase === 'UNBLOCK_PAX' ? '1/2 Dégager seuil' : '2/2 Verrouiller carré'} Porte ${doorManualTarget.side === 'LEFT' ? 'G' : 'D'}${doorManualTarget.doorNumber} à ${doorManualTarget.distanceM.toFixed(1)} m`
                    : `${targetCabLabel} à ${cabBDistanceM.toFixed(1)} m · Glissez la vue pour tourner`}
                </div>
              </div>
            </div>

            {behindQueueCount > 0 && (
              <div className="pointer-events-auto rounded-lg border border-amber-400/55 bg-amber-950/90 px-2.5 py-1 font-mono-tabular text-[11px] font-bold text-amber-200 shadow-lg">
                {behindQueueCount} rame{behindQueueCount > 1 ? 's' : ''} en file derrière
                {closestBehindDistanceM !== null ? ` à ${closestBehindDistanceM} m` : ''}
              </div>
            )}
          </div>

          {/* Right: Quick Action Controls */}
          <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('CONTROL');
                onToggleSit();
              }}
              onContextMenu={(e) => e.preventDefault()}
              className="flex min-h-[40px] touch-none select-none items-center gap-1.5 rounded-xl border border-slate-700 bg-[#0E1622]/90 px-3 py-1.5 text-xs font-semibold text-slate-200 shadow-lg transition hover:bg-slate-800 active:scale-95 whitespace-nowrap shrink-0"
            >
              <Armchair className="h-3.5 w-3.5 text-amber-300" />
              <span>{walk.seated ? 'Se relever' : 'S’asseoir'}</span>
            </button>

            <select
              defaultValue=""
              onChange={(e) => {
                const val = e.target.value;
                if (val !== '') {
                  triggerHaptic('INTERFACE');
                  if (val.startsWith('M7SEC:')) {
                    const [, branchStr, stationId] = val.split(':');
                    onTeleportM7BranchStation?.(branchStr as M7Branch, stationId);
                  } else {
                    onTeleportWalk(Number(val));
                  }
                  e.target.value = '';
                }
              }}
              aria-label="Se téléporter vers une station"
              className="min-h-[40px] max-w-[164px] rounded-xl border border-slate-700 bg-[#0E1622]/90 px-2.5 py-1.5 text-xs font-semibold text-slate-200 shadow-lg outline-none focus:border-sky-400"
            >
              <option value="" disabled>
                Aller à…
              </option>
              {lineId === 'M7' ? (
                <>
                  <optgroup label="Tronc commun" className="bg-[#0B1117] text-slate-300">
                    {stations
                      .map((st, idx) => ({ st, idx }))
                      .filter(({ st }) => !st.m7Branch || st.m7Branch === 'TRUNK')
                      .map(({ st, idx }) => (
                        <option key={st.id} value={idx} className="bg-[#0B1117] text-white">
                          {String(idx + 1).padStart(2, '0')} · {st.name}
                        </option>
                      ))}
                  </optgroup>
                  <optgroup
                    label={`Branche ${m7Branch === 'IVRY' ? 'Ivry' : 'Villejuif'} (active)`}
                    className="bg-[#0B1117] text-[#FBCFE8]"
                  >
                    {stations
                      .map((st, idx) => ({ st, idx }))
                      .filter(({ st }) => st.m7Branch === 'VILLEJUIF' || st.m7Branch === 'IVRY')
                      .map(({ st, idx }) => (
                        <option key={st.id} value={idx} className="bg-[#0B1117] text-white">
                          {String(idx + 1).padStart(2, '0')} · {st.name}
                        </option>
                      ))}
                  </optgroup>
                  {m7SecondaryBranchStations && m7SecondaryBranchStations.length > 0 && (
                    <optgroup
                      label={`Branche ${m7SecondaryBranchStations[0].branch === 'IVRY' ? 'Ivry' : 'Villejuif'}`}
                      className="bg-[#0B1117] text-teal-300"
                    >
                      {m7SecondaryBranchStations.map((sec) => (
                        <option
                          key={sec.id}
                          value={`M7SEC:${sec.branch}:${sec.id}`}
                          className="bg-[#0B1117] text-white"
                        >
                          {sec.branch === 'IVRY' ? 'IVR' : 'VJF'} · {sec.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </>
              ) : (
                stations.map((st, idx) => (
                  <option key={st.id} value={idx} className="bg-[#0B1117]">
                    {String(idx + 1).padStart(2, '0')} · {st.name}
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('INTERFACE');
                onOpenSandbox();
              }}
              onContextMenu={(e) => e.preventDefault()}
              className={`flex min-h-[40px] touch-none select-none items-center gap-1.5 rounded-xl border bg-[#0E1622]/90 px-3 py-1.5 text-xs font-semibold shadow-lg transition hover:bg-slate-800 active:scale-95 whitespace-nowrap shrink-0 ${isT14 ? 'border-teal-400/50 text-teal-200' : 'border-sky-400/50 text-sky-200'}`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
              <span>Bac à Sable</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('VALIDATION');
                onReturnToDrive();
              }}
              onContextMenu={(e) => e.preventDefault()}
              className="flex min-h-[40px] touch-none select-none items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold text-white shadow-lg transition hover:brightness-110 active:scale-95 whitespace-nowrap shrink-0"
              style={{ backgroundColor: isT14 ? '#00A88F' : '#0066CC', borderColor: isT14 ? '#5EEAD4' : '#93C5FD' }}
            >
              <TrainFront className="h-3.5 w-3.5" />
              <span>Reprendre le poste</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('INTERFACE');
                onRecenterLook();
              }}
              onContextMenu={(e) => e.preventDefault()}
              className="flex min-h-[40px] touch-none select-none items-center gap-1.5 rounded-xl border border-slate-700 bg-[#0E1622]/90 px-3 py-1.5 text-xs font-semibold text-slate-200 shadow-lg transition hover:bg-slate-800 active:scale-95 whitespace-nowrap shrink-0"
            >
              <Compass className={`h-3.5 w-3.5 ${doorRepairActive ? 'text-amber-400' : 'text-sky-400'}`} />
              <span>
                {doorRepairActive && doorManualTarget
                  ? `Viser P${doorManualTarget.doorNumber}`
                  : `Viser ${targetCabLabel}`}
              </span>
            </button>
          </div>
        </div>

        {/* Afficheur de quai adapté au matériel de chaque ligne */}
        {nearbyStationSiel && (() => {
          const blinkOn = Math.floor(performance.now() / 480) % 2 === 0;
          const onTrack2Plat = walk.x < -2.0;

          const renderSielChassis = (
            destinationLabel: string,
            arrivals: StationSielInfo['dir1Arrivals'],
            isCurrentPlat: boolean,
            isEndOfService: boolean,
            maxRows = 2
          ) => {
            const rows = Array.from({ length: maxRows }, (_, i) => arrivals[i]);
            const hasLastTram = arrivals.some((a) => a.isLastTram);
            return (
              <div
                className={`${isT14 ? 'w-[292px] bg-[#0B2447] ' : 'w-[272px] bg-gradient-to-b from-[#23262b] via-[#17191d] to-[#111316] '}rounded-xl border px-2.5 pt-1.5 pb-1.5 shadow-2xl ${
                  isCurrentPlat
                    ? isT14 ? 'border-teal-400/55 ring-1 ring-teal-400/20' : 'border-amber-400/55 ring-1 ring-amber-400/20'
                    : 'border-zinc-700/75'
                }`}
                style={isT14 ? { borderColor: isCurrentPlat ? '#00A88F' : '#355475' } : undefined}
              >
                <div className={`mb-1 flex items-center justify-between px-0.5 text-[9px] font-semibold tracking-[0.08em] ${isT14 ? 'text-slate-200' : 'text-zinc-200'}`}>
                  <div className="flex items-center gap-1.5">
                    <span>{isT14 ? 'T14 · INFOGARE' : 'DIRECTION'}</span>
                    {isCurrentPlat && (
                      <span className="rounded bg-amber-400/15 px-1 py-0.2 text-[8px] font-bold tracking-normal text-amber-300">
                        VOTRE QUAI
                      </span>
                    )}
                  </div>
                  <span>{isT14 ? 'PROCHAINS PASSAGES' : "TEMPS D'ATTENTE"}</span>
                </div>

                <div className={`${isT14 ? 'rounded border border-sky-200 bg-[#F1F5F9]' : 'siel-led-screen rounded border border-zinc-800/90'} px-2 py-1.5 shadow-inner`}>
                  {isEndOfService ? (
                    <div className="flex flex-col items-center justify-center py-1 text-center font-mono-tabular">
                      <span className={`text-[13px] font-extrabold tracking-wider ${isT14 ? 'text-amber-700' : 'siel-led-amber'}`}>
                        FIN DE SERVICE
                      </span>
                      <span className={`text-[10px] font-semibold ${isT14 ? 'text-slate-600' : 'text-amber-300/80'}`}>
                        {isT14 ? 'Dernier train passé' : 'Dernier tram passé'}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-0.5 font-mono-tabular text-[13px] font-bold leading-tight tracking-wide">
                      {rows.map((arr, idx) => {
                        if (!arr) {
                          return (
                            <div
                              key={idx}
                              className={`${isT14 ? 'text-slate-500' : 'siel-led-amber'} flex items-center justify-between gap-2 opacity-60`}
                            >
                              <span className="truncate">{destinationLabel}</span>
                              <span>--</span>
                            </div>
                          );
                        }

                        const waitText = arr.delayed
                          ? arr.etaMinutes >= 2
                            ? `RET. ${arr.etaMinutes} min`
                            : 'RETARDÉ'
                          : arr.departingImminent
                            ? 'DÉP. IMM.'
                            : arr.atPlatform
                              ? isT14 ? 'À QUAI' : 'ARRIVE'
                              : arr.approaching
                                ? blinkOn
                                  ? isT14 ? 'APPROCHE' : 'ARRIVE'
                                  : ' '
                                : isT14
                                  ? `${arr.etaMinutes} min`
                                  : `${arr.etaMinutes}`;

                        return (
                          <div
                            key={idx}
                            className="flex items-center justify-between gap-2"
                          >
                            <span className={`${isT14 ? 'text-[#0B2447]' : 'siel-led-amber'} flex min-w-0 items-center gap-1 truncate`}>
                              <span className="truncate">{arr.destinationLabel || destinationLabel}</span>
                              {arr.isLastTram && (
                                <span className={`shrink-0 rounded px-1 py-0.2 text-[8px] font-extrabold ${isT14 ? 'bg-amber-200 text-amber-900' : 'bg-amber-500/20 text-amber-300'}`}>
                                  DERNIER
                                </span>
                              )}
                            </span>
                            <span
                              className={`shrink-0 text-right ${
                                arr.delayed
                                  ? isT14 ? 'text-red-600 text-[11px]' : 'siel-led-red text-[11px]'
                                  : isT14 ? 'text-[#007F73]' : 'siel-led-amber'
                              } ${arr.departingImminent || arr.atPlatform || (isT14 && arr.approaching) ? 'text-[11px]' : ''}`}
                            >
                              {waitText}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 3e ligne LED : message statique sur l'aperçu HUD (le défilement reste actif sur le vrai écran de station) */}
                  <div className={`mt-1 border-t pt-1 font-mono-tabular text-[11px] font-bold tracking-wider ${isT14 ? 'border-slate-300' : 'border-amber-500/15'}`}>
                    {nearbyStationSiel.lineDisruptionMessage ? (
                      <div className="flex items-center justify-between gap-2">
                        {nearbyStationSiel.lineDisruptionMessage.startsWith('Fin de perturbation') ? (
                          <span className="min-w-0 flex-1 truncate text-[10px] text-emerald-400">
                            ✓ Fin de perturbation : trafic rétabli
                          </span>
                        ) : (
                          <span className={`${isT14 ? 'text-amber-700' : 'siel-led-amber'} min-w-0 flex-1 truncate text-[10px]`}>
                            ⚠ Trafic perturbé sur la ligne {lineId}
                          </span>
                        )}
                        <span className={`${isT14 ? 'border-slate-300 text-slate-700' : 'border-amber-500/25 siel-led-amber'} shrink-0 border-l pl-1.5`}>
                          {nearbyStationSiel.clockLabel}
                        </span>
                      </div>
                    ) : isEndOfService || hasLastTram ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className={`${isT14 ? 'text-amber-700' : 'siel-led-amber'} min-w-0 flex-1 truncate text-[10px]`}>
                          {isEndOfService ? '● FIN DE SERVICE' : '● DERNIER PASSAGE · FIN DE SERVICE'}
                        </span>
                        <span className={`${isT14 ? 'border-slate-300 text-slate-700' : 'border-amber-500/25 siel-led-amber'} shrink-0 border-l pl-1.5`}>
                          {nearbyStationSiel.clockLabel}
                        </span>
                      </div>
                    ) : (
                      <div className={`${isT14 ? 'text-slate-700' : 'siel-led-amber'} text-center`}>
                        {nearbyStationSiel.clockLabel}
                      </div>
                    )}
                  </div>
                </div>

                {/* Pied de caisson : station + micro logo Île-de-France Mobilités */}
                <div className="mt-1 flex items-center justify-between px-0.5 text-[8px] text-zinc-400">
                  <span className="truncate font-semibold text-zinc-300">
                    {nearbyStationSiel.stationName}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 font-semibold tracking-tight text-zinc-300">
                    <span>îledeFrance</span>
                    <span className={isT14 ? 'text-teal-300' : 'text-sky-400'}>mobilités</span>
                  </span>
                </div>
              </div>
            );
          };

          if (isT14) {
            const t14Arrivals =
              nearbyStationSiel.combinedArrivals && nearbyStationSiel.combinedArrivals.length > 0
                ? nearbyStationSiel.combinedArrivals
                : nearbyStationSiel.dir1Arrivals;
            const rowCount = Math.min(4, Math.max(2, t14Arrivals.length));
            return (
              <div className="pointer-events-auto flex flex-wrap items-start gap-2 self-start">
                {renderSielChassis(
                  nearbyStationSiel.dir1Label,
                  t14Arrivals,
                  true,
                  Boolean(nearbyStationSiel.endOfService),
                  rowCount
                )}
              </div>
            );
          }

          return (
            <div className="pointer-events-auto flex flex-wrap items-start gap-2 self-start">
              {renderSielChassis(
                nearbyStationSiel.dir1Label,
                nearbyStationSiel.dir1Arrivals,
                !onTrack2Plat,
                Boolean(nearbyStationSiel.dir1EndOfService)
              )}
              {renderSielChassis(
                nearbyStationSiel.dir2Label,
                nearbyStationSiel.dir2Arrivals,
                onTrack2Plat,
                Boolean(nearbyStationSiel.dir2EndOfService)
              )}
            </div>
          );
        })()}
      </div>

      {/* Contrôles bas : Joystick pouce gauche + Bouton Interagir pouce droit */}
      <div className="flex items-end justify-between gap-4 pb-1">
        {/* Joystick virtuel tactile & souris */}
        <div
          ref={padRef}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            activePointerRef.current = e.pointerId;
            applyStickFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (activePointerRef.current !== e.pointerId) return;
            e.stopPropagation();
            scheduleStickUpdate(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            if (activePointerRef.current !== e.pointerId) return;
            e.stopPropagation();
            e.currentTarget.releasePointerCapture(e.pointerId);
            resetStick();
          }}
          onPointerCancel={resetStick}
          onContextMenu={(e) => e.preventDefault()}
          className="pointer-events-auto relative flex h-[168px] w-[168px] touch-none select-none items-center justify-center rounded-full border-2 border-slate-600/85 bg-[#0B121B]/80 shadow-xl"
          aria-label="Joystick de déplacement"
        >
          <div className="pointer-events-none absolute inset-4 rounded-full border border-dashed border-slate-700/70" />
          <div
            ref={knobRef}
            style={{
              transform: 'translate3d(0px, 0px, 0)',
            }}
            className={`pointer-events-none flex h-16 w-16 items-center justify-center rounded-full border shadow-md will-change-transform ${isT14 ? 'border-teal-200/75 bg-[#00A88F]' : 'border-sky-300/75 bg-[#0066CC]'}`}
          >
            <span className="text-[11px] font-bold text-white">DÉPL.</span>
          </div>
        </div>

        {/* Bouton Interagir contextuel */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            triggerHaptic('VALIDATION');
            onInteract();
          }}
          onContextMenu={(e) => e.preventDefault()}
          disabled={!interactAction}
          className={`pointer-events-auto flex min-h-[58px] min-w-[168px] touch-none select-none items-center justify-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-bold shadow-xl transition active:scale-95 ${
            interactAction
              ? 'border-sky-300 bg-[#0066CC] text-white hover:bg-[#0077ED]'
              : 'border-slate-700/80 bg-[#0E1622]/85 text-slate-400'
          }`}
        >
          <Hand className="h-5 w-5 shrink-0 pointer-events-none" />
          <span>{interactAction ? interactAction.label : 'Passez par une porte ouverte'}</span>
        </button>
      </div>
    </div>
  );
});
