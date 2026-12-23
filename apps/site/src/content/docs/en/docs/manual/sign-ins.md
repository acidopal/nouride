---
title: Sign-ins your agents share
description: Sign in to a site once, at one agent, and let your other agents have it, with your yes each time. What a yes allows, and how to take it back.
---

An agent works on a site such as X or a shop through a browser of its own, signed in as you or as an account you made
for it. You sign in once, at one agent. Another agent that needs the same site asks you for a copy of that sign-in, and
you answer with a button.

## How it goes

**You sign in at one agent.** Ask it to: "sign in to x.com, I'll type the password myself". It opens a browser that you
see and use from your own, or takes over the session of a browser you are signed in on already
([how](/en/docs/manual/skills/#built-in), under **browser-automation**). When you are done it keeps the sign-in in its
own folder, and tells you in one line that your other agents can have it too. It asks nothing.

**Another agent needs it.** Ask Nestor to post something on X. It sees that Nouva is signed in there, and asks you in
that chat:

> Nestor asks for a copy of Nouva's sign-in to x.com (@annas_shop). With it Nestor can do all that account can there,
> and wherever else that browser is signed in. After a new sign-in there at any agent that has it, the others get that
> one too, without asking.

Allow it, and Nestor goes on with what you asked. Deny it, and nothing is copied: Nestor says what it cannot do without
it, and does not ask again in that conversation.

**Or give it ahead.** Tell the agent that has it: "give it to Nestor and Nexa". That is one question for all you named.
Where one of them has a sign-in of its own there, the question says that it will be replaced.

## What a yes allows

- **That account, for those agents.** Another account, or another agent, is a new question.
- **A copy each.** No agent is let into another agent's private folder: the copy goes into its own.
- **Until you take it back.** Sites end a sign-in now and then. The first agent to meet that asks you to sign in again.
  You do it once, and every agent you allowed has the new one, with no question.

The question comes at [every approval level](/en/docs/manual/approvals/#the-fixed-list), `trusted` too. Only an admin
answers it, and it has no "always".

What goes along is what keeps the browser signed in. The passwords and cards that browser saved, its history and its
extensions stay where they are.

A copy is made while nobody has the browser on it open. Where one is, the agent says so, and the copy is made by itself
once it is closed.

## Taking one back

**Settings → Secrets → Sign-ins** lists every site and account, with the agents that have it. **Remove** at one of them
closes a browser it has open on it and deletes its copy. The others stay signed in.

Only signing out at the site itself is sure to end a sign-in, and that signs every agent out. A site may also end one by
itself.

## Files, passwords and work your agents share

- **What agents work on together goes in the shared folder**, `workspace/shared/`, which every agent reads and writes.
  Where only some of them may have it, use a folder of yours and [give it to each](/en/docs/manual/folders/).
- **A file in one agent's private folder is copied, once.** Nash needs a note that Nouva keeps: one question, and Nash
  has a copy. From then on each has its own, and a change in one does not reach the other.
- **A password or an API key** is not copied this way. Keep it on the **Secrets** page, and say there which agents may
  use it.

## What it does not do

- **A program's own login is not copied,** such as the one `gh` or `aws` keeps in a hidden folder, nor anything else that
  would run by itself in the other agent's name. Sign in to those at each agent.
- **A site may not like it.** Two agents on one account look like one person with two browsers. A site can end one of the
  two, ask for a check, or tie a sign-in to the browser it was made in. There each agent signs in for itself.
- **It is for a sign-in or a small folder:** at most 5,000 files and 256 MB.
- **[An agent open to everyone](/en/docs/manual/access/#an-agent-open-to-everyone)** neither gives a copy nor gets one.

A sign-in from before 0.8.72 is in the list once its agent has used it again. Until then, an agent that needs that site
asks the one that may have it first.
