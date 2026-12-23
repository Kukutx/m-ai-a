"use client"

import * as React from "react"
import { useMemo } from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"

import { Label } from "./label"
import { Separator } from "./separator"

function FieldSet({ className, ...props }: React.ComponentProps<"fieldset">) {
  return (
    <fieldset
      data-slot="field-set"
      className={cn(
        "flex flex-col gap-6",
        "has-[>[data-slot=checkbox-group]]:gap-3 has-[>[data-slot=radio-group]]:gap-3",
        className
      )}
      {...props}
    />
  )
}

function FieldLegend({
  className,
  variant = "legend",
  ...props
}: React.ComponentProps<"legend"> & { variant?: "legend" | "label" }) {
  return (
    <legend
      data-slot="field-legend"
      data-variant={variant}
      className={cn(
        "mb-3 font-medium",
        "data-[variant=legend]:text-base",
        "data-[variant=label]:text-sm",
        className
      )}
      {...props}
    />
  )
}

// m-ai-a: `spacing="tight"` is the sign-in pages' form (the designer's 16 px between fields, 7 px from a label to its
// field), as the classic console's sign-in.
function FieldGroup({ className, spacing = "default", ...props }: React.ComponentProps<"div"> & { spacing?: "default" | "tight" }) {
  return (
    <div
      data-slot="field-group"
      data-spacing={spacing}
      className={cn(
        "group/field-group @container/field-group flex w-full flex-col gap-7 data-[slot=checkbox-group]:gap-3 [&>[data-slot=field-group]]:gap-4",
        spacing === "tight" && "gap-4 *:data-[slot=field]:gap-1.75",
        className
      )}
      {...props}
    />
  )
}

const fieldVariants = cva(
  "group/field flex w-full gap-3 data-[invalid=true]:text-destructive",
  {
    variants: {
      orientation: {
        vertical: ["flex-col [&>*]:w-full [&>.sr-only]:w-auto"],
        horizontal: [
          "flex-row items-center touch-option",
          "[&>[data-slot=field-label]]:flex-auto",
          "has-[>[data-slot=field-content]]:items-start has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
        ],
        responsive: [
          "flex-col @md/field-group:flex-row @md/field-group:items-center [&>*]:w-full @md/field-group:[&>*]:w-auto [&>.sr-only]:w-auto",
          "@md/field-group:[&>[data-slot=field-label]]:flex-auto",
          "@md/field-group:has-[>[data-slot=field-content]]:items-start @md/field-group:has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
        ],
      },
    },
    defaultVariants: {
      orientation: "vertical",
    },
  }
)

function Field({
  className,
  orientation = "vertical",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof fieldVariants>) {
  return (
    <div
      role="group"
      data-slot="field"
      data-orientation={orientation}
      className={cn(fieldVariants({ orientation }), className)}
      {...props}
    />
  )
}

function FieldContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="field-content"
      className={cn(
        "group/field-content flex flex-1 flex-col gap-1.5 leading-snug",
        className
      )}
      {...props}
    />
  )
}

function FieldLabel({
  className,
  ...props
}: React.ComponentProps<typeof Label>) {
  return (
    <Label
      data-slot="field-label"
      className={cn(
        "group/field-label peer/field-label flex w-fit gap-2 leading-snug group-data-[disabled=true]/field:opacity-50",
        "has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col has-[>[data-slot=field]]:rounded-md has-[>[data-slot=field]]:border [&>*]:data-[slot=field]:p-4",
        "has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5 dark:has-data-[state=checked]:bg-primary/10",
        className
      )}
      {...props}
    />
  )
}

function FieldTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="field-label"
      className={cn(
        "flex w-fit items-center gap-2 text-sm leading-snug font-medium group-data-[disabled=true]/field:opacity-50",
        className
      )}
      {...props}
    />
  )
}

function FieldDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="field-description"
      className={cn(
        // m-ai-a: a word longer than the line (an address in an example) breaks instead of widening the form.
        "text-sm leading-normal font-normal wrap-break-word text-muted-foreground group-has-[[data-orientation=horizontal]]/field:text-balance",
        "last:mt-0 nth-last-2:-mt-1 [[data-variant=legend]+&]:-mt-1.5",
        "[&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
        className
      )}
      {...props}
    />
  )
}

function FieldSeparator({
  children,
  className,
  ...props
}: React.ComponentProps<"div"> & {
  children?: React.ReactNode
}) {
  return (
    <div
      data-slot="field-separator"
      data-content={!!children}
      className={cn(
        "relative -my-2 h-5 text-sm group-data-[variant=outline]/field-group:-mb-2",
        className
      )}
      {...props}
    >
      <Separator className="absolute inset-0 top-1/2" />
      {children && (
        <span
          className="relative mx-auto block w-fit bg-background px-2 text-muted-foreground"
          data-slot="field-separator-content"
        >
          {children}
        </span>
      )}
    </div>
  )
}

function FieldError({
  className,
  children,
  errors,
  ...props
}: React.ComponentProps<"div"> & {
  errors?: Array<{ message?: string } | undefined>
}) {
  const content = useMemo(() => {
    if (children) {
      return children
    }

    if (!errors?.length) {
      return null
    }

    const uniqueErrors = [
      ...new Map(errors.map((error) => [error?.message, error])).values(),
    ]

    if (uniqueErrors?.length == 1) {
      return uniqueErrors[0]?.message
    }

    return (
      <ul className="ml-4 flex list-disc flex-col gap-1">
        {uniqueErrors.map(
          (error, index) =>
            error?.message && <li key={index}>{error.message}</li>
        )}
      </ul>
    )
  }, [children, errors])

  if (!content) {
    return null
  }

  return (
    <div
      role="alert"
      data-slot="field-error"
      className={cn("text-sm font-normal text-destructive", className)}
      {...props}
    >
      {content}
    </div>
  )
}

/**
 * m-ai-a (docs/console-form-pattern.md, rule 4): two fields side by side, at most two. Their label lines, controls and
 * the lines under them share rows (a subgrid), so both controls start at the same height when one label wraps; a field
 * alone (its neighbour hidden or absent) takes the whole row, and on a narrow screen they stack. Each field is a
 * Field whose children are its label line, its control and what is under it (data-slot field-head, field-below).
 */
function FieldRow({ className, children, ...props }: React.ComponentProps<"div">) {
  // Its own width decides (a dialog or a page column), not the screen's: two columns from 28rem.
  return (
    <div data-slot="field-row" className={cn("@container/field-row w-full", className)} {...props}>
      <div
        className={cn(
          "grid grid-cols-1 gap-x-4 gap-y-4 @max-md/field-row:sm:gap-y-6 @md/field-row:grid-cols-2 @md/field-row:gap-y-0",
          "@md/field-row:*:data-[slot=field]:row-span-3 @md/field-row:*:data-[slot=field]:grid @md/field-row:*:data-[slot=field]:grid-rows-subgrid @md/field-row:*:data-[slot=field]:gap-y-0",
          "@md/field-row:*:data-[slot=field]:*:data-[slot=field-head]:mb-3 @md/field-row:*:data-[slot=field]:*:data-[slot=field-below]:mt-3 *:data-[slot=field]:*:data-[slot=field-below]:empty:hidden",
          "*:only:col-span-full"
        )}
      >
        {children}
      </div>
    </div>
  )
}

/**
 * m-ai-a (rule 3): «?» right after a label's text, a tick box's text or a note's text; it opens the details under the
 * field (aria-controls) and says whether they are open. `label`: its name for screen readers («More about …»).
 */
function FieldHelp({ className, label, ...props }: Omit<React.ComponentProps<"button">, "children"> & { label: string }) {
  return (
    <button
      type="button"
      data-slot="field-help"
      aria-label={label}
      title={label}
      className={cn(
        "touch-target touch-icon relative inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-input bg-field align-middle text-xs leading-none font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 aria-expanded:border-primary aria-expanded:bg-accent aria-expanded:text-primary",
        className
      )}
      {...props}
    >
      ?
    </button>
  )
}

export {
  Field,
  FieldHelp,
  FieldRow,
  FieldLabel,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldContent,
  FieldTitle,
}
