import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/components/account-card";
import { ThemePicker } from "@/components/theme-picker";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { listThemes } from "@/lib/themes";

export const dynamic = "force-dynamic";

export default function MyAccountPage() {
  return (
    <AppShell title="My account">
      <div className="flex flex-col gap-6">
        <Suspense>
          <AccountCard />
        </Suspense>
        <Card data-testid="appearance-card">
          <CardHeader>
            <CardTitle>Appearance</CardTitle>
          </CardHeader>
          <CardContent>
            <ThemePicker themes={listThemes()} />
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
