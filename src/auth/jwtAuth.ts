import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

export interface AdminTokenPayload {
  sub: string;
  role: "admin";
}

function getJwtSecret(): string {
  return process.env.JWT_SECRET || "pulsebridge-local-dev-secret-change-me";
}

export function getConfiguredAdminCredentials(): { email: string; password: string } {
  return {
    email: process.env.ADMIN_EMAIL || "admin@pulsebridge.local",
    password: process.env.ADMIN_PASSWORD || "PulseBridge!2026",
  };
}

function timingSafeMatch(input: string, expected: string): boolean {
  const a = Buffer.from(input, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function verifyAdminCredentials(email: string, password: string): boolean {
  const creds = getConfiguredAdminCredentials();
  return timingSafeMatch(email.trim().toLowerCase(), creds.email.toLowerCase())
    && timingSafeMatch(password, creds.password);
}

export function issueAdminToken(email: string): string {
  const payload: AdminTokenPayload = { sub: email, role: "admin" };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: "8h" });
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing or invalid Authorization header" });
    return;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as AdminTokenPayload;
    if (decoded.role !== "admin") {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    res.locals.admin = decoded;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}
