import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { SnsClinicalEventPublisher } from "../src/events/clinicalEventPublisher";

describe("SnsClinicalEventPublisher", () => {
  it("publishes OBSERVATION_RECORDED event to SNS with LOINC message attributes", async () => {
    const sendMock = jest.fn().mockResolvedValue({ MessageId: "sns-123" });
    const fakeClient = { send: sendMock } as unknown as SNSClient;

    const publisher = new SnsClinicalEventPublisher({
      topicArn: "arn:aws:sns:us-east-1:000000000000:pulsebridge-observations",
      client: fakeClient,
    });

    await publisher.publishObservationRecorded({
      externalId: "obs-90",
      patientExternalId: "pat-90",
      code: "8480-6",
      display: "Systolic blood pressure",
      value: 150,
      unit: "mmHg",
      recordedAt: "2026-12-31T10:00:00Z",
    });

    expect(sendMock).toHaveBeenCalledTimes(1);
    const cmd = sendMock.mock.calls[0][0] as PublishCommand;
    expect(cmd.input.TopicArn).toBe(
      "arn:aws:sns:us-east-1:000000000000:pulsebridge-observations",
    );
    expect(cmd.input.MessageAttributes?.loincCode?.StringValue).toBe("8480-6");

    const message = JSON.parse(cmd.input.Message!);
    expect(message.eventType).toBe("OBSERVATION_RECORDED");
    expect(message.observation.value).toBe(150);
  });
});
