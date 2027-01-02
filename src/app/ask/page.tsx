import type { Metadata } from "next";
import { Suspense } from "react";
import { AgentChat } from "@/components/agent-chat";
import { PageHeader } from "@/components/ui";
import { howFor } from "@/lib/server/how";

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
      <PageHeader title="Ask a question about customers, orders or the goal" how={howFor("/ask")} />
      <Suspense>
        <AgentChat suggestions={SUGGESTIONS} />
      </Suspense>
    </div>
  );
}
