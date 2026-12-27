/** Keyboard and mouse state. Everything is released when the window loses focus, so keys never stick. */
export class Input {
  private readonly down = new Set<string>();
  private readonly listeners: (() => void)[] = [];
  dx = 0;
  dy = 0;
  wheel = 0;
  private dragging = false;
  enabled = true;

  constructor(private readonly element: HTMLElement) {
    const on = <K extends keyof WindowEventMap>(t: Window | HTMLElement | Document, k: K | string, f: (e: never) => void): void => {
      t.addEventListener(k, f as EventListener);
      this.listeners.push(() => t.removeEventListener(k, f as EventListener));
    };
    on(window, 'keydown', (e: KeyboardEvent) => { if (!e.ctrlKey && !e.metaKey && !e.altKey) this.down.add(e.code); });
    on(window, 'keyup', (e: KeyboardEvent) => this.down.delete(e.code));
    on(window, 'blur', () => this.release());
    on(document, 'visibilitychange', () => { if (document.hidden) this.release(); });
    on(element, 'mousedown', () => {
      if (!this.enabled) return;
      this.dragging = true;
      // Pointer lock is refused in some embeds; dragging still turns the camera there.
      try { void (element.requestPointerLock() as unknown as Promise<void> | undefined)?.catch(() => undefined); } catch { /* unsupported */ }
    });
    on(window, 'mouseup', () => { this.dragging = false; });
    on(window, 'mousemove', (e: MouseEvent) => { if (this.enabled && (this.locked || this.dragging)) { this.dx += e.movementX; this.dy += e.movementY; } });
    on(element, 'wheel', (e: WheelEvent) => { if (this.enabled) this.wheel += Math.sign(e.deltaY); });
  }

  get locked(): boolean { return document.pointerLockElement === this.element; }
  held(...codes: string[]): boolean { return this.enabled && codes.some((c) => this.down.has(c)); }
  release(): void { this.down.clear(); this.dragging = false; this.dx = this.dy = this.wheel = 0; }

  /** Camera deltas since the last call. */
  takeLook(): { dx: number; dy: number; wheel: number } {
    const r = { dx: this.dx, dy: this.dy, wheel: this.wheel };
    this.dx = this.dy = this.wheel = 0;
    return r;
  }

  dispose(): void { for (const off of this.listeners) off(); }
}
