/**
 * Map an issue path such as `graph.filter` or `columns.2.field` to the line of
 * a YAML file it starts on (1-based), so errors can name their line. Bun's YAML
 * parser gives no positions, so this walks the text by indentation.
 *
 * Best effort for block-style YAML: when a step can't be found (flow style like
 * `[a, b]`, a missing key) it returns the line of the deepest step it found, or
 * undefined when not even the first one is there.
 */

interface Entry {
  line: number;
  indent: number;
  /** A `- ` list item marker; its inline content follows as its own entry. */
  dash: boolean;
  text: string;
}

function entries(yaml: string): Entry[] {
  const out: Entry[] = [];
  yaml.split("\n").forEach((raw, i) => {
    let indent = raw.search(/\S/);
    if (indent < 0) return;
    let text = raw.slice(indent).replace(/\r$/, "");
    if (text.startsWith("#") || text === "---") return;
    // "- - a" or "- key: v": split each dash off so keys inside an item get their real column.
    while (text === "-" || text.startsWith("- ")) {
      out.push({ line: i + 1, indent, dash: true, text: "-" });
      const rest = text.slice(1);
      const pad = rest.search(/\S/);
      if (pad < 0) return;
      indent += 1 + pad;
      text = rest.slice(pad);
    }
    out.push({ line: i + 1, indent, dash: false, text });
  });
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function locateYamlLine(yaml: string, path: ReadonlyArray<PropertyKey>): number | undefined {
  const all = entries(yaml);
  let lo = 0;
  let hi = all.length;
  let found: number | undefined;

  for (const seg of path) {
    const first = all.slice(lo, hi)[0];
    if (!first) break;
    const childIndent = first.indent;
    let at = -1;
    if (typeof seg === "number") {
      let n = -1;
      for (let i = lo; i < hi; i++) {
        if (all[i].indent === childIndent && all[i].dash && ++n === seg) {
          at = i;
          break;
        }
      }
    } else {
      const key = new RegExp(`^(["']?)${escape(String(seg))}\\1\\s*:(\\s|$)`);
      for (let i = lo; i < hi; i++) {
        if (all[i].indent === childIndent && !all[i].dash && key.test(all[i].text)) {
          at = i;
          break;
        }
      }
    }
    if (at < 0) break;
    const node = all[at];
    found = node.line;
    // The node's children: what follows until the next entry at its level or above.
    // A block list may sit at the same indent as its key ("key:\n- a").
    let end = at + 1;
    while (end < hi) {
      const e = all[end];
      if (e.indent < node.indent || (e.indent === node.indent && (node.dash || !e.dash))) break;
      end++;
    }
    lo = at + 1;
    hi = end;
  }
  return found;
}
