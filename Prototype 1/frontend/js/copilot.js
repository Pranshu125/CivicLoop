import { svgIcon } from "./charts.js";

const ROLE_QUICK_PROMPTS = {
  Public: [
    "Check duplicate near Pillar 42",
    "Explain how to write off fixed issue",
    "Summarize today's repair progress",
  ],
  "Municipal Corporator": [
    "Recommend crew & SLA for selected issue",
    "Audit overdue SLA escalations",
    "Explain clustering & equity priority",
  ],
  Contractor: [
    "Draft today's daily site log",
    "List on-site safety & closure steps",
  ],
};

function inferDraftCaption(role, promptText, explicitDraft) {
  if (explicitDraft && String(explicitDraft).trim()) {
    return String(explicitDraft).trim();
  }
  if (role !== "Public") return null;

  const trimmed = String(promptText || "").trim();
  const lower = trimmed.toLowerCase();
  if (lower === "check duplicate near pillar 42") {
    return "Flooded pothole and waterlogging near Metro Pillar 42 on Sector 14 Main Rd";
  }
  const isGuidanceQuery =
    lower.includes("write off") ||
    lower.includes("how to") ||
    lower.includes("explain") ||
    lower.includes("summarize") ||
    lower.includes("daily progress") ||
    lower.includes("repair progress");
  if (!isGuidanceQuery && trimmed.length >= 6) {
    return trimmed;
  }
  return null;
}

/**
 * Initialize the Local AI Civic Copilot slide-over drawer.
 */
export function initCopilotDrawer({
  getRole,
  getSelectedIssue,
  onApplyDraftToCapture,
  onApplySuggestedContractor,
  onApplyDailyLog,
  showToast,
  apiJson,
  esc,
} = {}) {
  const drawer = document.getElementById("copilotDrawer");
  const openBtn = document.getElementById("btnOpenCopilot");
  const closeBtn = document.getElementById("btnCloseCopilot");
  const engineBadge = document.getElementById("copilotEngineBadge");
  const quickPromptsEl = document.getElementById("copilotQuickPrompts");
  const outputEl = document.getElementById("copilotOutput");
  const formEl = document.getElementById("copilotForm");
  const promptInput = document.getElementById("copilotPromptInput");
  const useOllamaCb = document.getElementById("copilotUseOllama");
  const askBtn = document.getElementById("btnCopilotAsk");

  let lastDraftUsed = "";

  async function refreshStatus() {
    if (!engineBadge) return;
    try {
      const status = await apiJson("/api/ai/status");
      if (status?.ollama_reachable && status?.active_model) {
        engineBadge.textContent = `Ollama: ${status.active_model}`;
      } else {
        engineBadge.textContent = "Local AI (No API Key)";
      }
    } catch {
      engineBadge.textContent = "Local AI (No API Key)";
    }
  }

  function refreshForRole() {
    if (!quickPromptsEl) return;
    const role = getRole?.() || "Public";
    const prompts = ROLE_QUICK_PROMPTS[role] || ROLE_QUICK_PROMPTS.Public;
    quickPromptsEl.innerHTML = prompts
      .map(
        (txt) =>
          `<button type="button" class="copilot-chip" data-copilot-prompt="${esc(txt)}">${esc(txt)}</button>`
      )
      .join("");

    quickPromptsEl.querySelectorAll("[data-copilot-prompt]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const chosen = chip.dataset.copilotPrompt || "";
        if (promptInput) promptInput.value = chosen;
        runPrompt(chosen);
      });
    });
  }

  function renderResponseCard(res, draftUsed) {
    if (!outputEl) return;
    const engineLabel =
      res?.engine_used === "ollama" && res?.model_name
        ? `Ollama (${res.model_name})`
        : "CivicLoop Deterministic AI Engine";

    const recsHtml = (res?.recommendations || []).length
      ? `
        <div style="margin-top:10px;">
          <div style="font-size:0.75rem;font-weight:800;color:#0F2942;text-transform:uppercase;margin-bottom:4px;">Recommended Actions</div>
          <ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;font-size:0.82rem;color:#1E293B;">
            ${(res.recommendations || []).map((r) => `<li>${esc(r)}</li>`).join("")}
          </ol>
        </div>`
      : "";

    let dupHtml = "";
    const dup = res?.duplicate_check;
    if (dup) {
      const isReject = dup.action === "reject";
      const isMerge = dup.action === "merge";
      const borderColor = isReject ? "#DC2626" : isMerge ? "#059669" : "#0369A1";
      const pillClass = isReject ? "pill-coral" : isMerge ? "pill-emerald" : "pill-cobalt";
      const actionText = isReject
        ? "Filtered by Relevance Gate"
        : isMerge
        ? `Duplicate Match: ${dup.match_code || "Cluster"}`
        : "New Canonical Ticket Ready";

      dupHtml = `
        <div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:#F8FAFC;border:1px solid #E2E8F0;border-left:4px solid ${borderColor};">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
            <span class="pill ${pillClass}">${esc(actionText)}</span>
            ${dup.severity_label ? `<span class="pill pill-amber">${esc(dup.severity_label)}</span>` : ""}
          </div>
          <div style="font-size:0.79rem;color:#334155;line-height:1.45;">
            <div><strong>Category:</strong> ${esc(dup.category || "-")} &bull; <strong>Ward:</strong> ${esc(dup.ward_name || dup.ward_id || "-")}</div>
            <div><strong>Landmark:</strong> ${esc(dup.landmark || "-")}</div>
            ${
              isMerge && dup.haversine_meters != null
                ? `<div><strong>Match Distance:</strong> <span class="mono-metric">${Math.round(Number(dup.haversine_meters))}m</span> &bull; Similarity <span class="mono-metric">${Number(dup.similarity || 0).toFixed(2)}</span></div>`
                : ""
            }
            ${isReject && dup.reason ? `<div style="color:#991B1B;margin-top:3px;">${esc(dup.reason)}</div>` : ""}
          </div>
          ${
            !isReject
              ? `<div style="margin-top:8px;">
                  <button type="button" class="btn btn-saffron btn-sm" id="copilotApplyDraftBtn">
                    ${svgIcon("sparkles", 14)}
                    <span>Apply Draft to Capture Modal</span>
                  </button>
                </div>`
              : ""
          }
        </div>`;
    }

    let crewHtml = "";
    const crew = res?.suggested_contractor;
    if (crew) {
      crewHtml = `
        <div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:#F0F9FF;border:1px solid #BAE6FD;border-left:4px solid #0369A1;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:5px;">
            <span class="pill pill-cobalt">${svgIcon("truck", 13)}<span>Recommended Contractor</span></span>
            <span class="pill pill-navy mono-metric">SLA ${Number(crew.recommended_sla_hours || 48)}h</span>
          </div>
          <div style="font-weight:800;font-size:0.86rem;color:#0F2942;">${esc(crew.label || crew.name)}</div>
          <div style="font-size:0.78rem;color:#334155;margin-top:2px;">${esc(crew.specialty || "")} &mdash; ${esc(crew.reason || "")}</div>
          <div style="margin-top:8px;">
            <button type="button" class="btn btn-cobalt btn-sm" id="copilotApplyCrewBtn">
              ${svgIcon("check", 14)}
              <span>Apply Crew &amp; SLA</span>
            </button>
          </div>
        </div>`;
    }

    let dailyHtml = "";
    const dlog = res?.suggested_daily_log;
    if (dlog) {
      dailyHtml = `
        <div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:#FFFBEB;border:1px solid #FCD34D;border-left:4px solid #B45309;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:5px;">
            <span class="pill pill-amber">${svgIcon("clipboard", 13)}<span>Daily Field Log Draft</span></span>
            <span class="pill pill-emerald mono-metric">${Number(dlog.progress_percent ?? 50)}% Complete</span>
          </div>
          <div style="font-size:0.79rem;color:#1E293B;line-height:1.45;">
            <div><strong>Work Done:</strong> ${esc(dlog.work_completed)}</div>
            <div style="margin-top:3px;"><strong>Next Plan:</strong> ${esc(dlog.next_day_plan)}</div>
            ${dlog.blockers ? `<div style="margin-top:3px;"><strong>Blockers:</strong> ${esc(dlog.blockers)}</div>` : ""}
          </div>
          <div style="margin-top:8px;">
            <button type="button" class="btn btn-amber btn-sm" id="copilotApplyDailyBtn">
              ${svgIcon("clipboard", 14)}
              <span>Apply Draft to Daily Log Form</span>
            </button>
          </div>
        </div>`;
    }

    outputEl.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:6px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="pill pill-navy">${svgIcon("sparkles", 13)}<span>${esc(engineLabel)}</span></span>
          <span class="pill pill-slate">${esc(res?.role || "Public")}</span>
        </div>
        <h3 style="margin:4px 0 0;font-size:0.96rem;color:#0F2942;line-height:1.3;">${esc(res?.headline || "Copilot Analysis")}</h3>
        <p style="margin:0;font-size:0.83rem;color:#334155;">${esc(res?.summary || "")}</p>
        ${recsHtml}
        ${dupHtml}
        ${crewHtml}
        ${dailyHtml}
      </div>
    `;

    outputEl.querySelector("#copilotApplyDraftBtn")?.addEventListener("click", () => {
      close();
      onApplyDraftToCapture?.(draftUsed || dup?.landmark || "", dup);
    });
    outputEl.querySelector("#copilotApplyCrewBtn")?.addEventListener("click", () => {
      close();
      onApplySuggestedContractor?.(crew, res?.issue_id);
    });
    outputEl.querySelector("#copilotApplyDailyBtn")?.addEventListener("click", () => {
      close();
      onApplyDailyLog?.(dlog, res?.issue_id);
    });
  }

  async function runPrompt(promptText, opts = {}) {
    if (!drawer) return null;
    const role = getRole?.() || "Public";
    const selected = getSelectedIssue?.();
    const cleanedPrompt = String(promptText ?? promptInput?.value ?? "").trim();
    const draftCaption = inferDraftCaption(role, cleanedPrompt, opts.draftCaption);
    lastDraftUsed = draftCaption || cleanedPrompt;

    if (promptInput && promptText !== undefined) {
      promptInput.value = cleanedPrompt;
    }

    if (askBtn) {
      askBtn.disabled = true;
      askBtn.textContent = "Analyzing...";
    }
    if (outputEl) {
      outputEl.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;color:#0369A1;font-weight:700;font-size:0.84rem;">
          ${svgIcon("sparkles", 16)}
          <span>Running ${esc(role)} AI Copilot (${useOllamaCb?.checked ? "Local Ollama + Rule Guard" : "Deterministic Local AI"})...</span>
        </div>`;
    }

    try {
      const payload = {
        role,
        prompt: cleanedPrompt || "Provide concise role-specific guidance.",
        issue_id: opts.issueId ?? selected?.id ?? null,
        draft_caption: draftCaption,
        use_ollama: Boolean(useOllamaCb?.checked ?? true),
      };
      const res = await apiJson("/api/ai/copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      renderResponseCard(res, lastDraftUsed);
      if (res?.engine_used === "ollama" && res?.model_name && engineBadge) {
        engineBadge.textContent = `Ollama: ${res.model_name}`;
      }
      return res;
    } catch (err) {
      if (outputEl) {
        outputEl.innerHTML = `
          <div style="color:#991B1B;background:#FEE2E2;border:1px solid #FCA5A5;border-radius:8px;padding:10px;font-size:0.82rem;">
            <strong>Copilot Request Failed:</strong> ${esc(err?.message || "Unable to reach local AI endpoint.")}
          </div>`;
      }
      showToast?.(err?.message || "AI Copilot request failed", true);
      return null;
    } finally {
      if (askBtn) {
        askBtn.disabled = false;
        askBtn.textContent = "Ask Copilot";
      }
    }
  }

  function open(initialOpts = null) {
    if (!drawer) return;
    drawer.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
    openBtn?.setAttribute("aria-expanded", "true");
    refreshForRole();
    refreshStatus();

    if (initialOpts && (initialOpts.prompt || initialOpts.draftCaption)) {
      runPrompt(initialOpts.prompt || "", {
        draftCaption: initialOpts.draftCaption || null,
        issueId: initialOpts.issueId || null,
      });
    } else {
      setTimeout(() => promptInput?.focus(), 60);
    }
  }

  function close() {
    if (!drawer) return;
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    openBtn?.setAttribute("aria-expanded", "false");
  }

  openBtn?.addEventListener("click", () => {
    if (drawer?.classList.contains("open")) {
      close();
    } else {
      open();
    }
  });

  closeBtn?.addEventListener("click", close);

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && drawer?.classList.contains("open")) {
      close();
    }
  });

  formEl?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    runPrompt(promptInput?.value || "");
  });

  refreshForRole();
  refreshStatus();

  return {
    open,
    close,
    refreshForRole,
    runPrompt,
  };
}
