# Guest invitations not accepted after 30 days

## What it finds

Guest accounts whose invitation was sent more than 30 days ago and still hasn't been accepted.

## Why it matters

A pending guest is an account in your directory that already sits in groups, Teams and SharePoint sites, waiting for anyone who gets hold of the invitation link. Invitations that nobody accepted after a month usually mean the project ended, the address was wrong or the person went elsewhere. Left alone, they clutter guest reviews and keep access paths open.

## How to fix

1. Ask the person who invited the guest (check **Audit logs** → **Activity: Invite external user**) whether the guest is still needed.
2. If yes, resend the invitation in the Microsoft Entra admin center → **Users** → guest → **Overview** → **B2B invitation** → **Resend invitation**, and check the email address is right.
3. If not, delete the guest in **Users** → select the guest → **Delete**. A deleted user can be restored for 30 days.

## Notes

- Uses `User.Read.All`, which the Argus Reporting app already has.
- Works with any Entra ID licence.
