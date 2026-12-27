import { Rng } from './random';

/**
 * Clothes, hair and coats: which model each look uses and its colours, by palette slot.
 * Slots for people: skin, hair, top, trim, shirt, legs, shoe, sole, bag, strap, hat or scarf, dark, lips, light.
 */
export interface Look { readonly model: string; readonly far: 'far_man' | 'far_woman'; readonly scale: number; readonly palette: readonly string[]; readonly sporty: boolean }

const SKIN = [['e8b998', 'b9705f'], ['dba383', 'a86152'], ['efc7ab', 'c07a6c'], ['c98f6b', '9a5a4a'], ['a86f4c', '7d4438'], ['7a4b32', '5d3129'], ['5b3826', '47261f'], ['d6a078', 'a3604f']] as const;
const HAIR = ['2a1c14', '3d2819', '5c3d25', '16110f', '8a6238', 'b08a55', '7a3d20', '8f8b86', 'c9c5bf'] as const;
const GREY_HAIR = ['8f8b86', 'c9c5bf', '6b6663', '3d2819'] as const;
const DARK_HAIR = ['16110f', '2a1c14', '1d1512'] as const;
const NEUTRAL = ['23272e', '3a3f47', '1f2a3a', '4a3b30', '59606a', '2f3b33'] as const;
const DENIM = ['2c3b52', '3f5573', '1e2633', '56708f', '23252a'] as const;
const TROUSERS = ['2a2c31', '4b4640', '3a4150', '6b6252', '1f2126'] as const;
const SHOE = ['1b1a1a', '4a3626', 'e4e2dc', '6b4a30', '2b3444', 'b9b4aa'] as const;
const SCARF = ['8f2f35', 'c8a04a', '3e6a78', '6d7a55', 'd4cfc4', '5b3f66'] as const;
/** Main colours by garment. Olive is left to the player. */
const TOPS: Readonly<Record<string, readonly string[]>> = {
  man_jacket: ['1f2c44', '2b2b2e', '6b3a2a', '40566b', '7d6a50'], man_coat: ['2a2d33', '55504a', '1e2738', '7a6a55'], man_hoodie: ['8d9298', '2f3a56', '7c2f34', '33363b', '3d6b68'],
  man_stout: ['3b4c66', '6a3138', '55606a', 'a08a62'], man_tee: ['dcdad4', '2a3340', '9c3a34', '44687a', '1f2023'], woman_coat: ['b08c62', '7b2f3a', '2b3040', 'c9bfae', '4d5a62'],
  woman_jacket: ['35507a', '1f2023', '8a4a35', 'b9a88c', '5c4a63'], woman_skirt: ['c9b79a', '6d3448', '2f5560', '9aa0a4', 'c98a3a'], woman_puffer: ['a83a32', '20242c', '2f5e7a', 'd2b45a', '6f7f74'], woman_wide: ['ece7dc', '8a3f55', '33506a', '1f2023', 'b8703f'],
};
const MODELS = Object.keys(TOPS);
const shade = (hex: string, k: number): string => [0, 2, 4].map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k)).toString(16).padStart(2, '0')).join('');

/** Cloth is duller than a swatch: pull colours a little towards grey. */
const muted = (hex: string): string => { const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)), g = (c[0]! * 0.3 + c[1]! * 0.59 + c[2]! * 0.11) * 0.92; return c.map((v) => Math.round(v * 0.68 + g * 0.24).toString(16).padStart(2, '0')).join(''); };

/** Ten outfits per model, chosen once from curated colours so no two are alike. */
export function peopleLooks(perModel = 10): Look[] {
  return MODELS.flatMap((model, m) => Array.from({ length: perModel }, (_, i): Look => {
    const r = new Rng(`look:${model}:${i}`), woman = model.startsWith('woman'), [skin, lips] = SKIN[(m * 3 + i * 5 + (i > 2 ? 1 : 0)) % SKIN.length]!;
    const top = TOPS[model]![i % TOPS[model]!.length]!, dark = parseInt(skin.slice(0, 2), 16) < 0xb0;
    const hair = dark || model === 'woman_wide' || model === 'man_tee' ? r.pick(DARK_HAIR) : model === 'man_coat' || model === 'man_stout' ? r.pick(GREY_HAIR) : r.pick(HAIR);
    const jeans = /jacket|hoodie|tee|puffer|wide/.test(model), legs = model === 'woman_skirt' ? r.pick(['2a2c31', '5a2e35', '3a4150', '7a6a4e'] as const) : jeans ? r.pick(DENIM) : r.pick(TROUSERS);
    const shoe = r.pick(SHOE), bag = r.pick(['5c3b26', '23272e', '7a2f36', '3f5058', 'a98a5a'] as const);
    return {
      model, far: woman ? 'far_woman' : 'far_man', scale: woman ? r.range(0.905, 0.985) : r.range(0.965, 1.045), sporty: model === 'man_tee' || model === 'man_hoodie' || model === 'woman_wide',
      palette: [skin, hair, muted(top), shade(top, 0.62), r.pick(['e9e6df', 'c9d3dc', '3a3f47', 'b7a68c'] as const), legs, shoe, shoe === 'e4e2dc' ? 'f2f0ea' : r.pick(['cfc9bb', '2a2826'] as const), bag, shade(bag, 0.65), model === 'man_tee' || model === 'woman_puffer' ? r.pick(NEUTRAL) : SCARF[(m + i) % SCARF.length]!, '1c1512', lips, 'e6e6e2'],
    };
  }));
}

/** Slots: coat, pale coat, nose, harness, ears and patches, eye. */
export const DOG_LOOKS: readonly { readonly model: string; readonly scale: number; readonly palette: readonly string[] }[] = [
  { model: 'labrador', scale: 1, palette: ['c8a874', 'dcc79f', '1b1614', '9c2f2a', 'b08a58', '2a1b10'] },
  { model: 'labrador', scale: 1.02, palette: ['1f1c1b', '2c2826', '0f0d0c', '2f6f8a', '191716', '3a2415'] },
  { model: 'labrador', scale: 0.97, palette: ['5b3a26', '6d4a33', '2a1810', 'd08a2e', '4a2e1d', '6b4a20'] },
  { model: 'terrier', scale: 0.64, palette: ['e8e4da', 'f2efe8', '1b1614', '3f6f4a', 'a5713f', '1d140e'] },
  { model: 'terrier', scale: 0.6, palette: ['7d7f82', 'c9c6bf', '171412', '9c2f2a', '55585c', '1d140e'] },
  { model: 'spaniel', scale: 0.78, palette: ['8a4b26', 'eee8dc', '33201a', '2f4f8a', '7a3f1e', '3a2415'] },
  { model: 'spaniel', scale: 0.76, palette: ['24201f', 'ece9e2', '14100f', 'c0392b', '1b1817', '2a1b10'] },
];
/** Slots: body, wing, wingtip and tail band, head, bill, legs, bar, eye, neck, tail. */
export const PIGEON_LOOKS: readonly (readonly string[])[] = [
  ['8a929e', 'a3abb5', '2f3238', '59626f', '3a3836', 'b04a48', '7e8794', 'c8642c', '4d6f66', '7e8794'],
  ['7b838f', '8b939e', '26282d', '4c5461', '3a3836', 'b04a48', '70798a', 'c8642c', '6a5676', '707988'],
  ['55585e', '5f636a', '24262a', '3c4047', '2f2d2b', 'a84644', '4a4d53', 'c8642c', '3f5f58', '4a4d53'],
  ['a9835f', 'c0a184', '6e4c36', '8a6448', '4a3f38', 'b04a48', '977455', 'c8642c', '8a6b62', '9a7859'],
];
export const GULL_LOOKS: readonly (readonly string[])[] = [
  ['f2f2ee', 'a9b3bb', '1f2124', 'f4f4f0', 'e0b62e', 'd99a8c', '7d878f', '14120f', 'eeeeea', 'f2f2ee'],
  ['efefeb', '4c545c', '16171a', 'f2f2ee', 'e0b62e', 'd8b83a', '3a4148', '14120f', 'ecece8', 'f0f0ec'],
  ['b9aa98', '9a8c7c', '3a322c', 'c4b7a6', '3a3330', 'c08f82', '7a6d60', '14120f', 'bcae9c', '8c7f70'], // a young bird, still brown
];
