/* Native-DPR WebGL2 3D renderer for Ocarina of Time (Blood Edition).
 * Overlay canvas matching #game-canvas, driven by Blood WASM telemetry.
 * Procedural textures, shadow mapping (PCF), animated water w/ sky reflections & foam,
 * dynamic sky (sun/moon/clouds/stars), water fog, particles, bloom + ACES tone map + FXAA-lite,
 * plus crisp SVG/HTML overlay for Title, File Select, HUD, minimap and Pause.
 */

import { mat4Perspective, mat4LookAt, mat4Multiply, mat4Identity, clamp, lerp, smoothstep, mat4TRS } from './gl-math.js';
import { createProceduralTextures } from './gl-textures.js';
import { MeshBuilder, packBuckets } from './gl-geometry.js';
import { buildZoneWorld, TITLE_ZONE } from './gl-world.js';
import { buildCharacters, buildAmbientActors } from './gl-characters.js';
import { GlOverlayUi } from './gl-ui.js';
import { ZONE_DATA } from './zone-data.js';

const TAU = Math.PI * 2;

const WATER_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec2 aUv;
uniform mat4 uView, uProj;
out vec2 vUv;
out vec3 vWorld;
void main() {
  vWorld = aPos;
  vUv = aUv;
  gl_Position = uProj * uView * vec4(aPos, 1.0);
}`;

const WATER_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec3 vWorld;
uniform sampler2D uNormalMap;
uniform float uTime;
uniform vec3 uTint;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uCamPos;
uniform vec4 uBounds;
uniform float uLava;
uniform float uFogDensity;
uniform vec3 uFogColor;
out vec4 outColor;

vec3 sampleNormal(vec2 uv, float t) {
  vec3 n1 = texture(uNormalMap, uv * 1.3 + vec2(t * 0.045, t * 0.032)).xyz * 2.0 - 1.0;
  vec3 n2 = texture(uNormalMap, uv * 2.1 + vec2(-t * 0.06, t * 0.05)).xyz * 2.0 - 1.0;
  return normalize(vec3((n1.x + n2.x) * 0.55, 1.0, (n1.y + n2.y) * 0.55));
}

void main() {
  vec3 N = sampleNormal(vUv * 0.25, uTime);
  vec3 V = normalize(uCamPos - vWorld);
  float fres = pow(1.0 - clamp(dot(V, N), 0.0, 1.0), 3.0);
  if (uLava > 0.5) {
    vec2 uv = vUv * 0.08;
    float flow = sin(uv.x * 12.0 + uTime * 1.1) * 0.5 + 0.5;
    float crest = texture(uNormalMap, uv + vec2(uTime * 0.07, uTime * 0.04)).x;
    vec3 hot = mix(vec3(0.32, 0.04, 0.01), vec3(1.0, 0.45, 0.06), clamp(flow * crest * 1.8, 0.0, 1.0));
    vec3 lava = hot + vec3(0.9, 0.3, 0.05) * smoothstep(0.6, 0.95, crest);
    float d = distance(vWorld, uCamPos);
    float fog = 1.0 - exp(-uFogDensity * max(d - 12.0, 0.0));
    outColor = vec4(mix(lava, uFogColor, clamp(fog, 0.0, 0.85)), 1.0);
    return;
  }
  float ex = min(vWorld.x - uBounds.x, uBounds.z - vWorld.x);
  float ez = min(vWorld.z - uBounds.y, uBounds.w - vWorld.z);
  float edge = min(ex, ez);
  float foamNoise = texture(uNormalMap, vUv * 0.35 + vec2(uTime * 0.03, -uTime * 0.05)).x;
  float foam = smoothstep(1.6, 0.15, edge + (foamNoise - 0.5) * 0.9) * (0.55 + 0.45 * sin(uTime * 1.7 + edge * 3.0 + foamNoise * 6.0));
  foam = clamp(foam, 0.0, 1.0);
  vec3 R = reflect(-V, N);
  vec3 skyRef = mix(uSkyColor * 0.50, vec3(0.62, 0.76, 0.92), clamp(R.y, 0.0, 1.0));
  vec3 sunRef = uSunColor * pow(max(dot(R, normalize(uSunDir)), 0.0), 96.0) * 2.4;
  vec3 deep = uTint * 0.34;
  vec3 shallow = uTint * 0.82;
  float viewShallow = clamp(exp(-edge * 0.16), 0.0, 1.0);
  vec3 base = mix(shallow, deep, clamp(fres * 0.85 + (1.0 - viewShallow) * 0.45, 0.0, 1.0));
  vec3 col = base + skyRef * (0.10 + fres * 0.30) + sunRef;
  col = mix(col, vec3(0.92, 0.96, 1.0), foam * 0.9);
  float d = distance(vWorld, uCamPos);
  float fog = 1.0 - exp(-uFogDensity * max(d - 14.0, 0.0));
  col = mix(col, uFogColor, clamp(fog, 0.0, 0.88));
  outColor = vec4(col, 1.0);
}`;

const SKY_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vNdc;
void main() { vNdc = aPos; gl_Position = vec4(aPos, 0.9999, 1.0); }`;

const SKY_FRAG = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform vec3 uCamRight, uCamUp, uCamFwd;
uniform float uTanHalf, uAspect, uTod, uTime;
uniform vec3 uSunDir;
out vec4 outColor;

float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1, 0)), c = hash21(i + vec2(0, 1)), d = hash21(i + vec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; }
  return s;
}
void main() {
  vec3 rd = normalize(uCamFwd + uCamRight * vNdc.x * uTanHalf * uAspect + uCamUp * vNdc.y * uTanHalf);
  float elev = rd.y;
  float sunEl = sin((uTod - 0.25) * 6.2831853);
  float day = smoothstep(-0.18, 0.28, sunEl);
  float sunset = exp(-pow((sunEl - 0.02) * 3.4, 2.0));
  float night = smoothstep(0.05, -0.22, sunEl);
  vec3 zenithDay = vec3(0.18, 0.46, 0.90);
  vec3 horizonDay = vec3(0.74, 0.88, 1.0);
  vec3 zenithSunset = vec3(0.22, 0.16, 0.38);
  vec3 horizonSunset = vec3(1.05, 0.48, 0.18);
  vec3 zenithNight = vec3(0.02, 0.035, 0.11);
  vec3 horizonNight = vec3(0.07, 0.10, 0.22);
  vec3 zenith = mix(zenithNight, zenithDay, day);
  zenith = mix(zenith, zenithSunset, sunset * 0.85);
  vec3 horizon = mix(horizonNight, horizonDay, day);
  horizon = mix(horizon, horizonSunset, sunset * 0.92);
  float h = clamp(elev * 1.15 + 0.12, 0.0, 1.0);
  vec3 sky = mix(horizon, zenith, pow(h, 0.55));
  if (elev < 0.0) sky = mix(horizon, horizon * 0.45, clamp(-elev * 4.0, 0.0, 1.0));
  // stars
  if (night > 0.02 && elev > -0.05) {
    vec2 sp = rd.xz / max(elev + 0.25, 0.05) * 42.0;
    float star = step(0.985, hash21(floor(sp)));
    float tw = 0.6 + 0.4 * sin(uTime * 2.0 + hash21(floor(sp) + 3.0) * 10.0);
    sky += vec3(0.9, 0.95, 1.0) * star * tw * night * 0.95 * smoothstep(-0.02, 0.25, elev);
  }
  // clouds
  if (elev > 0.01) {
    vec2 cp = rd.xz / (elev + 0.12) * 2.2 + vec2(uTime * 0.012, uTime * 0.006);
    float n = fbm(cp);
    float cl = smoothstep(0.48, 0.78, n);
    float cl2 = smoothstep(0.60, 0.92, fbm(cp * 0.55 + 7.0));
    vec3 cloudCol = mix(vec3(0.95, 0.95, 0.98), vec3(1.0, 0.62, 0.36), sunset * 0.9);
    cloudCol = mix(cloudCol, vec3(0.18, 0.20, 0.30), night * 0.85);
    float alpha = clamp((cl + cl2 * 0.5) * (0.55 + 0.35 * day + 0.25 * sunset), 0.0, 0.92);
    sky = mix(sky, cloudCol, alpha * smoothstep(0.0, 0.12, elev));
  }
  // sun disc + halo
  vec3 sunD = normalize(uSunDir);
  float sd = max(dot(rd, sunD), 0.0);
  float sunVisibility = smoothstep(-0.08, 0.04, sunEl) + night * 0.0;
  vec3 sunCol = mix(vec3(1.0, 0.95, 0.82), vec3(1.0, 0.48, 0.16), sunset);
  sky += sunCol * (pow(sd, 900.0) * 8.0 + pow(sd, 18.0) * 0.55 + pow(sd, 4.0) * 0.12) * sunVisibility;
  // moon
  float md = max(dot(rd, -sunD), 0.0);
  sky += vec3(0.82, 0.88, 1.0) * (pow(md, 1400.0) * 5.0 + pow(md, 40.0) * 0.12) * night;
  outColor = vec4(sky, 1.0);
}`;

const WORLD_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
layout(location=3) in vec3 aColor;
uniform mat4 uView, uProj, uModel, uLightVP;
uniform float uTime, uSway;
out vec3 vWorld, vNormal, vColor;
out vec2 vUv;
out vec4 vLightPos;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  if (uSway > 0.0) {
    float w = sin(uTime * 1.6 + world.x * 0.35 + world.z * 0.42) * 0.06 * uSway * aUv.y;
    world.x += w; world.z += w * 0.6;
  }
  vWorld = world.xyz;
  vNormal = mat3(uModel) * aNormal;
  vUv = aUv;
  vColor = aColor;
  vLightPos = uLightVP * world;
  gl_Position = uProj * uView * world;
}`;

const WORLD_FRAG = `#version 300 es
precision highp float;
in vec3 vWorld, vNormal, vColor;
in vec2 vUv;
in vec4 vLightPos;
uniform sampler2D uTex, uShadowMap;
uniform vec3 uSunDir, uSunColor, uAmbient, uFogColor, uCamPos;
uniform float uFogDensity, uFogStart, uEmissive, uShadowStrength, uAlpha, uSpecular;
uniform vec2 uShadowTexel;
uniform float uShadowOn;
out vec4 outColor;

float shadowFactor(vec4 lp) {
  if (uShadowOn < 0.5) return 1.0;
  vec3 p = lp.xyz / lp.w * 0.5 + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  float bias = 0.0022;
  float sum = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      float d = texture(uShadowMap, p.xy + vec2(float(i), float(j)) * uShadowTexel).r;
      sum += (p.z - bias > d) ? 0.0 : 1.0;
    }
  }
  return sum / 9.0;
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 L = normalize(uSunDir);
  vec3 V = normalize(uCamPos - vWorld);
  float ndl = max(dot(N, L), 0.0);
  float sh = shadowFactor(vLightPos);
  sh = mix(1.0, sh, uShadowStrength);
  vec3 base = texture(uTex, vUv).rgb * vColor;
  vec3 ambient = uAmbient * (0.42 + 0.58 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 lit = base * (ambient + uSunColor * ndl * sh);
  vec3 H = normalize(L + V);
  lit += uSunColor * pow(max(dot(N, H), 0.0), 42.0) * uSpecular * sh;
  lit += base * uEmissive;
  float d = distance(vWorld, uCamPos);
  float fog = 1.0 - exp(-uFogDensity * max(d - uFogStart, 0.0));
  vec3 col = mix(lit, uFogColor, clamp(fog, 0.0, 0.94));
  outColor = vec4(col, uAlpha);
}`;

const SHADOW_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uLightVP, uModel;
void main() { gl_Position = uLightVP * uModel * vec4(aPos, 1.0); }`;

const SHADOW_FRAG = `#version 300 es
precision highp float;
void main() {}`;

const PART_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aColor; // rgb + size
uniform mat4 uView, uProj;
uniform float uPxScale;
out vec4 vColor;
void main() {
  gl_Position = uProj * uView * vec4(aPos, 1.0);
  float dist = max(gl_Position.w, 0.5);
  gl_PointSize = clamp(aColor.w * uPxScale / dist, 1.5, 48.0);
  vColor = aColor;
}`;

const PART_FRAG = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;
  float glow = exp(-r * r * 4.0);
  outColor = vec4(vColor.rgb * glow * 1.65 + vec3(glow * 0.18), glow * vColor.a * 0.9);
}`;

const POST_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const BRIGHT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
out vec4 outColor;
void main() {
  vec3 c = texture(uScene, vUv).rgb;
  float lum = max(c.r, max(c.g, c.b));
  outColor = vec4(max(c - vec3(0.72), vec3(0.0)) * smoothstep(0.72, 1.2, lum), 1.0);
}`;

const BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;
uniform float uTexel;
out vec4 outColor;
void main() {
  vec3 sum = texture(uTex, vUv).rgb * 0.227;
  sum += texture(uTex, vUv + uDir * uTexel * 1.385).rgb * 0.316;
  sum += texture(uTex, vUv - uDir * uTexel * 1.385).rgb * 0.316;
  sum += texture(uTex, vUv + uDir * uTexel * 3.23).rgb * 0.070;
  sum += texture(uTex, vUv - uDir * uTexel * 3.23).rgb * 0.070;
  outColor = vec4(sum, 1.0);
}`;

const POST_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene, uBloom;
uniform vec2 uTexel;
uniform float uBloomStrength, uExposure, uTod, uVignette;
out vec4 outColor;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 sampleFxaa(vec2 uv) {
  vec3 rgbM = texture(uScene, uv).rgb;
  float lumM = dot(rgbM, vec3(0.299, 0.587, 0.114));
  float lumN = dot(texture(uScene, uv + vec2(0.0, -uTexel.y)).rgb, vec3(0.299, 0.587, 0.114));
  float lumS = dot(texture(uScene, uv + vec2(0.0, uTexel.y)).rgb, vec3(0.299, 0.587, 0.114));
  float lumW = dot(texture(uScene, uv + vec2(-uTexel.x, 0.0)).rgb, vec3(0.299, 0.587, 0.114));
  float lumE = dot(texture(uScene, uv + vec2(uTexel.x, 0.0)).rgb, vec3(0.299, 0.587, 0.114));
  float lMin = min(lumM, min(min(lumN, lumS), min(lumW, lumE)));
  float lMax = max(lumM, max(max(lumN, lumS), max(lumW, lumE)));
  if (lMax - lMin < 0.045) return rgbM;
  vec2 dir = vec2(-(lumN - lumS), (lumW - lumE));
  float dirRed = min(1.0, dot(abs(dir), vec2(1.0 / max(lMax - lMin, 0.001))) * 0.5);
  vec3 rgbA = 0.5 * (texture(uScene, uv + vec2(uTexel.x * dirRed * 0.5, 0.0)).rgb + texture(uScene, uv - vec2(uTexel.x * dirRed * 0.5, 0.0)).rgb);
  return mix(rgbM, rgbA, 0.55);
}

void main() {
  vec3 scene = sampleFxaa(vUv);
  vec3 bloom = texture(uBloom, vUv).rgb;
  vec3 col = scene + bloom * uBloomStrength;
  // mild warm/cool grade by time of day
  float sunset = exp(-pow((sin((uTod - 0.25) * 6.2831853) - 0.02) * 3.4, 2.0));
  vec3 grade = mix(vec3(1.02, 1.0, 0.98), vec3(1.05, 0.97, 0.90), sunset);
  col *= grade * uExposure;
  col = aces(col);
  col = pow(col, vec3(1.0 / 2.2));
  // vivid but controlled saturation
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(luma), col, 1.24);
  vec2 p = vUv * 2.0 - 1.0;
  col *= 1.0 - uVignette * dot(p, p) * 0.38;
  outColor = vec4(col, 1.0);
}`;

function compileShader(gl, type, source) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('Shader compile failed: ' + log);
  }
  return sh;
}

function createProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    throw new Error('Program link failed: ' + log);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return prog;
}

function uniformsFor(gl, prog, names) {
  const map = {};
  for (const n of names) map[n] = gl.getUniformLocation(prog, n);
  return map;
}

function makeQuadVao(gl) {
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  return vao;
}

function makeMeshVao(gl, vertices) {
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const stride = 44;
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 3, gl.FLOAT, false, stride, 32);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  return { vao, buf, count: Math.floor(vertices.length / 11) };
}

function makeWaterVao(gl, minX, maxX, minZ, maxZ, y, uTile) {
  const w = maxX - minX, d = maxZ - minZ;
  const v = new Float32Array([
    minX, y, minZ, 0, 0,
    maxX, y, minZ, w * uTile, 0,
    minX, y, maxZ, 0, d * uTile,
    maxX, y, minZ, w * uTile, 0,
    maxX, y, maxZ, w * uTile, d * uTile,
    minX, y, maxZ, 0, d * uTile,
  ]);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  return { vao, buf, count: 6 };
}

export class GlRenderer {
  constructor(canvas2d, container) {
    this.canvas2d = canvas2d;
    this.container = container;
    this.supported = false;
    this.good = false;
    this.glCanvas = document.createElement('canvas');
    this.glCanvas.id = 'gl-canvas';
    this.glCanvas.setAttribute('aria-hidden', 'true');
    this.glCanvas.style.cssText = 'position:absolute;pointer-events:none;z-index:1;background:#000;border-radius:4px;';
    container.appendChild(this.glCanvas);
    this.ui = new GlOverlayUi(container, canvas2d);
    this.worldKey = '';
    this.worldReady = false;
    this.staticBuckets = [];
    this.waterMeshes = [];
    this.dynVao = null;
    this.rect = { left: 0, top: 0, width: 320, height: 240 };
    this.particleConfigs = [];
    this.particleSeeds = [];
    this.camYaw = 0;
    this.camPos = null;
    this.camInit = false;
    this.lastTime = 0;
    this.time = 0;
    this.frame = 0;
    this.#init();
  }

  #init() {
    let gl = null;
    try {
      gl = this.glCanvas.getContext('webgl2', {
        antialias: true, alpha: false, depth: true, stencil: false,
        powerPreference: 'high-performance', preserveDrawingBuffer: false,
      });
    } catch { gl = null; }
    if (!gl) { this.ui.setFallback(); return; }
    this.gl = gl;
    try {
      this.textures = createProceduralTextures(gl);
      this.progSky = createProgram(gl, SKY_VERT, SKY_FRAG);
      this.uSky = uniformsFor(gl, this.progSky, ['uCamRight', 'uCamUp', 'uCamFwd', 'uTanHalf', 'uAspect', 'uTod', 'uTime', 'uSunDir']);
      this.progWorld = createProgram(gl, WORLD_VERT, WORLD_FRAG);
      this.uWorld = uniformsFor(gl, this.progWorld, [
        'uView', 'uProj', 'uModel', 'uLightVP', 'uTime', 'uSway', 'uTex', 'uShadowMap',
        'uSunDir', 'uSunColor', 'uAmbient', 'uFogColor', 'uCamPos', 'uFogDensity',
        'uFogStart', 'uEmissive', 'uShadowStrength', 'uAlpha', 'uSpecular', 'uShadowTexel', 'uShadowOn',
      ]);
      this.progShadow = createProgram(gl, SHADOW_VERT, SHADOW_FRAG);
      this.uShadow = uniformsFor(gl, this.progShadow, ['uLightVP', 'uModel']);
      this.progWater = createProgram(gl, WATER_VERT, WATER_FRAG);
      this.uWater = uniformsFor(gl, this.progWater, [
        'uView', 'uProj', 'uNormalMap', 'uTime', 'uTint', 'uSunDir', 'uSunColor', 'uSkyColor',
        'uCamPos', 'uBounds', 'uLava', 'uFogDensity', 'uFogColor',
      ]);
      this.progPart = createProgram(gl, PART_VERT, PART_FRAG);
      this.uPart = uniformsFor(gl, this.progPart, ['uView', 'uProj', 'uPxScale']);
      this.progBright = createProgram(gl, POST_VERT, BRIGHT_FRAG);
      this.uBright = uniformsFor(gl, this.progBright, ['uScene']);
      this.progBlur = createProgram(gl, POST_VERT, BLUR_FRAG);
      this.uBlur = uniformsFor(gl, this.progBlur, ['uTex', 'uDir', 'uTexel']);
      this.progPost = createProgram(gl, POST_VERT, POST_FRAG);
      this.uPost = uniformsFor(gl, this.progPost, ['uScene', 'uBloom', 'uTexel', 'uBloomStrength', 'uExposure', 'uTod', 'uVignette']);
      this.quadVao = makeQuadVao(gl);
      this.supported = true;
      this.good = true;
      // Adaptive quality: identify software WebGL rasterizers (SwiftShader/llvmpipe) and
      // run a lighter, frame-pacing-safe path so WASM/audio never starves (Chromium headless audit).
      let rendererName = '';
      try {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        rendererName = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      } catch {}
      this.softwareRender = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(rendererName));
      this.qualityScale = this.softwareRender ? 0.35 : 1.0;
      this.shadowsOn = !this.softwareRender;
      this.perfAvg = 0;
      this.perfFrames = 0;
      this.lastSoftDraw = 0;
      this.softDrawKey = '';
      this.fixedQuality = false;
      this.partBuf = gl.createBuffer();
      this.partVao = gl.createVertexArray();
      gl.bindVertexArray(this.partVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.partBuf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      this.#createShadowTarget();
      this.#resize();
      this.resizeObserver = new ResizeObserver(() => this.#resize());
      this.resizeObserver.observe(this.canvas2d);
      window.addEventListener('resize', () => this.#resize());
      window.addEventListener('orientationchange', () => this.#resize());
    } catch (err) {
      this.supported = false;
      this.good = false;
      this.ui.setFallback();
      try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
    }
  }

  #createShadowTarget() {
    const gl = this.gl;
    const size = 1024;
    this.shadowTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.shadowFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.shadowSize = size;
  }

  #makeTarget(w, h) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h };
  }

  #resize() {
    if (!this.good) return;
    const gl = this.gl;
    const r = this.canvas2d.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    const parent = this.container.getBoundingClientRect();
    const cs = getComputedStyle(this.container);
    const bl = parseFloat(cs.borderLeftWidth) || 0;
    const bt = parseFloat(cs.borderTopWidth) || 0;
    const left = Math.max(0, r.left - parent.left - bl);
    const top = Math.max(0, r.top - parent.top - bt);
    this.rect = { left, top, width: r.width, height: r.height };
    this.glCanvas.style.left = left + 'px';
    this.glCanvas.style.top = top + 'px';
    this.glCanvas.style.width = r.width + 'px';
    this.glCanvas.style.height = r.height + 'px';
    this.ui.layout(left, top, r.width, r.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 3) * (this.qualityScale || 1);
    const bw = Math.max(64, Math.round(r.width * dpr));
    const bh = Math.max(48, Math.round(r.height * dpr));
    if (this.glCanvas.width !== bw || this.glCanvas.height !== bh) {
      this.glCanvas.width = bw;
      this.glCanvas.height = bh;
      if (this.sceneTarget) {
        gl.deleteTexture(this.sceneTarget.tex);
        gl.deleteFramebuffer(this.sceneTarget.fbo);
        gl.deleteRenderbuffer(this.sceneDepth);
        gl.deleteTexture(this.bloomA.tex);
        gl.deleteFramebuffer(this.bloomA.fbo);
        gl.deleteTexture(this.bloomB.tex);
        gl.deleteFramebuffer(this.bloomB.fbo);
      }
      this.sceneTarget = this.#makeTarget(bw, bh);
      this.sceneDepth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.sceneDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, bw, bh);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneTarget.fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.sceneDepth);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const hw = Math.max(32, bw >> 1), hh = Math.max(24, bh >> 1);
      this.bloomA = this.#makeTarget(hw, hh);
      this.bloomB = this.#makeTarget(hw, hh);
    }
    this.width = bw;
    this.height = bh;
  }

  #buildWorld(key, zoneId, era) {
    const builder = new MeshBuilder();
    const world = buildZoneWorld(builder, zoneId, era, ZONE_DATA);
    const buckets = packBuckets(builder);
    const gpuBuckets = [];
    for (const b of buckets) {
      gpuBuckets.push({ name: b.name, gpu: makeMeshVao(this.gl, b.vertices) });
    }
    this.staticBuckets = gpuBuckets;
    this.waterMeshes = [];
    for (const w of world.waters) {
      this.waterMeshes.push({
        gpu: makeWaterVao(this.gl, w.minX, w.maxX, w.minZ, w.maxZ, w.y, w.tile || 0.25),
        tint: w.tint,
        bounds: [w.minX, w.minZ, w.maxX, w.maxZ],
        lava: w.kind === 'lava',
      });
    }
    this.particleConfigs = world.particles || [];
    this.particleSeeds = [];
    const zoneSeed = 0x9e3779b9 ^ ((zoneId * 7919 + era * 131) >>> 0);
    for (let i = 0; i < this.particleConfigs.length; i++) {
      const cfg = this.particleConfigs[i];
      const arr = [];
      let s = (zoneSeed + i * 1013904223) >>> 0;
      const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
      const n = Math.min(cfg.count || 60, 400);
      for (let k = 0; k < n; k++) {
        arr.push({
          x: (rand() - 0.5) * 2, y: rand(), z: (rand() - 0.5) * 2,
          phase: rand() * 6.2831853, speed: 0.5 + rand() * 1.5,
        });
      }
      this.particleSeeds.push(arr);
    }
    this.world = world;
    this.worldKey = key;
    this.worldReady = true;
  }

  setAudioInfo(info) {
    this.audioInfo = info;
    this.ui.setAudio(info);
  }

  setTelemetry(tel, dtMs = 16) {
    if (!this.supported) return;
    this.tel = tel;
    this.ui.sync(tel);
    if (!tel) return;
    const mode = tel.mode | 0;
    const zone = tel.zone_id | 0;
    const era = tel.era | 0;
    const isTitle = mode === 0 || mode === 1 || mode === 7;
    const worldZone = isTitle ? TITLE_ZONE : zone;
    const worldEra = isTitle ? 0 : era;
    const key = worldZone + ':' + worldEra;
    if (key !== this.worldKey) this.#buildWorld(key, worldZone, worldEra);
  }

  #skyState(tod) {
    const a = (tod - 0.25) * Math.PI * 2;
    const se = Math.sin(a);
    const sunEl = se;
    const sunDir = [Math.cos(a) * 0.62, Math.max(se, 0.10), -0.78];
    const l = Math.hypot(sunDir[0], sunDir[1], sunDir[2]);
    const sd = [sunDir[0] / l, sunDir[1] / l, sunDir[2] / l];
    const day = smoothstep(-0.18, 0.30, sunEl);
    const sunset = Math.exp(-Math.pow((sunEl - 0.02) * 3.4, 2));
    const night = smoothstep(0.06, -0.22, sunEl);
    const sunDay = [1.18, 1.10, 0.92];
    const sunSet = [1.55, 0.72, 0.34];
    const moon = [0.42, 0.52, 0.78];
    const mix3 = (x, y, t) => [lerp(x[0], y[0], t), lerp(x[1], y[1], t), lerp(x[2], y[2], t)];
    let sunColor = mix3(moon, sunDay, day);
    sunColor = mix3(sunColor, sunSet, Math.min(1, sunset * 0.9));
    const ambDay = [0.46, 0.54, 0.62];
    const ambSet = [0.36, 0.28, 0.42];
    const ambNight = [0.12, 0.17, 0.30];
    let ambient = mix3(ambNight, ambDay, day);
    ambient = mix3(ambient, ambSet, Math.min(1, sunset * 0.7));
    const fogDay = [0.66, 0.82, 0.94];
    const fogSet = [0.95, 0.58, 0.34];
    const fogNight = [0.08, 0.11, 0.20];
    let fog = mix3(fogNight, fogDay, day);
    fog = mix3(fog, fogSet, Math.min(1, sunset * 0.85));
    const skyHorizon = mix3(mix3([0.07, 0.10, 0.22], [0.62, 0.80, 0.95], day), [1.05, 0.48, 0.18], Math.min(1, sunset * 0.9));
    return { sunDir: sd, sunEl, day, sunset, night, sunColor, ambient, fog, skyHorizon };
  }

  render(nowMs) {
    if (!this.good) return;
    const gl = this.gl;
    if (!this.sceneTarget) return;
    const tel = this.tel;
    const dt = Math.min(0.1, Math.max(0, (nowMs - this.lastTime) / 1000));
    this.lastTime = nowMs;
    this.time += dt;
    this.frame++;
    const t0 = performance.now();

    const mode = tel ? tel.mode | 0 : 0;
    // Software WebGL (headless Chromium/SwiftShader) rasterizes on CPU in the GPU process and
    // can starve the AudioWorklet thread. Throttle software draws (4 s) except on mode/zone/era
    // changes (so screenshots always update); hardware GPUs render every frame at native DPR.
    if (this.softwareRender) {
      const nowSoft = performance.now();
      const softKey = tel ? `${tel.mode}:${tel.zone_id}:${tel.era}` : 'none';
      const changed = softKey !== this.softDrawKey;
      if (!changed && this.lastSoftDraw && nowSoft - this.lastSoftDraw < 4000) return;
      this.lastSoftDraw = nowSoft;
      this.softDrawKey = softKey;
    } else if (this.perfAvg > 18 && this.qualityScale <= 0.55 && (this.frame & 1) === 1) {
      return;
    }
    const isTitle = mode === 0 || mode === 1 || mode === 7;
    const tod = isTitle ? 0.748 + Math.sin(this.time * 0.015) * 0.008 : ((tel.time_of_day >>> 0) / 65536);
    const sky = this.#skyState(tod);

    let camPos, target, camRight, camUp, camFwd;
    const px = tel ? tel.link_x : 0;
    const py = tel ? tel.link_y : 0;
    const pz = tel ? tel.link_z : 4.5;
    const rawYaw = tel ? ((tel.link_yaw_u16 >>> 0) / 65536) * Math.PI * 2 : 0;
    if (isTitle) {
      const sway = Math.sin(this.time * 0.05) * 3.0;
      const h = 7.5 + Math.sin(this.time * 0.021) * 0.7;
      camPos = [23 + sway, h, 34 + Math.cos(this.time * 0.04) * 2];
      const tx = -3 - sway * 0.55;
      target = [tx, 8.5, -44];
      camFwd = [target[0] - camPos[0], target[1] - camPos[1], target[2] - camPos[2]];
    } else {
      let da = rawYaw - this.camYaw;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      if (!this.camInit) this.camYaw = rawYaw;
      this.camYaw += da * Math.min(1, dt * 5.0);
      const zid = tel ? tel.zone_id | 0 : 0;
      const isDungeon = zid >= 21 && zid <= 32;
      const indoor = isDungeon || zid === 1 || zid === 6 || zid === 11 || zid === 14 || zid === 15 || zid === 5 || zid === 24;
      const dist = tel && tel.on_epona ? 7.2 : (indoor ? 4.2 : 5.8);
      const eyeY = py + 1.15;
      const ideal = [
        px - Math.sin(this.camYaw) * dist,
        Math.max(1.5, eyeY + 1.55),
        pz + Math.cos(this.camYaw) * dist,
      ];
      if (!this.camPos) this.camPos = ideal.slice();
      const k = Math.min(1, dt * 9.0);
      this.camPos = [
        lerp(this.camPos[0], ideal[0], k),
        lerp(this.camPos[1], ideal[1], k),
        lerp(this.camPos[2], ideal[2], k),
      ];
      camPos = this.camPos;
      target = [px, eyeY, pz];
      camFwd = [px - camPos[0], eyeY - camPos[1], pz - camPos[2]];
    }
    this.camInit = true;
    const fl = Math.hypot(camFwd[0], camFwd[1], camFwd[2]) || 1;
    camFwd = [camFwd[0] / fl, camFwd[1] / fl, camFwd[2] / fl];
    camRight = [camFwd[2], 0, -camFwd[0]];
    const rl = Math.hypot(camRight[0], camRight[2]) || 1;
    camRight = [camRight[0] / rl, 0, camRight[2] / rl];
    camUp = [
      camRight[1] * camFwd[2] - camRight[2] * camFwd[1],
      camRight[2] * camFwd[0] - camRight[0] * camFwd[2],
      camRight[0] * camFwd[1] - camRight[1] * camFwd[0],
    ];
    const aspect = this.width / this.height;
    const fov = (58 * Math.PI) / 180;
    const tanHalf = Math.tan(fov / 2);
    const proj = mat4Perspective(fov, aspect, 0.18, 260);
    const view = mat4LookAt(camPos, target, [0, 1, 0]);

    const dyn = new MeshBuilder();
    if (!isTitle) {
      buildCharacters(dyn, { px, py, pz, yaw: rawYaw, tel, time: this.time, world: this.world, mode });
      if (tel) buildAmbientActors(dyn, tel.zone_id | 0, tel.era | 0, this.time);
    } else {
      const t = tel || {};
      buildCharacters(dyn, {
        px: -8 + Math.sin(this.time * 0.05) * 5, py: 0.0, pz: -18, yaw: 0.4,
        tel: { ...t, on_epona: true, shield_up: false, sword_swing: false, a_context_action: 0 },
        time: this.time, world: this.world, mode, title: true,
      });
    }
    const dynBuckets = packBuckets(dyn);
    let dynVerts = null;
    let dynCount = 0;
    for (const b of dynBuckets) {
      if (b.name === 'white' || b.name === 'dyn') { dynVerts = b.vertices; dynCount = b.count; }
    }
    if (dynVerts) {
      if (!this.dynVao) this.dynVao = makeMeshVao(gl, dynVerts);
      else {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.dynVao.buf);
        gl.bufferData(gl.ARRAY_BUFFER, dynVerts, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        this.dynVao.count = dynCount;
      }
    }

    const sunDir = sky.sunDir;
    const lightCenter = isTitle ? [-4, 0, -8] : [px, py, pz];
    const lightEye = [lightCenter[0] + sunDir[0] * 46, lightCenter[1] + sunDir[1] * 46, lightCenter[2] + sunDir[2] * 46];
    const lightView = mat4LookAt(lightEye, lightCenter, [0, 1, 0]);
    const lightProj = mat4Perspective(58 * Math.PI / 180, 1, 1, 120);
    const lightVP = mat4Multiply(lightProj, lightView);
    const fogDensity = isTitle ? 0.010 : (this.world && this.world.fogDensity ? this.world.fogDensity : (mode >= 21 ? 0.035 : 0.016));
    const fogStart = isTitle ? 18 : (this.world && this.world.fogStart != null ? this.world.fogStart : 14);

    // ---------- Shadow pass ----------
    const shadowOn = Boolean(this.shadowsOn);
    if (shadowOn) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
      gl.viewport(0, 0, this.shadowSize, this.shadowSize);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(this.progShadow);
      gl.uniformMatrix4fv(this.uShadow.uLightVP, false, lightVP);
      gl.uniformMatrix4fv(this.uShadow.uModel, false, mat4Identity());
      for (const b of this.staticBuckets) {
        gl.bindVertexArray(b.gpu.vao);
        gl.drawArrays(gl.TRIANGLES, 0, b.gpu.count);
      }
      if (this.dynVao) {
        gl.bindVertexArray(this.dynVao.vao);
        gl.drawArrays(gl.TRIANGLES, 0, this.dynVao.count);
      }
    }

    // ---------- Main scene into FBO ----------
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneTarget.fbo);
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // Sky dome
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(this.progSky);
    gl.bindVertexArray(this.quadVao);
    gl.uniform3fv(this.uSky.uCamRight, camRight);
    gl.uniform3fv(this.uSky.uCamUp, camUp);
    gl.uniform3fv(this.uSky.uCamFwd, camFwd);
    gl.uniform1f(this.uSky.uTanHalf, tanHalf);
    gl.uniform1f(this.uSky.uAspect, aspect);
    gl.uniform1f(this.uSky.uTod, tod);
    gl.uniform1f(this.uSky.uTime, this.time);
    gl.uniform3fv(this.uSky.uSunDir, sunDir);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // World geometry
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.useProgram(this.progWorld);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(this.uWorld.uShadowMap, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.uWorld.uTex, 0);
    gl.uniformMatrix4fv(this.uWorld.uView, false, view);
    gl.uniformMatrix4fv(this.uWorld.uProj, false, proj);
    gl.uniformMatrix4fv(this.uWorld.uModel, false, mat4Identity());
    gl.uniformMatrix4fv(this.uWorld.uLightVP, false, lightVP);
    gl.uniform1f(this.uWorld.uTime, this.time);
    gl.uniform3fv(this.uWorld.uSunDir, sunDir);
    gl.uniform3fv(this.uWorld.uSunColor, sky.sunColor);
    gl.uniform3fv(this.uWorld.uAmbient, sky.ambient);
    gl.uniform3fv(this.uWorld.uFogColor, sky.fog);
    gl.uniform3fv(this.uWorld.uCamPos, camPos);
    gl.uniform1f(this.uWorld.uFogDensity, fogDensity);
    gl.uniform1f(this.uWorld.uFogStart, fogStart);
    gl.uniform1f(this.uWorld.uShadowStrength, mode >= 21 && mode <= 32 ? 0.45 : 0.78);
    gl.uniform1f(this.uWorld.uAlpha, 1.0);
    gl.uniform1f(this.uWorld.uShadowOn, shadowOn ? 1.0 : 0.0);
    gl.uniform2f(this.uWorld.uShadowTexel, 1 / this.shadowSize, 1 / this.shadowSize);
    gl.uniform1f(this.uWorld.uSway, 0);
    const emissiveByTex = { stained: 0.75, lava: 0.0, white: 0.0 };
    const specByTex = { metal: 0.65, marble: 0.38, stained: 0.25, ice: 0.35, stone: 0.08, cobble: 0.08 };
    for (const b of this.staticBuckets) {
      gl.bindVertexArray(b.gpu.vao);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[b.name] || this.textures.white);
      gl.uniform1f(this.uWorld.uEmissive, emissiveByTex[b.name] || 0.0);
      gl.uniform1f(this.uWorld.uSpecular, specByTex[b.name] || 0.05);
      gl.uniform1f(this.uWorld.uSway, b.name === 'leaf' ? 0.9 : 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, b.gpu.count);
    }
    if (this.dynVao) {
      gl.bindVertexArray(this.dynVao.vao);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.white);
      gl.uniform1f(this.uWorld.uEmissive, 0.0);
      gl.uniform1f(this.uWorld.uSpecular, 0.25);
      gl.uniform1f(this.uWorld.uSway, 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, this.dynVao.count);
    }
    gl.bindVertexArray(null);

    // Water / lava planes
    if (this.waterMeshes.length > 0) {
      gl.useProgram(this.progWater);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.water);
      gl.uniform1i(this.uWater.uNormalMap, 0);
      gl.uniformMatrix4fv(this.uWater.uView, false, view);
      gl.uniformMatrix4fv(this.uWater.uProj, false, proj);
      gl.uniform1f(this.uWater.uTime, this.time);
      gl.uniform3fv(this.uWater.uSunDir, sunDir);
      gl.uniform3fv(this.uWater.uSunColor, sky.sunColor);
      gl.uniform3fv(this.uWater.uSkyColor, sky.skyHorizon);
      gl.uniform3fv(this.uWater.uCamPos, camPos);
      gl.uniform1f(this.uWater.uFogDensity, fogDensity);
      gl.uniform3fv(this.uWater.uFogColor, sky.fog);
      for (const w of this.waterMeshes) {
        gl.bindVertexArray(w.gpu.vao);
        gl.uniform3fv(this.uWater.uTint, w.tint);
        gl.uniform4f(this.uWater.uBounds, w.bounds[0], w.bounds[1], w.bounds[2], w.bounds[3]);
        gl.uniform1f(this.uWater.uLava, w.lava ? 1.0 : 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, w.gpu.count);
      }
      gl.bindVertexArray(null);
    }

    // Particles (additive sprites)
    if (this.particleConfigs.length > 0) {
      const total = this.particleSeeds.reduce((a, s) => a + s.length, 0);
      if (total > 0) {
        if (!this.particleData || this.particleData.length < total * 7) {
          this.particleData = new Float32Array(total * 7);
        }
        let o = 0;
        for (let ci = 0; ci < this.particleConfigs.length; ci++) {
          const cfg = this.particleConfigs[ci];
          const seeds = this.particleSeeds[ci];
          const t = this.time * (cfg.speed || 1);
          for (const s of seeds) {
            let fy = s.y;
            if (cfg.rise) fy = (s.y + t * 0.06 * (cfg.rise || 1)) % 1;
            const sx = cfg.cx + s.x * cfg.rx + Math.sin(t * s.speed + s.phase) * (cfg.wander || 0.4);
            const sz = cfg.cz + s.z * cfg.rz + Math.cos(t * s.speed * 0.8 + s.phase) * (cfg.wander || 0.4);
            const sy = cfg.cy + fy * cfg.ry + Math.sin(t * s.speed * 1.3 + s.phase * 2) * 0.25;
            this.particleData[o++] = sx;
            this.particleData[o++] = sy;
            this.particleData[o++] = sz;
            this.particleData[o++] = cfg.color[0];
            this.particleData[o++] = cfg.color[1];
            this.particleData[o++] = cfg.color[2];
            this.particleData[o++] = cfg.size || 0.16;
          }
        }
        gl.bindVertexArray(this.partVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.partBuf);
        gl.bufferData(gl.ARRAY_BUFFER, this.particleData.subarray(0, o), gl.DYNAMIC_DRAW);
        gl.useProgram(this.progPart);
        gl.uniformMatrix4fv(this.uPart.uView, false, view);
        gl.uniformMatrix4fv(this.uPart.uProj, false, proj);
        gl.uniform1f(this.uPart.uPxScale, this.height * 0.9);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        gl.depthMask(false);
        gl.drawArrays(gl.POINTS, 0, total);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.bindVertexArray(null);
      }
    }

    // ---------- Post processing ----------
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);

    // Bright pass -> bloomA (half res)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomA.fbo);
    gl.viewport(0, 0, this.bloomA.w, this.bloomA.h);
    gl.useProgram(this.progBright);
    gl.bindVertexArray(this.quadVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTarget.tex);
    gl.uniform1i(this.uBright.uScene, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Blur horizontal bloomA -> bloomB
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomB.fbo);
    gl.useProgram(this.progBlur);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomA.tex);
    gl.uniform1i(this.uBlur.uTex, 0);
    gl.uniform2f(this.uBlur.uDir, 1, 0);
    gl.uniform1f(this.uBlur.uTexel, 1 / this.bloomA.w);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Blur vertical bloomB -> bloomA
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomA.fbo);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomB.tex);
    gl.uniform1i(this.uBlur.uTex, 0);
    gl.uniform2f(this.uBlur.uDir, 0, 1);
    gl.uniform1f(this.uBlur.uTexel, 1 / this.bloomB.h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Composite to screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.progPost);
    gl.bindVertexArray(this.quadVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTarget.tex);
    gl.uniform1i(this.uPost.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomA.tex);
    gl.uniform1i(this.uPost.uBloom, 1);
    gl.uniform2f(this.uPost.uTexel, 1 / this.width, 1 / this.height);
    gl.uniform1f(this.uPost.uBloomStrength, 0.95);
    gl.uniform1f(this.uPost.uExposure, 1.24);
    gl.uniform1f(this.uPost.uTod, tod);
    gl.uniform1f(this.uPost.uVignette, 0.32);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);

    if (this.frame % 6 === 0) this.ui.syncMinimap(tel, this.world);

    // Adaptive quality governor (only degrades when the actual frame cost is high)
    const cost = performance.now() - t0;
    this.perfAvg = this.perfAvg ? this.perfAvg * 0.9 + cost * 0.1 : cost;
    this.perfFrames++;
    if (typeof window !== 'undefined') {
      window.__ocarinaGlStats = { cost: Math.round(cost), perfAvg: Math.round(this.perfAvg), qualityScale: this.qualityScale, softwareRender: this.softwareRender, shadowsOn: this.shadowsOn };
    }
    if (!this.fixedQuality && this.perfFrames > 8 && this.frame % 12 === 0) {
      let target = this.qualityScale;
      if (this.perfAvg > 30) target = 0.35;
      else if (this.perfAvg > 20) target = 0.5;
      else if (this.perfAvg > 13) target = 0.7;
      else if (this.perfAvg > 9) target = 0.85;
      else if (this.perfAvg < 5.5 && this.qualityScale < 1) target = Math.min(1.0, this.qualityScale + 0.15);
      const wantShadows = this.qualityScale >= 0.7 && this.perfAvg < 12;
      if (Math.abs(target - this.qualityScale) > 0.01) {
        this.qualityScale = target;
        this.#resize();
      }
      this.shadowsOn = wantShadows && target >= 0.85;
    }
  }
}

export function createGlRenderer({ canvas2d, container }) {
  try {
    const r = new GlRenderer(canvas2d, container);
    return r.supported ? r : null;
  } catch (err) {
    return null;
  }
}
