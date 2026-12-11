import {
  apiJSON,
  applyTheme,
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
let mapCtrl = null;
let selectedWriteOffRating = 5;

function switchTab(tabKey) {
  document.querySelectorAll(".nav-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabKey);
  });
  document.querySelectorAll(".view-section").forEach((s) => {
    s.classList.toggle("active", s.id === `tab-${tabKey}`);
  });
  if (tabKey === "explore" && mapCtrl && mapCtrl.map) {
    setTimeout(() => mapCtrl.map.resize(), 80);
  }
}

async function loadConfigAndIssues() {
  const [cfg, res] = await Promise.all([apiJSON("/api/config"), apiJSON("/api/issues")]);
  wardsConfig = cfg.wards || [];
  allIssues = res.issues || [];
  populateWardSelect();
  renderExploreList();
  renderMyComplaints();
  if (mapCtrl) mapCtrl.setIssues(allIssues);
}

function populateWardSelect() {
  const sel = document.getElementById("profHomeWard");
  const cur = (authState?.profile?.home_ward) || "";
  sel.innerHTML = `<option value="">Select primary ward...</option>` +
    wardsConfig.map((w) => `<option value="${escapeHTML(w.id)}" ${w.id === cur ? "selected" : ""}>${escapeHTML(w.name)}</option>`).join("");
}

function renderExploreList() {
  const q = (document.getElementById("exploreSearchInput").value || "").trim().toLowerCase();
  const filtered = allIssues.filter((i) =>
    !q ||
    i.issue_code.toLowerCase().includes(q) ||
    i.title.toLowerCase().includes(q) ||
    i.landmark.toLowerCase().includes(q) ||
    i.ward_name.toLowerCase().includes(q)
  );
  document.getElementById("exploreCountPill").textContent = `${filtered.length} issue${filtered.length === 1 ? "" : "s"}`;

  const container = document.getElementById("exploreIssueList");
  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state">
      <strong>No complaints reported yet.</strong>
      <p style="margin:6px 0 12px;font-size:13px;color:var(--text-secondary);">Start cleanly by pinning a real street problem or linking a social media post.</p>
      <button type="button" class="btn btn-primary btn-sm" id="btnEmptyAdd">+ Add First Complaint</button>
    </div>`;
    const btn = document.getElementById("btnEmptyAdd");
    if (btn) btn.addEventListener("click", () => switchTab("add"));
    return;
  }

  container.className = "feed-list";
  container.innerHTML = filtered.map((issue) => `
    <div class="feed-row" data-open-issue="${escapeHTML(issue.id)}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;">
        <span class="mono" style="font-weight:700;font-size:13px;color:var(--apple-blue);">${escapeHTML(issue.issue_code)}</span>
        <span class="status-badge st-${escapeHTML(issue.status)}">${escapeHTML(issue.status)}</span>
      </div>
      <div style="font-weight:600;font-size:14px;line-height:1.35;margin-bottom:3px;">${escapeHTML(issue.title)}</div>
      <div style="font-size:12px;color:var(--text-muted);">${escapeHTML(issue.landmark)} &middot; ${issue.report_count} report(s)</div>
    </div>
  `).join("");

  container.querySelectorAll("[data-open-issue]").forEach((card) => {
    card.addEventListener("click", () => {
      const found = allIssues.find((x) => x.id === card.dataset.openIssue);
      if (found) openIssueDrawer(found);
    });
  });
}

function renderMyComplaints() {
  const container = document.getElementById("myComplaintsGrid");
  if (!allIssues.length) {
    container.innerHTML = `<div class="empty-state">
      <strong>No complaints tracked yet.</strong>
      <p style="margin:6px 0 0;font-size:13px;color:var(--text-secondary);">Once you submit a complaint or link a social media post, daily contractor updates &amp; write-off actions appear here.</p>
    </div>`;
    return;
  }

  container.innerHTML = allIssues.map((issue) => {
    const logs = issue.daily_progress || [];
    const latest = logs[logs.length - 1];
    const contractorLabel = issue.assigned_contractor || "Pending MC assignment";
    return `
      <div class="glass-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
              <span class="mono" style="font-weight:700;color:var(--apple-blue);">${escapeHTML(issue.issue_code)}</span>
              <span class="status-badge st-${escapeHTML(issue.status)}">${escapeHTML(issue.status)}</span>
              <span style="font-size:12px;color:var(--text-muted);">${escapeHTML(issue.ward_name)}</span>
            </div>
            <h3 style="margin:0;font-size:16px;">${escapeHTML(issue.title)}</h3>
            <p style="margin:4px 0 0;font-size:13px;color:var(--text-secondary);">Assigned Crew: <strong>${escapeHTML(contractorLabel)}</strong></p>
          </div>
          <button type="button" class="btn ${issue.status === "PendingVerification" ? "btn-emerald" : "btn-glass"} btn-sm" data-inspect-id="${escapeHTML(issue.id)}">
            ${issue.status === "PendingVerification" ? "Write Off &amp; Rate Fix" : "View Daily Progress"}
          </button>
        </div>
        ${latest ? `
          <div style="margin-top:12px;padding:12px;border-radius:12px;background:var(--pill-bg);font-size:13px;">
            <strong>Day ${latest.day_number} (${latest.progress_percent}%):</strong> ${escapeHTML(latest.work_completed)}
          </div>
        ` : `<div style="margin-top:10px;font-size:12.5px;color:var(--text-muted);">No daily crew logs posted yet.</div>`}
      </div>
    `;
  }).join("");

  container.querySelectorAll("[data-inspect-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const found = allIssues.find((x) => x.id === btn.dataset.inspectId);
      if (found) openIssueDrawer(found);
    });
  });
}

async function openIssueDrawer(issueSummary, splitMode = false) {
  const detail = (await apiJSON(`/api/issues/${encodeURIComponent(issueSummary.id)}`)).issue;
  document.getElementById("drawerIssueCode").textContent = `${detail.issue_code} — ${detail.status}`;
  const reports = detail.reports || [];
  const logs = detail.daily_progress || [];
  const verifications = detail.verifications || [];

  const photos = [
    ...reports.filter((r) => r.image_url).map((r) => ({ label: `Citizen Report (${r.author_handle})`, url: r.image_url })),
    ...logs.filter((l) => l.photo_url).map((l) => ({ label: `Crew Day ${l.day_number} (${l.progress_percent}%)`, url: l.photo_url })),
    ...verifications.filter((v) => v.proof_image_url).map((v) => ({ label: "Verified Solved Proof", url: v.proof_image_url })),
  ];

  const writeOffSection = detail.status === "PendingVerification" ? `
    <div class="glass-card" style="margin-top:16px;border-color:rgba(34,197,94,0.45);">
      <h4 style="margin:0 0 6px;color:var(--apple-green);">Citizen Final Write-Off Required</h4>
      <p style="margin:0 0 12px;font-size:13px;color:var(--text-secondary);">Contractor marked this issue solved. Rate the repair quality, add a suggestion, and upload an after-fix photo to permanently close it.</p>
      <form id="writeOffForm" style="display:flex;flex-direction:column;gap:10px;">
        <div>
          <label class="field-label">Repair Rating (1–5 Stars)</label>
          <div class="star-row" id="writeOffStars">
            ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn ${n <= selectedWriteOffRating ? "lit" : ""}" data-star="${n}" aria-label="${n} stars"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.9 6.3 6.9.8-5.1 4.8 1.4 6.8L12 17.4 5.9 20.7l1.4-6.8L2.2 9.1l6.9-.8L12 2z"/></svg></button>`).join("")}
          </div>
        </div>
        <div>
          <label class="field-label" for="writeOffSuggestion">Citizen Suggestion / Feedback</label>
          <textarea id="writeOffSuggestion" placeholder="Share durability suggestions or drainage/safety remarks..." required></textarea>
        </div>
        <div>
          <label class="field-label" for="writeOffPhoto">Upload Final Solved Photo</label>
          <input id="writeOffPhoto" type="file" accept="image/*" required />
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="submit" class="btn btn-emerald">Confirm Solved &amp; Write Off</button>
          <button id="btnFlagIncomplete" type="button" class="btn btn-glass">Report Incomplete Work</button>
        </div>
      </form>
    </div>
  ` : "";

  document.getElementById("drawerBody").innerHTML = `
    <h2 style="margin:0 0 6px;font-size:20px;">${escapeHTML(detail.title)}</h2>
    <p style="margin:0 0 12px;font-size:13.5px;color:var(--text-secondary);">${escapeHTML(detail.summary)}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
      <span class="role-chip">${escapeHTML(detail.ward_name)}</span>
      <span class="role-chip">${escapeHTML(detail.category)}</span>
      <span class="role-chip">${escapeHTML(detail.assigned_contractor || "Unassigned")}</span>
      <a class="btn btn-glass btn-sm" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${detail.lat},${detail.lon}">Directions</a>
    </div>

    ${photos.length ? `
      <h4 style="margin:12px 0 8px;">${splitMode ? "Side-by-Side Before &amp; Crew Evidence Photos" : "Uploaded Evidence Photos"}</h4>
      <div class="split-photos">
        ${photos.map((p) => `<div><img class="evidence-thumb" src="${escapeHTML(p.url)}" alt="${escapeHTML(p.label)}" /><div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">${escapeHTML(p.label)}</div></div>`).join("")}
      </div>
    ` : ""}

    <h4 style="margin:16px 0 8px;">Daily Progress Timeline (${logs.length})</h4>
    ${logs.length ? logs.map((l) => `
      <div class="glass-card" style="padding:12px;margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted);margin-bottom:4px;">
          <span>Day ${l.day_number} &middot; ${escapeHTML(l.author_name)}</span>
          <span class="mono" style="font-weight:700;">${l.progress_percent}%</span>
        </div>
        <div style="font-size:13.5px;">${escapeHTML(l.work_completed)}</div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:4px;">Next: ${escapeHTML(l.next_day_plan)}</div>
      </div>
    `).join("") : `<p style="font-size:13px;color:var(--text-muted);">Awaiting crew updates.</p>`}

    ${writeOffSection}
  `;

  if (detail.status === "PendingVerification") {
    document.querySelectorAll("#writeOffStars .star-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedWriteOffRating = Number(btn.dataset.star);
        document.querySelectorAll("#writeOffStars .star-btn").forEach((s) => {
          s.classList.toggle("lit", Number(s.dataset.star) <= selectedWriteOffRating);
        });
      });
    });

    document.getElementById("writeOffForm").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const suggestion = document.getElementById("writeOffSuggestion").value.trim();
      const file = document.getElementById("writeOffPhoto").files[0];
      if (!file) {
        showToast("Please upload the solved photo first.");
        return;
      }
      try {
        const fd = new FormData();
        fd.append("image", file);
        fd.append("blur_pii", String(authState?.profile?.default_face_blur ?? true));
        const up = await apiJSON("/api/evidence/upload", { method: "POST", body: fd });
        await apiJSON(`/api/issues/${encodeURIComponent(detail.id)}/verify`, {
          method: "POST",
          body: {
            verdict: "confirmed",
            verifier_name: authState.session.display_name,
            keep_private: Boolean(authState.session.keep_private),
            rating: selectedWriteOffRating,
            suggestion,
            within_geofence_meters: 30,
            proof_image_url: up.public_url,
          },
        });
        showToast(`${detail.issue_code} verified & written off!`);
        closeDrawer();
        await loadConfigAndIssues();
      } catch (err) {
        showToast(err.message);
      }
    });

    document.getElementById("btnFlagIncomplete").addEventListener("click", async () => {
      const suggestion = document.getElementById("writeOffSuggestion").value.trim() || "Work still incomplete at site.";
      try {
        await apiJSON(`/api/issues/${encodeURIComponent(detail.id)}/verify`, {
          method: "POST",
          body: {
            verdict: "incomplete",
            verifier_name: authState.session.display_name,
            keep_private: Boolean(authState.session.keep_private),
            suggestion,
            comment: suggestion,
            within_geofence_meters: 30,
          },
        });
        showToast("Returned to crew as incomplete.");
        closeDrawer();
        await loadConfigAndIssues();
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  document.getElementById("citizenDrawerBackdrop").classList.add("open");
}

function closeDrawer() {
  document.getElementById("citizenDrawerBackdrop").classList.remove("open");
}

async function applyLocationChoice(lat, lon, labelText) {
  document.getElementById("compLat").value = Number(lat).toFixed(6);
  document.getElementById("compLon").value = Number(lon).toFixed(6);
  document.getElementById("selectedLocationLabel").textContent = labelText || `${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}`;
  if (mapCtrl) mapCtrl.setDraftPin(Number(lat), Number(lon));
}

async function setupForms() {
  document.getElementById("btnDetectGps").addEventListener("click", () => {
    if (!navigator.geolocation) {
      showToast("Geolocation is unavailable in this browser.");
      return;
    }
    showToast("Detecting GPS coordinates...");
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      try {
        const rev = await apiJSON(`/api/geo/reverse?lat=${lat}&lon=${lon}`);
        await applyLocationChoice(lat, lon, `${rev.display_name} (${rev.ward.name})`);
      } catch {
        await applyLocationChoice(lat, lon, `${lat.toFixed(5)}, ${lon.toFixed(5)}`);
      }
    }, () => {
      showToast("Location permission denied — search an address or drop a map pin.");
    }, { enableHighAccuracy: true, timeout: 6000 });
  });

  document.getElementById("btnGeoSearch").addEventListener("click", async () => {
    const q = document.getElementById("geoSearchInput").value.trim();
    if (q.length < 2) return;
    const box = document.getElementById("geoSearchResults");
    box.innerHTML = `<span style="font-size:12px;color:var(--text-muted);">Searching OpenStreetMap...</span>`;
    try {
      const res = await apiJSON(`/api/geo/search?q=${encodeURIComponent(q)}`);
      if (!res.results.length) {
        box.innerHTML = `<span style="font-size:12px;color:var(--text-muted);">No matches found. Try dropping a pin on Explore Map.</span>`;
        return;
      }
      box.innerHTML = res.results.map((r, idx) => `
        <button type="button" class="btn btn-glass btn-sm" style="justify-content:flex-start;text-align:left;height:auto;padding:8px 12px;" data-geo-idx="${idx}">
          ${escapeHTML(r.display_name)}
        </button>
      `).join("");
      box.querySelectorAll("[data-geo-idx]").forEach((b) => {
        b.addEventListener("click", () => {
          const item = res.results[Number(b.dataset.geoIdx)];
          applyLocationChoice(item.lat, item.lon, item.display_name);
          box.innerHTML = "";
        });
      });
    } catch (err) {
      box.innerHTML = `<span style="font-size:12px;color:var(--apple-red);">${escapeHTML(err.message)}</span>`;
    }
  });

  document.getElementById("btnAiPolishCaption").addEventListener("click", async () => {
    const cur = document.getElementById("compCaption").value.trim();
    if (!cur) {
      showToast("Write a few words first, then Ollama AI can structure it.");
      return;
    }
    try {
      const ai = await apiJSON("/api/ai/copilot", {
        method: "POST",
        body: {
          role: "Public",
          draft_caption: cur,
          prompt: "Rewrite concisely with category & safety urgency while keeping facts.",
          use_ollama: Boolean(authState?.profile?.use_ollama_ai ?? true),
        },
      });
      document.getElementById("intakePreviewBox").innerHTML = `
        <div style="text-align:left;">
          <strong>${escapeHTML(ai.headline)}</strong>
          <p style="font-size:13px;margin:6px 0;">${escapeHTML(ai.summary)}</p>
          <ul style="margin:6px 0;padding-left:18px;font-size:12.5px;">
            ${(ai.recommendations || []).map((r) => `<li>${escapeHTML(r)}</li>`).join("")}
          </ul>
          <span class="role-chip">${escapeHTML(ai.engine_used)}</span>
        </div>
      `;
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("btnPreviewCluster").addEventListener("click", async () => {
    const caption = document.getElementById("compCaption").value.trim();
    const lat = Number(document.getElementById("compLat").value) || null;
    const lon = Number(document.getElementById("compLon").value) || null;
    if (caption.length < 4) {
      showToast("Enter a short issue description first.");
      return;
    }
    try {
      const res = await apiJSON("/api/reports/preview-geoparse", {
        method: "POST",
        body: { caption, lat, lon, use_osm_lookup: false },
      });
      const g = res.geoparse;
      const m = res.best_match;
      document.getElementById("intakePreviewBox").innerHTML = `
        <div style="text-align:left;font-size:13px;">
          <div><strong>Category:</strong> ${escapeHTML(g.category)} (${escapeHTML(g.severity_label)})</div>
          <div><strong>Ward:</strong> ${escapeHTML(g.ward_name)}</div>
          <div><strong>Cluster Match:</strong> ${m ? `${escapeHTML(m.issue_code)} (${Math.round(m.combined_similarity * 100)}% similar — will merge cleanly)` : "New canonical Master Issue will be created"}</div>
        </div>
      `;
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("addComplaintForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const caption = document.getElementById("compCaption").value.trim();
    const lat = document.getElementById("compLat").value;
    const lon = document.getElementById("compLon").value;
    const fd = new FormData();
    fd.append("caption", caption);
    fd.append("platform", "Direct");
    fd.append("author_handle", authState.session.display_name);
    fd.append("keep_private", String(Boolean(authState.session.keep_private)));
    fd.append("blur_pii", String(Boolean(authState?.profile?.default_face_blur ?? true)));
    fd.append("auto_dispatch", "false");
    if (lat) fd.append("lat", lat);
    if (lon) fd.append("lon", lon);
    const file = document.getElementById("compPhotoInput").files[0];
    if (file) fd.append("image", file);

    try {
      const res = await apiJSON("/api/reports/ingest", { method: "POST", body: fd });
      showToast(`Complaint submitted: ${res.issue.issue_code} (${res.action})`);
      document.getElementById("addComplaintForm").reset();
      if (mapCtrl) mapCtrl.clearDraftPin();
      await loadConfigAndIssues();
      switchTab("mine");
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("btnFetchSocialMeta").addEventListener("click", async () => {
    const url = document.getElementById("socialUrlInput").value.trim();
    if (!url) return;
    try {
      const meta = await apiJSON("/api/reports/fetch-link-meta", { method: "POST", body: { url } });
      document.getElementById("socialPlatform").value = meta.platform || "Web";
      if (meta.handle_guess && !document.getElementById("socialAuthorHandle").value) {
        document.getElementById("socialAuthorHandle").value = meta.handle_guess;
      }
      if (meta.suggested_caption && !document.getElementById("socialCaptionInput").value) {
        document.getElementById("socialCaptionInput").value = meta.suggested_caption;
      }
      showToast(meta.fetched_live ? `Extracted metadata from ${meta.platform}` : `Detected ${meta.platform} link`);
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("socialLinkForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData();
    fd.append("source_url", document.getElementById("socialUrlInput").value.trim());
    fd.append("platform", document.getElementById("socialPlatform").value);
    fd.append("author_handle", document.getElementById("socialAuthorHandle").value.trim() || authState.session.display_name);
    fd.append("caption", document.getElementById("socialCaptionInput").value.trim());
    fd.append("keep_private", String(Boolean(authState.session.keep_private)));
    fd.append("auto_dispatch", "false");
    const lat = document.getElementById("socialLat").value;
    const lon = document.getElementById("socialLon").value;
    if (lat) fd.append("lat", lat);
    if (lon) fd.append("lon", lon);

    try {
      const res = await apiJSON("/api/reports/ingest", { method: "POST", body: fd });
      showToast(`Linked social post into ${res.issue.issue_code}!`);
      document.getElementById("socialLinkForm").reset();
      await loadConfigAndIssues();
      switchTab("explore");
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("profileForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      const res = await apiJSON("/api/profile", {
        method: "PUT",
        body: {
          phone: document.getElementById("profPhone").value.trim(),
          email: document.getElementById("profEmail").value.trim(),
          home_ward: document.getElementById("profHomeWard").value,
          bio: document.getElementById("profBio").value.trim(),
        },
      });
      authState.profile = res.profile;
      showToast("Profile saved to SQLite.");
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("btnSaveSettings").addEventListener("click", async () => {
    const themeMode = document.getElementById("setDarkTheme").checked ? "dark" : "light";
    try {
      const res = await apiJSON("/api/profile", {
        method: "PUT",
        body: {
          keep_private: document.getElementById("setKeepPrivate").checked,
          theme_mode: themeMode,
          default_exif_strip: document.getElementById("setExifStrip").checked,
          default_face_blur: document.getElementById("setFaceBlur").checked,
          use_ollama_ai: document.getElementById("setUseOllama").checked,
        },
      });
      authState.session = res.session;
      authState.profile = res.profile;
      applyTheme(themeMode);
      document.getElementById("citizenAliasBadge").textContent = authState.session.public_alias;
      showToast("Privacy, theme & AI preferences saved.");
    } catch (err) {
      showToast(err.message);
    }
  });
}

async function init() {
  authState = await requireRoleSession("Public");
  if (!authState) return;

  const p = authState.profile || {};
  document.getElementById("citizenAliasBadge").textContent = authState.session.public_alias;
  document.getElementById("profDisplayName").value = authState.session.display_name;
  document.getElementById("profPhone").value = p.phone || "";
  document.getElementById("profEmail").value = p.email || "";
  document.getElementById("profBio").value = p.bio || "";
  document.getElementById("setKeepPrivate").checked = Boolean(p.keep_private);
  document.getElementById("setDarkTheme").checked = (p.theme_mode || "light") === "dark";
  document.getElementById("setExifStrip").checked = p.default_exif_strip !== false;
  document.getElementById("setFaceBlur").checked = p.default_face_blur !== false;
  document.getElementById("setUseOllama").checked = p.use_ollama_ai !== false;

  mapCtrl = new SpatialGlassMap({
    containerId: "citizenMapCanvas",
    stageId: "citizenMapStage",
    onSelectIssue: (iss) => openIssueDrawer(iss, false),
    onInspectIssue: (iss, split) => openIssueDrawer(iss, split),
    onPickLocation: async (lat, lon) => {
      mapCtrl.setPickMode(false);
      await applyLocationChoice(lat, lon, `Pinned ${lat.toFixed(5)}, ${lon.toFixed(5)}`);
      switchTab("add");
      showToast("Map coordinates attached to Add Complaint.");
    },
  });
  mapCtrl.bindContextMenuActions();

  document.querySelectorAll(".nav-pill").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.getElementById("btnQuickPinReport").addEventListener("click", () => {
    mapCtrl.setPickMode(true);
    showToast("Click anywhere on the map to pin the problem location.");
  });
  document.getElementById("btnToggle3D").addEventListener("click", () => mapCtrl.toggle3DPitch());
  document.getElementById("btnMapFullscreen").addEventListener("click", () => mapCtrl.toggleFullscreen());
  document.getElementById("exploreSearchInput").addEventListener("input", renderExploreList);
  document.getElementById("btnRefreshMine").addEventListener("click", loadConfigAndIssues);
  document.getElementById("btnCloseDrawer").addEventListener("click", closeDrawer);
  document.getElementById("citizenDrawerBackdrop").addEventListener("click", (ev) => {
    if (ev.target.id === "citizenDrawerBackdrop") closeDrawer();
  });
  document.getElementById("themeQuickBtn").addEventListener("click", async () => {
    const next = await toggleAndSaveTheme(true);
    document.getElementById("setDarkTheme").checked = next === "dark";
  });
  document.getElementById("signOutBtn").addEventListener("click", logoutToLogin);

  await setupForms();
  await loadConfigAndIssues();

  try {
    const ai = await apiJSON("/api/ai/status");
    document.getElementById("ollamaStatusLine").textContent = ai.ollama_reachable
      ? `Connected locally (${ai.active_model || "Ollama ready"})`
      : "Ollama offline — local deterministic fallback active";
  } catch {}
}

init();
