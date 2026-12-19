# AGENTS.md

RT-7 renders 3D scenes described as plain JSON with a deterministic,
zero-dependency CPU ray tracer (Node >= 18).

- Run tests with `node --test`.
- Core logic lives in `src/core.js`; CLI, studio server and MCP server are
  thin wrappers. Keep it that way, and keep zero dependencies.
- Rendering is deterministic: same scene and size, same pixels. Do not add
  randomness, time, or network access to the render path.
- Examples in `examples/` must match `DEMOS` in `src/core.js` (a test
  enforces this).
- State limits plainly: spheres, planes and axis-aligned boxes only; hard
  shadows; no textures, refraction, or anti-aliasing.
