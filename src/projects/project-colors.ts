/** The colors a project can have. The values are stored as they are, so they must not change. */
export const projectColors = [
  { value: "#8270ff", name: "Violet" },
  { value: "#43c9ad", name: "Teal" },
  { value: "#e9a774", name: "Amber" },
  { value: "#e17fa5", name: "Rose" },
  { value: "#53a7ed", name: "Blue" },
] as const;

export type ProjectColor = (typeof projectColors)[number]["value"];

export const projectColorValues = projectColors.map((color) => color.value) as [ProjectColor, ...ProjectColor[]];
