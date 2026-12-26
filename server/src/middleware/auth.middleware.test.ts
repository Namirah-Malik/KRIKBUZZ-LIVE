import jwt from "jsonwebtoken";
import request from "supertest";
import { app } from "../index";
import { signToken } from "../lib/jwt";

process.env.JWT_SECRET = process.env.JWT_SECRET ?? "test-jwt-secret-key-for-jest";
process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? "7d";

describe("Auth middleware (requireAuth & requireRole)", () => {
  // For role middleware testing in isolation, tokens are signed directly via signToken().
  const fanUserId = "fan-user-123";
  const adminUserId = "admin-user-456";
  const fanToken = signToken({ userId: fanUserId, role: "FAN" });
  const adminToken = signToken({ userId: adminUserId, role: "ADMIN" });

  it("1. GET /api/test/protected with no Authorization header returns 401", async () => {
    const res = await request(app).get("/api/test/protected");
    expect(res.status).toBe(401);
    expect(res.body.error).toBeDefined();
  });

  it("2. GET /api/test/protected with a malformed header (missing Bearer prefix) returns 401", async () => {
    const res = await request(app)
      .get("/api/test/protected")
      .set("Authorization", fanToken);
    expect(res.status).toBe(401);
    expect(res.body.error).toBeDefined();
  });

  it("3. GET /api/test/protected with an invalid/garbage token returns 401", async () => {
    const res = await request(app)
      .get("/api/test/protected")
      .set("Authorization", "Bearer not.a.valid.token");
    expect(res.status).toBe(401);
    expect(res.body.error).toBeDefined();
  });

  it("4. GET /api/test/protected with a valid FAN token returns 200 with correct userId", async () => {
    const res = await request(app)
      .get("/api/test/protected")
      .set("Authorization", `Bearer ${fanToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: "authenticated",
      userId: fanUserId,
    });
  });

  it("5. GET /api/test/admin-only with a valid FAN token returns 403", async () => {
    const res = await request(app)
      .get("/api/test/admin-only")
      .set("Authorization", `Bearer ${fanToken}`);
    expect(res.status).toBe(403);
    expect(res.body.error).toBeDefined();
  });

  it("6. GET /api/test/admin-only with a valid ADMIN token returns 200", async () => {
    const res = await request(app)
      .get("/api/test/admin-only")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: "admin access confirmed",
    });
  });

  it("7. 401 response body is identical for expired, malformed, and bad-signature tokens", async () => {
    const expiredToken = jwt.sign(
      { userId: fanUserId, role: "FAN" },
      process.env.JWT_SECRET as string,
      { expiresIn: -10 }
    );
    const badSignatureToken = jwt.sign(
      { userId: fanUserId, role: "FAN" },
      "completely-different-secret-key",
      { expiresIn: "1h" }
    );
    const malformedToken = "not-even-a-jwt";

    const [expiredRes, malformedRes, badSigRes] = await Promise.all([
      request(app)
        .get("/api/test/protected")
        .set("Authorization", `Bearer ${expiredToken}`),
      request(app)
        .get("/api/test/protected")
        .set("Authorization", `Bearer ${malformedToken}`),
      request(app)
        .get("/api/test/protected")
        .set("Authorization", `Bearer ${badSignatureToken}`),
    ]);

    expect(expiredRes.status).toBe(401);
    expect(malformedRes.status).toBe(401);
    expect(badSigRes.status).toBe(401);

    expect(expiredRes.text).toBe(malformedRes.text);
    expect(expiredRes.text).toBe(badSigRes.text);
  });
});
