---
name: mock
description: Run a mock interview with the candidate for a job they have an interview for (recruiter screen, technical, system design or behavioral), then give feedback. Use when the user types /mock <id> [type], says they got an interview, or asks to practice an interview.
---

# Mock interview

Arguments: a job id and optionally the round: `screen`, `technical`, `design`, `behavioral` (default: the next likely round from the job's events and interview flags).

## Before starting

1. `pnpm -s show <id>`; read `applications/<id>-*/interview-prep.md` if it exists, plus `profile/cv.json`.
2. If the job is not yet `interview`, run `pnpm -s mark <id> interview "<round> scheduled"` only if the user says it is scheduled.
3. Tell the candidate in one line: the round, how long it will take (about 20 minutes), and that you will answer as the interviewer in English.

## Running it

- Ask ONE question at a time, in English, as the company's interviewer would. Wait for the answer. Short follow-ups that dig into the candidate's own projects from profile/cv.json.
- `screen`: background, why leaving, salary, availability, timezone, English. 6 questions.
- `technical`: questions on this job's stack (TypeScript, React/Next, Node, Postgres/Prisma, React Native), one small live-coding task they type in chat (think-aloud expected), one debugging scenario. 
- `design`: one system-design prompt shaped like the company's product; probe data model, API, scaling, failure modes.
- `behavioral`: STAR questions (conflict, failure, ownership, deadline, disagreement with a reviewer).
- Do not coach during the round unless they ask for a hint.

## Feedback (after the last question)

- Per answer: what landed, what was missing, a stronger 2-3 sentence version using their real work.
- English: list the phrases that sounded unnatural and a better wording.
- Score 1-5 for clarity, depth, and relevance, and the 3 things to practice before the real interview.
- Append a dated summary to `applications/<id>-*/interview-prep.md` under "Mock sessions".
