import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/requireAuth";
import {
  ChatError,
  MAX_CHAT_LENGTH,
  postChatMessage,
} from "../services/chatService";

export const chatRouter = Router();

const postChatSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Message text cannot be empty")
    .max(
      MAX_CHAT_LENGTH,
      `Message text cannot exceed ${MAX_CHAT_LENGTH} characters`
    ),
});

chatRouter.post("/:id/chat", requireAuth, async (req, res) => {
  const parsed = postChatSchema.safeParse(req.body);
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
    const message = await postChatMessage({
      matchId: String(req.params.id),
      userId,
      text: parsed.data.text,
    });
    res.status(201).json(message);
  } catch (err) {
    if (err instanceof ChatError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error("Chat post error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});
