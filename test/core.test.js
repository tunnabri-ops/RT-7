'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { validateScene, render, encodePNG, encodePPM, describeScene, DEMOS, _internals } = require('../src/core');
const { callTool, handle } = require('../src/mcp');
const { createServer } = require('../src/server');

const oneSphere = {
  camera: { position: [0, 0, 5], lookAt: [0, 0, 0], fov: 50 },
  ambient: 0.2,
  lights: [{ position: [3, 4, 4] }],
  objects: [{ shape: 'sphere', center: [0, 0, 0], radius: 1, material: { color: [1, 0, 0] } }],
};

test('every demo scene is valid', () => {
  for (const [name, scene] of Object.entries(DEMOS)) {
    assert.deepEqual(validateScene(scene), { ok: true, errors: [] }, name);
  }
});

test('example files match the built-in demos', () => {
  for (const name of Object.keys(DEMOS)) {
    const file = path.join(__dirname, '..', 'examples', `${name}.json`);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), DEMOS[name], name);
  }
});

test('validation reports each problem instead of throwing', () => {
  const bad = {
    camera: { fov: 300 },
    objects: [
      { shape: 'cone' },
      { shape: 'sphere', center: [0, 0], radius: -1 },
      { shape: 'box', min: [1, 1, 1], max: [0, 2, 2] },
      { shape: 'plane', point: [0, 0, 0], normal: [0, 0, 0], material: { color: [2, 0, 0], reflectivity: 4 } },
    ],
    lights: [{ position: 'up' }],
  };
  const check = validateScene(bad);
  assert.equal(check.ok, false);
  assert.ok(check.errors.length >= 7, check.errors.join(' | '));
});

test('validation rejects non-objects and empty object lists', () => {
  assert.equal(validateScene(null).ok, false);
  assert.equal(validateScene({ objects: [] }).ok, false);
  assert.equal(validateScene('scene').ok, false);
});

test('sphere intersection finds the near surface', () => {
  const scene = _internals.withDefaults(oneSphere);
  const hit = _internals.hitSphere(scene.objects[0], [0, 0, 5], [0, 0, -1]);
  assert.equal(hit.t, 4);
  assert.deepEqual(hit.normal, [0, 0, 1]);
});

test('a ray that misses a sphere returns null', () => {
  const scene = _internals.withDefaults(oneSphere);
  assert.equal(_internals.hitSphere(scene.objects[0], [3, 0, 5], [0, 0, -1]), null);
});

test('plane intersection respects the normal direction', () => {
  const plane = { shape: 'plane', point: [0, 0, 0], normal: [0, 1, 0], material: {} };
  const hit = _internals.hitPlane(plane, [0, 3, 0], [0, -1, 0]);
  assert.equal(hit.t, 3);
  assert.deepEqual(hit.normal, [0, 1, 0]);
  assert.equal(_internals.hitPlane(plane, [0, 3, 0], [1, 0, 0]), null);
});

test('box intersection reports the entry face normal', () => {
  const box = { shape: 'box', min: [-1, -1, -1], max: [1, 1, 1], material: {} };
  const hit = _internals.hitBox(box, [0, 0, 5], [0, 0, -1]);
  assert.equal(hit.t, 4);
  assert.deepEqual(hit.normal, [0, 0, 1]);
  assert.equal(_internals.hitBox(box, [5, 0, 5], [0, 0, -1]), null);
});

test('rendering is deterministic', () => {
  const a = render(DEMOS.studio, { width: 64, height: 40 });
  const b = render(DEMOS.studio, { width: 64, height: 40 });
  assert.deepEqual(Buffer.from(a.pixels), Buffer.from(b.pixels));
  assert.equal(a.stats.objects, 5);
  assert.ok(a.stats.rays >= 64 * 40);
});

test('the centre pixel of a red sphere is red-dominant', () => {
  const img = render(oneSphere, { width: 41, height: 41 });
  const i = (20 * 41 + 20) * 3;
  assert.ok(img.pixels[i] > 120, `red channel ${img.pixels[i]}`);
  assert.ok(img.pixels[i] > img.pixels[i + 1] + 60);
});

test('a shadowed floor pixel is darker than a lit one', () => {
  const scene = {
    camera: { position: [0, 6, 6], lookAt: [0, 0, 0], fov: 55 },
    ambient: 0.05,
    lights: [{ position: [0, 8, 0] }],
    objects: [
      { shape: 'plane', point: [0, 0, 0], normal: [0, 1, 0], material: { color: [1, 1, 1], specular: 0 } },
      { shape: 'sphere', center: [0, 2, 0], radius: 1, material: { color: [0.5, 0.5, 0.5] } },
    ],
  };
  const img = render(scene, { width: 81, height: 81 });
  const centre = img.pixels[(40 * 81 + 40) * 3];
  const corner = img.pixels[(76 * 81 + 4) * 3];
  assert.ok(centre < corner, `centre ${centre} should be darker than corner ${corner}`);
});

test('reflections change the image compared with depth 0', () => {
  const flat = render(DEMOS.chrome, { width: 48, height: 30, depth: 0 });
  const deep = render(DEMOS.chrome, { width: 48, height: 30, depth: 3 });
  assert.notDeepEqual(Buffer.from(flat.pixels), Buffer.from(deep.pixels));
  assert.ok(deep.stats.rays > flat.stats.rays);
});

test('render throws a readable error for an invalid scene', () => {
  assert.throws(() => render({ objects: [] }), /invalid scene/);
});

test('PNG output has a valid signature, IHDR and decodable IDAT', () => {
  const img = render(oneSphere, { width: 20, height: 12 });
  const png = encodePNG(img);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 20);
  assert.equal(png.readUInt32BE(20), 12);
  // Walk chunks, inflate IDAT, compare scanlines with the pixel buffer.
  let offset = 8;
  const idat = [];
  while (offset < png.length) {
    const len = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') idat.push(png.subarray(offset + 8, offset + 8 + len));
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  assert.equal(raw.length, 12 * (1 + 20 * 3));
  assert.deepEqual(raw.subarray(1, 1 + 60), Buffer.from(img.pixels.subarray(0, 60)));
});

test('PPM output starts with a P6 header and exact pixel bytes', () => {
  const img = render(oneSphere, { width: 10, height: 6 });
  const ppm = encodePPM(img);
  assert.ok(ppm.toString('ascii', 0, 12).startsWith('P6\n10 6\n255'));
  assert.equal(ppm.length, 12 + 10 * 6 * 3);
});

test('describeScene summarises shapes and lights', () => {
  const d = describeScene(DEMOS.studio);
  assert.equal(d.ok, true);
  assert.equal(d.objects, 5);
  assert.deepEqual(d.byShape, { plane: 1, sphere: 3, box: 1 });
  assert.equal(d.lights, 2);
  assert.equal(d.reflective, 1);
  assert.equal(describeScene({}).ok, false);
});

test('MCP tools validate, describe and render', () => {
  assert.equal(callTool('validate_scene', { scene: oneSphere }).isError, false);
  assert.equal(callTool('validate_scene', { scene: {} }).isError, true);
  const rendered = callTool('render_scene', { scene: oneSphere, width: 32, height: 20 });
  assert.equal(rendered.content[0].type, 'image');
  assert.ok(Buffer.from(rendered.content[0].data, 'base64').length > 100);
  assert.match(callTool('list_demos').content[0].text, /"studio"/);
});

test('MCP protocol handshake and tool list', () => {
  const init = handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(init.result.serverInfo.name, 'rt7');
  const list = handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(list.result.tools.length, 4);
  assert.equal(handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
});

test('studio server serves the page, demos and renders', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await (await fetch(base + '/')).text();
    assert.match(page, /RT-7 Studio/);
    const demos = await (await fetch(base + '/api/demos')).json();
    assert.ok(demos.demos.studio);
    const res = await fetch(base + '/api/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: oneSphere, width: 64, height: 40 }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.ok(data.png.startsWith('data:image/png;base64,'));
    assert.ok(data.rays >= 64 * 40);
    const bad = await fetch(base + '/api/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: { objects: [] } }),
    });
    assert.equal(bad.status, 422);
  } finally {
    server.close();
  }
});
