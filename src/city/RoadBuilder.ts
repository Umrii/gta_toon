import * as THREE from 'three';
import type { Heightfield } from './Heightfield';
import type { WayRecord } from './types';
import { MeshBuffer } from './geometry/MeshBuffer';
import { densify, interpolateAlong, ribbonEdges, type RibbonPoint } from './geometry/ribbon';
import { wayStyle, type WayStyle } from './cityStyle';

export interface RoadStats {
  ways: number;
  bridges: number;
  vertices: number;
}

const DENSIFY_M = 6;
const BRIDGE_DECK_DEPTH = 1.4;

/** Build merged road/rail ribbon meshes grouped by style. Ground ways are draped on the terrain. */
export function buildRoads(ways: readonly WayRecord[], terrain: Heightfield): {
  geometries: Map<WayStyle['group'], THREE.BufferGeometry>;
  deck: THREE.BufferGeometry | null;
  stats: RoadStats;
} {
  const buffers = new Map<WayStyle['group'], MeshBuffer>();
  const deck = new MeshBuffer();
  const colour = new THREE.Color();
  const deckColour = new THREE.Color(0x6e6a64);
  const stats: RoadStats = { ways: 0, bridges: 0, vertices: 0 };
  const UP = { x: 0, y: 1, z: 0 };

  for (const way of ways) {
    if (way.p.length < 4 || way.w <= 0) continue;
    const style = wayStyle(way.kind, way.c);
    let buffer = buffers.get(style.group);
    if (!buffer) {
      buffer = new MeshBuffer();
      buffers.set(style.group, buffer);
    }
    const dense = densify(way.p, DENSIFY_M);
    const bridgeYs = way.b && way.y && way.y.length * 2 === way.p.length ? interpolateAlong(way.p, way.y, dense) : null;
    const points: RibbonPoint[] = dense.map(([x, z], i) => ({
      x,
      z,
      y: (bridgeYs ? (bridgeYs[i] ?? terrain.sample(x, z)) : terrain.sample(x, z)) + style.lift,
    }));
    const { left, right } = ribbonEdges(points, way.w);
    colour.set(style.colour);
    let v = 0;
    for (let i = 0; i + 1 < points.length; i++) {
      const segLen = Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.z - points[i]!.z);
      const v2 = v + segLen / Math.max(way.w, 1);
      buffer.quad(left[i]!, right[i]!, right[i + 1]!, left[i + 1]!, [0, v], [1, v], [1, v2], [0, v2], colour, colour, UP);
      if (bridgeYs) {
        // Deck sides and underside so bridges read as solid structures from below.
        const down = (p: RibbonPoint) => ({ x: p.x, y: p.y - BRIDGE_DECK_DEPTH, z: p.z });
        const l0 = left[i]!, l1 = left[i + 1]!, r0 = right[i]!, r1 = right[i + 1]!;
        const lx = l0.x - r0.x, lz = l0.z - r0.z;
        deck.quad(l0, l1, down(l1), down(l0), [0, 0], [1, 0], [1, 1], [0, 1], deckColour, deckColour, { x: lx, y: 0, z: lz });
        deck.quad(r0, r1, down(r1), down(r0), [0, 0], [1, 0], [1, 1], [0, 1], deckColour, deckColour, { x: -lx, y: 0, z: -lz });
        deck.quad(down(l0), down(r0), down(r1), down(l1), [0, 0], [1, 0], [1, 1], [0, 1], deckColour, deckColour, { x: 0, y: -1, z: 0 });
      }
      v = v2;
    }
    stats.ways++;
    if (bridgeYs) stats.bridges++;
  }

  const geometries = new Map<WayStyle['group'], THREE.BufferGeometry>();
  for (const [group, buffer] of buffers) {
    stats.vertices += buffer.vertexCount;
    if (buffer.vertexCount) geometries.set(group, buffer.toGeometry());
  }
  stats.vertices += deck.vertexCount;
  return { geometries, deck: deck.vertexCount ? deck.toGeometry() : null, stats };
}
