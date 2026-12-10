# First-Time Setup Guide

Once Argus is running and you have created the first admin account ([INSTALL.md](../../INSTALL.md)), open the Dashboard. You will see a four-step checklist that walks you from a fresh install to your first report in your inbox.

**What you need:** a Microsoft 365 **Global Administrator** account to authorize Argus once.

---

## 1. Connect Microsoft 365

1. Click **Connect Microsoft 365 →** on the Dashboard checklist (or open **Settings → Integrations → Microsoft 365 Reporting**).
2. Click **Deploy to Microsoft 365**.
3. For the first connection, copy the device code, click **Open Microsoft Sign-in**, and sign in as your Microsoft 365 Global Administrator. You do not need to create an app or run a setup script.
4. Argus registers a dedicated read-only Reporting app in Entra ID, generates a local certificate (the private key stays encrypted inside Argus), grants the required permissions, and verifies the connection.

After the Reporting app exists, later setup and permission changes use normal Microsoft browser sign-in with Authorization Code + PKCE. Scheduled reports authenticate with the app's locally generated certificate. Automation and AI Agents setup also sign in through the Reporting app, so connect Reporting first.

`ARGUS_M365_SETUP_FLOW=auto` is the default: device code only for a fresh Reporting-app create, then PKCE. An incomplete saved connection or a saved app without a certificate produces a setup error instead of silently switching back to device code. Explicit `device-code` retains the legacy setup flow; strict `auth-code` requires an existing app and certificate and never uses device code.

> Conditional Access blocking device sign-in, or prefer to register the Entra app yourself? Expand **Advanced settings** on the same page and follow [Manual Microsoft 365 setup](./ADVANCED.md#manual-microsoft-365-setup).

## 2. Choose sender mailbox

Reports are emailed through Microsoft 365 from a mailbox in your tenant.

1. On **Settings → Integrations → Microsoft 365 Reporting**, pick an existing mailbox or run the provided Exchange Online PowerShell script to create a dedicated shared mailbox (for example `argus@yourdomain.com`).
2. Click **Test Connection** to confirm authentication, permissions, and the sender mailbox are all green.

## 3. Who gets reports?

1. Click **Add recipients →** on the checklist (or open **Settings → Recipients**).
   - **Easiest start:** add an email address under **Settings → General → Default recipients** so every report goes there.
   - **Recipient groups:** on **Settings → Recipients**, click **Create standard groups (3)** for Security Alerts, Identity & Access, and M365 Operations, or create your own Entra or local groups when different reports should go to different teams.
2. Return to the Dashboard and click **Send a test email now** to confirm delivery to your inbox.

## 4. Turn on starter reports

On the Dashboard checklist, click **Turn on starter reports**. Argus schedules four recommended reports:

- **Risky Users** (daily, emails on new items)
- **MFA Registration Coverage** (weekly)
- **App Secrets & Certs Expiring** (weekly, emails when any are found)
- **License Utilization** (weekly)

If you have not configured recipients yet, Argus automatically sends these reports to your signed-in admin email (or the sender mailbox) so they start active instead of paused. You can change recipients anytime in **Settings → Recipients** or on each report.

---

## What next?

- **Add more reports:** click **+ Add from catalog** on the Dashboard to browse all 26 built-in reports, set schedules, and choose when Argus should email you. See the [Report catalog](./report-catalog.md).
- **Automations (optional):** connect the separate Automation app under **Settings → Integrations** when you want Argus to fix findings. Every new automation starts in **Audit** mode — it previews what *would* change and changes nothing in Microsoft 365 until an admin reviews the run and switches it to **Enforce**. See [Automations](./automations.md).
- **AI investigations (optional):** disabled by default. To enable read-only AI agents, review and accept the data-handling notice in **Settings → AI**, connect a model provider (cloud or local Ollama), and connect the separate read-only AI Agents app. Agents can only propose automations for an admin to approve. See [AI investigations](./ai-investigations.md).
- **Backups:** Argus snapshots its database daily at 03:17. Set up encrypted off-server copies to S3 or Azure Blob under **Settings → Backups**. See [Backups](./BACKUPS.md).

---

## Common setup issues

- **Test email does not arrive:** confirm the sender mailbox is a real mailbox in Microsoft 365 and **Test Connection** shows `Mail.Send` granted.
- **A report says permissions are missing:** open **Settings → Integrations → Microsoft 365 Reporting**, click **Authorize**, then click **Re-validate**.
- **Usage reports show masked user names:** turn off report-name concealment in Microsoft 365 Admin Center (**Settings → Org settings → Reports**).

For more troubleshooting (Conditional Access, custom certificates, password recovery, or Docker issues), see [ADVANCED.md](./ADVANCED.md#troubleshooting).
