import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("../lib/db", () => ({
  db: { query: vi.fn() },
  withTransaction: async (operation: (client: unknown) => Promise<unknown>) =>
    operation(database),
}));

import {
  drawStartingRecipient,
  getPublicState,
  reserveDraw,
  resetEvent,
  saveGiftLayout,
} from "../lib/event-repository";
import { automaticGiftLayout } from "../lib/gift-layout";

describe("manual gift layout", () => {
  beforeEach(() => database.query.mockReset());

  it("updates only the requested pool and preserves the draw version and results", async () => {
    database.query
      .mockResolvedValueOnce({ rows: [{ name: "Christmas", pool_count: 2 }] })
      .mockResolvedValueOnce({ rows: [{ total: 15 }] })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    const layout = automaticGiftLayout(15);
    await expect(
      saveGiftLayout("bad", 15, layout, { id: "host", name: "Host" }),
    ).resolves.toEqual({ manualLayout: layout });
    expect(database.query).toHaveBeenCalledWith(
      "UPDATE pool_states SET manual_layout = $3::jsonb WHERE event_id = $1 AND pool = $2",
      ["christmas-mystery-gift", "bad", JSON.stringify(layout)],
    );
    expect(
      database.query.mock.calls
        .map(([statement]) => String(statement))
        .some(
          (statement) =>
            statement.includes("DELETE FROM draws") ||
            statement.includes("version ="),
        ),
    ).toBe(false);
  });

  it("rejects saving a stale layout if the pool slot count changes", async () => {
    database.query
      .mockResolvedValueOnce({ rows: [{ name: "Christmas", pool_count: 2 }] })
      .mockResolvedValueOnce({ rows: [{ total: 16 }] });
    await expect(
      saveGiftLayout("good", 15, automaticGiftLayout(15), {
        id: "host",
        name: "Host",
      }),
    ).rejects.toThrow("LAYOUT_COUNT_CHANGED");
    expect(database.query).toHaveBeenCalledTimes(2);
  });
});

describe("activity reset", () => {
  beforeEach(() => database.query.mockReset());

  it("does not mutate anything when the typed activity name is wrong", async () => {
    database.query.mockResolvedValueOnce({
      rows: [{ name: "Christmas Mystery Gift", pool_count: 2 }],
    });

    await expect(
      resetEvent("wrong name", { id: "admin-1", name: "Admin" }),
    ).rejects.toThrow("RESET_CONFIRMATION_MISMATCH");
    expect(database.query).toHaveBeenCalledTimes(1);
  });

  it("clears the current round, restores both pools, and appends an audit log", async () => {
    database.query
      .mockResolvedValueOnce({
        rows: [{ name: "Christmas Mystery Gift", pool_count: 2 }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "draw-1" }, { id: "draw-2" }],
        rowCount: 2,
      })
      .mockResolvedValue({ rows: [], rowCount: 1 });

    await expect(
      resetEvent("Christmas Mystery Gift", {
        id: "admin-1",
        name: "Admin",
      }),
    ).resolves.toEqual({
      eventName: "Christmas Mystery Gift",
      clearedDraws: 2,
    });

    const statements = database.query.mock.calls.map(([sql]) => String(sql));
    expect(statements.some((sql) => sql.includes("DELETE FROM draws"))).toBe(
      true,
    );
    expect(
      statements.some(
        (sql) =>
          sql.includes("UPDATE pool_states") &&
          sql.includes("current_participant_id = NULL") &&
          sql.includes("starter_drawn = false"),
      ),
    ).toBe(true);
    expect(
      statements.some((sql) => sql.includes("INSERT INTO audit_logs")),
    ).toBe(true);
  });
});

describe("starting recipient", () => {
  const actor = { id: "test-actor", name: "Test" };
  const participants = [
    {
      id: "p-01",
      name: "A",
      initials: "A",
      avatar_tone: 0,
      message: "",
      has_photo: true,
    },
    {
      id: "p-02",
      name: "B",
      initials: "B",
      avatar_tone: 0,
      message: "",
      has_photo: true,
    },
  ];
  const turn = {
    paused: false,
    start_participant_id: "p-01",
    current_participant_id: "p-01",
    complete: false,
    starter_drawn: false,
    version: "7",
  };
  beforeEach(() => database.query.mockReset());

  it("selects exactly one random participant as the start and current recipient for the chosen pool", async () => {
    database.query
      .mockResolvedValueOnce({
        rows: [{ name: "Christmas Mystery Gift", pool_count: 2 }],
      })
      .mockResolvedValueOnce({ rows: [turn] })
      .mockResolvedValueOnce({ rows: participants })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    const random = vi.fn(() => 1);
    await expect(
      drawStartingRecipient(
        { pool: "bad", expectedVersion: "7" },
        actor,
        random,
      ),
    ).resolves.toEqual({ name: "B" });
    expect(random).toHaveBeenCalledWith(2);
    expect(database.query.mock.calls[3][0]).toContain("starter_drawn = true");
    expect(database.query.mock.calls[3][1]).toEqual([
      "christmas-mystery-gift",
      "bad",
      "p-02",
    ]);
    expect(database.query.mock.calls[4][0]).toContain("INSERT INTO audit_logs");
  });

  it("returns the persisted starter on a retry without drawing or updating again", async () => {
    database.query
      .mockResolvedValueOnce({
        rows: [{ name: "Christmas Mystery Gift", pool_count: 2 }],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            ...turn,
            starter_drawn: true,
            start_participant_id: "p-02",
            version: "8",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: participants });
    const random = vi.fn(() => 0);
    await expect(
      drawStartingRecipient(
        { pool: "bad", expectedVersion: "7" },
        actor,
        random,
      ),
    ).resolves.toEqual({ name: "B" });
    expect(random).not.toHaveBeenCalled();
    expect(database.query).toHaveBeenCalledTimes(3);
  });

  it("blocks gift reservations before the starter has been selected", async () => {
    database.query
      .mockResolvedValueOnce({
        rows: [{ name: "Christmas Mystery Gift", pool_count: 2 }],
      })
      .mockResolvedValueOnce({ rows: [turn] });
    await expect(
      reserveDraw({ pool: "good", slotNumber: 1, expectedVersion: "7" }),
    ).rejects.toThrow("STARTER_NOT_DRAWN");
    expect(database.query).toHaveBeenCalledTimes(2);
  });
});

describe("activity completion", () => {
  beforeEach(() => database.query.mockReset());

  it.each([
    [false, false, false],
    [true, false, false],
    [false, true, false],
    [true, true, true],
  ])(
    "reports both pools completed only when both have finished (%s, %s)",
    async (complete, otherComplete, eventComplete) => {
      database.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [
            {
              event_name: "Christmas Mystery Gift",
              paused: false,
              complete,
              other_complete: otherComplete,
              version: "8",
              total: 15,
              reserved_count: null,
              reserved_slot: null,
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] });
      await expect(getPublicState("good")).resolves.toMatchObject({
        complete,
        eventComplete,
      });
      expect(database.query.mock.calls[1][0]).toContain(
        "LEFT JOIN pool_states other",
      );
    },
  );
});
