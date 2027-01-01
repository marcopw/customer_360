import Link from "next/link";
import { categoryLabel, type SimilarCustomer } from "@/lib/graph/compare";
import { Card } from "./ui";

/** The customers most like this one and why. A list, because on a phone tapping a customer in the graph opens it. */
export function SimilarCustomers({ similar }: { similar: SimilarCustomer[] }) {
  return (
    <Card title="Similar customers" subtitle={similar.length ? "By overlap in the product categories they bought. Rarer categories count more." : "None: similarity needs bought product categories, in the data and in the active ontology."}>
      {similar.length > 0 && (
        <ul className="grid gap-3 md:grid-cols-3">
          {similar.map((s) => (
            <li key={s.id}>
              <Link href={`/customers/${s.id}`} className="block h-full rounded-xl border-[1.5px] border-fg/20 bg-panel px-3 py-2 text-[12.5px] hover:border-fg">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-bold text-fg">
                    {s.name} <span className="font-mono text-[11px] font-normal text-faint">{s.id}</span>
                  </span>
                  <span className="shrink-0 font-bold tabular-nums text-fg">{Math.round(s.score * 100)}% overlap</span>
                </span>
                <span className="mt-0.5 block text-muted">Both bought {s.sharedCategories.map(categoryLabel).join(", ")}</span>
                {s.sharedNodes.length > 0 && <span className="block text-muted">Also shared: {s.sharedNodes.map((x) => x.label).join(", ")}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
