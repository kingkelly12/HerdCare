-- Limits on the open online-backup endpoint (routes/sync.ts).
--
-- Anybody can start an install, so without a ceiling one script could fill the database with
-- throwaway backups. `created_address` is the creating network address, hashed with a server
-- secret, so new installs per address per hour can be counted without storing anybody's IP.
ALTER TABLE installs ADD COLUMN created_address TEXT;
CREATE INDEX installs_created_address_idx ON installs(created_address, created_at);
