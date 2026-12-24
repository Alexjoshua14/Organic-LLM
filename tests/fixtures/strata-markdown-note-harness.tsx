import type { StrataNotepadBlock } from "@/lib/strata/notepad-blocks";

import { useState } from "react";
import { createRoot } from "react-dom/client";

import { BlockNotepadSurface } from "@/components/strata/notepad/BlockNotepadSurface";

const w = window as unknown as {
  __initial?: string;
  __saved: () => string;
  __writes: number;
};

w.__writes = 0;

/** The Strata note over plain state, with synthetic text the spec sets before loading. */
function NoteHarness() {
  const [blocks, setBlocks] = useState<StrataNotepadBlock[]>([
    { id: "00000000-0000-4000-8000-000000000001", type: "text", text: w.__initial ?? "" },
  ]);

  w.__saved = () => blocks.map((block) => (block.type === "text" ? block.text : "")).join("\n\n");

  return (
    <div className="flex h-dvh flex-col p-inset-md">
      <button type="button">Before</button>
      <BlockNotepadSurface
        blocks={blocks}
        onBlocksChange={(next) => {
          w.__writes++;
          setBlocks(next);
        }}
      />
      <button type="button">After</button>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<NoteHarness />);
