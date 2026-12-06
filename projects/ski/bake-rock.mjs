// Bake a world-aligned rock coverage mask from the adjusted DEM and mapped pistes.
import {readFileSync, writeFileSync} from 'node:fs';
import {gunzipSync, gzipSync} from 'node:zlib';
import {loadHeightmap} from './heightmap.mjs';

const CONFIG = {startAngle: 20, endAngle: 30, noiseSpacing: 12, noiseStrength: 0.35, pisteFeather: 8};
const asset = name => new URL('./data/' + name, import.meta.url);
const read = url => readFileSync(url);
const map = await loadHeightmap(asset('mount-snow-1m.json'), async url => new Response(read(url)));
const pistes = JSON.parse(read(asset('mount-snow-pistes.json')));
const {columns, rows, spacingMeters} = pistes;
const mask = gunzipSync(read(asset(pistes.asset)));
if (mask.length !== columns * rows) throw new Error('Invalid piste mask size');

function smooth(t) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

function hash(x, z) {
  let n = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ 1973;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function noise(x, z) {
  const column = Math.floor(x), row = Math.floor(z);
  const u = smooth(x - column), v = smooth(z - row);
  const top = hash(column, row) * (1 - u) + hash(column + 1, row) * u;
  const bottom = hash(column, row + 1) * (1 - u) + hash(column + 1, row + 1) * u;
  return top * (1 - v) + bottom * v - 0.5;
}

// Store exact distances within the feather band. Zero through the first
// neighbor ring keeps bilinear filtering from leaking into mapped piste cells.
const featherCells = CONFIG.pisteFeather / spacingMeters;
const radius = Math.ceil(featherCells + Math.SQRT2);
const distances = new Float32Array(mask.length).fill(Infinity);
for (let z = 0; z < rows; z++) {
  for (let x = 0; x < columns; x++) {
    if (!mask[z * columns + x]) continue;
    for (let dz = Math.max(-radius, -z); dz <= Math.min(radius, rows - 1 - z); dz++) {
      for (let dx = Math.max(-radius, -x); dx <= Math.min(radius, columns - 1 - x); dx++) {
        const i = (z + dz) * columns + x + dx;
        distances[i] = Math.min(distances[i], dx * dx + dz * dz);
      }
    }
  }
}

const rock = new Uint8Array(mask.length);
const normal = {};
const start = Math.cos(CONFIG.startAngle * Math.PI / 180);
const end = Math.cos(CONFIG.endAngle * Math.PI / 180);
for (let z = 0; z < rows; z++) {
  for (let x = 0; x < columns; x++) {
    const i = z * columns + x;
    if (distances[i] <= 2) continue;
    const worldX = x * spacingMeters, worldZ = z * spacingMeters;
    map.normal(worldX, worldZ, normal);
    if (normal.y >= start) continue;
    const t = Math.min(1, (start - normal.y) / (start - end));
    const variation = noise(worldX / CONFIG.noiseSpacing, worldZ / CONFIG.noiseSpacing);
    const coverage = smooth(t + variation * CONFIG.noiseStrength * 4 * t * (1 - t));
    const feather = smooth((Math.sqrt(distances[i]) - Math.SQRT2) / featherCells);
    rock[i] = Math.round(255 * coverage * feather);
  }
}
const packed = new Uint8Array(rock.length * 2);
for (let i = 0; i < rock.length; i++) {
  packed[i * 2] = mask[i];
  packed[i * 2 + 1] = rock[i];
}
const compressed = gzipSync(packed, {level: 9});
writeFileSync(asset('mount-snow-piste-rock.rg8.gz'), compressed);
console.log(`Baked ${columns} × ${rows} piste and rock coverage (${compressed.length} compressed bytes)`);
