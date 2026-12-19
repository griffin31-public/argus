# Conditional Access policies that aren't enforced

## What it finds

Conditional Access policies whose state is **Off** or **Report-only**, with when each was last changed. Enforced policies are left out. Argus sends it when the list changes.

## Why it matters

Report-only mode is meant for a short test before a policy goes live, but policies often stay there for months, so the protection everyone thinks is on (blocking legacy sign-ins, MFA for admins) never applies. A policy turned off during an incident and never turned back on is the same gap. Each one is a hole that looks covered in the policy list.

## How to fix

1. Open each policy in the Microsoft Entra admin center → **Protection** → **Conditional Access** → **Policies**.
2. For a report-only policy, check its impact first: **Monitoring & health** → **Sign-in logs**, the **Report-only** tab of a few sign-ins, or the **Conditional Access insights and reporting** workbook. If it would only block what it should, set **Enable policy** to **On**.
3. Before turning on a policy that blocks access, make sure your emergency access accounts are excluded, so a mistake can't lock everyone out.
4. Delete policies nobody needs any more, so the list shows only what is meant to apply.

## Notes

- Uses `Policy.Read.ConditionalAccess`, which the Argus Reporting app already has.
- Conditional Access needs Microsoft Entra ID P1 or higher.
