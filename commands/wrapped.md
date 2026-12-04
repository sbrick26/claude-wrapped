---
description: Build your Claude Wrapped, a shareable story of your year with Claude Code
argument-hint: "[display name]"
allowed-tools: Bash(node:*), Write
---

Build the user's Claude Wrapped. Everything runs locally; never send the stats anywhere.

1. Scan the logs. This prints a JSON summary of aggregate numbers only (no prompt text):

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/wrapped.mjs" stats`

2. Write one short roast per card, based on the numbers in that summary. Save them as JSON to a
   temp file with exactly these keys: `tokens`, `manners`, `right`, `trust`, `clock`, `streak`,
   `delegate`, `animal`. Each value is one sentence, at most 120 characters, funny and affectionate,
   never mean about anything personal. Use only the numbers; include no names, paths or project details.
   The roasts go into the share link, so treat them as public.

3. Build and open the story. Pass the display name only if the user gave one in `$ARGUMENTS`:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/wrapped.mjs" build --roasts <roasts file> --name "<name>"`

4. Tell the user where the HTML file is and give them the share link the script printed. Mention that
   the link holds numbers only, and that the "Things you say a lot" card stays on their machine.
