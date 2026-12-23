# First-Time Setup Guide

Once Argus is running and you have created the first admin account ([INSTALL.md](../../INSTALL.md)), open the Dashboard. Three setup steps take you from a fresh install to your first report in your inbox.

**What you need:** a Microsoft 365 **Global Administrator** account to authorize Argus once.

---

## 1. Connect Microsoft 365

1. Click **Connect Microsoft 365 →** on the Dashboard checklist (or open **Settings → Integrations → Microsoft 365 Reporting**).
2. Click **Deploy to Microsoft 365** (in the Integrations panel the button is **Set up Reporting**).
3. For the first connection, copy the device code, click **Open Microsoft Sign-in**, and sign in as your Microsoft 365 Global Administrator. You do not need to create an app or run a setup script.
4. Argus registers a dedicated read-only Reporting app in Entra ID, generates a local certificate (the private key stays encrypted inside Argus), grants the required permissions, and verifies the connection.

After the Reporting app exists, later setup and permission changes use normal Microsoft browser sign-in with Authorization Code + PKCE. Scheduled reports authenticate with the app's locally generated certificate. Automation and AI Agents setup also sign in through the Reporting app, so connect Reporting first.

`ARGUS_M365_SETUP_FLOW=auto` is the default: device code for a fresh Reporting-app create and for renewing an expired certificate (Microsoft refuses a sign-in through an app whose certificate expired), otherwise PKCE. An incomplete saved connection or a saved app without a certificate produces a setup error instead of silently switching back to device code. Explicit `device-code` retains the legacy setup flow; strict `auth-code` requires an existing app and certificate and never uses device code.

> Conditional Access blocking device sign-in, or prefer to register the Entra app yourself? Open **Advanced** in the same panel and follow [Manual Microsoft 365 setup](./ADVANCED.md#manual-microsoft-365-setup).

## 2. Send a test email

Reports are emailed through Microsoft 365 from a mailbox in your tenant.

1. On **Settings → Integrations → Microsoft 365 Reporting**, open **Sender** and pick an existing mailbox or run the provided Exchange Online PowerShell script to create a dedicated shared mailbox (for example `argus@yourdomain.com`).
2. Click **Test connection** to confirm that sign-in, permissions and the sender mailbox work.
3. Back in the setup steps, click **Send test email** and check that it arrives.

## 3. Turn on your first reports

In the last setup step, keep the reports you want and turn them on. One runs right away. Argus recommends four:

- **Risky Users** (daily, emails on new items)
- **MFA Registration Coverage** (weekly)
- **App Secrets & Certs Expiring** (weekly, emails when any are found)
- **License Utilization** (weekly)

**Who gets the emails:** a fresh install creates an **Everything** alert that covers every job and sends *only when something is found*. Add your address on **My account**, or add people to the alert on the **Alerts** page. You can also create separate alerts for specific jobs or for failures only.

Each new report is automatically covered by any alert set to **Every job** or **All reports**, and you can manage which alerts email it from its side panel.

---

## What next?

- **Add more reports:** click **+ Add from catalog** on the Dashboard to browse all 20 built-in reports, set schedules, and choose when Argus should email you. See the [Report catalog](./report-catalog.md).
- **Automations (optional):** connect the separate Automation app under **Settings → Integrations** when you want Argus to fix findings. Every new automation starts in **Audit** mode — it previews what *would* change and changes nothing in Microsoft 365 until an admin reviews the run and switches it to **Enforce**. See [Automations](./automations.md).
- **AI investigations:** coming soon.
- **Backups:** Argus snapshots its database daily at 03:17. Set up encrypted off-server copies to S3 or Azure Blob under **Settings → Backups**. See [Backups](./BACKUPS.md).

---

## Common setup issues

- **Test email does not arrive:** confirm the sender mailbox is a real mailbox in Microsoft 365 and **Permissions** in the same panel shows `Mail.Send` granted.
- **A report says permissions are missing:** open **Settings → Integrations → Microsoft 365 Reporting**, click **Authorize**, then click **Re-validate**.
- **Usage reports show masked user names:** turn off report-name concealment in Microsoft 365 Admin Center (**Settings → Org settings → Reports**).

For more troubleshooting (Conditional Access, custom certificates, password recovery, or Docker issues), see [ADVANCED.md](./ADVANCED.md#troubleshooting).
