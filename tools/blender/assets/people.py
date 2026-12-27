"""Ten adult townspeople on one shared rig, with everyday clips. All are grown adults, 1.60 to 1.86 m tall in the game.

Each figure is built three times: full detail, mid, and a plain far silhouette (one per build). Bones match
character.py, plus a phone that is scaled to nothing except in the clips that use it.
"""
from __future__ import annotations

import math

import bpy

from assets.character import BONES as BODY
from tyne_bpy.rigged import Animator, Skin, armature

SKIN, HAIR, TOP, TRIM, SHIRT, LEGS, SHOE, SOLE, BAG, STRAP, HAT, DARK, LIPS, LIGHT = range(14)
DEFAULT = ['c98f6b', '33241b', '6d6a4a', '4c4a35', 'd9d5c9', '2f3d50', '4a3626', 'cfc9bb', '3f5058', '2a353a', '8a3b32', '1c1512', 'a8705a', 'e6e6e2', '888888', '888888']
BONES = {**BODY, 'phone': ((0.266, 0.05, 0.83), (0.266, 0.05, 0.75), 'fore.R')}
H, SP, CH, HD = ({b: 1.0} for b in ('hips', 'spine', 'chest', 'head'))

# build: shoulders, chest depth, waist, hips, limb thickness; then clothing.
PEOPLE = {
    'man_jacket': dict(b=(1.0, 1.0, 1.0, 1.0, 1.0), top='jacket', hair='short', legs='jeans'),
    'man_coat': dict(b=(1.02, 1.06, 1.06, 1.02, 1.02), top='coat', hair='receding', legs='trousers', glasses=True, scarf=True),
    'man_hoodie': dict(b=(1.0, 0.98, 0.95, 0.98, 0.96), top='hoodie', hair='crop', legs='slim', bag='backpack', beard=True),
    'man_stout': dict(b=(1.08, 1.22, 1.28, 1.14, 1.12), top='jumper', hair='short', legs='trousers', beard=True, collar=True),
    'man_tee': dict(b=(1.04, 1.0, 0.92, 0.95, 1.02), top='tee', hair='curly', legs='jeans', cap=True),
    'woman_coat': dict(b=(0.9, 0.94, 0.86, 1.0, 0.9), top='coat', hair='long', legs='slim', bag='shoulder', bust=True),
    'woman_jacket': dict(b=(0.89, 0.92, 0.86, 1.02, 0.9), top='jacket', hair='bob', legs='jeans', bust=True, glasses=True),
    'woman_skirt': dict(b=(0.88, 0.92, 0.84, 1.03, 0.88), top='jumper', hair='bun', legs='skirt', bag='tote', bust=True, scarf=True),
    'woman_puffer': dict(b=(0.96, 1.12, 1.08, 1.04, 0.95), top='puffer', hair='long', legs='slim', beanie=True, bust=True),
    'woman_wide': dict(b=(0.9, 0.96, 0.92, 1.08, 0.96), top='tee', hair='afro', legs='wide', bag='shoulder', bust=True),
}


def body(name: str, lod: int) -> Skin:
    o = PEOPLE[name]
    sh, dp, wa, hi, li = o['b']
    s, top, woman = Skin(DEFAULT, lod), o['top'], bool(o.get('bust'))
    loft = lambda rings, seg=12, a=True, b=True, detail=False, weight=None: s.tube(rings, seg, (a, b), (0, 0, 1), weight, detail)
    thick = {'puffer': 1.1, 'coat': 1.05, 'jacket': 1.03, 'hoodie': 1.03}.get(top, 0.97)
    bust = 0.02 if woman else 0.0
    # --- trunk ---
    hem = {'coat': None, 'jacket': 0.865, 'hoodie': 0.88, 'puffer': 0.85, 'jumper': 0.875, 'tee': 0.86}[top]
    W, D = 0.178 * thick, 0.127 * thick
    loft([((0, 0, 0.86), 0.148 * hi, 0.108 * hi, LEGS, H), ((0, 0, 0.93), 0.168 * hi, 0.12 * hi, LEGS, H), ((0, 0, 1.0), 0.16 * hi * min(1, wa + 0.08), 0.115 * dp, LEGS, H)], 16)
    if top == 'coat':
        def split(p, w):  # the skirt of the coat follows both thighs a little
            k = max(0.0, min(1.0, (0.95 - p.z) / 0.35)) * 0.62
            side = max(0.0, min(1.0, 0.5 + p.x * 4.5))
            return {'hips': 1 - k, 'thigh.R': k * side, 'thigh.L': k * (1 - side)}
        loft([((0, 0.0, 0.56), 0.225 * hi, 0.165 * hi, TRIM, H), ((0, 0, 0.575), 0.226 * hi, 0.166 * hi, TOP, H), ((0, 0, 0.75), 0.208 * hi, 0.152 * hi, TOP, H), ((0, 0, 0.92), 0.19 * hi, 0.138 * hi, TOP, H), ((0, 0, 1.0), W * (wa + hi) / 2, D * dp, TOP, H)], 18, True, False, weight=split)
    else:
        loft([((0, 0, hem), W * hi * 1.06, D * hi * 1.06, TRIM, H), ((0, 0, hem + 0.03), W * hi * 1.06, D * hi * 1.06, TOP, H), ((0, 0, 0.94), W * hi * 1.04, D * hi * 1.04, TOP, H), ((0, 0, 1.01), W * (wa + hi) / 2 * 1.01, D * (dp + wa) / 2, TOP, H)], 16, True, False)
    loft([((0, 0, 1.0), W * (wa + hi) / 2, D * (dp + wa) / 2, TOP, {'hips': 0.8, 'spine': 0.2}), ((0, 0, 1.08), W * 0.97 * wa, D * wa, TOP, {'hips': 0.5, 'spine': 0.5}), ((0, 0.005, 1.18), W * (0.98 + wa) / 2, D * (dp + wa) / 2, TOP, SP),
          ((0, 0.01 + bust, 1.29), W * 1.08 * (sh + 0.05), D * 1.04 * dp + bust * 0.7, TOP, {'spine': 0.3, 'chest': 0.7}), ((0, 0.006 + bust * 0.4, 1.385), W * 1.13 * sh, D * 1.0 * dp, TOP, CH),
          ((0, 0, 1.445), 0.18 * sh * thick, 0.105 * thick, TOP, CH), ((0, 0, 1.485), 0.108, 0.08, TOP, CH), ((0, 0.004, 1.505), 0.07, 0.066, TRIM, CH)], 18, False, True)
    if top == 'puffer':  # quilted rolls
        for z, w in ((0.97, H), (1.06, SP), (1.15, SP), (1.24, SP), (1.33, CH)):
            k = {0.97: hi, 1.06: wa, 1.15: wa}.get(z, sh * 1.06)
            loft([((0, 0.008, z - 0.036), W * k * 0.99, D * dp * 0.99, TOP, w), ((0, 0.008, z), W * k * 1.09, D * dp * 1.12, TOP, w), ((0, 0.008, z + 0.036), W * k * 0.99, D * dp * 0.99, TOP, w)], 16, False, False, True)
    if top in ('jacket', 'coat', 'puffer'):
        front = D * dp + bust
        loft([((0, front * 0.98, 1.0), 0.009, 0.009, TRIM, SP), ((0, front * 1.0, 1.15), 0.009, 0.009, TRIM, SP), ((0, front * 1.06, 1.3), 0.009, 0.01, TRIM, CH)], 6, detail=True)
        loft([((0, front * 0.98, 1.31), 0.022, 0.012, SHIRT, CH), ((0, front * 0.82, 1.42), 0.05, 0.02, SHIRT, CH), ((0, 0.052, 1.5), 0.04, 0.024, SHIRT, CH)], 8)
        for x in (-1, 1):  # lapels and pockets
            loft([((x * 0.03, front * 1.0, 1.31), 0.014, 0.01, TRIM, CH), ((x * 0.062, front * 0.88, 1.42), 0.024, 0.014, TRIM, CH), ((x * 0.06, 0.045, 1.505), 0.03, 0.026, TRIM, CH)], 6, detail=True)
            loft([((x * 0.1 * hi, D * hi * 0.86, 1.0), 0.04, 0.018, TRIM, H), ((x * 0.105 * hi, D * hi * 0.84, 1.018), 0.042, 0.018, TRIM, H)], 8, detail=True)
    if top == 'hoodie':
        loft([((0, -0.07, 1.38), 0.075, 0.03, TOP, CH), ((0, -0.088, 1.44), 0.105, 0.052, TOP, CH), ((0, -0.06, 1.51), 0.1, 0.06, TOP, CH), ((0, -0.03, 1.545), 0.078, 0.05, TRIM, CH)], 12)
        loft([((0, D * dp * 0.96, 1.0), 0.09, 0.02, TRIM, SP), ((0, D * dp * 0.99, 1.09), 0.07, 0.018, TRIM, SP)], 10, detail=True)
        for x in (-0.025, 0.025):
            loft([((x, D * dp * 1.06, 1.32), 0.004, 0.004, LIGHT, CH), ((x * 1.3, 0.085, 1.46), 0.004, 0.004, LIGHT, CH)], 5, detail=True)
    if o.get('collar'):
        loft([((0, 0.004, 1.49), 0.076, 0.072, SHIRT, CH), ((0, 0.006, 1.528), 0.066, 0.066, SHIRT, CH)], 12)
    if o.get('scarf'):
        loft([((0, 0.004, 1.47), 0.098, 0.09, HAT, CH), ((0, 0.01, 1.5), 0.104, 0.1, HAT, CH), ((0, 0.01, 1.535), 0.09, 0.088, HAT, {'chest': 0.6, 'head': 0.4})], 12)
        loft([((0.045, 0.142 * dp + bust, 1.24), 0.036, 0.012, HAT, CH), ((0.042, 0.135 * dp + bust, 1.36), 0.036, 0.016, HAT, CH), ((0.03, 0.09, 1.49), 0.036, 0.02, HAT, CH)], 8)
    # --- head ---
    loft([((0, 0, 1.46), 0.052, 0.054, SKIN, CH), ((0, 0.005, 1.56), 0.046 if woman else 0.052, 0.052, SKIN, HD)], 10, False, False)
    jaw = 0.9 if woman else 1.0
    loft([((0, 0.036, 1.538), 0.022 * jaw, 0.03, SKIN, HD), ((0, 0.031, 1.552), 0.042 * jaw, 0.054, SKIN, HD), ((0, 0.02, 1.585), 0.057 * jaw, 0.073, SKIN, HD), ((0, 0.012, 1.62), 0.066 * (jaw + 1) / 2, 0.085, SKIN, HD), ((0, 0.005, 1.665), 0.073, 0.092, SKIN, HD),
          ((0, 0, 1.71), 0.075, 0.092, SKIN, HD), ((0, -0.002, 1.75), 0.063, 0.078, SKIN, HD), ((0, -0.005, 1.775), 0.03, 0.04, SKIN, HD)], 14)
    loft([((0, 0.1, 1.622), 0.012, 0.015, SKIN, HD), ((0, 0.094, 1.665), 0.008, 0.01, SKIN, HD)], 6, detail=True)
    loft([((0, 0.0975, 1.588), 0.021, 0.006, LIPS, HD), ((0, 0.0995, 1.595), 0.021, 0.006, LIPS, HD)], 6, detail=True)
    for x in (-1, 1):
        loft([((x * 0.074, -0.004, 1.628), 0.008, 0.014, SKIN, HD), ((x * 0.079, -0.008, 1.655), 0.01, 0.02, SKIN, HD), ((x * 0.076, -0.01, 1.68), 0.008, 0.014, SKIN, HD)], 6, detail=True)
        loft([((x * 0.029, 0.088, 1.69), 0.018, 0.006, HAIR, HD), ((x * 0.029, 0.087, 1.695), 0.017, 0.005, HAIR, HD)], 6, detail=True)
        loft([((x * 0.028, 0.0855, 1.667), 0.013, 0.006, LIGHT, HD), ((x * 0.028, 0.0855, 1.68), 0.013, 0.006, LIGHT, HD)], 6, detail=True)
        loft([((x * 0.028, 0.0895, 1.668), 0.007, 0.005, DARK, HD), ((x * 0.028, 0.0895, 1.68), 0.007, 0.005, DARK, HD)], 6, detail=True)
        if o.get('glasses'):
            for z in (1.657, 1.69):  # thin frames, no lenses
                s.tube([((x * 0.006, 0.101, z), 0.0025, 0.0025, DARK, HD), ((x * 0.03, 0.102, z), 0.0025, 0.0025, DARK, HD), ((x * 0.056, 0.092, z), 0.0025, 0.0025, DARK, HD)], 5, detail=True)
            s.tube([((x * 0.055, 0.094, 1.675), 0.003, 0.003, DARK, HD), ((x * 0.078, -0.01, 1.675), 0.003, 0.003, DARK, HD)], 5, detail=True)
    if o.get('beard'):
        loft([((0, 0.04, 1.53), 0.03, 0.036, HAIR, HD), ((0, 0.034, 1.548), 0.05, 0.06, HAIR, HD), ((0, 0.022, 1.58), 0.063, 0.0775, HAIR, HD), ((0, 0.008, 1.607), 0.068, 0.072, HAIR, HD)], 14, True, False)
    # --- hair and hats ---
    hair, hat = o['hair'], o.get('beanie') or o.get('cap')
    shell = lambda k, top_z=1.8: loft([((0, -0.045, 1.585), 0.062, 0.05, HAIR, HD), ((0, -0.03, 1.64), 0.082 * k, 0.078 * k, HAIR, HD), ((0, -0.018, 1.7), 0.085 * k, 0.092 * k, HAIR, HD), ((0, -0.004, 1.745), 0.08 * k, 0.098 * k, HAIR, HD), ((0, 0, 1.785 * (top_z / 1.8)), 0.058 * k, 0.074 * k, HAIR, HD), ((0, -0.004, top_z), 0.02, 0.028, HAIR, HD)], 14)
    if hair == 'receding':
        loft([((0, -0.05, 1.58), 0.062, 0.045, HAIR, HD), ((0, -0.036, 1.64), 0.082, 0.07, HAIR, HD), ((0, -0.034, 1.7), 0.083, 0.076, HAIR, HD), ((0, -0.034, 1.745), 0.068, 0.062, HAIR, HD), ((0, -0.03, 1.765), 0.04, 0.036, HAIR, HD)], 14)
    elif hair == 'afro':
        loft([((0, -0.04, 1.58), 0.075, 0.06, HAIR, HD), ((0, -0.03, 1.64), 0.1, 0.095, HAIR, HD), ((0, -0.02, 1.72), 0.112, 0.114, HAIR, HD), ((0, -0.01, 1.785), 0.098, 0.106, HAIR, HD), ((0, -0.005, 1.83), 0.06, 0.066, HAIR, HD), ((0, -0.005, 1.845), 0.025, 0.03, HAIR, HD)], 14)
    elif hair == 'curly':
        shell(1.1, 1.815)
    elif hair == 'crop':
        shell(0.965, 1.788)
    elif hair != 'none' and not o.get('beanie'):
        shell(1.03 if woman else 1.0)
    if hair in ('long', 'bob'):
        end, k = (1.36, 1.0) if hair == 'long' else (1.54, 1.04)
        loft([((0, -0.085, end), 0.06, 0.018, HAIR, {'chest': 0.7, 'head': 0.3} if hair == 'long' else HD), ((0, -0.075, end + 0.05), 0.088 * k, 0.036, HAIR, {'chest': 0.5, 'head': 0.5} if hair == 'long' else HD), ((0, -0.056, 1.6), 0.09 * k, 0.05, HAIR, HD), ((0, -0.035, 1.68), 0.088 * k, 0.07, HAIR, HD), ((0, -0.02, 1.74), 0.07, 0.07, HAIR, HD)], 12)
        for x in (-1, 1):  # sides framing the face
            loft([((x * 0.072, 0.022, end + 0.07), 0.012, 0.026, HAIR, HD), ((x * 0.078, 0.03, 1.62), 0.014, 0.036, HAIR, HD), ((x * 0.07, 0.036, 1.71), 0.014, 0.04, HAIR, HD), ((x * 0.045, 0.045, 1.755), 0.018, 0.034, HAIR, HD)], 8)
    if hair == 'bun':
        loft([((0, -0.09, 1.725), 0.02, 0.02, HAIR, HD), ((0, -0.105, 1.75), 0.046, 0.044, HAIR, HD), ((0, -0.108, 1.785), 0.05, 0.048, HAIR, HD), ((0, -0.1, 1.82), 0.03, 0.03, HAIR, HD)], 10)
    if o.get('beanie'):
        loft([((0, -0.006, 1.69), 0.089, 0.105, HAT, HD), ((0, -0.008, 1.725), 0.091, 0.107, HAT, HD), ((0, -0.01, 1.73), 0.084, 0.1, HAT, HD), ((0, -0.014, 1.785), 0.072, 0.086, HAT, HD), ((0, -0.02, 1.825), 0.04, 0.05, HAT, HD), ((0, -0.022, 1.835), 0.012, 0.014, HAT, HD)], 14)
    if o.get('cap'):
        loft([((0, -0.004, 1.72), 0.092, 0.106, HAT, HD), ((0, -0.006, 1.765), 0.086, 0.1, HAT, HD), ((0, -0.01, 1.805), 0.056, 0.066, HAT, HD), ((0, -0.01, 1.822), 0.014, 0.016, HAT, HD)], 14)
        loft([((0, 0.13, 1.712), 0.062, 0.058, HAT, HD), ((0, 0.125, 1.724), 0.066, 0.062, HAT, HD)], 12)
    del hat
    # --- arms, hands ---
    ax = 0.2 * (sh - 1)
    arm_k = li * (1.22 if top == 'puffer' else 1.06 if top in ('coat', 'jacket', 'hoodie') else 0.95)
    for side, q in (('L', -1), ('R', 1)):
        T, S, F, A, E = (f'{n}.{side}' for n in ('thigh', 'shin', 'foot', 'arm', 'fore'))
        X = lambda x: q * (x + ax)
        low = SKIN if top == 'tee' else TOP
        loft([((X(0.265), 0.028, 0.905), 0.03 * arm_k, 0.034 * arm_k, SKIN if top == 'tee' else TRIM, {E: 1}), ((X(0.263), 0.026, 0.935), 0.036 * arm_k if low == TOP else 0.026, 0.04 * arm_k if low == TOP else 0.03, low, {E: 1}),
              ((X(0.258), 0.016, 1.02), 0.04 * arm_k if low == TOP else 0.036 * li, 0.045 * arm_k if low == TOP else 0.04 * li, low, {E: 1}), ((X(0.246), 0.002, 1.15), 0.043 * arm_k if low == TOP else 0.037 * li, 0.05 * arm_k if low == TOP else 0.042 * li, low, {A: 0.35, E: 0.65}),
              ((X(0.238), 0, 1.2), 0.046 * arm_k, 0.052 * arm_k, TOP, {A: 0.85, E: 0.15}), ((X(0.213), 0, 1.33), 0.052 * arm_k, 0.058 * arm_k, TOP, {A: 1}),
              ((X(0.188), 0, 1.415), 0.057 * arm_k, 0.062 * arm_k, TOP, {'chest': 0.25, A: 0.75}), ((X(0.15), 0, 1.462), 0.044 * thick, 0.055 * thick, TOP, {'chest': 0.65, A: 0.35})], 10)
        hk = 0.9 if woman else 1.0
        loft([((X(0.262), 0.046, 0.755), 0.008 * hk, 0.018 * hk, SKIN, {E: 1}), ((X(0.264), 0.042, 0.8), 0.015 * hk, 0.033 * hk, SKIN, {E: 1}), ((X(0.266), 0.036, 0.86), 0.02 * hk, 0.04 * hk, SKIN, {E: 1}), ((X(0.265), 0.03, 0.925), 0.021 * hk, 0.026 * hk, SKIN, {E: 1})], 8)
        s.tube([((X(0.256), 0.066, 0.885), 0.011 * hk, 0.012 * hk, SKIN, {E: 1}), ((X(0.248), 0.086, 0.84), 0.009 * hk, 0.01 * hk, SKIN, {E: 1})], 6, detail=True)  # thumb
        # --- legs, shoes ---
        x, kind = 0.095 * (0.6 + 0.4 * hi), o['legs']
        a, b, c = {'jeans': (1.0, 1.0, 1.0), 'trousers': (1.03, 1.08, 1.12), 'slim': (0.95, 0.84, 0.74), 'wide': (1.08, 1.32, 1.6), 'skirt': (0.7, 0.74, 0.7)}[kind]
        tight = DARK if kind == 'skirt' else LEGS
        loft([((q * 0.1, -0.02, 0.075), 0.056 * c * li, 0.062 * c * li, tight, {S: 1}), ((q * 0.1, -0.018, 0.13), 0.053 * c * li, 0.058 * c * li, tight, {S: 1}), ((q * 0.1, -0.008, 0.34), 0.057 * b * li, 0.064 * b * li, tight, {S: 1}),
              ((q * 0.1, 0.01, 0.48), 0.06 * b * li, 0.066 * b * li, tight, {T: 0.25, S: 0.75}), ((q * 0.1, 0.01, 0.54), 0.063 * b * li, 0.069 * b * li, tight, {T: 0.8, S: 0.2}), ((q * x, 0.006, 0.68), 0.078 * a * li, 0.086 * a * li, tight, {T: 1}),
              ((q * x, 0, 0.84), 0.09 * a * hi, 0.1 * a * hi, tight, {'hips': 0.15, T: 0.85}), ((q * 0.08, 0, 0.93), 0.086 * hi, 0.104 * hi, tight, {'hips': 0.6, T: 0.4})], 12)
        sk = 0.92 if woman else 1.0
        loft([((q * 0.1, 0.035, 0.0), 0.049 * sk, 0.134 * sk, SOLE, {F: 1}), ((q * 0.1, 0.035, 0.026), 0.051 * sk, 0.137 * sk, SHOE, {F: 1}), ((q * 0.1, 0.03, 0.06), 0.046 * sk, 0.12 * sk, SHOE, {F: 1}),
              ((q * 0.1, -0.012, 0.1), 0.042 * sk, 0.066 * sk, SHOE, {F: 0.7, S: 0.3}), ((q * 0.1, -0.02, 0.13), 0.036, 0.044, SHOE, {S: 1})], 12)
    if o['legs'] == 'skirt':
        def drape(p, w):
            k = max(0.0, min(1.0, (0.95 - p.z) / 0.3)) * 0.92
            side = max(0.0, min(1.0, 0.5 + p.x * 5))
            return {'hips': 1 - k, 'thigh.R': k * side, 'thigh.L': k * (1 - side)}
        loft([((0, 0, 0.47), 0.225, 0.175, LEGS, H), ((0, 0, 0.6), 0.21, 0.16, LEGS, H), ((0, 0, 0.8), 0.188, 0.138, LEGS, H), ((0, 0, 0.96), 0.165, 0.12, LEGS, H)], 16, weight=drape)
    # --- bags ---
    if o.get('bag') == 'backpack':
        loft([((0, -0.175, 1.03), 0.125, 0.05, BAG, SP), ((0, -0.18, 1.06), 0.14, 0.066, BAG, SP), ((0, -0.186, 1.2), 0.143, 0.072, BAG, {'spine': 0.5, 'chest': 0.5}), ((0, -0.18, 1.36), 0.13, 0.062, BAG, CH), ((0, -0.165, 1.42), 0.1, 0.045, BAG, CH), ((0, -0.158, 1.44), 0.05, 0.03, BAG, CH)], 14)
        for x in (-1, 1):
            loft([((x * 0.1, 0.108, 1.17), 0.018, 0.02, STRAP, SP), ((x * 0.105, 0.125, 1.3), 0.019, 0.018, STRAP, CH), ((x * 0.105, 0.1, 1.42), 0.02, 0.02, STRAP, CH), ((x * 0.1, 0.02, 1.478), 0.02, 0.04, STRAP, CH)], 8)
            loft([((x * 0.095, -0.1, 1.43), 0.02, 0.02, STRAP, CH), ((x * 0.1, 0.0, 1.482), 0.02, 0.05, STRAP, CH)], 8, detail=True)
    if o.get('bag') in ('shoulder', 'tote'):
        tote = o['bag'] == 'tote'
        z0, z1, bx = (0.72, 1.02, 0.262) if tote else (0.86, 1.06, 0.225 * max(1, hi))
        loft([((-bx, -0.03, z0), 0.04, 0.15 if tote else 0.12, BAG, {'hips': 1}), ((-bx, -0.03, z0 + 0.03), 0.05, 0.16 if tote else 0.13, BAG, {'hips': 1}), ((-bx, -0.03, z1 - 0.03), 0.045, 0.16 if tote else 0.13, BAG, {'hips': 0.8, 'spine': 0.2}), ((-bx, -0.03, z1), 0.02, 0.155 if tote else 0.125, STRAP, {'hips': 0.8, 'spine': 0.2})], 10)
        far = -0.16 if tote else 0.1  # the strap crosses the chest, or hangs from the near shoulder
        for y, d in ((0.09, D * dp * 1.04 + bust + 0.024), (-0.13, -(D * dp) - 0.024)):
            s.tube([((-bx + 0.01, y * 0.8, z1 - 0.02), 0.016, 0.006, STRAP, {'hips': 0.8, 'spine': 0.2}), (((far - bx) / 2, d, 1.24), 0.016, 0.006, STRAP, SP), ((far * 0.95, d * 0.93, 1.4), 0.016, 0.006, STRAP, CH), ((far, 0.0, 1.5 if not tote else 1.49), 0.016, 0.008, STRAP, CH)], 6)
    if lod < 2:
        s.tube([((0.266, 0.075, 0.745), 0.036, 0.0045, DARK, {'phone': 1}), ((0.266, 0.075, 0.89), 0.036, 0.0045, DARK, {'phone': 1})], 4, axis=(0, 0, 1))
    return s


def build(coll) -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    rig, out = armature('people', BONES, coll), []
    for name in PEOPLE:
        for lod, suffix in ((0, ''), (1, '_mid')):
            out.append(body(name, lod).object(name + suffix, coll, rig))
    for name, src in (('far_man', 'man_jacket'), ('far_woman', 'woman_coat')):
        out.append(body(src, 2).object(name, coll, rig))
    return rig, out


SIT_DROP = 0.36  # hip drop from standing; the seat of the game's bench is 0.47 m high


def animate(rig) -> None:
    a = Animator(rig)
    p, sides = a.pose, (('L', -1), ('R', 1))
    ease = lambda t: t * t * (3 - 2 * t)

    def hide() -> None:
        a.size('phone', 0.001)

    def stand(t: float, sway: float = 1.0) -> None:
        hide()
        for side, q in sides:
            p(f'thigh.{side}', 0.02, q * -0.035 + 0.012 * sway * math.sin(t))
            p(f'shin.{side}', -0.05)
            p(f'foot.{side}', 0.03, -0.012 * sway * math.sin(t))
            p(f'arm.{side}', 0.02 * math.sin(t), q * -0.07)
            p(f'fore.{side}', 0.2)
        p('hips', 0, 0.012 * sway * math.sin(t))
        p('chest', 0.012 * math.sin(2 * t), -0.01 * sway * math.sin(t))
        p('head', -0.01 * math.sin(2 * t))
        a.move('hips', 0.012 * sway * math.sin(t))

    def gait(t: float, stride: float, knee: float, arm: float, elbow: float, lean: float, bob: float) -> None:
        hide()
        for side, off in (('L', 0.0), ('R', math.pi)):
            u = t + off
            hip = stride * math.sin(u) + stride * 0.12
            fold = knee * max(0.0, math.sin(u + math.pi / 2 + 0.35)) ** 1.5 + 0.08
            p(f'thigh.{side}', hip)
            p(f'shin.{side}', -fold)
            p(f'foot.{side}', -hip * 0.35 + fold * 0.3 - 0.12 * max(0.0, -math.sin(u)))
            p(f'arm.{side}', -arm * math.sin(u), 0.05 if side == 'L' else -0.05)
            p(f'fore.{side}', elbow + 0.18 * arm * max(0.0, -math.sin(u)))
        p('hips', -lean * 0.4, 0, 0.09 * math.sin(t))
        p('spine', -lean * 0.4, 0, -0.08 * math.sin(t))
        p('chest', -lean * 0.2, 0, -0.08 * math.sin(t))
        p('head', lean * 0.7, 0, 0.06 * math.sin(t))
        a.move('hips', 0, 0, bob * math.cos(2 * t) - bob)

    def hold_phone(k: float = 1.0) -> None:
        p('arm.R', 0.42 * k, 0.16 * k)
        p('fore.R', 0.2 + 1.45 * k, 0, 0.35 * k)
        p('head', -0.36 * k)
        a.size('phone', max(0.001, k))

    def seated(t: float) -> None:
        hide()
        a.move('hips', 0, 0, -SIT_DROP)
        for side, q in sides:
            p(f'thigh.{side}', 1.4, 0, q * -0.1)
            p(f'shin.{side}', -1.42)
            p(f'foot.{side}', 0.02)
            p(f'arm.{side}', 0.36, q * 0.02)
            p(f'fore.{side}', 0.8, 0, q * 0.28)
        p('spine', 0.1)
        p('chest', 0.02 + 0.012 * math.sin(2 * t))
        p('head', -0.08, 0, 0.04 * math.sin(t))

    a.clip('idle', 120, 10, stand)
    a.clip('walk', 32, 2, lambda t: gait(t, 0.42, 0.52, 0.36, 0.22, 0.05, 0.012))
    a.clip('jog', 22, 1, lambda t: gait(t, 0.62, 1.35, 0.62, 1.4, 0.16, 0.03))

    def walk_phone(t):
        gait(t, 0.4, 0.52, 0.3, 0.22, 0.05, 0.012)
        hold_phone()
    a.clip('walk_phone', 32, 2, walk_phone)

    def walk_lead(t):
        gait(t, 0.4, 0.52, 0.3, 0.22, 0.05, 0.012)
        p('arm.R', 0.34 + 0.05 * math.sin(2 * t), -0.1)
        p('fore.R', 0.5)
    a.clip('walk_lead', 32, 2, walk_lead)

    def lead(t):
        stand(t)
        p('arm.R', 0.32, -0.1)
        p('fore.R', 0.5)
        p('head', -0.28 + 0.05 * math.sin(t), 0, -0.3 + 0.12 * math.sin(t))
    a.clip('lead', 120, 10, lead)

    def talk(t):
        stand(t, 1.4)
        beat = 0.5 + 0.5 * math.sin(3 * t)
        p('arm.R', 0.3 + 0.18 * beat, 0.02)
        p('fore.R', 1.1 + 0.4 * math.sin(3 * t + 0.6), 0, 0.3 * math.sin(2 * t))
        p('arm.L', 0.16 + 0.14 * max(0, math.sin(2 * t)), 0.02)
        p('fore.L', 0.75 + 0.45 * max(0, math.sin(2 * t + 0.4)), 0, -0.2)
        p('head', -0.04 + 0.05 * math.sin(3 * t), 0.04 * math.sin(t), 0.12 * math.sin(t))
        p('chest', 0.0, 0, 0.06 * math.sin(t))
    a.clip('talk', 108, 6, talk)

    def listen(t):
        stand(t, 1.2)
        for side, q in sides:  # arms loosely folded
            p(f'arm.{side}', 0.34, q * 0.1)
            p(f'fore.{side}', 1.35, 0, q * 0.95)
        p('head', -0.05 - 0.07 * max(0, math.sin(3 * t)) ** 3, 0.05 * math.sin(t), 0.06 * math.sin(t))
    a.clip('listen', 132, 6, listen)

    def look(t):
        stand(t)
        turn = math.sin(t) * (1 - 0.25 * math.cos(2 * t))
        p('head', 0.1 + 0.06 * math.sin(2 * t), 0, 0.75 * turn)
        p('chest', 0.01, 0, 0.22 * turn)
    a.clip('look', 180, 10, look)

    def phone(t):
        stand(t)
        hold_phone()
        p('fore.R', 1.65 + 0.03 * math.sin(4 * t), 0, 0.35)
    a.clip('phone', 120, 6, phone)

    def photo(t):
        stand(t, 0.4)
        for side, q in sides:
            p(f'arm.{side}', 1.05, q * 0.22)
            p(f'fore.{side}', 1.0, 0, q * 0.55)
        p('head', 0.06)
        a.size('phone', 1)
    a.clip('photo', 90, 10, photo)

    def rail(t):
        stand(t, 0.6)
        for side, q in sides:
            p(f'arm.{side}', 0.86, q * -0.06)
            p(f'fore.{side}', 0.72, 0, q * 0.25)
        p('spine', -0.09)
        p('head', 0.06, 0, 0.35 * math.sin(t))
    a.clip('rail', 180, 10, rail)

    a.clip('sit', 120, 10, seated)

    def sit_phone(t):
        seated(t)
        p('arm.R', 0.5, 0.12)
        p('fore.R', 1.35 + 0.03 * math.sin(4 * t), 0, 0.4)
        p('head', -0.38)
        a.size('phone', 1)
    a.clip('sit_phone', 120, 6, sit_phone)

    def sit_talk(t):
        seated(t)
        p('arm.R', 0.42 + 0.12 * math.sin(3 * t))
        p('fore.R', 1.15 + 0.3 * math.sin(3 * t + 0.6), 0, 0.3)
        p('head', -0.03 + 0.05 * math.sin(3 * t), 0, 0.1 * math.sin(t))
    a.clip('sit_talk', 108, 6, sit_talk)

    def between(u: float) -> None:
        """Standing (0) to seated (1): lean forward first, then lower."""
        k, tip = ease(u), math.sin(math.pi * min(1, u * 1.05)) * 0.55
        hide()
        a.move('hips', 0, 0, -SIT_DROP * k)
        for side, q in sides:
            p(f'thigh.{side}', 0.02 + 1.38 * k + tip * 0.5, 0, q * -0.1 * k)
            p(f'shin.{side}', -0.05 - 1.37 * k)
            p(f'foot.{side}', 0.03)
            p(f'arm.{side}', 0.36 * k + tip * 0.5, q * (0.09 * k - 0.07))
            p(f'fore.{side}', 0.2 + 0.6 * k, 0, q * 0.28 * k)
        p('hips', -tip * 0.5)
        p('spine', 0.1 * k - tip * 0.6)
        p('chest', 0.02 * k)
        p('head', -0.08 * k + tip * 0.6)
    a.clip('sit_down', 40, 2, lambda t: between(t / (2 * math.pi)))
    a.clip('stand_up', 40, 2, lambda t: between(1 - t / (2 * math.pi)))
