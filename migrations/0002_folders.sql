-- The folder that the sender chose, or empty for none. A folder exists as long as it has a file.
ALTER TABLE files ADD COLUMN folder TEXT NOT NULL DEFAULT '';

DROP INDEX files_by_user;
CREATE INDEX files_by_folder ON files (user_id, status, folder, completed_at, id);
