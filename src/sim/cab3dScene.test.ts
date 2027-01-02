import assert from 'node:assert/strict';
import test from 'node:test';
import {
  castCabRay,
  evalQuadUV,
  getCab3dGeometry,
  projectCabPoint,
  raycastCabControls,
  raycastManipulatorDrag,
  type Cab3dCameraState,
} from './cab3dScene';

const BASE_CAM: Cab3dCameraState = {
  width: 1262,
  height: 658,
  centerX: 631,
  centerY: 658 * 0.44,
  focal: 901,
  yawOffsetRad: 0,
  pitchRad: 0,
  rollRad: 0,
  bounceY: 0,
  swayX: 0,
};

test('cab3dScene: projectCabPoint and castCabRay are exact inverses', () => {
  const samples = [
    { x: -0.5, y: -0.25, z: 1.05 },
    { x: 0.45, y: 0.22, z: 1.2 },
    { x: 0.1, y: -0.32, z: 0.92 },
  ];
  const cams: Cab3dCameraState[] = [
    BASE_CAM,
    { ...BASE_CAM, yawOffsetRad: 0.28, pitchRad: -0.18, rollRad: 0.04, bounceY: 0.02, swayX: -0.01 },
    { ...BASE_CAM, yawOffsetRad: -0.34, pitchRad: 0.21, rollRad: -0.03, bounceY: -0.015, swayX: 0.015 },
  ];
  for (const cam of cams) {
    for (const p of samples) {
      const proj = projectCabPoint(p, cam);
      assert.ok(proj, 'Point should project in front of camera');
      const ray = castCabRay(proj.x, proj.y, cam);
      const t = (p.z - ray.oz) / ray.dz;
      assert.ok(t > 0, 'Ray should travel forward');
      const rx = ray.ox + ray.dx * t;
      const ry = ray.oy + ray.dy * t;
      const rz = ray.oz + ray.dz * t;
      assert.ok(Math.abs(rx - p.x) < 1e-6, `rx mismatch: ${rx} vs ${p.x}`);
      assert.ok(Math.abs(ry - p.y) < 1e-6, `ry mismatch: ${ry} vs ${p.y}`);
      assert.ok(Math.abs(rz - p.z) < 1e-6, `rz mismatch: ${rz} vs ${p.z}`);
    }
  }
});

test('cab3dScene: raycastCabControls hits expected controls across yaw/pitch rotations', () => {
  const geom = getCab3dGeometry();
  const ids = ['SAEIV_SCREEN', 'CENTER_SCREEN', 'FU', 'GONG', 'HORN', 'VI_20', 'CAB_LIGHT', 'SALOON_LIGHT', 'HVAC', 'MANIPULATOR'] as const;
  const cams: Cab3dCameraState[] = [
    BASE_CAM,
    { ...BASE_CAM, yawOffsetRad: 0.16, pitchRad: -0.14 },
    { ...BASE_CAM, yawOffsetRad: -0.18, pitchRad: -0.08 },
  ];

  for (const cam of cams) {
    for (const id of ids) {
      const ctrl = geom.controls.find((c) => c.id === id);
      assert.ok(ctrl, `Missing control ${id}`);
      const midBase = evalQuadUV(ctrl.quad, 0.5, 0.5);
      const mid = {
        x: midBase.x + ctrl.normal.x * ctrl.heightM,
        y: midBase.y + ctrl.normal.y * ctrl.heightM,
        z: midBase.z + ctrl.normal.z * ctrl.heightM,
      };
      const proj = projectCabPoint(mid, cam);
      assert.ok(proj, `Control ${id} should be projectable`);
      const hit = raycastCabControls(proj.x, proj.y, cam, false);
      assert.equal(hit?.controlId, id, `Expected hit on ${id}, got ${hit?.controlId}`);
    }
  }

  // Empty windshield should return null
  const miss = raycastCabControls(BASE_CAM.centerX, 160, BASE_CAM, false);
  assert.equal(miss, null);
});

test('cab3dScene: looking up drops desk down; looking right shifts pillars left; all key panels fit inside viewport', () => {
  const geom = getCab3dGeometry();
  const c0 = projectCabPoint(evalQuadUV(geom.centerScreenQuad, 0.5, 0.5), BASE_CAM)!;
  const cUp = projectCabPoint(evalQuadUV(geom.centerScreenQuad, 0.5, 0.5), { ...BASE_CAM, pitchRad: 0.2 })!;
  const cRight = projectCabPoint(evalQuadUV(geom.centerScreenQuad, 0.5, 0.5), { ...BASE_CAM, yawOffsetRad: 0.22 })!;

  assert.ok(cUp.y > c0.y + 80, 'Desk should drop lower on screen when looking up');
  assert.ok(cRight.x < c0.x - 80, 'Desk should shift left on screen when looking right');

  // Verify the 3 rotary knobs and 3 screens stay comfortably inside the 1262x658 viewport at FOV 70°
  for (const id of ['CAB_LIGHT', 'SALOON_LIGHT', 'HVAC', 'SAEIV_SCREEN', 'CENTER_SCREEN', 'FU'] as const) {
    const ctrl = geom.controls.find((c) => c.id === id)!;
    const p = projectCabPoint(evalQuadUV(ctrl.quad, 0.5, 0.5), BASE_CAM)!;
    assert.ok(p.x > 40 && p.x < BASE_CAM.width - 40, `${id} X out of viewport: ${p.x}`);
    assert.ok(p.y > 40 && p.y < BASE_CAM.height - 20, `${id} Y out of viewport: ${p.y}`);
  }
});

test('cab3dScene: raycastManipulatorDrag maps 3D slot accurately using Gram inversion', () => {
  const geom = getCab3dGeometry();
  const pFwd = projectCabPoint(evalQuadUV(geom.manipulatorSlotQuad, 0.5, 0.04), BASE_CAM)!;
  const pMid = projectCabPoint(evalQuadUV(geom.manipulatorSlotQuad, 0.5, 0.445), BASE_CAM)!;
  const pBrk = projectCabPoint(evalQuadUV(geom.manipulatorSlotQuad, 0.5, 0.85), BASE_CAM)!;
  const pEmg = projectCabPoint(evalQuadUV(geom.manipulatorSlotQuad, 0.5, 0.95), BASE_CAM)!;

  const rFwd = raycastManipulatorDrag(pFwd.x, pFwd.y, BASE_CAM);
  const rMid = raycastManipulatorDrag(pMid.x, pMid.y, BASE_CAM);
  const rBrk = raycastManipulatorDrag(pBrk.x, pBrk.y, BASE_CAM);
  const rEmg = raycastManipulatorDrag(pEmg.x, pEmg.y, BASE_CAM);

  assert.ok(rFwd && rFwd.command > 0.85 && rFwd.zone === 'TRACTION', `Bad forward drag: ${JSON.stringify(rFwd)}`);
  assert.ok(rMid && rMid.command === 0 && rMid.zone === 'NEUTRE', `Bad neutral drag: ${JSON.stringify(rMid)}`);
  assert.ok(rBrk && rBrk.command < -0.7 && rBrk.zone === 'FREIN', `Bad brake drag: ${JSON.stringify(rBrk)}`);
  assert.ok(rEmg && rEmg.triggerEmergency && rEmg.zone === 'URGENCE', `Bad emergency drag: ${JSON.stringify(rEmg)}`);
});
