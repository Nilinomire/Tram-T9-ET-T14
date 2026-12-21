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

function postState(seq?: number, forceGeometry = false, fullSiel = false, lookTs?: number) {
  const geoChanged = checkGeometryChanged() || forceGeometry;
  const { frame, nextSielCursor } = extractWorkerRenderFrame(
    engine,
    geometryVersion,
    sielCursor,
    fullSiel
  );
  sielCursor = nextSielCursor;

  const snapshot = engine.getSnapshot();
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
        postState(undefined, true, true);
        break;
      }
      case 'STEP': {
        engine.update(msg.dt);
        postState(msg.seq, false, false);
        break;
      }
      case 'CALL': {
        const fn = (engine as unknown as Record<string, unknown>)[msg.method];
        if (typeof fn === 'function') {
          (fn as (...args: unknown[]) => unknown).apply(engine, msg.args);
        }
        postState(undefined, false, true, msg.lookTs);
        break;
      }
      case 'SET_STATUS': {
        engine.status = msg.status;
        postState(undefined, false, false);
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
