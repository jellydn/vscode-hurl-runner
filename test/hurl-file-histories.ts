// The history grammar for the entry-lookup oracle: Hurl files built from the
// parts of Hurl's grammar (hurl.dev/docs/grammar.html), each rendered with the
// lines where its requests start, with the states the laws need and the
// constructed and fixed histories that enter them. It registers no tests, so
// a probe can import it to check the rendered files against Hurl's parser.
import fc from "fast-check";

// Hurl's `method` is `[A-Z]+` (hurl.dev/docs/request.html: "Other methods can
// be used like QUERY with the constraint of using only uppercase chars").
// The common names come first, so other lines can start with them too. `A`
// is the shortest method; `HTTP` is the file-level `httpFirst` choice, since
// Hurl reads `HTTP url` after a request as a broken status line.
const METHOD_NAMES = [
	"GET",
	"POST",
	"PUT",
	"DELETE",
	"PATCH",
	"HEAD",
	"OPTIONS",
	"TRACE",
	"CONNECT",
	"PROPFIND",
	"MKCOL",
	"COPY",
	"MOVE",
	"LOCK",
	"UPDATE",
	"LABEL",
	"MERGE",
	"QUERY",
	"PURGE",
	"SEARCH",
	"LINK",
	"A",
] as const;

const upper = fc.constantFrom(..."ABCDEFGHIJKLMNOPQRSTUVWXYZ");
const keyChar = fc.constantFrom(
	..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-",
);
const textChar = fc.constantFrom(
	..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 ;,.()_-/=*",
);

// Comments may hold a ``` fence: Hurl opens a multiline string only in a
// body or after a predicate, so a fence in a comment is plain text.
const commentChar = fc.constantFrom(
	..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 ;,.()_-/=*`",
);
// Base64 chunks of four characters; `QUJD REVG` starts like `METHOD url`.
const BASE64_CHUNKS = ["QUJD", "REVG", "R0VU", "UE9T"] as const;

/** A request method: a common name, then up to three more capitals. */
const method = fc.record({
	name: fc.constantFrom(...METHOD_NAMES),
	more: fc.string({ unit: upper, maxLength: 3 }),
});

/** A header or capture key, often starting with a method name, as `POST_ID`. */
const key = fc.record({
	prefix: fc.constantFrom("", ...METHOD_NAMES),
	rest: fc.string({ unit: keyChar, minLength: 1, maxLength: 6 }),
	spaceBeforeColon: fc.boolean(),
});

/** A line of free text, often starting with a method name and a space. */
const textLine = fc.record({
	verb: fc.constantFrom("", ...METHOD_NAMES),
	text: fc.string({ unit: textChar, maxLength: 16 }),
});

/** A comment or blank line, which Hurl allows before and between entries. */
const filler = fc.record({
	comment: fc.boolean(),
	text: fc.string({ unit: commentChar, maxLength: 12 }),
});

/**
 * A header: a key and a value, which may hold a ``` fence as plain text. A
 * comment or blank line may come above it (Hurl's `header = lt* key-value lt`),
 * and then it stays in the header's entry.
 */
const header = fc.record({
	above: fc.option(filler, { nil: null }),
	key,
	// `a == ```` reads like an assert, but a header value never opens a string.
	value: fc.constantFrom("1", "```", "a``` b", "a == ```"),
});

/**
 * An assert: a lowercase query and a predicate (`jsonpath "$.id" exists`,
 * with a ``` only inside a quoted string), a ``` multiline value after a
 * predicate that takes one (`lead`, whose query may quote a `#`), or a
 * base64 value after a predicate (`bytesOp`) whose chunks run over lines.
 */
const assertion = fc.record({
	query: fc.constantFrom(
		'jsonpath "$.id" exists',
		"status == 200",
		'header "X-Token" exists',
		'body contains "GET x"',
		'body contains "```"',
		'jsonpath "$.a == ```" exists',
		"status == 200 # or == ```",
		"multiline",
		"base64",
	),
	lead: fc.constantFrom(
		"body ==",
		"body !=",
		"body contains",
		"body includes",
		"body not ==",
		'header "X#a" ==',
	),
	lines: fc.array(textLine, { maxLength: 2 }),
	bytesOp: fc.constantFrom("==", "!=", "startsWith", "endsWith"),
	chunks: fc.array(
		fc.array(fc.constantFrom(...BASE64_CHUNKS), { minLength: 1, maxLength: 3 }),
		{ minLength: 1, maxLength: 2 },
	),
});

/**
 * A request body: a ``` multiline string, an XML document whose text lines
 * may start like `METHOD url` (optionally inside CDATA, and with a start tag
 * that spans two lines), or a base64 body
 * whose chunks run over several lines up to its `;`.
 */
const body = fc.oneof(
	fc.record({
		kind: fc.constant("multiline"),
		lang: fc.constantFrom("", "raw"),
		lines: fc.array(textLine, { maxLength: 3 }),
		// The fence may close after text, even text that starts like a comment.
		close: fc.constantFrom("```", "# x```"),
	}),
	fc.record({
		kind: fc.constant("xml"),
		prolog: fc.boolean(),
		splitTag: fc.boolean(),
		child: fc.constantFrom("before", "after"),
		cdata: fc.constantFrom("none", "own lines", "closes with root"),
		// A comment over lines may hold markup and a line like a request.
		comment: fc.boolean(),
		// A quoted `>` in the root's attributes does not end its tag.
		attr: fc.constantFrom("", ' a=">"', " a='>'"),
		selfClosing: fc.boolean(),
		lines: fc.array(textLine, { maxLength: 3 }),
	}),
	fc.record({
		kind: fc.constant("base64"),
		lines: fc.array(
			fc.array(fc.constantFrom(...BASE64_CHUNKS), {
				minLength: 1,
				maxLength: 3,
			}),
			{ minLength: 1, maxLength: 3 },
		),
	}),
);

const entry = fc.record({
	indent: fc.constantFrom("", "  ", "\t"),
	method,
	// Hurl's `sp` between the method and the URL, and in `HTTP <status>`.
	sep: fc.constantFrom(" ", "\t", "  "),
	path: fc.string({ unit: fc.constantFrom(..."abcxyz019"), maxLength: 6 }),
	trailing: fc.constantFrom("", " # note", " # see ``` docs"),
	headers: fc.array(header, { maxLength: 2 }),
	body: fc.option(body, { nil: null }),
	response: fc.option(
		fc.record({
			status: fc.constantFrom(200, 201, 404),
			captures: fc.array(key, { maxLength: 2 }),
			asserts: fc.array(assertion, { maxLength: 2 }),
		}),
		{ nil: null },
	),
	after: fc.array(filler, { maxLength: 2 }),
});

export const hurlFile = fc.record({
	eol: fc.constantFrom("\n", "\r\n"),
	prelude: fc.array(filler, { maxLength: 2 }),
	entries: fc.array(entry, { maxLength: 4 }),
	httpFirst: fc.boolean(),
	trailingNewline: fc.boolean(),
});

export type HurlFile =
	typeof hurlFile extends fc.Arbitrary<infer T> ? T : never;
type Key = HurlFile["entries"][number]["headers"][number]["key"];
type Entry = HurlFile["entries"][number];
type Body = NonNullable<Entry["body"]>;
type Filler = HurlFile["prelude"][number];
type Assertion = NonNullable<Entry["response"]>["asserts"][number];

/** The file's text, its line count as an editor counts lines, and where each request starts. */
export interface RenderedHurlFile {
	content: string;
	lineCount: number;
	/** The 1-based line of each request's method, in file order. */
	requestLines: number[];
	/**
	 * The 1-based first line of each entry as Hurl's grammar spans it: line 1
	 * for the first, and the line after the previous entry's last content line
	 * for the others, so the comment and blank lines above a request are its own.
	 */
	entryStartLines: number[];
}

const keyValue = (k: Key, value: string) =>
	`${k.prefix}${k.rest}${k.spaceBeforeColon ? " " : ""}: ${value}`;
const fillerLine = (f: Filler) => (f.comment ? `# ${f.text}` : "");
const textLineText = (l: { verb: string; text: string }) =>
	l.verb ? `${l.verb} ${l.text}` : l.text;

function bodyLines(b: Body, eol: string): string[] {
	switch (b.kind) {
		case "multiline":
			return [`\`\`\`${b.lang}`, ...b.lines.map(textLineText), b.close];
		case "xml": {
			const text = b.lines.map(textLineText);
			// CDATA may hold markup such as `</note>`, which is only text there.
			const content =
				b.cdata === "none" ? text : ["<![CDATA[", "x </note>", ...text];
			const end =
				b.cdata === "own lines"
					? ["]]>", "</note>"]
					: b.cdata === "closes with root"
						? ["]]></note>"]
						: ["</note>"];
			const prolog = b.prolog ? ['<?xml version="1.0"?>'] : [];
			if (b.selfClosing) return [...prolog, `<note${b.attr}/>`];
			return [
				...prolog,
				...(b.splitTag ? [`<note${b.attr}`, '  id="1">'] : [`<note${b.attr}>`]),
				...(b.comment ? ["<!-- <c>", "GET http://x/ <d>", "-->"] : []),
				...(b.child === "before" ? ["  <b/>"] : []),
				...content,
				...(b.child === "after" ? ["  <b/>"] : []),
				...end,
			];
		}
		// Hurl 8.1.0 rejects a CR inside base64, so CRLF files keep it on one line.
		case "base64":
			return eol === "\r\n"
				? [`base64, ${b.lines.flat().join(" ")};`]
				: [
						"base64,",
						...b.lines.map(
							(chunks, i) =>
								chunks.join(" ") + (i === b.lines.length - 1 ? ";" : ""),
						),
					];
	}
}

function assertLines(a: Assertion, eol: string): string[] {
	switch (a.query) {
		case "multiline":
			return [`${a.lead} \`\`\``, ...a.lines.map(textLineText), "```"];
		// Hurl 8.1.0 rejects a CR inside base64, so CRLF files keep it on one line.
		case "base64":
			return eol === "\r\n"
				? [`body ${a.bytesOp} base64, ${a.chunks.flat().join(" ")};`]
				: [
						`body ${a.bytesOp} base64,`,
						...a.chunks.map(
							(c, i) => c.join(" ") + (i === a.chunks.length - 1 ? ";" : ""),
						),
					];
		default:
			return [a.query];
	}
}

export function renderHurlFile(file: HurlFile): RenderedHurlFile {
	const lines: string[] = [];
	const requestLines: number[] = [];
	const entryStartLines: number[] = [];
	lines.push(...file.prelude.map(fillerLine));
	for (const [i, e] of file.entries.entries()) {
		// Entry i starts on the first line after entry i - 1's last content
		// line: its trailing fillers, or this request line when it has none.
		entryStartLines.push(
			i === 0 ? 1 : lines.length - file.entries[i - 1].after.length + 1,
		);
		const method =
			i === 0 && file.httpFirst ? "HTTP" : e.method.name + e.method.more;
		lines.push(
			`${e.indent}${method}${e.sep}http://localhost/${e.path}${e.trailing}`,
		);
		requestLines.push(lines.length);
		for (const h of e.headers) {
			if (h.above) lines.push(fillerLine(h.above));
			lines.push(keyValue(h.key, h.value));
		}
		if (e.body) lines.push(...bodyLines(e.body, file.eol));
		if (e.response) {
			lines.push(`HTTP${e.sep}${e.response.status}`);
			if (e.response.captures.length > 0) {
				lines.push("[Captures]");
				lines.push(
					...e.response.captures.map((c) => keyValue(c, 'jsonpath "$.id"')),
				);
			}
			if (e.response.asserts.length > 0) {
				lines.push("[Asserts]");
				for (const a of e.response.asserts)
					lines.push(...assertLines(a, file.eol));
			}
		}
		lines.push(...e.after.map(fillerLine));
	}
	const content = lines.join(file.eol) + (file.trailingNewline ? file.eol : "");
	return {
		content,
		// An empty text is still one (empty) line.
		lineCount: Math.max(lines.length, 1) + (file.trailingNewline ? 1 : 0),
		requestLines,
		entryStartLines,
	};
}

// The states the entry-lookup laws need, and the histories that enter them.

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

const FENCE = "```";
const verbLed = (l: { verb: string; text: string }) =>
	l.verb !== "" && l.text.trim() !== "";
const bodyText = (e: Entry) =>
	e.body && e.body.kind !== "base64" ? e.body.lines : [];

// Reach is read off the file: which parts of the grammar it has.
export function reachedStates(file: HurlFile): string[] {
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
		"comment between entries",
		entries.slice(0, -1).some((e) => e.after.some((f) => f.comment)),
	);
	add(
		"body closes on a line like a comment",
		entries.some((e) => e.body?.kind === "multiline" && e.body.close !== FENCE),
	);
	add(
		"comment inside an entry",
		entries.some((e) => e.headers.some((h) => h.above?.comment)),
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
		asserts.some((a) => a.query !== "multiline" && a.query !== "base64"),
	);
	add(
		"fence-like header value",
		entries.some((e) => e.headers.some((h) => h.value.includes("== ```"))),
	);
	add(
		"fence after another predicate",
		asserts.some((a) => a.query === "multiline" && a.lead !== "body =="),
	);
	add(
		"quoted # before a fence",
		asserts.some((a) => a.query === "multiline" && a.lead.includes("#")),
	);
	add(
		"quoted predicate fence",
		asserts.some(
			(a) => a.query.startsWith("jsonpath") && a.query.includes(FENCE),
		),
	);
	add(
		"fence in an assert comment",
		asserts.some(
			(a) => a.query.startsWith("status") && a.query.includes(FENCE),
		),
	);
	add(
		"base64 assert over lines",
		file.eol === "\n" &&
			asserts.some((a) => a.query === "base64" && a.chunks.length > 1),
	);
	const xml = entries.flatMap((e) => (e.body?.kind === "xml" ? [e.body] : []));
	add(
		"xml comment over lines",
		xml.some((b) => b.comment && !b.selfClosing),
	);
	add(
		"quoted > in xml tag",
		xml.some((b) => b.attr !== ""),
	);
	add(
		"self-closing xml root",
		xml.some((b) => b.selfClosing),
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

export const STATES = [
	"no requests",
	"lines above first request",
	"comment between entries",
	"comment inside an entry",
	"body closes on a line like a comment",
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
	"fence-like header value",
	"fence after another predicate",
	"quoted # before a fence",
	"quoted predicate fence",
	"fence in an assert comment",
	"base64 assert over lines",
	"xml comment over lines",
	"quoted > in xml tag",
	"self-closing xml root",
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
export const withFirst = (
	file: HurlFile,
	change: (e: Entry) => Entry,
): HurlFile => {
	const [first, ...rest] = atLeastTwo(file);
	return { ...file, entries: [change(first), ...rest] };
};
export const methodKey = {
	prefix: "POST",
	rest: "_ID",
	spaceBeforeColon: false,
} as const;
const assert = (query: Assertion["query"]): Assertion => ({
	query,
	lead: "body ==",
	lines: [],
	bytesOp: "==",
	chunks: [["QUJD"]],
});
const plainXml = { comment: false, attr: "", selfClosing: false } as const;
const xmlBody = (change: Partial<Extract<Body, { kind: "xml" }>>): Body => ({
	kind: "xml",
	prolog: false,
	splitTag: false,
	child: "after",
	cdata: "none",
	...plainXml,
	lines: [],
	...change,
});
const withAssert = (f: HurlFile, a: Assertion): HurlFile =>
	withFirst(f, (e) => ({
		...e,
		response: { status: 200, captures: [], asserts: [a] },
	}));
const deleteLine = (): { verb: "DELETE"; text: string }[] => [
	{ verb: "DELETE", text: "FROM users;" },
];

export const constructed = [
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
		name: "comment between the first two entries",
		enters: ["comment between entries"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				after: [
					{ comment: false, text: "" },
					{ comment: true, text: "next" },
				],
			})),
	},
	{
		name: "comment above a header",
		enters: ["comment inside an entry", "method-led header key"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				headers: [
					{
						above: { comment: true, text: "token" },
						key: methodKey,
						value: "1",
					},
				],
			})),
	},
	{
		name: "a == ``` header value",
		enters: ["fence-like header value", "fence outside a multiline"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				headers: [
					{
						above: null,
						key: { prefix: "", rest: "X-Test", spaceBeforeColon: false },
						value: "a == ```",
					},
				],
			})),
	},
	{
		name: "body includes ``` assert",
		enters: [
			"fence after another predicate",
			"method-led line in assert value",
		],
		build: (f: HurlFile): HurlFile =>
			withAssert(f, {
				...assert("multiline"),
				lead: "body includes",
				lines: deleteLine(),
			}),
	},
	{
		name: 'header "X#a" == ``` assert',
		enters: ["quoted # before a fence", "fence after another predicate"],
		build: (f: HurlFile): HurlFile =>
			withAssert(f, {
				...assert("multiline"),
				lead: 'header "X#a" ==',
				lines: deleteLine(),
			}),
	},
	{
		name: "``` quoted in a jsonpath assert",
		enters: ["quoted predicate fence", "fence outside a multiline"],
		build: (f: HurlFile): HurlFile =>
			withAssert(f, assert('jsonpath "$.a == ```" exists')),
	},
	{
		name: "== ``` in an assert's comment",
		enters: ["fence in an assert comment", "fence outside a multiline"],
		build: (f: HurlFile): HurlFile =>
			withAssert(f, assert("status == 200 # or == ```")),
	},
	{
		name: "body startsWith base64 over lines",
		enters: ["base64 assert over lines"],
		build: (f: HurlFile): HurlFile => ({
			...withAssert(f, {
				...assert("base64"),
				bytesOp: "startsWith",
				chunks: [["QUJD", "REVG"], ["UE9T"]],
			}),
			eol: "\n",
		}),
	},
	{
		name: "XML comment over lines",
		enters: ["xml comment over lines"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({ ...e, body: xmlBody({ comment: true }) })),
	},
	{
		name: "quoted > in an XML start tag",
		enters: ["quoted > in xml tag"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				body: xmlBody({ attr: ' a=">"', splitTag: true }),
			})),
	},
	{
		name: "self-closing XML root with a quoted >",
		enters: ["self-closing xml root", "quoted > in xml tag"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				body: xmlBody({ attr: " a='>'", selfClosing: true }),
			})),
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
				headers: [{ above: null, key: methodKey, value: "1" }],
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
						above: null,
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
				body: {
					kind: "multiline",
					lang: "",
					lines: deleteLine(),
					close: FENCE,
				},
			})),
	},
	{
		name: "body closing on # x```",
		enters: ["body closes on a line like a comment"],
		build: (f: HurlFile): HurlFile =>
			withFirst(f, (e) => ({
				...e,
				body: { kind: "multiline", lang: "", lines: [], close: "# x```" },
				after: [{ comment: false, text: "" }],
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
					...plainXml,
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
					...plainXml,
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
					asserts: [assert('jsonpath "$.id" exists')],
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
					asserts: [{ ...assert("multiline"), lines: deleteLine() }],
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
				headers: [{ above: null, key: methodKey, value: "```" }],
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
					asserts: [assert('body contains "```"')],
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
export const fixed = [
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
