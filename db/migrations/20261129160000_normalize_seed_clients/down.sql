-- Intentionally a no-op. Reverting would restore the unnormalized legacy name
-- and date values that the controller rejects, so roll back the code (or seed
-- state), not the repair.
SELECT 1;
