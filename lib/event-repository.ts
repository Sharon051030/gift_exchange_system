import { randomInt, randomUUID } from "node:crypto";
import type { Pool, PoolClient, QueryResultRow } from "pg";
import { db, withTransaction } from "./db";
import {
  advanceChain,
  chooseProviderId,
  legalProviderIds,
  type ChainSession,
  type GiftPool,
  type RandomIndex,
} from "./draw-engine";
import type { DrawResult, Participant } from "./event-types";
import type { DrawReservation, PublicDrawState } from "./draw-public";
import { participantPhotoUrl } from "./participant-photo";
import { isGiftLayout, type GiftLayout } from "./gift-layout";

export const DEFAULT_EVENT_ID = "christmas-mystery-gift";

type ParticipantRow = QueryResultRow & {
  id: string;
  name: string;
  initials: string;
  avatar_tone: number;
  message: string;
  has_photo: boolean;
};

type DrawRow = QueryResultRow & {
  id: string;
  pool: GiftPool;
  sequence: number;
  slot_number: number;
  created_at: Date;
  drawer_id: string;
  drawer_name: string;
  drawer_initials: string;
  drawer_avatar_tone: number;
  drawer_message: string;
  provider_id: string;
  provider_name: string;
  provider_initials: string;
  provider_avatar_tone: number;
  provider_message: string;
  provider_has_photo: boolean;
  idempotency_key?: string;
  fingerprint?: string;
};

function participantFromRow(row: ParticipantRow): Participant {
  return {
    id: row.id,
    name: row.name,
    initials: row.initials,
    avatarTone: row.avatar_tone,
    message: row.message,
    hasPhoto: row.has_photo,
  };
}

function drawFromRow(row: DrawRow): DrawResult {
  return {
    id: row.id,
    pool: row.pool,
    sequence: row.sequence,
    slotNumber: row.slot_number,
    drawer: {
      id: row.drawer_id,
      name: row.drawer_name,
      initials: row.drawer_initials,
      avatarTone: row.drawer_avatar_tone,
      message: row.drawer_message,
    },
    provider: {
      id: row.provider_id,
      name: row.provider_name,
      initials: row.provider_initials,
      avatarTone: row.provider_avatar_tone,
      message: row.provider_message,
      hasPhoto: row.provider_has_photo,
    },
    createdAt: row.created_at.toISOString(),
  };
}

const drawSelect = `
  SELECT d.id, d.pool, d.sequence, d.slot_number, d.created_at,
    d.idempotency_key, d.fingerprint,
    drawer.id AS drawer_id, drawer.name AS drawer_name,
    drawer.initials AS drawer_initials, drawer.avatar_tone AS drawer_avatar_tone,
    drawer.message AS drawer_message,
    provider.id AS provider_id, provider.name AS provider_name,
    provider.initials AS provider_initials, provider.avatar_tone AS provider_avatar_tone,
    provider.message AS provider_message, provider.photo_webp IS NOT NULL AS provider_has_photo
  FROM draws d
  JOIN participants drawer ON drawer.id = d.drawer_id
  JOIN participants provider ON provider.id = d.provider_id`;

async function loadParticipants(
  pool: GiftPool,
  client: Pool | PoolClient = db,
) {
  const result = await client.query<ParticipantRow>(
    `SELECT p.id, p.name, p.initials, p.avatar_tone, p.message, p.photo_webp IS NOT NULL AS has_photo
     FROM pool_participants pp JOIN participants p ON p.id = pp.participant_id AND p.event_id = pp.event_id
     WHERE pp.event_id = $1 AND pp.pool = $2 ORDER BY p.sort_order`,
    [DEFAULT_EVENT_ID, pool],
  );
  return result.rows.map(participantFromRow);
}

async function loadDraws(pool: GiftPool, client: Pool | PoolClient = db) {
  const result = await client.query<DrawRow>(
    `${drawSelect} WHERE d.event_id = $1 AND d.pool = $2 ORDER BY d.sequence`,
    [DEFAULT_EVENT_ID, pool],
  );
  return result.rows.map(drawFromRow);
}

export async function getPublicState(pool: GiftPool): Promise<PublicDrawState> {
  return withTransaction(async (client) => {
    await client.query(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
    );
    const result = await client.query<{
      event_name: string;
      paused: boolean;
      complete: boolean;
      other_complete: boolean;
      starter_drawn: boolean;
      current_recipient_name: string | null;
      version: string;
      total: number;
      reserved_slot: number | null;
      reserved_count: number | null;
      manual_layout: unknown;
    }>(
      `SELECT e.name AS event_name, e.paused, ps.complete, ps.version::text AS version,
              COALESCE(other.complete, false) AS other_complete,
              ps.starter_drawn, ps.manual_layout,
              CASE WHEN ps.starter_drawn THEN recipient.name ELSE NULL END AS current_recipient_name,
              r.slot_number AS reserved_slot, r.participant_count AS reserved_count,
              (SELECT count(*)::int FROM pool_participants WHERE event_id = e.id AND pool = ps.pool) AS total
       FROM events e JOIN pool_states ps ON ps.event_id = e.id
       LEFT JOIN participants recipient ON recipient.id = ps.current_participant_id
       LEFT JOIN pool_states other ON other.event_id = e.id AND other.pool <> ps.pool
       LEFT JOIN draw_reservations r ON r.event_id = ps.event_id AND r.pool = ps.pool
       WHERE e.id = $1 AND ps.pool = $2`,
      [DEFAULT_EVENT_ID, pool],
    );
    const state = result.rows[0];
    if (!state) throw new Error("EVENT_NOT_CONFIGURED");
    const opened = await loadDraws(pool, client);
    const total = state.complete
      ? opened.length
      : (state.reserved_count ?? state.total);
    return {
      eventName: state.event_name,
      pool,
      paused: state.paused,
      total,
      openedCount: opened.length,
      remaining: total - opened.length,
      complete: state.complete,
      eventComplete: state.complete && state.other_complete,
      starterDrawn: state.starter_drawn,
      currentRecipientName: state.current_recipient_name,
      version: state.version,
      reservedSlot: state.reserved_slot,
      manualLayout: isGiftLayout(state.manual_layout)
        ? state.manual_layout
        : null,
      opened: opened.map(({ slotNumber, provider }) => ({
        slotNumber,
        photoUrl: participantPhotoUrl(provider),
      })),
    };
  });
}

async function lockEvent(client: PoolClient) {
  const result = await client.query<{ name: string; pool_count: number }>(
    `SELECT e.name, (SELECT count(*)::int FROM pool_states WHERE event_id = e.id) AS pool_count
     FROM events e WHERE e.id = $1 FOR UPDATE OF e`,
    [DEFAULT_EVENT_ID],
  );
  if (!result.rows[0]) throw new Error("EVENT_NOT_CONFIGURED");
  return result.rows[0];
}

export async function saveGiftLayout(
  pool: GiftPool,
  total: number,
  layout: GiftLayout | null,
  actor: { id: string; name: string },
) {
  return withTransaction(async (client) => {
    await lockEvent(client);
    const result = await client.query<{ total: number }>(
      `SELECT CASE WHEN ps.complete THEN
          (SELECT count(*)::int FROM draws WHERE event_id = ps.event_id AND pool = ps.pool)
        ELSE COALESCE(r.participant_count,
          (SELECT count(*)::int FROM pool_participants WHERE event_id = ps.event_id AND pool = ps.pool)) END AS total
       FROM pool_states ps
       LEFT JOIN draw_reservations r ON r.event_id = ps.event_id AND r.pool = ps.pool
       WHERE ps.event_id = $1 AND ps.pool = $2`,
      [DEFAULT_EVENT_ID, pool],
    );
    if (!result.rows[0]) throw new Error("EVENT_NOT_CONFIGURED");
    if (result.rows[0].total !== total) throw new Error("LAYOUT_COUNT_CHANGED");
    if (layout && (!isGiftLayout(layout) || layout.boxes.length !== total))
      throw new Error("INVALID_LAYOUT");
    await client.query(
      "UPDATE pool_states SET manual_layout = $3::jsonb WHERE event_id = $1 AND pool = $2",
      [DEFAULT_EVENT_ID, pool, layout === null ? null : JSON.stringify(layout)],
    );
    await writeAudit(
      client,
      actor,
      "更新禮物排版",
      pool === "good" ? "好禮物" : "壞禮物",
      layout ? `已儲存 ${total} 格手動排版` : "已恢復自動排版",
    );
    return { manualLayout: layout };
  });
}

type DrawSelection = { pool: GiftPool; slotNumber: number };
type ReservationRow = {
  id: string;
  slot_number: number;
  drawer_id: string;
  provider_id: string;
  participant_count: number;
  redraw_of_draw_id?: string | null;
};

async function loadDrawTurn(client: PoolClient, pool: GiftPool) {
  const result = await client.query<{
    paused: boolean;
    start_participant_id: string | null;
    current_participant_id: string | null;
    complete: boolean;
    starter_drawn: boolean;
    version: string;
  }>(
    `SELECT e.paused, ps.start_participant_id, ps.current_participant_id, ps.complete, ps.starter_drawn, ps.version::text AS version
     FROM pool_states ps JOIN events e ON e.id = ps.event_id
     WHERE ps.event_id = $1 AND ps.pool = $2`,
    [DEFAULT_EVENT_ID, pool],
  );
  const state = result.rows[0];
  if (!state) throw new Error("EVENT_NOT_CONFIGURED");
  return state;
}

async function loadReservation(client: PoolClient, pool: GiftPool) {
  return (
    await client.query<ReservationRow>(
      "SELECT id, slot_number, drawer_id, provider_id, participant_count, redraw_of_draw_id FROM draw_reservations WHERE event_id = $1 AND pool = $2",
      [DEFAULT_EVENT_ID, pool],
    )
  ).rows[0];
}

async function loadDrawnSlots(client: PoolClient, pool: GiftPool) {
  return (
    await client.query<{ drawer_id: string; slot_number: number }>(
      "SELECT drawer_id, slot_number FROM draws WHERE event_id = $1 AND pool = $2 ORDER BY sequence",
      [DEFAULT_EVENT_ID, pool],
    )
  ).rows;
}

function buildChain(
  state: Awaited<ReturnType<typeof loadDrawTurn>>,
  opened: Awaited<ReturnType<typeof loadDrawnSlots>>,
): ChainSession {
  if (!state.start_participant_id || !state.current_participant_id)
    throw new Error("EVENT_DATA_INVALID");
  return {
    startParticipantId: state.start_participant_id,
    currentParticipantId: state.current_participant_id,
    completedDrawerIds: opened.map((row) => row.drawer_id),
    complete: state.complete,
  };
}

function publicReservation(
  reserved: ReservationRow,
  provider: Participant,
): DrawReservation {
  const url = participantPhotoUrl(provider);
  return {
    id: reserved.id,
    slotNumber: reserved.slot_number,
    photoUrl:
      url && provider.hasPhoto ? `${url}?reservation=${reserved.id}` : url,
  };
}

export async function drawStartingRecipient(
  input: { pool: GiftPool; expectedVersion: string },
  actor: { id: string; name: string },
  randomIndex: RandomIndex = (length) => randomInt(length),
) {
  return withTransaction(async (client) => {
    await lockEvent(client);
    const state = await loadDrawTurn(client, input.pool);
    const participants = await loadParticipants(input.pool, client);
    // A repeated request must return the same selection, even if the first
    // response was lost after the transaction committed.
    if (state.starter_drawn) {
      const existing = participants.find(
        (participant) => participant.id === state.start_participant_id,
      );
      if (!existing) throw new Error("EVENT_DATA_INVALID");
      return { name: existing.name };
    }
    if (state.paused) throw new Error("EVENT_PAUSED");
    if (state.version !== input.expectedVersion) throw new Error("STALE_TURN");
    if (participants.length < 2) throw new Error("NO_LEGAL_PROVIDER");
    const starter = participants[randomIndex(participants.length)];
    if (!starter) throw new Error("EVENT_DATA_INVALID");
    await client.query(
      `UPDATE pool_states SET start_participant_id = $3, current_participant_id = $3,
         starter_drawn = true, version = version + 1, updated_at = now()
       WHERE event_id = $1 AND pool = $2`,
      [DEFAULT_EVENT_ID, input.pool, starter.id],
    );
    await writeAudit(client, actor, "抽出起始收禮人", input.pool, starter.name);
    return { name: starter.name };
  });
}

export async function reserveDraw(
  input: DrawSelection & { expectedVersion: string },
  randomIndex: RandomIndex = (length) => randomInt(length),
) {
  return withTransaction(async (client) => {
    await lockEvent(client);
    const state = await loadDrawTurn(client, input.pool);
    if (state.paused) throw new Error("EVENT_PAUSED");
    if (state.complete) throw new Error("CHAIN_COMPLETE");
    if (!state.starter_drawn) throw new Error("STARTER_NOT_DRAWN");
    if (state.version !== input.expectedVersion) throw new Error("STALE_TURN");

    const reserved = await loadReservation(client, input.pool);
    if (reserved && reserved.slot_number !== input.slotNumber)
      throw new Error("SLOT_RESERVED");
    const participants = await loadParticipants(input.pool, client);
    if (reserved) {
      const provider = participants.find(
        (participant) => participant.id === reserved.provider_id,
      );
      if (!provider) throw new Error("EVENT_DATA_INVALID");
      return publicReservation(reserved, provider);
    }

    if (input.slotNumber < 1 || input.slotNumber > participants.length)
      throw new Error("INVALID_SLOT");
    if (participants.length < 2) throw new Error("NO_LEGAL_PROVIDER");
    const opened = await loadDrawnSlots(client, input.pool);
    if (opened.some((row) => row.slot_number === input.slotNumber))
      throw new Error("SLOT_ALREADY_OPENED");
    const chain = buildChain(state, opened);
    const providerId = chooseProviderId(
      participants.map((participant) => participant.id),
      chain,
      randomIndex,
    );
    const provider = participants.find(
      (participant) => participant.id === providerId,
    );
    if (!provider) throw new Error("EVENT_DATA_INVALID");
    const reservation: ReservationRow = {
      id: randomUUID(),
      slot_number: input.slotNumber,
      drawer_id: chain.currentParticipantId,
      provider_id: provider.id,
      participant_count: participants.length,
    };
    await client.query(
      `INSERT INTO draw_reservations (event_id, pool, id, slot_number, drawer_id, provider_id, participant_count)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        DEFAULT_EVENT_ID,
        input.pool,
        reservation.id,
        reservation.slot_number,
        reservation.drawer_id,
        reservation.provider_id,
        reservation.participant_count,
      ],
    );
    return publicReservation(reservation, provider);
  });
}

export async function executePersistentDraw(
  input: DrawSelection & { reservationId: string },
  actor: { id: string; name: string },
) {
  return withTransaction(async (client) => {
    await lockEvent(client);
    const existing = await client.query<DrawRow>(
      `${drawSelect} WHERE d.event_id = $1 AND d.pool = $2 AND d.idempotency_key = $3`,
      [DEFAULT_EVENT_ID, input.pool, input.reservationId],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].slot_number !== input.slotNumber)
        throw new Error("IDEMPOTENCY_KEY_REUSED");
      return drawFromRow(existing.rows[0]);
    }
    const state = await loadDrawTurn(client, input.pool);
    if (state.paused) throw new Error("EVENT_PAUSED");
    if (state.complete) throw new Error("CHAIN_COMPLETE");
    if (!state.starter_drawn) throw new Error("STARTER_NOT_DRAWN");
    const reservation = await loadReservation(client, input.pool);
    if (
      !reservation ||
      reservation.id !== input.reservationId ||
      reservation.slot_number !== input.slotNumber ||
      reservation.drawer_id !== state.current_participant_id
    ) {
      throw new Error("STALE_TURN");
    }

    const participants = (await loadParticipants(input.pool, client)).slice(
      0,
      reservation.participant_count,
    );
    const openedResult = await loadDrawnSlots(client, input.pool);
    const participantIds = participants.map((participant) => participant.id);
    const chain = buildChain(state, openedResult);
    const providerId = reservation.provider_id;
    const drawer = participants.find(
      (participant) => participant.id === chain.currentParticipantId,
    );
    const provider = participants.find(
      (participant) => participant.id === providerId,
    );
    if (!drawer || !provider) throw new Error("EVENT_DATA_INVALID");
    const nextChain = advanceChain(participantIds, chain, providerId);
    const sequence = openedResult.length + 1;
    const id = `${input.pool}-${String(sequence).padStart(2, "0")}-${randomUUID().slice(0, 8)}`;
    const inserted = await client.query<{ created_at: Date }>(
      `INSERT INTO draws
       (id, event_id, pool, sequence, slot_number, drawer_id, provider_id,
        idempotency_key, fingerprint, actor_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING created_at`,
      [
        id,
        DEFAULT_EVENT_ID,
        input.pool,
        sequence,
        input.slotNumber,
        drawer.id,
        provider.id,
        input.reservationId,
        `${input.pool}:${input.slotNumber}`,
        actor.id,
      ],
    );
    await client.query(
      `UPDATE pool_states SET current_participant_id = $3, complete = $4,
       version = version + 1, updated_at = now()
       WHERE event_id = $1 AND pool = $2`,
      [
        DEFAULT_EVENT_ID,
        input.pool,
        nextChain.currentParticipantId,
        nextChain.complete,
      ],
    );
    await client.query(
      "DELETE FROM draw_reservations WHERE event_id = $1 AND pool = $2",
      [DEFAULT_EVENT_ID, input.pool],
    );
    await writeAudit(
      client,
      actor,
      "建立有效抽獎",
      `${input.pool} #${input.slotNumber}`,
      `${drawer.name} → ${provider.name}`,
    );
    return {
      id,
      pool: input.pool,
      sequence,
      slotNumber: input.slotNumber,
      drawer,
      provider,
      createdAt: inserted.rows[0]!.created_at.toISOString(),
    } satisfies DrawResult;
  });
}

function redrawCandidates(
  participants: Participant[],
  state: Pick<
    Awaited<ReturnType<typeof loadDrawTurn>>,
    "start_participant_id" | "starter_drawn" | "complete"
  >,
  draws: DrawResult[],
) {
  const last = draws.at(-1);
  if (
    !last ||
    state.complete ||
    !state.starter_drawn ||
    !state.start_participant_id
  )
    return [];
  const chain: ChainSession = {
    startParticipantId: state.start_participant_id,
    currentParticipantId: last.drawer.id,
    completedDrawerIds: draws.slice(0, -1).map((draw) => draw.drawer.id),
    complete: false,
  };
  return legalProviderIds(
    participants.map((participant) => participant.id),
    chain,
  ).filter((id) => id !== last.provider.id);
}

export async function redrawLastGift(
  input: {
    pool: GiftPool;
    expectedVersion: string;
    drawId: string;
    expectedReservedSlot: number | null;
  },
  actor: { id: string; name: string },
  randomIndex: RandomIndex = (length) => randomInt(length),
) {
  return withTransaction(async (client) => {
    await lockEvent(client);
    const state = await loadDrawTurn(client, input.pool);
    const draws = await loadDraws(input.pool, client);
    const last = draws.at(-1);
    const reserved = await loadReservation(client, input.pool);
    if (
      state.version !== input.expectedVersion ||
      last?.id !== input.drawId ||
      (reserved?.slot_number ?? null) !== input.expectedReservedSlot
    ) {
      throw new Error("STALE_TURN");
    }
    if (last && state.current_participant_id !== last.provider.id)
      throw new Error("EVENT_DATA_INVALID");
    if (reserved?.redraw_of_draw_id) throw new Error("REDRAW_PENDING");
    const participants = await loadParticipants(input.pool, client);
    const candidates = redrawCandidates(participants, state, draws);
    if (!candidates.length || !last) throw new Error("NO_ALTERNATIVE_PROVIDER");
    const providerId = candidates[randomIndex(candidates.length)];
    if (!providerId) throw new Error("EVENT_DATA_INVALID");

    // Restore the previous recipient and reserve a different eligible giver in
    // the same slot, atomically invalidating any unfinished following turn.
    await client.query(
      "DELETE FROM draw_reservations WHERE event_id = $1 AND pool = $2",
      [DEFAULT_EVENT_ID, input.pool],
    );
    await client.query(
      "DELETE FROM draws WHERE event_id = $1 AND pool = $2 AND id = $3",
      [DEFAULT_EVENT_ID, input.pool, last.id],
    );
    await client.query(
      `UPDATE pool_states SET current_participant_id = $3, complete = false, version = version + 1, updated_at = now()
       WHERE event_id = $1 AND pool = $2`,
      [DEFAULT_EVENT_ID, input.pool, last.drawer.id],
    );
    await client.query(
      `INSERT INTO draw_reservations (event_id, pool, id, slot_number, drawer_id, provider_id, participant_count, redraw_of_draw_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        DEFAULT_EVENT_ID,
        input.pool,
        randomUUID(),
        last.slotNumber,
        last.drawer.id,
        providerId,
        participants.length,
        last.id,
      ],
    );
    await client.query("UPDATE events SET updated_at = now() WHERE id = $1", [
      DEFAULT_EVENT_ID,
    ]);
    await writeAudit(
      client,
      actor,
      "重抽上一筆",
      `${input.pool} #${last.slotNumber}`,
      `撤銷 ${last.id}（${last.drawer.name} → ${last.provider.name}），恢復原收禮人並重新保留原格${reserved ? `；取消下一輪保留的第 ${reserved.slot_number} 格` : ""}`,
    );
    return { slotNumber: last.slotNumber, recipientName: last.drawer.name };
  });
}

async function writeAudit(
  client: PoolClient,
  actor: { id: string; name: string },
  action: string,
  target: string,
  detail: string,
) {
  await client.query(
    `INSERT INTO audit_logs
     (event_id, actor_user_id, actor_name, action, target, detail, outcome)
     VALUES ($1,$2,$3,$4,$5,$6,'成功')`,
    [DEFAULT_EVENT_ID, actor.id, actor.name, action, target, detail],
  );
}

export async function addParticipant(
  {
    id,
    name,
    photo,
    pool,
  }: { id: string; name: string; photo: Buffer; pool: GiftPool },
  actor: { id: string; name: string },
) {
  return withTransaction(async (client) => {
    await lockEvent(client);
    const state = await loadDrawTurn(client, pool);
    const reservation = await loadReservation(client, pool);
    const nextRound =
      state.complete ||
      Boolean(
        reservation && reservation.provider_id === state.start_participant_id,
      );
    const existing = await client.query<{ name: string; member: boolean }>(
      `SELECT p.name, EXISTS (SELECT 1 FROM pool_participants pp WHERE pp.event_id = p.event_id AND pp.participant_id = p.id AND pp.pool = $3) AS member
       FROM participants p WHERE p.event_id = $1 AND p.id = $2`,
      [DEFAULT_EVENT_ID, id, pool],
    );
    if (existing.rows[0]) {
      if (!existing.rows[0].member)
        throw new Error("PARTICIPANT_POOL_CONFLICT");
      return { name: existing.rows[0].name, nextRound };
    }

    await client.query(
      `INSERT INTO participants (id, event_id, name, initials, avatar_tone, sort_order, photo_webp)
       SELECT $2, $1, $3, $4, 0, coalesce(max(sort_order), 0) + 1, $5
       FROM participants WHERE event_id = $1`,
      [
        DEFAULT_EVENT_ID,
        id,
        name,
        Array.from(name).slice(0, 2).join(""),
        photo,
      ],
    );
    await client.query(
      "INSERT INTO pool_participants (event_id, pool, participant_id) VALUES ($1,$2,$3)",
      [DEFAULT_EVENT_ID, pool, id],
    );
    await client.query(
      `UPDATE pool_states SET version = version + 1, updated_at = now()
       WHERE event_id = $1 AND pool = $2`,
      [DEFAULT_EVENT_ID, pool],
    );
    await client.query("UPDATE events SET updated_at = now() WHERE id = $1", [
      DEFAULT_EVENT_ID,
    ]);
    await writeAudit(
      client,
      actor,
      "新增參加者",
      name,
      `加入${pool === "good" ? "好禮物" : "壞禮物"}獎池${nextRound ? "，於下一輪納入" : ""}`,
    );
    return { name, nextRound };
  });
}

export async function deleteParticipant(
  id: string,
  pool: GiftPool,
  actor: { id: string; name: string },
) {
  return withTransaction(async (client) => {
    await lockEvent(client);
    const participants = await loadParticipants(pool, client);
    const participant = participants.find((row) => row.id === id);
    if (!participant) throw new Error("PARTICIPANT_NOT_FOUND");
    const activity = await client.query<{ started: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM draws WHERE event_id = $1 AND pool = $2)
           OR EXISTS (SELECT 1 FROM draw_reservations WHERE event_id = $1 AND pool = $2) AS started`,
      [DEFAULT_EVENT_ID, pool],
    );
    if (activity.rows[0]?.started) throw new Error("DRAW_ALREADY_STARTED");

    await client.query(
      `UPDATE pool_states SET
         start_participant_id = CASE WHEN start_participant_id = $3 OR current_participant_id = $3 OR $4 THEN NULL ELSE start_participant_id END,
         current_participant_id = CASE WHEN start_participant_id = $3 OR current_participant_id = $3 OR $4 THEN NULL ELSE current_participant_id END,
         starter_drawn = CASE WHEN start_participant_id = $3 OR current_participant_id = $3 OR $4 THEN false ELSE starter_drawn END,
         version = version + 1, updated_at = now()
       WHERE event_id = $1 AND pool = $2`,
      [DEFAULT_EVENT_ID, pool, id, participants.length - 1 < 2],
    );
    await client.query(
      "DELETE FROM pool_participants WHERE event_id = $1 AND pool = $2 AND participant_id = $3",
      [DEFAULT_EVENT_ID, pool, id],
    );
    // A migrated participant can still belong to the other pool. Keep their
    // original photo and record for as long as that membership exists.
    await client.query(
      `DELETE FROM participants p WHERE p.event_id = $1 AND p.id = $2 AND NOT EXISTS
       (SELECT 1 FROM pool_participants pp WHERE pp.participant_id = p.id)`,
      [DEFAULT_EVENT_ID, id],
    );
    await client.query("UPDATE events SET updated_at = now() WHERE id = $1", [
      DEFAULT_EVENT_ID,
    ]);
    await writeAudit(
      client,
      actor,
      "刪除參加者",
      participant.name,
      `已移除${pool === "good" ? "好禮物" : "壞禮物"}獎池資格`,
    );
    return { name: participant.name };
  });
}

export async function getParticipantPhoto(
  id: string,
  includeUnrevealed = false,
  reservationId: string | null = null,
) {
  const result = await db.query<{ photo_webp: Buffer }>(
    `SELECT p.photo_webp FROM participants p
     WHERE p.event_id = $1 AND p.id = $2 AND p.photo_webp IS NOT NULL
       AND ($3 OR EXISTS (
         SELECT 1 FROM draws d WHERE d.event_id = p.event_id AND d.provider_id = p.id
       ) OR EXISTS (
         SELECT 1 FROM draw_reservations r
         WHERE r.event_id = p.event_id AND r.provider_id = p.id AND r.id = $4::uuid
       ))`,
    [DEFAULT_EVENT_ID, id, includeUnrevealed, reservationId],
  );
  return result.rows[0]?.photo_webp;
}

export async function setEventPaused(
  paused: boolean,
  actor: { id: string; name: string },
) {
  return withTransaction(async (client) => {
    const result = await client.query<{ paused: boolean }>(
      `UPDATE events SET paused = $2, updated_at = now()
       WHERE id = $1 RETURNING paused`,
      [DEFAULT_EVENT_ID, paused],
    );
    if (!result.rows[0]) throw new Error("EVENT_NOT_CONFIGURED");
    await writeAudit(
      client,
      actor,
      paused ? "暫停活動" : "恢復活動",
      "活動狀態",
      paused ? "已暫停" : "進行中",
    );
    return result.rows[0].paused;
  });
}

export async function resetEvent(
  confirmation: string,
  actor: { id: string; name: string },
) {
  return withTransaction(async (client) => {
    const event = await lockEvent(client);
    if (event.pool_count !== 2) {
      throw new Error("EVENT_NOT_CONFIGURED");
    }
    if (confirmation !== event.name) {
      throw new Error("RESET_CONFIRMATION_MISMATCH");
    }

    const deleted = await client.query<{ id: string }>(
      "DELETE FROM draws WHERE event_id = $1 RETURNING id",
      [DEFAULT_EVENT_ID],
    );
    await client.query("DELETE FROM draw_reservations WHERE event_id = $1", [
      DEFAULT_EVENT_ID,
    ]);
    await client.query(
      `UPDATE pool_states
       SET start_participant_id = NULL, current_participant_id = NULL,
           complete = false,
           starter_drawn = false,
           version = version + 1,
           updated_at = now()
       WHERE event_id = $1`,
      [DEFAULT_EVENT_ID],
    );
    await client.query(
      `UPDATE events SET paused = false, updated_at = now() WHERE id = $1`,
      [DEFAULT_EVENT_ID],
    );
    await writeAudit(
      client,
      actor,
      "重置活動",
      event.name,
      `清除本輪 ${deleted.rowCount ?? 0} 筆抽獎結果；兩個獎池重新等待抽起始人，名單與歷史稽核紀錄保留`,
    );
    return { eventName: event.name, clearedDraws: deleted.rowCount ?? 0 };
  });
}

export async function getAdminOverview() {
  return withTransaction(async (client) => {
    await client.query(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
    );
    const eventResult = await client.query<{
      name: string;
      paused: boolean;
      rules_version: string;
      updated_at: Date;
    }>(
      "SELECT name, paused, rules_version, updated_at FROM events WHERE id = $1",
      [DEFAULT_EVENT_ID],
    );
    const poolResult = await client.query<{
      pool: GiftPool;
      start_participant_id: string | null;
      current_participant_id: string | null;
      complete: boolean;
      starter_drawn: boolean;
      version: string;
      reserved_slot: number | null;
      reserved_count: number | null;
      redraw_of_draw_id: string | null;
    }>(
      `SELECT ps.pool, ps.start_participant_id, ps.current_participant_id, ps.complete, ps.starter_drawn,
              ps.version::text AS version, r.slot_number AS reserved_slot, r.participant_count AS reserved_count, r.redraw_of_draw_id
       FROM pool_states ps LEFT JOIN draw_reservations r ON r.event_id = ps.event_id AND r.pool = ps.pool
       WHERE ps.event_id = $1`,
      [DEFAULT_EVENT_ID],
    );
    const goodParticipants = await loadParticipants("good", client);
    const badParticipants = await loadParticipants("bad", client);
    const goodDraws = await loadDraws("good", client);
    const badDraws = await loadDraws("bad", client);
    const auditResult = await client.query<{
      id: number;
      created_at: Date;
      actor_name: string;
      action: string;
      target: string;
      detail: string;
      outcome: string;
    }>(
      `SELECT id, created_at, actor_name, action, target, detail, outcome
         FROM audit_logs WHERE event_id=$1 ORDER BY created_at DESC LIMIT 200`,
      [DEFAULT_EVENT_ID],
    );
    const event = eventResult.rows[0];
    const goodState = poolResult.rows.find((state) => state.pool === "good");
    const badState = poolResult.rows.find((state) => state.pool === "bad");
    if (!event || !goodState || !badState)
      throw new Error("EVENT_NOT_CONFIGURED");
    const states = { good: goodState, bad: badState };
    const rosters = { good: goodParticipants, bad: badParticipants };
    const draws = { good: goodDraws, bad: badDraws };
    function poolSummary(pool: GiftPool) {
      const state = states[pool];
      const participants = rosters[pool];
      const currentDrawer =
        participants.find((p) => p.id === state.current_participant_id) ?? null;
      const total = state.complete
        ? draws[pool].length
        : (state.reserved_count ?? participants.length);
      return {
        eventName: event.name,
        pool,
        paused: event.paused,
        total,
        openedCount: draws[pool].length,
        remaining: total - draws[pool].length,
        complete: state.complete,
        version: state.version,
        reservedSlot: state.reserved_slot,
        canRedraw:
          !state.redraw_of_draw_id &&
          redrawCandidates(participants, state, draws[pool]).length > 0,
        redrawPending: Boolean(state.redraw_of_draw_id),
        currentDrawer: state.starter_drawn ? currentDrawer : null,
        starterDrawn: state.starter_drawn,
        opened: draws[pool],
        completedDrawerIds: draws[pool].map((draw) => draw.drawer.id),
        startParticipantId: state.starter_drawn
          ? state.start_participant_id
          : null,
      };
    }
    const poolSummaries = {
      good: poolSummary("good"),
      bad: poolSummary("bad"),
    };

    function participantRows(pool: GiftPool) {
      return rosters[pool].map((participant) => {
        const status = draws[pool].some(
          (draw) => draw.drawer.id === participant.id,
        )
          ? "已完成"
          : states[pool].complete
            ? "下一輪"
            : states[pool].starter_drawn &&
                states[pool].current_participant_id === participant.id
              ? "目前接棒"
              : "待抽";
        const giftStatus = draws[pool].some(
          (draw) => draw.provider.id === participant.id,
        )
          ? "已分配"
          : states[pool].complete
            ? "下一輪"
            : "已到場";
        return {
          ...participant,
          attendance: "已到場",
          drawStatus: status,
          giftStatus,
        };
      });
    }
    const gifts = (Object.keys(draws) as GiftPool[]).flatMap((pool) =>
      rosters[pool].map((participant, index) => {
        const assignment = draws[pool].find(
          (draw) => draw.provider.id === participant.id,
        );
        return {
          id: `${pool}-gift-${String(index + 1).padStart(2, "0")}`,
          pool,
          inventoryNumber: `${pool === "good" ? "G" : "B"}-${String(index + 1).padStart(3, "0")}`,
          provider: participant,
          inventoryStatus: "已到場",
          assignmentStatus: assignment
            ? "已分配"
            : states[pool].complete
              ? "下一輪"
              : "待分配",
          slotNumber: assignment?.slotNumber ?? null,
          drawerName: assignment?.drawer.name ?? null,
        };
      }),
    );
    const blockingIssues = (["good", "bad"] as const)
      .filter((pool) => rosters[pool].length < 2)
      .map(
        (pool) =>
          `${pool === "good" ? "好禮物" : "壞禮物"}獎池至少需要兩位參加者`,
      );
    return {
      event: {
        name: event.name,
        status: event.paused ? "已暫停" : "進行中",
        rulesVersion: event.rules_version,
        participantCount: new Set(
          [...goodParticipants, ...badParticipants].map(
            (participant) => participant.id,
          ),
        ).size,
        updatedAt: event.updated_at.toISOString(),
      },
      paused: event.paused,
      pools: poolSummaries,
      participants: {
        good: participantRows("good"),
        bad: participantRows("bad"),
      },
      gifts,
      auditLogs: auditResult.rows.map((row) => ({
        id: String(row.id),
        createdAt: row.created_at.toISOString(),
        actor: row.actor_name,
        action: row.action,
        target: row.target,
        detail: row.detail,
        outcome: row.outcome,
      })),
      health: {
        blockingIssues,
        warnings: [],
        connection: "正常",
        pendingCorrections: 0,
        absentParticipants: 0,
        missingGifts: 0,
      },
    };
  });
}
