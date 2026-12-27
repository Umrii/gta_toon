import RAPIER from '@dimforge/rapier3d-compat';
import type { Solid } from '../city/ambient/Solid';
import type { Obstacle } from '../city/Props';
import type { TriangleSoup } from '../city/stream/protocol';

export const BODY = { radius: 0.3, halfHeight: 0.58 } as const;
/** Capsule centre above the feet. */
export const CENTRE = BODY.radius + BODY.halfHeight;
const GRAVITY = -19;
/** People and dogs are in a group of their own, so the camera and ground probes can look past them. */
const AMBIENT = 0x0002, AMBIENT_GROUPS = (AMBIENT << 16) | 0xffff, NOT_AMBIENT = (0x0001 << 16) | (0xffff & ~AMBIENT);

interface AmbientBody { readonly body: RAPIER.RigidBody; readonly collider: RAPIER.Collider; readonly kind: Solid['kind']; size: string }
export type SolidKind = 'player' | 'furniture' | Solid['kind'];
/** A collision shape as the physics engine holds it, for the debug view. */
export interface SolidShape { readonly kind: SolidKind; readonly x: number; readonly y: number; readonly z: number; readonly q: RAPIER.Rotation; readonly half: readonly [number, number, number]; readonly round: number }

/** Rapier world holding simplified city collision and the player's capsule. */
export class Physics {
  private readonly world: RAPIER.World;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly body: RAPIER.RigidBody;
  private readonly capsule: RAPIER.Collider;
  private readonly chunks = new Map<string, RAPIER.Collider[]>();
  private readonly ball = new RAPIER.Ball(0.22);
  private readonly probe = new RAPIER.Ball(0.24);
  private obstacles: RAPIER.Collider[] = [];
  /** People and dogs by entity id. Separate from `obstacles`, which are thrown away and remade as the player moves. */
  private readonly ambient = new Map<string, AmbientBody>();
  /** Where the player's capsule goes at the next step. */
  private centre = { x: 0, y: 0, z: 0 };
  private vy = 0;
  grounded = false;

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
    this.body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    this.capsule = this.world.createCollider(RAPIER.ColliderDesc.capsule(BODY.halfHeight, BODY.radius), this.body);
    const c = (this.controller = this.world.createCharacterController(0.03));
    c.setUp({ x: 0, y: 1, z: 0 });
    c.enableAutostep(0.4, 0.15, false);
    c.enableSnapToGround(0.45);
    c.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    c.setMinSlopeSlideAngle((58 * Math.PI) / 180);
  }

  static async create(): Promise<Physics> { await RAPIER.init(); return new Physics(); }

  hasChunk(key: string): boolean { return this.chunks.has(key); }
  get chunkCount(): number { return this.chunks.size; }

  addChunk(key: string, soups: readonly (TriangleSoup | null)[]): void {
    this.removeChunk(key);
    this.chunks.set(key, soups.flatMap((s) => (s && s.index.length ? [this.world.createCollider(RAPIER.ColliderDesc.trimesh(s.position, s.index, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES))] : [])));
    this.world.step(); // make new colliders visible to queries at once
  }

  removeChunk(key: string): void {
    for (const c of this.chunks.get(key) ?? []) this.world.removeCollider(c, false);
    this.chunks.delete(key);
  }

  keepChunks(keys: ReadonlySet<string>): void { for (const k of [...this.chunks.keys()]) if (!keys.has(k)) this.removeChunk(k); }

  setObstacles(list: readonly Obstacle[]): void {
    for (const c of this.obstacles) this.world.removeCollider(c, false);
    this.obstacles = list.map((o) => this.world.createCollider(RAPIER.ColliderDesc.cuboid(...(o.half as [number, number, number])).setTranslation(o.x, o.y, o.z).setRotation({ x: 0, y: Math.sin(-o.r / 2), z: 0, w: Math.cos(-o.r / 2) })));
  }

  get ambientCount(): number { return this.ambient.size; }
  hasAmbient(id: string): boolean { return this.ambient.has(id); }

  /**
   * Give a person or dog a solid body. The world step in `move` shows it to the player's query.
   *
   * The body is of the fixed type and is placed afresh every fixed step. Rapier's character controller treats a
   * kinematic body as a moving floor: touching one carries the player along with it and stops them stepping away.
   */
  registerAmbientCollider(s: Solid): void {
    if (this.ambient.has(s.id)) { this.updateAmbientCollider(s); return; }
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(s.x, s.y, s.z).setRotation(turned(s.h)));
    this.ambient.set(s.id, { body, collider: this.world.createCollider(new RAPIER.ColliderDesc(shapeOf(s)).setCollisionGroups(AMBIENT_GROUPS), body), kind: s.kind, size: sizeOf(s) });
  }

  updateAmbientCollider(s: Solid): void {
    const a = this.ambient.get(s.id);
    if (!a) { this.registerAmbientCollider(s); return; }
    a.body.setTranslation({ x: s.x, y: s.y, z: s.z }, false);
    a.body.setRotation(turned(s.h), false);
    const size = sizeOf(s);
    if (size !== a.size) { a.collider.setShape(shapeOf(s)); a.size = size; }
  }

  removeAmbientCollider(id: string): void {
    const a = this.ambient.get(id);
    if (a) this.world.removeRigidBody(a.body); // takes its collider with it
    this.ambient.delete(id);
  }

  /** Make the solid people and dogs exactly these. */
  syncAmbientColliders(list: readonly Solid[]): void {
    const here = new Set<string>();
    for (const s of list) { here.add(s.id); this.updateAmbientCollider(s); }
    for (const id of [...this.ambient.keys()]) if (!here.has(id)) this.removeAmbientCollider(id);
  }

  clearAmbientColliders(): void { for (const id of [...this.ambient.keys()]) this.removeAmbientCollider(id); }

  /** Whether somebody standing with their feet here would be clear of walls and street furniture. */
  fits(x: number, y: number, z: number): boolean {
    return !this.world.intersectionWithShape({ x, y: y + 0.75, z }, { x: 0, y: 0, z: 0, w: 1 }, this.probe, undefined, NOT_AMBIENT, this.capsule);
  }

  /** Every moving or boxed shape, read back from the engine. Development only. */
  shapes(): SolidShape[] {
    const out: SolidShape[] = [], add = (c: RAPIER.Collider, kind: SolidKind): void => {
      const t = c.translation(), s = c.shape, q = c.rotation(), at = { kind, x: t.x, y: t.y, z: t.z, q };
      if (s instanceof RAPIER.Capsule) out.push({ ...at, half: [s.radius, s.halfHeight + s.radius, s.radius], round: s.radius });
      else if (s instanceof RAPIER.RoundCuboid) out.push({ ...at, half: [s.halfExtents.x + s.borderRadius, s.halfExtents.y + s.borderRadius, s.halfExtents.z + s.borderRadius], round: s.borderRadius });
      else if (s instanceof RAPIER.Cuboid) out.push({ ...at, half: [s.halfExtents.x, s.halfExtents.y, s.halfExtents.z], round: 0 });
    };
    add(this.capsule, 'player');
    for (const c of this.obstacles) add(c, 'furniture');
    for (const a of this.ambient.values()) add(a.collider, a.kind);
    return out;
  }

  /** Feet position. */
  get position(): { x: number; y: number; z: number } { const t = this.centre; return { x: t.x, y: t.y - CENTRE, z: t.z }; }

  teleport(x: number, y: number, z: number): void {
    this.vy = 0;
    this.centre = { x, y: y + CENTRE, z };
    this.body.setTranslation(this.centre, true);
    this.body.setNextKinematicTranslation(this.centre);
    this.world.step();
  }

  /**
   * Advance the player by a horizontal velocity; gravity and collisions are resolved here.
   *
   * The world steps first. Rapier's queries only see bodies where the last step left them, so stepping after the query
   * would test the player against where people were one update ago. The step also carries out the player's last move.
   */
  move(vx: number, vz: number, dt: number, jump = false): void {
    this.world.timestep = dt;
    this.world.step();
    if (this.grounded) this.vy = jump ? 4.6 : -1;
    else this.vy = Math.max(this.vy + GRAVITY * dt, -40);
    this.controller.computeColliderMovement(this.capsule, { x: vx * dt, y: this.vy * dt, z: vz * dt }, undefined, undefined, (c) => c.handle !== this.capsule.handle);
    const m = this.controller.computedMovement(), t = this.centre;
    this.grounded = this.controller.computedGrounded();
    this.centre = { x: t.x + m.x, y: t.y + m.y, z: t.z + m.z };
    // Pushing against a narrow body for a while lets the controller sink a little at a time; the floor under the middle is the limit.
    const floor = this.floorBelow(this.centre.x, this.centre.y, this.centre.z, CENTRE);
    if (floor !== null && floor < CENTRE) this.centre.y += CENTRE - floor;
    this.body.setNextKinematicTranslation(this.centre);
  }

  /** Free distance from a point along a unit direction, for camera collision. */
  clearance(from: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, max: number): number {
    const hit = this.world.castShape(from, { x: 0, y: 0, z: 0, w: 1 }, dir, this.ball, 0, max, true, undefined, NOT_AMBIENT, this.capsule);
    return hit ? Math.max(0, hit.time_of_impact) : max;
  }

  /** Distance straight down to the first surface, or null when there is none within `max`. */
  floorBelow(x: number, y: number, z: number, max: number): number | null {
    return this.world.castRay(new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 }), max, true, undefined, NOT_AMBIENT, this.capsule)?.timeOfImpact ?? null;
  }

  dispose(): void { this.world.free(); }
}

const turned = (h: number): RAPIER.Rotation => ({ x: 0, y: Math.sin(h / 2), z: 0, w: Math.cos(h / 2) });
const sizeOf = (s: Solid): string => `${s.hx.toFixed(3)},${s.hy.toFixed(3)},${s.hz.toFixed(3)},${s.round.toFixed(3)}`;
function shapeOf(s: Solid): RAPIER.Shape {
  const r = s.round, flat = Math.max(s.hx, s.hz) - r;
  return flat < 0.005 ? new RAPIER.Capsule(s.hy - r, r) : new RAPIER.RoundCuboid(Math.max(0.005, s.hx - r), s.hy - r, Math.max(0.005, s.hz - r), r);
}
