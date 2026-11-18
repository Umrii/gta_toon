import * as THREE from 'three';
import type { Heightfield } from './Heightfield';

/**
 * Terrain mesh from the heightfield. Triangles use the same diagonal as
 * Heightfield.sample so draped geometry sits exactly on the surface.
 * UVs span the full extent for the ground-cover texture (row 0 = north = v 1).
 */
export function buildTerrainGeometry(field: Heightfield): THREE.BufferGeometry {
  const { nx, nz, spacing, x0, z0 } = field.meta;
  const positions = new Float32Array(nx * nz * 3);
  const uvs = new Float32Array(nx * nz * 2);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      positions[3 * k] = x0 + i * spacing;
      positions[3 * k + 1] = field.heights[k] ?? 0;
      positions[3 * k + 2] = z0 + j * spacing;
      uvs[2 * k] = i / (nx - 1);
      uvs[2 * k + 1] = 1 - j / (nz - 1);
    }
  }
  const indexCount = (nx - 1) * (nz - 1) * 6;
  const indices = nx * nz > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  let p = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i; // 00
      const b = a + 1; // 10
      const c = a + nx; // 01
      const d = c + 1; // 11
      // Counter-clockwise when viewed from above (+y): (00, 01, 11) and (00, 11, 10).
      indices[p++] = a; indices[p++] = c; indices[p++] = d;
      indices[p++] = a; indices[p++] = d; indices[p++] = b;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
