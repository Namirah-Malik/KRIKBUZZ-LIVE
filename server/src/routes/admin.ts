import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth";
import { requireRole } from "../middleware/requireRole";
import { seedDemoMatch } from "../services/seedService";

export const adminRouter = Router();

// TEMPORARY — production seeding workaround for free-tier Render (no Shell/One-Off Jobs
// access). DELETE THIS ROUTE after first successful use in production. Tracked for removal:
// see DEPLOY.md.
adminRouter.post(
  "/seed-demo-match",
  requireAuth,
  requireRole("ADMIN"),
  async (_req, res) => {
    try {
      const match = await seedDemoMatch();
      res.status(200).json(match);
    } catch (err) {
      console.error("Admin seed-demo-match error:", err);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
