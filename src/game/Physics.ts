import RAPIER from '@dimforge/rapier3d-compat';
import type { Obstacle } from '../city/Props';
import type { TriangleSoup } from '../city/stream/protocol';

export const BODY = { radius: 0.3, halfHeight: 0.58 } as const;
/** Capsule centre above the feet. */
export const CENTRE = BODY.radius + BODY.halfHeight;
const GRAVITY = -19;

/** Rapier world holding simplified city collision and the player's capsule. */
export class Physics {
  private readonly world: RAPIER.World;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly body: RAPIER.RigidBody;
  private readonly capsule: RAPIER.Collider;
  private readonly chunks = new Map<string, RAPIER.Collider[]>();
  private readonly ball = new RAPIER.Ball(0.22);
  private obstacles: RAPIER.Collider[] = [];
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

  /** Feet position. */
  get position(): { x: number; y: number; z: number } { const t = this.body.translation(); return { x: t.x, y: t.y - CENTRE, z: t.z }; }

  teleport(x: number, y: number, z: number): void {
    this.vy = 0;
    this.body.setTranslation({ x, y: y + CENTRE, z }, true);
    this.body.setNextKinematicTranslation({ x, y: y + CENTRE, z });
    this.world.step();
  }

  /** Advance the player by a horizontal velocity; gravity and collisions are resolved here. */
  move(vx: number, vz: number, dt: number, jump = false): void {
    if (this.grounded) this.vy = jump ? 4.6 : -1;
    else this.vy = Math.max(this.vy + GRAVITY * dt, -40);
    this.controller.computeColliderMovement(this.capsule, { x: vx * dt, y: this.vy * dt, z: vz * dt }, undefined, undefined, (c) => c.handle !== this.capsule.handle);
    const m = this.controller.computedMovement(), t = this.body.translation();
    this.grounded = this.controller.computedGrounded();
    this.body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
    this.world.timestep = dt;
    this.world.step();
  }

  /** Free distance from a point along a unit direction, for camera collision. */
  clearance(from: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, max: number): number {
    const hit = this.world.castShape(from, { x: 0, y: 0, z: 0, w: 1 }, dir, this.ball, 0, max, true, undefined, undefined, this.capsule);
    return hit ? Math.max(0, hit.time_of_impact) : max;
  }

  /** Distance straight down to the first surface, or null when there is none within `max`. */
  floorBelow(x: number, y: number, z: number, max: number): number | null {
    return this.world.castRay(new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 }), max, true, undefined, undefined, this.capsule)?.timeOfImpact ?? null;
  }

  dispose(): void { this.world.free(); }
}
