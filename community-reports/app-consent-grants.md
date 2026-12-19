# App consents granted in the last 7 days

## What it finds

Every time a user or an admin gave an application permission to company data in the last 7 days, with who gave it and when. The app's name isn't a column yet; open the entry in the audit log to see which app it was and what it can read.

## Why it matters

Consent phishing tricks a user into approving a malicious app. The app then reads mail and files through Microsoft Graph with a token that survives password resets and MFA, because no password is involved. A new consent is the earliest sign of this, and also of shadow IT: tools that hold company data nobody approved.

## How to fix

1. Open each entry in the Microsoft Entra admin center → **Monitoring & health** → **Audit logs**, filtered on **Activity: Consent to application**, to see the app and the permissions.
2. Ask the person whether they meant to approve that app. A known business app needs no action.
3. For an app nobody recognises, open **Enterprise applications** → the app → **Properties**, set **Enabled for users to sign in?** to **No**, then review **Permissions** and remove the grants. Check the person's mailbox for new inbox rules and reset their password if they entered it on a strange page.
4. To stop this coming back, set **Enterprise applications** → **Consent and permissions** → **User consent settings** to allow consent only for verified publishers and low-risk permissions, and turn on the **Admin consent workflow** so users can ask instead.

## Notes

- Uses `AuditLog.Read.All`, which the Argus Reporting app already has.
- Works with any Entra ID licence. Audit logs are kept for 7 days on Entra ID Free and 30 days on P1/P2, so run it at least weekly.
