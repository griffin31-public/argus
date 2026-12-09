"use client";

import { useState } from "react";
import { Input } from "@/components/ui/primitives";

export interface GroupOption {
  id: string;
  name: string;
  memberCount: number;
}

/** "Send to": type a group name, pick it from the suggestions; picked groups show as removable tags. */
export function GroupLookup({
  groups,
  value,
  onChange,
}: {
  groups: GroupOption[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const picked = value.map((id) => groups.find((g) => g.id === id)).filter((g): g is GroupOption => Boolean(g));
  const q = query.trim().toLowerCase();
  const matches = groups.filter((g) => !value.includes(g.id) && (!q || g.name.toLowerCase().includes(q))).slice(0, 8);

  function pick(id: string) {
    onChange([...value, id]);
    setQuery("");
  }

  return (
    <div className="space-y-2" data-testid="job-recipient-groups">
      {picked.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {picked.map((g) => (
            <span key={g.id} className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs text-fg" data-testid={`job-group-${g.id}`}>
              {g.name}
              <span className="text-fg-muted">· {g.memberCount}</span>
              <button type="button" aria-label={`Remove ${g.name}`} className="text-fg-muted hover:text-danger" onClick={() => onChange(value.filter((id) => id !== g.id))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        <Input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && matches[0]) {
              e.preventDefault();
              pick(matches[0].id);
            }
          }}
          placeholder={groups.length ? "Type a group name…" : "No groups yet: create one under Groups"}
          disabled={groups.length === 0}
          aria-label="Find a group"
          aria-autocomplete="list"
          data-testid="job-group-lookup"
        />
        {open && matches.length > 0 && (
          <ul role="listbox" className="absolute z-10 mt-1 w-full divide-y divide-border-subtle overflow-hidden rounded-md border border-border-subtle bg-surface shadow-lg">
            {matches.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(g.id)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2/60"
                  data-testid={`job-group-option-${g.id}`}
                >
                  <span className="text-fg">{g.name}</span>
                  <span className="text-xs text-fg-muted">{g.memberCount} {g.memberCount === 1 ? "person" : "people"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
