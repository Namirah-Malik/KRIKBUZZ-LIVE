import type { NextFunction, Request, Response } from "express";
import { verifyToken, type JwtPayload } from "../lib/jwt";

const UNAUTHORIZED_MESSAGE = "Authentication required";

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

export function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: UNAUTHORIZED_MESSAGE });
    return;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    res.status(401).json({ error: UNAUTHORIZED_MESSAGE });
    return;
  }

  try {
    req.user = verifyToken(token);
    next();
  } catch (err) {
    // Log specific verification failure server-side only; keep client response generic.
    console.error("Token verification failed:", err instanceof Error ? err.message : err);
    res.status(401).json({ error: UNAUTHORIZED_MESSAGE });
  }
}
