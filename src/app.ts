import express, { Express, NextFunction, Request, Response } from "express";
import path from "path";
import { requireAdmin } from "./auth/jwtAuth";
import {
  ClinicalEventPublisher,
  NoopClinicalEventPublisher,
} from "./events/clinicalEventPublisher";
import { ClinicalRepository } from "./repositories/clinicalRepository";
import { createAuthRouter } from "./routes/authRoutes";
import { createIntakeRouter } from "./routes/intakeRoutes";

export function createApp(
  repo: ClinicalRepository,
  publisher: ClinicalEventPublisher = new NoopClinicalEventPublisher(),
): Express {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "pulsebridge" });
  });

  app.use("/api/auth", createAuthRouter());
  app.use("/api", requireAdmin, createIntakeRouter(repo, publisher));

  const publicDir = path.resolve(process.cwd(), "public");
  app.use(express.static(publicDir));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : "Internal server error";
    res.status(500).json({ error: message });
  });

  return app;
}
