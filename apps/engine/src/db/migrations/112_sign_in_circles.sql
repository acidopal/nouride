-- A person's yes to a copy joins the agents it named in a circle, by number: a new sign-in at one of them reaches the
-- others of that circle with no question, and no agent that was given the same account by another yes. `shared` said
-- only that there had been one, so two pairs allowed apart got each other's browsers. Those that had one stay
-- together: there was one circle to an account until now. 0: the agent signed in for itself and gave it to none.
-- And an agent may have one account in two places, a browser of its own and one it was given a copy of for another
-- site it is signed in to: each is written down, so that taking the sign-in away deletes both.
CREATE TABLE sign_ins_by_place (
  agent_id TEXT NOT NULL,
  site TEXT NOT NULL,               -- the site's host name: x.com
  account TEXT NOT NULL,            -- as a person knows it: @nouride_ai
  place TEXT NOT NULL,              -- its path in the agent's private folder
  signed_in_at INTEGER NOT NULL,    -- when a person signed in to what this agent has; 0 before a copy reached it
  circle INTEGER NOT NULL DEFAULT 0,
  given_by TEXT,                    -- the agent whose sign-in it was given a copy of; none where it signed in itself
  PRIMARY KEY (agent_id, site, account, place)
) WITHOUT ROWID;
INSERT INTO sign_ins_by_place (agent_id, site, account, place, signed_in_at, circle, given_by)
  SELECT agent_id, site, account, place, signed_in_at, shared, given_by FROM sign_ins;
DROP TABLE sign_ins;
ALTER TABLE sign_ins_by_place RENAME TO sign_ins;
