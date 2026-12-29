// Evidence for the entry-lookup oracle: every file the history grammar renders
// is one Hurl parses, with its requests and its entries starting on exactly
// the lines the renderer records. Run with Hurl's `hurlfmt` (8.1.0 was used):
//   HURLFMT=/path/to/hurlfmt pnpm exec esno test/oracle-evidence/check-histories-with-hurlfmt.ts
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { hurlFile, renderHurlFile } from "../hurl-file-histories";

const hurlfmt = process.env.HURLFMT ?? "hurlfmt";
const samples = Number(process.env.SAMPLES ?? 3000);
const dir = mkdtempSync(join(tmpdir(), "hurl-histories-"));

/** The 1-based lines where each `<span class="…">` starts in HTML. */
function spanLines(html: string, kind: string): number[] {
	const lines: number[] = [];
	for (const m of html.matchAll(new RegExp(`<span class="${kind}">`, "g"))) {
		const text = html.slice(0, m.index).replace(/<[^>]*>/g, "");
		lines.push(text.split("\n").length);
	}
	return lines;
}

/** Hurl's request lines and entry starts, or null when Hurl rejects the file. */
function hurlLines(
	content: string,
	n: number,
): { requestLines: number[]; entryStartLines: number[] } | null {
	const file = join(dir, `${n}.hurl`);
	writeFileSync(file, content);
	let html: string;
	try {
		html = execFileSync(hurlfmt, ["--out", "html", file], {
			stdio: ["ignore", "pipe", "ignore"],
		}).toString();
	} catch {
		return null;
	}
	return {
		requestLines: spanLines(html, "method"),
		entryStartLines: spanLines(html, "entry"),
	};
}

let rejected = 0;
let mismatched = 0;
for (const [n, file] of fc
	.sample(hurlFile, { numRuns: samples, seed: 20261205 })
	.entries()) {
	const rendered = renderHurlFile(file);
	const hurl = hurlLines(rendered.content, n);
	const same =
		hurl !== null &&
		hurl.requestLines.join() === rendered.requestLines.join() &&
		hurl.entryStartLines.join() === rendered.entryStartLines.join();
	if (hurl === null) rejected++;
	else if (!same) mismatched++;
	if (!same) console.log(JSON.stringify(rendered.content));
}
rmSync(dir, { recursive: true, force: true });
console.log({ samples, rejected, mismatched });
process.exitCode = rejected + mismatched === 0 ? 0 : 1;
