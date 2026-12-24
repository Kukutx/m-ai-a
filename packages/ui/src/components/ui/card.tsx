import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"

function Card({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"div"> & { size?: "default" | "sm" }) {
  return (
    <div
      data-slot="card"
      data-size={size}
      className={cn(
        // size="sm" (as shadcn's newer card): less space inside, for a figure or a short fact. At rest a card is flat: its
        // border tells it from the page, a shadow is for what floats.
        "group/card flex flex-col gap-4 rounded-xl border bg-card py-5 text-card-foreground data-[size=sm]:gap-2 data-[size=sm]:py-4",
        className
      )}
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "@container/card-header grid auto-rows-min grid-rows-[auto_auto] items-start gap-2 px-5 group-data-[size=sm]/card:px-4.5 has-data-[slot=card-action]:grid-cols-[1fr_auto] [.border-b]:pb-5",
        className
      )}
      {...props}
    />
  )
}

// m-ai-a: titles and figures in the heading font and colour (the designer's Outfit 600 for titles, 700 for figures).
// The line height comes after the size in each variant: tailwind-merge drops a `leading-*` that a later `text-*` follows.
const cardTitleVariants = cva("font-heading font-semibold text-heading", {
  variants: {
    variant: {
      default: "text-lg leading-tight",
      /**
       * A figure on a dashboard card: large, digits of equal width. m-ai-a: `data-fit` (xl, lg, base) steps it down, set
       * by the console's row of tiles for every figure of a row when one of them does not fit at this size.
       */
      figure: "text-2xl leading-none font-bold tabular-nums data-[fit=xl]:text-xl data-[fit=lg]:text-lg data-[fit=base]:text-base",
      /**
       * m-ai-a: a long figure (two numbers, "98.765.432 / 12.345.678"): the figure's size, stepped down with its row only
       * when it does not fit on one line (`data-fit`, as above); at the smallest it breaks where its markup allows.
       */
      "figure-fit": "text-2xl leading-none font-bold tabular-nums data-[fit=xl]:text-xl data-[fit=lg]:text-lg data-[fit=base]:text-base",
    },
  },
  defaultVariants: { variant: "default" },
})

function CardTitle({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof cardTitleVariants>) {
  return (
    <div
      data-slot="card-title"
      data-variant={variant ?? "default"}
      className={cn(cardTitleVariants({ variant }), className)}
      {...props}
    />
  )
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className
      )}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-5 group-data-[size=sm]/card:px-4.5", className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn("flex items-center px-5 group-data-[size=sm]/card:px-4.5 [.border-t]:pt-5", className)}
      {...props}
    />
  )
}

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
