import { Pool } from "pg";
import {
  ClinicalAlert,
  NormalizedEncounter,
  NormalizedIntakeBundle,
  NormalizedObservation,
  NormalizedPatient,
} from "../models/clinical";

export interface PatientRecordSummary extends NormalizedPatient {
  encounterCount: number;
  observationCount: number;
  alertCount: number;
}

export interface PatientDetail extends NormalizedPatient {
  encounters: NormalizedEncounter[];
  observations: NormalizedObservation[];
  alerts: ClinicalAlert[];
}

export interface DashboardStats {
  patients: number;
  encounters: number;
  observations: number;
  alerts: number;
  criticalAlerts: number;
}

export interface SaveIntakeResult {
  bundle: NormalizedIntakeBundle;
  alerts: ClinicalAlert[];
}

export interface ClinicalRepository {
  saveIntake(bundle: NormalizedIntakeBundle, alerts: ClinicalAlert[]): Promise<SaveIntakeResult>;
  saveAlerts(alerts: ClinicalAlert[]): Promise<void>;
  listPatients(): Promise<PatientRecordSummary[]>;
  getPatientDetail(externalId: string): Promise<PatientDetail | null>;
  listAlerts(): Promise<ClinicalAlert[]>;
  getStats(): Promise<DashboardStats>;
}

export class InMemoryClinicalRepository implements ClinicalRepository {
  private patients = new Map<string, NormalizedPatient>();
  private encounters = new Map<string, NormalizedEncounter>();
  private observations = new Map<string, NormalizedObservation>();
  private alerts: ClinicalAlert[] = [];

  async saveIntake(bundle: NormalizedIntakeBundle, alerts: ClinicalAlert[]): Promise<SaveIntakeResult> {
    this.patients.set(bundle.patient.externalId, bundle.patient);
    for (const enc of bundle.encounters) {
      this.encounters.set(enc.externalId, enc);
    }
    for (const obs of bundle.observations) {
      this.observations.set(obs.externalId, obs);
    }

    await this.saveAlerts(alerts);

    return { bundle, alerts };
  }

  async saveAlerts(alerts: ClinicalAlert[]): Promise<void> {
    if (alerts.length === 0) return;
    const incomingObsIds = new Set(alerts.map((a) => a.observationExternalId));
    this.alerts = [
      ...alerts,
      ...this.alerts.filter((existing) => !incomingObsIds.has(existing.observationExternalId)),
    ];
  }

  async listPatients(): Promise<PatientRecordSummary[]> {
    const allEncounters = [...this.encounters.values()];
    const allObservations = [...this.observations.values()];

    return [...this.patients.values()].map((p) => ({
      ...p,
      encounterCount: allEncounters.filter((e) => e.patientExternalId === p.externalId).length,
      observationCount: allObservations.filter((o) => o.patientExternalId === p.externalId).length,
      alertCount: this.alerts.filter((a) => a.patientExternalId === p.externalId).length,
    }));
  }

  async getPatientDetail(externalId: string): Promise<PatientDetail | null> {
    const patient = this.patients.get(externalId);
    if (!patient) {
      return null;
    }

    return {
      ...patient,
      encounters: [...this.encounters.values()].filter((e) => e.patientExternalId === externalId),
      observations: [...this.observations.values()].filter((o) => o.patientExternalId === externalId),
      alerts: this.alerts.filter((a) => a.patientExternalId === externalId),
    };
  }

  async listAlerts(): Promise<ClinicalAlert[]> {
    return [...this.alerts];
  }

  async getStats(): Promise<DashboardStats> {
    return {
      patients: this.patients.size,
      encounters: this.encounters.size,
      observations: this.observations.size,
      alerts: this.alerts.length,
      criticalAlerts: this.alerts.filter((a) => a.severity === "critical").length,
    };
  }
}

export class PostgresClinicalRepository implements ClinicalRepository {
  constructor(private readonly pool: Pool) {}

  async saveIntake(bundle: NormalizedIntakeBundle, alerts: ClinicalAlert[]): Promise<SaveIntakeResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const patientRes = await client.query<{ id: string }>(
        `INSERT INTO patients (external_id, first_name, last_name, gender, birth_date, phone)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (external_id) DO UPDATE SET
           first_name = EXCLUDED.first_name,
           last_name = EXCLUDED.last_name,
           gender = EXCLUDED.gender,
           birth_date = EXCLUDED.birth_date,
           phone = COALESCE(EXCLUDED.phone, patients.phone),
           updated_at = NOW()
         RETURNING id`,
        [
          bundle.patient.externalId,
          bundle.patient.firstName,
          bundle.patient.lastName,
          bundle.patient.gender,
          bundle.patient.birthDate,
          bundle.patient.phone ?? null,
        ],
      );
      const patientDbId = patientRes.rows[0].id;

      const encounterDbMap = new Map<string, string>();
      for (const enc of bundle.encounters) {
        const encRes = await client.query<{ id: string }>(
          `INSERT INTO encounters (external_id, patient_id, status, encounter_class, started_at)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (external_id) DO UPDATE SET
             status = EXCLUDED.status,
             encounter_class = EXCLUDED.encounter_class,
             started_at = EXCLUDED.started_at
           RETURNING id`,
          [enc.externalId, patientDbId, enc.status, enc.encounterClass, enc.startedAt],
        );
        encounterDbMap.set(enc.externalId, encRes.rows[0].id);
      }

      const obsDbMap = new Map<string, string>();
      for (const obs of bundle.observations) {
        const encounterDbId = obs.encounterExternalId
          ? encounterDbMap.get(obs.encounterExternalId) ?? null
          : null;
        const obsRes = await client.query<{ id: string }>(
          `INSERT INTO observations (external_id, patient_id, encounter_id, code, display, value, unit, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (external_id) DO UPDATE SET
             value = EXCLUDED.value,
             unit = EXCLUDED.unit,
             recorded_at = EXCLUDED.recorded_at
           RETURNING id`,
          [
            obs.externalId,
            patientDbId,
            encounterDbId,
            obs.code,
            obs.display,
            obs.value,
            obs.unit,
            obs.recordedAt,
          ],
        );
        obsDbMap.set(obs.externalId, obsRes.rows[0].id);
      }

      for (const alert of alerts) {
        const obsDbId = obsDbMap.get(alert.observationExternalId);
        if (!obsDbId) continue;

        await client.query(`DELETE FROM clinical_alerts WHERE observation_id = $1`, [obsDbId]);
        await client.query(
          `INSERT INTO clinical_alerts (observation_id, patient_id, code, severity, message)
           VALUES ($1, $2, $3, $4, $5)`,
          [obsDbId, patientDbId, alert.code, alert.severity, alert.message],
        );
      }

      await client.query("COMMIT");
      return { bundle, alerts };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async saveAlerts(alerts: ClinicalAlert[]): Promise<void> {
    if (alerts.length === 0) return;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const alert of alerts) {
        const res = await client.query<{ obs_id: string; patient_id: string }>(
          `SELECT o.id AS obs_id, o.patient_id
           FROM observations o
           JOIN patients p ON p.id = o.patient_id
           WHERE o.external_id = $1 AND p.external_id = $2`,
          [alert.observationExternalId, alert.patientExternalId],
        );
        if (res.rows.length === 0) continue;

        const { obs_id: obsDbId, patient_id: patientDbId } = res.rows[0];
        await client.query(`DELETE FROM clinical_alerts WHERE observation_id = $1`, [obsDbId]);
        await client.query(
          `INSERT INTO clinical_alerts (observation_id, patient_id, code, severity, message)
           VALUES ($1, $2, $3, $4, $5)`,
          [obsDbId, patientDbId, alert.code, alert.severity, alert.message],
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async listPatients(): Promise<PatientRecordSummary[]> {
    const res = await this.pool.query<{
      external_id: string;
      first_name: string;
      last_name: string;
      gender: NormalizedPatient["gender"];
      birth_date: Date;
      phone: string | null;
      encounter_count: string;
      observation_count: string;
      alert_count: string;
    }>(
      `SELECT p.external_id, p.first_name, p.last_name, p.gender, p.birth_date, p.phone,
              COUNT(DISTINCT e.id) AS encounter_count,
              COUNT(DISTINCT o.id) AS observation_count,
              COUNT(DISTINCT a.id) AS alert_count
       FROM patients p
       LEFT JOIN encounters e ON e.patient_id = p.id
       LEFT JOIN observations o ON o.patient_id = p.id
       LEFT JOIN clinical_alerts a ON a.patient_id = p.id
       GROUP BY p.id
       ORDER BY p.updated_at DESC`,
    );

    return res.rows.map((r) => ({
      externalId: r.external_id,
      firstName: r.first_name,
      lastName: r.last_name,
      gender: r.gender,
      birthDate: r.birth_date.toISOString().slice(0, 10),
      ...(r.phone ? { phone: r.phone } : {}),
      encounterCount: Number(r.encounter_count),
      observationCount: Number(r.observation_count),
      alertCount: Number(r.alert_count),
    }));
  }

  async getPatientDetail(externalId: string): Promise<PatientDetail | null> {
    const pRes = await this.pool.query<{
      id: string;
      external_id: string;
      first_name: string;
      last_name: string;
      gender: NormalizedPatient["gender"];
      birth_date: Date;
      phone: string | null;
    }>(
      `SELECT id, external_id, first_name, last_name, gender, birth_date, phone
       FROM patients WHERE external_id = $1`,
      [externalId],
    );

    if (pRes.rows.length === 0) return null;
    const p = pRes.rows[0];

    const [encRes, obsRes, alertRes] = await Promise.all([
      this.pool.query<{
        external_id: string;
        status: string;
        encounter_class: string;
        started_at: Date;
      }>(
        `SELECT external_id, status, encounter_class, started_at
         FROM encounters WHERE patient_id = $1 ORDER BY started_at DESC`,
        [p.id],
      ),
      this.pool.query<{
        external_id: string;
        encounter_external_id: string | null;
        code: string;
        display: string;
        value: number;
        unit: string;
        recorded_at: Date;
      }>(
        `SELECT o.external_id, e.external_id AS encounter_external_id,
                o.code, o.display, o.value, o.unit, o.recorded_at
         FROM observations o
         LEFT JOIN encounters e ON e.id = o.encounter_id
         WHERE o.patient_id = $1
         ORDER BY o.recorded_at DESC`,
        [p.id],
      ),
      this.pool.query<{
        obs_external_id: string;
        code: string;
        severity: ClinicalAlert["severity"];
        message: string;
      }>(
        `SELECT o.external_id AS obs_external_id, a.code, a.severity, a.message
         FROM clinical_alerts a
         JOIN observations o ON o.id = a.observation_id
         WHERE a.patient_id = $1
         ORDER BY a.created_at DESC`,
        [p.id],
      ),
    ]);

    return {
      externalId: p.external_id,
      firstName: p.first_name,
      lastName: p.last_name,
      gender: p.gender,
      birthDate: p.birth_date.toISOString().slice(0, 10),
      ...(p.phone ? { phone: p.phone } : {}),
      encounters: encRes.rows.map((e) => ({
        externalId: e.external_id,
        patientExternalId: p.external_id,
        status: e.status,
        encounterClass: e.encounter_class,
        startedAt: e.started_at.toISOString(),
      })),
      observations: obsRes.rows.map((o) => ({
        externalId: o.external_id,
        patientExternalId: p.external_id,
        ...(o.encounter_external_id ? { encounterExternalId: o.encounter_external_id } : {}),
        code: o.code,
        display: o.display,
        value: o.value,
        unit: o.unit,
        recordedAt: o.recorded_at.toISOString(),
      })),
      alerts: alertRes.rows.map((a) => ({
        observationExternalId: a.obs_external_id,
        patientExternalId: p.external_id,
        code: a.code,
        severity: a.severity,
        message: a.message,
      })),
    };
  }

  async listAlerts(): Promise<ClinicalAlert[]> {
    const res = await this.pool.query<{
      obs_external_id: string;
      patient_external_id: string;
      code: string;
      severity: ClinicalAlert["severity"];
      message: string;
    }>(
      `SELECT o.external_id AS obs_external_id, p.external_id AS patient_external_id,
              a.code, a.severity, a.message
       FROM clinical_alerts a
       JOIN observations o ON o.id = a.observation_id
       JOIN patients p ON p.id = a.patient_id
       ORDER BY a.created_at DESC
       LIMIT 100`,
    );

    return res.rows.map((r) => ({
      observationExternalId: r.obs_external_id,
      patientExternalId: r.patient_external_id,
      code: r.code,
      severity: r.severity,
      message: r.message,
    }));
  }

  async getStats(): Promise<DashboardStats> {
    const res = await this.pool.query<{
      patients: string;
      encounters: string;
      observations: string;
      alerts: string;
      critical_alerts: string;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM patients) AS patients,
         (SELECT COUNT(*) FROM encounters) AS encounters,
         (SELECT COUNT(*) FROM observations) AS observations,
         (SELECT COUNT(*) FROM clinical_alerts) AS alerts,
         (SELECT COUNT(*) FROM clinical_alerts WHERE severity = 'critical') AS critical_alerts`,
    );
    const row = res.rows[0];
    return {
      patients: Number(row.patients),
      encounters: Number(row.encounters),
      observations: Number(row.observations),
      alerts: Number(row.alerts),
      criticalAlerts: Number(row.critical_alerts),
    };
  }
}
