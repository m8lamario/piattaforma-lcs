"use client";

import { useState } from "react";
import { Button } from "@/shared/ui/Button";
import { it } from "@/shared/i18n/it";

export function CopyIdButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="secondary"
      icon="copy"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? it.copiedShort : label}
    </Button>
  );
}
