"""Grainger Town terrace building: one representative 5-bay unit in the manner of Grey Street.

Design references (documentary, no images copied):
- Historic England list entries for Grey Street terraces by John Dobson / Richard Grainger, c.1836
  (e.g. 80-96 Grey Street, list entry 1355249; 52-78 Grey Street, list entry 1318917):
  sandstone ashlar, Welsh slate roof, four storeys, giant Corinthian pilasters to one-bay end
  pavilions, first-floor pavilion windows framed by flat Tuscan pilasters carrying an entablature,
  second-floor sill string and architraves, entablature above the second floor, plain-reveal top
  storey, balustrade above the pavilions, sash windows with glazing bars, brick ridge chimneys,
  c.1900 shopfronts with slender pilasters and glazed windows flanking a recessed door with overlight.
- Dimensions are typical, not surveyed: 16.0 m frontage (5 bays x 3.2 m), 14.0 m depth, walls run
  1.0 m below pavement level as a foundation skirt for sloping sites,
  18.2 m to the balustrade top, 21.4 m to the ridge, 23.5 m to the chimney caps.

Coordinates: see tyne_bpy/mesh.py. Origin = pavement level at the centre of the front façade.
"""

from __future__ import annotations

import math

from tyne_bpy.materials import PlainSpec
from tyne_bpy.mesh import MeshBuilder

NAME = 'grainger_town_building'

# ----------------------------------------------------------------------------- dimensions (metres)
HALF_W = 8.0
DEPTH = 14.0
BAYS = [-6.4, -3.2, 0.0, 3.2, 6.4]
PAVILION_BAYS = {0, 4}
REVEAL = 0.28
FOUNDATION = 1.0        # walls continue 1 m below pavement so the asset can sit on sloping ground

Z_GROUND = 4.5          # ground floor (shopfronts) top
Z_BAND = 4.85           # band course top
Z_F2 = 9.0              # second-floor line
Z_ENT0, Z_ENT1 = 12.4, 13.45   # entablature above the second floor
Z_F3_TOP = 16.3         # main cornice starts
Z_ROOF = 17.1           # cornice top / roof base
Z_PARAPET = 18.2        # balustrade / parapet top
PARAPET_T = 0.35        # parapet thickness
ROOF_PITCH = math.radians(32)
RIDGE_Y = DEPTH / 2

GIANT_PILASTERS = [-7.62, -4.8, 4.8, 7.62]
PIL_W = 0.6

WINDOWS = {
    # floor: (sill z, head z, glazing pattern (cols, rows) per sash)
    'first': (5.5, 8.1, (3, 2)),
    'second': (9.35, 11.55, (3, 2)),
    'top': (13.9, 15.5, (3, 1)),
}

# ----------------------------------------------------------------------------- materials
TEXTURED = {
    'ashlar': ('sandstone_ashlar', 1.0),
    'dressed': ('sandstone_dressed', 0.8),
    'slate': ('welsh_slate', 1.0),
    'brick': ('common_brick', 1.0),
}
PLAIN = {
    'joinery': PlainSpec((0.80, 0.79, 0.75), 0.45),          # painted white sash joinery
    'glass': PlainSpec((0.025, 0.032, 0.04), 0.04, 0.0),     # dark crown glass, sky reflections in-engine
    'shopfront': PlainSpec((0.022, 0.07, 0.045), 0.4),       # deep green painted timber
    'door': PlainSpec((0.02, 0.03, 0.07), 0.35),             # dark blue painted door
    'metal': PlainSpec((0.05, 0.05, 0.055), 0.5, 0.6),       # lead flashings, gutters, ironmongery
}


def material_tiles(texture_tiles: dict[str, float]) -> dict[str, float]:
    tiles = {key: texture_tiles[tex] for key, (tex, _) in TEXTURED.items()}
    tiles.update({key: 1.0 for key in PLAIN})
    return tiles


# ----------------------------------------------------------------------------- building
def build(mb: MeshBuilder) -> dict:
    holes: list[tuple[float, float, float, float]] = []
    counts = {'windows': 0, 'doors': 0, 'shopfronts': 0, 'balusters': 0, 'chimney_pots': 0}

    # --- ground floor: entrance bay + two c.1900 shopfronts --------------------------------------
    door_x0, door_x1 = -7.05, -5.75
    holes.append((door_x0, door_x1, 0.15, 3.3))
    entrance_door(mb, door_x0, door_x1, 0.15, 3.3)
    counts['doors'] += 1
    shops = [(-4.45, 1.45), (1.75, 7.3)]
    for x0, x1 in shops:
        holes.append((x0, x1, 0.0, 3.55))
        shopfront(mb, x0, x1)
        counts['shopfronts'] += 1
        counts['doors'] += 1
    rustication(mb, [(-8.0, -7.3), (-4.95, -4.45), (1.45, 1.75), (7.3, 8.0)], door=(door_x0, door_x1))
    # Entrance bay rustication around the door.
    rustication(mb, [(-7.3, door_x0 - 0.25), (door_x1 + 0.25, -4.95)], door=None, z_top=3.3)
    rustication(mb, [(-7.3, -4.95)], door=None, z_bottom=3.75, z_top=Z_GROUND)

    # Plinth and band course.
    mb.front_box('dressed', -8.0, door_x0 - 0.25, 0.0, 0.3, 0.0, 0.08)
    mb.front_box('dressed', door_x1 + 0.25, -4.45, 0.0, 0.3, 0.0, 0.08)
    mb.front_box('dressed', 1.45, 1.75, 0.0, 0.3, 0.0, 0.08)
    mb.front_box('dressed', 7.3, 8.0, 0.0, 0.3, 0.0, 0.08)
    mb.sweep('dressed', [(-8.0, 0.6), (-8.0, 0.0), (8.0, 0.0), (8.0, 0.6)],
             [(0.0, Z_GROUND), (0.12, Z_GROUND), (0.12, Z_GROUND + 0.08), (0.2, Z_GROUND + 0.16), (0.2, Z_BAND - 0.06),
              (0.12, Z_BAND), (0.0, Z_BAND)])

    # --- upper floors -----------------------------------------------------------------------------
    for i, xc in enumerate(BAYS):
        pav = i in PAVILION_BAYS
        w = 1.2 if pav else 1.35
        for floor, (z0, z1, pattern) in WINDOWS.items():
            holes.append((xc - w / 2, xc + w / 2, z0, z1))
            mb.reveals('ashlar', xc - w / 2, xc + w / 2, z0, z1, REVEAL, sill=False)
            sash_window(mb, xc, z0, z1, w, pattern)
            stone_sill(mb, xc, z0, w, deep=floor != 'top')
            counts['windows'] += 1
            if floor == 'first':
                if pav:
                    tuscan_aedicule(mb, xc, z0, z1, w)
                else:
                    architrave(mb, xc - w / 2, xc + w / 2, z0, z1)
                    hood(mb, xc, z1, w, pediment=i == 2)
            elif floor == 'second':
                architrave(mb, xc - w / 2, xc + w / 2, z0, z1)

    # Second-floor sill string, entablature, top storey pilasters, main cornice.
    # Stops at the corners: it runs behind the corner pilasters, so a return would float on the side wall.
    mb.sweep('dressed', [(-8.0, 0.0), (8.0, 0.0)],
             [(0.0, 9.12), (0.07, 9.12), (0.09, 9.2), (0.09, 9.3), (0.0, 9.35)])
    for x in GIANT_PILASTERS:
        giant_pilaster(mb, x)
        mb.front_box('dressed', x - PIL_W / 2, x + PIL_W / 2, Z_ENT1, Z_F3_TOP, 0.0, 0.09)  # top-storey pilaster
    entablature(mb)
    main_cornice(mb)

    # --- walls ------------------------------------------------------------------------------------
    mb.front_wall('ashlar', -HALF_W, HALF_W, -FOUNDATION, Z_ROOF, holes)
    side_and_rear(mb, counts)

    # --- parapet, roof, chimneys ------------------------------------------------------------------
    parapet(mb, counts)
    roof(mb)
    for sx in (-1, 1):
        counts['chimney_pots'] += chimney(mb, sx)
    return counts


# ----------------------------------------------------------------------------- components
def sash_window(mb: MeshBuilder, xc: float, z0: float, z1: float, w: float, pattern: tuple[int, int]) -> None:
    """Box-frame sliding sash: painted frame, two sashes with glazing bars, glass. Set 0.10-0.22 m back."""
    x0, x1 = xc - w / 2, xc + w / 2
    fy0, fy1, f = 0.10, 0.22, 0.06
    mb.box('joinery', x0, x0 + f, fy0, fy1, z0, z1, skip=('+y',))
    mb.box('joinery', x1 - f, x1, fy0, fy1, z0, z1, skip=('+y',))
    mb.box('joinery', x0 + f, x1 - f, fy0, fy1, z1 - f, z1, skip=('+y',))
    mb.box('joinery', x0 + f, x1 - f, fy0 - 0.03, fy1, z0, z0 + 0.05, skip=('+y',))  # timber sill
    mid = (z0 + z1) / 2
    cols, rows = pattern
    # Upper sash in the outer plane, lower sash in the inner plane (overlapping at the meeting rails).
    for (sz0, sz1, sy0) in ((mid - 0.02, z1 - f, fy0), (z0 + 0.05, mid + 0.02, fy0 + 0.05)):
        sy1 = sy0 + 0.045
        sx0, sx1 = x0 + f, x1 - f
        st = 0.045
        mb.box('joinery', sx0, sx0 + st, sy0, sy1, sz0, sz1, skip=('+y',))
        mb.box('joinery', sx1 - st, sx1, sy0, sy1, sz0, sz1, skip=('+y',))
        mb.box('joinery', sx0 + st, sx1 - st, sy0, sy1, sz1 - 0.045, sz1, skip=('+y',))
        mb.box('joinery', sx0 + st, sx1 - st, sy0, sy1, sz0, sz0 + 0.06, skip=('+y',))
        gx0, gx1, gz0, gz1 = sx0 + st, sx1 - st, sz0 + 0.06, sz1 - 0.045
        for c in range(1, cols):
            x = gx0 + (gx1 - gx0) * c / cols
            mb.box('joinery', x - 0.011, x + 0.011, sy0 + 0.005, sy1 - 0.015, gz0, gz1, skip=('+y', '-z', '+z'))
        for r in range(1, rows):
            z = gz0 + (gz1 - gz0) * r / rows
            mb.box('joinery', gx0, gx1, sy0 + 0.005, sy1 - 0.015, z - 0.011, z + 0.011, skip=('+y', '-x', '+x'))
        mb.front_panel('glass', gx0, gx1, gz0, gz1, y=sy0 + 0.03)


def stone_sill(mb: MeshBuilder, xc: float, z0: float, w: float, deep: bool) -> None:
    ext = 0.12 if deep else 0.06
    mb.box('dressed', xc - w / 2 - ext, xc + w / 2 + ext, -0.09, REVEAL, z0 - 0.13, z0, skip=('+y',))


ARCHITRAVE = [(0.0, 0.0), (0.0, 0.05), (0.03, 0.07), (0.12, 0.07), (0.15, 0.05), (0.18, 0.05), (0.18, 0.0)]


def architrave(mb: MeshBuilder, x0: float, x1: float, z0: float, z1: float) -> None:
    mb.frame('dressed', x0, x1, z0, z1, ARCHITRAVE)


def console(mb: MeshBuilder, xc: float, z_top: float, h: float, out: float) -> None:
    """Scrolled console bracket (simplified as a tapered block with a scroll roll)."""
    mb.wedge('dressed', xc, z_top - h, z_top - 0.12, 0.12, 0.16, 0.0, out * 0.45, out)
    mb.front_box('dressed', xc - 0.08, xc + 0.08, z_top - 0.12, z_top, 0.0, out)
    mb.cylinder_y('dressed', xc, z_top - h + 0.04, 0.045, 0.0, out * 0.5, segments=8)


def hood(mb: MeshBuilder, xc: float, z1: float, w: float, pediment: bool) -> None:
    """Cornice hood on consoles over a first-floor window; the central bay carries a pediment."""
    a = 0.18
    xl, xr = xc - w / 2 - a, xc + w / 2 + a
    console(mb, xl - 0.06, z1 + 0.42, 0.55, 0.22)
    console(mb, xr + 0.06, z1 + 0.42, 0.55, 0.22)
    mb.front_box('dressed', xl, xr, z1 + 0.18, z1 + 0.42, 0.0, 0.05)  # frieze
    zc = z1 + 0.42
    mb.sweep('dressed', [(xl - 0.22, 0.0), (xr + 0.22, 0.0)],
             [(0.0, zc), (0.24, zc), (0.27, zc + 0.05), (0.3, zc + 0.12), (0.3, zc + 0.16), (0.0, zc + 0.16)])
    if pediment:
        mb.pediment('dressed', xl - 0.2, xr + 0.2, zc + 0.16, 0.36, 0.0, 0.26)


def tuscan_aedicule(mb: MeshBuilder, xc: float, z0: float, z1: float, w: float) -> None:
    """Flat Tuscan pilasters carrying an entablature around a pavilion window (listing description)."""
    pw = 0.22
    for x in (xc - w / 2 - pw / 2 - 0.02, xc + w / 2 + pw / 2 + 0.02):
        mb.front_box('dressed', x - pw / 2 - 0.03, x + pw / 2 + 0.03, z0 - 0.13, z0 + 0.12, 0.0, 0.1)   # base
        mb.front_box('dressed', x - pw / 2, x + pw / 2, z0 + 0.12, z1 - 0.12, 0.0, 0.07)                # shaft
        mb.front_box('dressed', x - pw / 2 - 0.03, x + pw / 2 + 0.03, z1 - 0.12, z1, 0.0, 0.1)          # capital
    xl, xr = xc - w / 2 - pw - 0.05, xc + w / 2 + pw + 0.05
    mb.front_box('dressed', xl, xr, z1, z1 + 0.18, 0.0, 0.1)        # architrave
    mb.front_box('dressed', xl, xr, z1 + 0.18, z1 + 0.42, 0.0, 0.07)  # frieze
    zc = z1 + 0.42
    mb.sweep('dressed', [(xl - 0.12, 0.0), (xr + 0.12, 0.0)],
             [(0.0, zc), (0.18, zc), (0.22, zc + 0.06), (0.24, zc + 0.14), (0.0, zc + 0.14)])


def giant_pilaster(mb: MeshBuilder, x: float) -> None:
    """Giant Corinthian pilaster through the first and second floors (base, shaft, capital)."""
    hw = PIL_W / 2
    mb.front_box('dressed', x - hw - 0.08, x + hw + 0.08, Z_BAND, Z_BAND + 0.42, 0.0, 0.22)       # pedestal
    mb.front_box('dressed', x - hw - 0.05, x + hw + 0.05, Z_BAND + 0.42, Z_BAND + 0.52, 0.0, 0.19)  # torus
    mb.front_box('dressed', x - hw - 0.03, x + hw + 0.03, Z_BAND + 0.52, Z_BAND + 0.6, 0.0, 0.16)
    z_cap = Z_ENT0 - 0.72
    mb.front_box('dressed', x - hw, x + hw, Z_BAND + 0.6, z_cap, 0.0, 0.14)                          # shaft
    # Shallow fluting: five sunk channels suggested by raised fillets.
    for k in range(6):
        fx = x - hw + 0.05 + k * (PIL_W - 0.1) / 5
        mb.front_box('dressed', fx - 0.012, fx + 0.012, Z_BAND + 0.8, z_cap - 0.2, 0.14, 0.155, skip=('+y',))
    corinthian_capital(mb, x, z_cap)


def corinthian_capital(mb: MeshBuilder, x: float, z0: float) -> None:
    """Simplified Corinthian capital: astragal, two rows of acanthus leaves, volutes, abacus."""
    hw = PIL_W / 2
    mb.front_box('dressed', x - hw - 0.02, x + hw + 0.02, z0, z0 + 0.06, 0.0, 0.17)        # astragal
    mb.front_box('dressed', x - hw, x + hw, z0 + 0.06, z0 + 0.6, 0.0, 0.14)               # bell
    for k in range(3):                                                                       # lower leaves
        lx = x - hw + PIL_W * (k + 0.5) / 3
        mb.wedge('dressed', lx, z0 + 0.06, z0 + 0.3, 0.12, 0.17, 0.14, 0.16, 0.24)
    for k in range(2):                                                                       # upper leaves
        lx = x - hw + PIL_W * (k + 1) / 3
        mb.wedge('dressed', lx, z0 + 0.24, z0 + 0.5, 0.11, 0.16, 0.14, 0.17, 0.26)
    for sx in (-1, 1):                                                                       # volutes
        mb.cylinder_y('dressed', x + sx * (hw - 0.02), z0 + 0.55, 0.07, 0.12, 0.27, segments=10)
    mb.cylinder_y('dressed', x, z0 + 0.58, 0.04, 0.14, 0.22, segments=8)                   # fleuron
    mb.front_box('dressed', x - hw - 0.08, x + hw + 0.08, z0 + 0.62, z0 + 0.72, 0.0, 0.28)  # abacus


def entablature(mb: MeshBuilder) -> None:
    """Architrave, frieze and cornice above the second floor, breaking forward over the pilasters."""
    path = [(-8.0, 0.5), (-8.0, 0.0), (8.0, 0.0), (8.0, 0.5)]
    mb.sweep('dressed', path, [(0.0, Z_ENT0), (0.06, Z_ENT0), (0.06, Z_ENT0 + 0.14), (0.09, Z_ENT0 + 0.16),
                               (0.09, Z_ENT0 + 0.3), (0.0, Z_ENT0 + 0.3)])
    mb.sweep('dressed', path, [(0.0, Z_ENT0 + 0.3), (0.05, Z_ENT0 + 0.3), (0.05, Z_ENT0 + 0.7), (0.0, Z_ENT0 + 0.7)])
    zc = Z_ENT0 + 0.7
    mb.sweep('dressed', path, [(0.0, zc), (0.12, zc), (0.2, zc + 0.08), (0.32, zc + 0.2), (0.34, zc + 0.26),
                               (0.34, Z_ENT1), (0.0, Z_ENT1)])
    for x in GIANT_PILASTERS:
        mb.front_box('dressed', x - PIL_W / 2 - 0.05, x + PIL_W / 2 + 0.05, Z_ENT0, zc, 0.05, 0.16)


def main_cornice(mb: MeshBuilder) -> None:
    """Bed moulding, dentils, modillions, corona and cyma, returned along the party walls."""
    path = [(-8.0, 0.9), (-8.0, 0.0), (8.0, 0.0), (8.0, 0.9)]
    z = Z_F3_TOP
    mb.sweep('dressed', path, [(0.0, z), (0.08, z), (0.14, z + 0.12), (0.16, z + 0.25), (0.0, z + 0.25)])
    # Dentils.
    for k in range(int(16.0 / 0.2)):
        x = -8.0 + 0.1 + k * 0.2
        mb.front_box('dressed', x - 0.05, x + 0.05, z + 0.25, z + 0.4, 0.14, 0.26, skip=('+y',))
    mb.front_box('dressed', -8.0, 8.0, z + 0.25, z + 0.4, 0.0, 0.14, skip=('+y',))
    # Modillions (scrolled brackets under the corona).
    for k in range(int(16.0 / 0.55)):
        x = -8.0 + 0.3 + k * 0.55
        mb.front_box('dressed', x - 0.07, x + 0.07, z + 0.4, z + 0.55, 0.14, 0.58, skip=('+y',))
        mb.cylinder_y('dressed', x, z + 0.45, 0.05, 0.4, 0.56, segments=8)
    mb.front_box('dressed', -8.0, 8.0, z + 0.4, z + 0.55, 0.0, 0.14, skip=('+y',))
    mb.sweep('dressed', path, [(0.0, z + 0.55), (0.66, z + 0.55), (0.66, z + 0.68), (0.62, z + 0.7), (0.66, z + 0.8),
                               (0.0, z + 0.8)])


def rustication(mb: MeshBuilder, spans: list[tuple[float, float]], door: tuple[float, float] | None,
                z_bottom: float = 0.3, z_top: float = Z_GROUND) -> None:
    """Channelled rustication: stone courses 0.45 m high with recessed V-joints."""
    course = 0.45
    z = z_bottom
    while z < z_top - 0.05:
        z1 = min(z + course, z_top)
        for x0, x1 in spans:
            if x1 - x0 < 0.05:
                continue
            mb.front_box('dressed', x0, x1, z + 0.03, z1 - 0.03, 0.0, 0.05)
            mb.wedge('dressed', (x0 + x1) / 2, z, z + 0.03, x1 - x0, x1 - x0, 0.0, 0.0, 0.05)
            mb.wedge('dressed', (x0 + x1) / 2, z1 - 0.03, z1, x1 - x0, x1 - x0, 0.0, 0.05, 0.0)
        z = z1
    del door


def entrance_door(mb: MeshBuilder, x0: float, x1: float, z0: float, z1: float) -> None:
    """Panelled door with rectangular overlight, moulded surround, cornice hood and stone step."""
    depth = 0.35
    mb.reveals('dressed', x0, x1, z0, z1, depth)
    split = z1 - 0.62
    mb.front_panel('door', x0, x1, z0, split, y=depth)
    xm = (x0 + x1) / 2
    for a, b in ((x0 + 0.08, xm - 0.04), (xm + 0.04, x1 - 0.08)):     # six raised panels
        for p0, p1 in ((z0 + 0.12, z0 + 0.85), (z0 + 0.95, z0 + 1.65), (z0 + 1.75, split - 0.1)):
            mb.box('door', a, b, depth - 0.03, depth, p0, p1, skip=('+y',))
    mb.box('door', xm - 0.025, xm + 0.025, depth - 0.04, depth, z0, split, skip=('+y',))
    mb.box('joinery', x0, x1, depth - 0.06, depth, split, split + 0.07, skip=('+y',))  # transom
    for k in range(1, 4):
        bx = x0 + (x1 - x0) * k / 4
        mb.box('joinery', bx - 0.012, bx + 0.012, depth - 0.04, depth, split + 0.07, z1, skip=('+y', '-z', '+z'))
    mb.front_panel('glass', x0, x1, split + 0.07, z1, y=depth - 0.01)
    mb.box('metal', xm + 0.12, xm + 0.18, depth - 0.08, depth - 0.03, z0 + 1.0, z0 + 1.06)  # door knob
    mb.frame('dressed', x0, x1, z0, z1, [(0.0, 0.0), (0.0, 0.08), (0.05, 0.1), (0.22, 0.1), (0.25, 0.06), (0.25, 0.0)])
    hood(mb, (x0 + x1) / 2, z1 + 0.03, x1 - x0 + 0.1, pediment=False)
    mb.box('dressed', x0 - 0.2, x1 + 0.2, -0.38, 0.0, 0.0, z0, skip=('+y',))  # step


def shopfront(mb: MeshBuilder, x0: float, x1: float) -> None:
    """c.1900 timber shopfront: pilasters with consoles, fascia and cornice, panelled stall risers,
    slender mullions, transom lights and a central recessed glazed door with splayed glass returns."""
    top = 3.55
    gy = 0.16                 # glass line behind the pilaster faces
    door_w, lobby = 1.1, 1.1  # recessed lobby depth
    xc = (x0 + x1) / 2
    pil = 0.3
    mb.reveals('ashlar', x0, x1, 0.0, top, gy + 0.02, sill=False)
    # Pilasters and consoles.
    for px0, px1 in ((x0, x0 + pil), (x1 - pil, x1)):
        mb.box('shopfront', px0, px1, -0.12, gy, 0.0, top, skip=('+y',))  # filled back to the glass line
        mb.front_box('shopfront', px0 + 0.06, px1 - 0.06, 0.4, top - 0.2, 0.12, 0.15)
        mb.wedge('shopfront', (px0 + px1) / 2, top - 0.05, top + 0.75, 0.22, 0.26, 0.0, 0.14, 0.3)
    # Fascia with moulded cornice and lead flashing.
    mb.front_box('shopfront', x0 + pil, x1 - pil, top, top + 0.68, 0.0, 0.14)
    mb.front_box('shopfront', x0 + pil + 0.06, x1 - pil - 0.06, top + 0.06, top + 0.62, 0.14, 0.16)
    zc = top + 0.68
    mb.sweep('shopfront', [(x0 - 0.05, 0.0), (x1 + 0.05, 0.0)],
             [(0.0, zc), (0.2, zc), (0.26, zc + 0.06), (0.34, zc + 0.14), (0.0, zc + 0.14)])
    mb.box('metal', x0 - 0.05, x1 + 0.05, -0.36, 0.0, zc + 0.14, zc + 0.17)

    # Plan of the glazing line: left window, left splay, door, right splay, right window.
    dl, dr = xc - door_w / 2, xc + door_w / 2
    sl, sr = dl - 0.75, dr + 0.75      # where the splays meet the front glazing line
    riser, transom = 0.6, 2.85
    for a, b in ((x0 + pil, sl), (sr, x1 - pil)):
        mb.box('shopfront', a, b, gy - 0.04, gy + 0.06, 0.0, riser, skip=('+y',))               # stall riser
        mb.box('shopfront', a + 0.1, b - 0.1, gy - 0.06, gy - 0.04, 0.1, riser - 0.1, skip=('+y',))  # raised panel
        mb.box('shopfront', a, b, gy - 0.06, gy + 0.04, riser, riser + 0.06, skip=('+y',))      # cill
        mb.front_panel('glass', a, b, riser + 0.06, transom, y=gy)
        n = max(1, round((b - a) / 1.0))
        for k in range(1, n):
            mx = a + (b - a) * k / n
            mb.box('shopfront', mx - 0.025, mx + 0.025, gy - 0.05, gy, riser + 0.06, transom, skip=('+y',))
    # Splayed returns into the lobby (glass over stall risers) and the lobby itself.
    for (ax, ay), (bx, by), out in (((sl, gy), (dl, gy + lobby), (1, 0, -1)), ((dr, gy + lobby), (sr, gy), (-1, 0, -1))):
        mb.quad('shopfront', (ax, ay, 0.0), (bx, by, 0.0), (bx, by, riser + 0.06), (ax, ay, riser + 0.06), out)
        mb.quad('glass', (ax, ay, riser + 0.06), (bx, by, riser + 0.06), (bx, by, transom), (ax, ay, transom), out)
    mb.face('dressed', ((sl, gy, 0.01), (sr, gy, 0.01), (dr, gy + lobby, 0.01), (dl, gy + lobby, 0.01)), (0, 0, 1))  # tiled lobby floor
    mb.face('shopfront', ((sl, gy, transom), (sr, gy, transom), (dr, gy + lobby, transom), (dl, gy + lobby, transom)), (0, 0, -1))
    # Glazed door with overlight.
    dy = gy + lobby
    mb.box('shopfront', dl, dl + 0.1, dy - 0.05, dy, 0.0, transom, skip=('+y',))
    mb.box('shopfront', dr - 0.1, dr, dy - 0.05, dy, 0.0, transom, skip=('+y',))
    mb.box('shopfront', dl + 0.1, dr - 0.1, dy - 0.05, dy, 0.0, 0.35, skip=('+y',))
    mb.box('shopfront', dl + 0.1, dr - 0.1, dy - 0.05, dy, 2.2, 2.3, skip=('+y',))
    mb.front_panel('glass', dl + 0.1, dr - 0.1, 0.35, transom, y=dy - 0.01)
    mb.box('metal', dr - 0.3, dr - 0.24, dy - 0.12, dy - 0.05, 0.9, 1.5)  # push bar
    # Transom bar and lights across the full width.
    mb.box('shopfront', x0 + pil, x1 - pil, gy - 0.06, gy + 0.02, transom, transom + 0.08, skip=('+y',))
    mb.front_panel('glass', x0 + pil, x1 - pil, transom + 0.08, top, y=gy)
    lights = max(2, round((x1 - x0 - 2 * pil) / 0.7))
    for k in range(1, lights):
        mx = x0 + pil + (x1 - x0 - 2 * pil) * k / lights
        mb.box('shopfront', mx - 0.02, mx + 0.02, gy - 0.04, gy, transom + 0.08, top, skip=('+y',))


def side_and_rear(mb: MeshBuilder, counts: dict) -> None:
    """Party walls (ashlar) with gable parapets above the roof, and a brick rear elevation."""
    tan = math.tan(ROOF_PITCH)
    ridge_z = Z_ROOF + 0.1 + (RIDGE_Y - PARAPET_T) * tan
    gable_front_y = PARAPET_T + (Z_PARAPET - (Z_ROOF + 0.42)) / tan
    for sx in (-1, 1):
        x = sx * HALF_W
        outline = [(0.0, -FOUNDATION), (DEPTH, -FOUNDATION), (DEPTH, Z_ROOF + 0.42), (RIDGE_Y, ridge_z + 0.32),
                   (gable_front_y, Z_PARAPET), (0.0, Z_PARAPET)]
        mb.face('ashlar', [(x, y, z) for y, z in outline], (sx, 0, 0))
        # Inner faces of the gable parapet above the slates, and its coping.
        xi = sx * (HALF_W - 0.4)
        pts_front = [(PARAPET_T, Z_ROOF + 0.1), (RIDGE_Y, ridge_z)]
        pts_back = [(RIDGE_Y, ridge_z), (DEPTH, Z_ROOF + 0.1)]
        for (ya, za), (yb, zb) in (pts_front, pts_back):
            mb.quad('ashlar', (xi, ya, za), (xi, yb, zb), (xi, yb, zb + 0.32), (xi, ya, za + 0.32), (-sx, 0, 0))
            for (xa, xb) in ((x, xi),):
                lo, hi = min(xa, xb) - 0.03, max(xa, xb) + 0.03
                mb.quad('dressed', (lo, ya, za + 0.32), (hi, ya, za + 0.32), (hi, yb, zb + 0.32), (lo, yb, zb + 0.32),
                        (0, -(zb - za) / max(1e-6, yb - ya) * (1 if yb > ya else -1), 1))
    # Rear elevation: common brick, plain sashes with stone sills and lintels, back door.
    y = DEPTH
    holes = []
    rear = {0: (1.0, 3.2), 1: (5.5, 7.9), 2: (9.6, 11.5), 3: (13.9, 15.4)}
    for floor, (z0, z1) in rear.items():
        for xc in (-5.0, 0.0, 5.0):
            if floor == 0 and xc == 5.0:
                holes.append((4.45, 5.55, 0.1, 2.4))
                mb.reveals('brick', 4.45, 5.55, 0.1, 2.4, 0.25, y=y, inward_y=-1)
                mb.front_panel('door', 4.45, 5.55, 0.1, 2.4, y=y - 0.25, outward_y=1)
                counts['doors'] += 1
                continue
            w = 1.1
            holes.append((xc - w / 2, xc + w / 2, z0, z1))
            mb.reveals('brick', xc - w / 2, xc + w / 2, z0, z1, 0.22, y=y, inward_y=-1, sill=False)
            mb.front_panel('joinery', xc - w / 2, xc + w / 2, z0, z1, y=y - 0.16, outward_y=1)
            mb.front_panel('glass', xc - w / 2 + 0.07, xc + w / 2 - 0.07, z0 + 0.07, z1 - 0.07, y=y - 0.155, outward_y=1)
            mb.box('joinery', xc - w / 2, xc + w / 2, y - 0.17, y - 0.13, (z0 + z1) / 2 - 0.03, (z0 + z1) / 2 + 0.03, skip=('-y',))
            mb.box('dressed', xc - w / 2 - 0.08, xc + w / 2 + 0.08, y - 0.22, y + 0.08, z0 - 0.1, z0, skip=('-y',))
            mb.box('dressed', xc - w / 2 - 0.1, xc + w / 2 + 0.1, y, y + 0.03, z1, z1 + 0.25, skip=('-y',))
            counts['windows'] += 1
    mb.front_wall('brick', -HALF_W, HALF_W, -FOUNDATION, Z_ROOF + 0.1, holes, y=y, outward_y=1)
    mb.box('metal', -HALF_W, HALF_W, y, y + 0.22, Z_ROOF - 0.05, Z_ROOF + 0.12)          # cast-iron gutter
    mb.box('metal', 7.3, 7.42, y + 0.02, y + 0.14, 0.0, Z_ROOF - 0.05)                    # downpipe


def parapet(mb: MeshBuilder, counts: dict) -> None:
    """Balustrade above the pavilions, solid ashlar parapet between, with coping and dies."""
    z0, z1 = Z_ROOF, Z_PARAPET
    t = PARAPET_T
    pav_spans = [(-HALF_W, -4.45), (4.45, HALF_W)]
    # Solid centre parapet.
    mb.box('ashlar', -4.45, 4.45, 0.0, t, z0, z1 - 0.2, skip=('-z',))
    for a, b in pav_spans:
        outer = '-x' if a < 0 else '+x'  # the end against the party wall is covered by the side wall
        mb.box('dressed', a, b, 0.0, t, z0, z0 + 0.25, skip=('-z', outer))           # plinth
        for d in (a, b):
            dx0, dx1 = (d, d + 0.55) if d == a else (d - 0.55, d)
            end = abs(d) == HALF_W
            mb.box('dressed', dx0, dx1, 0.0, t, z0 + 0.25, z1 - 0.2, skip=(outer,) if end else ())
        bx0, bx1 = a + 0.55, b - 0.55
        n = int((bx1 - bx0) / 0.28)
        for k in range(n):
            x = bx0 + (bx1 - bx0) * (k + 0.5) / n
            mb.lathe('dressed', x, t / 2, z0 + 0.25, [(0.07, 0.0), (0.07, 0.05), (0.05, 0.08), (0.09, 0.22), (0.1, 0.3),
                                                     (0.06, 0.45), (0.045, 0.52), (0.06, 0.56), (0.075, 0.6), (0.075, 0.65)],
                     segments=10)
            counts['balusters'] += 1
    mb.box('dressed', -HALF_W - 0.05, HALF_W + 0.05, -0.05, t + 0.05, z1 - 0.2, z1)  # coping / handrail


def roof(mb: MeshBuilder) -> None:
    """Double-pitched Welsh slate roof behind the parapet, lead valley gutter and ridge."""
    tan = math.tan(ROOF_PITCH)
    zb = Z_ROOF + 0.1
    ridge_z = zb + (RIDGE_Y - PARAPET_T) * tan
    xi = HALF_W - 0.4
    mb.quad('slate', (-xi, PARAPET_T + 0.35, zb + 0.35 * tan), (xi, PARAPET_T + 0.35, zb + 0.35 * tan),
            (xi, RIDGE_Y, ridge_z), (-xi, RIDGE_Y, ridge_z), (0, -1, 1))
    mb.quad('slate', (-xi, RIDGE_Y, ridge_z), (xi, RIDGE_Y, ridge_z), (xi, DEPTH + 0.15, zb - 0.1), (-xi, DEPTH + 0.15, zb - 0.1),
            (0, 1, 1))
    # Lead-lined parapet gutter and ridge roll.
    mb.box('metal', -xi, xi, PARAPET_T, PARAPET_T + 0.35, Z_ROOF, zb, skip=('-z',))
    mb.quad('metal', (-xi, PARAPET_T + 0.35, zb), (xi, PARAPET_T + 0.35, zb), (xi, PARAPET_T + 0.35, zb + 0.35 * tan),
            (-xi, PARAPET_T + 0.35, zb + 0.35 * tan), (0, -1, 0))
    mb.box('metal', -xi, xi, RIDGE_Y - 0.12, RIDGE_Y + 0.12, ridge_z - 0.05, ridge_z + 0.1, skip=('-z',))


def chimney(mb: MeshBuilder, sx: int) -> int:
    """Brick ridge stack on the party wall with stone cap and terracotta pots."""
    tan = math.tan(ROOF_PITCH)
    ridge_z = Z_ROOF + 0.1 + (RIDGE_Y - PARAPET_T) * tan
    x0, x1 = sorted((sx * (HALF_W - 0.95), sx * (HALF_W + 0.05)))
    y0, y1 = RIDGE_Y - 1.4, RIDGE_Y + 1.4
    z0, z1 = ridge_z - 1.2, ridge_z + 2.1
    mb.box('brick', x0, x1, y0, y1, z0, z1, skip=('-z',))
    mb.box('dressed', x0 - 0.08, x1 + 0.08, y0 - 0.08, y1 + 0.08, z1, z1 + 0.18)
    xc = (x0 + x1) / 2
    pots = 4
    for k in range(pots):
        y = y0 + 0.35 + (y1 - y0 - 0.7) * k / (pots - 1)
        mb.lathe('brick', xc, y, z1 + 0.18, [(0.17, 0.0), (0.17, 0.08), (0.13, 0.12), (0.12, 0.55), (0.15, 0.62),
                                             (0.15, 0.7)], segments=12, caps=False)
        mb.lathe('metal', xc, y, z1 + 0.18, [(0.1, 0.69), (0.1, 0.7)], segments=12, caps=True)  # dark flue
    return pots


# ----------------------------------------------------------------------------- staging
CAMERAS = {
    # name: (location, target, lens mm)
    'full': ((-17.0, -27.0, 7.5), (0.6, 4.0, 10.0), 32),
    'closeup_pavilion': ((-10.8, -6.2, 7.0), (-5.4, 0.0, 8.4), 38),
    'closeup_shopfront': ((-1.0, -7.5, 1.7), (-1.5, 0.5, 2.2), 28),
    'viewport': ((15.0, -24.0, 13.0), (0.0, 5.0, 9.0), 35),
}
