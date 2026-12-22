import { expect, it } from "vitest";
import { automaticGiftLayout } from "../lib/gift-layout";
import {
  createLocalEvent,
  localAdd,
  localDelete,
  localReset,
  localStarter,
  localReserve,
  localConfirm,
  localRedraw,
  localOverview,
  localPublicState,
  localSetLayout,
  makeBackup,
  validateBackup,
} from "../lib/browser-event";

const person = (id: string) => ({
  id,
  name: id,
  initials: id,
  avatarTone: 0,
  message: "",
  photoData: "data:image/webp;base64,AA==",
});

it("permanently removes deleted participants when resetting, including after a draw", () => {
  const event = createLocalEvent();
  localAdd(event, "good", ["A", "B", "C", "D"].map(person), "Host");
  localAdd(event, "bad", ["A", "B"].map(person), "Host");
  expect(localDelete(event, "good", "D", "Host").pendingReset).toBe(false);
  localStarter(event, "good", localPublicState(event, "good").version, "Host");
  const reservation = localReserve(
    event,
    "good",
    1,
    localPublicState(event, "good").version,
  ).reservation;
  localConfirm(event, "good", 1, reservation.id, "Host");
  expect(localDelete(event, "good", "A", "Host").pendingReset).toBe(true);
  expect(event.pools.good.draws).toHaveLength(1);
  const restored = validateBackup(
    JSON.parse(JSON.stringify(makeBackup(event))),
  );
  localReset(restored, restored.name, "Host");
  expect(restored.pools.good.participants.map((p) => p.id)).toEqual(["B", "C"]);
  expect(restored.pools.bad.participants.map((p) => p.id)).toEqual(["A", "B"]);
  expect(localPublicState(restored, "good").total).toBe(2);
  localReset(restored, restored.name, "Host");
  expect(restored.pools.good.participants.map((p) => p.id)).toEqual(["B", "C"]);
});

it("keeps browser-only rosters independent and restores a complete local backup", () => {
  const event = createLocalEvent("Local event");
  localAdd(event, "good", ["A", "B", "C", "D"].map(person), "Host");
  localAdd(event, "bad", ["X", "Y"].map(person), "Host");
  localSetLayout(event, "good", 4, automaticGiftLayout(4), "Host");
  const state = localPublicState(event, "good");
  localStarter(event, "good", state.version, "Host");
  const first = localReserve(
    event,
    "good",
    1,
    localPublicState(event, "good").version,
  ).reservation;
  localConfirm(event, "good", 1, first.id, "Host");
  const original = event.pools.good.draws[0];
  localRedraw(
    event,
    "good",
    localPublicState(event, "good").version,
    original.id,
    null,
    "Host",
  );
  expect(localPublicState(event, "good").openedCount).toBe(0);
  expect(event.pools.good.currentId).toBe(original.drawerId);
  expect(event.pools.good.reservation?.providerId).not.toBe(
    original.providerId,
  );
  const restored = validateBackup(
    JSON.parse(JSON.stringify(makeBackup(event))),
  );
  expect(restored).toEqual(event);
  const redrawn = localReserve(
    restored,
    "good",
    1,
    localPublicState(restored, "good").version,
  ).reservation;
  localConfirm(restored, "good", 1, redrawn.id, "Host");
  for (let slot = 2; slot <= 4; slot++) {
    const reservation = localReserve(
      restored,
      "good",
      slot,
      localPublicState(restored, "good").version,
    ).reservation;
    localConfirm(restored, "good", slot, reservation.id, "Host");
  }
  expect(restored.pools.good.complete).toBe(true);
  expect(new Set(restored.pools.good.draws.map((d) => d.providerId)).size).toBe(
    4,
  );
  expect(localPublicState(restored, "bad").openedCount).toBe(0);
  expect(localPublicState(restored, "bad").total).toBe(2);
  expect(localOverview(restored).pools.good.canRedraw).toBe(false);
});

it("blocks backup images that would load data from an external server", () => {
  const event = createLocalEvent();
  localAdd(
    event,
    "good",
    [{ ...person("A"), photoData: "https://example.com/private.png" }],
    "Host",
  );
  expect(() => validateBackup(makeBackup(event))).toThrow(
    "備份包含無效的姓名或照片",
  );
});

it("keeps saved built-in layouts and generates layouts from local custom materials", () => {
  const event = createLocalEvent();
  localAdd(event, "good", ["A", "B", "C"].map(person), "Host");
  const previous = automaticGiftLayout(3);
  localSetLayout(event, "good", 3, previous, "Host");
  event.materials = [
    {
      id: 10,
      name: "wide",
      width: 1200,
      height: 600,
      image: "data:image/webp;base64,AA==",
    },
    {
      id: 11,
      name: "portrait",
      width: 600,
      height: 1200,
      image: "data:image/webp;base64,AA==",
    },
  ];
  expect(localPublicState(event, "good").manualLayout).toEqual(previous);
  const layout = automaticGiftLayout(3, 620, event.materials);
  expect(layout.boxes.map((box) => box.cover)).toEqual([10, 11, 10]);
  expect(layout.boxes[0].width / layout.boxes[0].height).toBeCloseTo(2);
  expect(layout.boxes[1].width / layout.boxes[1].height).toBeCloseTo(0.5);
  localSetLayout(event, "good", 3, layout, "Host");
  expect(validateBackup(JSON.parse(JSON.stringify(makeBackup(event))))).toEqual(
    event,
  );
  expect(() =>
    validateBackup(makeBackup({ ...event, materials: [] })),
  ).toThrow();
});
