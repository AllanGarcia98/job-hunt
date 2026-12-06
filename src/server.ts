import { createServer } from "node:http";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cvFileName } from "./cv.ts";
import { db, getJob, profileFile, ROOT, setNotes, setStatus, STATUSES, type Status } from "./db.ts";

const PORT = Number(process.env.PORT ?? 4321);
const APPS_DIR = join(ROOT, "applications");

const VIEWS: Record<string, string> = {
	inbox: "status = 'new' AND rejected_reason IS NULL AND score >= ? ORDER BY score DESC, found_at DESC",
	pipeline:
		"status IN ('shortlisted','prepared','applied','responded','interview','offer') ORDER BY CASE status WHEN 'offer' THEN 0 WHEN 'interview' THEN 1 WHEN 'responded' THEN 2 WHEN 'prepared' THEN 3 WHEN 'shortlisted' THEN 4 ELSE 5 END, updated_at DESC",
	followup: "status = 'applied' AND follow_up_at <= datetime('now') ORDER BY follow_up_at",
	closed: "status IN ('rejected','discarded') OR (status = 'new' AND rejected_reason IS NOT NULL) ORDER BY updated_at DESC LIMIT 300",
};

function appDir(id: number) {
	if (!existsSync(APPS_DIR)) return null;
	const dir = readdirSync(APPS_DIR).find((d) => d.startsWith(`${id}-`));
	return dir ? join(APPS_DIR, dir) : null;
}

function materials(id: number) {
	const dir = appDir(id);
	if (!dir) return [];
	return readdirSync(dir)
		.filter((f) => /\.(md|txt)$/.test(f))
		.map((f) => ({ name: f, content: readFileSync(join(dir, f), "utf8") }));
}

function stats() {
	const q = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
	return {
		inbox: q("SELECT count(*) n FROM jobs WHERE status='new' AND rejected_reason IS NULL AND score >= 50"),
		appliedWeek: q("SELECT count(*) n FROM jobs WHERE applied_at >= datetime('now','-7 days')"),
		applied: q("SELECT count(*) n FROM jobs WHERE applied_at IS NOT NULL"),
		responded: q("SELECT count(*) n FROM jobs WHERE status IN ('responded','interview','offer') OR (status='rejected' AND applied_at IS NOT NULL)"),
		interviews: q("SELECT count(*) n FROM jobs WHERE status IN ('interview','offer')"),
		followups: q("SELECT count(*) n FROM jobs WHERE status='applied' AND follow_up_at <= datetime('now')"),
		bySource: db
			.prepare(
				"SELECT source, count(*) applied, sum(status IN ('responded','interview','offer')) responded FROM jobs WHERE applied_at IS NOT NULL GROUP BY source",
			)
			.all(),
	};
}

// Readiness checklist: "auto" items are computed, the rest are ticked by hand and stored in data/checklist.json.
const CHECK_FILE = join(ROOT, "data", "checklist.json");
/** Manual readiness items live in profile/checklist.json: [{ id, label, hint }]. */
const MANUAL = JSON.parse(readFileSync(profileFile("checklist.json"), "utf8")) as { id: string; label: string; hint: string }[];
function checklist() {
	const done: Record<string, boolean> = existsSync(CHECK_FILE) ? JSON.parse(readFileSync(CHECK_FILE, "utf8")) : {};
	const cv = JSON.parse(readFileSync(profileFile("cv.json"), "utf8"));
	const s = stats();
	const prepared = (db.prepare("SELECT count(*) n FROM jobs WHERE status IN ('prepared','applied','responded','interview','offer')").get() as { n: number }).n;
	return [
		{ id: "cv", auto: true, label: "CV base en PDF generado", done: existsSync(join(ROOT, "out", cvFileName())), hint: "pnpm cv" },
		{ id: "cv-linkedin", auto: true, label: "LinkedIn en el CV", done: !!cv.contact?.linkedin, hint: "profile/cv.json → contact.linkedin" },
		...MANUAL.map((m) => ({ ...m, auto: false, done: !!done[m.id] })),
		{ id: "prepared", auto: true, label: `Materiales preparados (${prepared} de 10)`, done: prepared >= 10, hint: "En Claude Code: /prep top 10" },
		{ id: "applied", auto: true, label: `Aplicaciones esta semana (${s.appliedWeek} de 20)`, done: s.appliedWeek >= 20, hint: "Marca cada una como Aplicada en la Bandeja." },
	];
}

async function body(req: import("node:http").IncomingMessage) {
	let s = "";
	for await (const c of req) s += c;
	return s ? JSON.parse(s) : {};
}

createServer(async (req, res) => {
	const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
	const send = (code: number, data: unknown, type = "application/json") => {
		res.writeHead(code, { "Content-Type": type });
		res.end(type === "application/json" ? JSON.stringify(data) : (data as string));
	};
	try {
		if (url.pathname === "/") return send(200, readFileSync(join(ROOT, "src", "dashboard.html"), "utf8"), "text/html");
		if (url.pathname === "/api/stats") return send(200, stats());
		if (url.pathname === "/api/checklist") {
			if (req.method === "POST") {
				const { id, done } = await body(req);
				const cur = existsSync(CHECK_FILE) ? JSON.parse(readFileSync(CHECK_FILE, "utf8")) : {};
				writeFileSync(CHECK_FILE, JSON.stringify({ ...cur, [id]: !!done }));
			}
			return send(200, checklist());
		}
		const pdf = url.pathname.match(/^\/cv\/(\d+)\.pdf$/);
		if (pdf || url.pathname === "/cv.pdf") {
			const file = pdf ? join(appDir(Number(pdf[1])) ?? "", cvFileName()) : join(ROOT, "out", cvFileName());
			if (!existsSync(file)) return send(404, { error: "no CV generated yet" });
			res.writeHead(200, { "Content-Type": "application/pdf" });
			return res.end(readFileSync(file));
		}
		if (url.pathname === "/api/jobs") {
			const view = VIEWS[url.searchParams.get("view") ?? "inbox"] ?? VIEWS.inbox;
			const params = view.includes("?") ? [Number(url.searchParams.get("min") ?? 50)] : [];
			const rows = db
				.prepare(
					`SELECT id, source, title, company, location, job_type, salary_min_month, salary_max_month, score, reasons, interview_flags, rejected_reason, status, applied_at, follow_up_at, found_at FROM jobs WHERE ${view}`,
				)
				.all(...params);
			return send(200, rows);
		}
		const m = url.pathname.match(/^\/api\/jobs\/(\d+)(\/status|\/notes)?$/);
		if (m) {
			const id = Number(m[1]);
			if (req.method === "POST" && m[2] === "/status") {
				const { status, note } = await body(req);
				if (!STATUSES.includes(status)) return send(400, { error: "bad status" });
				setStatus(id, status as Status, note);
			}
			if (req.method === "POST" && m[2] === "/notes") setNotes(id, (await body(req)).notes ?? "");
			const job = getJob(id);
			if (!job) return send(404, { error: "not found" });
			const events = db.prepare("SELECT at, status, note FROM events WHERE job_id = ? ORDER BY at DESC").all(id);
			const dir = appDir(id);
			return send(200, { ...job, events, materials: materials(id), hasCv: !!dir && existsSync(join(dir, cvFileName())) });
		}
		send(404, { error: "not found" });
	} catch (e) {
		send(500, { error: (e as Error).message });
	}
}).listen(PORT, () => console.log(`Dashboard: http://localhost:${PORT}`));
