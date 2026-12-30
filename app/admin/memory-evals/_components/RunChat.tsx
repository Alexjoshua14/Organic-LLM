"use client";

import type { EvalDetail } from "@/lib/admin/memory-evals/contracts";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, MessageCircle } from "lucide-react";

import { AccessLost, methodName, requestEvaluation } from "./eval-client";

import { Button } from "@/components/third-party/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/third-party/ui/sheet";
import { Textarea } from "@/components/third-party/ui/textarea";
import {
  EVAL_HISTORY_LENGTH,
  EVAL_QUESTION_LENGTH,
  EVAL_ROUTE,
} from "@/lib/admin/memory-evals/contracts";

type Focus = { index?: number } | null;
type Turn = { question: string; answer: string; index?: number };

export function RunChat({
  run,
  focus,
  onChange,
  onDenied,
}: {
  run: EvalDetail;
  focus: Focus;
  onChange: (next: Focus) => void;
  onDenied: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const request = useRef<AbortController | null>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const selected = focus && focus.index !== undefined ? run.cases[focus.index] : undefined;
  const visible = turns.filter((turn) => turn.index === selected?.index);
  const suggestions = selected
    ? ["What evidence explains this outcome?", "How did the other methods handle this case?"]
    : ["Where did screening miss candidates?", "Which checks still lack evidence?"];

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [pending, turns, focus]);

  function close() {
    request.current?.abort();
    request.current = null;
    setPending("");
    setDraft("");
    setError("");
    onChange(null);
  }

  async function ask() {
    const question = draft.trim();

    if (!question || request.current) return;
    const controller = new AbortController();

    request.current = controller;
    setPending(question);
    setError("");
    setDraft("");
    try {
      const { id, reply } = await requestEvaluation<{ id: string; reply: string }>(
        `${EVAL_ROUTE}/${run.id}/chat`,
        {
          question,
          index: selected?.index,
          previousQuestions: visible.slice(-EVAL_HISTORY_LENGTH).map((item) => item.question),
        },
        controller.signal
      );

      if (controller.signal.aborted) return;
      if (id !== run.id) throw new Error("The reply did not match the selected run.");
      setTurns((prev) => [...prev, { question, answer: reply, index: selected?.index }].slice(-30));
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof AccessLost) return onDenied();
      setError(reason instanceof Error ? reason.message : "Unable to respond.");
      setDraft(question);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending("");
      }
    }
  }

  return (
    <Sheet open={!!focus} onOpenChange={(open) => (open ? onChange({}) : close())}>
      <SheetTrigger asChild>
        <Button className="min-h-11" type="button">
          <MessageCircle aria-hidden />
          Ask Organic
        </Button>
      </SheetTrigger>
      <SheetContent
        overlayPriority="chrome"
        className="w-full gap-inline-md sm:max-w-lg motion-reduce:animate-none"
      >
        <SheetHeader className="space-y-stack-xs border-b border-border/70 pr-12">
          <SheetTitle>Ask Organic</SheetTitle>
          <SheetDescription>
            {selected
              ? `${selected.title} · ${methodName[selected.arm]}`
              : "Run summary and failed cases"}{" "}
            · {run.id.slice(0, 8)}
          </SheetDescription>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Read-only. This uses the admin plan. The model receives fictional evidence, your
            question and up to {EVAL_HISTORY_LENGTH} earlier questions here, with zero retention
            requested. Keep personal details out.
          </p>
        </SheetHeader>
        <div
          ref={transcript}
          role="log"
          aria-label="Conversation about this evaluation"
          className="min-h-0 flex-1 space-y-stack-lg overflow-y-auto px-inset-lg text-sm leading-relaxed"
        >
          {!visible.length && !pending && (
            <div className="space-y-stack-sm">
              <p className="text-sm text-muted-foreground">Start with a question</p>
              {suggestions.map((suggestion) => (
                <Button
                  key={suggestion}
                  type="button"
                  variant="outline"
                  className="h-auto min-h-11 w-full justify-start whitespace-normal text-left"
                  onClick={() => {
                    setDraft(suggestion);
                    field.current?.focus();
                  }}
                >
                  {suggestion}
                </Button>
              ))}
            </div>
          )}
          {visible.map(({ question, answer }, i) => (
            <div key={i} className="space-y-stack-md">
              <p className="ml-auto w-fit max-w-full whitespace-pre-wrap break-words rounded-2xl bg-muted px-inset-lg py-inset-md">
                {question}
              </p>
              <p className="whitespace-pre-wrap break-words">{answer}</p>
            </div>
          ))}
          {pending && (
            <div className="space-y-stack-md">
              <p className="break-words">{pending}</p>
              <p role="status">Reading this run…</p>
            </div>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </div>
        <form
          className="space-y-stack-sm p-inset-lg"
          onSubmit={(event) => {
            event.preventDefault();
            void ask();
          }}
        >
          <Textarea
            ref={field}
            aria-label="Question about the selected run"
            placeholder="Ask about this run…"
            value={draft}
            maxLength={EVAL_QUESTION_LENGTH}
            disabled={!!pending}
            className="max-h-48 resize-none"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void ask();
              }
            }}
          />
          <div className="flex items-center justify-between gap-inline-sm">
            <p className="text-xs text-muted-foreground">Chat clears when you switch runs.</p>
            <Button type="submit" className="min-h-11" disabled={!!pending || !draft.trim()}>
              <ArrowUp aria-hidden />
              Send
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
