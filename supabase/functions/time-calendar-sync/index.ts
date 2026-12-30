import { createCalendarSyncHandler } from "./handler.ts";

Deno.serve(createCalendarSyncHandler());
