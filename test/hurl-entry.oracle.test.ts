/*
This oracle owns the promise that the cursor's line in a `.hurl` file names the
same entry that Hurl runs for `--from-entry`/`--to-entry`, checked on every line
through `findEntryAtLine` and on the "▶ Run" lenses of `HurlCodeLensProvider`.
It owns `src/hurl-entry.ts#findEntryAtLine` and the lens provider's
`provideCodeLenses`.

```ts
findEntryAtLine(file, line).entryNumber // → the entry whose span holds `line`; comments above request N are in entry N
findEntryAtLine(file, line) // → startLine: that entry's request line; endLine: the line before the next entry's span, or the last line
findEntryAtLine(fileWithoutRequests, line) // → null
provideCodeLenses(doc) // → "▶ Run" (runHurl) on each request line; "▶▶ Run to end" (runHurlToEnd) on each but the last
provideCodeLenses(doc) // → also "📝 Manage variables" and "$(file) dev.env" (or "$(file) No Env") on each request line
findEntryAtLine(anyText, anyLine) // → null or an entry, never throws
```

Which entry is the cursor in here?

```hurl
POST http://localhost/posts
HTTP 201
[Captures]
POST_ID: jsonpath "$.id"
GET http://localhost/posts/{{POST_ID}}   ← cursor
```

Hurl sees two requests, so the cursor is in entry 2. A reading that looks for
a method name at the start of a line sees three, and "Run at entry" then runs
whatever request comes third. The same mistake shows from the other side:
`QUERY` and `PURGE` are valid methods that a fixed list of names misses.

Two parts decide the answer. The request line is a line Hurl reads as
`method sp url`: a method is any word of capitals (`A`, `QUERY`, even `HTTP`
when it is followed by a URL), and `sp` may be spaces or tabs. Keys
(`POST_ID:`, `GETA : 1`), status lines (`HTTP 200`), and lowercase assert
queries are not request lines. Nor is any line inside a body or an assert
value: a ``` multiline string (opened as a body, or in `[Asserts]` after
`==`, `!=`, `contains` or `includes`), an XML document up to its root's end
tag (comments and CDATA over lines, a quoted `>` in a tag, and a start tag
over two lines included), or a base64 body or assert value (after `==`,
`!=`, `startsWith` or `endsWith`) up to its `;`. A ``` or `== ```` anywhere
else, as in a comment, a header value or a quoted string, is plain text. The entry span starts on the line
after the previous entry's last content line, as Hurl's grammar reads the
comment and blank lines (`lt*`) before a request as part of it: those above
request N are in entry N, but a comment followed by a header, a section or
`HTTP` is inside the entry above. Every body line is content, even a
closing `# x```` line. The lines above the first request belong to
entry 1.

The entry number law: for every Hurl file with at least one request and every
line from 1 to the file's last line, `entryNumber` is the number of the
entry whose span holds that line. The entry range law: for the same files and
lines, `startLine` is that entry's request line and `endLine` is the line
before the next entry's span, or the file's last line
(lines split on "\n", so a trailing newline adds an empty last line). A file
with no request gives `null` on every line. The run lens law: the provider
puts "▶ Run" on each request line with that line's number as its argument,
and "▶▶ Run to end" on each request line but the last, each lens bound to
its command (`runHurl`, `runHurlToEnd`), and providing lenses does not
throw. The lens set law: each request line also gets "📝 Manage variables"
and an environment lens titled with the selected env file's name, or
"No Env", and every lens keeps its current command and tooltip; no other line
gets a lens. The no-throw law: any text and any line number give, without
throwing, `null` or an entry of three numbers.

The histories are files built from Hurl's grammar: comments (some holding
```) above, between and inside entries, requests with common, one-letter and
uncommon methods and `HTTP` first, space or tab separators, indented request
lines, trailing comments, keys that start with a method name, header values
with ``` or `a == ````, and ```, XML and base64 bodies whose lines start like
a request (a ``` may close after `# x`; XML with comments over lines, quoted
`>` in attributes, and a self-closing root), `[Captures]`, and `[Asserts]`
with ``` in quotes and comments, ``` values after several predicates (one
after a quoted `#`), and base64 values over lines, CRLF endings, and an
optional trailing newline. Rendering records each request line and each
entry's first line, so the model reads Hurl's answer from the plan; the model fills each line from the span that
holds it, without production's search. `test/oracle-evidence/
check-histories-with-hurlfmt.ts` checks 3,000 rendered files against Hurl's
`hurlfmt` (8.1.0): every one parses, with its requests and entry starts on
exactly the recorded lines. The drivers record every line, every lens, and any thrown
error; the check compares each with the model.

Limits: line numbers outside 1 to the last line are checked only by the no-throw law.
The grammar has no JSON, GraphQL, oneline, hex, or file bodies, no XML
DOCTYPE or comments on one line with text, no sections other than
`[Captures]` and `[Asserts]`, and no templates in keys. In CRLF files base64
stays on one line, as Hurl 8.1.0 rejects a CR inside it. Environment file
paths in the lens set law use `/`.
*/

import { differs, oracleProperty, pass } from "@tanstack/oracles";
import fc from "fast-check";
import { describe, vi } from "vitest";
import { HurlCodeLensProvider } from "../src/hurl-code-lens-provider";
import { findEntryAtLine } from "../src/hurl-entry";
import {
	constructed,
	fixed,
	type HurlFile,
	hurlFile,
	type RenderedHurlFile,
	reachedStates,
	renderHurlFile,
	STATES,
	withFirst,
} from "./hurl-file-histories";

vi.mock("vscode", () => ({
	EventEmitter: class {
		event = () => {};
		fire() {}
		dispose() {}
	},
	Range: class {
		start: { line: number };
		constructor(startLine: number) {
			this.start = { line: startLine };
		}
	},
	CodeLens: class {
		constructor(
			public range: { start: { line: number } },
			public command: { title: string; arguments?: unknown[] },
		) {}
	},
}));

const DECISION =
	"Decision by Dung Huynh Duc (GitHub jellydn), 2026-12-05: a request method is any [A-Z]+ word, as Hurl's grammar says, the lines above the first request belong to entry 1, and the comment and blank lines above request N belong to entry N, as in Hurl's grammar; startLine stays the entry's request line.";
const LENS_DECISION =
	"Decision by Dung Huynh Duc (GitHub jellydn), 2026-12-05: every request line gets the Run, Run to end (all but the last), Manage variables, and environment lenses, each with its current title, command, and tooltip; the environment lens shows the selected file's name, or No Env.";
const HURL_GRAMMAR =
	'hurl.dev/docs/grammar.html: request = lt* method sp value-string lt, method = [A-Z]+; hurl.dev/docs/request.html: "Other methods can be used like QUERY with the constraint of using only uppercase chars"';

interface Plan {
	file: HurlFile;
	rendered: RenderedHurlFile;
}

const resolve = (file: HurlFile): Plan => ({
	file,
	rendered: renderHurlFile(file),
});

const histories = {
	arbitrary: hurlFile,
	states: STATES,
	runs: 100,
	fixedSeeds: [20261205],
	constructed,
	fixed,
};

interface ExpectedEntry {
	entryNumber: number;
	startLine: number;
	endLine: number;
}

// The model: each line's entry, from the entry starts the plan records, which
// the renderer reads off the file's structure as Hurl's grammar spans it. A
// span ends one line before the next span starts. It fills each line from the
// span that holds it, without production's search. Its startLine is the
// entry's request line, which the span may start above.
function expectedEntries({ rendered }: Plan): (ExpectedEntry | null)[] {
	const { entryStartLines, requestLines, lineCount } = rendered;
	const byLine: (ExpectedEntry | null)[] = Array(lineCount).fill(null);
	entryStartLines.forEach((spanStart, i) => {
		const startLine = requestLines[i];
		const endLine = (entryStartLines[i + 1] ?? lineCount + 1) - 1;
		for (let line = spanStart; line <= endLine; line++)
			byLine[line - 1] = { entryNumber: i + 1, startLine, endLine };
	});
	return byLine;
}

// The driver asks about every line of the file, as the cursor would.
function driveLines(
	{ rendered }: Plan,
	observe: (checkpoint: string, value: unknown) => void,
) {
	for (let line = 1; line <= rendered.lineCount; line++) {
		try {
			const entry = findEntryAtLine(rendered.content, line);
			observe(
				`line ${line}`,
				entry && {
					entryNumber: entry.entryNumber,
					startLine: entry.startLine,
					endLine: entry.endLine,
				},
			);
		} catch (error) {
			// A thrown error is an observation, so the law rejects it.
			observe(`line ${line}`, `threw ${String(error)}`);
		}
	}
}

const lineValue = (
	observations: ReadonlyArray<{ checkpoint: string; value: unknown }>,
	line: number,
) =>
	observations.find((o) => o.checkpoint === `line ${line}`)?.value as
		| ExpectedEntry
		| null
		| undefined;

describe("hurl entry lookup", () => {
	oracleProperty({
		id: "hurl-entry: entry number",
		owns: ["src/hurl-entry.ts#findEntryAtLine"],
		law: {
			statement:
				"For every Hurl file with at least one request and every line from 1 to its last line, findEntryAtLine(content, line).entryNumber is the number of the entry whose span holds that line, where entry N's span starts on the line after entry N - 1's last content line (line 1 for entry 1); for a file with no request it is null.",
			authority: `${HURL_GRAMMAR}; README.md "Execute single entries"; the number goes to hurl --from-entry/--to-entry (src/index.ts runHurl). ${DECISION}`,
			limits:
				"Only lines 1 to the last line. Files from the grammar in hurl-file-histories.ts: no JSON, GraphQL, oneline, hex, or file bodies, and no sections other than [Captures] and [Asserts].",
		},
		histories,
		resolve,
		reached: ({ file }) => reachedStates(file),
		model: (plan) =>
			expectedEntries(plan).map((e) => (e === null ? null : e.entryNumber)),
		driver: driveLines,
		check: (_plan, observations, expected) => {
			for (let line = 1; line <= expected.length; line++) {
				const actual = lineValue(observations, line);
				const verdict = differs(
					`line ${line}`,
					"entry number",
					actual === undefined
						? "not observed"
						: actual === null
							? null
							: actual.entryNumber,
					expected[line - 1],
				);
				if (verdict) return verdict;
			}
			return pass;
		},
		calibrations: [
			{
				name: "a POST_ID capture counted as a request",
				law: "entry number",
				history: { constructed: "POST_ID capture key" },
				corrupt: (trace, plan) => {
					const second = plan.rendered.requestLines[1];
					return trace.map((o) =>
						o.checkpoint === `line ${second}` && o.value
							? {
									...o,
									value: {
										...(o.value as ExpectedEntry),
										entryNumber: 3,
									},
								}
							: o,
					);
				},
			},
			{
				name: "a comment above request 2 kept in entry 1",
				law: "entry number",
				history: { constructed: "comment between the first two entries" },
				corrupt: (trace, plan) => {
					const comment = plan.rendered.entryStartLines[1] + 1;
					return trace.map((o) =>
						o.checkpoint === `line ${comment}` && o.value
							? {
									...o,
									value: {
										...(o.value as ExpectedEntry),
										entryNumber: 1,
									},
								}
							: o,
					);
				},
			},
		],
	});

	oracleProperty({
		id: "hurl-entry: entry range",
		owns: ["src/hurl-entry.ts#findEntryAtLine"],
		law: {
			statement:
				"For every Hurl file with at least one request and every line from 1 to its last line, findEntryAtLine(content, line) has startLine at that entry's request line and endLine at the line before the next entry's span, or at the file's last line for the last entry.",
			authority: `${HURL_GRAMMAR}. ${DECISION}`,
			limits:
				'Lines are counted by splitting on "\\n", so a trailing newline adds an empty last line. Same grammar limits as the entry number law.',
		},
		histories,
		resolve,
		reached: ({ file }) => reachedStates(file),
		model: (plan) =>
			expectedEntries(plan).map(
				(e) => e && { startLine: e.startLine, endLine: e.endLine },
			),
		driver: driveLines,
		check: (_plan, observations, expected) => {
			for (let line = 1; line <= expected.length; line++) {
				const actual = lineValue(observations, line);
				const verdict = differs(
					`line ${line}`,
					"entry range",
					actual === undefined
						? "not observed"
						: actual && {
								startLine: actual.startLine,
								endLine: actual.endLine,
							},
					expected[line - 1],
				);
				if (verdict) return verdict;
			}
			return pass;
		},
		calibrations: [
			{
				name: "the last entry ends one line early",
				law: "entry range",
				history: { constructed: "CRLF line endings" },
				corrupt: (trace, plan) =>
					trace.map((o) =>
						o.checkpoint === `line ${plan.rendered.lineCount}` && o.value
							? {
									...o,
									value: {
										...(o.value as ExpectedEntry),
										endLine: plan.rendered.lineCount - 1,
									},
								}
							: o,
					),
			},
		],
	});

	oracleProperty({
		id: "hurl-entry: run lenses",
		owns: [
			"src/hurl-code-lens-provider.ts#HurlCodeLensProvider.provideCodeLenses",
		],
		law: {
			statement:
				'For every Hurl file, the code lens provider shows "▶ Run" (command vscode-hurl-runner.runHurl) on exactly the request lines, each with that 1-based line number as its argument, and "▶▶ Run to end" (command vscode-hurl-runner.runHurlToEnd) on every request line but the last; providing the lenses does not throw.',
			authority: `README.md commands "Hurl Runner: Run at entry" and "Hurl Runner: Run to End"; ${HURL_GRAMMAR}. ${DECISION}`,
			limits:
				'Only the "▶ Run" and "▶▶ Run to end" lenses; the lens set law checks the others. Same grammar limits as the entry number law.',
		},
		histories,
		resolve,
		reached: ({ file }) => reachedStates(file),
		// Lens order in the list is free: VS Code places lenses by range.
		model: ({ rendered }) =>
			rendered.requestLines
				.flatMap((line, i) => [
					{
						title: "▶ Run",
						command: "vscode-hurl-runner.runHurl",
						line,
						args: [line],
					},
					...(i + 1 < rendered.requestLines.length
						? [
								{
									title: "▶▶ Run to end",
									command: "vscode-hurl-runner.runHurlToEnd",
									line,
									args: [line],
								},
							]
						: []),
				])
				.sort(byLineAndTitle),
		// The driver records a thrown error as the observation, so a provider
		// that crashes fails the law instead of the test harness.
		driver: async ({ rendered }, observe) => {
			const provider = new HurlCodeLensProvider(() => undefined);
			try {
				const lenses = await provider.provideCodeLenses(
					{ getText: () => rendered.content } as never,
					{} as never,
				);
				observe(
					"run lenses",
					lenses
						.filter((l) => l.command?.title?.startsWith("▶"))
						.map((l) => ({
							title: l.command?.title,
							command: l.command?.command,
							line: l.range.start.line + 1,
							args: l.command?.arguments ?? [],
						}))
						.sort(byLineAndTitle),
				);
			} catch (error) {
				observe("run lenses", `threw ${String(error)}`);
			} finally {
				provider.dispose();
			}
		},
		check: (_plan, observations, expected) =>
			differs(
				"run lenses",
				"run lenses",
				observations.find((o) => o.checkpoint === "run lenses")?.value,
				expected,
			) ?? pass,
		calibrations: [
			{
				name: "a Run lens on a POST_ID capture",
				law: "run lenses",
				history: { constructed: "POST_ID capture key" },
				corrupt: (trace, plan) => {
					const line =
						plan.rendered.content
							.split("\n")
							.findIndex((l) => l.startsWith("POST_ID:")) + 1;
					return trace.map((o) =>
						o.checkpoint === "run lenses"
							? {
									...o,
									value: [
										...(o.value as { line: number; title: string }[]),
										{
											title: "▶ Run",
											command: "vscode-hurl-runner.runHurl",
											line,
											args: [line],
										},
									].sort(byLineAndTitle),
								}
							: o,
					);
				},
			},
		],
	});

	// The selected environment file, or none. The name is what the lens shows;
	// the directory varies so the label cannot be the whole path.
	const envFile = fc.option(
		fc.record({
			dir: fc.constantFrom("/w", "/w/api", "/home/me/my project"),
			name: fc.constantFrom(".env", "dev.env", ".env.local", "staging env.env"),
		}),
		{ nil: null },
	);
	type LensHistory = {
		file: HurlFile;
		env: { dir: string; name: string } | null;
	};
	const lensResolve = (h: LensHistory) => ({ ...h, ...resolve(h.file) });
	const selectedEnv = { dir: "/w/api", name: "dev.env" } as const;

	oracleProperty({
		id: "hurl-entry: lens set",
		owns: [
			"src/hurl-code-lens-provider.ts#HurlCodeLensProvider.provideCodeLenses",
		],
		law: {
			statement:
				'For every Hurl file and every selected environment file or none, each request line gets exactly these lenses: "▶ Run" (runHurl, argument: the 1-based line, tooltip "Run this Hurl entry"); "▶▶ Run to end" (runHurlToEnd, same argument, tooltip "Run from this entry to the end of the file") on all but the last request line; "📝 Manage variables" (manageInlineVariables, no argument, tooltip "Manage inline variables for this entry"); and "$(file) <name of the selected env file>" or "$(file) No Env" (selectEnvFile, no argument, tooltip "Select global environment file"). No other line gets a lens.',
			authority: `${LENS_DECISION} README.md commands "Manage Inline Variables" and "Select Environment File". ${DECISION}`,
			limits:
				"Environment file paths use / separators. Same grammar limits as the entry number law.",
		},
		histories: {
			arbitrary: fc.record({ file: hurlFile, env: envFile }),
			states: ["env file selected", "no env file"],
			runs: 100,
			fixedSeeds: [20261205],
			constructed: [
				{
					name: "env file selected",
					enters: ["env file selected"],
					build: (h: LensHistory): LensHistory => ({
						file: withFirst(h.file, (e) => e),
						env: selectedEnv,
					}),
				},
				{
					name: "no env file",
					enters: ["no env file"],
					build: (h: LensHistory): LensHistory => ({
						file: withFirst(h.file, (e) => e),
						env: null,
					}),
				},
			],
		},
		resolve: lensResolve,
		reached: ({ env, rendered }) =>
			rendered.requestLines.length === 0
				? []
				: [env ? "env file selected" : "no env file"],
		// The env lens shows the file's own name, read from the plan, not
		// computed from the path the provider receives.
		model: ({ env, rendered }) => {
			const envTitle = `$(file) ${env ? env.name : "No Env"}`;
			const last = rendered.requestLines.length - 1;
			return rendered.requestLines
				.flatMap((line, i) => [
					{
						title: "▶ Run",
						command: "vscode-hurl-runner.runHurl",
						tooltip: "Run this Hurl entry",
						line,
						args: [line],
					},
					...(i < last
						? [
								{
									title: "▶▶ Run to end",
									command: "vscode-hurl-runner.runHurlToEnd",
									tooltip: "Run from this entry to the end of the file",
									line,
									args: [line],
								},
							]
						: []),
					{
						title: "📝 Manage variables",
						command: "vscode-hurl-runner.manageInlineVariables",
						tooltip: "Manage inline variables for this entry",
						line,
						args: null,
					},
					{
						title: envTitle,
						command: "vscode-hurl-runner.selectEnvFile",
						tooltip: "Select global environment file",
						line,
						args: null,
					},
				])
				.sort(byLineAndTitle);
		},
		driver: async ({ env, rendered }, observe) => {
			const provider = new HurlCodeLensProvider(() =>
				env ? `${env.dir}/${env.name}` : undefined,
			);
			try {
				const lenses = await provider.provideCodeLenses(
					{ getText: () => rendered.content } as never,
					{} as never,
				);
				observe(
					"lenses",
					lenses
						.map((l) => ({
							title: l.command?.title,
							command: l.command?.command,
							tooltip: l.command?.tooltip,
							line: l.range.start.line + 1,
							args: l.command?.arguments ?? null,
						}))
						.sort(byLineAndTitle),
				);
			} catch (error) {
				observe("lenses", `threw ${String(error)}`);
			} finally {
				provider.dispose();
			}
		},
		check: (_plan, observations, expected) =>
			differs(
				"lenses",
				"lens set",
				observations.find((o) => o.checkpoint === "lenses")?.value,
				expected,
			) ?? pass,
		calibrations: [
			{
				name: "the env lens ignores the selected file",
				law: "lens set",
				history: { constructed: "env file selected" },
				corrupt: (trace) =>
					trace.map((o) =>
						o.checkpoint === "lenses"
							? {
									...o,
									value: (o.value as { title: string; line: number }[])
										.map((l) =>
											l.title.startsWith("$(file)")
												? { ...l, title: "$(file) No Env" }
												: l,
										)
										.sort(byLineAndTitle),
								}
							: o,
					),
			},
		],
	});

	// Any text, including text that is not Hurl, and any number as the line.
	const anyText = fc.oneof(
		fc.string({
			unit: fc.constantFrom(..."GET POST\r\n\t#`:QUERYx1 "),
			maxLength: 40,
		}),
		fc.string({ unit: "binary", maxLength: 40 }),
	);
	const anyLine = fc.oneof(
		fc.integer({ min: -3, max: 12 }),
		fc.integer(),
		fc.double(),
	);

	oracleProperty({
		id: "hurl-entry: no throw",
		owns: ["src/hurl-entry.ts#findEntryAtLine"],
		law: {
			statement:
				"For every string and every number, findEntryAtLine(content, line) returns, without throwing, either null or an entry whose three fields are numbers.",
			authority:
				"The contract returns HurlEntry | null (src/hurl-entry.ts); every command handler calls it without a guard (src/index.ts runHurl, runHurlToEnd, runHurlFromBegin).",
			limits:
				"This law checks the kind of value returned; the other laws check its numbers, for lines 1 to the last line of Hurl files. Strings stop at 40 characters.",
		},
		histories: {
			arbitrary: fc.record({ text: anyText, line: anyLine }),
			states: ["line out of range", "line not an integer"],
			runs: 100,
			fixedSeeds: [20261205],
			constructed: [
				{
					name: "line before the start",
					enters: ["line out of range"],
					build: (h) => ({ ...h, line: -3 }),
				},
				{
					name: "NaN line",
					enters: ["line not an integer"],
					build: (h) => ({ ...h, line: Number.NaN }),
				},
			],
		},
		reached: ({ text, line }) => [
			...(Number.isInteger(line) && line >= 1 && line <= text.split("\n").length
				? []
				: ["line out of range"]),
			...(Number.isInteger(line) ? [] : ["line not an integer"]),
		],
		model: () => "null or entry",
		driver: ({ text, line }, observe) => {
			try {
				const entry = findEntryAtLine(text, line);
				const isEntry =
					entry !== null &&
					[entry.startLine, entry.endLine, entry.entryNumber].every(
						(n) => typeof n === "number",
					);
				observe(
					"call",
					entry === null || isEntry
						? "null or entry"
						: `returned ${String(entry)}`,
				);
			} catch (error) {
				observe("call", `threw ${String(error)}`);
			}
		},
		check: (_plan, observations, expected) =>
			differs(
				"call",
				"no throw",
				observations.find((o) => o.checkpoint === "call")?.value,
				expected,
			) ?? pass,
		calibrations: [
			{
				name: "a thrown TypeError",
				law: "no throw",
				history: { constructed: "NaN line" },
				corrupt: (trace) =>
					trace.map((o) => ({ ...o, value: "threw TypeError: boom" })),
			},
		],
	});
});

function byLineAndTitle(
	a: { line: number; title?: string },
	b: { line: number; title?: string },
) {
	return a.line - b.line || String(a.title).localeCompare(String(b.title));
}
