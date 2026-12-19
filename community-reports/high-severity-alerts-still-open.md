# High-severity security alerts still open after 7 days

## What it finds

High-severity alerts in Microsoft Defender that were created more than 7 days ago and are still New or In progress, with their source, owner and a link to each alert. When no high-severity alert has been open for more than 7 days, Argus sends nothing.

## Why it matters

The Security Alerts Digest only shows alerts created in the last 7 days. A high-severity alert that nobody handles in its first week drops out of that view and is easy to forget, while the attacker it points to may still be active. Old, open high-severity alerts are often the ones that turn into incidents.

## How to fix

1. Open the alert from the **Link** column, or go to the Microsoft Defender portal → **Incidents & alerts** → **Alerts** and filter on severity *High* and status *New* or *In progress*.
2. Assign the alert to an analyst (**Manage alert** → **Assign to**).
3. Investigate it. If it's a real threat, respond and then set the status to *Resolved* with the classification *True positive*.
4. If it isn't a threat, resolve it as *False positive* or *Informational, expected activity*, and tune the detection or add a suppression rule so it doesn't come back.

## Notes

- Uses `SecurityAlert.Read.All`, which the Argus Reporting app already has.
- Needs at least one Microsoft Defender product that sends alerts to the Defender portal. Microsoft Sentinel alerts show only when Sentinel is onboarded to the Defender portal.
- Graph keeps alerts only as long as your Defender retention allows, so very old alerts may no longer appear.
