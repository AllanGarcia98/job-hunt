import { readFileSync } from "node:fs";
import { join } from "node:path";
import { profileFile, ROOT, type RawJob } from "../db.ts";
import { decodeEntities, getJson, getText, htmlToText, parseSalaryText, sleep, toMonthly } from "./util.ts";

/** Search terms used against sources that support search. */
const QUERIES = ["react native", "next.js", "react", "full stack typescript", "expo", "node typescript"];

type Source = { name: string; fetch: () => Promise<RawJob[]> };

const COUNTRY: string = JSON.parse(readFileSync(profileFile("profile.json"), "utf8")).country;

// ---------- Himalayas (filtered to jobs open to the candidate's country) ----------
type HimalayasJob = {
	title: string;
	companyName: string;
	employmentType: string;
	minSalary: number | null;
	maxSalary: number | null;
	salaryPeriod: string | null;
	currency: string | null;
	locationRestrictions: string[];
	description: string;
	pubDate: number;
	applicationLink: string;
	guid: string;
};
const himalayas: Source = {
	name: "himalayas",
	async fetch() {
		const out: RawJob[] = [];
		for (const q of QUERIES) {
			for (let page = 1; page <= 3; page++) {
				const url = `https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&country=${encodeURIComponent(COUNTRY)}&page=${page}`;
				const data = await getJson<{ jobs: HimalayasJob[] }>(url);
				for (const j of data.jobs ?? []) {
					const usd = !j.currency || j.currency === "USD";
					const locs = j.locationRestrictions ?? [];
					out.push({
						source: "himalayas",
						external_id: j.guid,
						url: j.applicationLink,
						title: j.title,
						company: j.companyName,
						location: locs.length ? (locs.length > 12 ? `${locs.length} countries incl. ${COUNTRY}` : locs.join(", ")) : "Worldwide",
						job_type: j.employmentType,
						salary_text: j.minSalary ? `${j.currency ?? ""} ${j.minSalary}-${j.maxSalary ?? ""} / ${j.salaryPeriod ?? ""}` : "",
						salary_min_month: usd ? toMonthly(j.minSalary, j.salaryPeriod) : null,
						salary_max_month: usd ? toMonthly(j.maxSalary, j.salaryPeriod) : null,
						description: htmlToText(j.description),
						posted_at: new Date(j.pubDate * 1000).toISOString(),
					});
				}
				if ((data.jobs ?? []).length < 20) break;
				await sleep(400);
			}
		}
		return out;
	},
};

// ---------- Remotive ----------
type RemotiveJob = {
	id: number;
	url: string;
	title: string;
	company_name: string;
	category: string;
	job_type: string;
	publication_date: string;
	candidate_required_location: string;
	salary: string;
	description: string;
};
const remotive: Source = {
	name: "remotive",
	async fetch() {
		const seen = new Map<number, RawJob>();
		for (const q of QUERIES) {
			const data = await getJson<{ jobs: RemotiveJob[] }>(
				`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(q)}`,
			);
			for (const j of data.jobs ?? []) {
				if (j.category !== "Software Development") continue;
				const sal = parseSalaryText(j.salary);
				seen.set(j.id, {
					source: "remotive",
					external_id: String(j.id),
					url: j.url,
					title: j.title,
					company: j.company_name,
					location: j.candidate_required_location,
					job_type: j.job_type,
					salary_text: j.salary,
					salary_min_month: sal.min,
					salary_max_month: sal.max,
					description: htmlToText(j.description),
					posted_at: j.publication_date,
				});
			}
			await sleep(500);
		}
		return [...seen.values()];
	},
};

// ---------- Get on Board (LATAM-focused, salaries in USD/month) ----------
type GobJob = {
	id: string;
	attributes: {
		title: string;
		description: string;
		projects: string | null;
		functions: string | null;
		desirable: string | null;
		remote: boolean;
		remote_modality: string;
		countries: string[];
		min_salary: number | null;
		max_salary: number | null;
		published_at: number;
		company: { data: { attributes: { name: string } } };
	};
	links: { public_url: string };
};
const getonbrd: Source = {
	name: "getonbrd",
	async fetch() {
		const out: RawJob[] = [];
		for (let page = 1; page <= 3; page++) {
			const data = await getJson<{ data: GobJob[] }>(
				`https://www.getonbrd.com/api/v0/categories/programming/jobs?per_page=100&page=${page}&expand=%5B%22company%22%5D`,
			);
			for (const j of data.data ?? []) {
				const a = j.attributes;
				if (!a.remote || a.remote_modality === "hybrid") continue;
				out.push({
					source: "getonbrd",
					external_id: j.id,
					url: j.links?.public_url ?? `https://www.getonbrd.com/jobs/${j.id}`,
					title: a.title,
					company: a.company?.data?.attributes?.name ?? "Unknown",
					location: (a.countries ?? []).join(", ") || "Remote",
					job_type: a.remote_modality,
					salary_text: a.min_salary ? `USD ${a.min_salary}-${a.max_salary ?? ""} / month` : "",
					salary_min_month: a.min_salary ?? null,
					salary_max_month: a.max_salary ?? null,
					description: htmlToText([a.projects, a.functions, a.description, a.desirable].filter(Boolean).join("\n")),
					posted_at: new Date(a.published_at * 1000).toISOString(),
				});
			}
			if ((data.data ?? []).length < 100) break;
			await sleep(500);
		}
		return out;
	},
};

// ---------- We Work Remotely (RSS) ----------
const WWR_FEEDS = [
	"remote-full-stack-programming-jobs",
	"remote-front-end-programming-jobs",
	"remote-back-end-programming-jobs",
];
const tag = (item: string, name: string) =>
	decodeEntities(item.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, "") ?? "").trim();
const wwr: Source = {
	name: "weworkremotely",
	async fetch() {
		const out: RawJob[] = [];
		for (const feed of WWR_FEEDS) {
			const xml = await getText(`https://weworkremotely.com/categories/${feed}.rss`);
			for (const item of xml.split("<item>").slice(1)) {
				const full = tag(item, "title");
				const [company, ...rest] = full.split(": ");
				const link = tag(item, "link") || tag(item, "guid");
				out.push({
					source: "weworkremotely",
					external_id: link,
					url: link,
					title: rest.join(": ") || full,
					company: company ?? "Unknown",
					location: tag(item, "region") || tag(item, "country"),
					job_type: tag(item, "type"),
					description: htmlToText(tag(item, "description")),
					posted_at: tag(item, "pubDate"),
				});
			}
			await sleep(500);
		}
		return out;
	},
};

// ---------- Hacker News "Who is hiring" (current month, REMOTE posts only) ----------
type HnItem = { id: number; text?: string; created_at: string; children?: HnItem[] };
const hn: Source = {
	name: "hn",
	async fetch() {
		const search = await getJson<{ hits: { objectID: string; title: string }[] }>(
			"https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&query=who%20is%20hiring",
		);
		const story = search.hits.find((h) => /who is hiring/i.test(h.title));
		if (!story) return [];
		const thread = await getJson<HnItem>(`https://hn.algolia.com/api/v1/items/${story.objectID}`);
		const out: RawJob[] = [];
		for (const c of thread.children ?? []) {
			if (!c.text) continue;
			const text = htmlToText(c.text.replace(/<p>/g, "\n"));
			const first = text.split("\n")[0] ?? "";
			if (!/remote/i.test(first) || /remote\s*\((us|usa|eu|uk|canada|europe)[^)]*\)/i.test(first)) continue;
			const parts = first.split("|").map((s) => s.trim());
			out.push({
				source: "hn",
				external_id: String(c.id),
				url: `https://news.ycombinator.com/item?id=${c.id}`,
				title: parts.find((p) => /engineer|developer|full.?stack|frontend|backend|mobile/i.test(p)) ?? parts[1] ?? first.slice(0, 80),
				company: parts[0]?.slice(0, 80) ?? "Unknown",
				location: parts.find((p) => /remote/i.test(p)) ?? "Remote",
				job_type: parts.find((p) => /full.?time|contract|part.?time/i.test(p)) ?? "",
				salary_text: parts.find((p) => /\$|k\b|usd/i.test(p)) ?? "",
				...(() => {
					const s = parseSalaryText(parts.find((p) => /\$|usd/i.test(p)));
					return { salary_min_month: s.min, salary_max_month: s.max };
				})(),
				description: text,
				posted_at: c.created_at,
			});
		}
		return out;
	},
};

// ---------- Jobicy (LATAM-eligible remote engineering jobs) ----------
type JobicyJob = {
	id: number;
	url: string;
	jobTitle: string;
	companyName: string;
	jobType: string[] | string;
	jobGeo: string;
	jobDescription: string;
	pubDate: string;
	annualSalaryMin?: number;
	annualSalaryMax?: number;
	salaryCurrency?: string;
};
const jobicy: Source = {
	name: "jobicy",
	async fetch() {
		const out: RawJob[] = [];
		for (const geo of ["latam", "anywhere"]) {
			const data = await getJson<{ jobs: JobicyJob[] }>(
				`https://jobicy.com/api/v2/remote-jobs?count=100&geo=${geo}&industry=engineering`,
			);
			for (const j of data.jobs ?? []) {
				const usd = !j.salaryCurrency || j.salaryCurrency === "USD";
				out.push({
					source: "jobicy",
					external_id: String(j.id),
					url: j.url,
					title: decodeEntities(j.jobTitle),
					company: j.companyName,
					location: j.jobGeo,
					job_type: Array.isArray(j.jobType) ? j.jobType.join(", ") : j.jobType,
					salary_text: j.annualSalaryMin ? `${j.salaryCurrency ?? ""} ${j.annualSalaryMin}-${j.annualSalaryMax ?? ""} / year` : "",
					salary_min_month: usd ? toMonthly(j.annualSalaryMin, "year") : null,
					salary_max_month: usd ? toMonthly(j.annualSalaryMax, "year") : null,
					description: htmlToText(j.jobDescription),
					posted_at: j.pubDate,
				});
			}
			await sleep(500);
		}
		return out;
	},
};

// ---------- Remote OK ----------
type RemoteOkJob = {
	id?: string;
	position?: string;
	company?: string;
	tags?: string[];
	location?: string;
	salary_min?: number;
	salary_max?: number;
	description?: string;
	date?: string;
	url?: string;
};
const remoteok: Source = {
	name: "remoteok",
	async fetch() {
		const seen = new Map<string, RawJob>();
		for (const tagName of ["react", "typescript", "javascript", "node", "full-stack", "react-native"]) {
			const data = await getJson<RemoteOkJob[]>(`https://remoteok.com/api?tag=${tagName}`);
			for (const j of data) {
				if (!j.id || !j.position) continue; // first item is a legal notice
				seen.set(j.id, {
					source: "remoteok",
					external_id: j.id,
					url: j.url ?? `https://remoteok.com/remote-jobs/${j.id}`,
					title: j.position,
					company: j.company ?? "Unknown",
					location: j.location || "Worldwide",
					salary_text: j.salary_min ? `USD ${j.salary_min}-${j.salary_max ?? ""} / year` : "",
					salary_min_month: toMonthly(j.salary_min, "year"),
					salary_max_month: toMonthly(j.salary_max, "year"),
					description: htmlToText(j.description),
					posted_at: j.date,
				});
			}
			await sleep(1500);
		}
		return [...seen.values()];
	},
};

// ---------- Working Nomads ----------
type WnJob = { url: string; title: string; description: string; company_name: string; category_name: string; tags: string; location: string; pub_date: string };
const workingnomads: Source = {
	name: "workingnomads",
	async fetch() {
		const data = await getJson<WnJob[]>("https://www.workingnomads.com/api/exposed_jobs/");
		return data
			.filter((j) => j.category_name === "Development")
			.map((j) => ({
				source: "workingnomads",
				external_id: j.url,
				url: j.url,
				title: j.title,
				company: j.company_name,
				location: j.location,
				description: htmlToText(`${j.description}\n${j.tags}`),
				posted_at: j.pub_date,
			}));
	},
};

// ---------- Company boards: Ashby, Greenhouse, Lever (public APIs) ----------
const DEV_TITLE = /engineer|developer|full.?stack|front.?end|back.?end|software|react|node|typescript|mobile/i;
const REMOTE_HINT = /remote|anywhere|latam|latin america|americas|amer\b|worldwide|global/i;
const companies = JSON.parse(readFileSync(join(ROOT, "profile", "companies.json"), "utf8")) as Record<string, string[]>;

async function eachBoard(kind: string, fn: (slug: string) => Promise<RawJob[]>) {
	const out: RawJob[] = [];
	for (const slug of companies[kind] ?? []) {
		try {
			out.push(...(await fn(slug)));
		} catch (e) {
			console.log(`  ${kind}/${slug} failed: ${(e as Error).message}`);
		}
		await sleep(250);
	}
	return out;
}

type AshbyJob = { id: string; title: string; location: string; secondaryLocations?: { location: string }[]; isRemote: boolean; employmentType: string; jobUrl: string; descriptionPlain: string; publishedAt: string; compensation?: { compensationTierSummary?: string } };
const ashby: Source = {
	name: "ashby",
	fetch: () =>
		eachBoard("ashby", async (slug) => {
			const data = await getJson<{ jobs: AshbyJob[] }>(`https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`);
			return (data.jobs ?? [])
				.filter((j) => DEV_TITLE.test(j.title) && (j.isRemote || REMOTE_HINT.test(j.location)))
				.map((j) => {
					const sal = parseSalaryText(j.compensation?.compensationTierSummary);
					return {
						source: "ashby",
						external_id: j.id,
						url: j.jobUrl,
						title: j.title,
						company: slug,
						location: [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location)].join("; "),
						job_type: j.employmentType,
						salary_text: j.compensation?.compensationTierSummary ?? "",
						salary_min_month: sal.min,
						salary_max_month: sal.max,
						description: j.descriptionPlain,
						posted_at: j.publishedAt,
					};
				});
		}),
};

type GhJob = { id: number; title: string; absolute_url: string; location: { name: string }; content: string; updated_at: string; company_name?: string };
const greenhouse: Source = {
	name: "greenhouse",
	fetch: () =>
		eachBoard("greenhouse", async (slug) => {
			const data = await getJson<{ jobs: GhJob[] }>(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`);
			return (data.jobs ?? [])
				.filter((j) => DEV_TITLE.test(j.title) && REMOTE_HINT.test(j.location?.name ?? ""))
				.map((j) => ({
					source: "greenhouse",
					external_id: String(j.id),
					url: j.absolute_url,
					title: j.title,
					company: j.company_name ?? slug,
					location: j.location?.name ?? "",
					description: htmlToText(decodeEntities(j.content ?? "")),
					posted_at: j.updated_at,
				}));
		}),
};

type LeverJob = { id: string; text: string; hostedUrl: string; categories: { location?: string; commitment?: string; allLocations?: string[] }; workplaceType?: string; descriptionPlain?: string; additionalPlain?: string; lists?: { text: string; content: string }[]; createdAt: number };
const lever: Source = {
	name: "lever",
	fetch: () =>
		eachBoard("lever", async (slug) => {
			const data = await getJson<LeverJob[]>(`https://api.lever.co/v0/postings/${slug}?mode=json`);
			return data
				.filter((j) => DEV_TITLE.test(j.text) && (j.workplaceType === "remote" || REMOTE_HINT.test(j.categories.location ?? "")))
				.map((j) => ({
					source: "lever",
					external_id: j.id,
					url: j.hostedUrl,
					title: j.text,
					company: slug,
					location: (j.categories.allLocations ?? [j.categories.location ?? ""]).join("; "),
					job_type: j.categories.commitment ?? "",
					description: [j.descriptionPlain, ...(j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`), j.additionalPlain].filter(Boolean).join("\n"),
					posted_at: new Date(j.createdAt).toISOString(),
				}));
		}),
};

export const SOURCES: Source[] = [himalayas, getonbrd, remotive, wwr, hn, jobicy, remoteok, workingnomads, ashby, greenhouse, lever];
