import { notFound } from "next/navigation";

import { EvaluationLab } from "./_components/EvaluationLab";

import { requireAdmin } from "@/lib/admin/require-admin";

export const metadata = { title: "Memory evaluations · Admin" };

export default async function MemoryEvaluationPage() {
  if (!(await requireAdmin())) notFound();

  return <EvaluationLab />;
}
