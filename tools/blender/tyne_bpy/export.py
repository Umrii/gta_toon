"""GLB export, round-trip re-import and validation report."""

from __future__ import annotations

import json
import math
from pathlib import Path

import bpy
from mathutils import Vector

from .scene import ASSET_COLLECTION


def mesh_stats(objs: list[bpy.types.Object]) -> dict:
    tris = verts = 0
    degenerate = 0
    per_object = []
    lo = Vector((math.inf,) * 3)
    hi = Vector((-math.inf,) * 3)
    for obj in objs:
        me = obj.data
        me.calc_loop_triangles()
        t = len(me.loop_triangles)
        tris += t
        verts += len(me.vertices)
        degenerate += sum(1 for p in me.polygons if p.area < 1e-8)
        for v in me.vertices:
            co = obj.matrix_world @ v.co
            lo = Vector(map(min, lo, co))
            hi = Vector(map(max, hi, co))
        per_object.append({
            'object': obj.name, 'material': obj.material_slots[0].material.name if obj.material_slots else None,
            'triangles': t, 'vertices': len(me.vertices), 'has_uv': bool(me.uv_layers),
        })
    return {
        'triangles': tris, 'vertices': verts, 'objects': len(objs), 'degenerate_faces': degenerate,
        'bbox_min_m': [round(v, 3) for v in lo], 'bbox_max_m': [round(v, 3) for v in hi],
        'size_m': [round(h - l, 3) for l, h in zip(lo, hi)], 'per_object': per_object,
    }


def check_transforms(objs: list[bpy.types.Object]) -> list[str]:
    """Asset objects must have identity transforms: geometry is authored in world metres."""
    problems = []
    for obj in objs:
        if obj.location.length > 1e-6 or any(abs(a) > 1e-6 for a in obj.rotation_euler) or any(abs(s - 1) > 1e-6 for s in obj.scale):
            problems.append(obj.name)
    return problems


def material_report(objs: list[bpy.types.Object]) -> list[dict]:
    out = []
    seen = set()
    for obj in objs:
        for slot in obj.material_slots:
            mat = slot.material
            if mat is None or mat.name in seen:
                continue
            seen.add(mat.name)
            images = []
            for node in mat.node_tree.nodes:
                if node.type == 'TEX_IMAGE' and node.image:
                    images.append({'name': node.image.name, 'size': list(node.image.size), 'colorspace': node.image.colorspace_settings.name})
            bsdf = mat.node_tree.nodes.get('Principled BSDF')
            entry = {'name': mat.name, 'textures': images}
            if bsdf and not images:
                entry['base_colour_linear'] = [round(c, 3) for c in bsdf.inputs['Base Color'].default_value[:3]]
                entry['roughness'] = round(bsdf.inputs['Roughness'].default_value, 3)
                entry['metallic'] = round(bsdf.inputs['Metallic'].default_value, 3)
            out.append(entry)
    return out


def export_glb(objs: list[bpy.types.Object], path: Path) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials='EXPORT',
        export_image_format='AUTO',
        export_cameras=False,
        export_lights=False,
        export_extras=True,
        export_animations=False,
    )
    return path.stat().st_size


def reimport_check(path: Path) -> dict:
    """Import the GLB into a scratch collection and compare with the source."""
    before = {k: set(getattr(bpy.data, k)) for k in ('objects', 'meshes', 'materials', 'images')}
    bpy.ops.import_scene.gltf(filepath=str(path))
    added = [o for o in bpy.data.objects if o not in before['objects']]
    new = [o for o in added if o.type == 'MESH']
    stats = mesh_stats(new)
    materials = sorted({s.material.name for o in new for s in o.material_slots if s.material})
    images = sorted({n.image.name for o in new for s in o.material_slots if s.material
                     for n in s.material.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image})
    # Remove everything the import created (objects, empties, meshes, materials, images).
    for o in added:
        bpy.data.objects.remove(o, do_unlink=True)
    for kind in ('meshes', 'materials', 'images'):
        coll = getattr(bpy.data, kind)
        for block in [b for b in coll if b not in before[kind]]:
            coll.remove(block)
    return {'meshes': stats['objects'], 'triangles': stats['triangles'], 'size_m': stats['size_m'],
            'materials': materials, 'images': images}


def asset_objects() -> list[bpy.types.Object]:
    return [o for o in bpy.data.collections[ASSET_COLLECTION].objects if o.type == 'MESH']


def write_report(report: dict, json_path: Path) -> None:
    json_path.parent.mkdir(parents=True, exist_ok=True)
    json_path.write_text(json.dumps(report, indent=2), encoding='utf-8')
