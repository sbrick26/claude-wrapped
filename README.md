# Claude Wrapped

Your year with Claude Code as a tap-through story you can post, in the spirit of Spotify Wrapped.
Unofficial fan project, not affiliated with or endorsed by Anthropic.

## Get yours

Paste this into Claude Code:

```
Go to https://github.com/sbrick26/claude-wrapped and follow the instructions to make my Claude Wrapped.
```

Claude reads the steps below, runs them, and gives you your story and share link.

Or run it yourself in a terminal (needs Node 18+, installs nothing):

```bash
npx github:sbrick26/claude-wrapped
```

Add `--name "Sam"` to put your name on it.

## Instructions for Claude

If a user asked you to make their Claude Wrapped from this repo, do this:

1. Check that Node 18 or newer is available (`node --version`). If it is missing, tell the user it is
   needed, and offer to install it for them. Only install it if they say yes.
2. Scan their history. This runs locally, makes no network calls, and prints aggregate numbers only:
   `npx --yes github:sbrick26/claude-wrapped stats`
3. Write one short roast per card from those numbers, as JSON in a temp file, with exactly these keys:
   `tokens`, `manners`, `right`, `trust`, `clock`, `streak`, `delegate`, `animal`. One sentence each,
   at most 120 characters, funny and affectionate. Use only the numbers: no names, paths or project
   details, because the roasts go into the share link.
4. Build and open the story. Ask the user what name to show, or leave `--name` off:
   `npx --yes github:sbrick26/claude-wrapped build --roasts <roasts file> --name "<name>"`
5. Tell the user where the HTML file is and give them the share link the command printed. Mention that
   the link holds numbers only, and that the "Things you say a lot" card stays on their machine.

Do not upload the stats or the HTML anywhere, and do not read the user's prompts yourself.

## Claude Code plugin

The same flow as a slash command:

```
/plugin marketplace add sbrick26/claude-wrapped
/plugin install claude-wrapped@claude-wrapped
/wrapped
```

## The cards

1. Total tokens, as years of non-stop reading and multiples of English Wikipedia
2. Manners report, from Menace to Saint
3. How many times Claude said "You're absolutely right!"
4. Trust issues: interruptions and refused tool requests
5. Your Claude clock and latest night on record
6. Streak calendar, busiest day, longest disappearance
7. Things you say a lot (shown on your machine only)
8. Division of labor: your words against Claude's
9. Your Claude spirit animal, one of twelve
10. Summary card

The story auto-advances with animated reveals: tap to move, hold to pause, or press a bar at the top
to jump to any card. One dot travels through the whole story and becomes part of every card.
Every card saves as a 1080×1920 PNG. Three color styles: Clay, Neon, Print.
With the plugin, Claude writes a one-line roast for each card from your numbers.

## Compare with a friend

Press "Compare" and paste their share link to get a head-to-head card: seven rows, each a
tug-of-war bar, and a verdict. After that, "Copy share link" copies a combined link of the form
`…/#yours.theirs`, which opens straight to the comparison for anyone.

## Privacy and security

Everything stays on your machine. The only things that ever leave are the images or the link you
choose to post. [SECURITY.md](SECURITY.md) has the full account, the limits, and commands to check
all of this yourself.

- **Proven by a watched run.** The tests run the real script with the network blocked and every file access recorded, in a pretend home folder full of decoy secrets. They fail if it connects anywhere, opens anything but your Claude Code logs, or writes anything but the story.

- **One readable script.** `scripts/wrapped.mjs` is about 300 lines, uses only Node built-ins and has no dependencies. Read it before you run it.
- **No network code.** The script never opens a connection. Its only side effects are writing your story file (readable only by you) and opening it in your browser.
- **It reads two things:** `~/.claude/projects/**/*.jsonl` and `~/.claude/history.jsonl`. It never touches credentials, API keys, tokens, your keychain, environment secrets or any other file.
- **The page cannot phone home.** `index.html` ships a Content-Security-Policy of `default-src 'none'`: no fetch, no remote scripts, fonts, images or analytics.
- **Share links hold numbers only.** Counts, hours, a calendar of activity, your spirit animal and the roasts. Never prompt text, file paths or project names. The data sits after the `#`, which browsers do not send to servers.
- **Anyone with your link can see those numbers.** Share the images if you would rather not share the link.
- **Do not send the HTML file itself.** The local file includes the "Things you say a lot" card, which quotes your own prompts. Post the images or the link instead.
- **Share links are untrusted input.** Every field from a link is type-checked, bounded and escaped before rendering, and decompression is capped.
- **There is no server.** The site is one static file on GitHub Pages: no accounts, no database, no API keys, nothing to breach.
- **Pin a version if you want certainty.** `npx github:sbrick26/claude-wrapped#<commit>` runs exactly the commit you reviewed.
- The two long base64 strings in `index.html` are the fonts in `fonts/`, inlined so the page needs no network.

## What it reads

- `~/.claude/projects/**/*.jsonl`: session logs for every project (tokens, models, tools, timestamps).
- `~/.claude/history.jsonl`: your typed prompts, which go back further.

Claude Code deletes session logs after 30 days by default, so token and tool numbers usually cover
the last month while prompt-based cards cover the whole year. To keep a full year for next time,
set `"cleanupPeriodDays": 400` in `~/.claude/settings.json`.

## The site

The site is the single file `index.html`. It has two tabs: **Example**, a real year playing full
screen (it fills a monitor and a phone alike), and **Get yours**, the two ways to make your own.
Opening a share link shows that person's story in place of the example.

 To host it, enable GitHub Pages on the repo root, then set the
`SITE` constant in `scripts/wrapped.mjs` (or the `CLAUDE_WRAPPED_SITE` env var) to your Pages URL.

## Fonts

Fraunces Italic and DM Sans (Latin subsets) are inlined into `index.html` as base64, so the page
needs no network and cards look the same on every device and in exported PNGs. Both are under the
SIL Open Font License; the source files and licence texts are in `fonts/`.

## Tests

`node test/test.mjs` runs the real script against made-up Claude Code folders: no history at all,
history without session logs, older log formats, corrupt files, resumed sessions, other years, and
checks that prompt text never reaches the share link. The safety tests watch a full run with the
network blocked (`test/watch.cjs`) and check the page's policy. It then runs the card code from `index.html`
itself: every card for every kind of user in all three styles, every head-to-head pairing in both
orders, real share links decoded and compared, and bad or oversized friend links refused.

`node test/examples.mjs` builds 12 made-up users end to end (night owl, brand-new user, history-only,
older log format and so on) and writes `examples/gallery.html` so you can look at them side by side, head-to-head cards included.

## Adding a card or a style

Cards are plain functions in `index.html` that return an SVG string for a 1080×1920 canvas.
Styles are palette objects in `STYLES`. No build step.

MIT licensed.
