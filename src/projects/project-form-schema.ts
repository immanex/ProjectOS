import { z } from "zod";
import { projectColors, projectColorValues, type ProjectColor } from "./project-colors";

/** One form for creating and editing a project. Editing leaves visibility as it is. */
export const projectFormSchema = z.object({
  name: z.string().trim().min(1, "Enter a project name.").max(100, "Use 100 characters or fewer."),
  description: z.string().max(2000, "Use 2,000 characters or fewer."),
  visibility: z.enum(["workspace-visible", "private"]),
  color: z.enum(projectColorValues),
  startDate: z.string(),
  deadline: z.string(),
}).refine(
  (fields) => !fields.startDate || !fields.deadline || fields.deadline >= fields.startDate,
  { message: "The deadline can't be before the start date.", path: ["deadline"] },
);

export type ProjectFormValues = z.infer<typeof projectFormSchema>;

/** A stored color, or the first one when it isn't one we offer. */
export function knownProjectColor(value: string | null | undefined): ProjectColor {
  return projectColors.find((color) => color.value === value)?.value ?? projectColors[0].value;
}
