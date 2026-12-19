# Intune devices that haven't synced for 30 days

## What it finds

Devices managed by Microsoft Intune whose last check-in was more than 30 days ago, with the user, the operating system and the last compliance state Intune knows.

## Why it matters

A device that doesn't sync gets no new policies, updates or app changes, and its compliance state is frozen at whatever it was last time. A device that was "compliant" two months ago may still pass Conditional Access checks even if it's now lost, broken or wiped. Devices that never come back also count against licences and make device reports wrong.

## How to fix

1. Ask the user whether the device is still in use. If it is, have them open the Company Portal app and choose **Check status** or **Sync**, or start a sync from the Intune admin center → **Devices** → device → **Sync**.
2. If the device is gone, in the Intune admin center → **Devices** → device, choose **Retire** (removes company data) or **Wipe** for a lost company-owned device.
3. To clean up automatically, set **Devices** → **Device clean-up rules** to remove devices that haven't checked in for the number of days you choose.

## Notes

- Uses `DeviceManagementManagedDevices.Read.All`, which the Argus Reporting app already has.
- Needs Microsoft Intune.
