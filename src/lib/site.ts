/** The public repository: the menu link, and where requirement proposals go (a prefilled GitHub issue, so the site itself stores nothing). */
export const REPO_URL = "https://github.com/marcopw/customer_360";

export function requirementIssueUrl(input: { question: string; ontology: string; engine: string; reason: string; missing: string[] }): string {
  const body = [
    "### Question that was not answered",
    input.question,
    "",
    "### Why the agent abstained",
    input.reason,
    "",
    `Missing: ${input.missing.length ? input.missing.join(", ") : "not stated"}`,
    `Ontology: ${input.ontology} · engine: ${input.engine}`,
    "",
    "### Proposed requirement",
    "<!-- What should this term, metric or operator mean? Who agrees on the definition? Please don't include personal data. -->",
    "",
  ].join("\n");
  const params = new URLSearchParams({ title: `Requirement: ${input.question.slice(0, 80)}`, body, labels: "requirement" });
  return `${REPO_URL}/issues/new?${params.toString()}`;
}
