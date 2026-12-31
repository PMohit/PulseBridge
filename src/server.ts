import { Pool } from "pg";
import { createApp } from "./app";
import { getConfiguredAdminCredentials } from "./auth/jwtAuth";
import {
  ClinicalEventPublisher,
  NoopClinicalEventPublisher,
  SnsClinicalEventPublisher,
} from "./events/clinicalEventPublisher";
import {
  ClinicalRepository,
  InMemoryClinicalRepository,
  PostgresClinicalRepository,
} from "./repositories/clinicalRepository";

async function start(): Promise<void> {
  const port = Number(process.env.PORT || 4000);
  const databaseUrl = process.env.DATABASE_URL;
  const snsTopicArn = process.env.SNS_TOPIC_ARN;

  let repo: ClinicalRepository;
  let storageMode: string;

  if (databaseUrl) {
    const pool = new Pool({ connectionString: databaseUrl });
    await pool.query("SELECT 1");
    repo = new PostgresClinicalRepository(pool);
    storageMode = "PostgreSQL";
  } else {
    repo = new InMemoryClinicalRepository();
    storageMode = "In-Memory (set DATABASE_URL for PostgreSQL)";
  }

  let publisher: ClinicalEventPublisher;
  let eventMode: string;

  if (snsTopicArn) {
    publisher = new SnsClinicalEventPublisher({
      topicArn: snsTopicArn,
      endpoint: process.env.AWS_ENDPOINT_URL,
    });
    eventMode = `AWS SNS (${snsTopicArn})`;
  } else {
    publisher = new NoopClinicalEventPublisher();
    eventMode = "Disabled (set SNS_TOPIC_ARN for SNS -> SQS events)";
  }

  const app = createApp(repo, publisher);
  const creds = getConfiguredAdminCredentials();

  app.listen(port, () => {
    console.log(`PulseBridge server running on http://localhost:${port}`);
    console.log(`Storage mode: ${storageMode}`);
    console.log(`Event bus:    ${eventMode}`);
    console.log(`Admin login:  ${creds.email} / ${creds.password}`);
  });
}

start().catch((err) => {
  console.error("Failed to start PulseBridge:", err);
  process.exit(1);
});
