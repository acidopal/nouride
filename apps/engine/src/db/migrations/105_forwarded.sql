-- A line its sender forwarded from another chat (`MessageEnvelope.forwarded`): words passed on, not written. The
-- room's record keeps the mark, and so does memory's archive, so the room's lines and the talk filed into memory say
-- so. 0 on every row there is: an older row has no mark to read. Only added: no row changes.
ALTER TABLE chat_messages ADD COLUMN forwarded INTEGER NOT NULL DEFAULT 0;

ALTER TABLE memory_messages ADD COLUMN forwarded INTEGER NOT NULL DEFAULT 0;
