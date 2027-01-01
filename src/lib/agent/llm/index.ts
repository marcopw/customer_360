/**
 * Provider registry. Adding OpenAI or another vendor is one adapter file that implements
 * Provider.loop with that vendor's official SDK; nothing else in the agent changes.
 */
import { anthropicProvider } from "./anthropic";
import { mistralProvider } from "./mistral";
import type { Provider } from "./shared";

export const PROVIDERS: Provider[] = [anthropicProvider, mistralProvider];
export const providerById = (id: string) => PROVIDERS.find((p) => p.id === id) ?? null;
export { metered, MODEL_TIME_MS, type Meter } from "./meter";
export { answerWithProvider, CAPS } from "./shared";
