#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { validateScene, render, encodePNG, encodePPM, describeScene, DEMOS } = require('./core');

const HELP = `RT-7 — render 3D scenes described as JSON. Zero dependencies.

Usage:
  rt7 render <scene.json|demo:NAME> [-o out.png] [--width N] [--height N] [--depth N]
  rt7 validate <scene.json|demo:NAME>
  rt7 describe <scene.json|demo:NAME>
  rt7 demos
  rt7 init [scene.json]        write a starter scene you can edit
  rt7 serve [--port N]         local web studio (default http://127.0.0.1:4177)
  rt7 mcp                      MCP stdio server for AI agents

Demos: ${Object.keys(DEMOS).join(', ')}
Output format follows the -o extension: .png (default) or .ppm.
`;

function loadScene(arg) {
  if (!arg) throw new Error('missing scene argument (a .json file or demo:NAME)');
  if (arg.startsWith('demo:')) {
    const name = arg.slice(5);
    if (!DEMOS[name]) throw new Error(`unknown demo "${name}" — try: ${Object.keys(DEMOS).join(', ')}`);
    return { scene: DEMOS[name], label: `demo:${name}` };
  }
  const text = fs.readFileSync(arg, 'utf8');
  try {
    return { scene: JSON.parse(text), label: arg };
  } catch (err) {
    throw new Error(`${arg} is not valid JSON: ${err.message}`);
  }
}

function flag(args, name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    process.stdout.write(HELP);
    return 0;
  }
  if (cmd === 'demos') {
    for (const name of Object.keys(DEMOS)) {
      const d = describeScene(DEMOS[name]);
      console.log(`demo:${name}  ${d.objects} objects, ${d.lights} lights, ${d.reflective} reflective`);
    }
    return 0;
  }
  if (cmd === 'init') {
    const target = rest[0] || 'scene.json';
    if (fs.existsSync(target)) throw new Error(`${target} already exists — refusing to overwrite`);
    fs.writeFileSync(target, JSON.stringify(DEMOS.studio, null, 2) + '\n');
    console.log(`wrote ${target} — edit it, then: rt7 render ${target} -o render.png`);
    return 0;
  }
  if (cmd === 'validate' || cmd === 'describe') {
    const { scene, label } = loadScene(rest[0]);
    if (cmd === 'validate') {
      const check = validateScene(scene);
      if (!check.ok) {
        console.error(`${label} is invalid:`);
        for (const e of check.errors) console.error(`  - ${e}`);
        return 1;
      }
      console.log(`${label} is a valid RT-7 scene`);
      return 0;
    }
    console.log(JSON.stringify(describeScene(scene), null, 2));
    return 0;
  }
  if (cmd === 'render') {
    const { scene, label } = loadScene(rest[0]);
    const out = flag(rest, '-o', flag(rest, '--out', 'render.png'));
    const width = Number(flag(rest, '--width', 960));
    const height = Number(flag(rest, '--height', 600));
    const depth = Number(flag(rest, '--depth', 3));
    const started = Date.now();
    const image = render(scene, { width, height, depth });
    const bytes = path.extname(out).toLowerCase() === '.ppm' ? encodePPM(image) : encodePNG(image);
    fs.writeFileSync(out, bytes);
    console.log(
      `rendered ${label} -> ${out} (${image.width}x${image.height}, ` +
      `${image.stats.rays.toLocaleString('en-US')} rays, ${bytes.length.toLocaleString('en-US')} bytes, ` +
      `${Date.now() - started} ms)`,
    );
    return 0;
  }
  if (cmd === 'serve') {
    const port = Number(flag(rest, '--port', 4177));
    require('./server').start(port);
    return 0;
  }
  if (cmd === 'mcp') {
    require('./mcp').start();
    return 0;
  }
  console.error(`unknown command "${cmd}"\n\n${HELP}`);
  return 1;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(`error: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { main, loadScene };
