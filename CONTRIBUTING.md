# Contributing

Thanks for looking at RT-7.

- Zero dependencies is a feature: please do not add npm packages. Node >= 18
  built-ins only.
- Core logic lives in `src/core.js`; the CLI, studio server and MCP server
  are thin wrappers. Keep it that way.
- Run `node --test` before opening a pull request. New behaviour needs a
  test; rendering must stay deterministic (same scene, same pixels).
- If you change a demo scene, update the matching file in `examples/` —
  a test enforces that they stay identical.
- Describe limits honestly in the README. RT-7 is a small CPU ray tracer,
  not a Blender replacement, and the docs should never claim otherwise.
