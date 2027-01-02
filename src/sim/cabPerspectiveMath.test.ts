import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAB_LOOK_LIMITS,
  clampCabLook,
  commandToHandleRatio,
  computeCabOverlayTransform,
  computeEffortGaugeState,
  computeRotaryAngleDeg,
  cycleRotaryIndex,
  detectManipulatorHaptic,
  isCabLookOffCenter,
  mapManipulatorPointerToCommand,
  shouldShowStationaryDoorView,
} from './cabPerspectiveMath';

test('clampCabLook enforces symmetric yaw and ergonomic up/down pitch bounds', () => {
  const clampedHigh = clampCabLook(3.5, 2.0);
  assert.equal(clampedHigh.yaw, CAB_LOOK_LIMITS.maxYaw);
  assert.equal(clampedHigh.pitch, CAB_LOOK_LIMITS.maxPitch);

  const clampedLow = clampCabLook(-2.4, -1.5);
  assert.equal(clampedLow.yaw, CAB_LOOK_LIMITS.minYaw);
  assert.equal(clampedLow.pitch, CAB_LOOK_LIMITS.minPitch);

  assert.equal(isCabLookOffCenter(0, 0), false);
  assert.equal(isCabLookOffCenter(0.03, -0.02), false);
  assert.equal(isCabLookOffCenter(0.08, 0), true);
  assert.equal(isCabLookOffCenter(0, -0.09), true);
});

test('computeCabOverlayTransform locks frame, canvas A-pillars, and cab desk into one rigid body with zero drift', () => {
  const neutral = computeCabOverlayTransform({
    cabLookYaw: 0,
    cabLookPitch: 0,
    cabSwayX: 0,
    cabSwayY: 0,
    microSwayX: 0,
    microSwayY: 0,
    rollRad: 0,
    viewportW: 1200,
    viewportH: 800,
  });
  assert.equal(neutral.deskTranslateX, 0);
  assert.equal(neutral.deskTranslateY, 0);
  assert.equal(neutral.frameTranslateX, 0);
  assert.equal(neutral.frameTranslateY, 0);
  assert.equal(neutral.deskRotateXDeg, 0);
  assert.equal(neutral.deskRotateYDeg, 0);

  const upView = computeCabOverlayTransform({
    cabLookYaw: 0,
    cabLookPitch: 0.3,
    cabSwayX: 3,
    cabSwayY: -2,
    microSwayX: 1,
    microSwayY: 2,
    rollRad: 0,
    viewportW: 1200,
    viewportH: 800,
  });
  // Looking UP shifts the ENTIRE rigid cab down together with exact 0px relative drift
  assert.equal(upView.deskTranslateX, upView.frameTranslateX);
  assert.equal(upView.deskTranslateY, upView.frameTranslateY);
  assert.equal(upView.deskTranslateX, upView.canvasSwayX);
  assert.equal(upView.deskTranslateY, upView.canvasSwayY);
  assert.ok(upView.deskTranslateY > 250);
  assert.equal(upView.deskRotateXDeg, 0);

  const downView = computeCabOverlayTransform({
    cabLookYaw: 0,
    cabLookPitch: -0.3,
    cabSwayX: 0,
    cabSwayY: 0,
    microSwayX: 0,
    microSwayY: 0,
    rollRad: 0,
    viewportW: 1200,
    viewportH: 800,
  });
  // Looking DOWN lifts the entire rigid cab up together with zero drift
  assert.equal(downView.deskTranslateY, downView.frameTranslateY);
  assert.ok(downView.deskTranslateY < -200);

  const rightView = computeCabOverlayTransform({
    cabLookYaw: 0.6,
    cabLookPitch: 0,
    cabSwayX: 2,
    cabSwayY: -1,
    microSwayX: 0.5,
    microSwayY: -0.5,
    rollRad: 0.04,
    viewportW: 1200,
    viewportH: 800,
  });
  // Turning head RIGHT shifts the entire rigid cab strongly LEFT with 0px relative drift
  assert.ok(rightView.frameTranslateX < -500);
  assert.equal(rightView.deskTranslateX, rightView.frameTranslateX);
  assert.equal(rightView.deskTranslateX, rightView.canvasSwayX);
  assert.equal(rightView.deskTranslateY, rightView.frameTranslateY);
  assert.equal(rightView.deskRotateYDeg, 0);
  assert.ok(rightView.rotateDeg > 0 && rightView.rotateDeg < 2);

  const leftView = computeCabOverlayTransform({
    cabLookYaw: -0.6,
    cabLookPitch: 0,
    cabSwayX: 0,
    cabSwayY: 0,
    microSwayX: 0,
    microSwayY: 0,
    rollRad: 0,
    viewportW: 1200,
    viewportH: 800,
  });
  assert.ok(leftView.deskTranslateX > 500);
  assert.equal(leftView.deskTranslateX, leftView.frameTranslateX);
});

test('shouldShowStationaryDoorView shows doors when stopped or unlocked and digital speedometer when moving', () => {
  assert.equal(shouldShowStationaryDoorView(0, 'OPEN', false), true);
  assert.equal(shouldShowStationaryDoorView(0, 'CLOSED', true), true);
  assert.equal(shouldShowStationaryDoorView(0.4, 'CLOSED', true), true);
  assert.equal(shouldShowStationaryDoorView(12, 'OPEN', false), true);
  assert.equal(shouldShowStationaryDoorView(12, 'CLOSED', false), true);
  assert.equal(shouldShowStationaryDoorView(1.2, 'CLOSED', true), false);
  assert.equal(shouldShowStationaryDoorView(45, 'CLOSED', true), false);
});

test('mapManipulatorPointerToCommand maps top traction, neutral deadband, progressive braking, and emergency slot', () => {
  const trackTop = 100;
  const trackHeight = 200;

  const topDrag = mapManipulatorPointerToCommand({ pointerY: 100, trackTop, trackHeight });
  assert.equal(topDrag.zone, 'TRACTION');
  assert.equal(topDrag.command, 1);
  assert.equal(topDrag.triggerEmergency, false);

  const midDrag = mapManipulatorPointerToCommand({ pointerY: 191, trackTop, trackHeight });
  assert.equal(midDrag.zone, 'NEUTRE');
  assert.equal(midDrag.command, 0);
  assert.equal(midDrag.triggerEmergency, false);

  const brakeDrag = mapManipulatorPointerToCommand({ pointerY: 255, trackTop, trackHeight });
  assert.equal(brakeDrag.zone, 'FREIN');
  assert.ok(brakeDrag.command < -0.3 && brakeDrag.command >= -1);
  assert.equal(brakeDrag.triggerEmergency, false);

  const emergencyDrag = mapManipulatorPointerToCommand({ pointerY: 294, trackTop, trackHeight });
  assert.equal(emergencyDrag.zone, 'URGENCE');
  assert.equal(emergencyDrag.triggerEmergency, true);

  assert.ok(commandToHandleRatio(1, false) < commandToHandleRatio(0, false));
  assert.ok(commandToHandleRatio(0, false) < commandToHandleRatio(-1, false));
  assert.ok(commandToHandleRatio(0, true) > 0.9);
});

test('detectManipulatorHaptic triggers distinct cues on neutral detent, notch crossings, and emergency', () => {
  assert.equal(detectManipulatorHaptic(0.2, 0, false), 'NEUTRAL');
  assert.equal(detectManipulatorHaptic(0.2, 0.35, false), 'NOTCH');
  assert.equal(detectManipulatorHaptic(-0.4, -0.6, false), 'NOTCH');
  assert.equal(detectManipulatorHaptic(0.3, -1, true), 'EMERGENCY');
  assert.equal(detectManipulatorHaptic(0.1, 0.12, false), null);
});

test('rotary switch cycling, angle calculation, and effort gauge polarity work deterministically', () => {
  assert.equal(cycleRotaryIndex(0, 3, 1), 1);
  assert.equal(cycleRotaryIndex(2, 3, 1), 0);
  assert.equal(cycleRotaryIndex(0, 4, -1), 3);

  assert.equal(computeRotaryAngleDeg(0, 3, -90, 90), -90);
  assert.equal(computeRotaryAngleDeg(1, 3, -90, 90), 0);
  assert.equal(computeRotaryAngleDeg(2, 3, -90, 90), 90);

  const traction = computeEffortGaugeState(80);
  assert.equal(traction.polarity, 'TRACTION');
  assert.ok(traction.needleAngleDeg > 60);

  const brake = computeEffortGaugeState(-95);
  assert.equal(brake.polarity, 'FREIN');
  assert.ok(brake.needleAngleDeg < -60);

  const neutral = computeEffortGaugeState(0);
  assert.equal(neutral.polarity, 'NEUTRE');
  assert.equal(neutral.needleAngleDeg, 0);
});
