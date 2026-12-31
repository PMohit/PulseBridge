import request from "supertest";
import { createApp } from "../src/app";
import { InMemoryClinicalRepository } from "../src/repositories/clinicalRepository";

describe("PulseBridge REST API & Auth", () => {
  const buildApp = () => createApp(new InMemoryClinicalRepository());

  async function loginAdmin(app: ReturnType<typeof createApp>): Promise<string> {
    const res = await request(app).post("/api/auth/login").send({
      email: "admin@pulsebridge.local",
      password: "PulseBridge!2026",
    });
    expect(res.status).toBe(200);
    return res.body.token;
  }

  it("exposes public /health endpoint", async () => {
    const app = buildApp();
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", service: "pulsebridge" });
  });

  it("blocks unauthenticated requests to clinical routes and rejects bad credentials", async () => {
    const app = buildApp();

    const unauth = await request(app).get("/api/patients");
    expect(unauth.status).toBe(401);

    const badLogin = await request(app).post("/api/auth/login").send({
      email: "admin@pulsebridge.local",
      password: "wrong-password",
    });
    expect(badLogin.status).toBe(401);
  });

  it("ingests a FHIR R4 Bundle, triggers alerts, and returns patient detail", async () => {
    const app = buildApp();
    const token = await loginAdmin(app);

    const intakeRes = await request(app)
      .post("/api/intake/fhir")
      .set("Authorization", `Bearer ${token}`)
      .send({
        resourceType: "Bundle",
        type: "collection",
        entry: [
          {
            resource: {
              resourceType: "Patient",
              id: "pat-501",
              name: [{ family: "Shrestha", given: ["Maya"] }],
              gender: "female",
              birthDate: "1991-03-14",
            },
          },
          {
            resource: {
              resourceType: "Observation",
              id: "obs-501",
              status: "final",
              code: {
                coding: [{ code: "8480-6", display: "Systolic blood pressure" }],
              },
              subject: { reference: "Patient/pat-501" },
              valueQuantity: { value: 184, unit: "mmHg" },
            },
          },
        ],
      });

    expect(intakeRes.status).toBe(201);
    expect(intakeRes.body.alerts).toHaveLength(1);
    expect(intakeRes.body.alerts[0].severity).toBe("critical");

    const detailRes = await request(app)
      .get("/api/patients/pat-501")
      .set("Authorization", `Bearer ${token}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.firstName).toBe("Maya");
    expect(detailRes.body.alerts).toHaveLength(1);
  });

  it("ingests an HL7 v2 message and updates dashboard stats", async () => {
    const app = buildApp();
    const token = await loginAdmin(app);

    const hl7 = [
      "MSH|^~\\&|EHR|CLINIC|PB|LAB|20261231093000||ORU^R01|M100|P|2.5",
      "PID|1||PAT-888||Rai^Bikash||19840905|M",
      "OBX|1|NM|59408-5^Oxygen saturation^LN||88|%|||||F",
    ].join("\n");

    const res = await request(app)
      .post("/api/intake/hl7")
      .set("Authorization", `Bearer ${token}`)
      .send({ message: hl7 });

    expect(res.status).toBe(201);
    expect(res.body.bundle.patient.externalId).toBe("PAT-888");

    const statsRes = await request(app)
      .get("/api/stats")
      .set("Authorization", `Bearer ${token}`);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body).toMatchObject({
      patients: 1,
      observations: 1,
      alerts: 1,
      criticalAlerts: 1,
    });
  });

  it("returns 400 on malformed FHIR intake payloads", async () => {
    const app = buildApp();
    const token = await loginAdmin(app);

    const res = await request(app)
      .post("/api/intake/fhir")
      .set("Authorization", `Bearer ${token}`)
      .send({ resourceType: "Bundle", entry: [] });

    expect(res.status).toBe(400);
  });
});
