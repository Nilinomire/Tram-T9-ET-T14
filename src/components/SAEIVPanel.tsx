import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  DoorOpen,
  MapPin,
  Megaphone,
  OctagonAlert,
  Radio,
  ShieldAlert,
  TrafficCone,
  Users,
  Zap,
} from 'lucide-react';
import { audioEngine } from '../sim/audioEngine';
import { formatServiceClock } from '../sim/t9LineData';
import { getPlayerSaeivDirectionStatus } from '../sim/collisionProcedure';
import { PlayerServiceMode, SimulationSnapshot } from '../sim/types';

type SaeivTab = 'MAP' | 'TCMS' | 'DOORS' | 'ANNOUNCEMENTS' | 'PCC';

interface SAEIVPanelProps {
  snapshot: SimulationSnapshot;
  focusPccTrigger?: number;
  onPlayAnnouncement: (presetId: string) => void;
  onResolveIncident: (optionId: string) => void;
  onCallPcc: () => void;
  onRequestPriority: () => void;
  onReportCrowd: () => void;
  onAckPccHold: () => void;
  onDismissPccPaceNotice?: () => void;
  onAccidentEvacuate?: () => void;
  onAccidentChooseRemoval?: (mode: 'HLP_DEPOT' | 'TOW_DEPOT' | 'SIDING_CLEAR') => void;
  onAccidentClear?: () => void;
  onAccidentCancelHlp?: () => void;
  onSetServiceMode?: (mode: PlayerServiceMode) => void;
  onCollisionCallPcc?: () => void;
  onCollisionAnnounce?: () => void;
  onCollisionCut750v?: () => void;
  onCollisionFinishMission?: () => void;
  onToggleCabBulkheadDoor?: (cab: 'A' | 'B') => void;
}

const ANNOUNCEMENT_PRESETS: { id: string; title: string; subtitle: string }[] = [
  {
    id: 'ALIGHT_SIDE',
    title: 'Descente G / D',
    subtitle: 'Côté d’ouverture',
  },
  {
    id: 'NEXT_STOP',
    title: 'Prochain arrêt',
    subtitle: 'Nom & correspond.',
  },
  {
    id: 'LET_ALIGHT',
    title: 'Montée / Descente',
    subtitle: 'Laissez descendre',
  },
  {
    id: 'DOORS_CLOSING',
    title: 'Fermeture portes',
    subtitle: 'Dégagez les seuils',
  },
  {
    id: 'DOORS_CLEAR',
    title: 'Portes bloquées',
    subtitle: 'Ne pas retenir',
  },
  {
    id: 'GAP_PLATFORM',
    title: 'Espace quai',
    subtitle: 'Attention marchepied',
  },
  {
    id: 'REGULATION_WAIT',
    title: 'Régulation trafic',
    subtitle: 'Nous patientons…',
  },
  {
    id: 'DISRUPTION_SLOW',
    title: 'Perturbation ligne',
    subtitle: 'Marche ralentie',
  },
  {
    id: 'PCC_STOP_HOLD',
    title: 'Arrêt ordre PCC',
    subtitle: 'Restez à bord',
  },
  {
    id: 'APPROACH_TERM_PROV',
    title: 'Term. provisoire',
    subtitle: 'Terminus exceptionnel',
  },
  {
    id: 'SKIP_STOP',
    title: 'Arrêt sauté',
    subtitle: 'Station non desservie',
  },
  {
    id: 'TERMINUS_ALIGHT',
    title: 'Terminus rame',
    subtitle: 'Descente voyageurs',
  },
  {
    id: 'END_OF_SERVICE_DEPOT',
    title: 'Fin de service',
    subtitle: 'Retour au dépôt',
  },
  {
    id: 'HOLD_RAIL',
    title: 'Freinage / Tenue',
    subtitle: 'Tenez-vous aux barres',
  },
  {
    id: 'BAGGAGE_SECURITY',
    title: 'Bagage oublié',
    subtitle: 'Vigilance Vigipirate',
  },
  {
    id: 'VALIDATE_TICKET',
    title: 'Validation titre',
    subtitle: 'Billet / Pass Navigo',
  },
  {
    id: 'PICKPOCKET_WARN',
    title: 'Vigilance vols',
    subtitle: 'Effets personnels',
  },
  {
    id: 'EVAC_EMERGENCY',
    title: 'Évacuation rame',
    subtitle: 'Sortie d’urgence',
  },
];

function formatDelayCompact(delaySeconds: number): {
  label: string;
  value: string;
  tone: 'early' | 'late' | 'ontime';
} {
  const mins = Math.round(delaySeconds / 60);
  if (mins <= -1) {
    return { label: 'AVANCE', value: `+${Math.abs(mins)} min`, tone: 'early' };
  }
  if (mins >= 1) {
    return { label: 'RETARD', value: `-${mins} min`, tone: 'late' };
  }
  return { label: 'À L’HEURE', value: '0 min', tone: 'ontime' };
}

export const SAEIVPanel: React.FC<SAEIVPanelProps> = React.memo(({
  snapshot,
  focusPccTrigger = 0,
  onPlayAnnouncement,
  onResolveIncident,
  onCallPcc,
  onRequestPriority,
  onReportCrowd,
  onAckPccHold,
  onDismissPccPaceNotice,
  onAccidentEvacuate,
  onAccidentChooseRemoval,
  onAccidentClear,
  onAccidentCancelHlp,
  onSetServiceMode,
  onCollisionCallPcc,
  onCollisionAnnounce,
  onCollisionCut750v,
  onCollisionFinishMission,
  onToggleCabBulkheadDoor,
}) => {
  const [activeTab, setActiveTab] = useState<SaeivTab>('MAP');
  const [incidentExpanded, setIncidentExpanded] = useState(false);
  const [lastPlayedId, setLastPlayedId] = useState<string | null>(null);
  const playbackTimerRef = useRef<number | null>(null);
  const lastPaceNoticeIdRef = useRef<number | null>(null);
  const autoOpenedByPaceRef = useRef(false);

  const {
    stations,
    nextStationIndex,
    tram,
    atPlatformStation,
    aheadTramDistanceM,
    activeIncident,
    activeRadioIncident,
    radioHoldRemainingSec,
    evacuatedEmptyRun,
    pccRegulation,
    visibleIncidents,
    accidentRecovery,
    telemetry,
    startMinuteOfDay,
    headwayMinutes,
    delaySeconds,
    lineDisruption,
    saeivPaceNotice,
    pendingPlayerPaceMode,
    pendingPlayerPaceApplyAtSimSec,
  } = snapshot;
  const clockMult = snapshot.sandbox.fastClockEnabled ? 6 : 1;

  // Ouvre automatiquement l'écran SAEIV pleine largeur dès qu'un incident radio ou accident survient
  const activeIncidentId = activeRadioIncident?.id ?? null;
  const accidentActive = Boolean(accidentRecovery?.active);
  useEffect(() => {
    if (activeIncidentId !== null) {
      setIncidentExpanded(true);
      setActiveTab('PCC');
    } else {
      setIncidentExpanded(false);
    }
  }, [activeIncidentId]);

  useEffect(() => {
    if (accidentActive) {
      setActiveTab('PCC');
    }
  }, [accidentActive]);

  const paceNoticeId = saeivPaceNotice?.id ?? null;
  useEffect(() => {
    if (paceNoticeId !== null && paceNoticeId !== lastPaceNoticeIdRef.current) {
      lastPaceNoticeIdRef.current = paceNoticeId;
      autoOpenedByPaceRef.current = true;
      setActiveTab('PCC');
    } else if (paceNoticeId === null) {
      lastPaceNoticeIdRef.current = null;
      autoOpenedByPaceRef.current = false;
    }
  }, [paceNoticeId]);

  useEffect(() => {
    if (focusPccTrigger > 0) {
      setActiveTab('PCC');
      if (activeIncidentId !== null) {
        setIncidentExpanded(true);
      }
    }
  }, [focusPccTrigger, activeIncidentId]);

  const playerTpStation = snapshot.playerShortTurnStationId
    ? stations.find((s) => s.id === snapshot.playerShortTurnStationId)
    : undefined;
  const provStation = pccRegulation.provisionalTerminusId
    ? stations.find((s) => s.id === pccRegulation.provisionalTerminusId)
    : undefined;
  const effectiveTermStation =
    playerTpStation ?? (tram.activeCab === 'A' ? provStation : undefined);
  const provOrder = effectiveTermStation?.order ?? null;

  const activeDestination =
    effectiveTermStation ??
    (tram.activeCab === 'B'
      ? stations[0]
      : stations[stations.length - 1]);

  const saeivDirStatus = getPlayerSaeivDirectionStatus({
    serviceMode: tram.serviceMode,
    activeCab: tram.activeCab,
    evacuatedEmptyRun,
    powered: tram.powered,
  });
  const isWrongSaeivDirection = saeivDirStatus === 'WRONG_DIRECTION';

  // Calcul des arrêts affichés sur la carte thermomètre verticale centrée (de bas en haut)
  const isCabB = tram.activeCab === 'B';
  const displayRev =
    tram.serviceMode === 'COMMERCIAL_REV'
      ? true
      : tram.serviceMode === 'COMMERCIAL_FWD'
        ? false
        : isCabB;
  const wrongTermStation = displayRev ? stations[0] : stations[stations.length - 1];
  const anchorIdx = isWrongSaeivDirection
    ? displayRev
      ? 0
      : Math.max(0, stations.length - 1)
    : atPlatformStation
      ? Math.max(0, stations.findIndex((s) => s.id === atPlatformStation.id))
      : isCabB
        ? Math.max(0, Math.min(stations.length - 1, nextStationIndex + 1))
        : Math.max(0, Math.min(stations.length - 2, nextStationIndex - 1));
  const anchorSt = stations[anchorIdx];
  const nextSt = isWrongSaeivDirection
    ? wrongTermStation
    : atPlatformStation
      ? isCabB
        ? anchorIdx - 1 >= 0
          ? stations[anchorIdx - 1]
          : stations[0]
        : anchorIdx + 1 < stations.length
          ? stations[anchorIdx + 1]
          : stations[stations.length - 1]
      : stations[Math.max(0, Math.min(stations.length - 1, nextStationIndex))];
  const thirdSt = isWrongSaeivDirection
    ? null
    : isCabB
      ? nextSt && nextSt.order > 1
        ? stations[Math.max(0, anchorIdx - 2)]
        : null
      : nextSt && nextSt.order < stations.length
        ? stations[Math.min(stations.length - 1, anchorIdx + 2)]
        : null;

  // Progression dynamique (0 = sur le point du bas à quai, 1 = arrivé sur le point suivant)
  let segmentProgress = 0;
  const targetStopS = nextSt ? (isCabB ? nextSt.s - 45 : nextSt.s) : tram.s;
  let distToNextM = nextSt ? Math.max(0, Math.round(Math.abs(targetStopS - tram.s))) : 0;
  if (isWrongSaeivDirection) {
    segmentProgress = 0;
    distToNextM = 0;
  } else if (atPlatformStation) {
    segmentProgress = 0;
    distToNextM = 0;
  } else if (anchorSt && nextSt && nextSt.id !== anchorSt.id) {
    const span = Math.max(1, Math.abs(nextSt.s - anchorSt.s));
    const anchorStopS = isCabB ? anchorSt.s - 45 : anchorSt.s;
    const traveled = isCabB
      ? Math.max(0, anchorStopS - tram.s)
      : Math.max(0, tram.s - anchorStopS);
    segmentProgress = Math.max(0, Math.min(0.98, traveled / span));
  }

  // Coordonnées Y en % (bas = 82%, milieu = 48%, haut = 16%) centrées en X = 50%
  const anchorY = 82;
  const nextY = thirdSt && thirdSt.id !== nextSt?.id ? 48 : 22;
  const thirdY = 16;
  const arrowY = anchorY - segmentProgress * (anchorY - nextY);
  const getCurveX = (yPct: number) => {
    const t = (100 - yPct) / 100;
    return 50 - Math.sin(t * Math.PI) * 4.5;
  };
  const arrowX = getCurveX(arrowY);

  const isPccStopActive =
    pccRegulation.holdUntilNotice ||
    pccRegulation.mode === 'TRAFFIC_INTERRUPTED' ||
    radioHoldRemainingSec > 0;

  const getRightDepartureBox = (): {
    tone: 'red' | 'emerald' | 'amber' | 'sky' | 'neutral';
    header: string;
    value: string;
    sub: string;
  } => {
    if (isPccStopActive) {
      const remSec =
        pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
          ? Math.max(0, Math.ceil(pccRegulation.interruptionRemainingSec))
          : pccRegulation.holdUntilNotice
            ? Math.max(0, Math.ceil(pccRegulation.holdRemainingSec))
            : Math.max(0, Math.ceil(radioHoldRemainingSec));
      const remLabel =
        remSec >= 60
          ? `${Math.floor(remSec / 60)}m${String(remSec % 60).padStart(2, '0')}`
          : remSec > 0
            ? `${remSec} s`
            : 'ATTENTE';
      return {
        tone: 'red',
        header: 'STOP · PCC',
        value: remLabel,
        sub: pccRegulation.holdUntilNotice
          ? 'Attente nouvel ordre'
          : pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
            ? 'Interruption trafic'
            : 'Trafic retenu',
      };
    }

    if (!tram.powered) {
      return {
        tone: 'amber',
        header: 'HORS TENSION',
        value: 'CAB. OFF',
        sub: tram.doorManualFixNeeded ? 'Fermer porte man.' : 'Changez de cabine',
      };
    }

    const inTerminusDeparture =
      tram.terminusPhase === 'IN_TIROIR' ||
      tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
      tram.terminusPhase === 'AT_DEPARTURE_PLATFORM';

    if (
      inTerminusDeparture &&
      (tram.returnDepartureSimSec !== null ||
        tram.departureCountdownSec !== null ||
        tram.departureAuthorized)
    ) {
      const remSec =
        tram.departureCountdownSec !== null
          ? Math.max(0, tram.departureCountdownSec)
          : tram.returnDepartureSimSec !== null
            ? Math.max(0, tram.returnDepartureSimSec - telemetry.simTimeSec)
            : 0;
      if (tram.departureAuthorized || remSec <= 15) {
        return {
          tone: 'emerald',
          header: 'DÉPART',
          value: 'IMMINENT',
          sub:
            tram.doorState === 'CLOSED' && !tram.doorsLocked
              ? 'Verrouillez portes'
              : tram.doorState === 'CLOSED'
                ? 'Engagez marche'
                : 'Fermez portes (D)',
        };
      }
      const depRemMin = Math.max(1, Math.round(remSec / 60));
      return {
        tone: 'sky',
        header: 'DÉPART DANS',
        value: `${depRemMin} min`,
        sub: 'Horaire SAEIV',
      };
    }

    if (atPlatformStation && Math.abs(tram.speedKmh) < 1.2) {
      if (tram.doorState === 'OPEN' || tram.doorState === 'OPENING') {
        const remSec = Math.max(
          0,
          Math.ceil((1 - tram.stationDwellProgress) * atPlatformStation.dwellSeconds)
        );
        const ready =
          tram.stationDwellProgress >= 0.88 ||
          (atPlatformStation.platformPassengers === 0 && tram.stationDwellProgress >= 0.55) ||
          remSec === 0;
        if (ready) {
          return {
            tone: 'emerald',
            header: 'DÉPART PRÊT',
            value: 'FERMER',
            sub: 'Fermez portes (D)',
          };
        }
        return {
          tone: 'sky',
          header: 'DÉPART DANS',
          value: `${remSec} s`,
          sub: `Échange ${Math.round(tram.stationDwellProgress * 100)}%`,
        };
      }
      if (tram.doorState === 'CLOSED' && !tram.doorsLocked) {
        return {
          tone: 'amber',
          header: 'PORTES',
          value: 'VERROUILLER',
          sub: 'Fermer & verrou.',
        };
      }
      if (tram.doorState === 'CLOSED' && atPlatformStation.served) {
        if (snapshot.nextIntersection?.displayAspect === 'DARK') {
          return {
            tone: 'amber',
            header: 'R17 ÉTEINT',
            value: 'STOP · ≤ 10',
            sub: 'Détresse + arrêt',
          };
        }
        if (snapshot.nextIntersection?.displayAspect === 'FLASHING_DISC') {
          return {
            tone: 'amber',
            header: 'DISQUE CLIGN.',
            value: '≤ 10 KM/H',
            sub: 'Feux détresse',
          };
        }
        if (snapshot.nextIntersection?.r17 === 'HORIZONTAL') {
          return {
            tone: 'amber',
            header: 'ATTENTE R17',
            value: 'FERMÉ',
            sub: 'Signal sortie',
          };
        }
        return {
          tone: 'emerald',
          header: 'DÉPART',
          value: 'AUTORISÉ',
          sub: 'Voie libre',
        };
      }
      return {
        tone: 'sky',
        header: 'À QUAI',
        value: 'PORTES',
        sub: tram.doorOpenMode === 'MANUAL' ? 'Autorisez portes' : 'Ouvrez portes (D)',
      };
    }

    return {
      tone: 'neutral',
      header: 'PROCHAIN',
      value: distToNextM < 1000 ? `${distToNextM} m` : `${(distToNextM / 1000).toFixed(1)} km`,
      sub: nextSt ? nextSt.name : 'Terminus',
    };
  };

  const depBox = getRightDepartureBox();
  const delayInfo = formatDelayCompact(delaySeconds);
  const hasPccAlert =
    Boolean(activeRadioIncident) ||
    Boolean(saeivPaceNotice) ||
    Boolean(pendingPlayerPaceMode) ||
    isPccStopActive ||
    evacuatedEmptyRun ||
    Boolean(effectiveTermStation) ||
    snapshot.playerSkipNextStop ||
    pccRegulation.mode === 'PROVISIONAL_TERMINUS';

  // En mode menu (Annonces / PCC) ou incident actif affiché, on masque temporairement la bande droite
  // afin que les alertes, consignes et choix multiples occupent 100 % de la largeur du SAEIV.
  const isFullWidthView = activeTab !== 'MAP' || (Boolean(activeRadioIncident) && incidentExpanded);

  useEffect(() => {
    return () => {
      if (playbackTimerRef.current !== null) {
        window.clearInterval(playbackTimerRef.current);
        playbackTimerRef.current = null;
      }
    };
  }, []);

  const triggerPreset = (id: string) => {
    if (playbackTimerRef.current !== null) {
      window.clearInterval(playbackTimerRef.current);
      playbackTimerRef.current = null;
    }
    onPlayAnnouncement(id);
    setLastPlayedId(id);
    const startedAt = performance.now();
    let sawSpeaking = false;
    let quietTicksAfterSpeak = 0;

    playbackTimerRef.current = window.setInterval(() => {
      const elapsed = performance.now() - startedAt;
      const speech = audioEngine.getSpeechQueueSnapshot();
      const activeNow = speech.isSpeaking || speech.pendingCount > 0;
      if (activeNow) {
        sawSpeaking = true;
        quietTicksAfterSpeak = 0;
      } else if (sawSpeaking) {
        quietTicksAfterSpeak += 1;
      }

      // Arrête l'animation dès que l'annonce audio est réellement terminée (avec 2 cycles de grâce),
      // ou après un délai de repli réaliste si la voix est coupée/muette.
      const finishedAfterSpeech = sawSpeaking && quietTicksAfterSpeak >= 2 && elapsed >= 1200;
      const finishedSilentFallback = !sawSpeaking && elapsed >= 4500;
      const hitHardCap = elapsed >= 22000;

      if (finishedAfterSpeech || finishedSilentFallback || hitHardCap) {
        if (playbackTimerRef.current !== null) {
          window.clearInterval(playbackTimerRef.current);
          playbackTimerRef.current = null;
        }
        setLastPlayedId((prev) => (prev === id ? null : prev));
      }
    }, 150);
  };

  const renderStopRow = (
    st: NonNullable<typeof anchorSt>,
    yPct: number,
    variant: 'THIRD' | 'NEXT' | 'ANCHOR'
  ) => {
    const isNext = variant === 'NEXT';
    const isAnchor = variant === 'ANCHOR';
    const isNoPaxManual =
      tram.serviceMode === 'SANS_VOYAGEURS' ||
      tram.serviceMode === 'HORS_SERVICE' ||
      tram.serviceMode === 'DEPOT';
    const isBeyondTp =
      provOrder !== null && (isCabB ? st.order < provOrder : st.order > provOrder);
    const isManualSkip =
      snapshot.playerSkipNextStop &&
      snapshot.playerSkipTargetStationName === st.name;
    const isSkipped = isBeyondTp || isManualSkip || isNoPaxManual || evacuatedEmptyRun;
    const isProvTerm = provOrder !== null && st.order === provOrder;
    const isHlpPass =
      (isNoPaxManual || evacuatedEmptyRun) && !isProvTerm;
    const cxPct = getCurveX(yPct);

    return (
      <div
        key={`${variant}-${st.id}`}
        className="pointer-events-none absolute inset-x-0 flex -translate-y-1/2 items-center"
        style={{ top: `${yPct}%` }}
      >
        {/* Colonne gauche : [Nom de l'arrêt] collé à droite contre la ligne centrée */}
        <div
          className="flex justify-end pr-2.5"
          style={{ width: `${cxPct}%` }}
        >
          <div
            className={`max-w-full rounded px-1.5 py-0.5 text-right ${
              isNext
                ? 'border border-sky-500/60 bg-[#12263C] shadow'
                : isAnchor && atPlatformStation
                  ? 'border border-rose-400/60 bg-rose-950/70'
                  : 'border border-slate-700/70 bg-[#131F2E]/90'
            }`}
          >
            <div
              className={`truncate font-display leading-tight ${
                isSkipped
                  ? 'text-[10px] text-slate-500 line-through'
                  : isNext
                    ? 'text-[11px] font-bold text-white'
                    : isAnchor && atPlatformStation
                      ? 'text-[10px] font-bold text-white'
                      : 'text-[10px] font-semibold text-slate-200'
              }`}
            >
              {st.name}
            </div>
            {isProvTerm && (
              <div className="text-[8px] font-extrabold text-amber-300">
                {evacuatedEmptyRun ? 'DEMI-TOUR AIGUILLAGE' : 'TERM. PROV.'}
              </div>
            )}
            {isManualSkip && (
              <div className="text-[8px] font-extrabold text-amber-300">
                SAUT ARRÊT (PCC)
              </div>
            )}
            {isHlpPass && (
              <div className="text-[8px] font-extrabold text-amber-300/90">
                {tram.serviceMode === 'HORS_SERVICE'
                  ? 'HORS SERVICE'
                  : tram.serviceMode === 'DEPOT'
                    ? 'DÉPÔT'
                    : 'SANS VOYAGEURS'}
              </div>
            )}
          </div>
        </div>

        {/* Colonne droite : [Horaire] + distance collés à gauche contre la ligne centrée */}
        <div
          className="flex items-center gap-1.5 pl-2.5"
          style={{ width: `${100 - cxPct}%` }}
        >
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold ${
              isNext
                ? 'border border-slate-700 bg-slate-900 text-sky-200'
                : 'bg-slate-900/90 text-slate-300'
            }`}
          >
            {formatServiceClock(
              startMinuteOfDay,
              telemetry.clockTimeSec + (st.scheduledArrivalSec - telemetry.simTimeSec),
              false
            )}
          </span>
          {isNext && (
            <span className="truncate font-mono-tabular text-[9px] font-semibold text-sky-300">
              {distToNextM < 1000 ? `${distToNextM}m` : `${(distToNextM / 1000).toFixed(1)}km`}
            </span>
          )}
          {isAnchor && atPlatformStation && (
            <span className="shrink-0 rounded bg-rose-500/25 px-1 text-[8px] font-extrabold text-rose-200">
              À QUAI
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className={`flex h-[170px] sm:h-[182px] min-w-[310px] flex-1 overflow-hidden rounded-xl border-2 border-slate-700/90 bg-[#0B121B] ring-1 ring-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_4px_0_#060B12,0_6px_14px_rgba(0,0,0,0.55)] transition-opacity ${
        tram.powered ? 'opacity-100' : 'opacity-75'
      }`}
    >
      {/* COLONNE PRINCIPALE : En-tête + Écran central (Pleine largeur si TCMS/Portes/Alerte/Annonces/PCC) + 5 Boutons DDU du bas */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* En-tête DDU / SAEIV Alstom Citadis */}
        <div className="flex h-6 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-gradient-to-r from-[#0C1726] via-[#102033] to-[#0C1726] px-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className="shrink-0 rounded px-1.5 py-0.5 font-display text-[9px] font-bold text-white"
              style={{ backgroundColor: snapshot.lineColorHex ?? '#0066CC' }}
            >
              DDU · {snapshot.lineShortCode ?? 'T9'} · {tram.activeCab}
            </span>
            <span className="truncate text-[10px] font-semibold text-slate-200">
              {tram.serviceMode === 'HORS_SERVICE'
                ? '▸ HORS SERVICE'
                : tram.serviceMode === 'DEPOT'
                  ? '▸ DÉPÔT'
                  : tram.serviceMode === 'SANS_VOYAGEURS' || evacuatedEmptyRun
                    ? '▸ SANS VOYAGEURS'
                    : tram.serviceMode === 'COMMERCIAL_FWD'
                      ? `▸ ${stations[stations.length - 1]?.name ?? ''}`
                      : tram.serviceMode === 'COMMERCIAL_REV'
                        ? `▸ ${stations[0]?.name ?? ''}`
                        : effectiveTermStation
                          ? `▸ TP : ${activeDestination?.name ?? ''}`
                          : `▸ ${activeDestination?.name ?? `Ligne ${snapshot.lineShortCode ?? 'T9'}`}`}
            </span>
            {snapshot.playerSkipNextStop && snapshot.playerSkipTargetStationName && (
              <span className="shrink-0 rounded bg-amber-500/25 px-1 text-[8px] font-extrabold text-amber-200">
                SAUT {snapshot.playerSkipTargetStationName}
              </span>
            )}
            {(tram.serviceMode === 'SANS_VOYAGEURS' ||
              tram.serviceMode === 'HORS_SERVICE' ||
              tram.serviceMode === 'DEPOT' ||
              evacuatedEmptyRun) && (
              <span className="shrink-0 rounded bg-amber-500/25 px-1 text-[8px] font-extrabold text-amber-200">
                {tram.serviceMode === 'HORS_SERVICE'
                  ? 'HORS SERVICE'
                  : tram.serviceMode === 'DEPOT'
                    ? 'DÉPÔT'
                    : 'SANS VOYAGEURS'}
              </span>
            )}
            {isWrongSaeivDirection && (
              <span className="shrink-0 rounded border border-amber-400/50 bg-amber-500/25 px-1 text-[8px] font-extrabold text-amber-200">
                Direction SAEIV inversée
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 font-mono-tabular text-[10px]">
            {isFullWidthView && (
              <span
                className={`rounded px-1 text-[9px] font-bold ${
                  delayInfo.tone === 'late'
                    ? 'bg-red-500/20 text-red-300'
                    : delayInfo.tone === 'early'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-800 text-slate-200'
                }`}
              >
                {delayInfo.label} {delayInfo.value}
              </span>
            )}
            <span
              className={`flex items-center gap-0.5 ${
                tram.passengerCount >= 280
                  ? 'font-bold text-red-400'
                  : tram.passengerCount >= 240
                    ? 'font-bold text-amber-300'
                    : 'text-slate-300'
              }`}
            >
              <Users className="h-3 w-3" />
              {tram.passengerCount}/{tram.maxPassengers}
            </span>
            <span className="hidden sm:inline text-slate-500">·</span>
            <span className="hidden sm:inline text-sky-300">{headwayMinutes}m</span>
          </div>
        </div>

        {/* Bandeau d'alerte cliquable en vue Carte si alerte ou régulation active */}
        {!isFullWidthView &&
          (activeRadioIncident ||
            saeivPaceNotice ||
            isPccStopActive ||
            evacuatedEmptyRun ||
            activeIncident) && (
          <button
            type="button"
            onClick={() => {
              setActiveTab('PCC');
              if (activeRadioIncident) setIncidentExpanded(true);
            }}
            className={`flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-2 py-0.5 text-left text-[10px] font-bold transition ${
              activeRadioIncident || isPccStopActive
                ? 'bg-red-950/75 text-red-100 hover:bg-red-900/80'
                : saeivPaceNotice?.targetMode === 'CATCHUP'
                  ? 'bg-sky-950/75 text-sky-100 hover:bg-sky-900/80'
                  : 'bg-amber-950/65 text-amber-200 hover:bg-amber-900/70'
            }`}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" />
              <span className="truncate">
                {activeRadioIncident
                  ? `ALERTE RADIO : ${activeRadioIncident.title} — Appuyez pour répondre`
                  : saeivPaceNotice
                    ? `${saeivPaceNotice.title}${
                        saeivPaceNotice.applyAtSimSec !== null
                          ? ` (${Math.max(1, Math.ceil(saeivPaceNotice.applyAtSimSec - telemetry.simTimeSec))} s)`
                          : ''
                      }`
                    : evacuatedEmptyRun && provStation
                      ? `Service partiel : rejoignez l’aiguillage de ${provStation.name} (demi-tour)`
                      : activeIncident ??
                        pccRegulation.holdReason ??
                        pccRegulation.reason ??
                        'Alerte régulation PCC'}
              </span>
            </div>
            <span className="shrink-0 rounded bg-black/35 px-1.5 py-0.5 text-[9px] uppercase text-white">
              Ouvrir
            </span>
          </button>
        )}

        {/* ÉCRAN CENTRAL DYNAMIQUE */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#091018]">
          {activeTab === 'MAP' && !(activeRadioIncident && incidentExpanded) && (
            tram.serviceMode === 'SANS_VOYAGEURS' ||
            tram.serviceMode === 'HORS_SERVICE' ||
            tram.serviceMode === 'DEPOT' ||
            evacuatedEmptyRun ? (
              <div className="flex h-full w-full flex-1 items-center justify-center bg-[#070D14] p-3 select-none">
                <div
                  className={`flex w-full max-w-[260px] flex-col items-center justify-center rounded-xl border-2 px-4 py-5 text-center ${
                    tram.serviceMode === 'HORS_SERVICE'
                      ? 'border-red-500/60 bg-red-950/25 text-red-100'
                      : tram.serviceMode === 'DEPOT'
                        ? 'border-sky-500/60 bg-sky-950/25 text-sky-100'
                        : 'border-amber-500/60 bg-amber-950/25 text-amber-100'
                  }`}
                >
                  <div className="font-display text-lg font-extrabold tracking-widest uppercase sm:text-xl">
                    {tram.serviceMode === 'HORS_SERVICE'
                      ? 'HORS SERVICE'
                      : tram.serviceMode === 'DEPOT'
                        ? 'DÉPÔT'
                        : 'SANS VOYAGEURS'}
                  </div>
                </div>
              </div>
            ) : (
            <div className="relative h-full w-full flex-1 select-none">
              {isWrongSaeivDirection && (
                <div className="pointer-events-none absolute top-1 left-1/2 z-10 -translate-x-1/2 rounded border border-amber-400/60 bg-amber-950/90 px-2 py-0.5 text-[9px] font-bold text-amber-200 shadow">
                  Direction SAEIV inversée — écran figé
                </div>
              )}
              {/* Ligne thermomètre centrée (x ≈ 50%) avec points et flèche montante dynamique */}
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                {/* Tracé complet centré */}
                <path
                  d={`M ${getCurveX(92)} 92 Q 43 50 ${getCurveX(8)} 8`}
                  fill="none"
                  stroke="#1E3A5F"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                {/* Tracé parcouru jusqu'à la flèche */}
                <line
                  x1={getCurveX(anchorY)}
                  y1={anchorY}
                  x2={arrowX}
                  y2={arrowY}
                  stroke="#DC2626"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />

                {thirdSt && thirdSt.id !== nextSt?.id && (
                  <circle
                    cx={getCurveX(thirdY)}
                    cy={thirdY}
                    r="2.1"
                    fill="#091018"
                    stroke={
                      provOrder !== null &&
                      (isCabB ? thirdSt.order < provOrder : thirdSt.order > provOrder)
                        ? '#475569'
                        : thirdSt.order === stations.length
                          ? '#10B981'
                          : '#38BDF8'
                    }
                    strokeWidth="1.2"
                  />
                )}

                {nextSt && nextSt.id !== anchorSt?.id && (
                  <circle
                    cx={getCurveX(nextY)}
                    cy={nextY}
                    r="2.3"
                    fill="#091018"
                    stroke={
                      provOrder !== null && nextSt.order === provOrder
                        ? '#F59E0B'
                        : '#38BDF8'
                    }
                    strokeWidth="1.3"
                  />
                )}

                {anchorSt && (
                  <circle
                    cx={getCurveX(anchorY)}
                    cy={anchorY}
                    r="2.3"
                    fill={atPlatformStation ? '#EF4444' : '#091018'}
                    stroke={atPlatformStation ? '#FCA5A5' : '#94A3B8'}
                    strokeWidth="1.2"
                  />
                )}

                {/* Halo animé sur la prochaine station */}
                {nextSt && nextSt.id !== anchorSt?.id && (
                  <circle
                    cx={getCurveX(nextY)}
                    cy={nextY}
                    r="4.2"
                    fill="none"
                    stroke={provOrder !== null && nextSt.order === provOrder ? '#F59E0B' : '#38BDF8'}
                    strokeWidth="0.9"
                    className="ddu-beacon-pulse"
                  />
                )}

                {/* Flèche rouge dynamique montante centrée sur la ligne */}
                <g transform={`translate(${arrowX}, ${arrowY})`}>
                  <path
                    d="M -2.6 3.5 L 0 -3.2 L 2.6 3.5"
                    fill="none"
                    stroke="#FB7185"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              </svg>

              {/* Lignes arrêts centrées sur la courbe */}
              {thirdSt && thirdSt.id !== nextSt?.id && renderStopRow(thirdSt, thirdY, 'THIRD')}
              {nextSt && nextSt.id !== anchorSt?.id && renderStopRow(nextSt, nextY, 'NEXT')}
              {anchorSt && renderStopRow(anchorSt, anchorY, 'ANCHOR')}

              {(tram.terminusPhase === 'IN_TIROIR' ||
                tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
                tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
                (tram.returnDepartureSimSec !== null || tram.departureCountdownSec !== null) && (
                <div className="pointer-events-none absolute left-1.5 top-1.5 z-10 flex max-w-[46%] flex-col rounded-md border border-sky-500/50 bg-[#0F1B2B]/92 px-1.5 py-1 shadow">
                  <div className="text-[8px] font-extrabold tracking-wide text-sky-300">
                    REPRISE TERMINUS · SAEIV
                  </div>
                  <div className="font-mono-tabular text-[10px] font-extrabold text-white">
                    {formatServiceClock(
                      startMinuteOfDay,
                      tram.returnDepartureSimSec !== null
                        ? telemetry.clockTimeSec +
                            (tram.returnDepartureSimSec - telemetry.simTimeSec)
                        : telemetry.clockTimeSec + (tram.departureCountdownSec ?? 0),
                      false
                    )}
                  </div>
                  <div className="font-mono-tabular text-[8px] font-bold text-slate-200">
                    {(() => {
                      const rem =
                        tram.departureCountdownSec !== null
                          ? Math.max(0, tram.departureCountdownSec)
                          : tram.returnDepartureSimSec !== null
                            ? Math.max(0, tram.returnDepartureSimSec - telemetry.simTimeSec)
                            : 0;
                      if (tram.departureAuthorized || rem <= 15) {
                        return 'DÉPART IMMINENT';
                      }
                      return `Départ dans ${Math.max(1, Math.round(rem / 60))} min`;
                    })()}
                  </div>
                </div>
              )}

              {aheadTramDistanceM !== null && aheadTramDistanceM < 320 && (
                <div className="pointer-events-none absolute bottom-1 left-2 rounded bg-slate-900/85 px-1.5 py-0.5 font-mono-tabular text-[9px] text-amber-300">
                  Rame devant : {aheadTramDistanceM} m
                </div>
              )}
            </div>
            )
          )}

          {activeTab === 'TCMS' && (() => {
            const isT14Line = snapshot.lineId === 'T14';
            const carCount = isT14Line ? 4 : 7;
            const loadPct = Math.min(100, Math.round((tram.passengerCount / Math.max(1, tram.maxPassengers)) * 100));
            const tractionPct = Math.min(100, Math.round((Math.abs(tram.tractionForceKn) / 140) * 100));
            const isTraction = tram.tractionForceKn > 2;
            const isRegen = tram.brakeMode === 'REGEN';
            const isDisc = tram.brakeMode === 'DISC';
            const isFu = tram.isEmergencyBrake || tram.brakeMode === 'EMERGENCY_TRACK';
            const isoCount =
              tram.isolatedLeftDoors.filter(Boolean).length +
              tram.isolatedRightDoors.filter(Boolean).length;
            const pantoColor = tram.powered ? '#22C55E' : '#EF4444';
            const flowClass = isTraction
              ? 'ddu-power-flow'
              : isRegen
                ? 'ddu-power-flow-rev'
                : '';
            const flowColor = isTraction ? '#34D399' : isRegen ? '#38BDF8' : isFu ? '#F43F5E' : '#475569';
            const brakeLabel = isFu
              ? 'FU PATINS'
              : isRegen
                ? 'RÉGÉNÉRATION'
                : isDisc
                  ? 'DISQUES'
                  : tram.coasting
                    ? 'ERRE (ÉCO)'
                    : isTraction
                      ? 'TRACTION'
                      : 'NEUTRE';
            const brakeTone = isFu
              ? 'text-rose-300'
              : isRegen
                ? 'text-sky-300'
                : isDisc
                  ? 'text-amber-300'
                  : tram.coasting
                    ? 'text-teal-300'
                    : isTraction
                      ? 'text-emerald-300'
                      : 'text-slate-400';

            return (
              <div className="ddu-panel-enter flex h-full min-h-0 flex-1 flex-col justify-between gap-1.5 overflow-hidden bg-[#08101A] p-2">
                {/* Schéma articulé de la rame avec pantographe 750V DC et flux d'énergie animé */}
                <div className="rounded-lg border border-slate-800 bg-[#0B1522] px-2 py-1">
                  <div className="mb-0.5 flex items-center justify-between text-[9px] font-semibold">
                    <span className="flex items-center gap-1 text-slate-300">
                      <Zap className="h-3 w-3" style={{ color: pantoColor }} />
                      750V DC · {tram.powered ? 'En tension' : 'Isolé'}
                    </span>
                    <span className={`font-mono-tabular font-bold ${brakeTone}`}>{brakeLabel}</span>
                  </div>
                  <svg viewBox="0 0 320 40" className="h-[38px] w-full">
                    {/* Caténaire + flux d'énergie */}
                    <line x1="6" y1="5" x2="314" y2="5" stroke="#334155" strokeWidth="1.5" />
                    <line
                      x1="12"
                      y1="5"
                      x2="308"
                      y2="5"
                      stroke={tram.powered ? flowColor : '#334155'}
                      strokeWidth="2"
                      strokeDasharray={flowClass ? '6 6' : undefined}
                      className={flowClass}
                    />
                    {/* Pantographe */}
                    <path
                      d={isT14Line ? 'M 152 16 L 160 6 L 168 16' : 'M 114 16 L 122 6 L 130 16'}
                      fill="none"
                      stroke={pantoColor}
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {/* Caisses articulées */}
                    {Array.from({ length: carCount }).map((_, i) => {
                      const gap = 3;
                      const totalW = 296 - gap * (carCount - 1);
                      const cw = totalW / carCount;
                      const x = 12 + i * (cw + gap);
                      const isEnd = i === 0 || i === carCount - 1;
                      const isMotor = isEnd || (!isT14Line && (i === 2 || i === 4));
                      const isActiveCabEnd = (tram.activeCab === 'B' && i === 0) || (tram.activeCab === 'A' && i === carCount - 1);
                      return (
                        <g key={i}>
                          <rect
                            x={x}
                            y={16}
                            width={cw}
                            height={18}
                            rx={isEnd ? 5 : 2}
                            fill={isActiveCabEnd ? (isT14Line ? '#0F766E' : '#0369A1') : '#162232'}
                            stroke={isMotor && (isTraction || isRegen) ? flowColor : '#334155'}
                            strokeWidth="1.2"
                          />
                          <rect
                            x={x + 4}
                            y={20}
                            width={Math.max(4, cw - 8)}
                            height={6}
                            rx={1}
                            fill="#09111B"
                            opacity="0.7"
                          />
                          {/* Bogie moteur indicateur */}
                          {isMotor && (
                            <circle
                              cx={x + cw * 0.5}
                              cy={35}
                              r="2.4"
                              fill={isFu ? '#F43F5E' : isTraction || isRegen ? flowColor : '#475569'}
                            />
                          )}
                          {/* Niveau de charge par caisse */}
                          <rect
                            x={x + 3}
                            y={29}
                            width={Math.max(2, ((cw - 6) * loadPct) / 100)}
                            height={2.5}
                            rx={1}
                            fill={loadPct > 80 ? '#F43F5E' : loadPct > 55 ? '#FBBF24' : '#38BDF8'}
                          />
                        </g>
                      );
                    })}
                  </svg>
                </div>

                {/* Métriques clés TCMS (Effort kN, Adhérence, Éco-conduite, Charge) */}
                <div className="grid grid-cols-4 gap-1.5 text-[10px]">
                  <div className="rounded-lg border border-slate-800 bg-[#0B1522] px-2 py-1">
                    <div className="text-[8px] font-semibold text-slate-400">Effort</div>
                    <div className={`font-mono-tabular text-xs font-extrabold ${brakeTone}`}>
                      {tram.tractionForceKn > 0 ? `+${tram.tractionForceKn.toFixed(0)}` : tram.tractionForceKn.toFixed(0)} kN
                    </div>
                    <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full transition-all duration-150"
                        style={{
                          width: `${tractionPct}%`,
                          backgroundColor: flowColor,
                        }}
                      />
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-[#0B1522] px-2 py-1">
                    <div className="text-[8px] font-semibold text-slate-400">Adhérence</div>
                    <div className="font-mono-tabular text-xs font-extrabold text-sky-200">
                      μ {snapshot.weather.effectiveMu.toFixed(2)}
                    </div>
                    <div className="text-[8px] text-slate-400">
                      Sable {Math.round(tram.sandReservePct)}%
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-[#0B1522] px-2 py-1">
                    <div className="text-[8px] font-semibold text-slate-400">Énergie régén.</div>
                    <div className="font-mono-tabular text-xs font-extrabold text-emerald-300">
                      {tram.regenEnergyKwh.toFixed(1)} kWh
                    </div>
                    <div className="text-[8px] text-slate-400">
                      {tram.coasting ? 'Marche erre' : 'En traction'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-[#0B1522] px-2 py-1">
                    <div className="text-[8px] font-semibold text-slate-400">Sécurité</div>
                    <div className={`font-mono-tabular text-xs font-extrabold ${tram.damaged || isoCount > 0 || tram.vacmaWarning ? 'text-amber-300' : 'text-emerald-300'}`}>
                      {tram.damaged ? 'AVARIE' : tram.vacmaWarning ? 'VACMA !' : isoCount > 0 ? `${isoCount} isol.` : 'OK'}
                    </div>
                    <div className="text-[8px] text-slate-400">
                      Charge {loadPct}%
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {activeTab === 'DOORS' && (() => {
            const count = tram.doorLeftOpenings.length;
            const cabAOp = Math.round((tram.cabADoorOpening ?? 0) * 100);
            const cabBOp = Math.round((tram.cabBDoorOpening ?? 0) * 100);
            const renderDoorCell = (side: 'LEFT' | 'RIGHT', idx: number) => {
              const op = side === 'LEFT' ? (tram.doorLeftOpenings[idx] ?? 0) : (tram.doorRightOpenings[idx] ?? 0);
              const iso = side === 'LEFT' ? tram.isolatedLeftDoors[idx] : tram.isolatedRightDoors[idx];
              const req = side === 'LEFT' ? tram.doorLeftRequests[idx] : tram.doorRightRequests[idx];
              const blocked =
                tram.blockedDoorSide === side &&
                (tram.blockedDoorIndex === idx || tram.blockedDoorIndices?.includes(idx));
              const label = `${side === 'LEFT' ? 'G' : 'D'}${count - idx}`;
              return (
                <div
                  key={`${side}-${idx}`}
                  className={`flex flex-col items-center justify-center rounded border px-1 py-0.5 text-[9px] font-bold ${
                    blocked
                      ? 'border-red-400 bg-red-950/70 text-red-100'
                      : iso
                        ? 'border-amber-400/70 bg-amber-950/50 text-amber-200'
                        : op > 0.08
                          ? 'border-emerald-400/70 bg-emerald-950/50 text-emerald-100'
                          : req
                            ? 'border-sky-400/60 bg-sky-950/40 text-sky-200'
                            : 'border-slate-800 bg-[#0B1522] text-slate-400'
                  }`}
                >
                  <span className="leading-none">{label}</span>
                  <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-slate-900">
                    <div
                      className="h-full transition-all duration-150"
                      style={{
                        width: `${Math.round(op * 100)}%`,
                        backgroundColor: blocked ? '#F43F5E' : iso ? '#F59E0B' : '#34D399',
                      }}
                    />
                  </div>
                </div>
              );
            };
            return (
              <div className="ddu-panel-enter flex h-full min-h-0 flex-1 flex-col justify-between gap-1.5 overflow-hidden bg-[#08101A] p-2">
                <div className="flex items-center justify-between text-[9px] font-semibold">
                  <span className="text-slate-300">
                    Synoptique portes · Mode {tram.doorOpenMode === 'AUTO' ? 'Automatique' : 'Manuel'}
                  </span>
                  <span className={tram.doorsLocked ? 'font-bold text-emerald-300' : 'font-bold text-amber-300'}>
                    {tram.doorsLocked ? 'Verrouillées' : 'Déverrouillées'}
                  </span>
                </div>

                {/* Portes gauche / droite */}
                <div className="flex flex-col gap-1">
                  <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
                    {Array.from({ length: count }).map((_, i) => renderDoorCell('LEFT', i))}
                  </div>
                  <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
                    {Array.from({ length: count }).map((_, i) => renderDoorCell('RIGHT', i))}
                  </div>
                </div>

                {/* Commandes directes des portes coulissantes vitrées Cabine A & Cabine B */}
                <div className="grid grid-cols-2 gap-1.5">
                  {(['B', 'A'] as const).map((cab) => {
                    const isOpen = cab === 'A' ? Boolean(tram.cabADoorOpen) : Boolean(tram.cabBDoorOpen);
                    const pct = cab === 'A' ? cabAOp : cabBOp;
                    return (
                      <button
                        key={cab}
                        type="button"
                        onClick={() => onToggleCabBulkheadDoor?.(cab)}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 text-left text-[10px] font-bold transition active:scale-95 ${
                          isOpen
                            ? 'border-emerald-400/70 bg-emerald-950/50 text-emerald-100'
                            : 'border-slate-700 bg-[#0D1826] text-slate-200 hover:border-sky-400/60'
                        }`}
                      >
                        <span className="truncate">
                          Porte cab. {cab}
                        </span>
                        <span className="font-mono-tabular text-[9px] opacity-85">
                          {isOpen ? `Ouv. ${pct}%` : pct > 0 ? `Ferm. ${pct}%` : 'Fermée'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {activeTab === 'ANNOUNCEMENTS' && (
            <div className="ddu-panel-enter saeiv-scroll grid min-h-0 flex-1 auto-rows-max grid-cols-2 gap-1.5 overflow-y-auto overscroll-contain touch-pan-y p-1.5 sm:grid-cols-3">
              {ANNOUNCEMENT_PRESETS.map((preset) => {
                const justPlayed = lastPlayedId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => triggerPreset(preset.id)}
                    className={`flex min-h-[42px] flex-col justify-center rounded-lg border px-2.5 py-1.5 text-left transition active:scale-95 ${
                      justPlayed
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                        : 'border-slate-700/80 bg-[#121D2B] text-slate-100 hover:border-sky-400/60 hover:bg-[#172638]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-[11px] font-bold">
                        {preset.title}
                      </span>
                      {justPlayed ? (
                        <div className="flex h-3 items-end gap-[2px] shrink-0" aria-hidden="true">
                          <span className="ddu-eq-bar h-2.5 w-[2px] rounded-full bg-emerald-300" style={{ animationDelay: '0ms' }} />
                          <span className="ddu-eq-bar h-3 w-[2px] rounded-full bg-emerald-300" style={{ animationDelay: '140ms' }} />
                          <span className="ddu-eq-bar h-2 w-[2px] rounded-full bg-emerald-300" style={{ animationDelay: '280ms' }} />
                        </div>
                      ) : null}
                    </div>
                    <span className="truncate text-[9px] text-slate-400">
                      {preset.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {(activeTab === 'PCC' || (activeRadioIncident && incidentExpanded)) && (
            <div className="saeiv-scroll flex min-h-0 flex-1 w-full flex-col gap-1.5 overflow-y-auto overscroll-contain touch-pan-y p-2 pb-3">
              {/* Procédure réaliste 3 niveaux (FORTE / MOYENNE / LÉGÈRE) */}
              {accidentRecovery?.active && (() => {
                const sev = accidentRecovery.severity ?? 'MODERATE';
                const sevLabel =
                  sev === 'SEVERE'
                    ? 'COLLISION FORTE'
                    : sev === 'MODERATE'
                      ? 'COLLISION MOYENNE'
                      : 'COLLISION LÉGÈRE';
                const sevBadgeCls =
                  sev === 'SEVERE'
                    ? 'bg-red-500/35 text-red-100 border border-red-400/60'
                    : sev === 'MODERATE'
                      ? 'bg-amber-500/30 text-amber-100 border border-amber-400/60'
                      : 'bg-sky-500/25 text-sky-100 border border-sky-400/60';
                const d = accidentRecovery.damageDetails;
                const dmgItems: string[] = [];
                if (d?.windshieldCracked) dmgItems.push('Pare-brise fissuré');
                if (d?.fairingTorn) dmgItems.push('Carénage arraché');
                if (d?.bogieDerailed) dmgItems.push('Bogie déraillé');
                if (!d?.fairingTorn && d?.fairingDented) dmgItems.push('Carénage enfoncé');
                if (d?.headlightBroken) dmgItems.push('Optique cassée');
                if (d?.obstacleSensorDamaged) dmgItems.push('Capteur obstacle touché');
                if (!d?.fairingDented && !d?.fairingTorn && d?.skirtScratched) dmgItems.push('Jupe avant rayée');

                const constatRem = Math.max(0, Math.ceil(accidentRecovery.constatTimerSec ?? 0));

                return (
                  <div className="shrink-0 rounded-lg border border-rose-400/80 bg-[#1B1016] p-2 shadow-lg">
                    <div className="flex items-center justify-between gap-2 border-b border-rose-500/30 pb-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                        <span className="truncate font-display text-[11px] font-extrabold text-rose-100">
                          {sevLabel}
                        </span>
                      </div>
                      <span className={`shrink-0 rounded px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold ${sevBadgeCls}`}>
                        {accidentRecovery.impactKmh ?? 0} km/h
                      </span>
                    </div>
                    <p className="mt-1 text-[10px] leading-snug text-rose-100/95">
                      {accidentRecovery.summary}
                    </p>
                    {dmgItems.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {dmgItems.map((item) => (
                          <span
                            key={item}
                            className="rounded bg-black/40 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200"
                          >
                            {item}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Étape 1 : Appel PCC + Annonce micro + (Coupure 750V si forte) + Constat extérieur */}
                    {accidentRecovery.step === 'ASSESS_AND_EVACUATE' && (
                      <div className="mt-1.5 flex flex-col gap-1">
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => onCollisionCallPcc?.()}
                            className={`min-h-[30px] rounded-md border px-2 py-1 text-[10px] font-bold transition ${
                              accidentRecovery.pccCalled
                                ? 'border-emerald-400/70 bg-emerald-900/40 text-emerald-100'
                                : 'border-amber-400/80 bg-amber-500/25 text-amber-100 hover:bg-amber-500/35'
                            }`}
                          >
                            {accidentRecovery.pccCalled ? '✓ PCC prévenu' : '1. Appel urgence PCC'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onCollisionAnnounce?.()}
                            className={`min-h-[30px] rounded-md border px-2 py-1 text-[10px] font-bold transition ${
                              accidentRecovery.announcementMade
                                ? 'border-emerald-400/70 bg-emerald-900/40 text-emerald-100'
                                : 'border-sky-400/70 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30'
                            }`}
                          >
                            {accidentRecovery.announcementMade ? '✓ Annonce faite' : '2. Annonce micro'}
                          </button>
                        </div>

                        {sev === 'SEVERE' && (
                          <button
                            type="button"
                            onClick={() => onCollisionCut750v?.()}
                            disabled={Boolean(accidentRecovery.power750vCut)}
                            className={`min-h-[30px] w-full rounded-md border px-2 py-1 text-[10px] font-bold transition ${
                              accidentRecovery.power750vCut
                                ? 'border-emerald-400/60 bg-emerald-950/50 text-emerald-200'
                                : 'border-red-400/80 bg-red-600/35 text-red-100 hover:bg-red-600/50'
                            }`}
                          >
                            {accidentRecovery.power750vCut
                              ? '✓ 750V coupé & voie voisine neutralisée (portes libres)'
                              : '3. Couper 750V & neutraliser voie voisine'}
                          </button>
                        )}

                        {!accidentRecovery.inspectionDone ? (
                          <div className="flex items-center justify-between rounded border border-amber-500/40 bg-amber-950/40 px-2 py-1 text-[9px] font-semibold text-amber-100">
                            <span>
                              {sev === 'SEVERE' && !accidentRecovery.power750vCut
                                ? 'Attente coupure 750V avant sortie'
                                : tram.controlMode === 'WALKING'
                                  ? 'Constat en gilet haute visibilité…'
                                  : 'Sortez en gilet [L] pour le constat'}
                            </span>
                            <span className="font-mono-tabular font-bold text-amber-300">
                              {constatRem} s
                            </span>
                          </div>
                        ) : (
                          !accidentRecovery.passengersEvacuated && (
                            <button
                              type="button"
                              onClick={() => onAccidentEvacuate?.()}
                              className="min-h-[32px] w-full rounded-md border border-amber-400/80 bg-amber-600/30 px-2.5 py-1 text-[10px] font-extrabold text-amber-50 transition hover:bg-amber-600/45"
                            >
                              Évacuer les voyageurs & sécuriser le périmètre
                            </button>
                          )
                        )}
                      </div>
                    )}

                    {/* Étape 2 (MOYENNE / LÉGÈRE) : Rejoindre la prochaine station et débarquer */}
                    {accidentRecovery.step === 'DRIVE_TO_NEXT_STATION_HLP' && (
                      <div className="mt-1.5 flex flex-col gap-1">
                        <div className="text-[10px] font-bold text-sky-200">
                          Rejoignez {accidentRecovery.nextStationDisembarkName ?? 'la prochaine station'} (
                          {sev === 'MODERATE' ? 'max 20 km/h' : 'max 35 km/h'}), passez en Sans voyageurs et débarquez tout le monde.
                        </div>
                        {onSetServiceMode && tram.serviceMode !== 'SANS_VOYAGEURS' && (
                          <button
                            type="button"
                            onClick={() => onSetServiceMode('SANS_VOYAGEURS')}
                            className="min-h-[30px] w-full rounded-md border border-amber-400/80 bg-amber-500/25 px-2 py-1 text-[10px] font-bold text-amber-100 hover:bg-amber-500/35"
                          >
                            Passer la girouette en SANS VOYAGEURS
                          </button>
                        )}
                      </div>
                    )}

                    {/* Étape 3 (MOYENNE / LÉGÈRE) : Vers tiroir ou dépôt SMR */}
                    {accidentRecovery.step === 'ROUTE_TO_SIDING_OR_DEPOT' && (
                      <div className="mt-1.5 flex flex-col gap-1">
                        <div className="text-[10px] font-bold text-emerald-200">
                          {accidentRecovery.targetDestinationLabel}
                        </div>
                        <button
                          type="button"
                          onClick={() => onAccidentClear?.()}
                          className="min-h-[30px] w-full rounded-md border border-emerald-400/75 bg-emerald-600/30 px-2 py-1 text-[10px] font-bold text-emerald-100 hover:bg-emerald-600/45"
                        >
                          Confirmer l’arrivée & clôturer l’incident
                        </button>
                      </div>
                    )}

                    {/* Fin de mission (fallback secours immédiat) */}
                    {accidentRecovery.step === 'END_MISSION_RELIEF' && (
                      <div className="mt-1.5 flex flex-col gap-1">
                        <div className="text-[10px] font-bold text-rose-200">
                          Rame inapte à rouler — relève conducteur sur place.
                        </div>
                        <button
                          type="button"
                          onClick={() => onCollisionFinishMission?.()}
                          className="min-h-[32px] w-full rounded-md border border-rose-400 bg-rose-600/40 px-2 py-1 text-[10px] font-extrabold text-white hover:bg-rose-600/55"
                        >
                          Fin de service / Récapitulatif
                        </button>
                      </div>
                    )}

                    {/* Choix de la suite post-constat */}
                    {accidentRecovery.step === 'CHOOSE_REMOVAL' && (
                      <div className="mt-1.5 flex flex-col gap-1">
                        <div className="text-[9px] font-semibold uppercase tracking-wide text-slate-300">
                          {sev === 'SEVERE'
                            ? 'Rame immobilisée — ordonner le retrait :'
                            : 'Constat terminé — choisir la procédure de retrait :'}
                        </div>
                        <button
                          type="button"
                          onClick={() => onAccidentChooseRemoval?.('TOW_DEPOT')}
                          className="min-h-[32px] w-full rounded-md border border-rose-400/70 bg-rose-600/25 px-2.5 py-1 text-left text-[10px] font-bold text-rose-100 transition hover:bg-rose-600/35"
                        >
                          Demander remorquage rail-route → dépôt SMR
                        </button>
                        {sev !== 'SEVERE' && (
                          <>
                            <button
                              type="button"
                              onClick={() => onAccidentChooseRemoval?.('SIDING_CLEAR')}
                              className="min-h-[32px] w-full rounded-md border border-amber-400/70 bg-amber-600/20 px-2.5 py-1 text-left text-[10px] font-bold text-amber-100 transition hover:bg-amber-600/30"
                            >
                              Repli voie de tiroir / garage (max 15 km/h)
                            </button>
                            <button
                              type="button"
                              onClick={() => onAccidentChooseRemoval?.('HLP_DEPOT')}
                              className="min-h-[32px] w-full rounded-md border border-sky-400/70 bg-sky-600/20 px-2.5 py-1 text-left text-[10px] font-bold text-sky-100 transition hover:bg-sky-600/30"
                            >
                              HLP dégradé → dépôt SMR (max 20 km/h)
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {/* Phase 1 remorquage : approche & attelage rail-route */}
                    {accidentRecovery.step === 'TOW_DISPATCH' && (
                      <div className="mt-1.5 flex flex-col gap-1 rounded border border-amber-500/40 bg-amber-950/40 px-2 py-1.5">
                        <div className="flex items-center justify-between text-[10px] font-bold text-amber-100">
                          <span>Véhicule rail-route en approche & attelage…</span>
                          <span className="font-mono-tabular text-amber-300">
                            {Math.max(1, Math.ceil(accidentRecovery.progressTimerSec))} s
                          </span>
                        </div>
                        <div className="h-1 w-full overflow-hidden rounded-full bg-black/40">
                          <div
                            className="h-full bg-amber-400 transition-all duration-200"
                            style={{
                              width: `${Math.min(100, Math.max(0, (1 - accidentRecovery.progressTimerSec / Math.max(1, accidentRecovery.progressTotalSec)) * 100))}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Phase 2 : remorquage automatique OU conduite HLP / tiroir */}
                    {accidentRecovery.step === 'DRIVING_TO_DEPOT' && (
                      accidentRecovery.removalMode === 'TOW_DEPOT' ? (
                        <div className="mt-1.5 flex flex-col gap-1 rounded border border-sky-500/40 bg-sky-950/40 px-2 py-1.5">
                          <div className="flex items-center justify-between text-[10px] font-bold text-sky-100">
                            <span>Remorquage vers dépôt SMR…</span>
                            <span className="font-mono-tabular text-sky-300">
                              {Math.max(1, Math.ceil(accidentRecovery.progressTimerSec))} s
                            </span>
                          </div>
                          <div className="h-1 w-full overflow-hidden rounded-full bg-black/40">
                            <div
                              className="h-full bg-sky-400 transition-all duration-200"
                              style={{
                                width: `${Math.min(100, Math.max(0, (1 - accidentRecovery.progressTimerSec / Math.max(1, accidentRecovery.progressTotalSec)) * 100))}%`,
                              }}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="mt-1.5 flex flex-col gap-1">
                          <div className="text-[10px] font-bold text-sky-200">
                            {accidentRecovery.targetDestinationLabel}
                          </div>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              onClick={() => onAccidentClear?.()}
                              className="min-h-[30px] flex-1 rounded-md border border-emerald-400/75 bg-emerald-600/30 px-2 py-1 text-[10px] font-bold text-emerald-100 hover:bg-emerald-600/45"
                            >
                              Confirmer arrivée / dégagement
                            </button>
                            {onAccidentCancelHlp && (
                              <button
                                type="button"
                                onClick={() => onAccidentCancelHlp()}
                                className="min-h-[30px] rounded-md border border-slate-500/60 bg-slate-800/70 px-2 py-1 text-[9px] font-semibold text-slate-200 hover:bg-slate-700"
                              >
                                Retour
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    )}

                    {/* Phase 3 : nettoyage rails */}
                    {accidentRecovery.step === 'CLEARING_DEBRIS' && (
                      <div className="mt-1.5 flex items-center justify-between rounded bg-emerald-950/50 px-2 py-1.5 text-[10px] font-bold text-emerald-200">
                        <span>Nettoyage rails & contrôle géométrie…</span>
                        <span className="font-mono-tabular">
                          {Math.max(1, Math.ceil(accidentRecovery.progressTimerSec))} s
                        </span>
                      </div>
                    )}

                    {/* Arrivée SMR / tiroir : récapitulatif final */}
                    {accidentRecovery.step === 'DEPOT_ARRIVAL_SUMMARY' && (
                      <div className="mt-1.5 flex flex-col gap-1.5">
                        <div className="rounded border border-emerald-400/50 bg-emerald-950/50 px-2 py-1 text-[10px] font-bold text-emerald-100">
                          {accidentRecovery.targetDestinationLabel || 'Dépôt SMR atteint'} — voie principale libérée.
                        </div>
                        <button
                          type="button"
                          onClick={() => onCollisionFinishMission?.()}
                          className="min-h-[32px] w-full rounded-md border border-emerald-400 bg-emerald-600/40 px-2 py-1 text-[10px] font-extrabold text-white hover:bg-emerald-600/55"
                        >
                          Fin de service / Récapitulatif
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Incident radio à choix multiples pleine largeur SAEIV */}
              {activeRadioIncident && (
                <div className="shrink-0 rounded-lg border border-amber-400/75 bg-[#121A26] p-2 shadow-lg">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-red-400" />
                      <span className="truncate font-display text-[11px] font-extrabold text-amber-200">
                        {activeRadioIncident.title}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono-tabular text-[11px] font-bold text-sky-300">
                      {Math.max(
                        0,
                        Math.ceil(activeRadioIncident.expiresAtSimSec - telemetry.simTimeSec)
                      )}{' '}
                      s
                    </span>
                  </div>

                  <p className="mt-1 text-[10px] leading-snug text-slate-200">
                    {activeRadioIncident.radioPrompt}
                  </p>

                  <div className="mt-1.5 flex flex-col gap-1">
                    {activeRadioIncident.options.map((opt, idx) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onResolveIncident(opt.id)}
                        className="flex min-h-[34px] w-full items-center justify-between gap-2 rounded-md border border-slate-700 bg-[#182332] px-2.5 py-1 text-left transition hover:border-sky-400 hover:bg-[#1E2C3E] active:scale-[0.99]"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[10px] font-bold text-white">
                            {idx + 1}. {opt.label}
                          </div>
                          <div className="truncate text-[9px] text-slate-400">
                            {opt.summary}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono-tabular text-[10px] font-bold text-amber-300">
                          {opt.delayImpactLabel}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Message d'information PCC (30 km/h, rattrapage ou retour normal) — sans choix, fermeture simple */}
              {saeivPaceNotice && (() => {
                const remApplySec =
                  saeivPaceNotice.applyAtSimSec !== null
                    ? Math.max(0, Math.ceil(saeivPaceNotice.applyAtSimSec - telemetry.simTimeSec))
                    : 0;
                const toneClasses =
                  saeivPaceNotice.targetMode === 'SLOW'
                    ? 'border-amber-400/75 bg-amber-950/65 text-amber-100'
                    : saeivPaceNotice.targetMode === 'CATCHUP'
                      ? 'border-sky-400/75 bg-sky-950/65 text-sky-100'
                      : 'border-emerald-400/75 bg-emerald-950/60 text-emerald-100';
                return (
                  <div className={`shrink-0 rounded-lg border px-2.5 py-2 text-[10px] shadow ${toneClasses}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-[11px] font-extrabold">
                        {saeivPaceNotice.title}
                      </span>
                      <span className="shrink-0 rounded bg-black/40 px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold text-white">
                        {saeivPaceNotice.applyAtSimSec !== null && remApplySec > 0
                          ? `Application dans ${remApplySec} s`
                          : 'Consigne active'}
                      </span>
                    </div>
                    <p className="mt-1 leading-snug opacity-95">{saeivPaceNotice.message}</p>
                    <div className="mt-1.5 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          onDismissPccPaceNotice?.();
                          if (!activeRadioIncident && autoOpenedByPaceRef.current) {
                            autoOpenedByPaceRef.current = false;
                            setActiveTab('MAP');
                          }
                        }}
                        className="rounded border border-white/30 bg-black/35 px-3 py-1 text-[10px] font-bold text-white transition hover:bg-black/55"
                      >
                        Fermer
                      </button>
                    </div>
                  </div>
                );
              })()}

              {!saeivPaceNotice && pendingPlayerPaceMode && pendingPlayerPaceApplyAtSimSec !== null && (
                <div className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-sky-400/55 bg-sky-950/50 px-2.5 py-1.5 text-[10px] text-sky-100">
                  <span className="font-bold">
                    Consigne {pendingPlayerPaceMode === 'SLOW' ? '30 km/h' : 'Rattraper'} en préparation
                  </span>
                  <span className="font-mono-tabular font-bold text-sky-200">
                    {Math.max(1, Math.ceil(pendingPlayerPaceApplyAtSimSec - telemetry.simTimeSec))} s
                  </span>
                </div>
              )}

              {/* Alerte perturbation automatique ligne T9 */}
              {lineDisruption?.active && (
                <div
                  className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[10px] ${
                    lineDisruption.severity === 'CRITICAL'
                      ? 'border-rose-400/70 bg-rose-950/55 text-rose-100'
                      : 'border-amber-400/70 bg-amber-950/55 text-amber-100'
                  }`}
                >
                  <div
                    className={`flex items-center justify-between gap-2 font-bold ${
                      lineDisruption.severity === 'CRITICAL' ? 'text-rose-200' : 'text-amber-200'
                    }`}
                  >
                    <span className="flex items-center gap-1">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      {lineDisruption.isRecovery
                        ? `TRAFIC RÉTABLI LIGNE ${snapshot.lineShortCode ?? 'T9'}`
                        : lineDisruption.level === 'VERY_DISRUPTED' || lineDisruption.severity === 'CRITICAL'
                          ? `TRAFIC TRÈS PERTURBÉ LIGNE ${snapshot.lineShortCode ?? 'T9'}`
                          : `TRAFIC PERTURBÉ LIGNE ${snapshot.lineShortCode ?? 'T9'}`} ({snapshot.lineId === 'T14' ? 'INFOGARE' : 'SIEL'})
                    </span>
                    <span className="font-mono-tabular text-[9px]">
                      Trou max {Math.max(1, Math.round(lineDisruption.maxGapSec / 60))} min
                    </span>
                  </div>
                  <div className="mt-0.5 leading-snug opacity-95">
                    {lineDisruption.message}
                  </div>
                </div>
              )}

              {/* Alerte service partiel après évacuation bagage oublié */}
              {evacuatedEmptyRun && provStation && (
                <div className="shrink-0 rounded-lg border border-amber-400/65 bg-amber-950/50 px-2.5 py-1.5 text-[10px] text-amber-100">
                  <div className="font-bold text-amber-200">
                    SERVICE PARTIEL VIGIPIRATE · RAME ÉVACUÉE (HLP)
                  </div>
                  <div className="mt-0.5 leading-snug text-amber-100/90">
                    Rejoignez la communication (aiguillage) de{' '}
                    <strong>{provStation.name}</strong> pour changer de voie, passer en Cabine B
                    et repartir en sens inverse.
                  </div>
                </div>
              )}

              {/* Ordre STOP PCC actif */}
              {isPccStopActive && (() => {
                const isTrafficInterrupted = pccRegulation.mode === 'TRAFFIC_INTERRUPTED';
                const remSec = isTrafficInterrupted
                  ? Math.max(0, Math.ceil(pccRegulation.interruptionRemainingSec))
                  : pccRegulation.holdUntilNotice
                    ? Math.max(0, Math.ceil(pccRegulation.holdRemainingSec))
                    : Math.max(0, Math.ceil(radioHoldRemainingSec));
                const remFormatted =
                  remSec >= 60
                    ? `${Math.floor(remSec / 60)}m ${String(remSec % 60).padStart(2, '0')}s`
                    : `${remSec} s`;

                return (
                  <div className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-red-400/70 bg-red-950/60 px-2.5 py-1.5">
                    <div className="min-w-0">
                      <div className="text-[10px] font-extrabold text-red-200">
                        {isTrafficInterrupted
                          ? `INTERRUPTION TRAFIC · RESTE ${remFormatted}`
                          : 'ORDRE STOP PCC · ATTENTE JUSQU’À NOUVEL ORDRE'}
                      </div>
                      <div className="text-[9px] leading-snug text-red-200/90">
                        {isTrafficInterrupted
                          ? 'Immobilisez-vous devant R17 puis patientez jusqu’à reprise.'
                          : pccRegulation.holdReason ??
                            pccRegulation.reason ??
                            'Maintenez la rame immobilisée en attente d’autorisation de reprise.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onAckPccHold}
                      className="shrink-0 rounded-md border border-red-300/70 bg-red-700/80 px-2.5 py-1.5 text-[10px] font-bold text-white hover:bg-red-600"
                    >
                      {isTrafficInterrupted ? 'Attendre reprise' : 'Confirmer'}
                    </button>
                  </div>
                );
              })()}

              {/* Interventions visibles en cours sur le terrain */}
              {visibleIncidents.length > 0 && !activeRadioIncident && (
                <div className="shrink-0 rounded-lg border border-sky-500/45 bg-sky-950/35 px-2.5 py-1.5 text-[10px] text-sky-100">
                  <div className="font-bold text-sky-300">
                    INTERVENTION SUR SITE ({visibleIncidents.length})
                  </div>
                  <div className="mt-0.5 flex flex-col gap-0.5">
                    {visibleIncidents.slice(0, 2).map((sc) => (
                      <div key={sc.id} className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold text-white">{sc.label}</span>
                        <span className="shrink-0 font-mono-tabular text-[9px] text-sky-200">
                          {sc.remainingSec < 900
                            ? `${Math.max(1, Math.ceil(sc.remainingSec))} s`
                            : 'En cours'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Actions rapides conducteur <-> PCC */}
              <div className="grid shrink-0 grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={onCallPcc}
                  className="flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#121D2B] px-2 py-1 text-left text-[10px] font-semibold text-slate-100 hover:border-sky-400/60"
                >
                  <Radio className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span className="truncate">Appel PCC</span>
                </button>
                <button
                  type="button"
                  onClick={onRequestPriority}
                  className="flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#121D2B] px-2 py-1 text-left text-[10px] font-semibold text-slate-100 hover:border-sky-400/60"
                >
                  <TrafficCone className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span className="truncate">Priorité feu</span>
                </button>
                <button
                  type="button"
                  onClick={onReportCrowd}
                  className="flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#121D2B] px-2 py-1 text-left text-[10px] font-semibold text-slate-100 hover:border-sky-400/60"
                >
                  <Users className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                  <span className="truncate">Affluence</span>
                </button>
              </div>

              {onSetServiceMode && (
                <div className="shrink-0 rounded-lg border border-slate-700/80 bg-[#0E1722] p-1.5">
                  <div className="mb-1 text-[9px] font-extrabold uppercase tracking-wide text-slate-400">
                    Girouette / Mission (manuel)
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        {
                          mode: 'SANS_VOYAGEURS' as const,
                          label: 'Sans voy.',
                        },
                        {
                          mode: 'HORS_SERVICE' as const,
                          label: 'Hors serv.',
                        },
                        {
                          mode: 'DEPOT' as const,
                          label: 'Dépôt',
                        },
                      ] as const
                    ).map((opt) => {
                      const active = tram.serviceMode === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          onClick={() => onSetServiceMode(opt.mode)}
                          className={`rounded border px-1.5 py-1 text-[9px] font-bold transition ${
                            active
                              ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                              : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-amber-400/60'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => onSetServiceMode('COMMERCIAL_FWD')}
                      className={`truncate rounded border px-1.5 py-1 text-[9px] font-bold transition ${
                        tram.serviceMode === 'COMMERCIAL_FWD' ||
                        (!tram.serviceMode && tram.activeCab === 'A' && !evacuatedEmptyRun)
                          ? 'border-sky-400 bg-sky-500/25 text-sky-100'
                          : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-sky-400/60'
                      }`}
                    >
                      {pccRegulation.provisionalTerminusName
                        ? `${pccRegulation.provisionalTerminusName} / ${stations[stations.length - 1]?.name ?? 'Dir. A'}`
                        : `Dir. ${stations[stations.length - 1]?.name ?? 'Terminus A'}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetServiceMode('COMMERCIAL_REV')}
                      className={`truncate rounded border px-1.5 py-1 text-[9px] font-bold transition ${
                        tram.serviceMode === 'COMMERCIAL_REV' ||
                        (!tram.serviceMode && tram.activeCab === 'B' && !evacuatedEmptyRun)
                          ? 'border-sky-400 bg-sky-500/25 text-sky-100'
                          : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-sky-400/60'
                      }`}
                    >
                      Dir. {stations[0]?.name ?? 'Terminus B'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 5 ONGLETS DDU / TCMS / SAEIV EN BAS DU PUPITRE */}
        <div className="grid shrink-0 grid-cols-5 gap-1 border-t border-slate-800 bg-[#080E16] p-1">
          <button
            type="button"
            title="Carte de ligne"
            aria-label="Carte de ligne"
            onClick={() => {
              setActiveTab('MAP');
              setIncidentExpanded(false);
            }}
            className={`flex min-h-[28px] items-center justify-center gap-1 rounded-md border px-1 text-[9px] font-bold transition whitespace-nowrap shrink-0 ${
              !isFullWidthView
                ? 'border-sky-400 bg-sky-500/18 text-sky-100'
                : 'border-slate-700/80 bg-[#101824] text-slate-300 hover:border-sky-400/60'
            }`}
          >
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span className={isFullWidthView ? 'inline' : 'sr-only'}>Carte</span>
          </button>

          <button
            type="button"
            title="TCMS · Systèmes"
            aria-label="TCMS Systèmes"
            onClick={() => {
              setIncidentExpanded(false);
              setActiveTab((prev) => (prev === 'TCMS' ? 'MAP' : 'TCMS'));
            }}
            className={`flex min-h-[28px] items-center justify-center gap-1 rounded-md border px-1 text-[9px] font-bold transition whitespace-nowrap shrink-0 ${
              activeTab === 'TCMS'
                ? 'border-emerald-400 bg-emerald-500/18 text-emerald-100'
                : 'border-slate-700/80 bg-[#101824] text-slate-300 hover:border-emerald-400/60'
            }`}
          >
            <Activity className="h-3.5 w-3.5 shrink-0" />
            <span className={isFullWidthView ? 'inline' : 'sr-only'}>TCMS</span>
          </button>

          <button
            type="button"
            title="Portes"
            aria-label="Portes"
            onClick={() => {
              setIncidentExpanded(false);
              setActiveTab((prev) => (prev === 'DOORS' ? 'MAP' : 'DOORS'));
            }}
            className={`flex min-h-[28px] items-center justify-center gap-1 rounded-md border px-1 text-[9px] font-bold transition whitespace-nowrap shrink-0 ${
              activeTab === 'DOORS'
                ? 'border-teal-400 bg-teal-500/18 text-teal-100'
                : 'border-slate-700/80 bg-[#101824] text-slate-300 hover:border-teal-400/60'
            }`}
          >
            <DoorOpen className="h-3.5 w-3.5 shrink-0" />
            <span className={isFullWidthView ? 'inline' : 'sr-only'}>Portes</span>
          </button>

          <button
            type="button"
            title="Annonces voyageurs"
            aria-label="Annonces voyageurs"
            onClick={() => {
              setIncidentExpanded(false);
              setActiveTab((prev) => (prev === 'ANNOUNCEMENTS' ? 'MAP' : 'ANNOUNCEMENTS'));
            }}
            className={`flex min-h-[28px] items-center justify-center gap-1 rounded-md border px-1 text-[9px] font-bold transition whitespace-nowrap shrink-0 ${
              activeTab === 'ANNOUNCEMENTS'
                ? 'border-orange-500 bg-orange-500/18 text-orange-100'
                : 'border-slate-700/80 bg-[#101824] text-slate-300 hover:border-orange-400/60'
            }`}
          >
            <Megaphone className="h-3.5 w-3.5 shrink-0" />
            <span className={isFullWidthView ? 'inline' : 'sr-only'}>Annonces</span>
          </button>

          <button
            type="button"
            title={activeRadioIncident ? 'Alerte PCC' : 'Radio PCC'}
            aria-label={activeRadioIncident ? 'Alerte PCC' : 'Radio PCC'}
            onClick={() => {
              if (activeTab === 'PCC') {
                setActiveTab('MAP');
                setIncidentExpanded(false);
              } else {
                setActiveTab('PCC');
                if (activeRadioIncident) setIncidentExpanded(true);
              }
            }}
            className={`flex min-h-[28px] items-center justify-center gap-1 rounded-md border px-1 text-[9px] font-bold transition whitespace-nowrap shrink-0 ${
              hasPccAlert
                ? 'border-red-400 bg-red-500/20 text-red-200'
                : activeTab === 'PCC'
                  ? 'border-orange-500 bg-orange-500/18 text-orange-100'
                  : 'border-slate-700/80 bg-[#101824] text-slate-300 hover:border-orange-400/60'
            }`}
          >
            {isPccStopActive ? (
              <OctagonAlert className="h-3.5 w-3.5 shrink-0 text-red-300" />
            ) : (
              <Radio className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className={isFullWidthView ? 'inline truncate' : 'sr-only'}>
              {activeRadioIncident ? 'Alerte !' : 'PCC'}
            </span>
          </button>
        </div>
      </div>

      {/* BANDE VERTICALE À DROITE DU SAEIV : masquée en mode alerte/menu pleine largeur pour lisibilité maximale */}
      {!isFullWidthView && (
        <div className="flex w-[106px] sm:w-[118px] shrink-0 flex-col justify-between gap-1 border-l border-slate-800 bg-[#080E16] p-1.5">
          {/* 1. Bloc Départ dans [temps] ou STOP PCC */}
          <div
            className={`flex flex-col justify-center rounded-lg border px-1.5 py-1.5 text-center ${
              depBox.tone === 'red'
                ? 'border-red-500/80 bg-red-950/75 text-red-100'
                : depBox.tone === 'emerald'
                  ? 'border-emerald-500/60 bg-emerald-950/55 text-emerald-100'
                  : depBox.tone === 'amber'
                    ? 'border-amber-500/60 bg-amber-950/55 text-amber-100'
                    : depBox.tone === 'sky'
                      ? 'border-sky-500/60 bg-sky-950/55 text-sky-100'
                      : 'border-slate-800 bg-[#0F1724] text-slate-200'
            }`}
          >
            <span className="text-[9px] font-extrabold tracking-wider opacity-85">
              {depBox.header}
            </span>
            <span className="mt-0.5 font-mono-tabular text-sm font-extrabold leading-none">
              {depBox.value}
            </span>
            <span className="mt-0.5 truncate text-[9px] opacity-85">{depBox.sub}</span>
          </div>

          {/* 2. Bloc Retard / Avance */}
          <div
            className={`flex flex-col justify-center rounded-lg border px-1.5 py-1 text-center ${
              delayInfo.tone === 'late'
                ? 'border-red-500/45 bg-red-950/45 text-red-300'
                : delayInfo.tone === 'early'
                  ? 'border-emerald-500/45 bg-emerald-950/45 text-emerald-300'
                  : 'border-slate-800 bg-[#0F1724] text-slate-100'
            }`}
          >
            <span className="text-[9px] font-bold tracking-wider">{delayInfo.label}</span>
            <span className="font-mono-tabular text-xs font-extrabold">{delayInfo.value}</span>
          </div>

          {/* 3. Horloge service */}
          <div className="flex items-center justify-between gap-1 rounded border border-slate-800/80 bg-[#0D1520] px-1.5 py-1 font-mono-tabular text-[10px] text-slate-300">
            <Clock className="h-3 w-3 shrink-0 text-sky-400" />
            <span className="font-bold">
              {formatServiceClock(startMinuteOfDay, telemetry.clockTimeSec, true)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
});
