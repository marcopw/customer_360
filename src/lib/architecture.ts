/**
 * One description of the application, read by the menu, the about page and the
 * architecture page. Change it here and all three stay in step.
 */

export type GroupId = "strategy" | "foundation" | "customer" | "ai" | "trust";
export type LayerId = "sources" | "warehouse" | "services" | "screens";
export type QuestionId = "Q1" | "Q2" | "Q3" | "Q4" | "Q5" | "Q6" | "Q7" | "Q8";

export interface CapabilityGroup {
  id: GroupId;
  label: string;
  business: string;
  technical: string;
}

export const GROUPS: CapabilityGroup[] = [
  { id: "strategy", label: "Strategy", business: "Set a goal, see where you stand and choose what to do about it.", technical: "Strategy model next to the ontology, deterministic operators, browser-held drafts and decisions." },
  { id: "foundation", label: "Data foundation", business: "Get trustworthy data about one customer out of many systems.", technical: "Contracts, quality checks, standardisation, probabilistic matching, layered warehouse." },
  { id: "customer", label: "Customer 360", business: "Know each customer and decide what to do next.", technical: "Survivorship, RFM segments, CLV and churn heuristics, rule-based next best action." },
  { id: "ai", label: "Grounded AI", business: "Ask questions in plain language and get answers you can check.", technical: "Versioned ontology, deterministic planner, optional Claude engine, golden-question evals." },
  { id: "trust", label: "Trust", business: "Use customer data lawfully and show where every number comes from.", technical: "Policy enforcement in the executor, role views in DuckDB, SQL guard, lineage." },
];

export interface BusinessQuestion {
  id: QuestionId;
  question: string;
  asker: string;
  answer: string;
}

/** The questions the app exists to answer, in the order the work has to happen. */
export const QUESTIONS: BusinessQuestion[] = [
  { id: "Q1", question: "Can we trust the data behind our numbers?", asker: "Head of data, IT", answer: "Data contracts per source, quality checks, quarantine of bad rows and monitoring of daily loads." },
  { id: "Q2", question: "How many customers do we actually have?", asker: "CRM manager, finance", answer: "Standardised records, probabilistic matching and safeguards against merging family members." },
  { id: "Q3", question: "Who are our most valuable customers, and who is about to leave?", asker: "Commercial director", answer: "One golden profile per person with segment, lifetime value and churn risk." },
  { id: "Q4", question: "Who may we contact, and through which channel?", asker: "Marketing, privacy officer", answer: "One consent decision per person, consent enforced in every audience, personal data masked per role." },
  { id: "Q5", question: "What should we do next for each customer, and why?", asker: "Campaign manager", answer: "A next best action per customer with the rule and data behind it, and audiences without duplicates." },
  { id: "Q6", question: "Can I ask a question in plain language and trust the answer?", asker: "Managers, business analysts", answer: "Shared definitions in an ontology, an agent that shows its working, and evals that score it." },
  { id: "Q7", question: "Where does this number come from, and who owns it?", asker: "Auditor, data steward", answer: "Lineage per attribute, data models at three levels, a layered warehouse and a read-only SQL console." },
  { id: "Q8", question: "Are we on course for our goal, and what can we do about it?", asker: "Commercial director, owner", answer: "One goal with a date and an owner, the drivers behind it, and options that are tested before they are rolled out." },
];

export const questionById = (id: QuestionId) => QUESTIONS.find((q) => q.id === id)!;

export interface Screen {
  href: string;
  label: string;
  group: GroupId | "start";
  answers: QuestionId[];
  business: string;
  technical: string;
}

/** Every page inside the app. The cover at / is outside it. */
export const SCREENS: Screen[] = [
  { href: "/today", label: "Today", group: "start", answers: [], business: "Where the goal stands, what needs a decision and what the last week brought.", technical: "Goal view, decision log and weekly brief, from the same artifacts as the scorecard." },
  { href: "/about", label: "The story", group: "start", answers: [], business: "The problem, the eight questions and what fragmentation costs.", technical: "Server component reading pipeline artifacts." },
  { href: "/architecture", label: "How it's built", group: "start", answers: [], business: "How the parts fit together, for business and technical readers.", technical: "Generated from src/lib/architecture.ts." },
  { href: "/strategy", label: "Scorecard", group: "strategy", answers: ["Q8"], business: "The goal, how far along it is, the drivers behind it and what needs attention.", technical: "Goal over its own period (src/lib/strategy/goal.ts), driver snapshots, open incidents on the order feed." },
  { href: "/strategy/tree", label: "Driver tree", group: "strategy", answers: ["Q8", "Q5", "Q6"], business: "Where the revenue change comes from, which levers can move it, and why a number moved.", technical: "Strategy model over weekly facts: decompose shares, normal-range flags, lever scope and the why playbook." },
  { href: "/strategy/plan", label: "Plan", group: "strategy", answers: ["Q8", "Q5"], business: "Weigh the options, decide, and see what past campaigns did.", technical: "Options memo, decision log in browser storage, campaigns read against a random holdout." },
  { href: "/strategy/setup", label: "Setup", group: "strategy", answers: ["Q8"], business: "Set the goal, its dates and owner, and the levers with their limits per country.", technical: "Strategy model drafts in browser storage, same checks as the eval gate, steward approval." },
  { href: "/sources", label: "Sources", group: "foundation", answers: ["Q1", "Q7"], business: "The six systems, their owners, and where each profile attribute comes from.", technical: "Contracts, sample rows and survivorship lineage." },
  { href: "/models", label: "Data models", group: "foundation", answers: ["Q7"], business: "What the business means, what the platform builds and what is stored.", technical: "Ontology, logical entities and the DuckDB catalogue. The revenue tree has its own screen." },
  { href: "/sql", label: "SQL console", group: "foundation", answers: ["Q7"], business: "Query the data yourself, within what your role may see.", technical: "/api/sql: SELECT-only DuckDB, AST-checked per role." },
  { href: "/quality", label: "Data quality", group: "foundation", answers: ["Q1"], business: "Which data can be trusted, which was rejected and why.", technical: "Contract checks, quarantine, robust z-score monitoring." },
  { href: "/resolution", label: "Matching", group: "foundation", answers: ["Q2"], business: "How records from different systems become one profile per person, and how accurate that is.", technical: "Fellegi-Sunter with EM, threshold sweep, guardrails." },
  { href: "/customers", label: "Customers", group: "customer", answers: ["Q3", "Q5"], business: "Every customer on one page: value, risk, consent and next best action.", technical: "/api/customers and /api/customer reading DuckDB marts." },
  { href: "/audiences", label: "Audiences", group: "customer", answers: ["Q4", "Q5"], business: "Build a lawful, de-duplicated audience and export it.", technical: "Client-side filters over masked profile rows, CSV export." },
  { href: "/ontology", label: "Ontology", group: "ai", answers: ["Q6"], business: "Agree what words like 'active customer' mean, and version it.", technical: "Three ontology maturity levels (raw schema, glossary, governed), custom versions in localStorage." },
  { href: "/graph", label: "Knowledge graph", group: "ai", answers: ["Q6"], business: "See a customer and their relations the way the ontology describes them.", technical: "Graph built from ontology classes and relations, d3-force." },
  { href: "/import", label: "Your own data", group: "ai", answers: ["Q6", "Q7"], business: "Run the driver tree, brief and why playbook on another company's order export, with checks first.", technical: "Data contract, CSV import with column mapping (npm run import), consistency checks, dataset config." },
  { href: "/ask", label: "Ask", group: "ai", answers: ["Q6"], business: "Ask in plain language; get an answer with its working shown.", technical: "/api/ask: planner, validator, policy check, executor on DuckDB rows." },
  { href: "/evals", label: "Evals", group: "ai", answers: ["Q6"], business: "Proof that the agent answers correctly, measured on questions with known answers.", technical: "Golden set computed independently, CI gate at 90%." },
  { href: "/governance", label: "Policies", group: "trust", answers: ["Q4", "Q7"], business: "Who may see and do what, and how personal data is protected.", technical: "Role matrix from ontology policies, PII catalogue." },
  { href: "/about/cards", label: "Data and model cards", group: "trust", answers: ["Q7"], business: "What the data and the models are good for, and what they are not.", technical: "Data card and model card, with figures read from the pipeline." },
];

/** The screen a path belongs to: the longest match, so /strategy/plan is the plan and not the scorecard. */
export const screenFor = (path: string) => SCREENS.filter((s) => path === s.href || path.startsWith(`${s.href}/`)).sort((a, b) => b.href.length - a.href.length)[0];

export interface MenuEntry {
  href: string;
  label: string;
  /** Shown under the entry when it is open. */
  children?: MenuChild[];
}
export interface MenuChild {
  href: string;
  label: string;
  /** Screens that share this entry and show as tabs at the top of the page. */
  tabs?: string[];
}

const child = (href: string): MenuChild => ({ href, label: SCREENS.find((s) => s.href === href)!.label });

/** The menu follows the work, not the architecture (ADR 0060). */
export const MENU: MenuEntry[] = [
  child("/today"),
  child("/customers"),
  child("/audiences"),
  { href: "/strategy", label: "Goal", children: [child("/strategy"), child("/strategy/tree"), child("/strategy/plan")] },
  child("/ask"),
  {
    href: "/quality",
    label: "Data",
    children: [child("/quality"), child("/resolution"), child("/sources"), { href: "/ontology", label: "Definitions", tabs: ["/ontology", "/models", "/graph", "/governance"] }, child("/sql")],
  },
  { href: "/about", label: "About this project", children: [child("/about"), child("/architecture"), child("/evals"), child("/import"), child("/about/cards")] },
];

/** Screens without a place in the menu, and the entry they are opened from. */
export const OPENED_FROM: Record<string, string> = { "/strategy/setup": "/strategy" };

/** Where a path sits in the menu. `child` is null on a screen that is opened from another one. */
export function menuAt(path: string): { entry: MenuEntry; child: MenuChild | null } | null {
  const href = screenFor(path)?.href;
  if (!href) return null;
  for (const entry of MENU) {
    const found = entry.children?.find((c) => c.href === href || c.tabs?.includes(href));
    if (found) return { entry, child: found };
    if (entry.href === (OPENED_FROM[href] ?? href)) return { entry, child: null };
  }
  return null;
}

export type Status = "built" | "phase 2" | "phase 3";

export interface Component {
  id: string;
  label: string;
  layer: LayerId;
  group: GroupId;
  status: Status;
  answers: QuestionId[];
  business: string;
  tech: string;
  code: string;
  reads: string[];
  writes: string[];
  dependsOn: string[];
  href?: string;
}

const c = (x: Omit<Component, "reads" | "writes" | "dependsOn" | "answers" | "status"> & Partial<Component>): Component => ({ reads: [], writes: [], dependsOn: [], answers: [], status: "built", ...x });

export const LAYERS: { id: LayerId; label: string; business: string; technical: string }[] = [
  { id: "screens", label: "Screens", business: "What people use", technical: "Next.js App Router pages" },
  { id: "services", label: "Services", business: "The logic that does the work", technical: "TypeScript modules and API routes" },
  { id: "warehouse", label: "Warehouse", business: "Where the cleaned data lives", technical: "DuckDB file, one schema per layer" },
  { id: "sources", label: "Sources", business: "Where the data comes from", technical: "Seeded synthetic extracts" },
];

export const COMPONENTS: Component[] = [
  // sources
  c({ id: "src_crm", label: "CRM", layer: "sources", group: "foundation", business: "Contacts from store events, partners and the website form.", tech: "Salesforce-like extract", code: "src/lib/data/generate.ts", writes: ["raw.crm_contacts"] }),
  c({ id: "src_shop", label: "Webshop", layer: "sources", group: "foundation", business: "Registered and guest accounts, and every order.", tech: "Shopify-like extract", code: "src/lib/data/generate.ts", writes: ["raw.shop_customers", "raw.shop_orders"] }),
  c({ id: "src_loyalty", label: "Loyalty and tills", layer: "sources", group: "customer", business: "Kestrel Rewards members, enrolled in the shops.", tech: "POS-like extract", code: "src/lib/data/generate.ts", writes: ["raw.loyalty_members"] }),
  c({ id: "src_support", label: "Customer service", layer: "sources", group: "customer", business: "Tickets from email, chat and phone, with satisfaction scores.", tech: "Zendesk-like extract", code: "src/lib/data/generate.ts", writes: ["raw.support_tickets"] }),
  c({ id: "src_esp", label: "Email platform", layer: "sources", group: "trust", business: "Subscribers, consent status and email engagement.", tech: "Braze-like extract", code: "src/lib/data/generate.ts", writes: ["raw.esp_subscribers", "raw.email_events"] }),
  c({ id: "src_web", label: "Web analytics", layer: "sources", group: "ai", business: "Visits, product views and baskets on the site and app.", tech: "Event stream extract", code: "src/lib/data/generate.ts", writes: ["raw.web_events"] }),
  // warehouse
  c({ id: "wh_raw", label: "Raw layer", layer: "warehouse", group: "foundation", answers: ["Q1", "Q7"], business: "Every extract exactly as delivered, mistakes included.", tech: "DuckDB schema raw", code: "src/lib/warehouse/build.ts", reads: ["source extracts"], writes: ["raw.*"], dependsOn: ["src_crm", "src_shop", "src_loyalty", "src_support", "src_esp", "src_web"], href: "/models" }),
  c({ id: "wh_staging", label: "Staging layer", layer: "warehouse", group: "foundation", answers: ["Q1", "Q2"], business: "Rows that passed the checks, in one standard shape, plus the rejected rows with reasons.", tech: "DuckDB schema staging", code: "src/lib/warehouse/build.ts", writes: ["staging.identity_records", "staging.quarantine"], dependsOn: ["svc_quality", "svc_standardise"], href: "/models" }),
  c({ id: "wh_core", label: "Core layer", layer: "warehouse", group: "customer", answers: ["Q2", "Q7"], business: "Matched pairs, which record belongs to which person, and the golden profiles.", tech: "DuckDB schema core", code: "src/lib/warehouse/build.ts", writes: ["core.match_pairs", "core.record_lineage", "core.golden_profiles", "core.orders"], dependsOn: ["svc_matching", "svc_profiles"], href: "/models" }),
  c({ id: "wh_marts", label: "Marts", layer: "warehouse", group: "customer", answers: ["Q3", "Q5", "Q6"], business: "Business-ready tables the app, the agent and marketing read.", tech: "DuckDB schema marts", code: "src/lib/warehouse/build.ts", writes: ["marts.profile_summary", "marts.segment_summary", "marts.country_summary"], dependsOn: ["wh_core", "svc_scoring", "svc_nba"], href: "/sql" }),
  c({ id: "wh_answer", label: "Answer key", layer: "warehouse", group: "ai", answers: ["Q2", "Q6"], business: "The known truth of the synthetic data, used only to score matching and the agent.", tech: "DuckDB schema answer_key", code: "src/lib/warehouse/build.ts", writes: ["answer_key.record_person"], dependsOn: ["wh_raw"], href: "/sql" }),
  c({ id: "wh_roles", label: "Role views", layer: "warehouse", group: "trust", answers: ["Q4", "Q7"], business: "Masked views per role: analysts and marketers never see raw personal data.", tech: "DuckDB schemas analyst, marketer, steward", code: "src/lib/warehouse/build.ts", reads: ["marts.*", "core.orders"], writes: ["analyst.*", "marketer.*", "steward.*"], dependsOn: ["wh_marts"], href: "/sql" }),
  // services
  c({ id: "svc_quality", label: "Contracts and quality checks", layer: "services", group: "foundation", answers: ["Q1"], business: "Rejects bad rows before they spread, and alerts when a daily load looks wrong.", tech: "Contract checks, quarantine, robust z-score monitor", code: "src/lib/quality", reads: ["raw.*"], writes: ["staging.quarantine"], dependsOn: ["wh_raw"], href: "/quality" }),
  c({ id: "svc_standardise", label: "Standardisation", layer: "services", group: "foundation", answers: ["Q2"], business: "Makes '06-12345678' and '+31 6 1234 5678' the same, and 'van der Meer' and 'Meer, van der' too.", tech: "E.164 phones, NL/BE/DE postcodes, surname particles, call names", code: "src/lib/resolution/normalize.ts", reads: ["raw.*"], writes: ["staging.identity_records"], dependsOn: ["wh_raw"], href: "/resolution" }),
  c({ id: "svc_matching", label: "Matching and clustering", layer: "services", group: "foundation", answers: ["Q2"], business: "Decides which records are the same person, without a shared customer number.", tech: "Blocking, Fellegi-Sunter with EM, union-find with guardrails", code: "src/lib/resolution", reads: ["staging.identity_records"], writes: ["core.match_pairs", "core.record_lineage"], dependsOn: ["wh_staging"], href: "/resolution" }),
  c({ id: "svc_review", label: "Match rules and manual review", layer: "services", group: "foundation", answers: ["Q2", "Q7"], business: "Lets a data steward set hard rules (same email, same phone) and approve or split matches, with who, when and why.", tech: "Rule builder and review queue, decisions in browser memory", code: "src/components/match-workbench.tsx", reads: ["core.match_pairs"], dependsOn: ["svc_matching"], href: "/resolution" }),
  c({ id: "svc_profiles", label: "Golden profiles", layer: "services", group: "customer", answers: ["Q2", "Q3"], business: "Picks the best value for each attribute and remembers where it came from.", tech: "Survivorship rules with lineage, households", code: "src/lib/profile/build.ts", reads: ["core.record_lineage", "staging.*"], writes: ["core.golden_profiles"], dependsOn: ["svc_matching"], href: "/customers" }),
  c({ id: "svc_scoring", label: "Segments, value and churn", layer: "services", group: "customer", answers: ["Q3"], business: "Groups customers by behaviour and estimates their value and risk of leaving.", tech: "RFM segments, CLV and churn heuristics", code: "src/lib/profile/build.ts", reads: ["core.golden_profiles", "core.orders"], writes: ["marts.profile_summary"], dependsOn: ["svc_profiles"], href: "/customers" }),
  c({ id: "svc_nba", label: "Next best action", layer: "services", group: "customer", answers: ["Q5"], business: "Suggests one action per customer, with the rule and the data that triggered it.", tech: "Rules R1 to R11, deterministic", code: "src/lib/profile/nba-rules.ts", reads: ["core.golden_profiles"], writes: ["marts.profile_summary.nba"], dependsOn: ["svc_scoring"], href: "/customers" }),
  c({ id: "svc_campaigns", label: "Campaign planning and results", layer: "services", group: "customer", answers: ["Q5"], business: "Plan and approve campaigns, and measure past ones against a holdout group.", tech: "Plans in browser storage, uplift and net margin measured against a random holdout", code: "src/lib/strategy", reads: ["marts"], dependsOn: ["svc_strategy"], href: "/strategy/plan" }),
  c({ id: "svc_ontology", label: "Ontology", layer: "services", group: "ai", answers: ["Q6", "Q7"], business: "The shared business vocabulary: what a customer, an order or 'active' means.", tech: "Versioned classes, properties, metrics, segments, policies", code: "src/lib/ontology", reads: ["marts.profile_summary columns"], dependsOn: ["wh_marts"], href: "/ontology" }),
  c({ id: "svc_strategy", label: "Goal and driver model", layer: "services", group: "strategy", answers: ["Q8"], business: "One approved definition of the goal, its drivers and the levers, which every strategy screen and answer reads.", tech: "Typed model with validation, goal progress, driver snapshots, browser drafts", code: "src/lib/strategy", reads: ["marts"], dependsOn: ["wh_marts"], href: "/strategy/setup" }),
  c({ id: "svc_agent", label: "Agent", layer: "services", group: "ai", answers: ["Q6"], business: "Turns a question into a checked plan, runs it and shows its working.", tech: "Deterministic planner or Claude, one validator and executor", code: "src/lib/agent", reads: ["marts.profile_summary (DuckDB)"], dependsOn: ["svc_ontology", "svc_policies"], href: "/ask" }),
  c({ id: "svc_mcp", label: "MCP server", layer: "services", group: "ai", answers: ["Q6", "Q7"], business: "Lets other AI assistants use the same definitions and checked numbers, without personal data.", tech: "/api/mcp: list_concepts, run_plan, explain_change, find_headroom, simulate_lever, draft_options, design_test and measure_campaign over Streamable HTTP, analyst role, placeholders for personal values", code: "src/lib/mcp/server.ts", reads: ["analyst.* (DuckDB)"], dependsOn: ["svc_agent", "svc_ontology", "svc_policies"] }),
  c({ id: "svc_evals", label: "Evals", layer: "services", group: "ai", answers: ["Q6"], business: "Scores the agent on questions with known answers, before any change ships.", tech: "Golden set, runner, CI gate at 90%", code: "src/lib/evals", reads: ["marts.profile_summary", "answer_key"], dependsOn: ["svc_agent", "wh_answer"], href: "/evals" }),
  c({ id: "svc_providers", label: "AI provider layer", layer: "services", group: "ai", answers: ["Q5", "Q6"], business: "Lets the app use Claude or Mistral with keys kept on the server, at most 25 customers per answer.", tech: "Provider adapters, server-side secrets", code: "src/lib/agent/llm", dependsOn: ["svc_agent"], href: "/ask" }),
  c({ id: "svc_policies", label: "Policies", layer: "services", group: "trust", answers: ["Q4"], business: "Masks personal data, requires consent for activation, hides groups smaller than 5.", tech: "Enforced in the executor and API routes", code: "src/lib/server/governance.ts", dependsOn: ["svc_ontology"], href: "/governance" }),
  c({ id: "svc_sqlguard", label: "SQL guard", layer: "services", group: "trust", answers: ["Q7"], business: "Lets people query the data without being able to change it or see more than allowed.", tech: "DuckDB read-only, AST check per role, 5 s timeout", code: "src/lib/warehouse/guard.ts", reads: ["role views"], dependsOn: ["wh_roles"], href: "/sql" }),
];

const SCREEN_DEPENDS: Record<string, string[]> = {
  "/sources": ["wh_raw", "svc_profiles"],
  "/models": ["svc_ontology", "wh_raw", "wh_staging", "wh_core", "wh_marts"],
  "/sql": ["svc_sqlguard"],
  "/quality": ["svc_quality"],
  "/resolution": ["svc_matching", "svc_standardise", "wh_answer"],
  "/customers": ["wh_marts", "svc_nba", "svc_policies", "svc_strategy"],
  "/audiences": ["wh_marts", "svc_policies", "svc_nba"],
  "/ontology": ["svc_ontology", "svc_evals"],
  "/graph": ["svc_ontology", "svc_profiles"],
  "/ask": ["svc_agent", "svc_strategy"],
  "/strategy": ["svc_strategy", "svc_quality"],
  "/strategy/tree": ["svc_strategy", "svc_agent"],
  "/strategy/plan": ["svc_strategy", "svc_agent"],
  "/strategy/setup": ["svc_strategy"],
  "/import": ["wh_marts", "svc_agent"],
  "/evals": ["svc_evals"],
  "/governance": ["svc_policies", "wh_roles"],
  "/about/cards": ["svc_matching", "svc_agent"],
};

/** Screens become components of the top layer, so the diagram is complete. */
export const SCREEN_COMPONENTS: Component[] = SCREENS.filter((s) => s.group !== "start").map((s) => ({
  id: `ui_${s.href.slice(1).replace("/", "_")}`,
  label: s.label,
  layer: "screens",
  group: s.group as GroupId,
  status: "built",
  answers: s.answers,
  business: s.business,
  tech: s.technical,
  code: `src/app${s.href}/page.tsx`,
  reads: [],
  writes: [],
  dependsOn: SCREEN_DEPENDS[s.href] ?? [],
  href: s.href,
}));

export const ALL_COMPONENTS: Component[] = [...COMPONENTS, ...SCREEN_COMPONENTS];
