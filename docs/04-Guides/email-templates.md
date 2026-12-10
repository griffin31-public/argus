# Email templates

Every report email is built from a template (**Settings → Email templates**). A template is either
HTML (the shared default) or Markdown. Both use `{{variables}}`.

## Markdown templates

Pick **Markdown** in the editor's "Edit as" list. Argus starts you from a Markdown
version of the default email. A Markdown template begins with a front-matter block
that names its email theme:

```markdown
---
theme: argus
---
{{logo}}

# {{reportName}}

{{executiveSummary}}

{{detailsTable}}

Questions? Contact {{contact_email}}.
```

Argus turns the Markdown into HTML, then writes the theme's styles inline on each tag,
because Outlook and most mail apps ignore `<style>` blocks. Variables are filled in
after that, so a value is never read as Markdown. Ready-made blocks such as
`{{detailsTable}}`, `{{anomalyBanner}}` and `{{diffBanner}}` keep their own look.

## Email themes

A theme is a CSS file in `email-themes/` (`argus.css` is the default; `plain`, `github`, `dracula`, `nord`, `solarized-light`,
`solarized-dark`, `gruvbox`, `catppuccin-latte`, `catppuccin-mocha`, `tokyo-night`,
`one-dark`, `monokai` and `terminal` ship too). To make your own, copy one under a new name and set `theme: <name>` in
a template. Use plain tag selectors only (`h1`, `p`, `a`, `table`, `th`, `td`, `ul`,
`li`, `img`, ...) and `email` for the box around the whole message. Classes, ids and
nested selectors are ignored, because the styles have to be written inline.

## Template variables

**Settings → Template variables** holds values every template can use, such as
`{{contact_email}}`. An image variable (a logo, PNG/JPEG/GIF up to 200 KB) shows as a
picture, so `{{logo}}` puts your logo in the email. Images are sent as inline
attachments, which Outlook and Gmail show without asking.
