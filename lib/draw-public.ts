import type { GiftPool } from "./draw-engine";
import type { GiftLayout, GiftMaterial } from "./gift-layout";

export type PublicGift = { slotNumber: number; photoUrl: string | null };

export type PublicDrawState = {
  eventName: string;
  pool: GiftPool;
  paused: boolean;
  total: number;
  openedCount: number;
  remaining: number;
  complete: boolean;
  eventComplete: boolean;
  starterDrawn: boolean;
  currentRecipientName: string | null;
  version: string;
  reservedSlot: number | null;
  opened: PublicGift[];
  manualLayout: GiftLayout | null;
  materials?: GiftMaterial[];
};

export type DrawReservation = {
  id: string;
  slotNumber: number;
  photoUrl: string | null;
};

export const drawIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
