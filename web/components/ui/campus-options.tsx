import { campusCountryGroups, type CampusGroupItem } from "@/lib/campus-groups";

/**
 * The options of a campus dropdown: a plain list when every campus is in one
 * country, and one `<optgroup>` per country, headed with its name, when they
 * are not. Which is what keeps the South African campuses from reading as
 * two more Gaborone ones (see `lib/campus-groups.ts`). A row with no id is
 * skipped. No hooks, so it works in server and client components alike.
 */
export function CampusOptions<C extends CampusGroupItem>({ campuses, label }: { campuses: readonly C[]; label?: (campus: C) => string }) {
  const text = label ?? ((c: C) => c.name ?? "");
  const options = (list: readonly C[]) =>
    list.map((c) =>
      c.id ? (
        <option key={c.id} value={c.id}>
          {text(c)}
        </option>
      ) : null
    );
  const groups = campusCountryGroups(campuses);
  if (groups.length <= 1) return <>{options(campuses)}</>;
  return (
    <>
      {groups.map((g) => (
        <optgroup key={g.country || "none"} label={g.label}>
          {options(g.campuses)}
        </optgroup>
      ))}
    </>
  );
}
