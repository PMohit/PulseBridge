import {
  NormalizedEncounter,
  NormalizedIntakeBundle,
  NormalizedObservation,
  NormalizedPatient,
} from "../models/clinical";
import { FhirBundle, FhirEncounter, FhirObservation, FhirPatient } from "../models/fhir";

export class IntakeValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntakeValidationError";
  }
}

function stripResourcePrefix(reference: string, expectedPrefix: string): string {
  const prefix = `${expectedPrefix}/`;
  return reference.startsWith(prefix) ? reference.slice(prefix.length) : reference;
}

function mapPatient(patient: FhirPatient): NormalizedPatient {
  const primaryName = patient.name[0];
  const phone = patient.telecom?.find((t) => t.system === "phone")?.value;

  return {
    externalId: patient.id,
    firstName: primaryName.given[0],
    lastName: primaryName.family,
    gender: patient.gender,
    birthDate: patient.birthDate,
    ...(phone ? { phone } : {}),
  };
}

function mapEncounter(encounter: FhirEncounter, fallbackTimestamp: string): NormalizedEncounter {
  return {
    externalId: encounter.id,
    patientExternalId: stripResourcePrefix(encounter.subject.reference, "Patient"),
    status: encounter.status,
    encounterClass: encounter.class.code,
    startedAt: encounter.period?.start ?? fallbackTimestamp,
  };
}

function mapObservation(obs: FhirObservation, fallbackTimestamp: string): NormalizedObservation {
  const coding = obs.code.coding[0];

  return {
    externalId: obs.id,
    patientExternalId: stripResourcePrefix(obs.subject.reference, "Patient"),
    ...(obs.encounter
      ? { encounterExternalId: stripResourcePrefix(obs.encounter.reference, "Encounter") }
      : {}),
    code: coding.code,
    display: coding.display ?? obs.code.text ?? coding.code,
    value: obs.valueQuantity.value,
    unit: obs.valueQuantity.unit,
    recordedAt: obs.effectiveDateTime ?? fallbackTimestamp,
  };
}

/**
 * Normalizes a validated FHIR R4 Bundle containing one Patient and optional
 * Encounter/Observation resources into PulseBridge's internal intake format.
 */
export function normalizeFhirBundle(bundle: FhirBundle): NormalizedIntakeBundle {
  const patients: FhirPatient[] = [];
  const rawEncounters: FhirEncounter[] = [];
  const rawObservations: FhirObservation[] = [];

  for (const { resource } of bundle.entry) {
    if (resource.resourceType === "Patient") {
      patients.push(resource);
    } else if (resource.resourceType === "Encounter") {
      rawEncounters.push(resource);
    } else if (resource.resourceType === "Observation") {
      rawObservations.push(resource);
    }
  }

  if (patients.length !== 1) {
    throw new IntakeValidationError(
      `FHIR Bundle must contain exactly 1 Patient resource (found ${patients.length})`,
    );
  }

  const patient = mapPatient(patients[0]);
  const nowIso = new Date().toISOString();

  const encounters = rawEncounters.map((enc) => {
    const mapped = mapEncounter(enc, nowIso);
    if (mapped.patientExternalId !== patient.externalId) {
      throw new IntakeValidationError(
        `Encounter ${mapped.externalId} references unknown patient ${mapped.patientExternalId}`,
      );
    }
    return mapped;
  });

  const observations = rawObservations.map((obs) => {
    const mapped = mapObservation(obs, nowIso);
    if (mapped.patientExternalId !== patient.externalId) {
      throw new IntakeValidationError(
        `Observation ${mapped.externalId} references unknown patient ${mapped.patientExternalId}`,
      );
    }
    return mapped;
  });

  return {
    sourceFormat: "fhir_r4",
    patient,
    encounters,
    observations,
  };
}
