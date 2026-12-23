-- Which agents an account pinned, and in what order: what the lists it looks at open with, after the orchestrator. One
-- row a pin, so an account's go with the account and an agent's with the agent.
CREATE TABLE agent_pins (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  place INTEGER NOT NULL,         -- its place among the account's own, from 0
  PRIMARY KEY (user_id, agent_id)
) WITHOUT ROWID;

-- Until now there was one list for everybody (`agent-pins` in `daemon_state`, a JSON array of agents' ids in their
-- order). It is the start of every account there is, so no list changes at the update, and then it is gone: an account
-- made later starts with none. A value that is no such array pins nothing.
INSERT INTO agent_pins (user_id, agent_id, place)
  SELECT users.id, pin.value, pin.key
    FROM daemon_state
    JOIN json_each(CASE WHEN json_valid(daemon_state.value) THEN CASE json_type(daemon_state.value) WHEN 'array' THEN daemon_state.value ELSE '[]' END ELSE '[]' END) AS pin
    JOIN users
   WHERE daemon_state.name = 'agent-pins' AND pin.type = 'text'
      ON CONFLICT (user_id, agent_id) DO NOTHING;

DELETE FROM daemon_state WHERE name = 'agent-pins';
