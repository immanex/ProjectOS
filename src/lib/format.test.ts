import { describe, expect, it } from "vitest";
import { count, dayHeading, daysFromNow, eventTime, fileSize, nearbyDate, timeAgo } from "./format";

const now = new Date(2026, 2, 10, 14, 0); // Tuesday 10 March 2026, 14:00 local time
const at = (day: number, hour = 9, minute = 0) => new Date(2026, 2, day, hour, minute).toISOString();

describe("timeAgo", () => {
  it.each([
    [new Date(2026, 2, 10, 13, 59, 40).toISOString(), "just now"],
    [at(10, 13, 55), "5 minutes ago"],
    [at(10, 11), "3 hours ago"],
    [at(9, 23), "yesterday"],
    [at(7), "3 days ago"],
    [at(1), "1 Mar"],
    [new Date(2025, 10, 4).toISOString(), "4 Nov 2025"],
  ])("%s reads as %s", (value, expected) => expect(timeAgo(value, now, "en-GB")).toBe(expected));

  it("treats just after midnight as today, not yesterday", () => {
    expect(timeAgo(at(10, 0, 1), new Date(2026, 2, 10, 0, 20), "en-GB")).toBe("19 minutes ago");
  });
});

describe("deadlines", () => {
  it.each([
    ["2026-03-10", 0, "today"],
    ["2026-03-11", 1, "tomorrow"],
    ["2026-03-09", -1, "yesterday"],
    ["2026-03-13", 3, "Friday"],
    ["2026-03-17", 7, "17 Mar"],
    ["2026-03-05", -5, "5 Mar"],
  ])("%s is %i days away and reads as %s", (value, days, expected) => {
    expect(daysFromNow(value, now)).toBe(days);
    expect(nearbyDate(value, now, "en-GB")).toBe(expected);
  });
});

describe("dayHeading", () => {
  it.each([
    [at(10, 8), "Today"],
    [at(9, 23), "Yesterday"],
    [at(6), "Friday 6 March"],
    [new Date(2025, 11, 30).toISOString(), "Tuesday, 30 December 2025"],
  ])("%s is headed %s", (value, expected) => expect(dayHeading(value, now, "en-GB")).toBe(expected));
});

describe("eventTime", () => {
  it("gives one day and both times", () => {
    expect(eventTime(at(13, 15), at(13, 15, 30), "en-GB")).toBe("Friday 13 March, 15:00 to 15:30");
  });
  it("names both days when an event runs past midnight", () => {
    expect(eventTime(at(13, 22), at(14, 1), "en-GB")).toBe("Friday 13 March, 22:00 to Saturday 14 March, 01:00");
  });
  it("understands all-day events, whose end date is the day after", () => {
    expect(eventTime("2026-03-13", "2026-03-14", "en-GB")).toBe("Friday 13 March, all day");
    expect(eventTime("2026-03-13", "2026-03-16", "en-GB")).toBe("Friday 13 March to Sunday 15 March");
  });
});

describe("amounts", () => {
  it("picks a readable unit", () => {
    expect(fileSize(300, "en-GB")).toBe("1 kB");
    expect(fileSize(18_400, "en-GB")).toBe("18 kB");
    expect(fileSize(2_430_112, "en-GB")).toBe("2.4 MB");
  });
  it("agrees in number", () => {
    expect(count(1, "reply", "replies")).toBe("1 reply");
    expect(count(3, "reply", "replies")).toBe("3 replies");
  });
});
