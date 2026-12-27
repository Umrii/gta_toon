# tools/blender

Headless Blender (`bpy`) asset pipeline for TYNE CITY. Full guide:
[docs/BLENDER_PIPELINE.md](../../docs/BLENDER_PIPELINE.md).

```bash
npm run assets:blender
```

This builds `assets/grainger_town_building.py`, which produces:
- `public/assets/blender/grainger_town_building.glb`;
- previews and `report.json` in `docs/assets/blender/grainger_town_building/`.

```bash
npm run assets:blender -- --no-render
```

Export only.

```bash
npm run assets:blender -- --viewport
```

Also capture a Blender viewport screenshot.

It requires Blender 4.5 LTS; the path is in `blender.config.json` and can be overridden with
`BLENDER_EXE`. `build/` holds regenerated intermediates (`.blend`, textures, logs) and is not committed.
