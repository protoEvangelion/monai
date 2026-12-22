import { describe, expect, it } from "vitest";
import { scrapeStopBefore } from "./amazon-match";

describe("scrapeStopBefore", () => {
  it("returns the oldest date among the waiting rows", () => {
    const stop = scrapeStopBefore([
      { id: 1, date: 1_800_000_000, amount: 10, merchantName: "Amazon" },
      { id: 2, date: 1_700_000_000, amount: 20, merchantName: "Amazon" },
    ]);
    expect(stop).toBe(1_700_000_000);
  });

  it("returns null when nothing is waiting", () => {
    expect(scrapeStopBefore([])).toBeNull();
  });
});
