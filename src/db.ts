import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DB_PATH = join(ROOT, "data", "jobs.db");
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);

/** Path to a personal profile file, falling back to its committed `.example` twin. */
export function profileFile(name: string) {
	const real = join(ROOT, "profile", name);
	if (existsSync(real)) return real;
	const dot = name.lastIndexOf(".");
	return join(ROOT, "profile", `${name.slice(0, dot)}.example${name.slice(dot)}`);
}
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS jobs (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	source TEXT NOT NULL,
	external_id TEXT NOT NULL,
	url TEXT NOT NULL,
	title TEXT NOT NULL,
	company TEXT NOT NULL,
	location TEXT,
	job_type TEXT,
	salary_text TEXT,
	salary_min_month INTEGER,
	salary_max_month INTEGER,
	description TEXT,
	posted_at TEXT,
	found_at TEXT NOT NULL DEFAULT (datetime('now')),
	score INTEGER NOT NULL DEFAULT 0,
	reasons TEXT,
	interview_flags TEXT,
	rejected_reason TEXT,
	status TEXT NOT NULL DEFAULT 'new',
	applied_at TEXT,
	follow_up_at TEXT,
	updated_at TEXT NOT NULL DEFAULT (datetime('now')),
	notes TEXT,
	UNIQUE (source, external_id)
);
CREATE INDEX IF NOT EXISTS jobs_status_score ON jobs (status, score DESC);
CREATE TABLE IF NOT EXISTS events (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	job_id INTEGER NOT NULL REFERENCES jobs (id),
	at TEXT NOT NULL DEFAULT (datetime('now')),
	status TEXT NOT NULL,
	note TEXT
);
`);

export const STATUSES = [
	"new",
	"shortlisted",
	"prepared",
	"applied",
	"responded",
	"interview",
	"offer",
	"rejected",
	"discarded",
] as const;
export type Status = (typeof STATUSES)[number];

export type RawJob = {
	source: string;
	external_id: string;
	url: string;
	title: string;
	company: string;
	location?: string;
	job_type?: string;
	salary_text?: string;
	salary_min_month?: number | null;
	salary_max_month?: number | null;
	description?: string;
	posted_at?: string;
};

export type JobRow = Required<RawJob> & {
	id: number;
	score: number;
	reasons: string | null;
	interview_flags: string | null;
	rejected_reason: string | null;
	status: Status;
	applied_at: string | null;
	follow_up_at: string | null;
	notes: string | null;
	found_at: string;
	updated_at: string;
};

const insert = db.prepare(`
INSERT INTO jobs (source, external_id, url, title, company, location, job_type, salary_text,
	salary_min_month, salary_max_month, description, posted_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (source, external_id) DO NOTHING
RETURNING id`);

/** Inserts a job if unseen. Returns the new id, or null if it already existed. */
const dupe = db.prepare("SELECT 1 FROM jobs WHERE lower(company) = lower(?) AND lower(title) = lower(?)");

export function upsertJob(j: RawJob): number | null {
	// Same posting is often cross-listed on several boards or under several ids.
	if (dupe.get(j.company.trim(), j.title.trim())) return null;
	const row = insert.get(
		j.source,
		j.external_id,
		j.url,
		j.title.trim(),
		j.company.trim(),
		j.location ?? null,
		j.job_type ?? null,
		j.salary_text ?? null,
		j.salary_min_month ?? null,
		j.salary_max_month ?? null,
		j.description ?? null,
		j.posted_at ?? null,
	) as { id: number } | undefined;
	return row?.id ?? null;
}

export function setStatus(id: number, status: Status, note?: string) {
	if (!STATUSES.includes(status)) throw new Error(`Unknown status: ${status}`);
	const extra =
		status === "applied"
			? ", applied_at = datetime('now'), follow_up_at = datetime('now', '+7 days')"
			: status === "rejected" || status === "discarded" || status === "offer"
				? ", follow_up_at = NULL"
				: "";
	db.prepare(`UPDATE jobs SET status = ?, updated_at = datetime('now')${extra} WHERE id = ?`).run(
		status,
		id,
	);
	db.prepare("INSERT INTO events (job_id, status, note) VALUES (?, ?, ?)").run(id, status, note ?? null);
}

export function setNotes(id: number, notes: string) {
	db.prepare("UPDATE jobs SET notes = ?, updated_at = datetime('now') WHERE id = ?").run(notes, id);
}

export function getJob(id: number) {
	return db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
}
