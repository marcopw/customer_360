import type { Metadata } from "next";
import { ArchitectureMap } from "@/components/architecture-map";
import { Badge, PageHeader } from "@/components/ui";
import { ALL_COMPONENTS } from "@/lib/architecture";

export const metadata: Metadata = { title: "How it's built" };

export default function ArchitecturePage() {
  const built = ALL_COMPONENTS.filter((c) => c.status === "built").length;
  return (
    <div>
      <PageHeader
        eyebrow="Architecture"
        title="How it's built"
        lead="Five capability groups across four layers, from the source systems at the bottom to the screens at the top. Read it as a business map (which question each part answers) or as a technical map (code, tables and technology). Click a block to see what it needs and what needs it."
      >
        <Badge tone="brand">{built} parts built</Badge>
        {built < ALL_COMPONENTS.length && <Badge>{ALL_COMPONENTS.length - built} planned</Badge>}
      </PageHeader>
      <ArchitectureMap />
      <p className="mt-6 max-w-3xl text-[13px] text-muted">
        This map, the menu and the questions on <a href="/about#questions" className="font-bold text-fg underline">The story</a> are generated from one file, <code>src/lib/architecture.ts</code>.
      </p>
    </div>
  );
}
