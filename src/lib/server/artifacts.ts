import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { DataRow } from "../agent/types";
import type { EvalRun } from "../evals/runner";
import type { GoldenQuestion } from "../evals/golden";
import type { LinkageArtifact, Impact, PipelineOutput } from "../pipeline";
import type { Profile, ProfileLite } from "../profile/types";
import type { MonitorResult } from "../quality/monitor";
import type { WeeklyBrief } from "@/lib/strategy/brief";
import type { TreeArtifact } from "../strategy/tree";

const cache = new Map<string, unknown>();

function load<T>(name: string): T {
  if (!cache.has(name)) {
    const file = path.join(process.cwd(), "data", "artifacts", `${name}.json`);
    try {
      cache.set(name, JSON.parse(readFileSync(file, "utf8")));
    } catch {
      throw new Error(`Missing artifact ${name}.json. Start the app with "npm run dev" (it generates the data) or run "npm run pipeline".`);
    }
  }
  return cache.get(name) as T;
}

export const getMeta = () => load<PipelineOutput["meta"]>("meta");
export const getQuality = () => load<PipelineOutput["quality"]>("quality");
export const getMonitor = () => load<MonitorResult>("monitor");
export const getLinkage = () => load<LinkageArtifact>("linkage");
export const getProfiles = () => load<Profile[]>("profiles");
export const getLite = () => load<ProfileLite[]>("lite");
export const getRows = () => getLite() as unknown as DataRow[];
export const getImpact = () => load<Impact>("impact");
export const getSamples = () => load<PipelineOutput["samples"]>("samples");
export const getGolden = () => load<GoldenQuestion[]>("golden");
export const getEvalRuns = () => load<EvalRun[]>("evals");
export const getWeeklyBrief = () => load<WeeklyBrief>("weekly-brief");
export const getStrategyTree = () => load<TreeArtifact>("strategy-tree");

let profileIndex: Map<string, Profile> | null = null;
export function getProfile(id: string): Profile | undefined {
  if (!profileIndex) profileIndex = new Map(getProfiles().map((p) => [p.id, p]));
  return profileIndex.get(id);
}
export function getProfileMap(): Map<string, Profile> {
  getProfile("");
  return profileIndex!;
}
