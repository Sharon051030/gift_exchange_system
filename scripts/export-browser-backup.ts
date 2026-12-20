import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join, basename } from "node:path";
import { homedir } from "node:os";
import { db, withTransaction } from "../lib/db";
import {
  createLocalEvent,
  makeBackup,
  POOLS,
  validateBackup,
  type LocalParticipant,
} from "../lib/browser-event";
import type { GiftPool } from "../lib/draw-engine";
import type { GiftLayout } from "../lib/gift-layout";

const id = "christmas-mystery-gift";
const directory = resolve(
  process.env.LOCALAPPDATA || homedir(),
  "GiftExchangeSystem",
  "private-backups",
);
const path = join(
  directory,
  `activity-${new Date().toISOString().replaceAll(":", "-")}.json`,
);
try {
  const event = await withTransaction(async (client) => {
    await client.query(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
    );
    const {
      rows: [record],
    } = await client.query<{ name: string; paused: boolean; updated_at: Date }>(
      "SELECT name,paused,updated_at FROM events WHERE id=$1",
      [id],
    );
    if (!record) throw new Error("活動資料庫尚未初始化。");
    const snapshot = createLocalEvent(record.name);
    snapshot.paused = record.paused;
    snapshot.updatedAt = record.updated_at.toISOString();
    for (const pool of POOLS) {
      const p = snapshot.pools[pool];
      const {
        rows: [state],
      } = await client.query<{
        start_participant_id: string | null;
        current_participant_id: string | null;
        starter_drawn: boolean;
        complete: boolean;
        version: string;
        manual_layout: GiftLayout | null;
      }>(
        "SELECT start_participant_id,current_participant_id,starter_drawn,complete,version::text,manual_layout FROM pool_states WHERE event_id=$1 AND pool=$2",
        [id, pool],
      );
      if (!state) throw new Error("獎池資料不完整。");
      const participants = await client.query<{
        id: string;
        name: string;
        initials: string;
        avatar_tone: number;
        message: string;
        photo_webp: Buffer | null;
      }>(
        `SELECT p.id,p.name,p.initials,p.avatar_tone,p.message,p.photo_webp FROM pool_participants pp JOIN participants p ON p.id=pp.participant_id AND p.event_id=pp.event_id WHERE pp.event_id=$1 AND pp.pool=$2 ORDER BY p.sort_order`,
        [id, pool],
      );
      p.participants = participants.rows.map((person): LocalParticipant => ({
        id: person.id,
        name: person.name,
        initials: person.initials,
        avatarTone: person.avatar_tone,
        message: person.message,
        photoData: person.photo_webp
          ? `data:image/webp;base64,${person.photo_webp.toString("base64")}`
          : null,
      }));
      p.startId = state.starter_drawn ? state.start_participant_id : null;
      p.currentId = state.starter_drawn ? state.current_participant_id : null;
      p.complete = state.complete;
      p.version = Number(state.version);
      p.layout = state.manual_layout;
      const draws = await client.query<{
        id: string;
        slot_number: number;
        drawer_id: string;
        provider_id: string;
        created_at: Date;
        idempotency_key: string;
      }>(
        "SELECT id,slot_number,drawer_id,provider_id,created_at,idempotency_key FROM draws WHERE event_id=$1 AND pool=$2 ORDER BY sequence",
        [id, pool],
      );
      p.draws = draws.rows.map((d) => ({
        id: d.id,
        slotNumber: d.slot_number,
        drawerId: d.drawer_id,
        providerId: d.provider_id,
        createdAt: d.created_at.toISOString(),
        reservationId: d.idempotency_key,
      }));
      const {
        rows: [reservation],
      } = await client.query<{
        id: string;
        slot_number: number;
        drawer_id: string;
        provider_id: string;
        participant_count: number;
        redraw_of_draw_id: string | null;
      }>(
        "SELECT id,slot_number,drawer_id,provider_id,participant_count,redraw_of_draw_id FROM draw_reservations WHERE event_id=$1 AND pool=$2",
        [id, pool],
      );
      p.reservation = reservation
        ? {
            id: reservation.id,
            slotNumber: reservation.slot_number,
            drawerId: reservation.drawer_id,
            providerId: reservation.provider_id,
            count: reservation.participant_count,
            redrawOf: reservation.redraw_of_draw_id,
          }
        : null;
    }
    const logs = await client.query<{
      id: string;
      created_at: Date;
      actor_name: string;
      action: string;
      target: string;
      detail: string;
      outcome: string;
    }>(
      "SELECT id::text,created_at,actor_name,action,target,detail,outcome FROM audit_logs WHERE event_id=$1 ORDER BY created_at DESC",
      [id],
    );
    snapshot.audit = logs.rows.map((log) => ({
      id: log.id,
      createdAt: log.created_at.toISOString(),
      actor: log.actor_name,
      action: log.action,
      target: log.target,
      detail: log.detail,
      outcome: log.outcome,
    }));
    return snapshot;
  });
  const backup = makeBackup(event);
  validateBackup(backup);
  await mkdir(directory, { recursive: true });
  await writeFile(path, JSON.stringify(backup), { mode: 0o600, flag: "wx" });
  console.log(`Private backup saved: ${path}`);
  for (const pool of POOLS as readonly GiftPool[])
    console.log(
      `${pool}: ${event.pools[pool].participants.length} participants, ${event.pools[pool].draws.length} draws, layout ${event.pools[pool].layout ? "saved" : "automatic"}`,
    );
  console.log(`Filename: ${basename(path)}`);
} finally {
  await db.end();
}
