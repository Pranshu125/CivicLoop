import { svgIcon, renderBulletChartSvg, renderWaffleChartSvg, renderSlaGaugeSvg } from "./charts.js";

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

function renderPublicHero({ container, allIssues, issues, daily, wards, esc, helpers }) {
  const prevQuery = container.querySelector("#heroCitizenQuery")?.value || "";
  const prevWard = container.querySelector("#heroCitizenWard")?.value || "All";

  const pool = allIssues && allIssues.length ? allIssues : issues || [];
  const pendingVerify = pool.filter((iss) => iss.status === "PendingVerification");

  const wardOpts = (wards || [])
    .map(
      (w) =>
        `<option value="${esc(w.id)}" ${prevWard === w.id ? "selected" : ""}>${esc(w.name)}</option>`
    )
    .join("");

  const pendingCardsHtml = pendingVerify.length
    ? pendingVerify
        .slice(0, 3)
        .map(
          (iss) => `
      <article class="spotlight-card">
        <div class="badge-row" style="margin-bottom:2px;">
          <span class="pill pill-amber">Needs Citizen Write-Off</span>
          <span class="pill pill-navy">${esc(iss.issue_code)}</span>
        </div>
        <div style="font-weight:800;font-size:0.9rem;color:#0F2942;">${esc(iss.title)}</div>
        <div style="font-size:0.78rem;color:#475569;">
          ${esc(iss.landmark)} &bull; ${esc(iss.ward_name || iss.ward_id)} &bull; <strong class="mono-metric">${Number(iss.latest_progress_percent ?? 95)}%</strong> reported
        </div>
        <div style="margin-top:auto;padding-top:4px;">
          <button type="button" class="btn btn-saffron btn-sm" data-jump-verify="${esc(iss.id)}">
            ${svgIcon("check", 15)}
            <span>Verify &amp; Write Off Fix</span>
          </button>
        </div>
      </article>`
        )
        .join("")
    : `
      <article class="spotlight-card" style="border-left-color:#0369A1;">
        <div class="badge-row" style="margin-bottom:2px;">
          <span class="pill pill-cobalt">Community Watch Active</span>
        </div>
        <div style="font-weight:800;font-size:0.9rem;color:#0F2942;">No Fixes Awaiting Write-Off Right Now</div>
        <div style="font-size:0.78rem;color:#475569;">
          Once a field crew finishes repairs and submits after-repair photos, nearby residents within 500m can rate and close the ticket here.
        </div>
      </article>`;

  const todayCount = Number(daily?.today_updates_count ?? 0);
  const avgPct = Number(daily?.avg_reported_progress_pct ?? 0);

  container.innerHTML = `
    <div class="irctc-search-card">
      <div class="irctc-card-head">
        <div>
          <div class="hero-eyebrow">${svgIcon("shield", 15)}<span>Citizen Public Site &bull; Verified Grievance Tracker</span></div>
          <h1 class="hero-title" id="roleHeroTitle">Report Local Problems &amp; Close Solved Repairs With Proof</h1>
          <p class="hero-subtitle">
            File neighborhood hazards with our Anonymous Identity Shield, inspect duplicate clusters before submitting, track daily crew completion %, and write off solved repairs with mandatory rating &amp; proof photo.
          </p>
        </div>
        <div class="hero-head-actions">
          <button type="button" id="heroOpenCaptureBtn" class="btn btn-emerald btn-sm">
            ${svgIcon("pin", 15)}
            <span>Open Map Report Form</span>
          </button>
          <button type="button" id="heroOpenCopilotBtn" class="btn btn-dark-outline btn-sm">
            ${svgIcon("sparkles", 15)}
            <span>Ask AI Copilot</span>
          </button>
        </div>
      </div>

      <div class="irctc-card-body">
        <form class="irctc-search-grid" id="heroCitizenComposeForm">
          <div class="form-field" style="margin-bottom:0;">
            <label for="heroCitizenQuery">Describe Issue or Paste Post</label>
            <input type="text" id="heroCitizenQuery" value="${esc(prevQuery)}" placeholder="e.g., Flooded pothole near Metro Pillar 42..." />
          </div>
          <div class="form-field" style="margin-bottom:0;">
            <label for="heroCitizenWard">Ward / Zone Filter</label>
            <select id="heroCitizenWard">
              <option value="All">All Wards</option>
              ${wardOpts}
            </select>
          </div>
          <button type="submit" id="heroAnalyzeReportBtn" class="btn btn-saffron hero-cta">
            ${svgIcon("sparkles", 17)}
            <span>Analyze with AI &amp; File</span>
          </button>
        </form>

        <div class="spotlight-strip" aria-label="Citizen Action Spotlight">
          ${pendingCardsHtml}
          <article class="spotlight-card" style="border-left-color:#047857;">
            <div class="badge-row" style="margin-bottom:2px;">
              <span class="pill pill-emerald">Recent Daily Progress</span>
              <span class="pill pill-slate mono-metric">${todayCount} Today</span>
            </div>
            <div style="font-weight:800;font-size:0.9rem;color:#0F2942;">Live Field Accountability Across Wards</div>
            <div style="font-size:0.78rem;color:#475569;">
              <strong>${todayCount}</strong> contractor log(s) posted today &bull; Mean reported site progress: <strong class="mono-metric">${avgPct}%</strong>.
            </div>
            <div class="bar-track" style="margin-top:2px;">
              <div class="bar-fill" style="width:${Math.max(0, Math.min(100, avgPct))}%;background:linear-gradient(90deg,#0369A1,#059669);"></div>
            </div>
            <div style="margin-top:auto;padding-top:4px;">
              <button type="button" class="btn btn-outline btn-sm" data-open-daily-view="true">
                ${svgIcon("clipboard", 15)}
                <span>View Daily Logs</span>
              </button>
            </div>
          </article>
        </div>
      </div>
    </div>
  `;

  container.querySelector("#heroOpenCaptureBtn")?.addEventListener("click", () => {
    helpers?.onOpenCapture?.();
  });
  container.querySelector("#heroOpenCopilotBtn")?.addEventListener("click", () => {
    helpers?.onOpenCopilot?.();
  });
  container.querySelector("#heroCitizenComposeForm")?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const caption = container.querySelector("#heroCitizenQuery")?.value.trim() || "";
    const wardId = container.querySelector("#heroCitizenWard")?.value || "All";
    helpers?.onAnalyzeDraft?.(caption, wardId);
  });
  container.querySelectorAll("[data-jump-verify]").forEach((btn) => {
    btn.addEventListener("click", () => {
      helpers?.onJumpToVerify?.(btn.dataset.jumpVerify);
    });
  });
  container.querySelector("[data-open-daily-view]")?.addEventListener("click", () => {
    helpers?.onOpenDailyView?.();
  });
}

function renderMcHero({ container, allIssues, issues, analytics, esc, helpers }) {
  const pool = allIssues && allIssues.length ? allIssues : issues || [];
  const activeIssues = pool.filter((iss) => iss.status !== "Resolved");
  const totalActive = activeIssues.length;
  const breachedOrEscalated = activeIssues.filter(
    (iss) => iss.sla_breached || iss.status === "Escalated"
  ).length;
  const onTime = Math.max(0, totalActive - breachedOrEscalated);
  const slaHealthPct = totalActive > 0 ? Math.round((onTime / totalActive) * 100) : 100;

  const dedupPct = Number(analytics?.summary?.deduplication_savings_pct ?? 0);
  const dupPrevented = Number(analytics?.summary?.duplicates_prevented ?? 0);

  const resolvedCnt = pool.filter((i) => i.status === "Resolved").length;
  const activeStageCnt = pool.filter((i) =>
    ["InProgress", "Acknowledged", "Dispatched", "ActionPlanReady", "Reopened"].includes(i.status)
  ).length;
  const pendingCnt = pool.filter((i) => i.status === "PendingVerification").length;
  const escalatedCnt = pool.filter((i) => i.status === "Escalated").length;

  const priorityList = (activeIssues.length ? activeIssues : pool)
    .slice()
    .sort((a, b) => {
      const escA = a.status === "Escalated" ? 0 : 1;
      const escB = b.status === "Escalated" ? 0 : 1;
      if (escA !== escB) return escA - escB;
      return Number(b.equity_calibrated_priority || 0) - Number(a.equity_calibrated_priority || 0);
    })
    .slice(0, 6);

  const matrixRowsHtml = priorityList.length
    ? priorityList
        .map(
          (iss) => `
      <tr>
        <td><span class="pill pill-navy">${esc(iss.issue_code)}</span></td>
        <td>
          <strong>${esc(iss.title)}</strong>
          <div style="font-size:0.74rem;color:#475569;">${esc(iss.ward_name || iss.ward_id)} &bull; Eq <span class="mono-metric">${Number(iss.equity_calibrated_priority || 0).toFixed(2)}</span></div>
        </td>
        <td>${esc(iss.assigned_contractor || "Unassigned")}</td>
        <td class="mono-metric">
          ${Number(iss.sla_hours || 48)}h
          ${iss.sla_breached || iss.status === "Escalated" ? '<span class="pill pill-coral" style="margin-left:4px;">Overdue</span>' : ""}
        </td>
        <td><span class="pill ${statusPillClass(iss.status)}">${esc(iss.status)}</span></td>
        <td>
          <button type="button" class="btn btn-cobalt btn-sm" data-mc-select="${esc(iss.id)}">Inspect &amp; Assign</button>
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="6" style="text-align:center;color:#475569;">No active civic grievances in queue.</td></tr>`;

  container.innerHTML = `
    <div class="mc-matrix-card">
      <div class="irctc-card-head">
        <div>
          <div class="hero-eyebrow">${svgIcon("sliders", 15)}<span>Municipal Corporator Governance &bull; Open311 Control</span></div>
          <h1 class="hero-title" id="roleHeroTitle">Municipal Corporator Ward Governance &amp; Open311 Command</h1>
          <p class="hero-subtitle">
            Monitor active ward SLA health, review deduplication &amp; socio-spatial equity telemetry, assign empaneled field contractors, and escalate overdue dispatches.
          </p>
        </div>
        <div class="hero-head-actions">
          <button type="button" id="heroSlaWatchBtn" class="btn btn-saffron btn-sm">
            ${svgIcon("alert", 15)}
            <span>Run SLA Watchdog</span>
          </button>
          <button type="button" id="heroOpenCopilotBtn" class="btn btn-dark-outline btn-sm">
            ${svgIcon("sparkles", 15)}
            <span>Ask AI Dispatch Advisor</span>
          </button>
        </div>
      </div>

      <div class="irctc-card-body">
        <div class="mc-telemetry-grid">
          <div class="chart-card">
            ${renderSlaGaugeSvg({
              pct: slaHealthPct,
              label: "SLA On-Time Health",
              sublabel: `${onTime} of ${totalActive} active within SLA`,
            })}
          </div>
          <div class="chart-card">
            ${renderBulletChartSvg({
              title: "Deduplication Efficiency",
              value: dedupPct,
              target: 70,
              max: 100,
              unit: "%",
              statusText: `${dupPrevented} noisy duplicates merged`,
            })}
          </div>
          <div class="chart-card">
            ${renderWaffleChartSvg({
              title: "Queue Mix by Stage",
              segments: [
                { label: "Resolved", count: resolvedCnt, color: "#059669" },
                { label: "In Progress & Ack", count: activeStageCnt, color: "#0369A1" },
                { label: "Pending Verify", count: pendingCnt, color: "#B45309" },
                { label: "Escalated", count: escalatedCnt, color: "#DC2626" },
              ],
            })}
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <h2 style="margin:0;font-size:0.98rem;color:#0F2942;">Ward &amp; Contractor Load Matrix</h2>
          <span class="pill pill-cobalt">Prioritized by Escalated &amp; Equity Score</span>
        </div>

        <div class="table-scroll-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Issue &amp; Ward</th>
                <th>Assigned Contractor</th>
                <th>SLA</th>
                <th>Status</th>
                <th>Quick Action</th>
              </tr>
            </thead>
            <tbody>${matrixRowsHtml}</tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.querySelector("#heroSlaWatchBtn")?.addEventListener("click", () => {
    helpers?.onRunSlaWatchdog?.();
  });
  container.querySelector("#heroOpenCopilotBtn")?.addEventListener("click", () => {
    helpers?.onOpenCopilot?.();
  });
  container.querySelectorAll("[data-mc-select]").forEach((btn) => {
    btn.addEventListener("click", () => {
      helpers?.onMcInspectAndAssign?.(btn.dataset.mcSelect);
    });
  });
}

function renderContractorHero({ container, session, allIssues, issues, myCrewOnly, esc, helpers }) {
  const crewDisplay = session?.display_name || "MetroRoads Infra Crew #B";
  const pool = allIssues && allIssues.length ? allIssues : issues || [];
  const activePool = pool.filter((iss) => iss.status !== "Resolved");
  const baseOrders = activePool.length ? activePool : pool;
  const deckOrders = myCrewOnly
    ? baseOrders.filter((iss) => matchesContractorCrew(iss, session))
    : baseOrders;

  const cardsHtml = deckOrders.length
    ? deckOrders
        .map((iss) => {
          const pct = Math.max(0, Math.min(100, Number(iss.latest_progress_percent ?? 20)));
          return `
        <article class="work-order-card">
          <div class="badge-row" style="margin-bottom:0;">
            <span class="pill pill-navy">${esc(iss.issue_code)}</span>
            <span class="pill ${statusPillClass(iss.status)}">${esc(iss.status)}</span>
            <span class="pill pill-amber mono-metric">${pct}% Done</span>
          </div>
          <div style="font-weight:800;font-size:0.95rem;color:#0F2942;line-height:1.3;">${esc(iss.title)}</div>
          <div style="font-size:0.79rem;color:#334155;">
            <div><strong>Location:</strong> ${esc(iss.ward_name || iss.ward_id)} &bull; ${esc(iss.landmark)}</div>
            <div style="margin-top:2px;"><strong>GPS:</strong> <code>${Number(iss.lat).toFixed(4)}, ${Number(iss.lon).toFixed(4)}</code></div>
            <div style="margin-top:2px;"><strong>Assigned:</strong> ${esc(iss.assigned_contractor || "Pending Crew")}</div>
          </div>
          <div>
            <div style="display:flex;justify-content:space-between;font-size:0.74rem;font-weight:700;color:#0F2942;">
              <span>Reported Field Progress</span>
              <span class="mono-metric">${pct}%</span>
            </div>
            <div class="bar-track">
              <div class="bar-fill" style="width:${pct}%;background:linear-gradient(90deg,#0369A1,#059669);"></div>
            </div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:auto;padding-top:4px;">
            <button type="button" class="btn btn-outline btn-sm" data-crew-directions="${esc(iss.id)}">
              ${svgIcon("compass", 14)}
              <span>Directions</span>
            </button>
            <button type="button" class="btn btn-outline btn-sm" data-crew-split="${esc(iss.id)}">
              ${svgIcon("map", 14)}
              <span>Site Map + Photos</span>
            </button>
            <button type="button" class="btn btn-amber btn-sm" data-crew-log="${esc(iss.id)}">
              ${svgIcon("clipboard", 14)}
              <span>Open &amp; Log Progress</span>
            </button>
          </div>
        </article>`;
        })
        .join("")
    : `
      <div class="work-order-card" style="grid-column:1 / -1;">
        <strong style="color:#0F2942;">No active work orders assigned to ${esc(crewDisplay)}</strong>
        <p style="margin:0;font-size:0.84rem;color:#475569;">Turn off My Crew Filter to inspect all municipal ward work orders in progress.</p>
        <div>
          <button type="button" class="btn btn-outline btn-sm" id="heroResetCrewFilterBtn">Show All Work Orders</button>
        </div>
      </div>`;

  container.innerHTML = `
    <div class="mc-matrix-card">
      <div class="irctc-card-head">
        <div>
          <div class="hero-eyebrow">${svgIcon("truck", 15)}<span>Contractor Field Operations Site &bull; Daily Accountability</span></div>
          <h1 class="hero-title" id="roleHeroTitle">Contractor Field Dispatch Deck &mdash; ${esc(crewDisplay)}</h1>
          <p class="hero-subtitle">
            Review dispatched work orders, navigate directly to 3D repair coordinates, inspect site evidence photos, and publish daily completion logs before citizen verification.
          </p>
        </div>
        <div class="hero-head-actions">
          <button type="button" id="heroToggleCrewBtn" class="btn btn-dark-outline btn-sm" aria-pressed="${myCrewOnly ? "true" : "false"}">
            ${svgIcon("users", 15)}
            <span>My Crew Filter: ${myCrewOnly ? "ON" : "OFF"}</span>
          </button>
          <button type="button" id="heroOpenCopilotBtn" class="btn btn-saffron btn-sm">
            ${svgIcon("sparkles", 15)}
            <span>AI Draft Daily Log</span>
          </button>
        </div>
      </div>

      <div class="irctc-card-body">
        <div class="contractor-deck-grid">
          ${cardsHtml}
        </div>
      </div>
    </div>
  `;

  container.querySelector("#heroToggleCrewBtn")?.addEventListener("click", () => {
    helpers?.onToggleMyCrew?.();
  });
  container.querySelector("#heroResetCrewFilterBtn")?.addEventListener("click", () => {
    helpers?.onToggleMyCrew?.();
  });
  container.querySelector("#heroOpenCopilotBtn")?.addEventListener("click", () => {
    helpers?.onOpenCopilot?.();
  });
  container.querySelectorAll("[data-crew-directions]").forEach((btn) => {
    btn.addEventListener("click", () => {
      helpers?.onCrewDirections?.(btn.dataset.crewDirections);
    });
  });
  container.querySelectorAll("[data-crew-split]").forEach((btn) => {
    btn.addEventListener("click", () => {
      helpers?.onCrewSplitView?.(btn.dataset.crewSplit);
    });
  });
  container.querySelectorAll("[data-crew-log]").forEach((btn) => {
    btn.addEventListener("click", () => {
      helpers?.onCrewOpenDailyLog?.(btn.dataset.crewLog);
    });
  });
}

/**
 * Render the role-specific above-the-fold workbench inside #roleHeroStage.
 */
export function renderRoleHeroStage({
  container,
  role,
  session,
  issues,
  allIssues,
  analytics,
  daily,
  contractors,
  wards,
  myCrewOnly,
  esc,
  helpers,
} = {}) {
  const host = container || document.getElementById("roleHeroStage");
  if (!host) return;
  const safeEsc =
    typeof esc === "function"
      ? esc
      : (v) =>
          String(v ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");

  if (role === "Municipal Corporator") {
    renderMcHero({
      container: host,
      allIssues,
      issues,
      analytics,
      contractors,
      esc: safeEsc,
      helpers,
    });
    return;
  }

  if (role === "Contractor") {
    renderContractorHero({
      container: host,
      session,
      allIssues,
      issues,
      myCrewOnly: Boolean(myCrewOnly),
      esc: safeEsc,
      helpers,
    });
    return;
  }

  renderPublicHero({
    container: host,
    allIssues,
    issues,
    daily,
    wards,
    esc: safeEsc,
    helpers,
  });
}
