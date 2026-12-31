import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { NormalizedObservation } from "../models/clinical";

export interface ObservationRecordedEvent {
  eventType: "OBSERVATION_RECORDED";
  occurredAt: string;
  observation: NormalizedObservation;
}

export interface ClinicalEventPublisher {
  publishObservationRecorded(observation: NormalizedObservation): Promise<void>;
}

export class NoopClinicalEventPublisher implements ClinicalEventPublisher {
  async publishObservationRecorded(_observation: NormalizedObservation): Promise<void> {
    // Intentionally a no-op when SNS_TOPIC_ARN is not configured
  }
}

export interface SnsPublisherConfig {
  topicArn: string;
  region?: string;
  endpoint?: string;
  client?: SNSClient;
}

export class SnsClinicalEventPublisher implements ClinicalEventPublisher {
  private readonly client: SNSClient;
  private readonly topicArn: string;

  constructor(config: SnsPublisherConfig) {
    this.topicArn = config.topicArn;
    this.client =
      config.client ??
      new SNSClient({
        region: config.region || process.env.AWS_REGION || "us-east-1",
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      });
  }

  async publishObservationRecorded(observation: NormalizedObservation): Promise<void> {
    const event: ObservationRecordedEvent = {
      eventType: "OBSERVATION_RECORDED",
      occurredAt: new Date().toISOString(),
      observation,
    };

    await this.client.send(
      new PublishCommand({
        TopicArn: this.topicArn,
        Message: JSON.stringify(event),
        MessageAttributes: {
          eventType: { DataType: "String", StringValue: event.eventType },
          loincCode: { DataType: "String", StringValue: observation.code },
        },
      }),
    );
  }
}
