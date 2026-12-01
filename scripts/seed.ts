import { db } from "../lib/db";
import { createParticipants } from "../lib/demo-store";
import { DEFAULT_EVENT_ID } from "../lib/event-repository";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

const count = Number(process.env.SEED_PARTICIPANT_COUNT ?? "50");
const sample = createParticipants();
if (!Number.isInteger(count) || count < 2 || count > sample.length) {
  throw new Error(
    `SEED_PARTICIPANT_COUNT must be between 2 and ${sample.length}`,
  );
}
const participants = sample.slice(0, count);
const client = await db.connect();
try {
  await client.query("BEGIN");
  await client.query(
    `INSERT INTO events(id, name) VALUES($1, 'Christmas Mystery Gift')
     ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name`,
    [DEFAULT_EVENT_ID],
  );
  let added = 0;
  for (const participant of participants) {
    const inserted = await client.query(
      `INSERT INTO participants(id,event_id,name,initials,avatar_tone,message,sort_order)
       SELECT $1,$2,$3,$4,$5,$6,coalesce(max(sort_order), 0) + 1
       FROM participants WHERE event_id=$2
       ON CONFLICT (id) DO NOTHING`,
      [
        participant.id,
        DEFAULT_EVENT_ID,
        participant.name,
        participant.initials,
        participant.avatarTone,
        participant.message,
      ],
    );
    added += inserted.rowCount ?? 0;
  }
  await client.query(
    `INSERT INTO pool_states(event_id,pool,start_participant_id,current_participant_id)
     VALUES($1,'good',$2,$2),($1,'bad',$3,$3)
     ON CONFLICT (event_id,pool) DO NOTHING`,
    [
      DEFAULT_EVENT_ID,
      participants[0]!.id,
      participants[Math.min(17, count - 1)]!.id,
    ],
  );
  if (added) {
    await client.query(
      "UPDATE pool_states SET version = version + 1, updated_at = now() WHERE event_id = $1 AND NOT complete",
      [DEFAULT_EVENT_ID],
    );
  }
  await client.query("COMMIT");
  console.info(`Added ${added} sample participants.`);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await db.end();
}
