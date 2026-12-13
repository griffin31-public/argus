"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import { SidePanel } from "@/components/ui/side-panel";

/**
 * A button that opens its content in the side panel. Use it instead of a collapsible section
 * (DESIGN.md: no toggles). Pass `open` / `onOpenChange` when something else on the page must
 * open it too; otherwise it keeps its own state.
 */
export function PanelButton({
  label,
  subtitle,
  testId,
  open,
  onOpenChange,
  children,
}: {
  label: string;
  subtitle?: React.ReactNode;
  testId?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const isOpen = open ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)} data-testid={testId}>
        {label}
      </Button>
      {isOpen && (
        <SidePanel title={label} subtitle={subtitle} onClose={() => setOpen(false)} testId={testId ? `${testId}-panel` : undefined} wide>
          {children}
        </SidePanel>
      )}
    </>
  );
}
