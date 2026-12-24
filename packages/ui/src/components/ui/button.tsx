import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"
import { Slot } from "radix-ui"

// m-ai-a: relative touch-target: on a touch screen a finger also reaches it just outside its box, at the same look.
const buttonVariants = cva(
  "relative touch-target inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-all outline-none focus-visible:border-ring focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-off:cursor-default data-off:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // m-ai-a: the theme's fill (its gradient, or the flat primary when the theme has none) with its coloured shadow;
        // every point of it carries button-foreground at 4.5:1, under the pointer too (tokens' contrast test).
        default: "bg-primary bg-(image:--button-fill) text-button-foreground shadow-(--button-shadow) hover:bg-(image:--button-fill-hover)",
        // m-ai-a: the main action without the gradient and its coloured shadow, as the classic console's main buttons (the
        // sign-in pages, the same in both consoles).
        flat: "bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover",
        // m-ai-a: solid in both schemes, its text readable on it and on its hover colour (the tokens' destructive pairs).
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive-hover focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
        // m-ai-a: the secondary button: outlined in the primary colour on the card (the theme's control border width).
        // What it opened is open (aria-expanded, a filter panel or a menu): on the accent tone, flat, as a selected
        // icon button in Material 3, quieter than the filled main action.
        outline:
          "border-(length:--control-border) border-primary bg-card text-primary hover:bg-accent aria-expanded:bg-accent",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost:
          "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-primary underline-offset-4 hover:underline",
        // m-ai-a: a control that opens a choice, drawn like a field (the language on the sign-in pages).
        field: "border-(length:--control-border) border-input bg-card text-foreground hover:bg-accent hover:text-accent-foreground",
        // m-ai-a: a secondary link (the admin key, "and 3 others"): muted, underlined so colour is not the only cue.
        quiet: "text-muted-foreground underline underline-offset-4 hover:text-foreground",
        // m-ai-a: a row's icon (row-actions.tsx): quiet, on the primary's tone (a delete on the danger colour's) under
        // the pointer, with the focus and with its menu open; on a touch screen, where nothing hovers, it has an edge.
        action:
          "text-muted-foreground pointer-coarse:border hover:bg-primary/12 hover:text-primary focus-visible:bg-primary/12 focus-visible:text-primary aria-expanded:bg-primary/12 aria-expanded:text-primary",
        "action-danger":
          "text-muted-foreground pointer-coarse:border hover:bg-destructive/12 hover:text-destructive focus-visible:bg-destructive/12 focus-visible:text-destructive",
      },
      size: {
        // m-ai-a: on a touch screen a button with words is as tall as a finger needs (--target-touch); an icon keeps its
        // look and answers over that much (touch-icon).
        default: "h-8.5 pointer-coarse:min-h-(--target-touch) px-4 py-2 has-[>svg]:px-3",
        // m-ai-a: never below the smallest target (--target-min), even at a compact density.
        xs: "h-6 min-h-(--target-min) pointer-coarse:min-h-(--target-touch) pointer-coarse:min-w-(--target-touch) gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 pointer-coarse:min-h-(--target-touch) pointer-coarse:min-w-(--target-touch) gap-1.5 rounded-md px-3 text-xs has-[>svg]:px-2.5",
        lg: "h-10 pointer-coarse:min-h-(--target-touch) px-6 has-[>svg]:px-4",
        // m-ai-a: the sign-in pages' main actions (the designer's 52 px at the normal density).
        xl: "h-13 px-6 text-base has-[>svg]:px-5",
        icon: "touch-icon size-8.5",
        "icon-xs": "touch-icon size-6 min-h-(--target-min) min-w-(--target-min) rounded-md [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "touch-icon size-8",
        "icon-lg": "touch-icon size-10",
        // m-ai-a: a row's icon: 2.25rem, and the whole --target-touch on a touch screen, drawn that large, so its
        // neighbours move aside instead of sharing their area with it.
        action: "size-9 pointer-coarse:size-(--target-touch) [&_svg:not([class*='size-'])]:size-4.5",
        // m-ai-a: a link-style button inside text or a row of text, with no box around it.
        // Underlined (a link among text is not told by its colour alone), with a little room so the focus ring
        // does not touch the letters, taken back by negative margins so the text stays in line.
        inline: "-mx-1 -my-0.5 h-auto rounded-sm px-1 py-0.5 underline underline-offset-4 has-[>svg]:px-1",
        // m-ai-a: the same, alone on its line ("Show all", "Back to sign-in"): a finger reaches it over the whole
        // --target-touch, round its middle.
        line: "touch-icon -mx-1 -my-0.5 h-auto rounded-sm px-1 py-0.5 underline underline-offset-4 has-[>svg]:px-1",
      },
      // m-ai-a: a long label wraps onto more lines instead of running out of the button (large text, phones). The
      // icon and the text flow as one line of text (Button wraps them in a span), so the icon stays beside the first
      // word instead of at the edge of a wide button. The icon's negative margins keep its line as tall as a line of
      // text, so the button is as tall with an icon or a spinner as without. `data-tall`, set by who measures the label:
      // three lines or more, which keep as much room above and below as at the sides.
      wrap: {
        true: "h-auto max-w-full text-center whitespace-normal data-tall:py-2.5 [&>[data-slot=button-label]>svg]:me-2 [&>[data-slot=button-label]>svg]:-my-1 [&>[data-slot=button-label]>svg]:inline-block [&>[data-slot=button-label]>svg]:align-middle",
        false: "",
      },
    },
    // m-ai-a: a wrapped button keeps its size's box, with a little room above and below several lines (one line is no taller
    // for it, its edge counted, so it stands level with the button beside it); its icon sits in the label span, so
    // has-[>svg] needs it named.
    compoundVariants: [
      { wrap: true, size: "default", class: "min-h-8.5 py-1.75 has-[>[data-slot=button-label]>svg]:px-3" },
      { wrap: true, size: "default", variant: ["outline", "field"], class: "py-[calc(--spacing(1.75)_-_var(--control-border))]" },
      { wrap: true, size: "xs", class: "min-h-6 py-0.5 has-[>[data-slot=button-label]>svg]:px-1.5" },
      { wrap: true, size: "sm", class: "min-h-7 py-1 has-[>[data-slot=button-label]>svg]:px-2.5" },
      { wrap: true, size: "lg", class: "min-h-10 py-2 has-[>[data-slot=button-label]>svg]:px-4" },
      { wrap: true, size: "xl", class: "min-h-13 py-3 has-[>[data-slot=button-label]>svg]:px-5" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
      wrap: false,
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  wrap = false,
  asChild = false,
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, wrap, className }))}
      {...props}
    >
      {wrap && !asChild ? <span data-slot="button-label">{children}</span> : children}
    </Comp>
  )
}

export { Button, buttonVariants }
