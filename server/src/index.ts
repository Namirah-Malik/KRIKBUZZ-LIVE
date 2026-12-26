import http from "node:http";
import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { requireAuth } from "./middleware/requireAuth";
import { requireRole } from "./middleware/requireRole";
import { adminRouter } from "./routes/admin";
import { askRouter } from "./routes/ask";
import { authRouter } from "./routes/auth";
import { chatRouter } from "./routes/chat";
import { leaderboardRouter } from "./routes/leaderboard";
import { matchesRouter } from "./routes/matches";
import { predictionsRouter } from "./routes/predictions";
import { startDemoSimulator } from "./services/simulatorLoop";
import { attachWebSocketServer } from "./ws/wsServer";

dotenv.config();

export const app = express();
const port = Number(process.env.PORT) || 4000;

const corsOrigins = (process.env.CORS_ORIGIN ?? "http://localhost:5173")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: corsOrigins.length === 1 ? corsOrigins[0] : corsOrigins,
  })
);
app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

app.use("/api/auth", authRouter);
app.use("/api/matches", matchesRouter);
app.use("/api/matches", predictionsRouter);
app.use("/api/matches", leaderboardRouter);
app.use("/api/matches", chatRouter);
app.use("/api/matches", askRouter);
app.use("/api/admin", adminRouter);

// Temporary test routes to validate requireAuth and requireRole middleware.
// May be removed once real protected routes exist in later milestones.
app.get("/api/test/protected", requireAuth, (req, res) => {
  res.status(200).json({
    message: "authenticated",
    userId: req.user?.userId,
  });
});

app.get("/api/test/admin-only", requireAuth, requireRole("ADMIN"), (_req, res) => {
  res.status(200).json({
    message: "admin access confirmed",
  });
});

if (require.main === module) {
  const server = http.createServer(app);
  attachWebSocketServer(server);
  server.listen(port, () => {
    console.log(`Server listening on http://localhost:${port}`);
    if (process.env.NODE_ENV !== "test") {
      startDemoSimulator();
    }
  });
}
