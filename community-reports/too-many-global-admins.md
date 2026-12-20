# More than four Global Administrators

## What it finds

Every account that holds the Global Administrator role right now: standing assignments and PIM activations in progress. Argus sends it only when more than four accounts hold the role. Accounts that are only PIM-eligible (not activated) aren't listed.

## Why it matters

A Global Administrator can change anything in the tenant, so every extra one is another account an attacker can use to take it over. Microsoft recommends fewer than five, including the two emergency access (break-glass) accounts. The role tends to pile up over time: a migration project, a helpdesk lead who needed it once, a consultant who left.

## How to fix

1. For each account, ask what it needs to do. Most tasks fit a narrower role, such as User Administrator, Exchange Administrator or Security Administrator.
2. In the Microsoft Entra admin center → **Roles & admins** → **Global Administrator**, remove the role from accounts that don't need it, after giving them the narrower role.
3. Keep your two emergency access accounts, and don't use them day to day.
4. With Microsoft Entra ID P2, make the remaining admins **eligible** in **Privileged Identity Management** instead of permanently active, so they activate the role only when needed.

## Notes

- Uses `Directory.Read.All`, which the Argus Reporting app already has.
- Works with any Entra ID licence. PIM (step 4) needs Entra ID P2.
