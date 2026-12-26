"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const VOLUME = new Set(["tet", "poly", "hex-dominant"]);
  const FAMILY_NOTES = {
    tet: window.NativeLocale.text("Tet · 가장 넓게 검증된 메셔. 선택면 경계층은 얇은 곳(날개 뒷전 등)에서 층을 멈추는 재시도까지 합니다."),
    poly: window.NativeLocale.text("Poly · 사면체 코어를 다면체로 바꿉니다. 큰 입력은 수 분 걸릴 수 있습니다."),
    "hex-dominant": window.NativeLocale.text("Hex-dom · 직육면체·완만한 입력에서 확인. 특징이 목표 크기의 약 3배보다 작으면 거부합니다."),
    tri: window.NativeLocale.text("Tri · 원본 표면을 목표 크기의 삼각형으로 다시 나눕니다. 특징 엣지를 화면에 표시합니다."),
    "tri-quad": window.NativeLocale.text("Tri+Quad · 사각형 위주, 남는 곳은 삼각형. 특징 엣지를 화면에 표시합니다."),
    "strict-quad": window.NativeLocale.text("Quad · 저장되는 모든 표면 요소가 사각형입니다. 조건을 만족하지 못하면 삼각형으로 대체하지 않고 이유를 표시합니다."),
  };
  const ACCENT = "#e04c0a";
  const state = {
    surfaceLedger: null, surfaceModel: null, planarCurves: null, selectedFeatures: new Set(),
    surfaceMode: "planar", edgeLedger: null, edgeModel: null, selectedEdges: new Set(),
    sourceEpoch: 0, repairJobId: null, repairBusy: false,
    jobId: null, ledger: null, triangles: [], groupByFacet: new Map(), selected: new Set(),
    diagonal: null, runId: null, failedRun: null, poll: null, family: "tet", view: "source",
    shownRun: null, publishedFormat: "polymesh", historicalP2Result: null, saveEligible: false, saveBusy: false, saveCapabilityLoading: false, prismLayerOnly: false, slice: { on: false, axis: 0, position: 0.5 },
  };
  const LS = {
    get(key, fallback) { try { const v = localStorage.getItem(`at.native.${key}`); return v == null ? fallback : v; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(`at.native.${key}`, String(value)); } catch { /* private mode */ } },
  };
  const result = { triangles: [], referenceTriangles: [], edges: [], patchOf: [], patches: [], kind: null };
  let runSaveCapabilities = { polymesh: true };
  let sourceGroupIndex = null;
  let executionCapability = null;
  function normalizeResult(value) {
    return { ...value,
      artifact_kind: value.artifactKind ?? value.artifact_kind,
      solver_export_eligible: value.solverExportEligible ?? value.solver_export_eligible,
      boundary_layer_schedule: value.native_receipt?.boundaryLayerSchedule ?? value.boundary_layer_schedule,
    };
  }
  function isHistoricalP2(value) { return !!value && (value.element_order === 2 || String(value.artifact_kind || "").startsWith("high_order_")); }
  function historicalPreviewText(value) {
    if (typeof value === "string") return value;
    if (!value || typeof value !== "object" || Array.isArray(value)) return "";
    const title = ["method", "algorithm", "name", "kind", "tessellation"].map((key) => value[key]).find((entry) => typeof entry === "string" && entry.length > 0);
    const details = Object.entries(value).filter(([key, entry]) => !["method", "algorithm", "name", "kind", "tessellation"].includes(key) && ["string", "number", "boolean"].includes(typeof entry));
    return [title, details.map(([key, entry]) => `${key} ${entry}`).join(" · ")].filter(Boolean).join(" · ");
  }

  function planarMode() { return !VOLUME.has(state.family) && state.surfaceMode === "planar"; }
  function planarLayers() { return planarMode() && state.family!=="strict-quad" && wantsLayers(); }
  function planarSelection() { return planarMode() && state.family!=="strict-quad"; }
  function surfacePath() { return !VOLUME.has(state.family) && (state.surfaceMode==="shell" && wantsLayers() ); }
  function planarProblem() {
    if (!planarMode()) return "";
    if (!state.edgeLedger) return state.jobId ? window.NativeLocale.text("평면 2D 영역 검사 중…") : window.NativeLocale.text("평면 2D 영역 STL을 올리세요.");
    if (!state.edgeLedger.planar) return window.NativeLocale.text("평면 2D 영역으로 사용할 수 없습니다: ") + (state.edgeLedger.reason || window.NativeLocale.text("평면 STL이 필요합니다."));

    if (state.family === "strict-quad" && wantsLayers()) return window.NativeLocale.text("2D 선택 엣지 경계층은 Tri·Tri+Quad에서 지원합니다.");
    if (planarSelection() && wantsLayers() && !state.selectedEdges.size) return window.NativeLocale.text("경계층을 적용할 외곽 벽 엣지를 선택하세요.");
    return "";
  }
  function surfaceModel() { return planarSelection() ? state.planarCurves : state.surfaceModel; }
  function selectedCurveIds() {
    const model=surfaceModel();
    return new Set((model?.groups || []).filter(g=>planarSelection()?g.ids.every(id=>state.selectedEdges.has(id)):state.selectedFeatures.has(g.id)).map(g=>g.id));
  }
  function surfaceProblem() {
    if (VOLUME.has(state.family)) return "";
    if (planarMode() && planarProblem()) return planarProblem();
    if (surfacePath() && !state.surfaceLedger) return window.NativeLocale.text("표면 엣지 원본 확인 중…");
    if (surfacePath() && wantsLayers() && !state.selectedFeatures.size) return window.NativeLocale.text("경계층을 적용할 벽 엣지를 선택하세요.");
    return "";
  }
  function surfaceContract() {
    const doc=state.surfaceLedger, ids=new Set(state.surfaceModel.groups.filter(g=>state.selectedFeatures.has(g.id)).flatMap(g=>g.ids));
    return {schemaVersion:1,authority:"authoritative",domain:"surface",sourceSha256:doc.sourceSha256,ledgerSha256:doc.ledgerSha256,featureAngleDegrees:doc.featureAngleDegrees,role:"wall",edges:doc.edges.filter(e=>ids.has(e.id)).map(e=>({firstEndpoint:e.firstEndpoint,secondEndpoint:e.secondEndpoint})).sort((a,b)=>a.firstEndpoint-b.firstEndpoint||a.secondEndpoint-b.secondEndpoint)};
  }
  async function inspectSurface() {
    const job=state.jobId,angle=Number($("feature-angle").value);if(!job)return;
    state.surfaceLedger=null;
    try {
      const doc=await jsonResponse(await fetch(`/api/jobs/${job}/surface-ledger?angle=${angle}`));
      if(job!==state.jobId||angle!==Number($("feature-angle").value))return;
      if(doc.sourceSha256!==state.ledger.source_digest)throw Error(window.NativeLocale.text("표면 엣지 원본 SHA가 다릅니다."));
      state.surfaceLedger=doc;state.surfaceModel=new window.NativeFeatureEdges(doc,angle);paintEdges();draw();
    }catch(error){if(job===state.jobId){log(window.NativeLocale.message`표면 엣지 확인: ${error.message}`,"error");refreshControls();}}
  }
  function rebuildFeatureEdges(clear=false) {
    const degrees=Number($("feature-angle").value);
    if (!Number.isFinite(degrees)||degrees<1||degrees>180) return;
    state.surfaceModel=window.NativeFeatureEdges.detect(state.triangles,degrees);
    state.planarCurves=state.edgeLedger?.planar ? new window.NativeFeatureEdges(state.edgeLedger,degrees) : null;
    if(clear) { state.selectedEdges.clear(); state.selectedFeatures.clear(); }
    inspectSurface();paintEdges();draw();
  }
  function edgeContract() {
    const doc = state.edgeLedger;
    return { schemaVersion: 1, authority: "authoritative", sourceSha256: doc.sourceSha256, ledgerSha256: doc.ledgerSha256, role: "wall",
      edges: doc.edges.filter(e => state.selectedEdges.has(e.id)).map(e => ({ firstEndpoint: e.firstEndpoint, secondEndpoint: e.secondEndpoint })).sort((a,b)=>a.firstEndpoint-b.firstEndpoint || a.secondEndpoint-b.secondEndpoint) };
  }
  function serialEdgeRoute() { return planarLayers() || surfacePath(); }
  function executionSettings() {
    if (serialEdgeRoute()) return { omp_threads: 1, mpi_ranks: 1 };
    const threads = Number($("omp-threads").value), ranks = Number($("mpi-ranks").value);
    if (!Number.isSafeInteger(threads) || threads < 1 || !Number.isSafeInteger(ranks) || ranks < 1) {
      return { error: window.NativeLocale.text("스레드 수와 프로세스 수는 1 이상의 정수여야 합니다.") };
    }
    if (threads > 1 && executionCapability?.openmpAvailable !== true) return { error: window.NativeLocale.text("이 실행 환경에서는 스레드를 여러 개 사용할 수 없습니다.") };
    if (ranks > 1 && executionCapability?.mpiAvailable !== true) return { error: window.NativeLocale.text("이 실행 환경에서는 프로세스를 여러 개 사용할 수 없습니다.") };
    const slots = executionCapability?.availableCpuSlots;
    if (Number.isSafeInteger(slots) && slots > 0 && threads > Math.floor(slots / ranks)) {
      return { error: window.NativeLocale.message`프로세스 수 × 스레드 수는 사용 가능한 CPU ${slots}개 이하여야 합니다.` };
    }
    return { omp_threads: threads, mpi_ranks: ranks };
  }
  function refreshExecutionControls() {
    const slots = executionCapability?.availableCpuSlots;
    const hasSlots = Number.isSafeInteger(slots) && slots > 0;
    for (const [id, supported] of [["omp-threads", "openmpAvailable"], ["mpi-ranks", "mpiAvailable"]]) {
      const input = $(id);
      if (serialEdgeRoute() && input.dataset.beforeSerial === undefined) {
        input.dataset.beforeSerial = input.value;
        input.value = "1";
      } else if (!serialEdgeRoute() && input.dataset.beforeSerial !== undefined) {
        input.value = input.dataset.beforeSerial;
        delete input.dataset.beforeSerial;
      }
      input.disabled = state.runId !== null || serialEdgeRoute() || !hasSlots || executionCapability[supported] !== true;
      if (hasSlots) input.max = String(slots); else input.removeAttribute("max");
    }
    const settings = executionSettings(), error = $("execution-error");
    error.hidden = !settings.error; error.textContent = settings.error || "";
    const note = $("execution-note");
    if (note.dataset.general) note.textContent = serialEdgeRoute()
      ? window.NativeLocale.text("선택 엣지 경계층은 프로세스 1개와 스레드 1개로 실행합니다.")
      : note.dataset.general;
  }
  function applyExecutionCapability(value) {
    const slots = value?.availableCpuSlots;
    executionCapability = value && Number.isSafeInteger(slots) && slots > 0 ? value : null;
    // Threads start from the user's last choice, else half the slots (at most
    // 8): the native passes that run in parallel then use the machine.
    const savedThreads = Number(LS.get("omp_threads", ""));
    const defaultThreads = executionCapability?.openmpAvailable === true
      ? (Number.isSafeInteger(savedThreads) && savedThreads >= 1 && savedThreads <= slots ? savedThreads
        : Math.max(1, Math.min(8, Math.floor(slots / 2))))
      : 1;
    for (const id of ["omp-threads", "mpi-ranks"]) {
      $(id).value = id === "omp-threads" ? String(defaultThreads) : "1";
      if ($(id).dataset.beforeSerial !== undefined) $(id).dataset.beforeSerial = $(id).value;
    }
    if (executionSettings().error) { $("omp-threads").value = "1"; $("mpi-ranks").value = "1"; }
    const available = [
      executionCapability?.openmpAvailable === true ? window.NativeLocale.text("다중 스레드 사용 가능") : window.NativeLocale.text("단일 스레드 실행"),
      executionCapability?.mpiAvailable === true ? window.NativeLocale.text("다중 프로세스 사용 가능")
        : executionCapability?.mpiEngineAvailable === true && window.autotessell?.platform === "win32"
          ? window.NativeLocale.text("다중 프로세스에 Microsoft MPI 필요")
          : window.NativeLocale.text("단일 프로세스 실행"),
    ];
    const timeout = executionCapability?.runTimeoutSeconds;
    const timeoutLabel = Number.isSafeInteger(timeout) && timeout > 0
      ? window.NativeLocale.message` · 최대 실행 시간 ${Math.ceil(timeout / 60)}분` : "";
    $("execution-note").textContent = executionCapability
      ? window.NativeLocale.message`논리 CPU ${Number.isSafeInteger(value.logicalCpuCount) ? value.logicalCpuCount : slots}개 · 앱에서 사용 가능 ${slots}개 · ${available.join(" · ")} · 프로세스 수 × 스레드 수 ≤ ${slots}${timeoutLabel}`
      : window.NativeLocale.text("병렬 실행 환경을 확인하지 못했습니다 · 기본값 1 × 1");
    $("execution-note").dataset.general = $("execution-note").textContent;
    refreshControls();
  }
  function confirmedExecutionLabel(execution) {
    const effective = execution?.effective;
    return Number.isSafeInteger(effective?.ompThreads) && effective.ompThreads > 0 && Number.isSafeInteger(effective?.mpiRanks) && effective.mpiRanks > 0
      ? window.NativeLocale.message`프로세스 ${effective.mpiRanks} × 스레드 ${effective.ompThreads}${execution.batches === 0 ? window.NativeLocale.text(" · 병렬 계산 구간 없음") : ""}` : "";
  }

  // ------------------------------------------------------------------ log
  function log(text, level = "info") {
    const root = $("log");
    const line = document.createElement("div");
    line.className = `l ${level}`;
    const now = new Date(), two = (n) => String(n).padStart(2, "0");
    const time = `${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`;
    line.textContent = `${time}  ${text}`;
    root.append(line); root.scrollTop = root.scrollHeight;
  }
  function setStatus(text) { $("run-status").textContent = text; }
  // Bug report (owner rule 2026-11-18): offered only right after a failed
  // run, once per failure, as "send" or "skip"; the bridge accepts only that
  // failed run and the receiving Worker caps the daily volume.  Packs logs,
  // versions and the run history (home paths shown as ~); a report the
  // upload cannot take falls back to a prefilled mail.
  async function reportBug() {
    const T = (s) => window.NativeLocale.text(s);
    const failed = state.failedRun;
    if (!failed) return;
    state.failedRun = null; showReportOffer(false);
    try {
      const report = await jsonResponse(await fetch("/api/diagnostics/bug-report", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ job_id: failed.jobId, run_id: failed.runId, include_source: $("report-source").checked,
          client_log: $("log").innerText.slice(-150000) }),
      }));
      log(window.NativeLocale.message`버그 보고 파일: ${report.filename}`);
      if (report.can_send) {
        try {
          await jsonResponse(await fetch("/api/diagnostics/bug-report/send", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ filename: report.filename }),
          }));
          log(T("버그 보고를 전송했습니다."));
          toast("success", T("버그 보고를 전송했습니다. 감사합니다."), T("버그 보고"));
          return;
        } catch (error) {
          log(error.message, "warn");
          toast("error", T("전송하지 못해 메일로 보내는 방법으로 바꿉니다."), T("버그 보고"));
        }
      }
      if (window.autotessell?.openBugReport) {
        // The shell owns the address and returns it after opening the mail.
        const address = await window.autotessell.openBugReport(report.path);
        toast("success", window.NativeLocale.message`${report.filename} 파일을 메일에 첨부해 ${address} 로 보내 주세요.`, T("버그 보고"));
      } else {
        window.alert(window.NativeLocale.message`${report.path} 파일을 개발자에게 보내 주세요.`);
      }
    } catch (error) {
      log(error.message, "error"); toast("error", error.message, T("버그 보고 실패"));
    }
  }
  function skipReport() { state.failedRun = null; showReportOffer(false); }
  // Contact: a blank mail the user writes in their own mail program.
  async function contactDeveloper() {
    const T = (s) => window.NativeLocale.text(s);
    if (!window.autotessell?.contactDeveloper) { window.alert(T("데스크톱 앱에서 문의 메일을 열 수 있습니다.")); return; }
    try {
      const address = await window.autotessell.contactDeveloper();
      toast("success", window.NativeLocale.message`메일 프로그램에서 ${address} 로 문의를 보내 주세요.`, T("개발자에게 문의"));
    } catch (error) {
      toast("error", error.message, T("개발자에게 문의"));
    }
  }
  function toast(kind, msg, title) { if (window.UI) window.UI.toast(kind, msg, { title }); }
  async function jsonResponse(response) {
    const value = await response.json();
    if (!response.ok) throw new Error(window.NativeLocale.error(value.detail, `HTTP ${response.status}`));
    return value;
  }

  // ------------------------------------------------------------ pipeline
  const STAGES = ["analyze", "preprocess", "strategize", "generate", "evaluate"];
  function stage(name, kind = "active") {
    const at = STAGES.indexOf(name);
    for (const node of document.querySelectorAll("#pipeline .pl-node")) {
      const i = STAGES.indexOf(node.dataset.stage);
      node.classList.remove("idle", "active", "done", "fail", "warn");
      node.classList.add(i < at ? "done" : i === at ? kind : "idle");
    }
    $("run-dock").classList.toggle("running", kind === "active" && name === "generate");
  }
  function progress(fraction) {
    const bar = $("progress-bar"), track = bar.parentElement;
    const percentage = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    bar.style.width = `${percentage}%`;
    track.setAttribute("aria-valuenow", String(percentage));
    $("progress-percent").textContent = `${percentage}%`;
  }

  // -------------------------------------------------------------- colors
  function hue(id) {
    let h = 2166136261; for (const char of String(id)) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
    return (h >>> 0) % 360;
  }
  function groupColor(id, selected) {
    return selected ? ACCENT : `hsl(${hue(id)} 42% ${72 - (hue(id) % 3) * 6}%)`;
  }
  function patchColor(name) { return `hsl(${(hue(name) + 200) % 360} 38% 64%)`; }

  // ---------------------------------------------------------------- STL
  function parseStl(buffer) {
    const view = new DataView(buffer);
    const binaryCount = buffer.byteLength >= 84 ? view.getUint32(80, true) : -1;
    const binary = binaryCount >= 0 && 84 + binaryCount * 50 <= buffer.byteLength;
    const triangles = [];
    if (binary) {
      for (let i = 0, base = 84; i < binaryCount; i++, base += 50) {
        const vertices = [];
        for (let v = 0; v < 3; v++) {
          const offset = base + 12 + v * 12;
          vertices.push([view.getFloat32(offset, true), view.getFloat32(offset + 4, true), view.getFloat32(offset + 8, true)]);
        }
        triangles.push(vertices);
      }
      return triangles;
    }
    const text = new TextDecoder().decode(buffer);
    const matches = text.matchAll(/\bvertex\s+([-+\deE.]+)\s+([-+\deE.]+)\s+([-+\deE.]+)/gi);
    let vertices = [];
    for (const match of matches) {
      vertices.push([Number(match[1]), Number(match[2]), Number(match[3])]);
      if (vertices.length === 3) { triangles.push(vertices); vertices = []; }
    }
    if (!triangles.length || vertices.length) throw new Error(window.NativeLocale.text("STL 삼각형 데이터를 읽지 못했습니다."));
    return triangles;
  }

  // ------------------------------------------------------------- viewer
  const canvas = $("gl");
  let meshViewer = null;
  try {
    meshViewer = new window.NativeMeshViewer(canvas, (index) => {
      if (!VOLUME.has(state.family)) return;
      const group = state.view === "source" ? state.groupByFacet.get(index) : result.groupOf?.[index]; if (group) toggleGroup(group);
    });
  } catch (error) {
    log(error.message, "error"); toast("error", error.message, window.NativeLocale.text("3D 뷰어"));
  }
  function project() {
    const output = state.view === "result", triangles = output ? result.triangles : state.triangles;
    $("vp-empty").classList.toggle("hidden", output ? !!state.shownRun : triangles.length > 0);
    $("wireframe").disabled = output && !!result.section;
    if (!meshViewer) return;
    const model = !VOLUME.has(state.family) ? surfaceModel() : null;
    const edgeMode = !VOLUME.has(state.family);
    let visibleEdges = output ? result.edges : model?.segments || [];
    let edgeIds = output ? [] : model?.ids || [];
    if (edgeMode && output && !result.section && model) {
      if (model.resultEdges !== result.edges) { model.resultEdges = result.edges; model.resultIds = model.match(result.edges); }
      edgeIds=model.resultIds;
      if (!$("wireframe").checked) { visibleEdges=visibleEdges.filter((e,i)=>edgeIds[i]); edgeIds=edgeIds.filter(Boolean); }
    }
    meshViewer.setMesh(triangles, {
      reference: output ? result.referenceTriangles : state.triangles,
      normalOf: output && result.polygonNormals ? i=>result.polygonNormals[result.trianglePolygon?.[i]] : null,
      edges: edgeMode ? visibleEdges : output ? result.edges : null, section: output && result.section,
      plane: output ? result.plane : planarMode() ? state.edgeLedger?.plane : null,
      edgePick: edgeMode && (!output || !result.section) ? i => toggleEdge(edgeIds[i]) : null,
      edgeGroupOf: i => edgeIds[i], edgeSelected: edgeMode ? selectedCurveIds() : null,

      groups: !output && !edgeMode, wire: edgeMode || output && $("wireframe").checked,
      groupOf: (i) => output ? result.groupOf?.[i] : state.groupByFacet.get(i), selected: state.selected,
      fill: output
        ? (i) => !edgeMode && state.selected.has(result.groupOf?.[i]) ? "#e04c0a" : result.kind ? (result.kind[i] ? "#f2a77f" : patchColor(result.patches[0] || "patch"))
          : patchColor(result.patches[result.patchOf[i]] || "patch")
        : (i) => { if (edgeMode) return "#b7cce0"; const group = state.groupByFacet.get(i); return group ? groupColor(group, state.selected.has(group)) : "#c9d6e4"; },
    });
  }
  function draw() { project(); }
  function resetView() { meshViewer?.resetView(); project(); }
  function setView(view) {
    state.view = view;
    for (const b of $("view-mode").querySelectorAll("button")) b.classList.toggle("active", b.dataset.v === view);
    $("result-legend").classList.toggle("hidden", view !== "result" || !result.patches.length);
    $("prism-layer-ctl").classList.toggle("hidden", view !== "result" || !result.prismLayer);
    $("kpi").classList.toggle("hidden", view !== "result" || !$("kpi").childElementCount);
    $("viewer-status").textContent = view === "result" ? $("viewer-status").dataset.result || "" : $("viewer-status").dataset.source || "";
    project();
  }

  // ---------------------------------------------------------- selection
  function selectionContract() {
    if (!state.ledger || state.selected.size === 0) return null;
    const groupIds = [...state.selected].sort();
    const facets = [...new Set(groupIds.flatMap((id) => state.ledger.face_groups.groups.find((group) => group.id === id).sourceFacetIds))].sort((a, b) => a - b);
    return {
      schemaVersion: 1, authority: "authoritative",
      sourceSha256: state.ledger.source_digest, ledgerSha256: state.ledger.ledger_digest,
      groupId: groupIds.join(","), role: "wall",
      faces: facets.map((sourceFacetId) => ({ sourceFacetId })),
    };
  }
  function wantsLayers() { return Number($("layers").value) > 0; }
  function needsWallSelection() { return VOLUME.has(state.family) && wantsLayers(); }
  function canRun() { return !!state.jobId && !!state.ledger && state.runId === null && !surfaceProblem() && (!needsWallSelection() || !!selectionContract()) && !executionSettings().error; }
  function canTerminateLayers() {
    return !planarMode() && !surfacePath() && wantsLayers() && ["tri", "tri-quad"].includes(state.family);
  }
  function hexStyleAvailable() { return state.family === "hex-dominant" && wantsLayers(); }
  function refreshControls() {
    const volume = VOLUME.has(state.family);
    for (const seg of ["family-volume", "family-surface"]) {
      for (const b of $(seg).querySelectorAll("button")) b.classList.toggle("active", b.dataset.v === state.family);
    }
    const bl = wantsLayers(), editableLayers = volume || planarLayers() || surfacePath();
    $("surface-mode-row").hidden = volume;
    for (const b of $("surface-mode").querySelectorAll("button")) b.classList.toggle("active", b.dataset.v === state.surfaceMode);
    $("planar-source-note").title = planarMode() ? (planarProblem() || window.NativeLocale.text("선택한 외곽 엣지에서 영역 안쪽으로 층을 생성합니다.")) : window.NativeLocale.text("선택한 특징 엣지에서 표면을 따라 층을 생성합니다.");
    $("face-group-panel").hidden = !volume; $("planar-wall-panel").hidden = volume;
    const termination = canTerminateLayers();
    $("termination-row").classList.toggle("hidden", !termination);
    $("termination-row").hidden = $("termination-note").hidden = !termination;
    $("allow-termination").disabled = !termination || state.runId !== null;
    const hexStyle = hexStyleAvailable();
    $("hex-style-row").classList.toggle("hidden", !hexStyle);
    $("hex-style-row").hidden = !hexStyle;
    $("hex-style").disabled = !hexStyle || state.runId !== null;
    $("layers").disabled = false;
    for (const id of ["first", "growth"]) {
      $(id).disabled = !bl || !editableLayers;
      $(id).hidden = !editableLayers;
      $(id).classList.toggle("hidden", !editableLayers);
      $(`${id}-auto`).hidden = editableLayers;
      $(`${id}-auto`).classList.toggle("hidden", editableLayers);
      $(id).placeholder = editableLayers ? (id === "growth" ? window.NativeLocale.text("예: 1.2") : window.NativeLocale.text("선택 입력")) : window.NativeLocale.text("자동 결정");
    }
    $("wall-groups").querySelector("summary").textContent = volume ? window.NativeLocale.text("벽면 면 그룹") : window.NativeLocale.text("특징 엣지");
    $("view-mode").querySelector('[data-v="source"]').textContent=volume?window.NativeLocale.text("원본 · 면 그룹"):window.NativeLocale.text("원본 · 엣지");
    if(state.view==="source" && state.jobId) $("viewer-status").textContent=volume?$("viewer-status").dataset.source:surfaceModel()?window.NativeLocale.message`특징 엣지 ${surfaceModel().groups.length}개`:window.NativeLocale.text("엣지 검사 중…");
    $("growth-control").hidden = !editableLayers;
    for (const id of ["growth-up", "growth-down"]) $(id).disabled = !bl || !editableLayers;
    $("surface-layer-note").hidden = volume || planarMode() || !bl;
    $("surface-layer-note").title=surfaceProblem() || window.NativeLocale.text("원본 표면 안에서 생성합니다. 체적 방향으로 돌출하지 않습니다.");


    refreshExecutionControls();
    $("run-btn").disabled = !canRun();
    $("run-btn").title = !state.jobId ? window.NativeLocale.text(state.repairJobId ? "복구 후 원본 검사를 통과해야 격자를 생성할 수 있습니다." : "먼저 표면 메시(STL · OBJ · PLY)를 올리세요.") : (surfaceProblem() || executionSettings().error || (needsWallSelection() && !selectionContract() ? window.NativeLocale.text("경계층을 사용하려면 면 그룹을 하나 이상 선택해야 합니다.") : ""));
    $("stop-btn").disabled = state.runId === null;
    $("family-note").title = planarMode() ? (state.family === "strict-quad" ? FAMILY_NOTES["strict-quad"] : window.NativeLocale.text("평면 2D 영역 · 선택 외곽 엣지 경계층.")) : state.family === "poly" && bl ? window.NativeLocale.text("경계층 Poly는 품질 기준을 지키기 위해 다면체·Tet·Prism이 섞일 수 있습니다. 결과의 셀 구성에서 실제 개수를 확인할 수 있습니다.") : FAMILY_NOTES[state.family] || "";
    $("family-note").hidden = !$("family-note").title;
    for (const b of document.querySelectorAll(".presets button")) b.disabled = state.diagonal === null;
    LS.set("family", state.family);
    if (state.jobId && state.runId === null && !/^(?:완료|거부|취소|Complete|Rejected|Cancelled)/.test($("run-status").textContent)) {
      setStatus(surfaceProblem() || (needsWallSelection() && !selectionContract() ? window.NativeLocale.text("경계층을 적용할 면 그룹을 선택하세요") : window.NativeLocale.text("실행 준비됨 · F5")));
    }
    updateEnvelopeNote();
  }
  function updateEnvelopeNote() {
    const note = $("envelope-note"), target = Number($("edge").value);
    if (planarMode()) { note.hidden = true; return; }
    if (!state.diagonal || !$("edge").value || !Number.isFinite(target) || target <= 0) { note.hidden = true; return; }
    const ratio = state.diagonal / target;
    note.hidden = !(ratio < 9.99 || ratio > 40.01);
    note.textContent = ratio < 9.99
      ? window.NativeLocale.message`대각선의 1/${ratio.toFixed(1)} — 검증 범위(/10~/40)보다 거칩니다. 작은 특징이 거부될 수 있습니다.`
      : window.NativeLocale.message`대각선의 1/${ratio.toFixed(0)} — 검증 범위(/10~/40)보다 잘아 오래 걸릴 수 있습니다.`;
  }
  function paintGroups() {
    const root = $("groups"); root.textContent = "";
    const groups = state.ledger?.face_groups?.groups || [];
    for (const group of groups) {
      const on = state.selected.has(group.id);
      const button = document.createElement("button"); button.type = "button";
      button.className = "group-item" + (on ? " selected" : "");
      const box = document.createElement("input"); box.type = "checkbox"; box.checked = on; box.tabIndex = -1;
      const swatch = document.createElement("span"); swatch.className = "swatch"; swatch.style.background = groupColor(group.id, on);
      const name = document.createElement("span"); name.textContent = group.id;
      const meta = document.createElement("span"); meta.className = "meta";
      const area = Number(group.area);
      meta.textContent = window.NativeLocale.message`${group.sourceFacetIds.length}면 · ${Number.isFinite(area) ? area.toPrecision(3) : "?"}`;
      button.append(box, swatch, name, meta);
      button.addEventListener("click", () => toggleGroup(group.id));
      root.append(button);
    }
    const selection = selectionContract();
    $("selection-contract").textContent = selection ? JSON.stringify(selection, null, 2) : window.NativeLocale.text("선택 없음");
    $("selection-summary").textContent = selection
      ? window.NativeLocale.message`${state.selected.size}개 그룹 · 원본 면 ${selection.faces.length}개 선택 (${selection.groupId})`
      : window.NativeLocale.text("선택된 group 없음");
    $("group-status").textContent = groups.length
      ? window.NativeLocale.message`${groups.length}개 연결 면 그룹 · 3D 뷰 또는 목록에서 선택`
      : window.NativeLocale.text("원본을 검사하면 면 그룹이 나타납니다.");
    $("group-method").textContent = state.ledger
      ? window.NativeLocale.message`native inspect 기준: ${state.ledger.face_groups.groupingMode} · sharp edge ${state.ledger.face_groups.featureAngleDegrees}°. 완만히 이어지는 곡면은 하나로 묶이고, 선택은 digest-bound ledger에서 검증합니다.`
      : window.NativeLocale.text("그룹 기준은 원본 native inspect 이후 표시됩니다.");
    refreshControls();
    draw();
  }
  function toggleGroup(id) {
    if (!state.ledger) return;
    if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
    paintGroups();
    if (state.selected.size) stage("strategize", "active");
  }

  function toggleEdge(id) {
    const group=surfaceModel()?.groups.find(g=>g.id===id);if(!group)return;
    if(planarSelection()) { const remove=group.ids.every(key=>state.selectedEdges.has(key));for(const key of group.ids)if(remove)state.selectedEdges.delete(key);else state.selectedEdges.add(key); }
    else if(state.selectedFeatures.has(id))state.selectedFeatures.delete(id);else state.selectedFeatures.add(id);
    paintEdges();draw();
  }
  function paintEdges() {
    const root=$("wall-edges");root.textContent="";const model=surfaceModel(),groups=model?.groups||[],selected=selectedCurveIds();
    $("edge-status").textContent=planarMode()&&!state.edgeLedger?.planar?(state.edgeLedger?.reason||window.NativeLocale.text("평면 2D 영역 검사 중…")):window.NativeLocale.message`${planarMode()?window.NativeLocale.text("외곽"):window.NativeLocale.text("감지")} 엣지 ${groups.length}개 · 선택 ${selected.size}개 · 화면 또는 목록에서 선택${model?.nonmanifold?window.NativeLocale.message` · 비다양체 엣지 ${model.nonmanifold}개 제외`:""}`;
    $("edge-all").disabled=$("edge-none").disabled=!groups.length;
    for(const [index,group] of groups.entries()) {
      const button=document.createElement("button");button.type="button";button.className="group-item"+(selected.has(group.id)?" selected":"");
      const box=document.createElement("input");box.type="checkbox";box.checked=selected.has(group.id);box.indeterminate=planarSelection()&&!box.checked&&group.ids.some(id=>state.selectedEdges.has(id));box.tabIndex=-1;
      const label=document.createElement("span");label.textContent=window.NativeLocale.message`엣지 ${index+1} · ${group.ids.length}구간`;
      button.dataset.edgeId=group.id;button.append(box,label);button.addEventListener("click",()=>toggleEdge(group.id));root.append(button);
    }
    refreshControls();
  }
  async function inspectPlanar(jobId) {
    try {
      const doc = await jsonResponse(await fetch(`/api/jobs/${jobId}/planar-ledger`));
      if (state.jobId !== jobId) return;
      if (doc.sourceSha256 !== state.ledger.source_digest) throw new Error(window.NativeLocale.text("2D 엣지 원본 SHA가 일치하지 않습니다."));
      state.edgeLedger = doc; state.edgeModel = doc.planar ? new window.NativePlanarEdges(doc) : null;
      state.selectedEdges = new Set(doc.edges.filter(e => e.outer).map(e => e.id));
      state.planarCurves=doc.planar ? new window.NativeFeatureEdges(doc,Number($("feature-angle").value)) : null;
      paintEdges(); draw(); if (planarMode() && doc.planar) resetView();
    } catch (error) { if (state.jobId === jobId) { state.edgeLedger = {planar:false, reason:error.message,edges:[]}; paintEdges(); log(window.NativeLocale.message`2D 엣지 확인: ${error.message}`, "warn"); } }
  }

  // ------------------------------------------------------------ quality
  const HINTS = [
    [/terminated_layers_coverage_below_floor/, window.NativeLocale.text("층이 끝까지 쌓인 면적이 50% 미만이라 거부됐습니다. 목표 크기를 줄이거나(/40 등) 층 수·첫 층 두께를 줄여 보세요.")],
    [/farther than tau|geometry.?fidelity/i, window.NativeLocale.text("얇은 특징(날개 뒷전, 가는 관 등)이 목표 크기에 비해 작아 원본 형상을 지키지 못합니다. 목표 크기를 줄이거나, BL+라면 Tet·Poly를 써 보세요(층 종료 재시도가 있습니다).")],
    [/does not tile every selected/, window.NativeLocale.text("선택한 면 그룹을 코어가 덮지 못했습니다. 작은 그룹을 빼거나 목표 크기를 줄여 보세요.")],
    [/feedback rounds exhausted|fails the (FV|unchanged)/, window.NativeLocale.text("품질 기준(비직교도 70°, skewness 4)을 맞추지 못했습니다. 목표 크기·첫 층 두께를 바꿔 보세요.")],
    [/timed out/i, window.NativeLocale.text("15분 제한을 넘었습니다. 목표 크기를 키우거나 다른 메셔를 써 보세요.")],
  ];
  function showHint(message) {
    const found = HINTS.find(([pattern]) => pattern.test(message));
    $("hint").textContent = found ? found[1] : "";
    $("hint").classList.toggle("hidden", !found);
  }
  function showReportOffer(visible) {
    $("report-offer").hidden = !visible;
    $("report-offer").classList.toggle("hidden", !visible);
    if (visible) $("report-source").checked = false;
  }
  // A quality card: the note stays out of the way behind an (i) tooltip.
  function qcard(label, value, note, level, wide) {
    const el = document.createElement("div"); el.className = `qcard ${level || ""} ${wide ? "wide" : ""}`;
    const k = document.createElement("div"); k.className = "k"; k.textContent = label;
    if (note) { const i = document.createElement("i"); i.className = "ttip"; i.textContent = " ⓘ"; i.title = note; k.append(i); }
    const v = document.createElement("div"); v.className = "v"; v.textContent = value;
    el.append(k, v);
    return el;
  }
  // Hover bar chart beside a card: rows of {label, count, level}.
  function attachBars(card, title, rows) {
    const total = rows.reduce((a, r) => a + r.count, 0);
    if (!total) return;
    const peak = Math.max(...rows.map((r) => r.count));
    const box = document.createElement("div"); box.className = "qhist";
    const head = document.createElement("div"); head.className = "qhist-title"; head.textContent = title; box.append(head);
    for (const r of rows) {
      const row = document.createElement("div"); row.className = `qhist-row ${r.level || ""}`;
      const label = document.createElement("span"); label.className = "qhist-label"; label.textContent = r.label;
      const bar = document.createElement("span"); bar.className = "qhist-bar";
      const fill = document.createElement("i"); fill.style.width = `${peak ? (100 * r.count / peak) : 0}%`; bar.append(fill);
      const count = document.createElement("span"); count.className = "qhist-count"; count.textContent = r.count.toLocaleString();
      row.append(label, bar, count); box.append(row);
    }
    card.classList.add("has-hist"); card.tabIndex = 0;
    // The chart lives on <body>: the side panel's animation leaves a
    // transform/clip on it, which made a fixed child position against the
    // panel and land off-screen (measured x = 2406 in a 1500 px window).
    const show = () => {
      if (!box.isConnected) document.body.append(box);
      box.classList.add("open");
      const rect = card.getBoundingClientRect();
      const width = box.offsetWidth || 230, height = box.offsetHeight || 200;
      box.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
      box.style.top = `${rect.bottom + 4 + height > window.innerHeight ? Math.max(8, rect.top - height - 4) : rect.bottom + 4}px`;
    };
    const hide = () => { box.classList.remove("open"); box.remove(); };
    card.addEventListener("mouseenter", show); card.addEventListener("focus", show);
    card.addEventListener("mouseleave", hide); card.addEventListener("blur", hide);
    histogramPopups.push(hide);
  }
  // Cells per value bin (qualityHistograms of the native receipt); bins at
  // or above the limit are drawn as failing.
  function attachHistogram(card, series, limit, unit) {
    if (!series || !Array.isArray(series.edges) || !Array.isArray(series.cells) || series.edges.length !== series.cells.length) return;
    const total = series.cells.reduce((a, b) => a + b, 0);
    attachBars(card, window.NativeLocale.message`셀 분포 · 전체 ${total.toLocaleString()}`, series.edges.map((edge, i) => {
      const next = series.edges[i + 1];
      return { label: next === undefined ? `≥ ${edge}${unit}` : `${edge}–${next}${unit}`, count: series.cells[i],
        level: edge >= limit ? "bad" : next !== undefined && next > limit ? "warn" : "" };
    }));
  }
  // Cells by shape (qualityHistograms.cellTypes).
  function attachCellTypes(card, types) {
    if (!types || typeof types !== "object") return;
    const names = [["tet", "Tet"], ["hex", "Hex"], ["prism", "Prism"], ["pyramid", "Pyramid"], ["poly", "Poly"]];
    const rows = names.map(([key, label]) => ({ label, count: Number.isSafeInteger(types[key]) ? types[key] : 0 }));
    const total = rows.reduce((a, r) => a + r.count, 0);
    attachBars(card, window.NativeLocale.message`셀 종류 · 전체 ${total.toLocaleString()}`, rows);
  }
  const histogramPopups = [];
  function closeHistogramPopups() { while (histogramPopups.length) histogramPopups.pop()(); }
  function kpiRow(label, value, level) {
    const row = document.createElement("div"); row.className = "kpi-row";
    const k = document.createElement("span"); k.textContent = label;
    const v = document.createElement("b"); v.textContent = value; if (level) v.className = level;
    row.append(k, v); return row;
  }
  function jacobianLowerBound(receipt, path = "") {
    if (!receipt || typeof receipt !== "object") return null;
    for (const [key, value] of Object.entries(receipt)) {
      const name = `${path}.${key}`;
      if (/jacobian/i.test(name) && /lower.?bound/i.test(name) && Number.isFinite(value)) return value;
      const nested = jacobianLowerBound(value, name);
      if (nested !== null) return nested;
    }
    return null;
  }
  function appendHistoricalCertificate(cards, receipt) {
    if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return;
    const bound = Number.isFinite(receipt.normalizedLowerBound) ? receipt.normalizedLowerBound : jacobianLowerBound(receipt);
    if (bound !== null) cards.append(qcard(window.NativeLocale.text("정규화 Jacobian 하한"), String(bound), window.NativeLocale.text("실제 요소의 Bernstein 인증 · 국소 방향·정칙성 · 전역 비자기교차는 보증하지 않음")));
    if (Number.isSafeInteger(receipt.certifiedElements)) cards.append(qcard(window.NativeLocale.text("인증 요소"), receipt.certifiedElements.toLocaleString(), Number.isSafeInteger(receipt.macroElements) ? window.NativeLocale.message`부모 요소 ${receipt.macroElements.toLocaleString()}` : window.NativeLocale.text("고차 품질 영수증")));
    if (!Object.keys(receipt).length) return;
    const card = document.createElement("div"); card.className = "qcard wide historical-mesh-receipt"; card.id = "historical-mesh-receipt";
    card.textContent = window.NativeLocale.message`저장된 요소 품질 기록\n${JSON.stringify(receipt, null, 2)}`;
    cards.append(card);
  }
  function appendOpenFoamQualityReceipt(cards, receipt) {
    if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return;
    const status = receipt.status === "improved" ? window.NativeLocale.text("품질 개선") : receipt.status === "verified" ? window.NativeLocale.text("검증 통과") : "";
    if (!status) return;
    cards.append(qcard(window.NativeLocale.text("OpenFOAM 독립 검사"), status, window.NativeLocale.text("실제 checkMesh 결과 · 기준 → 조정 후"), "text", true));
    const base = receipt.baseline || {}, final = receipt.final || {};
    const pair = (before, after, digits, unit = "") => Number.isFinite(before) && Number.isFinite(after)
      ? `${before.toFixed(digits)}${unit} → ${after.toFixed(digits)}${unit}` : "";
    const nonOrtho = pair(base.max_non_orthogonality, final.max_non_orthogonality, 1, "°");
    if (nonOrtho) cards.append(qcard(window.NativeLocale.text("최대 비직교도"), nonOrtho, window.NativeLocale.text("기준 → 조정 후"), "text", true));
    const meanNonOrtho = pair(base.mean_non_orthogonality, final.mean_non_orthogonality, 1, "°");
    if (meanNonOrtho) cards.append(qcard(window.NativeLocale.text("평균 비직교도"), meanNonOrtho, window.NativeLocale.text("기준 → 조정 후"), "text", true));
    const skewness = pair(base.max_skewness, final.max_skewness, 3);
    if (skewness) cards.append(qcard(window.NativeLocale.text("최대 skewness"), skewness, window.NativeLocale.text("기준 → 조정 후"), "text", true));
    const boundaryCount = Number.isSafeInteger(receipt.frozen_boundary_vertices) ? window.NativeLocale.message`경계 ${receipt.frozen_boundary_vertices.toLocaleString()}점` : "";
    const layerCount = Number.isSafeInteger(receipt.frozen_layer_vertices) ? window.NativeLocale.message`층 ${receipt.frozen_layer_vertices.toLocaleString()}점` : "";
    const boundaryMove = Number.isFinite(receipt.boundary_max_displacement) ? window.NativeLocale.message`경계 이동 ${receipt.boundary_max_displacement.toExponential(2)}` : "";
    const layerMove = Number.isFinite(receipt.layer_max_displacement) ? window.NativeLocale.message`층 이동 ${receipt.layer_max_displacement.toExponential(2)}` : "";
    const layers = Number.isSafeInteger(receipt.layer_count) ? window.NativeLocale.message`${receipt.layer_count}층` : "";
    const preserved = [boundaryCount, layerCount].filter(Boolean).join(" · ");
    const movement = [boundaryMove, layerMove, layers].filter(Boolean).join(" · ");
    if (preserved || movement) cards.append(qcard(window.NativeLocale.text("고정한 경계·경계층 점"), preserved || movement, preserved ? movement : "", "text", true));
  }
  function showQuality(res) {
    const d = res.diagnostics || {}, sel = res.boundary_layer_selection, surf = res.surface_receipt || {};
    const isHistorical = isHistoricalP2(res);
    const cards = $("cards"), kpi = $("kpi");
    closeHistogramPopups();
    cards.textContent = ""; kpi.textContent = "";
    if (isHistorical) {
      cards.append(qcard(window.NativeLocale.text("이전 고차 결과"), window.NativeLocale.text("읽기 전용"), window.NativeLocale.text("저장된 결과와 원본 파일만 열 수 있습니다. 새 고차 메쉬 생성은 사용할 수 없습니다."), "text", true));
      cards.append(qcard(window.NativeLocale.text("요소 차수"), window.NativeLocale.text("2차 (P2)"), window.NativeLocale.message`${res.mesh_family} · 저장된 결과`, "text", true));
      cards.append(qcard(window.NativeLocale.text("STL 곡면 모델"), window.NativeLocale.text("근사 재구성"), window.NativeLocale.text("정확한 CAD 곡면 복원은 아닙니다."), "text", true));
      const cellTypes = res.cell_types && typeof res.cell_types === "object" ? Object.entries(res.cell_types).filter(([, count]) => Number.isSafeInteger(count) && count >= 0) : [];
      if (cellTypes.length) cards.append(qcard(window.NativeLocale.text("2차 요소 구성"), cellTypes.map(([type, count]) => `${type} ${count.toLocaleString()}`).join(" · "), window.NativeLocale.text("실제 결과 요소 수"), "text", true));
      if (res.artifact_kind === "high_order_polyhedron") {
        const integrationTypes = res.integration_cell_types && typeof res.integration_cell_types === "object" ? Object.entries(res.integration_cell_types).filter(([, count]) => Number.isSafeInteger(count) && count >= 0) : [];
        const integrationNote = integrationTypes.length ? integrationTypes.map(([type, count]) => `${type} ${count.toLocaleString()}`).join(" · ") : window.NativeLocale.text("P2 분할 요소");
        cards.append(qcard(window.NativeLocale.text("Poly 적분 셀"), Number.isSafeInteger(res.integration_cells) ? res.integration_cells.toLocaleString() : window.NativeLocale.text("확인 필요"), integrationNote, "text", true));
        cards.append(qcard(window.NativeLocale.text("Poly 원본 위상"), window.NativeLocale.text("곡면 다면체 셀 보존"), window.NativeLocale.text("표준 요소 내보내기는 PolyCellId로 원본 셀을 연결합니다."), "text", true));
      }
      appendHistoricalCertificate(cards, res.high_order_quality);
      const split = res.isoparametric_split;
      if (split && typeof split === "object") {
        const fractions = Array.isArray(split.referenceFractions) ? split.referenceFractions.length - 1 : null;
        const notes = [Number.isSafeInteger(split.layerCount) ? window.NativeLocale.message`${split.layerCount}층` : "", Number.isFinite(split.growthRate) ? window.NativeLocale.message`확장비 ${split.growthRate}` : "", fractions > 0 ? window.NativeLocale.message`참조 공간 ${fractions}구간` : "", Number.isFinite(split.geometryRestrictionMaxError) ? window.NativeLocale.message`기하 제한 최대 오차 ${split.geometryRestrictionMaxError}` : ""].filter(Boolean).join(" · ");
        cards.append(qcard(window.NativeLocale.text("등매개 경계층 분할"), Number.isSafeInteger(split.parentElements) && Number.isSafeInteger(split.childElements) ? `${split.parentElements.toLocaleString()} → ${split.childElements.toLocaleString()}` : window.NativeLocale.text("완료"), notes || window.NativeLocale.text("분할 영수증"), "text", true));
      }
    }
    appendOpenFoamQualityReceipt(cards, res.openfoam_quality);
    if (res.poly_repair?.status === "repaired") {
      const repair = res.poly_repair;
      cards.append(qcard(window.NativeLocale.text("경계층 Poly 보정"), window.NativeLocale.text("전체 검사 통과"), window.NativeLocale.message`첫 높이·확장비 유지 · 표면 방향 분할 · 셀 ${repair.original_cells.toLocaleString()} → ${repair.final_cells.toLocaleString()}`, "text", true));
      cards.append(qcard(window.NativeLocale.text("보정 후 목표 크기"), String(repair.resolved_target_edge_length), window.NativeLocale.message`요청 ${repair.requested_target_edge_length} · 보정된 메쉬를 기준으로 위 품질 조정 수치를 비교합니다.`, "text", true));
    }
    if (res.artifact_kind === "layer_band") cards.append(qcard(window.NativeLocale.text("표면 경계층"), window.NativeLocale.message`${res.boundary_layer_schedule?.generatedLayers ?? "?"}층 생성`, window.NativeLocale.text("표면 법선 방향 · 단면에서 층 확인"), "text", true));
    else if (res.artifact_kind === "surface_shell") {
      const schedule=res.boundary_layer_schedule,edges=res.wall_edge_selection;
      cards.append(qcard(window.NativeLocale.text("표면 메쉬"),schedule?window.NativeLocale.message`표면 경계층 ${schedule.generatedLayers}층`:window.NativeLocale.text("경계층 없음"),edges ? window.NativeLocale.message`선택 엣지 ${edges.selectedEdgeCount}개` : window.NativeLocale.text("전체 표면"),"text",true));
    }
    else if (res.artifact_kind === "planar_domain_volume") {
      const edges = res.wall_edge_selection, schedule = res.boundary_layer_schedule;
      cards.append(qcard(window.NativeLocale.text("평면 2D 영역"), edges ? window.NativeLocale.message`적용 벽 엣지 ${edges.selectedEdgeCount}개 · ${schedule.generatedLayers}층` : window.NativeLocale.text("경계층 없음"),
        edges ? window.NativeLocale.message`첫 높이 ${schedule.effectiveFirstLayerThickness.toPrecision(4)} · 확장비 ${schedule.effectiveGrowthRate}${edges.unselectedEdgeCount ? window.NativeLocale.text(" · 부분 선택은 엄격 CFD 품질검증이 별도로 필요합니다.") : ""}` : window.NativeLocale.text("평면 2D 셀 메쉬"), "text", true));
    }
    if(!isHistorical && !VOLUME.has(res.mesh_family)&&(!Number.isFinite(d.maxNonOrthogonality)||!Number.isFinite(d.maxSkewness))) {
      const planar=res.artifact_kind==="planar_domain_volume";
      cards.append(qcard(window.NativeLocale.text("품질 검사 범위"),planar?window.NativeLocale.text("형상·비직교도 검사"):window.NativeLocale.text("형상·연결성 검사"),planar?window.NativeLocale.text("native 2D: 비직교도 70° 제한. skewness 통합 검증·독립 checkMesh 판정 없음."):window.NativeLocale.text("비직교도·skewness의 전역 통합 판정은 미완료입니다."),"text",true));
    }
    const actualExecution = confirmedExecutionLabel(res.execution);
    const num = (v, digits) => Number.isFinite(v) ? v.toFixed(digits) : "?";
    const noLevel = d.maxNonOrthogonality <= 65 ? "good" : d.maxNonOrthogonality <= 70 ? "warn" : "bad";
    const skLevel = d.maxSkewness <= 3 ? "good" : d.maxSkewness <= 4 ? "warn" : "bad";
    if (res.cells != null && !["surface_shell","layer_band"].includes(res.artifact_kind)) {
      const surfaceHighOrder = isHistorical && res.artifact_kind === "high_order_surface";
      const displayCount = res.cells;
      const details = [res.faces != null ? window.NativeLocale.message`면 ${Number(res.faces).toLocaleString()}` : "", res.vertices != null ? window.NativeLocale.message`점 ${Number(res.vertices).toLocaleString()}` : ""].filter(Boolean).join(" · ");
      const countCard = qcard(surfaceHighOrder ? window.NativeLocale.text("표면 요소 수") : res.artifact_kind === "high_order_polyhedron" ? window.NativeLocale.text("Poly 셀 수") : window.NativeLocale.text("셀 수"), Number(displayCount).toLocaleString(), details); countCard.id = "mesh-counts-card";
      attachCellTypes(countCard, (res.native_receipt?.qualityHistograms || res.qualityHistograms)?.cellTypes);
      cards.append(countCard);
      kpi.append(kpiRow(surfaceHighOrder ? "surface elements" : "cells", Number(displayCount).toLocaleString()));
    } else if (isHistorical && res.artifact_kind === "high_order_surface" && res.faces != null) {
      const countCard = qcard(window.NativeLocale.text("표면 요소 수"), Number(res.faces).toLocaleString(), res.vertices != null ? window.NativeLocale.message`점 ${Number(res.vertices).toLocaleString()}` : ""); countCard.id = "mesh-counts-card"; cards.append(countCard);
      kpi.append(kpiRow("surface elements", Number(res.faces).toLocaleString()));
    }
    const hist = res.native_receipt?.qualityHistograms || res.qualityHistograms;
    if (!isHistorical && Number.isFinite(d.maxNonOrthogonality)) { const card = qcard(window.NativeLocale.text("최대 비직교도"), `${num(d.maxNonOrthogonality, 1)}°`, window.NativeLocale.text("한도 70°"), noLevel); attachHistogram(card, hist?.nonOrthogonality, 70, "°"); cards.append(card); kpi.append(kpiRow("non-ortho", `${num(d.maxNonOrthogonality, 1)}°`, noLevel)); }
    if (!isHistorical && Number.isFinite(d.maxSkewness)) { const card = qcard(window.NativeLocale.text("최대 skewness"), num(d.maxSkewness, 2), window.NativeLocale.text("한도 4"), skLevel); attachHistogram(card, hist?.skewness, 4, ""); cards.append(card); kpi.append(kpiRow("skewness", num(d.maxSkewness, 2), skLevel)); }
    if (!isHistorical && d.negativeVolumeCount != null) cards.append(qcard(window.NativeLocale.text("음의 부피 셀"), String(d.negativeVolumeCount), window.NativeLocale.text("0이어야 함"), d.negativeVolumeCount === 0 ? "good" : "bad"));
    if (!isHistorical && sel) {
      cards.append(qcard(window.NativeLocale.text("BL 층 셀"), Number(sel.layerCells).toLocaleString(), window.NativeLocale.message`선택 원본 면 ${sel.selectedSourceFacets}`));
      kpi.append(kpiRow("BL cells", Number(sel.layerCells).toLocaleString()));
      if (Number.isFinite(sel.minNormalThicknessRatio)) cards.append(qcard(window.NativeLocale.text("첫 층 두께 비"), `${num(sel.minNormalThicknessRatio, 2)}~${num(sel.maxNormalThicknessRatio, 2)}`, window.NativeLocale.text("요청 대비")));
    }
    const firstLayerShare = sel?.firstLayerWithin5PctAreaFraction;
    if (!isHistorical && Number.isFinite(firstLayerShare))
      cards.append(qcard(window.NativeLocale.text("첫 층 두께 ±5% 면적"), `${(100 * firstLayerShare).toFixed(1)}%`,
        window.NativeLocale.text("처음 선택한 전체 벽면 기준"), "text", true));
    const share = sel?.fullStackAreaFraction;
    if (!isHistorical && Number.isSafeInteger(d.layersGenerated) && d.layersGenerated > 0) {
      const partial = Number.isFinite(share) && share < 1 - 1e-8;
      const label = partial ? "생성된 최대 경계층 수" : "생성된 경계층 수";
      cards.append(qcard(window.NativeLocale.text(label), String(d.layersGenerated), ""));
    }
    if (!isHistorical && Number.isFinite(share)) {
      cards.append(qcard(window.NativeLocale.text("층 완전 적층 면적"), `${(share * 100).toFixed(1)}%`, window.NativeLocale.text("얇은 곳에서 층을 멈춘 재시도"), share >= 0.9 ? "good" : "warn", true));
    }
    if (!isHistorical && Number.isFinite(surf.achievedMedianEdgeLength)) cards.append(qcard(window.NativeLocale.text("중앙 변 길이"), surf.achievedMedianEdgeLength.toPrecision(3), Number.isFinite(surf.resolvedTargetEdgeLength) ? window.NativeLocale.message`목표 ${surf.resolvedTargetEdgeLength.toPrecision(3)}` : ""));
    if (!isHistorical && Number.isFinite(surf.sourceMaxDeviation)) cards.append(qcard(window.NativeLocale.text("원본 최대 편차"), surf.sourceMaxDeviation.toPrecision(3), Number.isFinite(surf.chordAllowance) ? window.NativeLocale.message`허용 ${surf.chordAllowance.toPrecision(3)}` : "", Number.isFinite(surf.chordAllowance) && surf.sourceMaxDeviation <= surf.chordAllowance ? "good" : ""));
    // Layer thinning (final hex pass, owner decision 2026-11-17): the layer
    // count stays, the stack thins at sharp edges and castellated steps.
    const attempts = typeof d.substrateAttempts === "string" ? d.substrateAttempts : "";
    if (!isHistorical && attempts.includes("thinned at sharp edges and steps")) {
      const thin = /(\d+) wall vertices thinned \(sharp edge or step\), least ([0-9.]+)/.exec(attempts);
      const ratio = /first-layer height ratio ([0-9.]+)\.\.([0-9.]+)/.exec(attempts);
      const t = window.NativeLocale.text;
      cards.append(qcard(t("층 두께 줄임"), thin ? `${thin[1]} ${t("꼭짓점")}` : t("있음"),
        thin ? `${t("최소")} ${(100 * Number(thin[2])).toFixed(1)}% · ${t("모서리·계단 셀, 층 수 유지")}` : t("모서리·계단 셀, 층 수 유지"), "warn", true));
      if (ratio) cards.append(qcard(t("첫 층 두께 비"), `${Number(ratio[1]).toFixed(2)}~${Number(ratio[2]).toFixed(2)}`, t("요청 대비"), Number(ratio[1]) >= 0.8 ? "good" : "warn"));
    }
  }
  function toTriangles(points, flat) {
    const out = [];
    for (let i = 0; i < flat.length; i += 3) out.push([0, 1, 2].map((j) => [points[3 * flat[i + j]], points[3 * flat[i + j] + 1], points[3 * flat[i + j] + 2]]));
    return out;
  }
  function toEdges(points, flat) {
    if (!Array.isArray(flat)) throw new Error(window.NativeLocale.text("메쉬 모서리 정보가 없습니다. 앱을 새로고침하세요."));
    const out = [];
    for (let i = 0; i < flat.length; i += 2) out.push([0, 1].map((j) => points.slice(3 * flat[i + j], 3 * flat[i + j] + 3)));
    return out;
  }
  function resCountFaces(body) { return [window.NativeLocale.text("셀 수"), window.NativeLocale.text("층 셀 수")].includes($("mesh-counts-card")?.querySelector(".k")?.textContent) ? window.NativeLocale.message`면 ${(body.internal_faces + body.boundary_faces).toLocaleString()}\n` : ""; }
  function mapResultGroups() {
    sourceGroupIndex ||= new window.NativeSurfaceGroups(state.triangles, state.groupByFacet);
    result.groupOf = sourceGroupIndex.map(result.triangles, result.kind);
  }
  async function loadResultSurface(runId, keepCamera = false, onlyWhileResult = false) {
    const jobId = state.jobId;
    const body = await jsonResponse(await fetch(`/api/jobs/${jobId}/result-surface?run_id=${runId}`));
    if (jobId !== state.jobId || runId !== state.shownRun || (onlyWhileResult && (state.view !== "result" || state.slice.on || state.prismLayerOnly))) return;
    result.prismLayer = body.prism_layer || null;
    const vertices = body.points.length / 3;
    $("vertices-kpi")?.remove();
    let countCard = $("mesh-counts-card");
    if (!countCard) {
      const polyPrimary = state.historicalP2Result?.artifact_kind === "high_order_polyhedron";
      const primaryCount = polyPrimary ? state.historicalP2Result.cells : result.artifactKind === "layer_band" ? body.cells : body.boundary_faces;
      countCard = qcard(polyPrimary ? window.NativeLocale.text("Poly 셀 수") : result.artifactKind === "layer_band" ? window.NativeLocale.text("층 셀 수") : window.NativeLocale.text("표면 면 수"), Number(primaryCount).toLocaleString(), "");
      countCard.id = "mesh-counts-card"; $("cards").append(countCard);
    } else if (state.historicalP2Result?.artifact_kind === "high_order_polyhedron") {
      const countLabel = countCard.querySelector(".k");
      if (countLabel) countLabel.textContent = window.NativeLocale.text("Poly 셀 수");
    }
    let countNote = countCard.querySelector(".n");
    if (!countNote) { countNote = document.createElement("div"); countNote.className = "n"; countCard.append(countNote); }
    if (state.historicalP2Result) {
      const actualFaces = Number.isSafeInteger(state.historicalP2Result.faces) ? window.NativeLocale.message`면 ${state.historicalP2Result.faces.toLocaleString()}` : "";
      const actualVertices = Number.isSafeInteger(state.historicalP2Result.vertices) ? window.NativeLocale.message`실제 P2 점 ${state.historicalP2Result.vertices.toLocaleString()}` : "";
      const integrationCells = Number.isSafeInteger(state.historicalP2Result.integration_cells) ? window.NativeLocale.message`적분 셀 ${state.historicalP2Result.integration_cells.toLocaleString()}` : "";
      countNote.textContent = [actualFaces, integrationCells, actualVertices, window.NativeLocale.message`화면 표시 점 ${vertices.toLocaleString()}`].filter(Boolean).join(" · ");
    } else countNote.textContent = window.NativeLocale.message`${resCountFaces(body)}점 ${vertices.toLocaleString()}`;
    if (result.prismLayer)
      countNote.textContent += "\n" + window.NativeLocale.message`경계층 존 ${result.prismLayer.cells.toLocaleString()}개 · 표준 prism ${result.prismLayer.standard_prisms.toLocaleString()}개`;
    if (body.cell_types && !state.historicalP2Result) {
      const labels = { triangle: "Tri", quad: "Quad", polyhedron: window.NativeLocale.text("다면체"), tetra: "Tet", hexahedron: "Hex", wedge: "Prism", pyramid: "Pyramid" };
      countNote.textContent += "\n" + Object.entries(body.cell_types).map(([kind, n]) => `${labels[kind] || kind} ${n.toLocaleString()}`).join(" · ");
    }
    $("layer-cells-kpi")?.remove();
    if (result.artifactKind === "layer_band") {
      const layerKpi = kpiRow("layer cells", body.cells.toLocaleString()); layerKpi.id = "layer-cells-kpi"; $("kpi").prepend(layerKpi);
    }
    const kpi = kpiRow(state.historicalP2Result ? "display vertices" : "vertices", vertices.toLocaleString()); kpi.id = "vertices-kpi"; $("kpi").append(kpi);
    if (state.historicalP2Result) {
      const provenance = body.tessellation?.purpose === "display-only"
        ? window.NativeLocale.message`표시 전용 선형화 · ${body.tessellation.subdivisions ?? "?"}회 분할 · 원본 ${body.tessellation.sourceElementOrder ?? 2}차 요소`
        : historicalPreviewText(body.tessellation || body.tessellation_provenance || body.preview_tessellation_provenance);
      if (provenance) {
        $("preview-tessellation-card")?.remove();
        const card = qcard(window.NativeLocale.text("곡면 미리보기 분할"), window.NativeLocale.text("화면 표시"), provenance, "text", true); card.id = "preview-tessellation-card"; $("cards").append(card);
      }
    }
    result.polygonNormals=body.polygon_normals;result.trianglePolygon=body.triangle_polygon;
    result.section = false; result.plane = body.planar ? body.plane : null;
    result.edges = toEdges(body.points, body.edges);
    result.triangles = toTriangles(body.points, body.triangles); result.referenceTriangles = result.triangles; result.patchOf = body.triangle_patch; result.patches = body.patches; result.kind = null;
    result.edgeBoundary = body.edge_boundary;
    result.edgeIds = state.edgeModel && body.planar ? state.edgeModel.match(result.edges, body.edge_boundary) : [];
    result.boundaryEdges = result.edges.filter((e,i) => body.edge_boundary?.[i]);
    result.boundaryEdgeIds = result.edgeIds.filter((e,i) => body.edge_boundary?.[i]);
    mapResultGroups();
    const legend = $("result-legend"); legend.textContent = "";
    for (const name of body.patches) {
      const item = document.createElement("span"); const sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = patchColor(name);
      item.append(sw, document.createTextNode(name)); legend.append(item);
    }
    $("viewer-status").dataset.result = state.historicalP2Result
      ? window.NativeLocale.message`2차 곡면 미리보기 · 표시 점 ${vertices.toLocaleString()} · 실제 요소 ${Number(state.historicalP2Result.cells ?? state.historicalP2Result.faces ?? 0).toLocaleString()}`
      : window.NativeLocale.message`점 ${vertices.toLocaleString()} · ${result.artifactKind === "surface_shell" ? window.NativeLocale.message`표면 면 ${body.boundary_faces.toLocaleString()}` : window.NativeLocale.message`${result.artifactKind === "layer_band" ? window.NativeLocale.text("층 셀") : window.NativeLocale.text("셀")} ${Number(body.cells).toLocaleString()} · 경계면 ${body.boundary_faces.toLocaleString()} · 내부 면 ${body.internal_faces.toLocaleString()}`}`;
    $("view-mode").querySelector('[data-v="result"]').disabled = false;
    $("slice-on").disabled = !!state.historicalP2Result;
    setView("result"); if (!keepCamera) resetView();
  }
  let sliceBusy = false, slicePending = false;
  async function requestSlice() {
    if (!state.shownRun) return;
    if (state.view !== "result") setView("result");
    slicePending = true;
    if (sliceBusy) return;
    sliceBusy = true;
    try {
      // One request in flight. Publish each completed frame while dragging,
      // then process the latest position; continuous input never resets a timer.
      while (slicePending && state.shownRun) {
        slicePending = false;
        const jobId = state.jobId, runId = state.shownRun;
        const { on, axis, position } = state.slice;
        const layerOnly = state.prismLayerOnly;
        if (!on && !layerOnly) {
          await loadResultSurface(runId, true, true).catch((e) => log(e.message, "warn"));
          continue;
        }
        try {
          const body = await jsonResponse(await fetch(`/api/jobs/${jobId}/result-slice?run_id=${runId}&axis=${axis}&position=${on ? position : 1}&layer_only=${layerOnly}`));
          if (jobId !== state.jobId || runId !== state.shownRun || on !== state.slice.on ||
              layerOnly !== state.prismLayerOnly || axis !== state.slice.axis ||
              (on && position !== state.slice.position) || state.view !== "result") continue;
          result.section = !!body.surface_section; result.edgeIds = [];
          result.edges = toEdges(body.points, body.edges);
          result.triangles = toTriangles(body.points, body.triangles); result.kind = body.triangle_kind;
          mapResultGroups();
          $("viewer-status").dataset.result = body.prism_layer
            ? window.NativeLocale.message`경계층 표시 ${body.kept_cells.toLocaleString()} / ${body.prism_layer.cells.toLocaleString()}개`
            : body.surface_section
            ? window.NativeLocale.message`표면 단면 ${"XYZ"[axis]} = ${body.cut.toPrecision(4)} · 교차 엣지 ${body.section_edges.toLocaleString()}${body.layer_cells ? window.NativeLocale.message` · 층 셀 ${body.layer_cells.toLocaleString()}` : ""}`
            : window.NativeLocale.message`단면 ${"XYZ"[axis]} ≤ ${body.cut.toPrecision(4)} · 셀 ${body.kept_cells.toLocaleString()} / ${body.cells.toLocaleString()} (자르지 않은 통째 셀)`;
          const legend = $("result-legend"); legend.textContent = "";
          for (const [label, color] of (body.surface_section ? [[window.NativeLocale.text("단면 교차 엣지"), "#17324f"]] : [[window.NativeLocale.text("경계면"), patchColor(result.patches[0] || "patch")], [window.NativeLocale.text(layerOnly ? "경계층 노출면" : "잘린 면 (셀 내부)"), "#f2a77f"]])) {
            const item = document.createElement("span"); const sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = color;
            item.append(sw, document.createTextNode(label)); legend.append(item);
          }
          setView("result");
        } catch (error) { log(window.NativeLocale.message`단면 보기 불가: ${error.message}`, "warn"); }
      }
    } finally { sliceBusy = false; }
  }
  async function showRun(runId) {
    let status;
    try { status = await jsonResponse(await fetch(`/api/jobs/${state.jobId}/runs/${runId}`)); } catch (error) { log(error.message, "error"); return; }
    if (status.state !== "done") { showHint(status.error || ""); log(window.NativeLocale.error(status.error) || window.NativeLocale.message`실행 상태: ${status.state}`, "warn"); return; }
    state.shownRun = runId;
    state.prismLayerOnly = false;
    result.prismLayer = null;
    $("prism-layer-only").checked = false;
    $("prism-layer-ctl").classList.add("hidden");
    const res = normalizeResult(status.result);
    state.historicalP2Result = isHistoricalP2(res) ? res : null;
    if (state.historicalP2Result) {
      state.slice.on = false;
      $("slice-on").checked = false;
      $("slice-ctl").classList.add("hidden");
    }
    result.artifactKind = res.artifact_kind;
    $("result").textContent = JSON.stringify(res, null, 2);
    showQuality(res); $("hint").classList.add("hidden");
    const fmt = res.output_format || (state.historicalP2Result ? "gmsh22" : "polymesh");
    state.publishedFormat = fmt;
    state.saveEligible = res.solver_export_eligible === true && (VOLUME.has(res.mesh_family) || res.artifact_kind==="planar_domain_volume");
    $("save-format-row").hidden = false;
    runSaveCapabilities = state.historicalP2Result ? { [fmt]: true } : { polymesh: true };
    state.saveCapabilityLoading = !state.historicalP2Result;
    configureSaveFormats();
    if (!state.historicalP2Result) {
      try { const caps = await jsonResponse(await fetch(`/api/jobs/${state.jobId}/export-capabilities?run_id=${runId}`)); if (state.shownRun !== runId) return; runSaveCapabilities = caps; }
      catch (error) { log(window.NativeLocale.message`저장 형식 확인: ${error.message}`, "warn"); }
    }
    if (state.shownRun !== runId) return;
    state.saveCapabilityLoading = false;
    configureSaveFormats();
    paintHistory();
    if (fmt === "polymesh" || state.historicalP2Result) {
      try {
        await loadResultSurface(runId);
        if (state.slice.on && !state.historicalP2Result) requestSlice();
      }
      catch (error) { log(window.NativeLocale.message`결과 미리보기 불가: ${error.message}`, "warn"); }
    } else {
      result.triangles = []; $("slice-on").disabled = true; $("view-mode").querySelector('[data-v="result"]').disabled = true; setView("source");
      log(window.NativeLocale.message`${fmt} 결과는 미리보기 없이 저장합니다.`);
    }
  }
  let historyRows = [];
  async function refreshHistory() {
    if (!state.jobId) { historyRows = []; paintHistory(); return; }
    try { historyRows = (await jsonResponse(await fetch(`/api/jobs/${state.jobId}/runs`))).runs; } catch { return; }
    paintHistory();
  }
  function paintHistory() {
    const root = $("history"); root.textContent = "";
    if (!historyRows.length) { root.innerHTML = window.NativeLocale.text('<p class="hint">아직 실행한 메쉬가 없습니다.</p>'); return; }
    const label = { done: window.NativeLocale.text("완료"), failed: window.NativeLocale.text("거부"), cancelled: window.NativeLocale.text("취소"), running: window.NativeLocale.text("실행 중") };
    for (const row of [...historyRows].reverse()) {
      const set = row.settings || {}, sum = row.summary || {};
      const item = document.createElement("button"); item.type = "button";
      item.className = "history-item" + (row.run_id === state.shownRun ? " current" : "");
      const when = document.createElement("span"); when.className = "when";
      const t = new Date(row.started_at * 1000); when.textContent = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
      const what = document.createElement("span"); what.className = "what";
      what.textContent = window.NativeLocale.message`${set.mesh_family}${set.boundary_layers ? ` BL${set.boundary_layers}` : ""}${set.output_format && set.output_format !== "polymesh" ? ` · ${set.output_format}` : ""} · 프로세스 ${set.mpi_ranks ?? 1} × 스레드 ${set.omp_threads ?? 1}`;
      const st = document.createElement("span"); st.className = `state ${row.state}`; st.textContent = label[row.state] || row.state;
      const detail = document.createElement("span"); detail.className = "detail";
      detail.textContent = row.state === "done"
        ? `${VOLUME.has(set.mesh_family)?window.NativeLocale.message`셀 ${sum.cells != null ? Number(sum.cells).toLocaleString() : "?"}`:window.NativeLocale.text("표면 메쉬")}${Number.isFinite(sum.max_non_orthogonality) ? ` · NO ${sum.max_non_orthogonality.toFixed(1)}°` : ""}${Number.isFinite(sum.max_skewness) ? ` · skew ${sum.max_skewness.toFixed(2)}` : ""} · ${formatElapsed(row.elapsed_seconds)}`
        : `${set.target_edge_length ? window.NativeLocale.message`목표 ${Number(set.target_edge_length).toPrecision(3)} · ` : ""}${formatElapsed(row.elapsed_seconds)}`;
      item.append(when, what, st, detail);
      item.addEventListener("click", () => showRun(row.run_id));
      root.append(item);
    }
  }

  // ---------------------------------------------------------------- run
  const NATIVE_RUN_PHASES = {
    source: "STL 형상 및 면 그룹 확인",
    layers: "경계층 설정 확인",
    "layer-front": "선택 벽면에서 경계층 안쪽 표면 계산",
    "layer-refine": "경계층 안쪽 표면을 국소 분할",
    "layer-retry": "유지하기 어려운 구간에서 경계층 종료 후 재시도",
    volume: "체적 격자 생성",
    "tet-core": "안쪽 공간에 사면체 격자 생성",
    "poly-core": "코어 셀을 다면체로 조립",
    "core-quality": "코어와 경계층 접합부 품질 개선",
    assemble: "경계층과 코어 연결",
    quality: "격자 형상과 품질 검사",
    publication: "격자 파일 기록",
  };
  // Milestones reflect the latest confirmed stage, not elapsed-time predictions.
  // A retry can return to an earlier step without moving the bar backwards.
  const NATIVE_RUN_PROGRESS = {
    source: 0.08, layers: 0.18, "layer-front": 0.22, "layer-refine": 0.25,
    volume: 0.38, "tet-core": 0.38, "core-quality": 0.53, "poly-core": 0.61,
    assemble: 0.64, quality: 0.78, publication: 0.95,
  };
  function formatElapsed(seconds) {
    const m = Math.floor(seconds / 60), s = Math.floor(seconds % 60);
    return m ? window.NativeLocale.message`${m}분 ${s}초` : window.NativeLocale.message`${s}초`;
  }
  function finishRun() {
    if (state.poll) clearInterval(state.poll);
    state.poll = null; state.runId = null; refreshControls();
  }
  async function upload(file) {
    if (!file || state.runId !== null) return;
    const epoch = ++state.sourceEpoch;
    state.repairJobId = null; state.repairBusy = false;
    $("source-warning").hidden = true;
    $("repair-stl").disabled = false;
    $("viewer-status").dataset.source = "";
    state.surfaceLedger = state.edgeLedger = state.edgeModel = state.planarCurves = state.surfaceModel = null;
    state.selectedEdges.clear(); state.selectedFeatures.clear();
    sourceGroupIndex = null; result.groupOf = []; result.edgeIds = []; result.plane = null; state.saveCapabilityLoading = false;
    state.jobId = null; state.ledger = null; state.selected.clear(); state.triangles = []; state.groupByFacet.clear(); state.diagonal = null;
    result.triangles = []; result.referenceTriangles = []; state.shownRun = null; state.historicalP2Result = null; $("save-format-row").hidden = true; $("save-format").disabled = true; historyRows = []; paintHistory();
    state.prismLayerOnly = false; result.prismLayer = null;
    $("prism-layer-only").checked = false; $("prism-layer-ctl").classList.add("hidden");
    $("slice-on").checked = false; $("slice-on").disabled = true; state.slice.on = false; $("slice-ctl").classList.add("hidden");
    $("view-mode").querySelector('[data-v="result"]').disabled = true; setView("source");
    $("download").classList.add("disabled"); $("download").textContent = window.NativeLocale.text("결과 저장"); $("cards").innerHTML = window.NativeLocale.text('<p class="hint">메쉬를 생성하면 품질 지표가 나타납니다.</p>'); $("hint").classList.add("hidden");
    paintGroups(); stage("analyze"); progress(0.05); setStatus(window.NativeLocale.text("원본 검사 중…"));
    const meta = $("source-status"); meta.classList.remove("hidden"); meta.textContent = window.NativeLocale.message`${file.name} 업로드 중…`;
    log(window.NativeLocale.message`원본 업로드: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`);
    try {
      const form = new FormData(); form.append("file", file);
      const uploaded = await jsonResponse(await fetch("/api/jobs", { method: "POST", body: form }));
      const preview = await loadSourcePreview(uploaded.job_id);
      if (epoch !== state.sourceEpoch) return;
      showSourcePreview(uploaded.filename, preview);
      const inspection = await fetch(`/api/jobs/${uploaded.job_id}/source-ledger`);
      if (epoch !== state.sourceEpoch) return;
      if (inspection.status === 422) state.repairJobId = uploaded.job_id;
      const ledger = await jsonResponse(inspection);
      if (epoch !== state.sourceEpoch) return;
      acceptSource(uploaded, preview, ledger);
    } catch (error) {
      if (epoch !== state.sourceEpoch) return;
      if (!state.triangles.length) meta.textContent = file.name;
      showSourceWarning(error.message);
    }
  }

  async function loadSourcePreview(jobId) {
    const response = await fetch(`/api/jobs/${jobId}/source`);
    if (!response.ok) throw new Error(window.NativeLocale.text("원본 viewer 데이터를 읽지 못했습니다."));
    const triangles = parseStl(await response.arrayBuffer());
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const vertices = new Set();
    for (const tri of triangles) for (const point of tri) {
      for (let k = 0; k < 3; k++) {
        if (!Number.isFinite(point[k])) throw new Error(window.NativeLocale.text("STL 삼각형 데이터를 읽지 못했습니다."));
        lo[k] = Math.min(lo[k], point[k]);
        hi[k] = Math.max(hi[k], point[k]);
      }
      vertices.add(point.join(","));
    }
    const diagonal = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    if (!triangles.length || !Number.isFinite(diagonal) || diagonal <= 0) {
      throw new Error(window.NativeLocale.text("STL 삼각형 데이터를 읽지 못했습니다."));
    }
    return { triangles, diagonal, vertices: vertices.size };
  }

  function showSourcePreview(filename, preview, verified = false) {
    state.triangles = preview.triangles;
    state.diagonal = preview.diagonal;
    const meta = $("source-status");
    meta.textContent = window.NativeLocale.message`${filename} · 점 ${preview.vertices.toLocaleString()} · 삼각형 `
      + preview.triangles.length.toLocaleString() + window.NativeLocale.message` · 대각선 ` + preview.diagonal.toPrecision(4)
      + (verified ? window.NativeLocale.text(" · digest 확인") : "");
    if (!verified) $("viewer-status").dataset.source = window.NativeLocale.text("원본 미리보기 · 격자 생성 검사 전");
    setView("source");
    resetView();
  }

  function acceptSource(uploaded, preview, ledger) {
    if (ledger.status !== "authoritative" || ledger.source_digest !== ledger.face_groups.sourceSha256) {
      throw new Error(window.NativeLocale.text("source-bound face group ledger가 유효하지 않습니다."));
    }
    const groups = new Map();
    for (const group of ledger.face_groups.groups) for (const facet of group.sourceFacetIds) groups.set(facet, group.id);
    if (groups.size !== preview.triangles.length || [...groups.keys()].some((facet) => facet >= preview.triangles.length)) {
      throw new Error(window.NativeLocale.text("원본 STL 삼각형과 face group의 대응이 일치하지 않습니다."));
    }
    state.groupByFacet = groups;
    state.ledger = ledger;
    state.jobId = uploaded.job_id;
    $("viewer-status").dataset.source = window.NativeLocale.message`${ledger.face_groups.groups.length}개 면 그룹 · 클릭해서 선택`;
    showSourcePreview(uploaded.filename, preview, true);
    rebuildFeatureEdges();
    if (ledger.inputScope === "planar_section") inspectPlanar(state.jobId);
    else state.edgeLedger = { planar: false, edges: [] };
    $("source-warning").hidden = true;
    state.repairJobId = null;
    paintGroups();
    stage("preprocess"); progress(0.2);
    setStatus(needsWallSelection() ? window.NativeLocale.text("경계층을 적용할 면 그룹을 선택하세요") : window.NativeLocale.text("실행 준비됨"));
    log(window.NativeLocale.message`native inspect 완료 · 면 그룹 ${ledger.face_groups.groups.length}개`);
  }

  function sourceWarningText(reason) {
    if (/self.intersection/i.test(reason)) return window.NativeLocale.text("삼각형이 서로 교차합니다. 자동 복구로 안전하게 고칠 수 없습니다.");
    if (/open edges remain/i.test(reason)) return window.NativeLocale.text("표면에 열린 모서리가 있어 닫힌 체적을 만들 수 없습니다.");
    if (/non.manifold/i.test(reason)) return window.NativeLocale.text("일부 모서리에 면이 비정상적으로 연결되어 있습니다.");
    if (/inconsistent.orientation|surface orientation/i.test(reason)) return window.NativeLocale.text("표면의 면 방향을 일관되게 맞출 수 없습니다.");
    return reason;
  }

  function showSourceWarning(reason, repairFailed = false) {
    state.jobId = null; state.ledger = null; state.groupByFacet.clear();
    $("source-warning").hidden = false;
    $("repair-stl").hidden = !state.repairJobId;
    const title = repairFailed ? "STL 복구 실패" : "격자 생성이 차단되었습니다.";
    $("source-warning-detail").textContent = window.NativeLocale.text(title) + "\n" + sourceWarningText(reason);
    $("viewer-status").dataset.source = window.NativeLocale.text("STL 형상 경고");
    setView("source");
    paintGroups();
    stage("analyze", "fail");
    setStatus(window.NativeLocale.text("격자 생성이 차단되었습니다."));
    log(reason, "error");
  }

  async function repairSource() {
    const job = state.repairJobId, epoch = state.sourceEpoch;
    if (!job || state.repairBusy || state.runId !== null) return;
    state.repairBusy = true;
    $("repair-stl").disabled = true;
    $("source-warning-detail").textContent = window.NativeLocale.text("STL 복구 및 재검사 중…");
    try {
      const repaired = await jsonResponse(await fetch(`/api/jobs/${job}/repair-source`, { method: "POST" }));
      const preview = await loadSourcePreview(repaired.job_id);
      if (epoch !== state.sourceEpoch) return;
      acceptSource(repaired, preview, repaired.ledger);
      const report = repaired.repair;
      const summary = window.NativeLocale.message`STL 복구 완료 · 면 ${report.facesRemoved}개 제거 · ${report.trianglesAdded}개 추가 · 원본 보존`;
      log(summary);
      toast("", summary);
    } catch (error) {
      if (epoch === state.sourceEpoch) showSourceWarning(error.message, true);
    } finally {
      if (epoch === state.sourceEpoch) {
        state.repairBusy = false;
        $("repair-stl").disabled = false;
      }
    }
  }
  async function run() {
    const execution = executionSettings();
    if (execution.error) { log(execution.error, "error"); showHint(execution.error); return; }
    if (!canRun()) return;
    const layers = Number($("layers").value), bl = wantsLayers();
    const maxLayers = 1024;
    if ($("layers").value === "" || !Number.isInteger(layers) || layers < 0 || layers > maxLayers) { log(window.NativeLocale.message`경계층 수는 0~${maxLayers} 사이의 정수여야 합니다.`, "error"); return; }
    const target = $("edge").value === "" ? null : Number($("edge").value);
    if (target !== null && (!Number.isFinite(target) || target <= 0)) { log(window.NativeLocale.text("목표 셀 크기는 양수여야 합니다."), "error"); return; }
    const volume = VOLUME.has(state.family), planar = planarLayers(), surface = surfacePath(), editable = volume || planar || surface;
    const first = !bl || !editable || $("first").value === "" ? null : Number($("first").value);
    const growth = !bl || !editable || $("growth").value === "" ? null : Number($("growth").value);
    if ((first !== null && (!Number.isFinite(first) || first <= 0)) || (growth !== null && (!Number.isFinite(growth) || growth < 1 || !/^[0-9]+(?:\.[0-9]*)?$/.test($("growth").value.trim())))) {
      log(window.NativeLocale.text("경계층의 첫 높이·확장비 입력을 확인하세요."), "error"); return;
    }
    $("download").classList.add("disabled"); $("hint").classList.add("hidden"); state.failedRun = null; showReportOffer(false);
    try {
      const started = await jsonResponse(await fetch(`/api/jobs/${state.jobId}/runs`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ mesh_family: state.family, boundary_layers: layers, target_edge_length: target,
          ...(volume ? { first_layer_thickness: first, growth_rate: growth, wall_face_selection: bl ? selectionContract() : null } : {}),
          ...(planar ? { first_layer_thickness: first, growth_rate: growth, wall_edge_selection: edgeContract() } : {}),
          ...(surface ? { first_layer_thickness: first, growth_rate: growth, wall_edge_selection: surfaceContract() } : {}),
          allow_layer_termination: canTerminateLayers() && $("allow-termination").checked,
          ...(hexStyleAvailable() ? { hex_layer_style: $("hex-style").value } : {}),
          output_format: "polymesh", ...execution }),
      }));
      state.runId = started.run_id;
      log(window.NativeLocale.message`실행 시작: ${started.route_id}${target ? window.NativeLocale.message` · 목표 ${target}` : ""}${bl ? window.NativeLocale.message` · 경계층 ${layers}층` : ""} · 요청 프로세스 ${execution.mpi_ranks} × 스레드 ${execution.omp_threads}`);
      refreshHistory();
    } catch (error) { log(error.message, "error"); showHint(error.message); toast("error", error.message, window.NativeLocale.text("실행 거부")); return; }
    refreshControls(); stage("generate"); progress(0);
    setStatus(window.NativeLocale.text("메셔 시작 준비"));
    let lastPhase = null, phasesSeen = 0, stageProgress = 0;
    const runId = state.runId;
    state.poll = setInterval(async () => {
      let status;
      try { status = await jsonResponse(await fetch(`/api/jobs/${state.jobId}/runs/${runId}`)); } catch { return; }
      if (state.runId !== runId) return;
      const phases = status.progress_events || [];
      for (const phase of phases.slice(phasesSeen)) {
        if (phase !== lastPhase && NATIVE_RUN_PHASES[phase])
          log(window.NativeLocale.text(NATIVE_RUN_PHASES[phase]));
        lastPhase = phase;
        stageProgress = Math.max(stageProgress, NATIVE_RUN_PROGRESS[phase] || 0);
      }
      progress(stageProgress);
      phasesSeen = Math.max(phasesSeen, phases.length);
      if (status.state === "running" || status.state === "cancelling") {
        const title = NATIVE_RUN_PHASES[lastPhase] || "격자 계산 중";
        const elapsed = status.elapsed_seconds;
        const estimate = status.estimated_seconds;
        const timing = Number.isFinite(estimate) && estimate > elapsed
          ? window.NativeLocale.message`예상 ${formatElapsed(estimate)} · 남은 시간 약 ${formatElapsed(Math.ceil(estimate - elapsed))}`
          : window.NativeLocale.text(Number.isFinite(estimate) ? "이전 실행보다 오래 걸리는 중" : "남은 시간 추정 대기");
        const label = status.state === "cancelling" ? "메셔 취소 중" : title;
        setStatus(window.NativeLocale.message`${window.NativeLocale.text(label)} · 경과 ${formatElapsed(elapsed)} · ${timing}`);
        return;
      }
      finishRun();
      await refreshHistory();
      if (status.state === "done") {
        const res = normalizeResult(status.result);
        stage("evaluate", "done"); progress(1);
        for (const node of document.querySelectorAll("#pipeline .pl-node")) { node.classList.remove("active", "idle"); node.classList.add("done"); }
        const actualExecution = confirmedExecutionLabel(res.execution);
        setStatus(window.NativeLocale.message`완료 · ${formatElapsed(status.elapsed_seconds)}${actualExecution ? window.NativeLocale.message` · 실제 ${actualExecution}` : ""}`);
        log(window.NativeLocale.message`완료 · ${formatElapsed(status.elapsed_seconds)} · ${res.artifact_kind==="surface_shell"?window.NativeLocale.message`표면 요소 ${res.faces}`:window.NativeLocale.message`셀 ${res.cells ?? "?"}`}`);
        if (actualExecution) log(window.NativeLocale.message`실제 실행 설정 확인 · ${actualExecution}`);
        toast("success", `${res.artifact_kind==="surface_shell"?window.NativeLocale.message`표면 요소 ${Number(res.faces).toLocaleString()}`:window.NativeLocale.message`셀 ${res.cells != null ? Number(res.cells).toLocaleString() : "?"}`} · ${formatElapsed(status.elapsed_seconds)}`, window.NativeLocale.text("메쉬 생성 완료"));
        await showRun(runId);
      } else {
        const message = window.NativeLocale.error(status.error) || window.NativeLocale.text("실행이 실패했습니다.");
        const cancelled = status.state === "cancelled";
        state.failedRun = cancelled ? null : { jobId: state.jobId, runId };
        showReportOffer(!cancelled);
        stage("generate", cancelled ? "warn" : "fail"); progress(0);
        const outcome = cancelled ? window.NativeLocale.text("취소됨") : window.NativeLocale.text("거부됨");
        const staleResult = state.shownRun && !cancelled
          ? window.NativeLocale.text("새 격자 없음 · 이전 결과는 실행 이력에 보존")
          : "";
        if (staleResult) {
          state.shownRun = null;
          state.saveEligible = false;
          $("view-mode").querySelector('[data-v="result"]').disabled = true;
          $("slice-on").disabled = true;
          $("save-format-row").hidden = true;
          $("download").classList.add("disabled");
          $("cards").textContent = "";
          $("kpi").textContent = "";
          $("result").textContent = "";
          setView("source");
          paintHistory();
        }
        setStatus([outcome, formatElapsed(status.elapsed_seconds), staleResult].filter(Boolean).join(" · "));
        log(message, cancelled ? "warn" : "error"); showHint(message);
        toast(cancelled ? "" : "error", message.slice(0, 220), cancelled ? window.NativeLocale.text("취소됨") : window.NativeLocale.text("메쉬 생성 거부"));
      }
    }, 1000);
  }

  // ------------------------------------------------------ local STL picker
  function openLocalFiles(event) {
    if (event?.target === $("file")) return;
    if (state.runId !== null) { toast("", window.NativeLocale.text("현재 메쉬 생성이 끝난 뒤 파일을 열어 주세요.")); return; }
    $("file").click();
  }

  function wireDesktopStatus() {
    const desktop = window.autotessell;
    if (!desktop?.setLanguage || !desktop?.systemAvailability) return;
    const chooser = $("app-language");
    const page = new URL(location.href);
    const mode = page.searchParams.get("language");
    const preference = mode === "ko" || mode === "en" ? mode : "system";
    const buttons = [...chooser.querySelectorAll("button[data-language]")];
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.language === preference));
    chooser.hidden = false;
    chooser.addEventListener("click", async (event) => {
      const value = event.target.closest("button[data-language]")?.dataset.language;
      if (!value || value === preference) return;
      if (state.runId !== null || state.repairBusy) {
        toast("", window.NativeLocale.text("현재 작업이 끝난 뒤 언어를 바꿔 주세요."));
        return;
      }
      if ((state.triangles.length || state.shownRun) &&
          !window.confirm(window.NativeLocale.text("언어를 바꾸면 화면을 다시 엽니다. 계속할까요?"))) return;
      for (const button of buttons) button.disabled = true;
      try {
        const language = await desktop.setLanguage(value);
        page.searchParams.set("language", value);
        page.searchParams.set("lang", language);
        location.replace(page.href);
      } catch (error) {
        for (const button of buttons) button.disabled = false;
        toast("error", error.message);
      }
    });
    $("system-availability").hidden = false;
    const gib = 1024 ** 3;
    const percent = (value) => `${Math.round(value)}%`;
    let sampling = false;
    const sample = async () => {
      if (sampling || document.hidden) return;
      sampling = true;
      try {
        const info = desktop.platform === "win32"
          ? await jsonResponse(await fetch("/api/system/availability", { cache: "no-store" }))
          : await desktop.systemAvailability();
        const cpuUsed = Number.isFinite(info.cpuAvailablePercent) ? Math.round(100 - info.cpuAvailablePercent) : null;
        $("cpu-available").textContent = cpuUsed === null ? "—" : percent(cpuUsed);
        const memory = $("memory-available");
        if (info.totalMemoryBytes > 0) {
          const available = (info.availableMemoryBytes / gib).toFixed(1);
          const total = (info.totalMemoryBytes / gib).toFixed(1);
          const used = Math.round(100 * (1 - info.availableMemoryBytes / info.totalMemoryBytes));
          const free = Number.isFinite(info.freeMemoryBytes) ? (info.freeMemoryBytes / gib).toFixed(1) : null;
          memory.textContent = percent(used);
          const details = window.NativeLocale.message`가용 ${available} / ${total} GiB`;
          memory.title = free !== null
            ? details + "\n" + window.NativeLocale.message`즉시 빈 메모리 ${free} GiB + 회수 가능한 대기 캐시 ${((info.availableMemoryBytes - info.freeMemoryBytes) / gib).toFixed(1)} GiB`
            : details;
        } else {
          memory.textContent = "—";
          memory.title = "";
        }
      } catch {
        $("cpu-available").textContent = $("memory-available").textContent = "—";
        $("memory-available").title = "";
      } finally {
        sampling = false;
      }
    };
    sample();
    setInterval(sample, 1000);
  }

  wireDesktopStatus();

  // ------------------------------------------------------------- wiring
  $("dropzone").addEventListener("click", openLocalFiles);
  $("dropzone").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openLocalFiles(); } });
  $("vp-empty-open").addEventListener("click", openLocalFiles);
  $("system-file-open").addEventListener("click", openLocalFiles);
  $("file").addEventListener("click", (event) => event.stopPropagation());
  $("file").addEventListener("change", () => {
    const file = $("file").files?.[0];
    $("file").value = "";
    upload(file);
  });
  $("repair-stl").addEventListener("click", repairSource);
  for (const target of [$("dropzone"), document.querySelector(".canvas-wrap")]) {
    target.addEventListener("dragover", (e) => { e.preventDefault(); $("dropzone").classList.add("drag"); });
    target.addEventListener("dragleave", () => $("dropzone").classList.remove("drag"));
    target.addEventListener("drop", (e) => { e.preventDefault(); $("dropzone").classList.remove("drag"); upload(e.dataTransfer?.files?.[0]); });
  }
  for (const seg of ["family-volume", "family-surface"]) {
    $(seg).addEventListener("click", (e) => {
      const b = e.target.closest("button[data-v]"); if (!b) return;
      state.family = b.dataset.v;
      paintEdges(); draw();
    });
  }
  $("surface-mode").addEventListener("click", event => {
    const button = event.target.closest("button[data-v]"); if (!button) return;
    state.surfaceMode = button.dataset.v; LS.set("surface_mode", state.surfaceMode); paintEdges(); draw();
  });
  $("edge-all").addEventListener("click",()=>{if(planarSelection())state.selectedEdges=new Set(state.edgeLedger?.edges.filter(e=>e.outer).map(e=>e.id)||[]);else state.selectedFeatures=new Set(state.surfaceModel?.groups.map(g=>g.id)||[]);paintEdges();draw();});
  $("edge-none").addEventListener("click",()=>{if(planarSelection())state.selectedEdges.clear();else state.selectedFeatures.clear();paintEdges();draw();});
  $("feature-angle").addEventListener("change",()=>{const input=$("feature-angle");if(!input.checkValidity()){input.reportValidity();return;}rebuildFeatureEdges(true);});
  $("layers").addEventListener("input", refreshControls);
  $("view-mode").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]"); if (!b || b.disabled) return; setView(b.dataset.v);
  });
  $("wireframe").addEventListener("change", () => { LS.set("wire", $("wireframe").checked ? 1 : 0); draw(); });
  $("contact-dev").addEventListener("click", contactDeveloper);
  $("report-send").addEventListener("click", reportBug);
  $("report-skip").addEventListener("click", skipReport);
  $("hex-style").addEventListener("change", () => { LS.set("hex_style", $("hex-style").value); refreshControls(); });
  $("prism-layer-only").addEventListener("change", () => {
    state.prismLayerOnly = $("prism-layer-only").checked && !!result.prismLayer;
    requestSlice();
  });
  $("slice-on").addEventListener("change", () => {
    state.slice.on = $("slice-on").checked; $("slice-ctl").classList.toggle("hidden", !state.slice.on); requestSlice();
  });
  $("slice-axis").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]"); if (!b) return;
    state.slice.axis = Number(b.dataset.v);
    for (const x of $("slice-axis").querySelectorAll("button")) x.classList.toggle("active", x === b);
    requestSlice();
  });
  $("slice-pos").addEventListener("input", () => { state.slice.position = Number($("slice-pos").value); requestSlice(); });
  function updateDownloadLink() {
    if (!state.shownRun || !state.jobId) return;
    const format = $("save-format").value, link = $("download");
    if(!format){link.removeAttribute("href");link.classList.add("disabled");link.setAttribute("aria-disabled","true");link.textContent=window.NativeLocale.text("저장 형식 확인 중…");$("save-format").disabled=true;return;}
    const query = `run_id=${state.shownRun}`;
    const originalArtifact = state.historicalP2Result && format === "original-artifact";
    const artifactFormat = originalArtifact ? state.publishedFormat : format;
    link.href = originalArtifact || format === state.publishedFormat
      ? `/api/jobs/${state.jobId}/download?${query}`
      : `/api/jobs/${state.jobId}/export?${query}&format=${format}`;
    const extension = { polymesh: ".zip", "fluent-msh": ".msh", su2: ".su2", vtu: ".vtu", vtk: ".vtk", gmsh22: ".msh", gmsh41: ".msh", abaqus: ".inp", nastran: ".bdf", medit: ".mesh", tecplot: ".dat", "xdmf-zip": ".zip", vtp: ".vtp", stl: ".stl", obj: ".obj", ply: ".ply", off: ".off" }[artifactFormat] || (String(artifactFormat).endsWith("zip") ? ".zip" : ".mesh");
    link.dataset.filename = `autotessell-${state.shownRun.slice(0, 8)}${extension}`;
    const surfaceOnly = ["vtp", "stl", "obj", "ply", "off"].includes(format);
    $("download-note").title = state.historicalP2Result
      ? window.NativeLocale.text("이전 실행의 원본 파일을 그대로 내려받습니다. 새 형식 변환은 비활성화되어 있습니다.")
      : surfaceOnly
      ? window.NativeLocale.text("표면 요소만 저장합니다. 순수 표면 결과는 OpenFOAM 해석용 체적 격자가 아닙니다.") + (format === "stl" ? window.NativeLocale.text(" 표면을 삼각형으로 저장합니다.") : "")
      : format === "nastran" ? window.NativeLocale.text("체적 격자를 저장합니다. Nastran 좌표는 16문자 필드 정밀도로 반올림합니다. 경계조건은 별도로 지정하세요.")
      : format === "polymesh" ? (state.saveEligible ? window.NativeLocale.text("OpenFOAM 격자와 경계 패치를 ZIP으로 저장합니다.") : window.NativeLocale.text("검사용 격자와 실행 기록을 ZIP으로 저장합니다."))
      : ["fluent-msh", "su2"].includes(format) ? window.NativeLocale.text("기존 격자와 경계 패치를 저장합니다.")
      : window.NativeLocale.text("기존 체적 격자를 저장합니다. 해석 경계조건은 대상 프로그램에서 지정하세요.");
    const busy = state.saveBusy || state.saveCapabilityLoading;
    link.textContent = state.saveBusy ? window.NativeLocale.text("저장 준비 중…") : state.saveCapabilityLoading ? window.NativeLocale.text("저장 형식 확인 중…") : window.NativeLocale.text("결과 저장");
    link.classList.toggle("disabled", busy);
    link.setAttribute("aria-disabled", String(busy));
    $("save-format").disabled = busy;
  }
  function configureSaveFormats() {
    const select = $("save-format"), saved = LS.get("save_format", "polymesh");
    const original = select.querySelector('[value="original-artifact"]');
    if (state.historicalP2Result) {
      if (!original) {
        const option = document.createElement("option"); option.value = "original-artifact"; option.textContent = window.NativeLocale.text("이전 결과 원본 파일");
        select.append(option);
      }
      for (const option of select.options) option.disabled = option.value !== "original-artifact";
      select.value = "original-artifact";
      updateDownloadLink();
      return;
    }
    original?.remove();
    for (const option of select.options) {
      option.disabled = option.value==="polymesh" ? !(state.publishedFormat==="polymesh")
        : option.value !== state.publishedFormat && !(state.publishedFormat === "polymesh" && runSaveCapabilities[option.value]);
      if(option.value==="gmsh22")option.textContent="Gmsh 2.2 .msh";
      if(option.value==="vtu")option.textContent="VTK XML .vtu";
      if(option.value==="polymesh")option.title=state.saveEligible?window.NativeLocale.text("OpenFOAM 해석용 격자를 ZIP으로 묶어 저장합니다."):window.NativeLocale.text("검사용 격자 ZIP입니다.");
    }
    const allowed=[...select.options].filter(o=>!o.disabled).map(o=>o.value);
    select.value=allowed.includes(saved)?saved:allowed.includes(state.publishedFormat)?state.publishedFormat:allowed.includes("obj")?"obj":allowed[0]||"";
    updateDownloadLink();
  }
  $("save-format").addEventListener("change", () => { LS.set("save_format", $("save-format").value); updateDownloadLink(); });
  $("download").addEventListener("click", async (event) => {
    if ($("download").classList.contains("disabled") || state.saveBusy) { event.preventDefault(); return; }
    const AT = window.autotessell;
    // The original artifact can stream straight to the browser download manager.
    if (!AT?.saveExport && ($("save-format").value === state.publishedFormat || state.historicalP2Result)) return;
    event.preventDefault();
    state.saveBusy = true; updateDownloadLink();
    const link = $("download"), url = new URL(link.getAttribute("href"), location.href).href, filename = link.dataset.filename;
    try {
      if (AT?.saveExport) {
        const saved = await AT.saveExport({ url, filename });
        if (saved?.error) throw new Error(saved.error);
        if (saved?.ok) { log(window.NativeLocale.message`저장됨: ${saved.path}`); toast("success", saved.path, window.NativeLocale.text("결과 저장")); }
      } else {
        const response = await fetch(url);
        if (!response.ok) await jsonResponse(response);
        const blob = await response.blob(), temporary = URL.createObjectURL(blob), anchor = document.createElement("a");
        anchor.href = temporary; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove();
        setTimeout(() => URL.revokeObjectURL(temporary), 30000);
        log(window.NativeLocale.message`다운로드 시작: ${filename}`); toast("success", window.NativeLocale.text("브라우저 다운로드를 시작했습니다."), window.NativeLocale.text("결과 저장"));
      }
    } catch (error) { log(window.NativeLocale.message`저장 실패: ${error.message}`, "error"); toast("error", error.message, window.NativeLocale.text("저장 실패")); }
    finally { state.saveBusy = false; updateDownloadLink(); }
  });
  function stepGrowth(direction) {
    const input = $("growth");
    if (input.disabled) return;
    const raw = input.value.trim() || "1";
    if (!/^[0-9]+(?:\.[0-9]*)?$/.test(raw) || !Number.isFinite(Number(raw))) return;
    // Decimal arithmetic preserves typed precision (1.2345 → 1.3345).
    const [whole, fraction = ""] = raw.split("."), digits = Math.max(1, fraction.length);
    const scale = 10n ** BigInt(digits), unit = scale / 10n;
    const current = BigInt(whole) * scale + BigInt(fraction.padEnd(digits, "0"));
    const next = current + BigInt(direction) * unit;
    const value = next < scale ? scale : next;
    const decimals = (value % scale).toString().padStart(digits, "0").replace(/0+$/, "");
    input.value = (value / scale).toString() + (decimals ? `.${decimals}` : ".0");
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  $("growth-up").addEventListener("click", () => stepGrowth(1));
  $("growth-down").addEventListener("click", () => stepGrowth(-1));
  $("growth").addEventListener("keydown", (event) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault(); stepGrowth(event.key === "ArrowUp" ? 1 : -1);
    }
  });
  for (const id of ["first", "growth"]) $(id).addEventListener("change", () => LS.set(id, $(id).value));
  for (const id of ["omp-threads", "mpi-ranks"]) {
    $(id).addEventListener("input", refreshControls);
  }
  $("omp-threads").addEventListener("change", () => { if (!serialEdgeRoute()) LS.set("omp_threads", $("omp-threads").value); });
  $("reset-view").addEventListener("click", resetView);
  for (const button of document.querySelectorAll(".presets button")) {
    button.addEventListener("click", () => {
      if (!state.diagonal) return;
      const target = state.diagonal / Number(button.dataset.div);
      $("edge").value = target.toPrecision(5);
      if (needsWallSelection()) $("first").value = (0.1 * target).toPrecision(5);
      updateEnvelopeNote();
    });
  }
  $("edge").addEventListener("input", updateEnvelopeNote);
  $("run-btn").addEventListener("click", run);
  $("stop-btn").addEventListener("click", async () => {
    if (!state.runId) return;
    $("stop-btn").disabled = true; setStatus(window.NativeLocale.text("취소하는 중…")); log(window.NativeLocale.text("취소 요청"), "warn");
    try { await fetch(`/api/jobs/${state.jobId}/runs/${state.runId}/cancel`, { method: "POST" }); } catch { /* the poll reports it */ }
  });
  fetch("/health").then((r) => r.json()).then((h) => {
    applyExecutionCapability(h.execution);
    const cli = h.cli || {};
    if (!cli.available) {
      log(window.NativeLocale.error(cli.reason) || window.NativeLocale.text("native CLI를 찾지 못했습니다. AUTOTESSELL_NATIVE_CLI를 설정하세요."), "error");
      toast("error", window.NativeLocale.error(cli.reason) || window.NativeLocale.text("native CLI를 찾지 못했습니다."), window.NativeLocale.text("메셔를 실행할 수 없습니다"));
    }
  }).catch(() => { applyExecutionCapability(null); log(window.NativeLocale.text("서버 연결 안 됨"), "error"); });
  state.surfaceMode = LS.get("surface_mode", "planar") === "shell" ? "shell" : "planar";
  state.family = LS.get("family", "tet"); if (!FAMILY_NOTES[state.family]) state.family = "tet";
  $("layers").value = "0";
  for (const id of ["first", "growth"]) { const v = LS.get(id, ""); if (v !== "") $(id).value = v; }
  $("wireframe").checked = LS.get("wire", "1") !== "0";
  { const style = LS.get("hex_style", "auto"); $("hex-style").value = ["auto", "snappy", "hexcore"].includes(style) ? style : "auto"; }
  log(window.NativeLocale.text("AutoTessell native mesher 준비됨. STL · OBJ · PLY 파일을 올리세요."));
  refreshControls(); project();
  // Twinos startup package (desktop shell only): load its source once, then verify the ledger digest.
  if (window.autotessell?.startupInput) window.autotessell.startupInput().then(async packet => {
    if (!packet) return;
    if (state.runId) throw new Error("An active meshing run prevents startup input replacement");
    await upload(new File([packet.bytes], packet.filename, { type: "model/stl" }));
    if (!state.jobId || state.ledger?.source_digest !== packet.sha256) throw new Error("Native source ledger does not match Twinos input");
    log("Twinos input: " + packet.context.projectId + " / " + packet.context.regionId);
  }).catch(error => { log(error.message, "error"); toast("error", error.message, "Twinos input refused"); });
})();
