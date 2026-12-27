"""Build one TYNE CITY asset inside Blender (run headless via tools/blender/build.mjs).

    blender --background --factory-startup --python tools/blender/build_asset.py -- --asset grainger_town_building

Steps: reset scene -> generate textures -> build geometry per material -> validate -> export GLB ->
re-import check -> save .blend -> preview renders (Eevee + Workbench) -> JSON/Markdown report.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

import bpy  # noqa: E402

from tyne_bpy import export, materials, scene, textures  # noqa: E402
from tyne_bpy.mesh import MeshBuilder  # noqa: E402


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument('--asset', default='grainger_town_building')
    p.add_argument('--no-render', action='store_true')
    p.add_argument('--samples', type=int, default=64)
    p.add_argument('--width', type=int, default=1600)
    p.add_argument('--height', type=int, default=1000)
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    t0 = time.perf_counter()
    asset = importlib.import_module(f'assets.{args.asset}')
    name = asset.NAME
    build_dir = HERE / 'build'
    glb_path = ROOT / 'public' / 'assets' / 'blender' / f'{name}.glb'
    docs_dir = ROOT / 'docs' / 'assets' / 'blender' / name

    scene.reset_scene()

    # Textures and materials (deterministic).
    tex_sets: dict[str, textures.TextureSet] = {}
    for _, (tex_name, _) in asset.TEXTURED.items():
        if tex_name not in tex_sets:
            tex_sets[tex_name] = textures.ALL[tex_name]()
    mats: dict[str, bpy.types.Material] = {}
    for key, (tex_name, strength) in asset.TEXTURED.items():
        mats[key] = materials.textured_material(f'{name}_{key}', tex_sets[tex_name], build_dir / 'textures' / name, strength)
    for key, spec in asset.PLAIN.items():
        mats[key] = materials.plain_material(f'{name}_{key}', spec)

    # Geometry.
    mb = MeshBuilder(asset.material_tiles({k: v.tile_m for k, v in tex_sets.items()}))
    counts = asset.build(mb)
    objs = mb.to_objects(mats, scene.collection(scene.ASSET_COLLECTION), name)
    root = bpy.data.objects.new(name, None)
    scene.collection(scene.ASSET_COLLECTION).objects.link(root)
    for o in objs:
        o.parent = root
    root['tyne_asset'] = name
    root['units'] = 'metres'
    root['origin'] = 'pavement level, centre of front facade'
    root['front_axis_gltf'] = '+Z'
    root['generator'] = f'tools/blender/assets/{name}.py'

    stats = export.mesh_stats(objs)
    bad_transforms = export.check_transforms(objs + [root])
    size = export.export_glb(objs + [root], glb_path)
    digest = hashlib.sha256(glb_path.read_bytes()).hexdigest()
    roundtrip = export.reimport_check(glb_path)

    build_dir.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(build_dir / f'{name}.blend'))

    renders = {}
    if not args.no_render:
        scene.setup_world_and_sun()
        scene.add_ground()
        cams = {k: scene.camera(f'CAM_{k}', loc, tgt, lens) for k, (loc, tgt, lens) in asset.CAMERAS.items()}
        scene.configure_eevee(args.width, args.height, args.samples)
        for key in ('full', 'closeup_pavilion', 'closeup_shopfront'):
            t = time.perf_counter()
            renders[key] = {'path': scene.render_still(cams[key], docs_dir / f'render-{key}.jpg').relative_to(ROOT).as_posix(),
                            'seconds': round(time.perf_counter() - t, 1)}
        scene.configure_workbench(args.width, args.height)
        renders['workbench'] = {'path': scene.render_still(cams['viewport'], docs_dir / 'render-workbench-backface-culling.jpg').relative_to(ROOT).as_posix()}
        bpy.ops.wm.save_as_mainfile(filepath=str(build_dir / f'{name}.blend'))

    report = {
        'asset': name,
        'blender_version': bpy.app.version_string,
        'generated_by': f'tools/blender/assets/{name}.py',
        'glb': {'path': glb_path.relative_to(ROOT).as_posix(), 'bytes': size, 'sha256': digest},
        'geometry': {k: v for k, v in stats.items() if k != 'per_object'},
        'draw_calls_expected': len(objs),
        'per_material': stats['per_object'],
        'materials': export.material_report(objs),
        'components': counts,
        'transform_problems': bad_transforms,
        'roundtrip': roundtrip,
        'renders': renders,
        'seconds': round(time.perf_counter() - t0, 1),
    }
    export.write_report(report, docs_dir / 'report.json')
    print('TYNE_REPORT ' + json.dumps({'glb_bytes': size, 'triangles': stats['triangles'], 'materials': len(objs),
                                       'size_m': stats['size_m'], 'sha256': digest[:12], 'seconds': report['seconds']}))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        import traceback
        traceback.print_exc()
        sys.exit(1)
