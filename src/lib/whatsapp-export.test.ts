import { describe, expect, it } from "vitest";
import { parseWhatsAppExport } from "./whatsapp-export";

describe("WhatsApp exported chat parser", () => {
  it("keeps Android participants, multiline content, and message order", () => {
    const result = parseWhatsAppExport(
      "04/12/2026, 17:00 - Alice: Please send the revised scope\nby Monday.\n04/12/2026, 17:02 - Bob: Agreed",
      "day-first",
    );
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ ordinal: 0, sender: "Alice", body: "Please send the revised scope\nby Monday." });
    expect(result[1]).toMatchObject({ ordinal: 1, sender: "Bob", body: "Agreed" });
  });

  it("parses iPhone time and US month-first dates", () => {
    const result = parseWhatsAppExport("[12/04/26, 5:03:10 PM] Client: Meeting tomorrow", "month-first");
    expect(result[0].sender).toBe("Client");
    expect(new Date(result[0].sent_at).getMonth()).toBe(11);
    expect(new Date(result[0].sent_at).getHours()).toBe(17);
  });

  it("rejects invalid dates and non-export input instead of silently omitting evidence", () => {
    expect(() => parseWhatsAppExport("31/02/2026, 17:00 - Alice: Hello", "day-first")).toThrow(/date/);
    expect(() => parseWhatsAppExport("ordinary notes", "day-first")).toThrow(/WhatsApp/);
  });
});
