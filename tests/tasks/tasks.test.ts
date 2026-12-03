import { describe, expect, it } from "vitest";
import { avgRounds, dayLabel, initials, isOverdue, linksText, parseLinks } from "@/lib/dev-tasks";

describe("dev tasks helpers", () => {
  it("reads links one per line", () => {
    const l = parseLinks("Staging https://asanja-staging.vercel.app\nhttps://www.figma.com/design/abc\nnot a link\nBrief: https://docs.example/brief");
    expect(l).toEqual([
      { label: "Staging", url: "https://asanja-staging.vercel.app" },
      { label: "figma.com", url: "https://www.figma.com/design/abc" },
      { label: "Brief", url: "https://docs.example/brief" },
    ]);
    expect(parseLinks(linksText(l))).toEqual(l);
  });
  it("labels days and overdue in Tanzania time", () => {
    const now = Date.parse("2026-12-03T22:30:00Z"); // 01:30 on Fri 4 Dec in Dar es Salaam
    expect(dayLabel("2026-12-04", now)).toBe("Today");
    expect(dayLabel("2026-12-03", now)).toBe("Yesterday");
    expect(dayLabel("2026-12-08", now)).toBe("Tue 8 Dec");
    expect(dayLabel(null, now)).toBe("No date");
    expect(isOverdue({ due_date: "2026-12-03", status: "doing" }, now)).toBe(true);
    expect(isOverdue({ due_date: "2026-12-03", status: "done" }, now)).toBe(false);
  });
  it("averages review rounds of finished tasks", () => {
    expect(avgRounds([{ status: "done", round: 1 }, { status: "done", round: 3 }, { status: "doing", round: 5 }])).toBe(2);
    expect(avgRounds([])).toBeNull();
    expect(initials("Rodriss James")).toBe("RJ");
  });
});
