# Email templates

Every report email is built from a template (**Templates** in the sidebar). The page
opens on **Write**, where you change it. **Preview** shows the email as it will arrive,
filled with a report's sample or live data.

## Writing a template

Templates are written in Markdown. The toolbar adds bold, headings, lists and links,
and **Insert field** adds a value such as the report name, the summary or the details
table. Fields show in the editor as labeled pills; underneath they are `{{fields}}`:

```markdown
---
format: markdown
---
{{logo}}

# {{reportName}}

{{executiveSummary}}

{{detailsTable}}
```

The front-matter block at the top is how Argus tells a Markdown template from an HTML
one. Argus turns the Markdown into HTML and writes one fixed, Outlook-safe style inline
on each tag, because Outlook and most mail apps ignore `<style>` blocks. Fields are
filled in after that, so a value is never read as Markdown. Ready-made blocks such as
`{{detailsTable}}`, `{{anomalyBanner}}` and `{{diffBanner}}` keep their own look.

The style lives in code (`EMAIL_CSS` in `src/services/report-engine/markdown.ts`); to
change how every Markdown email looks, edit it there or replace `markdownToEmailHtml`.

## HTML

The **HTML** tab shows the HTML Argus makes from your Markdown. For full control,
**Edit the HTML by hand** switches the template to that HTML, and **Write in Markdown
instead** goes back. Nothing changes until you save.

## Organization fields

Values in **Settings → Template variables** can be used in every template, such as
`{{contact_email}}`. They are listed under **Insert field → Organization**. An image
(a logo, PNG/JPEG/GIF up to 200 KB) shows as a picture, so `{{logo}}` puts your logo
in the email. Images are sent as inline attachments, which Outlook and Gmail show
without asking.
