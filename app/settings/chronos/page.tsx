import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";

import { ChronosRepositoryPanel } from "./chronos-repository-panel";

import { chronosRepositoryForUser } from "@/lib/connectors/chronos-repository";

export default async function ChronosSettingsPage() {
  const { userId } = await auth();

  if (!userId) notFound();

  const repository = chronosRepositoryForUser(userId);

  if (!repository) notFound();

  return (
    <main className="mx-auto max-w-xl px-inset-lg py-stack-3xl">
      <ChronosRepositoryPanel
        ownerId={userId}
        repository={repository.repository}
        href={repository.href}
      />
    </main>
  );
}
