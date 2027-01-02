import type { Metadata } from "next";
import { Today } from "@/components/today";
import { getStrategyTree, getWeeklyBrief, strategyIncidents } from "@/lib/server/artifacts";
import { DEFAULT_STRATEGY } from "@/lib/strategy/versions";
import { howFor } from "@/lib/server/how";

export const metadata: Metadata = { title: "Today" };

export default function TodayPage() {
  const { goal, asOf, levers, countries } = getStrategyTree();
  return <Today shipped={{ goal, asOf, levers, countries }} model={DEFAULT_STRATEGY} brief={getWeeklyBrief()} incidents={strategyIncidents()} how={howFor("/today")} />;
}
