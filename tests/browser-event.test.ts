import { expect, it } from "vitest";
import { automaticGiftLayout } from "../lib/gift-layout";
import {
  createLocalEvent,
  localAdd,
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
