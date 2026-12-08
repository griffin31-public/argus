"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Label, Select } from "@/components/ui/primitives";
import { ActivityRuns } from "@/components/activity-runs";
import { ActivityLogs } from "@/components/activity-logs";

export type ActivityTab = "runs" | "logs";

export function ActivityClient({
  initialTab,
  initialSource,
}: {
  initialTab: ActivityTab;
  initialSource: "all" | "report" | "automation";
}) {
  const router = useRouter();
  const [tab, setTab] = useState<ActivityTab>(initialTab);

  function switchTab(next: ActivityTab) {
    setTab(next);
    router.replace(`/activity?tab=${next}`, { scroll: false });
  }

  return (
    <div className="space-y-4" data-testid="activity-page">
      <div className="max-w-xs">
        <Label htmlFor="activity-show">Show</Label>
        <Select id="activity-show" value={tab} onChange={(e) => switchTab(e.target.value as ActivityTab)} data-testid="activity-show">
          <option value="runs">Runs</option>
          <option value="logs">Logs &amp; events</option>
        </Select>
      </div>
      {tab === "runs" ? <ActivityRuns initialSource={initialSource} /> : <ActivityLogs />}
    </div>
  );
}
