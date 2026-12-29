import { describe, expect, it } from "vitest";
import { canFinish, deliverables, dueDate, progressOf, type Extra } from "@/lib/team-tasks";

const base = { account_status: "active", is_internal: false, marketing_package: null, seo_enabled: false, plan_reels: null, plan_posts: null } as const;
const keys = (d: { key: string; qty: number }[]) => d.map((x) => `${x.key}x${x.qty}`);

describe("what a client is due each month", () => {
  it("is one ad video, three statics and a landing page, plus the content plan", () => {
    expect(keys(deliverables({ ...base, marketing_package: "growth" }, "2027-01-01"))).toEqual(["ad_videox1", "staticsx3", "landing_pagex1"]);
    expect(keys(deliverables({ ...base, marketing_package: "scale", plan_reels: 6, plan_posts: 8 }, "2027-01-01")))
      .toEqual(["ad_videox1", "staticsx3", "landing_pagex1", "strategy_callx1", "reelsx6", "postsx8"]);
  });
  it("skips paused, invited, internal and not-yet-started clients", () => {
    const g = { ...base, marketing_package: "growth" } as const;
    expect(deliverables({ ...g, account_status: "paused" }, "2027-01-01")).toEqual([]);
    expect(deliverables({ ...g, account_status: "invited" }, "2027-01-01")).toEqual([]);
    expect(deliverables({ ...g, is_internal: true }, "2027-01-01")).toEqual([]);
    expect(deliverables(g, "2027-01-01", undefined, [], "2027-02-10")).toEqual([]);
    expect(deliverables(g, "2027-02-01", undefined, [], "2027-02-10")).toHaveLength(3);
  });
  it("SEO only inside the plan's months, backlinks only when they're paid for", () => {
    const plan = { start: "2027-01-01", months: [{ month_no: 1, title: "", price: 100, backlinks: 50 }, { month_no: 2, title: "", price: 100, backlinks: 0 }] };
    const c = { ...base, seo_enabled: true };
    expect(keys(deliverables(c, "2027-01-01", plan))).toEqual(["backlinksx1", "seo_logx1"]);
    expect(keys(deliverables(c, "2027-02-01", plan))).toEqual(["seo_logx1"]);
    expect(deliverables(c, "2027-03-01", plan)).toEqual([]);
  });
  it("adds extras", () => {
    const e: Extra = { id: "e1", client_id: "c", title: "New ad video", area: "design", qty: 2, due_day: 15 };
    expect(keys(deliverables(base, "2027-01-01", undefined, [e]))).toEqual(["extra:e1x2"]);
  });
  it("due day never leaves the month", () => {
    expect(dueDate("2027-02-01", 31)).toBe("2027-02-28");
    expect(dueDate("2028-02-01", 31)).toBe("2028-02-29");
    expect(dueDate("2027-12-01", 7)).toBe("2027-12-07");
  });
});

describe("progress and finishing", () => {
  it("counts reels from published content, everything when done", () => {
    expect(progressOf({ target: 6, made: 0, status: "todo", source_key: "reels" }, { reels: 3, posts: 9 })).toEqual({ made: 3, total: 6 });
    expect(progressOf({ target: 4, made: 1, status: "doing", source_key: "creatives" }, { reels: 3, posts: 9 })).toEqual({ made: 1, total: 4 });
    expect(progressOf({ target: 4, made: 1, status: "done" })).toEqual({ made: 4, total: 4 });
  });
  it("sales and marketing finish their own; the rest needs an admin", () => {
    expect(canFinish({ area: "sales", assignee: "me" }, "me", false)).toBe(true);
    expect(canFinish({ area: "sales", assignee: "other" }, "me", false)).toBe(false);
    expect(canFinish({ area: "content", assignee: "me" }, "me", false)).toBe(false);
    expect(canFinish({ assignee: "me" }, "me", false)).toBe(false);
    expect(canFinish({ area: "content", assignee: "x" }, "me", true)).toBe(true);
  });
});
