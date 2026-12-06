# job-hunt

A personal job-search pipeline for remote software engineers. It pulls openings from eleven public job APIs, filters out the ones you can't take (location, citizenship, stack, pay), ranks the rest against your profile, and — with Claude Code — turns each shortlisted job into a tailored one-page CV, cover letter, form answers and interview prep. A local dashboard tracks every application from inbox to offer.

It never applies for you. Every submission is a human click; the tool's job is to make each one take two minutes instead of forty.

![Dashboard](docs/dashboard.png)

## What it does

| Step | Command | What happens |
| --- | --- | --- |
| Collect | `pnpm collect` | Fetches recent postings from 11 sources, dedupes them in SQLite and scores each one. |
| Review | `pnpm dashboard` | Local UI at `localhost:4321`: inbox by score, pipeline, follow-ups, readiness checklist and your CV. |
| Prepare | `/prep top 10` in Claude Code | Writes a CV override, renders a one-page PDF, drafts the cover letter, form answers and interview prep per job. |
| Practice | `/mock <id> technical` in Claude Code | Runs a mock interview one question at a time, then gives per-answer feedback. |

## Sources

All public endpoints, no scraping of sites that forbid it.

| Source | Notes |
| --- | --- |
| Himalayas | Filtered server-side to jobs open to your country. |
| Get on Board | LATAM-focused, salaries in USD/month. |
| Remotive, Remote OK, Working Nomads, We Work Remotely (RSS) | General remote boards. |
| Jobicy | `geo=latam` and `anywhere`. |
| Hacker News "Who is hiring" | Current month's thread via the Algolia API, remote posts only. |
| Ashby, Greenhouse, Lever | Company job boards listed in [`profile/companies.json`](profile/companies.json). Add a slug to track a company. |

## Scoring

[`src/score.ts`](src/score.ts) is plain, readable rules rather than a model, so every score can be explained:

- **Hard filters** reject a job outright: not a dev role, US citizenship or clearance required, a location that names a country other than yours, or pay below your floor.
- **Stack match**: core skills found in the title and description, with title hits counting double; a title built around a stack you don't use costs points.
- **Location**: open to LATAM or your country scores higher than "worldwide".
- **Interview style**: take-home, paid trial and portfolio reviews add points; LeetCode, HackerRank and whiteboard rounds subtract them.

Your keywords, country and salary floor live in `profile/profile.json`; nothing personal is hard-coded.

## CV rendering

[`src/cv.ts`](src/cv.ts) renders `profile/cv.json` to HTML and prints a one-page Letter PDF with headless Chrome or Brave. The PDF is real text in a single reading order, so applicant-tracking systems parse it.

Each application folder can hold a small `cv.json` override — `summary`, `tagline`, `focus` (bullet tags in priority order), `maxBullets`, `skillsOrder` — so a backend role and an AI role get different emphasis from the same verified facts. Nothing in an override can add experience that isn't in the master file.

![Example CV](docs/cv-example.png)

## Quick start

Requires Node.js 24+ (uses the built-in `node:sqlite`; no dependencies) and Chrome, Brave or Chromium for PDFs.

```bash
git clone https://github.com/AllanGarcia98/job-hunt && cd job-hunt
cp profile/cv.example.json profile/cv.json
cp profile/profile.example.json profile/profile.json
cp profile/answers.example.md profile/answers.md
cp profile/checklist.example.json profile/checklist.json
pnpm collect      # fetch and score
pnpm dashboard    # http://localhost:4321
pnpm cv           # out/<Name>_CV.pdf
```

Without your own files the tool falls back to the fictional examples, so you can try it first. Set `CHROME_PATH` if your browser lives somewhere unusual.

Other commands: `pnpm top 20`, `pnpm show <id>`, `pnpm mark <id> applied "note"`, `pnpm add-job <url>`, `pnpm rescore`.

## Privacy

Your profile, the job database, generated applications and PDFs are git-ignored (see [`.gitignore`](.gitignore)). Only code, the company list and fictional examples are in this repository.

## Layout

```
src/
  cli.ts          collect, top, show, mark, add-job
  sources/        one fetcher per job API
  score.ts        filters and ranking
  cv.ts           CV JSON -> HTML -> PDF
  server.ts       dashboard API
  dashboard.html  dashboard UI (Spanish)
profile/          your data (*.example.* are templates)
.claude/skills/   /prep and /mock for Claude Code
```

## License

MIT
