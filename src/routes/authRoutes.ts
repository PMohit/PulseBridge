import { Router } from "express";
import { z } from "zod";
import { issueAdminToken, requireAdmin, verifyAdminCredentials } from "../auth/jwtAuth";

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export function createAuthRouter(): Router {
  const router = Router();

  router.post("/login", (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid email and password are required" });
      return;
    }

    const { email, password } = parsed.data;
    if (!verifyAdminCredentials(email, password)) {
      res.status(401).json({ error: "Invalid admin credentials" });
      return;
    }

    const token = issueAdminToken(email.trim().toLowerCase());
    res.json({
      token,
      user: { email: email.trim().toLowerCase(), role: "admin" },
    });
  });

  router.get("/me", requireAdmin, (_req, res) => {
    res.json({ user: res.locals.admin });
  });

  return router;
}
