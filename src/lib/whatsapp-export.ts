export type WhatsAppDateOrder = "day-first" | "month-first";
export type WhatsAppExportMessage = {
  ordinal: number;
  sent_at: string;
  sender: string;
  body: string;
};

const androidHeader = /^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?\s*[-–]\s*(.*)$/u;
const iosHeader = /^\[(\d{1,2})[/.](\d{1,2})[/.](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?\]\s*(.*)$/u;

function parseLocalDate(parts: RegExpMatchArray, order: WhatsAppDateOrder) {
  const first = Number(parts[1]);
  const second = Number(parts[2]);
  const yearPart = Number(parts[3]);
  const year = yearPart < 100 ? yearPart >= 70 ? 1900 + yearPart : 2000 + yearPart : yearPart;
  const day = order === "day-first" ? first : second;
  const month = order === "day-first" ? second : first;
  let hour = Number(parts[4]);
  const minute = Number(parts[5]);
  const secondValue = Number(parts[6] ?? 0);
  const meridiem = parts[7]?.toUpperCase();
  if (meridiem && (hour < 1 || hour > 12)) return null;
  if (meridiem) hour = hour % 12 + (meridiem === "PM" ? 12 : 0);
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31
      || hour > 23 || minute > 59 || secondValue > 59) return null;
  const date = new Date(year, month - 1, day, hour, minute, secondValue);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date.toISOString();
}

/** Parses WhatsApp's exported text. Times use the importing device's local timezone. */
export function parseWhatsAppExport(raw: string, order: WhatsAppDateOrder): WhatsAppExportMessage[] {
  const text = raw.replace(/^\uFEFF/u, "").replace(/[\u200e\u200f]/gu, "").replace(/\u202f/gu, " ");
  if (new TextEncoder().encode(text).byteLength > 5_000_000) throw new Error("The export is larger than 5 MB.");
  const messages: WhatsAppExportMessage[] = [];
  for (const line of text.split(/\r?\n/u)) {
    if (!line && messages.length === 0) continue;
    const parts = line.match(androidHeader) ?? line.match(iosHeader);
    if (parts) {
      const sentAt = parseLocalDate(parts, order);
      if (!sentAt) throw new Error("A message date could not be read. Try the other date format.");
      const content = parts[8] ?? "";
      const separator = content.indexOf(": ");
      const sender = separator > 0 ? content.slice(0, separator).trim() : "System";
      const body = separator > 0 ? content.slice(separator + 2).trim() : content.trim();
      if (!body || !sender || sender.length > 100) throw new Error("A message or participant name is invalid in this export.");
      messages.push({ ordinal: messages.length, sent_at: sentAt, sender, body });
      if (messages.length > 10_000) throw new Error("This export has more than 10,000 messages. Split it into smaller files.");
    } else if (messages.length > 0) {
      messages[messages.length - 1].body += `\n${line}`;
    } else if (line.trim()) {
      throw new Error("This does not look like a WhatsApp chat export. Select its .txt file.");
    }
  }
  if (!messages.length) throw new Error("No messages were found in this chat export.");
  if (messages.some((message) => !message.body.trim() || message.body.length > 5000)) {
    throw new Error("A message is longer than the 5,000 character import limit.");
  }
  return messages;
}

export async function sha256Text(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
