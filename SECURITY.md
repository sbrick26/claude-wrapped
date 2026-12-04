# Security

Claude Wrapped runs on your computer, reads your Claude Code logs, and writes one HTML file.
It has no server, no account, no analytics and no dependencies. This page says exactly what it
does, shows how that is tested, and lists the limits you should know about.

## What a run does

| It does | It never does |
|---|---|
| Reads `~/.claude/projects/**/*.jsonl` and `~/.claude/history.jsonl` | Reads credentials, settings, keys, `.env` files or anything else on your disk |
| Writes one story file, `claude-wrapped-<year>.html`, readable only by you | Writes anywhere else, or changes your Claude Code files |
| Opens that file in your browser | Starts any other program |
| Prints a share link | Opens a network connection of any kind |

With the Claude Code plugin there is one extra file: the numbers are saved to your temp folder
between the two steps, also readable only by you.

## How that is proven

`node test/test.mjs` runs the real script with a watcher (`test/watch.cjs`) that blocks every
network call, stops programs from starting and records every file opened. The run happens in a
pretend home folder seeded with decoy secrets: an SSH key, AWS credentials, `.env` files, the
Claude login file and fake API keys in the environment. The test fails if:

- anything touches the network;
- any file outside the two log locations is read, or any decoy is opened;
- anything other than the story file is written;
- anything other than "open the story" is started;
- a decoy secret, or prompt text, shows up in the story, the share link or the printed output.

Other tests check that the page keeps its locked-down Content-Security-Policy and contains no
network code or outside resources, that hostile names, roasts and share links cannot inject
markup, that oversized or malformed share links are refused, and that `package.json` has no
dependencies and no install scripts.

## Check it yourself

```bash
git clone https://github.com/sbrick26/claude-wrapped && cd claude-wrapped
```

```bash
node test/test.mjs
```

Run it on your own logs with the network blocked, then read the list of every file it touched:

```bash
CW_WATCH=watch.txt node --require ./test/watch.cjs scripts/wrapped.mjs --no-open && grep -v /.claude/projects/ watch.txt
```

The whole program is two files you can read: `scripts/wrapped.mjs` (about 300 lines, Node
built-ins only) and `index.html` (the page; its two long base64 strings are the fonts in `fonts/`).

## The share link and the site

- A share link is your numbers, display name and roasts, compressed into the part of the address
  after `#`. Browsers do not send that part to any server. It never contains prompt text, file
  paths or project names.
- The site is one static file on GitHub Pages. It stores nothing. GitHub, as the host, sees the
  same visit logs it sees for any page it serves.
- The page's policy is `default-src 'none'`: it cannot load or send anything in the background.
- A share link someone sends you is treated as untrusted. Every field is type-checked, capped in
  size and escaped before it is drawn, and decompression is capped.

## Limits to know about

- **Anyone with your share link can see what is in it.** Post the images instead if you prefer.
- **Do not send the HTML file itself.** The copy on your computer includes the "Things you say a
  lot" card, which quotes short pieces of your own prompts. That card is never in the link.
- **`npx github:sbrick26/claude-wrapped` runs the latest code in this repository.** Only the owner
  can push to it. To run exactly the code you reviewed, pin the commit:
  `npx github:sbrick26/claude-wrapped#<commit>`.
- This is an unofficial fan project. It is not made or reviewed by Anthropic.

## Who can change this repository

One account, the owner, has write access. There are no other collaborators, deploy keys,
webhooks, secrets or custom workflows. The site is built by GitHub Pages straight from `main`,
over HTTPS only. Pull requests from anyone else change nothing unless the owner merges them.

## Reporting a problem

Open an issue at https://github.com/sbrick26/claude-wrapped/issues. If the details would put
people at risk, say only that you have a security report and how to reach you.
