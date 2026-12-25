import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildT14RouteData,
  getT14HeadwayMinutesAtHour,
  getT14OppositeTrackOffsetAt,
} from './t14LineData';

test('T14-A, T14-B, and T14-C build valid symmetric Aller/Retour routes', () => {
  const aFwd = buildT14RouteData('SOUTHBOUND', 0, 'T14-A', false);
  const aRev = buildT14RouteData('NORTHBOUND', 0, 'T14-A', false);
  assert.equal(aFwd.stations.length, aRev.stations.length);
  assert.equal(aFwd.stations[0].name, 'Esbly');
  assert.equal(aFwd.stations[aFwd.stations.length - 1].name, 'Crécy-la-Chapelle');
  assert.equal(aRev.stations[0].name, 'Crécy-la-Chapelle');
  assert.equal(aRev.stations[aRev.stations.length - 1].name, 'Esbly');

  const bFwd = buildT14RouteData('SOUTHBOUND', 0, 'T14-B', false);
  assert.equal(bFwd.stations[0].name, 'Esbly');
  assert.equal(bFwd.stations[bFwd.stations.length - 1].name, 'Marne-la-Vallée – Chessy');
  assert.ok(bFwd.stations.some((s) => s.hasTourists));

  const cFwd = buildT14RouteData('SOUTHBOUND', 0, 'T14-C', false);
  const cRev = buildT14RouteData('NORTHBOUND', 0, 'T14-C', false);
  assert.equal(cFwd.stations.length, cRev.stations.length);
  assert.ok(cFwd.powerSections.some((z) => z.kind === 'CHANGEOVER_25KV_750V'));
  assert.ok(cFwd.stations.some((s) => s.name === 'Esbly'));
});

test('T14-A express mode skips Montry and Villiers', () => {
  const exp = buildT14RouteData('SOUTHBOUND', 0, 'T14-A', true);
  const skipped = exp.stations.filter((s) => s.isSkippedExpress).map((s) => s.name);
  assert.ok(skipped.some((n) => n.includes('Montry')));
  assert.ok(skipped.some((n) => n.includes('Villiers')));
});

test('Couilly passing loop and Chessy double track expose non-zero opposite track offset', () => {
  const cRoute = buildT14RouteData('SOUTHBOUND', 0, 'T14-C', false);
  const couilly = cRoute.stations.find((s) => s.name.includes('Couilly'));
  assert.ok(couilly?.hasPassingLoop);
  const chessy = cRoute.stations.find((s) => s.name.includes('Chessy'));
  assert.ok(chessy);
  assert.notEqual(getT14OppositeTrackOffsetAt(cRoute.stations, chessy.s), 0);
  assert.ok(getT14HeadwayMinutesAtHour(8, 'T14-B') < getT14HeadwayMinutesAtHour(8, 'T14-A'));
});
