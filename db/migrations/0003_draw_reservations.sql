CREATE TABLE draw_reservations (
  event_id text NOT NULL,
  pool text NOT NULL,
  id uuid NOT NULL UNIQUE,
  slot_number integer NOT NULL CHECK (slot_number > 0),
  drawer_id text NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  provider_id text NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  participant_count integer NOT NULL CHECK (participant_count >= 2),
  PRIMARY KEY (event_id, pool),
  FOREIGN KEY (event_id, pool) REFERENCES pool_states(event_id, pool) ON DELETE CASCADE,
  CHECK (drawer_id <> provider_id)
);
