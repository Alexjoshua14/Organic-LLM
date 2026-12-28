import type { Metadata } from "next";

import { ArcadiaShellLab } from "./_components/arcadia-shell-lab";
import { readStudy } from "./_lib/scenes";

import { tabTitleMetadata } from "@/lib/metadata/tab-title";

export const metadata: Metadata = tabTitleMetadata(null, "Arcadia shells");

export default async function ArcadiaShellPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { layout, scene } = await searchParams;

  return <ArcadiaShellLab initial={readStudy(layout, scene)} />;
}
