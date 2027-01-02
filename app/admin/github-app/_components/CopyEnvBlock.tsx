"use client";

import { useState } from "react";

import { Button } from "@/components/third-party/ui/button";

/** The env block, selectable and copyable. Never written to storage or logs. */
export function CopyEnvBlock({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="flex flex-col gap-stack-sm">
      <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-muted/20 p-inset-md font-mono text-xs">
        {value}
      </pre>
      <div>
        <Button
          type="button"
          onClick={() =>
            void navigator.clipboard.writeText(value).then(
              () => setCopied(true),
              () => setCopied(false)
            )
          }
        >
          {copied ? "Copied" : "Copy env vars"}
        </Button>
      </div>
    </div>
  );
}
