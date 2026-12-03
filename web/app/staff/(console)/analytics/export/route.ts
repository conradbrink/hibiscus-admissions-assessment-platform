import { breakdownCsvRows, DIMENSION_LABELS, DIMENSIONS, groupBy, type Dimension, type FactRow } from "@/lib/analytics/breakdown";
import { resolveRange } from "@/lib/analytics/ranges";
import { toCsv } from "@/lib/enrolment/export";
import { buildWorkbook } from "@/lib/enrolment/xlsx";
import { formatDateRange, formatDateTime } from "@/lib/format-date";
import { requireStaff } from "@/lib/staff/session";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The breakdown table as CSV or as an Excel workbook, with the same filters
 * as the page. Counts only, no names. The workbook writes the counts as
 * numbers and the conversion as a percentage, so they add up and sort.
 */
export async function GET(request: Request) {
  const ctx = await requireStaff("data.export");
  const sp = new URL(request.url).searchParams;
  // The page's own reading of the range, so a date it would correct (2026-02-30,
  // a backwards range) is corrected here too rather than refused by Postgres.
  const { from, to } = resolveRange(sp.get("from"), sp.get("to"), new Date());
  const dim: Dimension = (DIMENSIONS as readonly string[]).includes(sp.get("dim") ?? "") ? (sp.get("dim") as Dimension) : "campus";
  const campus = sp.get("campus");

  let q = ctx.supabase.from("v_application_facts").select("*").gte("enquired_at", `${from}T00:00:00+02:00`).lte("enquired_at", `${to}T23:59:59+02:00`).limit(5000);
  if (campus) q = q.eq("campus_id", campus);
  const { data, error } = await q;
  // A failed read must not become an empty spreadsheet. Silently exporting
  // nothing is worse than exporting nothing loudly: the file looks finished,
  // it gets sent on, and the audit log would record an export that never
  // happened. So it refuses, and writes nothing to the log.
  if (error) {
    return new Response(`The export could not be prepared: ${error.message}\n`, {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store" },
    });
  }
  const { headers, rows } = breakdownCsvRows(dim, groupBy((data ?? []) as FactRow[], dim));
  await createAdminClient().from("audit_log").insert({
    actor_type: "staff",
    actor_id: ctx.userId,
    actor_label: ctx.profile.email,
    action: "analytics.exported",
    entity_type: "analytics",
    after: { from, to, dim, campus_id: campus, format: sp.get("format") === "xlsx" ? "xlsx" : "csv" },
  });
  if (sp.get("format") === "xlsx") {
    const { data: campusRow } = campus ? await ctx.supabase.from("v_accessible_campuses").select("name").eq("id", campus).maybeSingle() : { data: null };
    const book = buildWorkbook([
      {
        name: "Analytics",
        headers,
        // The CSV's cells are text; here the counts are numbers and "12.5" is 12.5%.
        rows: rows.map(([label, ...rest]) => [label, ...rest.slice(0, -1).map(Number), rest.at(-1) ? Number(rest.at(-1)) / 100 : ""]),
        report: {
          title: `Analytics: ${DIMENSION_LABELS[dim]}`,
          notes: [
            // Filtered to a campus whose name could not be read, it is still one campus, never "All campuses".
            `${campus ? (campusRow?.name ?? "One campus") : "All campuses"} · families who enquired ${formatDateRange(from, to)}`,
            `Taken ${formatDateTime(new Date())} by ${ctx.profile.full_name || ctx.profile.email}`,
          ],
          columns: headers.map((_, i) => ({ kind: i === 0 ? "text" : i === headers.length - 1 ? "percent" : "integer" })),
          freezeColumns: 1,
        },
      },
    ]);
    return new Response(new Uint8Array(book), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="hibiscus-analytics-${dim}-${from}-${to}.xlsx"`,
        "cache-control": "private, no-store",
      },
    });
  }
  return new Response(toCsv(headers, rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="hibiscus-analytics-${dim}-${from}-${to}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
