"use client";

import { Button } from "@heroui/button";

import { loading } from "@/lib/rabbit-holes/designTokens";

export function RabbitHoleArticleUnavailable({
  isBusy,
  isRetrying,
  onRetry,
}: {
  isBusy: boolean;
  isRetrying: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-stack-lg py-stack-xl text-center">
      <p className={loading.message} role="status">
        This article didn’t finish generating.
      </p>
      <Button
        isDisabled={isBusy || isRetrying}
        isLoading={isRetrying}
        variant="flat"
        onPress={onRetry}
      >
        Retry article
      </Button>
    </div>
  );
}
