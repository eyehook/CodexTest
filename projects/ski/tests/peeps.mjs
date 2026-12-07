import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import * as THREE from '../../../shared/vendor/three-r180/three.module.js';
import {createLiftModels} from '../lift-models.mjs';
import {MAX_PEEPS, createPeeps} from '../peeps.mjs';
import {PEEP_ROUTES} from '../peep-routes.mjs';

const groups = JSON.parse(readFileSync(new URL('../data/mount-snow-lifts.json', import.meta.url), 'utf8'));
const lifts = Object.values(groups).flat();
const map = {
  height: (x, z) => 1200 - x * 0.12 + z * 0.06,
  normal: (x, z, out) => out.set(0.12, 1, -0.06).normalize(),
};

test('Peeps use the opposite seat on the animated chair and follow its boost', () => {
  const lift = lifts[0];
  const {boardChair, boardPeep, updateChairs} = createLiftModels(new THREE.Scene(), map, {test: [lift]});
  const [x, z] = lift.route[0];
  const playerSeat = new THREE.Vector3();
  const peepSeat = new THREE.Vector3(), forward = new THREE.Vector3();
  updateChairs(0);
  const player = boardChair(lift, x, map.height(x, z) + 0.55, z);
  const occupied = new Set();
  const peep = boardPeep(lift, occupied);
  occupied.add(peep.index);
  assert.equal(boardPeep(lift, occupied), null);
  for (const time of [0, 0.5, 1, 3]) {
    updateChairs(time, lift);
    assert.equal(player.update(playerSeat), false);
    assert.equal(peep.update(peepSeat, forward), false);
    assert.ok(Math.abs(playerSeat.distanceTo(peepSeat) - 0.73) < 1e-8);
    assert.ok(Math.abs(forward.dot(peepSeat.clone().sub(playerSeat))) < 1e-8);
  }
  assert.notEqual(boardPeep(lift, occupied)?.index, peep.index);
  updateChairs(1000);
  assert.equal(peep.update(peepSeat, forward), true);
});

test('Peeps get a random saturation at creation and retain it while skiing', () => {
  const scene = new THREE.Scene();
  let sample = 0.25;
  const peeps = createPeeps(scene, map, lifts, () => null, {random: () => sample});
  const bodies = scene.getObjectByName('Peep bodies');
  const base = new THREE.Color(0x347ceb).multiplyScalar(0.5);
  const gray = new THREE.Color().setScalar(0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b);
  const color = new THREE.Color();
  const expectSaturation = saturation => {
    const expected = gray.clone().lerp(base, saturation);
    bodies.getColorAt(0, color);
    assert.ok(Math.hypot(color.r - expected.r, color.g - expected.g, color.b - expected.b) < 1e-6);
  };
  peeps.setCount(1);
  expectSaturation(0.25);
  sample = 0.75;
  peeps.update(0.1);
  peeps.setCount(1);
  expectSaturation(0.25);
  peeps.setCount(0);
  peeps.setCount(1);
  expectSaturation(0.75);
  peeps.dispose();
});

test('Peep heads float above the torso at standing height and retain their skin tone', () => {
  const scene = new THREE.Scene();
  let sample = 0.1;
  const peeps = createPeeps(scene, map, lifts, () => null, {random: () => sample});
  const bodies = scene.getObjectByName('Peep bodies');
  const heads = scene.getObjectByName('Peep heads');
  const matrix = new THREE.Matrix4();
  const body = new THREE.Vector3(), head = new THREE.Vector3();
  const skin = new THREE.Color(), previousSkin = new THREE.Color();
  peeps.setCount(1);
  peeps.update(0);
  bodies.getMatrixAt(0, matrix);
  body.setFromMatrixPosition(matrix);
  heads.getMatrixAt(0, matrix);
  head.setFromMatrixPosition(matrix);
  assert.deepEqual([head.x, head.z], [body.x, body.z]);
  assert.ok(Math.abs(head.y - body.y - 0.28 - 0.175 - 0.07) < 0.001);
  assert.ok(Math.abs(head.y + 0.175 - map.height(head.x, head.z) - 1.73) < 0.001);
  heads.getColorAt(0, previousSkin);
  sample = 0.9;
  peeps.update(0.1);
  heads.getColorAt(0, skin);
  assert.ok(skin.equals(previousSkin));
  peeps.setCount(0);
  assert.equal(heads.visible, false);
  peeps.setCount(1);
  heads.getColorAt(0, skin);
  assert.ok(!skin.equals(previousSkin));
  peeps.dispose();
});

test('Peeps switch between snow and chairs and release seats when disabled', () => {
  const scene = new THREE.Scene();
  const chair = new THREE.Vector3(100, 10, 200);
  const held = [];
  let arrived = false;
  let started = false;
  const peeps = createPeeps(scene, map, lifts, (lift, occupied) => {
    held.push(occupied);
    return {index: occupied.size, update(position, forward) {
      started = true;
      position.copy(chair);
      forward.set(0, 0, 1);
      return arrived;
    }};
  }, {random: () => 0.5});
  const [bodies, skis] = scene.children;
  const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), up = new THREE.Vector3();
  function torsoBottom() {
    bodies.getMatrixAt(0, matrix);
    return matrix.elements[13] - bodies.geometry.parameters.height / 2;
  }

  peeps.setCount(MAX_PEEPS);
  peeps.update(0);
  assert.equal(bodies.count, 300);
  assert.equal(skis.count, 600);
  bodies.getMatrixAt(0, matrix);
  assert.ok(up.setFromMatrixColumn(matrix, 1).distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-6);
  skis.getMatrixAt(0, matrix);
  assert.ok(up.setFromMatrixColumn(matrix, 1).distanceTo(map.normal(0, 0, new THREE.Vector3())) < 1e-6);

  const snowTorsoBottom = torsoBottom();
  skis.getMatrixAt(0, matrix);
  assert.ok(snowTorsoBottom - matrix.elements[13] > 0.6);

  peeps.update(1000);
  assert.ok(started);
  const seatedTorsoBottom = torsoBottom();
  assert.ok(seatedTorsoBottom > chair.y);
  skis.getMatrixAt(0, matrix);
  position.setFromMatrixPosition(matrix);
  assert.ok(position.distanceTo(new THREE.Vector3(99.86, 9.54, 200.42)) < 1e-5);
  assert.ok(seatedTorsoBottom - position.y > 0.5);
  for (const ski of [0, 1]) {
    skis.getMatrixAt(ski, matrix);
    const tip = new THREE.Vector3(0, 0, 0.825).applyMatrix4(matrix);
    const tail = new THREE.Vector3(0, 0, -0.825).applyMatrix4(matrix);
    assert.ok(tip.z > tail.z);
    assert.ok(Math.abs(tail.y - tip.y - 1.65 * Math.sin(8 * Math.PI / 180)) < 1e-5);
  }

  const offsets = [];
  const knee = new THREE.Vector3(0, chair.y, chair.z + 0.325);
  const restRadius = Math.hypot(0.46, 0.42 - 0.325);
  const left = new THREE.Vector3(), right = new THREE.Vector3();
  for (let step = 0; step < 160; step++) {
    peeps.update(0.1);
    skis.getMatrixAt(0, matrix);
    left.setFromMatrixPosition(matrix);
    skis.getMatrixAt(1, matrix);
    right.setFromMatrixPosition(matrix);
    for (const ski of [left, right]) {
      assert.ok(Math.abs(Math.hypot(ski.y - knee.y, ski.z - knee.z) - restRadius) < 1e-5);
    }
    offsets.push(right.z - left.z);
  }
  assert.equal(offsets[0], 0);
  assert.equal(offsets.at(-1), 0);
  assert.ok(Math.min(...offsets) < -0.25);
  assert.ok(Math.max(...offsets) > 0.25);
  assert.ok(offsets.every(offset => Math.abs(offset) < 0.45));
  const firstMotion = offsets.findIndex(offset => Math.abs(offset) > 0.001);
  const lastMotion = offsets.findLastIndex(offset => Math.abs(offset) > 0.001);
  assert.ok(Math.abs(offsets[firstMotion]) < 0.03);
  assert.ok(Math.abs(offsets[lastMotion]) < 0.03);
  const directions = offsets.filter(offset => Math.abs(offset) > 0.001).map(Math.sign);
  assert.equal(directions.filter((direction, i) => direction !== directions[i - 1]).length, 6);

  arrived = true;
  peeps.update(0);
  bodies.getMatrixAt(0, matrix);
  position.setFromMatrixPosition(matrix);
  const grandSummit = lifts.find(lift => lift.osmWay === 143874607);
  assert.ok(Math.hypot(position.x - grandSummit.x, position.z - grandSummit.z) < 0.001);
  assert.ok(held.every(seats => seats.size === 0));

  peeps.update(1000);
  assert.ok(held.some(seats => seats.size > 0));
  peeps.setCount(0);
  assert.ok(held.every(seats => seats.size === 0));
  assert.equal(bodies.visible, false);
  assert.equal(skis.visible, false);
  peeps.dispose();
  assert.equal(scene.children.length, 0);
});

test('the downhill network connects every chairlift to the rest of the mountain', () => {
  const chairs = lifts.filter(lift => lift.type === 'Chairlift');
  const ids = new Set(chairs.map(lift => lift.osmWay));
  assert.equal(ids.size, 13);
  assert.equal(PEEP_ROUTES.length, 26);
  assert.deepEqual(new Set(PEEP_ROUTES.map(route => route.start)), ids);
  assert.deepEqual(new Set(PEEP_ROUTES.map(route => route.end)), ids);
  assert.deepEqual(new Set(PEEP_ROUTES.slice(0, chairs.length).map(route => route.start)), ids);
  for (const route of PEEP_ROUTES) {
    const start = chairs.find(lift => lift.osmWay === route.start);
    const end = chairs.find(lift => lift.osmWay === route.end);
    const points = [[start.x, start.z], ...route.points];
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i];
      const [previousX, previousZ] = points[i - 1];
      assert.ok(Number.isFinite(x) && Number.isFinite(z), route.name);
      assert.ok(Math.hypot(x - previousX, z - previousZ) > 0, route.name);
    }
    const [x, z] = points.at(-1);
    const [baseX, baseZ] = end.route[0];
    assert.ok(Math.hypot(x - baseX, z - baseZ) <= 60, route.name);

    const reachable = new Set([route.end]);
    for (const liftId of reachable) {
      for (const next of PEEP_ROUTES.filter(candidate => candidate.start === liftId)) {
        reachable.add(next.end);
      }
    }
    assert.deepEqual(reachable, ids, route.name);
  }
});

test('a full population boards and unloads at all 13 animated chairlifts', () => {
  const scene = new THREE.Scene();
  const {boardPeep, updateChairs} = createLiftModels(scene, map, groups);
  const ridden = new Set(), unloaded = new Set();
  const peeps = createPeeps(scene, map, lifts, (lift, occupied) => {
    const ride = boardPeep(lift, occupied);
    if (!ride) return null;
    ridden.add(lift.osmWay);
    return {index: ride.index, update(position, forward) {
      const arrived = ride.update(position, forward);
      if (arrived) unloaded.add(lift.osmWay);
      return arrived;
    }};
  }, {random: () => 0.5});
  peeps.setCount(MAX_PEEPS);
  for (let time = 0; time <= 1200; time++) {
    updateChairs(time);
    peeps.update(1);
  }
  const chairIds = new Set(lifts.filter(lift => lift.type === 'Chairlift').map(lift => lift.osmWay));
  assert.deepEqual(ridden, chairIds);
  assert.deepEqual(unloaded, chairIds);
  peeps.dispose();
});

test('a Peep leaves a self-loop and favors a lift without a waiting line', () => {
  const canyon = 143874617;
  const challenger = 143874614;
  const discovery = 255724678;
  function nextDescentX(discoveryBlocked) {
    const scene = new THREE.Scene();
    let unload = false;
    const peeps = createPeeps(scene, map, lifts, (lift, occupied) => {
      if (lift.osmWay === discovery && discoveryBlocked) return null;
      return {index: occupied.size, update(position, forward) {
        position.set(lift.x, map.height(lift.x, lift.z), lift.z);
        forward.set(0, 0, 1);
        return unload && lift.osmWay === canyon;
      }};
    }, {random: () => 0.4});
    peeps.setCount(13);
    peeps.update(1000);
    unload = true;
    peeps.update(0);
    peeps.update(5);

    const matrix = new THREE.Matrix4();
    const canyonPeep = PEEP_ROUTES.findIndex(route => route.start === canyon);
    scene.children[0].getMatrixAt(canyonPeep, matrix);
    const x = matrix.elements[12];
    peeps.dispose();
    return x;
  }

  const originX = lifts.find(lift => lift.osmWay === canyon).x;
  assert.ok(PEEP_ROUTES.some(route => route.start === canyon && route.end === challenger));
  assert.ok(nextDescentX(false) > originX, 'takes Snowdance to Discovery when the line is clear');
  assert.ok(nextDescentX(true) < originX, 'takes River Run to Challenger when Discovery has a line');
});

test('population changes reseed across slopes and distinct uphill chairs at the current clock', () => {
  const scene = new THREE.Scene();
  const {boardPeep, updateChairs} = createLiftModels(scene, map, groups);
  const seeded = [];
  const peeps = createPeeps(scene, map, lifts, boardPeep, {random: () => 0.5,
    seedRide(lift, occupied, progress) {
      const ride = boardPeep(lift, occupied, progress);
      if (!ride) return null;
      assert.ok(!occupied.has(ride.index));
      const seat = new THREE.Vector3(), forward = new THREE.Vector3();
      assert.equal(ride.update(seat, forward), false);
      seeded.push({lift, seat});
      return ride;
    }});
  const bodies = scene.getObjectByName('Peep bodies');
  const matrix = new THREE.Matrix4();
  const body = new THREE.Vector3();

  peeps.setCount(100);
  updateChairs(201.2);
  peeps.update(0);
  assert.equal(bodies.count, 100);
  assert.equal(new Set(seeded.map(rider => rider.lift.osmWay)).size, 13);
  assert.ok(seeded.length >= 25 && seeded.length <= 33);
  bodies.getMatrixAt(0, matrix);
  body.setFromMatrixPosition(matrix);
  assert.ok(Math.abs(body.y - map.height(body.x, body.z) - 1.03) < 0.001);
  bodies.getMatrixAt(2, matrix);
  assert.ok(body.setFromMatrixPosition(matrix).distanceTo(
    seeded[0].seat.clone().add(new THREE.Vector3(0, 0.35, 0))) < 0.001);

  const original = seeded.length;
  peeps.setCount(100);
  updateChairs(201.3);
  peeps.update(0.1);
  assert.equal(seeded.length, original);
  peeps.setCount(2);
  updateChairs(267.1);
  peeps.update(0);
  assert.equal(bodies.count, 2);
  assert.equal(seeded.length, original + 1);
  bodies.getMatrixAt(1, matrix);
  assert.ok(body.setFromMatrixPosition(matrix).distanceTo(
    seeded.at(-1).seat.clone().add(new THREE.Vector3(0, 0.35, 0))) < 0.001);
  peeps.setCount(0);
  assert.equal(bodies.visible, false);
  peeps.dispose();
});

test('slope spread tapers at lifts, and only half the Peeps vary their offset mid-run', () => {
  const scene = new THREE.Scene(), narrowScene = new THREE.Scene();
  const options = {random: () => 0.75};
  const peeps = createPeeps(scene, map, lifts, () => null, options);
  const narrow = createPeeps(narrowScene, map, lifts, () => null, {
    ...options, pistes: {mask: new Uint8Array(), columns: 0, rows: 0, spacingMeters: 2},
  });
  const bodies = scene.getObjectByName('Peep bodies');
  const narrowBodies = narrowScene.getObjectByName('Peep bodies');
  const matrix = new THREE.Matrix4();
  const positionAt = (mesh, index) => {
    mesh.getMatrixAt(index, matrix);
    return new THREE.Vector2(matrix.elements[12], matrix.elements[14]);
  };
  const offset = index => positionAt(bodies, index).distanceTo(positionAt(narrowBodies, index));
  peeps.setCount(2);
  narrow.setCount(2);
  peeps.update(0);
  narrow.update(0);
  assert.ok(offset(0) > 0 && offset(0) < 3);

  const slalomOffsets = [];
  for (let i = 0; i < 8; i++) {
    peeps.update(2);
    narrow.update(2);
    assert.ok(Math.abs(offset(0) - 3) < 0.001);
    slalomOffsets.push(offset(1));
  }
  assert.ok(Math.max(...slalomOffsets) < 6.001);
  assert.ok(Math.max(...slalomOffsets) - Math.min(...slalomOffsets) > 2);

  peeps.update(1000);
  narrow.update(1000);
  for (let i = 0; i < 2; i++) {
    const [x, z] = PEEP_ROUTES[i].points.at(-1);
    assert.ok(positionAt(bodies, i).distanceTo(new THREE.Vector2(x, z)) < 0.001);
  }
  peeps.dispose();
  narrow.dispose();
});
