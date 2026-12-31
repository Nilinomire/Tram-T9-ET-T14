/**
 * Rôle : Point d'entrée du Web Worker hébergeant TramSimulationEngine hors du thread UI et traitant START_RUN, STEP, CALL, SET_STATUS et GET_SIEL.
 * Lit : WorkerInboundMessage (workerTypes), audioEngine (mode capture), frameExtractor, tramEngine.
 * Modifie : L'instance engine hébergée dans le worker et poste WorkerOutboundMessage vers le thread principal.
 * Ne doit pas : Accéder au DOM, à Canvas ou à React, ni jouer de l'audio WebAudio directement dans le worker.
 */
import { audioEngine } from '../audioEngine';
import { TramSimulationEngine } from '../tramEngine';
import { extractWorkerGeometry, extractWorkerRenderFrame } from './frameExtractor';
import type { WorkerInboundMessage, WorkerOutboundMessage } from './workerTypes';

audioEngine.setWorkerCaptureMode(true);

const engine = new TramSimulationEngine();
engine.isWorkerHost = true;

let geometryVersion = 1;
let lastGeoLine = engine.lineId;
let lastGeoRouteLen = engine.routeLengthM;
let lastGeoSegmentsRef = engine.segments;
let sielCursor = 0;

let lastSnapshotPostMs = 0;
let lastSielPostMs = 0;

const LOOK_ONLY_METHODS = new Set([
  'adjustCabLook',
  'adjustWalkLook',
  'resetCabLook',
  'setWalkInput',
]);

const FULL_SIEL_METHODS = new Set([
  'switchToCab',
  'switchActiveCabFree',
  'setPlayerServiceMode',
  'callPccForCollision',
  'announceCollision',
  'cut750vForCollision',
  'completeCollisionInspection',
  'finishCollisionMission',
  'setSandboxTimeScale',
  'setPccMode',
  'setPccRegulationMode',
  'triggerPccDisruption',
  'clearPccDisruption',
  'teleportWalkToStation',
  'setSandboxStartMinute',
  'recalculateAllSignals',
  'pccDebugRecalculateAllSchedules',
  'setT14Mission',
  'triggerManualSwitchFault',
  'throwManualSwitch',
]);

function checkGeometryChanged(): boolean {
  if (
    lastGeoLine !== engine.lineId ||
    lastGeoRouteLen !== engine.routeLengthM ||
    lastGeoSegmentsRef !== engine.segments
  ) {
    lastGeoLine = engine.lineId;
    lastGeoRouteLen = engine.routeLengthM;
    lastGeoSegmentsRef = engine.segments;
    geometryVersion += 1;
    return true;
  }
  return false;
}

function postState(
  seq?: number,
  forceGeometry = false,
  fullSiel = false,
  lookTs?: number,
  forceSnapshot = false
) {
  const now = performance.now();
  const geoChanged = checkGeometryChanged() || forceGeometry;
  const includeSiel = fullSiel || now - lastSielPostMs >= 450;
  if (includeSiel) lastSielPostMs = now;

  const { frame, nextSielCursor } = extractWorkerRenderFrame(
    engine,
    geometryVersion,
    sielCursor,
    fullSiel,
    includeSiel
  );
  if (includeSiel) sielCursor = nextSielCursor;

  const includeSnapshot = forceSnapshot || now - lastSnapshotPostMs >= 220;
  let snapshot: ReturnType<TramSimulationEngine['getSnapshot']> | undefined;
  if (includeSnapshot) {
    lastSnapshotPostMs = now;
    snapshot = engine.getSnapshot();
  }
  const audioEvents = audioEngine.drainWorkerEvents();

  const msg: WorkerOutboundMessage = {
    type: 'STATE',
    seq,
    lookTs,
    frame,
    geometry: geoChanged ? extractWorkerGeometry(engine, geometryVersion) : undefined,
    snapshot,
    audioEvents,
  };
  self.postMessage(msg);
}

self.onmessage = (ev: MessageEvent<WorkerInboundMessage>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'START_RUN': {
        audioEngine.drainWorkerEvents();
        engine.startRun(
          msg.direction,
          msg.weatherMode,
          msg.startStationIdx,
          msg.startMinuteOfDay,
          msg.realismLevel,
          msg.opts
        );
        postState(undefined, true, true, undefined, true);
        break;
      }
      case 'STEP': {
        const isFastScale = engine.sandbox.timeScale > 6;
        if (!isFastScale && msg.dt > 0.038) {
          engine.update(msg.dt * 0.5);
          engine.update(msg.dt * 0.5);
        } else {
          engine.update(msg.dt);
        }
        postState(msg.seq, false, false, undefined, false);
        break;
      }
      case 'CALL': {
        const fn = (engine as unknown as Record<string, unknown>)[msg.method];
        if (typeof fn === 'function') {
          (fn as (...args: unknown[]) => unknown).apply(engine, msg.args);
        }
        const isLookOnly = LOOK_ONLY_METHODS.has(msg.method);
        const needFullSiel = FULL_SIEL_METHODS.has(msg.method);
        postState(undefined, false, needFullSiel, msg.lookTs, !isLookOnly);
        break;
      }
      case 'SET_STATUS': {
        engine.status = msg.status;
        postState(undefined, false, false, undefined, true);
        break;
      }
      case 'GET_SIEL': {
        const info = engine.getStationSielInfo(msg.stationId);
        const reply: WorkerOutboundMessage = {
          type: 'SIEL',
          stationId: msg.stationId,
          info,
        };
        self.postMessage(reply);
        break;
      }
    }
  } catch (err) {
    const errMsg: WorkerOutboundMessage = {
      type: 'ERROR',
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(errMsg);
  }
};
