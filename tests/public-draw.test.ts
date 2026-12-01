import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/draws/route";
import { paperTriangles } from "../lib/paper-tear";

const { draw, reserve, limit, principal, state } = vi.hoisted(() => ({
  draw: vi.fn(),
  reserve: vi.fn(),
  limit: vi.fn(),
  principal: vi.fn(),
  state: vi.fn(),
}));
vi.mock("../lib/auth", () => ({ auth: { api: { getSession: principal } } }));
vi.mock("../lib/event-repository", () => ({
  executePersistentDraw: draw,
  reserveDraw: reserve,
  getPublicState: state,
}));
vi.mock("../lib/rate-limit", () => ({ enforceRateLimit: limit }));

const input = {
  pool: "good",
  slotNumber: 1,
  stage: "reserve",
  expectedVersion: "17",
};
const reservationId = "a3d4eb13-e49c-4203-b61b-330a43b20b16";
const confirmation = {
  stage: "confirm",
  pool: "good",
  slotNumber: 1,
  reservationId,
  cells: paperTriangles.map((_, id) => id),
};
function request(origin = "http://localhost:3000", body: object = input) {
  return new NextRequest("http://localhost:3000/api/draws", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  limit.mockResolvedValue({ success: true });
  reserve.mockResolvedValue({
    id: reservationId,
    slotNumber: 1,
    photoUrl: "/photo.webp",
  });
  state.mockResolvedValue({ version: "18" });
});
it("reserves a single slot for visitors without creating a draw", async () => {
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(principal).not.toHaveBeenCalled();
  expect(draw).not.toHaveBeenCalled();
  expect(limit).toHaveBeenCalledWith("reserve", "public-event");
  expect(reserve).toHaveBeenCalledWith({
    pool: "good",
    slotNumber: 1,
    expectedVersion: "17",
  });
  expect(await response.json()).toEqual({
    reservation: { id: reservationId, slotNumber: 1, photoUrl: "/photo.webp" },
  });
});
it("requires sufficient coverage and confirms using the reservation as the retry key", async () => {
  expect(
    (
      await POST(
        request(undefined, { ...confirmation, cells: Array(1200).fill(1) }),
      )
    ).status,
  ).toBe(400);
  expect(draw).not.toHaveBeenCalled();
  const response = await POST(request(undefined, confirmation));
  expect(response.status).toBe(200);
  expect(draw).toHaveBeenCalledWith(
    { pool: "good", slotNumber: 1, reservationId },
    { id: "public-guest", name: "公開抽獎訪客" },
  );
  expect(await response.json()).toEqual({ state: { version: "18" } });
});
it("rejects missing versions and cross-origin requests before allocating a gift", async () => {
  expect(
    (await POST(request(undefined, { ...input, expectedVersion: null })))
      .status,
  ).toBe(400);
  expect((await POST(request("https://other.example"))).status).toBe(403);
  expect(reserve).not.toHaveBeenCalled();
});
it("reports a reservation conflict so visitors can return to the same slot", async () => {
  reserve.mockRejectedValue(new Error("SLOT_RESERVED"));
  const response = await POST(request());
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "SLOT_RESERVED" });
});
it("accepts the configured loopback origin after Next normalizes its URL", async () => {
  vi.stubEnv("BETTER_AUTH_URL", "http://127.0.0.1:3007");
  try {
    const local = (origin: string, host = "127.0.0.1:3007") =>
      new NextRequest("http://127.0.0.1:3007/api/draws", {
        method: "POST",
        headers: { origin, host },
        body: JSON.stringify(input),
      });
    expect((await POST(local("http://127.0.0.1:3007"))).status).toBe(200);
    expect((await POST(local("http://127.0.0.1:3008"))).status).toBe(403);
    expect(
      (await POST(local("http://127.0.0.1:3007", "localhost:3007"))).status,
    ).toBe(403);
  } finally {
    vi.unstubAllEnvs();
  }
});
