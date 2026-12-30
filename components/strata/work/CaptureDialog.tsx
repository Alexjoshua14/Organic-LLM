"use client";

import type { UIMessage } from "ai";
import type { WorkCapture } from "@/lib/strata/work/capture";
import type { Clip } from "@/lib/strata/work/document";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

import { Action, actions, Field, muted, Note } from "./controls";

import {
  captureTargetsAction,
  openCaptureTargetAction,
} from "@/app/sandbox/prototypes/strata/capture-actions";
import { saveStrataChangesAction } from "@/app/sandbox/prototypes/strata/actions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/third-party/ui/dialog";
import { clientRandomUUID } from "@/lib/client-uuid";
import {
  attachCapture,
  captureLinks,
  captureReply,
  recipeExcerpt,
} from "@/lib/strata/work/capture";
import {
  createLocalStrataPage,
  getLocalOnlyMode,
  getLocalStrataPage,
  listLocalStrataPages,
  saveLocalStrataPage,
} from "@/lib/strata/local-store";
import { acceptStrataRevision } from "@/lib/strata/revision";
import { encodeStrataChanges } from "@/lib/strata/save-payload";
import { createStrataSaveQueue } from "@/lib/strata/save-queue";
import { resolveEditorStart } from "@/lib/strata/editor-document";

type Targets = NonNullable<Awaited<ReturnType<typeof captureTargetsAction>>>;
type Input = WorkCapture | { threadId: string; message: UIMessage; text: string };

const root = "/sandbox/prototypes/strata";

export function CaptureDialog({ input, onClose }: { input: Input; onClose: () => void }) {
  const router = useRouter();
  const path = usePathname();
  const [capture] = useState(() =>
    "message" in input
      ? captureReply(input.threadId, input.message, input.text)
      : { ...input, links: captureLinks(input.links) }
  );
  const [clipId] = useState(clientRandomUUID);
  const [targets, setTargets] = useState<Targets>();
  const [destination, setDestination] = useState("new");
  const [title, setTitle] = useState("");
  const [passage, setPassage] = useState(capture.text);
  const [card, setCard] = useState(-1);
  const [chosen, setChosen] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const recipe = capture.recipes?.[card];
  const body = recipe ? recipeExcerpt(recipe) : passage;
  const fresh = destination === "new" || destination === "device";
  const validLength = body.trim().length > 0 && body.length <= 24000;

  useEffect(() => {
    let active = true;

    async function load() {
      const targets = await captureTargetsAction();

      if (!targets) throw new Error();
      const local = await listLocalStrataPages();
      const pages = [
        ...targets.pages.filter((p) => !getLocalOnlyMode(p.id)),
        ...local
          .filter((p) => p.id.startsWith("local-") && p.owner_id === targets.ownerId)
          .map((p) => ({ id: p.id, title: p.title + " · On device" })),
      ];

      if (active) setTargets({ ownerId: targets.ownerId, pages });
    }
    void load().catch(() => {
      if (active) setError("Couldn’t open your Strata library. Check access and try again.");
    });

    return () => {
      active = false;
    };
  }, []);

  const save = async () => {
    if (!targets || !validLength || busy) return;
    const { ownerId } = targets;
    const local = destination === "device" || destination.startsWith("local-");
    const clip: Clip = {
      id: clipId,
      origin: capture.origin,
      title: recipe?.title.slice(0, 300) || capture.title.slice(0, 300),
      body: body.trim(),
      links: capture.links.filter((_, index) => chosen.includes(index)),
    };

    setBusy(true);
    setError("");
    try {
      const initial = local
        ? fresh
          ? await createLocalStrataPage(title, ownerId)
          : await getLocalStrataPage(destination)
        : await openCaptureTargetAction({ ownerId, title, id: fresh ? undefined : destination });

      if (!initial || initial.page.owner_id !== ownerId) throw new Error();
      const pageId = initial.page.id;

      if (fresh) {
        // A failed write can be retried on the same page, without creating a second one.
        setTargets({
          ownerId,
          pages: [{ id: pageId, title: initial.page.title }, ...targets.pages],
        });
        setDestination(pageId);
      }
      if (!local) {
        const copy = await getLocalStrataPage(pageId);

        if (
          getLocalOnlyMode(pageId) ||
          !acceptStrataRevision(initial.page) ||
          resolveEditorStart(initial, copy, true, false).kind !== "ready"
        ) {
          setError(
            "This page has a different device copy. Open it in Strata and resolve that first."
          );

          return;
        }
      }
      const updated = attachCapture(initial, clip, recipe);

      if (updated !== initial) {
        const queue = createStrataSaveQueue(initial, local, {
          device: saveLocalStrataPage,
          cloud: async (changes) => saveStrataChangesAction(await encodeStrataChanges(changes)),
          observe: (revision) => acceptStrataRevision(initial.page, revision),
        });

        queue.setDocument(updated);
        if (local) await queue.backup();
        else await queue.sync();
      }
      router.push(`${root}/${pageId}`);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message.startsWith("This page already has a draft")
          ? err.message
          : "Couldn’t confirm the save. Check the page before retrying."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="organic-lumen-scope max-h-dvh overflow-y-auto rounded-2xl p-inset-lg">
        <DialogTitle className="pr-inset-2xl text-xl font-medium">Bring to Strata</DialogTitle>
        <DialogDescription>
          Keep a copy with a link back. Only the material below goes to this page. No model runs.
        </DialogDescription>
        <fieldset className="min-w-0 space-y-stack-md" disabled={busy}>
          {!!capture.recipes?.length && (
            <label className="block space-y-stack-xs text-sm">
              What to keep
              <select
                className="organic-lumen-field block min-h-11 w-full rounded-xl border bg-background px-inset-md"
                value={card}
                onChange={(e) => setCard(Number(e.target.value))}
              >
                <option value={-1}>Selected text</option>
                {capture.recipes.map((r, i) => (
                  <option key={i} value={i}>
                    Editable recipe · {r.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Note
            label={recipe ? "Recipe card to copy" : "Edit or shorten this excerpt"}
            value={body}
            readOnly={!!recipe}
            onChange={(e) => setPassage(e.target.value)}
          />
          {body.length > 24000 && (
            <p className={muted}>Shorten the excerpt to 24,000 characters or fewer.</p>
          )}
          {capture.links.length > 0 && (
            <details>
              <summary className="organic-focus min-h-11 cursor-pointer rounded-lg text-sm">
                Include source links · {chosen.length} selected
              </summary>
              <div className="max-h-52 overflow-y-auto">
                {capture.links.map((link, index) => (
                  <label
                    key={link.url}
                    className="flex min-h-11 items-center gap-inline-md text-sm wrap-anywhere"
                  >
                    <input
                      className="organic-focus size-5 shrink-0 accent-foreground"
                      type="checkbox"
                      checked={chosen.includes(index)}
                      disabled={chosen.length >= 24 && !chosen.includes(index)}
                      onChange={(e) =>
                        setChosen(
                          e.target.checked ? [...chosen, index] : chosen.filter((i) => i !== index)
                        )
                      }
                    />
                    <span>
                      {link.title}
                      <span className="block text-xs text-muted-foreground">{link.url}</span>
                    </span>
                  </label>
                ))}
              </div>
            </details>
          )}
          <label className="block space-y-stack-xs text-sm">
            Destination
            <select
              aria-label="Destination"
              className="organic-lumen-field block min-h-11 w-full rounded-xl border bg-background px-inset-md"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
            >
              <option value="new">New synced page</option>
              <option value="device">New page on this device</option>
              {targets?.pages.map((p) => (
                <option key={p.id} value={p.id} disabled={path === `${root}/${p.id}`}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          {fresh && (
            <Field
              label="Page title"
              placeholder="Untitled"
              maxLength={255}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          )}
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className={actions}>
          <Action
            variant="default"
            disabled={!targets || busy || !validLength}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save and open"}
          </Action>
          <Action variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Action>
        </div>
      </DialogContent>
    </Dialog>
  );
}
