import { IntakeValidationError, normalizeFhirBundle } from "../src/mappers/fhirMapper";
import { FhirBundleSchema } from "../src/models/fhir";

describe("normalizeFhirBundle", () => {
  it("normalizes Patient, Encounter, and Observation resources from a FHIR R4 Bundle", () => {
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
            telecom: [{ system: "phone", value: "+977-9841000000" }],
          },
        },
        {
          resource: {
            resourceType: "Encounter",
            id: "enc-201",
            status: "finished",
            class: { code: "AMB" },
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

    const normalized = normalizeFhirBundle(bundle);

    expect(normalized.sourceFormat).toBe("fhir_r4");
    expect(normalized.patient).toEqual({
      externalId: "pat-101",
      firstName: "Sita",
      lastName: "Thapa",
      gender: "female",
      birthDate: "1988-11-20",
      phone: "+977-9841000000",
    });
    expect(normalized.encounters[0]).toMatchObject({
      externalId: "enc-201",
      patientExternalId: "pat-101",
      encounterClass: "AMB",
    });
    expect(normalized.observations[0]).toMatchObject({
      externalId: "obs-301",
      encounterExternalId: "enc-201",
      code: "8480-6",
      value: 148,
      unit: "mmHg",
    });
  });

  it("throws IntakeValidationError when Bundle has no Patient resource", () => {
    const bundle = FhirBundleSchema.parse({
      resourceType: "Bundle",
      type: "collection",
      entry: [
        {
          resource: {
            resourceType: "Observation",
            id: "obs-1",
            status: "final",
            code: { coding: [{ code: "8867-4", display: "Heart rate" }] },
            subject: { reference: "Patient/pat-999" },
            valueQuantity: { value: 78, unit: "bpm" },
          },
        },
      ],
    });

    expect(() => normalizeFhirBundle(bundle)).toThrow(IntakeValidationError);
  });

  it("throws IntakeValidationError when Observation references a mismatched Patient", () => {
    const bundle = FhirBundleSchema.parse({
      resourceType: "Bundle",
      type: "collection",
      entry: [
        {
          resource: {
            resourceType: "Patient",
            id: "pat-101",
            name: [{ family: "Karki", given: ["Rohan"] }],
            birthDate: "1990-01-01",
          },
        },
        {
          resource: {
            resourceType: "Observation",
            id: "obs-1",
            status: "final",
            code: { coding: [{ code: "8867-4" }] },
            subject: { reference: "Patient/pat-other" },
            valueQuantity: { value: 80, unit: "bpm" },
          },
        },
      ],
    });

    expect(() => normalizeFhirBundle(bundle)).toThrow(/unknown patient pat-other/i);
  });
});
