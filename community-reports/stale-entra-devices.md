# Devices with no sign-in for 90 days

## What it finds

Enabled devices in Microsoft Entra ID (joined, hybrid joined or registered) whose last sign-in was more than 90 days ago. The date is approximate: Entra ID updates it about once every two weeks.

## Why it matters

Old device objects pile up when laptops are replaced, phones are lost or people leave. A stale device that is still enabled can still satisfy a "require a compliant or joined device" rule, so a lost or stolen device keeps its trust. The clutter also makes device counts, licences and compliance reports wrong.

## How to fix

1. For each device, check whether it still exists: ask its owner, or look it up in Intune if you use it.
2. In the Microsoft Entra admin center → **Devices** → **All devices**, select the device and choose **Disable**. Disabling is safe to undo if someone still needs it.
3. After a waiting period you choose (for example another 30–60 days with no complaints), delete the disabled devices. For hybrid joined devices, remove them from on-premises Active Directory first, or they sync back.
4. Don't delete devices that hold a BitLocker recovery key you may still need: copy the key first from the device's page.

## Notes

- Uses `Directory.Read.All`, which the Argus Reporting app already has.
- Works with any Entra ID licence.
