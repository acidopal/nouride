---
title: Nouride Pro
description: What Pro adds to Community, how a Community install becomes Pro, and how its license moves to another machine.
---

Nouride Pro is for a family or a team that shares one Nouride. It comes with a license, sold in the Nouverse Vault, and
a Community install becomes Pro from its own dashboard, on **System**, then **License**. Everything on it stays.

## What Pro adds

| | Community | Pro |
|---|---|---|
| Accounts on the dashboard | One | One for each person, with a name and a password of their own |
| What an account sees | Everything | Its own chats, automations and missions. An admin can look at everyone's |
| Roles | None | Admin, operator or viewer, for each account |
| [Sign in with Nouverse](/en/docs/deployment/sign-in/) | No | Yes, on an install that is registered with Nouverse |

Everything else is in both: the agents, every chat app, memory, automations, missions and the
[Nougate gateway](/en/docs/providers/nougate/). Nouride Cloud and a Nouride Box run Pro already, so their License page
sells nothing.

## Get a license

1. Sign in to the dashboard as an admin and open **System**, then **License**.
2. Press **Get Pro**. It opens Nouride Pro in the Nouverse Vault, where its price is. Buy it with your Nouverse account.
3. The license is now in your **Library** at Nouverse, on no machine yet. Go back to the License page.

Where Pro cannot run on a machine, the page has no such button and says why:
[Where the page cannot do it](#where-the-page-cannot-do-it).

## Put it on this Nouride

There are two ways, and both end the same.

- **Connect Nouverse account.** The page shows a short code and **Open Nouverse**. Sign in there, on the same device or
  on your phone, and type the code. Nouverse names the machine that asks: check that it is yours, then choose the
  license. The License page goes on by itself. The code works for ten minutes.
- **Enter license code.** In your Library, press **Get a code** on the license, then type the code on the License page.
  A code works once, for seven days.

Community then changes to Pro by itself. It downloads Pro, checks that Nouverse signed it, puts it in place, and
restarts once, when nothing is running. Your agents, chats, files and settings stay as they are, and you sign in as you
did before. If Pro does not start, Community comes back by itself and the License page says so.

A Pro that has no license takes one in the same two ways. Nothing on it changes and nothing restarts: a license is what
brings it Pro updates.

**On a machine with no Nouride yet**, buy it in the [Nouverse Vault](https://app.nouverse.tech/vault) and use the command
your Library shows beside the code. Run it on the machine, Linux or a Mac, and it installs Pro with the license in place.

## Move it to another machine

A license is for one machine. To use it on another:

1. In your Library, press **Move to another machine** on the license. The License page has the same button, which opens
   your Library.
2. On the other machine, put it on that Nouride as above, with the new code or with your account.

The machine it was on keeps running with everything on it, and takes no more Pro updates. Only the license moves. To
take your agents and chats along, see [Move Nouride to another machine](/en/docs/deployment/move-to-another-machine/).

A code that a machine has already taken is refused on any other, and the page says to move the license first.

## Updates

A licensed Pro installs a new version by itself, between 2 and 5 at night by the machine's clock, while nobody is using
it. **Install updates automatically** on the License page turns that off, and **System**, then **Update** installs one
when you say so ([Updating](/en/docs/deployment/updating/)). A version that Nouverse marks as critical goes in at any hour,
as soon as nothing is running, and with the switch off too.

## When a license is over

A license that was refunded, or that Nouverse ended or suspended, stops nothing. Nouride keeps running as the Pro it is,
with everything on it, and takes no more Pro updates. The License page says what happened and what you can do: get
another license, or write to `contact@nouverse.tech` where it was suspended or should not have ended.

## Where the page cannot do it

- **In a container.** Pro has no image you can pull. [Moving to Pro](/en/docs/deployment/docker/#moving-to-pro) takes
  what your container holds to an install on the same machine.
- **In Nouride Home**, on a Mac or an Android device. The app brings its own Nouride, and Pro is not part of it yet.
- **On an install that cannot [update itself](/en/docs/deployment/updating/#installs-that-cannot-update-themselves).**
  Run the command from your Library once instead. Everything on the install stays.
- **On a machine there is no Pro for.** The page names the machines it is made for.
- **Without the internet.** A license and the Pro it brings both come from `service.nouverse.tech`.

## Back to Community

Two things put Community back in Pro's place, and both keep what is on the install:

- `nouride update --rollback --apply`, with Nouride stopped, goes back to the build that ran before Pro
  ([If the new version is wrong](/en/docs/deployment/updating/#if-the-new-version-is-wrong)).
- The public installer, run again, installs the newest Community.

The accounts you made go on signing in, and no new one can be added. The license stays on this machine, and the License
page then has **Change to Pro**.

A Community from before 0.8.72 does not start beside a license. A rollback to one puts the license aside by itself, and
the next version that can hold it takes it back. The installer does not, so do not put one that old over a licensed
Nouride with `--version`.

## What Nouverse is told

Community asks Nouverse about Pro only while an admin has the License page open, or takes a license there. It says which
version it is and what kind of machine it runs on, which is how the page knows whether there is a Pro for it. Taking a
license also sends the machine's name and a secret the machine made for itself, by which Nouverse knows it from then on.

A licensed Pro asks Nouverse for its updates every twenty minutes and about its license every hour. It sends the
license's number and that secret, its version, the machine's name and kind, a fingerprint that tells this machine from
another, its address on your own network, and how its last update went. Nothing about your agents, chats, files or
settings is sent.
