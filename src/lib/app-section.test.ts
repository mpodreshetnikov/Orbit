import { describe, expect, it } from "vitest";
import { getAppSection, isMoneySection } from "./app-section";

describe("app-section", () => {
  it.each([undefined, null, "", "/", "/health", "/health/records"])(
    "uses Health by default for %j",
    (path) => {
      expect(getAppSection(path)).toBe("health");
      expect(isMoneySection(path)).toBe(false);
    },
  );

  it.each(["/money", "/money/accounts", "/money/transactions/new", "/money/time"])(
    "retains Money quick actions for %s",
    (path) => {
      expect(getAppSection(path)).toBe("money");
      expect(isMoneySection(path)).toBe(true);
    },
  );

  it.each(["/time", "/time/", "/time/teams", "/time/money"])(
    "selects Time for %s without enabling Money actions",
    (path) => {
      expect(getAppSection(path)).toBe("time");
      expect(isMoneySection(path)).toBe(false);
    },
  );

  it.each(["/timeline", "/time-tracking", "/health/time/", "/settings/time", "/Time", "time"])(
    "requires the complete leading Time segment in %s",
    (path) => {
      expect(getAppSection(path)).toBe("health");
    },
  );
});
