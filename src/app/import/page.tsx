import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Card, PageHeader, Table } from "@/components/ui";
import { CONTRACT } from "@/lib/dataset/contract";
import { getImportReport, listImports } from "@/lib/server/artifacts";
import { num } from "@/lib/money";

export const metadata: Metadata = { title: "Your own data" };

const MAPPING = `{
  "id": "alder",
  "asOf": "2026-11-30",
  "csv": { "delimiter": ";", "decimal": ",", "dateFormat": "DD/MM/YYYY" },
  "countries": [{ "code": "AT", "name": "Österreich", "inSentence": "Austria", "words": ["austrian"] }],
  "tables": {
    "orders": {
      "file": "orders.csv",
      "columns": { "order_id": "OrderNo", "customer_id": "ClientRef", "order_date": "Placed",
                   "country": "Market", "net_amount": "AmountExVat", "status": "State" },
      "status": { "fulfilled": ["Toimitettu"], "cancelled": ["Peruttu"], "returned": ["Palautettu"] }
    }
  }
}`;

export default function ImportPage() {
  const reports = listImports().map((id) => getImportReport(id)!).filter(Boolean);
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Generic core · data contract"
        title="Run the co-pilot on your own data"
        lead="The driver tree, the weekly brief and the why playbook don't depend on Kestrel. Any company with an order export can use them: map your column names to the contract below, run the import, and the checks tell you what to fix before a number is shown."
      >
        <Badge tone="brand">{reports.length} example imports</Badge>
      </PageHeader>

      <Card title="Imports" subtitle="Each import is checked first. A failed error check stops the import, so a bad file never turns into a confident chart.">
        <div className="grid gap-5 lg:grid-cols-2">
          {reports.map((r) => (
            <section key={r.id} className="flex flex-col gap-3 rounded-[16px] border-2 border-fg bg-paper p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[17px] font-bold">{r.label}</h3>
                <Badge tone={r.ok ? "good" : "bad"}>{r.ok ? "Checks passed" : "Checks failed"}</Badge>
              </div>
              <p className="text-[13px] text-muted">
                {num(r.rows.used, 0)} of {num(r.rows.read, 0)} order rows used · {r.countries.map((c) => c.inSentence ?? c.name).join(", ")} · {r.events} calendar events · data up to {r.asOf}
              </p>
              <ul className="flex flex-col gap-1.5 text-[13px]">
                {r.checks.map((c) => (
                  <li key={c.id} className="flex gap-2">
                    <span aria-hidden className={c.passed ? "text-[#0e7c82]" : c.severity === "error" ? "text-[#c2255c]" : "text-[#9a6b00]"}>
                      {c.passed ? "✓" : c.severity === "error" ? "✗" : "!"}
                    </span>
                    <span>
                      {c.label}
                      {!c.passed && (
                        <span className="block font-mono text-[11.5px] text-muted">
                          {c.count} {c.severity === "error" ? "failed" : "to look at"}: {c.examples.slice(0, 3).join(" · ")}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {r.why.length > 0 && (
                <div className="flex flex-col gap-2 border-t border-line pt-3">
                  <h4 className="text-[13px] font-bold uppercase tracking-[0.08em] text-muted">Why playbook on this data</h4>
                  {r.why.map((w) => (
                    <p key={w.question} className="text-[13px] leading-snug">
                      <b>{w.question}</b> <Badge tone={w.grade === "Supported" || w.grade === "Tested" ? "good" : "neutral"}>{w.grade ?? w.status}</Badge>
                      <span className="block text-muted">{w.text}</span>
                    </p>
                  ))}
                </div>
              )}
              {(r.options ?? []).length > 0 && (
                <div className="flex flex-col gap-2 border-t border-line pt-3">
                  <h4 className="text-[13px] font-bold uppercase tracking-[0.08em] text-muted">Options memo from its own levers</h4>
                  {(r.options ?? []).map((o) => (
                    <p key={`${o.country}-${o.role}`} className="text-[13px] leading-snug">
                      <b>
                        {(r.countries.find((c) => c.name === o.country)?.inSentence ?? o.country).replace(/^the /, "")}, as {o.role}
                      </b>{" "}
                      <Badge tone={o.top ? "good" : "neutral"}>{o.top ? (o.top.verdict === "roll_out" ? "roll out" : "test first") : o.status === "answered" ? "nothing pays" : o.status}</Badge>
                      <span className="block text-muted">{o.text}</span>
                    </p>
                  ))}
                </div>
              )}
              {r.ok && (
                <Link href={`/strategy?dataset=${r.id}`} className="mt-auto text-[14px] font-bold underline decoration-2 underline-offset-4 hover:text-pink">
                  Open its driver tree →
                </Link>
              )}
            </section>
          ))}
        </div>
      </Card>

      <Card title="The data contract" subtitle="The minimum the co-pilot needs. Only orders are required; events and campaign exposures unlock the why playbook and the Tested grade. Full text in docs/data-contract.md.">
        <div className="flex flex-col gap-6">
          {CONTRACT.map((t) => (
            <div key={t.table}>
              <h3 className="mb-1 text-[15px] font-bold">
                {t.table} <span className="font-normal text-muted">· {t.required ? "required" : "optional"} · key {t.key.join(" + ")}</span>
              </h3>
              <p className="mb-2 text-[13px] text-muted">{t.description}</p>
              <Table dense columns={["Column", "Type", "Required", "Meaning"]} rows={t.columns.map((c) => [<code key="n" className="font-mono">{c.name}</code>, c.type, c.required ? "yes" : "no", c.description])} />
            </div>
          ))}
        </div>
      </Card>

      <Card title="How to import" subtitle="One JSON file maps your columns, statuses and countries. The import runs as a command, because the deployed app is read-only and stores no visitor data.">
        <div className="grid gap-5 lg:grid-cols-2">
          <pre className="overflow-x-auto rounded-xl border-2 border-fg bg-fg p-4 font-mono text-[12px] leading-relaxed text-paper">{MAPPING}</pre>
          <ol className="flex list-decimal flex-col gap-2 pl-5 text-[14px] leading-snug">
            <li>Export orders (and, if you have them, a calendar of campaigns and price changes) as CSV. Keep personal data out: a customer id is enough.</li>
            <li>Write a <code className="font-mono">dataset.json</code> next to the files, like the one on the left (full example in <code className="font-mono">examples/alder</code>).</li>
            <li>
              Run <code className="font-mono">npm run import -- path/to/dataset.json</code>. It prints every check, and when they pass it writes the tree, the brief and the why answers.
            </li>
            <li>Start the app and open the driver tree for your dataset from this page.</li>
          </ol>
        </div>
      </Card>
    </div>
  );
}
