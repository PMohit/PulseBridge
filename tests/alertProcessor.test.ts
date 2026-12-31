import { SQSEvent, SQSRecord } from "aws-lambda";
import { ObservationRecordedEvent } from "../src/events/clinicalEventPublisher";
import { createAlertProcessorHandler } from "../src/lambdas/alertProcessor";
import { InMemoryClinicalRepository } from "../src/repositories/clinicalRepository";

function makeRecord(messageId: string, body: string): SQSRecord {
  return {
    messageId,
    receiptHandle: `rh-${messageId}`,
    body,
    attributes: {
      ApproximateReceiveCount: "1",
      SentTimestamp: "1735632000000",
      SenderId: "test",
      ApproximateFirstReceiveTimestamp: "1735632000000",
    },
    messageAttributes: {},
    md5OfBody: "abc",
    eventSource: "aws:sqs",
    eventSourceARN: "arn:aws:sqs:us-east-1:000000000000:pulsebridge-alerts-queue",
    awsRegion: "us-east-1",
  };
}

describe("alertProcessor Lambda SQS handler", () => {
  it("unwraps SNS-wrapped and direct ObservationRecorded events and persists clinical alerts", async () => {
    const repo = new InMemoryClinicalRepository();
    const handler = createAlertProcessorHandler(repo);

    const directEvent: ObservationRecordedEvent = {
      eventType: "OBSERVATION_RECORDED",
      occurredAt: "2026-12-31T10:00:00Z",
      observation: {
        externalId: "obs-1",
        patientExternalId: "pat-1",
        code: "8480-6",
        display: "Systolic blood pressure",
        value: 182,
        unit: "mmHg",
        recordedAt: "2026-12-31T10:00:00Z",
      },
    };

    const snsWrappedEvent: ObservationRecordedEvent = {
      eventType: "OBSERVATION_RECORDED",
      occurredAt: "2026-12-31T10:01:00Z",
      observation: {
        externalId: "obs-2",
        patientExternalId: "pat-2",
        code: "59408-5",
        display: "Oxygen saturation",
        value: 92,
        unit: "%",
        recordedAt: "2026-12-31T10:01:00Z",
      },
    };

    const sqsEvent: SQSEvent = {
      Records: [
        makeRecord("msg-1", JSON.stringify(directEvent)),
        makeRecord(
          "msg-2",
          JSON.stringify({
            Type: "Notification",
            Message: JSON.stringify(snsWrappedEvent),
          }),
        ),
      ],
    };

    const res = await handler(sqsEvent);
    expect(res.batchItemFailures).toEqual([]);

    const alerts = await repo.listAlerts();
    expect(alerts).toHaveLength(2);
    expect(alerts.map((a) => a.severity).sort()).toEqual(["critical", "warning"]);
  });

  it("reports partial batch failures for malformed SQS records without failing healthy records", async () => {
    const repo = new InMemoryClinicalRepository();
    const handler = createAlertProcessorHandler(repo);
    const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    const validEvent: ObservationRecordedEvent = {
      eventType: "OBSERVATION_RECORDED",
      occurredAt: "2026-12-31T10:00:00Z",
      observation: {
        externalId: "obs-ok",
        patientExternalId: "pat-ok",
        code: "8867-4",
        display: "Heart rate",
        value: 136,
        unit: "bpm",
        recordedAt: "2026-12-31T10:00:00Z",
      },
    };

    const res = await handler({
      Records: [
        makeRecord("msg-bad", "{not-valid-json"),
        makeRecord("msg-good", JSON.stringify(validEvent)),
      ],
    });

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "msg-bad" }]);
    const alerts = await repo.listAlerts();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].observationExternalId).toBe("obs-ok");

    errSpy.mockRestore();
  });
});
