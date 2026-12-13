"use client";

import { useState } from "react";
import { Button, Label, Select } from "@/components/ui/primitives";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";

type Shell = "ps" | "az";

const DEFAULT_DESCRIPTION = (
  <>
    Creates the Entra app, uploads the public <code className="font-mono">.cer</code> and grants its permissions. Run it as a Global
    Administrator.
  </>
);

/**
 * "View setup script" button and the side panel it opens: the script, a Copy button and, when
 * there is an Azure CLI version too, a dropdown to pick PowerShell or Azure CLI.
 */
export function SetupScriptButton({
  scripts,
  appName,
  testId,
  description = DEFAULT_DESCRIPTION,
}: {
  scripts: { powerShell: string; azCli?: string };
  /** Which app the script is for, shown under the panel title. */
  appName: string;
  testId: string;
  /** What the script does, shown above it. */
  description?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [shell, setShell] = useState<Shell>("ps");
  const [copied, setCopied] = useState(false);
  const script = shell === "az" && scripts.azCli ? scripts.azCli : scripts.powerShell;

  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} data-testid={testId}>
        View setup script
      </Button>
      {open && (
        <SidePanel
          title="Setup script"
          subtitle={appName}
          onClose={() => setOpen(false)}
          testId={`${testId}-panel`}
          wide
          footer={
            <PanelActions onCancel={() => setOpen(false)} cancelLabel="Close">
              <Button
                type="button"
                variant="solid"
                onClick={() => {
                  void navigator.clipboard.writeText(script);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? "Copied" : "Copy script"}
              </Button>
            </PanelActions>
          }
        >
          <p className="text-xs text-fg-muted">{description}</p>
          {scripts.azCli && <div>
            <Label htmlFor={`${testId}-shell`}>Script for</Label>
            <Select id={`${testId}-shell`} value={shell} onChange={(e) => setShell(e.target.value as Shell)} data-testid={`${testId}-shell`}>
              <option value="ps">PowerShell</option>
              <option value="az">Azure CLI</option>
            </Select>
          </div>}
          <pre className="max-h-[60vh] overflow-auto rounded-lg border border-border bg-bg p-3 font-mono text-[12px] leading-relaxed text-fg" data-testid={`${testId}-code`}>
            {script}
          </pre>
        </SidePanel>
      )}
    </>
  );
}
