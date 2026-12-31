import { DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { SQSEvent } from "aws-lambda";
import { Pool } from "pg";
import { createAlertProcessorHandler } from "../lambdas/alertProcessor";
import {
  ClinicalRepository,
  InMemoryClinicalRepository,
  PostgresClinicalRepository,
} from "../repositories/clinicalRepository";

/**
 * Local SQS long-poller that bridges LocalStack SQS to the AWS Lambda alertProcessor
 * handler during local development.
 */
async function startWorker(): Promise<void> {
  const queueUrl =
    process.env.SQS_QUEUE_URL ||
    "http://localhost:4566/000000000000/pulsebridge-alerts-queue";
  const endpoint = process.env.AWS_ENDPOINT_URL || "http://localhost:4566";
  const region = process.env.AWS_REGION || "us-east-1";

  const sqs = new SQSClient({ region, endpoint });
  let repo: ClinicalRepository;

  if (process.env.DATABASE_URL) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query("SELECT 1");
    repo = new PostgresClinicalRepository(pool);
  } else {
    repo = new InMemoryClinicalRepository();
  }

  const processBatch = createAlertProcessorHandler(repo);
  console.log(`PulseBridge SQS worker polling ${queueUrl}`);

  while (true) {
    const res = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: queueUrl,
        MaxNumberOfMessages: 10,
        WaitTimeSeconds: 10,
      }),
    );

    const messages = res.Messages ?? [];
    if (messages.length === 0) continue;

    const sqsEvent: SQSEvent = {
      Records: messages.map((m) => ({
        messageId: m.MessageId ?? "unknown",
        receiptHandle: m.ReceiptHandle ?? "",
        body: m.Body ?? "",
        attributes: {
          ApproximateReceiveCount: "1",
          SentTimestamp: String(Date.now()),
          SenderId: "localstack",
          ApproximateFirstReceiveTimestamp: String(Date.now()),
        },
        messageAttributes: {},
        md5OfBody: m.MD5OfBody ?? "",
        eventSource: "aws:sqs",
        eventSourceARN: "arn:aws:sqs:us-east-1:000000000000:pulsebridge-alerts-queue",
        awsRegion: region,
      })),
    };

    const result = await processBatch(sqsEvent);
    const failedIds = new Set(result.batchItemFailures.map((f) => f.itemIdentifier));

    for (const msg of messages) {
      if (msg.MessageId && !failedIds.has(msg.MessageId) && msg.ReceiptHandle) {
        await sqs.send(
          new DeleteMessageCommand({
            QueueUrl: queueUrl,
            ReceiptHandle: msg.ReceiptHandle,
          }),
        );
      }
    }
  }
}

startWorker().catch((err) => {
  console.error("SQS worker stopped:", err);
  process.exit(1);
});
