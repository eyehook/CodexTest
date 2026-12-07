// Pack the static terrain layers and rasterize deterministic pine meshes offline.
import {readFileSync, writeFileSync} from 'node:fs';
import {gunzipSync, gzipSync} from 'node:zlib';
import {loadHeightmap} from './heightmap.mjs';
import {createTreePlacement, TREE_CHUNK_SIZE, treeGeometry, treeLiftClearings} from './trees.mjs';

const asset = name => new URL('./data/' + name, import.meta.url);
const json = name => JSON.parse(readFileSync(asset(name)));
const bytes = name => gunzipSync(readFileSync(asset(name)));
const map = await loadHeightmap(asset('mount-snow-1m.json'), async url => new Response(readFileSync(url)));
const {columns, rows, spacingMeters: spacing} = json('mount-snow-pistes.json');
const surface = bytes('mount-snow-piste-rock.rg8.gz');
const sunlight = json('mount-snow-sun.json');
const ridge = bytes(sunlight.asset);
const ridgeWidth = Math.ceil(map.metadata.columns / sunlight.spacingMeters);
const ridgeHeight = Math.ceil(map.metadata.rows / sunlight.spacingMeters);
const canopy = json('mount-snow-canopy.json');
const coverage = bytes(canopy.asset);
const heights = bytes(canopy.heightAsset);
if (surface.length !== columns * rows * 2 || ridge.length !== ridgeWidth * ridgeHeight ||
    coverage.length !== canopy.columns * canopy.rows || heights.length !== coverage.length * 2) {
  throw new Error('Invalid source grid dimensions');
}

const pistes = {columns, rows, spacingMeters: spacing,
  mask: Uint8Array.from({length: columns * rows}, (_, i) => surface[i * 2])};
const lifts = Object.values(json('mount-snow-lifts.json')).flat();
const placeTrees = createTreePlacement(map, {
  metadata: canopy, coverage, heights: new DataView(heights.buffer, heights.byteOffset, heights.byteLength), pistes,
}, json('mount-snow-buildings.json'), treeLiftClearings(lifts));

const worldWidth = map.metadata.columns - 1;
const worldDepth = map.metadata.rows - 1;
const trees = [];
for (let z = 0; z * TREE_CHUNK_SIZE <= worldDepth; z++) {
  for (let x = 0; x * TREE_CHUNK_SIZE <= worldWidth; x++) {
    trees.push(...placeTrees(x, z));
  }
}

// Project along the sun ray onto a horizontal plane. Elevation increases
// toward the light along each ray, so the highest triangle wins.
const azimuth = sunlight.azimuthDegrees * Math.PI / 180;
const sin = Math.sin(azimuth), cos = Math.cos(azimuth);
const cotangent = 1 / Math.tan(sunlight.elevationDegrees * Math.PI / 180);
const datum = map.metadata.minimumElevationMeters;
const projectU = (x, z) => -cos * x - sin * z;
const projectV = (x, y, z) => sin * x - cos * z - (y - datum) * cotangent;
const corners = [[0, 0], [worldWidth, 0], [0, worldDepth], [worldWidth, worldDepth]];
const uBounds = corners.map(([x, z]) => projectU(x, z));
const vBounds = corners.map(([x, z]) => projectV(x, datum, z));
const maxRadius = trees.reduce((max, tree) => Math.max(max, tree.radius), 0);
const maxHeight = trees.reduce((max, tree) => Math.max(max, tree.height), 0);
const uStart = Math.floor(Math.min(...uBounds) - maxRadius) - 2;
const vStart = Math.floor(Math.min(...vBounds) - maxRadius -
  (map.metadata.maximumElevationMeters - datum + maxHeight) * cotangent) - 2;
const width = Math.ceil(Math.max(...uBounds) + maxRadius) - uStart + 3;
const height = Math.ceil(Math.max(...vBounds) + maxRadius) - vStart + 3;
const depth = new Float32Array(width * height).fill(-Infinity);

function rasterize(ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, abz = bz - az;
  const acx = cx - ax, acz = cz - az;
  const area = abx * acz - abz * acx;
  if (Math.abs(area) < 1e-6) return;
  const minX = Math.max(0, Math.ceil(Math.min(ax, bx, cx)));
  const maxX = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx)));
  const minZ = Math.max(0, Math.ceil(Math.min(az, bz, cz)));
  const maxZ = Math.min(height - 1, Math.floor(Math.max(az, bz, cz)));
  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const u = ((x - ax) * acz - (z - az) * acx) / area;
      const v = (abx * (z - az) - abz * (x - ax)) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const i = z * width + x;
      depth[i] = Math.max(depth[i], ay + u * (by - ay) + v * (cy - ay));
    }
  }
}

const geometry = treeGeometry();
const positions = geometry.getAttribute('position').array;
const projected = new Float64Array(positions.length);
for (const tree of trees) {
  const c = Math.cos(tree.yaw) * tree.radius;
  const s = Math.sin(tree.yaw) * tree.radius;
  const root = map.height(tree.x, tree.z) - 0.15;
  for (let i = 0; i < positions.length; i += 3) {
    const x = tree.x + positions[i] * c + positions[i + 2] * s;
    const y = root + positions[i + 1] * tree.height;
    const z = tree.z - positions[i] * s + positions[i + 2] * c;
    projected[i] = projectU(x, z) - uStart;
    projected[i + 1] = y;
    projected[i + 2] = projectV(x, y, z) - vStart;
  }
  for (let i = 0; i < positions.length; i += 9) {
    rasterize(projected[i], projected[i + 1], projected[i + 2],
      projected[i + 3], projected[i + 4], projected[i + 5],
      projected[i + 6], projected[i + 7], projected[i + 8]);
  }
}
geometry.dispose();

function ridgeAt(x, z) {
  const u = x / sunlight.spacingMeters;
  const v = z / sunlight.spacingMeters;
  const col = Math.floor(u), row = Math.floor(v);
  const next = Math.min(col + 1, ridgeWidth - 1);
  const top = row * ridgeWidth, bottom = Math.min(row + 1, ridgeHeight - 1) * ridgeWidth;
  const a = ridge[top + col] + (ridge[top + next] - ridge[top + col]) * (u - col);
  const b = ridge[bottom + col] + (ridge[bottom + next] - ridge[bottom + col]) * (u - col);
  return Math.round(a + (b - a) * (v - row));
}

function pineAt(x, z) {
  const y = map.height(x, z) + 0.25;
  const u = projectU(x, z) - uStart;
  const v = projectV(x, y, z) - vStart;
  const col = Math.floor(u), row = Math.floor(v);
  const i = row * width + col;
  const f = u - col, g = v - row;
  const top = Number(depth[i] > y) * (1 - f) + Number(depth[i + 1] > y) * f;
  const bottom = Number(depth[i + width] > y) * (1 - f) + Number(depth[i + width + 1] > y) * f;
  return top * (1 - g) + bottom * g;
}

const packed = new Uint8Array(columns * rows * 4);
const offset = spacing / 4;
let shaded = 0;
for (let row = 0; row < rows; row++) {
  for (let col = 0; col < columns; col++) {
    const i = row * columns + col;
    const x = col * spacing, z = row * spacing;
    packed[4 * i] = surface[2 * i];
    packed[4 * i + 1] = surface[2 * i + 1];
    packed[4 * i + 2] = ridgeAt(x, z);
    const shade = pineAt(x - offset, z - offset) + pineAt(x + offset, z - offset) +
      pineAt(x - offset, z + offset) + pineAt(x + offset, z + offset);
    packed[4 * i + 3] = Math.round(shade * 255 / 4);
    if (packed[4 * i + 3]) shaded++;
  }
}
if (!shaded) throw new Error('Pine bake produced no shadows');
const output = gzipSync(packed, {level: 9});
writeFileSync(asset('mount-snow-terrain.rgba8.gz'), output);
console.log(`Baked ${columns} × ${rows} terrain, ${trees.length} pines, ${shaded} shaded texels, ${output.length} compressed bytes`);
