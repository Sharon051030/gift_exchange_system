ALTER TABLE pool_states ADD COLUMN starter_drawn boolean NOT NULL DEFAULT false;

-- Preserve any round that already has a result or a reserved gift.
UPDATE pool_states ps
SET starter_drawn = true
WHERE ps.complete
   OR EXISTS (SELECT 1 FROM draws d WHERE d.event_id = ps.event_id AND d.pool = ps.pool)
   OR EXISTS (SELECT 1 FROM draw_reservations r WHERE r.event_id = ps.event_id AND r.pool = ps.pool);
