import type { Metadata } from "next";
import { WorkflowBuilder } from "@/components/tools/workflow-builder";

export const metadata: Metadata = {
  title: "Visual Workflow Builder",
  description:
    "Chain multiple PDF, conversion, and image tools into an automated multi-step pipeline.",
};

export default function WorkflowsPage() {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <WorkflowBuilder />
    </div>
  );
}
