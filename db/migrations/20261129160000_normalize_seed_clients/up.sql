-- One-shot normalization for the legacy demo-client seed.
--
-- The seed used to run these UPDATEs on every startup to repair rows created by
-- an older generator: "User 7" is 7 characters and fails the controller's
-- 8-character rule, and the old relative-date seed reached back into 2025 even
-- though the controller only accepts 2026 registration dates. Seeding now
-- writes normalized rows directly, so this belongs in a migration instead of
-- rewriting the same rows on every boot.
--
-- Both predicates only touch the seeded demo shape, so the migration is
-- idempotent and safe on databases without demo rows.
UPDATE clients
   SET name = 'User ' || lpad(substring(name from 6), 3, '0')
 WHERE email ~ '^user[0-9]+@example[.]com$'
   AND name ~ '^User [0-9]{1,2}$';

UPDATE clients
   SET registered = 1767225600000
     + ((substring(email from 5 for position('@' in email) - 5)::bigint - 1) * 86400000)
 WHERE email ~ '^user[0-9]+@example[.]com$'
   AND (registered < 1767225600000 OR registered >= 1798761600000);
