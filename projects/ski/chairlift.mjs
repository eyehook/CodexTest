import * as THREE from '../../shared/vendor/three-r180/three.module.js';
import {mergeGeometries} from '../../shared/vendor/three-r180/addons/BufferGeometryUtils.js';

const RADIUS = 2.1;
export const CHAIR_SPEED = 5;
const UNLOAD_SPEED = 7.5;
const SEAT_DROP = 2.4;
const SEAT_THICKNESS = 0.14;
const SEATED_EYE_HEIGHT = 0.85;
const STATION_HEIGHT = SEAT_DROP + 0.55;

// Chair poses use the center of the seat cushion.
export function seatedRigOffsetY(boardingEyeY) {
  return SEAT_THICKNESS / 2 + SEATED_EYE_HEIGHT - boardingEyeY;
}

export function chairGeometry() {
  const pieces = [];
  function part(x, y, z, w, h, d, hex) {
    const geometry = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const color = new THREE.Color(hex);
    const rgb = [];
    for (let i = 0; i < geometry.attributes.position.count; i++) rgb.push(color.r, color.g, color.b);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
    pieces.push(geometry);
  }
  const steel = 0x657480;
  // Embed the frame ends in their adjoining pieces, with the outer faces
  // offset so the instanced mesh has no competing surfaces at the joints.
  part(0, -0.67, -0.23, 0.09, 1.26, 0.09, steel);
  part(0, -0.05, -0.11, 0.12, 0.1, 0.36, steel);
  part(0, -SEAT_DROP, 0.04, 1.52, SEAT_THICKNESS, 0.65, 0x29455a);
  part(0, -1.3, -0.23, 1.52, 0.09, 0.12, steel);
  for (const side of [-1, 1]) {
    part(side * 0.70, -1.85, -0.23, 0.08, 1.1, 0.06, steel);
    part(side * 0.365, -2.09, -0.25, 0.70, 0.53, 0.12, 0x385b71);
  }
  return mergeGeometries(pieces);
}

// The same closed polyline drives the cable spans and the chair pose lookup.
export function chairCircuit(samples) {
  const outbound = [], inbound = [], turns = [];
  for (let i = 0; i < samples.length; i++) {
    const point = samples[i];
    const axis = samples[Math.min(i + 1, samples.length - 1)].clone()
      .sub(samples[Math.max(0, i - 1)]);
    axis.y = 0;
    axis.normalize();
    const side = new THREE.Vector3(axis.z, 0, -axis.x);
    const terminal = i === 0 || i === samples.length - 1;
    const hub = point.clone();
    hub.y += terminal ? STATION_HEIGHT : 9;
    outbound.push(hub.clone().addScaledVector(side, RADIUS));
    inbound.push(hub.clone().addScaledVector(side, -RADIUS));
    if (terminal) {
      const sign = i === 0 ? -1 : 1;
      const arc = [];
      for (let step = 1; step < 24; step++) {
        const angle = Math.PI * step / 24;
        arc.push(hub.clone().addScaledVector(side, sign * RADIUS * Math.cos(angle))
          .addScaledVector(axis, sign * RADIUS * Math.sin(angle)));
      }
      turns.push(arc);
    }
  }
  return {outbound, inbound, path: [...outbound, ...turns[1], ...inbound.slice().reverse(), ...turns[0]]};
}

export function movingChairs(geometry, {path, outbound}, clock) {
  const lengths = path.map((p, i) => p.distanceTo(path[(i + 1) % path.length]));
  const length = lengths.reduce((a, b) => a + b, 0);
  const summit = lengths.slice(0, outbound.length - 1).reduce((a, b) => a + b, 0);
  const count = Math.ceil(length / 0.25);
  const rows = Math.ceil(count / 256);
  const data = new Float32Array(256 * rows * 4);
  let segment = 0, start = 0;
  const point = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const distance = length * i / count;
    while (segment < lengths.length - 1 && distance >= start + lengths[segment]) {
      start += lengths[segment++];
    }
    const a = path[segment], b = path[(segment + 1) % path.length];
    point.lerpVectors(a, b, (distance - start) / lengths[segment]).toArray(data, i * 4);
    data[i * 4 + 3] = Math.atan2(b.x - a.x, b.z - a.z);
  }
  const poses = new THREE.DataTexture(data, 256, rows, THREE.RGBAFormat, THREE.FloatType);
  poses.needsUpdate = true;
  const chairs = Math.max(2, Math.round(length / 45));
  const material = new THREE.MeshBasicMaterial({vertexColors: true});
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {liftTime: clock, liftPoses: {value: poses},
      liftLayout: {value: new THREE.Vector3(count, CHAIR_SPEED / length, 1 / chairs)}});
    shader.vertexShader = `
      uniform float liftTime;
      uniform sampler2D liftPoses;
      uniform vec3 liftLayout;
      vec4 liftPose(int i) { return texelFetch(liftPoses, ivec2(i % 256, i / 256), 0); }
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      float t = fract(liftTime * liftLayout.y + float(gl_InstanceID) * liftLayout.z) * liftLayout.x;
      int i = int(floor(t)) % int(liftLayout.x);
      vec4 a = liftPose(i), b = liftPose((i + 1) % int(liftLayout.x));
      float yaw = a.w + fract(t) * (mod(b.w - a.w + 3.141593, 6.283185) - 3.141593);
      float c = cos(yaw), s = sin(yaw);
      vec3 transformed = mix(a.xyz, b.xyz, fract(t)) +
        vec3(c * position.x + s * position.z, position.y, c * position.z - s * position.x);
    `);
  };
  const mesh = new THREE.InstancedMesh(geometry, material, chairs);
  mesh.name = 'Moving double chairs';
  mesh.boundingSphere = new THREE.Box3().setFromPoints(path).expandByScalar(3)
    .getBoundingSphere(new THREE.Sphere());
  const sample = new THREE.Vector3();
  function seatAt(distance, position, side = 1) {
    const index = distance / length * count;
    const i = Math.floor(index);
    const a = i * 4, b = ((i + 1) % count) * 4;
    const fraction = index - i;
    const yaw = data[a + 3] + fraction *
      (THREE.MathUtils.euclideanModulo(data[b + 3] - data[a + 3] + Math.PI, 2 * Math.PI) - Math.PI);
    position.fromArray(data, a).lerp(sample.fromArray(data, b), fraction);
    position.x += side * 0.365 * Math.cos(yaw) + 0.04 * Math.sin(yaw);
    position.z += 0.04 * Math.cos(yaw) - side * 0.365 * Math.sin(yaw);
    position.y -= SEAT_DROP;
    return yaw;
  }

  function board(x, y, z) {
    const seat = new THREE.Vector3();
    const head = new THREE.Vector3(x, y, z);
    const boardedAt = clock.value;
    let distance = null;
    let nearest = Infinity;
    for (let i = 0; i < chairs; i++) {
      const phase = boardedAt * CHAIR_SPEED / length + i / chairs;
      const candidate = (phase - Math.floor(phase)) * length;
      if (candidate >= summit) continue;
      seatAt(candidate, seat);
      const separation = seat.distanceToSquared(head);
      if (separation >= nearest) continue;
      nearest = separation;
      distance = candidate;
    }
    if (distance === null) return null;

    const approach = outbound.at(-1).clone().sub(outbound.at(-2));
    const exitYaw = Math.atan2(-approach.x, -approach.z);
    return {
      boardingYaw: seatAt(distance, seat) + Math.PI,
      exitSpeed: UNLOAD_SPEED,
      exitYaw,
      update(position) {
        const traveled = distance + (clock.value - boardedAt) * CHAIR_SPEED;
        const arrived = traveled >= summit;
        seatAt(Math.min(traveled, summit), position);
        return arrived;
      },
    };
  }

  function boardPeep(occupied, progress) {
    const boardedAt = clock.value;
    const spacing = length / chairs;
    const clockInChairs = boardedAt * CHAIR_SPEED / spacing;
    // The first uphill chair is within one chair spacing of the loading point.
    const passed = Math.floor(clockInChairs);
    const firstIndex = THREE.MathUtils.euclideanModulo(-passed, chairs);
    const firstDistance = (clockInChairs - passed) * spacing;
    let index = firstIndex;
    let distance = firstDistance;
    if (progress !== undefined) {
      let closest = Infinity;
      for (let offset = 0; offset < chairs; offset++) {
        const candidateDistance = firstDistance + offset * spacing;
        if (candidateDistance >= summit) break;
        const candidateIndex = (firstIndex + offset) % chairs;
        const separation = Math.abs(candidateDistance - progress * summit);
        if (separation >= closest || occupied.has(candidateIndex)) continue;
        index = candidateIndex;
        distance = candidateDistance;
        closest = separation;
      }
    }
    if (distance >= summit || occupied.has(index)) return null;
    return {
      index,
      update(position, forward) {
        const traveled = distance + (clock.value - boardedAt) * CHAIR_SPEED;
        const yaw = seatAt(Math.min(traveled, summit), position, -1);
        forward.set(Math.sin(yaw), 0, Math.cos(yaw));
        return traveled >= summit;
      },
    };
  }

  return {mesh, board, boardPeep};
}
