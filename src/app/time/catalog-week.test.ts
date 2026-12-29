import { describe, expect, it } from "vitest";
import { mondayFor } from "./catalog-dialog";

describe("mondayFor", () => {
  it.each([
    ["Monday stays Monday", "2024-01-01", 0, "2024-01-01"],
    ["Sunday resolves to the previous Monday", "2024-01-07", 0, "2024-01-01"],
    ["year boundary resolves into the prior year", "2024-01-01", -7, "2023-12-25"],
    ["December date resolves to its Monday", "2024-12-31", 0, "2024-12-30"],
    ["leap day resolves within February", "2024-02-29", 0, "2024-02-26"],
    ["negative week offset crosses the year boundary", "2024-01-03", -7, "2023-12-25"],
    ["positive week offset advances one Monday", "2024-01-03", 7, "2024-01-08"],
  ] as const)("%s", (_label, date, offset, expected) => {
    expect(mondayFor(date, offset)).toBe(expected);
  });
});
