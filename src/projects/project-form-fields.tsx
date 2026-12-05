import { Lock, UsersRound } from "lucide-react";
import type { UseFormRegisterReturn, UseFormReturn } from "react-hook-form";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { projectColors } from "./project-colors";
import type { ProjectFormValues } from "./project-form-schema";

/** Swatches as radio buttons, so arrow keys move between them and each one has a spoken name. */
export function ColorField({ registration, className }: { registration: UseFormRegisterReturn; className?: string }) {
  return (
    <fieldset className={className}>
      <legend className="mb-1.5 text-13 font-semibold">Color</legend>
      <div className="-ml-1.5 flex flex-wrap gap-1">
        {projectColors.map((color) => (
          <label className="grid size-9 cursor-pointer place-items-center rounded-full" key={color.value} title={color.name}>
            <input className="peer sr-only" type="radio" value={color.value} {...registration} />
            <span
              aria-hidden="true"
              className="size-6 rounded-full ring-offset-2 ring-offset-popover transition-shadow duration-150 peer-checked:ring-2 peer-checked:ring-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-ring"
              style={{ backgroundColor: color.value }}
            />
            <span className="sr-only">{color.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const visibilityOptions = [
  { value: "workspace-visible", icon: UsersRound, title: "Everyone in the workspace", detail: "Anyone in this workspace can open it." },
  { value: "private", icon: Lock, title: "Private", detail: "Only the people you add can open it." },
] as const;

/** Who can open a project. Chosen once, when it's created. */
export function VisibilityField({ registration, className }: { registration: UseFormRegisterReturn; className?: string }) {
  return (
    <fieldset className={className}>
      <legend className="mb-1.5 text-13 font-semibold">Who can open it</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {visibilityOptions.map(({ value, icon: Icon, title, detail }) => (
          <label
            className={cn(
              "flex cursor-pointer gap-3 rounded-lg border border-input bg-card p-3 shadow-xs transition-colors hover:border-subtle-foreground/60",
              "has-checked:border-primary has-checked:bg-accent/60 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
            )}
            key={value}
          >
            <input className="sr-only" type="radio" value={value} {...registration} />
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{title}</span>
              <span className="mt-0.5 block text-13 text-pretty text-muted-foreground">{detail}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The fields shared by creating and editing a project. Visibility is only chosen when creating. */
export function ProjectFormFields({ form, chooseVisibility = false }: { form: UseFormReturn<ProjectFormValues>; chooseVisibility?: boolean }) {
  const { errors } = form.formState;
  return (
    <div className="grid gap-5">
      <Field error={errors.name?.message} label="Name">
        {(control) => <Input {...control} autoComplete="off" maxLength={100} placeholder="For example, Website redesign" {...form.register("name")} />}
      </Field>
      <Field error={errors.description?.message} label="Description" optional>
        {(control) => <Textarea {...control} className="min-h-20" maxLength={2000} placeholder="What is the team working toward?" {...form.register("description")} />}
      </Field>
      {chooseVisibility && <VisibilityField registration={form.register("visibility")} />}
      <ColorField registration={form.register("color")} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Start date" optional>
          {(control) => <Input {...control} type="date" {...form.register("startDate")} />}
        </Field>
        <Field error={errors.deadline?.message} label="Deadline" optional>
          {(control) => <Input {...control} type="date" {...form.register("deadline")} />}
        </Field>
      </div>
    </div>
  );
}
