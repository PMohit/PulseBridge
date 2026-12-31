import { z } from "zod";

const FhirHumanNameSchema = z.object({
  family: z.string().min(1),
  given: z.array(z.string().min(1)).min(1),
});

const FhirContactPointSchema = z.object({
  system: z.enum(["phone", "email", "fax", "pager", "url", "sms", "other"]),
  value: z.string().min(1),
});

export const FhirPatientSchema = z.object({
  resourceType: z.literal("Patient"),
  id: z.string().min(1),
  name: z.array(FhirHumanNameSchema).min(1),
  gender: z.enum(["male", "female", "other", "unknown"]).default("unknown"),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD birthDate"),
  telecom: z.array(FhirContactPointSchema).optional(),
});

const FhirReferenceSchema = z.object({
  reference: z.string().min(1),
});

const FhirCodingSchema = z.object({
  system: z.string().optional(),
  code: z.string().min(1),
  display: z.string().optional(),
});

export const FhirEncounterSchema = z.object({
  resourceType: z.literal("Encounter"),
  id: z.string().min(1),
  status: z.enum([
    "planned",
    "arrived",
    "triaged",
    "in-progress",
    "onleave",
    "finished",
    "cancelled",
  ]),
  class: z.object({
    code: z.string().min(1),
    display: z.string().optional(),
  }),
  subject: FhirReferenceSchema,
  period: z
    .object({
      start: z.string().datetime({ offset: true }),
      end: z.string().datetime({ offset: true }).optional(),
    })
    .optional(),
});

export const FhirObservationSchema = z.object({
  resourceType: z.literal("Observation"),
  id: z.string().min(1),
  status: z.enum(["registered", "preliminary", "final", "amended", "corrected"]),
  code: z.object({
    coding: z.array(FhirCodingSchema).min(1),
    text: z.string().optional(),
  }),
  subject: FhirReferenceSchema,
  encounter: FhirReferenceSchema.optional(),
  effectiveDateTime: z.string().datetime({ offset: true }).optional(),
  valueQuantity: z.object({
    value: z.number().finite(),
    unit: z.string().min(1),
    code: z.string().optional(),
  }),
});

export const FhirResourceSchema = z.discriminatedUnion("resourceType", [
  FhirPatientSchema,
  FhirEncounterSchema,
  FhirObservationSchema,
]);

export const FhirBundleSchema = z.object({
  resourceType: z.literal("Bundle"),
  type: z.enum(["transaction", "batch", "collection", "document", "message"]),
  entry: z
    .array(
      z.object({
        resource: FhirResourceSchema,
      }),
    )
    .min(1),
});

export type FhirPatient = z.infer<typeof FhirPatientSchema>;
export type FhirEncounter = z.infer<typeof FhirEncounterSchema>;
export type FhirObservation = z.infer<typeof FhirObservationSchema>;
export type FhirBundle = z.infer<typeof FhirBundleSchema>;
