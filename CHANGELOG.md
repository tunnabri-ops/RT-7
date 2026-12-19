# Changelog

## 1.0.0 — 2026-12-20

- First release: JSON scene format (camera, gradient background, ambient,
  point lights; sphere, plane and axis-aligned box objects), deterministic
  CPU ray tracer with diffuse/specular shading, hard shadows and mirror
  reflections.
- PNG and PPM encoders written from scratch on Node's built-in zlib.
- CLI (`render`, `validate`, `describe`, `demos`, `init`, `serve`, `mcp`),
  local web studio with live scene editing, and an MCP stdio server with
  four tools for AI agents.
- Three built-in demo scenes: studio, sunset, chrome.
