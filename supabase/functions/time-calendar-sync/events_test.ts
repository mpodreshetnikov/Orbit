import { assertEquals } from "std/assert/assert-equals";
import { normalizeEvent } from "./events.ts";
import type { EventContext } from "./events.ts";
import type { GoogleEvent } from "./google.ts";

const context: EventContext = {
  memberZone: "UTC",
  writableCalendar: true,
  importDeclined: false,
};

function notes(description: string): string {
  const { event } = normalizeEvent(
    {
      id: "event-1",
      description,
      start: { dateTime: "2026-04-01T10:00:00Z" },
      end: { dateTime: "2026-04-01T11:00:00Z" },
    } satisfies GoogleEvent,
    context,
  );
  if (!event?.snapshot) throw new Error("Expected a normalized event snapshot");
  return event.snapshot.notes;
}

Deno.test("Google descriptions decode entities once after markup tokenization", () => {
  assertEquals(
    notes(
      '<p>Agenda &amp; &lt;script&gt;plain text&lt;/script&gt; &#x1f642; <a href="https://example.test/a?x=1&amp;y=2">Details</a></p>',
    ),
    "Agenda & <script>plain text</script> 🙂 Details (https://example.test/a?x=1&y=2)",
  );
});

Deno.test("Google descriptions omit script and style bodies without regex tag stripping", () => {
  assertEquals(notes("İ<SCRIPT>ignored</scripted>still hidden</ScRiPt>visible"), "İvisible");
  assertEquals(
    notes(
      "<p>Visible</p><script>alert(1)</script><style>.secret{display:none}</style><p>After</p>",
    ),
    "Visible\nAfter",
  );
});

Deno.test("nested entities do not become parser input after decoding", () => {
  assertEquals(
    notes("&amp;lt;img src=x onerror=alert(1)&amp;gt;"),
    "&lt;img src=x onerror=alert(1)&gt;",
  );
});

Deno.test("plain comparison text and malformed tag-like text are preserved", () => {
  assertEquals(
    notes("a < b > c and 1<2>0 and unfinished <p"),
    "a < b > c and 1<2>0 and unfinished <p",
  );
});

Deno.test("links are retained only for safe HTTP URLs with quoted or bare attributes", () => {
  assertEquals(
    notes(
      "<a href='https://example.test/a?x=1&amp;y=2'>Safe</a> <a href=javascript:alert(1)>Unsafe</a> <a href=https://example.test/b>Also safe</a>",
    ),
    "Safe (https://example.test/a?x=1&y=2) Unsafe Also safe (https://example.test/b)",
  );
});

Deno.test("malformed quoted tags remain plain text", () => {
  assertEquals(
    notes('Before <a href="https://example.test/unfinished'),
    'Before <a href="https://example.test/unfinished',
  );
});
