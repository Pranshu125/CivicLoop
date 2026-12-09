import { HybridCivicMap } from "./map.js";
import { svgIcon, renderBulletChartSvg, renderWaffleChartSvg, renderSlaGaugeSvg } from "./charts.js";
import { renderRoleHeroStage } from "./role_views.js";
import { initCopilotDrawer } from "./copilot.js";

const CANONICAL_STAGES = [
  { key: "Collected", label: "1. Collected" },
  { key: "Clustered", label: "2. Clustered" },
  { key: "ActionPlanReady", label: "3. Action Plan" },
  { key: "Dispatched", label: "4. Dispatched" },
  { key: "Acknowledged", label: "5. Ack / SLA" },
  { key: "InProgress", label: "6. In Progress" },
  { key: "PendingVerification", label: "7. Verify Fix" },
  { key: "Resolved", label: "8. Resolved" },
];

const PRESETS = {
  merge: {
    source_url: "https://instagram.com/reel/C8xLiveDemo42",
    caption: "Huge crater flooded with rainwater right next to Metro Pillar 42 on Sector 14 Main Rd — two wheelers nearly crashing!",
    author_handle: "@live_commuter_w14",
    platform: "",
    lat: "",
    lon: "",
  },
  new_equity: {
    source_url: "https://x.com/ward9_healthwatch/status/1901012",
    caption: "Urgent overflowing sewage waterlogging outside Primary Health Clinic Chowk in Ward 9 Gandhi Nagar — patients slipping!",
    author_handle: "@ward9_healthwatch",
    platform: "",
    lat: "",
    lon: "",
  },
  spam: {
    source_url: "https://instagram.com/p/PromoSpam99",
    caption: "Follow for follow free crypto giveaway!! Enter promo code NOW and subscribe to my channel!",
    author_handle: "@bot_spam",
    platform: "",
    lat: "",
    lon: "",
  },
};

const state = {
  wards: [],
  organizations: [],
  contractors: [],
  issues: [],
  allIssues: [],
  allMasterIssues: [],
  analytics: null,
  daily: null,
  selectedIssue: null,
  activeView: "command",
  activeTab: "evidence",
  filters: {
    status: "All",
    ward_id: "All",
    q: "",
    myCrewOnly: false,
  },
  pickedCoord: null,
  session: null,
  contextIssue: null,
  selectedRating: 5,
};

let mapWidget = null;
let splitGlMap = null;
let toastTimer = null;
let copilotController = null;
let pendingHeroWardId = null;

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHref(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw, window.location.origin);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    return "";
  }
  return "";
}

function statusPillClass(status) {
  const map = {
    Resolved: "pill-emerald",
    Escalated: "pill-coral",
    PendingVerification: "pill-amber",
    Reopened: "pill-amber",
    InProgress: "pill-cobalt",
    Acknowledged: "pill-cobalt",
    Dispatched: "pill-navy",
    ActionPlanReady: "pill-slate",
  };
  return map[status] || "pill-slate";
}

function showToast(message, isError = false) {
  const el = document.getElementById("toastBanner");
  el.textContent = message;
  el.style.borderLeftColor = isError ? "#EF4444" : "#10B981";
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 4500);
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data?.detail?.message || data?.detail || `HTTP ${res.status}`;
    const err = new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
    err.payload = data;
    throw err;
  }
  return data;
}

function formatPlatformSummary(breakdown) {
  if (!breakdown) return "";
  return Object.entries(breakdown)
    .map(([plat, count]) => `${count} ${plat === "Instagram" ? "IG" : plat}`)
    .join(" • ");
}

function formatIsoShort(iso) {
  if (!iso) return "-";
  return iso.replace("T", " ").slice(0, 16) + "Z";
}

function getCurrentRole() {
  return state.session?.role || "Public";
}

function matchesContractorCrew(issue, session) {
  const assigned = String(issue?.assigned_contractor || "").toLowerCase();
  if (!assigned) return false;
  const display = String(session?.display_name || "MetroRoads Infra Crew #B").trim().toLowerCase();
  const dept = String(session?.department_or_ward || "").trim().toLowerCase();
  if (dept && dept.length >= 4 && assigned.includes(dept)) return true;
  const firstToken = display.split(/\s+/)[0];
  if (firstToken && firstToken.length >= 2 && assigned.includes(firstToken)) return true;
  return assigned.includes(display);
}

function setFullscreenBtnLabel(btn, isFull) {
  if (!btn) return;
  btn.innerHTML = isFull
    ? `${svgIcon("sliders", 14)}<span>Exit Full Screen</span>`
    : `${svgIcon("map", 14)}<span>Full Screen</span>`;
}

async function runSlaWatchdog() {
  try {
    const res = await apiJson("/api/system/check-sla", { method: "POST" });
    showToast(
      res.escalated_count > 0
        ? `SLA Watchdog escalated ${res.escalated_count} issue(s): ${res.escalated_issues.join(", ")}`
        : "SLA Watchdog scan complete: all active Dispatched tickets remain within SLA."
    );
    await refreshDashboard(state.selectedIssue?.id);
  } catch (err) {
    showToast(err.message, true);
  }
}

function toggleMyCrewFilter() {
  state.filters.myCrewOnly = !state.filters.myCrewOnly;
  applyRoleWorkspaceUI();
  loadIssuesList();
}

function renderHeroStage() {
  const container = document.getElementById("roleHeroStage");
  if (!container) return;
  const masterPool = state.allMasterIssues.length ? state.allMasterIssues : state.allIssues;
  renderRoleHeroStage({
    container,
    role: getCurrentRole(),
    session: state.session,
    issues: state.issues,
    allIssues: masterPool,
    analytics: state.analytics,
    daily: state.daily,
    contractors: state.contractors,
    wards: state.wards,
    myCrewOnly: state.filters.myCrewOnly,
    esc,
    helpers: {
      onOpenCapture: () => openCaptureModal(),
      onOpenCopilot: () => copilotController?.open(),
      onAnalyzeDraft: (caption, wardId) => {
        pendingHeroWardId = wardId && wardId !== "All" ? wardId : null;
        const capEl = document.getElementById("capCaption");
        const latEl = document.getElementById("capLat");
        const lonEl = document.getElementById("capLon");
        const ward = pendingHeroWardId ? state.wards.find((w) => w.id === pendingHeroWardId) : null;

        if (capEl && caption) {
          capEl.value = caption;
        }
        if (ward && !state.pickedCoord && latEl && lonEl) {
          const lower = caption.toLowerCase();
          const hasWardOrLandmark =
            lower.includes(ward.code.toLowerCase()) ||
            lower.includes("pillar") ||
            lower.includes("school") ||
            lower.includes("clinic") ||
            lower.includes("hospital") ||
            lower.includes("chowk") ||
            lower.includes("sector");
          if (!hasWardOrLandmark && ward.centroid?.length >= 2) {
            latEl.value = ward.centroid[0];
            lonEl.value = ward.centroid[1];
          }
        }

        if (caption.trim().length < 4) {
          showToast("Describe a local issue to analyze with AI, or use the map capture form below.");
          openCaptureModal();
          return;
        }

        if (copilotController) {
          copilotController.open({
            prompt: "Check duplicate and analyze citizen report draft",
            draftCaption: caption.trim(),
          });
        } else {
          openCaptureModal();
          runPreviewPipeline();
        }
      },
      onJumpToVerify: async (issueId) => {
        switchMainView("command");
        await selectIssue(issueId, true);
        setTimeout(() => {
          const verifyTarget =
            document.querySelector("#issueDetailPanel .verify-box") ||
            document.getElementById("issueDetailPanel");
          verifyTarget?.scrollIntoView({ behavior: "smooth", block: "center" });
          document.getElementById("verSuggestion")?.focus();
        }, 120);
      },
      onOpenDailyView: () => switchMainView("daily"),
      onRunSlaWatchdog: () => runSlaWatchdog(),
      onMcInspectAndAssign: async (issueId) => {
        switchMainView("command");
        await selectIssue(issueId, true);
        setTimeout(() => {
          document.getElementById("issueDetailPanel")?.scrollIntoView({ behavior: "smooth", block: "start" });
          document.getElementById("mcContractorSelect")?.focus();
        }, 120);
      },
      onToggleMyCrew: () => toggleMyCrewFilter(),
      onCrewDirections: async (issueId) => {
        try {
          const res = await apiJson(`/api/issues/${encodeURIComponent(issueId)}`);
          openDirectionsModal(res.issue);
        } catch (err) {
          showToast(err.message, true);
        }
      },
      onCrewSplitView: async (issueId) => {
        try {
          const res = await apiJson(`/api/issues/${encodeURIComponent(issueId)}`);
          openSplitLocationModal(res.issue);
        } catch (err) {
          showToast(err.message, true);
        }
      },
      onCrewOpenDailyLog: async (issueId) => {
        switchMainView("command");
        state.activeTab = "daily";
        await selectIssue(issueId, true);
        setTimeout(() => {
          const formEl = document.getElementById("dailyLogForm") || document.getElementById("issueDetailPanel");
          formEl?.scrollIntoView({ behavior: "smooth", block: "center" });
          document.getElementById("dprWork")?.focus();
        }, 120);
      },
    },
  });
}

async function quickLoginAs(role, keepPrivate = null) {
  const defaults = {
    Public: { name: "Aarav Sharma", dept: "Sector 14 Community Resident", priv: keepPrivate !== null ? keepPrivate : true },
    "Municipal Corporator": { name: "Er. Meera Nair (Corporator Desk)", dept: "Ward 14 Civic Office", priv: false },
    Contractor: { name: "MetroRoads Infra Crew #B", dept: "CONTR-W14-089", priv: false },
  }[role];

  const curName = state.session?.role === role && state.session?.display_name ? state.session.display_name : defaults.name;
  const res = await apiJson("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      role,
      display_name: curName,
      department_or_ward: defaults.dept,
      keep_private: Boolean(defaults.priv),
    }),
  });
  state.session = res.session;
  localStorage.setItem("civicloop_session", JSON.stringify(res.session));
  if (role === "Contractor") state.activeTab = "daily";
  if (role === "Public" && state.activeTab === "open311") state.activeTab = "evidence";
  if (role !== "Contractor") state.filters.myCrewOnly = false;
  applyRoleWorkspaceUI();
  await refreshDashboard(state.selectedIssue?.id);
  showToast(`Switched workspace to ${role} Site (${res.session.public_alias}).`);
}

function applyRoleWorkspaceUI() {
  const role = getCurrentRole();
  const s = state.session;

  document.body.classList.remove("role-public", "role-mc", "role-contractor");
  document.body.classList.add(
    role === "Municipal Corporator" ? "role-mc" : role === "Contractor" ? "role-contractor" : "role-public"
  );

  // Header branding, nav items & action buttons per role
  const badge = document.getElementById("versionBadge");
  const sub = document.getElementById("brandSubtitle");
  const navCommand = document.getElementById("navCommand");
  const navDaily = document.getElementById("navDaily");
  const navAnalytics = document.getElementById("navAnalytics");
  const navMobile = document.getElementById("navMobile");
  const btnPriv = document.getElementById("btnTogglePublicPrivacy");
  const btnMyJobs = document.getElementById("btnToggleMyJobs");
  const btnSla = document.getElementById("btnRunSlaCheck");
  const btnCap = document.getElementById("btnOpenCapture");
  const sessBadge = document.getElementById("roleSessionBadge");

  document.querySelectorAll("[data-switch-role]").forEach((p) => {
    const isActive = p.dataset.switchRole === role;
    p.classList.toggle("active", isActive);
    p.setAttribute("aria-pressed", isActive ? "true" : "false");
  });

  if (role === "Public") {
    badge.textContent = "CITIZEN PORTAL";
    sub.textContent = "Report Problems, Track Daily Repairs & Write Off Verified Fixes";
    navCommand.textContent = "Neighborhood Map";
    navDaily.textContent = "Daily Repair Tracker";
    navAnalytics.textContent = "Equity & Transparency";
    navAnalytics.style.display = "inline-flex";
    navMobile.style.display = "inline-flex";
    const privOn = Boolean(s?.keep_private);
    btnPriv.style.display = "inline-flex";
    btnPriv.textContent = privOn ? "Identity: PRIVATE" : "Identity: Visible";
    btnPriv.setAttribute("aria-pressed", privOn ? "true" : "false");
    btnPriv.style.borderColor = privOn ? "#10B981" : "#64748B";
    btnMyJobs.style.display = "none";
    btnSla.style.display = "none";
    btnCap.style.display = "inline-flex";
    btnCap.textContent = "+ Report Local Problem";
    sessBadge.textContent = s ? `${s.public_alias}` : "Citizen Guest (Sign In)";
    document.getElementById("roleBanner").innerHTML = `
      <div><strong style="color:#065F46;">Citizen Public Site:</strong> Submit Instagram/X/Camera issues privately, watch today's contractor work logs, and provide <strong>Rating + Suggestions + Final Solved Photo</strong> to close solved complaints.</div>
      <a href="/login" class="btn btn-outline btn-sm">Login / Privacy Settings</a>`;
  } else if (role === "Municipal Corporator") {
    badge.textContent = "MC GOVERNANCE";
    sub.textContent = "Ward Oversight, Contractor Assignment, Open311 Dispatch & SLA Control";
    navCommand.textContent = "Ward Command Map";
    navDaily.textContent = "Crew Daily Oversight";
    navAnalytics.textContent = "Ward Equity Audit";
    navAnalytics.style.display = "inline-flex";
    navMobile.style.display = "none";
    btnPriv.style.display = "none";
    btnMyJobs.style.display = "none";
    btnSla.style.display = "inline-flex";
    btnSla.textContent = "SLA Watch";
    btnCap.style.display = "inline-flex";
    btnCap.textContent = "+ Log Issue";
    sessBadge.textContent = s ? s.display_name : "Municipal Corporator";
    document.getElementById("roleBanner").innerHTML = `
      <div><strong style="color:#0369A1;">Municipal Corporator (MC) Command:</strong> Assign empaneled contractors, authorize Open311 dispatches, resolve SLA escalations, and review ward fairness—without self-closing contractor work.</div>
      <a href="/login" class="btn btn-outline btn-sm">Switch Officer Account</a>`;
  } else {
    badge.textContent = "CONTRACTOR OPS";
    sub.textContent = "Assigned Work Orders, Daily Field Logs & After-Repair Proof";
    navCommand.textContent = "My Work Orders";
    navDaily.textContent = "Daily Site Logs";
    navAnalytics.style.display = "none";
    navMobile.style.display = "none";
    if (state.activeView === "analytics") switchMainView("command");
    btnPriv.style.display = "none";
    btnMyJobs.style.display = "inline-flex";
    btnMyJobs.textContent = state.filters.myCrewOnly ? "My Crew Only: ON" : "My Crew Only: OFF";
    btnMyJobs.setAttribute("aria-pressed", state.filters.myCrewOnly ? "true" : "false");
    btnSla.style.display = "none";
    btnCap.style.display = "none";
    sessBadge.textContent = s ? s.display_name : "Contractor Crew";
    document.getElementById("roleBanner").innerHTML = `
      <div><strong style="color:#92400E;">Contractor Execution Portal (${esc(s?.display_name || "MetroRoads Infra Crew #B")}):</strong> Navigate to 3D sites, publish daily completion % logs &amp; blockers, and upload after-repair proof photos for citizen sign-off.</div>
      <a href="/login" class="btn btn-outline btn-sm">Switch Crew Login</a>`;
  }

  const capPriv = document.getElementById("capKeepPrivate");
  if (capPriv && role === "Public") {
    capPriv.checked = Boolean(s?.keep_private);
  }

  copilotController?.refreshForRole();
  renderHeroStage();
}

async function initSession() {
  try {
    const authRes = await apiJson("/api/auth/me");
    if (authRes.authenticated && authRes.session) {
      state.session = authRes.session;
      localStorage.setItem("civicloop_session", JSON.stringify(authRes.session));
    }
  } catch {
    // fallback below
  }
  if (!state.session) {
    try {
      const saved = localStorage.getItem("civicloop_session");
      if (saved) state.session = JSON.parse(saved);
    } catch {
      state.session = null;
    }
  }
  applyRoleWorkspaceUI();
}

async function bootstrap() {
  mapWidget = new HybridCivicMap({
    libreContainer: document.getElementById("mapLibreCanvas"),
    blueprintContainer: document.getElementById("blueprintFallbackCanvas"),
    hudContainer: document.getElementById("mapHudControls"),
    onSelectIssue: (issueId) => selectIssue(issueId, true),
    onDoubleClickIssue: (issue, pos) => openProblemContextMenu(issue, pos),
    onPickCoordinate: (coord) => {
      state.pickedCoord = coord;
      document.getElementById("capLat").value = coord.lat;
      document.getElementById("capLon").value = coord.lon;
      document.getElementById("mapCoordBadge").textContent = `Pinned: ${coord.lat}° N, ${coord.lon}° E`;
      mapWidget.setData({ pickedCoord: coord });
      showToast(`Real map coordinate captured (${coord.lat}, ${coord.lon}) for next capture.`);
    },
    onModeChange: (activeMode) => {
      document.querySelectorAll("[data-map-mode]").forEach((b) => {
        const isActive = b.dataset.mapMode === activeMode;
        b.classList.toggle("active", isActive);
        b.setAttribute("aria-pressed", isActive ? "true" : "false");
      });
    },
  });

  document.querySelectorAll("[data-map-mode]").forEach((b) => {
    b.setAttribute("aria-pressed", b.classList.contains("active") ? "true" : "false");
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  bindEvents();
  copilotController = initCopilotDrawer({
    getRole: () => getCurrentRole(),
    getSelectedIssue: () => state.selectedIssue,
    onApplyDraftToCapture: (draftCaption, dup) => {
      const capEl = document.getElementById("capCaption");
      if (capEl && draftCaption) {
        capEl.value = draftCaption;
      }
      if (pendingHeroWardId && !state.pickedCoord) {
        const ward = state.wards.find((w) => w.id === pendingHeroWardId);
        const latEl = document.getElementById("capLat");
        const lonEl = document.getElementById("capLon");
        if (ward?.centroid?.length >= 2 && latEl && lonEl && !latEl.value && !lonEl.value && !dup?.landmark) {
          latEl.value = ward.centroid[0];
          lonEl.value = ward.centroid[1];
        }
      }
      switchMainView("command");
      openCaptureModal();
      if ((capEl?.value || "").trim().length >= 4) {
        runPreviewPipeline();
      }
    },
    onApplySuggestedContractor: async (suggested, issueId) => {
      switchMainView("command");
      if (issueId && (!state.selectedIssue || state.selectedIssue.id !== issueId)) {
        await selectIssue(issueId, true);
      }
      const sel = document.getElementById("mcContractorSelect");
      const slaSel = document.getElementById("mcSlaSelect");
      if (sel && suggested?.label) {
        if (!Array.from(sel.options).some((opt) => opt.value === suggested.label)) {
          const opt = document.createElement("option");
          opt.value = suggested.label;
          opt.textContent = `${suggested.label} — ${suggested.specialty || ""}`;
          sel.appendChild(opt);
        }
        sel.value = suggested.label;
      }
      if (slaSel && suggested?.recommended_sla_hours) {
        const slaVal = String(suggested.recommended_sla_hours);
        if (!Array.from(slaSel.options).some((opt) => opt.value === slaVal)) {
          const opt = document.createElement("option");
          opt.value = slaVal;
          opt.textContent = `${slaVal}h`;
          slaSel.appendChild(opt);
        }
        slaSel.value = slaVal;
      }
      setTimeout(() => {
        (sel || document.getElementById("issueDetailPanel"))?.scrollIntoView({ behavior: "smooth", block: "center" });
        sel?.focus();
      }, 80);
      showToast(`Applied AI crew recommendation: ${suggested?.label || "Crew"} (${suggested?.recommended_sla_hours || 48}h SLA).`);
    },
    onApplyDailyLog: async (suggestedLog, issueId) => {
      switchMainView("command");
      state.activeTab = "daily";
      if (issueId && (!state.selectedIssue || state.selectedIssue.id !== issueId)) {
        await selectIssue(issueId, true);
      } else {
        renderDetailPanel();
      }
      const pctEl = document.getElementById("dprPct");
      const workEl = document.getElementById("dprWork");
      const nextEl = document.getElementById("dprNext");
      const blockEl = document.getElementById("dprBlockers");
      if (pctEl && suggestedLog?.progress_percent != null) pctEl.value = suggestedLog.progress_percent;
      if (workEl && suggestedLog?.work_completed) workEl.value = suggestedLog.work_completed;
      if (nextEl && suggestedLog?.next_day_plan) nextEl.value = suggestedLog.next_day_plan;
      if (blockEl) blockEl.value = suggestedLog?.blockers && suggestedLog.blockers !== "None" ? suggestedLog.blockers : "";
      setTimeout(() => {
        const formEl = document.getElementById("dailyLogForm") || document.getElementById("issueDetailPanel");
        formEl?.scrollIntoView({ behavior: "smooth", block: "center" });
        workEl?.focus();
      }, 80);
      showToast("AI daily site progress draft applied. Review and submit.");
    },
    showToast,
    apiJson,
    esc,
  });
  await initSession();
  const cfg = await apiJson("/api/config");
  state.wards = cfg.wards;
  state.organizations = cfg.organizations;
  state.contractors = cfg.contractors || [];

  const wardSelect = document.getElementById("wardFilter");
  cfg.wards.forEach((w) => {
    const opt = document.createElement("option");
    opt.value = w.id;
    opt.textContent = w.name;
    wardSelect.appendChild(opt);
  });

  await refreshDashboard("#CL-2041");
}

function bindEvents() {
  document.getElementById("navCommand").addEventListener("click", () => switchMainView("command"));
  document.getElementById("navDaily").addEventListener("click", () => switchMainView("daily"));
  document.getElementById("navAnalytics").addEventListener("click", () => switchMainView("analytics"));

  document.querySelectorAll("[data-switch-role]").forEach((btn) => {
    btn.addEventListener("click", () => quickLoginAs(btn.dataset.switchRole));
  });
  document.getElementById("btnTogglePublicPrivacy")?.addEventListener("click", () => {
    quickLoginAs("Public", !Boolean(state.session?.keep_private));
  });
  document.getElementById("btnToggleMyJobs")?.addEventListener("click", toggleMyCrewFilter);

  document.getElementById("btnToggleMapCollapse")?.addEventListener("click", (ev) => {
    const body = document.getElementById("mapCollapsibleBody");
    const btn = ev.currentTarget;
    if (!body || !btn) return;
    const isCollapsed = body.classList.toggle("collapsed");
    btn.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
    btn.textContent = isCollapsed ? "Expand Map" : "Minimize Map";
    if (!isCollapsed) {
      setTimeout(() => (mapWidget?.glMap || mapWidget?.map)?.resize(), 80);
    }
  });

  document.querySelectorAll("[data-map-mode]").forEach((btn) => {
    btn.addEventListener("click", () => mapWidget.setMode(btn.dataset.mapMode));
  });
  document.getElementById("btnMapToggleTilt")?.addEventListener("click", (ev) => {
    const pitch = mapWidget.togglePitch();
    ev.currentTarget.textContent = pitch > 10 ? `3D Pitch (${pitch}°)` : "2D Top-Down";
  });
  document.getElementById("btnMapOrbit")?.addEventListener("click", () => mapWidget.orbit(45));
  document.getElementById("btnMapFocusSelected")?.addEventListener("click", () => {
    if (state.selectedIssue) mapWidget.focusIssue(state.selectedIssue);
  });
  document.getElementById("btnMapOverview")?.addEventListener("click", () => mapWidget.resetOverview());
  const fullBtnEl = document.getElementById("btnMapFullscreen");
  setFullscreenBtnLabel(fullBtnEl, false);
  fullBtnEl?.addEventListener("click", (ev) => {
    const panel = document.querySelector(".map-panel");
    const isFull = mapWidget.toggleFullscreen(panel);
    setFullscreenBtnLabel(ev.currentTarget, isFull);
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      closeProblemContextMenu();
      const panel = document.querySelector(".map-panel");
      if (panel?.classList.contains("is-fullscreen")) {
        mapWidget.toggleFullscreen(panel);
        setFullscreenBtnLabel(document.getElementById("btnMapFullscreen"), false);
      }
      closeSplitModal();
      closeDirectionsModal();
    }
  });

  document.addEventListener("click", (ev) => {
    if (!ev.target.closest("#problemContextMenu")) {
      closeProblemContextMenu();
    }
  });

  document.getElementById("problemContextMenu")?.addEventListener("click", (ev) => {
    const actionBtn = ev.target.closest("[data-ctx-action]");
    if (!actionBtn || !state.contextIssue) return;
    const iss = state.contextIssue;
    const action = actionBtn.dataset.ctxAction;
    closeProblemContextMenu();
    handleContextAction(action, iss);
  });

  document.getElementById("btnCloseSplitModal")?.addEventListener("click", closeSplitModal);
  document.getElementById("btnCloseDirModal")?.addEventListener("click", closeDirectionsModal);
  document.getElementById("dailyDateFilter")?.addEventListener("change", () => loadDailyFeedView());
  document.getElementById("btnDailyAllDates")?.addEventListener("click", () => {
    document.getElementById("dailyDateFilter").value = "";
    loadDailyFeedView();
  });

  document.getElementById("statusFilterChips").addEventListener("click", (ev) => {
    const btn = ev.target.closest(".chip");
    if (!btn) return;
    document.querySelectorAll("#statusFilterChips .chip").forEach((c) => {
      const isActive = c === btn;
      c.classList.toggle("active", isActive);
      c.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
    state.filters.status = btn.dataset.status;
    loadIssuesList();
  });

  document.getElementById("wardFilter").addEventListener("change", (ev) => {
    state.filters.ward_id = ev.target.value;
    loadIssuesList();
  });

  document.getElementById("searchInput").addEventListener("input", (ev) => {
    state.filters.q = ev.target.value.trim();
    loadIssuesList();
  });

  document.getElementById("btnRunSlaCheck").addEventListener("click", runSlaWatchdog);

  // Capture Modal handlers
  document.getElementById("btnOpenCapture").addEventListener("click", () => openCaptureModal());
  document.getElementById("btnCloseCapture").addEventListener("click", () => closeCaptureModal());

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = PRESETS[btn.dataset.preset];
      if (!p) return;
      document.getElementById("capSourceUrl").value = p.source_url;
      document.getElementById("capCaption").value = p.caption;
      document.getElementById("capHandle").value = p.author_handle;
      document.getElementById("capPlatform").value = p.platform;
      document.getElementById("capLat").value = p.lat;
      document.getElementById("capLon").value = p.lon;
      runPreviewPipeline();
    });
  });

  document.getElementById("btnPreviewPipeline").addEventListener("click", runPreviewPipeline);
  document.getElementById("captureForm").addEventListener("submit", submitCaptureForm);
}

function openCaptureModal() {
  document.getElementById("captureModal").classList.add("open");
}

function closeCaptureModal() {
  document.getElementById("captureModal").classList.remove("open");
}

function switchMainView(view) {
  state.activeView = view;
  const heroStage = document.getElementById("roleHeroStage");
  const roleBanner = document.getElementById("roleBanner");
  if (heroStage) heroStage.style.display = view === "command" ? "block" : "none";
  if (roleBanner) roleBanner.style.display = view === "command" ? "flex" : "none";
  document.getElementById("navCommand").classList.toggle("active", view === "command");
  document.getElementById("navDaily").classList.toggle("active", view === "daily");
  document.getElementById("navAnalytics").classList.toggle("active", view === "analytics");
  document.getElementById("viewCommand").style.display = view === "command" ? "block" : "none";
  document.getElementById("viewDailyProgress").style.display = view === "daily" ? "block" : "none";
  document.getElementById("viewAnalytics").style.display = view === "analytics" ? "block" : "none";
  if (view === "daily") {
    loadDailyFeedView();
  } else if (view === "analytics") {
    loadAnalytics().then(renderAnalyticsView);
  }
}

async function refreshDashboard(preferIssueIdOrCode = null) {
  await loadIssuesList(preferIssueIdOrCode);
  if (state.filters.status !== "All" || state.filters.ward_id !== "All" || state.filters.q) {
    try {
      const allRes = await apiJson("/api/issues");
      state.allMasterIssues = allRes.issues || [];
    } catch {
      // keep existing cache if unfiltered refresh fails
    }
  }
  await loadAnalytics();
}

async function loadAnalytics() {
  const [data, daily] = await Promise.all([apiJson("/api/analytics"), apiJson("/api/daily-progress")]);
  state.analytics = data;
  state.daily = daily;
  const s = data.summary;
  const role = getCurrentRole();
  const issues = state.allMasterIssues.length
    ? state.allMasterIssues
    : state.allIssues.length
    ? state.allIssues
    : state.issues;

  if (role === "Public") {
    document.getElementById("kpi1Label").textContent = "Neighborhood Issues";
    document.getElementById("kpiIssues").textContent = s.total_master_issues;
    document.getElementById("kpi1Sub").textContent = "Active & resolved incidents on map";

    document.getElementById("kpi2Label").textContent = "Reports Consolidated";
    document.getElementById("kpiReports").textContent = s.total_social_reports;
    document.getElementById("kpi2Sub").textContent = `${s.duplicates_prevented} duplicate posts merged`;

    document.getElementById("kpi3Label").textContent = "Avg Repair Progress";
    document.getElementById("kpiDedup").textContent = `${daily.avg_reported_progress_pct}%`;
    document.getElementById("kpiDedupSub").textContent = `${daily.today_updates_count} contractor log(s) today`;

    document.getElementById("kpi4Label").textContent = "Need Your Write-Off";
    document.getElementById("kpiPending").textContent = s.pending_verification_count;
    document.getElementById("kpi4Sub").textContent = "Rate & upload solved proof";

    document.getElementById("kpi5Label").textContent = "Solved & Verified";
    document.getElementById("kpiEscalatedResolved").textContent = s.resolved_count;
    document.getElementById("kpi5Sub").textContent = `${s.escalated_count} overdue issue(s) escalated`;
  } else if (role === "Municipal Corporator") {
    document.getElementById("kpi1Label").textContent = "Ward Master Grievances";
    document.getElementById("kpiIssues").textContent = s.total_master_issues;
    document.getElementById("kpi1Sub").textContent = `${s.deduplication_savings_pct}% duplicate noise eliminated`;

    document.getElementById("kpi2Label").textContent = "Assigned Contractors";
    document.getElementById("kpiReports").textContent = issues.filter((i) => Boolean(i.assigned_contractor)).length;
    document.getElementById("kpi2Sub").textContent = "Active empaneled field crews";

    document.getElementById("kpi3Label").textContent = "Daily Crew Updates";
    document.getElementById("kpiDedup").textContent = daily.today_updates_count;
    document.getElementById("kpiDedupSub").textContent = `Mean completion: ${daily.avg_reported_progress_pct}%`;

    document.getElementById("kpi4Label").textContent = "Awaiting Citizen Sign-Off";
    document.getElementById("kpiPending").textContent = s.pending_verification_count;
    document.getElementById("kpi4Sub").textContent = "Work submitted by contractors";

    document.getElementById("kpi5Label").textContent = "SLA Escalations / Closed";
    document.getElementById("kpiEscalatedResolved").textContent = `${s.escalated_count} / ${s.resolved_count}`;
    document.getElementById("kpi5Sub").textContent = "Escalated alerts vs verified closures";
  } else {
    const openJobs = issues.filter((i) => i.status !== "Resolved");
    const myJobs = openJobs.filter((i) => matchesContractorCrew(i, state.session));
    document.getElementById("kpi1Label").textContent = "Open Work Orders";
    document.getElementById("kpiIssues").textContent = openJobs.length;
    document.getElementById("kpi1Sub").textContent = `${myJobs.length} assigned to your crew`;

    document.getElementById("kpi2Label").textContent = "On-Site In Progress";
    document.getElementById("kpiReports").textContent = issues.filter((i) => i.status === "InProgress").length;
    document.getElementById("kpi2Sub").textContent = "Active repair crews deployed";

    document.getElementById("kpi3Label").textContent = "Today's Site Logs";
    document.getElementById("kpiDedup").textContent = daily.today_updates_count;
    document.getElementById("kpiDedupSub").textContent = `Avg field completion ${daily.avg_reported_progress_pct}%`;

    document.getElementById("kpi4Label").textContent = "Urgent / Reopened";
    document.getElementById("kpiPending").textContent = issues.filter((i) => i.status === "Escalated" || i.status === "Reopened").length;
    document.getElementById("kpi4Sub").textContent = "Immediate contractor action needed";

    document.getElementById("kpi5Label").textContent = "Submitted for Sign-Off";
    document.getElementById("kpiEscalatedResolved").textContent = s.pending_verification_count;
    document.getElementById("kpi5Sub").textContent = `${s.resolved_count} work orders signed off`;
  }
  renderHeroStage();
  return data;
}

async function loadIssuesList(preferIssueIdOrCode = null) {
  const params = new URLSearchParams();
  if (state.filters.status !== "All") params.set("status", state.filters.status);
  if (state.filters.ward_id !== "All") params.set("ward_id", state.filters.ward_id);
  if (state.filters.q) params.set("q", state.filters.q);

  const data = await apiJson(`/api/issues?${params.toString()}`);
  state.allIssues = data.issues;
  if (!params.toString()) {
    state.allMasterIssues = data.issues;
  }

  let filtered = data.issues;
  if (getCurrentRole() === "Contractor" && state.filters.myCrewOnly) {
    filtered = data.issues.filter((i) => matchesContractorCrew(i, state.session));
  }
  state.issues = filtered;
  document.getElementById("queueCountPill").textContent = `${filtered.length} issue${filtered.length === 1 ? "" : "s"}`;

  let targetId = preferIssueIdOrCode || state.selectedIssue?.id;
  if (targetId && !state.issues.some((i) => i.id === targetId || i.issue_code === targetId)) {
    targetId = state.issues[0]?.id || null;
  } else if (!targetId && state.issues.length) {
    targetId = state.issues[0].id;
  }

  if (targetId) {
    await selectIssue(targetId);
  } else {
    state.selectedIssue = null;
    renderQueue();
    renderEmptyDetail();
    mapWidget.setData({ wards: state.wards, issues: state.issues, selectedIssueId: null });
  }
  renderHeroStage();
}

async function selectIssue(issueIdOrCode, flyToPin = false) {
  const res = await apiJson(`/api/issues/${encodeURIComponent(issueIdOrCode)}`);
  state.selectedIssue = res.issue;
  renderQueue();
  renderDetailPanel();
  mapWidget.setData({
    wards: state.wards,
    issues: state.issues,
    selectedIssueId: state.selectedIssue.id,
  });
  if (flyToPin) {
    mapWidget.focusIssue(state.selectedIssue);
  }
}

function renderQueue() {
  const el = document.getElementById("issueQueueList");
  if (!state.issues.length) {
    el.innerHTML = `<div style="padding:20px;text-align:center;color:#64748b;font-size:0.86rem;">No Master Issues match the active filters.</div>`;
    return;
  }

  el.innerHTML = state.issues
    .map((iss) => {
      const selectedCls = iss.id === state.selectedIssue?.id ? "selected" : "";
      const platText = formatPlatformSummary(iss.platform_breakdown);
      return `
        <article class="issue-item status-${esc(iss.status)} ${selectedCls}" data-issue-id="${esc(iss.id)}">
          <div class="badge-row">
            <span class="pill pill-navy">${esc(iss.issue_code)}</span>
            <span class="pill ${statusPillClass(iss.status)}">${esc(iss.status)}</span>
            <span class="pill pill-cobalt">${iss.report_count} Posts</span>
          </div>
          <div class="issue-item-title">${esc(iss.title)}</div>
          <div class="issue-item-meta">
            <span>${esc(iss.ward_id.toUpperCase())} &bull; Sev ${iss.severity_score.toFixed(2)} (Eq ${iss.equity_calibrated_priority.toFixed(2)})</span>
            <span>${esc(platText)}</span>
          </div>
        </article>
      `;
    })
    .join("");

  el.querySelectorAll("[data-issue-id]").forEach((card) => {
    card.addEventListener("click", () => selectIssue(card.dataset.issueId, true));
    card.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      const iss = state.issues.find((i) => i.id === card.dataset.issueId);
      if (iss) openProblemContextMenu(iss, { x: ev.clientX, y: ev.clientY });
    });
  });
}

function renderEmptyDetail() {
  document.getElementById("issueDetailPanel").innerHTML = `
    <div style="padding:48px 24px;text-align:center;color:#64748b;">
      <strong style="color:#0F172A;">No issue selected</strong>
      <p style="font-size:0.86rem;">Select a Master Issue from the map or queue, or click <strong>+ Capture Social Post</strong> to ingest a new social report.</p>
    </div>
  `;
}

function renderDetailPanel() {
  const iss = state.selectedIssue;
  if (!iss) return renderEmptyDetail();

  const role = getCurrentRole();
  const ap = iss.action_plan;
  const platSummary = formatPlatformSummary(iss.platform_breakdown);
  const currentStage = iss.stage_number || 1;

  const stepperHtml = CANONICAL_STAGES.map((st, idx) => {
    const stepNum = idx + 1;
    let cls = "step-node";
    if (iss.status === "Escalated" && stepNum === 5) {
      cls += " escalated";
    } else if (iss.status === "Resolved" || stepNum < currentStage) {
      cls += " done";
    } else if (stepNum === currentStage) {
      cls += " current";
    }
    const label = iss.status === "Escalated" && stepNum === 5 ? "5. ESCALATED!" : st.label;
    return `<div class="${cls}">${esc(label)}</div>`;
  }).join("");

  const renderChecklist = (track, steps, editable = true) =>
    (steps || [])
      .map(
        (s, idx) => `
      <li>
        <label class="check-row ${s.completed ? "done" : ""}" for="chk-${esc(track)}-${idx}" style="${editable ? "" : "cursor:default;"}">
          <input type="checkbox" id="chk-${esc(track)}-${idx}" data-track="${esc(track)}" data-index="${idx}" ${s.completed ? "checked" : ""} ${editable ? "" : "disabled"} />
          <span>${esc(s.label)}</span>
        </label>
      </li>`
      )
      .join("");

  const headerActionsHtml =
    role === "Municipal Corporator"
      ? `
        <a class="btn btn-dark-outline btn-sm" href="/api/issues/${encodeURIComponent(iss.id)}/dossier" target="_blank" rel="noopener">Official Dossier</a>
        <a class="btn btn-dark-outline btn-sm" href="/api/issues/${encodeURIComponent(iss.id)}/dossier?download=1">Export HTML</a>`
      : role === "Contractor"
      ? `
        <button class="btn btn-dark-outline btn-sm" id="btnHeroDirections" type="button">Crew Route / Directions</button>
        <button class="btn btn-emerald btn-sm" id="btnHeroSplitPhotos" type="button">Site Map + Photos</button>`
      : `
        <button class="btn btn-dark-outline btn-sm" id="btnHeroDirections" type="button">Directions</button>
        <button class="btn btn-dark-outline btn-sm" id="btnHeroSplitPhotos" type="button">Map + Photos Side-by-Side</button>`;

  let actionTracksHtml = "";
  if (role === "Public") {
    actionTracksHtml = `
      <div class="dual-grid">
        <div class="track-box official">
          <div class="track-title">
            <span>Who Is Fixing This Issue?</span>
            <span class="pill pill-cobalt">${esc(iss.ticket_ref || "ASSIGNED")}</span>
          </div>
          <div style="font-size:0.8rem;color:#334155;line-height:1.5;">
            <div><strong>Responsible Authority:</strong> ${esc(ap.primary_org_name)}</div>
            <div><strong>Assigned Contractor:</strong> ${esc(iss.assigned_contractor || "Pending Crew Assignment")}</div>
            <div><strong>SLA Target / Escalation:</strong> ${ap.sla_hours}h &bull; Watch: ${esc(ap.escalation_org)}</div>
          </div>
          <div style="margin-top:10px;">
            <button class="btn btn-emerald btn-sm" id="btnCitizenCorroborate" type="button">+ Add My Post / Photo to Boost Evidence</button>
          </div>
        </div>
        <div class="track-box community">
          <div class="track-title">
            <span>How Residents Stay Safe (${esc(ap.civic_ngo)})</span>
            <span class="pill pill-emerald">Citizen Checklist</span>
          </div>
          <ul class="checklist">${renderChecklist("community", ap.community_steps, true)}</ul>
        </div>
      </div>`;
  } else if (role === "Municipal Corporator") {
    actionTracksHtml = `
      <div class="dual-grid">
        <div class="track-box official">
          <div class="track-title">
            <span>Track A: MC Official Governance Plan</span>
            <span class="pill pill-cobalt">${esc(iss.ticket_ref || "OPEN311")}</span>
          </div>
          <div style="font-size:0.79rem;color:#334155;line-height:1.45;">
            <div><strong>Dept:</strong> ${esc(ap.primary_org_name)} (<code>${esc(ap.primary_org_handle)}</code>)</div>
            <div><strong>Contractor:</strong> ${esc(iss.assigned_contractor || "Unassigned")} &bull; <strong>SLA:</strong> ${ap.sla_hours}h</div>
          </div>
          <ul class="checklist">${renderChecklist("official", ap.official_steps, true)}</ul>
        </div>
        <div class="track-box community">
          <div class="track-title">
            <span>Track B: Community Field Safeguards (Read-Only)</span>
            <span class="pill pill-slate">${esc(ap.civic_ngo)}</span>
          </div>
          <ul class="checklist">${renderChecklist("community", ap.community_steps, false)}</ul>
        </div>
      </div>`;
  } else {
    actionTracksHtml = `
      <div class="dual-grid">
        <div class="track-box official" style="border-top-color:#F59E0B;">
          <div class="track-title">
            <span>Work Order Specifications</span>
            <span class="pill pill-amber">${esc(iss.ticket_ref || "WORK-ORDER")}</span>
          </div>
          <div style="font-size:0.8rem;color:#334155;line-height:1.5;">
            <div><strong>Assigned Crew:</strong> ${esc(iss.assigned_contractor || "Unassigned")}</div>
            <div><strong>Issuing Corporator Dept:</strong> ${esc(ap.primary_org_name)}</div>
            <div><strong>Site GPS:</strong> <code>${iss.lat.toFixed(5)}, ${iss.lon.toFixed(5)}</code> &bull; SLA ${ap.sla_hours}h</div>
          </div>
          <ul class="checklist">${renderChecklist("official", ap.official_steps, true)}</ul>
        </div>
        <div class="track-box community">
          <div class="track-title">
            <span>Mandatory On-Site Safety Barricades</span>
            <span class="pill pill-emerald">Field Safety</span>
          </div>
          <ul class="checklist">${renderChecklist("community", ap.community_steps, false)}</ul>
        </div>
      </div>`;
  }

  const controlsHtml = buildWorkflowControlsHtml(iss);
  const tabBodyHtml = buildDetailTabBodyHtml(iss);

  let tabsHtml = "";
  if (role === "Public") {
    tabsHtml = `
      <button class="subtab ${state.activeTab === "evidence" ? "active" : ""}" data-subtab="evidence" type="button" aria-pressed="${state.activeTab === "evidence" ? "true" : "false"}">Citizen Reports (${iss.reports.length})</button>
      <button class="subtab ${state.activeTab === "daily" ? "active" : ""}" data-subtab="daily" type="button" aria-pressed="${state.activeTab === "daily" ? "true" : "false"}">Daily Repair Progress (${(iss.daily_progress || []).length})</button>
      <button class="subtab ${state.activeTab === "timeline" ? "active" : ""}" data-subtab="timeline" type="button" aria-pressed="${state.activeTab === "timeline" ? "true" : "false"}">Accountability Timeline (${iss.timeline.length})</button>`;
  } else if (role === "Municipal Corporator") {
    tabsHtml = `
      <button class="subtab ${state.activeTab === "evidence" ? "active" : ""}" data-subtab="evidence" type="button" aria-pressed="${state.activeTab === "evidence" ? "true" : "false"}">Consolidated Citizen Evidence (${iss.reports.length})</button>
      <button class="subtab ${state.activeTab === "daily" ? "active" : ""}" data-subtab="daily" type="button" aria-pressed="${state.activeTab === "daily" ? "true" : "false"}">Crew Daily Oversight (${(iss.daily_progress || []).length})</button>
      <button class="subtab ${state.activeTab === "timeline" ? "active" : ""}" data-subtab="timeline" type="button" aria-pressed="${state.activeTab === "timeline" ? "true" : "false"}">Governance Audit Log (${iss.timeline.length})</button>
      <button class="subtab ${state.activeTab === "open311" ? "active" : ""}" data-subtab="open311" type="button" aria-pressed="${state.activeTab === "open311" ? "true" : "false"}">Open311 Payload &amp; Notice</button>`;
  } else {
    tabsHtml = `
      <button class="subtab ${state.activeTab === "daily" ? "active" : ""}" data-subtab="daily" type="button" aria-pressed="${state.activeTab === "daily" ? "true" : "false"}">Field Daily Logs (${(iss.daily_progress || []).length})</button>
      <button class="subtab ${state.activeTab === "evidence" ? "active" : ""}" data-subtab="evidence" type="button" aria-pressed="${state.activeTab === "evidence" ? "true" : "false"}">Citizen Defect Photos (${iss.reports.length})</button>
      <button class="subtab ${state.activeTab === "timeline" ? "active" : ""}" data-subtab="timeline" type="button" aria-pressed="${state.activeTab === "timeline" ? "true" : "false"}">Work Order History (${iss.timeline.length})</button>`;
  }

  const panel = document.getElementById("issueDetailPanel");
  panel.innerHTML = `
    <div class="detail-hero">
      <div class="detail-hero-top">
        <div>
          <div class="badge-row">
            <span class="pill" style="background:#38BDF8;color:#0F172A;">MASTER ISSUE ${esc(iss.issue_code)}</span>
            <span class="pill pill-emerald">${iss.report_count} Posts Grouped (${esc(platSummary)})</span>
            <span class="pill pill-amber">Severity ${iss.severity_score.toFixed(2)} (${esc(iss.severity_label)}) &bull; Equity ${iss.equity_calibrated_priority.toFixed(2)}</span>
            <span class="pill ${statusPillClass(iss.status)}">${esc(iss.status)}</span>
          </div>
          <h2 class="detail-title">${esc(iss.title)}</h2>
          <div class="detail-sub">
            ${esc(iss.landmark)} &bull; ${esc(iss.ward_name)} (${iss.lat.toFixed(4)}&deg; N, ${iss.lon.toFixed(4)}&deg; E)
            ${iss.near_sensitive_poi ? `&bull; <strong style="color:#FBBF24;">Near ${esc(iss.near_sensitive_poi)}</strong>` : ""}
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">${headerActionsHtml}</div>
      </div>
    </div>

    <div class="detail-body">
      <div class="ledger-stepper-wrap">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <strong style="font-size:0.86rem;color:#0F172A;">Canonical 8-State Progress Ledger</strong>
          <span style="font-size:0.79rem;font-weight:700;color:#0284C7;">
            Stage ${currentStage} of 8: ${esc(iss.status)}
            ${iss.eta_hours > 0 ? ` &bull; ETA ${iss.eta_hours} hrs` : ""}
            ${iss.verification_confirmations > 0 ? ` &bull; ${iss.verification_confirmations} Citizen Proof Verification(s)` : ""}
          </span>
        </div>
        <div class="stepper-grid">${stepperHtml}</div>
        <div style="margin-top:10px;padding-top:10px;border-top:1px solid #E2E8F0;">
          <div style="display:flex;justify-content:space-between;font-size:0.77rem;">
            <strong>Daily Site Progress (${iss.latest_daily_update?.report_date ? esc(iss.latest_daily_update.report_date) : "Latest"})</strong>
            <strong style="color:#059669;">${iss.latest_progress_percent ?? 20}% Complete</strong>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${iss.latest_progress_percent ?? 20}%;background:linear-gradient(90deg,#0284C7,#10B981);"></div></div>
          <div style="font-size:0.76rem;color:#475569;margin-top:4px;">${esc(iss.latest_daily_update?.work_completed || "Queued for field crew daily update.")}</div>
        </div>
      </div>

      ${actionTracksHtml}
      ${controlsHtml}

      <div>
        <div class="subtabs">${tabsHtml}</div>
        <div style="margin-top:12px;">${tabBodyHtml}</div>
      </div>
    </div>
  `;

  bindDetailEvents(iss);
}

function buildWorkflowControlsHtml(iss) {
  const role = getCurrentRole();
  const latestVerif = (iss.verifications || []).find((v) => v.verdict === "confirmed");
  const ratingStars = latestVerif?.rating ? `${"&#9733;".repeat(latestVerif.rating)} (${latestVerif.rating}/5)` : "Verified";

  if (iss.status === "Resolved") {
    return `
      <div class="action-workbench" style="background:rgba(236,253,245,0.92);border-color:#A7F3D0;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div>
            <strong style="color:#065F46;font-size:0.9rem;display:inline-flex;align-items:center;gap:6px;">
              ${svgIcon("check", 16)}
              <span>Complaint Written Off &amp; Publicly Verified &bull;</span>
              <span style="color:#D97706;">${ratingStars}</span>
            </strong>
            <div style="font-size:0.8rem;color:#047857;margin-top:2px;">
              ${latestVerif ? `By ${esc(latestVerif.verifier_name)}: "${esc(latestVerif.suggestion || latestVerif.comment)}"` : "Issue resolved and verified."}
            </div>
          </div>
          ${role === "Public" ? `<button class="btn btn-outline btn-sm" id="btnReopenResolved" type="button">Reopen Recurring Defect</button>` : ""}
        </div>
        ${latestVerif?.proof_image_url ? `<img src="${esc(latestVerif.proof_image_url)}" alt="Solved final proof" style="margin-top:8px;max-height:150px;border-radius:8px;border:1px solid #10B981;" />` : ""}
      </div>
    `;
  }

  // PUBLIC CITIZEN SITE CONTROLS
  if (role === "Public") {
    if (iss.status === "PendingVerification") {
      const isPriv = state.session?.role === "Public" && state.session?.keep_private;
      const defaultName = state.session?.display_name || "Sector 14 Commuter";
      const stars = [1, 2, 3, 4, 5]
        .map(
          (n) =>
            `<button type="button" class="star-btn ${n <= state.selectedRating ? "active" : ""}" data-star="${n}" aria-label="${n} stars" aria-pressed="${n <= state.selectedRating ? "true" : "false"}">&#9733;</button>`
        )
        .join("");
      return `
        <div class="verify-box">
          <strong style="font-size:0.92rem;color:#92400E;">Public Complaint Write-Off &amp; Proof Verification</strong>
          <p style="margin:4px 0 10px;font-size:0.81rem;color:#78350F;">
            The contractor &amp; corporator marked this solved. To completely write off the complaint, provide:
            <strong>(1) 1–5 Star Rating</strong>, <strong>(2) Suggestions</strong>, and <strong>(3) Final Image of the Problem Solved</strong>.
          </p>
          <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin-bottom:8px;">
            <div>
              <div style="font-size:0.75rem;font-weight:700;color:#78350F;margin-bottom:3px;" id="verRatingLabel">Repair Quality Rating *</div>
              <div class="star-picker" id="verStarPicker" role="group" aria-labelledby="verRatingLabel">${stars}</div>
            </div>
            <div style="flex:1;min-width:170px;">
              <label for="verName" style="display:block;font-size:0.75rem;font-weight:700;color:#78350F;margin-bottom:3px;">Public Verifier Name</label>
              <input type="text" id="verName" value="${esc(defaultName)}" style="width:100%;" />
            </div>
            <div style="width:130px;">
              <label for="verDist" style="display:block;font-size:0.75rem;font-weight:700;color:#78350F;margin-bottom:3px;">Geofence (m)</label>
              <input type="number" id="verDist" value="25" min="0" max="1500" style="width:100%;" />
            </div>
          </div>
          <div style="margin-bottom:8px;">
            <label for="verSuggestion" style="display:block;font-size:0.75rem;font-weight:700;color:#78350F;margin-bottom:3px;">Suggestions &amp; Feedback *</label>
            <textarea id="verSuggestion" rows="2" style="width:100%;" placeholder="Your suggestions to keep this fixed long-term...">All 7 lights restored cleanly; add timer box waterproofing.</textarea>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
            <div>
              <label for="verProofFile" style="font-size:0.76rem;font-weight:700;color:#78350F;display:block;margin-bottom:3px;">Final Image of Problem Solved * (Mandatory)</label>
              <input type="file" id="verProofFile" accept="image/*" style="font-size:0.78rem;" />
              <label for="verKeepPrivate" style="display:flex;align-items:center;gap:6px;font-size:0.76rem;color:#78350F;margin-top:5px;">
                <input type="checkbox" id="verKeepPrivate" ${isPriv ? "checked" : ""} /> Keep my public identity private
              </label>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-emerald btn-sm" id="btnVerifyConfirm" type="button">
                ${svgIcon("check", 15)}
                <span>Write Off &amp; Close Complaint</span>
              </button>
              <button class="btn btn-coral btn-sm" id="btnVerifyIncomplete" type="button">
                ${svgIcon("alert", 15)}
                <span>Flag Incomplete (Reopen)</span>
              </button>
            </div>
          </div>
        </div>`;
    }
    const lastEv = iss.timeline[iss.timeline.length - 1];
    return `
      <div class="action-workbench" style="background:rgba(240,253,244,0.88);border-color:#A7F3D0;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div>
            <strong style="color:#065F46;font-size:0.88rem;">Live Citizen Accountability Update</strong>
            <div style="font-size:0.8rem;color:#1E293B;margin-top:3px;">
              <strong>Current Stage (${esc(iss.status)}):</strong> ${esc(lastEv?.note || "Tracking agency & contractor progress.")}
            </div>
            ${lastEv?.constraint_disclosure ? `<div style="font-size:0.76rem;color:#0369A1;margin-top:2px;"><strong>Field Disclosure:</strong> ${esc(lastEv.constraint_disclosure)}</div>` : ""}
          </div>
          <span class="pill pill-emerald">Contractor: ${esc(iss.assigned_contractor || "Assigned")}</span>
        </div>
      </div>`;
  }

  // MUNICIPAL CORPORATOR (MC) GOVERNANCE WORKBENCH
  if (role === "Municipal Corporator") {
    const contractorOpts = (state.contractors || [])
      .map((c) => {
        const label = `${c.name} (${c.code})`;
        const sel = iss.assigned_contractor === label ? "selected" : "";
        return `<option value="${esc(label)}" ${sel}>${esc(label)} — ${esc(c.specialty)}</option>`;
      })
      .join("");

    let mcBtn = "";
    if (iss.status === "ActionPlanReady") {
      mcBtn = `<button class="btn btn-cobalt btn-sm" id="btnDispatchNow" type="button">Authorize &amp; Dispatch Open311</button>`;
    } else if (iss.status === "Dispatched" || iss.status === "Escalated") {
      mcBtn = `<button class="btn btn-cobalt btn-sm" data-trans-status="Acknowledged" type="button">MC Acknowledge &amp; Issue Work Order</button>`;
    } else if (iss.status === "PendingVerification") {
      mcBtn = `<span class="pill pill-amber">Awaiting Public Citizen Rating &amp; Solved Photo to Close</span>`;
    }

    return `
      <div class="action-workbench">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <strong style="font-size:0.88rem;color:#0F172A;">MC Corporator Contractor Assignment &amp; Governance Controls</strong>
          ${mcBtn}
        </div>
        <div style="display:grid;grid-template-columns:1fr 120px auto;gap:8px;margin-bottom:10px;align-items:end;">
          <div>
            <label for="mcContractorSelect" style="display:block;font-size:0.73rem;font-weight:700;margin-bottom:3px;">Assign / Reassign Contractor Crew</label>
            <select id="mcContractorSelect" style="width:100%;">${contractorOpts}</select>
          </div>
          <div>
            <label for="mcSlaSelect" style="display:block;font-size:0.73rem;font-weight:700;margin-bottom:3px;">Target SLA (hrs)</label>
            <select id="mcSlaSelect" style="width:100%;">
              <option value="24" ${iss.sla_hours === 24 ? "selected" : ""}>24h</option>
              <option value="36" ${iss.sla_hours === 36 ? "selected" : ""}>36h</option>
              <option value="48" ${iss.sla_hours === 48 ? "selected" : ""}>48h</option>
              <option value="72" ${iss.sla_hours === 72 ? "selected" : ""}>72h</option>
            </select>
          </div>
          <button class="btn btn-emerald btn-sm" id="btnAssignContractor" type="button">Assign Contractor</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
          <div>
            <label for="trActor" style="display:block;font-size:0.73rem;font-weight:700;margin-bottom:3px;">Acting Corporator Officer</label>
            <input type="text" id="trActor" value="${esc(state.session?.display_name || "Ward 14 Municipal Corporator")}" style="width:100%;" />
          </div>
          <div>
            <label for="trConstraint" style="display:block;font-size:0.73rem;font-weight:700;margin-bottom:3px;">Official SLA / Permit Directive</label>
            <input type="text" id="trConstraint" placeholder="Official SLA/permit note or escalation directive..." style="width:100%;" />
          </div>
        </div>
        <div>
          <label for="trNote" style="display:block;font-size:0.73rem;font-weight:700;margin-bottom:3px;">Governance Work Order Note (Optional)</label>
          <input type="text" id="trNote" value="" placeholder="Optional directive for Open311 acknowledgement..." style="width:100%;" />
        </div>
      </div>`;
  }

  // CONTRACTOR FIELD EXECUTION WORKBENCH
  let ctrBtn = "";
  if (iss.status === "Acknowledged" || iss.status === "Dispatched" || iss.status === "Escalated" || iss.status === "Reopened") {
    ctrBtn = `<button class="btn btn-amber btn-sm" data-trans-status="InProgress" type="button">Mobilize Crew &amp; Start Work On-Site</button>`;
  } else if (iss.status === "InProgress") {
    ctrBtn = `<button class="btn btn-emerald btn-sm" data-trans-status="PendingVerification" type="button">Upload After-Repair Proof &amp; Submit for Citizen Write-Off</button>`;
  } else if (iss.status === "PendingVerification") {
    ctrBtn = `<span class="pill pill-amber">Submitted — Awaiting Public Citizen Closure Rating &amp; Solved Photo</span>`;
  } else {
    ctrBtn = `<span class="pill pill-slate">Awaiting MC Corporator Open311 Work Order Dispatch</span>`;
  }

  return `
    <div class="action-workbench" style="background:rgba(255,251,235,0.88);border-color:#FCD34D;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
        <strong style="font-size:0.88rem;color:#78350F;">Contractor Field Action &amp; After-Repair Proof Upload</strong>
        ${ctrBtn}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div>
          <label for="trActor" style="display:block;font-size:0.73rem;font-weight:700;color:#78350F;margin-bottom:3px;">Crew Supervisor Name</label>
          <input type="text" id="trActor" value="${esc(state.session?.display_name || iss.assigned_contractor || "Field Crew")}" placeholder="Crew supervisor name" style="width:100%;" />
        </div>
        <div>
          <label for="trConstraint" style="display:block;font-size:0.73rem;font-weight:700;color:#78350F;margin-bottom:3px;">On-Site Operational Constraint</label>
          <input type="text" id="trConstraint" placeholder="Site constraint (e.g., 4h concrete cure, utility shutdown)" style="width:100%;" />
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr auto;gap:8px;margin-top:8px;align-items:end;">
        <div>
          <label for="trNote" style="display:block;font-size:0.73rem;font-weight:700;color:#78350F;margin-bottom:3px;">Field Action / Repair Completion Note</label>
          <input type="text" id="trNote" placeholder="Repair completion or field mobilization note..." style="width:100%;" />
        </div>
        <div>
          <label for="trProofFile" style="display:block;font-size:0.73rem;font-weight:700;color:#78350F;margin-bottom:3px;">Site / After-Repair Proof Photo</label>
          <input type="file" id="trProofFile" accept="image/*" title="Upload site/after-repair proof photo" style="font-size:0.78rem;" />
        </div>
      </div>
    </div>`;
}

function buildDetailTabBodyHtml(iss) {
  if (state.activeTab === "daily") {
    const logs = iss.daily_progress || [];
    const logsHtml = logs.length
      ? logs
          .map(
            (d) => `
          <div class="daily-log-card">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
              <div>
                <span class="pill pill-navy">Day ${d.day_number} &bull; ${esc(d.report_date)}</span>
                <span class="pill pill-emerald">${d.progress_percent}% Complete</span>
                <strong style="font-size:0.82rem;margin-left:4px;">${esc(d.author_name)}</strong>
                <span style="font-size:0.74rem;color:#64748B;">(${esc(d.author_role)})</span>
              </div>
            </div>
            <div class="bar-track" style="margin:6px 0;"><div class="bar-fill" style="width:${d.progress_percent}%;background:linear-gradient(90deg,#0284C7,#10B981);"></div></div>
            <div style="font-size:0.82rem;color:#1E293B;"><strong>Today's Work:</strong> ${esc(d.work_completed)}</div>
            <div style="font-size:0.78rem;color:#0369A1;margin-top:3px;"><strong>Next Step:</strong> ${esc(d.next_day_plan)}</div>
            ${d.blockers ? `<div style="font-size:0.76rem;color:#B45309;margin-top:3px;"><strong>Blockers:</strong> ${esc(d.blockers)}</div>` : ""}
            ${d.photo_url ? `<img src="${esc(d.photo_url)}" alt="Daily site photo" style="margin-top:8px;max-height:140px;border-radius:7px;border:1px solid #CBD5E1;" />` : ""}
          </div>`
          )
          .join("")
      : `<div style="color:#64748B;font-size:0.84rem;">No daily site logs posted yet.</div>`;

    const canPostDaily = getCurrentRole() !== "Public";
    const dailyFormHtml = canPostDaily
      ? `
        <form id="dailyLogForm" style="background:rgba(241,245,249,0.88);border:1px solid #CBD5E1;border-radius:10px;padding:12px;">
          <strong style="font-size:0.84rem;color:#0F172A;display:block;margin-bottom:8px;">Publish Today's Daily Site Progress Report (${esc(getCurrentRole())})</strong>
          <div style="display:grid;grid-template-columns:130px 1fr 1fr;gap:8px;margin-bottom:8px;">
            <div>
              <label for="dprPct" style="display:block;font-size:0.74rem;font-weight:700;margin-bottom:3px;">Completion %</label>
              <input type="number" id="dprPct" min="0" max="100" value="${Math.min(100, (iss.latest_progress_percent ?? 20) + 15)}" style="width:100%;" />
            </div>
            <div>
              <label for="dprWork" style="display:block;font-size:0.74rem;font-weight:700;margin-bottom:3px;">Work Completed Today *</label>
              <input type="text" id="dprWork" required placeholder="Describe excavation, concrete, cable or cleanup done today..." style="width:100%;" />
            </div>
            <div>
              <label for="dprNext" style="display:block;font-size:0.74rem;font-weight:700;margin-bottom:3px;">Next Day Plan *</label>
              <input type="text" id="dprNext" required placeholder="Tomorrow's crew schedule..." style="width:100%;" />
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;">
            <div style="flex:1;min-width:200px;">
              <label for="dprBlockers" style="display:block;font-size:0.74rem;font-weight:700;margin-bottom:3px;">Site Blockers / Constraints (Optional)</label>
              <input type="text" id="dprBlockers" placeholder="Optional blockers / weather / permit wait..." style="width:100%;" />
            </div>
            <div>
              <label for="dprPhoto" style="display:block;font-size:0.74rem;font-weight:700;margin-bottom:3px;">Daily Site Progress Photo</label>
              <input type="file" id="dprPhoto" accept="image/*" style="font-size:0.76rem;" />
            </div>
            <button type="submit" class="btn btn-cobalt btn-sm">+ Log Daily Update</button>
          </div>
        </form>`
      : `<div style="font-size:0.8rem;color:#475569;padding:8px 12px;background:#F1F5F9;border-radius:8px;">Daily logs are published by the assigned Contractor &amp; reviewed by the Municipal Corporator so residents can track daily repair progress transparently.</div>`;

    return `
      <div style="display:flex;flex-direction:column;gap:12px;">
        ${dailyFormHtml}
        ${logsHtml}
      </div>
    `;
  }

  if (state.activeTab === "timeline") {
    return `
      <div class="timeline-list">
        ${iss.timeline
          .map(
            (ev) => `
          <div class="timeline-row status-${esc(ev.status)}">
            <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <div>
                <span class="pill ${statusPillClass(ev.status)}">${esc(ev.status)}</span>
                <strong style="font-size:0.84rem;margin-left:6px;">${esc(ev.actor_name)}</strong>
                <span style="font-size:0.75rem;color:#64748B;">(${esc(ev.actor_role)})</span>
              </div>
              <span style="font-size:0.74rem;color:#64748B;">${esc(formatIsoShort(ev.created_at))}</span>
            </div>
            <p style="margin:6px 0 0;font-size:0.82rem;color:#1E293B;">${esc(ev.note)}</p>
            ${ev.constraint_disclosure ? `<div style="margin-top:4px;font-size:0.76rem;color:#0369A1;"><strong>Operational Constraint Note:</strong> ${esc(ev.constraint_disclosure)}</div>` : ""}
            ${ev.proof_image_url ? `<img src="${esc(ev.proof_image_url)}" alt="Repair proof" style="margin-top:6px;max-height:130px;border-radius:6px;border:1px solid #CBD5E1;" />` : ""}
          </div>`
          )
          .join("")}
      </div>
    `;
  }

  if (state.activeTab === "open311") {
    const dp = iss.dispatch_preview;
    return `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
        <div>
          <strong style="font-size:0.82rem;display:block;margin-bottom:6px;">Open311 GeoReport v2 JSON Payload</strong>
          <pre class="code-block">${esc(JSON.stringify(dp.open311_payload, null, 2))}</pre>
        </div>
        <div>
          <strong style="font-size:0.82rem;display:block;margin-bottom:6px;">Automated Grievance Email Notice Fallback</strong>
          <div style="font-size:0.78rem;margin-bottom:6px;color:#0F172A;"><strong>Subject:</strong> ${esc(dp.email_subject)}</div>
          <pre class="code-block" style="white-space:pre-wrap;">${esc(dp.email_body)}</pre>
        </div>
      </div>
    `;
  }

  return `
    <div class="evidence-grid">
      ${iss.reports
        .map(
          (r) => `
        <div class="evidence-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <span class="pill pill-cobalt">${esc(r.platform)}</span>
            <span style="font-size:0.72rem;color:#059669;font-weight:700;">Match ${r.merge_similarity.toFixed(2)} &bull; Cred ${r.credibility_score.toFixed(2)}</span>
          </div>
          <div style="font-size:0.78rem;font-weight:700;color:#0F172A;">${esc(r.author_handle)}</div>
          <div style="font-size:0.81rem;color:#334155;line-height:1.4;">"${esc(r.caption)}"</div>
          ${r.image_url ? `<img src="${esc(r.image_url)}" alt="Sanitized social evidence" />` : ""}
          <div style="font-size:0.71rem;color:#64748B;margin-top:auto;">
            ${esc(r.geo_source)} &bull; ${esc(r.privacy_summary || "PII checked")}
            ${safeHref(r.source_url) ? ` &bull; <a href="${esc(safeHref(r.source_url))}" target="_blank" rel="noopener">Source Link</a>` : ""}
          </div>
        </div>`
        )
        .join("")}
    </div>
  `;
}

function bindDetailEvents(iss) {
  document.querySelectorAll("[data-subtab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeTab = btn.dataset.subtab;
      renderDetailPanel();
    });
  });

  document.getElementById("btnHeroDirections")?.addEventListener("click", () => openDirectionsModal(iss));
  document.getElementById("btnHeroSplitPhotos")?.addEventListener("click", () => openSplitLocationModal(iss));
  document.getElementById("btnCitizenCorroborate")?.addEventListener("click", () => {
    document.getElementById("capCaption").value = `Corroborating ${iss.issue_code} at ${iss.landmark}: still affecting commuters.`;
    document.getElementById("capLat").value = iss.lat;
    document.getElementById("capLon").value = iss.lon;
    openCaptureModal();
    runPreviewPipeline();
  });

  document.getElementById("btnAssignContractor")?.addEventListener("click", async () => {
    try {
      const contractor = document.getElementById("mcContractorSelect").value;
      const sla = Number(document.getElementById("mcSlaSelect").value || 48);
      const note = document.getElementById("trConstraint")?.value.trim() || null;
      await apiJson(`/api/issues/${encodeURIComponent(iss.id)}/assign-contractor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contractor_name: contractor, sla_hours: sla, note }),
      });
      showToast(`Assigned ${contractor} (SLA ${sla}h) to ${iss.issue_code}.`);
      await refreshDashboard(iss.id);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.querySelectorAll(".checklist input[type='checkbox']").forEach((cb) => {
    cb.addEventListener("change", async () => {
      try {
        await apiJson(`/api/issues/${encodeURIComponent(iss.id)}/checklist`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            track: cb.dataset.track,
            step_index: Number(cb.dataset.index),
            completed: cb.checked,
          }),
        });
        await selectIssue(iss.id);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  const dispatchBtn = document.getElementById("btnDispatchNow");
  if (dispatchBtn) {
    dispatchBtn.addEventListener("click", async () => {
      try {
        const res = await apiJson(`/api/issues/${encodeURIComponent(iss.id)}/dispatch`, { method: "POST" });
        showToast(`Dispatched ${res.dispatch.ticket_ref} to ${res.dispatch.primary_org_name}`);
        await refreshDashboard(iss.id);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  document.querySelectorAll("[data-trans-status]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const target = btn.dataset.transStatus;
      const actor = document.getElementById("trActor")?.value.trim() || "Authority Crew";
      const noteInput = document.getElementById("trNote")?.value.trim();
      const constraint = document.getElementById("trConstraint")?.value.trim() || null;
      const fileInput = document.getElementById("trProofFile");

      const defaultNotes = {
        Acknowledged: "Department acknowledged Open311 ticket and assigned field inspection crew.",
        InProgress: "Repair team mobilized on site with barricades and material.",
        PendingVerification: "Work completed on site; uploaded repair evidence for citizen crowd verification.",
      };

      try {
        let proofUrl = null;
        if (fileInput?.files?.length) {
          const fd = new FormData();
          fd.append("image", fileInput.files[0]);
          const up = await apiJson("/api/evidence/upload", { method: "POST", body: fd });
          proofUrl = up.public_url;
        }
        await apiJson(`/api/issues/${encodeURIComponent(iss.id)}/transition`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            target_status: target,
            actor_name: actor,
            actor_role:
              getCurrentRole() === "Contractor"
                ? "Contractor"
                : getCurrentRole() === "Municipal Corporator"
                ? "Municipal Corporator"
                : "Citizen",
            note: noteInput || defaultNotes[target] || `Transitioned state to ${target}.`,
            constraint_disclosure: constraint,
            proof_image_url: proofUrl,
          }),
        });
        showToast(`${iss.issue_code} moved to ${target}.`);
        await refreshDashboard(iss.id);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  document.getElementById("verStarPicker")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-star]");
    if (!btn) return;
    state.selectedRating = Number(btn.dataset.star);
    document.querySelectorAll("#verStarPicker [data-star]").forEach((b) => {
      const isSelected = Number(b.dataset.star) <= state.selectedRating;
      b.classList.toggle("active", isSelected);
      b.setAttribute("aria-pressed", isSelected ? "true" : "false");
    });
  });

  document.getElementById("dailyLogForm")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      let photoUrl = null;
      const photoEl = document.getElementById("dprPhoto");
      if (photoEl?.files?.length) {
        const fd = new FormData();
        fd.append("image", photoEl.files[0]);
        const up = await apiJson("/api/evidence/upload", { method: "POST", body: fd });
        photoUrl = up.public_url;
      }
      await apiJson(`/api/issues/${encodeURIComponent(iss.id)}/daily-progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          progress_percent: Number(document.getElementById("dprPct").value || 50),
          work_completed: document.getElementById("dprWork").value.trim(),
          next_day_plan: document.getElementById("dprNext").value.trim(),
          blockers: document.getElementById("dprBlockers").value.trim() || null,
          photo_url: photoUrl,
        }),
      });
      showToast(`Daily site progress logged for ${iss.issue_code}.`);
      await refreshDashboard(iss.id);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  const handleVerify = async (verdict) => {
    const verifierName = document.getElementById("verName")?.value.trim() || "Local Citizen";
    const dist = Number(document.getElementById("verDist")?.value || 25);
    const suggestion = document.getElementById("verSuggestion")?.value.trim() || "";
    const keepPrivate = Boolean(document.getElementById("verKeepPrivate")?.checked);
    const fileInput = document.getElementById("verProofFile");

    if (verdict === "confirmed") {
      if (!fileInput?.files?.length) {
        showToast("Please upload the final image showing the problem solved to close/write off this complaint.", true);
        return;
      }
      if (suggestion.length < 3) {
        showToast("Please share brief suggestions/feedback to complete complaint write-off.", true);
        return;
      }
    }

    try {
      let proofUrl = null;
      if (fileInput?.files?.length) {
        const fd = new FormData();
        fd.append("image", fileInput.files[0]);
        const up = await apiJson("/api/evidence/upload", { method: "POST", body: fd });
        proofUrl = up.public_url;
      }
      await apiJson(`/api/issues/${encodeURIComponent(iss.id)}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          verdict,
          verifier_name: verifierName,
          keep_private: keepPrivate,
          rating: verdict === "confirmed" ? state.selectedRating : null,
          suggestion,
          comment: suggestion || "Flagged incomplete repair on site.",
          within_geofence_meters: dist,
          proof_image_url: proofUrl,
        }),
      });
      showToast(
        verdict === "confirmed"
          ? `${iss.issue_code} rated ${state.selectedRating}/5 and written off cleanly with proof photo!`
          : `${iss.issue_code} flagged incomplete and Reopened for follow-up repair.`
      );
      await refreshDashboard(iss.id);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  document.getElementById("btnVerifyConfirm")?.addEventListener("click", () => handleVerify("confirmed"));
  document.getElementById("btnVerifyIncomplete")?.addEventListener("click", () => handleVerify("incomplete"));

  document.getElementById("btnReopenResolved")?.addEventListener("click", async () => {
    try {
      await apiJson(`/api/issues/${encodeURIComponent(iss.id)}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_status: "Reopened",
          actor_name: "Neighborhood Monitor",
          actor_role: "Citizen",
          note: "Recurring defect reported at verified site; reopening Action Plan.",
        }),
      });
      showToast(`${iss.issue_code} reopened cleanly.`);
      await refreshDashboard(iss.id);
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

async function runPreviewPipeline() {
  const box = document.getElementById("pipelinePreviewBox");
  const caption = document.getElementById("capCaption").value.trim();
  if (caption.length < 4) {
    showToast("Enter at least a short problem caption first.", true);
    return;
  }

  const latVal = document.getElementById("capLat").value;
  const lonVal = document.getElementById("capLon").value;

  try {
    const res = await apiJson("/api/reports/preview-geoparse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        caption,
        source_url: document.getElementById("capSourceUrl").value.trim() || null,
        platform: document.getElementById("capPlatform").value || null,
        lat: latVal ? Number(latVal) : null,
        lon: lonVal ? Number(lonVal) : null,
      }),
    });

    const g = res.geoparse;
    const bm = res.best_match;
    const candidatesHtml = (res.candidates || [])
      .slice(0, 3)
      .map(
        (c) => `
      <div class="candidate-row ${c.merged ? "merged" : ""}">
        <div style="display:flex;justify-content:space-between;font-weight:700;">
          <span>${esc(c.issue_code)} &bull; ${c.merged ? "MERGE MATCH" : "Below threshold"}</span>
          <span style="color:${c.merged ? "#10B981" : "#94A3B8"};">${c.combined_similarity.toFixed(2)} (&ge; ${c.threshold})</span>
        </div>
        <div style="font-size:0.74rem;color:#CBD5E1;margin-top:2px;">
          d_hav: ${c.haversine_meters}m (&le;180m: ${c.spatial_gate_passed ? "Yes" : "No"}) &bull; Text cos: ${c.text_similarity.toFixed(2)}
        </div>
      </div>`
      )
      .join("");

    box.innerHTML = `
      <div style="font-weight:800;color:#38BDF8;text-transform:uppercase;font-size:0.75rem;">Live Pipeline Preview</div>
      <div>
        <span class="pill ${g.is_relevant_civic_issue ? "pill-emerald" : "pill-coral"}">
          ${g.is_relevant_civic_issue ? "Relevant Civic Issue" : "Rejected (Spam/Meme)"} &bull; Score ${g.relevance_score.toFixed(2)}
        </span>
      </div>
      <div style="line-height:1.5;">
        <div><strong>Platform:</strong> ${esc(g.detected_platform)}</div>
        <div><strong>Category:</strong> ${esc(g.category)} (<code>${esc(g.service_code)}</code>)</div>
        <div><strong>Severity / Equity Priority:</strong> ${g.severity_score.toFixed(2)} (${esc(g.severity_label)}) &rarr; <strong>${g.equity_calibrated_priority.toFixed(2)}</strong> (&times;${g.equity_multiplier})</div>
        <div><strong>Geo-LLM Extraction:</strong> ${esc(g.extracted_landmark)} (${g.lat.toFixed(4)}, ${g.lon.toFixed(4)})</div>
        <div><strong>GIS Ward:</strong> ${esc(g.ward_name)}</div>
        ${g.near_sensitive_poi ? `<div style="color:#FBBF24;"><strong>Sensitive POI:</strong> ${esc(g.near_sensitive_poi)}</div>` : ""}
      </div>
      <div style="font-weight:700;color:${bm ? "#10B981" : "#FBBF24"};">
        Decision: ${bm ? `Merges into ${esc(bm.issue_code)} (Match ${bm.combined_similarity.toFixed(2)})` : "Creates New Master Issue & 2-Track Action Plan"}
      </div>
      ${candidatesHtml}
    `;
  } catch (err) {
    box.innerHTML = `<div style="color:#FCA5A5;">Preview failed: ${esc(err.message)}</div>`;
  }
}

async function submitCaptureForm(ev) {
  ev.preventDefault();
  const fd = new FormData();
  fd.append("caption", document.getElementById("capCaption").value.trim());
  const url = document.getElementById("capSourceUrl").value.trim();
  if (url) fd.append("source_url", url);
  const plat = document.getElementById("capPlatform").value;
  if (plat) fd.append("platform", plat);
  fd.append("author_handle", document.getElementById("capHandle").value.trim() || "@local_citizen");
  const lat = document.getElementById("capLat").value;
  const lon = document.getElementById("capLon").value;
  if (lat && lon) {
    fd.append("lat", lat);
    fd.append("lon", lon);
  }
  fd.append("blur_pii", document.getElementById("capBlurPii").checked ? "true" : "false");
  fd.append("keep_private", document.getElementById("capKeepPrivate")?.checked ? "true" : "false");
  fd.append("auto_dispatch", document.getElementById("capAutoDispatch").checked ? "true" : "false");
  const imgInput = document.getElementById("capImage");
  if (imgInput.files?.length) {
    fd.append("image", imgInput.files[0]);
  }

  try {
    const res = await apiJson("/api/reports/ingest", { method: "POST", body: fd });
    closeCaptureModal();
    document.getElementById("capImage").value = "";
    const msg =
      res.action === "merged"
        ? `Deduplicated! Report merged into ${res.issue.issue_code} (${res.issue.report_count} grouped posts).`
        : `Created ${res.issue.issue_code} with 2-Track Action Plan (${res.issue.action_plan.primary_org_name}).`;
    showToast(msg);
    await refreshDashboard(res.issue.id);
  } catch (err) {
    showToast(`Rejected: ${err.message}`, true);
    runPreviewPipeline();
  }
}

function renderAnalyticsView() {
  const a = state.analytics;
  if (!a) return;

  const masterPool = state.allMasterIssues.length
    ? state.allMasterIssues
    : state.allIssues.length
    ? state.allIssues
    : state.issues;
  const activePool = masterPool.filter((i) => i.status !== "Resolved");
  const totalActive = activePool.length;
  const breachedActive = activePool.filter((i) => i.sla_breached || i.status === "Escalated").length;
  const onTimeActive = Math.max(0, totalActive - breachedActive);
  const slaPct = totalActive > 0 ? Math.round((onTimeActive / totalActive) * 100) : 100;

  const bs = a.by_status || {};
  const resolvedCount = Number(bs.Resolved || a.summary.resolved_count || 0);
  const inProgAckCount =
    Number(bs.InProgress || 0) +
    Number(bs.Acknowledged || 0) +
    Number(bs.Dispatched || 0) +
    Number(bs.ActionPlanReady || 0) +
    Number(bs.Reopened || 0);
  const pendingVerCount = Number(bs.PendingVerification || a.summary.pending_verification_count || 0);
  const escalatedCount = Number(bs.Escalated || a.summary.escalated_count || 0);

  const totalP = Math.max(1, Object.values(a.platform_counts).reduce((acc, v) => acc + v, 0));
  const platBars = Object.entries(a.platform_counts)
    .map(([plat, cnt]) => {
      const pct = Math.round((cnt / totalP) * 100);
      return `
      <div style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;font-size:0.82rem;">
          <strong>${esc(plat)}</strong><span>${cnt} reports (${pct}%)</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:#0284C7;"></div></div>
      </div>`;
    })
    .join("");

  const catBars = Object.entries(a.by_category)
    .map(([cat, cnt]) => {
      const pct = Math.round((cnt / Math.max(1, a.summary.total_master_issues)) * 100);
      return `
      <div style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;font-size:0.82rem;">
          <strong>${esc(cat)}</strong><span>${cnt} Master Issue(s)</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:#10B981;"></div></div>
      </div>`;
    })
    .join("");

  const wardRows = a.ward_equity
    .map(
      (w) => `
      <tr>
        <td><strong>${esc(w.ward_name)}</strong></td>
        <td>${esc(w.income_quartile)}</td>
        <td>${w.baseline_reporting_index.toFixed(2)}</td>
        <td><strong>&times;${w.equity_multiplier.toFixed(2)}</strong></td>
        <td>${w.raw_social_posts} posts / ${w.master_issues} issues</td>
        <td>${w.avg_raw_severity.toFixed(2)} &rarr; <strong style="color:#059669;">${w.avg_equity_priority.toFixed(2)}</strong></td>
      </tr>`
    )
    .join("");

  document.getElementById("analyticsContainer").innerHTML = `
    <div class="analytics-card" style="grid-column:1 / -1;">
      <h3 style="margin-top:0;color:#0F172A;">Citywide Governance, Deduplication &amp; Lifecycle Telemetry</h3>
      <div class="mc-telemetry-grid">
        <div class="chart-card">
          ${renderSlaGaugeSvg({
            pct: slaPct,
            label: "SLA On-Time Health",
            sublabel: `${onTimeActive} of ${totalActive} active within SLA`,
          })}
        </div>
        <div class="chart-card">
          ${renderBulletChartSvg({
            title: "Ticket Deduplication Efficiency",
            value: Number(a.summary.deduplication_savings_pct ?? 0),
            target: 70,
            max: 100,
            unit: "%",
            statusText: `${a.summary.duplicates_prevented} noisy duplicates merged`,
          })}
        </div>
        <div class="chart-card">
          ${renderWaffleChartSvg({
            title: "Citywide Lifecycle Stage Mix",
            segments: [
              { label: "Resolved", count: resolvedCount, color: "#059669" },
              { label: "In Progress & Ack", count: inProgAckCount, color: "#0369A1" },
              { label: "Pending Verify", count: pendingVerCount, color: "#B45309" },
              { label: "Escalated", count: escalatedCount, color: "#DC2626" },
            ],
          })}
        </div>
      </div>
    </div>

    <div class="analytics-card">
      <h3 style="margin-top:0;color:#0F172A;">Source Platform Distribution (Post-API Capture)</h3>
      <p style="font-size:0.8rem;color:#64748B;">Citizens donate links/screenshots via Share-Sheet across mainstream platforms (Zuckerman, 2015; Freelon, 2018).</p>
      ${platBars}
    </div>

    <div class="analytics-card">
      <h3 style="margin-top:0;color:#0F172A;">Master Issues by Civic Category</h3>
      <p style="font-size:0.8rem;color:#64748B;">Classified &amp; deduplicated via Stage 1+2 before routing via Open311.</p>
      ${catBars}
    </div>

    <div class="analytics-card" style="grid-column:1 / -1;">
      <h3 style="margin-top:0;color:#0F172A;">Socio-Spatial Equity Priority Calibration (Kontokosta &amp; Hong, 2021; Boxer et al., 2025)</h3>
      <p style="font-size:0.82rem;color:#64748B;">
        Underserved wards (lower baseline 311/social reporting propensity) receive a fairness multiplier so severe hazards near schools and clinics are never drowned out by viral post volume in wealthier tracts.
      </p>
      <div class="table-scroll-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Ward GIS Zone</th>
              <th>Socio-Spatial Profile</th>
              <th>Baseline Reporting Index</th>
              <th>Equity Multiplier</th>
              <th>Volume (Posts / Issues)</th>
              <th>Raw Sev &rarr; Calibrated Priority</th>
            </tr>
          </thead>
          <tbody>${wardRows}</tbody>
        </table>
      </div>
    </div>

    ${renderResearchBenchmarksSection(a.research_benchmarks)}
  `;
}

function renderResearchBenchmarksSection(rb) {
  if (!rb) return "";
  const eq = rb.equity_calibration || {};
  const cl = rb.clustering || {};
  const fb = rb.feedback_loop || {};
  const tw = rb.trust_work || {};
  const cg = rb.classification_geoparsing || {};

  return `
    <div class="analytics-card" style="grid-column:1 / -1;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
        <div>
          <h3 style="margin:0;color:#0F172A;">Empirical Research Engine &amp; Literature Benchmarks</h3>
          <div style="font-size:0.8rem;color:#475569;margin-top:3px;">Live system telemetry paired with published findings from our Digital Civics &amp; Urban Computing bibliography.</div>
        </div>
        <span class="pill pill-cobalt">Active Gate: D &le; ${esc(cl.gate_params?.D_max_m ?? 180)}m &bull; &alpha;=${esc(cl.gate_params?.alpha_text ?? 0.72)} &bull; &tau;=${esc(cl.gate_params?.threshold_tau ?? cl.gate_params?.tau ?? 0.52)}</span>
      </div>
      <div class="mc-telemetry-grid" style="margin-bottom:14px;">
        <div class="chart-card">
          ${renderBulletChartSvg({
            title: "Underserved Equity Uplift",
            value: Math.round(Number(eq.underserved_calibrated_priority || 0) * 100),
            target: Math.round(Number(eq.underserved_raw_severity || 0) * 100),
            max: 100,
            unit: " pts",
            statusText: `+${Number(eq.underserved_uplift_pct || 0).toFixed(1)}% over raw severity (${eq.paper || ""})`,
          })}
        </div>
        <div class="chart-card">
          ${renderBulletChartSvg({
            title: "Closed Feedback Loop Velocity",
            value: Number(fb.responded_pct || 0),
            target: 80,
            max: 100,
            unit: "%",
            statusText: `${Number(fb.verified_closure_pct || 0).toFixed(1)}% crowd-verified • Sjoberg et al. (2017): +57% repeat action`,
          })}
        </div>
        <div class="chart-card">
          <div style="font-size:0.78rem;font-weight:800;color:#0F2942;text-transform:uppercase;margin-bottom:6px;">Cluster Cohesion &amp; Trust Work</div>
          <div style="font-size:0.82rem;color:#1E293B;line-height:1.5;">
            <div><strong>Avg Cluster Density:</strong> ${Number(cl.avg_reports_per_cluster || 1).toFixed(2)} reports / ticket</div>
            <div><strong>Noise Eliminated:</strong> ${Number(cl.dedup_savings_pct || 0).toFixed(1)}% (${esc(cl.reported_benchmark || "")})</div>
            <div><strong>Daily Trust Updates:</strong> ${esc(tw.daily_progress_updates ?? 0)} logs (${esc(tw.paper || "Corbett & Le Dantec, 2018")})</div>
          </div>
        </div>
      </div>
      <div style="font-size:0.79rem;color:#334155;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:10px 14px;">
        <strong>Classification &amp; Geo-LLM Anchors:</strong> ${esc(cg.paper || "")} &mdash; ${esc(cg.reported_benchmark || "")}
      </div>
    </div>
  `;
}

/* ==================== LEFT DOUBLE-CLICK CONTEXT ACTIONS, SPLIT VIEW, DIRECTIONS & DAILY FEED ==================== */

function openProblemContextMenu(issue, pos) {
  state.contextIssue = issue;
  const menu = document.getElementById("problemContextMenu");
  document.getElementById("ctxIssueCode").textContent = `${issue.issue_code} • ${issue.status}`;
  document.getElementById("ctxIssueTitle").textContent = issue.title;

  const x = Math.min(window.innerWidth - 330, Math.max(12, (pos?.x || 120) + 6));
  const y = Math.min(window.innerHeight - 230, Math.max(12, (pos?.y || 140) + 6));
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  menu.classList.add("open");
}

function closeProblemContextMenu() {
  document.getElementById("problemContextMenu")?.classList.remove("open");
}

async function handleContextAction(action, issueSummary) {
  const fullRes = await apiJson(`/api/issues/${encodeURIComponent(issueSummary.id)}`);
  const full = fullRes.issue;

  if (action === "copy") {
    const coordsText = `${full.lat.toFixed(5)}, ${full.lon.toFixed(5)}`;
    try {
      await navigator.clipboard.writeText(coordsText);
    } catch {
      window.prompt("Copy GPS Coordinates:", coordsText);
    }
    showToast(`Copied ${full.issue_code} coordinates: ${coordsText}`);
    return;
  }

  if (action === "profile") {
    switchMainView("command");
    await selectIssue(full.id, true);
    document.getElementById("issueDetailPanel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }

  if (action === "split") {
    openSplitLocationModal(full);
    return;
  }

  if (action === "directions") {
    openDirectionsModal(full);
  }
}

function openSplitLocationModal(issue) {
  document.getElementById("splitModalTitle").textContent = `${issue.issue_code} — ${issue.title}`;
  document.getElementById("splitMapMeta").textContent = `3D Zoom Location: ${issue.landmark} (${issue.lat.toFixed(5)}, ${issue.lon.toFixed(5)})`;

  const images = [];
  (issue.reports || []).forEach((r) => {
    if (r.image_url) {
      images.push({
        url: r.image_url,
        tag: `${r.platform} Report • ${r.author_handle}`,
        caption: r.caption,
      });
    }
  });
  (issue.daily_progress || []).forEach((d) => {
    if (d.photo_url) {
      images.push({
        url: d.photo_url,
        tag: `Daily Progress Day ${d.day_number} (${d.progress_percent}%)`,
        caption: d.work_completed,
      });
    }
  });
  (issue.verifications || []).forEach((v) => {
    if (v.proof_image_url) {
      images.push({
        url: v.proof_image_url,
        tag: `Closure Proof (${v.rating || "-"}/5 Stars) • ${v.verifier_name}`,
        caption: v.suggestion || v.comment,
      });
    }
  });

  document.getElementById("splitImgsMeta").textContent = `${images.length} Evidence / Progress Image(s)`;
  document.getElementById("splitImagesContainer").innerHTML = images.length
    ? images
        .map(
          (im) => `
      <div class="split-img-card">
        <span class="pill pill-cobalt" style="margin-bottom:6px;">${esc(im.tag)}</span>
        <img src="${esc(im.url)}" alt="${esc(im.tag)}" />
        <p style="margin:6px 0 0;font-size:0.8rem;color:#334155;">${esc(im.caption)}</p>
      </div>`
        )
        .join("")
    : `<div class="split-img-card">No uploaded photos yet for this incident.</div>`;

  document.getElementById("splitInspectModal").classList.add("open");

  const container = document.getElementById("splitMapContainer");
  container.innerHTML = "";
  if (typeof window.maplibregl !== "undefined") {
    if (splitGlMap) {
      splitGlMap.remove();
      splitGlMap = null;
    }
    splitGlMap = new window.maplibregl.Map({
      container,
      style: "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json",
      center: [issue.lon, issue.lat],
      zoom: 16.9,
      pitch: 60,
      bearing: -20,
      antialias: true,
    });
    splitGlMap.on("style.load", () => {
      if (splitGlMap.getSource("protomaps") && !splitGlMap.getLayer("split-3d-buildings")) {
        const firstSym = splitGlMap.getStyle()?.layers?.find((l) => l.type === "symbol")?.id;
        splitGlMap.addLayer(
          {
            id: "split-3d-buildings",
            type: "fill-extrusion",
            source: "protomaps",
            "source-layer": "buildings",
            minzoom: 13.0,
            paint: {
              "fill-extrusion-color": "#B7C6D7",
              "fill-extrusion-height": ["coalesce", ["get", "height"], 15],
              "fill-extrusion-opacity": 0.9,
            },
          },
          firstSym
        );
      }
    });
    const pinEl = document.createElement("div");
    pinEl.className = "cl-marker selected";
    pinEl.innerHTML = `<div class="cl-marker-tag">${esc(issue.issue_code)}</div><div class="cl-marker-dot" style="background:#10B981;">${issue.report_count}</div>`;
    new window.maplibregl.Marker({ element: pinEl, anchor: "bottom" }).setLngLat([issue.lon, issue.lat]).addTo(splitGlMap);
    setTimeout(() => splitGlMap?.resize(), 120);
  }
}

function closeSplitModal() {
  document.getElementById("splitInspectModal")?.classList.remove("open");
  if (splitGlMap) {
    splitGlMap.remove();
    splitGlMap = null;
  }
}

function haversineMetersJS(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function openDirectionsModal(issue) {
  const modal = document.getElementById("directionsModal");
  document.getElementById("dirModalTitle").textContent = `Directions to ${issue.issue_code}`;
  const gmapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${issue.lat},${issue.lon}`;
  const appleUrl = `https://maps.apple.com/?daddr=${issue.lat},${issue.lon}`;
  const osmUrl = `https://www.openstreetmap.org/directions?to=${issue.lat},${issue.lon}`;

  const renderDirBody = (originLabel, origLat, origLon) => {
    const distM = Math.round(haversineMetersJS(origLat, origLon, issue.lat, issue.lon));
    const walkMin = Math.max(1, Math.round(distM / 78));
    const driveMin = Math.max(1, Math.round(distM / 380));
    document.getElementById("dirModalBody").innerHTML = `
      <div style="background:#F1F5F9;border:1px solid #CBD5E1;border-radius:10px;padding:12px;margin-bottom:12px;">
        <div style="font-size:0.78rem;color:#64748B;">Destination Landmark</div>
        <strong style="color:#0F172A;font-size:0.95rem;">${esc(issue.landmark)}</strong>
        <div style="font-size:0.8rem;color:#334155;margin-top:4px;">GPS: <code>${issue.lat.toFixed(5)}, ${issue.lon.toFixed(5)}</code> &bull; ${esc(issue.ward_name)}</div>
      </div>
      <div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:10px;padding:12px;margin-bottom:14px;">
        <div style="font-size:0.78rem;color:#065F46;font-weight:700;">From ${esc(originLabel)}</div>
        <div style="font-size:1.05rem;font-weight:800;color:#0F172A;margin-top:3px;">${distM} meters away (~${walkMin} min walk / ${driveMin} min drive)</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <a class="btn btn-cobalt" href="${gmapsUrl}" target="_blank" rel="noopener"><span>Open Turn-by-Turn in Google Maps</span>${svgIcon("external", 14)}</a>
        <a class="btn btn-emerald" href="${appleUrl}" target="_blank" rel="noopener"><span>Open 3D Navigation in Apple Maps</span>${svgIcon("external", 14)}</a>
        <a class="btn btn-outline" href="${osmUrl}" target="_blank" rel="noopener"><span>Open OpenStreetMap Route</span>${svgIcon("external", 14)}</a>
      </div>
    `;
  };

  renderDirBody("Sector 14 Metro Feeder Origin", 28.4595, 77.0266);
  modal.classList.add("open");

  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => renderDirBody("Your Live GPS Location", pos.coords.latitude, pos.coords.longitude),
      () => {},
      { timeout: 2500 }
    );
  }
}

function closeDirectionsModal() {
  document.getElementById("directionsModal")?.classList.remove("open");
}

async function loadDailyFeedView() {
  const dateFilter = document.getElementById("dailyDateFilter")?.value || "";
  const url = dateFilter ? `/api/daily-progress?report_date=${encodeURIComponent(dateFilter)}` : "/api/daily-progress";
  const data = await apiJson(url);

  document.getElementById("dailyFeedSummary").textContent =
    `Date: ${data.today_date} • ${data.today_updates_count} updates posted today • Average site progress: ${data.avg_reported_progress_pct}%`;

  const container = document.getElementById("dailyFeedContainer");
  if (!data.logs.length) {
    container.innerHTML = `<div class="analytics-card">No daily progress updates logged for the selected date.</div>`;
    return;
  }

  container.innerHTML = data.logs
    .map(
      (d) => `
      <div class="analytics-card" style="border-left:4px solid ${d.progress_percent >= 90 ? "#10B981" : "#0284C7"};">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <span class="pill pill-navy">${esc(d.issue_code)} &bull; Day ${d.day_number} (${esc(d.report_date)})</span>
          <span class="pill pill-emerald">${d.progress_percent}% Solved</span>
        </div>
        <div style="font-weight:800;font-size:0.92rem;color:#0F172A;">${esc(d.issue_title)}</div>
        <div style="font-size:0.76rem;color:#64748B;margin:3px 0 8px;">${esc(d.landmark)} &bull; Logged by ${esc(d.author_name)} (${esc(d.author_role)})</div>
        <div class="bar-track" style="margin-bottom:8px;"><div class="bar-fill" style="width:${d.progress_percent}%;background:linear-gradient(90deg,#0284C7,#10B981);"></div></div>
        <div style="font-size:0.82rem;color:#1E293B;"><strong>Completed:</strong> ${esc(d.work_completed)}</div>
        <div style="font-size:0.78rem;color:#0369A1;margin-top:4px;"><strong>Next Plan:</strong> ${esc(d.next_day_plan)}</div>
        ${d.photo_url ? `<img src="${esc(d.photo_url)}" alt="Daily site progress" style="margin-top:8px;width:100%;height:150px;object-fit:cover;border-radius:8px;border:1px solid #CBD5E1;" />` : ""}
        <div style="margin-top:10px;">
          <button class="btn btn-outline btn-sm" data-jump-issue="${esc(d.master_issue_id)}" type="button">${svgIcon("clipboard", 14)}<span>Inspect Full Issue</span></button>
        </div>
      </div>`
    )
    .join("");

  container.querySelectorAll("[data-jump-issue]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.activeTab = "daily";
      switchMainView("command");
      await selectIssue(btn.dataset.jumpIssue, true);
    });
  });
}

document.addEventListener("DOMContentLoaded", bootstrap);
