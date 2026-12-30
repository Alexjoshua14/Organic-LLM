import type React from "react";

import Link from "next/link";
import { Settings } from "lucide-react";
import {
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  useDisclosure,
} from "@heroui/modal";

import { Separator } from "@/components/third-party/ui/separator";
import { MemoryItemType } from "@/lib/schemas/memory";
import { Button } from "@/components/third-party/ui/button";
import { dateStringCompare } from "@/lib/utils";
import { formatDate } from "@/lib/format/stringFormatting";

type MemoryListProps = {
  memories: MemoryItemType[];
};

type MemoryItemProps = {
  memory: MemoryItemType;
};

const MemoryItem: React.FC<MemoryItemProps> = ({ memory }) => {
  const { isOpen, onOpen, onOpenChange } = useDisclosure();

  return (
    <div className="flex gap-2 items-center">
      <span className="flex-1 text-sm text-foreground line-clamp-2 text-ellipsis">
        {memory.memory}
      </span>
      <div className="flex h-full items-center justify-center">
        <Button aria-label="Memory details" size="icon" variant="glass" onClick={onOpen}>
          <Settings aria-hidden />
        </Button>
        <Modal isOpen={isOpen} onOpenChange={onOpenChange}>
          <ModalContent>
            {() => (
              <>
                <ModalHeader>
                  <h1>Memory details</h1>
                </ModalHeader>
                <ModalBody className="flex flex-col justify-between max-h-[75dvh]">
                  <div className="flex-1 w-full font-medium overflow-y-auto">{memory.memory}</div>
                  <Separator />
                  <div
                    className={[
                      "w-fit",
                      "min-h-fit max-h-[10dvh]",
                      "grid grid-cols-[1fr_auto]",
                      "space-x-2 space-y-1",
                      "justify-end items-end",
                      "[&>h3]:m-0 [&>p]:m-0",
                      "*:px-2 *:py-1",
                      "text-xs",
                      "[&>h3]:leading-none [&>p]:leading-none",
                      "text-secondary-foreground",
                    ].join(" ")}
                  >
                    {dateStringCompare(memory.updatedAt, memory.createdAt) > 0 && (
                      <>
                        <h3 className="text-xs">Last Updated:</h3>
                        <p className="text-xs italic">
                          {memory.updatedAt ? formatDate(memory.updatedAt) : "unknown"}
                        </p>
                      </>
                    )}
                    <h3 className="text-xs">Created:</h3>
                    <p className="text-xs italic">
                      {memory.createdAt ? formatDate(memory.createdAt) : "unknown"}
                    </p>
                  </div>
                </ModalBody>
                <ModalFooter>
                  <Button asChild variant="outline">
                    <Link href="/settings?tab=memory">Manage saved memories</Link>
                  </Button>
                </ModalFooter>
              </>
            )}
          </ModalContent>
        </Modal>
      </div>
    </div>
  );
};

const MemoryList: React.FC<MemoryListProps> = ({ memories }) => {
  if (!memories || memories.length === 0) return <div>No items to display.</div>;

  return (
    <div className="flex flex-col">
      {memories.map((memory, idx) => (
        <div key={idx} className="group">
          <MemoryItem memory={memory} />
          {idx < memories.length - 1 && (
            <Separator className="w-full bg-foreground/15 my-2" orientation="horizontal" />
          )}
        </div>
      ))}
    </div>
  );
};

export default MemoryList;
