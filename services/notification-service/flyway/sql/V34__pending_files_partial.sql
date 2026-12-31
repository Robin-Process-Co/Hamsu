-- Whether the number of waiting files may leave files out. Earlier counts were of identity files only.
ALTER TABLE incident ADD COLUMN pending_files_partial BOOLEAN NOT NULL DEFAULT TRUE;
