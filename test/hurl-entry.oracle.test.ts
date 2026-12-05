/*
This oracle owns the promise that the cursor's line in a `.hurl` file names the
same entry that Hurl runs for `--from-entry`/`--to-entry`, checked on every line
through `findEntryAtLine` and on the "▶ Run" lenses of `HurlCodeLensProvider`.
It owns `src/hurl-entry.ts#findEntryAtLine` and the lens provider's
`provideCodeLenses`.

```ts
findEntryAtLine(file, line).entryNumber // → how many request lines Hurl sees at or above `line` (at least 1)
findEntryAtLine(file, line) // → startLine: that request's line; endLine: the line before the next request, or the last line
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
queries are not request lines. Nor is any line inside a body: a ``` multiline
string (opened as a body or after `==`, `!=` or `contains`), an XML document
up to its root's end tag (CDATA and a start tag over two lines included), or
a base64 body up to its `;`. A ``` anywhere else, as in a comment, a header
value or a quoted string, is plain text. The entry span runs from one request
line to the line before the next; the lines above the first request belong to
entry 1, as Hurl's grammar puts them before the first request.

The entry number law: for every Hurl file with at least one request and every
line from 1 to the file's last line, `entryNumber` is the count of request
lines at or above that line, or 1 above the first. The entry range law: for
the same files and lines, `startLine` is that entry's request line and
`endLine` is the line before the next request line, or the file's last line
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
```), requests with common, one-letter and uncommon methods and `HTTP` first,
space or tab separators, indented request lines, trailing comments, keys that
start with a method name, header values with ```, and ```, XML and base64
bodies whose lines start like a request, `[Captures]`, `[Asserts]` with
quoted ``` values and a `body == ```` value, CRLF endings, and an optional
trailing newline. Rendering records each request line, so the model reads
Hurl's answer from the plan; the model fills each line from the span that
holds it, without production's search. `test/oracle-evidence/
check-histories-with-hurlfmt.ts` checks 3,000 rendered files against Hurl's
`hurlfmt` (8.1.0): every one parses, with its requests on exactly the
recorded lines. The drivers record every line, every lens, and any thrown
error; the check compares each with the model.

Limits: Hurl's grammar puts the comment and blank lines above request N
(N > 1) inside entry N, but these laws keep them in entry N − 1, the span
the extension has always used; which one the cursor should name is open.
Line numbers outside 1 to the last line are checked only by the no-throw law.
The grammar has no JSON, GraphQL, oneline, hex, or file bodies, no XML
comments or attributes on one line with text, no sections other than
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
	type HurlFile,
	hurlFile,
	type RenderedHurlFile,
	renderHurlFile,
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
	"Decision by Dung Huynh Duc (GitHub jellydn), 2026-12-05: a request method is any [A-Z]+ word, as Hurl's grammar says, and the lines above the first request belong to entry 1.";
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

// The nine methods hurl.dev/docs/request.html calls usual; any other is the
// "other method" its note allows.
const USUAL_METHODS = new Set([
	"GET",
	"HEAD",
	"POST",
	"PUT",
	"DELETE",
	"CONNECT",
	"OPTIONS",
	"TRACE",
	"PATCH",
]);

type Entry = HurlFile["entries"][number];
const FENCE = "```";
const verbLed = (l: { verb: string; text: string }) =>
	l.verb !== "" && l.text.trim() !== "";
const bodyText = (e: Entry) =>
	e.body && e.body.kind !== "base64" ? e.body.lines : [];

// Reach is read off the plan: which parts of the grammar this file has.
function reachedStates({ file }: Plan): string[] {
	const states: string[] = [];
	const entries = file.entries;
	const keys = entries.flatMap((e) => [
		...e.headers.map((h) => h.key),
		...(e.response?.captures ?? []),
	]);
	const asserts = entries.flatMap((e) => e.response?.asserts ?? []);
	const comments = [...file.prelude, ...entries.flatMap((e) => e.after)].filter(
		(f) => f.comment,
	);
	const add = (state: string, entered: boolean) => {
		if (entered) states.push(state);
	};
	add("no requests", entries.length === 0);
	add(
		"lines above first request",
		entries.length > 0 && file.prelude.length > 0,
	);
	add(
		"other method",
		entries.some((e) => !USUAL_METHODS.has(e.method.name + e.method.more)),
	);
	add("HTTP method", entries.length > 0 && file.httpFirst);
	add(
		"indented request",
		entries.some((e) => e.indent !== ""),
	);
	add(
		"tab separator",
		entries.some((e) => e.sep.includes("\t")),
	);
	add(
		"method-led header key",
		entries.some((e) => e.headers.some((h) => h.key.prefix !== "")),
	);
	add(
		"method-led capture key",
		entries.some((e) => e.response?.captures.some((c) => c.prefix !== "")),
	);
	add(
		"capitals key with space before colon",
		keys.some((k) => k.spaceBeforeColon && /^[A-Z]+$/.test(k.prefix + k.rest)),
	);
	add(
		"method-led body line",
		entries.some(
			(e) => e.body?.kind === "multiline" && e.body.lines.some(verbLed),
		),
	);
	add(
		"method-led line in xml body",
		entries.some((e) => e.body?.kind === "xml" && bodyText(e).some(verbLed)),
	);
	add(
		"base64 line like a request",
		entries.some(
			(e) =>
				e.body?.kind === "base64" &&
				file.eol === "\n" &&
				e.body.lines.some((l) => l.length > 1 && l[0] !== "R0VU"),
		),
	);
	add("crlf", file.eol === "\r\n" && entries.length > 0);
	add(
		"lowercase assert line",
		asserts.some((a) => a.query !== "multiline"),
	);
	add(
		"method-led line in assert value",
		asserts.some((a) => a.query === "multiline" && a.lines.some(verbLed)),
	);
	add(
		"fence outside a multiline",
		comments.some((f) => f.text.includes(FENCE)) ||
			entries.some(
				(e) =>
					e.trailing.includes(FENCE) ||
					e.headers.some((h) => h.value.includes(FENCE)),
			) ||
			asserts.some((a) => a.query.includes(FENCE)),
	);
	return states;
}

const STATES = [
	"no requests",
	"lines above first request",
	"other method",
	"HTTP method",
	"indented request",
	"tab separator",
	"method-led header key",
	"method-led capture key",
	"capitals key with space before colon",
	"method-led body line",
	"method-led line in xml body",
	"base64 line like a request",
	"crlf",
	"lowercase assert line",
	"method-led line in assert value",
	"fence outside a multiline",
];

// Each constructed history keeps the generated file and adds the one part its
// state needs, with at least two requests so a miscounted line shifts a later
// entry. Every value it writes is one the arbitrary can generate.
const request = (name: Entry["method"]["name"], path: string): Entry => ({
	indent: "",
	method: { name, more: "" },
	sep: " ",
	path,
	trailing: "",
	headers: [],
	body: null,
	response: null,
	after: [{ comment: false, text: "" }],
});
const atLeastTwo = (file: HurlFile): Entry[] => {
	const entries = [...file.entries];
	while (entries.length < 2) entries.push(request("GET", "b"));
	return entries;
};
const withFirst = (file: HurlFile, change: (e: Entry) => Entry): HurlFile => {
	const [first, ...rest] = atLeastTwo(file);
	return { ...file, entries: [change(first), ...rest] };
};
const methodKey = {
	prefix: "POST",
	rest: "_ID",
	spaceBeforeColon: false,
} as const;
const deleteLine = (): { verb: "DELETE"; text: string }[] => [
	{ verb: "DELETE", text: "FROM users;" },
];

const constructed = [
	{
		name: "no requests",
		enters: ["no requests"],
		build: (f: HurlFile): HurlFile => ({ ...f, entries: [] }),
	},
	{
		name: "comment above the first request",
		enters: ["lines above first request"],
		build: (f: HurlFile): HurlFile => ({
			...withFirst(f, (e) => e),
			prelude: [
				{ comment: true, text: "setup" },
				{ comment: false, text: "" },
			],
		}),
	},
	{
		name: "QUERY request first",
		enters: ["other method"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({ ...e, method: { name: "QUERY", more: "" } })),
	},
	{
		name: "HTTP request first",
		enters: ["HTTP method"],
		build: (f: HurlFile): HurlFile => ({
			...withFirst(f, (e) => e),
			httpFirst: true,
		}),
	},
	{
		name: "indented request first",
		enters: ["indented request"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({ ...e, indent: "  " })),
	},
	{
		name: "tab after the method and in the status line",
		enters: ["tab separator"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				sep: "\t",
				response: { status: 200, captures: [], asserts: [] },
			})),
	},
	{
		name: "POST_ID header key",
		enters: ["method-led header key"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				headers: [{ key: methodKey, value: "1" }],
			})),
	},
	{
		name: "POST_ID capture key",
		enters: ["method-led capture key"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				response: { status: 201, captures: [methodKey], asserts: [] },
			})),
	},
	{
		name: "GETA : 1 header",
		enters: ["capitals key with space before colon", "method-led header key"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				headers: [
					{
						key: { prefix: "GET", rest: "A", spaceBeforeColon: true },
						value: "1",
					},
				],
			})),
	},
	{
		name: "DELETE line in a body",
		enters: ["method-led body line"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				body: { kind: "multiline", lang: "", lines: deleteLine() },
			})),
	},
	{
		name: "DELETE line in an XML body",
		enters: ["method-led line in xml body"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				body: {
					kind: "xml",
					prolog: true,
					splitTag: true,
					child: "after",
					cdata: "none",
					lines: deleteLine(),
				},
			})),
	},
	{
		name: "DELETE line in XML CDATA",
		enters: ["method-led line in xml body"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				body: {
					kind: "xml",
					prolog: false,
					splitTag: false,
					child: "before",
					cdata: "closes with root",
					lines: deleteLine(),
				},
			})),
	},
	{
		name: "QUJD REVG base64 line",
		enters: ["base64 line like a request"],
		build: (f: HurlFile): HurlFile => ({
			...withFirst(f, (e) => ({
				...e,
				body: { kind: "base64", lines: [["QUJD", "REVG"], ["UE9T"]] },
			})),
			eol: "\n",
		}),
	},
	{
		name: "CRLF line endings",
		enters: ["crlf"],
		build: (f: HurlFile): HurlFile => ({
			...withFirst(f, (e) => e),
			eol: "\r\n",
		}),
	},
	{
		name: "jsonpath assert",
		enters: ["lowercase assert line"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				response: {
					status: 200,
					captures: [],
					asserts: [{ query: 'jsonpath "$.id" exists', lines: [] }],
				},
			})),
	},
	{
		name: "DELETE line in an assert's multiline value",
		enters: ["method-led line in assert value"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				response: {
					status: 200,
					captures: [],
					asserts: [{ query: "multiline", lines: deleteLine() }],
				},
			})),
	},
	{
		name: "``` in a comment",
		enters: ["fence outside a multiline"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				after: [{ comment: true, text: "see ``` x" }],
			})),
	},
	{
		name: "``` in a header value",
		enters: ["fence outside a multiline", "method-led header key"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				headers: [{ key: methodKey, value: "```" }],
			})),
	},
	{
		name: "``` in a quoted assert value",
		enters: ["fence outside a multiline", "lowercase assert line"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				response: {
					status: 200,
					captures: [],
					asserts: [{ query: 'body contains "```"', lines: [] }],
				},
			})),
	},
	{
		name: "``` in a comment after the request line",
		enters: ["fence outside a multiline"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({ ...e, trailing: " # see ``` docs" })),
	},
];

const file = (entries: Entry[]): HurlFile => ({
	eol: "\n",
	prelude: [],
	entries,
	httpFirst: false,
	trailingNewline: true,
});

// Regressions shown end to end against Hurl 8.1.0. With the cursor on the
// last GET, Hurl was sent PURGE /c; with POST_ID set, DELETE /a/7. A ``` in
// a comment once hid every request after it.
const fixed = [
	{
		name: "PURGE runs instead of the GET below it",
		history: file([
			request("GET", "a"),
			request("PURGE", "c"),
			request("GET", "b"),
		]),
	},
	{
		name: "DELETE runs instead of the GET after a POST_ID capture",
		history: file([
			{
				...request("POST", "a"),
				response: { status: 201, captures: [methodKey], asserts: [] },
			},
			request("GET", "a"),
			request("DELETE", "a"),
		]),
	},
	{
		name: "a ``` comment hides the requests after it",
		history: file([
			{
				...request("GET", "a"),
				after: [{ comment: true, text: "wrap ``` x" }],
			},
			request("GET", "b"),
			request("GET", "c"),
		]),
	},
];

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

// The model: each line's entry, from the request lines the plan records. The
// entry is the last request line at or above the line, or the first request
// for the lines above it; it ends one line before the next request line.
// It builds the spans first, then fills each line from the span that holds it:
// the first span also reaches up to line 1.
function expectedEntries({ rendered }: Plan): (ExpectedEntry | null)[] {
	const { requestLines, lineCount } = rendered;
	const byLine: (ExpectedEntry | null)[] = Array(lineCount).fill(null);
	requestLines.forEach((startLine, i) => {
		const endLine = (requestLines[i + 1] ?? lineCount + 1) - 1;
		const from = i === 0 ? 1 : startLine;
		for (let line = from; line <= endLine; line++)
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
				"For every Hurl file with at least one request and every line from 1 to its last line, findEntryAtLine(content, line).entryNumber is the number of request lines at or above that line, or 1 above the first request; for a file with no request it is null.",
			authority: `${HURL_GRAMMAR}; README.md "Execute single entries"; the number goes to hurl --from-entry/--to-entry (src/index.ts runHurl). ${DECISION}`,
			limits:
				"Only lines 1 to the last line. Files from the grammar in hurl-file-histories.ts: no JSON, GraphQL, oneline, hex, or file bodies, and no sections other than [Captures] and [Asserts].",
		},
		histories,
		resolve,
		reached: (plan) => reachedStates(plan),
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
		],
	});

	oracleProperty({
		id: "hurl-entry: entry range",
		owns: ["src/hurl-entry.ts#findEntryAtLine"],
		law: {
			statement:
				"For every Hurl file with at least one request and every line from 1 to its last line, findEntryAtLine(content, line) has startLine at that entry's request line and endLine at the line before the next request line, or at the file's last line for the last entry.",
			authority: `${HURL_GRAMMAR}. ${DECISION}`,
			limits:
				'Lines are counted by splitting on "\\n", so a trailing newline adds an empty last line. The Hurl grammar puts the comment and blank lines above request N (N > 1) in entry N; this law keeps them in entry N - 1, which is open. Same grammar limits as the entry number law.',
		},
		histories,
		resolve,
		reached: (plan) => reachedStates(plan),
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
		reached: (plan) => reachedStates(plan),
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
