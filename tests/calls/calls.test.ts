import { describe, expect, it } from "vitest";
import { buildImport, callStats, fillTemplate, guessMapping, normalizePhone, parseCsv, readXlsxSheet, scriptSteps, whenLabel, DEFAULT_SCRIPT } from "@/lib/calls";

describe("phone numbers", () => {
  it("turns Tanzanian formats into +255", () => {
    expect(normalizePhone("0754 123 456")).toBe("+255754123456");
    expect(normalizePhone("754123456")).toBe("+255754123456");
    expect(normalizePhone("255754123456")).toBe("+255754123456");
    expect(normalizePhone("+255 (754) 123-456")).toBe("+255754123456");
    expect(normalizePhone("00447700900123")).toBe("+447700900123");
    expect(normalizePhone("+44 7700 900123")).toBe("+447700900123");
  });
  it("refuses what isn't a number", () => {
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone("call me")).toBeNull();
    expect(normalizePhone("2.55754E+11")).toBeNull();
    expect(normalizePhone("12345")).toBeNull();
  });
});

describe("reading lists", () => {
  it("parses CSV with quotes, semicolons and CRLF", () => {
    expect(parseCsv('Name,Phone\r\n"Kibo, Ltd",0754 123 456\r\n"Say ""hi""",\r\n')).toEqual([["Name", "Phone"], ["Kibo, Ltd", "0754 123 456"], ['Say "hi"', ""]]);
    expect(parseCsv("Name;Phone\nA;0712000111")).toEqual([["Name", "Phone"], ["A", "0712000111"]]);
  });
  it("reads an xlsx sheet with shared and inline strings", () => {
    const shared = `<sst><si><t>Business name</t></si><si><t>Phone</t></si><si><r><t>Kibo </t></r><r><t>&amp; Co</t></r></si></sst>`;
    const sheet = `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
      <row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2" t="inlineStr"><is><t>x</t></is></c><c r="B2"><v>255754123456</v></c></row></sheetData></worksheet>`;
    expect(readXlsxSheet(sheet, shared)).toEqual([["Business name", "Phone"], ["Kibo & Co", "255754123456", "x"]]);
  });
  it("guesses the columns and builds the rows", () => {
    const header = ["Business name", "Owner", "Mobile", "E-mail", "Web", "Town", "Rating"];
    const m = guessMapping(header);
    expect(m).toEqual(["company", "contact_name", "phone", "email", "website", "city", "skip"]);
    expect(guessMapping(["Company", "Phone", "Street address", "City", "Country"])).toEqual(["company", "phone", "address", "city", "country"]);
    const rows = [
      ["Kibo", "Daniel", "0754 123 456", "INFO@kibo.example", "kibo.example", "Arusha", "4.5"],
      ["Kibo again", "", "+255754123456", "", "", "", ""],
      ["No phone", "", "", "", "", "", ""],
      ["Known", "", "0713 000 111", "bad email", "", "", ""],
    ];
    const r = buildImport(rows, m, new Set(["+255713000111"]));
    expect(r.rows.map((x) => x.company)).toEqual(["Kibo", "No phone"]); // file order, and the row without a phone is kept
    expect(r.rows[0]).toMatchObject({ company: "Kibo", phone: "+255754123456", email: "info@kibo.example", country: "Tanzania" });
    expect(r.rows[1]).toMatchObject({ phone: null, country: null });
    expect(r).toMatchObject({ noPhone: 1, duplicate: 1, known: 1, empty: 0 });
    expect(buildImport(rows, m, new Set(), { keepNoPhone: false })).toMatchObject({ noPhone: 0, empty: 1 });
  });
  it("finds the phone column by its values when the header says nothing", () => {
    expect(guessMapping(["Col A", "Col B"], [["x", "0754123456"], ["y", "0713000111"]])).toEqual(["skip", "phone"]);
  });
});

describe("scripts", () => {
  it("fills tags and splits the script into steps", () => {
    const steps = scriptSteps(fillTemplate(DEFAULT_SCRIPT, { company: "Kibo Safaris" }));
    expect(steps[0]).toEqual({ title: "Open", say: "Hello, good morning. Am I speaking with the owner of Kibo Safaris?\n(Wait for their answer.)" });
    expect(steps.map((s) => s.title)).toContain("Introduce the video");
    expect(fillTemplate("Hi {{first_name}}, {{agent_name}} here", { contact: null, agent: "Christina" })).toBe("Hi, Christina here");
    expect(fillTemplate("Hi {{first_name}}", { contact: "neema kileo" })).toBe("Hi Neema");
  });
});

describe("stats", () => {
  it("counts pick-ups by Tanzania hour and picks the best hour", () => {
    const at = (h: number, outcome: "no_answer" | "interested" | "callback") => ({ outcome, created_at: `2026-11-24T${String(h - 3).padStart(2, "0")}:10:00Z`, list_id: "l", contact_id: "c" });
    const logs = [at(9, "no_answer"), at(9, "no_answer"), at(9, "callback"), at(15, "interested"), at(15, "callback"), at(15, "no_answer"), at(16, "interested")];
    const s = callStats(logs, { from: 0 });
    expect(s.calls).toBe(7);
    expect(s.reached).toBe(4);
    expect(s.byHour.find((h) => h.hour === 9)).toMatchObject({ calls: 3, reached: 1 });
    expect(s.best?.hour).toBe(15); // 16:00 has only one call
  });
  it("labels times", () => {
    const now = Date.parse("2026-11-24T08:00:00Z");
    expect(whenLabel("2026-11-24T11:00:00Z", now)).toBe("Today 14:00");
    expect(whenLabel("2026-11-25T06:00:00Z", now)).toBe("Tomorrow 09:00");
    expect(whenLabel("2026-11-26T08:00:00Z", now)).toBe("Thu 26 Nov 11:00");
  });
});

describe("interested email", () => {
  it("attaches the case study", async () => {
    const { resendRequest } = await import("@/lib/followup-mail");
    const r = resendRequest({ fromEmail: "hi@sd.example", fromName: "Safari Digital", to: "a@b.example", subject: "s", body: "b", inquiryId: "i1", unsubscribeUrl: "https://u", idempotencyKey: "k", threadId: "<t>", kind: "cold_call", attachments: [{ filename: "Case study.pdf", path: "https://files.example/cs.pdf" }] });
    expect(r.body).toMatchObject({ attachments: [{ filename: "Case study.pdf", path: "https://files.example/cs.pdf" }] });
    expect("attachments" in resendRequest({ fromEmail: "a@b.c", fromName: "", to: "x@y.z", subject: "s", body: "b", inquiryId: "i", unsubscribeUrl: "u", idempotencyKey: "k", threadId: "t" }).body).toBe(false);
  });
});

describe("countries", () => {
  it("tidies country names and falls back to the calling code", async () => {
    const { cleanCountry, countryFromPhone, buildImport } = await import("@/lib/calls");
    expect(cleanCountry("TZ")).toBe("Tanzania");
    expect(cleanCountry("united states")).toBe("USA");
    expect(cleanCountry("KENYA")).toBe("Kenya");
    expect(cleanCountry("Côte d'Ivoire")).toBe("Côte d'Ivoire");
    expect(cleanCountry("  ")).toBeNull();
    expect(countryFromPhone("+254712000111")).toBe("Kenya");
    expect(countryFromPhone("+33612345678")).toBeNull();
    const r = buildImport([["Hotel", "+447700900123", "uk", "1 High St"]], ["company", "phone", "country", "address"], new Set());
    expect(r.rows[0]).toMatchObject({ country: "UK", address: "1 High St" });
  });
});

describe("free meeting times", () => {
  it("skips weekends, past times and meetings already booked", async () => {
    const { freeSlots } = await import("@/lib/calls");
    const now = Date.parse("2026-11-27T11:10:00Z"); // Friday 14:10 EAT
    const busy = [{ starts_at: "2026-11-30T07:00:00Z", duration_min: 60 }]; // Monday 10:00–11:00 EAT
    const days = freeSlots(busy, now, { days: 2 });
    expect(days.map((d) => d.label)).toEqual(["Today", "Mon 30 Nov"]);
    expect(days[0].times[0]).toBe("15:30"); // an hour from now, on the half hour
    expect(days[0].times.at(-1)).toBe("16:30");
    expect(days[1].times).toContain("09:30");
    expect(days[1].times).not.toContain("10:00");
    expect(days[1].times).not.toContain("10:30");
    expect(days[1].times).toContain("11:00");
  });
});

describe("the real export format", () => {
  it("reads Excel-quoted numbers and two numbers in one cell", async () => {
    const { parsePhones, buildImport, guessMapping, parseCsv } = await import("@/lib/calls");
    expect(parsePhones("'+255 784 778 194;' +255 752 918 477")).toEqual(["+255784778194", "+255752918477"]);
    const csv = "Company,Contact person,Phone,Country,Other countries,Email,Website,Other names (merged),Address,Tags\n" +
      "A Ltd,,'+255 754 270 595,Tanzania,,a@x.com,,,,\"start outreach\"\n" +
      "B Ltd,,'+255 784 778 194;' +255 752 918 477,Tanzania,,,,,Plot 9,\n" +
      "C Ltd,,,Tanzania,,c@x.com,https://c.example,,,\n";
    const [h, ...rows] = parseCsv(csv);
    const m = guessMapping(h, rows);
    expect(m.slice(0, 9)).toEqual(["company", "contact_name", "phone", "country", "skip", "email", "website", "skip", "address"]);
    const r = buildImport(rows, m, new Set());
    expect(r.rows.map((x) => [x.company, x.phone, x.other_phone])).toEqual([
      ["A Ltd", "+255754270595", null], ["B Ltd", "+255784778194", "+255 752 918 477"], ["C Ltd", null, null],
    ]);
  });
});

describe("video follow-up", () => {
  it("picks the next working day and labels it", async () => {
    const { nextWorkingDay, callbackLabel, mainScript, DEFAULT_SCRIPT, fillTemplate, VIDEO_WHATSAPP, videoWhatsapp } = await import("@/lib/calls");
    const fri = Date.parse("2026-12-11T10:00:00Z"); // Friday 13:00 EAT
    expect(nextWorkingDay(fri)).toBe("2026-12-14");
    const mon = Date.parse("2026-12-07T10:00:00Z");
    expect(nextWorkingDay(mon)).toBe("2026-12-08");
    expect(callbackLabel("2026-12-08", "09:00", mon)).toBe("tomorrow at 09:00");
    expect(callbackLabel("2026-12-14", "11:00", fri)).toBe("Mon 14 Dec at 11:00");
    expect(mainScript(null)).toBe(DEFAULT_SCRIPT);
    expect(mainScript("My own script")).toBe("My own script");
    const msg = fillTemplate(VIDEO_WHATSAPP, { contact: "Neema K", callbackTime: "tomorrow at 09:00" });
    expect(msg).toContain("Hi Neema, this is Christina");
    expect(msg).not.toContain("call you on");
    expect(msg.trim().endsWith("Our packages and prices are on the same page.")).toBe(true);
    expect(videoWhatsapp(null)).toBe(VIDEO_WHATSAPP);
  });
});

describe("video sent counts as picked up", () => {
  it("is reached in the stats, including calls logged before", async () => {
    const { callStats } = await import("@/lib/calls");
    const s = callStats([
      { outcome: "video_sent", created_at: "2026-12-07T07:00:00Z", list_id: "l", contact_id: "a" },
      { outcome: "no_answer", created_at: "2026-12-07T07:10:00Z", list_id: "l", contact_id: "b" },
    ], { from: 0 });
    expect(s.reached).toBe(1);
  });
});
