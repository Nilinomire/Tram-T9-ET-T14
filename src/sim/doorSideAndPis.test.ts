import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatSaloonPisDepartureLabel,
  isApproachingOrangeSwitchForStation,
  resolveExpectedPlatformSide,
} from './doorSideAndPis';
import type { TerminusSwitchSignal } from './types';

function makeSwitch(overrides: Partial<TerminusSwitchSignal> = {}): TerminusSwitchSignal {
  return {
    id: 'sw-term',
    name: 'Aiguillage Terminus',
    s: 1000,
    switchStartS: 1020,
    switchEndS: 1050,
    aspect: 'ORANGE_DIAGONAL',
    occupiedTimer: 0,
    directToDeparture: true,
    violationLogged: false,
    ...overrides,
  };
}

test('formatSaloonPisDepartureLabel n’affiche rien hors du quai de départ terminus', () => {
  assert.equal(
    formatSaloonPisDepartureLabel({
      isAtDeparturePlatform: false,
      returnDepartureSimSec: 200,
      departureCountdownSec: 120,
      simTimeSec: 80,
    }),
    null
  );
  assert.equal(
    formatSaloonPisDepartureLabel({
      isAtDeparturePlatform: true,
      returnDepartureSimSec: null,
      departureCountdownSec: null,
      simTimeSec: 80,
    }),
    null
  );
});

test('formatSaloonPisDepartureLabel retourne Départ imminent ou Départ dans X min', () => {
  assert.equal(
    formatSaloonPisDepartureLabel({
      isAtDeparturePlatform: true,
      returnDepartureSimSec: 100,
      simTimeSec: 100,
    }),
    'Départ imminent'
  );
  assert.equal(
    formatSaloonPisDepartureLabel({
      isAtDeparturePlatform: true,
      returnDepartureSimSec: 125,
      simTimeSec: 100,
    }),
    'Départ imminent'
  );
  assert.equal(
    formatSaloonPisDepartureLabel({
      isAtDeparturePlatform: true,
      returnDepartureSimSec: 155,
      simTimeSec: 100,
    }),
    'Départ dans 1 min'
  );
  assert.equal(
    formatSaloonPisDepartureLabel({
      isAtDeparturePlatform: true,
      returnDepartureSimSec: 221,
      simTimeSec: 100,
    }),
    'Départ dans 3 min'
  );
  assert.equal(
    formatSaloonPisDepartureLabel({
      isAtDeparturePlatform: true,
      departureCountdownSec: 240,
      simTimeSec: 50,
    }),
    'Départ dans 4 min'
  );
});

test('resolveExpectedPlatformSide anticipe la voie de départ lorsque l’aiguillage est orange', () => {
  // Cabine A sur Voie 1 : quai normal à droite, mais déviation orange vers Voie 2 => gauche
  assert.equal(
    resolveExpectedPlatformSide({
      activeCab: 'A',
      currentLateralX: 0,
      stationPlatformSide: 'RIGHT',
      willCrossDiagonalToDeparture: false,
    }),
    'RIGHT'
  );
  assert.equal(
    resolveExpectedPlatformSide({
      activeCab: 'A',
      currentLateralX: 0,
      stationPlatformSide: 'RIGHT',
      willCrossDiagonalToDeparture: true,
    }),
    'LEFT'
  );

  // Cabine B sur Voie 2 : quai normal à droite, mais déviation orange vers Voie 1 => gauche
  assert.equal(
    resolveExpectedPlatformSide({
      activeCab: 'B',
      currentLateralX: -3.6,
      stationPlatformSide: 'RIGHT',
      willCrossDiagonalToDeparture: false,
    }),
    'RIGHT'
  );
  assert.equal(
    resolveExpectedPlatformSide({
      activeCab: 'B',
      currentLateralX: -3.6,
      stationPlatformSide: 'RIGHT',
      willCrossDiagonalToDeparture: true,
    }),
    'LEFT'
  );
});

test('isApproachingOrangeSwitchForStation détecte uniquement un aiguillage orange en amont de la station cible', () => {
  const swA = makeSwitch({ s: 950, switchStartS: 970, switchEndS: 1000, aspect: 'ORANGE_DIAGONAL' });
  assert.equal(
    isApproachingOrangeSwitchForStation({
      activeCab: 'A',
      tramS: 860,
      tramOnDepartureTrack: false,
      stationS: 1000,
      switchSignal: swA,
    }),
    true
  );
  assert.equal(
    isApproachingOrangeSwitchForStation({
      activeCab: 'A',
      tramS: 860,
      tramOnDepartureTrack: false,
      stationS: 1000,
      switchSignal: makeSwitch({ ...swA, aspect: 'GREEN_VERTICAL' }),
    }),
    false
  );
  assert.equal(
    isApproachingOrangeSwitchForStation({
      activeCab: 'A',
      tramS: 860,
      tramOnDepartureTrack: false,
      stationS: 450,
      switchSignal: swA,
    }),
    false
  );
  assert.equal(
    isApproachingOrangeSwitchForStation({
      activeCab: 'A',
      tramS: 860,
      tramOnDepartureTrack: true,
      stationS: 1000,
      switchSignal: swA,
    }),
    false
  );

  const swB = makeSwitch({ s: 74, switchStartS: 54, switchEndS: 24, aspect: 'ORANGE_DIAGONAL' });
  assert.equal(
    isApproachingOrangeSwitchForStation({
      activeCab: 'B',
      tramS: 180,
      tramOnDepartureTrack: false,
      stationS: 0,
      switchSignal: swB,
    }),
    true
  );
  assert.equal(
    isApproachingOrangeSwitchForStation({
      activeCab: 'B',
      tramS: 180,
      tramOnDepartureTrack: false,
      stationS: 900,
      switchSignal: swB,
    }),
    false
  );

  // Géométrie réelle T9 : terminusSwitch.switchEndS = terminusStation.s - 46
  const realTermSw = makeSwitch({
    s: 1904,
    switchStartS: 1924,
    switchEndS: 1954,
    aspect: 'ORANGE_DIAGONAL',
  });
  assert.equal(
    isApproachingOrangeSwitchForStation({
      activeCab: 'A',
      tramS: 1820,
      tramOnDepartureTrack: false,
      stationS: 2000,
      switchSignal: realTermSw,
    }),
    true
  );
});
