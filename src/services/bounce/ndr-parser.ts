/**
 * Reads a bounce (non-delivery report, RFC 3464) from its raw MIME: who failed, the
 * status code, Microsoft's diagnostic text, and the `x-argus-id` of the message Argus
 * sent. Works on the report's structure, never on its human-readable text, so it is
 * the same in every language.
 *
 * ponytail: hand-rolled MIME walk (boundary split, header unfolding, base64 and
 * quoted-printable) is enough for delivery reports; a full MIME library only if real
 * bounces show nested encodings this misses.
 */

export interface NdrRecipient {
  address: string;
  /** failed | delayed | delivered | relayed | expanded */
  action: string;
  /** Enhanced status code, e.g. 5.7.708. */
  status: string;
  diagnostic: string;
}

export interface Ndr {
  recipients: NdrRecipient[];
  /** The x-argus-id header of the original message, if the report returned its headers. */
  argusId: string | null;
}

interface Part {
  headers: Map<string, string>;
  body: string;
}

/** Split head from body, unfold continuation lines, lower-case the names. */
function parsePart(raw: string): Part {
  const text = raw.replace(/\r\n/g, "\n");
  const split = text.indexOf("\n\n");
  const head = split === -1 ? text : text.slice(0, split);
  const body = split === -1 ? "" : text.slice(split + 2);
  return { headers: parseFields(head), body };
}

/** "Name: value" lines with folded continuations (lines starting with space or tab). */
function parseFields(block: string): Map<string, string> {
  const fields = new Map<string, string>();
  const unfolded = block.replace(/\n[ \t]+/g, " ");
  for (const line of unfolded.split("\n")) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim().toLowerCase();
    if (!fields.has(name)) fields.set(name, line.slice(idx + 1).trim());
  }
  return fields;
}

function param(contentType: string, name: string): string | null {
  const m = new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i").exec(contentType);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

function decode(part: Part): string {
  const enc = (part.headers.get("content-transfer-encoding") ?? "").toLowerCase();
  if (enc === "base64") return Buffer.from(part.body.replace(/\s+/g, ""), "base64").toString("utf8");
  if (enc === "quoted-printable") {
    return part.body
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  return part.body;
}

function splitMultipart(body: string, boundary: string): Part[] {
  const delimiter = `--${boundary}`;
  return body
    .replace(/\r\n/g, "\n")
    .split(delimiter)
    .slice(1) // preamble
    .filter((chunk) => !chunk.startsWith("--")) // closing delimiter
    .map((chunk) => parsePart(chunk.replace(/^\n/, "")));
}

/** "rfc822;user@x" → "user@x". */
function address(value: string | undefined): string {
  return (value ?? "").replace(/^[^;]*;/, "").trim().replace(/^<|>$/g, "");
}

/** "smtp;550 5.7.708 …" → "550 5.7.708 …". */
function diagnosticText(value: string | undefined): string {
  return (value ?? "").replace(/^\s*[a-z-]+\s*;/i, "").replace(/\s+/g, " ").trim();
}

/** Returns null for anything that is not a delivery-status report (e.g. an out-of-office reply). */
export function parseNdr(mime: string): Ndr | null {
  const top = parsePart(mime);
  const type = top.headers.get("content-type") ?? "";
  if (!/^multipart\/report/i.test(type) || !/report-type\s*=\s*"?delivery-status/i.test(type)) return null;
  const boundary = param(type, "boundary");
  if (!boundary) return null;

  const parts = splitMultipart(top.body, boundary);
  const typeOf = (p: Part) => (p.headers.get("content-type") ?? "text/plain").toLowerCase();
  const status = parts.find((p) => typeOf(p).startsWith("message/delivery-status"));
  if (!status) return null;

  // Per-message fields first, then one block per recipient, separated by blank lines.
  const blocks = decode(status).replace(/\r\n/g, "\n").split(/\n\s*\n/).map(parseFields);
  const recipients = blocks
    .filter((f) => f.has("final-recipient") || f.has("original-recipient"))
    .map((f) => ({
      address: address(f.get("final-recipient") ?? f.get("original-recipient")),
      action: (f.get("action") ?? "").toLowerCase(),
      status: f.get("status") ?? "",
      diagnostic: diagnosticText(f.get("diagnostic-code")),
    }));

  const original = parts.find((p) => /^(message\/rfc822|text\/rfc822-headers)/.test(typeOf(p)));
  const argusId = original ? (parsePart(decode(original)).headers.get("x-argus-id") ?? null) : null;

  return { recipients, argusId };
}

/** Only `Action: failed` is a bounce; delayed, delivered and relayed are not. */
export function failedRecipients(ndr: Ndr): NdrRecipient[] {
  return ndr.recipients.filter((r) => r.action === "failed");
}
