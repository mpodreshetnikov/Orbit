"use client";

import React, { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { format, parseISO } from "date-fns";
import { enUS } from "date-fns/locale/en-US";
import { ru } from "date-fns/locale/ru";
import { CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function WeekCalendarDate({
  date,
  choose,
}: {
  date: string;
  choose: (date: string) => void;
}) {
  const t = useTranslations("time.planner");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const label = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
  const selected = parseISO(date);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-w-0 gap-1.5 px-2.5"
          aria-label={`${t("chooseDate")} · ${label}`}
        >
          <CalendarDays aria-hidden />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto max-w-[calc(100vw-1.5rem)] p-1"
        aria-label={t("chooseDate")}
      >
        <Calendar
          mode="single"
          required
          autoFocus
          showOutsideDays
          defaultMonth={selected}
          selected={selected}
          weekStartsOn={1}
          className="p-2"
          locale={locale.startsWith("ru") ? ru : enUS}
          onSelect={(day) => {
            if (!day) return;
            choose(format(day, "yyyy-MM-dd"));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
