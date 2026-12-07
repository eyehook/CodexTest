import * as THREE from '../../shared/vendor/three-r180/three.module.js';
import {PEEP_ROUTES} from './peep-routes.mjs?v=0.2.13';

export const MAX_PEEPS = 300;
const JACKET_COLORS = [0x347ceb, 0x20cce8, 0x9660e9, 0x12b88d, 0x6074ea, 0x55bb47, 0x1788a6];
const SKIN_TONES = [0xf2c9ac, 0xe5b394, 0xcc946e, 0xb77a52, 0x945d3e, 0x73452f, 0x503025];
const TORSO_HEIGHT = 0.56;
const HEAD_SIZE = 0.35;
const HEAD_GAP = 0.07;
const HEAD_OFFSET = (TORSO_HEIGHT + HEAD_SIZE) / 2 + HEAD_GAP;
const MAX_SLOPE_OFFSET = 6;
const TERMINAL_TAPER = 30;
const WIDTH_SAMPLE_STEP = 4;
const SKI_THICKNESS = 0.045;
const SKI_SPACING = 0.14;
const CHAIR_SKI_PITCH = THREE.MathUtils.degToRad(8);
const CHAIR_SKI_COS = Math.cos(CHAIR_SKI_PITCH);
const CHAIR_SKI_SIN = Math.sin(CHAIR_SKI_PITCH);
const CHAIR_SWING_PERIOD = 2.3;
const CHAIR_SWING_DURATION = 3 * CHAIR_SWING_PERIOD;
const CHAIR_KNEE_FORWARD = 0.325;
const CHAIR_SWING_ANGLE = THREE.MathUtils.degToRad(22);

function prepareRoute(definition, start, end) {
  const points = [[start.x, start.z], ...definition.points];
  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1];
    const [bx, bz] = points[i];
    distances.push(distances[i - 1] + Math.hypot(bx - ax, bz - az));
  }
  return {start, end, points, distances, length: distances.at(-1)};
}

function sample(route, distance, out) {
  const {points, distances, length} = route;
  const at = THREE.MathUtils.clamp(distance, 0, length);
  let low = 0, high = points.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (at < distances[middle]) high = middle;
    else low = middle;
  }
  const t = (at - distances[low]) / (distances[high] - distances[low]);
  return out.set(THREE.MathUtils.lerp(points[low][0], points[high][0], t), 0,
    THREE.MathUtils.lerp(points[low][1], points[high][1], t));
}

function measureCorridor(route, pistes) {
  const count = Math.ceil(route.length / WIDTH_SAMPLE_STEP);
  const widths = new Uint8Array(count + 1);
  const center = new THREE.Vector3(), before = new THREE.Vector3(), after = new THREE.Vector3();
  const {mask, columns, rows, spacingMeters} = pistes;
  function onPiste(x, z) {
    const column = Math.round(x / spacingMeters), row = Math.round(z / spacingMeters);
    return column >= 0 && column < columns && row >= 0 && row < rows && mask[row * columns + column] > 0;
  }
  for (let i = 0; i <= count; i++) {
    const distance = Math.min(i * WIDTH_SAMPLE_STEP, route.length);
    sample(route, distance, center);
    if (!onPiste(center.x, center.z)) continue;
    sample(route, distance - 5, before);
    sample(route, distance + 5, after);
    after.sub(before).normalize();
    for (let width = 2; width <= MAX_SLOPE_OFFSET; width += 2) {
      const dx = after.z * (width + 1), dz = -after.x * (width + 1);
      if (!onPiste(center.x + dx, center.z + dz) || !onPiste(center.x - dx, center.z - dz)) break;
      widths[i] = width;
    }
  }
  return widths;
}

function slopeOffset(peep, distance) {
  const {route, lane, slalom} = peep;
  const d = THREE.MathUtils.clamp(distance, 0, route.length);
  const terminal = THREE.MathUtils.smoothstep(Math.min(d, route.length - d), 0, TERMINAL_TAPER);
  let width = MAX_SLOPE_OFFSET;
  if (route.widths) {
    const index = Math.floor(d / WIDTH_SAMPLE_STEP);
    const next = Math.min(index + 1, route.widths.length - 1);
    width = THREE.MathUtils.lerp(route.widths[index], route.widths[next], d / WIDTH_SAMPLE_STEP - index);
  }
  const lateral = slalom
    ? slalom.center + slalom.amplitude * Math.sin(d * slalom.rate + slalom.phase)
    : lane;
  return lateral * terminal * width / MAX_SLOPE_OFFSET;
}

export function createPeeps(scene, map, lifts, boardPeep, {random = Math.random, seedRide, pistes} = {}) {
  const liftById = new Map(lifts.map(lift => [lift.osmWay, lift]));
  const routesByLift = new Map();
  const bases = new Map();
  const routes = PEEP_ROUTES.map(definition => {
    const start = liftById.get(definition.start);
    const end = liftById.get(definition.end);
    const route = prepareRoute(definition, start, end);
    if (pistes) route.widths = measureCorridor(route, pistes);
    if (!routesByLift.has(start)) routesByLift.set(start, []);
    routesByLift.get(start).push(route);
    if (!bases.has(end)) bases.set(end, {occupied: new Set(), queue: [], approaching: 0});
    return route;
  });

  const liftRoutes = [...bases.keys()]
    .sort((a, b) => a.x - b.x)
    .map(lift => routes.find(route => route.end === lift));

  const material = new THREE.MeshBasicMaterial();
  const bodies = new THREE.InstancedMesh(new THREE.BoxGeometry(0.43, TORSO_HEIGHT, 0.26), material, MAX_PEEPS);
  const skis = new THREE.InstancedMesh(new THREE.BoxGeometry(0.105, SKI_THICKNESS, 1.65),
    new THREE.MeshBasicMaterial({color: 0x25334a}), MAX_PEEPS * 2);
  const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(HEAD_SIZE, HEAD_SIZE, HEAD_SIZE), material, MAX_PEEPS);
  bodies.name = 'Peep bodies';
  heads.name = 'Peep heads';
  skis.name = 'Peep skis';
  const meshes = [bodies, skis, heads];
  for (const mesh of meshes) {
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
  }
  const people = [];
  let needsSeeding = false;
  const position = new THREE.Vector3(), forward = new THREE.Vector3(), up = new THREE.Vector3();
  const ahead = new THREE.Vector3(), right = new THREE.Vector3(), skiPosition = new THREE.Vector3();
  const kneePosition = new THREE.Vector3();
  const skiRotation = new THREE.Matrix4(), swingRotation = new THREE.Matrix4();
  const marker = new THREE.Object3D();
  function routeWeight(route, avoidRepeat) {
    if (route.end === avoidRepeat) return 0;
    const {approaching, queue} = bases.get(route.end);
    // A visible line outweighs traffic still spread along the descent.
    return 1 / (1 + 0.25 * approaching + 1.5 * queue.length);
  }

  function chooseRoute(lift, previous) {
    const choices = routesByLift.get(lift);
    if (choices.length === 1) return choices[0];
    const avoidRepeat = previous.start === lift ? lift : null;
    const total = choices.reduce((sum, route) => sum + routeWeight(route, avoidRepeat), 0);
    let remaining = random() * total;
    for (const route of choices) {
      remaining -= routeWeight(route, avoidRepeat);
      if (remaining < 0) return route;
    }
    return choices.find(route => route.end !== avoidRepeat);
  }

  function removeFromQueue(base, slot) {
    base.queue.splice(slot, 1);
    for (let i = slot; i < base.queue.length; i++) base.queue[i].queueSlot = i;
  }

  function setCount(count) {
    if (count === people.length) return;
    for (const base of bases.values()) {
      base.occupied.clear();
      base.queue.length = 0;
      base.approaching = 0;
    }
    people.length = 0;
    needsSeeding = Boolean(seedRide) && count >= 2;
    const color = new THREE.Color();
    const gray = new THREE.Color();
    for (let index = 0; index < count; index++) {
      const slopeIndex = needsSeeding ? index - Math.floor((index + 1) / 3) : index;
      const route = routes[slopeIndex % routes.length];
      // Keep one skier near the spawn and stagger the rest across each descent.
      const phase = index === 0 ? 0.008 : 0.06 + 0.88 * fraction(index);
      const speed = 7 + random() * 6;
      const lane = (2 * random() - 1) * MAX_SLOPE_OFFSET;
      const center = lane * 0.5;
      const slalom = index % 2 !== Math.floor(index / routes.length) % 2 ? {
        center, amplitude: MAX_SLOPE_OFFSET - Math.abs(center),
        rate: 2 * Math.PI / (70 + 40 * fraction(index + 1)),
        phase: 2 * Math.PI * phase,
      } : null;
      const swingPhase = fraction(index + 1);
      people.push({route, distance: route.length * phase, speed, lane, slalom,
        ride: null, queueSlot: -1, rideTime: 0, swingDelay: 2.5 + 8 * swingPhase,
        swingPeriod: 14 + 9 * swingPhase});
      bases.get(route.end).approaching++;
      color.setHex(JACKET_COLORS[index % JACKET_COLORS.length]).multiplyScalar(0.5);
      gray.setScalar(0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b);
      bodies.setColorAt(index, gray.lerp(color, random()));
      heads.setColorAt(index, color.setHex(SKIN_TONES[Math.floor(random() * SKIN_TONES.length)]));
    }
    if (count > 0) bodies.instanceColor.needsUpdate = heads.instanceColor.needsUpdate = true;
    bodies.count = heads.count = count;
    skis.count = count * 2;
    bodies.visible = heads.visible = skis.visible = count > 0;
  }

  function fraction(index) {
    return (index * 0.61803398875) % 1;
  }

  function seedChairs() {
    const slots = Math.min(Math.max(1, Math.floor(people.length / 3)), liftRoutes.length);
    for (let i = Math.min(2, people.length - 1); i < people.length; i += 3) {
      const riderIndex = Math.floor(i / 3);
      const liftIndex = Math.floor((riderIndex % slots) * liftRoutes.length / slots);
      const route = liftRoutes[liftIndex];
      const base = bases.get(route.end);
      const peep = people[i];
      const ride = seedRide(route.end, base.occupied, 0.12 + 0.76 * fraction(i));
      if (!ride) continue;
      bases.get(peep.route.end).approaching--;
      peep.route = route;
      peep.ride = ride;
      base.occupied.add(ride.index);
    }
    needsSeeding = false;
  }

  function update(dt) {
    if (!people.length) return;
    if (needsSeeding) seedChairs();
    for (let i = 0; i < people.length; i++) {
      const peep = people[i];
      const lift = peep.route.end;
      const base = bases.get(lift);
      if (peep.ride) {
        peep.rideTime += dt;
        if (peep.ride.update(position, forward)) {
          base.occupied.delete(peep.ride.index);
          peep.ride = null;
          peep.route = chooseRoute(lift, peep.route);
          bases.get(peep.route.end).approaching++;
          peep.distance = 0;
        }
      } else {
        if (peep.queueSlot < 0) {
          peep.distance = Math.min(peep.distance + peep.speed * dt, peep.route.length);
          if (peep.distance === peep.route.length) {
            base.approaching--;
            peep.queueSlot = base.queue.length;
            base.queue.push(peep);
          }
        }
        if (peep.queueSlot === 0) {
          peep.ride = boardPeep(lift, base.occupied);
          if (peep.ride) {
            base.occupied.add(peep.ride.index);
            removeFromQueue(base, 0);
            peep.queueSlot = -1;
            peep.rideTime = 0;
            peep.ride.update(position, forward);
          }
        }
      }

      let swing = 0;
      if (peep.ride) {
        const time = (peep.rideTime - peep.swingDelay) % peep.swingPeriod;
        if (time > 0 && time < CHAIR_SWING_DURATION) {
          const phase = Math.PI * time / CHAIR_SWING_DURATION;
          const ease = Math.sin(phase) ** 2;
          swing = ease * Math.sin(2 * Math.PI * time / CHAIR_SWING_PERIOD);
          kneePosition.copy(position).addScaledVector(forward, CHAIR_KNEE_FORWARD);
        }
        marker.position.copy(position);
        marker.position.y += 0.35;
        skiPosition.copy(position).addScaledVector(forward, 0.42);
        skiPosition.y -= 0.46;
        up.set(0, 1, 0);
      } else {
        const {route, queueSlot} = peep;
        const waiting = queueSlot >= 0;
        const distance = waiting
          ? Math.max(0, route.length - Math.floor(queueSlot / 3) * 1.8)
          : peep.distance;
        sample(route, distance - 5, forward);
        sample(route, distance + 5, ahead);
        forward.subVectors(ahead, forward).normalize();
        sample(route, distance, position);
        const offset = waiting ? ((queueSlot + 1) % 3 - 1) * 0.85 : slopeOffset(peep, distance);
        right.set(forward.z, 0, -forward.x);
        position.addScaledVector(right, offset);
        if (!waiting) {
          const lateralChange = slopeOffset(peep, distance + 2) - slopeOffset(peep, distance - 2);
          forward.addScaledVector(right, lateralChange / 4).normalize();
        }
        position.y = map.height(position.x, position.z);
        map.normal(position.x, position.z, up);
        marker.position.copy(position);
        marker.position.y += 1.03;
        skiPosition.copy(position).addScaledVector(up, SKI_THICKNESS * 0.5 + 0.03);
      }

      marker.rotation.set(0, Math.atan2(forward.x, forward.z), 0);
      marker.updateMatrix();
      bodies.setMatrixAt(i, marker.matrix);
      marker.position.y += HEAD_OFFSET;
      marker.matrix.setPosition(marker.position);
      heads.setMatrixAt(i, marker.matrix);

      right.crossVectors(up, forward).normalize();
      if (peep.ride) up.multiplyScalar(CHAIR_SKI_COS).addScaledVector(forward, CHAIR_SKI_SIN);
      forward.crossVectors(right, up);
      skiRotation.makeBasis(right, up, forward);
      for (let side = -1; side <= 1; side += 2) {
        position.copy(skiPosition).addScaledVector(right, side * SKI_SPACING);
        if (swing) {
          // Both knee pivots lie on the chair's lateral axis at the seat edge.
          swingRotation.makeRotationAxis(right, CHAIR_SWING_ANGLE * side * swing);
          position.sub(kneePosition).applyMatrix4(swingRotation).add(kneePosition);
          skiRotation.makeBasis(right, up, forward).premultiply(swingRotation);
        }
        skiRotation.setPosition(position);
        skis.setMatrixAt(i * 2 + (side + 1) / 2, skiRotation);
      }
    }
    for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true;
  }

  function dispose() {
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.dispose();
      mesh.geometry.dispose();
    }
    material.dispose();
    skis.material.dispose();
  }

  return {material, skiMaterial: skis.material, setCount, update, dispose};
}
