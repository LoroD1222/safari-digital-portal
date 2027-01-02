import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/inquiries/route";

const { afterCallbacks, insert, sendInquiryEvent, emailNewInquiry, sendAutoReply } = vi.hoisted(() => ({
  afterCallbacks: [] as Array<() => unknown>,
  insert: vi.fn(),
  sendInquiryEvent: vi.fn(),
  emailNewInquiry: vi.fn(),
  sendAutoReply: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/server")>(),
  after: (callback: () => unknown) => afterCallbacks.push(callback),
}));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/meta-events", () => ({ sendInquiryEvent }));
vi.mock("@/lib/client-emails", () => ({ emailNewInquiry }));
vi.mock("@/lib/followups", () => ({ sendAutoReply }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => table === "clients" ? {
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "client-1" } }) }) }),
    } : { insert },
  }),
}));

const eventId = "c2cb34f5-9869-4341-97f4-c946f565c31a";

function send(websiteEventId?: string, serverKey = true) {
  return POST(new NextRequest("https://portal.example.com/api/inquiries", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(serverKey && { "X-Portal-Key": "test-key" }) },
    body: JSON.stringify({
      name: "Test Traveller",
      email: "traveller@example.com",
      website_meta_event_id: websiteEventId,
      ...(!serverKey && { key: "test-key" }),
    }),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  afterCallbacks.length = 0;
  insert.mockReturnValue({ select: () => ({ single: async () => ({ data: { id: "inquiry-1" } }) }) });
});

describe("website enquiries and Meta Lead events", () => {
  it("saves a proxied enquiry without counting its existing website Lead again", async () => {
    expect((await send(eventId)).status).toBe(200);
    expect(insert).toHaveBeenCalledOnce();
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ client_id: "client-1", channel: "website_form" }));
    await Promise.all(afterCallbacks.map((callback) => callback()));
    expect(emailNewInquiry).toHaveBeenCalledWith("inquiry-1");
    expect(sendAutoReply).toHaveBeenCalledWith("inquiry-1");
    expect(sendInquiryEvent).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, true],
    ["malformed", true],
    [eventId, false],
  ])("keeps existing portal Lead tracking for event ID %s with a server key %s", async (id, serverKey) => {
    expect((await send(id, serverKey)).status).toBe(200);
    await Promise.all(afterCallbacks.map((callback) => callback()));
    expect(sendInquiryEvent).toHaveBeenCalledOnce();
    expect(sendInquiryEvent.mock.calls[0]?.slice(0, 2)).toEqual(["inquiry-1", "Lead"]);
  });
});
