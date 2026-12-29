import { describe, expect, it } from "vitest";
import { delegate, listTasks, pick, pickArea, updateTask, type Ctx } from "@/lib/assistant-tasks";

type Row = Record<string, unknown>;
// Just enough of the Supabase client for these queries, kept in memory.
function fake(tables: Record<string, Row[]>) {
  let n = 0;
  return { from(name: string) {
    let rows = tables[name] ??= [], patch: Row | null = null, one = false;
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return q; },
      neq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] !== v); return q; },
      in: (k: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[k])); return q; },
      single: () => { one = true; return q; }, maybeSingle: () => { one = true; return q; },
      insert: (v: Row[]) => { rows = v.map((r) => ({ id: `t${++n}`, status: "todo", made: 0, ...r })); tables[name].push(...rows); return q; },
      update: (v: Row) => { patch = v; return q; },
      then: (ok: (r: unknown) => unknown) => { if (patch) rows.forEach((r) => Object.assign(r, patch)); return Promise.resolve(ok({ data: structuredClone(one ? rows[0] ?? null : rows), error: null })); },
    };
    return q;
  } };
}
const setup = () => {
  const tables: Record<string, Row[]> = { dev_tasks: [{ id: "auto", client_id: "nc", title: "Ad video", area: "content", assignee: "z", status: "todo", month: "2027-01-01", target: 1, priority: "normal", due_date: "2027-01-10" }], dev_task_events: [] };
  const c = {
    db: fake(tables), now: Date.parse("2027-01-05T08:00:00Z"),
    team: [{ id: "j", name: "James" }, { id: "z", name: "Zenaice" }, { id: "c", name: "Christine" }, { id: "l", name: "Lovro" }],
    clients: [{ id: "nc", name: "NC Safaris", internal: false, status: "active" }, { id: "g1", name: "Golden Dream Safaris", internal: false, status: "active" }, { id: "g2", name: "Golden Family Safaris", internal: false, status: "active" }, { id: "sd", name: "Safari Digital", internal: true, status: "active" }],
    owners: { dev: "j", content: "z", sales: "c", marketing: "l", design: "l" },
  } as unknown as Ctx;
  return { c, tables };
};

describe("names", () => {
  it("finds one person or client, and asks when it could be two", () => {
    const { c } = setup();
    expect(pick(c.clients, "nc", "client").id).toBe("nc");
    expect(pick(c.clients, "golden dream", "client").id).toBe("g1");
    expect(pick([{ id: "1", name: "Zenaïce M" }], "zenaice", "person").id).toBe("1");
    expect(() => pick(c.clients, "golden", "client")).toThrow(/More than one/);
    expect(() => pick(c.team, "Bob", "person")).toThrow(/No person/);
    expect(() => pick(c.team, "", "person")).toThrow();
  });
  it("knows the area from the person, unless they cover two", () => {
    const { c } = setup();
    expect(pickArea(c, undefined, c.team[1])).toBe("content");
    expect(() => pickArea(c, undefined, c.team[3])).toThrow(/Marketing and Design/);
  });
});

describe("delegating", () => {
  it("adds client and own tasks in one go", async () => {
    const { c, tables } = setup();
    const r = await delegate(c, [
      { title: "New reel", client: "NC", person: "zenaice", due: "2027-02-08", quantity: 2 },
      { title: "Call 20 leads", client: "Safari Digital", person: "Christine" },
      { title: "Fix footer", client: "golden dream", area: "dev" },
    ]);
    expect(r.added.map((t) => [t.client, t.person, t.area])).toEqual([["NC Safaris", "Zenaice", "content"], ["Safari Digital", "Christine", "sales"], ["Golden Dream Safaris", "James", "dev"]]);
    expect(tables.dev_tasks.slice(1).map((t) => t.month)).toEqual(["2027-02-01", null, "2027-01-01"]);
    expect(tables.dev_task_events).toHaveLength(3);
  });
  it("adds nothing when one name is unclear or a date is wrong", async () => {
    const { c, tables } = setup();
    await expect(delegate(c, [{ title: "A", client: "NC", person: "James" }, { title: "B", client: "golden", person: "James" }])).rejects.toThrow(/Nothing was added/);
    await expect(delegate(c, [{ title: "A", client: "NC", person: "James", due: "2027-02-31" }])).rejects.toThrow(/isn't a date/);
    expect(tables.dev_tasks).toHaveLength(1);
  });
  it("doesn't add what the monthly list already has", async () => {
    const { c, tables } = setup();
    const r = await delegate(c, [{ title: "ad video", client: "NC", person: "Zenaice" }]);
    expect(r.added).toEqual([]);
    expect(r.already_on_the_board?.[0].id).toBe("auto");
    expect(tables.dev_tasks).toHaveLength(1);
  });
  it("lists, reassigns and finishes", async () => {
    const { c, tables } = setup();
    expect((await listTasks(c, { person: "Zenaice" })).tasks).toHaveLength(1);
    const t = await updateTask(c, { id: "auto", person: "Lovro", due: "2027-01-08", status: "done", comment: "Good" });
    expect([t.person, t.due, t.status]).toEqual(["Lovro", "2027-01-08", "done"]);
    expect(tables.dev_task_events).toHaveLength(2);
    expect((await listTasks(c, {})).tasks).toHaveLength(0);
    await expect(updateTask(c, { id: "auto" })).rejects.toThrow(/what to change/);
  });
});
