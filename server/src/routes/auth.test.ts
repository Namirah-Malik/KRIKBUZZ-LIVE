import request from "supertest";
import { app } from "../index";
import { prisma } from "../lib/prisma";
import { verifyToken } from "../lib/jwt";

process.env.JWT_SECRET = process.env.JWT_SECRET ?? "test-jwt-secret-key-for-jest";
process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? "7d";

const testEmail = `auth-test-${Date.now()}@example.com`;
const testPassword = "strongpassword123";
const testName = "Test Fan";

describe("Auth routes (/api/auth)", () => {
  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: testEmail },
    });
    await prisma.$disconnect();
  });

  let wrongPasswordBody: string;

  it("1. successful signup returns 201 with token + user, and role is FAN even if role: ADMIN is sent", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({
        email: testEmail,
        password: testPassword,
        name: testName,
        role: "ADMIN",
      });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe("string");
    expect(res.body.user).toMatchObject({
      email: testEmail,
      name: testName,
      role: "FAN",
    });
    expect(res.body.user.id).toBeDefined();
    expect(res.text).not.toContain("passwordHash");

    const decoded = verifyToken(res.body.token);
    expect(decoded.userId).toBe(res.body.user.id);
    expect(decoded.role).toBe("FAN");
  });

  it("2. signup with a duplicate email returns 409", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({
        email: testEmail,
        password: testPassword,
        name: "Duplicate User",
      });

    expect(res.status).toBe(409);
    expect(res.body.error).toBeDefined();
    expect(res.text).not.toContain("passwordHash");
  });

  it("3. signup with an invalid email format returns 400", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({
        email: "not-an-email",
        password: testPassword,
        name: testName,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
    expect(res.text).not.toContain("passwordHash");
  });

  it("4. signup with a password under 8 characters returns 400", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({
        email: `short-${Date.now()}@example.com`,
        password: "short",
        name: testName,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
    expect(res.text).not.toContain("passwordHash");
  });

  it("5. successful login returns 200 with token + user", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({
        email: testEmail,
        password: testPassword,
      });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
    expect(res.body.user).toMatchObject({
      email: testEmail,
      name: testName,
      role: "FAN",
    });
    expect(res.text).not.toContain("passwordHash");
  });

  it("6. login with wrong password returns 401 with generic message", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({
        email: testEmail,
        password: "wrongpassword123",
      });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Invalid email or password");
    expect(res.text).not.toContain("passwordHash");
    wrongPasswordBody = res.text;
  });

  it("7. login with non-existent email returns 401 with byte-for-byte identical body as #6", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({
        email: `nonexistent-${Date.now()}@example.com`,
        password: "anypassword123",
      });

    expect(res.status).toBe(401);
    expect(res.text).toBe(wrongPasswordBody);
    expect(res.text).not.toContain("passwordHash");
  });

  it("8. GET /api/health still returns 200 ok and passwordHash never appears", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(res.text).not.toContain("passwordHash");
  });
});
