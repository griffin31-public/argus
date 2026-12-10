"use client";

import { useState } from "react";
import { Button, Input, Label } from "@/components/ui/primitives";

export interface TemplateVariable {
  name: string;
  value: string;
}

const MAX_IMAGE_BYTES = 200 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif"];

/**
 * Organization-wide template variables (Settings → Template variables): each one is
 * {{name}} in any report template. Text values are filled in as text; an image (a logo)
 * is shown as a picture.
 */
export function TemplateVariablesEditor({
  value,
  onChange,
}: {
  value: TemplateVariable[];
  onChange: (next: TemplateVariable[]) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<TemplateVariable>) =>
    onChange(value.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const remove = (i: number) => onChange(value.filter((_, j) => j !== i));

  function readImage(file: File | undefined, done: (dataUrl: string) => void) {
    setError(null);
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) return setError("Use a PNG, JPEG or GIF image.");
    if (file.size > MAX_IMAGE_BYTES) return setError("The image must be 200 KB or smaller.");
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.readAsDataURL(file);
  }

  return (
    <div className="space-y-4" data-testid="template-variables">
      <p className="text-[12px] text-fg-muted">
        Use them in any template as <code>{"{{name}}"}</code>. Names use lower-case letters, digits and _.
      </p>
      {value.map((v, i) => {
        const isImage = v.value.startsWith("data:");
        return (
          <div key={i} className="space-y-2 rounded-lg border border-border-subtle p-3" data-testid="template-variable">
            <div>
              <Label htmlFor={`var-name-${i}`}>Name</Label>
              <Input
                id={`var-name-${i}`}
                value={v.name}
                onChange={(e) => set(i, { name: e.target.value.toLowerCase() })}
                placeholder="contact_email"
                className="font-mono text-xs"
                data-testid="template-variable-name"
              />
            </div>
            {isImage ? (
              <div>
                <Label>Image</Label>
                {/* eslint-disable-next-line @next/next/no-img-element -- a data URL preview */}
                <img src={v.value} alt={v.name} className="max-h-12 max-w-[240px] rounded border border-border-subtle bg-white p-1" />
                <Input
                  type="file"
                  accept={IMAGE_TYPES.join(",")}
                  onChange={(e) => readImage(e.target.files?.[0], (url) => set(i, { value: url }))}
                  className="mt-2 text-xs"
                  aria-label="Replace image"
                />
              </div>
            ) : (
              <div>
                <Label htmlFor={`var-value-${i}`}>Value</Label>
                <Input
                  id={`var-value-${i}`}
                  value={v.value}
                  onChange={(e) => set(i, { value: e.target.value })}
                  placeholder="it@contoso.com"
                  data-testid="template-variable-value"
                />
              </div>
            )}
            <Button variant="ghost" size="sm" onClick={() => remove(i)}>
              Remove
            </Button>
          </div>
        );
      })}
      {error && <p className="text-[12px] text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => onChange([...value, { name: "", value: "" }])} data-testid="add-text-variable">
          Add text
        </Button>
        <label className="inline-flex cursor-pointer items-center rounded-md border border-border px-3 py-1 text-xs font-medium text-fg hover:bg-surface-2">
          Add image
          <input
            type="file"
            accept={IMAGE_TYPES.join(",")}
            className="sr-only"
            data-testid="add-image-variable"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              const name = value.some((v) => v.name === "logo") ? "" : "logo";
              readImage(file, (url) => onChange([...value, { name, value: url }]));
            }}
          />
        </label>
      </div>
    </div>
  );
}
