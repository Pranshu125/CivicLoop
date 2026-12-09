function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function statusBg(status) {
  return (
    {
      Resolved: "#10B981;color:#052E22",
      Escalated: "#EF4444;color:#FFFFFF",
      PendingVerification: "#F59E0B;color:#0F172A",
      Reopened: "#F97316;color:#FFFFFF",
    }[status] || "#0284C7;color:#FFFFFF"
  );
}

async function loadMobileFeed() {
  const res = await fetch("/api/issues");
  const data = await res.json();
  const feedEl = document.getElementById("mobFeed");

  feedEl.innerHTML = data.issues
    .map((iss) => {
      const verifyPanel =
        iss.status === "PendingVerification"
          ? `
          <div style="margin-top:8px;padding:9px;border-radius:8px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.4);">
            <div style="font-size:0.72rem;font-weight:800;color:#FBBF24;margin-bottom:4px;">WRITE OFF SOLVED ISSUE (ALL 3 REQUIRED)</div>
            <label style="font-size:0.72rem;color:#CBD5E1;">Rating (1-5 Stars)</label>
            <select class="mob-rating" data-id="${esc(iss.id)}" style="margin-top:2px;">
              <option value="5">5 / 5 — Completely Solved</option>
              <option value="4">4 / 5 — Good Repair</option>
              <option value="3">3 / 5 — Acceptable</option>
              <option value="2">2 / 5 — Needs Finishing</option>
              <option value="1">1 / 5 — Poor Quality</option>
            </select>
            <input type="text" class="mob-suggestion" data-id="${esc(iss.id)}" placeholder="Suggestions &amp; feedback (required)..." value="Clean repair completed; inspect drainage after rain." />
            <label style="font-size:0.72rem;color:#CBD5E1;display:block;margin-top:6px;">Final Photo of Solved Problem *</label>
            <input type="file" class="mob-proof-file" data-id="${esc(iss.id)}" accept="image/*" />
            <label style="display:flex;align-items:center;gap:6px;font-size:0.72rem;color:#CBD5E1;margin-top:6px;">
              <input type="checkbox" class="mob-private" data-id="${esc(iss.id)}" checked style="width:auto;margin:0;" /> Keep my identity private
            </label>
            <button class="btn btn-emerald" data-verify-id="${esc(iss.id)}" style="margin-top:8px;padding:8px;">Submit Rating, Suggestion &amp; Solved Photo</button>
          </div>`
          : "";
      return `
        <div style="background:#0F172A;border:1px solid #334155;border-radius:10px;padding:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <strong>${esc(iss.issue_code)} &bull; ${iss.report_count} Posts</strong>
            <span class="status-pill" style="background:${statusBg(iss.status)}">${esc(iss.status)}</span>
          </div>
          <div style="color:#E2E8F0;margin-top:4px;font-weight:600;">${esc(iss.title)}</div>
          <div style="color:#94A3B8;font-size:0.73rem;margin-top:3px;">
            ${esc(iss.action_plan?.primary_org_name || "")} &bull; Daily Progress: ${iss.latest_progress_percent ?? 20}%
          </div>
          ${verifyPanel}
        </div>
      `;
    })
    .join("");

  feedEl.querySelectorAll("[data-verify-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.verifyId;
      const rating = Number(feedEl.querySelector(`.mob-rating[data-id="${id}"]`)?.value || 5);
      const suggestion = feedEl.querySelector(`.mob-suggestion[data-id="${id}"]`)?.value.trim() || "";
      const fileEl = feedEl.querySelector(`.mob-proof-file[data-id="${id}"]`);
      const keepPrivate = Boolean(feedEl.querySelector(`.mob-private[data-id="${id}"]`)?.checked);

      if (!fileEl?.files?.length) {
        showResultCard({
          tag: "Solved Photo Required",
          title: "Upload final problem-solved photo",
          detail: "To completely write off a complaint, attach a photo proving the issue is solved along with rating & suggestions.",
          color: "#F59E0B",
        });
        return;
      }

      const fd = new FormData();
      fd.append("image", fileEl.files[0]);
      const up = await fetch("/api/evidence/upload", { method: "POST", body: fd });
      const upData = await up.json();
      if (!up.ok) return;

      const r = await fetch(`/api/issues/${encodeURIComponent(id)}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          verdict: "confirmed",
          verifier_name: "Mobile PWA Contributor",
          keep_private: keepPrivate,
          rating,
          suggestion,
          comment: suggestion,
          within_geofence_meters: 20,
          proof_image_url: upData.public_url,
        }),
      });
      const out = await r.json();
      if (r.ok) {
        showResultCard({
          tag: `Loop Closed (${rating}/5 Rated)`,
          title: `Written Off: ${out.issue.issue_code}`,
          detail: "Rating, suggestions, and final solved photo saved cleanly.",
          color: "#10B981",
        });
        await loadMobileFeed();
      } else {
        showResultCard({
          tag: "Closure Blocked",
          title: "Check closure inputs",
          detail: out?.detail || "Could not write off complaint",
          color: "#EF4444",
        });
      }
    });
  });
}

function showResultCard({ tag, title, detail, color = "#10B981" }) {
  const card = document.getElementById("mobMatchCard");
  card.style.display = "block";
  card.style.borderColor = color;
  card.innerHTML = `
    <div class="tag" style="color:${color};">${esc(tag)}</div>
    <div style="font-weight:800;font-size:0.95rem;margin-top:4px;">${esc(title)}</div>
    <div style="color:#CBD5E1;font-size:0.8rem;margin-top:4px;">${esc(detail)}</div>
  `;
}

document.addEventListener("DOMContentLoaded", () => {
  const qs = new URLSearchParams(window.location.search);
  if (qs.get("url")) document.getElementById("mobUrl").value = qs.get("url");
  if (qs.get("text")) document.getElementById("mobCaption").value = qs.get("text");

  document.getElementById("mobPresetIG").addEventListener("click", () => {
    document.getElementById("mobUrl").value = "https://instagram.com/reel/C8wPillar42Live";
    document.getElementById("mobCaption").value =
      "Huge pothole near Metro Pillar 42 flooding traffic again! Please route to Ward 14 roads.";
  });

  document.getElementById("mobPresetVerify").addEventListener("click", () => {
    document.getElementById("mobFeed").scrollIntoView({ behavior: "smooth" });
  });

  document.getElementById("mobShareForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData();
    fd.append("caption", document.getElementById("mobCaption").value.trim());
    const url = document.getElementById("mobUrl").value.trim();
    if (url) fd.append("source_url", url);
    fd.append("author_handle", "@mobile_pwa_citizen");
    const file = document.getElementById("mobPhoto");
    if (file.files?.length) fd.append("image", file.files[0]);

    const res = await fetch("/api/reports/ingest", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) {
      showResultCard({
        tag: "Rejected by Stage 1 Gate",
        title: "Not a valid civic issue report",
        detail: data?.detail?.message || data?.detail || "Submission rejected",
        color: "#EF4444",
      });
      return;
    }

    if (data.action === "merged") {
      showResultCard({
        tag: `Auto-Cluster Match (${data.best_match.combined_similarity.toFixed(2)})`,
        title: `Merged into ${data.issue.issue_code}`,
        detail: `Joined ${data.issue.report_count - 1} existing citizen reports within ${data.best_match.haversine_meters}m. No duplicate ticket spam created.`,
        color: "#10B981",
      });
    } else {
      showResultCard({
        tag: "New Master Issue + Action Plan Created",
        title: `${data.issue.issue_code} Routed`,
        detail: `Assigned to ${data.issue.action_plan.primary_org_name} (${data.geoparse.ward_name}).`,
        color: "#38BDF8",
      });
    }
    await loadMobileFeed();
  });

  loadMobileFeed();
});
