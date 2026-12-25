import { notFound } from "next/navigation";

import { requireLabAccess } from "@/lib/admin/lab-access";

export default async function ExperimentsLayout({ children }: { children: React.ReactNode }) {
  if (!(await requireLabAccess())) notFound();

  return children;
}
