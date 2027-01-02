/** What the "How this works" panel of a screen says (ADR 0061). The texts are in src/lib/server/how.ts. */
export interface How {
  /** What is hard about this. */
  hard: string;
  /** How the app solves it. */
  solved: string;
  /** What shows that it works, with figures read from the data. */
  proof?: string;
  /** What does the same job in a larger company. */
  larger: string;
  /** Path in the repository. */
  code: string;
  /** File in docs/adr, without .md. */
  adr: string;
  /** Lets the visitor compare the levels of the definitions. */
  levels?: boolean;
}
