import type { UIMessage, UIMessageStreamWriter } from "ai";
import type { ChatExperience } from "@/lib/chat/chat-experience";
import type { ChatUIMessage } from "@/types/ai";
import type { StrataAccess } from "@/lib/llm/strata-toolset/access";

import { generateId } from "ai";

import { saveChat } from "@/lib/chat/chat-store";
import { permissionCommand } from "@/lib/llm/strata-toolset/access";
import { strataDeps } from "@/lib/llm/strata-toolset/deps";

/** An exact user command must work even when no model calls a tool. */
export async function tryStrataPermissionCommand(args: {
  access: StrataAccess;
  experience?: ChatExperience;
  sbUserId: string;
  assistantMessageId: string;
  chatId: string;
  writer: UIMessageStreamWriter<ChatUIMessage>;
  validatedMessages: UIMessage[];
}) {
  if (args.experience !== undefined && args.experience !== "arcadia") return false;
  const reply = await permissionCommand(args.access, args.sbUserId, strataDeps);

  if (!reply) return false;
  const id = generateId();

  args.writer.write({ type: "text-start", id });
  args.writer.write({ type: "text-delta", id, delta: reply.text });
  args.writer.write({ type: "text-end", id });
  await saveChat({
    chatId: args.chatId,
    messages: [
      ...args.validatedMessages,
      {
        id: args.assistantMessageId,
        role: "assistant",
        parts: [{ type: "text", text: reply.text }],
      },
    ],
    activeStreamId: null,
    useAdminForSave: true,
    ownerId: args.sbUserId,
  });

  return true;
}
