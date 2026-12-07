import * as THREE from '../../shared/vendor/three-r180/three.module.js';
import {PEEP_ROUTES} from './peep-routes.mjs?v=0.2.13';

export const MAX_PEEPS = 200;
const COLORS = [0xfc4242, 0xffa623, 0x347ceb, 0xb94cff, 0x12b88d, 0xe3489c, 0xdde530];
const SKI_THICKNESS = 0.045;
const SKI_SPACING = 0.14;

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

export function createPeeps(scene, map, lifts, boardPeep, {random = Math.random, seedRide} = {}) {
  const liftById = new Map(lifts.map(lift => [lift.osmWay, lift]));
  const routesByLift = new Map();
  const bases = new Map();
  const routes = PEEP_ROUTES.map(definition => {
    const start = liftById.get(definition.start);
    const end = liftById.get(definition.end);
    const route = prepareRoute(definition, start, end);
    if (!routesByLift.has(start)) routesByLift.set(start, []);
    routesByLift.get(start).push(route);
    if (!bases.has(end)) bases.set(end, {occupied: new Set(), queue: [], approaching: 0});
    return route;
  });

  const liftRoutes = [...bases.keys()]
    .sort((a, b) => a.x - b.x)
    .map(lift => routes.find(route => route.end === lift));

  const material = new THREE.MeshBasicMaterial();
  const bodies = new THREE.InstancedMesh(new THREE.BoxGeometry(0.43, 0.56, 0.26), material, MAX_PEEPS);
  const skis = new THREE.InstancedMesh(new THREE.BoxGeometry(0.105, SKI_THICKNESS, 1.65),
    new THREE.MeshBasicMaterial({color: 0x25334a}), MAX_PEEPS * 2);
  bodies.name = 'Peep bodies';
  skis.name = 'Peep skis';
  const meshes = [bodies, skis];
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
  const skiRotation = new THREE.Matrix4();
  const marker = new THREE.Object3D();
  const color = new THREE.Color();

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
    for (let index = 0; index < count; index++) {
      const slopeIndex = needsSeeding ? index - Math.floor((index + 1) / 3) : index;
      const route = routes[slopeIndex % routes.length];
      // Keep one skier near the spawn and stagger the rest across each descent.
      const phase = index === 0 ? 0.008 : 0.06 + 0.88 * fraction(index);
      people.push({route, distance: route.length * phase, speed: 7 + random() * 6,
        lane: (random() - 0.5) * 4, ride: null, queueSlot: -1});
      bases.get(route.end).approaching++;
      bodies.setColorAt(index, color.setHex(COLORS[index % COLORS.length]));
    }
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    bodies.count = count;
    skis.count = count * 2;
    bodies.visible = skis.visible = count > 0;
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
            peep.ride.update(position, forward);
          }
        }
      }

      if (peep.ride) {
        marker.position.copy(position);
        marker.position.y += 0.35;
        skiPosition.copy(position).addScaledVector(forward, 0.42);
        skiPosition.y -= 0.46;
        up.set(0, 1, 0);
      } else {
        const {route, lane, queueSlot} = peep;
        const waiting = queueSlot >= 0;
        const distance = waiting
          ? Math.max(0, route.length - Math.floor(queueSlot / 3) * 1.8)
          : peep.distance;
        sample(route, distance - 5, forward);
        sample(route, distance + 5, ahead);
        forward.subVectors(ahead, forward).normalize();
        sample(route, distance, position);
        const offset = waiting ? (queueSlot % 3 - 1) * 0.85 : lane * Math.min(distance / 10, 1);
        position.x += forward.z * offset;
        position.z -= forward.x * offset;
        position.y = map.height(position.x, position.z);
        map.normal(position.x, position.z, up);
        marker.position.copy(position);
        marker.position.y += 1.03;
        skiPosition.copy(position).addScaledVector(up, SKI_THICKNESS * 0.5 + 0.03);
      }

      marker.rotation.set(0, Math.atan2(forward.x, forward.z), 0);
      marker.updateMatrix();
      bodies.setMatrixAt(i, marker.matrix);

      right.crossVectors(up, forward).normalize();
      forward.crossVectors(right, up);
      skiRotation.makeBasis(right, up, forward);
      skiRotation.setPosition(position.copy(skiPosition).addScaledVector(right, -SKI_SPACING));
      skis.setMatrixAt(i * 2, skiRotation);
      skiRotation.setPosition(position.copy(skiPosition).addScaledVector(right, SKI_SPACING));
      skis.setMatrixAt(i * 2 + 1, skiRotation);
    }
    for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true;
  }

  function dispose() {
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }

  return {material, skiMaterial: skis.material, setCount, update, dispose};
}
