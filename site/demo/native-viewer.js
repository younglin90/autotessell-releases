/* Local native mesh viewer: fixed orthographic scale, quaternion orbit and
 * depth-tested opaque faces/edges. No external rendering dependencies. */
(function (global) {
  "use strict";
  const localize = global.NativeLocale ?? {
    text: value => value,
    message: (parts, ...values) => String.raw({ raw: parts }, ...values),
  };
  const multiply = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  function orbit(rotation, dx, dy) {
    const length = Math.hypot(dx, dy);
    if (!length) return rotation.slice();
    const angle = length * 0.008, sine = Math.sin(angle / 2);
    const q = multiply([dy / length * sine, dx / length * sine, 0, Math.cos(angle / 2)], rotation);
    const norm = Math.hypot(...q);
    return q.map((v) => v / norm);
  }
  function matrix([x, y, z, w]) {
    return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
      2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
      2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)];
  }
  function rotate(point, m) {
    return [0, 1, 2].map((i) => m[i] * point[0] + m[3 + i] * point[1] + m[6 + i] * point[2]);
  }
  function bounds(triangles) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const tri of triangles) for (const p of tri) for (let k = 0; k < 3; k++) {
      if (!Number.isFinite(p[k])) throw new Error(localize.text("유효하지 않은 메쉬 좌표입니다."));
      lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]);
    }
    if (!triangles.length) return { center: [0, 0, 0], radius: 1 };
    const center = lo.map((v, k) => v / 2 + hi[k] / 2);
    let radius = 0;
    for (const tri of triangles) for (const p of tri) radius = Math.max(radius, Math.hypot(...p.map((v, k) => v - center[k])));
    return { center, radius: radius || 1 };
  }
  const vertex = `
    attribute vec3 aPosition; attribute vec3 aNormal; attribute vec3 aColor;
    uniform mat3 uRotation; uniform vec2 uScale; uniform vec2 uPan;
    varying vec3 vColor; varying float vLight;
    void main() {
      vec3 p = uRotation * aPosition;
      gl_Position = vec4(p.xy * uScale + uPan, -p.z * 0.25, 1.0);
      vColor = aColor;
      vLight = 0.70 + 0.30 * abs((uRotation * aNormal).z);
    }`;
  const fragment = `
    precision mediump float; varying vec3 vColor; varying float vLight;
    uniform bool uEdges; uniform float uAlpha;
    void main() { gl_FragColor = vec4(vColor * (uEdges ? 1.0 : vLight), uAlpha); }`;

  class NativeMeshViewer {
    static orbit = orbit;
    static matrix = matrix;
    static rotate = rotate;
    static bounds = bounds;
    constructor(canvas, onPick = () => {}) {
      this.canvas = canvas; this.onPick = onPick;
      this.gl = canvas.getContext("webgl", { alpha: true, antialias: true, depth: true });
      if (!this.gl) throw new Error(localize.text("3D 뷰어를 열 수 없습니다. 브라우저의 WebGL 지원을 확인하세요."));
      this.createResources();
      this.colorContext = document.createElement("canvas").getContext("2d"); this.colorCache = new Map();
      this.triangles = []; this.reference = null; this.frame = bounds([]); this.edges = []; this.options = {};
      this.normalized = new Float32Array(); this.zoom = 1; this.drag = null;
      this.createGuideOverlay(); this.resetView(); this.bindEvents();
      this.resizeObserver = new ResizeObserver(() => this.render()); this.resizeObserver.observe(canvas);
      canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); this.lost = true; });
      canvas.addEventListener("webglcontextrestored", () => {
        const triangles = this.triangles, options = this.options;
        this.createResources(); this.triangles = null; this.reference = null; this.lost = false;
        this.setMesh(triangles, options);
      });
    }
    createResources() {
      const gl = this.gl;
      const shader = (type, source) => {
        const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      this.program = gl.createProgram();
      gl.attachShader(this.program, shader(gl.VERTEX_SHADER, vertex));
      gl.attachShader(this.program, shader(gl.FRAGMENT_SHADER, fragment)); gl.linkProgram(this.program);
      if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(this.program));
      this.attributes = ["aPosition", "aNormal", "aColor"].map((name) => gl.getAttribLocation(this.program, name));
      this.uniforms = Object.fromEntries(["uRotation", "uScale", "uPan", "uEdges", "uAlpha"].map((name) => [name, gl.getUniformLocation(this.program, name)]));
      this.buffers = Array.from({ length: 6 }, () => gl.createBuffer());
      this.guideBuffers=Array.from({length:9},()=>gl.createBuffer());
    }
    createGuideOverlay() {
      const parent=this.canvas.parentElement;
      if(!parent)return;
      this.guideOverlay=document.createElement("canvas");this.guideOverlay.className="world-guide-overlay";this.guideOverlay.setAttribute("aria-hidden","true");parent.append(this.guideOverlay);
      this.guideCaption=document.createElement("div");this.guideCaption.className="world-guide-caption";parent.append(this.guideCaption);
      this.originButton=document.createElement("button");this.originButton.type="button";this.originButton.className="btn btn-mini world-origin-fit";this.originButton.textContent=localize.text("원점 포함");this.originButton.title=localize.text("메쉬를 이동하지 않고 실제 원점 (0,0,0)까지 화면에 맞춥니다.");
      this.originButton.addEventListener("click",()=>{
        this.includeOrigin=!this.includeOrigin;this.originButton.textContent=this.includeOrigin?localize.text("모델 맞춤"):localize.text("원점 포함");this.originButton.setAttribute("aria-pressed",String(this.includeOrigin));
        const triangles=this.triangles,options=this.options;this.reference=null;this.zoom=1;this.setMesh(triangles,options);
      });this.originButton.setAttribute("aria-pressed","false");parent.append(this.originButton);
    }
    updateGuideBuffers() {
      if(!this.guideScene||!this.guideBuffers)return;
      const groups=[this.guideScene.floor,this.guideScene.grid,this.guideScene.axes];
      groups.forEach((group,i)=>{
        const positions=group.positions.map((x,j)=>(x-this.frame.center[j%3])/this.frame.radius);
        this.upload(this.guideBuffers[i*3],new Float32Array(positions));this.upload(this.guideBuffers[i*3+1],new Float32Array(positions.length));this.upload(this.guideBuffers[i*3+2],new Float32Array(group.colors));
      });
    }
    drawGuide(offset,mode,alpha) {
      const gl=this.gl,group=offset===0?this.guideScene.floor:offset===3?this.guideScene.grid:this.guideScene.axes;
      this.attributes.forEach((location,i)=>{gl.bindBuffer(gl.ARRAY_BUFFER,this.guideBuffers[offset+i]);gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,3,gl.FLOAT,false,0,0);});
      gl.uniform1i(this.uniforms.uEdges,1);gl.uniform1f(this.uniforms.uAlpha,alpha);gl.drawArrays(mode,0,group.positions.length/3);
    }
    renderGuideOverlay() {
      if(!this.guideOverlay)return;
      const overlay=this.guideOverlay,w=this.canvas.clientWidth,h=this.canvas.clientHeight,dpr=Math.min(global.devicePixelRatio||1,2);
      if(!w||!h)return;
      if(overlay.width!==Math.round(w*dpr)||overlay.height!==Math.round(h*dpr)){overlay.width=Math.round(w*dpr);overlay.height=Math.round(h*dpr);}
      const ctx=overlay.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
      const rotation=matrix(this.rotation),cx=w-53,cy=53;
      const axes=[0,1,2].map(k=>{const p=[0,0,0];p[k]=1;return {k,p:rotate(p,rotation)};}).sort((a,b)=>a.p[2]-b.p[2]);
      for(const {k,p}of axes){
        ctx.strokeStyle="#a8b4c0";ctx.lineWidth=1;ctx.setLineDash([2,3]);ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(cx-p[0]*30,cy+p[1]*30);ctx.stroke();ctx.setLineDash([]);
        const x=cx+p[0]*34,y=cy-p[1]*34,color=global.NativeGuides.colors[k];ctx.strokeStyle=color;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(x,y);ctx.stroke();ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,10,0,2*Math.PI);ctx.fill();ctx.fillStyle="#fff";ctx.font="bold 11px monospace";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText("XYZ"[k],x,y);
      }
      if(this.guideScene){
        const [x,y]=this.projectPoint([0,0,0]),inside=x>=12&&x<=w-12&&y>=12&&y<=h-48;
        const px=Math.max(12,Math.min(w-12,x)),py=Math.max(12,Math.min(h-48,y));
        ctx.strokeStyle="#314b62";ctx.lineWidth=1.5;ctx.setLineDash(inside?[3,2]:[]);ctx.beginPath();ctx.arc(px,py,5,0,2*Math.PI);ctx.stroke();ctx.setLineDash([]);
        if(!inside){const angle=Math.atan2(y-py,x-px);ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(px-Math.cos(angle-.5)*9,py-Math.sin(angle-.5)*9);ctx.moveTo(px,py);ctx.lineTo(px-Math.cos(angle+.5)*9,py-Math.sin(angle+.5)*9);ctx.stroke();}
        this.guideCaption.textContent=localize.message`Y ↑ · 바닥 Y=${global.NativeGuides.format(this.guideScene.floorY)} · XZ 격자 간격 ${global.NativeGuides.format(this.guideScene.spacing)}`;
        this.guideCaption.title=localize.text("바닥은 원본 모델의 최저 Y 위치입니다. 원점 표시는 실제 세계 좌표 (0,0,0)의 투영 위치이며, 메쉬 뒤에서도 점선으로 표시합니다.");
      }else this.guideCaption.textContent=localize.text("X 빨강 · Y 초록 ↑ · Z 파랑");
      this.originButton.disabled=!this.guideScene;
    }
    resetView() {
      this.pan = [0, 0];
      if (this.options?.plane) { this.facePlane(this.options.plane); return; }
      // Y-up isometric view: the ground reads as a floor, without camera roll.
      const pitch=Math.atan(1/Math.sqrt(2));
      this.rotation = multiply([Math.sin(pitch/2),0,0,Math.cos(pitch/2)],
        [0,Math.sin(-Math.PI/8),0,Math.cos(-Math.PI/8)]);
      this.zoom = 1; this.render();
    }
    facePlane(plane) {
      const n = plane.normal, raw = n[2] < -0.999999999 ? [1, 0, 0, 0] : [n[1], -n[0], 0, 1 + n[2]];
      const norm = Math.hypot(...raw), align = raw.map(x => x / norm);
      const u = rotate(plane.u, matrix(align)), angle = -Math.atan2(u[1], u[0]);
      this.rotation = multiply([0, 0, Math.sin(angle / 2), Math.cos(angle / 2)], align);
      this.zoom = 1; this.render();
    }
    pickEdge(x, y) {
      let chosen = -1, best = 8 * 8, bestDepth = -Infinity;
      for (let i = 0; i < (this.options.edges?.length || 0); i++) {
        if (!this.options.edgeGroupOf?.(i)) continue;
        const [a, b] = this.options.edges[i].map(p => this.projectPoint(p));
        const dx = b[0]-a[0], dy = b[1]-a[1], t = Math.max(0, Math.min(1, ((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1)));
        const d = (x-a[0]-t*dx)**2+(y-a[1]-t*dy)**2;
        const depth = a[2] + t * (b[2]-a[2]);
        // Check occlusion at the closest point on the candidate, not at the
        // mouse (which can sit just outside the silhouette tolerance).
        if (d <= best && this.triangles?.length) {
          const front = NativeMeshViewer.prototype.depthAt.call(this,a[0]+t*dx,a[1]+t*dy);
          if (depth < front - 1e-5) continue;
        }
        if (d < best - 1e-8 || (Math.abs(d-best) <= 1e-8 && depth > bestDepth)) { best = d; bestDepth = depth; chosen = i; }
      }
      return chosen;
    }
    rgb(css) {
      if (this.colorCache.has(css)) return this.colorCache.get(css);
      this.colorContext.fillStyle = css;
      const normalized = this.colorContext.fillStyle;
      let color;
      if (normalized.startsWith("#")) {
        const hex = normalized.length === 4 ? normalized.slice(1).split("").map((x) => x + x).join("") : normalized.slice(1, 7);
        color = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      } else {
        color = (normalized.match(/[\d.]+/g) || [201, 214, 228]).slice(0, 3).map((v) => Number(v) / 255);
      }
      this.colorCache.set(css, color); return color;
    }
    upload(buffer, values) {
      const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, values, gl.STATIC_DRAW);
    }
    setMesh(triangles, options = {}) {
      const reference = options.reference?.length ? options.reference : triangles;
      const changed = triangles !== this.triangles || reference !== this.reference || options.edges !== this.options.edges;
      this.options = options;
      if (changed) {
        if (reference !== this.reference) {
          this.frame = global.NativeGuides ? global.NativeGuides.framing(reference,!!this.includeOrigin) : bounds(reference);
          this.guideScene = global.NativeGuides?.build(reference);
          this.updateGuideBuffers?.();
        }
        this.reference = reference; this.triangles = triangles;
        const positions = new Float32Array(triangles.length * 9), normals = new Float32Array(positions.length);
        const edgeMap = new Map(), key = (p) => p.map((v) => v.toFixed(9)).join(",");
        for (let i = 0; i < triangles.length; i++) {
          const tri = triangles[i].map((p) => p.map((v, k) => (v - this.frame.center[k]) / this.frame.radius));
          const a = tri[1].map((v, k) => v - tri[0][k]), b = tri[2].map((v, k) => v - tri[0][k]);
          const normal = options.normalOf?.(i) || [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
          const length = Math.hypot(...normal) || 1;
          for (let j = 0; j < 3; j++) { positions.set(tri[j], i * 9 + j * 3); normals.set(normal.map((v) => v / length), i * 9 + j * 3); }
          if (options.edges == null) for (let j = 0; j < 3; j++) {
            const p = tri[j], q = tri[(j + 1) % 3], ka = key(p), kb = key(q), id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
            const edge = edgeMap.get(id) || { count: 0, groups: new Set(), positions: [...p, ...q] };
            edge.count++; edge.groups.add(options.groupOf?.(i)); edgeMap.set(id, edge);
          }
        }
        this.normalized = positions;
        this.edges = options.edges != null
          ? options.edges.map((edge) => ({ groups: new Set(), positions: edge.flatMap((p) => p.map((v, k) => (v - this.frame.center[k]) / this.frame.radius)) }))
          : [...edgeMap.values()].filter((edge) => !options.groups || edge.count === 1 || edge.groups.size > 1);
        this.upload(this.buffers[0], positions); this.upload(this.buffers[1], normals);
        this.upload(this.buffers[3], new Float32Array(this.edges.flatMap((edge) => edge.positions)));
        this.upload(this.buffers[4], new Float32Array(this.edges.length * 6));
      }
      const colors = new Float32Array(triangles.length * 9);
      for (let i = 0; i < triangles.length; i++) {
        const color = this.rgb(options.fill?.(i) || "#c9d6e4");
        for (let j = 0; j < 3; j++) colors.set(color, i * 9 + j * 3);
      }
      this.upload(this.buffers[2], colors);
      const edgeColors = new Float32Array(this.edges.length * 6);
      this.edges.forEach((edge, i) => {
        const hot = (options.groups && [...edge.groups].some((group) => options.selected?.has(group))) || options.edgeSelected?.has(options.edgeGroupOf?.(i));
        const color = hot ? [224 / 255, 76 / 255, 10 / 255] : [23 / 255, 50 / 255, 79 / 255];
        edgeColors.set(color, i * 6); edgeColors.set(color, i * 6 + 3);
      });
      this.upload(this.buffers[5], edgeColors); this.render();
    }
    scale() {
      const width = Math.max(1, this.canvas.clientWidth), height = Math.max(1, this.canvas.clientHeight), size = Math.min(width, height);
      return [this.zoom * 0.82 * size / width, this.zoom * 0.82 * size / height];
    }
    render() {
      if (!this.gl || this.lost) return;
      const gl = this.gl, canvas = this.canvas, dpr = Math.min(global.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr)), height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      gl.viewport(0, 0, width, height); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
      gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.renderGuideOverlay();
      if (!this.triangles.length && !this.edges.length) return;
      gl.useProgram(this.program); gl.uniformMatrix3fv(this.uniforms.uRotation, false, matrix(this.rotation));
      gl.uniform2fv(this.uniforms.uScale, this.scale());
      gl.uniform2fv(this.uniforms.uPan, this.pan);
      const attributes = (offset) => this.attributes.forEach((location, i) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[offset + i]); gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
      });
      gl.uniform1f(this.uniforms.uAlpha,1);
      if(this.guideScene) {
        gl.depthMask(false);gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        this.drawGuide(0,gl.TRIANGLES,.42);this.drawGuide(3,gl.LINES,.75);
        gl.disable(gl.BLEND);gl.depthMask(true);gl.uniform1f(this.uniforms.uAlpha,1);
      }
      attributes(0); gl.uniform1i(this.uniforms.uEdges, 0);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
      gl.drawArrays(gl.TRIANGLES, 0, this.triangles.length * 3); gl.disable(gl.POLYGON_OFFSET_FILL);
      if (this.options.groups || this.options.wire || this.options.section) {
        attributes(3); gl.uniform1i(this.uniforms.uEdges, 1); gl.lineWidth(1);
        gl.drawArrays(gl.LINES, 0, this.edges.length * 2);
      }
      if(this.guideScene) {gl.depthMask(false);this.drawGuide(6,gl.LINES,1);gl.depthMask(true);}
    }
    projectPoint(point) {
      const p = rotate(point.map((v, k) => (v - this.frame.center[k]) / this.frame.radius), matrix(this.rotation));
      const s = this.scale(), w = this.canvas.clientWidth, h = this.canvas.clientHeight;
      return [w * (1 + p[0] * s[0] + this.pan[0]) / 2, h * (1 - p[1] * s[1] - this.pan[1]) / 2, p[2]];
    }
    depthAt(x,y) {
      let depth=-Infinity;
      for(const triangle of this.triangles || []) {
        const [a,b,c]=triangle.map(p=>this.projectPoint(p)),d=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);
        if(Math.abs(d)<1e-10)continue;
        const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/d,v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/d;
        if(u>=-1e-8&&v>=-1e-8&&u+v<=1+1e-8)depth=Math.max(depth,u*a[2]+v*b[2]+(1-u-v)*c[2]);
      }
      return depth;
    }
    pick(x, y) {
      let chosen = -1, depth = -Infinity;
      for (let i = 0; i < this.triangles.length; i++) {
        const [a, b, c] = this.triangles[i].map((p) => this.projectPoint(p));
        const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
        if (Math.abs(d) < 1e-10) continue;
        const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
        const v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
        const z = u * a[2] + v * b[2] + (1 - u - v) * c[2];
        if (u >= 0 && v >= 0 && u + v <= 1 && z > depth) { chosen = i; depth = z; }
      }
      return chosen;
    }
    bindEvents() {
      const canvas = this.canvas;
      canvas.addEventListener("contextmenu", (event) => event.preventDefault());
      canvas.addEventListener("pointerdown", (event) => {
        if (this.drag || (event.button !== 0 && event.button !== 2)) return;
        const panning = event.button === 2;
        this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
          rotation: this.rotation.slice(), pan: this.pan.slice(), panning, moved: false };
        canvas.setPointerCapture(event.pointerId);
      });
      canvas.addEventListener("pointermove", (event) => {
        const drag = this.drag;
        if (!drag || drag.id !== event.pointerId || !(event.buttons & (drag.panning ? 2 : 1))) return;
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        drag.moved ||= Math.hypot(dx, dy) > 3;
        if (drag.panning) {
          this.pan = [drag.pan[0] + 2 * dx / Math.max(1, canvas.clientWidth),
                      drag.pan[1] - 2 * dy / Math.max(1, canvas.clientHeight)];
        } else {
          this.rotation = orbit(drag.rotation, dx, dy);
        }
        this.render();
      });
      canvas.addEventListener("pointerup", (event) => {
        if (!this.drag || this.drag.id !== event.pointerId) return;
        const click = !this.drag.panning && event.button === 0 && !this.drag.moved;
        this.drag = null;
        if (click) {
          const rect = canvas.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
          const edge = this.options.edgePick ? this.pickEdge(x, y) : -1;
          if (edge >= 0) this.options.edgePick(edge);
          else { const index = this.pick(x, y); if (index >= 0) this.onPick(index); }
        }
      });
      const cancelDrag = (event) => {
        if (this.drag?.id === event.pointerId) this.drag = null;
      };
      canvas.addEventListener("pointercancel", cancelDrag);
      canvas.addEventListener("lostpointercapture", cancelDrag);
      canvas.addEventListener("wheel", (event) => {
        event.preventDefault(); this.zoom = Math.max(0.05, Math.min(40, this.zoom * Math.exp(-event.deltaY * 0.001))); this.render();
      }, { passive: false });
    }
  }
  global.NativeMeshViewer = NativeMeshViewer;
})(typeof window === "undefined" ? globalThis : window);
