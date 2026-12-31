import { Router } from "express";
import { z } from "zod";
import { evaluateObservationAlerts } from "../alerts/vitalEvaluator";
import {
  ClinicalEventPublisher,
  NoopClinicalEventPublisher,
} from "../events/clinicalEventPublisher";
import { IntakeValidationError, normalizeFhirBundle } from "../mappers/fhirMapper";
import { FhirBundleSchema } from "../models/fhir";
import { parseHl7Message } from "../parsers/hl7Parser";
import { ClinicalRepository } from "../repositories/clinicalRepository";

const Hl7IntakeSchema = z.object({
  message: z.string().min(1, "HL7 message string is required"),
});

export function createIntakeRouter(
  repo: ClinicalRepository,
  publisher: ClinicalEventPublisher = new NoopClinicalEventPublisher(),
): Router {
  const router = Router();

  router.post("/intake/fhir", async (req, res) => {
    const parsed = FhirBundleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid FHIR R4 Bundle",
        details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      });
      return;
    }

    try {
      const normalized = normalizeFhirBundle(parsed.data);
      const alerts = normalized.observations.flatMap(evaluateObservationAlerts);
      const saved = await repo.saveIntake(normalized, alerts);
      await Promise.all(
        normalized.observations.map((obs) => publisher.publishObservationRecorded(obs)),
      );
      res.status(201).json({ ...saved, publishedEvents: normalized.observations.length });
    } catch (err) {
      if (err instanceof IntakeValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  router.post("/intake/hl7", async (req, res) => {
    const parsed = Hl7IntakeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Request body must include a non-empty HL7 'message' string" });
      return;
    }

    try {
      const normalized = parseHl7Message(parsed.data.message);
      const alerts = normalized.observations.flatMap(evaluateObservationAlerts);
      const saved = await repo.saveIntake(normalized, alerts);
      await Promise.all(
        normalized.observations.map((obs) => publisher.publishObservationRecorded(obs)),
      );
      res.status(201).json({ ...saved, publishedEvents: normalized.observations.length });
    } catch (err) {
      if (err instanceof IntakeValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  router.get("/patients", async (_req, res) => {
    const patients = await repo.listPatients();
    res.json({ patients });
  });

  router.get("/patients/:externalId", async (req, res) => {
    const externalId = String(req.params.externalId);
    const detail = await repo.getPatientDetail(externalId);
    if (!detail) {
      res.status(404).json({ error: `Patient ${externalId} not found` });
      return;
    }
    res.json(detail);
  });

  router.get("/alerts", async (_req, res) => {
    const alerts = await repo.listAlerts();
    res.json({ alerts });
  });

  router.get("/stats", async (_req, res) => {
    const stats = await repo.getStats();
    res.json(stats);
  });

  return router;
}
