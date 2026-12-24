-- Which agent is signed in to which site, as which account, and where in its private folder that sign-in is (a
-- browser's profile, a saved login). Written down when a person has signed in there, and when an agent is given a copy.
-- `shared` is a person's yes to a copy from or to this agent: a new sign-in at one of them then reaches the others with
-- no question. It is kept here and in no file, since an agent can write the files.
CREATE TABLE sign_ins (
  agent_id TEXT NOT NULL,
  site TEXT NOT NULL,               -- the site's host name: x.com
  account TEXT NOT NULL,            -- as a person knows it: @nouride_ai
  place TEXT NOT NULL,              -- its path in the agent's private folder
  signed_in_at INTEGER NOT NULL,    -- when a person signed in to what this agent has; 0 before a copy reached it
  shared INTEGER NOT NULL DEFAULT 0,
  given_by TEXT,                    -- the agent whose sign-in it was given a copy of; none where it signed in itself
  PRIMARY KEY (agent_id, site, account)
) WITHOUT ROWID;
