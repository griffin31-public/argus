import { getField, isEmpty, type FieldContext, type Row } from "./fields";

/**
 * Tiny text templates for YAML:
 *  - `{{field}}`          value of a field (empty when missing)
 *  - `{{field|fallback}}` fallback text when the field is null/undefined
 *  - `{{field||fallback}}` fallback text when the field is empty too ("", [])
 *  - `[[ ... ]]`          optional part, dropped when any field inside it is empty
 * No logic, no code: just substitution.
 */
const TOKEN = /\{\{\s*([^}|]+?)\s*(?:(\|\|?)([^}]*))?\}\}/g;

function renderPlain(text: string, row: Row, ctx: FieldContext): { text: string; missing: boolean } {
  let missing = false;
  const out = text.replace(TOKEN, (_m, field: string, bar: string | undefined, fallback: string | undefined) => {
    const v = getField(row, field, ctx);
    if (v === null || v === undefined || (bar === "||" && isEmpty(v))) {
      if (fallback !== undefined) return fallback;
      missing = true;
      return "";
    }
    if (isEmpty(v)) missing = true;
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  });
  return { text: out, missing };
}

export function renderTemplate(text: string, row: Row, ctx: FieldContext = {}): string {
  const withOptional = text.replace(/\[\[(.*?)\]\]/g, (_m, inner: string) => {
    const r = renderPlain(inner, row, ctx);
    return r.missing ? "" : r.text;
  });
  return renderPlain(withOptional, row, ctx).text;
}
