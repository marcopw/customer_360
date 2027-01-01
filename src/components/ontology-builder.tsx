"use client";

import { Plus, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  BINDINGS,
  PLANNED,
  ROWS,
  type Condition,
  type OntClass,
  type OntMetric,
  type OntProperty,
  type OntRanking,
  type OntRelation,
  type OntRows,
  type OntSegment,
  type Ontology,
  type Op,
} from "@/lib/ontology/types";
import { classView, columnsFor, narrowingColumns, ROW_CALCS, ROW_VIEWS, rowsDatatype, rowsWords, rowView } from "@/lib/ontology/rows";
import { relationPath } from "@/lib/ontology/utils";
import { toSnake } from "@/lib/warehouse/layers";
import { Badge } from "./ui";

export type CreatableKey = "classes" | "properties" | "relations" | "metrics" | "segments" | "rankings";
export type NewElement = OntClass | OntProperty | OntRelation | OntMetric | OntSegment | OntRanking;

const input = "rounded-xl border-2 border-fg/30 bg-panel px-2.5 py-1.5 text-[13px] text-fg outline-none focus:border-fg";
const OPS: Op[] = ["=", "!=", ">", ">=", "<", "<=", "contains"];

export function slugId(label: string, o: Ontology): string {
  const base = label.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "element";
  const taken = new Set([...o.classes, ...o.properties, ...o.relations, ...o.metrics, ...o.segments, ...o.rankings, ...o.policies].map((e) => e.id));
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  return id;
}

const splitList = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[11.5px] font-bold uppercase tracking-wider text-faint">{label}</span>
      {children}
      {hint && <span className="text-[11.5px] leading-snug text-faint">{hint}</span>}
    </label>
  );
}

/** Builds an executable segment definition from rows, instead of hand-written JSON. */
export function ConditionBuilder({ ont, value, onChange, empty = "No conditions yet. A segment needs at least one." }: { ont: Ontology; value: Condition[]; onChange: (c: Condition[]) => void; empty?: string }) {
  const props = ont.properties.filter((p) => p.filterable);
  const set = (i: number, patch: Partial<Condition>) => onChange(value.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  return (
    <div className="flex flex-col gap-1.5">
      {value.length === 0 && <p className="text-[12.5px] text-muted">{empty}</p>}
      {value.map((c, i) => {
        const p = ont.properties.find((x) => x.id === c.property);
        return (
          <div key={i} className="flex flex-wrap items-center gap-1.5">
            {i > 0 && <span className="text-[11.5px] font-bold uppercase text-faint">and</span>}
            <select aria-label="Property" value={c.property} onChange={(e) => set(i, { property: e.target.value })} className={`${input} max-w-[220px]`}>
              {!p && <option value={c.property}>{c.property} (missing)</option>}
              {props.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                  {x.binding === PLANNED ? " (planned)" : ""}
                </option>
              ))}
            </select>
            <select aria-label="Operator" value={c.op} onChange={(e) => set(i, { op: e.target.value as Op })} className={input}>
              {OPS.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
            {p?.datatype === "boolean" ? (
              <select aria-label="Value" value={String(c.value)} onChange={(e) => set(i, { value: e.target.value === "true" })} className={input}>
                <option value="true">true</option>
                <option value="false">false</option>
              </select>
            ) : p?.values?.length ? (
              <select aria-label="Value" value={String(c.value)} onChange={(e) => set(i, { value: e.target.value })} className={`${input} max-w-[200px]`}>
                {p.values.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            ) : (
              <input
                aria-label="Value"
                value={String(c.value)}
                onChange={(e) => set(i, { value: p?.datatype === "number" && e.target.value !== "" && !isNaN(Number(e.target.value)) ? Number(e.target.value) : e.target.value })}
                className={`${input} w-28`}
              />
            )}
            <button type="button" onClick={() => onChange(value.filter((_, k) => k !== i))} aria-label="Remove condition" className="rounded-lg border border-line p-1.5 text-faint hover:text-s8">
              <Trash2 size={13} />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => props[0] && onChange([...value, { property: props[0].id, op: "=", value: props[0].values?.[0] ?? "" }])}
        className="inline-flex w-fit items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-[12.5px] text-muted hover:text-fg"
      >
        <Plus size={13} aria-hidden /> Add condition
      </button>
    </div>
  );
}

/** Which governed view holds the rows of a class. Raw tables are not offered: they hold personal data and duplicates. */
export function ViewSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Rows come from" hint={rowView(value)?.description ?? "Pick a view to use its columns in the properties of this class. Without one, properties can only use the customer summary or stay planned."}>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={input}>
        <option value="">No view</option>
        {ROW_VIEWS.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label} ({v.id})
          </option>
        ))}
      </select>
    </Field>
  );
}

/** How the rows of the class become one value per customer. */
function RowsBuilder({ value, onChange }: { value: OntRows; onChange: (r: OntRows) => void }) {
  const view = rowView(value.view)!;
  const narrow = narrowingColumns(view);
  const setCalc = (calc: OntRows["calc"]) => {
    const columns = columnsFor(view, calc);
    const column = columns.some((c) => c.id === value.column) ? value.column : columns[0]?.id;
    onChange({ view: value.view, calc, ...(column ? { column } : {}), ...(value.where ? { where: value.where } : {}) });
  };
  const setWhere = (column: string) => {
    const rest: OntRows = { view: value.view, calc: value.calc, ...(value.column ? { column: value.column } : {}) };
    const first = narrow.find((c) => c.id === column)?.values?.[0];
    onChange(first ? { ...rest, where: { column, value: first } } : rest);
  };
  return (
    <div className="flex flex-col gap-2 md:col-span-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="One value per customer">
          <select value={value.calc} onChange={(e) => setCalc(e.target.value as OntRows["calc"])} className={input}>
            {ROW_CALCS.filter((c) => c.id === "count" || columnsFor(view, c.id).length).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        {value.calc !== "count" && (
          <Field label="Of column">
            <select value={value.column} onChange={(e) => onChange({ ...value, column: e.target.value })} className={input}>
              {columnsFor(view, value.calc).map((c) => (
                <option key={c.id}>{c.id}</option>
              ))}
            </select>
          </Field>
        )}
        {narrow.length > 0 && (
          <Field label="Only rows where">
            <select value={value.where?.column ?? ""} onChange={(e) => setWhere(e.target.value)} className={input}>
              <option value="">All rows</option>
              {narrow.map((c) => (
                <option key={c.id}>{c.id}</option>
              ))}
            </select>
          </Field>
        )}
        {value.where && (
          <Field label="Is">
            <select value={value.where.value} onChange={(e) => onChange({ ...value, where: { ...value.where!, value: e.target.value } })} className={input}>
              {narrow.find((c) => c.id === value.where!.column)?.values?.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
        )}
      </div>
      <p className="rounded-lg bg-panel px-2.5 py-1.5 font-mono text-[12px] text-fg">= {rowsWords(value)}, per customer</p>
      <p className="text-[11.5px] leading-snug text-faint">
        {value.calc === "count" ? "Customers without rows count 0." : "Customers without rows have no value."}
        {value.view === "order_facts" && value.where?.column !== "status" ? " Cancelled orders are left out." : ""}
      </p>
    </div>
  );
}

const TITLES: Record<CreatableKey, string> = {
  classes: "New class (a thing the business talks about)",
  properties: "New property (an attribute, bound to a column or planned)",
  relations: "New relation (how two classes connect)",
  metrics: "New metric",
  segments: "New segment",
  rankings: "New ranking",
};

/** One form per element kind. Everything it creates goes into the draft only. */
export function Creator({
  tab,
  ont,
  preset,
  onCreate,
  onCancel,
}: {
  tab: CreatableKey;
  ont: Ontology;
  preset?: { from?: string; to?: string };
  onCreate: (els: { key: CreatableKey; el: NewElement }[]) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState("");
  const [syns, setSyns] = useState("");
  const [desc, setDesc] = useState("");
  // class
  const [owner, setOwner] = useState("");
  const [tables, setTables] = useState("");
  const [view, setView] = useState("");
  const [linkTo, setLinkTo] = useState("customer");
  const [linkVerb, setLinkVerb] = useState("has");
  // relation
  const [from, setFrom] = useState(preset?.from ?? "customer");
  const [to, setTo] = useState(preset?.to ?? ont.classes.find((c) => c.id !== (preset?.from ?? "customer"))?.id ?? "customer");
  const [card, setCard] = useState<OntRelation["cardinality"]>("1:n");
  // property
  const [classId, setClassId] = useState("customer");
  const [binding, setBinding] = useState<string>(PLANNED);
  const [rows, setRows] = useState<OntRows | null>(null);
  const [datatype, setDatatype] = useState<OntProperty["datatype"]>("number");
  const [pii, setPii] = useState<OntProperty["pii"]>("none");
  const [filterable, setFilterable] = useState(true);
  const [groupable, setGroupable] = useState(false);
  // metric
  const numeric = ont.properties.filter((p) => p.datatype === "number");
  const [kind, setKind] = useState<OntMetric["calc"]["kind"]>("sum");
  const [mProp, setMProp] = useState(numeric[0]?.id ?? "");
  const [mDen, setMDen] = useState(numeric[1]?.id ?? numeric[0]?.id ?? "");
  const [unit, setUnit] = useState<OntMetric["unit"]>("eur");
  // segment
  const [conds, setConds] = useState<Condition[]>([]);
  // ranking
  const [order, setOrder] = useState<"desc" | "asc">("desc");
  const [limit, setLimit] = useState(10);
  const [err, setErr] = useState<string | null>(null);

  const usedBindings = useMemo(() => new Set(ont.properties.map((p) => p.binding)), [ont]);

  const classRows = classView(ont.classes.find((c) => c.id === classId));
  const pickClass = (id: string) => {
    setClassId(id);
    const v = classView(ont.classes.find((c) => c.id === id));
    setRows(v ? { view: v.id, calc: "count" } : null);
  };
  const pickBinding = (b: string) => {
    setRows(b === ROWS && classRows ? { view: classRows.id, calc: "count" } : null);
    if (b !== ROWS) setBinding(b);
  };

  const submit = () => {
    if (!label.trim()) return setErr("Give it a name people would recognise.");
    const id = slugId(label, ont);
    const synonyms = splitList(syns);
    if (tab === "classes") {
      const el: OntClass = { id, label: label.trim(), synonyms, description: desc, owner: owner || "Unassigned", sourceTables: tables.split(",").map((t) => t.trim()).filter(Boolean), ...(view ? { view } : {}) };
      const out: { key: CreatableKey; el: NewElement }[] = [{ key: "classes", el }];
      if (linkTo) out.push({ key: "relations", el: { id: `${linkTo}_${linkVerb.replace(/\W+/g, "_")}_${id}`, from: linkTo, to: id, label: linkVerb || "has", synonyms: [], cardinality: "1:n" } });
      return onCreate(out);
    }
    if (tab === "relations") {
      if (from === to) return setErr("Pick two different classes.");
      return onCreate([{ key: "relations", el: { id: slugId(`${from}_${label}_${to}`, ont), from, to, label: label.trim(), synonyms, cardinality: card } }]);
    }
    if (tab === "properties" && rows) {
      const type = rowsDatatype(rows);
      const values = rows.calc === "latest" ? rowView(rows.view)?.columns.find((c) => c.id === rows.column)?.values : undefined;
      return onCreate([{ key: "properties", el: { id, classId, label: label.trim(), synonyms, description: desc || `${rowsWords(rows)}, per customer`, binding: ROWS, rows, datatype: type, pii: "none", filterable, groupable: groupable && type !== "number", ...(values ? { values } : {}) } }]);
    }
    if (tab === "properties") {
      return onCreate([
        { key: "properties", el: { id, classId, label: label.trim(), synonyms, description: desc, binding: binding as OntProperty["binding"], datatype, pii, filterable, groupable } },
      ]);
    }
    if (tab === "metrics") {
      if (kind !== "count" && !mProp) return setErr("Pick a numeric property.");
      const calc: OntMetric["calc"] = kind === "count" ? { kind } : kind === "ratio" ? { kind, numerator: mProp, denominator: mDen } : { kind, property: mProp };
      return onCreate([{ key: "metrics", el: { id, label: label.trim(), synonyms, description: desc, calc, unit } }]);
    }
    if (tab === "segments") {
      if (!conds.length) return setErr("Add at least one condition.");
      return onCreate([{ key: "segments", el: { id, label: label.trim(), synonyms, definition: desc, conditions: conds } }]);
    }
    if (!mProp) return setErr("Pick a numeric property to rank by.");
    onCreate([{ key: "rankings", el: { id, label: label.trim(), synonyms, description: desc, property: mProp, order, defaultLimit: limit, ...(conds.length ? { conditions: conds } : {}) } }]);
  };

  const classSelect = (v: string, set: (s: string) => void, aria: string) => (
    <select aria-label={aria} value={v} onChange={(e) => set(e.target.value)} className={input}>
      {ont.classes.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}
        </option>
      ))}
    </select>
  );
  const propSelect = (v: string, set: (s: string) => void, aria: string) => (
    <select aria-label={aria} value={v} onChange={(e) => set(e.target.value)} className={input}>
      {numeric.map((p) => (
        <option key={p.id} value={p.id}>
          {p.label}
          {p.binding === PLANNED ? " (planned)" : ""}
        </option>
      ))}
    </select>
  );

  const metricPreview = () => {
    const l = (id: string) => ont.properties.find((p) => p.id === id)?.label ?? id;
    if (kind === "count") return "Number of customers in scope";
    if (kind === "ratio") return `Sum of ${l(mProp)} ÷ sum of ${l(mDen)}`;
    return `${kind === "sum" ? "Sum" : kind === "median" ? "Median" : "Average"} of ${l(mProp)} over customers in scope`;
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border-2 border-fg bg-[#fff6c9] p-4 text-[13px]">
      <div className="flex items-center justify-between">
        <p className="font-bold text-fg">{TITLES[tab]}</p>
        <button type="button" onClick={onCancel} aria-label="Close form" className="text-faint hover:text-fg">
          <X size={16} />
        </button>
      </div>

      {tab === "relations" ? (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="From">{classSelect(from, setFrom, "From class")}</Field>
          <Field label="Verb">
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. writes" className={`${input} w-32`} />
          </Field>
          <Field label="To">{classSelect(to, setTo, "To class")}</Field>
          <Field label="Cardinality">
            <select value={card} onChange={(e) => setCard(e.target.value as OntRelation["cardinality"])} className={input}>
              {(["1:1", "1:n", "n:1", "n:n"] as const).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Name">
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={tab === "classes" ? "e.g. Product review" : tab === "properties" ? "e.g. Returns rate" : "Name"} className={input} />
          </Field>
          <Field label="Synonyms" hint="Comma separated: the words people actually type.">
            <input value={syns} onChange={(e) => setSyns(e.target.value)} placeholder="reviews, ratings" className={input} />
          </Field>
          <div className="md:col-span-2">
            <Field label={tab === "segments" ? "Definition" : "Description"}>
              <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={2} className={input} />
            </Field>
          </div>
        </div>
      )}
      {tab === "relations" && (
        <Field label="Synonyms" hint="Comma separated.">
          <input value={syns} onChange={(e) => setSyns(e.target.value)} className={input} />
        </Field>
      )}

      {tab === "classes" && (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Owner">
            <input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="e.g. E-commerce" className={input} />
          </Field>
          <ViewSelect value={view} onChange={setView} />
          <Field label="Source tables" hint="Documentation only: naming a table here does not add its columns. Leave empty if the data does not exist yet.">
            <input value={tables} onChange={(e) => setTables(e.target.value)} placeholder="raw.shop_reviews" className={input} />
          </Field>
          <div className="flex flex-wrap items-end gap-2 md:col-span-2">
            <Field label="Connect to">
              <select value={linkTo} onChange={(e) => setLinkTo(e.target.value)} className={input}>
                <option value="">Do not connect yet</option>
                {ont.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
            {linkTo && (
              <Field label="With the verb">
                <input value={linkVerb} onChange={(e) => setLinkVerb(e.target.value)} className={`${input} w-32`} />
              </Field>
            )}
            <p className="pb-2 text-[12px] text-muted">{linkTo ? `Creates the relation "${ont.classes.find((c) => c.id === linkTo)?.label} ${linkVerb} ${label || "…"}" too.` : "Without a relation the agent cannot reach it."}</p>
          </div>
        </div>
      )}

      {tab === "properties" && (
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Belongs to">{classSelect(classId, pickClass, "Class")}</Field>
          <Field label="Bound to column" hint={rows ? `One row per entry in ${rows.view}. Say below how they become one value per customer.` : binding === PLANNED ? "Columns come from the customer summary table (profile_summary), or from the view of the class. Is yours missing? Keep it planned: the agent knows the word but abstains until the column is added." : `Reads marts.profile_summary.${toSnake(binding)}, one value per customer.`}>
            <select value={rows ? ROWS : binding} onChange={(e) => pickBinding(e.target.value)} className={input}>
              <option value={PLANNED}>Planned (no column yet)</option>
              {classRows && <option value={ROWS}>{classRows.label}: rows of this class</option>}
              {BINDINGS.map((b) => (
                <option key={b} value={b}>
                  {b}
                  {usedBindings.has(b) ? " · already used" : ""}
                </option>
              ))}
            </select>
          </Field>
          {!rows && (
            <>
              <Field label="Data type">
                <select value={datatype} onChange={(e) => setDatatype(e.target.value as OntProperty["datatype"])} className={input}>
                  {(["number", "string", "boolean", "enum", "list"] as const).map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
              </Field>
              <Field label="Personal data">
                <select value={pii} onChange={(e) => setPii(e.target.value as OntProperty["pii"])} className={input}>
                  <option value="none">none</option>
                  <option value="pii">pii (masked by policy)</option>
                  <option value="sensitive">sensitive</option>
                </select>
              </Field>
            </>
          )}
          {rows && <RowsBuilder value={rows} onChange={setRows} />}
          <label className="flex items-center gap-2 self-end pb-2 text-fg">
            <input type="checkbox" checked={filterable} onChange={(e) => setFilterable(e.target.checked)} className="accent-[#e5218f]" /> Can filter on it
          </label>
          <label className={`flex items-center gap-2 self-end pb-2 text-fg ${rows && rowsDatatype(rows) === "number" ? "hidden" : ""}`}>
            <input type="checkbox" checked={groupable} onChange={(e) => setGroupable(e.target.checked)} className="accent-[#e5218f]" /> Can group by it
          </label>
        </div>
      )}

      {tab === "metrics" && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Calculation">
              <select value={kind} onChange={(e) => setKind(e.target.value as OntMetric["calc"]["kind"])} className={input}>
                <option value="count">count customers</option>
                <option value="sum">sum of</option>
                <option value="avg">average of</option>
                <option value="median">median of</option>
                <option value="ratio">ratio of two sums</option>
              </select>
            </Field>
            {kind !== "count" && <Field label={kind === "ratio" ? "Numerator" : "Property"}>{propSelect(mProp, setMProp, "Metric property")}</Field>}
            {kind === "ratio" && <Field label="Denominator">{propSelect(mDen, setMDen, "Denominator")}</Field>}
            <Field label="Unit">
              <select value={unit} onChange={(e) => setUnit(e.target.value as OntMetric["unit"])} className={input}>
                {(["eur", "count", "pct", "score", "number"] as const).map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </Field>
          </div>
          <p className="rounded-lg bg-panel px-2.5 py-1.5 font-mono text-[12px] text-fg">= {metricPreview()}</p>
        </div>
      )}

      {tab === "segments" && (
        <div className="flex flex-col gap-1">
          <span className="text-[11.5px] font-bold uppercase tracking-wider text-faint">Conditions (all must hold)</span>
          <ConditionBuilder ont={ont} value={conds} onChange={setConds} />
        </div>
      )}

      {tab === "rankings" && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Rank by">{propSelect(mProp, setMProp, "Rank property")}</Field>
          <Field label="Order">
            <select value={order} onChange={(e) => setOrder(e.target.value as "desc" | "asc")} className={input}>
              <option value="desc">highest first</option>
              <option value="asc">lowest first</option>
            </select>
          </Field>
          <Field label="Default top">
            <input type="number" min={1} max={50} value={limit} onChange={(e) => setLimit(Number(e.target.value))} className={`${input} w-20`} />
          </Field>
          <div className="flex w-full flex-col gap-1">
            <span className="text-[11.5px] font-bold uppercase tracking-wider text-faint">Who is ranked (optional, all must hold)</span>
            <ConditionBuilder ont={ont} value={conds} onChange={setConds} empty="Every customer is ranked. Add a condition to leave some out, such as customers who never ordered." />
          </div>
        </div>
      )}

      {err && <p className="text-s8">{err}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={submit} className="rounded-lg bg-fg px-3 py-1.5 font-semibold text-paper hover:bg-pink hover:text-fg">
          Add to draft
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg border border-line px-3 py-1.5 text-muted hover:text-fg">
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * The ontology as a picture: classes as boxes around Customer, relations as plain lines.
 * In a draft, click one class and then another to connect them.
 */
export function ModelMap({
  ont,
  editable,
  onConnect,
  onAddClass,
}: {
  ont: Ontology;
  editable: boolean;
  onConnect: (from: string, to: string) => void;
  onAddClass: () => void;
}) {
  const [pick, setPick] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const W = 760;
  const hasLoose = ont.classes.some((c) => c.id !== "customer" && !relationPath(ont, "customer", c.id));
  const H = hasLoose ? 520 : 450;
  const cx = W / 2;
  const cy = hasLoose ? H / 2 - 10 : H / 2;

  const pos = useMemo(() => {
    const m = new Map<string, { x: number; y: number; connected: boolean }>();
    const ry = hasLoose ? 185 : 175;
    const others = ont.classes.filter((c) => c.id !== "customer");
    const connected = others.filter((c) => relationPath(ont, "customer", c.id));
    const loose = others.filter((c) => !relationPath(ont, "customer", c.id));
    m.set("customer", { x: cx, y: cy, connected: true });
    connected.forEach((c, i) => {
      const a = -Math.PI / 2 + (i / Math.max(1, connected.length)) * Math.PI * 2;
      m.set(c.id, { x: cx + Math.cos(a) * 285, y: cy + Math.sin(a) * ry, connected: true });
    });
    loose.forEach((c, i) => m.set(c.id, { x: 90 + i * 150, y: H - 22, connected: false }));
    return m;
  }, [ont, cx, cy, H, hasLoose]);

  const propsOf = (id: string) => ont.properties.filter((p) => p.classId === id);
  const active = hover ?? pick;
  const touches = (r: OntRelation) => active && (r.from === active || r.to === active);

  const click = (id: string) => {
    if (!editable) return;
    if (!pick) return setPick(id);
    if (pick === id) return setPick(null);
    onConnect(pick, id);
    setPick(null);
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
        {editable ? (
          pick ? (
            <span className="rounded-full bg-yellow px-2.5 py-0.5 font-bold text-fg">
              Now click the class to connect {ont.classes.find((c) => c.id === pick)?.label} to, or click it again to cancel.
            </span>
          ) : (
            <span>Click one class, then another, to add a relation between them.</span>
          )
        ) : (
          <span>Read-only. Start a draft to add classes and relations.</span>
        )}
        {editable && (
          <button type="button" onClick={onAddClass} className="ml-auto inline-flex items-center gap-1 rounded-lg border-2 border-fg bg-panel px-2.5 py-1 font-bold text-fg hover:bg-pink">
            <Plus size={13} aria-hidden /> Add class
          </button>
        )}
      </div>
      <div className="overflow-x-auto rounded-xl border-[1.5px] border-fg/25 bg-panel">
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full min-w-[620px]" role="img" aria-label={`Ontology map with ${ont.classes.length} classes and ${ont.relations.length} relations`}>
          {[...pos.values()].some((p) => !p.connected) && (
            <g>
              <line x1={20} x2={W - 20} y1={H - 52} y2={H - 52} stroke="#1d1b4b" strokeOpacity={0.2} strokeDasharray="4 4" />
              <text x={20} y={H - 58} fontSize={11} fill="#1d1b4b" opacity={0.6} fontWeight={700}>
                NOT CONNECTED TO CUSTOMER
              </text>
            </g>
          )}
          {ont.relations.map((r) => {
            const a = pos.get(r.from);
            const b = pos.get(r.to);
            if (!a || !b) return null;
            const on = touches(r);
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            return (
              <g key={r.id} opacity={active && !on ? 0.25 : 1}>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={on ? "#e5218f" : "#1d1b4b"} strokeWidth={on ? 3 : 1.6} />
                <rect x={mx - (r.label.length * 3.4 + 18)} y={my - 9} width={r.label.length * 6.8 + 36} height={18} rx={9} fill="#fffaf0" stroke="#1d1b4b" strokeOpacity={0.4} />
                <text x={mx} y={my + 4} textAnchor="middle" fontSize={11} fill="#1d1b4b">
                  {r.label} · {r.cardinality}
                </text>
              </g>
            );
          })}
          {ont.classes.map((c) => {
            const p = pos.get(c.id);
            if (!p) return null;
            const props = propsOf(c.id);
            const planned = props.filter((x) => x.binding === PLANNED).length;
            const w = Math.max(110, c.label.length * 8 + 28);
            const isCustomer = c.id === "customer";
            const sel = pick === c.id;
            return (
              <g
                key={c.id}
                transform={`translate(${p.x - w / 2},${p.y - 22})`}
                onMouseEnter={() => setHover(c.id)}
                onMouseLeave={() => setHover(null)}
                onClick={() => click(c.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), click(c.id))}
                tabIndex={0}
                role="button"
                aria-label={`${c.label}, ${props.length} properties${editable ? ", click to connect" : ""}`}
                className={editable ? "cursor-pointer outline-none" : "outline-none"}
              >
                <rect
                  width={w}
                  height={44}
                  rx={10}
                  fill={sel ? "#ffe14d" : isCustomer ? "#ff48b0" : p.connected ? "#fffaf0" : "#f1ece0"}
                  stroke="#1d1b4b"
                  strokeWidth={sel || hover === c.id ? 3 : 2}
                  strokeDasharray={p.connected ? undefined : "5 4"}
                />
                <text x={w / 2} y={19} textAnchor="middle" fontSize={13} fontWeight={800} fill="#1d1b4b">
                  {c.label}
                </text>
                <text x={w / 2} y={34} textAnchor="middle" fontSize={10.5} fill="#1d1b4b" opacity={0.7}>
                  {props.length} propert{props.length === 1 ? "y" : "ies"}
                  {planned ? ` · ${planned} planned` : ""}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {active && (
        <div className="mt-2 rounded-xl border-[1.5px] border-fg/25 bg-panel px-3 py-2 text-[12.5px]">
          <p className="font-bold text-fg">{ont.classes.find((c) => c.id === active)?.label}</p>
          <p className="text-muted">{ont.classes.find((c) => c.id === active)?.description || "No description yet."}</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {propsOf(active).map((p) => (
              <Badge key={p.id} tone={p.binding === PLANNED ? "warn" : "neutral"}>
                {p.label}
                {p.binding === PLANNED ? " · planned" : ""}
              </Badge>
            ))}
            {propsOf(active).length === 0 && <span className="text-faint">No properties. Add one in the Properties tab.</span>}
          </div>
        </div>
      )}
    </div>
  );
}
