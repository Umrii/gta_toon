/** Anything that moves and plays clips. State is kept for the last two ticks so frames can be drawn in between. */
export class Actor {
  private static made = 0;
  /** Never reused, so whatever keeps track of an actor cannot mix up two of them. */
  readonly id = `a${Actor.made++}`;
  x = 0; y = 0; z = 0; h = 0;
  px = 0; py = 0; pz = 0; ph = 0;
  /** Nose up and banking, for flight. */
  pitch = 0; roll = 0; ppitch = 0; proll = 0;
  clip: string;
  time: number;
  once = false;
  /** Playback speed. */
  rate = 1;
  last: string;
  lastTime = 0;
  lastOnce = false;
  /** 1 just after a change of clip, falling to 0. */
  blend = 0;
  private fadeTime = 0.3;
  fade = 0;

  constructor(readonly look: number, clip: string, time: number) { this.clip = this.last = clip; this.time = time; }

  place(x: number, y: number, z: number, h: number): void {
    this.x = this.px = x; this.y = this.py = y; this.z = this.pz = z; this.h = this.ph = h;
  }

  remember(): void {
    this.px = this.x; this.py = this.y; this.pz = this.z; this.ph = this.h; this.ppitch = this.pitch; this.proll = this.roll;
  }

  play(clip: string, o: { once?: boolean; rate?: number; from?: number; fade?: number } = {}): void {
    if (o.rate !== undefined) this.rate = o.rate;
    if (clip === this.clip) return;
    this.last = this.clip; this.lastTime = this.time; this.lastOnce = this.once;
    this.clip = clip; this.once = o.once ?? false; this.blend = 1; this.fadeTime = o.fade ?? 0.3;
    this.time = o.from ?? (this.once ? 0 : this.time);
    if (o.rate === undefined) this.rate = 1;
  }

  animate(dt: number): void {
    this.time += dt * this.rate;
    if (this.blend > 0) { this.blend = Math.max(0, this.blend - dt / this.fadeTime); if (!this.lastOnce) this.lastTime += dt; }
    this.fade = Math.min(1, this.fade + dt / 0.8);
  }
}
