import { apiJSON, initSavedTheme, toggleAndSaveTheme } from "./api_client.js";

const ROLE_META = {
  Public: {
    summary: "Report neighborhood issues, link social posts, follow daily repair logs, and write off solved work.",
    nameLabel: "Full Name",
    namePlaceholder: "Enter your name",
    orgLabel: "Neighborhood / Ward (optional)",
    orgPlaceholder: "e.g. Sector 14, Ward 14",
    btnText: "Continue to Citizen Portal",
    showPrivacy: true,
  },
  "Municipal Corporator": {
    summary: "Monitor ward complaints, register contractors, allocate field work per firm, and dispatch municipal tickets.",
    nameLabel: "Officer Name",
    namePlaceholder: "Enter corporator or officer name",
    orgLabel: "Ward / Jurisdiction",
    orgPlaceholder: "e.g. Ward 14 Civic Desk",
    btnText: "Continue to Corporator Desk",
    showPrivacy: false,
  },
  Contractor: {
    summary: "View contracts awarded to your firm, navigate to site, publish daily progress photos, and submit repairs.",
    nameLabel: "Supervisor Name",
    namePlaceholder: "Enter lead engineer name",
    orgLabel: "Contractor Firm Name",
    orgPlaceholder: "e.g. Apex Civil Works",
    btnText: "Continue to Contractor Workbench",
    showPrivacy: false,
  },
};

let selectedRole = "Public";
let isAuthenticated = false;

function selectRole(role) {
  selectedRole = ROLE_META[role] ? role : "Public";
  document.querySelectorAll(".role-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.role === selectedRole);
  });
  const meta = ROLE_META[selectedRole];
  document.getElementById("roleSummary").textContent = meta.summary;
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
  document.getElementById("themeToggleBtn").textContent = dark ? "Light Glass" : "Dark Glass";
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

  document.querySelectorAll(".role-tab").forEach((btn) => {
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
      errEl.textContent = "Please enter your Contractor Firm Name.";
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
