"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

const TOKEN_KEY = "pulsebridge_admin_token";

interface DashboardStats {
  patients: number;
  encounters: number;
  observations: number;
  alerts: number;
  criticalAlerts: number;
}

interface ClinicalAlert {
  observationExternalId: string;
  patientExternalId: string;
  code: string;
  severity: "warning" | "critical";
  message: string;
}

interface PatientSummary {
  externalId: string;
  firstName: string;
  lastName: string;
  gender: string;
  birthDate: string;
  observationCount: number;
}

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
          coding: [
            {
              system: "http://loinc.org",
              code: "8480-6",
              display: "Systolic blood pressure",
            },
          ],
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

export default function HomePage() {
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);

  const [format, setFormat] = useState<"fhir" | "hl7">("fhir");
  const [payloadText, setPayloadText] = useState(() => JSON.stringify(SAMPLE_FHIR, null, 2));
  const [intakeStatus, setIntakeStatus] = useState("Idle");
  const [intakeError, setIntakeError] = useState<string | null>(null);
  const [intakeResponse, setIntakeResponse] = useState(
    "Submit a payload to see normalized output and triggered alerts.",
  );

  const [stats, setStats] = useState<DashboardStats>({
    patients: 0,
    encounters: 0,
    observations: 0,
    alerts: 0,
    criticalAlerts: 0,
  });
  const [alerts, setAlerts] = useState<ClinicalAlert[]>([]);
  const [patients, setPatients] = useState<PatientSummary[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<string | null>(null);

  const apiFetch = useCallback(async <T,>(url: string, options: RequestInit = {}): Promise<T> => {
    const token = typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
    const res = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });

    if (res.status === 401 && url !== "/api/auth/login") {
      localStorage.removeItem(TOKEN_KEY);
      setAdminEmail(null);
      throw new Error("Session expired. Please sign in again.");
    }

    const data = (await res.json()) as T & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }, []);

  const refreshDashboard = useCallback(async () => {
    const [s, a, p] = await Promise.all([
      apiFetch<DashboardStats>("/api/stats"),
      apiFetch<{ alerts: ClinicalAlert[] }>("/api/alerts"),
      apiFetch<{ patients: PatientSummary[] }>("/api/patients"),
    ]);
    setStats(s);
    setAlerts(a.alerts);
    setPatients(p.patients);
  }, [apiFetch]);

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) return;
    apiFetch<{ user: { sub: string } }>("/api/auth/me")
      .then((me) => {
        setAdminEmail(me.user.sub);
        return refreshDashboard();
      })
      .catch(() => {
        localStorage.removeItem(TOKEN_KEY);
      });
  }, [apiFetch, refreshDashboard]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      const res = await apiFetch<{ token: string; user: { email: string } }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: emailInput, password: passwordInput }),
      });
      localStorage.setItem(TOKEN_KEY, res.token);
      setAdminEmail(res.user.email);
      await refreshDashboard();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Login failed");
    }
  };

  const handleSwitchFormat = (next: "fhir" | "hl7") => {
    setFormat(next);
    setIntakeError(null);
    setPayloadText(next === "fhir" ? JSON.stringify(SAMPLE_FHIR, null, 2) : SAMPLE_HL7);
  };

  const handleSubmitIntake = async () => {
    setIntakeError(null);
    setIntakeStatus("Sending...");
    try {
      const endpoint = format === "fhir" ? "/api/intake/fhir" : "/api/intake/hl7";
      const body =
        format === "fhir" ? JSON.parse(payloadText) : { message: payloadText };

      const result = await apiFetch(endpoint, {
        method: "POST",
        body: JSON.stringify(body),
      });
      setIntakeStatus("201 Created");
      setIntakeResponse(JSON.stringify(result, null, 2));
      await refreshDashboard();
    } catch (err) {
      setIntakeStatus("Error");
      setIntakeError(err instanceof Error ? err.message : "Intake failed");
    }
  };

  const handleInspect = async (externalId: string) => {
    const detail = await apiFetch(`/api/patients/${encodeURIComponent(externalId)}`);
    setSelectedDetail(JSON.stringify(detail, null, 2));
  };

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            PB
          </span>
          <div>
            <h1 className="brand-title">PulseBridge</h1>
            <p className="brand-sub">Next.js + Express HL7 v2 &amp; FHIR R4 Console</p>
          </div>
        </div>
        {adminEmail && (
          <div className="topbar-actions">
            <span className="user-pill">{adminEmail}</span>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                localStorage.removeItem(TOKEN_KEY);
                setAdminEmail(null);
              }}
            >
              Sign Out
            </button>
          </div>
        )}
      </header>

      <main className="container">
        {!adminEmail ? (
          <section className="login-card" aria-labelledby="login-heading">
            <h2 id="login-heading">Admin Sign In</h2>
            <p className="muted">
              Authenticate with your PulseBridge credentials to inspect live clinical intake and
              alerts.
            </p>
            <form onSubmit={handleLogin} className="stack">
              <div className="field">
                <label htmlFor="login-email">Email</label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="admin@pulsebridge.local"
                />
              </div>
              <div className="field">
                <label htmlFor="login-password">Password</label>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="••••••••••••"
                />
              </div>
              {loginError && (
                <p className="error-banner" role="alert">
                  {loginError}
                </p>
              )}
              <div className="row-actions">
                <button type="submit" className="btn btn-primary">
                  Sign In
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setEmailInput("admin@pulsebridge.local");
                    setPasswordInput("PulseBridge!2026");
                  }}
                >
                  Fill Local Dev Credentials
                </button>
              </div>
            </form>
            <p className="hint">
              Default local credentials: <code>admin@pulsebridge.local</code> /{" "}
              <code>PulseBridge!2026</code>
            </p>
          </section>
        ) : (
          <section>
            <div className="kpi-grid" aria-label="Clinical metrics">
              <article className="kpi-card">
                <span className="kpi-label">Patients</span>
                <strong className="kpi-value">{stats.patients}</strong>
              </article>
              <article className="kpi-card">
                <span className="kpi-label">Encounters</span>
                <strong className="kpi-value">{stats.encounters}</strong>
              </article>
              <article className="kpi-card">
                <span className="kpi-label">Observations</span>
                <strong className="kpi-value">{stats.observations}</strong>
              </article>
              <article className="kpi-card">
                <span className="kpi-label">Alerts (Critical)</span>
                <strong className="kpi-value">
                  {stats.alerts} ({stats.criticalAlerts})
                </strong>
              </article>
            </div>

            <div className="workspace-grid">
              <section className="panel" aria-labelledby="intake-heading">
                <div className="panel-header">
                  <h2 id="intake-heading">Live Intake Simulator</h2>
                  <div className="tab-group" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={format === "fhir"}
                      className={`tab-btn ${format === "fhir" ? "active" : ""}`}
                      onClick={() => handleSwitchFormat("fhir")}
                    >
                      FHIR R4 JSON
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={format === "hl7"}
                      className={`tab-btn ${format === "hl7" ? "active" : ""}`}
                      onClick={() => handleSwitchFormat("hl7")}
                    >
                      HL7 v2 Message
                    </button>
                  </div>
                </div>

                <div className="stack">
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => handleSwitchFormat(format)}
                    >
                      Load Sample Payload
                    </button>
                    <button type="button" className="btn btn-primary" onClick={handleSubmitIntake}>
                      Send to Intake API
                    </button>
                  </div>

                  <textarea
                    rows={12}
                    spellCheck={false}
                    aria-label="Clinical payload input"
                    value={payloadText}
                    onChange={(e) => setPayloadText(e.target.value)}
                  />

                  {intakeError && (
                    <p className="error-banner" role="alert">
                      {intakeError}
                    </p>
                  )}

                  <div className="output-block">
                    <div className="output-header">
                      <span>API Response</span>
                      <span
                        className={
                          intakeStatus === "201 Created"
                            ? "status-ok"
                            : intakeStatus === "Error"
                              ? "status-err"
                              : ""
                        }
                      >
                        {intakeStatus}
                      </span>
                    </div>
                    <pre>{intakeResponse}</pre>
                  </div>
                </div>
              </section>

              <div className="stack">
                <section className="panel" aria-labelledby="alerts-heading">
                  <div className="panel-header">
                    <h2 id="alerts-heading">Clinical Alerts</h2>
                    <button type="button" className="btn btn-ghost" onClick={refreshDashboard}>
                      Refresh
                    </button>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">Severity</th>
                          <th scope="col">Patient</th>
                          <th scope="col">Code</th>
                          <th scope="col">Message</th>
                        </tr>
                      </thead>
                      <tbody>
                        {alerts.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="muted">
                              No alerts recorded yet.
                            </td>
                          </tr>
                        ) : (
                          alerts.map((a) => (
                            <tr key={`${a.observationExternalId}-${a.code}`}>
                              <td>
                                <span
                                  className={`badge ${
                                    a.severity === "critical" ? "badge-critical" : "badge-warning"
                                  }`}
                                >
                                  {a.severity}
                                </span>
                              </td>
                              <td>{a.patientExternalId}</td>
                              <td>{a.code}</td>
                              <td>{a.message}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="panel" aria-labelledby="patients-heading">
                  <div className="panel-header">
                    <h2 id="patients-heading">Ingested Patients</h2>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">Patient ID</th>
                          <th scope="col">Name</th>
                          <th scope="col">DOB / Gender</th>
                          <th scope="col">Obs</th>
                          <th scope="col">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {patients.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="muted">
                              No patients ingested yet.
                            </td>
                          </tr>
                        ) : (
                          patients.map((p) => (
                            <tr key={p.externalId}>
                              <td>{p.externalId}</td>
                              <td>
                                {p.firstName} {p.lastName}
                              </td>
                              <td>
                                {p.birthDate} ({p.gender})
                              </td>
                              <td>{p.observationCount}</td>
                              <td>
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  onClick={() => handleInspect(p.externalId)}
                                >
                                  Inspect
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                {selectedDetail && (
                  <section className="panel" aria-labelledby="detail-heading">
                    <div className="panel-header">
                      <h2 id="detail-heading">Patient Record Detail</h2>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => setSelectedDetail(null)}
                      >
                        Close
                      </button>
                    </div>
                    <pre>{selectedDetail}</pre>
                  </section>
                )}
              </div>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
