<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/media/header-dark.png">
    <img src=".github/media/header-light.png" alt="Windesheim Readers" width="100%">
  </picture>
</h1>

<p align="center">
  <img alt="Latest tag" src="https://img.shields.io/github/v/tag/SilkePilon/windesheim-readers?sort=semver">
  <img alt="CI" src="https://img.shields.io/github/actions/workflow/status/SilkePilon/windesheim-readers/ci.yml?branch=main">
  <img alt="License" src="https://img.shields.io/github/license/SilkePilon/windesheim-readers">
  <img alt="Bun" src="https://img.shields.io/badge/bun-1.4-FBF0DF?logo=bun">
</p>

<p align="center">
  <a href="#features">Features</a> |
  <a href="#deploying">Deploying</a> |
  <a href="#discord-bot">Discord bot</a> |
  <a href="#development">Development</a> |
  <a href="docs/self-hosting.md">Self-hosting guide</a>
</p>

---

An admin uploads a course reader PDF. AI splits it into one lesson per paragraph and generates the study material. Students work through it week by week, practise with spaced repetition, prepare for the kennismeting and battle each other live. Mobile-first, installable as an app, in Dutch and English.

## Features

- **Lessons**: a summary, glossary and a 5–7 minute spoken audio lesson (Luisterles) per paragraph.
- **Practice**: [FSRS](https://github.com/open-spaced-repetition/ts-fsrs) flashcards, quizzes, "Explain it" and open questions graded by AI, and an AI tutor grounded in the reader.
- **Quiz Battle**: live multiplayer with a 6-digit code, a countdown and a podium.
- **Kennismeting**: a practice table per subject and HBO-i activity, a practice kennismeting, and your real results imported from [DPD](https://dpd.hbo-ict.org).
- **Progress**: XP, levels, streaks, quests, badges and weekly leaderboards.
- **Discord bot**: battles in voice calls, listening together, a daily question and Linked Roles.
- **Admin**: upload and review readers, pick AI providers and models per role (Gemini, Claude, OpenAI, OpenRouter), plan kennismetingen.

Sign-in is by email magic link, limited to `@windesheim.nl` and `@student.windesheim.nl` by default.

## Deploying

One container serves the API, the battle WebSocket and the web app on port 3000. All data lives in `/app/data`.

```bash
docker run -d --name readers --restart unless-stopped \
  -p 3000:3000 -v readers-data:/app/data \
  -e APP_SECRET=<long random string, keep it forever> \
  -e APP_URL=https://readers.example.com \
  -e ADMIN_EMAILS=you@windesheim.nl \
  -e RESEND_API_KEY=re_... \
  ghcr.io/silkepilon/windesheim-readers:latest
```

Then sign in with an admin address, add an AI key under **Admin → AI settings**, and upload a reader under **Admin → Readers**.

Docker Compose, Kubernetes, all environment variables, rate limits, backups and updating are in the [self-hosting guide](docs/self-hosting.md).

## Discord bot

The bot runs inside the same process. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications), paste its token and client secret under **Admin → Discord** and switch it on. The [self-hosting guide](docs/self-hosting.md#discord-bot) has the full setup, including the Activity and Linked Roles.

## Development

Requires [Bun](https://bun.sh) 1.4 or newer.

```bash
bun install
cp .env.example .env   # set APP_SECRET and ADMIN_EMAILS
bun run dev            # API on :3000, web on http://localhost:5173
```

Without `RESEND_API_KEY`, sign-in links are printed in the API console.

- `bun run typecheck`, `bun test` and `bun run test:e2e` check the code.
- `bun run build` builds the web app; `bun run start` serves it.
- `bun run db:generate` creates a migration after changing `server/db/schema.ts`.

Built with React 19, Vite, Tailwind v4, shadcn/ui, Hono, SQLite + Drizzle, better-auth and the Vercel AI SDK.

## License

[AGPL-3.0](LICENSE). Readers and the material generated from them belong to their authors and are not part of this repository.

<p align="center">
  <a href="https://github.com/SilkePilon/windesheim-readers">GitHub</a> |
  <a href="https://github.com/SilkePilon/windesheim-readers/issues">Issues</a> |
  <a href="docs/self-hosting.md">Self-hosting guide</a>
</p>
