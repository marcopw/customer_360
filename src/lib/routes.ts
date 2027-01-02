/** The three short routes on the cover (ADR 0059). Each step is an ordinary link into the app; the route bar only says what to do there. */
import type { Role } from "./ontology/types";

export interface RouteStep {
  href: string;
  /** What to do on this screen. */
  text: string;
  /** The visitor gets to the next step from the screen itself, so the bar has no button for it. */
  byHand?: boolean;
}

export interface Route {
  id: string;
  title: string;
  blurb: string;
  /** The role the route is played in. Starting the route switches to it. */
  role: Role;
  steps: RouteStep[];
}

/** One person whose records carry two spellings of the name, in five systems. tests/routes.test.ts checks that the data still has it. */
export const ROUTE_PROFILE = "K-00652";

export const ROUTES: Route[] = [
  {
    id: "person",
    title: "Find one person in many records",
    blurb: "Judge a doubtful match, then open the customer it creates.",
    role: "steward",
    steps: [
      { href: `/resolution?profile=${ROUTE_PROFILE}`, text: "These five records carry two names. Would you say they are one person? Open a link between two records to see the evidence." },
      { href: `/customers/${ROUTE_PROFILE}`, text: "This is the customer those records make. Press How this works to see how good the matching is." },
    ],
  },
  {
    id: "ask",
    title: "Ask for something you may not see",
    blurb: "Ask refuses an email address, then answers on revenue and shows its working.",
    role: "analyst",
    steps: [
      { href: "/ask?q=What is the email address of K-00042?", text: "You are an analyst, so Ask says no and names the rule." },
      { href: "/ask?q=Which country spends the most?", text: "This one you may ask. Show reasoning trace has the steps, and How this works has the test score." },
    ],
  },
  {
    id: "june",
    title: "Decide whether June is safe",
    blurb: "From the goal, to an option, to the customers who get the campaign.",
    role: "marketer",
    steps: [
      { href: "/strategy", text: "The goal runs to the end of June. See how wide the forecast is and what needs attention." },
      { href: "/strategy/plan?view=options&country=Netherlands", text: "Pick an option that says Test first, give your reason and log it. Then open its customers.", byHand: true },
      { href: "/audiences", text: "These are the exact customers. Some are held out at random. Press How this works to see why." },
    ],
  },
];

/** Splits at the first question mark only: a question in the query ends with one too. */
const split = (href: string) => {
  const i = href.indexOf("?");
  return i < 0 ? [href, ""] : [href.slice(0, i), href.slice(i + 1)];
};

export const stepHref = (route: Route, step: number) => {
  const [path, query] = split(route.steps[step].href);
  const q = new URLSearchParams(query);
  q.set("route", route.id);
  return `${path}?${q}`;
};

/** The step this address belongs to, or null when the visitor has wandered off. */
export function stepAt(route: Route, path: string, query: URLSearchParams): number | null {
  const score = route.steps.map((s) => {
    const [p, q] = split(s.href);
    if (p !== path) return 0;
    return 1 + [...new URLSearchParams(q)].filter(([k, v]) => query.get(k) === v).length;
  });
  const best = Math.max(...score);
  return best === 0 ? null : score.indexOf(best);
}
