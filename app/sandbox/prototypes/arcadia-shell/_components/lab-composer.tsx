import type { ComponentProps } from "react";
import type { Member } from "../_lib/scenes";

import { useRef } from "react";
import { Mic, X } from "lucide-react";

import { ComposerActionButton } from "@/components/chat/composer-action-button";
import { CoreInput } from "@/components/chat/core-input";
import { DEFAULT_COMPOSER_MODEL } from "@/lib/chat/composer-tool-defaults";
import { cn } from "@/lib/utils";

import { action } from "./study-controls";

type ComposerProps = ComponentProps<typeof CoreInput>;

/** The same mounted composer follows the chosen recipient through every layout. */
export function LabComposer({
  recipient,
  voice,
  toggleVoice,
  onSend,
}: {
  recipient: Member;
  voice: boolean;
  toggleVoice: () => void;
  onSend: (text: string) => void;
}) {
  const model = useRef(DEFAULT_COMPOSER_MODEL);
  const web = useRef(true);
  const memory = useRef(true);
  const speech = useRef(false);
  const send: ComposerProps["sendMessage"] = async (message) => {
    if (message && "text" in message && message.text) onSend(message.text);
  };

  return (
    <div className="relative z-40 mx-auto w-full max-w-3xl shrink-0 pt-stack-sm">
      {voice ? (
        <div className="mb-stack-sm flex items-center justify-between gap-inline-sm px-inset-sm">
          <p role="status" className="text-sm">
            Voice preview · Microphone off
          </p>
          <button
            type="button"
            className={cn(action, "size-11 p-0")}
            aria-label="End voice preview"
            onClick={toggleVoice}
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>
      ) : null}
      <CoreInput
        labPreview
        defaultMemories
        defaultWebSearch
        experience="arcadia"
        modelRef={model}
        placeholder={recipient.id === "lead" ? "Drop a thought" : "Message " + recipient.name}
        presentation="next"
        sendMessage={send}
        status="ready"
        stop={async () => {}}
        useMemoriesRef={memory}
        useSpeechFriendlyRef={speech}
        useWebSearchRef={web}
        voiceControl={
          <ComposerActionButton
            aria-label="Simulate voice"
            aria-pressed={voice}
            engaged={voice}
            title="Simulate voice"
            type="button"
            onClick={toggleVoice}
          >
            <Mic aria-hidden className="size-4" />
          </ComposerActionButton>
        }
      />
    </div>
  );
}
