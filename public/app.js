const TOKEN_KEY = "pulsebridge_admin_token";

const SAMPLE_FHIR = {
  resourceType: "Bundle",
  type: "collection",
  entry: [
    {
      resource: {
        resourceType: "Patient",
        id: "pat-101",
        name: [{ family: "Thapa", given: ["Sita"] }],
        gender: "female",
        birthDate: "1988-11-20",
        telecom: [{ system: "phone", value: "+977-9841000000" }],
      },
    },
    {
      resource: {
        resourceType: "Encounter",
        id: "enc-201",
        status: "in-progress",
        class: { code: "AMB", display: "ambulatory" },
        subject: { reference: "Patient/pat-101" },
        period: { start: new Date().toISOString() },
      },
    },
    {
      resource: {
        resourceType: "Observation",
        id: "obs-301",
        status: "final",
        code: {
          coding: [{ system: "http://loinc.org", code: "8480-6", display: "Systolic blood pressure" }],
        },
        subject: { reference: "Patient/pat-101" },
        encounter: { reference: "Encounter/enc-201" },
        effectiveDateTime: new Date().toISOString(),
        valueQuantity: { value: 185, unit: "mmHg" },
      },
    },
  ],
};

const SAMPLE_HL7 = [
  "MSH|^~\\&|EHR|CLINIC|PULSEBRIDGE|LAB|20261231093000||ORU^R01|MSG9001|P|2.5",
  "PID|1||PAT-7001^^^HOSP||Adhikari^Prakash||19850612|M|||Kathmandu||+977-9811111111",
  "PV1|1|O|OPD-2||||||||||||||||V-9001|||||||||||||||||||||||||20261231091500",
  "OBX|1|NM|8480-6^Systolic blood pressure^LN||155|mmHg|||||F|||20261231092000",
  "OBX|2|NM|59408-5^Oxygen saturation^LN||89|%|||||F|||20261231092000",
].join("\n");

let activeFormat = "fhir";

const el = {
  loginView: document.getElementById("login-view"),
  dashboardView: document.getElementById("dashboard-view"),
  topbarActions: document.getElementById("topbar-actions"),
  adminBadge: document.getElementById("admin-email-badge"),
  loginForm: document.getElementById("login-form"),
  loginEmail: document.getElementById("login-email"),
  loginPassword: document.getElementById("login-password"),
  loginError: document.getElementById("login-error"),
  fillDemoBtn: document.getElementById("fill-demo-btn"),
  logoutBtn: document.getElementById("logout-btn"),
  statPatients: document.getElementById("stat-patients"),
  statEncounters: document.getElementById("stat-encounters"),
  statObservations: document.getElementById("stat-observations"),
  statAlerts: document.getElementById("stat-alerts"),
  payloadInput: document.getElementById("intake-payload"),
  loadSampleBtn: document.getElementById("load-sample-btn"),
  submitIntakeBtn: document.getElementById("submit-intake-btn"),
  intakeError: document.getElementById("intake-error"),
  intakeStatus: document.getElementById("intake-status"),
  intakeResponse: document.getElementById("intake-response"),
  alertsTbody: document.getElementById("alerts-tbody"),
  patientsTbody: document.getElementById("patients-tbody"),
  refreshBtn: document.getElementById("refresh-btn"),
  detailPanel: document.getElementById("detail-panel"),
  detailPre: document.getElementById("patient-detail-pre"),
  closeDetailBtn: document.getElementById("close-detail-btn"),
};

function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

async function apiFetch(url, options = {}) {
  const token = getToken();
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const res = await fetch(url, { ...options, headers });
  if (res.status === 401 && url !== "/api/auth/login") {
    localStorage.removeItem(TOKEN_KEY);
    showLogin();
    throw new Error("Session expired. Please sign in again.");
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function showLogin() {
  el.loginView.hidden = false;
  el.dashboardView.hidden = true;
  el.topbarActions.hidden = true;
}

function showDashboard(email) {
  el.loginView.hidden = true;
  el.dashboardView.hidden = false;
  el.topbarActions.hidden = false;
  el.adminBadge.textContent = email;
  loadSample();
  refreshDashboard();
}

function loadSample() {
  el.intakeError.hidden = true;
  el.payloadInput.value =
    activeFormat === "fhir" ? JSON.stringify(SAMPLE_FHIR, null, 2) : SAMPLE_HL7;
}

function renderAlerts(alerts) {
  el.alertsTbody.textContent = "";
  if (!alerts.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 4;
    td.className = "muted";
    td.textContent = "No alerts recorded yet.";
    tr.appendChild(td);
    el.alertsTbody.appendChild(tr);
    return;
  }

  for (const alert of alerts) {
    const tr = document.createElement("tr");

    const sevTd = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = `badge badge-${alert.severity === "critical" ? "critical" : "warning"}`;
    badge.textContent = alert.severity;
    sevTd.appendChild(badge);

    const patTd = document.createElement("td");
    patTd.textContent = alert.patientExternalId;

    const codeTd = document.createElement("td");
    codeTd.textContent = alert.code;

    const msgTd = document.createElement("td");
    msgTd.textContent = alert.message;

    tr.append(sevTd, patTd, codeTd, msgTd);
    el.alertsTbody.appendChild(tr);
  }
}

function renderPatients(patients) {
  el.patientsTbody.textContent = "";
  if (!patients.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 5;
    td.className = "muted";
    td.textContent = "No patients ingested yet.";
    tr.appendChild(td);
    el.patientsTbody.appendChild(tr);
    return;
  }

  for (const p of patients) {
    const tr = document.createElement("tr");

    const idTd = document.createElement("td");
    idTd.textContent = p.externalId;

    const nameTd = document.createElement("td");
    nameTd.textContent = `${p.firstName} ${p.lastName}`;

    const dobTd = document.createElement("td");
    dobTd.textContent = `${p.birthDate} (${p.gender})`;

    const obsTd = document.createElement("td");
    obsTd.textContent = String(p.observationCount);

    const actionTd = document.createElement("td");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-secondary";
    btn.textContent = "Inspect";
    btn.addEventListener("click", () => inspectPatient(p.externalId));
    actionTd.appendChild(btn);

    tr.append(idTd, nameTd, dobTd, obsTd, actionTd);
    el.patientsTbody.appendChild(tr);
  }
}

async function inspectPatient(externalId) {
  const detail = await apiFetch(`/api/patients/${encodeURIComponent(externalId)}`);
  el.detailPre.textContent = JSON.stringify(detail, null, 2);
  el.detailPanel.hidden = false;
}

async function refreshDashboard() {
  const [stats, alertsRes, patientsRes] = await Promise.all([
    apiFetch("/api/stats"),
    apiFetch("/api/alerts"),
    apiFetch("/api/patients"),
  ]);

  el.statPatients.textContent = String(stats.patients);
  el.statEncounters.textContent = String(stats.encounters);
  el.statObservations.textContent = String(stats.observations);
  el.statAlerts.textContent = `${stats.alerts} (${stats.criticalAlerts})`;

  renderAlerts(alertsRes.alerts);
  renderPatients(patientsRes.patients);
}

el.fillDemoBtn.addEventListener("click", () => {
  el.loginEmail.value = "admin@pulsebridge.local";
  el.loginPassword.value = "PulseBridge!2026";
});

el.loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  el.loginError.hidden = true;
  try {
    const res = await apiFetch("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: el.loginEmail.value,
        password: el.loginPassword.value,
      }),
    });
    localStorage.setItem(TOKEN_KEY, res.token);
    showDashboard(res.user.email);
  } catch (err) {
    el.loginError.textContent = err.message;
    el.loginError.hidden = false;
  }
});

el.logoutBtn.addEventListener("click", () => {
  localStorage.removeItem(TOKEN_KEY);
  showLogin();
});

for (const tabBtn of document.querySelectorAll(".tab-btn")) {
  tabBtn.addEventListener("click", () => {
    activeFormat = tabBtn.dataset.format;
    for (const b of document.querySelectorAll(".tab-btn")) {
      const isSelected = b === tabBtn;
      b.classList.toggle("active", isSelected);
      b.setAttribute("aria-selected", String(isSelected));
    }
    loadSample();
  });
}

el.loadSampleBtn.addEventListener("click", loadSample);
el.refreshBtn.addEventListener("click", refreshDashboard);
el.closeDetailBtn.addEventListener("click", () => {
  el.detailPanel.hidden = true;
});

el.submitIntakeBtn.addEventListener("click", async () => {
  el.intakeError.hidden = true;
  el.intakeStatus.textContent = "Sending...";
  el.intakeStatus.className = "status-tag";

  try {
    let body;
    let endpoint;
    if (activeFormat === "fhir") {
      endpoint = "/api/intake/fhir";
      body = JSON.parse(el.payloadInput.value);
    } else {
      endpoint = "/api/intake/hl7";
      body = { message: el.payloadInput.value };
    }

    const result = await apiFetch(endpoint, {
      method: "POST",
      body: JSON.stringify(body),
    });

    el.intakeStatus.textContent = "201 Created";
    el.intakeStatus.className = "status-tag status-ok";
    el.intakeResponse.textContent = JSON.stringify(result, null, 2);
    await refreshDashboard();
  } catch (err) {
    el.intakeStatus.textContent = "Error";
    el.intakeStatus.className = "status-tag status-err";
    el.intakeError.textContent = err.message;
    el.intakeError.hidden = false;
  }
});

(async function bootstrap() {
  if (!getToken()) {
    showLogin();
    return;
  }
  try {
    const me = await apiFetch("/api/auth/me");
    showDashboard(me.user.sub);
  } catch {
    showLogin();
  }
})();
