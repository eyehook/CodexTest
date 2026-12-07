import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../../../shared/vendor/three-r180/three.module.js';
import {createTrees, treeAt} from '../trees.mjs';

function canopy() {
  const columns = 501;
  const rows = 501;
  const coverage = new Uint8Array(columns * rows).fill(255);
  const heights = new DataView(new ArrayBuffer(coverage.length * 2));
  for (let i = 0; i < coverage.length; i++) heights.setUint16(i * 2, 1200, true);
  return {
    metadata: {columns, rows, spacingMeters: 2, heightScaleMeters: 0.01},
    coverage,
    heights,
    pistes: {columns, rows, spacingMeters: 2, mask: new Uint8Array(coverage.length)},
  };
}

function settle(trees, x, z) {
  for (let frame = 0; frame < 300; frame++) {
    if (trees.update(x, z) === undefined) return;
  }
  assert.fail('Tree streaming did not settle');
}

test('the jittered canopy grid deterministically picks about 50% of eligible cells', () => {
  const data = canopy();
  const trees = [];
  for (let z = 0; z < 40; z++) {
    for (let x = 0; x < 40; x++) {
      const tree = treeAt(x, z, data, 1000, 1000);
      assert.deepEqual(tree, treeAt(x, z, data, 1000, 1000));
      if (tree) trees.push(tree);
    }
  }
  assert.ok(trees.length > 720 && trees.length < 880);
  assert.ok(trees.every(tree => tree.height >= 15.3 && tree.height <= 20.7 && tree.radius > 0));
  const radiusRatios = trees.map(tree => tree.radius * 1.5 / tree.height);
  assert.ok(radiusRatios.every(ratio => ratio >= 0.15 && ratio <= 0.36));
  assert.ok(Math.max(...radiusRatios) > 0.35);
  data.coverage.fill(0);
  for (let x = 0; x < 40; x++) assert.equal(treeAt(x, 0, data, 1000, 1000), null);
});

test('tree batches unload and reproduce their instance transforms when revisited', () => {
  const scene = new THREE.Scene();
  const map = {metadata: {columns: 1001, rows: 1001}, height: () => 500};
  const trees = createTrees(scene, map, canopy());
  const firstBuild = trees.update(20, 20);
  assert.ok(firstBuild > 0 && firstBuild <= 6);
  settle(trees, 20, 20);
  assert.equal(trees.shadowRevision, 2);
  const firstChunk = trees.group.children[0];
  const initial = firstChunk.instanceMatrix.array.slice();
  const count = trees.group.children.length;
  assert.ok(trees.group.children.some(mesh => mesh.boundingSphere.center.distanceTo(
    new THREE.Vector3(20, 500, 20)) > 750));
  trees.update(980, 980);
  assert.equal(firstChunk.parent, null);
  settle(trees, 20, 20);
  const rebuilt = trees.group.children.find(mesh =>
    mesh.instanceMatrix.array[12] === initial[12] && mesh.instanceMatrix.array[14] === initial[14]);
  assert.ok(rebuilt);
  assert.deepEqual(rebuilt.instanceMatrix.array, initial);
  assert.equal(trees.group.children.length, count);
});


test('trees stay off mapped pistes and their crowns clear adjacent piste cells', () => {
  const data = canopy();
  const candidates = Array.from({length: 30}, (_, i) => treeAt(i + 3, 4, data, 1000, 1000));
  const i = candidates.findIndex(Boolean);
  const tree = candidates[i];
  const {columns, mask} = data.pistes;
  const column = Math.round(tree.x / 2);
  const row = Math.round(tree.z / 2);
  mask[row * columns + column + 1] = 255;
  assert.equal(treeAt(i + 3, 4, data, 1000, 1000), null);
  mask.fill(0);
  mask[row * columns + column] = 255;
  assert.equal(treeAt(i + 3, 4, data, 1000, 1000), null);
});

test('streamed trees clear rotated building footprints, including overhanging crowns', () => {
  const data = canopy();
  const map = {metadata: {columns: 1001, rows: 1001}, height: () => 500};
  const candidates = Array.from({length: 15}, (_, i) => treeAt(i, 4, data, 1000, 1000)).filter(Boolean);
  const [inside, overhang] = candidates;
  const clear = candidates.at(-1);
  const yaw = Math.PI / 4;
  const offset = 1 + overhang.radius / 2;
  const footprints = [
    {x: inside.x, z: inside.z, width: 2, depth: 2, yaw},
    {x: overhang.x + offset * Math.cos(yaw), z: overhang.z - offset * Math.sin(yaw),
      width: 2, depth: 2, yaw},
  ];

  const trees = createTrees(new THREE.Scene(), map, data, undefined, footprints);
  settle(trees, 20, 20);
  const matrix = new THREE.Matrix4();
  const firstChunk = trees.group.children[0];
  const roots = Array.from({length: firstChunk.count}, (_, i) => {
    firstChunk.getMatrixAt(i, matrix);
    return new THREE.Vector3().setFromMatrixPosition(matrix);
  });
  const hasTree = tree => roots.some(root =>
    Math.abs(root.x - tree.x) < 0.001 && Math.abs(root.z - tree.z) < 0.001);
  assert.equal(hasTree(inside), false);
  assert.equal(hasTree(overhang), false);
  assert.equal(hasTree(clear), true);
});

test('distant tree chunks switch to a pyramid and trunk without rebuilding instances', () => {
  const map = {metadata: {columns: 1001, rows: 1001}, height: () => 500};
  const trees = createTrees(new THREE.Scene(), map, canopy());
  settle(trees, 20, 20);
  const near = trees.group.children[0];
  const far = trees.group.children.find(mesh => mesh.boundingSphere.center.x > 270 &&
    mesh.boundingSphere.center.x < 360 && mesh.boundingSphere.center.z < 96);
  assert.ok(far);
  assert.equal(near.geometry.attributes.position.count / 3, 46);
  assert.equal(far.geometry.attributes.position.count / 3, 18);
  const outer = trees.group.children.find(mesh => mesh.geometry.attributes.position.count === 12);
  assert.ok(outer);
  const matrices = far.instanceMatrix;
  const colors = far.instanceColor;

  trees.update(300, 20);
  assert.equal(far.parent, trees.group);
  assert.equal(far.geometry, near.geometry);
  assert.equal(far.instanceMatrix, matrices);
  assert.equal(far.instanceColor, colors);
});
