import { readFileSync } from "node:fs";
import { db, profileFile, type JobRow } from "./db.ts";

const profile = JSON.parse(readFileSync(profileFile("profile.json"), "utf8"));
const { core, strong, weak } = profile.skills as Record<string, string[]>;
const minMonthly: number = profile.preferences.minMonthlyUsd;
// The candidate's own country counts as an open location (e.g. "Remote - Colombia").
const COUNTRY = (profile.country as string).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (text: string, kw: string) => new RegExp(`(^|[^a-z0-9])${esc(kw)}([^a-z0-9]|$)`, "i").test(text);

// Location rules, checked against the location field and the first part of the description.
const OPEN_LOCATION = new RegExp(
	`worldwide|anywhere|global|latam|latin america|\\bamer\\b|amer$|south america|central america|americas|${COUNTRY}|north america.*latam|^remote$|^$|countries incl\\. ${COUNTRY}`,
	"i",
);
const CLOSED_LOCATION =
	/\b(us|usa|u\.s\.|united states|canada|uk|united kingdom|europe|eu|emea|apac|india|germany|spain|poland|philippines|australia|ireland|sweden|france|netherlands|portugal|italy|switzerland|austria|belgium|denmark|norway|finland|estonia|romania|bulgaria|serbia|ukraine|czech|hungary|greece|turkey|israel|japan|singapore|korea|vietnam|indonesia|malaysia|thailand|pakistan|bangladesh|nigeria|kenya|egypt|south africa|new zealand|mexico|brazil|colombia|argentina|chile|peru|uruguay|costa rica|guatemala|panama|ecuador|dominican)\b\s*(only|based|residents?|citizens?)?/i;
const TITLE_LOCATION =
	/\b(india|hyderabad|hyderbad|bangalore|bengaluru|pune|chennai|noida|uk|europe|emea|apac|poland|romania|germany|philippines|pakistan|us only|usa only|us-based|canada only)\b/i;
const CITIZENSHIP = /us citizen|security clearance|green card|must (be|reside) (located|based)? ?in the (us|united states)|w-?2 only/i;

const SENIORITY_TOO_HIGH = /\b(staff|principal|head of|director|vp|architect|distinguished)\b/i;
const MANAGER = /\b(manager|management)\b/i;
const NOT_DEV = /\b(sales|marketing|recruiter|designer|support|customer|account executive|data scientist|devops|sre|qa|tester|writer|seo)\b/i;

const INTERVIEW_GOOD: [RegExp, string][] = [
	[/take[- ]home/i, "take-home"],
	[/paid (trial|test|project)|trial (week|project|period)/i, "paid trial"],
	[/no (leetcode|whiteboard|algorithm)/i, "no leetcode"],
	[/portfolio|code samples?|github profile/i, "portfolio review"],
	[/ai[- ](assisted|allowed|tools are (welcome|encouraged))|use ai (tools|in the interview)|cursor|claude code|copilot/i, "uses AI tools"],
];
const INTERVIEW_BAD: [RegExp, string][] = [
	[/leetcode/i, "leetcode"],
	[/hackerrank|codility|codesignal|testgorilla/i, "online coding test"],
	[/live coding|live-coding|whiteboard/i, "live coding"],
	[/algorithm(s|ic) (interview|challenge)|data structures and algorithms/i, "algorithms"],
];

export type ScoreResult = { score: number; reasons: string[]; flags: string[]; rejected: string | null };

export function scoreJob(j: Pick<JobRow, "title" | "location" | "description" | "salary_min_month" | "salary_max_month" | "job_type">): ScoreResult {
	const title = j.title ?? "";
	const desc = (j.description ?? "").slice(0, 12000);
	const text = `${title}\n${desc}`;
	const loc = (j.location ?? "").trim();
	const reasons: string[] = [];
	const flags: string[] = [];
	let score = 0;

	// Hard filters
	if (NOT_DEV.test(title) && !/engineer|developer/i.test(title)) return reject("not a dev role");
	if (CITIZENSHIP.test(desc)) return reject("requires US citizenship/clearance");
	if (loc && (OPEN_LOCATION.test(loc) ? false : CLOSED_LOCATION.test(loc) || !/remote/i.test(loc)))
		return reject(`location: ${loc.slice(0, 60)}`);
	if (TITLE_LOCATION.test(title)) return reject(`location in title: ${title.match(TITLE_LOCATION)?.[0]}`);
	const maxPay = j.salary_max_month ?? j.salary_min_month;
	if (maxPay && maxPay < minMonthly) return reject(`pays ~$${maxPay}/mo`);

	// Stack match (title counts double)
	const coreHits = core.filter((k) => has(text, k));
	const coreTitle = core.filter((k) => has(title, k));
	const strongHits = strong.filter((k) => has(text, k));
	const weakTitle = weak.filter((k) => has(title, k));
	score += Math.min(coreHits.length * 8, 40) + coreTitle.length * 6 + Math.min(strongHits.length * 2, 12);
	if (coreHits.length) reasons.push(`stack: ${coreHits.slice(0, 6).join(", ")}`);
	if (weakTitle.length && !coreTitle.some((k) => !/full.?stack/i.test(k))) {
		score -= 25;
		reasons.push(`main stack: ${weakTitle.join(", ")}`);
	}
	if (!coreHits.length) score -= 20;

	// Location
	if (new RegExp(`latam|latin america|${COUNTRY}|central america|americas`, "i").test(loc + desc.slice(0, 600))) {
		score += 15;
		reasons.push("open to LATAM");
	} else if (OPEN_LOCATION.test(loc)) {
		score += 8;
		reasons.push("worldwide");
	}

	// Pay
	if (maxPay) {
		if (maxPay >= 3000) score += 12;
		else if (maxPay >= 2000) score += 8;
		else score += 3;
		reasons.push(`~$${j.salary_min_month ?? "?"}-${j.salary_max_month ?? "?"}/mo`);
	}

	// Seniority
	if (SENIORITY_TOO_HIGH.test(title)) {
		score -= 15;
		reasons.push("very senior title");
	}
	if (MANAGER.test(title) && !/engineer|developer/i.test(title)) score -= 15;
	if (/\b(mid|middle|semi.?senior|ssr)\b/i.test(title)) score += 4;

	// Interview style
	for (const [re, label] of INTERVIEW_GOOD) if (re.test(desc)) flags.push(`+${label}`);
	for (const [re, label] of INTERVIEW_BAD) if (re.test(desc)) flags.push(`-${label}`);
	score += flags.filter((f) => f.startsWith("+")).length * 6;
	score -= flags.filter((f) => f.startsWith("-")).length * 8;

	// Contract / part-time are welcome (fewer whiteboard interviews)
	if (/contract|freelance|part/i.test(`${j.job_type} ${title}`)) {
		score += 3;
		reasons.push("contract/part-time");
	}

	return { score: Math.max(0, Math.min(100, Math.round(score))), reasons, flags, rejected: null };

	function reject(why: string): ScoreResult {
		return { score: 0, reasons: [], flags: [], rejected: why };
	}
}

const update = db.prepare(
	"UPDATE jobs SET score = ?, reasons = ?, interview_flags = ?, rejected_reason = ? WHERE id = ?",
);

export function scoreAndSave(job: JobRow) {
	const r = scoreJob(job);
	update.run(r.score, r.reasons.join("; "), r.flags.join("|"), r.rejected, job.id);
	return r;
}

/** Rescores every job still in 'new' (keeps manual decisions untouched). */
export function rescoreAll() {
	const rows = db.prepare("SELECT * FROM jobs WHERE status = 'new'").all() as JobRow[];
	for (const r of rows) scoreAndSave(r);
	return rows.length;
}
