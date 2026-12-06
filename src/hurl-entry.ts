export interface HurlEntry {
	startLine: number;
	endLine: number;
	entryNumber: number;
}

// A request starts with `method sp url`, where Hurl's method is any `[A-Z]+`
// (hurl.dev/docs/grammar.html). A key such as `POST_ID:` or `GETA : 1` has no
// value after a capitals-only word and a space, and `HTTP 200` or `HTTP *` is
// a status line, though `HTTP http://…` is a request.
const REQUEST_LINE =
	/^\s*(?!HTTP[ \t]+(?:\d+|\*)[ \t]*(?:#.*)?\r?$)[A-Z]+[ \t]+[^\s:]/;
const FENCE = "```";
// Besides a body, only an assert's predicate value opens a ``` multiline
// string or a base64 or hex value that may run over lines. A ``` or `base64,`
// elsewhere (a header value, a quoted string, a comment) is plain text.
const PREDICATE_VALUE =
	/\s(?:==|!=|contains|includes|startsWith|endsWith)\s+(```|base64,|hex,)(.*)/;
const QUOTED = /"(?:[^"\\]|\\.)*"/g;
// XML tags, after comments, CDATA and `<?…?>` are removed. A quoted `>` in
// an attribute does not end a tag.
const XML_IGNORED = /<!--.*?-->|<!\[CDATA\[.*?\]\]>|<\?.*?\?>/g;
const XML_TAG = /<(\/?)[A-Za-z_](?:[^>"']|"[^"]*"|'[^']*')*?(\/?)>/g;
// The start of a tag that continues on the next line.
const UNCLOSED_TAG = /<(?:[^>"']|"[^"]*"|'[^']*')*(?:"[^"]*|'[^']*)?$/;
// A comment or CDATA section left open at the end of an XML line.
const XML_TEXT_OPEN = /<!--|<!\[CDATA\[/;

type Body = "none" | "multiline" | "xml" | "xml text" | "bytes";

/** How the open XML element count changes on a line outside CDATA. */
function xmlDepthChange(line: string): number {
	let change = 0;
	for (const [, closing, selfClosing] of line.matchAll(XML_TAG))
		if (closing) change--;
		else if (!selfClosing) change++;
	return change;
}

/**
 * Each Hurl entry's request line and first line, 1-based. Lines inside a ```
 * multiline string, an XML body (including comments and CDATA), or a base64
 * or hex value never start a request. As in Hurl's grammar, an entry starts on the line
 * after the previous entry's last content line, so the comment and blank
 * lines above a request are its own; the first entry starts on line 1.
 */
function scanEntries(
	content: string,
): { requestLine: number; startLine: number }[] {
	const entries: { requestLine: number; startLine: number }[] = [];
	let body: Body = "none";
	let depth = 0;
	let openTag = "";
	let textEnd = "";
	let inAsserts = false;
	let lastContentLine = 0;
	content.split("\n").forEach((line, index) => {
		const trimmed = line.trim();
		const startLine = entries.length === 0 ? 1 : lastContentLine + 1;
		if (body !== "none" || (trimmed !== "" && !trimmed.startsWith("#")))
			lastContentLine = index + 1;
		switch (body) {
			case "multiline":
				if (line.includes(FENCE)) body = "none";
				return;
			case "bytes":
				if (line.includes(";")) body = "none";
				return;
			case "xml text": {
				const end = line.indexOf(textEnd);
				if (end === -1) return;
				body = "xml";
				line = line.slice(end + textEnd.length);
				break;
			}
			case "xml":
				break;
			case "none": {
				const value = inAsserts
					? PREDICATE_VALUE.exec(line.replace(QUOTED, "").split("#")[0])
					: null;
				if (REQUEST_LINE.test(line)) {
					entries.push({ requestLine: index + 1, startLine });
					inAsserts = false;
				} else if (/^\[[A-Za-z]+\]$/.test(trimmed)) {
					inAsserts = trimmed === "[Asserts]";
				} else if (trimmed.startsWith(FENCE) || value?.[1] === FENCE) {
					// Hurl rejects a multiline string that closes on its opening line.
					body = "multiline";
				} else if (value) {
					if (!value[2].includes(";")) body = "bytes";
				} else if (/^(?:base64|hex),/.test(trimmed)) {
					if (!trimmed.includes(";")) body = "bytes";
				} else if (trimmed.startsWith("<")) {
					body = "xml";
					depth = 0;
					openTag = "";
				}
				if (body !== "xml") return;
			}
		}
		// In an XML body: a comment or CDATA may open here and run over lines,
		// and the body ends with its root.
		const text = `${openTag} ${line}`.replace(XML_IGNORED, "");
		const open = XML_TEXT_OPEN.exec(text);
		if (open) {
			depth += xmlDepthChange(text.slice(0, open.index));
			openTag = "";
			textEnd = open[0] === "<!--" ? "-->" : "]]>";
			body = "xml text";
			return;
		}
		openTag = UNCLOSED_TAG.exec(text)?.[0] ?? "";
		depth += xmlDepthChange(text.slice(0, text.length - openTag.length));
		if (depth <= 0 && !openTag) body = "none";
	});
	return entries;
}

/** The 1-based lines where Hurl's requests start. */
export function findRequestLines(content: string): number[] {
	return scanEntries(content).map((entry) => entry.requestLine);
}

export function findEntryAtLine(
	content: string,
	line: number,
): HurlEntry | null {
	const entries = scanEntries(content);
	if (entries.length === 0) {
		return null;
	}

	// A line before 1 (or NaN) falls in entry 1, like the lines above it.
	const index = Math.max(
		0,
		entries.filter((entry) => entry.startLine <= line).length - 1,
	);
	const next = entries[index + 1];
	return {
		startLine: entries[index].requestLine,
		endLine: next ? next.startLine - 1 : content.split("\n").length,
		entryNumber: index + 1,
	};
}
