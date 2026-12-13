import { AppShell } from "@/components/app-shell";
import { BackupsClient } from "@/components/backups-client";

/** Backups: database copies on this server, the off-server copy, and settings export/import. */
export default function BackupsPage() {
  return (
    <AppShell title="Backups">
      <BackupsClient />
    </AppShell>
  );
}
