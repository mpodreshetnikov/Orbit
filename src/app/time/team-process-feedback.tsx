import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { TimeProcessError, type TimeProcessMutation } from "@/hooks/use-time-process";

export function ProcessSaveFeedback({
  mutation,
  section,
  reload,
}: {
  mutation: TimeProcessMutation;
  section: "settings" | "workflow";
  reload: () => void;
}) {
  const t = useTranslations("time.process");
  const time = useTranslations("time");
  if (mutation.variables?.type !== section) return null;
  if (mutation.isSuccess) {
    return (
      <p role="status" className="text-sm text-teal-700 dark:text-teal-400">
        {time("saved")}
      </p>
    );
  }
  if (!mutation.isError) return null;
  const error = mutation.error instanceof TimeProcessError ? mutation.error : undefined;
  let message = time("saveError");
  if (error?.code === "PT409") message = t("stale");
  if (error?.constraint === "estimates") message = t("estimateWarning");
  if (error?.constraint === "depth") message = t("depthWarning");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-destructive">
        {message}
      </p>
      {error?.code === "PT409" && (
        <Button type="button" size="sm" variant="outline" onClick={reload}>
          {t("loadLatest")}
        </Button>
      )}
    </div>
  );
}
