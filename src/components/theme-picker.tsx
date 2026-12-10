"use client";

import { useState, useSyncExternalStore } from "react";
import { Label, Select } from "@/components/ui/primitives";

const DEFAULT = "default";
const STORAGE_KEY = "argus-palette";
const noSubscribe = () => () => {};

/** Apply a theme: load its CSS file and set data-theme; the default clears both. */
function applyTheme(id: string) {
  const el = document.documentElement;
  document.getElementById("argus-theme-css")?.remove();
  if (id === DEFAULT) {
    el.removeAttribute("data-theme");
    return;
  }
  const link = document.createElement("link");
  link.id = "argus-theme-css";
  link.rel = "stylesheet";
  link.href = `/themes/${id}.css`;
  document.head.appendChild(link);
  el.setAttribute("data-theme", id);
}

/** Color theme for this browser. Themes come from public/themes (see src/lib/themes.ts). */
export function ThemePicker({ themes }: { themes: { id: string; name: string }[] }) {
  // Start from what the pre-paint script in layout.tsx already applied (the server renders the default).
  const applied = useSyncExternalStore(
    noSubscribe,
    () => document.documentElement.getAttribute("data-theme") ?? DEFAULT,
    () => DEFAULT,
  );
  const [picked, setTheme] = useState<string | null>(null);
  const current = picked ?? applied;
  const theme = current === DEFAULT || themes.some((t) => t.id === current) ? current : DEFAULT;

  function onChange(id: string) {
    setTheme(id);
    applyTheme(id);
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      /* storage disabled: the theme lasts until the page reloads */
    }
  }

  return (
    <div>
      <Label htmlFor="theme-picker">Color theme</Label>
      <Select id="theme-picker" value={theme} onChange={(e) => onChange(e.target.value)} data-testid="theme-picker">
        <option value={DEFAULT}>Argus (default)</option>
        {themes.map((t) => (
          <option key={t.id} value={t.id}>{t.name}</option>
        ))}
      </Select>
      <p className="mt-1.5 text-[13px] text-fg-muted">Only changes this browser. Add your own by dropping a CSS file in public/themes.</p>
    </div>
  );
}
