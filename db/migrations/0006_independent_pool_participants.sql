CREATE TABLE pool_participants (
  event_id text NOT NULL,
  pool text NOT NULL,
  participant_id text NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, pool, participant_id),
  FOREIGN KEY (event_id, pool) REFERENCES pool_states(event_id, pool) ON DELETE CASCADE
);
CREATE INDEX pool_participants_participant_idx ON pool_participants(participant_id);

-- Both pools previously used the event-wide roster. Preserve every existing
-- participant and all current reservations and completed results.
INSERT INTO pool_participants (event_id, pool, participant_id)
SELECT ps.event_id, ps.pool, p.id
FROM pool_states ps JOIN participants p ON p.event_id = ps.event_id;

-- An independent pool can have an empty roster until its host adds members.
ALTER TABLE pool_states
  ALTER COLUMN start_participant_id DROP NOT NULL,
  ALTER COLUMN current_participant_id DROP NOT NULL;
UPDATE pool_states SET start_participant_id = NULL, current_participant_id = NULL
WHERE NOT starter_drawn;
