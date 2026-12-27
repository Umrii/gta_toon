"""Deterministic procedural PBR textures (albedo, normal, ORM) generated with numpy.

Every texture is tileable and seeded, so regenerating an asset produces byte-identical images.
Arrays are float32 in [0, 1], shape (h, w, c), row 0 = bottom (Blender pixel order).
Normal maps use the OpenGL/glTF convention (+Y up). ORM packs occlusion (R), roughness (G) and
metallic (B) so the glTF exporter can reuse the image as the metallicRoughness texture.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass
class TextureSet:
    name: str
    albedo: np.ndarray  # (h, w, 3) sRGB-encoded
    normal: np.ndarray  # (h, w, 3)
    orm: np.ndarray  # (h, w, 3)
    tile_m: float  # metres covered by one tile (UVs are metres / tile_m)


def _rng(seed: int) -> np.random.Generator:
    return np.random.default_rng(seed)


def value_noise(size: int, cells: int, rng: np.random.Generator) -> np.ndarray:
    """Tileable bilinear value noise: a `cells` x `cells` random lattice upsampled to `size`."""
    grid = rng.random((cells, cells)).astype(np.float32)
    coords = np.arange(size, dtype=np.float32) * cells / size
    i0 = np.floor(coords).astype(int) % cells
    i1 = (i0 + 1) % cells
    t = coords - np.floor(coords)
    t = t * t * (3 - 2 * t)  # smoothstep
    rows0 = grid[i0][:, i0] * (1 - t)[None, :] + grid[i0][:, i1] * t[None, :]
    rows1 = grid[i1][:, i0] * (1 - t)[None, :] + grid[i1][:, i1] * t[None, :]
    return rows0 * (1 - t)[:, None] + rows1 * t[:, None]


def fbm(size: int, base_cells: int, octaves: int, rng: np.random.Generator, gain: float = 0.5) -> np.ndarray:
    out = np.zeros((size, size), np.float32)
    amp, total, cells = 1.0, 0.0, base_cells
    for _ in range(octaves):
        if cells > size:
            break
        out += amp * value_noise(size, cells, rng)
        total += amp
        amp *= gain
        cells *= 2
    return out / total


def normal_from_height(height: np.ndarray, strength: float) -> np.ndarray:
    """Tileable central-difference normal map from a height field (OpenGL convention)."""
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5
    n = np.stack([-dx * strength, -dy * strength, np.ones_like(height)], axis=-1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return (n * 0.5 + 0.5).astype(np.float32)


def _srgb(rgb: tuple[float, float, float]) -> np.ndarray:
    return np.array(rgb, np.float32)


def _orm(roughness: np.ndarray, occlusion: np.ndarray | None = None, metallic: float = 0.0) -> np.ndarray:
    occ = np.ones_like(roughness) if occlusion is None else occlusion
    return np.stack([occ, roughness, np.full_like(roughness, metallic)], axis=-1).clip(0, 1).astype(np.float32)


def _coursed_blocks(size: int, rows: int, rng: np.random.Generator, min_w: float, max_w: float):
    """Staggered block layout. Returns (block_id map, joint distance map in pixels)."""
    ids = np.zeros((size, size), np.int32)
    joint = np.full((size, size), 1e6, np.float32)
    row_h = size / rows
    ys = np.arange(size)
    next_id = 1
    for r in range(rows):
        y0, y1 = int(round(r * row_h)), int(round((r + 1) * row_h))
        x = -rng.random() * max_w * size
        edges = []
        while x < size:
            edges.append(x)
            w = (min_w + rng.random() * (max_w - min_w)) * size
            x0, x1 = int(np.floor(x)), int(np.floor(x + w))
            for xx in range(x0, x1):
                ids[y0:y1, xx % size] = next_id
            next_id += 1
            x += w
        band = slice(y0, y1)
        xs = np.arange(size, dtype=np.float32)
        d = np.full(size, 1e6, np.float32)
        for e in edges:
            for shift in (-size, 0, size):
                d = np.minimum(d, np.abs(xs - (e + shift)))
        dy = np.minimum(ys[band] - y0 + 0.5, y1 - ys[band] - 0.5).astype(np.float32)
        joint[band] = np.minimum(d[None, :], dy[:, None])
    return ids, joint


def sandstone_ashlar(size: int = 1024, seed: int = 1836) -> TextureSet:
    """Coursed sandstone ashlar (Grainger Town): 320 mm courses, fine joints, weathered blocks."""
    rng = _rng(seed)
    tile = 3.2
    ids, joint = _coursed_blocks(size, rows=10, rng=rng, min_w=0.18, max_w=0.42)
    # Grey Street ashlar is a fairly even buff/honey sandstone: keep block-to-block variation subtle.
    palette = np.array([[0.73, 0.64, 0.49], [0.71, 0.62, 0.47], [0.74, 0.66, 0.51], [0.70, 0.62, 0.48]], np.float32)
    block_tint = palette[ids % len(palette)] * (0.96 + 0.06 * _rng(seed + 1).random((ids.max() + 1, 1)).astype(np.float32)[ids])
    grain = fbm(size, 16, 6, rng)
    stain = fbm(size, 4, 3, rng)
    streaks = value_noise(size, 64, rng)[:, :1].repeat(size, axis=1)  # faint vertical weathering
    albedo = block_tint * (0.86 + 0.22 * grain[..., None]) * (0.93 + 0.1 * stain[..., None]) * (0.97 + 0.04 * streaks[..., None])
    jw = 1.6
    joint_mask = np.clip(1 - joint / jw, 0, 1)
    albedo = albedo * (1 - 0.35 * joint_mask[..., None])
    height = np.clip(joint / 3.0, 0, 1) * 0.8 + grain * 0.25
    rough = 0.82 + 0.1 * grain + 0.06 * joint_mask
    return TextureSet('sandstone_ashlar', albedo.clip(0, 1), normal_from_height(height, 2.2), _orm(rough, 1 - 0.4 * joint_mask), tile)


def sandstone_dressed(size: int = 512, seed: int = 1837) -> TextureSet:
    """Finely tooled sandstone for mouldings, pilasters and dressings (no joints, light tooling marks)."""
    rng = _rng(seed)
    base = _srgb((0.77, 0.69, 0.55))
    grain = fbm(size, 16, 6, rng)
    tooling = value_noise(size, size // 8, rng)  # fine droving texture
    albedo = base * (0.9 + 0.16 * grain[..., None]) * (0.98 + 0.03 * tooling[..., None])
    height = grain * 0.4 + tooling * 0.1
    rough = 0.72 + 0.12 * grain
    return TextureSet('sandstone_dressed', albedo.clip(0, 1), normal_from_height(height, 1.2), _orm(rough), 2.0)


def welsh_slate(size: int = 512, seed: int = 1838) -> TextureSet:
    """Welsh slate roof: 250 mm gauge, 300 mm slates, staggered, blue-grey variation."""
    rng = _rng(seed)
    tile = 2.0
    rows = 8
    ids, joint = _coursed_blocks(size, rows=rows, rng=rng, min_w=0.15, max_w=0.15)
    tint = 0.85 + 0.25 * _rng(seed + 1).random(ids.max() + 1).astype(np.float32)[ids]
    base = _srgb((0.25, 0.28, 0.32))
    grain = fbm(size, 32, 5, rng)
    albedo = base * tint[..., None] * (0.9 + 0.2 * grain[..., None])
    # Each course rises toward its top (overlap step at the bottom edge of the slate above).
    row_h = size / rows
    ramp = ((np.arange(size) % row_h) / row_h).astype(np.float32)[:, None].repeat(size, axis=1)
    jm = np.clip(1 - joint / 1.5, 0, 1)
    height = (1 - ramp) * 0.6 + grain * 0.1 - jm * 0.3
    albedo *= (1 - 0.4 * jm)[..., None]
    rough = 0.55 + 0.15 * grain
    return TextureSet('welsh_slate', albedo.clip(0, 1), normal_from_height(height, 3.0), _orm(rough, 1 - 0.35 * jm), tile)


def common_brick(size: int = 512, seed: int = 1839) -> TextureSet:
    """Red common brick, English garden wall bond approximated as stretcher courses (215 x 65 mm)."""
    rng = _rng(seed)
    tile = 1.35  # 18 courses of 75 mm, 6 bricks of 225 mm
    rows, cols = 18, 6
    ids = np.zeros((size, size), np.int32)
    joint = np.full((size, size), 1e6, np.float32)
    rh, cw = size / rows, size / cols
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    r = np.floor(yy / rh)
    shift = (r % 2) * cw / 2
    c = np.floor((xx + shift) / cw) % cols
    ids = (r * cols + c).astype(np.int32)
    dx = np.minimum((xx + shift) % cw, cw - (xx + shift) % cw)
    dy = np.minimum(yy % rh, rh - yy % rh)
    joint = np.minimum(dx, dy)
    tint = 0.8 + 0.35 * _rng(seed + 1).random(ids.max() + 1).astype(np.float32)[ids]
    base = _srgb((0.52, 0.25, 0.17))
    grain = fbm(size, 32, 5, rng)
    jm = np.clip(1 - joint / 2.2, 0, 1)
    mortar = _srgb((0.62, 0.58, 0.52))
    albedo = base * tint[..., None] * (0.88 + 0.2 * grain[..., None])
    albedo = albedo * (1 - jm[..., None]) + mortar * jm[..., None]
    height = (1 - jm) * 0.7 + grain * 0.2
    rough = 0.85 + 0.1 * grain
    return TextureSet('common_brick', albedo.clip(0, 1), normal_from_height(height, 2.5), _orm(rough, 1 - 0.3 * jm), tile)


ALL = {
    'sandstone_ashlar': sandstone_ashlar,
    'sandstone_dressed': sandstone_dressed,
    'welsh_slate': welsh_slate,
    'common_brick': common_brick,
}
