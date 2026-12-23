-- What a list calls a background job: a few words its agent's small model gives it as it starts, as a conversation's name
-- is made. Null until they are in, and where none were made: a list then opens with what the job was given, as before.
ALTER TABLE jobs ADD COLUMN title TEXT;

-- Who stopped it, for a job that ended `killed`: an account by its name, the command line, `/stop` in its chat, an agent,
-- its mission, or its time limit, in the words the stop was asked with. Null on every other job, and on one from before.
ALTER TABLE jobs ADD COLUMN stopped_by TEXT;

-- When a person wrote to its agent from its own page, for a job that had ended: they have answered it, though the chat it
-- reported to may be another. Null until then.
ALTER TABLE jobs ADD COLUMN answered_at INTEGER;
