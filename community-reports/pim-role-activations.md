# PIM role activations and their justification

## What it finds

Every Microsoft Entra admin role activation done through Microsoft Entra Privileged Identity Management (PIM) in the last 7 days: when it happened, who activated, and the justification they typed. The role name isn't a column yet; open the entry in the audit log to see which role it was.

## Why it matters

PIM only works if people activate a role for a real reason. Justifications like "test", "." or "admin" mean nobody is reading them, and a stolen admin account can activate a role the same way. A weekly look at who activated what, and why, catches misuse early and keeps the habit of writing a real reason alive.

## How to fix

1. Read the justification on each row. A clear reason, such as a change or ticket number, needs no action.
2. For a vague or empty reason, ask the person what they did with the role. Open the entry in the Microsoft Entra admin center → **Identity governance** → **Privileged Identity Management** → **Microsoft Entra roles** → **Resource audit** to see the role and the time window.
3. If nobody can explain the activation, treat the account as possibly compromised: reset its password and revoke its sessions in **Users** → user → **Revoke sessions**, and review what it changed in **Audit logs**.
4. To get better reasons, edit the role in **Privileged Identity Management** → **Microsoft Entra roles** → **Roles** → role → **Role settings**, and turn on **Require ticket information on activation** or **Require approval to activate** for your most sensitive roles.

## Notes

- Uses `AuditLog.Read.All`, which the Argus Reporting app already has.
- Needs Microsoft Entra ID P2 (or Entra ID Governance). Without it there are no PIM activations and the report stays empty.
