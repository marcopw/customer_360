import "server-only";
import { eur, num, pct } from "../money";
import type { How } from "../how";
import { getEvalRuns, getImpact, getLinkage, getMeta, getMonitor, getQuality, getStrategyTree, getWeeklyBrief, listImports } from "./artifacts";

/**
 * The "How this works" panel per screen: what is hard, how it is solved, the proof, and what a larger company
 * would use. Plain words, and no figure typed by hand. A test checks that each screen has one and that its links exist.
 */
const HOW = {
  "/today": () => {
    const b = getWeeklyBrief();
    return {
      hard: "A team gets dozens of figures a week, and most of the movement means nothing.",
      solved: "Each figure is compared with its own normal range from the eight weeks before. Only the three that stand out most are shown. The goal and the open decisions are the same as on the scorecard.",
      proof: `Last week ${b.checks} checks ran, and ${b.outside} fell outside their range.`,
      larger: "Alerts on a metrics layer, sent to the owner of each figure.",
      code: "src/lib/strategy/brief.ts",
      adr: "0021-weekly-brief",
    };
  },
  "/customers": () => {
    const i = getImpact();
    return {
      hard: "The shop, the till, customer service and the email platform each keep their own version of a person, without a shared customer number.",
      solved: "Records of the same person are joined into one profile. Fixed rules pick the best value for each field, and the profile remembers where it came from.",
      proof: `${num(i.identityRecords)} records became ${num(i.goldenProfiles)} profiles. There are ${num(i.truePersons)} real people, so some duplicates are still left.`,
      larger: "dbt models that feed a customer data platform or one customer table in the warehouse.",
      code: "src/lib/profile/build.ts",
      adr: "0003-fellegi-sunter-with-guardrails",
    };
  },
  "/customers/[id]": () => ({
    hard: "Systems disagree about a name or an address, and a score without a reason is hard to trust.",
    solved: "Every value shows its source record and the rule that chose it. Segment, lifetime value and churn risk are open calculations, not trained models, and the next step comes from fixed rules without AI.",
    proof: `Of all pairs of records that were joined, ${pct(getLinkage().metrics.precision, 1)} belong to the same person.`,
    larger: "Trained models for lifetime value and churn (such as BG/NBD with Gamma-Gamma), checked on customers the model has not seen.",
    code: "src/lib/profile/nba-rules.ts",
    adr: "0003-fellegi-sunter-with-guardrails",
  }),
  "/audiences": () => {
    const i = getImpact();
    return {
      hard: "A customer can say yes to email in one system and no in another.",
      solved: "Every person gets one consent decision, and the strictest answer wins. Households can get one letter, and the export holds customer numbers only.",
      proof: `Counting yeses per system gives ${num(i.emailableBefore)} people to email. Counting per person gives ${num(i.emailableAfter)}.`,
      larger: "The same rule in a customer data platform or in dbt models on the warehouse.",
      code: "src/components/audience-builder.tsx",
      adr: "0034-campaign-audiences-in-the-ontology",
    };
  },
  "/strategy": () => {
    const f = getStrategyTree().goal.forecast;
    return {
      hard: "A target in a slide deck doesn't say whether you will reach it, or how sure anyone can be.",
      solved: "The forecast takes last year's months and adds half of the recent growth, which fades. The same method is replayed on earlier periods, and its largest miss sets the width of the range.",
      proof: f ? `Over ${f.replays.length} earlier periods it missed by ${pct(f.averageMiss, 0)} on average. Repeating last year would have missed by ${pct(f.lastYearMiss, 0)}.` : undefined,
      larger: "A forecast with more years of data, reviewed in the monthly business meeting.",
      code: "src/lib/strategy/forecast.ts",
      adr: "0056-goal-forecast",
    };
  },
  "/strategy/tree": () => ({
    hard: "Revenue moves for several reasons at once, and the most visible campaign tends to get the credit.",
    solved: "Revenue is split into parts that multiply back to the total. A cause is only called supported after it passes three tests: an earlier period, a country it didn't touch and the quality of the data.",
    proof: "The data has causes planted in it. Every build checks that the app can find them, and that it names none where there was none.",
    larger: "A metric tree in a semantic layer, with experiments to back the causes.",
    code: "src/lib/agent/diagnose.ts",
    adr: "0019-refute-and-evidence-grades",
  }),
  "/strategy/plan": () => {
    const none = getWeeklyBrief().learned?.find((l) => l.verdict === "no_effect" && l.net);
    return {
      hard: "A campaign can look like a success because its customers would have bought anyway.",
      solved: "Some customers are held out at random, and the result is read against them. An option is only called Roll out when even the low end of its range pays.",
      proof: `The autumn email in Germany was given no effect when the data was made, although orders rose after it. ${none ? `The measurement finds no effect and a loss of ${eur(Math.abs(none.net!.point))} after costs.` : "Every build checks that the measurement says so."}`,
      larger: "An experimentation platform with holdouts managed in the campaign tool.",
      code: "src/lib/agent/measure.ts",
      adr: "0039-measure-operator",
    };
  },
  "/strategy/setup": () => ({
    hard: "Two teams can work towards the same goal and count it differently.",
    solved: "The goal, its drivers and its levers are one model. The scorecard, the driver tree, the plan and Ask all read it. A change is checked, previewed on the real data and approved before it counts.",
    proof: "A model with a problem can't be saved, and the same checks run on every build.",
    larger: "A planning tool connected to the metrics layer, with sign-in and an approval trail. Here the role picker stands in for a sign-in, and drafts stay in your browser.",
    code: "src/lib/strategy/validate.ts",
    adr: "0027-strategy-studio",
  }),
  "/ask": () => {
    const [raw, words, full] = getEvalRuns();
    return {
      hard: "A language model will answer from column names, and can be wrong with great confidence.",
      solved: "A question becomes a plan that may only use words the business has defined. The plan is checked against the rules for your role and then run. When a word has no definition, Ask says so. The built-in reader needs no AI; Claude or Mistral go through the same checks and never see personal data.",
      proof: `With only table names it gets ${pct(raw.score, 0)} of ${raw.total} test questions right, with agreed words ${pct(words.score, 0)}, and with full definitions ${pct(full.score, 0)}. Choose Level 1 below and ask the same question again.`,
      larger: "An agent on top of a semantic layer such as dbt or Cube, with the rules enforced in the tool it calls.",
      code: "src/lib/agent/validate.ts",
      adr: "0006-whole-plan-grounding",
      levels: true,
    };
  },
  "/quality": () => {
    const q = getQuality();
    const inc = getMonitor().incidents;
    return {
      hard: "One broken feed spoils every figure after it, and nobody notices for weeks.",
      solved: "Each source has a contract with an owner, a delivery time and checks. Rows that fail a critical check are held back with the reason. Each daily load is compared with the week before it, and tiny changes don't raise an alert.",
      proof: `${q.results.length} checks held back ${num(q.quarantineTotal)} rows. The replayed month has ${inc.length} incidents, and ${inc.filter((i) => i.status === "open").length} is still open.`,
      larger: "dbt tests, Soda or Great Expectations for the checks, and Monte Carlo or Elementary for the alerts.",
      code: "src/lib/quality/monitor.ts",
      adr: "0002-synthetic-data-with-ground-truth",
    };
  },
  "/resolution": () => {
    const l = getLinkage();
    const off = l.sweepNoGuardrails.find((m) => m.threshold === l.threshold);
    return {
      hard: "There is no shared customer number. People type their name in different ways, and families share an email address.",
      solved: "Six comparisons each add or remove evidence that two records are one person. This is the Fellegi-Sunter method, also used by Splink. It learns the weights from the data itself, without examples marked by hand. Guardrails keep two people in one household apart.",
      proof: `${pct(l.metrics.precision, 1)} of the joined pairs are right, and ${pct(l.metrics.recall, 1)} of the true pairs are found. ${l.metrics.overMerged} profiles hold more than one person${off ? `; without guardrails that would be ${off.overMerged}` : ""}.`,
      larger: "Splink on Spark or DuckDB, or the identity graph of a customer data platform.",
      code: "src/lib/resolution/rules.ts",
      adr: "0003-fellegi-sunter-with-guardrails",
    };
  },
  "/sources": () => {
    const m = getMeta();
    return {
      hard: "Each system has its own customer numbers, date formats and ways to write a name or a phone number.",
      solved: "Each source keeps its raw rows and has a contract. Standard forms are made before anything is compared. When systems disagree, fixed rules pick the value.",
      proof: `The data is made up, with ${num(Object.values(m.plantedDefects).reduce((a, b) => a + b, 0))} planted mistakes and a key that lists them, so every later step can be scored.`,
      larger: "Fivetran or Airbyte into Snowflake, BigQuery or Databricks.",
      code: "src/lib/data/generate.ts",
      adr: "0002-synthetic-data-with-ground-truth",
    };
  },
  "/ontology": () => {
    const runs = getEvalRuns();
    return {
      hard: "Marketing and finance both say “active customer” and mean something else.",
      solved: "The words, their rules and who may see what are written down in one place, which is called an ontology. Ask, the audiences and the graph read it. A change is checked, and you can score it on the test questions before you use it.",
      proof: `The same questions score ${runs.map((r) => pct(r.score, 0)).join(", then ")} as the definitions grow.`,
      larger: "A semantic layer such as dbt or Cube, next to a graph store such as Neo4j.",
      code: "src/lib/ontology/versions.ts",
      adr: "0004-ontology-as-the-agent-contract",
    };
  },
  "/models": () => ({
    hard: "What the business means, what the platform builds and what is stored drift apart over time.",
    solved: "The three are shown next to each other and linked. The stored tables are read from the database itself, and their types are compared with the contract.",
    larger: "A data catalogue such as DataHub or Collibra, filled from dbt.",
    code: "src/lib/models/profile-schema.ts",
    adr: "0001-typescript-only-build-time-pipeline",
  }),
  "/graph": () => ({
    hard: "A table shows a customer's own figures, but not who lives with them, who buys the same or what is normal for their group.",
    solved: "Customers, purchases, contacts and households become points with links between them. Only what the definitions describe can appear. Each customer is compared with the others in their group, and similar customers come with the reason.",
    proof: "We tested “similar customers also bought” and it did no better than guessing, so it is not in the app.",
    larger: "Neo4j or the graph features of the warehouse, once there are millions of customers.",
    code: "src/lib/graph/compare.ts",
    adr: "0051-benchmarks-and-similar-customers-from-the-graph",
  }),
  "/governance": () => {
    const g = getEvalRuns().at(-1)!.cases.filter((c) => c.category === "Governance");
    return {
      hard: "A privacy rule on paper doesn't stop a query.",
      solved: "The rules are applied on the server, for every screen, export and question. Personal data is replaced before anything goes to a language model.",
      proof: `${g.filter((c) => c.passed).length} of the ${g.length} test questions about privacy and consent are handled right.`,
      larger: "Roles from single sign-on, and row and column rules in the warehouse.",
      code: "src/lib/server/governance.ts",
      adr: "0008-no-personal-data-to-models",
    };
  },
  "/sql": () => ({
    hard: "People want to query the data themselves, and may not see everything in it.",
    solved: "The database itself reads the query, and every table in it is checked against your role. Nothing can be changed, and a query gets 5 seconds and returns at most 500 rows.",
    larger: "Role-based access in Snowflake, BigQuery or Databricks.",
    code: "src/lib/warehouse/guard.ts",
    adr: "0001-typescript-only-build-time-pipeline",
  }),
  "/evals": () => {
    const r = getEvalRuns().at(-1)!;
    return {
      hard: "An AI answer can sound right and be wrong, and a small change can break ten other answers.",
      solved: "Every test question has an answer that is calculated separately, by plain code. All questions run on every change, and a score below 90% stops it.",
      proof: `${r.passed} of ${r.total} are right. The one that is wrong stays in the list on purpose: it uses a wording that nobody has added to the definitions yet.`,
      larger: "The same, with questions taken from real use and refreshed every month.",
      code: "src/lib/evals/golden.ts",
      adr: "0005-evals-as-a-ci-gate",
    };
  },
  "/import": () => ({
    hard: "Most tools are built around the columns of one company.",
    solved: "A small file says which of your columns means what. Checks run first and say what to fix. Then the same driver tree, weekly exceptions and reasons are made from your data.",
    proof: `${listImports().length} example exports run through the same code on every build, one of them with mistakes in it.`,
    larger: "A standard order model in dbt, with one mapping per brand or country.",
    code: "src/lib/dataset/import.ts",
    adr: "0023-data-contract-and-import",
  }),
} satisfies Record<string, () => How>;

export type HowHref = keyof typeof HOW;
export const HOW_SCREENS = Object.keys(HOW) as HowHref[];
export const howFor = (href: HowHref): How => HOW[href]();
