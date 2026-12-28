import { describe, expect, test } from "bun:test";
import { describeSchedule } from "@/lib/schedule";

const say = (cron: string) => describeSchedule("cron", null, cron);

describe("describeSchedule", () => {
  test("names the month of a yearly schedule", () => {
    expect(say("0 3 1 11 *")).toBe("Every year on Nov 1 at 3:00 AM");
  });

  test("names every month a schedule is limited to", () => {
    expect(say("0 3 1 1,4,7,10 *")).toBe("On day 1 of Jan, Apr, Jul and Oct at 3:00 AM");
    expect(say("0 3 1 */6 *")).toBe("On day 1 of Jan and Jul at 3:00 AM");
    expect(say("30 14 * 6-8 *")).toBe("Every day in Jun, Jul and Aug at 2:30 PM");
    expect(say("0 9 * 11 1")).toBe("Every Monday in Nov at 9:00 AM");
    expect(say("0 9 1-7 11 *")).toBe("Custom schedule in Nov at 9:00 AM");
  });

  test("says nothing about months when it runs in all of them", () => {
    expect(say("0 3 1 * *")).toBe("On day 1 of each month at 3:00 AM");
    expect(say("0 3 1 1-12 *")).toBe("On day 1 of each month at 3:00 AM");
    expect(say("15 3 * * *")).toBe("Every day at 3:15 AM");
    expect(say("0 8 1 * *")).toBe("On the 1st of each month at 8:00 AM");
  });
});
