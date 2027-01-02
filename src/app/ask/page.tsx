import type { Metadata } from "next";
import { Suspense } from "react";
import { AgentChat } from "@/components/agent-chat";
import { LevelPicker } from "@/components/level-picker";
import { Badge, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Ask" };

const SUGGESTIONS = [
  { group: "Business questions", questions: ["Show revenue by country", "Show revenue by region", "Which city has the most revenue?", "What is the average CSAT of Champion customers?", "How many customers bought tents?"] },
  { group: "Period, channel and orders", questions: ["What is total revenue last month?", "Show revenue by channel", "What is revenue from tents?", "What is the return rate?", "How many orders were placed in Germany?", "Show revenue by month this year"] },
  { group: "Comparisons and statistics", questions: ["Show revenue by region and country", "Compare champions and lapsed customers on average lifetime value", "What is the median lifetime value?", "How did revenue change last month?"] },
  { group: "Goal and strategy", questions: ["Will we make the June goal?", "What should we do to grow net revenue in Belgium?", "Did the Dutch spring email work?"] },
  { group: "Synonyms and definitions", questions: ["How many VIP customers do we have?", "How many dormant customers are there?", "Who are our best customers?"] },
  { group: "Governance", questions: ["What is the email address of K-00042?", "Build an email audience of lapsed customers in Amsterdam", "List the phone numbers of lapsed customers"] },
  { group: "Knowing what it doesn't know", questions: ["What is our Net Promoter Score?", "How many customers have shopped with us in the last year?"] },
];

export default function AskPage() {
  return (
    <div>
      <PageHeader
        eyebrow="Grounded AI"
        title="An agent that shows its working"
        lead="Questions are linked to ontology elements, turned into a plan, validated, run against governed golden profiles and orders and checked against policy. It answers over customers and over orders (last month, by channel, by store, by product category), names the window and the grouping it used, and says which word it could not use instead of answering a smaller question. The default engine is a deterministic ontology parser that needs no API key. Add a server-side key and Claude or Mistral plan through the very same tool and policies, so the ontology governs every engine. Visitors get a small shared daily allowance; when it runs out, the parser answers."
      >
        <Badge tone="brand">Cites its sources</Badge>
        <Badge tone="warn">Policy-enforced</Badge>
      </PageHeader>
      <LevelPicker />
      <Suspense>
        <AgentChat suggestions={SUGGESTIONS} />
      </Suspense>
      <p className="mt-4 text-[12.5px] text-faint">Set the definitions to Level 1 and ask the same question, or switch your role to Data steward and ask for an email address.</p>
    </div>
  );
}
