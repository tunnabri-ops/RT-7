'use strict';
/** Minimal MCP stdio server (JSON-RPC 2.0, newline-delimited). */
const readline = require('node:readline');
const { validateScene, render, encodePNG, describeScene, DEMOS } = require('./core');

const TOOLS = [
  {
    name: 'render_scene',
    description: 'Render an RT-7 JSON scene to a PNG image. Returns the image plus ray count and size.',
    inputSchema: {
      type: 'object',
      properties: {
        scene: { type: 'object', description: 'Scene object: camera, background, ambient, lights, objects (sphere/plane/box).' },
        width: { type: 'number', description: 'Image width in pixels (default 640, max 1280).' },
        height: { type: 'number', description: 'Image height in pixels (default 400, max 900).' },
      },
      required: ['scene'],
    },
  },
  {
    name: 'validate_scene',
    description: 'Check an RT-7 scene and list every problem found, without rendering.',
    inputSchema: { type: 'object', properties: { scene: { type: 'object' } }, required: ['scene'] },
  },
  {
    name: 'describe_scene',
    description: 'Summarise an RT-7 scene: object counts by shape, lights, reflective surfaces, camera.',
    inputSchema: { type: 'object', properties: { scene: { type: 'object' } }, required: ['scene'] },
  },
  {
    name: 'list_demos',
    description: 'List the built-in demo scenes (studio, sunset, chrome) with their full JSON.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function callTool(name, args = {}) {
  if (name === 'list_demos') {
    return { content: [{ type: 'text', text: JSON.stringify(DEMOS, null, 2) }] };
  }
  if (name === 'validate_scene') {
    const check = validateScene(args.scene);
    return { content: [{ type: 'text', text: JSON.stringify(check, null, 2) }], isError: !check.ok };
  }
  if (name === 'describe_scene') {
    const summary = describeScene(args.scene);
    return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }], isError: !summary.ok };
  }
  if (name === 'render_scene') {
    const check = validateScene(args.scene);
    if (!check.ok) {
      return { content: [{ type: 'text', text: `invalid scene: ${check.errors.join('; ')}` }], isError: true };
    }
    const width = Math.min(1280, Math.max(16, Math.floor(args.width || 640)));
    const height = Math.min(900, Math.max(16, Math.floor(args.height || 400)));
    const image = render(args.scene, { width, height });
    return {
      content: [
        { type: 'image', data: encodePNG(image).toString('base64'), mimeType: 'image/png' },
        { type: 'text', text: `${image.width}x${image.height}, ${image.stats.rays} rays, ${image.stats.objects} objects` },
      ],
    };
  }
  return { content: [{ type: 'text', text: `unknown tool: ${name}` }], isError: true };
}

function handle(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'rt7', version: '1.0.0' },
      },
    };
  }
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    try {
      return { jsonrpc: '2.0', id, result: callTool(params.name, params.arguments) };
    } catch (err) {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(err.message) }], isError: true } };
    }
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (id === undefined) return null; // notification
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
}

function start() {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const reply = handle(message);
    if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
  });
}

module.exports = { start, handle, callTool, TOOLS };
