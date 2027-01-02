import assert from 'node:assert/strict';
import test from 'node:test';
import {
  castCabRay,
  commandToManipulatorV,
  computeQuadHomographyMatrix3d,
  evalQuadUV,
  getCab3dGeometry,
  MANIPULATOR_HANDLE_HEIGHT_M,
  projectCabPoint,
  raycastCabControls,
  raycastManipulatorDrag,
  ROUND_DISC_RADIUS_M,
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

function dist3(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

test('cab3dScene: projectCabPoint and castCabRay are exact inverses', () => {
  const samples = [
    { x: -0.45, y: -0.22, z: 0.85 },
    { x: 0.38, y: 0.18, z: 0.94 },
    { x: 0.1, y: -0.25, z: 0.72 },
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
  const ids = ['SAEIV_SCREEN', 'CENTER_SCREEN', 'FU', 'GONG', 'HORN', 'VI_20', 'CAB_LIGHT', 'SALOON_LIGHT', 'HVAC', 'DOOR_LEFT', 'HEADLIGHTS', 'VACMA'] as const;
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
  const miss = raycastCabControls(BASE_CAM.centerX, 140, BASE_CAM, false);
  assert.equal(miss, null);
});

test('cab3dScene: looking up drops desk down; looking right shifts pillars left; closer desk fits inside viewport', () => {
  const geom = getCab3dGeometry();
  // Confirm desk was pulled closer (z < 0.95 instead of previous 1.08..1.13)
  assert.ok(geom.binnacleFrontFace.p0.z <= 0.92, `Desk front should be closer, got z=${geom.binnacleFrontFace.p0.z}`);
  assert.ok(geom.rightWingTop.p2.z <= 0.72, `Wing front should be closer, got z=${geom.rightWingTop.p2.z}`);

  const c0 = projectCabPoint(evalQuadUV(geom.centerScreenQuad, 0.5, 0.5), BASE_CAM)!;
  const cUp = projectCabPoint(evalQuadUV(geom.centerScreenQuad, 0.5, 0.5), { ...BASE_CAM, pitchRad: 0.2 })!;
  const cRight = projectCabPoint(evalQuadUV(geom.centerScreenQuad, 0.5, 0.5), { ...BASE_CAM, yawOffsetRad: 0.22 })!;

  assert.ok(cUp.y > c0.y + 80, 'Desk should drop lower on screen when looking up');
  assert.ok(cRight.x < c0.x - 80, 'Desk should shift left on screen when looking right');

  // Verify key controls stay comfortably inside the 1262x658 viewport at FOV 70°
  for (const id of [
    'CAB_LIGHT',
    'SALOON_LIGHT',
    'HVAC',
    'SAEIV_SCREEN',
    'CENTER_SCREEN',
    'DOOR_LEFT',
    'DOOR_FORCE_CLOSE',
    'HEADLIGHTS',
    'SANDING',
    'VI_15',
    'VACMA',
    'HORN',
    'GONG',
    'FU',
  ] as const) {
    const ctrl = geom.controls.find((c) => c.id === id)!;
    const p = projectCabPoint(evalQuadUV(ctrl.quad, 0.5, 0.5), BASE_CAM)!;
    assert.ok(p.x > 20 && p.x < BASE_CAM.width - 20, `${id} X out of viewport: ${p.x}`);
    assert.ok(p.y > 20 && p.y < BASE_CAM.height - 12, `${id} Y out of viewport: ${p.y}`);
  }
});

test('cab3dScene: every round pushbutton shares the exact same physical diameter as GONG', () => {
  const geom = getCab3dGeometry();
  const roundControls = geom.controls.filter((c) => c.kind === 'round');
  assert.ok(roundControls.length >= 20, `Expected >=20 uniform round buttons, got ${roundControls.length}`);
  const expectedDiam = ROUND_DISC_RADIUS_M * 2;
  for (const ctrl of roundControls) {
    const w = dist3(ctrl.quad.p0, ctrl.quad.p1);
    const h = dist3(ctrl.quad.p0, ctrl.quad.p3);
    assert.ok(Math.abs(w - expectedDiam) < 1e-5, `${ctrl.id} width ${w} != ${expectedDiam}`);
    assert.ok(Math.abs(h - expectedDiam) < 1e-5, `${ctrl.id} height ${h} != ${expectedDiam}`);
  }
});

test('cab3dScene: raycastCabControls hits elevated 3D manipulator handle and drag maps accurately', () => {
  const geom = getCab3dGeometry();
  for (const cmd of [0.85, 0, -0.75]) {
    const vPos = commandToManipulatorV(cmd, false);
    const basePos = evalQuadUV(geom.manipulatorSlotQuad, 0.5, vPos);
    const tiltZ = (0.445 - vPos) * 0.055;
    const gripCenter = {
      x: basePos.x,
      y: basePos.y + MANIPULATOR_HANDLE_HEIGHT_M + 0.014,
      z: basePos.z + tiltZ,
    };
    const p = projectCabPoint(gripCenter, BASE_CAM)!;
    const hit = raycastCabControls(p.x, p.y, BASE_CAM, false, { throttleCommand: cmd, isEmergencyBrake: false });
    assert.equal(hit?.controlId, 'MANIPULATOR', `Expected handle hit at cmd=${cmd}, got ${hit?.controlId}`);
  }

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

test('cab3dScene: computeQuadHomographyMatrix3d maps all 4 corners accurately to saeivScreenQuad', () => {
  const geom = getCab3dGeometry();
  const q = geom.saeivScreenQuad;
  const dst: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ] = [
    projectCabPoint(q.p0, BASE_CAM)!,
    projectCabPoint(q.p1, BASE_CAM)!,
    projectCabPoint(q.p2, BASE_CAM)!,
    projectCabPoint(q.p3, BASE_CAM)!,
  ];
  const W = 420;
  const H = 174;
  const css = computeQuadHomographyMatrix3d(W, H, dst);
  assert.ok(css && css.startsWith('matrix3d('), 'Should return valid matrix3d CSS string');
  const m = css!.slice(9, -1).split(',').map(Number);
  assert.equal(m.length, 16);

  const src: Array<[number, number]> = [
    [0, 0],
    [W, 0],
    [W, H],
    [0, H],
  ];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    // Column-major 4x4 * [x, y, 0, 1]
    const tx = m[0] * x + m[4] * y + m[12];
    const ty = m[1] * x + m[5] * y + m[13];
    const tw = m[3] * x + m[7] * y + m[15];
    assert.ok(Math.abs(tx / tw - dst[i].x) < 1e-2, `Corner ${i} X mismatch: ${tx / tw} vs ${dst[i].x}`);
    assert.ok(Math.abs(ty / tw - dst[i].y) < 1e-2, `Corner ${i} Y mismatch: ${ty / tw} vs ${dst[i].y}`);
  }
});
