import "server-only";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DataRow } from "../agent/types";
import type { EvalRun } from "../evals/runner";
import type { GoldenQuestion } from "../evals/golden";
import type { LinkageArtifact, Impact, PipelineOutput } from "../pipeline";
import type { Profile, ProfileLite } from "../profile/types";
import type { MonitorResult } from "../quality/monitor";
import type { WeeklyBrief } from "@/lib/strategy/brief";
import type { TreeArtifact } from "../strategy/tree";
import type { ImportReport } from "../dataset/run-import";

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
/** Source tables the strategy figures are computed from: every measure reads order facts. */
const STRATEGY_TABLES = ["shop_orders"];
/** Open incidents that make the strategy figures provisional. */
export const strategyIncidents = () => getMonitor().incidents.filter((i) => i.status === "open" && STRATEGY_TABLES.includes(i.table));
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

/** Imported datasets (issue #30, slice 2.0b), written by the pipeline or `npm run import` to data/artifacts/imports/<id>/. */
const importsDir = () => path.join(process.cwd(), "data", "artifacts", "imports");
export const listImports = (): string[] => (existsSync(importsDir()) ? readdirSync(importsDir()).filter((d) => existsSync(path.join(importsDir(), d, "report.json"))).sort() : []);
const importFile = <T,>(id: string, name: string): T | null => {
  if (!/^[a-z0-9_-]+$/i.test(id)) return null;
  const file = path.join(importsDir(), id, `${name}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null;
};
export const getImportReport = (id: string) => importFile<ImportReport>(id, "report");
export const getImportTree = (id: string) => importFile<TreeArtifact>(id, "strategy-tree");
