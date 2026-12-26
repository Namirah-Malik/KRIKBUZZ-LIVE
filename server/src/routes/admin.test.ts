import request from "supertest";
import { app } from "../index";
import { signToken } from "../lib/jwt";

process.env.JWT_SECRET = process.env.JWT_SECRET ?? "test-jwt-secret-key-for-jest";
process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? "7d";

describe("Admin temporary seed route (POST /api/admin/seed-demo-match)", () => {
  const fanToken = signToken({ userId: "seed-fan-1", role: "FAN" });
  const adminToken = signToken({ userId: "seed-admin-1", role: "ADMIN" });

  it("1. returns 401 with no auth token", async () => {
    const res = await request(app).post("/api/admin/seed-demo-match");
    expect(res.status).toBe(401);
  });

  it("2. returns 403 with a FAN token", async () => {
    const res = await request(app)
      .post("/api/admin/seed-demo-match")
      .set("Authorization", `Bearer ${fanToken}`);
    expect(res.status).toBe(403);
  });

  it("3. succeeds with an ADMIN token and is idempotent when called twice", async () => {
    const first = await request(app)
      .post("/api/admin/seed-demo-match")
      .set("Authorization", `Bearer ${adminToken}`);

    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      id: "demo",
      teamA: "India",
      teamB: "Australia",
      oversLimit: 20,
    });

    const second = await request(app)
      .post("/api/admin/seed-demo-match")
      .set("Authorization", `Bearer ${adminToken}`);

    expect(second.status).toBe(200);
    expect(second.body.id).toBe("demo");
    expect(second.body.currentSeq).toBe(first.body.currentSeq);
  });
});
