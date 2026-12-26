// AutoTessell web demo: the real desktop GUI (native.html / native.js / the 3D
// viewer) runs unchanged in the browser.  Only the local bridge API it talks to
// is answered here, from results the native engine computed for the bundled
// example shapes (data/index.json, recorded by record.py).
(() => {
  "use strict";
  const DATA = "data/";
  const realFetch = window.fetch.bind(window);
  let index = null;
  const indexReady = realFetch(DATA + "index.json").then((r) => r.json()).then((j) => (index = j));
  const cache = new Map();
  const load = (rel) => {
    if (!cache.has(rel)) cache.set(rel, realFetch(DATA + rel).then((r) => {
      if (!r.ok) throw new Error(rel);
      return rel.endsWith(".stl") ? r.arrayBuffer() : r.json();
    }));
    return cache.get(rel);
  };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const refuse = (status, detail) => json({ detail }, status);
  const jobs = new Map();   // demo job id -> sample
  const runs = new Map();   // demo run id -> { job, key, rec, started, settings }
  let serial = 0;
  const id = (prefix) => `${prefix}${Date.now().toString(16)}${(serial++).toString(16)}`;

  function runKey(body) {
    const layers = Number(body.boundary_layers) > 0 ? 3 : 0;
    return `${body.mesh_family}-bl${layers}`;
  }

  async function handle(url, init) {
    await indexReady;
    const method = (init?.method || "GET").toUpperCase();
    const path = url.pathname;
    if (path === "/health") return json(await load(index.common["/health"]));
    if (path === "/api/system/availability") return refuse(503, "웹 데모에서는 시스템 사용량을 보여 주지 않습니다.");
    if (path === "/api/diagnostics/bug-report" || path === "/api/diagnostics/bug-report/send")
      return refuse(503, "웹 데모에서는 버그 리포트를 보내지 않습니다.");
    if (path === "/api/jobs" && method === "POST") {
      const file = init.body instanceof FormData ? init.body.get("file") : null;
      const sample = file && index.samples[file.name];
      if (!sample) return refuse(415, "웹 데모에서는 예제 형상만 열 수 있습니다. 내 파일은 설치판에서 열어 주세요.");
      const job = id("demo");
      jobs.set(job, { sample, runs: [] });
      return json({ job_id: job, filename: file.name }, 201);
    }
    const m = path.match(/^\/api\/jobs\/([^/]+)(?:\/(.*))?$/);
    if (!m) return refuse(404, "웹 데모에서 지원하지 않는 요청입니다.");
    const job = jobs.get(m[1]);
    if (!job) return refuse(404, "Unknown upload job.");
    const rest = m[2] || "";
    const s = job.sample;
    if (rest === "source") return new Response(await load(s.source), { headers: { "content-type": "model/stl" } });
    if (rest === "source-ledger") return json(await load(s.ledger));
    if (rest === "surface-ledger") return s.surfaceLedger ? json(await load(s.surfaceLedger)) : refuse(422, "surface ledger unavailable");
    if (rest === "planar-ledger") return refuse(422, "평면 2D 영역이 아닙니다.");
    if (rest === "repair-source") return refuse(409, "웹 데모의 예제는 복구가 필요 없습니다.");
    if (rest === "runs" && method === "POST") {
      const body = JSON.parse(init.body || "{}");
      const key = runKey(body);
      const rec = s.runs[key];
      if (!rec) return refuse(422, "이 조합은 웹 데모에 미리 계산된 결과가 없습니다. 설치판에서 직접 실행해 보세요.");
      const run = id("run");
      const final = await load(rec.final);
      runs.set(run, { job: m[1], key, rec, final, started: performance.now(), duration: Math.min(Math.max(rec.seconds || 1, 1.2), 4) * 1000,
                      settings: { ...body, selected_groups: (body.wall_face_selection?.groupId || "").split(",").filter(Boolean) } });
      job.runs.unshift(run);
      return json({ run_id: run, route_id: final.route_id }, 202);
    }
    if (rest === "runs") {
      return json({ runs: job.runs.map((run) => {
        const r = runs.get(run), status = statusOf(r);
        const res = r.final.result || {};
        const q = res.native_receipt?.diagnostics || res.diagnostics || {};
        return { run_id: run, state: status.state, route_id: r.final.route_id, elapsed_seconds: status.elapsed_seconds,
                 started_at: Date.now() / 1000, settings: r.settings, error: status.state === "failed" ? r.final.error : null,
                 summary: status.state === "done" ? { cells: res.cells, max_non_orthogonality: q.maxNonOrthogonality ?? null,
                   max_skewness: q.maxSkewness ?? null, output_format: "polymesh", artifactKind: res.artifactKind, solverExportEligible: res.solverExportEligible } : null };
      }) });
    }
    const rm = rest.match(/^runs\/([^/]+)(?:\/(cancel))?$/);
    if (rm) {
      const r = runs.get(rm[1]);
      if (!r) return refuse(404, "Unknown run.");
      if (rm[2]) { r.cancelled = true; return json({ ok: true }); }
      return json(statusOf(r));
    }
    const runId = url.searchParams.get("run_id");
    const r = runs.get(runId);
    if (rest === "result-surface") return r?.rec.surface ? json(await load(r.rec.surface)) : refuse(404, "결과가 없습니다.");
    if (rest === "export-capabilities") return r?.rec.caps ? json(await load(r.rec.caps)) : json({ polymesh: true });
    if (rest === "result-slice") {
      if (!r?.rec.slices) return refuse(415, "이 결과는 단면 보기를 지원하지 않습니다.");
      const axis = url.searchParams.get("axis"), position = Number(url.searchParams.get("position"));
      const keys = Object.keys(r.rec.slices).filter((k) => k.startsWith(axis + ":"));
      if (!keys.length) return refuse(415, "이 결과는 단면 보기를 지원하지 않습니다.");
      keys.sort((a, b) => Math.abs(Number(a.split(":")[1]) - position) - Math.abs(Number(b.split(":")[1]) - position));
      return json(await load(r.rec.slices[keys[0]]));
    }
    if (rest === "export" || rest === "download" || rest === "openfoam-quality")
      return refuse(501, "웹 데모에서는 저장하지 않습니다. 설치판에서 원하는 형식으로 저장하세요.");
    return refuse(404, "웹 데모에서 지원하지 않는 요청입니다.");
  }

  function statusOf(r) {
    const elapsed = (performance.now() - r.started) / 1000;
    if (r.cancelled) return { state: "cancelled", elapsed_seconds: elapsed, route_id: r.final.route_id, result: null, error: "취소됨", progress_events: [] };
    const events = r.final.progress_events || [];
    if (elapsed * 1000 < r.duration) {
      const shown = Math.max(1, Math.floor(events.length * elapsed * 1000 / r.duration));
      return { state: "running", elapsed_seconds: Math.round(elapsed * 10) / 10, route_id: r.final.route_id, result: null, error: null,
               progress_events: events.slice(0, shown), estimated_seconds: r.duration / 1000 };
    }
    return { ...r.final, elapsed_seconds: r.final.elapsed_seconds };
  }

  window.fetch = (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin === location.origin && (url.pathname.startsWith("/api/") || url.pathname === "/health"))
      return handle(url, init).catch((error) => refuse(500, `데모 데이터를 읽지 못했습니다: ${error.message}`));
    return realFetch(input, init);
  };

  // Example picker and save notice.
  window.addEventListener("DOMContentLoaded", async () => {
    await indexReady;
    const bar = document.getElementById("demo-bar");
    if (window.top !== window) bar.querySelector("a")?.remove();  // embedded in the product page
    for (const name of Object.keys(index.samples)) {
      const button = document.createElement("button");
      button.type = "button"; button.className = "demo-sample"; button.textContent = name;
      button.addEventListener("click", async () => {
        const bytes = await load(index.samples[name].source);
        const input = document.getElementById("file");
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], name, { type: "model/stl" }));
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      bar.querySelector(".demo-samples").append(button);
    }
    document.getElementById("download")?.addEventListener("click", (event) => {
      event.preventDefault(); event.stopImmediatePropagation();
      alert("웹 데모에서는 저장하지 않습니다. 설치판(무료)에서 OpenFOAM·Fluent·SU2 등 원하는 형식으로 저장하세요.");
    }, true);
  });
})();
