// Evidence for the entry-lookup oracle: every file the history grammar renders
// is one Hurl parses, with its requests on exactly the lines the renderer
// records. Run with Hurl's `hurlfmt` (8.1.0 was used):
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

/** The 1-based line of each `<span class="method">` in hurlfmt's HTML, or null when Hurl rejects the file. */
function hurlRequestLines(content: string, n: number): number[] | null {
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
	const lines: number[] = [];
	for (const m of html.matchAll(/<span class="method">/g)) {
		const text = html.slice(0, m.index).replace(/<[^>]*>/g, "");
		lines.push(text.split("\n").length);
	}
	return lines;
}

let rejected = 0;
let mismatched = 0;
for (const [n, file] of fc
	.sample(hurlFile, { numRuns: samples, seed: 20261205 })
	.entries()) {
	const rendered = renderHurlFile(file);
	const lines = hurlRequestLines(rendered.content, n);
	if (lines === null) rejected++;
	else if (lines.join() !== rendered.requestLines.join()) mismatched++;
	if (lines === null || lines.join() !== rendered.requestLines.join())
		console.log(JSON.stringify(rendered.content));
}
rmSync(dir, { recursive: true, force: true });
console.log({ samples, rejected, mismatched });
process.exitCode = rejected + mismatched === 0 ? 0 : 1;
