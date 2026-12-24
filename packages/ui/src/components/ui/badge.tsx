import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"
import { Slot } from "radix-ui"

const badgeVariants = cva(
  "inline-flex min-h-5.5 w-fit shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-md border border-transparent px-2.25 py-0.5 text-2xs font-semibold whitespace-nowrap transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a&]:hover:bg-primary-hover",
        secondary:
          "bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "bg-destructive text-destructive-foreground focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 [a&]:hover:bg-destructive-hover",
        outline:
          "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "text-primary underline-offset-4 [a&]:hover:underline",
        // m-ai-a: status labels, text on its soft surface: done or fine; waiting; needs a person; closed or neutral.
        success: "bg-success-soft text-success",
        warning: "bg-warning-soft text-warning",
        attention: "bg-attention-soft text-attention",
        neutral: "bg-muted text-muted-foreground",
        // m-ai-a: the line above a sign-in page's heading ("Admin console"): the primary, in capitals, spaced.
        // On a phone it may wrap: a rounded box then, not a two-line pill.
        eyebrow: "rounded-pill bg-primary px-3 py-1.5 text-xs text-primary-foreground uppercase tracking-label max-md:rounded-lg",
        // m-ai-a: a counter (people waiting, unread): a solid dot with its number, as wide as the number needs.
        count: "min-h-5 min-w-5 rounded-pill px-1.5 bg-count text-count-foreground tabular-nums",
        // m-ai-a: a count that only informs (filters on, items in a group), never an alarm: the text of what holds it
        // on a tint of that text (GitHub's Counter), so it reads on a plain and on a filled button alike.
        tally: "min-h-5 min-w-5 rounded-pill px-1.5 bg-current/15 tabular-nums",
      },
      // m-ai-a: a label with a reason or a date in it wraps where it has no room (large text, phones) instead of running
      // off the page. Labels have a small control's corners, which a label on two lines keeps; only counts are pills.
      wrap: {
        true: "max-w-full shrink text-start whitespace-normal",
        false: "",
      },
    },
    defaultVariants: {
      variant: "default",
      wrap: false,
    },
  }
)

function Badge({
  className,
  variant = "default",
  wrap = false,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant, wrap }), className)}
      {...props}
    />
  )
}

/** m-ai-a: the dot before a status label's text, in the label's colour (decoration: the text says the state). */
function BadgeDot({ className, ...props }: React.ComponentProps<"span">) {
  return <span aria-hidden="true" data-slot="badge-dot" className={cn("size-2 shrink-0 rounded-full bg-current", className)} {...props} />
}

export { Badge, BadgeDot, badgeVariants }
