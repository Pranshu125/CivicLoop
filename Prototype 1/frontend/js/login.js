import { apiJSON, initSavedTheme, toggleAndSaveTheme } from "./api_client.js";

const ROLE_META = {
  Public: {
    allowRegister: true,
    summary: "Report neighborhood issues, link social posts, follow daily repair logs, and write off solved work.",
    nameLabel: "Full Name",
    namePlaceholder: "Enter your full name",
    orgLabel: "Neighborhood / Ward (optional)",
    orgPlaceholder: "e.g. Sector 14, Ward 14",
    loginBtn: "Sign In to Citizen Portal",
    registerBtn: "Create Citizen Account",
  },
  "Municipal Corporator": {
    allowRegister: false,
    summary: "Monitor ward complaints, register contractors, allocate field work per firm, and dispatch municipal tickets.",
    nameLabel: "Officer Name",
    namePlaceholder: "",
    orgLabel: "Ward / Jurisdiction",
    orgPlaceholder: "",
    loginBtn: "Sign In to Corporator Desk",
    registerBtn: "",
  },
  Contractor: {
    allowRegister: true,
    summary: "View contracts awarded to your firm, navigate to site, publish daily progress photos, and submit repairs.",
    nameLabel: "Supervisor Name",
    namePlaceholder: "Enter lead engineer name",
    orgLabel: "Contractor Firm Name",
    orgPlaceholder: "e.g. Apex Civil Works",
    loginBtn: "Sign In to Contractor Workbench",
    registerBtn: "Create Contractor Account",
  },
};

let selectedRole = "Public";
let authMode = "login";
let isAuthenticated = false;

function syncFormUI() {
  const meta = ROLE_META[selectedRole];
  if (!meta.allowRegister && authMode === "register") {
    authMode = "login";
  }

  document.querySelectorAll(".role-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.role === selectedRole);
  });
  document.querySelectorAll(".mode-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.mode === authMode);
  });

  document.getElementById("roleSummary").textContent = meta.summary;
  document.getElementById("authModeBar").style.display = meta.allowRegister ? "inline-grid" : "none";
  document.getElementById("headOfficeNotice").style.display = meta.allowRegister ? "none" : "block";

  const regBox = document.getElementById("registerFields");
  regBox.style.display = authMode === "register" ? "flex" : "none";
  document.getElementById("nameLabel").textContent = meta.nameLabel;
  document.getElementById("displayNameInput").placeholder = meta.namePlaceholder;
  document.getElementById("displayNameInput").required = authMode === "register";

  document.getElementById("orgLabel").textContent = meta.orgLabel;
  document.getElementById("orgInput").placeholder = meta.orgPlaceholder;
  document.getElementById("orgInput").required = authMode === "register" && selectedRole === "Contractor";

  document.getElementById("specialtyRow").style.display = authMode === "register" && selectedRole === "Contractor" ? "block" : "none";
  document.getElementById("privacyRow").style.display = authMode === "register" && selectedRole === "Public" ? "block" : "none";
  document.getElementById("passwordInput").autocomplete = authMode === "register" ? "new-password" : "current-password";
  document.getElementById("loginSubmitBtn").textContent = authMode === "register" ? meta.registerBtn : meta.loginBtn;
  document.getElementById("loginError").style.display = "none";
}

function selectRole(role) {
  selectedRole = ROLE_META[role] ? role : "Public";
  syncFormUI();
}

function updateThemeButton() {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  document.getElementById("themeToggleBtn").textContent = dark ? "Light" : "Dark";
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
  document.querySelectorAll(".mode-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      authMode = btn.dataset.mode === "register" ? "register" : "login";
      syncFormUI();
    });
  });

  document.getElementById("themeToggleBtn").addEventListener("click", async () => {
    await toggleAndSaveTheme(isAuthenticated);
    updateThemeButton();
  });

  document.getElementById("loginForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const errEl = document.getElementById("loginError");
    errEl.style.display = "none";

    const username = document.getElementById("usernameInput").value.trim();
    const password = document.getElementById("passwordInput").value;
    if (username.length < 2 || password.length < 4) {
      errEl.textContent = "Please enter your username/email and password.";
      errEl.style.display = "block";
      return;
    }

    const submitBtn = document.getElementById("loginSubmitBtn");
    submitBtn.disabled = true;
    try {
      let res;
      if (authMode === "register") {
        const displayName = document.getElementById("displayNameInput").value.trim();
        const deptOrWard = document.getElementById("orgInput").value.trim();
        if (displayName.length < 2) {
          throw new Error("Please enter at least 2 characters for your full name.");
        }
        if (password.length < 6) {
          throw new Error("Please choose a password with at least 6 characters.");
        }
        if (selectedRole === "Contractor" && deptOrWard.length < 2) {
          throw new Error("Contractor Firm Name is required.");
        }
        res = await apiJSON("/api/auth/register", {
          method: "POST",
          body: {
            role: selectedRole,
            username,
            password,
            display_name: displayName,
            department_or_ward: deptOrWard || null,
            specialty: document.getElementById("specialtyInput").value,
            keep_private: selectedRole === "Public" ? Boolean(document.getElementById("keepPrivateInput").checked) : false,
          },
        });
      } else {
        res = await apiJSON("/api/auth/login", {
          method: "POST",
          body: {
            role: selectedRole,
            username,
            password,
          },
        });
      }
      window.location.href = res.redirect_url || "/citizen";
    } catch (err) {
      errEl.textContent = err.message || "Authentication failed.";
      errEl.style.display = "block";
      submitBtn.disabled = false;
    }
  });
}

init();
