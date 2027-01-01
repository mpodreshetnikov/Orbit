import type { Json } from "@/types/database";

export type DraftSelectable = {
  op_key: string;
  depends_on: string[];
  status: string;
  error_code?: string | null;
};
const supported = [
  "task.create",
  "task.update",
  "task.set_state",
  "task.trash",
  "plan.create",
  "plan.update",
  "plan.move",
  "plan.complete",
  "plan.cancel",
  "plan.delete",
  "interval.create",
  "interval.update",
  "interval.delete",
  "interval.restore",
  "session.reassign",
];
export const knownDraftOperation = (operation: string) => supported.includes(operation);
export const attentionDraftOperation = (operation: string) =>
  operation.endsWith(".trash") || operation.endsWith(".delete") || operation === "session.reassign";

export function changeDraftSelection(
  operations: DraftSelectable[],
  selected: Set<string>,
  key: string,
  checked: boolean,
) {
  const byKey = new Map(operations.map((operation) => [operation.op_key, operation]));
  if (checked) {
    const required = new Set<string>();
    const queue = [key];
    while (queue.length) {
      const next = queue.pop()!;
      if (required.has(next)) continue;
      const operation = byKey.get(next);
      if (!operation || operation.status !== "pending" || operation.error_code) return selected;
      required.add(next);
      queue.push(...operation.depends_on);
    }
    return new Set([...selected, ...required]);
  }
  const skipped = new Set([key]);
  for (const operation of operations) {
    if (operation.depends_on.some((dependency) => skipped.has(dependency)))
      skipped.add(operation.op_key);
  }
  return new Set([...selected].filter((selectedKey) => !skipped.has(selectedKey)));
}

function fields(value: Json | undefined) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function draftFieldChanges({
  args,
  current,
  base_snapshot,
}: {
  op_type: string;
  args: Json;
  current: Json;
  base_snapshot: Json;
}) {
  const { patch, fields: nested, ...direct } = fields(args);
  const proposed = { ...direct, ...fields(patch), ...fields(nested) };
  const now = fields(current);
  const earlier = fields(base_snapshot);
  return Object.entries(proposed).map(([name, after]) => {
    const latest = Object.hasOwn(now, name) ? now[name] : earlier[name];
    return {
      name,
      before: latest,
      earlier: JSON.stringify(latest) === JSON.stringify(earlier[name]) ? undefined : earlier[name],
      after,
    };
  });
}

export function draftOperationSubject({
  current,
  base_snapshot,
}: Pick<Parameters<typeof draftFieldChanges>[0], "current" | "base_snapshot">) {
  const snapshot = { ...fields(base_snapshot), ...fields(current) };
  return [
    snapshot.identifier ?? snapshot.task_identifier_snapshot,
    snapshot.title ?? snapshot.task_title_snapshot,
    snapshot.plan_date,
  ]
    .filter((value): value is string => typeof value === "string" && Boolean(value))
    .join(" · ");
}
