import {
  FhirBundleSchema,
  FhirEncounterSchema,
  FhirObservationSchema,
  FhirPatientSchema,
} from "../src/models/fhir";

describe("FHIR R4 Zod Schemas", () => {
  it("validates a valid FHIR R4 Patient resource", () => {
    const parsed = FhirPatientSchema.parse({
      resourceType: "Patient",
      id: "pat-101",
      name: [{ family: "Sharma", given: ["Aarav"] }],
      gender: "male",
      birthDate: "1992-04-15",
      telecom: [{ system: "phone", value: "+977-9800000000" }],
    });

    expect(parsed.id).toBe("pat-101");
    expect(parsed.name[0].family).toBe("Sharma");
  });

  it("rejects a Patient with an invalid birthDate format", () => {
    const result = FhirPatientSchema.safeParse({
      resourceType: "Patient",
      id: "pat-102",
      name: [{ family: "Sharma", given: ["Aarav"] }],
      birthDate: "15/04/1992",
    });

    expect(result.success).toBe(false);
  });

  it("validates a complete FHIR R4 Bundle with Patient, Encounter, and Observation", () => {
    const bundle = FhirBundleSchema.parse({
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
          },
        },
        {
          resource: {
            resourceType: "Encounter",
            id: "enc-201",
            status: "finished",
            class: { code: "AMB", display: "ambulatory" },
            subject: { reference: "Patient/pat-101" },
            period: { start: "2026-12-30T10:00:00Z" },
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
            effectiveDateTime: "2026-12-30T10:15:00Z",
            valueQuantity: { value: 148, unit: "mmHg" },
          },
        },
      ],
    });

    expect(bundle.entry).toHaveLength(3);
  });

  it("rejects an Observation without a numeric valueQuantity", () => {
    const result = FhirObservationSchema.safeParse({
      resourceType: "Observation",
      id: "obs-bad",
      status: "final",
      code: { coding: [{ code: "8867-4", display: "Heart rate" }] },
      subject: { reference: "Patient/pat-101" },
      valueQuantity: { value: "72", unit: "bpm" },
    });

    expect(result.success).toBe(false);
  });

  it("rejects an Encounter with an unsupported status", () => {
    const result = FhirEncounterSchema.safeParse({
      resourceType: "Encounter",
      id: "enc-bad",
      status: "completed",
      class: { code: "AMB" },
      subject: { reference: "Patient/pat-101" },
    });

    expect(result.success).toBe(false);
  });
});
