import { describe, expect, it } from "vitest";
import { getAppSection, isMoneySection } from "./app-section";

describe("app-section", () => {
  it("defaults to health for empty pathname", () => {
    expect(getAppSection()).toBe("health");
    expect(getAppSection(null)).toBe("health");
  });

  it("resolves money section by pathname prefix", () => {
    expect(getAppSection("/money")).toBe("money");
    expect(getAppSection("/money/transactions")).toBe("money");
    expect(isMoneySection("/money/accounts")).toBe(true);
  });

  it("recognizes only the Time path segment", () => {
    expect(getAppSection("/time")).toBe("time");
    expect(getAppSection("/time/teams")).toBe("time");
    expect(getAppSection("/timeline")).toBe("health");
    expect(isMoneySection("/time")).toBe(false);
  });

  it("keeps health for other paths", () => {
    expect(getAppSection("/health")).toBe("health");
    expect(isMoneySection("/health/records")).toBe(false);
  });
});
