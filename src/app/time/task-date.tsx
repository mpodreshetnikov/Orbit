import React from "react";
import { useLocale } from "next-intl";

export function TaskDate({ date, className }: { date: string; className?: string }) {
  const locale = useLocale();
  const label = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
  return (
    <time dateTime={date} className={className}>
      {label}
    </time>
  );
}
