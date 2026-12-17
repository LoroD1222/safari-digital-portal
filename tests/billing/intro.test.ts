import { describe, expect, it } from "vitest";
import { introDiscount, introMonth } from "@/lib/types";
import { monthlyAmount } from "@/lib/payments-calendar";

describe("first-months discount", () => {
  it("counts months 1–3 from the start month", () => {
    expect(introMonth("2027-01-15", "2027-01-01")).toBe(1);
    expect(introMonth("2027-01-15", "2027-03-01")).toBe(3);
    expect(introMonth("2027-01-15", "2027-04-01")).toBeNull();
    expect(introMonth("2026-12-01", "2027-02-01")).toBe(3);
    expect(introMonth("2027-02-01", "2027-01-01")).toBeNull();
  });
  it("uses the intro discount instead of the regular one", () => {
    const intro = [{ type: "percent" as const, value: 50 }, { type: "amount" as const, value: 100 }, { type: "percent" as const, value: 0 }];
    expect(introDiscount(intro, "2027-01-01", "2027-02-01")).toEqual({ month: 2, type: "amount", value: 100 });
    const c = { id: "x", name: "x", marketing_package: "growth" as const, account_status: "active", billing_start: "2027-01-01", discount_type: "percent" as const, discount_value: 10, intro_discounts: intro };
    expect(monthlyAmount(c, undefined, "2027-01-01")).toBe(220); // 440 − 50%
    expect(monthlyAmount(c, undefined, "2027-02-01")).toBe(340); // 440 − $100
    expect(monthlyAmount(c, undefined, "2027-03-01")).toBe(396); // month 3 empty → regular 10%
    expect(monthlyAmount(c, undefined, "2027-04-01")).toBe(396);
  });
});
