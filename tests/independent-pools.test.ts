import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../lib/db", () => ({
  db: database,
  withTransaction: async (operation: (client: unknown) => Promise<unknown>) =>
    operation(database),
}));

import {
  addParticipant,
  deleteParticipant,
  redrawLastGift,
  reserveDraw,
} from "../lib/event-repository";

const event = "christmas-mystery-gift";
const actor = { id: "host", name: "Host" };
const state = {
  paused: false,
  start_participant_id: "p-a",
  current_participant_id: "p-b",
  complete: false,
  starter_drawn: true,
  version: "8",
};
const participants = ["a", "b", "c", "d"].map((name) => ({
  id: `p-${name}`,
  name,
  initials: name,
  avatar_tone: 0,
  message: "",
  has_photo: true,
}));
const draw = {
  id: "good-01-00000000",
  pool: "good",
  sequence: 1,
  slot_number: 3,
  created_at: new Date("2026-12-20T00:00:00Z"),
  drawer_id: "p-a",
  drawer_name: "A",
  drawer_initials: "A",
  drawer_avatar_tone: 0,
  drawer_message: "",
  provider_id: "p-b",
  provider_name: "B",
  provider_initials: "B",
  provider_avatar_tone: 0,
  provider_message: "",
  provider_has_photo: true,
};
const eventLock = { rows: [{ name: "Christmas", pool_count: 2 }] };

beforeEach(() => database.query.mockReset());

describe("independent pool participants", () => {
  it("creates the registration and changes the version only for the selected pool", async () => {
    database.query
      .mockResolvedValueOnce(eventLock)
      .mockResolvedValueOnce({ rows: [{ ...state, complete: false }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    await expect(
      addParticipant(
        { pool: "bad", id: "p-new", name: "New", photo: Buffer.from("image") },
        actor,
      ),
    ).resolves.toEqual({ name: "New", nextRound: false });
    expect(database.query).toHaveBeenCalledWith(
      "INSERT INTO pool_participants (event_id, pool, participant_id) VALUES ($1,$2,$3)",
      [event, "bad", "p-new"],
    );
    const versionUpdate = database.query.mock.calls.find(([sql]) =>
      String(sql).includes("version = version + 1"),
    );
    expect(versionUpdate?.[1]).toEqual([event, "bad"]);
  });

  it("removes only the chosen membership, retaining the shared photo while another membership exists", async () => {
    database.query
      .mockResolvedValueOnce(eventLock)
      .mockResolvedValueOnce({ rows: participants.slice(0, 2) })
      .mockResolvedValueOnce({ rows: [{ started: false }] })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    await expect(deleteParticipant("p-a", "bad", actor)).resolves.toEqual({
      name: "a",
    });
    expect(database.query.mock.calls[1][1]).toEqual([event, "bad"]);
    expect(database.query.mock.calls[2][1]).toEqual([event, "bad"]);
    expect(database.query).toHaveBeenCalledWith(
      "DELETE FROM pool_participants WHERE event_id = $1 AND pool = $2 AND participant_id = $3",
      [event, "bad", "p-a"],
    );
    const deletePhoto = database.query.mock.calls.find(([sql]) =>
      String(sql).includes("DELETE FROM participants p"),
    );
    expect(deletePhoto?.[0]).toContain("NOT EXISTS");
  });
});

describe("redraw the latest confirmed gift", () => {
  const input = {
    pool: "good" as const,
    expectedVersion: "8",
    drawId: draw.id,
    expectedReservedSlot: 4,
  };
  const nextReservation = {
    id: "old-reservation",
    slot_number: 4,
    provider_id: "p-c",
    drawer_id: "p-b",
    participant_count: 4,
  };

  it("restores the previous recipient, rejects the old giver and replaces the pending reservation atomically", async () => {
    database.query
      .mockResolvedValueOnce(eventLock)
      .mockResolvedValueOnce({ rows: [state] })
      .mockResolvedValueOnce({ rows: [draw] })
      .mockResolvedValueOnce({ rows: [nextReservation] })
      .mockResolvedValueOnce({ rows: participants })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    const random = vi.fn(() => 0);
    await expect(redrawLastGift(input, actor, random)).resolves.toEqual({
      slotNumber: 3,
      recipientName: "A",
    });
    expect(random).toHaveBeenCalledWith(2);
    expect(database.query).toHaveBeenCalledWith(
      "DELETE FROM draws WHERE event_id = $1 AND pool = $2 AND id = $3",
      [event, "good", draw.id],
    );
    const replacement = database.query.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO draw_reservations"),
    );
    expect(replacement?.[1]).toEqual([
      event,
      "good",
      expect.any(String),
      3,
      "p-a",
      "p-c",
      4,
      draw.id,
    ]);
    expect(
      database.query.mock.calls.find(([sql]) =>
        String(sql).includes("UPDATE pool_states"),
      )?.[1],
    ).toEqual([event, "good", "p-a"]);
  });

  it("rejects a stale turn before accessing an outdated reservation", async () => {
    database.query
      .mockResolvedValueOnce(eventLock)
      .mockResolvedValueOnce({ rows: [{ ...state, version: "9" }] });
    await expect(
      reserveDraw({ pool: "good", slotNumber: 3, expectedVersion: "8" }),
    ).rejects.toThrow("STALE_TURN");
    expect(database.query).toHaveBeenCalledTimes(2);
  });

  it("does not withdraw another result while a redraw is still being opened", async () => {
    database.query
      .mockResolvedValueOnce(eventLock)
      .mockResolvedValueOnce({ rows: [state] })
      .mockResolvedValueOnce({ rows: [draw] })
      .mockResolvedValueOnce({
        rows: [{ ...nextReservation, redraw_of_draw_id: "already-withdrawn" }],
      });
    await expect(redrawLastGift(input, actor)).rejects.toThrow(
      "REDRAW_PENDING",
    );
    expect(database.query).toHaveBeenCalledTimes(4);
  });

  it("leaves the existing result untouched when no different eligible giver remains", async () => {
    database.query
      .mockResolvedValueOnce(eventLock)
      .mockResolvedValueOnce({ rows: [state] })
      .mockResolvedValueOnce({ rows: [draw] })
      .mockResolvedValueOnce({ rows: [nextReservation] })
      .mockResolvedValueOnce({ rows: participants.slice(0, 2) });
    await expect(redrawLastGift(input, actor)).rejects.toThrow(
      "NO_ALTERNATIVE_PROVIDER",
    );
    expect(database.query).toHaveBeenCalledTimes(5);
  });
});
