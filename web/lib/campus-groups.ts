/**
 * Campuses grouped by country, for a list that has to show where each one is.
 *
 * The two Potchefstroom campuses sat among the Botswana ones, and a parent
 * in Gaborone choosing a pre-school could not tell from the list that "Potch"
 * is in South Africa. So a list that spans more than one country is shown in
 * one group per country, under the country's name, in the order the campuses
 * arrive (by `sort_order`, which keeps South Africa last). A list from one
 * country, which is what most staff see, is one group and needs no heading.
 *
 * A campus loaded without its `country` goes with the first group rather
 * than into one of its own: forgetting to select the column must not invent
 * a heading.
 */

const COUNTRY_NAMES: Record<string, string> = { BW: "Botswana", ZA: "South Africa" };

/** `id` and `name` may be null because `v_accessible_campuses`, a view, types every column so. */
export type CampusGroupItem = { id: string | null; name: string | null; country?: string | null };

export type CampusGroup<C> = { country: string; label: string; campuses: C[] };

export function campusCountryGroups<C extends CampusGroupItem>(campuses: readonly C[]): CampusGroup<C>[] {
  const groups: CampusGroup<C>[] = [];
  for (const c of campuses) {
    const country = c.country ?? groups[0]?.country ?? "";
    let group = groups.find((g) => g.country === country);
    if (!group) {
      group = { country, label: COUNTRY_NAMES[country] ?? country, campuses: [] };
      groups.push(group);
    }
    group.campuses.push(c);
  }
  return groups;
}
