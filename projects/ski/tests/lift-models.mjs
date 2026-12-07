import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import * as THREE from '../../../shared/vendor/three-r180/three.module.js';
import {chairGeometry, seatedRigOffsetY} from '../chairlift.mjs';
import {createLiftModels} from '../lift-models.mjs';

test('chair boarding calibrates standing and seated headset heights to the same cushion', () => {
  const seatCenterY = 100;
  const seatSurfaceY = seatCenterY + 0.07;
  for (const boardingEyeY of [1.15, 1.72]) {
    const rigOffsetY = seatedRigOffsetY(boardingEyeY);
    const eyeY = seatCenterY + rigOffsetY + boardingEyeY;
    assert.ok(Math.abs(eyeY - seatSurfaceY - 0.85) < 1e-9);

    const chairClimb = 3;
    const duck = 0.12;
    const movingEyeY = seatCenterY + chairClimb + rigOffsetY + boardingEyeY - duck;
    assert.ok(Math.abs(movingEyeY - eyeY - chairClimb + duck) < 1e-9);
  }
});

test('chair joints have no overlapping faces on nearly the same plane', () => {
  const geometry = chairGeometry();
  const {position, normal} = geometry.attributes;
  const point = new THREE.Vector3();
  const facing = new THREE.Vector3();
  const faces = [];
  // The merged geometry retains the four vertices of each box face.
  for (let i = 0; i < position.count; i += 4) {
    const box = new THREE.Box3();
    for (let j = 0; j < 4; j++) box.expandByPoint(point.fromBufferAttribute(position, i + j));
    facing.fromBufferAttribute(normal, i);
    const axis = facing.toArray().findIndex(value => value !== 0);
    faces.push({box, axis});
  }
  for (const [index, a] of faces.entries()) {
    for (const b of faces.slice(index + 1)) {
      if (a.axis !== b.axis) continue;
      const planeGap = Math.abs(a.box.min.getComponent(a.axis) - b.box.min.getComponent(a.axis));
      const overlapsOnPlane = [0, 1, 2].filter(axis => axis !== a.axis).every(axis =>
        Math.min(a.box.max.getComponent(axis), b.box.max.getComponent(axis)) -
        Math.max(a.box.min.getComponent(axis), b.box.min.getComponent(axis)) > 0.0001);
      assert.ok(planeGap >= 0.008 || !overlapsOnPlane, `Overlapping chair faces on axis ${a.axis}`);
    }
  }
  geometry.dispose();
});

test('mapped routes retain their supports and terminals in spatially batched meshes', () => {
  const groups = JSON.parse(readFileSync(new URL('../data/mount-snow-lifts.json', import.meta.url)));
  const lifts = Object.values(groups).flat();
  const scene = new THREE.Scene();
  const height = (x, z) => 700 + x * 0.08 - z * 0.025;
  const {model} = createLiftModels(scene, {height}, groups);
  const chairCount = lifts.filter(lift => lift.type === 'Chairlift').length;
  const chairs = model.children.filter(mesh => mesh.name === 'Moving double chairs');
  assert.equal(chairs.length, chairCount);
  assert.ok(chairs.every(mesh => mesh.isInstancedMesh && mesh.count >= 2 && mesh.geometry === chairs[0].geometry));
  assert.ok(model.children.length < lifts.length + 2 * chairCount);
  assert.equal(scene.children[0], model);

  const instances = {BoxGeometry: [], CylinderGeometry: []};
  const matrix = new THREE.Matrix4();
  for (const mesh of model.children.filter(mesh => !chairs.includes(mesh))) {
    assert.ok(mesh.isInstancedMesh && Number.isFinite(mesh.boundingSphere.radius));
    const cells = new Set();
    for (let index = 0; index < mesh.count; index++) {
      mesh.getMatrixAt(index, matrix);
      assert.ok(matrix.elements.every(Number.isFinite));
      const position = new THREE.Vector3().setFromMatrixPosition(matrix);
      const scale = new THREE.Vector3().setFromMatrixScale(matrix);
      cells.add(`${Math.floor(position.x / 1024)},${Math.floor(position.z / 1024)}`);
      assert.ok(mesh.boundingSphere.containsPoint(position));
      instances[mesh.geometry.type].push({position, width: scale.x});
    }
    assert.equal(cells.size, 1);
  }

  const pylonWidth = {Chairlift: 0.65, 'Rope tow': 0.24};
  let renderedPylons = 0;
  for (const lift of lifts) {
    const chairlift = lift.type === 'Chairlift';
    if (lift.type !== 'Carpet') {
      const indices = [0, ...lift.pylonIndices, lift.route.length - 1];
      for (const [i, index] of indices.entries()) {
        const [x, z] = lift.route[index];
        const terminal = i === 0 || i === indices.length - 1;
        const centerHeight = chairlift ? (terminal ? 0.975 : 4) : 0.25;
        const expected = new THREE.Vector3(x, height(x, z) + centerHeight, z);
        assert.ok(instances.BoxGeometry.some(({position, width}) =>
          Math.abs(width - pylonWidth[lift.type]) < 1e-6 && position.distanceTo(expected) < 0.001), lift.name);
        if (!terminal) renderedPylons++;
      }
    }
    const [x, z] = lift.route[0];
    const expected = new THREE.Vector3(x, height(x, z) + (chairlift ? 2.95 : 0.8), z);
    const terminals = instances[chairlift ? 'CylinderGeometry' : 'BoxGeometry'];
    assert.ok(terminals.some(({position}) => position.distanceTo(expected) < 0.001), lift.name);
    assert.deepEqual(lift.route.at(-1), [lift.upper.x, lift.upper.z]);
  }
  assert.equal(instances.CylinderGeometry.length, 2 * chairCount);
  assert.equal(renderedPylons, 185);
});

for (const type of ['Carpet', 'Chairlift']) {
  test(`the closest ${type} base highlights only its own instance in a shared batch`, () => {
    const first = {name: 'First', type, route: [[0, 0], [0, 30]], pylonIndices: [], x: 0, z: 38};
    const second = {...first, name: 'Second', route: [[4, 0], [4, 30]], x: 4};
    const {model, highlightNearestBase} = createLiftModels(
      new THREE.Scene(), {height: () => 0}, {area: [first, second]});
    const geometry = type === 'Chairlift' ? 'CylinderGeometry' : 'BoxGeometry';
    const batches = model.children.filter(mesh => mesh.geometry.type === geometry);
    assert.equal(batches.length, 1);
    const [batch] = batches;
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    const baseIndices = new Map();
    for (let index = 0; index < batch.count; index++) {
      batch.getMatrixAt(index, matrix);
      const [x, y, z] = matrix.elements.slice(12, 15);
      if (z === 0 && Math.abs(y - (type === 'Chairlift' ? 2.95 : 0.8)) < 0.001) baseIndices.set(x, index);
    }
    const baseColor = lift => {
      batch.getColorAt(baseIndices.get(lift.route[0][0]), color);
      return color.getHex();
    };
    const original = 0xda8542;
    const highlight = 0xfff45c;

    assert.equal(highlightNearestBase(-15.01, 0), null);
    assert.equal(highlightNearestBase(-15, 0), first);
    assert.equal(baseColor(first), highlight);
    assert.equal(baseColor(second), original);

    assert.equal(highlightNearestBase(3, 0), second);
    assert.equal(baseColor(first), original);
    assert.equal(baseColor(second), highlight);

    assert.equal(highlightNearestBase(...second.route.at(-1)), null);
    assert.equal(baseColor(second), original);
  });
}

test('boarding selects the nearest uphill chair and ends at the summit before wraparound', () => {
  const lift = {name: 'Test lift', type: 'Chairlift', route: [[0, 0], [0, 100]], pylonIndices: []};
  const {model, boardChair, updateChairs} = createLiftModels(new THREE.Scene(),
    {height: () => 0}, {test: [lift]});
  const chairs = model.children.find(mesh => mesh.name === 'Moving double chairs').count;
  const loopLength = 200 + 48 * 4.2 * Math.sin(Math.PI / 48);
  const spacing = loopLength / chairs;
  const seat = new THREE.Vector3();

  const ride = boardChair(lift, -2.465, 0.55, 0);
  assert.ok(ride);
  assert.equal(ride.update(seat), false);
  assert.ok(Math.abs(seat.z - 0.04) < 0.001);
  assert.ok(seat.x > 2);
  assert.equal(ride.exitSpeed, 7.5);

  const nextChair = boardChair(lift, 2.465, 0.55, spacing);
  assert.equal(nextChair.update(seat), false);
  assert.ok(Math.abs(seat.z - spacing - 0.04) < 0.001);
  updateChairs(2);
  assert.equal(nextChair.update(seat), false);
  assert.ok(Math.abs(seat.z - spacing - 10 - 0.04) < 0.001);

  updateChairs((100 - spacing) / 5 + 0.01);
  assert.equal(nextChair.update(seat), true);
  assert.ok(Math.abs(seat.z - 100) < 0.25);
  const summit = seat.clone();
  updateChairs(loopLength / 5 + 5);
  assert.equal(nextChair.update(seat), true);
  assert.deepEqual(seat, summit);
  assert.ok(Math.abs(Math.cos(nextChair.exitYaw) + 1) < 0.001);
  // Put a downhill chair one meter before the bottom turn, next to the query.
  const turnLength = (loopLength - 200) / 2;
  const uphillDistance = spacing - turnLength - 1;
  updateChairs(uphillDistance / 5);
  const uphill = boardChair(lift, -2.465, 0.55, 1);
  assert.equal(uphill.update(seat), false);
  assert.ok(Math.abs(seat.z - uphillDistance - 0.04) < 0.001);
  assert.ok(seat.x > 2);
  assert.equal(boardChair({...lift, type: 'Carpet'}, 0, 0, 0), null);
});

test('trigger boost advances only the ridden lift and preserves phase and the 7.5 m/s unload speed', () => {
  const route = [[0, 0], [0, 100]];
  const lift = {name: 'Boosted lift', type: 'Chairlift', route, pylonIndices: []};
  const other = {...lift, name: 'Other lift'};
  const {boardChair, updateChairs} = createLiftModels(new THREE.Scene(),
    {height: () => 0}, {test: [lift, other]});
  const seat = new THREE.Vector3();
  updateChairs(0);
  const ride = boardChair(lift, 2.465, 0.55, 0.04);
  const otherRide = boardChair(other, 2.465, 0.55, 0.04);

  updateChairs(1, lift);
  assert.equal(ride.update(seat), false);
  assert.ok(Math.abs(seat.z - 30.04) < 0.001);
  assert.equal(otherRide.update(seat), false);
  assert.ok(Math.abs(seat.z - 5.04) < 0.001);

  updateChairs(2);
  assert.equal(ride.update(seat), false);
  assert.ok(Math.abs(seat.z - 35.04) < 0.001);

  updateChairs(6, lift);
  assert.equal(ride.update(seat), true);
  assert.equal(ride.exitSpeed, 7.5);
});
