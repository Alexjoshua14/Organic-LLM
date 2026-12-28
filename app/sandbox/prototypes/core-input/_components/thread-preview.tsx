import { LAB_THREAD } from "../_lib/lab-messages";

import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

// `mt-auto` keeps a short thread beside the composer when the stage is taller than it.
const THREAD_STACK_CLASS =
  "mt-auto flex w-full flex-col gap-4 px-1 pb-4 pt-1 sm:gap-6 sm:pb-6 sm:pt-2";

/** Placeholder thread so the composer sits under messages, as it does on a chat page. */
export function ThreadPreview() {
  return (
    <div className={THREAD_STACK_CLASS}>
      {LAB_THREAD.map((message) =>
        message.role === "user" ? (
          <div key={message.id} className="max-w-4/5 w-fit self-end overflow-hidden">
            <div className={cn(glass(), "rounded-lg p-4")}>
              <p className="text-sm leading-6 text-foreground">{message.text}</p>
            </div>
          </div>
        ) : (
          <div key={message.id} className="max-w-[88%] rounded-lg p-4">
            <p className="text-sm leading-6 text-foreground">{message.text}</p>
          </div>
        )
      )}
    </div>
  );
}
