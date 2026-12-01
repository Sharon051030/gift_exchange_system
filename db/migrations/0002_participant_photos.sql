ALTER TABLE participants
  ADD COLUMN photo_webp bytea,
  ALTER COLUMN sort_order TYPE integer;

ALTER TABLE draws
  DROP CONSTRAINT draws_slot_number_check,
  ALTER COLUMN slot_number TYPE integer,
  ALTER COLUMN sequence TYPE integer,
  ADD CONSTRAINT draws_slot_number_check CHECK (slot_number > 0);
