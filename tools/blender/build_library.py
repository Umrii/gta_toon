"""Build the game library: street furniture, character and landmarks (run through build.mjs).

    npm run assets:blender -- --library [props|character|people|dogs|birds|<landmark> ...]

Landmarks need data/processed/landmark_refs.json from scripts/map-pipeline/landmark_refs.py.
"""
from __future__ import annotations

import hashlib
import json
import math
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

import bpy  # noqa: E402

from assets import animals, character, landmarks, people, props  # noqa: E402
from tyne_bpy import export, scene  # noqa: E402
from tyne_bpy.kit import VertexKit, vertex_material  # noqa: E402
from tyne_bpy.steel import SteelKit  # noqa: E402

LIFE = {'people': (people.build, people.animate), 'dogs': (animals.build_dogs, animals.animate_dogs), 'birds': (animals.build_birds, animals.animate_birds)}
OUT = ROOT / 'public' / 'assets' / 'blender'
BUILD = HERE / 'build'


def write_glb(path: Path, objs, animations: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', use_selection=True, export_yup=True, export_apply=not animations, export_extras=True,
                              export_vertex_color='ACTIVE', export_tangents=False, export_animations=animations, export_animation_mode='NLA_TRACKS', export_skins=animations,
                              export_optimize_animation_size=False)


def record(name: str, path: Path, meshes, version: str, t0: float) -> dict:
    s = export.mesh_stats(meshes)
    r = {'asset': name, 'version': version, 'blender': bpy.app.version_string, 'file': path.name, 'bytes': path.stat().st_size, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
         'triangles': s['triangles'], 'vertices': s['vertices'], 'materials': len({m.material.name for o in meshes for m in o.material_slots}), 'degenerate_faces': s['degenerate_faces'],
         'bbox_min_m': s['bbox_min_m'], 'bbox_max_m': s['bbox_max_m'], 'transform_problems': export.check_transforms(meshes), 'seconds': round(time.perf_counter() - t0, 1)}
    bpy.ops.wm.save_as_mainfile(filepath=str(BUILD / f'{name}.blend'))
    print('TYNE_REPORT ' + json.dumps({k: r[k] for k in ('asset', 'bytes', 'triangles', 'materials', 'degenerate_faces', 'bbox_min_m', 'bbox_max_m', 'seconds')}))
    return r


def main() -> None:
    want = [a for a in (sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []) if not a.startswith('-')]
    want = want or ['props', 'character', *LIFE, *landmarks.LANDMARKS]
    BUILD.mkdir(parents=True, exist_ok=True)
    index_path = OUT / 'landmarks.json'
    index = json.loads(index_path.read_text(encoding='utf-8')) if index_path.exists() else {'models': [], 'library': []}
    models, library = {m['name']: m for m in index['models']}, {a['asset']: a for a in index['library']}
    refs_path = ROOT / 'data' / 'processed' / 'landmark_refs.json'
    refs = json.loads(refs_path.read_text(encoding='utf-8')) if refs_path.exists() else {}
    for name in want:
        t0 = time.perf_counter()
        scene.reset_scene()
        coll = scene.collection(scene.ASSET_COLLECTION)
        path = OUT / f'{name}.glb'
        if name == 'props':
            m, objs = vertex_material('street_furniture'), []
            for kind, fn in props.KINDS.items():
                k = VertexKit()
                fn(k)
                objs.append(k.object(kind, coll, m))
            write_glb(path, objs)
            library[name] = record(name, path, objs, '2.0.0', t0)
        elif name == 'character':
            rig, mesh = character.build()
            character.animate(rig)
            write_glb(path, [rig, mesh], animations=True)
            library[name] = record(name, path, [mesh], '2.0.0', t0)
        elif name in LIFE:  # one rig shared by many models
            build, animate = LIFE[name]
            rig, objs = build(coll)
            animate(rig)
            write_glb(path, [rig, *objs], animations=True)
            library[name] = record(name, path, objs, '1.0.0', t0) | {
                'models': {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs}, 'bones': len(rig.data.bones),
                'clips': {t.name: round((t.strips[0].frame_end - t.strips[0].frame_start) / 30, 3) for t in rig.animation_data.nla_tracks}}
        else:
            ref = refs[name]
            k = SteelKit()
            landmarks.LANDMARKS[name](k, ref)
            objs = k.to_objects(k.materials(), coll, name)
            root = bpy.data.objects.new(name, None)
            coll.objects.link(root)
            for o in objs:
                o.parent = root
            root['tyne_asset'], root['version'], root['units'] = name, landmarks.VERSION, 'metres'
            root['generator'] = f'{landmarks.LANDMARKS[name].__module__.replace(".", "/")}.py'
            write_glb(path, [root, *objs])
            library[name] = record(name, path, objs, landmarks.VERSION, t0)
            models[name] = {'name': name, 'file': path.name, 'version': landmarks.VERSION, 'x': ref['x'], 'y': ref['y'], 'z': ref['z'], 'heading': ref['heading'], 'replaces': ref['replaces']}
            if getattr(k, 'gates', None):  # openings in the quay railings, in map coordinates
                ca, sa = math.cos(ref['heading']), math.sin(ref['heading'])
                models[name]['gates'] = [[round(v, 2) for x, y in g for v in (ref['x'] + x * ca + y * sa, ref['z'] + x * sa - y * ca)] for g in k.gates]
    index = {'description': 'Generated by tools/blender/build_library.py. Placement from OSM and LiDAR (scripts/map-pipeline/landmark_refs.py).',
             'models': [models[n] for n in landmarks.LANDMARKS if n in models], 'library': [library[n] for n in sorted(library)]}
    index_path.write_text(json.dumps(index, indent=1), encoding='utf-8')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        import traceback
        traceback.print_exc()
        sys.exit(1)
