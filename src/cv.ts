// Renders the master CV (profile/cv.json), optionally merged with a per-application
// override (applications/<dir>/cv.json), to HTML and a one-page PDF.
//   node src/cv.ts                 -> out/cv.html + out/<Name>_CV.pdf
//   node src/cv.ts 127             -> applications/127-*/<Name>_CV.pdf
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { profileFile, ROOT } from "./db.ts";

type Bullet = { tags: string[]; text: string };
type Role = { company: string; role: string; period: string; location: string; context: string; bullets: Bullet[] };
type CV = {
	name: string;
	headline: string;
	tagline: string;
	contact: Record<string, string>;
	availability: string;
	summary: string;
	experience: Role[];
	projects: { name: string; tags: string[]; text: string }[];
	skills: { label: string; items: string[] }[];
	education: { title: string; place: string; year: string }[];
	languages: string;
};
/** Per-job override. `focus` reorders bullets/skills by tag; `maxBullets` trims each role. */
type Override = Partial<Pick<CV, "headline" | "tagline" | "summary" | "availability">> & {
	focus?: string[];
	maxBullets?: Record<string, number>;
	skillsOrder?: string[];
	extraKeywords?: string[];
	hideProjects?: boolean;
};

const BROWSERS = [
	process.env.CHROME_PATH,
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
	"/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter(Boolean) as string[];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function rank(tags: string[], focus: string[]) {
	const i = Math.min(...tags.map((t) => (focus.includes(t) ? focus.indexOf(t) : 99)));
	return i;
}

/** "Jane Doe" -> "Jane_Doe_CV.pdf" (accents stripped so the name survives email clients). */
export function cvFileName() {
	const { name } = JSON.parse(readFileSync(profileFile("cv.json"), "utf8")) as CV;
	return `${name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "_")}_CV.pdf`;
}

export function buildCv(o: Override = {}): CV {
	const base = JSON.parse(readFileSync(profileFile("cv.json"), "utf8")) as CV;
	o = { ...(base as CV & { defaults?: Override }).defaults, ...o };
	const focus = o.focus ?? [];
	const cv: CV = { ...base, ...Object.fromEntries(Object.entries(o).filter(([k]) => k in base)) };
	cv.experience = base.experience.map((r) => {
		// Stable sort: bullets matching the earliest focus tag first, original order otherwise.
		const sorted = focus.length
			? r.bullets.map((b, i) => ({ b, i })).sort((a, z) => rank(a.b.tags, focus) - rank(z.b.tags, focus) || a.i - z.i).map((x) => x.b)
			: r.bullets;
		return { ...r, bullets: sorted.slice(0, o.maxBullets?.[r.company] ?? sorted.length) };
	});
	if (o.skillsOrder?.length) {
		const ord = o.skillsOrder.map((s) => s.toLowerCase());
		const pos = (l: string) => (ord.includes(l.toLowerCase()) ? ord.indexOf(l.toLowerCase()) : 99);
		cv.skills = [...base.skills].sort((a, z) => pos(a.label) - pos(z.label));
	}
	if (o.extraKeywords?.length) cv.skills = [...cv.skills, { label: "Also", items: o.extraKeywords }];
	if (o.hideProjects) cv.projects = [];
	return cv;
}

export function renderHtml(cv: CV) {
	const c = cv.contact;
	const contact = [
		[c.location, c.phone].filter(Boolean).join(" · "),
		`<a href="mailto:${c.email}">${c.email}</a>`,
		c.github && `<a href="https://${c.github}">${c.github}</a>`,
		c.linkedin && `<a href="https://${c.linkedin}">${c.linkedin}</a>`,
	]
		.filter(Boolean)
		.join("<br>");

	const roles = cv.experience
		.map(
			(r) => `
		<article class="role">
			<header><h3>${esc(r.role)} <span class="at">· ${esc(r.company)}</span></h3><time>${esc(r.period)}</time></header>
			<p class="ctx">${esc(r.context)}</p>
			<ul>${r.bullets.map((b) => `<li>${esc(b.text)}</li>`).join("")}</ul>
		</article>`,
		)
		.join("");

	const section = (label: string, body: string) =>
		`<section><h2>${label}</h2><div class="body">${body}</div></section>`;

	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(cv.name)} — CV</title>
<style>
	@page { size: Letter; margin: 0.38in 0.55in; }
	:root { --ink: #1a1a18; --muted: #5d5d57; --rule: #d8d6cf; --accent: #0e4a57; }
	* { box-sizing: border-box; }
	html { -webkit-print-color-adjust: exact; }
	body { margin: 0; color: var(--ink); font: 9.3pt/1.34 Charter, "Iowan Old Style", Georgia, serif; }
	a { color: inherit; text-decoration: none; }
	.top { display: grid; grid-template-columns: 1fr auto; align-items: end; padding-bottom: 10pt; border-bottom: 1.2pt solid var(--ink); }
	h1 { font: 600 25pt/1 "Avenir Next", "Helvetica Neue", sans-serif; letter-spacing: -0.4pt; margin: 0 0 5pt; }
	.headline { font: 500 11pt/1.3 "Avenir Next", sans-serif; margin: 0; }
	.tagline { margin: 1pt 0 0; font: 400 9.6pt/1.3 "Avenir Next", sans-serif; color: var(--muted); }
	.avail { margin: 3pt 0 0; color: var(--accent); font: 500 8.6pt/1.3 "Avenir Next", sans-serif; }
	.contact { text-align: right; font: 8.4pt/1.5 "Avenir Next", sans-serif; color: var(--muted); }
	section { position: relative; padding: 7pt 0 6pt calc(0.95in + 14pt); border-bottom: 0.6pt solid var(--rule); }
	section:last-child { border-bottom: 0; }
	h2 { position: absolute; left: 0; top: 7pt; margin: 1.5pt 0 0; font: 600 7.6pt/1.2 "Avenir Next", sans-serif; text-transform: uppercase; letter-spacing: 0.9pt; color: var(--accent); }
	p { margin: 0; }
	li { break-inside: avoid; } .role header, .ctx { break-after: avoid; } .role + .role { margin-top: 6pt; }
	.role header { display: flex; justify-content: space-between; align-items: baseline; gap: 12pt; }
	h3 { margin: 0; font: 600 9.8pt/1.3 "Avenir Next", sans-serif; }
	h3 .at { font-weight: 500; color: var(--muted); }
	time { font: 500 8.2pt/1 "Avenir Next", sans-serif; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
	.ctx { color: var(--muted); font-style: italic; margin: 1pt 0 2pt; }
	ul { margin: 0; padding: 0; list-style: none; }
	li { padding-left: 10pt; position: relative; margin-top: 1pt; }
	li::before { content: "–"; position: absolute; left: 0; color: var(--muted); }
	.skills p { padding-left: 62pt; text-indent: -62pt; margin-top: 1pt; }
	.skills b { display: inline-block; width: 62pt; text-indent: 0; font: 600 8.4pt/1.3 "Avenir Next", sans-serif; }
	.proj b, .edu b { font: 600 9pt/1.3 "Avenir Next", sans-serif; }
	.proj p + p, .edu p + p { margin-top: 2pt; }
</style></head>
<body>
	<header class="top">
		<div>
			<h1>${esc(cv.name)}</h1>
			<p class="headline">${esc(cv.headline)}</p>
			<p class="tagline">${esc(cv.tagline)}</p>
			<p class="avail">${esc(cv.availability)}</p>
		</div>
		<div class="contact">${contact}</div>
	</header>
	${section("Profile", `<p>${esc(cv.summary)}</p>`)}
	${section("Experience", roles)}
	${cv.projects.length ? section("Projects", `<div class="proj">${cv.projects.map((p) => `<p>${esc(p.text)}</p>`).join("")}</div>`) : ""}
	${section("Skills", `<div class="skills">${cv.skills.map((s) => `<p><b>${esc(s.label)}</b>${esc(s.items.join(", "))}</p>`).join("")}</div>`)}
	${section("Education", `<div class="edu">${cv.education.map((e) => `<p><b>${esc(e.title)}</b> — ${esc(e.place)}${e.year ? `, ${e.year}` : ""}</p>`).join("")}</div>`)}
</body></html>`;
}

export function renderPdf(htmlPath: string, pdfPath: string) {
	const bin = BROWSERS.find((b) => existsSync(b));
	if (!bin) throw new Error("No Chromium browser found. Set CHROME_PATH.");
	execFileSync(
		bin,
		["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--print-to-pdf=${pdfPath}`, pathToFileURL(htmlPath).href],
		{ stdio: "ignore", timeout: 60000 },
	);
}

function main() {
	const arg = process.argv[2];
	let outDir = join(ROOT, "out");
	let override: Override = {};
	if (arg) {
		const apps = join(ROOT, "applications");
		const dir = readdirSync(apps).find((d) => d === arg || d.startsWith(`${arg}-`));
		if (!dir) throw new Error(`No application folder for ${arg}`);
		outDir = join(apps, dir);
		const f = join(outDir, "cv.json");
		if (existsSync(f)) override = JSON.parse(readFileSync(f, "utf8"));
	}
	mkdirSync(outDir, { recursive: true });
	const html = join(outDir, "cv.html");
	const pdf = join(outDir, cvFileName());
	writeFileSync(html, renderHtml(buildCv(override)));
	renderPdf(html, pdf);
	console.log(pdf);
}

if (import.meta.main) main();
