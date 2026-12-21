---
name: mockup-design
description: "Read before designing or mocking up a screen, page, landing page, app or site for someone to look at. HTML, one file per screen, checked at desktop and phone width, shown as a page on the dashboard."
requires: node, npx
needs_tools: exec, read, write, send
author: Nouride
---

# Making a mockup

A mockup is **written as HTML first, always**: one file per screen, drawn by a real browser at a desktop's width and
at a phone's. Not a drawing in SVG and not boxes in text in its place.
HTML because you write it reliably, a browser lays it out exactly, one file is both the desktop and the phone, the
person can open it and press things, and it is the start of the real page if they like it.

What goes wrong is what you cannot see from the code: a page that scrolls sideways on a phone, a button too small for
a finger, grey text on grey, a desktop layout squeezed into a phone's width. So **every screen is drawn at both
widths, measured and looked at, round after round, before anything is sent**. It is made at once: nothing is asked
before the first one, and it is a page the person opens from a card under your answer.

**A mockup is an artifact: read the `artifacts` skill first.** It holds the rules every artifact follows (where it
lives, when a request continues the one there is, what a page may load, the corrections it keeps, its card). This
skill is the craft of a design. A landing page draft is made here too: the page itself, written as the real one
would be, its sections in order and its words the person's own.

## This skill has no look of its own

Nothing in this skill names a colour, a font, a corner, a spacing or a style, and no template comes with it. Where a
mockup's look comes from, in this order:

1. **What the person said**: the brief, a reference they named, a screenshot they sent (`read` it).
2. **What is theirs already**: their brand, their site, their app. Read it before you draw. In their project, the
   stylesheet or the theme holds the colours, the fonts, the corners and the spacing; on the web, open their site
   with the `browser-automation` skill and take them from there. A new page for a product that exists looks like
   that product.
3. **With neither, yours, chosen for this request**: who it is for and what it should feel like. Say in one line what
   you chose and why, so they can turn it. Not the look of the last mockup you made: each request gets its own.

The rules below are floors for use (can it be read, can it be pressed, does it fit), never a taste. A page can pass
every one of them and be ugly: that part is your eye, in step 3.

## What is beside this file

The SKILLS list gave you this file's path, ending in `mockup-design/SKILL.md`. Below, `MK` stands for that
directory's full path. Write it out in every command.

| File | What it is |
|---|---|
| `scripts/render.mjs` | draws each screen at a desktop's and a phone's width, writes the pictures, measures every screen and prints the findings; with `--frame`, the devices too. Step 3 has its whole command: its code and its `--help` are not for reading |
| `scripts/judge.mjs` | the rules `render.mjs` measures by, each with its number and where the number comes from. Read it only when a finding surprises you |
| `scripts/frame.mjs` | puts pictures drawn earlier inside a phone and a laptop. `render.mjs --frame` does it in the same run; this is for framing again without drawing again |
| `references/craft.md` | what to look for that no script can measure. Read it once, in the same `read` call as your first round's pictures |

`render.mjs` and `frame.mjs` borrow Playwright and its browser from the **`browser-automation` skill's folder**,
`<private>/browser` by its full path. The next section says whether it is there. `<private>` is your own folder, the one your instructions say is yours alone (on a coding CLI, the folder your conversation starts in), the one `artifacts/` is in: its whole path, never the folder above it.

**Every step you take is paid for again by every step after it**: what you read, what you write and what a command
prints all stay in front of you until the turn ends. So this skill is written to be followed in few steps: read only
what it names, when it names it; one command where one will do; a fix as an edit, never the file written again.

## This machine

Drawing is a browser's work: three small screens at both widths peaked at about 130 MB of memory (measured on a Linux
box), and a screen heavy with pictures takes more. One command, before you write anything, says whether this machine
can and whether the browser is set up:

```sh
free -m 2>/dev/null | awk '/^Mem:/{print "avail_mb", $7}' || echo "total_mb $(( $(sysctl -n hw.memsize) / 1048576 ))"
ls <private>/browser/node_modules/playwright-core >/dev/null 2>&1 && echo "browser: set up" || echo "browser: not set up"
echo "pages: $(ls <private>/artifacts 2>/dev/null | tr '\n' ' ')"
```

`pages:` names the artifacts already in your `artifacts/`: a related ask continues one of them, and a new one is
named apart from them (step 1).

| It says | Then |
|---|---|
| `browser: set up`, and 1 GB available or more | go on. Do **not** read the `browser-automation` skill: nothing below needs it |
| `browser: not set up` | load the `browser-automation` skill, do its steps 1 and 2 once, and come back |
| 600 MB to 1 GB available | tight: render with nothing else heavy running, and one width at a time (`--only desktop`, then `--only mobile`) |
| under 600 MB available: not here, as on a 512 MB board | draw on another of the person's machines (`browser-automation` step 8). With none, say so **before** you start: you can still write the mockup and send it as a link or as the HTML file, but there will be no pictures, and nobody will have looked at it. That is theirs to accept |

## 1. Make it at once, as a page

**Ask nothing before the first one**: not the form, not the screens, not the look. What the request leaves open you
choose: the screen it names, or the home page; the look by "This skill has no look of its own" above. Say what you
chose in a line of your answer; they change it by asking, on the page or in the chat. A question sent back before
anything is drawn leaves the person with nothing to look at and a form to fill.

**Every mockup is a page on the dashboard (an artifact) from its first line.** The screens are written in
`artifacts/<name>/` in your own folder, `index.html` the first, never in another folder copied there later. The
dashboard puts a card under your answer with Open, which shows the page beside the chat and full screen at both
widths: that is the preview. Nothing has to be sent, run or checked for it to be there.

**A related ask continues the artifact there is** (the `artifacts` skill's rule): another screen of the same product
is a page added to its folder and linked from the others, and a change is made in the page they saw. A new artifact
is for another subject, its `<name>` short, from the request (`kopi-senja`) and none of the `pages:` above. A card
comes only with a step of this turn that writes a page: an artifact from an earlier turn is not shown by pointing at
it. Never say a card is under your answer for a page no step of this turn wrote.

Pictures, the mockup inside a phone and a laptop, the HTML file, or a link for someone outside are made when they ask
for one (step 4). In a chat app (Telegram, WhatsApp, Discord), where no card is drawn, step 4 says what goes with it.

More than about four screens, or screens that need research first, is long work: from a chat, draft it as a mission
with `mission`, the screens in its brief.

## 2. Write the screens, HTML first

One file per screen in the page's folder (step 1): `artifacts/<name>/index.html`, `artifacts/<name>/order.html`,
written with `write`, which makes the folders. Pictures of theirs go beside them in `artifacts/<name>/assets/`.
`<work>` below is a folder of your own for what is not the page: the round's pictures (`<work>/mockup/render`), the
earlier versions. Each rule here prevents a failure that has happened:

- **A file opens by itself.** Its CSS is in a `<style>` in the file, or in one `style.css` beside the screens when
  several share it. No build step and nothing to install: the person may open the file with a double click.
- **Every file has** `<meta name="viewport" content="width=device-width, initial-scale=1">`. Without it a phone
  draws the page as wide as a desk and shrinks it.
- **One file, both widths.** The phone's layout is designed, not the desktop's squeezed: columns become one, the
  menu changes shape, what matters most comes first, and what is pressed is the size of a fingertip. Media queries,
  in the same file.
- **The page's real words**, in the person's language: what the screen would say on an ordinary day, with names,
  prices and dates as their country writes them, and a long name where long names happen. No lorem ipsum
  (`render.mjs` finds it). What you do not know about their product you ask, or take from their site; a number you
  made up to fill a table is plainly a sample.
- **The screen as it is most of the time.** An empty, a loading or a failed state is a file of its own, when they
  ask for it or when it is the point.
- **Pictures: theirs first.** Otherwise one made for it (a tool of your own that makes pictures, or the `api-calls`
  skill), or a plain box that says what goes there ("product photo, 4:3"). Never a photo
  from the web you have no licence for; the `motion-graphics` skill's `references/assets.md` says where to find
  ones you may use. Icons are inline SVG or words: an icon font from a CDN is an empty square offline.
- **Fonts**: the ones their brand names, with a fallback in the list. A page loads nothing from another host: a
  font's file goes in the artifact's folder, and one the device does not have is drawn in the next of the list;
  `render.mjs` says when.
- **Screens that lead to each other link to each other** (`<a href="order.html">`), so the page can be clicked
  through.
- **The layout is CSS.** A script is for what is pressed, never for where things sit.
- **What is pressed works, as the real thing would.** A screen that shows a product or a flow demonstrates it: a form
  checks its fields and goes to its next step, a cart adds up and its total changes, a filter filters, a login asks
  for its code and takes it, a step goes back. A button that does nothing is a picture of a button. Plain JS for a
  screen with a few controls; where what is chosen reaches several places of the page (a cart and its total, a
  booking's steps), Alpine:
  - **Its CSP build only**: `curl -sSLo artifacts/<name>/lib/alpine-csp.min.js
    https://cdn.jsdelivr.net/npm/@alpinejs/csp@3.17.6/dist/cdn.min.js`, with `lib/alpine.LICENSE.txt` (MIT) beside it, and
    `<script defer src="lib/alpine-csp.min.js">` after your own script. The plain build evaluates its expressions in a
    way the page's policy refuses, and a CSP build before 3.17.6 (3.14.1 was tried) takes no call such as `pick(item)`
    or `next()`: the screen draws, and nothing pressed does anything.
  - **The words stay in the HTML.** `x-text` only for what is computed (a total, a count), with the value it starts
    at written inside (`<span x-text="total">Rp0</span>`); a list a person reads is written out, not drawn by
    `x-for`.
  - **Steps that share what was chosen are one page** (a page keeps no storage, so a second file starts empty): each
    step a section shown in turn (`x-show="step === 2"`), with Back. Screens that share nothing stay files that link
    to each other.
- **Light and dark**, when they asked for both: under `prefers-color-scheme`, so `--dark` draws the second one.
- **What a page may load, and where its words are**: an artifact's rules. The person sees both widths there and
  changes the words.

## 3. Render, measure and look, every round

One command a round. This is all of it: there is nothing to look up in its `--help`. It takes seconds: run it in the
foreground and wait for it (with `exec`, `background: false`), never as a background job, which hands the round's
pictures and the answer that goes with them to a later turn that only reports the job.

```sh
node MK/scripts/render.mjs artifacts/<name>/index.html artifacts/<name>/order.html --out <work>/mockup/render --browser-dir <private>/browser
```

When they asked for the mockup **inside a phone and a laptop**, the same command draws those too, so no round needs
a second one: add `--frame --bg "<a colour of the mockup's own>"` (step 4 says what `--bg` is).

It writes into `--out`: the page's folder is what a Share serves. The one picture it puts beside the page is
`preview.png`, the first screen's first window at a desktop's width: the picture on the page's card in the
dashboard's chat. For a screen named `home`
(`index` for the first): `home-desktop.png` and
`home-mobile.png`, the whole page at each width, which is what the person is sent; `home-desktop-1.png`,
`home-mobile-1.png`, `-2.png` and so on, the same page one window at a time, which is what **you** read; and
`home-mobile-check.png` where something was found, each finding outlined in red and numbered. A bar fixed to the
window (a phone's bottom tabs) is in the whole page once, at the page's own top or foot, and in each window where a
person holding the device sees it. It prints:

```text
home at mobile (390 wide, 2140px tall): 3 finding(s), outlined in home-mobile-check.png
  1. sideways: the page is 38px wider than the window (390px) and scrolls sideways
  2. sideways: sticks out 38px past the window: <div.menu-grid> "Iced Palm Sugar Latte", 428px wide (home.html:212, its rule at :48)
  3. cut: text cut off in height by <div.hero>, which hides what runs past it and holds 96px in 72px: "Open until 22.00" (home.html:180, its rule at :31)
```

**A finding says where the fix is**: the element, what causes it, and the line of your file it stands on and the line
of its CSS rule. Fix it there. Nothing has to be read again to find the place: not your own file from its top, and
never the scripts, which say nothing a finding does not.

**A visual bug somebody shows you** (a screenshot of an overlap, a wrong colour, a broken layout) is read from the
picture, and then the fix is looked for in the source: the template, the stylesheet, the component. Never write or run
a script to crop, OCR or measure pixels: a layout bug is caused by code, and the answer is in the stylesheet, not in the
pixels. An agent sent such a screenshot once built a rig of crops, a text reader and brightness sums, and used up its
tool calls without answering.

| Finding | What it means | Fix |
|---|---|---|
| `sideways` | the page is wider than the window and scrolls sideways; what sticks out is named | let it wrap, shrink, or scroll inside its own box: a fixed width, a long word, a table, a full width plus padding |
| `viewport` | no viewport tag, so a phone shrinks the page | the tag in step 2 |
| `small` | text under 12 px | larger, and fewer words to make room; never smaller text to make things fit |
| `zoom` | at a phone's width, a field with text under 16 px: the phone zooms the page when it is tapped | 16 px or more in fields |
| `tap` | at a phone's width, something to press under 44 by 44 px | padding counts: give it the height and the width |
| `contrast` | text too close in colour to what is behind it | darker or lighter, within the page's own colours |
| `cut` | text cut off by its own box | let the box grow, wrap, or say less |
| `overlap` | text over other text | one thing per place: remove what put them together |
| `covers` | something fixed to the window covers more than a third of it, whatever is scrolled to | a bar, or let it scroll with the page; a dialog or a sheet is a screen of its own |
| `picture` | a picture did not load | the path is relative to the screen's file, and the file is there |
| `filler` | lorem ipsum | the page's real words |
| `empty` | nothing was drawn | read the `page:` lines it printed |

Exit `4` means findings; `0` means nothing measured wrong, **not** that the mockup is good. `--only mobile` draws
one width, `--also tablet` a third, `--dark` each screen again as a device set to dark shows it. A served mockup is
drawn from its address: `node MK/scripts/render.mjs http://127.0.0.1:8787/order ...`.

Then **look**. The script's last line names the pictures to read: read them all in **one** `read` call, each window
of each screen at each width, and in your first round `MK/references/craft.md` in that same call. The whole-page picture alone is not enough: a phone's page in one picture is a third
of its size, and nothing in it can be judged. Then write one line for each of these, every round, with the screen
and the width, or `none`:

```text
Round 2, 2 screens, desktop and phone
- measured findings (render.mjs): none
- the first thing the eye lands on is the thing that matters: order, phone: the total is below the fold -> moved up
- the phone's layout is designed, not the desktop's squeezed: none
- things that should line up, and space that is even: home, desktop: the cards' titles sit at two heights -> one
- the same thing looks the same everywhere (a button, a card, a heading): none
- the words: real, in their language, none cut or wrapped badly: order: "Continue to payment" breaks in two -> shorter
- it looks like theirs, not like the last thing I made: none
- everything they asked for is there, and nothing they did not: missing the "pay later" choice -> added
```

A check kept in your head is the one that gets skipped. A line that is not `none` is fixed, then **render again and
read again**: a fix at one width can break the other. **A fix is an edit**: every fix of a round in ONE `edit` (its
`edits`), at the lines the findings name, and never the whole file written a second time. A page written again is paid for
again, and carried by every step after it. To see a few lines before you change them, `read` that slice (`offset`,
`limit`), once.

**The rounds are the plan.** A mockup of a screen or two is one turn's work: it needs no plan and no notes of its
own, and each of those is a step that carries the whole turn again. **Four rounds is the limit**: then send what you have with
your list and ask what to change. A finding you decide to keep, because it is what they asked for, is named in your
message, not left for them to find. If your model cannot see images, say so: fix what is measured, and send the
pictures for the person to judge.

## 4. Show it

**On the dashboard, the page is shown already**: its card is under your answer. Your message is short, not a tour of
the screen, which they can see: what you chose where the request said nothing and why, and what is not done, in two
or three lines. **The rounds are yours, never part of the message**: what they measured, found and fixed is how the
page got right, and a person who asked for a mockup is not given a report of it ("two contrast findings fixed, the
render found nothing measurable"). Only a finding you kept on purpose is named. Never its path, the file to download,
a server or a tunnel of your own, or a command that failed.

**In a chat app** (Telegram, WhatsApp, Discord: where your instructions say this chat is), where no card is drawn, the pictures are the answer,
always and unasked: ONE `send` call with two pictures, the first screen at a desktop's width and at a phone's
(`<work>/mockup/render/<name>-desktop.png` and `<name>-mobile.png`), each with a caption that says the width, then
your short message and the page's link where you can make one (`nouride artifact link`, as for any artifact). Never say
there that the page is on a card under your answer: there is none.

What else is made only when they ask for it:

- **Pictures on the dashboard**: `send` each `<name>-desktop.png` and `<name>-mobile.png` from the render folder,
  each with a caption that says the screen and the width.
- **Inside a phone and a laptop**: the round's own command drew them (`--frame`, step 3): `home-phone.png`,
  `home-laptop.png` and `home-devices.png`, the two together. A device shows one screen: the first window of the
  page, whole, with the phone's status band above it. `--bg` is what the devices stand on: one of the mockup's own
  colours, so the picture belongs to it; `transparent` for none; a plain grey when you give nothing. The last
  round's `read` held `home-devices.png`: `send` it, and the whole-page pictures too when the page is longer than
  one screen. (Frames for pictures drawn earlier, with nothing drawn again:
  `node MK/scripts/frame.mjs --browser-dir <private>/browser --out <work>/mockup/render --name home --phone <work>/mockup/render/home-mobile-1.png --laptop <work>/mockup/render/home-desktop-1.png`.)
- **A link for someone outside the dashboard** is the person's own press of **Share** on the artifact's page: say
  so, and make none yourself. A tunnel to that link, when they ask for one, is the `share-preview` skill's.
- **The HTML file**: `send` the screen's `.html`, with one line that it opens in any browser. A screen with
  pictures beside it is sent as the folder, zipped: `cd artifacts && zip -r <work>/<name>.zip <name>`.
- In a mission: `mission` done with the page named in the report and what they asked for in `files`, the round list
  in the report. The check pictures
  and the windows are evidence, not what is delivered.

## 5. When they want a change

- **The change is made in the file they saw**, never in a new mockup from nothing: they would lose what they liked.
- **An artifact's own rules hold**: read its `changes.jsonl` first and say what you took from it, keep every
  `data-mid`, and keep a copy of what they saw before you write over it.
- The change itself is an `edit` of the file, as a fix is.
- Then step 3 again, every round, the windows read again at both widths: a change in one place moves another. Then
  send what changed, the frames drawn again by the same command where they asked for frames. A before and an after
  side by side when the change is the point.
- **Two directions, when they ask for options**: two at most, the first screen only, each a page of its own
  (`artifacts/<name>-a/`, `artifacts/<name>-b/`), the same words in both, each named by what differs. The rest is built in the one they pick.
- When they say yes to it, the HTML is where the real page starts. Say so.
