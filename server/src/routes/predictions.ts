import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/requireAuth";
import {
  createPrediction,
  PredictionError,
} from "../services/predictionService";

export const predictionsRouter = Router();

// `over` is 0-indexed, consistent with Ball.overNumber (M1.1).
const createPredictionSchema = z.object({
  innings: z.number().int("innings must be an integer").positive("innings must be positive"),
  over: z.number().int("over must be an integer").nonnegative("over must be non-negative"),
  bucket: z.enum(["0-5", "6-10", "11+"]),
});

predictionsRouter.post(
  "/:id/predictions",
  requireAuth,
  async (req, res) => {
    const parsed = createPredictionSchema.safeParse(req.body);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? "Invalid request body";
      res.status(400).json({ error: message });
      return;
    }

    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    try {
      const prediction = await createPrediction({
        matchId: String(req.params.id),
        userId,
        innings: parsed.data.innings,
        over: parsed.data.over,
        bucket: parsed.data.bucket,
      });
      res.status(201).json(prediction);
    } catch (err) {
      if (err instanceof PredictionError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error("Prediction error:", err);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
