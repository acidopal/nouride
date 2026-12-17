-- A conversation's name, a few words a model gave it after its first answer; none until then, and the list says the
-- first thing asked in it. Cleared when the conversation starts again (`/new`).
ALTER TABLE sessions ADD COLUMN title TEXT;
