import { createHash, timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { teamPeople } from "@/lib/team";
import { delegate, listTasks, Unclear, updateTask, type Ctx } from "@/lib/assistant-tasks";
import type { Area } from "@/lib/team-tasks";

// The connection Claude uses to hand out tasks from a chat. Only with PORTAL_MCP_KEY.
export const maxDuration = 30;

const hash = (s: string) => createHash("sha256").update(s).digest();
function allowed(req: Request) {
  const key = process.env.PORTAL_MCP_KEY;
  if (!key || key.length < 32) return false; // off until a long key is set
  const sent = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  return timingSafeEqual(hash(sent), hash(key));
}

async function context(): Promise<Ctx> {
  const db = createAdminClient();
  const [team, clients, areas] = await Promise.all([teamPeople(), db.from("clients").select("id, name, is_internal, account_status").order("name"), db.from("team_areas").select("area, owner")]);
  const error = clients.error ?? areas.error;
  if (error) throw new Error(error.message);
  return {
    db, now: Date.now(), team,
    clients: (clients.data ?? []).map((c) => ({ id: c.id as string, name: c.is_internal ? "Safari Digital" : (c.name as string), internal: !!c.is_internal, status: c.account_status as string })),
    owners: Object.fromEntries((areas.data ?? []).map((a) => [a.area as Area, a.owner as string | null])),
  };
}

async function reply(fn: (c: Ctx) => Promise<unknown>, changes = false) {
  try {
    const out = await fn(await context());
    if (changes) for (const a of ["/admin", "/dev", "/portal"]) { revalidatePath(`${a}/tasks`); revalidatePath(`${a}/due`); }
    return { content: [{ type: "text" as const, text: JSON.stringify(out) }] };
  } catch (e) {
    if (!(e instanceof Unclear)) console.error("mcp", e);
    return { isError: true, content: [{ type: "text" as const, text: e instanceof Unclear ? e.message : "The portal couldn't do that. Check that 0049_team_tasks.sql has run in Supabase." }] };
  }
}

const area = z.enum(["dev", "sales", "content", "marketing", "design"]);
const date = z.string().describe("YYYY-MM-DD, Tanzania time");

function server() {
  const s = new McpServer({ name: "safari-digital-portal", version: "1.0.0" }, {
    instructions: "Safari Digital's team tasks. Before handing out client work, check list_tasks: every marketing client already gets an ad video, static ads and a landing page each month, so change that task instead of adding another. For Safari Digital's own work use the client \"Safari Digital\". If a name is unclear, ask.",
  });
  s.registerTool("team_and_clients", { title: "Team and clients", description: "Who is on the team, which areas they own, and the client names.", annotations: { readOnlyHint: true, openWorldHint: false } },
    () => reply(async (c) => ({
      team: c.team.map((p) => ({ name: p.name, owns: Object.entries(c.owners).filter(([, o]) => o === p.id).map(([a]) => a) })),
      clients: c.clients.map((x) => ({ name: x.name, status: x.status })),
    })));
  s.registerTool("list_tasks", {
    title: "List tasks", description: "Tasks on the board, open ones unless include_done. Filter by client, person, area or month.",
    inputSchema: { client: z.string().optional(), person: z.string().optional(), area: area.optional(), month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).optional().describe("YYYY-MM: what clients are due that month"), include_done: z.boolean().optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, (v) => reply((c) => listTasks(c, v)));
  s.registerTool("delegate_tasks", {
    title: "Delegate tasks", description: "Add one or more tasks and give each to a person. Without a person it goes to the area's owner. Without an area it uses the area the person owns. If any name is unclear, nothing is added.",
    inputSchema: { tasks: z.array(z.object({
      title: z.string().trim().min(1).max(200), client: z.string(), person: z.string().optional(), area: area.optional(), due: date.optional(),
      quantity: z.number().int().min(1).max(200).optional(), details: z.string().max(10000).optional(), urgent: z.boolean().optional(),
    })).min(1).max(50) },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, (v) => reply((c) => delegate(c, v.tasks), true));
  s.registerTool("update_task", {
    title: "Update a task", description: "Give a task to someone else, move its date, change its status, mark it urgent, or add a comment. Get the id from list_tasks.",
    inputSchema: { id: z.uuid(), person: z.string().optional(), due: date.optional(), status: z.enum(["todo", "doing", "done"]).optional(), urgent: z.boolean().optional(), title: z.string().max(200).optional(), details: z.string().max(10000).optional(), comment: z.string().max(5000).optional() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, (v) => reply((c) => updateTask(c, v), true));
  return s;
}

export async function POST(req: Request) {
  if (!allowed(req)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server().connect(transport);
  return transport.handleRequest(req);
}
// No streams or sessions to open or close.
export const GET = (req: Request) => Response.json({ error: allowed(req) ? "Use POST." : "Not allowed." }, { status: allowed(req) ? 405 : 401 });
