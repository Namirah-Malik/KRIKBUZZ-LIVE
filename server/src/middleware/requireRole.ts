import type { Role } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";

export function requireRole(role: Role) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(500).json({ error: "Internal server error" });
      return;
    }

    if (req.user.role !== role) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    next();
  };
}
