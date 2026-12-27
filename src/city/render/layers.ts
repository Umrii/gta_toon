/**
 * Texture-array layers shared by every building and street surface.
 *
 * Tiling layers take UVs in metres divided by their tile size. Sprite layers take 0..1 UVs.
 * The alpha channel says how a texel behaves: 1 = masonry (multiplied by the vertex tint),
 * 0.5 = paint or joinery (tint ignored), 0 = glass (dark, smooth, reflective).
 * `Glass` and `Panel` are one framed pane or metal sheet per 0..1 tile, coloured by the tint.
 */
export const Layer = {
  Plain: 0, Ashlar: 1, Brick: 2, Render: 3, Concrete: 4, Trim: 5, Slate: 6, FlatRoof: 7, Metal: 8, Asphalt: 9, Paving: 10, Setts: 11,
  Kerb: 12, Path: 13, Grass: 14, Ballast: 15,
  Sash66: 16, Sash22: 17, Sash11: 18, Casement: 19, Curtain: 20, ShopWindow: 21, PanelDoor: 22, ShopDoor: 23, ChurchWindow: 24, Shutter: 25,
  FarClassic: 26, FarBrick: 27, FarModern: 28, FarBlank: 29, Paint: 30, Signs: 31,
  Glass: 32, Panel: 33,
} as const;
export type LayerId = (typeof Layer)[keyof typeof Layer];
export const LAYER_COUNT = 34;

/** Metres covered by one tile; 1 for sprites. */
export const TILE_M: readonly number[] = [
  1, 3.2, 1.8, 4, 4.8, 2.4, 2, 5, 3, 6, 2.4, 1.6, 1.8, 5, 8, 4, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1,
];
export const ROUGHNESS: readonly number[] = [
  0.55, 0.9, 0.92, 0.88, 0.86, 0.85, 0.62, 0.95, 0.45, 0.93, 0.88, 0.9, 0.85, 0.95, 1, 1, 0.5, 0.5, 0.5, 0.45, 0.35, 0.45, 0.45, 0.45, 0.7, 0.55,
  0.88, 0.9, 0.7, 0.8, 0.7, 0.5, 0.06, 0.24,
];
export const METALNESS: readonly number[] = Array.from({ length: LAYER_COUNT }, (_, i) => (i === 8 ? 0.35 : i === 25 ? 0.25 : i === 32 ? 0.6 : i === 33 ? 0.78 : 0));
/** Rows of fascia lettering in the Signs layer. */
export const SIGN_ROWS = 16;
