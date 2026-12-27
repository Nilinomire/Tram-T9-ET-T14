/**
 * Rôle : Extrait et sérialise de façon légère le paquet géométrique statique et chaque image d'état (WorkerRenderFrame) envoyés du worker au thread principal.
 * Lit : engine (TramSimulationEngine), types, workerTypes.
 * Modifie : Aucun état dans engine (produit de nouvelles structures sérialisables).
 * Ne doit pas : Dessiner, accéder à window/DOM/React ou conserver des références mutables vers engine.
 */
import type { TramSimulationEngine } from '../tramEngine';
import type { StationSielInfo } from '../types';
import type { WorkerGeometryBundle, WorkerRenderFrame } from './workerTypes';

export function extractWorkerGeometry(
  engine: TramSimulationEngine,
  geometryVersion: number
): WorkerGeometryBundle {
  return {
    geometryVersion,
    lineId: engine.lineId,
    isSingleTrack: engine.isSingleTrack,
    routeLengthM: engine.routeLengthM,
    segments: engine.segments,
    signs: engine.signs,
    speedZones: engine.speedZones,
    structures: engine.structures,
  };
}

export function extractWorkerRenderFrame(
  engine: TramSimulationEngine,
  geometryVersion: number,
  sielCursorStart: number,
  fullSielRefresh: boolean,
  includeSiel = true
): { frame: WorkerRenderFrame; nextSielCursor: number } {
  const activeTerm = engine.getActiveTerminusStation();
  const activeTermS = engine.getActiveTerminusS();
  const termS = engine.getLineTerminusS();

  const aiNoPassengersById: Record<string, string | null> = {};
  for (let i = 0; i < engine.aheadTrams.length; i++) {
    const a = engine.aheadTrams[i];
    aiNoPassengersById[a.id] = engine.getAiNoPassengersDisplay(a);
  }
  for (let i = 0; i < engine.oppositeTrams.length; i++) {
    const o = engine.oppositeTrams[i];
    aiNoPassengersById[o.id] = engine.getAiNoPassengersDisplay(o);
  }

  const camRefS = engine.tram.controlMode === 'WALKING' ? engine.walk.s : engine.tram.s;
  const sielByStationId: Record<string, StationSielInfo> = {};
  const stCount = engine.stations.length;
  if (includeSiel || fullSielRefresh) {
    for (let i = 0; i < stCount; i++) {
      const st = engine.stations[i];
      const nearCam = Math.abs(st.s - camRefS) <= 420;
      const batchMatch =
        fullSielRefresh ||
        i === sielCursorStart ||
        i === (sielCursorStart + 1) % Math.max(1, stCount);
      if (nearCam || batchMatch) {
        sielByStationId[st.id] = engine.getStationSielInfo(st.id);
      }
    }
  }

  // Ne sérialiser que les carrefours et véhicules visibles/audibles autour de la caméra
  const nearbyIntersections = [];
  for (let i = 0; i < engine.intersections.length; i++) {
    const ix = engine.intersections[i];
    if (Math.abs(ix.s - camRefS) <= 440) {
      nearbyIntersections.push(ix);
    }
  }
  const nearbyParallelCars = [];
  for (let i = 0; i < engine.parallelCars.length; i++) {
    const c = engine.parallelCars[i];
    if (Math.abs(c.s - camRefS) <= 380) {
      nearbyParallelCars.push(c);
    }
  }

  const frame: WorkerRenderFrame = {
    geometryVersion,
    status: engine.status,
    direction: engine.direction,
    lineId: engine.lineId,
    isSingleTrack: engine.isSingleTrack,
    routeLengthM: engine.routeLengthM,
    nextStationIndex: engine.nextStationIndex,
    tram: engine.tram,
    walk: engine.walk,
    weather: engine.weather,
    stations: engine.stations,
    intersections: nearbyIntersections,
    aheadTrams: engine.aheadTrams,
    oppositeTrams: engine.oppositeTrams,
    parallelCars: nearbyParallelCars,
    workZone: engine.workZone,
    terminusSwitch: engine.terminusSwitch,
    originSwitch: engine.originSwitch,
    orlyDepotSignal: engine.orlyDepotSignal,
    cabMotion: engine.cabMotion,
    cabLookYaw: engine.cabLookYaw,
    cabLookPitch: engine.cabLookPitch,
    stormFlashIntensity: engine.stormFlashIntensity,
    orlyPlaneProgress: engine.orlyPlaneProgress,
    emergencyVehicleIxId: engine.emergencyVehicleIxId,
    blockingCarIxId: engine.blockingCarIxId,
    visibleIncidents: engine.visibleIncidents,
    t3aTrams: engine.t3aTrams,
    t3aSignalAspect: engine.t3aSignalAspect,
    pccRegulation: engine.pccRegulation,
    evacuatedEmptyRun: engine.evacuatedEmptyRun,
    playerShortTurnStationId: engine.playerShortTurnStationId,
    sandbox: engine.sandbox,
    activeRadioIncident: engine.activeRadioIncident,
    startMinuteOfDay: engine.startMinuteOfDay,
    clockTimeSec: engine.telemetry.clockTimeSec,
    playerRoutedToOrlyDepot: engine.playerRoutedToOrlyDepot,
    playerNoPassengersDisplay: engine.getPlayerNoPassengersDisplay(),
    canonicalForwardDest: engine.getCanonicalForwardDest(),
    canonicalReverseDest: engine.getCanonicalReverseDest(),
    playerDestinationInfo: engine.getPlayerDestinationInfo(),
    activeTerminusStationId: activeTerm.id,
    activeTerminusS: activeTermS,
    crossoverSignals: engine.getCrossoverSignals(),
    terminusTiroirEntryAspect: engine.getTerminusTiroirEntryAspect(termS, 'PLAYER'),
    originTiroirEntryAspect: engine.getOriginTiroirEntryAspect('PLAYER'),
    terminusTiroirBranchExits: [
      engine.isTerminusTiroirBranchExitOpen(termS, 1, 'PLAYER'),
      engine.isTerminusTiroirBranchExitOpen(termS, 2, 'PLAYER'),
    ],
    originTiroirBranchExits: [
      engine.isOriginTiroirBranchExitOpen(1, 'PLAYER'),
      engine.isOriginTiroirBranchExitOpen(2, 'PLAYER'),
    ],
    track1OriginDepartureClear: engine.isTrack1OriginDepartureClear('PLAYER'),
    track2TerminusDepartureClear: engine.isTrack2TerminusDepartureClear(termS, 'PLAYER'),
    aiNoPassengersById,
    sielByStationId,
    interruptionZoneMinS: engine.interruptionZoneMinS,
    interruptionZoneMaxS: engine.interruptionZoneMaxS,
    currentHourDecimal: engine.getCurrentHourDecimal(),
    simTimeSec: engine.telemetry.simTimeSec,
    lastTrack1DepartSimSec: engine.lastTrack1DepartSimSec,
    lastTrack2DepartSimSec: engine.lastTrack2DepartSimSec,
    effectiveHeadwayPhysicalSec: engine.getEffectiveHeadwayPhysicalSec(),
    t14MissionCode: engine.t14MissionCode,
    t14ExpressMode: engine.t14ExpressMode,
    powerSections: engine.powerSections,
    manualSwitchFaults: engine.manualSwitchFaults,
    t14BranchTrams: engine.t14BranchTrams,
    esblyHub: engine.esblyHub,
    tunnelFactor: engine.tunnelFactor,
    activeTunnelLabel: engine.activeTunnelLabel,
    trackSurface: engine.trackSurface,
    tractionEngaging: engine.tractionDelayState.engaging,
  };

  return {
    frame,
    nextSielCursor: stCount > 0 ? (sielCursorStart + 3) % stCount : 0,
  };
}
