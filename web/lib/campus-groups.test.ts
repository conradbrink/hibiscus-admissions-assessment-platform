import { describe, expect, it } from "vitest";
import { campusCountryGroups } from "./campus-groups";

const bw = (id: string) => ({ id, name: id, country: "BW" });
const za = (id: string) => ({ id, name: id, country: "ZA" });

describe("campusCountryGroups", () => {
  it("keeps a one-country list as one group", () => {
    const groups = campusCountryGroups([bw("Phase 2"), bw("Ramfurwa Bana")]);
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("Botswana");
  });

  it("puts South Africa under its own heading, in the order the campuses arrive", () => {
    const groups = campusCountryGroups([bw("Phase 2"), bw("Lenganeng Bana"), za("Potch Maury Avenue"), za("Potch Rivier Street")]);
    expect(groups.map((g) => g.label)).toEqual(["Botswana", "South Africa"]);
    expect(groups[1].campuses.map((c) => c.name)).toEqual(["Potch Maury Avenue", "Potch Rivier Street"]);
  });

  it("does not invent a group for a campus loaded without its country", () => {
    const groups = campusCountryGroups([bw("Phase 2"), { id: "x", name: "Village" }, za("Potch Maury Avenue")]);
    expect(groups.map((g) => g.label)).toEqual(["Botswana", "South Africa"]);
    expect(groups[0].campuses.map((c) => c.name)).toEqual(["Phase 2", "Village"]);
  });

  it("puts a first campus without its country with the first country, not under a blank heading", () => {
    const groups = campusCountryGroups([{ id: "x", name: "Village" }, bw("Phase 2"), za("Potch Maury Avenue")]);
    expect(groups.map((g) => g.label)).toEqual(["Botswana", "South Africa"]);
    expect(groups[0].campuses.map((c) => c.name)).toEqual(["Village", "Phase 2"]);
  });

  it("keeps a list with no countries at all as one group", () => {
    expect(campusCountryGroups([{ id: "a", name: "A" }, { id: "b", name: "B" }])).toHaveLength(1);
  });

  it("is empty for no campuses", () => {
    expect(campusCountryGroups([])).toEqual([]);
  });
});
