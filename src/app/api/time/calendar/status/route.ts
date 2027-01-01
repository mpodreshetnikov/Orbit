import { calendarOAuthConfig } from "@/lib/time-calendar-oauth";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json(
    { enabled: calendarOAuthConfig() !== null },
    {
      headers: { "Cache-Control": "no-store" },
    },
  );
}
