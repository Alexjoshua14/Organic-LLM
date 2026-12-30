import type { ReactNode } from "react";
import type { ChatContextValue } from "@/lib/context/chat-context";

import { SidebarProvider } from "@/components/third-party/ui/sidebar";
import { ChatContext } from "@/lib/context/chat-context";
import { TTSProvider } from "@/lib/context/tts-context";

export const chatContextValue = {
  chat: {} as never,
  clearChat: () => {},
  setChatId: () => {},
  chatId: "",
  sidebarChats: [],
  sidebarPinnedChats: [],
  sidebarUnpinnedChats: [],
  isSidebarChatsLoading: false,
  isSidebarChatsLoadingMore: false,
  hasMoreSidebarChats: false,
  sidebarChatsError: null,
  loadMoreSidebarChats: () => {},
  refreshSidebarChats: () => {},
  updateSidebarChat: () => {},
  removeSidebarChat: () => {},
  titleRegenThreadIds: new Set<string>(),
  isTitleRegenerating: () => false,
  getTitleRegenBurnText: (_threadId: string, fallbackTitle: string) => fallbackTitle,
  beginTitleRegen: () => {},
  resolveTitleRegen: () => {},
  isTitleRegenReadyToCommit: () => false,
  finishTitleRegen: () => {},
} satisfies ChatContextValue;

/** The lab's real page chrome and contexts, with no signed-in chat or server. */
export function BrowserLab({ children }: { children: ReactNode }) {
  return (
    <ChatContext.Provider value={chatContextValue}>
      <SidebarProvider defaultOpen={false}>
        <TTSProvider>{children}</TTSProvider>
      </SidebarProvider>
    </ChatContext.Provider>
  );
}
