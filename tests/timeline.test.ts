import { describe, expect, it } from "vitest";
import type { EmailEvent, ShopOrder, SupportTicket, WebEvent } from "@/lib/data/types";
import { buildTimeline, campaignsWithOpens, splitVisits } from "@/lib/profile/timeline";

const web = (ts: string, event: WebEvent["event"], category: string | null = null, device: WebEvent["device"] = "mobile"): WebEvent => ({ event_id: ts, anonymous_id: "a", user_id: "SH-1", event, category, device, ts });
const mail = (type: EmailEvent["type"], ts: string, campaign_id = "CMP-SINT-26", subscriber_id = "ESP-1"): EmailEvent => ({ subscriber_id, campaign_id, type, ts });
const order = (x: Partial<ShopOrder> = {}): ShopOrder => ({ order_id: "ORD-1", shop_customer_id: "SH-1", order_date: "2026-10-07T09:59:59Z", channel: "web", store_id: null, category: "cooking", items: 2, total_eur: 100, discount_eur: 15, status: "fulfilled", ...x });
const ticket = (csat: number | null): SupportTicket => ({ ticket_id: "T-1", requester_id: "ZD-1", requester_name: "Jan Smit", requester_email: "jan@ziggo.nl", requester_phone: "0612345678", created_at: "2026-10-31T21:15:20Z", channel: "chat", category: "Product fault", status: "solved", csat, first_response_hours: 3.4 });
const emailsOnly = (emails: EmailEvent[]) => buildTimeline([], [], emails, [], undefined, campaignsWithOpens([...emails, mail("open", "2026-11-21T09:00:00Z", "CMP-SINT-26", "other")]));

describe("visits", () => {
  const morning = [web("2026-07-30T06:37:59Z", "page_view"), web("2026-07-30T06:41:09Z", "product_view", "sleep")];
  const later = [web("2026-07-30T10:09:00Z", "page_view"), web("2026-07-30T10:09:55Z", "product_view", "tents"), web("2026-07-30T10:11:46Z", "add_to_cart", "tents")];

  it("keeps two visits on one day apart, and two devices at one time", () => {
    expect(splitVisits([...later, ...morning]).map((v) => v.length)).toEqual([2, 3]);
    expect(splitVisits([morning[0], { ...morning[1], device: "desktop" }])).toHaveLength(2);
  });

  it("names the category and how far the visit got, and lists every step", () => {
    const [e] = buildTimeline([], [], [], later, undefined, new Set());
    expect(e.detail).toBe("mobile, browsed tents and shelters, added to basket");
    expect(e.steps).toEqual([
      { time: "10:09", label: "Opened the site" },
      { time: "10:09", label: "Viewed a product in Tents and shelters" },
      { time: "10:11", label: "Added to basket in Tents and shelters" },
    ]);
  });
});

describe("emails", () => {
  it("says how long after the send an email was opened", () => {
    const [e, ...rest] = emailsOnly([mail("sent", "2026-11-20T09:00:00Z"), mail("open", "2026-11-21T10:38:00Z")]);
    expect(rest).toEqual([]);
    expect(e.facts).toEqual([{ label: "Sent", value: "2026-11-20 09:00" }, { label: "Opened", value: "after 26 hours" }, { label: "Clicked", value: "no" }]);
  });

  it("shows an unopened email, but does not call it unopened when the campaign records no opens", () => {
    expect(emailsOnly([mail("sent", "2026-11-20T09:00:00Z")])[0].detail).toBe("Sinterklaas gift guide, not opened");
    const [untracked] = emailsOnly([mail("sent", "2026-03-30T09:00:00Z", "CMP-NL-SPRING-26")]);
    expect(untracked.detail).not.toMatch(/not opened|Preference/);
    expect(untracked.facts[0].value).toBe("not recorded for this campaign");
  });

  it("does not take another address's open for this one", () => {
    const events = emailsOnly([mail("sent", "2026-11-20T09:00:00Z"), mail("sent", "2026-11-20T09:00:00Z", "CMP-SINT-26", "ESP-2"), mail("open", "2026-11-21T09:00:00Z", "CMP-SINT-26", "ESP-2")]);
    expect(events.map((e) => e.type)).toEqual(["Open", "Sent"]);
  });
});

describe("orders, tickets and the whole list", () => {
  const facts = (e: { facts: { label: string; value: string }[] }) => Object.fromEntries(e.facts.map((f) => [f.label, f.value.replace(/\u00a0/g, " ")]));

  it("gives discount and store, and does not count a returned order as revenue", () => {
    expect(facts(buildTimeline([order()], [], [], [], undefined, new Set())[0])).toEqual({ Order: "ORD-1", Items: "2", Discount: "€ 15,00 (15%)", "After discount": "€ 85,00" });
    expect(facts(buildTimeline([order({ status: "returned" })], [], [], [], undefined, new Set())[0])["Counts as revenue"]).toBe("no, returned");
  });

  it("gives the response time, ignores impossible scores and carries nothing personal", () => {
    const [e] = buildTimeline([], [ticket(10)], [], [], undefined, new Set());
    expect(e.detail).toBe("Product fault by chat");
    expect(facts(e)).toMatchObject({ "First response": "after 3,4 hours", Satisfaction: "no valid score" });
    expect(JSON.stringify(e)).not.toMatch(/Jan|ziggo|0612/);
  });

  it("keeps every event, past the old limit of 30, and leaves out dates after today's data", () => {
    const orders = Array.from({ length: 45 }, (_, i) => order({ order_date: `2025-${String((i % 12) + 1).padStart(2, "0")}-10T10:00:00Z` }));
    expect(buildTimeline([...orders, order({ order_date: "2027-06-01T10:00:00Z" })], [], [], [], undefined, new Set())).toHaveLength(45);
  });
});
