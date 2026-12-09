import {
  apiJSON,
  escapeHTML,
  logoutToLogin,
  requireRoleSession,
  showToast,
  toggleAndSaveTheme,
} from "./api_client.js";
import { SpatialGlassMap } from "./map_glass.js";

let authState = null;
let allIssues = [];
let mapCtrl = null;

function firmName() {
  return (authState?.session?.contractor_firm || authState?.session?.department_or_ward || authState?.session?.display_name || "").trim();
}

function isMyContract(issue) {
  const assigned = (issue.assigned_contractor || "").toLowerCase();
  if (!assigned) return false;
  const f = firmName().toLowerCase();
  const n = (authState?.session?.display_name || "").toLowerCase();
  return (f && assigned.includes(f)) || (n && assigned.includes(n));
}

function visibleContracts() {
  const includeOthers = document.getElementById("showAllToggle").checked;
  return includeOthers ? allIssues : allIssues.filter(isMyContract);
}

function switchTab(tabKey) {
  document.querySelectorAll(".nav-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabKey);
  });
  document.querySelectorAll(".view-section").forEach((s) => {
    s.classList.toggle("active", s.id === `tab-${tabKey}`);
  });
  if (tabKey === "contracts" && mapCtrl && mapCtrl.map) {
    setTimeout(() => mapCtrl.map.resize(), 80);
  }
}

async function refreshAll() {
  const res = await apiJSON("/api/issues");
  allIssues = res.issues || [];
  renderKPIs();
  renderContractList();
  populateLogSelects();
}

function renderKPIs() {
  const mine = allIssues.filter(isMyContract);
  const inProg = mine.filter((i) => i.status === "InProgress").length;
  const pendingVer = mine.filter((i) => i.status === "PendingVerification").length;
  const closed = mine.filter((i) => i.status === "Resolved").length;

  document.getElementById("contractorKpiStrip").innerHTML = [
    { lbl: "Contracts Assigned to You", num: mine.length, color: "var(--apple-blue)" },
    { lbl: "Active Site Work", num: inProg, color: "var(--apple-amber)" },
    { lbl: "Awaiting Citizen Write-Off", num: pendingVer, color: "#9333ea" },
    { lbl: "Verified Closed", num: closed, color: "var(--apple-green)" },
  ].map((k) => `
    <div class="kpi-tile">
      <div class="kpi-lbl">${k.lbl}</div>
      <div class="kpi-num" style="color:${k.color};">${k.num}</div>
    </div>
  `).join("");
}

function renderContractList() {
  const list = visibleContracts();
  if (mapCtrl) mapCtrl.setIssues(list);

  const el = document.getElementById("contractorQueueList");
  if (!list.length) {
    el.innerHTML = `<div class="empty-state">
      <strong>No contracts assigned to "${escapeHTML(firmName())}" yet.</strong>
      <p style="margin:6px 0 0;font-size:13px;color:var(--text-secondary);">Once the Municipal Corporator assigns a complaint to your firm, it appears here automatically.</p>
    </div>`;
    return;
  }

  el.innerHTML = list.map((iss) => `
    <div class="glass-card interactive" data-con-issue="${escapeHTML(iss.id)}" style="cursor:pointer;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;">
        <span class="mono" style="font-weight:700;color:var(--apple-blue);font-size:13px;">${escapeHTML(iss.issue_code)}</span>
        <span class="status-badge st-${escapeHTML(iss.status)}">${escapeHTML(iss.status)}</span>
      </div>
      <div style="font-weight:700;font-size:14px;margin-bottom:4px;">${escapeHTML(iss.title)}</div>
      <div style="font-size:12px;color:var(--text-muted);">${escapeHTML(iss.landmark)} &middot; SLA ${iss.sla_hours}h</div>
    </div>
  `).join("");

  el.querySelectorAll("[data-con-issue]").forEach((card) => {
    card.addEventListener("click", () => {
      const found = allIssues.find((x) => x.id === card.dataset.conIssue);
      if (found) openContractDrawer(found);
    });
  });
}

function populateLogSelects() {
  const mineOrActive = allIssues.filter((i) => i.status !== "Resolved");
  const prioritized = mineOrActive.filter(isMyContract).length ? mineOrActive.filter(isMyContract) : mineOrActive;
  const opts = prioritized.length
    ? prioritized.map((i) => `<option value="${escapeHTML(i.id)}">${escapeHTML(i.issue_code)} — ${escapeHTML(i.title)} (${escapeHTML(i.status)})</option>`).join("")
    : `<option value="">No open contracts available yet</option>`;
  document.getElementById("logIssueSelect").innerHTML = opts;
  document.getElementById("solvedIssueSelect").innerHTML = opts;
}

async function openContractDrawer(issueSummary, splitMode = false) {
  const detail = (await apiJSON(`/api/issues/${encodeURIComponent(issueSummary.id)}`)).issue;
  document.getElementById("contractorDrawerCode").textContent = `${detail.issue_code} — ${detail.status}`;

  const photos = (detail.reports || []).filter((r) => r.image_url).map((r) => ({ label: `Citizen Before Photo`, url: r.image_url }));
  const nextStepBtn = (() => {
    if (detail.status === "ActionPlanReady") {
      return `<button type="button" class="btn btn-primary btn-sm" id="btnConDispatchAck">Accept &amp; Mobilize Crew</button>`;
    }
    if (detail.status === "Dispatched") {
      return `<button type="button" class="btn btn-primary btn-sm" id="btnConAck">Acknowledge Work Order</button>`;
    }
    if (detail.status === "Acknowledged" || detail.status === "Escalated") {
      return `<button type="button" class="btn btn-primary btn-sm" id="btnConStartWork">Start Site Work (InProgress)</button>`;
    }
    if (detail.status === "InProgress") {
      return `<button type="button" class="btn btn-emerald btn-sm" id="btnConJumpProof">Log Daily Progress / Proof</button>`;
    }
    return "";
  })();

  document.getElementById("contractorDrawerBody").innerHTML = `
    <h2 style="margin:0 0 6px;font-size:20px;">${escapeHTML(detail.title)}</h2>
    <p style="margin:0 0 12px;font-size:13.5px;color:var(--text-secondary);">${escapeHTML(detail.summary)}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
      <span class="role-chip">${escapeHTML(detail.ward_name)}</span>
      <span class="role-chip">${escapeHTML(detail.assigned_contractor || "Unassigned")}</span>
      <a class="btn btn-glass btn-sm" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${detail.lat},${detail.lon}">Navigate on Maps</a>
      ${nextStepBtn}
    </div>

    ${photos.length ? `
      <h4 style="margin:10px 0 8px;">${splitMode ? "Side-by-Side Site Reference Photos" : "Site Evidence"}</h4>
      <div class="split-photos" style="margin-bottom:14px;">
        ${photos.map((p) => `<div><img class="evidence-thumb" src="${escapeHTML(p.url)}" alt="${escapeHTML(p.label)}" /><div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">${escapeHTML(p.label)}</div></div>`).join("")}
      </div>
    ` : ""}

    <h4 style="margin:12px 0 8px;">Daily Site Progress History (${(detail.daily_progress || []).length})</h4>
    ${(detail.daily_progress || []).length ? detail.daily_progress.map((l) => `
      <div class="glass-card" style="padding:12px;margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted);">
          <span>Day ${l.day_number}</span>
          <span class="mono" style="font-weight:700;">${l.progress_percent}%</span>
        </div>
        <div style="font-size:13px;margin-top:4px;">${escapeHTML(l.work_completed)}</div>
      </div>
    `).join("") : `<p style="font-size:13px;color:var(--text-muted);">No progress entries logged yet.</p>`}
  `;

  const transitionHelper = async (targetStatus, note) => {
    await apiJSON(`/api/issues/${encodeURIComponent(detail.id)}/transition`, {
      method: "POST",
      body: { target_status: targetStatus, actor_name: firmName(), actor_role: "Contractor", note },
    });
  };

  const bDispAck = document.getElementById("btnConDispatchAck");
  if (bDispAck) {
    bDispAck.addEventListener("click", async () => {
      try {
        await apiJSON(`/api/issues/${encodeURIComponent(detail.id)}/dispatch`, { method: "POST" });
        await transitionHelper("Acknowledged", "Contractor accepted & mobilized team.");
        await transitionHelper("InProgress", "Field crew active on site.");
        showToast(`${detail.issue_code} mobilized & InProgress.`);
        await refreshAll();
        openContractDrawer(detail);
      } catch (err) { showToast(err.message); }
    });
  }
  const bAck = document.getElementById("btnConAck");
  if (bAck) {
    bAck.addEventListener("click", async () => {
      try {
        await transitionHelper("Acknowledged", "Contractor acknowledged assignment.");
        showToast(`${detail.issue_code} acknowledged.`);
        await refreshAll();
        openContractDrawer(detail);
      } catch (err) { showToast(err.message); }
    });
  }
  const bStart = document.getElementById("btnConStartWork");
  if (bStart) {
    bStart.addEventListener("click", async () => {
      try {
        await transitionHelper("InProgress", "Repair machinery & crew mobilized on site.");
        showToast(`${detail.issue_code} is now InProgress.`);
        await refreshAll();
        openContractDrawer(detail);
      } catch (err) { showToast(err.message); }
    });
  }
  const bJump = document.getElementById("btnConJumpProof");
  if (bJump) {
    bJump.addEventListener("click", () => {
      document.getElementById("contractorDrawerBackdrop").classList.remove("open");
      switchTab("fieldlog");
      document.getElementById("logIssueSelect").value = detail.id;
      document.getElementById("solvedIssueSelect").value = detail.id;
    });
  }

  document.getElementById("contractorDrawerBackdrop").classList.add("open");
}

async function init() {
  authState = await requireRoleSession("Contractor");
  if (!authState) return;
  document.getElementById("contractorFirmBadge").textContent = firmName();

  mapCtrl = new SpatialGlassMap({
    containerId: "contractorMapCanvas",
    stageId: "contractorMapStage",
    onSelectIssue: (iss) => openContractDrawer(iss, false),
    onInspectIssue: (iss, split) => openContractDrawer(iss, split),
  });
  mapCtrl.bindContextMenuActions();

  document.querySelectorAll(".nav-pill").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.getElementById("showAllToggle").addEventListener("change", renderContractList);
  document.getElementById("btnToggle3D").addEventListener("click", () => mapCtrl.toggle3DPitch());
  document.getElementById("btnMapFullscreen").addEventListener("click", () => mapCtrl.toggleFullscreen());
  document.getElementById("btnRefreshContracts").addEventListener("click", refreshAll);
  document.getElementById("btnCloseContractorDrawer").addEventListener("click", () => {
    document.getElementById("contractorDrawerBackdrop").classList.remove("open");
  });
  document.getElementById("contractorDrawerBackdrop").addEventListener("click", (ev) => {
    if (ev.target.id === "contractorDrawerBackdrop") document.getElementById("contractorDrawerBackdrop").classList.remove("open");
  });
  document.getElementById("themeQuickBtn").addEventListener("click", () => toggleAndSaveTheme(true));
  document.getElementById("signOutBtn").addEventListener("click", logoutToLogin);

  document.getElementById("logPercent").addEventListener("input", (ev) => {
    document.getElementById("logPctLabel").textContent = `${ev.target.value}%`;
  });

  document.getElementById("btnDraftLogAi").addEventListener("click", async () => {
    const issueId = document.getElementById("logIssueSelect").value;
    if (!issueId) return;
    try {
      const ai = await apiJSON("/api/ai/copilot", {
        method: "POST",
        body: {
          role: "Contractor",
          issue_id: issueId,
          prompt: "Draft a concise engineering daily progress summary & next-day plan.",
          use_ollama: Boolean(authState?.profile?.use_ollama_ai ?? true),
        },
      });
      if (ai.suggested_daily_log) {
        document.getElementById("logCompleted").value = ai.suggested_daily_log.work_completed || "";
        document.getElementById("logNextPlan").value = ai.suggested_daily_log.next_day_plan || "";
      } else {
        document.getElementById("logCompleted").value = ai.summary || "";
      }
      showToast(`Drafted daily log via ${ai.engine_used}.`);
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("dailyLogForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const issueId = document.getElementById("logIssueSelect").value;
    if (!issueId) return;
    let photoUrl = null;
    const f = document.getElementById("logPhotoInput").files[0];
    try {
      if (f) {
        const fd = new FormData();
        fd.append("image", f);
        fd.append("blur_pii", "true");
        photoUrl = (await apiJSON("/api/evidence/upload", { method: "POST", body: fd })).public_url;
      }
      await apiJSON(`/api/issues/${encodeURIComponent(issueId)}/daily-progress`, {
        method: "POST",
        body: {
          progress_percent: Number(document.getElementById("logPercent").value),
          work_completed: document.getElementById("logCompleted").value.trim(),
          next_day_plan: document.getElementById("logNextPlan").value.trim(),
          blockers: document.getElementById("logBlockers").value.trim() || null,
          author_name: firmName(),
          author_role: "Contractor",
          photo_url: photoUrl,
        },
      });
      document.getElementById("dailyLogForm").reset();
      document.getElementById("logPctLabel").textContent = "50%";
      showToast("Daily progress log published.");
      await refreshAll();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("submitSolvedForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const issueId = document.getElementById("solvedIssueSelect").value;
    if (!issueId) return;
    let proofUrl = null;
    const f = document.getElementById("solvedPhotoInput").files[0];
    try {
      if (f) {
        const fd = new FormData();
        fd.append("image", f);
        fd.append("blur_pii", "true");
        proofUrl = (await apiJSON("/api/evidence/upload", { method: "POST", body: fd })).public_url;
      }
      const curIssue = allIssues.find((x) => x.id === issueId);
      if (curIssue && curIssue.status === "Dispatched") {
        await apiJSON(`/api/issues/${encodeURIComponent(issueId)}/transition`, {
          method: "POST",
          body: { target_status: "Acknowledged", actor_name: firmName(), actor_role: "Contractor", note: "Accepted job." },
        });
        await apiJSON(`/api/issues/${encodeURIComponent(issueId)}/transition`, {
          method: "POST",
          body: { target_status: "InProgress", actor_name: firmName(), actor_role: "Contractor", note: "Repairs performed on site." },
        });
      } else if (curIssue && (curIssue.status === "Acknowledged" || curIssue.status === "Escalated")) {
        await apiJSON(`/api/issues/${encodeURIComponent(issueId)}/transition`, {
          method: "POST",
          body: { target_status: "InProgress", actor_name: firmName(), actor_role: "Contractor", note: "Repairs performed on site." },
        });
      }
      await apiJSON(`/api/issues/${encodeURIComponent(issueId)}/transition`, {
        method: "POST",
        body: {
          target_status: "PendingVerification",
          actor_name: firmName(),
          actor_role: "Contractor",
          note: document.getElementById("solvedNote").value.trim(),
          proof_image_url: proofUrl,
        },
      });
      document.getElementById("submitSolvedForm").reset();
      showToast("Submitted for Citizen rating, suggestion & final write-off!");
      await refreshAll();
    } catch (err) {
      showToast(err.message);
    }
  });

  await refreshAll();
}

init();
