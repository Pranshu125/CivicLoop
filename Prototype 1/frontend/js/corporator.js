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
let wardsConfig = [];
let contractorsList = [];
let mapCtrl = null;

function switchTab(tabKey) {
  document.querySelectorAll(".nav-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabKey);
  });
  document.querySelectorAll(".view-section").forEach((s) => {
    s.classList.toggle("active", s.id === `tab-${tabKey}`);
  });
  if (tabKey === "desk" && mapCtrl && mapCtrl.map) {
    setTimeout(() => mapCtrl.map.resize(), 80);
  }
}

async function refreshAll() {
  const [cfg, issRes, conRes, analytics] = await Promise.all([
    apiJSON("/api/config"),
    apiJSON("/api/issues"),
    apiJSON("/api/contractors"),
    apiJSON("/api/analytics"),
  ]);
  wardsConfig = cfg.wards || [];
  allIssues = issRes.issues || [];
  contractorsList = conRes.contractors || [];

  populateWardFilter();
  renderKPIs();
  renderQueue();
  renderContractorsRoster();
  renderAnalytics(analytics);
}

function populateWardFilter() {
  const sel = document.getElementById("mcWardFilter");
  const cur = sel.value;
  sel.innerHTML = `<option value="">All Wards / Jurisdiction</option>` +
    wardsConfig.map((w) => `<option value="${escapeHTML(w.id)}" ${w.id === cur ? "selected" : ""}>${escapeHTML(w.name)}</option>`).join("");
}

function filteredIssues() {
  const wardId = document.getElementById("mcWardFilter").value;
  const st = document.getElementById("mcStatusFilter").value;
  return allIssues.filter((i) => (!wardId || i.ward_id === wardId) && (!st || i.status === st));
}

function renderKPIs() {
  const items = filteredIssues();
  const unassigned = items.filter((i) => !i.assigned_contractor && i.status !== "Resolved").length;
  const active = items.filter((i) => ["Dispatched", "Acknowledged", "InProgress"].includes(i.status)).length;
  const escalated = items.filter((i) => i.status === "Escalated" || i.sla_breached).length;
  const pendingVerify = items.filter((i) => i.status === "PendingVerification").length;
  const resolved = items.filter((i) => i.status === "Resolved").length;

  document.getElementById("mcKpiStrip").innerHTML = [
    { lbl: "Complaints Arrived", num: items.length, color: "var(--apple-blue)" },
    { lbl: "Needs Contractor", num: unassigned, color: "var(--apple-amber)" },
    { lbl: "Active On-Site", num: active, color: "var(--apple-cyan)" },
    { lbl: "Escalated / SLA Risk", num: escalated, color: "var(--apple-red)" },
    { lbl: "Awaiting Citizen Write-Off", num: pendingVerify, color: "#9333ea" },
    { lbl: "Verified Closed", num: resolved, color: "var(--apple-green)" },
  ].map((k) => `
    <div class="kpi-tile">
      <div class="kpi-lbl">${k.lbl}</div>
      <div class="kpi-num" style="color:${k.color};">${k.num}</div>
    </div>
  `).join("");
}

function renderQueue() {
  const list = filteredIssues();
  if (mapCtrl) mapCtrl.setIssues(list);

  const el = document.getElementById("mcQueueList");
  if (!list.length) {
    el.innerHTML = `<div class="empty-state">
      <strong>No complaints match this ward filter.</strong>
      <p style="margin:6px 0 0;font-size:13px;color:var(--text-secondary);">Citizen complaints and linked social posts appear here automatically.</p>
    </div>`;
    return;
  }

  el.innerHTML = list.map((iss) => `
    <div class="glass-card interactive" data-mc-issue="${escapeHTML(iss.id)}" style="cursor:pointer;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;">
        <span class="mono" style="font-weight:700;color:var(--apple-blue);font-size:13px;">${escapeHTML(iss.issue_code)}</span>
        <span class="status-badge st-${escapeHTML(iss.status)}">${escapeHTML(iss.status)}</span>
      </div>
      <div style="font-weight:700;font-size:14px;margin-bottom:4px;">${escapeHTML(iss.title)}</div>
      <div style="font-size:12px;color:var(--text-secondary);">
        Crew: <strong>${escapeHTML(iss.assigned_contractor || "Unassigned")}</strong> &middot; ${iss.report_count} report(s)
      </div>
    </div>
  `).join("");

  el.querySelectorAll("[data-mc-issue]").forEach((card) => {
    card.addEventListener("click", () => {
      const found = allIssues.find((x) => x.id === card.dataset.mcIssue);
      if (found) openIssueDrawer(found);
    });
  });
}

function renderContractorsRoster() {
  document.getElementById("contractorTotalChip").textContent = `${contractorsList.length} registered firm${contractorsList.length === 1 ? "" : "s"}`;
  const box = document.getElementById("contractorRosterList");
  if (!contractorsList.length) {
    box.innerHTML = `<div class="empty-state">
      <strong>No contractors registered yet.</strong>
      <p style="margin:6px 0 0;font-size:13px;color:var(--text-secondary);">Register a contractor on the left, or have a crew sign in via /login &rarr; Contractor.</p>
    </div>`;
    return;
  }

  box.innerHTML = contractorsList.map((c) => `
    <div class="glass-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:16px;">${escapeHTML(c.name)}</strong>
            <span class="mono role-chip">${escapeHTML(c.code)}</span>
            <span class="role-chip" style="background:rgba(20,184,166,0.14);color:var(--apple-teal);">${escapeHTML(c.specialty)}</span>
          </div>
          <div style="font-size:12.5px;color:var(--text-muted);margin-top:4px;">
            ${c.contact_phone ? escapeHTML(c.contact_phone) : "No phone"} &middot; ${c.contact_email ? escapeHTML(c.contact_email) : "No email"}
          </div>
        </div>
        <div style="text-align:right;">
          <div class="mono" style="font-weight:700;font-size:14px;">${c.active_count} active / ${c.resolved_count} closed</div>
          <div style="font-size:11.5px;color:var(--text-muted);">${c.total_assigned} total assigned</div>
        </div>
      </div>

      <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--glass-hairline);">
        <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin-bottom:6px;">WORK GIVEN TO THIS CONTRACTOR:</div>
        ${(c.assigned_issues || []).length ? `
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${c.assigned_issues.map((iss) => `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;background:var(--pill-bg);font-size:13px;">
                <span><strong class="mono">${escapeHTML(iss.issue_code)}</strong> ${escapeHTML(iss.title)}</span>
                <span class="status-badge st-${escapeHTML(iss.status)}">${escapeHTML(iss.status)}</span>
              </div>
            `).join("")}
          </div>
        ` : `<div style="font-size:12.5px;color:var(--text-muted);">No complaints assigned yet. Open any complaint in Ward Desk to allocate work.</div>`}
      </div>
    </div>
  `).join("");
}

function renderAnalytics(data) {
  const s = data.summary || {};
  const rb = data.research_benchmarks || {};
  document.getElementById("mcAnalyticsGrid").innerHTML = `
    <div class="glass-card" style="padding:14px;">
      <div style="font-size:12px;color:var(--text-muted);font-weight:600;">LIVE CONSOLIDATION</div>
      <div style="font-size:15px;font-weight:700;margin-top:4px;">${s.total_master_issues || 0} Master Issues &middot; ${s.total_social_reports || 0} Linked Reports (${s.deduplication_savings_pct || 0}% duplicate tickets saved)</div>
    </div>
    <div class="glass-card" style="padding:14px;">
      <div style="font-size:12px;color:var(--text-muted);font-weight:600;">EQUITY CALIBRATION (Kontokosta &amp; Hong 2021)</div>
      <div style="font-size:14px;margin-top:4px;">Underserved Raw: <strong class="mono">${rb.equity_calibration?.underserved_raw_severity ?? 0}</strong> &rarr; Calibrated Priority: <strong class="mono">${rb.equity_calibration?.underserved_calibrated_priority ?? 0}</strong></div>
    </div>
    <div class="glass-card" style="padding:14px;">
      <div style="font-size:12px;color:var(--text-muted);font-weight:600;">TRUST-WORK &amp; LOOP CLOSURE</div>
      <div style="font-size:14px;margin-top:4px;">Responded: <strong class="mono">${rb.feedback_loop?.responded_pct ?? 0}%</strong> &middot; Daily Crew Updates Logged: <strong class="mono">${rb.trust_work?.daily_progress_updates ?? 0}</strong></div>
    </div>
  `;
}

async function openIssueDrawer(issueSummary, splitMode = false) {
  const detail = (await apiJSON(`/api/issues/${encodeURIComponent(issueSummary.id)}`)).issue;
  document.getElementById("mcDrawerCode").textContent = `${detail.issue_code} — ${detail.status}`;

  const contractorOptions = contractorsList.length
    ? contractorsList.map((c) => {
        const label = `${c.name} (${c.code})`;
        const selected = detail.assigned_contractor === label ? "selected" : "";
        return `<option value="${escapeHTML(label)}" ${selected}>${escapeHTML(label)} — ${escapeHTML(c.specialty)}</option>`;
      }).join("")
    : `<option value="">No registered contractors yet — register in Contractors &amp; Work</option>`;

  const photos = [
    ...(detail.reports || []).filter((r) => r.image_url).map((r) => ({ label: `Citizen Report`, url: r.image_url })),
    ...(detail.daily_progress || []).filter((l) => l.photo_url).map((l) => ({ label: `Crew Day ${l.day_number}`, url: l.photo_url })),
  ];

  document.getElementById("mcDrawerBody").innerHTML = `
    <h2 style="margin:0 0 6px;font-size:20px;">${escapeHTML(detail.title)}</h2>
    <p style="margin:0 0 12px;font-size:13.5px;color:var(--text-secondary);">${escapeHTML(detail.summary)}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
      <span class="role-chip">${escapeHTML(detail.ward_name)}</span>
      <span class="role-chip">${escapeHTML(detail.severity_label)} (Eq: ${detail.equity_calibrated_priority})</span>
      <span class="role-chip">${detail.report_count} report(s)</span>
      <a class="btn btn-glass btn-sm" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${detail.lat},${detail.lon}">Directions</a>
    </div>

    ${photos.length ? `
      <h4 style="margin:10px 0 8px;">${splitMode ? "Side-by-Side Field Photos" : "Evidence Gallery"}</h4>
      <div class="split-photos" style="margin-bottom:14px;">
        ${photos.map((p) => `<div><img class="evidence-thumb" src="${escapeHTML(p.url)}" alt="${escapeHTML(p.label)}" /><div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">${escapeHTML(p.label)}</div></div>`).join("")}
      </div>
    ` : ""}

    <div class="glass-card" style="margin-bottom:14px;">
      <h4 style="margin:0 0 8px;">Assign Contractor &amp; SLA</h4>
      <form id="mcAssignForm" style="display:flex;flex-direction:column;gap:10px;">
        <div>
          <label class="field-label" for="mcContractorSelect">Select Registered Contractor Firm</label>
          <select id="mcContractorSelect" ${contractorsList.length ? "" : "disabled"}>${contractorOptions}</select>
        </div>
        <div class="two-col" style="gap:10px;">
          <div>
            <label class="field-label" for="mcSlaInput">SLA Target (Hours)</label>
            <input id="mcSlaInput" type="number" min="6" max="240" value="${detail.sla_hours}" />
          </div>
          <div>
            <label class="field-label" for="mcAssignNote">Dispatch Instruction</label>
            <input id="mcAssignNote" type="text" placeholder="Optional instruction for crew..." />
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="submit" class="btn btn-primary btn-sm" ${contractorsList.length ? "" : "disabled"}>Assign Contractor Work</button>
          ${detail.status === "ActionPlanReady" ? `<button id="btnDispatch311" type="button" class="btn btn-glass btn-sm">Dispatch Open311 Ticket</button>` : ""}
          ${detail.status === "Dispatched" || detail.status === "ActionPlanReady" ? `<button id="btnAcknowledgeIssue" type="button" class="btn btn-glass btn-sm">Acknowledge on Ward Desk</button>` : ""}
        </div>
      </form>
    </div>

    <h4 style="margin:12px 0 8px;">Contractor Daily Logs (${(detail.daily_progress || []).length})</h4>
    ${(detail.daily_progress || []).length ? detail.daily_progress.map((l) => `
      <div class="glass-card" style="padding:12px;margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted);">
          <span>Day ${l.day_number} &middot; ${escapeHTML(l.author_name)}</span>
          <span class="mono" style="font-weight:700;">${l.progress_percent}%</span>
        </div>
        <div style="font-size:13px;margin-top:4px;">${escapeHTML(l.work_completed)}</div>
      </div>
    `).join("") : `<p style="font-size:13px;color:var(--text-muted);">No crew progress logs submitted yet.</p>`}
  `;

  document.getElementById("mcAssignForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const cname = document.getElementById("mcContractorSelect").value;
    if (!cname) return;
    try {
      await apiJSON(`/api/issues/${encodeURIComponent(detail.id)}/assign`, {
        method: "POST",
        body: {
          contractor_name: cname,
          sla_hours: Number(document.getElementById("mcSlaInput").value) || detail.sla_hours,
          note: document.getElementById("mcAssignNote").value.trim() || null,
        },
      });
      showToast(`Assigned ${detail.issue_code} to ${cname}`);
      document.getElementById("mcDrawerBackdrop").classList.remove("open");
      await refreshAll();
    } catch (err) {
      showToast(err.message);
    }
  });

  const dispBtn = document.getElementById("btnDispatch311");
  if (dispBtn) {
    dispBtn.addEventListener("click", async () => {
      try {
        await apiJSON(`/api/issues/${encodeURIComponent(detail.id)}/dispatch`, { method: "POST" });
        showToast(`Dispatched Open311 ticket for ${detail.issue_code}`);
        await refreshAll();
        openIssueDrawer(detail);
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  const ackBtn = document.getElementById("btnAcknowledgeIssue");
  if (ackBtn) {
    ackBtn.addEventListener("click", async () => {
      try {
        if (detail.status === "ActionPlanReady") {
          await apiJSON(`/api/issues/${encodeURIComponent(detail.id)}/dispatch`, { method: "POST" });
        }
        await apiJSON(`/api/issues/${encodeURIComponent(detail.id)}/transition`, {
          method: "POST",
          body: {
            target_status: "Acknowledged",
            actor_name: authState.session.display_name,
            actor_role: "Municipal Corporator",
            note: "Verified & acknowledged by Ward Corporator Desk.",
          },
        });
        showToast(`Acknowledged ${detail.issue_code}`);
        await refreshAll();
        openIssueDrawer(detail);
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  document.getElementById("mcDrawerBackdrop").classList.add("open");
}

async function init() {
  authState = await requireRoleSession("Municipal Corporator");
  if (!authState) return;
  document.getElementById("mcIdentityPill").textContent = `${authState.session.display_name} (${authState.session.department_or_ward})`;

  mapCtrl = new SpatialGlassMap({
    containerId: "mcMapCanvas",
    stageId: "mcMapStage",
    onSelectIssue: (iss) => openIssueDrawer(iss, false),
    onInspectIssue: (iss, split) => openIssueDrawer(iss, split),
  });
  mapCtrl.bindContextMenuActions();

  document.querySelectorAll(".nav-pill").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.getElementById("mcWardFilter").addEventListener("change", () => { renderKPIs(); renderQueue(); });
  document.getElementById("mcStatusFilter").addEventListener("change", () => { renderKPIs(); renderQueue(); });
  document.getElementById("btnToggle3D").addEventListener("click", () => mapCtrl.toggle3DPitch());
  document.getElementById("btnMapFullscreen").addEventListener("click", () => mapCtrl.toggleFullscreen());
  document.getElementById("btnRefreshMc").addEventListener("click", refreshAll);
  document.getElementById("btnCloseMcDrawer").addEventListener("click", () => {
    document.getElementById("mcDrawerBackdrop").classList.remove("open");
  });
  document.getElementById("mcDrawerBackdrop").addEventListener("click", (ev) => {
    if (ev.target.id === "mcDrawerBackdrop") document.getElementById("mcDrawerBackdrop").classList.remove("open");
  });
  document.getElementById("themeQuickBtn").addEventListener("click", () => toggleAndSaveTheme(true));
  document.getElementById("signOutBtn").addEventListener("click", logoutToLogin);

  document.getElementById("registerContractorForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      await apiJSON("/api/contractors", {
        method: "POST",
        body: {
          name: document.getElementById("contrName").value.trim(),
          code: document.getElementById("contrCode").value.trim() || null,
          specialty: document.getElementById("contrSpecialty").value,
          ward_ids: wardsConfig.map((w) => w.id),
          contact_phone: document.getElementById("contrPhone").value.trim(),
          contact_email: document.getElementById("contrEmail").value.trim(),
        },
      });
      document.getElementById("registerContractorForm").reset();
      showToast("Contractor firm registered in SQLite.");
      await refreshAll();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("btnRunMcAi").addEventListener("click", async () => {
    const out = document.getElementById("mcAiOutput");
    out.textContent = "Generating municipal brief...";
    try {
      const ai = await apiJSON("/api/ai/copilot", {
        method: "POST",
        body: {
          role: "Municipal Corporator",
          prompt: document.getElementById("mcAiPrompt").value.trim() || "Summarize ward workload and contractor allocation priorities.",
          use_ollama: Boolean(authState?.profile?.use_ollama_ai ?? true),
        },
      });
      out.innerHTML = `
        <strong>${escapeHTML(ai.headline)}</strong>
        <p style="margin:6px 0;font-size:13.5px;">${escapeHTML(ai.summary)}</p>
        <ul style="margin:6px 0;padding-left:18px;font-size:13px;">
          ${(ai.recommendations || []).map((r) => `<li>${escapeHTML(r)}</li>`).join("")}
        </ul>
        <span class="role-chip">${escapeHTML(ai.engine_used)}</span>
      `;
    } catch (err) {
      out.textContent = err.message;
    }
  });

  await refreshAll();
}

init();
