// Temporary: reads the model calls of the test questions of 17:36 to 17:43 UTC from Langfuse. Free, no model.
const auth = `Basic ${Buffer.from(`${process.env.LANGFUSE_PUBLIC_KEY}:${process.env.LANGFUSE_SECRET_KEY}`).toString("base64")}`;
const base = "https://cloud.langfuse.com/api/public";
const t = "fromStartTime=2027-01-01T17:36:55.000Z&toStartTime=2027-01-01T17:42:30.000Z";
for (const u of [`${base}/v2/observations?${t}&limit=100&fields=core,basic,usage,io`, `${base}/observations?${t}&limit=100`]) {
  const res = await fetch(u, { headers: { Authorization: auth } });
  if (!res.ok) { console.log(u.split("?")[0], res.status, (await res.text()).slice(0, 200)); continue; }
  const { data } = await res.json();
  const byTrace = Map.groupBy(data, (o) => o.traceId);
  const rows = [...byTrace.values()].map((os) => os.sort((a, b) => a.startTime.localeCompare(b.startTime)));
  for (const os of rows.sort((a, b) => a[0].startTime.localeCompare(b[0].startTime))) {
    for (const o of os) console.log("OBS", JSON.stringify({ n: o.name, s: o.startTime, e: o.endTime, u: o.usageDetails, i: o.input, r: o.name === "ask" ? (typeof o.output === "string" ? o.output : JSON.stringify(o.output))?.slice(0, 1500) : undefined }));
  }
  break;
}
