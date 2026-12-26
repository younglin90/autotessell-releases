/* Local display correspondence only: nearest source triangle for a published
 * boundary triangle. This never changes the authoritative wall selection. */
(function (global) {
  "use strict";
  const sub = (a, b) => a.map((v, k) => v - b[k]);
  const dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  function normal(tri) { const n = cross(sub(tri[1], tri[0]), sub(tri[2], tri[0])); return n.map((v) => v / (Math.hypot(...n) || 1)); }
  function distanceSquared(p, [a, b, c]) {
    const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0 && d2 <= 0) return dot(ap, ap);
    const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) return dot(bp, bp);
    const vc = d1 * d4 - d3 * d2;
    const edge = (origin, vector, t) => dot(sub(p, origin.map((v, k) => v + t * vector[k])), sub(p, origin.map((v, k) => v + t * vector[k])));
    if (vc <= 0 && d1 >= 0 && d3 <= 0) return edge(a, ab, d1 / (d1 - d3));
    const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0 && d5 <= d6) return dot(cp, cp);
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) return edge(a, ac, d2 / (d2 - d6));
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return edge(b, sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6));
    const denominator = va + vb + vc;
    if (!denominator) return Math.min(dot(ap, ap), dot(bp, bp), dot(cp, cp));
    const v = vb / denominator, w = vc / denominator;
    const delta = sub(p, a.map((x, k) => x + ab[k] * v + ac[k] * w));
    return dot(delta, delta);
  }
  class NativeSurfaceGroups {
    constructor(triangles, groups) {
      this.rows = triangles.map((tri, i) => ({ tri, group: groups.get(i), normal: normal(tri),
        lo: [0, 1, 2].map((k) => Math.min(...tri.map((p) => p[k]))),
        hi: [0, 1, 2].map((k) => Math.max(...tri.map((p) => p[k]))) }));
      const build = (rows) => {
        const lo = [0, 1, 2].map((k) => rows.reduce((v, r) => Math.min(v, r.lo[k]), Infinity));
        const hi = [0, 1, 2].map((k) => rows.reduce((v, r) => Math.max(v, r.hi[k]), -Infinity));
        if (rows.length <= 8) return { lo, hi, rows };
        const axis = [0, 1, 2].sort((a, b) => (hi[b] - lo[b]) - (hi[a] - lo[a]))[0];
        rows.sort((a, b) => (a.lo[axis] / 2 + a.hi[axis] / 2) - (b.lo[axis] / 2 + b.hi[axis] / 2));
        const mid = Math.floor(rows.length / 2);
        return { lo, hi, children: [build(rows.slice(0, mid)), build(rows.slice(mid))] };
      };
      this.root = this.rows.length ? build(this.rows.slice()) : null;
      this.tolerance = this.root ? Math.max(...this.root.hi.map((v, k) => v - this.root.lo[k])) ** 2 * 1e-20 : 0;
    }
    nearest(point, n) {
      let best = Infinity, alignment = -Infinity, group = null;
      const bound = (node) => point.reduce((sum, v, k) => sum + Math.max(node.lo[k] - v, 0, v - node.hi[k]) ** 2, 0);
      const visit = (node) => {
        if (!node || bound(node) > best + this.tolerance) return;
        if (node.rows) for (const row of node.rows) {
          const distance = distanceSquared(point, row.tri), facing = dot(n, row.normal);
          if (distance < best - this.tolerance || (Math.abs(distance - best) <= this.tolerance && facing > alignment)) {
            best = distance; alignment = facing; group = row.group;
          }
        } else {
          const [a, b] = node.children;
          if (bound(a) <= bound(b)) { visit(a); visit(b); } else { visit(b); visit(a); }
        }
      };
      visit(this.root); return group;
    }
    map(triangles, kind = null) {
      return triangles.map((tri, i) => kind?.[i] === 1 ? null
        : this.nearest([0, 1, 2].map((k) => tri[0][k] / 3 + tri[1][k] / 3 + tri[2][k] / 3), normal(tri)));
    }
    static distanceSquared = distanceSquared;
  }
  global.NativeSurfaceGroups = NativeSurfaceGroups;
})(typeof window === "undefined" ? globalThis : window);
