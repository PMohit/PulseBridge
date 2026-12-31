export type AdministrativeGender = "male" | "female" | "other" | "unknown";

export type AlertSeverity = "warning" | "critical";

export type SourceFormat = "fhir_r4" | "hl7_v2";

export interface NormalizedPatient {
  externalId: string;
  firstName: string;
  lastName: string;
  gender: AdministrativeGender;
  birthDate: string; // YYYY-MM-DD
  phone?: string;
}

export interface NormalizedEncounter {
  externalId: string;
  patientExternalId: string;
  status: string;
  encounterClass: string;
  startedAt: string; // ISO-8601
}

export interface NormalizedObservation {
  externalId: string;
  patientExternalId: string;
  encounterExternalId?: string;
  code: string;
  display: string;
  value: number;
  unit: string;
  recordedAt: string; // ISO-8601
}

export interface ClinicalAlert {
  observationExternalId: string;
  patientExternalId: string;
  code: string;
  severity: AlertSeverity;
  message: string;
}

export interface NormalizedIntakeBundle {
  sourceFormat: SourceFormat;
  patient: NormalizedPatient;
  encounters: NormalizedEncounter[];
  observations: NormalizedObservation[];
}
