"use client";

import { Fragment, type ReactNode } from "react";

import { KeyboardShortcutKbd } from "./keyboard-shortcut-kbd";
import { SubmitKeycaps } from "./submit-keycaps";

import { useIsAdmin } from "@/hooks/use-is-admin";
import { useSubmitOnEnter } from "@/hooks/use-mobile";
import { useIsApplePlatform } from "@/hooks/use-onboarding";
import { useSubmitBinding } from "@/hooks/use-submit-binding";
import { describeSubmitBinding, plainEnterSends } from "@/lib/core-input/submit-binding";
import {
  KEYBOARD_SHORTCUT_SCOPES,
  KEYBOARD_SHORTCUT_SCOPE_LABELS,
  describeShortcut,
  formatShortcutKey,
  keyboardShortcutsByScope,
} from "@/lib/onboarding/keyboard-shortcuts";

function ShortcutRow({
  label,
  hint,
  spoken,
  children,
}: {
  label: string;
  hint?: string;
  spoken: string;
  children: ReactNode;
}) {
  return (
    <li className="flex items-center justify-between gap-inline-md py-stack-sm">
      <div className="min-w-0">
        <p className="text-sm text-foreground">{label}</p>
        {hint ? <p className="text-xs leading-snug text-muted-foreground">{hint}</p> : null}
      </div>
      <span aria-label={spoken} className="flex shrink-0 items-center gap-1" role="img">
        {children}
      </span>
    </li>
  );
}

/** Guide → Shortcuts: grouped, labelled for this platform, filtered to what this person can use. */
export function GuideShortcutsTab() {
  const apple = useIsApplePlatform();
  const isAdmin = useIsAdmin() === true;
  const audience = { apple, isAdmin };
  // Arcadia's send key is the person's own choice, so show the one they have. Touch has none.
  const keyboard = useSubmitOnEnter();
  const arcadia = useSubmitBinding();

  return (
    <div className="flex flex-col gap-stack-2xl px-5 py-5 sm:px-6">
      <p className="text-xs leading-relaxed text-muted-foreground">
        Shortcuts work with a keyboard on desktop.
        {apple ? " ⌘ is Command, ⌥ is Option, ⇧ is Shift and ⌃ is Control." : null}
      </p>
      {KEYBOARD_SHORTCUT_SCOPES.map((scope) => {
        const rows = keyboardShortcutsByScope(scope, audience);

        if (rows.length === 0) return null;

        const headingId = `guide-shortcuts-${scope}`;

        return (
          <section key={scope} aria-labelledby={headingId} className="flex flex-col gap-stack-xs">
            <h3
              className="text-2xs font-medium uppercase tracking-[0.16em] text-muted-foreground/80"
              id={headingId}
            >
              {KEYBOARD_SHORTCUT_SCOPE_LABELS[scope]}
            </h3>
            <ul className="divide-y divide-border/30">
              {rows.map((row) => (
                <Fragment key={row.id}>
                  <ShortcutRow
                    hint={row.hint}
                    label={row.label}
                    spoken={describeShortcut(row.keys, apple)}
                  >
                    {row.keys.map((key) => (
                      <KeyboardShortcutKbd key={key}>
                        {formatShortcutKey(key, apple)}
                      </KeyboardShortcutKbd>
                    ))}
                  </ShortcutRow>
                  {row.id === "send-message" && keyboard ? (
                    <ShortcutRow
                      hint={`${plainEnterSends(arcadia) ? "Shift+Enter" : "Enter"} adds a line. Change it in Settings → Chats`}
                      label="Send in Arcadia"
                      spoken={describeSubmitBinding(arcadia, apple)}
                    >
                      <SubmitKeycaps apple={apple} steps={arcadia.steps} />
                    </ShortcutRow>
                  ) : null}
                </Fragment>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
