/**
 * Short replies to a question that was not answered (ADR 0036). Used by the browser and the server.
 */

const GO_AHEAD = /^(?:(?:yes|yeah|yep|yup|ja|ok|okay|sure|please|go ahead|go for it|do it|do that|run it|fetch it|show me|of course|absolutely)(?:\s+|$))+$/;

/** "Yes", "ok please", "go ahead": agrees to something and asks nothing by itself. */
export const isGoAhead = (text: string): boolean => GO_AHEAD.test(text.toLowerCase().replace(/[^\p{L}\s]/gu, " ").replace(/\s+/g, " ").trim());

/** The question a go-ahead refers to: the latest real question, when the last turn went unanswered. */
export function pendingQuestion(turns: { question: string; status?: string }[]): string | undefined {
  if (turns[turns.length - 1]?.status !== "abstained") return undefined;
  return [...turns].reverse().find((t) => !isGoAhead(t.question))?.question;
}

/** The model offers to run something instead of running it. */
export const offersInsteadOfRunning = (text: string): boolean => /\b(?:would you like|do you want|shall i|should i|want me to|if you(?:'d| would) like|let me know if|you can run)\b/i.test(text.replace(/’/g, "'"));
