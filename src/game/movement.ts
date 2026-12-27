/** Pure movement helpers, unit-tested without physics or a browser. */
export interface MoveKeys { readonly forward: boolean; readonly back: boolean; readonly left: boolean; readonly right: boolean }

/** World x/z direction for the pressed keys, relative to the camera yaw (0 = looking north, -z). Zero or unit length. */
export function moveDirection(k: MoveKeys, yaw: number): [number, number] {
  const f = Number(k.forward) - Number(k.back), s = Number(k.right) - Number(k.left);
  if (!f && !s) return [0, 0];
  const sin = Math.sin(yaw), cos = Math.cos(yaw), x = -sin * f + cos * s, z = -cos * f - sin * s, l = Math.hypot(x, z);
  return [x / l, z / l];
}

/** Frame-rate independent easing towards a target. */
export function damp(current: number, target: number, rate: number, dt: number): number {
  return target + (current - target) * Math.exp(-rate * dt);
}

/** Ease an angle along the shorter way round. */
export function dampAngle(current: number, target: number, rate: number, dt: number): number {
  let d = (target - current) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return current + d * (1 - Math.exp(-rate * dt));
}

export const compass = (yaw: number): string => ['N', 'NW', 'W', 'SW', 'S', 'SE', 'E', 'NE'][((Math.round(yaw / (Math.PI / 4)) % 8) + 8) % 8]!;
