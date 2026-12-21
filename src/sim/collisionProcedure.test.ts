import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyCollisionSeverity,
  evaluateStationPassThroughRules,
  getCollisionProfile,
  getServiceModeDisplayLabel,
  isNoPassengersServiceMode,
  shouldBlockStationExitR17,
} from './collisionProcedure';

describe('collisionProcedure', () => {
  it('classifies LIGHT, MODERATE, and SEVERE collisions accurately', () => {
    assert.equal(
      classifyCollisionSeverity({ impactKmh: 9, targetKind: 'CAR', impactAngle: 'FRONT' }),
      'LIGHT'
    );
    assert.equal(
      classifyCollisionSeverity({ impactKmh: 14.9, targetKind: 'TRAM', impactAngle: 'FRONT' }),
      'LIGHT'
    );
    assert.equal(
      classifyCollisionSeverity({ impactKmh: 15, targetKind: 'TRAM', impactAngle: 'FRONT' }),
      'MODERATE'
    );
    assert.equal(
      classifyCollisionSeverity({ impactKmh: 22, targetKind: 'CAR', impactAngle: 'SIDE' }),
      'MODERATE'
    );
    assert.equal(
      classifyCollisionSeverity({ impactKmh: 30, targetKind: 'TRAM', impactAngle: 'FRONT' }),
      'SEVERE'
    );
    assert.equal(
      classifyCollisionSeverity({ impactKmh: 18, targetKind: 'HEAVY_VEHICLE', impactAngle: 'SIDE' }),
      'SEVERE'
    );
  });

  it('returns distinct damage and procedure profiles for each severity', () => {
    const severe = getCollisionProfile('SEVERE');
    assert.equal(severe.requires750vCut, true);
    assert.equal(severe.doorsLockedUntil750vCut, true);
    assert.equal(severe.immobilizedPermanently, true);
    assert.equal(severe.damageDetails.windshieldCracked, true);
    assert.equal(severe.damageDetails.bogieDerailed, true);
    assert.equal(severe.destinationKind, 'RELIEF_END');

    const moderate = getCollisionProfile('MODERATE');
    assert.equal(moderate.requires750vCut, false);
    assert.equal(moderate.maxSpeedAfterClearanceKmh, 20);
    assert.equal(moderate.requiresNextStationDisembark, true);
    assert.equal(moderate.damageDetails.headlightBroken, true);
    assert.equal(moderate.destinationKind, 'SIDING_OR_DEPOT');

    const light = getCollisionProfile('LIGHT');
    assert.equal(light.maxSpeedAfterClearanceKmh, 50);
    assert.equal(light.requiresNextStationDisembark, true);
    assert.equal(light.damageDetails.skirtScratched, true);
    assert.equal(light.damageDetails.fairingTorn, false);
    assert.equal(light.destinationKind, 'DEPOT_SMR');
  });

  it('identifies no-passenger service modes correctly', () => {
    assert.equal(isNoPassengersServiceMode('SANS_VOYAGEURS'), true);
    assert.equal(isNoPassengersServiceMode('HORS_SERVICE'), true);
    assert.equal(isNoPassengersServiceMode('DEPOT'), true);
    assert.equal(isNoPassengersServiceMode('COMMERCIAL_FWD'), false);
    assert.equal(isNoPassengersServiceMode('COMMERCIAL_REV'), false);
    assert.equal(isNoPassengersServiceMode(undefined), false);

    assert.equal(getServiceModeDisplayLabel('SANS_VOYAGEURS'), 'SANS VOYAGEURS');
    assert.equal(getServiceModeDisplayLabel('HORS_SERVICE'), 'HORS SERVICE');
    assert.equal(getServiceModeDisplayLabel('DEPOT'), 'DÉPÔT');
    assert.equal(getServiceModeDisplayLabel('COMMERCIAL_FWD'), null);
  });

  it('unblocks R17 exit signal for non-stopping HLP/no-pax trams', () => {
    // Non-stopping no-pax tram cruising past platform
    assert.equal(
      shouldBlockStationExitR17({
        playerAtExit: true,
        playerReadyToDepart: false,
        playerDoorsOpenOrUnlocked: false,
        playerExitSigArmed: false,
        playerNoPax: true,
        playerStoppedAtPlatformSec: 0,
        aheadAtExitExists: false,
        aheadTakesPrecedence: false,
        aheadDwelling: false,
      }),
      false
    );

    // No-pax tram that actually stopped > 2 s and opened doors
    assert.equal(
      shouldBlockStationExitR17({
        playerAtExit: true,
        playerReadyToDepart: false,
        playerDoorsOpenOrUnlocked: true,
        playerExitSigArmed: false,
        playerNoPax: true,
        playerStoppedAtPlatformSec: 3.1,
        aheadAtExitExists: false,
        aheadTakesPrecedence: false,
        aheadDwelling: false,
      }),
      true
    );

    // Commercial tram with doors unlocked and exit not armed
    assert.equal(
      shouldBlockStationExitR17({
        playerAtExit: true,
        playerReadyToDepart: true,
        playerDoorsOpenOrUnlocked: true,
        playerExitSigArmed: false,
        playerNoPax: false,
        playerStoppedAtPlatformSec: 5.0,
        aheadAtExitExists: false,
        aheadTakesPrecedence: false,
        aheadDwelling: false,
      }),
      true
    );
  });

  it('flags overspeed and missing gong when passing a station without passengers', () => {
    assert.deepEqual(
      evaluateStationPassThroughRules({
        isNoPax: true,
        speedKmh: 32,
        lastGongAgoSec: 25,
        hasStoppedAtStation: false,
      }),
      { overspeed: true, missingGong: true }
    );
    assert.deepEqual(
      evaluateStationPassThroughRules({
        isNoPax: true,
        speedKmh: 19,
        lastGongAgoSec: 5,
        hasStoppedAtStation: false,
      }),
      { overspeed: false, missingGong: false }
    );
  });
});
