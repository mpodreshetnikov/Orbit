import { describe, expect, it } from "vitest";
import { parseOwnerSpecWaive } from "./spec-owner-waive.cjs";
import { evaluateCodeGate } from "./spec-approve.cjs";

const owner = "mpodreshetnikov@gmail.com";
const marker = "Spec waived by mpodreshetnikov";
const other = "workupnow@yandex.ru";

describe("explicit owner waiver", () => {
  it("accepts only a declaration matching the assigned participant", () => {
    expect(parseOwnerSpecWaive(marker, owner)).toEqual({ login: "mpodreshetnikov" });
    expect(parseOwnerSpecWaive("Spec  waived   by @MPODRESHETNIKOV.", owner)).toEqual({
      login: "mpodreshetnikov",
    });
    expect(parseOwnerSpecWaive("- Decision: Spec waived by Kot-kAkos", other)).toEqual({
      login: "Kot-kAkos",
    });
    expect(parseOwnerSpecWaive(marker, "unknown@example.com")).toBeNull();
  });
  it.each([
    marker + ".other",
    marker + "x",
    marker + " revoked",
    "Example: " + marker,
    "Spec waived by",
    "Spec waived by Kot-kAkos",
    "Spec waived by @@mpodreshetnikov",
    "Spec waived by nobody",
    "Spec waived by mpodreshetnikov!",
  ])("rejects %s", (line) => {
    expect(parseOwnerSpecWaive(line, owner)).toBeNull();
  });
  it.each([
    "",
    "## Spec\n",
    "## Спека\n",
    "## Context\nExample\n## Decision Log  \n- Decision: ",
    "## Spec\n\n## Decision Log\n- Decision: ",
  ])("supports an owner waiver without a populated Spec", (prefix) => {
    const taskText = "---\ndepth: execplan\nowner: " + owner + "\n---\n" + prefix + marker + "\n";
    expect(evaluateCodeGate({ taskText })).toEqual({
      ok: true,
      code: "waived",
      message: "spec-approve: Spec waived by owner mpodreshetnikov",
    });
    expect(evaluateCodeGate({ taskText, actorEmail: other })).toMatchObject({
      ok: false,
      code: "foreign-task",
    });
    expect(evaluateCodeGate({ taskText, isAgentExecutor: true })).toMatchObject({
      ok: false,
      code: "agent-executor",
    });
  });
});
