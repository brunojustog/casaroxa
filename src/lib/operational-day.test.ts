import { describe, it, expect } from "vitest";
import { spDayStart, spDayEnd, dayBucket } from "./operational-day";

// now = 2026-03-15T12:00:00Z → SP (UTC-3) = 15/03 09:00. Dia SP: [15/03 00:00, 16/03 00:00) SP
// = [2026-03-15T03:00:00Z, 2026-03-16T03:00:00Z).
const NOW = new Date("2026-03-15T12:00:00Z");

describe("operational-day (SP fixo -03:00, independe do fuso da máquina)", () => {
  it("spDayStart/End batem a fronteira do dia SP", () => {
    expect(spDayStart(NOW).toISOString()).toBe("2026-03-15T03:00:00.000Z");
    expect(spDayEnd(NOW).toISOString()).toBe("2026-03-16T03:00:00.000Z");
  });
  it("hoje 00:00 SP e 23:59:59 SP → today", () => {
    expect(dayBucket(new Date("2026-03-15T03:00:00Z"), NOW)).toBe("today"); // SP 00:00
    expect(dayBucket(new Date("2026-03-16T02:59:59Z"), NOW)).toBe("today"); // SP 23:59:59
  });
  it("amanhã (SP 00:00) → future; ontem (SP 23:59) → history", () => {
    expect(dayBucket(new Date("2026-03-16T03:00:00Z"), NOW)).toBe("future"); // próximo dia SP 00:00
    expect(dayBucket(new Date("2026-03-15T02:59:59Z"), NOW)).toBe("history"); // dia anterior SP 23:59
  });
});
