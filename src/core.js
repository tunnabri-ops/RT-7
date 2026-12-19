'use strict';
/**
 * RT-7 core: a small, deterministic CPU ray tracer for scenes described
 * as plain JSON. Spheres, planes and axis-aligned boxes; diffuse and
 * specular shading, hard shadows, mirror reflections and a gradient sky.
 * Zero dependencies. The CLI, studio server and MCP server wrap this file.
 */
const zlib = require('node:zlib');

// ---------- vector helpers ----------
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const length = (a) => Math.hypot(a[0], a[1], a[2]);
function normalize(a) {
  const l = length(a);
  return l === 0 ? [0, 0, 0] : scale(a, 1 / l);
}
const reflect = (d, n) => sub(d, scale(n, 2 * dot(d, n)));
const clamp01 = (x) => Math.min(1, Math.max(0, x));

// ---------- scene validation ----------
const SHAPES = ['sphere', 'plane', 'box'];
function isVec(v) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n));
}
function isColor(v) {
  return isVec(v) && v.every((n) => n >= 0 && n <= 1);
}

/** Returns { ok, errors: string[] } — never throws on bad input. */
function validateScene(scene) {
  const errors = [];
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) {
    return { ok: false, errors: ['scene must be a JSON object'] };
  }
  const cam = scene.camera || {};
  if (cam.position !== undefined && !isVec(cam.position)) errors.push('camera.position must be [x,y,z]');
  if (cam.lookAt !== undefined && !isVec(cam.lookAt)) errors.push('camera.lookAt must be [x,y,z]');
  if (cam.fov !== undefined && !(cam.fov > 5 && cam.fov < 170)) errors.push('camera.fov must be between 5 and 170 degrees');
  if (scene.background !== undefined) {
    const bg = scene.background;
    if (!bg || !isColor(bg.top) || !isColor(bg.bottom)) {
      errors.push('background needs top and bottom colours, each [r,g,b] in 0..1');
    }
  }
  if (scene.ambient !== undefined && !(scene.ambient >= 0 && scene.ambient <= 1)) {
    errors.push('ambient must be between 0 and 1');
  }
  if (!Array.isArray(scene.objects) || scene.objects.length === 0) {
    errors.push('objects must be a non-empty array');
  } else {
    scene.objects.forEach((o, i) => {
      const at = `objects[${i}]`;
      if (!o || typeof o !== 'object') { errors.push(`${at} must be an object`); return; }
      if (!SHAPES.includes(o.shape)) errors.push(`${at}.shape must be one of ${SHAPES.join(', ')}`);
      if (o.shape === 'sphere') {
        if (!isVec(o.center)) errors.push(`${at}.center must be [x,y,z]`);
        if (!(o.radius > 0)) errors.push(`${at}.radius must be > 0`);
      }
      if (o.shape === 'plane') {
        if (!isVec(o.point)) errors.push(`${at}.point must be [x,y,z]`);
        if (!isVec(o.normal) || length(o.normal) === 0) errors.push(`${at}.normal must be a non-zero [x,y,z]`);
      }
      if (o.shape === 'box') {
        if (!isVec(o.min) || !isVec(o.max)) errors.push(`${at} needs min and max [x,y,z] corners`);
        else if (o.min.some((v, k) => v >= o.max[k])) errors.push(`${at}.min must be below max on every axis`);
      }
      const m = o.material || {};
      if (m.color !== undefined && !isColor(m.color)) errors.push(`${at}.material.color must be [r,g,b] in 0..1`);
      if (m.checker !== undefined && !isColor(m.checker)) errors.push(`${at}.material.checker must be [r,g,b] in 0..1`);
      for (const key of ['reflectivity', 'specular']) {
        if (m[key] !== undefined && !(m[key] >= 0 && m[key] <= 1)) errors.push(`${at}.material.${key} must be between 0 and 1`);
      }
      if (m.shininess !== undefined && !(m.shininess > 0)) errors.push(`${at}.material.shininess must be > 0`);
    });
  }
  if (scene.lights !== undefined && !Array.isArray(scene.lights)) {
    errors.push('lights must be an array');
  } else {
    (scene.lights || []).forEach((l, i) => {
      if (!l || !isVec(l.position)) errors.push(`lights[${i}].position must be [x,y,z]`);
      if (l && l.color !== undefined && !isColor(l.color)) errors.push(`lights[${i}].color must be [r,g,b] in 0..1`);
      if (l && l.intensity !== undefined && !(l.intensity >= 0)) errors.push(`lights[${i}].intensity must be >= 0`);
    });
  }
  return { ok: errors.length === 0, errors };
}

function withDefaults(scene) {
  return {
    camera: { position: [0, 1.6, 6], lookAt: [0, 0.8, 0], fov: 55, ...(scene.camera || {}) },
    background: scene.background || { top: [0.35, 0.55, 0.85], bottom: [0.92, 0.94, 0.97] },
    ambient: scene.ambient === undefined ? 0.18 : scene.ambient,
    objects: scene.objects.map((o) => ({
      ...o,
      material: { color: [0.8, 0.8, 0.8], reflectivity: 0, specular: 0.25, shininess: 32, ...(o.material || {}) },
    })),
    lights: (scene.lights && scene.lights.length ? scene.lights : [{ position: [4, 6, 4] }])
      .map((l) => ({ color: [1, 1, 1], intensity: 1, ...l })),
  };
}

// ---------- intersection ----------
function hitSphere(o, origin, dir) {
  const oc = sub(origin, o.center);
  const b = dot(oc, dir);
  const c = dot(oc, oc) - o.radius * o.radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  let t = -b - root;
  if (t < 1e-4) t = -b + root;
  if (t < 1e-4) return null;
  const point = add(origin, scale(dir, t));
  return { t, point, normal: scale(sub(point, o.center), 1 / o.radius), object: o };
}

function hitPlane(o, origin, dir) {
  const n = normalize(o.normal);
  const denom = dot(n, dir);
  if (Math.abs(denom) < 1e-8) return null;
  const t = dot(sub(o.point, origin), n) / denom;
  if (t < 1e-4) return null;
  return { t, point: add(origin, scale(dir, t)), normal: denom < 0 ? n : scale(n, -1), object: o };
}

function hitBox(o, origin, dir) {
  let tMin = -Infinity;
  let tMax = Infinity;
  let axis = -1;
  let sign = 1;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(dir[k]) < 1e-12) {
      if (origin[k] < o.min[k] || origin[k] > o.max[k]) return null;
      continue;
    }
    const inv = 1 / dir[k];
    let t0 = (o.min[k] - origin[k]) * inv;
    let t1 = (o.max[k] - origin[k]) * inv;
    let s = -1;
    if (t0 > t1) { [t0, t1] = [t1, t0]; s = 1; }
    if (t0 > tMin) { tMin = t0; axis = k; sign = s; }
    tMax = Math.min(tMax, t1);
    if (tMin > tMax) return null;
  }
  if (tMin < 1e-4 || axis < 0) return null;
  const normal = [0, 0, 0];
  normal[axis] = sign;
  return { t: tMin, point: add(origin, scale(dir, tMin)), normal, object: o };
}

const HITTERS = { sphere: hitSphere, plane: hitPlane, box: hitBox };

function nearestHit(scene, origin, dir) {
  let best = null;
  for (const o of scene.objects) {
    const hit = HITTERS[o.shape](o, origin, dir);
    if (hit && (!best || hit.t < best.t)) best = hit;
  }
  return best;
}

function inShadow(scene, point, normal, lightPos) {
  const toLight = sub(lightPos, point);
  const dist = length(toLight);
  const dir = scale(toLight, 1 / dist);
  const origin = add(point, scale(normal, 1e-4));
  const hit = nearestHit(scene, origin, dir);
  return Boolean(hit && hit.t < dist);
}

function surfaceColor(hit) {
  const m = hit.object.material;
  if (m.checker) {
    const s = m.checkerScale || 1;
    const cell = Math.floor(hit.point[0] / s) + Math.floor(hit.point[2] / s);
    return ((cell % 2) + 2) % 2 === 0 ? m.color : m.checker;
  }
  return m.color;
}

function trace(scene, origin, dir, depth, stats) {
  stats.rays += 1;
  const hit = nearestHit(scene, origin, dir);
  if (!hit) {
    const t = clamp01(0.5 * (dir[1] + 1));
    const { top, bottom } = scene.background;
    return [
      bottom[0] + (top[0] - bottom[0]) * t,
      bottom[1] + (top[1] - bottom[1]) * t,
      bottom[2] + (top[2] - bottom[2]) * t,
    ];
  }
  const m = hit.object.material;
  const base = surfaceColor(hit);
  const view = scale(dir, -1);
  const colour = scale(base, scene.ambient);
  for (const light of scene.lights) {
    if (inShadow(scene, hit.point, hit.normal, light.position)) continue;
    const toLight = normalize(sub(light.position, hit.point));
    const diffuse = Math.max(0, dot(hit.normal, toLight));
    const half = normalize(add(toLight, view));
    const spec = m.specular * Math.pow(Math.max(0, dot(hit.normal, half)), m.shininess);
    for (let k = 0; k < 3; k++) {
      colour[k] += light.intensity * light.color[k] * (base[k] * diffuse + spec);
    }
  }
  if (m.reflectivity > 0 && depth > 0) {
    const reflected = trace(
      scene,
      add(hit.point, scale(hit.normal, 1e-4)),
      normalize(reflect(dir, hit.normal)),
      depth - 1,
      stats,
    );
    for (let k = 0; k < 3; k++) {
      colour[k] = colour[k] * (1 - m.reflectivity) + reflected[k] * m.reflectivity;
    }
  }
  return colour;
}

/**
 * Render a scene. Returns { width, height, pixels, stats } where pixels is
 * a Uint8ClampedArray of RGB bytes, row-major from the top-left.
 */
function render(scene, options = {}) {
  const check = validateScene(scene);
  if (!check.ok) throw new Error(`invalid scene: ${check.errors.join('; ')}`);
  const width = Math.max(1, Math.min(4096, Math.floor(options.width || 640)));
  const height = Math.max(1, Math.min(4096, Math.floor(options.height || 400)));
  const depth = options.depth === undefined ? 3 : Math.max(0, Math.min(8, Math.floor(options.depth)));
  const s = withDefaults(scene);
  const cam = s.camera;
  const forward = normalize(sub(cam.lookAt, cam.position));
  const right = normalize(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const tanHalf = Math.tan(((cam.fov * Math.PI) / 180) / 2);
  const aspect = width / height;
  const pixels = new Uint8ClampedArray(width * height * 3);
  const stats = { rays: 0, objects: s.objects.length, lights: s.lights.length };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = ((x + 0.5) / width) * 2 - 1;
      const ny = 1 - ((y + 0.5) / height) * 2;
      const dir = normalize(add(
        add(forward, scale(right, nx * aspect * tanHalf)),
        scale(up, ny * tanHalf),
      ));
      const c = trace(s, cam.position, dir, depth, stats);
      const i = (y * width + x) * 3;
      // Mild gamma so mid-tones do not look muddy.
      pixels[i] = Math.round(255 * Math.pow(clamp01(c[0]), 1 / 1.6));
      pixels[i + 1] = Math.round(255 * Math.pow(clamp01(c[1]), 1 / 1.6));
      pixels[i + 2] = Math.round(255 * Math.pow(clamp01(c[2]), 1 / 1.6));
    }
  }
  return { width, height, pixels, stats };
}

// ---------- image encoders ----------
function encodePPM(image) {
  const header = Buffer.from(`P6\n${image.width} ${image.height}\n255\n`, 'ascii');
  return Buffer.concat([header, Buffer.from(image.pixels)]);
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Encode RGB pixels as a real PNG (8-bit truecolour, zlib-compressed). */
function encodePNG(image) {
  const { width, height, pixels } = image;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    Buffer.from(pixels.buffer, pixels.byteOffset + y * width * 3, width * 3)
      .copy(raw, y * (1 + width * 3) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- built-in demo scenes ----------
const DEMOS = {
  studio: {
    camera: { position: [0, 1.7, 6.2], lookAt: [0, 0.8, 0], fov: 52 },
    background: { top: [0.30, 0.50, 0.82], bottom: [0.93, 0.94, 0.96] },
    ambient: 0.16,
    lights: [{ position: [4, 6, 4], intensity: 1 }, { position: [-5, 3, 2], color: [0.7, 0.8, 1], intensity: 0.35 }],
    objects: [
      { shape: 'plane', point: [0, 0, 0], normal: [0, 1, 0], material: { color: [0.92, 0.92, 0.92], checker: [0.25, 0.27, 0.32], checkerScale: 1, specular: 0.08 } },
      { shape: 'sphere', center: [-1.15, 0.85, 0], radius: 0.85, material: { color: [0.85, 0.25, 0.22], specular: 0.5, shininess: 48 } },
      { shape: 'sphere', center: [0.75, 0.6, 0.55], radius: 0.6, material: { color: [0.15, 0.45, 0.9], specular: 0.5, shininess: 48 } },
      { shape: 'box', min: [1.35, 0, -0.9], max: [2.25, 1.5, 0], material: { color: [0.95, 0.72, 0.2], specular: 0.3 } },
      { shape: 'sphere', center: [0.1, 1.55, -1.1], radius: 0.55, material: { color: [0.9, 0.9, 0.92], reflectivity: 0.85, specular: 0.8, shininess: 90 } },
    ],
  },
  sunset: {
    camera: { position: [0, 1.4, 7], lookAt: [0, 1, 0], fov: 50 },
    background: { top: [0.22, 0.18, 0.45], bottom: [0.98, 0.55, 0.28] },
    ambient: 0.22,
    lights: [{ position: [-6, 2.2, 3], color: [1, 0.62, 0.35], intensity: 1.15 }],
    objects: [
      { shape: 'plane', point: [0, 0, 0], normal: [0, 1, 0], material: { color: [0.32, 0.24, 0.30], reflectivity: 0.25, specular: 0.2 } },
      { shape: 'sphere', center: [-1.4, 1, -0.5], radius: 1, material: { color: [0.9, 0.45, 0.2], specular: 0.6, shininess: 60 } },
      { shape: 'box', min: [0.6, 0, -1.2], max: [1.8, 2.1, 0], material: { color: [0.25, 0.3, 0.55], specular: 0.35 } },
      { shape: 'sphere', center: [1.9, 0.45, 0.9], radius: 0.45, material: { color: [0.95, 0.85, 0.6], reflectivity: 0.7, specular: 0.8, shininess: 90 } },
    ],
  },
  chrome: {
    camera: { position: [0, 2, 6.5], lookAt: [0, 0.9, 0], fov: 50 },
    background: { top: [0.12, 0.14, 0.2], bottom: [0.55, 0.6, 0.68] },
    ambient: 0.2,
    lights: [{ position: [5, 7, 5], intensity: 1 }, { position: [-6, 4, -2], color: [0.6, 0.75, 1], intensity: 0.5 }],
    objects: [
      { shape: 'plane', point: [0, 0, 0], normal: [0, 1, 0], material: { color: [0.16, 0.17, 0.2], checker: [0.75, 0.77, 0.8], checkerScale: 0.8, reflectivity: 0.35, specular: 0.4 } },
      { shape: 'sphere', center: [0, 1.1, 0], radius: 1.1, material: { color: [0.92, 0.93, 0.95], reflectivity: 0.92, specular: 0.9, shininess: 120 } },
      { shape: 'sphere', center: [-1.9, 0.55, 0.8], radius: 0.55, material: { color: [0.9, 0.2, 0.25], reflectivity: 0.4, specular: 0.7, shininess: 80 } },
      { shape: 'sphere', center: [1.9, 0.55, 0.8], radius: 0.55, material: { color: [0.15, 0.7, 0.45], reflectivity: 0.4, specular: 0.7, shininess: 80 } },
    ],
  },
};

function describeScene(scene) {
  const check = validateScene(scene);
  if (!check.ok) return { ok: false, errors: check.errors };
  const s = withDefaults(scene);
  const byShape = {};
  for (const o of s.objects) byShape[o.shape] = (byShape[o.shape] || 0) + 1;
  return {
    ok: true,
    objects: s.objects.length,
    byShape,
    lights: s.lights.length,
    reflective: s.objects.filter((o) => o.material.reflectivity > 0).length,
    camera: s.camera,
    ambient: s.ambient,
  };
}

module.exports = {
  validateScene,
  render,
  encodePNG,
  encodePPM,
  describeScene,
  DEMOS,
  // exported for tests
  _internals: { hitSphere, hitPlane, hitBox, nearestHit, withDefaults, crc32, normalize, reflect },
};
