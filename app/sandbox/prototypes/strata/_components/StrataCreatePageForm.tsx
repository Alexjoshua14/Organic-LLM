"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Plus } from "lucide-react";

import { createAndOpenStrataPageAction } from "../actions";

import { glass } from "@/components/design-system/primitives";
import { Button } from "@/components/third-party/ui/button";
import { cn } from "@/lib/utils";
import { createLocalStrataPage } from "@/lib/strata/local-store";

export function StrataCreatePageForm({
  dbAvailable,
  ownerId,
}: {
  dbAvailable: boolean;
  ownerId: string;
}) {
  const router = useRouter();
  const creating = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create(data: FormData) {
    if (creating.current) return;
    creating.current = true;
    setBusy(true);
    setError("");
    try {
      const result = dbAvailable
        ? await createAndOpenStrataPageAction(data)
        : {
            pageId: (await createLocalStrataPage(String(data.get("title") ?? ""), ownerId)).page.id,
          };

      if (!result.pageId) {
        setError(result.error || "Couldn’t create a page. Try again.");

        return;
      }
      router.push(`/sandbox/prototypes/strata/${result.pageId}`);
    } catch {
      setError(
        dbAvailable
          ? "Couldn’t create a page. Check your connection and try again."
          : "Couldn’t save a page on this device. Check your browser storage."
      );
    } finally {
      creating.current = false;
      setBusy(false);
    }
  }

  return (
    <form
      className="relative w-full max-w-xl space-y-stack-sm"
      onSubmit={(event) => {
        event.preventDefault();
        void create(new FormData(event.currentTarget));
      }}
    >
      <div
        className={cn(
          glass({ opaque: true }),
          "organic-lumen-field flex min-w-0 items-center gap-inline-sm rounded-full p-1"
        )}
      >
        <input
          name="title"
          aria-label="Page title"
          maxLength={255}
          // The whole field glows on focus. outline-hidden keeps the forced-colors outline.
          className="min-h-11 min-w-0 flex-1 rounded-full bg-transparent px-inset-lg text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-hidden"
          type="text"
          autoComplete="off"
          placeholder="Untitled"
        />
        <Button
          type="submit"
          disabled={busy}
          className="min-h-11 shrink-0 rounded-full px-inset-lg"
        >
          <Plus aria-hidden />
          {busy ? "Creating…" : dbAvailable ? "New page" : "New local page"}
        </Button>
      </div>
      {error && (
        <p className="px-inset-md text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
