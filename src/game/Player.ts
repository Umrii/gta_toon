import * as THREE from 'three';
import type { PlayerConfig } from '../app/config';
import type { NewcastleScene } from '../city/NewcastleScene';
import { insideFootprint } from '../city/buildings/neighbours';
import { terrainChunk } from '../city/Terrain';
import type { TriangleSoup } from '../city/stream/protocol';
import { Character } from './Character';
import type { Input } from './Input';
import { damp, dampAngle, moveDirection } from './movement';
import type { Physics } from './Physics';

/** Walkable player: input, physics, streamed collision, character animation and the follow camera. */
export class Player {
  readonly position = new THREE.Vector3();
  /** Camera yaw and pitch; yaw 0 looks north. */
  yaw = 0;
  pitch = -0.12;
  speed = 0;
  private heading = 0;
  private distance: number;
  private shownDistance = 0.5;
  private readonly baseFov: number;
  private readonly previous = new THREE.Vector3();
  private readonly pivot = new THREE.Vector3();
  private readonly loading = new Set<string>();
  private readonly obstacleAt = new THREE.Vector2(Infinity, Infinity);
  private velocity: [number, number] = [0, 0];
  private jumpHeld = false;
  resets = 0;
  /** Last place the player stood, to return to after falling in the river. */
  private readonly safe = new THREE.Vector3();

  constructor(private readonly city: NewcastleScene, private readonly physics: Physics, private readonly input: Input, readonly character: Character, private readonly cfg: PlayerConfig, private readonly chunk: number, fixed: readonly (TriangleSoup | null)[], fov: number) {
    this.baseFov = fov;
    this.distance = cfg.cameraDistance;
    physics.addChunk('fixed', fixed);
    this.spawn(cfg.spawn.x, cfg.spawn.z, cfg.spawn.yaw);
  }

  spawn(x: number, z: number, yaw = this.yaw): void {
    const wet = (px: number, pz: number): boolean => this.city.data.water.some((w) => insideFootprint(w.p, px, pz));
    // Dropped over the river: start on the nearest bank instead.
    for (let r = 4; wet(x, z) && r < 260; r += 4) {
      for (let k = 0; k < 16; k++) {
        const px = x + Math.cos(k * Math.PI / 8) * r, pz = z + Math.sin(k * Math.PI / 8) * r;
        if (!wet(px, pz)) { x = px + Math.cos(k * Math.PI / 8) * 2; z = pz + Math.sin(k * Math.PI / 8) * 2; break; }
      }
    }
    this.place(x, this.city.terrain.sample(x, z) + 0.4, z, yaw);
  }

  private place(x: number, y: number, z: number, yaw: number): void {
    this.position.set(x, y, z);
    this.safe.copy(this.position);
    this.previous.copy(this.position);
    this.pivot.copy(this.position).y += 1.55;
    this.yaw = this.heading = yaw;
    this.velocity = [0, 0];
    this.physics.teleport(this.position.x, this.position.y, this.position.z);
  }

  private key(x: number, z: number): string {
    const { x0, z0 } = this.city.terrain.meta;
    return `${Math.floor((x - x0) / this.chunk)}_${Math.floor((z - z0) / this.chunk)}`;
  }

  /** Keep collision loaded for every chunk within reach. */
  private stream(): void {
    const reach = this.cfg.collisionReach, want = new Set<string>(['fixed']), { spacing } = this.city.terrain.meta;
    for (const dx of [-reach, 0, reach]) for (const dz of [-reach, 0, reach]) want.add(this.key(this.position.x + dx, this.position.z + dz));
    this.physics.keepChunks(new Set([...want, ...this.loading]));
    for (const key of want) {
      if (key === 'fixed' || this.physics.hasChunk(key) || this.loading.has(key) || !this.city.streamer.chunks.has(key)) continue;
      this.loading.add(key);
      void this.city.streamer.collider(key).then((soup) => {
        const [cx, cz] = key.split('_').map(Number) as [number, number], cells = Math.round(this.chunk / spacing);
        const g = terrainChunk(this.city.terrain, cx * cells, cz * cells, cells, 1);
        const ground = this.dry(g);
        this.physics.addChunk(key, [soup, ground]);
        this.loading.delete(key);
      });
    }
    if (Math.hypot(this.position.x - this.obstacleAt.x, this.position.z - this.obstacleAt.y) > 10) {
      this.obstacleAt.set(this.position.x, this.position.z);
      this.physics.setObstacles(this.city.props?.obstacles(this.position.x, this.position.z, 26) ?? []);
    }
  }

  /** Terrain outside mapped water. Cells the bank crosses are split finely, so the floor ends at the quay wall. */
  private dry(g: THREE.BufferGeometry): TriangleSoup {
    const p = g.getAttribute('position'), idx = g.index!, box = new THREE.Box3().setFromBufferAttribute(p as THREE.BufferAttribute);
    const water = this.city.data.water.filter((w) => { const r = w.p[0]!; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]!); x1 = Math.max(x1, r[i]!); z0 = Math.min(z0, r[i + 1]!); z1 = Math.max(z1, r[i + 1]!); } return x0 < box.max.x && x1 > box.min.x && z0 < box.max.z && z1 > box.min.z; });
    if (!water.length) return { position: p.array as Float32Array, index: Uint32Array.from(idx.array) };
    const position = Array.from(p.array), index: number[] = [], wet = (x: number, z: number): boolean => water.some((w) => insideFootprint(w.p, x, z));
    const at = (i: number): [number, number, number] => [position[3 * i]!, position[3 * i + 1]!, position[3 * i + 2]!];
    const mid = (a: number, b: number): number => { const [ax, ay, az] = at(a), [bx, by, bz] = at(b); return position.push((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2) / 3 - 1; };
    const visit = (a: number, b: number, c: number, depth: number): void => {
      const pts = [at(a), at(b), at(c)], cx = (pts[0]![0] + pts[1]![0] + pts[2]![0]) / 3, cz = (pts[0]![2] + pts[1]![2] + pts[2]![2]) / 3;
      const probes = [...pts.map((q) => wet(q[0], q[2])), wet(cx, cz), ...[0, 1, 2].map((i) => { const u = pts[i]!, v = pts[(i + 1) % 3]!; return wet((u[0] + v[0]) / 2, (u[2] + v[2]) / 2); })];
      if (probes.every((v) => !v)) { index.push(a, b, c); return; }
      if (probes.every(Boolean)) return;
      if (depth === 0) { if (!probes[3]) index.push(a, b, c); return; }
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      visit(a, ab, ca, depth - 1); visit(ab, b, bc, depth - 1); visit(ca, bc, c, depth - 1); visit(ab, bc, ca, depth - 1);
    };
    for (let i = 0; i < idx.count; i += 3) visit(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2), 4);
    return { position: new Float32Array(position), index: new Uint32Array(index) };
  }

  /** Collision under the player is loaded, so it is safe to move. */
  get ready(): boolean { return this.physics.hasChunk(this.key(this.position.x, this.position.z)); }

  fixedUpdate(dt: number): void {
    this.stream();
    this.previous.copy(this.position);
    if (!this.ready) return;
    const i = this.input, run = i.held('ShiftLeft', 'ShiftRight');
    const [dx, dz] = moveDirection({ forward: i.held('KeyW', 'ArrowUp'), back: i.held('KeyS', 'ArrowDown'), left: i.held('KeyA', 'ArrowLeft'), right: i.held('KeyD', 'ArrowRight') }, this.yaw);
    const top = run ? this.cfg.runSpeed : this.cfg.walkSpeed, moving = dx !== 0 || dz !== 0;
    this.velocity = [damp(this.velocity[0], dx * top, moving ? 10 : 14, dt), damp(this.velocity[1], dz * top, moving ? 10 : 14, dt)];
    const jumpKey = i.held('Space'), jump = jumpKey && !this.jumpHeld;
    this.jumpHeld = jumpKey;
    this.physics.move(this.velocity[0], this.velocity[1], dt, jump);
    const p = this.physics.position;
    this.speed = Math.hypot(p.x - this.position.x, p.z - this.position.z) / dt;
    this.position.set(p.x, p.y, p.z);
    if (moving) this.heading = dampAngle(this.heading, Math.atan2(-dx, -dz), 11, dt);
    // In the river or under the map: back to the last firm footing.
    if (this.position.y < this.city.terrain.sample(p.x, p.z) - 2) { this.resets++; this.place(this.safe.x, this.safe.y + 0.2, this.safe.z, this.yaw); }
    else if (this.physics.grounded && Math.hypot(p.x - this.safe.x, p.z - this.safe.z) > 3) this.safe.copy(this.position);
  }

  /** Interpolate between fixed steps, animate, and place the camera without entering walls. */
  frame(camera: THREE.PerspectiveCamera, dt: number, alpha: number): void {
    const look = this.input.takeLook(), c = this.cfg;
    this.yaw -= look.dx * c.mouseSensitivity;
    this.pitch = Math.min(0.75, Math.max(-1.15, this.pitch - look.dy * c.mouseSensitivity));
    this.distance = Math.min(c.cameraMax, Math.max(c.cameraMin, this.distance + look.wheel * 0.45));
    const p = new THREE.Vector3().lerpVectors(this.previous, this.position, alpha);
    this.character.update(p, this.heading, this.speed, dt, this.physics.grounded);

    // Height eases separately so kerbs and steps do not jolt the view.
    this.pivot.set(p.x, damp(this.pivot.y, p.y + 1.58, 12, dt), p.z);
    const cp = Math.cos(this.pitch), back = { x: Math.sin(this.yaw) * cp, y: -Math.sin(this.pitch), z: Math.cos(this.yaw) * cp };
    const side = { x: Math.cos(this.yaw), y: 0, z: -Math.sin(this.yaw) };
    const shoulder = Math.min(0.42, Math.max(0, this.physics.clearance(this.pivot, side, 0.62) - 0.2));
    const from = { x: this.pivot.x + side.x * shoulder, y: this.pivot.y, z: this.pivot.z + side.z * shoulder };
    const free = Math.max(0.35, this.physics.clearance(from, back, this.distance) - 0.05);
    this.shownDistance = free < this.shownDistance ? free : damp(this.shownDistance, free, 5, dt); // in at once, out gently
    const fov = this.baseFov + c.runFov * Math.min(1, Math.max(0, (this.speed - c.walkSpeed) / (c.runSpeed - c.walkSpeed)));
    if (Math.abs(camera.fov - fov) > 0.02) { camera.fov = damp(camera.fov, fov, 4, dt); camera.updateProjectionMatrix(); }
    camera.position.set(from.x + back.x * this.shownDistance, from.y + back.y * this.shownDistance, from.z + back.z * this.shownDistance);
    camera.lookAt(from.x - back.x * 6, from.y - back.y * 6, from.z - back.z * 6);
    this.character.setVisible(this.shownDistance > 0.75);
  }

  get direction(): number { return this.heading; }
}
