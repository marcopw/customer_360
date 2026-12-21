import { goalTargetLabel } from "@/lib/strategy/types";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import type { TreeNode } from "@/lib/strategy/types";
import { Card, Table } from "./ui";

const byId = new Map(DEFAULT_STRATEGY.nodes.map((n) => [n.id, n]));

function formulaText(node: TreeNode): string {
  if (!node.formula) return node.driverOf ? `Driver of ${byId.get(node.driverOf)?.label ?? node.driverOf}` : "Leaf";
  const joiner = node.formula.op === "product" ? " × " : node.formula.op === "ratio" ? " / " : " + ";
  return node.formula.children.map((id) => byId.get(id)?.label ?? id).join(joiner);
}

function TreeBranch({ id, depth }: { id: string; depth: number }) {
  const node = byId.get(id);
  if (!node) return null;
  // Ratio children name the nodes a ratio is computed from, so they are not walked as a breakdown.
  const children = node.formula && node.formula.op !== "ratio" ? node.formula.children : [];
  const drivers = DEFAULT_STRATEGY.nodes.filter((n) => n.driverOf === node.id);
  return (
    <li className="mt-2">
      <div className="rounded-2xl border-2 border-fg/15 px-3 py-2" style={{ marginLeft: depth * 16 }}>
        <p className="text-[14px] font-bold text-fg">{node.label}</p>
        <p className="text-[12.5px] text-muted">{formulaText(node)}{node.binding ? ` · weekly_facts.${node.binding}` : ""}</p>
      </div>
      {(children.length > 0 || drivers.length > 0) && (
        <ul>
          {children.map((child) => (
            <TreeBranch key={child} id={child} depth={depth + 1} />
          ))}
          {drivers.map((driver) => (
            <TreeBranch key={driver.id} id={driver.id} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Read-only revenue tree and lever scope. Editing ships in phase 2. */
export function MetricTree() {
  const model = DEFAULT_STRATEGY;
  const root = model.nodes.find((n) => !n.driverOf && !model.nodes.some((p) => p.formula && p.formula.op !== "ratio" && p.formula.children.includes(n.id)));
  return (
    <Card
      title="Revenue metric tree"
      subtitle={`${model.label} · version ${model.version}. Defaults live in code. Lever editing ships in phase 2; the types already carry country and role scope.`}
    >
      <p className="mb-3 text-[13.5px] text-fg">
        Goal: {model.goal.label}, {goalTargetLabel(model.goal.target)}, by {model.goal.date}. Owner: {model.goal.owner}.
      </p>
      {root && (
        <ul className="mb-5">
          <TreeBranch id={root.id} depth={0} />
        </ul>
      )}
      <Table
        dense
        columns={["Lever", "Moves", "Countries", "Propose", "Approve"]}
        rows={model.levers.map((lever) => [
          <span key="l" className="font-bold">{lever.label}</span>,
          [byId.get(lever.nodeId)?.label ?? lever.nodeId, ...lever.sideEffects.map((s) => `${byId.get(s.nodeId)?.label ?? s.nodeId} ${s.direction}`)].join("; "),
          lever.scope.countries
            .map((c) => {
              const k = lever.scope.constraintsByCountry[c];
              if (!k) return c;
              return k.priceChangeCapPct > 0 ? `${c} cap ${k.priceChangeCapPct}%` : `${c} ${k.maxContactsPerMonth}/month`;
            })
            .join(", "),
          lever.scope.roles.propose.join(", "),
          lever.scope.roles.approve.join(", "),
        ])}
      />
    </Card>
  );
}
