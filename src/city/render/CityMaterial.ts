import * as THREE from 'three';
import type { PackedGeometry } from './CompactBuffer';
import { LAYER_COUNT, Layer, METALNESS, ROUGHNESS } from './layers';

/** Inspection colours by height source: OSM height, OSM storeys, LiDAR, fallback, manual override. */
export const SOURCE_COLOURS = [0x2e8b57, 0x3d7dd8, 0xe0a030, 0xd03c3c, 0xa050c8] as const;

/**
 * One material for all city surfaces. Geometry is authored in world coordinates, so `position` doubles
 * as the world position for the large-scale tone variation that hides texture tiling.
 */
export function createCityMaterial(layers: THREE.DataArrayTexture): { material: THREE.MeshStandardMaterial; setInspection(on: boolean): void } {
  const inspection = { value: 0 };
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uLayers: { value: layers }, uRough: { value: ROUGHNESS }, uMetal: { value: METALNESS }, uInspect: inspection,
      uSource: { value: SOURCE_COLOURS.map((c) => new THREE.Color(c)) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 tint; attribute vec2 uvm; attribute float src;
        varying vec4 vTint; varying vec2 vUvm; varying vec3 vCity; varying vec3 vCityN; varying float vSrc;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vTint = tint; vUvm = uvm; vCityN = normal; vCity = position; vSrc = src;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform highp sampler2DArray uLayers; uniform float uRough[${LAYER_COUNT}]; uniform float uMetal[${LAYER_COUNT}];
        uniform float uInspect; uniform vec3 uSource[${SOURCE_COLOURS.length}];
        varying vec4 vTint; varying vec2 vUvm; varying vec3 vCity; varying vec3 vCityN; varying float vSrc;
        float cityGlass; int cityLayer;`)
      .replace('#include <map_fragment>', `
        cityLayer = int(vTint.a * 255.0 + 0.5);
        vec4 cityTexel = texture(uLayers, vec3(vUvm, float(cityLayer)));
        float cityMasonry = smoothstep(0.55, 0.95, cityTexel.a);
        cityGlass = 1.0 - smoothstep(0.05, 0.45, cityTexel.a);
        vec3 cityTint = pow(vTint.rgb, vec3(2.2));
        // Weathered masonry is greyer than its nominal colour.
        if (cityLayer == ${Layer.Ashlar} || cityLayer == ${Layer.Brick} || cityLayer == ${Layer.Trim} || cityLayer == ${Layer.FarClassic} || cityLayer == ${Layer.FarBrick}) cityTint = mix(vec3(dot(cityTint, vec3(0.3, 0.59, 0.11))), cityTint, 0.74) * 1.04;
        // Broad, soft tone changes across façades and roads.
        float cityTone = texture(uLayers, vec3(vCity.xz * 0.021 + vCity.y * 0.013, ${Layer.Render}.0)).r;
        // Rain and soot streaks run down walls: the same noise, stretched vertically.
        float cityStreak = texture(uLayers, vec3((vCity.x + vCity.z) * 0.11, vCity.y * 0.006, ${Layer.Render}.0)).g;
        cityTone = mix(cityTone, cityStreak, 0.45 * (1.0 - abs(vCityN.y)));
        vec3 citySurface = cityTexel.rgb * mix(vec3(1.0), cityTint, cityMasonry) * mix(1.0, 0.6 + 0.48 * cityTone, cityMasonry);
        citySurface = mix(citySurface, citySurface * (0.45 + 0.9 * vTint.r), cityGlass);
        diffuseColor.rgb = citySurface;
        if (uInspect > 0.5 && vSrc >= 0.0) diffuseColor.rgb = uSource[int(vSrc + 0.5)] * (0.55 + 0.45 * cityTexel.g);`)
      // Relief from the texture itself: joints and courses catch the light close up and fade out by 45 m (and at arm's length, where texels would show).
      .replace('#include <normal_fragment_maps>', `
        float cityDist = length(vViewPosition), cityNear = (1.0 - smoothstep(12.0, 45.0, cityDist)) * smoothstep(0.6, 5.0, cityDist) * cityMasonry * 0.75;
        if (cityNear > 0.01) {
          float cityH = dot(cityTexel.rgb, vec3(0.333)) * 0.015;
          vec3 cityDx = dFdx(-vViewPosition), cityDy = dFdy(-vViewPosition);
          vec3 cityR1 = cross(cityDy, normal), cityR2 = cross(normal, cityDx);
          float cityDet = dot(cityDx, cityR1);
          vec3 cityGrad = sign(cityDet) * (dFdx(cityH) * cityR1 + dFdy(cityH) * cityR2);
          normal = normalize(mix(normal, normalize(abs(cityDet) * normal - cityGrad), cityNear));
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(uRough[cityLayer], 0.07, cityGlass);')
      // Windows mirror a simple sky, brighter at glancing angles, varying a little from pane to pane.
      .replace('#include <opaque_fragment>', `
        if (cityGlass > 0.05) {
          vec3 cityV = normalize(vViewPosition), cityR = inverseTransformDirection(reflect(-cityV, normal), viewMatrix);
          vec3 citySky = mix(vec3(0.55, 0.66, 0.76), vec3(0.14, 0.27, 0.48), clamp(cityR.y * 1.5, 0.0, 1.0)) * smoothstep(-0.25, 0.12, cityR.y);
          float cityF = 0.1 + 0.7 * pow(1.0 - clamp(dot(normal, cityV), 0.0, 1.0), 4.0);
          outgoingLight = mix(outgoingLight, citySky, cityGlass * cityF * (0.55 + 0.6 * vTint.r));
        }
        #include <opaque_fragment>`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = uMetal[cityLayer] * (1.0 - cityGlass);');
  };
  return { material, setInspection: (on) => { inspection.value = on ? 1 : 0; } };
}

export function toBufferGeometry(p: PackedGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p.position, 3));
  const normal = new THREE.InterleavedBuffer(p.normal, 4);
  g.setAttribute('normal', new THREE.InterleavedBufferAttribute(normal, 3, 0, true));
  g.setAttribute('src', new THREE.InterleavedBufferAttribute(normal, 1, 3, false));
  g.setAttribute('uvm', new THREE.BufferAttribute(p.uv, 2));
  g.setAttribute('tint', new THREE.BufferAttribute(p.tint, 4, true));
  g.setIndex(new THREE.BufferAttribute(p.index, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}
