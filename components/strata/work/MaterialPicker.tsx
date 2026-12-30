"use client";

import type { WorkRequest } from "@/lib/strata/work/assistance";
import type { WorkSource } from "@/lib/strata/work/sources";
import type { Artifact } from "@/lib/strata/work/document";

import { useRef, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { Action, actions, disclosure, muted, Note, panel } from "./controls";

import {
  MAX_PASSAGES,
  MAX_SHARED_ARTIFACT,
  PASSAGE_LIMIT,
  SCOUT_MODEL,
  shouldSplitReadings,
} from "@/lib/strata/work/assistance";
import { titleOf } from "@/lib/strata/work/document";
import { Textarea } from "@/components/third-party/ui/textarea";

export type Material = {
  sources: WorkSource[];
  artifact?: Artifact;
  direction: string;
  observation?: string;
};
export type Disclosure = {
  excerpts: Record<string, string>;
  direction: boolean;
  artifact: boolean;
  observation: boolean;
  freshReader: boolean;
  route: WorkRequest["route"];
  scoutFocus: string;
};

export const shareNothing: Disclosure = {
  excerpts: {},
  direction: false,
  artifact: false,
  observation: false,
  freshReader: false,
  route: "single",
  scoutFocus: "",
};

const kinds = {
  "Memory copy": "note",
  Conversation: "conversation",
  "Rabbit Hole": "draft",
  Note: "note",
  "Web page": "web",
  "Search excerpt": "excerpt",
  Link: "excerpt",
  "Strata draft": "draft",
} as const;

export function collectDisclosure(material: Material, share: Disclosure) {
  const selected = material.sources.filter((s) => share.excerpts[s.id] !== undefined);
  const passages = selected.map(({ id, type }) => ({
    kind: kinds[type],
    text: share.excerpts[id]!.trim(),
  }));
  const route = passages.length < 2 ? "single" : share.route;

  return {
    selected,
    valid:
      selected.every(
        (s) => s.text.includes(share.excerpts[s.id]!) && !!share.excerpts[s.id]!.trim()
      ) && new Set(passages.map((p) => p.text)).size === passages.length,
    payload: {
      ...(route !== "single" && share.scoutFocus.trim() && { scoutFocus: share.scoutFocus.trim() }),
      route,
      passages,
      freshReader: share.artifact && share.freshReader,
      ...(share.artifact && { artifact: material.artifact }),
      ...(share.direction && { direction: material.direction }),
      ...(share.observation && { observation: material.observation }),
    },
  };
}

function Check({
  checked,
  onChange,
  disabled,
  children,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-inline-md text-sm wrap-anywhere">
      <input
        type="checkbox"
        className="organic-focus size-5 shrink-0 accent-foreground"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
}

function Passage({
  source,
  value,
  onChange,
  full,
}: {
  source: WorkSource;
  value?: string;
  onChange: (text?: string) => void;
  full: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const included = value !== undefined;

  return (
    <div className="space-y-stack-sm">
      <Check
        checked={included}
        onChange={(on) => onChange(on ? source.text.slice(0, PASSAGE_LIMIT) : undefined)}
        disabled={full && !included}
      >
        {source.title} · {source.type}
      </Check>
      {included && (
        <>
          <Textarea
            aria-label={`Shared excerpt from ${source.title}`}
            className="max-h-52 rounded-xl"
            rows={3}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            maxLength={PASSAGE_LIMIT}
          />
          <div className={actions}>
            <span className={muted}>
              {value.length.toLocaleString()} of {source.text.length.toLocaleString()} characters
            </span>
            <Action variant="ghost" onClick={() => onChange(source.text.slice(0, PASSAGE_LIMIT))}>
              Reset
            </Action>
          </div>
          {(!source.text.includes(value) || !value.trim()) && (
            <p role="alert" className={muted}>
              Keep a verbatim passage so quotes can be traced. Put changes in your request.
            </p>
          )}
          <details>
            <summary className={disclosure}>
              Select a different passage
              <ChevronDown className="size-4" aria-hidden />
            </summary>
            <Textarea
              ref={ref}
              readOnly
              aria-label={`Full text of ${source.title}`}
              value={source.text}
              className="max-h-72"
            />
            <Action
              className="mt-stack-sm"
              onClick={() => {
                const el = ref.current;

                if (el && el.selectionEnd > el.selectionStart)
                  onChange(
                    el.value.slice(
                      el.selectionStart,
                      Math.min(el.selectionStart + PASSAGE_LIMIT, el.selectionEnd)
                    )
                  );
              }}
            >
              Use highlighted text
            </Action>
            <p className={muted}>Up to {PASSAGE_LIMIT.toLocaleString()} characters per passage.</p>
          </details>
        </>
      )}
    </div>
  );
}

export function MaterialPicker({
  material,
  value,
  onChange,
}: {
  material: Material;
  value: Disclosure;
  onChange: (next: Disclosure) => void;
}) {
  const { artifact, direction, observation, sources } = material;
  const patch = (next: Partial<Disclosure>) => onChange({ ...value, ...next });
  const { selected, payload, valid } = collectDisclosure(material, value);
  const readers = shouldSplitReadings(payload.route, payload.passages);
  const usable = sources.filter((s) => !!s.text.trim());
  const long = artifact && JSON.stringify(artifact).length > MAX_SHARED_ARTIFACT;

  return (
    <div className={panel}>
      <h3 className="font-medium">What to share this time</h3>
      <p className={muted}>
        Only your request and checked material. No memory lookups, thread history or web searches.
      </p>
      {artifact && (
        <>
          <Check
            checked={value.artifact}
            disabled={long}
            onChange={(artifact) => patch({ artifact, freshReader: false })}
          >
            {titleOf(artifact) || "Current draft"} · full {artifact.kind}
          </Check>
          {long && (
            <p className={muted}>
              This draft is too long to include. You can share a shorter passage instead.
            </p>
          )}
          {value.artifact && (
            <details>
              <summary className={disclosure}>
                Inspect shared fields
                <ChevronDown className="size-4" aria-hidden />
              </summary>
              <pre className="max-h-64 overflow-y-auto text-sm whitespace-pre-wrap wrap-anywhere">
                {JSON.stringify(artifact, null, 2)}
              </pre>
            </details>
          )}
        </>
      )}
      {!!direction.trim() && (
        <Check
          checked={value.direction}
          disabled={direction.length > 2000}
          onChange={(direction) => patch({ direction })}
        >
          Page preference · {direction}
          {direction.length > 2000 && " (too long)"}
        </Check>
      )}
      {!!observation?.trim() && (
        <Check
          checked={value.observation}
          disabled={observation.length > 2000}
          onChange={(observation) => patch({ observation })}
        >
          Cook notes · {observation}
          {observation.length > 2000 && " (too long)"}
        </Check>
      )}
      {usable.length > 0 && (
        <div className="space-y-stack-sm border-t pt-stack-sm">
          <p className={muted}>Choose up to {MAX_PASSAGES} passages. Trim each before sending.</p>
          {usable.map((source) => (
            <Passage
              key={source.id}
              source={source}
              full={selected.length >= MAX_PASSAGES}
              value={value.excerpts[source.id]}
              onChange={(text) => {
                const excerpts = { ...value.excerpts };

                if (text === undefined) delete excerpts[source.id];
                else excerpts[source.id] = text;
                patch({ excerpts });
              }}
            />
          ))}
          {!valid && (
            <p className={muted} role="alert">
              Choose distinct, unchanged passages before sending.
            </p>
          )}
        </div>
      )}
      {selected.length >= 2 && (
        <label className="block space-y-stack-xs text-sm">
          How to read the passages
          <select
            className="organic-lumen-field block min-h-11 w-full rounded-xl border bg-background px-inset-md"
            value={value.route}
            onChange={(e) => patch({ route: e.target.value as WorkRequest["route"] })}
          >
            <option value="single">One model</option>
            <option value="parallel">Scouts and full passages</option>
            <option value="extract">Scouts and excerpts only</option>
          </select>
        </label>
      )}
      {readers && (
        <>
          <p className={muted}>
            {selected.length} parallel {SCOUT_MODEL.name} scouts each see one passage and the hint
            below. Your request goes only to the lead. Extra calls may cost more.
          </p>
          <Note
            label="Optional hint for the scouts"
            value={value.scoutFocus}
            maxLength={400}
            placeholder="What should they look for?"
            onChange={(e) => patch({ scoutFocus: e.target.value })}
          />
          <p className={muted}>
            {payload.route === "extract"
              ? "The lead gets only exact quotes from these passages. This can miss context. A failed scout leaves a gap."
              : "The lead gets the full passages and the scouts’ findings."}
          </p>
        </>
      )}
      {value.artifact && artifact && (
        <Check checked={value.freshReader} onChange={(freshReader) => patch({ freshReader })}>
          Invite a separate first impression from {SCOUT_MODEL.name} ·{" "}
          {artifact.kind === "recipe"
            ? "ingredients without notes, steps and servings only"
            : artifact.kind === "note"
              ? "note text without title"
              : "colors and size only"}
        </Check>
      )}
      <p className={muted}>
        {1 + (readers ? selected.length : 0) + Number(payload.freshReader)} model{" "}
        {readers || payload.freshReader ? "calls" : "call"} · zero data retention required
      </p>
    </div>
  );
}
