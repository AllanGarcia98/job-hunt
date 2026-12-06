---
name: prep
description: Prepare tailored application materials (CV, cover letter, form answers, interview prep) for jobs tracked in the job-hunt database. Use when the user types /prep <id>, /prep top <n>, or asks to prepare applications.
---

# Prepare job applications

Arguments: a job id (`/prep 127`), several ids (`/prep 127 5 41`), or `top <n>` (`/prep top 10`). Default: `top 5`.

## Steps

1. Read `profile/cv.json` (experience, dates, numbers), `profile/profile.json` (preferences, skill keywords) and `profile/answers.md`. These are the only source of truth about the candidate. Never invent experience, employers, numbers or skills that are not there.
2. Get the jobs:
   - ids: `pnpm -s show <id>` for each.
   - `top <n>`: `pnpm -s top <n>`, then `pnpm -s show <id>` for each.
3. If a job has no description (e.g. a LinkedIn link added by hand), open its URL in the built-in browser and read it. If that fails, ask the user to paste the description.
4. Judge fit honestly before writing anything. If the main stack is something the candidate doesn't use (Java, .NET, PHP, Python-only...), it requires a location they can't meet, or it pays below `preferences.minMonthlyUsd` in profile/profile.json, run `pnpm -s mark <id> discarded "<reason>"` and move on. Say so in one line.
5. Create `applications/<id>-<company-slug>/` with these files:
   - `cv.json`: an override of the master CV, rendered with `pnpm -s cv <id>` into `<Name>_CV.pdf` (one page, same design). Allowed keys: `headline`, `tagline` (5 items max, so it stays on one line), `summary`, `availability`, `focus` (bullet tags in priority order: backend, frontend, mobile, ai, data, testing, product, performance), `maxBullets` (per company, e.g. `{"Acme": 5}`), `skillsOrder` (skill group labels), `extraKeywords` (only tools the candidate has really used, worded like the posting), `hideProjects`. Rewrite `summary` for the role using the posting's own words for skills the candidate really has. After rendering, check the PDF is one page (`grep -c "/Type /Page[^s]"` should give 1); if not, lower `maxBullets` and render again.
   - `cover-letter.md`: 120-180 words. Open with what the company does and the specific part of the candidate's work that maps to it. No generic filler ("I am writing to express my interest..."). Write it in Spanish if the posting is in Spanish, otherwise English.
   - `answers.md`: answers to the form questions the posting or its application page actually asks (read the application page when possible), plus the usual ones: salary, availability, location/authorization, years of experience, why this company. Use the answer bank. Salary: pick from the answer bank range based on the posted range. Mark anything the candidate must confirm with `[VERIFY]`.
   - `interview-prep.md`: the likely interview format (from the posting's interview flags and text), 6 likely questions with talking points taken from the candidate's real projects in profile/cv.json, 3 questions for the candidate to ask them, and a short syntax refresher of the 5-8 language/framework snippets this specific stack is most likely to ask about (e.g. a typed React hook, a Prisma query with relations, an Express/Next route handler, array methods). If live coding is likely, add a reminder to think aloud and talk through the approach before typing.
6. Run `pnpm -s mark <id> prepared "materials generated"`.
7. Finish with a short table: id, role, company, score, link, and anything marked `[VERIFY]`.

## Rules

- The candidate submits every application. Do not click submit/apply on any site, create accounts, or enter passwords. If they ask you to fill a form in the browser, fill the fields, then stop and let them review and submit.
- English and Spanish are both fine; match the posting.
- The PDF is real text in a single reading order, so ATS parsers read it; do not add images or tables to the CV.
