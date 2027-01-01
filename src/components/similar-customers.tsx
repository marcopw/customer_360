import Link from "next/link";
import { categoryLabel, type SimilarCustomer } from "@/lib/graph/compare";

/** The customers most like this one and why. A list, because on a phone tapping a customer in the graph opens it. */
export function SimilarCustomers({ similar }: { similar: SimilarCustomer[] }) {
  return (
    <div className="mt-4">
      <h3 className="text-[13px] font-bold text-fg">Similar customers</h3>
      {similar.length === 0 ? (
        <p className="mt-1 text-[12.5px] text-muted">None: similarity needs bought product categories, in the data and in the active ontology.</p>
      ) : (
        <>
          <p className="mt-0.5 text-[12px] text-faint">By overlap in the product categories they bought. Rarer categories count more.</p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {similar.map((s) => (
              <li key={s.id}>
                <Link href={`/customers/${s.id}`} className="block rounded-xl border-[1.5px] border-fg/20 bg-panel px-3 py-2 text-[12.5px] hover:border-fg">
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
        </>
      )}
    </div>
  );
}
