"use client";

import type { Study } from "@/lib/strata/work/document";

import { useState } from "react";
import { ArrowLeftRight, Dices, Download, UnfoldHorizontal } from "lucide-react";

import { Action, actions, Field, muted, Note } from "./controls";

import { paintPair, studyRects, studySvg } from "@/lib/strata/work/artifacts";

const paints = [
  ["left", "Left ground"],
  ["center", "Center"],
  ["right", "Right ground"],
] as const;

export function StudyCanvas({
  study,
  onChange,
}: {
  study: Study;
  onChange?: (value: Study) => void;
}) {
  const [joined, setJoined] = useState(false);

  return (
    <div className="space-y-stack-lg">
      {onChange && (
        <Field
          label="Study name"
          value={study.title}
          onChange={(e) => onChange({ ...study, title: e.target.value })}
        />
      )}
      <figure className="space-y-stack-md">
        <svg
          className="aspect-2/1 w-full overflow-hidden rounded-2xl"
          viewBox="0 0 200 100"
          role="img"
          aria-label={
            joined
              ? "One uninterrupted band across both grounds"
              : "Two colored squares on different grounds"
          }
        >
          {studyRects(study, joined).map((rect, index) => (
            <rect key={index} {...rect} />
          ))}
        </svg>
        <figcaption className={muted}>
          {joined
            ? `One continuous color, ${study.center}. The two grounds change how it looks.`
            : "Which center feels warmer? Join them to check."}
        </figcaption>
        <div className={actions}>
          <Action aria-pressed={joined} onClick={() => setJoined(!joined)}>
            <UnfoldHorizontal aria-hidden />
            {joined ? "Separate" : "Join centers"}
          </Action>
          {onChange && (
            <>
              <Action onClick={() => onChange({ ...study, left: study.right, right: study.left })}>
                <ArrowLeftRight aria-hidden />
                Swap grounds
              </Action>
              <Action onClick={() => onChange({ ...study, ...paintPair() })}>
                <Dices aria-hidden />
                Surprise me
              </Action>
            </>
          )}
          <Action variant="ghost" asChild>
            <a
              download="color-study.svg"
              href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(studySvg(study))}`}
            >
              <Download aria-hidden />
              Save SVG
            </a>
          </Action>
        </div>
      </figure>
      {onChange ? (
        <>
          <div className="grid grid-cols-3 gap-inline-sm @xl:gap-inline-lg">
            {paints.map(([key, label]) => (
              <label key={key} className="min-w-0 space-y-stack-xs text-sm">
                <span>{label}</span>
                <input
                  type="color"
                  aria-label={label}
                  className="organic-focus block h-12 w-full cursor-pointer rounded-lg bg-transparent"
                  value={study[key]}
                  onChange={(e) => onChange({ ...study, [key]: e.target.value })}
                />
                <span className="font-mono text-xs text-muted-foreground">{study[key]}</span>
              </label>
            ))}
          </div>
          <label className="block text-sm">
            Center size · {study.size}%
            <input
              type="range"
              aria-label="Center size"
              min={10}
              max={90}
              value={study.size}
              className="organic-focus block min-h-11 w-full accent-foreground"
              onChange={(e) => onChange({ ...study, size: Number(e.target.value) })}
            />
          </label>
          <Note
            label="Studio notes"
            placeholder="Anything worth coming back to?"
            value={study.notes}
            onChange={(e) => onChange({ ...study, notes: e.target.value })}
          />
        </>
      ) : (
        study.notes && <p className="whitespace-pre-wrap wrap-anywhere">{study.notes}</p>
      )}
    </div>
  );
}
