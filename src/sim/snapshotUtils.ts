import { SimulationSnapshot } from './types';

function shallowEqualObject<T extends object>(a: T | null | undefined, b: T | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a) as (keyof T)[];
  const keysB = Object.keys(b) as (keyof T)[];
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function shallowEqualPrimitiveArray<T>(a: T[], b: T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function shallowEqualObjectArray<T extends object>(a: T[], b: T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!shallowEqualObject(a[i], b[i])) return false;
  }
  return true;
}

function reconcileObject<T extends object>(prev: T, next: T): T {
  return shallowEqualObject(prev, next) ? prev : next;
}

function reconcileNullableObject<T extends object>(prev: T | null, next: T | null): T | null {
  if (prev === next) return prev;
  if (!prev || !next) return next;
  return shallowEqualObject(prev, next) ? prev : next;
}

function reconcileTram(
  prev: SimulationSnapshot['tram'],
  next: SimulationSnapshot['tram']
): SimulationSnapshot['tram'] {
  if (prev === next) return prev;
  const leftOpen = shallowEqualPrimitiveArray(prev.doorLeftOpenings, next.doorLeftOpenings)
    ? prev.doorLeftOpenings
    : next.doorLeftOpenings;
  const rightOpen = shallowEqualPrimitiveArray(prev.doorRightOpenings, next.doorRightOpenings)
    ? prev.doorRightOpenings
    : next.doorRightOpenings;
  const leftStates = shallowEqualPrimitiveArray(prev.doorLeftStates, next.doorLeftStates)
    ? prev.doorLeftStates
    : next.doorLeftStates;
  const rightStates = shallowEqualPrimitiveArray(prev.doorRightStates, next.doorRightStates)
    ? prev.doorRightStates
    : next.doorRightStates;
  const leftReq = shallowEqualPrimitiveArray(prev.doorLeftRequests, next.doorLeftRequests)
    ? prev.doorLeftRequests
    : next.doorLeftRequests;
  const rightReq = shallowEqualPrimitiveArray(prev.doorRightRequests, next.doorRightRequests)
    ? prev.doorRightRequests
    : next.doorRightRequests;
  const isoLeft = shallowEqualPrimitiveArray(prev.isolatedLeftDoors, next.isolatedLeftDoors)
    ? prev.isolatedLeftDoors
    : next.isolatedLeftDoors;
  const isoRight = shallowEqualPrimitiveArray(prev.isolatedRightDoors, next.isolatedRightDoors)
    ? prev.isolatedRightDoors
    : next.isolatedRightDoors;
  const blockedIndices =
    prev.blockedDoorIndices === next.blockedDoorIndices
      ? prev.blockedDoorIndices
      : prev.blockedDoorIndices &&
          next.blockedDoorIndices &&
          shallowEqualPrimitiveArray(prev.blockedDoorIndices, next.blockedDoorIndices)
        ? prev.blockedDoorIndices
        : next.blockedDoorIndices;

  const candidate: SimulationSnapshot['tram'] = {
    ...next,
    doorLeftOpenings: leftOpen,
    doorRightOpenings: rightOpen,
    doorLeftStates: leftStates,
    doorRightStates: rightStates,
    doorLeftRequests: leftReq,
    doorRightRequests: rightReq,
    isolatedLeftDoors: isoLeft,
    isolatedRightDoors: isoRight,
    blockedDoorIndices: blockedIndices,
  };
  return shallowEqualObject(prev, candidate) ? prev : candidate;
}

/**
 * Réconcilie deux instantanés de simulation afin de réutiliser les sous-objets inchangés
 * et d'éviter les re-rendus React inutiles lorsque l'état visible n'a pas varié.
 */
export function reconcileSnapshot(
  prev: SimulationSnapshot,
  next: SimulationSnapshot
): SimulationSnapshot {
  if (prev === next) return prev;

  const structures = prev.structures === next.structures || prev.structures.length === next.structures.length
    ? prev.structures
    : next.structures;
  const sandbox = reconcileObject(prev.sandbox, next.sandbox);
  const tram = reconcileTram(prev.tram, next.tram);
  const walk = reconcileObject(prev.walk, next.walk);
  const interactAction = reconcileNullableObject(prev.interactAction, next.interactAction);
  const doorManualTarget = reconcileNullableObject(prev.doorManualTarget, next.doorManualTarget);
  const weather = reconcileObject(prev.weather, next.weather);
  const upcomingSpeedLimit = reconcileNullableObject(prev.upcomingSpeedLimit, next.upcomingSpeedLimit);
  const nextIntersection = reconcileNullableObject(prev.nextIntersection, next.nextIntersection);
  const terminusSwitch = reconcileNullableObject(prev.terminusSwitch, next.terminusSwitch);
  const tiroirSwitch = reconcileNullableObject(prev.tiroirSwitch, next.tiroirSwitch);
  const terminusTiroirSignals = reconcileObject(prev.terminusTiroirSignals, next.terminusTiroirSignals);
  const originTiroirSignals = reconcileObject(prev.originTiroirSignals, next.originTiroirSignals);
  const orlyDepotSignal = reconcileNullableObject(prev.orlyDepotSignal, next.orlyDepotSignal);
  const telemetry = reconcileObject(prev.telemetry, next.telemetry);
  const pccMessage = reconcileNullableObject(prev.pccMessage, next.pccMessage);
  const announcement = reconcileNullableObject(prev.announcement, next.announcement);
  const toast = reconcileNullableObject(prev.toast, next.toast);
  const lineDisruption = reconcileNullableObject(prev.lineDisruption, next.lineDisruption);

  const atPlatformStation = reconcileNullableObject(prev.atPlatformStation, next.atPlatformStation);
  const activeRadioIncident = reconcileNullableObject(
    prev.activeRadioIncident,
    next.activeRadioIncident
  );
  const crossoverSignals =
    prev.crossoverSignals === next.crossoverSignals
      ? prev.crossoverSignals
      : prev.crossoverSignals &&
          next.crossoverSignals &&
          shallowEqualObjectArray(prev.crossoverSignals, next.crossoverSignals)
        ? prev.crossoverSignals
        : next.crossoverSignals;
  const visibleIncidents =
    prev.visibleIncidents === next.visibleIncidents
      ? prev.visibleIncidents
      : prev.visibleIncidents &&
          next.visibleIncidents &&
          shallowEqualObjectArray(prev.visibleIncidents, next.visibleIncidents)
        ? prev.visibleIncidents
        : next.visibleIncidents;
  const stations = shallowEqualObjectArray(prev.stations, next.stations)
    ? prev.stations
    : next.stations;
  const aheadTrams = shallowEqualObjectArray(prev.aheadTrams, next.aheadTrams)
    ? prev.aheadTrams
    : next.aheadTrams;
  const oppositeTrams = shallowEqualObjectArray(prev.oppositeTrams, next.oppositeTrams)
    ? prev.oppositeTrams
    : next.oppositeTrams;
  const t3aTrams = shallowEqualObjectArray(prev.t3aTrams, next.t3aTrams)
    ? prev.t3aTrams
    : next.t3aTrams;
  const telemetryHistory =
    prev.telemetryHistory.length === next.telemetryHistory.length
      ? prev.telemetryHistory
      : next.telemetryHistory;
  const stationMetrics = shallowEqualObjectArray(prev.stationMetrics, next.stationMetrics)
    ? prev.stationMetrics
    : next.stationMetrics;
  const pccDecisionLog =
    prev.pccDecisionLog.length === next.pccDecisionLog.length &&
    (prev.pccDecisionLog.length === 0 ||
      prev.pccDecisionLog[0]?.id === next.pccDecisionLog[0]?.id)
      ? prev.pccDecisionLog
      : next.pccDecisionLog;
  const powerSections =
    prev.powerSections === next.powerSections
      ? prev.powerSections
      : prev.powerSections &&
          next.powerSections &&
          shallowEqualObjectArray(prev.powerSections, next.powerSections)
        ? prev.powerSections
        : next.powerSections;
  const manualSwitchFaults =
    prev.manualSwitchFaults === next.manualSwitchFaults
      ? prev.manualSwitchFaults
      : prev.manualSwitchFaults &&
          next.manualSwitchFaults &&
          shallowEqualObjectArray(prev.manualSwitchFaults, next.manualSwitchFaults)
        ? prev.manualSwitchFaults
        : next.manualSwitchFaults;
  const nextPowerSection = reconcileNullableObject(
    prev.nextPowerSection ?? null,
    next.nextPowerSection ?? null
  );
  const activeManualSwitchFault = reconcileNullableObject(
    prev.activeManualSwitchFault ?? null,
    next.activeManualSwitchFault ?? null
  );

  const candidate: SimulationSnapshot = {
    ...next,
    structures,
    sandbox,
    tram,
    walk,
    interactAction,
    doorManualTarget,
    weather,
    upcomingSpeedLimit,
    nextIntersection,
    terminusSwitch,
    tiroirSwitch,
    terminusTiroirSignals,
    originTiroirSignals,
    orlyDepotSignal,
    telemetry,
    pccMessage,
    announcement,
    toast,
    lineDisruption,
    atPlatformStation,
    activeRadioIncident,
    crossoverSignals,
    visibleIncidents,
    stations,
    aheadTrams,
    oppositeTrams,
    t3aTrams,
    telemetryHistory,
    stationMetrics,
    pccDecisionLog,
    powerSections,
    manualSwitchFaults,
    nextPowerSection,
    activeManualSwitchFault,
    t14BranchTrams: next.t14BranchTrams,
    esblyHub: next.esblyHub ?? null,
    tunnelFactor: next.tunnelFactor ?? 0,
    activeTunnelLabel: next.activeTunnelLabel ?? null,
    trackSurface: next.trackSurface ?? 'BETON',
    tractionEngaging: next.tractionEngaging ?? false,
    pccRegulation:
      prev.pccRegulation.mode === next.pccRegulation.mode &&
      prev.pccRegulation.reason === next.pccRegulation.reason &&
      prev.pccRegulation.interruptionRemainingSec === next.pccRegulation.interruptionRemainingSec &&
      prev.pccRegulation.holdUntilNotice === next.pccRegulation.holdUntilNotice &&
      prev.pccRegulation.holdRemainingSec === next.pccRegulation.holdRemainingSec &&
      prev.pccRegulation.provisionalTerminusId === next.pccRegulation.provisionalTerminusId &&
      prev.pccRegulation.disruptionAnnouncedCount === next.pccRegulation.disruptionAnnouncedCount &&
      prev.pccRegulation.interruptionElements.length ===
        next.pccRegulation.interruptionElements.length &&
      (prev.pccRegulation.closedStationIds?.length ?? 0) ===
        (next.pccRegulation.closedStationIds?.length ?? 0)
        ? prev.pccRegulation
        : next.pccRegulation,
  };

  return shallowEqualObject(prev, candidate) ? prev : candidate;
}
