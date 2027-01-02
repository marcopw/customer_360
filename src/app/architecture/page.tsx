import type { Metadata } from "next";
import { ArchitectureMap } from "@/components/architecture-map";
import { PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "How it's built" };

export default function ArchitecturePage() {
  return (
    <div>
      <PageHeader title="How it's built" lead="Pick a block to see what it needs and what needs it." />
      <ArchitectureMap />
      <p className="mt-6 max-w-3xl text-[13px] text-muted">
        This map, the menu and the questions on <a href="/about#questions" className="font-bold text-fg underline">The story</a> are generated from one file, <code>src/lib/architecture.ts</code>.
      </p>
    </div>
  );
}
