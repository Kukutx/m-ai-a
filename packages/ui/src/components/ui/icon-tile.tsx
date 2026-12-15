import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"

/**
 * m-ai-a: the designer's state icon on the sign-in pages: an icon on a soft square (the brand's for a step, green
 * when done, amber for a warning). Decoration: the heading beside it says the same, so it is hidden from screen readers.
 */
const iconTileVariants = cva("grid shrink-0 place-items-center", {
  variants: {
    tone: {
      brand: "bg-accent text-primary",
      success: "bg-success-soft text-success",
      warning: "bg-warning-soft text-warning",
      destructive: "bg-destructive-soft text-destructive",
    },
    size: {
      default: "size-14 rounded-xl [&>svg]:size-7",
      sm: "size-8 rounded-md [&>svg]:size-4",
    },
  },
  defaultVariants: { tone: "brand", size: "default" },
})

function IconTile({ className, tone, size, ...props }: React.ComponentProps<"span"> & VariantProps<typeof iconTileVariants>) {
  return <span data-slot="icon-tile" aria-hidden="true" className={cn(iconTileVariants({ tone, size }), className)} {...props} />
}

export { IconTile }
