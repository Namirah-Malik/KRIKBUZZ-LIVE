import type { ChatMessage } from "@prisma/client";
import { moderateText } from "../lib/aiProvider";
import { prisma } from "../lib/prisma";
import { SlidingWindowRateLimiter } from "../lib/rateLimiter";
import { broadcastChat } from "../ws/wsServer";

export const MAX_CHAT_LENGTH = 500;
export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export const chatRateLimiter = new SlidingWindowRateLimiter({
  maxRequests: CHAT_RATE_LIMIT_MAX,
  windowMs: CHAT_RATE_LIMIT_WINDOW_MS,
});

export class ChatError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = "ChatError";
  }
}

export async function postChatMessage(input: {
  matchId: string;
  userId: string;
  text: string;
}): Promise<ChatMessage> {
  const match = await prisma.match.findUnique({
    where: { id: input.matchId },
    select: { id: true },
  });

  if (!match) {
    throw new ChatError(404, "Match not found");
  }

  if (!chatRateLimiter.tryAcquire(input.userId)) {
    throw new ChatError(
      429,
      "Rate limit exceeded: maximum 5 messages per 10 seconds"
    );
  }

  // Call AI moderation AFTER 404/429 checks so rate-limited requests never waste
  // AI quota. Fail open if moderateText throws unexpectedly.
  let moderation: { blocked: boolean; reason?: string } = { blocked: false };
  try {
    moderation = await moderateText(input.text);
  } catch (err) {
    console.error(
      "AI moderation unexpected error (failing open):",
      err instanceof Error ? err.message : err
    );
  }

  if (moderation.blocked) {
    // Option (b): persist blocked messages with blocked: true so the schema's
    // `blocked` column serves as an admin audit trail, while excluding them
    // from visible chat feeds.
    await prisma.chatMessage.create({
      data: {
        matchId: input.matchId,
        userId: input.userId,
        text: input.text,
        blocked: true,
      },
    });
    throw new ChatError(422, "Message blocked by moderation");
  }

  const created = await prisma.chatMessage.create({
    data: {
      matchId: input.matchId,
      userId: input.userId,
      text: input.text,
      blocked: false,
    },
    include: {
      user: {
        select: { name: true },
      },
    },
  });

  const { user, ...chatMessage } = created;
  broadcastChat(input.matchId, {
    id: chatMessage.id,
    matchId: chatMessage.matchId,
    userId: chatMessage.userId,
    userName: user.name,
    text: chatMessage.text,
    createdAt: chatMessage.createdAt.toISOString(),
  });

  return chatMessage;
}
