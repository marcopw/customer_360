"use client";

import { SERIES, SimpleBars } from "../charts";

export function EvalClimb({ data }: { data: { label: string; value: number }[] }) {
  return <SimpleBars data={data} height={220} fmt={(v) => `${Math.round(v * 100)}%`} name="Questions answered correctly" colorFor={(_, i) => [SERIES[0], SERIES[1], SERIES[2]][i] ?? SERIES[2]} />;
}
