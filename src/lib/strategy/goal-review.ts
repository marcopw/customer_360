/**
 * Accepting a gap (ADR 0056). When the forecast puts the goal at risk or off track, someone decides: pull a
 * lever, change the goal, or accept the gap with a reason. An acceptance holds for one model version, one day
 * of data and one status, so new data or a new goal asks again. Kept in this browser, like the decision log.
 */
import type { Role } from "../ontology/types";
import { APPROVER_ROLES, type KeyValue } from "./drafts";
import type { ForecastStatus } from "./forecast";

export const GOAL_REVIEWS_KEY = "c360.goal-reviews.v1";

export interface GoalReview {
  modelId: string;
  asOf: string;
  status: ForecastStatus;
  forecast: number;
  target: number;
  reason: string;
  by: Role;
  at: string;
}

const isReview = (r: GoalReview) => !!r && [r.modelId, r.asOf, r.status, r.reason, r.by, r.at].every((v) => typeof v === "string" && v !== "") && [r.forecast, r.target].every(Number.isFinite);

export function loadReviews(kv: KeyValue): GoalReview[] {
  try {
    const all = JSON.parse(kv.getItem(GOAL_REVIEWS_KEY) ?? "[]");
    return Array.isArray(all) ? all.filter(isReview) : [];
  } catch {
    return [];
  }
}

export function acceptGap(kv: KeyValue, review: Omit<GoalReview, "at">, at = new Date().toISOString()): { reviews: GoalReview[]; error?: string } {
  const reviews = loadReviews(kv);
  if (!APPROVER_ROLES.includes(review.by)) return { reviews, error: `Only a ${APPROVER_ROLES.join(" or ")} can accept a gap` };
  if (!review.reason.trim()) return { reviews, error: "Give a reason" };
  const next = [...reviews, { ...review, reason: review.reason.trim(), at }].slice(-100);
  kv.setItem(GOAL_REVIEWS_KEY, JSON.stringify(next));
  return { reviews: next };
}

export const reviewFor = (reviews: GoalReview[], now: Pick<GoalReview, "modelId" | "asOf" | "status">) => reviews.findLast((r) => r.modelId === now.modelId && r.asOf === now.asOf && r.status === now.status);
