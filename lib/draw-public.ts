import type { GiftPool } from "./draw-engine";

export type PublicGift = { slotNumber: number; photoUrl: string | null };

export type PublicDrawState = {
  eventName: string;
  pool: GiftPool;
  paused: boolean;
  total: number;
  openedCount: number;
  remaining: number;
  complete: boolean;
  version: string;
  reservedSlot: number | null;
  opened: PublicGift[];
};

export type DrawReservation = {
  id: string;
  slotNumber: number;
  photoUrl: string | null;
};

export const drawIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
