/* Procedural mesh builder for clean-room low-poly / sculpted 3D models.
 * Vertices are interleaved: px,py,pz, nx,ny,nz, u,v, r,g,b (11 floats).
 */

import { v3norm, v3cross } from './gl-math.js';

export class MeshBuilder {
  constructor() {
    this.buckets = new Map();
  }

  bucket(name) {
    let b = this.buckets.get(name);
    if (!b) {
      b = { data: [] };
      this.buckets.set(name, b);
    }
    return b.data;
  }

  #push(arr, px, py, pz, nx, ny, nz, u, v, r, g, b) {
    arr.push(px, py, pz, nx, ny, nz, u, v, r, g, b);
  }

  #tri(arr, a, b, c, n, uva, uvb, uvc, col) {
    const [nx, ny, nz] = n;
    const [r, g, bl] = col;
    this.#push(arr, a[0], a[1], a[2], nx, ny, nz, uva[0], uva[1], r, g, bl);
    this.#push(arr, b[0], b[1], b[2], nx, ny, nz, uvb[0], uvb[1], r, g, bl);
    this.#push(arr, c[0], c[1], c[2], nx, ny, nz, uvc[0], uvc[1], r, g, bl);
  }

  #quad(arr, a, b, c, d, n, uvs, col) {
    this.#tri(arr, a, b, c, n, uvs[0], uvs[1], uvs[2], col);
    this.#tri(arr, a, c, d, n, uvs[0], uvs[2], uvs[3], col);
  }

  box(bucketName, cx, cy, cz, sx, sy, sz, col = [1, 1, 1], opts = {}) {
    const arr = this.bucket(bucketName);
    const yaw = opts.yaw || 0;
    const uvScale = opts.uvScale || 0.5;
    const hy = sy / 2;
    const hx = sx / 2;
    const hz = sz / 2;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const rot = (x, y, z) => {
      // rotate around Y then translate
      const rx = x * c + z * s;
      const rz = -x * s + z * c;
      return [cx + rx, cy + y, cz + rz];
    };
    const nrot = (x, y, z) => [x * c + z * s, y, -x * s + z * c];
    const faces = [
      { n: [0, 0, 1], pts: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]], w: sx, h: sy },
      { n: [0, 0, -1], pts: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]], w: sx, h: sy },
      { n: [1, 0, 0], pts: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]], w: sz, h: sy },
      { n: [-1, 0, 0], pts: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]], w: sz, h: sy },
      { n: [0, 1, 0], pts: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], w: sx, h: sz },
      { n: [0, -1, 0], pts: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]], w: sx, h: sz },
    ];
    for (const f of faces) {
      const n = nrot(...f.n);
      const [w, h] = [f.w * uvScale, f.h * uvScale];
      const uvs = [[0, 0], [w, 0], [w, h], [0, h]];
      const p = f.pts.map((q) => rot(q[0], q[1], q[2]));
      this.#quad(arr, p[0], p[1], p[2], p[3], n, uvs, col);
    }
  }

  boxBounds(bucketName, minX, minY, minZ, maxX, maxY, maxZ, col = [1, 1, 1], opts = {}) {
    this.box(
      bucketName,
      (minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2,
      Math.abs(maxX - minX), Math.abs(maxY - minY), Math.abs(maxZ - minZ), col, opts,
    );
  }

  cylinder(bucketName, x, yBase, z, rBottom, rTop, h, opts = {}) {
    const arr = this.bucket(bucketName);
    const seg = opts.seg || 12;
    const col = opts.col || [1, 1, 1];
    const uvScale = opts.uvScale || 0.5;
    const yaw = opts.yaw || 0;
    const cap = opts.cap !== false;
    const top = yBase + h;
    const circ = Math.max(rBottom, rTop) * Math.PI * 2;
    for (let i = 0; i < seg; i++) {
      const a0 = yaw + (i / seg) * Math.PI * 2;
      const a1 = yaw + ((i + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const p0b = [x + c0 * rBottom, yBase, z + s0 * rBottom];
      const p1b = [x + c1 * rBottom, yBase, z + s1 * rBottom];
      const p0t = [x + c0 * rTop, top, z + s0 * rTop];
      const p1t = [x + c1 * rTop, top, z + s1 * rTop];
      // normal averaged from side direction + slope
      const slope = (rBottom - rTop) / (h || 0.001);
      const n0 = v3norm([c0, slope, s0]);
      const n1 = v3norm([c1, slope, s1]);
      const u0 = (i / seg) * circ * uvScale;
      const u1 = ((i + 1) / seg) * circ * uvScale;
      const v1 = h * uvScale;
      const [r, g, bl] = col;
      // quad with two normals: build as two tris with their own normals
      this.#push(arr, p0b[0], p0b[1], p0b[2], n0[0], n0[1], n0[2], u0, 0, r, g, bl);
      this.#push(arr, p1b[0], p1b[1], p1b[2], n1[0], n1[1], n1[2], u1, 0, r, g, bl);
      this.#push(arr, p1t[0], p1t[1], p1t[2], n1[0], n1[1], n1[2], u1, v1, r, g, bl);
      this.#push(arr, p0b[0], p0b[1], p0b[2], n0[0], n0[1], n0[2], u0, 0, r, g, bl);
      this.#push(arr, p1t[0], p1t[1], p1t[2], n1[0], n1[1], n1[2], u1, v1, r, g, bl);
      this.#push(arr, p0t[0], p0t[1], p0t[2], n0[0], n1[1], n0[2], u0, v1, r, g, bl);
    }
    if (cap) {
      if (rTop > 0.0001) {
        for (let i = 0; i < seg; i++) {
          const a0 = yaw + (i / seg) * Math.PI * 2;
          const a1 = yaw + ((i + 1) / seg) * Math.PI * 2;
          const p0 = [x, top, z];
          const p1 = [x + Math.cos(a0) * rTop, top, z + Math.sin(a0) * rTop];
          const p2 = [x + Math.cos(a1) * rTop, top, z + Math.sin(a1) * rTop];
          this.#tri(arr, p0, p2, p1, [0, 1, 0], [0.5, 0.5], [(Math.cos(a1) + 1) * 0.5, (Math.sin(a1) + 1) * 0.5], [(Math.cos(a0) + 1) * 0.5, (Math.sin(a0) + 1) * 0.5], col);
        }
      }
      if (rBottom > 0.0001) {
        for (let i = 0; i < seg; i++) {
          const a0 = yaw + (i / seg) * Math.PI * 2;
          const a1 = yaw + ((i + 1) / seg) * Math.PI * 2;
          const p0 = [x, yBase, z];
          const p1 = [x + Math.cos(a0) * rBottom, yBase, z + Math.sin(a0) * rBottom];
          const p2 = [x + Math.cos(a1) * rBottom, yBase, z + Math.sin(a1) * rBottom];
          this.#tri(arr, p0, p1, p2, [0, -1, 0], [0.5, 0.5], [(Math.cos(a0) + 1) * 0.5, (Math.sin(a0) + 1) * 0.5], [(Math.cos(a1) + 1) * 0.5, (Math.sin(a1) + 1) * 0.5], col);
        }
      }
    }
  }

  sphere(bucketName, cx, cy, cz, rx, ry, rz, opts = {}) {
    const arr = this.bucket(bucketName);
    const segU = opts.segU || 12;
    const segV = opts.segV || 8;
    const col = opts.col || [1, 1, 1];
    const uvScale = opts.uvScale || 0.5;
    const [r, g, b] = col;
    const pt = (u, v) => {
      const theta = u * Math.PI * 2;
      const phi = v * Math.PI;
      const sp = Math.sin(phi);
      return [cx + Math.cos(theta) * sp * rx, cy + Math.cos(phi) * ry, cz + Math.sin(theta) * sp * rz];
    };
    const nrm = (u, v) => {
      const theta = u * Math.PI * 2;
      const phi = v * Math.PI;
      const sp = Math.sin(phi);
      return v3norm([Math.cos(theta) * sp / rx, Math.cos(phi) / ry, Math.sin(theta) * sp / rz]);
    };
    for (let iv = 0; iv < segV; iv++) {
      const v0 = iv / segV, v1 = (iv + 1) / segV;
      for (let iu = 0; iu < segU; iu++) {
        const u0 = iu / segU, u1 = (iu + 1) / segU;
        const a = pt(u0, v0), bq = pt(u1, v0), c = pt(u1, v1), d = pt(u0, v1);
        const na = nrm(u0, v0), nb = nrm(u1, v0), nc = nrm(u1, v1), nd = nrm(u0, v1);
        const ua = [u0 * uvScale * 4, v0 * uvScale * 2];
        const ub = [u1 * uvScale * 4, v0 * uvScale * 2];
        const uc = [u1 * uvScale * 4, v1 * uvScale * 2];
        const ud = [u0 * uvScale * 4, v1 * uvScale * 2];
        // tri a,b,c
        this.#push(arr, a[0], a[1], a[2], na[0], na[1], na[2], ua[0], ua[1], r, g, b);
        this.#push(arr, bq[0], bq[1], bq[2], nb[0], nb[1], nb[2], ub[0], ub[1], r, g, b);
        this.#push(arr, c[0], c[1], c[2], nc[0], nc[1], nc[2], uc[0], uc[1], r, g, b);
        // tri a,c,d
        this.#push(arr, a[0], a[1], a[2], na[0], na[1], na[2], ua[0], ua[1], r, g, b);
        this.#push(arr, c[0], c[1], c[2], nc[0], nc[1], nc[2], uc[0], uc[1], r, g, b);
        this.#push(arr, d[0], d[1], d[2], nd[0], nd[1], nd[2], ud[0], ud[1], r, g, b);
      }
    }
  }

  cone(bucketName, x, yBase, z, radius, h, opts = {}) {
    const col = opts.col || [1, 1, 1];
    if (opts.tilt) {
      // simple tapered cone handled by cylinder with cap
    }
    this.cylinder(bucketName, x, yBase, z, radius, 0, h, { ...opts, col, cap: true });
  }

  quad(bucketName, p0, p1, p2, p3, col = [1, 1, 1], opts = {}) {
    const arr = this.bucket(bucketName);
    const n = v3norm(v3cross([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]));
    const us = opts.uvScale || 0.5;
    const w = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) || 1;
    const h = Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]) || 1;
    const uvs = [[0, 0], [w * us, 0], [w * us, h * us], [0, h * us]];
    this.#quad(arr, p0, p1, p2, p3, n, uvs, col);
  }

  // Flat-shaded triangle used for foliage / cap triangles
  tri(bucketName, a, b, c, col = [1, 1, 1], uvScale = 0.5) {
    const arr = this.bucket(bucketName);
    const n = v3norm(v3cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]));
    this.#tri(arr, a, b, c, n, [0, 0], [uvScale, 0], [0, uvScale], col);
  }
}

export function packBuckets(builder) {
  const result = [];
  for (const [name, b] of builder.buckets.entries()) {
    if (b.data.length === 0) continue;
    result.push({ name, vertices: new Float32Array(b.data), count: Math.floor(b.data.length / 11) });
  }
  return result;
}
