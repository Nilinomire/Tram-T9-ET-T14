import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAB_DEPTH_M,
  CAB_DOOR_ANIM_DURATION_S,
  CAB_DOOR_HALF_W,
  easeCabDoorSlide,
  findNearbyCabBulkheadDoor,
  getCabBulkheadRelS,
  getCabFurnitureBoxes,
  getCabStandSpawnRelS,
  isInsideCabZone,
  resolveBulkheadCollision,
  resolveCabFurnitureCollision,
  stepCabDoorOpening,
} from './cabBulkhead.ts';

test('standing spawn places driver inside active isolated cab zone clear of seat and desk', () => {
  const len = 45;
  const relSA = getCabStandSpawnRelS(len, 'A');
  const relSB = getCabStandSpawnRelS(len, 'B');
  assert.ok(isInsideCabZone(relSA, len, 'A'));
  assert.ok(!isInsideCabZone(relSA, len, 'B'));
  assert.ok(isInsideCabZone(relSB, len, 'B'));
  assert.ok(!isInsideCabZone(relSB, len, 'A'));
  assert.ok(relSA > getCabBulkheadRelS(len, 'A'));
  assert.ok(relSB < getCabBulkheadRelS(len, 'B'));
  // Spawn must NOT collide with driver chair or desk
  const checkA = resolveCabFurnitureCollision(relSA, 0, len);
  const checkB = resolveCabFurnitureCollision(relSB, 0, len);
  assert.equal(checkA.hitKind, null);
  assert.equal(checkB.hitKind, null);
});

test('driver desk and seat hitboxes block walking inside Cab A and Cab B', () => {
  const len = 45;
  const boxesA = getCabFurnitureBoxes(len, 'A');
  const deskA = boxesA.find((b) => b.kind === 'DESK')!;
  const seatA = boxesA.find((b) => b.kind === 'SEAT')!;

  const hitDeskA = resolveCabFurnitureCollision((deskA.s0 + deskA.s1) * 0.5, 0, len);
  assert.equal(hitDeskA.hitKind, 'DESK');
  assert.ok(hitDeskA.relS < deskA.s0 || hitDeskA.relS > deskA.s1);

  const hitSeatA = resolveCabFurnitureCollision((seatA.s0 + seatA.s1) * 0.5, 0, len);
  assert.equal(hitSeatA.hitKind, 'SEAT');

  const boxesB = getCabFurnitureBoxes(len, 'B');
  const deskB = boxesB.find((b) => b.kind === 'DESK')!;
  const hitDeskB = resolveCabFurnitureCollision((deskB.s0 + deskB.s1) * 0.5, 0, len);
  assert.equal(hitDeskB.hitKind, 'DESK');
});

test('sliding cab door animates smoothly from closed to open and back', () => {
  let op = 0;
  op = stepCabDoorOpening(op, true, CAB_DOOR_ANIM_DURATION_S * 0.5);
  assert.ok(op > 0.45 && op < 0.55);
  op = stepCabDoorOpening(op, true, CAB_DOOR_ANIM_DURATION_S);
  assert.equal(op, 1);
  op = stepCabDoorOpening(op, false, CAB_DOOR_ANIM_DURATION_S * 0.25);
  assert.ok(op > 0.7 && op < 0.8);
  op = stepCabDoorOpening(op, false, CAB_DOOR_ANIM_DURATION_S);
  assert.equal(op, 0);
  assert.equal(easeCabDoorSlide(0), 0);
  assert.equal(easeCabDoorSlide(0.5), 0.5);
  assert.equal(easeCabDoorSlide(1), 1);
});

test('bulkhead blocks passage when sliding door is closed and allows walking through when open', () => {
  const len = 45;
  const bA = getCabBulkheadRelS(len, 'A');
  // Closed door blocks walking from cab A into saloon
  const blocked = resolveBulkheadCollision(bA + 0.8, bA - 0.5, 0, len, 0, 0);
  assert.ok(blocked.relS > bA, 'Should stop inside Cab A side of bulkhead when door is closed');
  assert.equal(blocked.blockedByClosedDoor, 'A');

  // Open door lets player walk straight through doorway center
  const passed = resolveBulkheadCollision(bA + 0.8, bA - 0.5, 0, len, 1, 0);
  assert.ok(passed.relS < bA, 'Should cross into passenger saloon when door is open');
  assert.equal(passed.blockedByClosedDoor, null);

  // Side solid wing ALWAYS blocks passage even when sliding door is wide open
  const wingHit = resolveBulkheadCollision(bA + 0.8, bA - 0.5, CAB_DOOR_HALF_W + 0.4, len, 1, 0);
  assert.ok(wingHit.relS > bA, 'Solid bulkhead wing must always block passage');
});

test('nearby cab bulkhead door interaction detects closest cab doorway', () => {
  const len = 45;
  const nearA = findNearbyCabBulkheadDoor(len - CAB_DEPTH_M + 0.6, 0.1, len);
  assert.equal(nearA?.cab, 'A');
  const nearB = findNearbyCabBulkheadDoor(CAB_DEPTH_M - 0.5, -0.1, len);
  assert.equal(nearB?.cab, 'B');
  const midSaloon = findNearbyCabBulkheadDoor(len * 0.5, 0, len);
  assert.equal(midSaloon, null);
});
