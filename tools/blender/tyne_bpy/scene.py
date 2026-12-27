"""Scene reset, collections and automated staging (lighting, cameras, preview renders)."""

from __future__ import annotations

import math
from pathlib import Path

import bpy
from mathutils import Vector

ASSET_COLLECTION = 'ASSET'
STAGING_COLLECTION = 'STAGING'  # render-only props, never exported


def reset_scene() -> None:
    """Empty, deterministic scene in metric units."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0
    scene.unit_settings.length_unit = 'METERS'
    for name in (ASSET_COLLECTION, STAGING_COLLECTION):
        coll = bpy.data.collections.new(name)
        scene.collection.children.link(coll)


def collection(name: str) -> bpy.types.Collection:
    return bpy.data.collections[name]


def setup_world_and_sun(sun_elevation_deg: float = 38.0, sun_azimuth_deg: float = 205.0) -> None:
    """Physical sky world plus a matching sun lamp (late-morning light from the south-south-west)."""
    scene = bpy.context.scene
    world = bpy.data.worlds.new('TyneSky')
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'NISHITA'
    sky.sun_elevation = math.radians(sun_elevation_deg)
    sky.sun_rotation = math.radians(sun_azimuth_deg)
    sky.sun_disc = False
    sky.air_density = 1.2
    sky.dust_density = 1.5
    bg = nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Strength'].default_value = 0.35
    out = nt.nodes.new('ShaderNodeOutputWorld')
    nt.links.new(sky.outputs['Color'], bg.inputs['Color'])
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])

    sun_data = bpy.data.lights.new('Sun', 'SUN')
    sun_data.energy = 4.2
    sun_data.angle = math.radians(1.2)
    sun_data.color = (1.0, 0.95, 0.88)
    sun = bpy.data.objects.new('Sun', sun_data)
    # Light travels along the lamp's -Z; point it from the sky position toward the scene.
    el, az = math.radians(sun_elevation_deg), math.radians(sun_azimuth_deg)
    direction = Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)))
    sun.rotation_euler = direction.to_track_quat('Z', 'Y').to_euler()
    collection(STAGING_COLLECTION).objects.link(sun)


def add_ground(size: float = 120.0, pavement_depth: float = 5.0) -> None:
    """Pavement and carriageway in front of the building (staging only)."""
    def plane(name: str, x0: float, x1: float, y0: float, y1: float, z: float, colour) -> None:
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], [], [(0, 1, 2, 3)])
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes['Principled BSDF']
        bsdf.inputs['Base Color'].default_value = (*colour, 1)
        bsdf.inputs['Roughness'].default_value = 0.9
        mat.diffuse_color = (*colour, 1)
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(name, mesh)
        collection(STAGING_COLLECTION).objects.link(obj)
    half = size / 2
    plane('Pavement', -half, half, -pavement_depth, half, 0.0, (0.32, 0.31, 0.29))
    plane('Kerb', -half, half, -pavement_depth - 0.3, -pavement_depth, 0.0, (0.40, 0.39, 0.37))
    plane('Carriageway', -half, half, -half, -pavement_depth - 0.3, -0.12, (0.06, 0.06, 0.065))


def camera(name: str, location: tuple[float, float, float], target: tuple[float, float, float], lens_mm: float) -> bpy.types.Object:
    cam_data = bpy.data.cameras.new(name)
    cam_data.lens = lens_mm
    cam_data.clip_start = 0.1
    cam_data.clip_end = 500
    cam = bpy.data.objects.new(name, cam_data)
    cam.location = location
    direction = Vector(target) - Vector(location)
    cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    collection(STAGING_COLLECTION).objects.link(cam)
    return cam


def configure_eevee(width: int, height: int, samples: int = 64) -> None:
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE_NEXT'
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.eevee.taa_render_samples = samples
    scene.eevee.use_shadows = True
    if hasattr(scene.eevee, 'use_raytracing'):
        scene.eevee.use_raytracing = True
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.quality = 90


def configure_workbench(width: int, height: int) -> None:
    """Viewport-style solid shading with backface culling, so any inverted face shows as a hole."""
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    shading = scene.display.shading
    shading.light = 'STUDIO'
    shading.color_type = 'MATERIAL'
    shading.show_backface_culling = True
    shading.show_cavity = True
    shading.cavity_type = 'BOTH'
    shading.show_shadows = False
    scene.display.render_aa = '8'
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 90


def render_still(cam: bpy.types.Object, path: Path) -> Path:
    scene = bpy.context.scene
    scene.camera = cam
    path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    return path
