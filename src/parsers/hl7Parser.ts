import {
  AdministrativeGender,
  NormalizedEncounter,
  NormalizedIntakeBundle,
  NormalizedObservation,
  NormalizedPatient,
} from "../models/clinical";
import { IntakeValidationError } from "../mappers/fhirMapper";

const GENDER_MAP: Record<string, AdministrativeGender> = {
  M: "male",
  F: "female",
  O: "other",
  U: "unknown",
};

const ENCOUNTER_CLASS_MAP: Record<string, string> = {
  I: "IMP",
  O: "AMB",
  E: "EMER",
};

function parseHl7Date(raw?: string): string {
  if (!raw || !/^\d{8}/.test(raw)) {
    throw new IntakeValidationError(`Invalid HL7 date format: "${raw ?? ""}"`);
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

function parseHl7Timestamp(raw?: string): string {
  if (!raw || raw.length < 8 || !/^\d{8}/.test(raw)) {
    return new Date().toISOString();
  }
  const year = raw.slice(0, 4);
  const month = raw.slice(4, 6);
  const day = raw.slice(6, 8);
  const hour = raw.length >= 10 ? raw.slice(8, 10) : "00";
  const min = raw.length >= 12 ? raw.slice(10, 12) : "00";
  const sec = raw.length >= 14 ? raw.slice(12, 14) : "00";
  return `${year}-${month}-${day}T${hour}:${min}:${sec}Z`;
}

function splitComponents(field?: string): string[] {
  return (field ?? "").split("^");
}

/**
 * Parses a pipe-delimited HL7 v2 message (MSH, PID, optional PV1, and OBX segments)
 * into a normalized PulseBridge intake bundle.
 */
export function parseHl7Message(rawMessage: string): NormalizedIntakeBundle {
  const lines = rawMessage
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0 || !lines[0].startsWith("MSH|")) {
    throw new IntakeValidationError("HL7 v2 message must begin with an MSH segment");
  }

  const mshFields = lines[0].split("|");
  const messageControlId = mshFields[9]?.trim() || "msg-1";
  const messageTimestamp = parseHl7Timestamp(mshFields[6]?.trim());

  let patient: NormalizedPatient | null = null;
  const encounters: NormalizedEncounter[] = [];
  const observations: NormalizedObservation[] = [];

  for (const line of lines) {
    const fields = line.split("|");
    const segment = fields[0];

    if (segment === "PID") {
      const idParts = splitComponents(fields[3]);
      const nameParts = splitComponents(fields[5]);
      const externalId = idParts[0]?.trim();
      const lastName = nameParts[0]?.trim();
      const firstName = nameParts[1]?.trim();

      if (!externalId || !firstName || !lastName) {
        throw new IntakeValidationError("PID segment must include patient ID and Last^First name");
      }

      const rawGender = (fields[8] ?? "U").trim().toUpperCase();
      const phone = fields[13]?.trim() || undefined;

      patient = {
        externalId,
        firstName,
        lastName,
        gender: GENDER_MAP[rawGender] ?? "unknown",
        birthDate: parseHl7Date(fields[7]?.trim()),
        ...(phone ? { phone } : {}),
      };
    } else if (segment === "PV1") {
      if (!patient) {
        throw new IntakeValidationError("PV1 segment encountered before PID segment");
      }
      const rawClass = (fields[2] ?? "O").trim().toUpperCase();
      const visitId = splitComponents(fields[19])[0]?.trim() || `hl7-enc-${messageControlId}`;

      encounters.push({
        externalId: visitId,
        patientExternalId: patient.externalId,
        status: "in-progress",
        encounterClass: ENCOUNTER_CLASS_MAP[rawClass] ?? rawClass,
        startedAt: fields[44]?.trim() ? parseHl7Timestamp(fields[44].trim()) : messageTimestamp,
      });
    } else if (segment === "OBX") {
      if (!patient) {
        throw new IntakeValidationError("OBX segment encountered before PID segment");
      }
      const valueType = fields[2]?.trim();
      if (valueType !== "NM") {
        continue;
      }

      const obsCodeParts = splitComponents(fields[3]);
      const code = obsCodeParts[0]?.trim();
      const display = obsCodeParts[1]?.trim() || code;
      const numericValue = Number(fields[5]?.trim());
      const unit = splitComponents(fields[6])[0]?.trim() || "unit";

      if (!code || !Number.isFinite(numericValue)) {
        throw new IntakeValidationError(`Invalid numeric OBX segment: "${line}"`);
      }

      const seq = fields[1]?.trim() || String(observations.length + 1);
      const latestEncounterId = encounters[encounters.length - 1]?.externalId;

      observations.push({
        externalId: `hl7-obs-${messageControlId}-${seq}`,
        patientExternalId: patient.externalId,
        ...(latestEncounterId ? { encounterExternalId: latestEncounterId } : {}),
        code,
        display,
        value: numericValue,
        unit,
        recordedAt: fields[14]?.trim() ? parseHl7Timestamp(fields[14].trim()) : messageTimestamp,
      });
    }
  }

  if (!patient) {
    throw new IntakeValidationError("HL7 v2 message is missing a required PID segment");
  }

  return {
    sourceFormat: "hl7_v2",
    patient,
    encounters,
    observations,
  };
}
