"""glTF-friendly PBR materials.

Only node patterns the Blender glTF exporter understands are used:
Image Texture -> Base Color, Image Texture (Non-Color) -> Normal Map -> Normal, and
Image Texture (ORM) -> Separate Color -> G: Roughness, B: Metallic (exported as the
metallicRoughness texture without re-encoding). Tiling is baked into the UVs (metres / tile size),
so no Mapping nodes are needed.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import bpy
import numpy as np

from .textures import TextureSet


@dataclass(frozen=True)
class PlainSpec:
    colour: tuple[float, float, float]  # linear RGB
    roughness: float
    metallic: float = 0.0


def _image(name: str, data: np.ndarray, path: Path, colorspace: str, quality: int) -> bpy.types.Image:
    """Write an (h, w, 3) float array to a JPEG on disk and load it (exporter keeps JPEG as-is)."""
    h, w, _ = data.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=False)
    rgba = np.concatenate([data, np.ones((h, w, 1), np.float32)], axis=-1)
    img.pixels.foreach_set(rgba.ravel())
    path.parent.mkdir(parents=True, exist_ok=True)
    img.filepath_raw = str(path)
    img.file_format = 'JPEG'
    scene = bpy.context.scene
    scene.render.image_settings.quality = quality
    img.save()
    bpy.data.images.remove(img)
    loaded = bpy.data.images.load(str(path))
    loaded.name = name
    loaded.colorspace_settings.name = colorspace
    return loaded


def textured_material(name: str, tex: TextureSet, out_dir: Path, normal_strength: float = 1.0, quality: int = 90) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    albedo = nt.nodes.new('ShaderNodeTexImage')
    albedo.image = _image(f'{tex.name}_albedo', tex.albedo, out_dir / f'{tex.name}_albedo.jpg', 'sRGB', quality)
    nt.links.new(albedo.outputs['Color'], bsdf.inputs['Base Color'])

    normal = nt.nodes.new('ShaderNodeTexImage')
    normal.image = _image(f'{tex.name}_normal', tex.normal, out_dir / f'{tex.name}_normal.jpg', 'Non-Color', quality)
    nmap = nt.nodes.new('ShaderNodeNormalMap')
    nmap.inputs['Strength'].default_value = normal_strength
    nt.links.new(normal.outputs['Color'], nmap.inputs['Color'])
    nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

    orm = nt.nodes.new('ShaderNodeTexImage')
    orm.image = _image(f'{tex.name}_orm', tex.orm, out_dir / f'{tex.name}_orm.jpg', 'Non-Color', quality)
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(orm.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    return mat


def plain_material(name: str, spec: PlainSpec) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*spec.colour, 1.0)
    bsdf.inputs['Roughness'].default_value = spec.roughness
    bsdf.inputs['Metallic'].default_value = spec.metallic
    mat.diffuse_color = (*spec.colour, 1.0)  # viewport/workbench colour
    return mat
