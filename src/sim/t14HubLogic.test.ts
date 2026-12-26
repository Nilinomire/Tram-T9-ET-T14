import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ESBLY_CRECY_THROAT_M,
  ESBLY_MLV_THROAT_M,
  ESBLY_TRACK_1_X,
  ESBLY_TRACK_2_X,
  ESBLY_TRACK_3_X,
  allocateEsblyPlatformTrack,
  computeEsblyThroatX,
  createInitialT14BranchFleet,
  stepT14BranchFleet,
} from './t14HubLogic';

test('allocateEsblyPlatformTrack routes Crecy exclusively to center track Voie 2', () => {
  const res = allocateEsblyPlatformTrack('CRECY', { 1: true, 3: true }, 1);
  assert.equal(res.track, 2);
  assert.equal(res.trackX, ESBLY_TRACK_2_X);
  assert.equal(res.nextMlvParity, 1);
});

test('allocateEsblyPlatformTrack alternates MLV-Chessy between Voie 1 and Voie 3', () => {
  const first = allocateEsblyPlatformTrack('CHESSY', {}, 1);
  assert.equal(first.track, 1);
  assert.equal(first.trackX, ESBLY_TRACK_1_X);
  assert.equal(first.nextMlvParity, 3);

  const second = allocateEsblyPlatformTrack('CHESSY', {}, first.nextMlvParity);
  assert.equal(second.track, 3);
  assert.equal(second.trackX, ESBLY_TRACK_3_X);
  assert.equal(second.nextMlvParity, 1);
});

test('allocateEsblyPlatformTrack avoids occupied MLV outer track', () => {
  const res = allocateEsblyPlatformTrack('CHESSY', { 1: true }, 1);
  assert.equal(res.track, 3);
  assert.equal(res.nextMlvParity, 1);
});

test('computeEsblyThroatX smoothly connects Esbly tracks to Crecy monorail and MLV double track', () => {
  assert.equal(computeEsblyThroatX('CRECY', 0, 2), 0);
  assert.equal(computeEsblyThroatX('CRECY', 20, 1), ESBLY_TRACK_1_X);
  assert.equal(computeEsblyThroatX('CRECY', ESBLY_CRECY_THROAT_M, 1), 0);

  assert.equal(computeEsblyThroatX('MLV', 10, 3, 'OUTBOUND'), ESBLY_TRACK_3_X);
  assert.equal(computeEsblyThroatX('MLV', ESBLY_MLV_THROAT_M, 3, 'OUTBOUND'), 2.2);
  assert.equal(computeEsblyThroatX('MLV', ESBLY_MLV_THROAT_M, 1, 'INBOUND'), -2.2);
});

test('dual-branch fleet simulates both Crecy and Chessy branches simultaneously', () => {
  const init = createInitialT14BranchFleet();
  const crecyStart = init.trams.filter((t) => t.branch === 'CRECY').map((t) => t.distanceFromEsblyM);
  const chessyStart = init.trams.filter((t) => t.branch === 'CHESSY').map((t) => t.distanceFromEsblyM);
  assert.ok(crecyStart.length >= 2);
  assert.ok(chessyStart.length >= 2);

  let trams = init.trams;
  let parity = init.nextMlvTrack;
  let lastHub = null;
  for (let i = 0; i < 40; i++) {
    const out = stepT14BranchFleet(trams, parity, 0.5);
    trams = out.trams;
    parity = out.hub.nextMlvTrack;
    lastHub = out.hub;
  }

  assert.ok(lastHub !== null);
  const crecyMoved = trams
    .filter((t) => t.branch === 'CRECY')
    .some((t, idx) => Math.abs(t.distanceFromEsblyM - crecyStart[idx]) > 5);
  const chessyMoved = trams
    .filter((t) => t.branch === 'CHESSY')
    .some((t, idx) => Math.abs(t.distanceFromEsblyM - chessyStart[idx]) > 5);

  assert.equal(crecyMoved, true);
  assert.equal(chessyMoved, true);
  assert.ok(trams.every((t) => Number.isFinite(t.distanceFromEsblyM) && Number.isFinite(t.speedMs)));
});
