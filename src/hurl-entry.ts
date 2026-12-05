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
// Hurl opens a multiline string only as a body or as a predicate value; a
// ``` elsewhere (a comment, a header value, a quoted string) is plain text.
const MULTILINE_START = /^\s*```|^[^#]*\s(?:==|!=|contains)\s+```/;
const FENCE = "```";
// XML tags, after comments, CDATA and `<?…?>` are removed.
const XML_IGNORED = /<!--.*?-->|<!\[CDATA\[.*?\]\]>|<\?.*?\?>/g;
const XML_TAG = /<(\/?)[A-Za-z_][^>]*?(\/?)>/g;
// The start of a tag that continues on the next line.
const UNCLOSED_TAG = /<[^>]*$/;

type Body = "none" | "multiline" | "xml" | "cdata" | "bytes";

/** How the open XML element count changes on a line outside CDATA. */
function xmlDepthChange(line: string): number {
	let change = 0;
	for (const [, closing, selfClosing] of line
		.replace(XML_IGNORED, "")
		.matchAll(XML_TAG))
		if (closing) change--;
		else if (!selfClosing) change++;
	return change;
}

/**
 * Each Hurl entry's request line and first line, 1-based. Lines inside a ```
 * multiline string, an XML body (including CDATA), or a base64 or hex body
 * never start a request. As in Hurl's grammar, an entry starts on the line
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
			case "cdata": {
				const end = line.indexOf("]]>");
				if (end === -1) return;
				body = "xml";
				line = line.slice(end + 3);
				break;
			}
			case "xml":
				break;
			case "none":
				if (REQUEST_LINE.test(line)) {
					entries.push({ requestLine: index + 1, startLine });
				} else if (MULTILINE_START.test(line)) {
					// Hurl rejects a multiline string that closes on its opening line.
					body = "multiline";
				} else if (/^(?:base64|hex),/.test(trimmed)) {
					if (!trimmed.includes(";")) body = "bytes";
				} else if (trimmed.startsWith("<")) {
					body = "xml";
					depth = 0;
					openTag = "";
				}
				if (body !== "xml") return;
		}
		// In an XML body: CDATA may open here, and the body ends with its root.
		const cdata = line.lastIndexOf("<![CDATA[");
		if (cdata !== -1 && line.indexOf("]]>", cdata) === -1) {
			depth += xmlDepthChange(line.slice(0, cdata));
			body = "cdata";
			return;
		}
		const text = `${openTag} ${line}`;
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
