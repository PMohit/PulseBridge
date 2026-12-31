import { SQSBatchItemFailure, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import { Pool } from "pg";
import { evaluateObservationAlerts } from "../alerts/vitalEvaluator";
import { ObservationRecordedEvent } from "../events/clinicalEventPublisher";
import {
  ClinicalRepository,
  InMemoryClinicalRepository,
  PostgresClinicalRepository,
} from "../repositories/clinicalRepository";

interface SnsEnvelope {
  Type?: string;
  Message?: string;
}

function unwrapObservationEvent(record: SQSRecord): ObservationRecordedEvent {
  const parsed = JSON.parse(record.body) as ObservationRecordedEvent & SnsEnvelope;
  const payload =
    parsed.Type === "Notification" && typeof parsed.Message === "string"
      ? (JSON.parse(parsed.Message) as ObservationRecordedEvent)
      : parsed;

  if (payload.eventType !== "OBSERVATION_RECORDED" || !payload.observation) {
    throw new Error(`Unsupported SQS payload in message ${record.messageId}`);
  }
  return payload;
}

/**
 * Builds an AWS Lambda SQS handler that evaluates incoming observation events,
 * persists triggered clinical alerts, and reports per-record failures for SQS retries/DLQ.
 */
export function createAlertProcessorHandler(repo: ClinicalRepository) {
  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    const batchItemFailures: SQSBatchItemFailure[] = [];

    for (const record of event.Records) {
      try {
        const obsEvent = unwrapObservationEvent(record);
        const alerts = evaluateObservationAlerts(obsEvent.observation);

        if (alerts.length > 0) {
          await repo.saveAlerts(alerts);
          console.log(
            JSON.stringify({
              level: "warn",
              event: "CLINICAL_ALERT_TRIGGERED",
              messageId: record.messageId,
              patientExternalId: obsEvent.observation.patientExternalId,
              alerts,
            }),
          );
        }
      } catch (err) {
        console.error(
          JSON.stringify({
            level: "error",
            event: "ALERT_PROCESSOR_FAILED",
            messageId: record.messageId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }

    return { batchItemFailures };
  };
}

let cachedRepo: ClinicalRepository | null = null;

function getDefaultRepository(): ClinicalRepository {
  if (cachedRepo) return cachedRepo;
  if (process.env.DATABASE_URL) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    cachedRepo = new PostgresClinicalRepository(pool);
  } else {
    cachedRepo = new InMemoryClinicalRepository();
  }
  return cachedRepo;
}

export const handler = async (event: SQSEvent): Promise<SQSBatchResponse> => {
  const processBatch = createAlertProcessorHandler(getDefaultRepository());
  return processBatch(event);
};
