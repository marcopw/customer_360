/**
 * The next best action catalogue. Deterministic rules, evaluated top to bottom: the first rule
 * whose condition holds wins. Each profile records which rule fired and the inputs it used, so a
 * marketer can see why an action was proposed.
 */
export const NBA_RULES: { id: string; label: string; when: string }[] = [
  { id: "R1", label: "Service recovery", when: "Open support ticket and a low satisfaction score (any segment)" },
  { id: "R2", label: "Champion reward", when: "Segment is Champion" },
  { id: "R3", label: "Loyalty upgrade", when: "Segment is Loyal and the customer is a loyalty member" },
  { id: "R4", label: "Loyalty invite", when: "Segment is Loyal without a loyalty card" },
  { id: "R5", label: "High-value win-back", when: "Segment is At risk and lifetime value is in the top 10%" },
  { id: "R6", label: "Content win-back", when: "Segment is At risk, lifetime value below the top 10%" },
  { id: "R7", label: "Reactivation", when: "Segment is Lapsed" },
  { id: "R8", label: "Onboarding", when: "Segment is New" },
  { id: "R9", label: "Abandoned basket", when: "Segment is Prospect with basket adds" },
  { id: "R10", label: "Welcome offer", when: "Segment is Prospect without basket adds" },
  { id: "R11", label: "Cross-sell", when: "Any other buyer (Promising)" },
];
