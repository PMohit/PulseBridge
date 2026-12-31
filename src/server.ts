import { Pool } from "pg";
import { createApp } from "./app";
import { getConfiguredAdminCredentials } from "./auth/jwtAuth";
import {
  ClinicalRepository,
  InMemoryClinicalRepository,
  PostgresClinicalRepository,
} from "./repositories/clinicalRepository";

async function start(): Promise<void> {
  const port = Number(process.env.PORT || 4000);
  const databaseUrl = process.env.DATABASE_URL;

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

  const app = createApp(repo);
  const creds = getConfiguredAdminCredentials();

  app.listen(port, () => {
    console.log(`PulseBridge server running on http://localhost:${port}`);
    console.log(`Storage mode: ${storageMode}`);
    console.log(`Admin login:  ${creds.email} / ${creds.password}`);
  });
}

start().catch((err) => {
  console.error("Failed to start PulseBridge:", err);
  process.exit(1);
});
