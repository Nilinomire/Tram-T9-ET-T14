import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeArrivingPassengersPerTick,
  computeSeedPlatformPassengers,
  getPassengerDemandProfile,
} from './passengerDemandModel';

test('les heures de pointe ont un débit plus élevé et des vagues plus fréquentes que les heures creuses', () => {
  const peakAm = getPassengerDemandProfile(8.0);
  const peakPm = getPassengerDemandProfile(18.0);
  const midday = getPassengerDemandProfile(12.5);
  const evening = getPassengerDemandProfile(21.0);
  const night = getPassengerDemandProfile(23.5);

  assert.equal(peakAm.period, 'PEAK_AM');
  assert.equal(peakPm.period, 'PEAK_PM');
  assert.equal(midday.period, 'MIDDAY');
  assert.equal(evening.period, 'OFF_PEAK');
  assert.equal(night.period, 'NIGHT');

  assert.ok(peakAm.rateMultiplier > midday.rateMultiplier);
  assert.ok(peakPm.rateMultiplier > midday.rateMultiplier);
  assert.ok(midday.rateMultiplier > evening.rateMultiplier);
  assert.ok(evening.rateMultiplier > night.rateMultiplier);

  assert.ok(peakAm.tickIntervalSec < midday.tickIntervalSec);
  assert.ok(peakPm.tickIntervalSec < midday.tickIntervalSec);
  assert.ok(midday.tickIntervalSec < evening.tickIntervalSec);
  assert.ok(evening.tickIntervalSec < night.tickIntervalSec);
});

test('le flux cumulé par minute en pointe reste nettement supérieur à la nuit tout en restant équilibré par la fréquence', () => {
  const basePax = 8;
  const peakAmProf = getPassengerDemandProfile(8.0);
  const nightProf = getPassengerDemandProfile(23.5);

  const perTickPeak = computeArrivingPassengersPerTick({
    paxPer30Sec: basePax,
    hourDecimal: 8.0,
    aiFactor: 1,
    disruptionFactor: 1,
    demandMultiplier: 1,
    jitter: 1,
  });
  const perTickNight = computeArrivingPassengersPerTick({
    paxPer30Sec: basePax,
    hourDecimal: 23.5,
    aiFactor: 1,
    disruptionFactor: 1,
    demandMultiplier: 1,
    jitter: 1,
  });

  const perMinPeak = perTickPeak * (60 / peakAmProf.tickIntervalSec);
  const perMinNight = perTickNight * (60 / nightProf.tickIntervalSec);
  assert.ok(perMinPeak > perMinNight * 4, `peak=${perMinPeak}/min vs night=${perMinNight}/min`);

  // Contrebalancé par la fréquence : 3 min en pointe matin vs 8 min la nuit
  const perTramPeak = perMinPeak * 3;
  const perTramNight = perMinNight * 8;
  assert.ok(perTramPeak > perTramNight, `perTramPeak=${perTramPeak} vs perTramNight=${perTramNight}`);
  assert.ok(perTramPeak < 300, 'reste raisonnable pour une rame Citadis 405');
});

test('computeSeedPlatformPassengers respecte le plafond et le créneau horaire', () => {
  const peakSeed = computeSeedPlatformPassengers(10, 180, 1, 8.0, 1.0);
  const offPeakSeed = computeSeedPlatformPassengers(10, 180, 1, 21.0, 1.0);
  assert.ok(peakSeed > offPeakSeed * 3);

  const capped = computeSeedPlatformPassengers(20, 600, 1, 8.0, 1.0, 320);
  assert.equal(capped, 320);
});
