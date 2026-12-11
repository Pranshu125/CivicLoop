/**
 * Decoupled HTTP API client, session guard, theme persistence & toast helper.
 * Shared cleanly across /login, /citizen, /corporator, and /contractor.
 */

export async function apiJSON(url, options = {}) {
  const opts = { credentials: "same-origin", ...options };
  if (opts.body && typeof opts.body === "object" && !(opts.body instanceof FormData)) {
    opts.headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
    opts.body = JSON.stringify(opts.body);
  }
  const resp = await fetch(url, opts);
  let data = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  if (!resp.ok) {
    const detail = data && data.detail
      ? (typeof data.detail === "string" ? data.detail : (data.detail.message || JSON.stringify(data.detail)))
      : `Request failed (${resp.status})`;
    const err = new Error(detail);
    err.status = resp.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export function showToast(message, durationMs = 3600) {
  let stack = document.getElementById("toastStack");
  if (!stack) {
    stack = document.createElement("div");
    stack.id = "toastStack";
    stack.className = "toast-stack";
    document.body.appendChild(stack);
  }
  const el = document.createElement("div");
  el.className = "toast-msg";
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => el.remove(), durationMs);
}

export function syncThemeButtons() {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  const label = dark ? "Light" : "Dark";
  document.querySelectorAll("#themeQuickBtn, #themeToggleBtn, [data-theme-toggle]").forEach((btn) => {
    btn.textContent = label;
  });
}

export function applyTheme(themeMode) {
  const clean = themeMode === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", clean);
  try {
    localStorage.setItem("civicloop_theme", clean);
  } catch {}
  syncThemeButtons();
  return clean;
}

export function initSavedTheme(profile) {
  const fromProfile = profile && profile.theme_mode;
  let stored = "light";
  try {
    stored = localStorage.getItem("civicloop_theme") || "light";
  } catch {}
  return applyTheme(fromProfile || stored);
}

export async function toggleAndSaveTheme(currentAuthenticated) {
  const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const next = cur === "dark" ? "light" : "dark";
  applyTheme(next);
  if (currentAuthenticated) {
    try {
      await apiJSON("/api/profile", { method: "PUT", body: { theme_mode: next } });
    } catch {}
  }
  return next;
}

export async function requireRoleSession(expectedRole) {
  const me = await apiJSON("/api/auth/me");
  if (!me.authenticated || !me.session) {
    const roleSlug = expectedRole === "Municipal Corporator" ? "corporator" : expectedRole === "Contractor" ? "contractor" : "citizen";
    window.location.href = `/login?next=${encodeURIComponent(roleSlug)}`;
    return null;
  }
  if (expectedRole && me.session.role !== expectedRole) {
    const redirectMap = {
      Public: "/citizen",
      "Municipal Corporator": "/corporator",
      Contractor: "/contractor",
    };
    window.location.href = redirectMap[me.session.role] || "/login";
    return null;
  }
  initSavedTheme(me.profile);
  return me;
}

export async function logoutToLogin() {
  try {
    await apiJSON("/api/auth/logout", { method: "POST" });
  } catch {}
  window.location.href = "/login";
}

export function escapeHTML(str) {
  return String(str || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function statusColor(status) {
  return {
    Resolved: "#22C55E",
    Escalated: "#EF4444",
    InProgress: "#F59E0B",
    PendingVerification: "#A855F7",
    Acknowledged: "#5856D6",
    Dispatched: "#0EA5E9",
    ActionPlanReady: "#007AFF",
  }[status] || "#007AFF";
}
