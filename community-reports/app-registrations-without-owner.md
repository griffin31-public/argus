# App registrations without an owner

## What it finds

App registrations in Microsoft Entra ID that have no owner set.

## Why it matters

An app registration can hold client secrets, certificates and powerful API permissions. When nobody owns it, nobody renews its secrets before they expire, nobody notices when its permissions grow, and nobody deletes it when the project ends. Unowned apps with old secrets are a common way attackers keep quiet access to a tenant.

## How to fix

1. Find out who uses the app: check its **Sign-in logs** (service principal sign-ins), its name, and who created it in **Audit logs**.
2. In the Microsoft Entra admin center → **App registrations** → app → **Owners**, add at least two owners, so the app isn't orphaned when one person leaves.
3. If nobody uses the app, remove its secrets in **Certificates & secrets** and delete it. A deleted app can be restored for 30 days from **App registrations** → **Deleted applications**.

## Notes

- Uses `Application.Read.All`, which the Argus Reporting app already has.
- Works with any Entra ID licence.
