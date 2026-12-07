import * as THREE from '../../shared/vendor/three-r180/three.module.js';

export const SNOW_MODES = ['Never', 'Sometimes', 'Always'];
const FLAKES = 12000;
const FADE_SECONDS = 8;

export class SnowCycle {
  constructor(random = Math.random) {
    this.random = random;
    this.setMode('Never');
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.intensity = 0;
    this.phase = mode === 'Always' ? 'fadeIn' : 'clear';
    this.remaining = mode === 'Always' ? FADE_SECONDS
      : mode === 'Sometimes' ? this.clearDuration() : Infinity;
  }

  clearDuration() {
    return 45 + 75 * this.random();
  }

  update(dt) {
    while (dt >= this.remaining) {
      dt -= this.remaining;
      switch (this.phase) {
        case 'clear':
          this.phase = 'fadeIn';
          this.remaining = FADE_SECONDS;
          break;
        case 'fadeIn':
          this.phase = 'snowing';
          this.remaining = this.mode === 'Always' ? Infinity : 30 + 60 * this.random();
          break;
        case 'snowing':
          this.phase = 'fadeOut';
          this.remaining = FADE_SECONDS;
          break;
        case 'fadeOut':
          this.phase = 'clear';
          this.remaining = this.clearDuration();
          break;
      }
    }
    this.remaining -= dt;
    const fade = this.phase === 'fadeIn' ? 1 - this.remaining / FADE_SECONDS
      : this.phase === 'fadeOut' ? this.remaining / FADE_SECONDS
      : Number(this.phase === 'snowing');
    this.intensity = fade * fade * (3 - 2 * fade);
  }
}

export class Snowfall {
  constructor(parent) {
    this.cycle = new SnowCycle();
    this.parent = parent;
    this.time = 0;
  }

  createBatch() {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(FLAKES * 3);
    const variations = new Float32Array(FLAKES * 3);
    for (let i = 0; i < positions.length; i++) positions[i] = Math.random();
    for (let i = 0; i < variations.length; i++) variations[i] = Math.random();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('variation', new THREE.BufferAttribute(variations, 3));

    const material = new THREE.ShaderMaterial({
      uniforms: {
        center: {value: new THREE.Vector3()},
        elapsed: {value: 0},
        intensity: {value: 0},
        viewportHeight: {value: 1},
      },
      vertexShader: `
        attribute vec3 variation;
        uniform vec3 center;
        uniform float elapsed, intensity, viewportHeight;

        void main() {
          vec3 size = vec3(120.0, 16.0, 120.0);
          vec3 velocity = vec3(0.6, -mix(0.55, 1.2, variation.x), 0.25);
          vec3 relative = mod((position * size - center) + velocity * elapsed + size * 0.5, size) - size * 0.5;
          vec3 boundary = size * 0.5 - abs(relative);
          float edge = min(boundary.x, min(boundary.y, boundary.z));
          float distanceToHead = length(relative);
          float visibility = intensity * smoothstep(0.0, 2.0, edge)
            * smoothstep(0.55, 1.5, distanceToHead)
            * (1.0 - smoothstep(40.0, 60.0, distanceToHead));

          vec4 view = viewMatrix * vec4(center + relative, 1.0);
          float diameter = mix(0.024, 0.096, variation.y * variation.y);
          gl_PointSize = clamp(diameter * viewportHeight * projectionMatrix[1][1]
            / (2.0 * max(0.18, -view.z)), 1.0, 16.0);
          gl_Position = variation.z < visibility ? projectionMatrix * view : vec4(2.0, 0.0, 0.0, 1.0);
        }
      `,
      fragmentShader: `

        void main() {
          vec2 point = gl_PointCoord - 0.5;
          if (dot(point, point) > 0.25) discard;
          gl_FragColor = vec4(0.93, 0.96, 1.0, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });

    const batch = new THREE.Points(geometry, material);
    batch.frustumCulled = false;
    const drawingBufferSize = new THREE.Vector2();
    batch.onBeforeRender = (renderer, scene, camera) => {
      material.uniforms.viewportHeight.value = camera.viewport?.w
        ?? renderer.getDrawingBufferSize(drawingBufferSize).y;
      material.uniformsNeedUpdate = true;
    };
    this.batch = batch;
    this.parent.add(batch);
  }

  update(dt, mode, viewerPosition, rig, heightOffset) {
    this.cycle.setMode(mode);
    if (mode !== 'Never') {
      this.cycle.update(dt);
      this.time += dt;
    }
    if (this.cycle.intensity <= 0) {
      if (this.batch) this.batch.visible = false;
      return;
    }

    if (!this.batch) this.createBatch();
    this.batch.visible = true;
    const {center, elapsed, intensity} = this.batch.material.uniforms;
    center.value.copy(viewerPosition);
    center.value.y += heightOffset;
    rig.localToWorld(center.value);
    elapsed.value = this.time;
    intensity.value = this.cycle.intensity;
  }

  dispose() {
    if (!this.batch) return;
    this.batch.removeFromParent();
    this.batch.geometry.dispose();
    this.batch.material.dispose();
    this.batch = null;
  }
}
