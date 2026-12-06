const UA = "job-hunt-personal/1.0";

export async function getJson<T = unknown>(url: string): Promise<T> {
	const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
	if (!res.ok) throw new Error(`${res.status} ${url}`);
	return (await res.json()) as T;
}

export async function getText(url: string): Promise<string> {
	const res = await fetch(url, { headers: { "User-Agent": UA } });
	if (!res.ok) throw new Error(`${res.status} ${url}`);
	return res.text();
}

const ENTITIES: Record<string, string> = {
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&#39;": "'",
	"&#x27;": "'",
	"&#x2F;": "/",
	"&nbsp;": " ",
};

export function decodeEntities(s: string) {
	return s
		.replace(/&(amp|lt|gt|quot|nbsp|#39|#x27|#x2F);/g, (m) => ENTITIES[m] ?? m)
		.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

export function htmlToText(html: string | null | undefined) {
	if (!html) return "";
	return decodeEntities(
		html
			.replace(/<(br|\/p|\/li|\/h\d|\/div)>/gi, "\n")
			.replace(/<li>/gi, "- ")
			.replace(/<[^>]+>/g, ""),
	)
		.replace(/[ \t]+/g, " ")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** Normalizes an amount to USD/month given a period. */
export function toMonthly(amount: number | null | undefined, period: string | null | undefined) {
	if (!amount || amount <= 0) return null;
	const p = (period ?? "").toLowerCase();
	if (p.startsWith("hour")) return Math.round(amount * 160);
	if (p.startsWith("month")) return Math.round(amount);
	if (p.startsWith("week")) return Math.round(amount * 4.33);
	if (p.startsWith("year") || p.startsWith("annual")) return Math.round(amount / 12);
	// Unknown period: guess by magnitude.
	if (amount < 200) return Math.round(amount * 160);
	if (amount < 15000) return Math.round(amount);
	return Math.round(amount / 12);
}

/** Pulls a salary range out of free text such as "$90k - $120k" or "USD 25/hr". */
export function parseSalaryText(text: string | null | undefined) {
	if (!text) return { min: null, max: null };
	const t = text.replace(/,/g, "").toLowerCase();
	const nums = [...t.matchAll(/\$?\s?(\d+(?:\.\d+)?)\s?(k)?/g)]
		.map((m) => Number(m[1]) * (m[2] ? 1000 : 1))
		.filter((n) => n >= 8);
	if (!nums.length) return { min: null, max: null };
	const period = /hour|\/h|hr\b|per h/.test(t)
		? "hour"
		: /month|\/mo|mensual|mes/.test(t)
			? "month"
			: /year|annual|\/y|yr|año/.test(t)
				? "year"
				: null;
	const min = toMonthly(Math.min(...nums.slice(0, 2)), period);
	const max = toMonthly(Math.max(...nums.slice(0, 2)), period);
	return { min, max };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
