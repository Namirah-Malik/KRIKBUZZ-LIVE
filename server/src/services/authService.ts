import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { signToken } from "../lib/jwt";
import { prisma } from "../lib/prisma";

const SALT_ROUNDS = 10;
export const INVALID_CREDENTIALS_MESSAGE = "Invalid email or password";

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface AuthResult {
  token: string;
  user: PublicUser;
}

export class AuthError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export async function signup(input: {
  email: string;
  password: string;
  name: string;
}): Promise<AuthResult> {
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });

  if (existing) {
    throw new AuthError(409, "An account with this email already exists");
  }

  const passwordHash = await bcrypt.hash(input.password, SALT_ROUNDS);

  // Role is always FAN on signup; any client-supplied role is intentionally ignored.
  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      name: input.name,
      role: "FAN",
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
    },
  });

  const token = signToken({ userId: user.id, role: user.role });
  return { token, user };
}

export async function login(input: {
  email: string;
  password: string;
}): Promise<AuthResult> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      passwordHash: true,
    },
  });

  if (!user) {
    throw new AuthError(401, INVALID_CREDENTIALS_MESSAGE);
  }

  const passwordMatches = await bcrypt.compare(input.password, user.passwordHash);
  if (!passwordMatches) {
    throw new AuthError(401, INVALID_CREDENTIALS_MESSAGE);
  }

  const publicUser: PublicUser = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };

  const token = signToken({ userId: publicUser.id, role: publicUser.role });
  return { token, user: publicUser };
}
