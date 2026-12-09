import { apiJSON, initSavedTheme, toggleAndSaveTheme } from "./api_client.js";

const ROLE_META = {
  Public: {
    nameLabel: "Your Full Name",
    namePlaceholder: "Enter your name",
    orgLabel: "Neighborhood / Ward (optional)",
    orgPlaceholder: "e.g. Sector 14, Ward 14",
    btnText: "Enter Citizen Workspace →",
    showPrivacy: true,
  },
  "Municipal Corporator": {
    nameLabel: "Corporator / Officer Name",
    namePlaceholder: "Enter officer name",
    orgLabel: "Ward / Civic Jurisdiction",
    orgPlaceholder: "e.g. Ward 14 Civic Desk",
    btnText: "Enter Corporator Desk →",
    showPrivacy: false,
  },
  Contractor: {
    nameLabel: "Crew Lead Name",
    namePlaceholder: "Enter engineer or supervisor name",
    orgLabel: "Contractor Firm Name (used to scope your contracts)",
    orgPlaceholder: "e.g. Apex Civil Works",
    btnText: "Enter Contractor Workbench →",
    showPrivacy: false,
  },
};

let selectedRole = "Public";
let isAuthenticated = false;

function selectRole(role) {
  selectedRole = ROLE_META[role] ? role : "Public";
  document.querySelectorAll(".door-card").forEach((card) => {
    card.classList.toggle("active", card.dataset.role === selectedRole);
  });
  const meta = ROLE_META[selectedRole];
  document.getElementById("nameLabel").textContent = meta.nameLabel;
  document.getElementById("displayNameInput").placeholder = meta.namePlaceholder;
  document.getElementById("orgLabel").textContent = meta.orgLabel;
  document.getElementById("orgInput").placeholder = meta.orgPlaceholder;
  document.getElementById("loginSubmitBtn").textContent = meta.btnText;
  document.getElementById("privacyRow").style.display = meta.showPrivacy ? "block" : "none";
  document.getElementById("loginError").style.display = "none";
}

function updateThemeButton() {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  document.getElementById("themeToggleBtn").textContent = dark ? "☀️ Light Glass" : "🌙 Obsidian Glass";
}

async function init() {
  initSavedTheme(null);
  updateThemeButton();

  const params = new URLSearchParams(window.location.search);
  const nextSlug = (params.get("next") || "").toLowerCase();
  if (nextSlug === "corporator") selectRole("Municipal Corporator");
  else if (nextSlug === "contractor") selectRole("Contractor");
  else selectRole("Public");

  try {
    const me = await apiJSON("/api/auth/me");
    isAuthenticated = Boolean(me.authenticated);
  } catch {}

  document.querySelectorAll(".door-card").forEach((btn) => {
    btn.addEventListener("click", () => selectRole(btn.dataset.role));
  });

  document.getElementById("themeToggleBtn").addEventListener("click", async () => {
    await toggleAndSaveTheme(isAuthenticated);
    updateThemeButton();
  });

  document.getElementById("loginForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const errEl = document.getElementById("loginError");
    errEl.style.display = "none";

    const displayName = document.getElementById("displayNameInput").value.trim();
    const deptOrWard = document.getElementById("orgInput").value.trim();
    const keepPrivate = Boolean(document.getElementById("keepPrivateInput").checked);

    if (displayName.length < 2) {
      errEl.textContent = "Please enter at least 2 characters for your name.";
      errEl.style.display = "block";
      return;
    }
    if (selectedRole === "Contractor" && deptOrWard.length < 2) {
      errEl.textContent = "Please enter your Contractor Firm Name so we can scope your contracts.";
      errEl.style.display = "block";
      return;
    }

    const submitBtn = document.getElementById("loginSubmitBtn");
    submitBtn.disabled = true;
    try {
      const res = await apiJSON("/api/auth/login", {
        method: "POST",
        body: {
          role: selectedRole,
          display_name: displayName,
          department_or_ward: deptOrWard || null,
          keep_private: selectedRole === "Public" ? keepPrivate : false,
        },
      });
      window.location.href = res.redirect_url || "/citizen";
    } catch (err) {
      errEl.textContent = err.message || "Sign-in failed.";
      errEl.style.display = "block";
      submitBtn.disabled = false;
    }
  });
}

init();
