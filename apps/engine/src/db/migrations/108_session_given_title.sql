-- The name a person gave a conversation, apart from the one a model gave it (`title`): it is the one shown while it is
-- there, and once it is taken away the other is back. Kept when the conversation starts again, where `title` is cleared.
ALTER TABLE sessions ADD COLUMN given_title TEXT;
