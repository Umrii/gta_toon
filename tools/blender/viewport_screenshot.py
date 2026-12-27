"""Capture a genuine Blender viewport screenshot of a built asset (needs the UI, not --background).

    blender tools/blender/build/grainger_town_building.blend --window-geometry 0 0 1600 1000 \
        --python tools/blender/viewport_screenshot.py -- --asset grainger_town_building

Switches the largest 3D viewport to Material Preview through the 'viewport' camera, maximises it,
waits for shaders to compile, saves docs/assets/blender/<asset>/viewport.png and quits.
"""

from __future__ import annotations

import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
asset = argv[argv.index('--asset') + 1] if '--asset' in argv else 'grainger_town_building'
OUT = ROOT / 'docs' / 'assets' / 'blender' / asset / 'viewport.jpg'
PNG = HERE / 'build' / f'{asset}_viewport.png'
state = {'step': 0}


def view3d():
    window = bpy.context.window_manager.windows[0]
    areas = [a for a in window.screen.areas if a.type == 'VIEW_3D']
    if not areas:
        # Turn the largest area into a 3D viewport.
        area = max(window.screen.areas, key=lambda a: a.width * a.height)
        area.type = 'VIEW_3D'
        areas = [area]
    area = max(areas, key=lambda a: a.width * a.height)
    return window, area


def tick():
    window, area = view3d()
    space = area.spaces.active
    step = state['step']
    state['step'] += 1
    if step == 0:
        cam = bpy.data.objects.get('CAM_viewport')
        if cam:
            bpy.context.scene.camera = cam
        # The build leaves the Workbench engine active; Material Preview needs an Eevee scene.
        bpy.context.scene.render.engine = 'BLENDER_EEVEE_NEXT'
        space.shading.type = 'MATERIAL'
        space.overlay.show_overlays = True
        space.show_gizmo = True
        with bpy.context.temp_override(window=window, area=area, region=[r for r in area.regions if r.type == 'WINDOW'][0]):
            bpy.ops.screen.screen_full_area()
        return 1.0
    if step == 1:
        window, area = view3d()
        space = area.spaces.active
        space.region_3d.view_perspective = 'CAMERA'
        with bpy.context.temp_override(window=window, area=area, region=[r for r in area.regions if r.type == 'WINDOW'][0]):
            bpy.ops.view3d.view_center_camera()
        return 6.0  # let Material Preview compile shaders and load textures
    if step == 2:
        OUT.parent.mkdir(parents=True, exist_ok=True)
        PNG.parent.mkdir(parents=True, exist_ok=True)
        with bpy.context.temp_override(window=window):
            bpy.ops.screen.screenshot(filepath=str(PNG))
        # Re-encode as JPEG for the docs folder.
        img = bpy.data.images.load(str(PNG))
        _ = img.pixels[0]  # images load lazily; force the pixel buffer before re-encoding
        settings = bpy.context.scene.render.image_settings
        settings.file_format = 'JPEG'
        settings.color_mode = 'RGB'
        settings.quality = 90
        img.save_render(str(OUT), scene=bpy.context.scene)
        print(f'TYNE_REPORT {{"viewport_screenshot": "{OUT.relative_to(ROOT).as_posix()}"}}')
        return 0.5
    bpy.ops.wm.quit_blender()
    return None


LOG = HERE / 'build' / 'viewport_screenshot.log'


def safe_tick():
    try:
        result = tick()
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.open('a', encoding='utf-8') as f:
            f.write(f'step {state["step"] - 1} ok\n')
        return result
    except Exception:  # never leave a Blender window hanging
        import traceback
        with LOG.open('a', encoding='utf-8') as f:
            f.write(traceback.format_exc())
        bpy.ops.wm.quit_blender()
        return None


def give_up():
    with LOG.open('a', encoding='utf-8') as f:
        f.write('timeout\n')
    bpy.ops.wm.quit_blender()
    return None


LOG.unlink(missing_ok=True)
bpy.app.timers.register(safe_tick, first_interval=2.0)
bpy.app.timers.register(give_up, first_interval=60.0)
