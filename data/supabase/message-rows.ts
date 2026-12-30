import "server-only";

import type { UIMessage } from "ai";
import type { Message } from "@/lib/schemas/chat";

import { stampTrustedMessageCreatedAt } from "@/lib/chat/arcadia-idle-compaction";
import { convertMessageToUIMessage } from "@/lib/chat/message-transform";
import { type EncryptionContext, decryptFromStorage } from "@/lib/crypto/message-encryption";
import { createLogger } from "@/lib/logger";

const logger = createLogger("data/supabase/message-rows.ts");

export function normalizeStoredString(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function buildMessageContentContext(ownerId: string, threadId: string): EncryptionContext {
  return {
    userId: ownerId,
    threadId,
    fieldName: "messages.content",
  };
}

export function decryptMessageRowContent(message: Message, ownerId: string): Message {
  return {
    ...message,
    content: decryptFromStorage(
      normalizeStoredString(message.content),
      buildMessageContentContext(ownerId, message.thread_id)
    ),
  };
}

function rowCreatedAt(message: Message): unknown {
  return (message as Message & { created_at?: string }).created_at;
}

export function decodeThreadMessages(messages: Message[], ownerId: string): UIMessage[] {
  const uiMessages = messages
    .map((message) => {
      const ui = convertMessageToUIMessage(decryptMessageRowContent(message, ownerId));

      return ui ? stampTrustedMessageCreatedAt(ui, rowCreatedAt(message)) : null;
    })
    .filter((message) => message !== null);

  if (uiMessages.length !== messages.length) {
    logger.error("getMessages", "A message was not converted to UIMessage");
  }

  return uiMessages;
}
