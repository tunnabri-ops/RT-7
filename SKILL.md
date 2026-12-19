---
name: rt7
description: Render 3D scenes described as JSON to PNG with a zero-dependency ray tracer. Use when an agent needs a quick product-style render, a lighting/shadow check, or a scene preview image without Blender or a GPU.
---

# RT-7

Describe a scene as JSON, get a real ray-traced PNG back. Spheres, planes
and axis-aligned boxes; diffuse/specular shading, hard shadows, mirror
reflections, checker floors, gradient sky.

## Fastest path

```bash
node src/cli.js demos                          # studio, sunset, chrome
node src/cli.js render demo:studio -o out.png  # 960x600 by default
node src/cli.js init scene.json                # starter scene to edit
node src/cli.js validate scene.json            # list every problem at once
node src/cli.js render scene.json -o out.png --width 1280 --height 800
```

## Scene shape

```json
{
  "camera": { "position": [0, 1.7, 6.2], "lookAt": [0, 0.8, 0], "fov": 52 },
  "background": { "top": [0.3, 0.5, 0.82], "bottom": [0.93, 0.94, 0.96] },
  "ambient": 0.16,
  "lights": [{ "position": [4, 6, 4], "intensity": 1 }],
  "objects": [
    { "shape": "plane", "point": [0,0,0], "normal": [0,1,0],
      "material": { "color": [0.92,0.92,0.92], "checker": [0.25,0.27,0.32] } },
    { "shape": "sphere", "center": [0,0.85,0], "radius": 0.85,
      "material": { "color": [0.85,0.25,0.22], "specular": 0.5, "shininess": 48 } },
    { "shape": "box", "min": [1.35,0,-0.9], "max": [2.25,1.5,0],
      "material": { "color": [0.95,0.72,0.2] } }
  ]
}
```

Colours are `[r,g,b]` in 0..1. Materials also accept `reflectivity` (0..1)
for mirror surfaces. Always run `validate` before `render` when the scene
came from a model — it reports every problem in one pass.

## MCP

`node src/cli.js mcp` starts a stdio MCP server with `render_scene`
(returns a PNG image), `validate_scene`, `describe_scene` and `list_demos`.

## Limits

CPU rendering, three primitive shapes, hard shadows, no textures,
refraction or anti-aliasing. It is for fast previews and agent workflows,
not final production renders.
