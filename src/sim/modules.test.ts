import test from 'node:test';
import assert from 'node:assert/strict';
import { audioEngine } from './audioEngine';
import { PassengerManager } from './modules/passengerManager';
import { TrafficManager } from './modules/trafficManager';
import { WeatherManager, WEATHER_PROFILES } from './modules/weatherManager';
import { reconcileSnapshot } from './snapshotUtils';
import { TramSimulationEngine } from './tramEngine';
import type { AheadTram, PccRegulationState } from './types';
import { extractWorkerGeometry, extractWorkerRenderFrame } from './worker/frameExtractor';
import { SimWorkerProxy } from './worker/simWorkerProxy';

test('reconcileSnapshot préserve les références inchangées et détecte les variations imbriquées', () => {
  const engine = new TramSimulationEngine();
  engine.startRun('SOUTHBOUND', 'DRY', 0, 480, 'REALISTIC', { lineId: 'T9' });

  const s1 = engine.getSnapshot();
  const s2 = engine.getSnapshot();
  const mergedSame = reconcileSnapshot(s1, s2);

  assert.equal(mergedSame, s1);
  assert.equal(mergedSame.tram, s1.tram);
  assert.equal(mergedSame.stations, s1.stations);

  const s3 = { ...s1, tram: { ...s1.tram, speedKmh: s1.tram.speedKmh + 5 } };
  const mergedChanged = reconcileSnapshot(s1, s3);

  assert.notEqual(mergedChanged, s1);
  assert.notEqual(mergedChanged.tram, s1.tram);
  assert.equal(mergedChanged.tram.speedKmh, s1.tram.speedKmh + 5);
  assert.equal(mergedChanged.weather, s1.weather);
  assert.equal(mergedChanged.stations, s1.stations);

  const nextLeftReq = [...s1.tram.doorLeftRequests];
  nextLeftReq[0] = true;
  const s4 = { ...s1, tram: { ...s1.tram, doorLeftRequests: nextLeftReq } };
  const mergedDoorReq = reconcileSnapshot(s1, s4);
  assert.notEqual(mergedDoorReq.tram, s1.tram);
  assert.equal(mergedDoorReq.tram.doorLeftRequests[0], true);
});

test('WeatherManager applique les profils physiques et gère le mode dynamique et le tonnerre', () => {
  const wm = new WeatherManager('DRY');
  assert.equal(wm.weather.active, 'DRY');
  assert.equal(wm.weather.adhesionMu, WEATHER_PROFILES.DRY.mu);

  wm.setMode('STORM');
  assert.equal(wm.weather.active, 'STORM');
  assert.equal(wm.weather.rainIntensity, WEATHER_PROFILES.STORM.rain);
  assert.equal(wm.weather.windStrength, 0.85);

  wm.stormThunderTimer = 0.05;
  const res = wm.update(0.1, 0.1, false);
  assert.equal(res.thunder, true);
  assert.ok(res.flashIntensity > 0.5);

  const dyn = new WeatherManager('DYNAMIC');
  dyn.weather.nextChangeInSec = 0.1;
  let changedLabel = '';
  dyn.update(0.2, 0.5, false, dyn.weather, (lbl) => {
    changedLabel = lbl;
  });
  assert.equal(dyn.weather.active, 'LIGHT_RAIN');
  assert.ok(changedLabel.length > 0);
});

test('PassengerManager calcule descentes, montées et échanges réalistes selon l’état des portes', () => {
  const pm = new PassengerManager();
  assert.equal(pm.calculateAlightCount(120, true, 'HIGH'), 120);
  assert.equal(pm.calculateAlightCount(0, false, 'MEDIUM'), 0);
  assert.equal(pm.calculateBoardCount(40, 0), 0);
  assert.equal(pm.calculateBoardCount(40, 10), 10);

  const closedEx = pm.stepExchange(1, 20, 20, false, 6);
  assert.deepEqual(closedEx, { alighted: 0, boarded: 0 });

  const alightEx = pm.stepExchange(1, 20, 15, true, 6);
  assert.ok(alightEx.alighted > 0 && alightEx.alighted <= 20);
  assert.equal(alightEx.boarded, 0);

  const boardEx = pm.stepExchange(1, 0, 15, true, 6);
  assert.equal(boardEx.alighted, 0);
  assert.ok(boardEx.boarded > 0 && boardEx.boarded <= 15);
});

test('TrafficManager évalue trafic nominal, perturbé (> 10 min cumulées) et très perturbé (> 20 min cumulées)', () => {
  const tm = new TrafficManager();
  const basePcc: PccRegulationState = {
    mode: 'NORMAL',
    reason: null,
    interruptionRemainingSec: 0,
    interruptionElements: [],
    interruptionHoldSignalId: null,
    holdUntilNotice: false,
    holdRemainingSec: 0,
    holdReason: null,
    provisionalTerminusId: null,
    provisionalTerminusName: null,
    provisionalTerminusS: null,
    disruptionAnnouncedCount: 0,
  };

  const nominal = tm.evaluateLineDisruption(360, [], basePcc, false);
  assert.equal(nominal.level, 'NONE');

  const delayedTram = (id: string, s: number, delaySec: number): AheadTram =>
    ({
      id,
      s,
      speedMs: 0,
      delayTimer: delaySec,
    }) as unknown as AheadTram;

  const stillNominal = tm.evaluateLineDisruption(360, [delayedTram('a1', 1200, 320)], basePcc, false);
  assert.equal(stillNominal.level, 'NONE');

  const perturbed = tm.evaluateLineDisruption(
    360,
    [delayedTram('a1', 1200, 320), delayedTram('a2', 2400, 320)],
    basePcc,
    false
  );
  assert.equal(perturbed.level, 'DISRUPTED');

  const severe = tm.evaluateLineDisruption(
    360,
    [delayedTram('a1', 1200, 620), delayedTram('a2', 2400, 620)],
    basePcc,
    false
  );
  assert.equal(severe.level, 'VERY_DISRUPTED');

  const incident = tm.evaluateLineDisruption(360, [], basePcc, true);
  assert.equal(incident.level, 'VERY_DISRUPTED');
});

test('TramAudioEngine capture et rejoue les événements audio du Worker', () => {
  audioEngine.setTimeScale(1);
  audioEngine.setWorkerCaptureMode(true);
  audioEngine.setTimeScale(3);

  const events = audioEngine.drainWorkerEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].method, 'setTimeScale');
  assert.deepEqual(events[0].args, [3]);

  assert.equal(audioEngine.drainWorkerEvents().length, 0);

  audioEngine.setWorkerCaptureMode(false);
  audioEngine.setTimeScale(1);
  assert.equal(audioEngine.getTimeScale(), 1);

  audioEngine.replayWorkerEvents(events);
  assert.equal(audioEngine.getTimeScale(), 3);
  assert.equal(audioEngine.getVoiceSpeedScale(), 3);
  audioEngine.setTimeScale(1);
});

test('frameExtractor et SimWorkerProxy fonctionnent en fallback local hors navigateur', () => {
  const engine = new TramSimulationEngine();
  engine.isWorkerHost = true;
  engine.startRun('SOUTHBOUND', 'DRY', 0, 480, 'REALISTIC', { lineId: 'T9' });

  const geo = extractWorkerGeometry(engine, 1);
  assert.equal(geo.lineId, 'T9');
  assert.ok(geo.segments.length > 0);
  assert.ok(geo.routeLengthM > 0);

  const { frame, nextSielCursor } = extractWorkerRenderFrame(engine, 1, 0, true);
  assert.equal(frame.lineId, 'T9');
  assert.ok(frame.stations.length > 0);
  assert.ok(Object.keys(frame.sielByStationId).length === frame.stations.length);
  assert.equal(typeof frame.playerDestinationInfo.station.name, 'string');
  assert.ok(nextSielCursor >= 0 && nextSielCursor < frame.stations.length);

  const proxy = new SimWorkerProxy();
  proxy.startRun('SOUTHBOUND', 'DRY', 0, 480, 'REALISTIC', { lineId: 'T9' });
  const t0 = proxy.telemetry.simTimeSec;
  proxy.update(0.1);
  assert.ok(proxy.telemetry.simTimeSec > t0);
  const siel = proxy.getStationSielInfo(proxy.stations[0].id);
  assert.equal(siel.stationId, proxy.stations[0].id);
  proxy.dispose();
});
