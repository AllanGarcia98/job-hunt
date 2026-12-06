import { db, getJob, setStatus, upsertJob, type JobRow, type Status } from "./db.ts";
import { rescoreAll, scoreAndSave } from "./score.ts";
import { SOURCES } from "./sources/index.ts";
import { getText, htmlToText } from "./sources/util.ts";

const MAX_AGE_DAYS = 30;
const [cmd, ...args] = process.argv.slice(2);

async function collect() {
	const cutoff = Date.now() - MAX_AGE_DAYS * 86400000;
	let added = 0;
	for (const s of SOURCES) {
		try {
			const jobs = await s.fetch();
			let n = 0;
			for (const j of jobs) {
				const t = j.posted_at ? Date.parse(j.posted_at) : Number.NaN;
				if (!Number.isNaN(t) && t < cutoff) continue;
				const id = upsertJob(j);
				if (id) {
					scoreAndSave(getJob(id) as JobRow);
					n++;
				}
			}
			added += n;
			console.log(`${s.name.padEnd(15)} fetched ${String(jobs.length).padStart(4)}  new ${n}`);
		} catch (e) {
			console.log(`${s.name.padEnd(15)} FAILED: ${(e as Error).message}`);
		}
	}
	console.log(`\n${added} new jobs. Top matches:\n`);
	top(15);
}

function top(n = 20) {
	const rows = db
		.prepare(
			"SELECT id, score, title, company, location, salary_min_month, interview_flags FROM jobs WHERE status = 'new' AND rejected_reason IS NULL ORDER BY score DESC, found_at DESC LIMIT ?",
		)
		.all(n) as Partial<JobRow>[];
	for (const r of rows) {
		const pay = r.salary_min_month ? ` $${r.salary_min_month}/mo` : "";
		console.log(
			`#${String(r.id).padEnd(5)} ${String(r.score).padStart(3)}  ${r.title?.slice(0, 55)} @ ${r.company?.slice(0, 25)}${pay} ${r.interview_flags ?? ""}`,
		);
	}
}

async function add(url: string) {
	if (!url) throw new Error("Usage: pnpm add-job <url>");
	let title = url;
	let description = "";
	try {
		const html = await getText(url);
		title = htmlToText(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? url);
		description = htmlToText(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")).slice(0, 15000);
	} catch {
		// Pages like LinkedIn block fetches; Claude fills in details during /prep.
	}
	const id = upsertJob({
		source: "manual",
		external_id: url,
		url,
		title,
		company: new URL(url).hostname.replace(/^www\./, ""),
		description,
	});
	if (!id) return console.log("Already tracked.");
	scoreAndSave(getJob(id) as JobRow);
	setStatus(id, "shortlisted", "added manually");
	console.log(`Added #${id}: ${title}`);
}

function show(id: number) {
	const j = getJob(id);
	if (!j) throw new Error(`No job #${id}`);
	const events = db.prepare("SELECT at, status, note FROM events WHERE job_id = ? ORDER BY at").all(id);
	console.log(JSON.stringify({ ...j, events }, null, 2));
}

switch (cmd) {
	case "collect":
		await collect();
		break;
	case "rescore":
		console.log(`Rescored ${rescoreAll()} jobs.`);
		top(15);
		break;
	case "top":
		top(Number(args[0] ?? 20));
		break;
	case "add":
		await add(args[0] ?? "");
		break;
	case "set":
		setStatus(Number(args[0]), args[1] as Status, args.slice(2).join(" ") || undefined);
		console.log(`#${args[0]} -> ${args[1]}`);
		break;
	case "show":
		show(Number(args[0]));
		break;
	default:
		console.log("Commands: collect | rescore | top [n] | add <url> | set <id> <status> [note] | show <id>");
}
