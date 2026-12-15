"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"
import { Label as LabelPrimitive } from "radix-ui"

// m-ai-a: `option` is the label beside a checkbox or radio button: regular weight, and it may wrap. `strong` is a
// field's name on the sign-in pages, in the heading colour and semibold as the designer drew them.
const labelVariants = cva(
  "flex items-center gap-2 text-sm select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "leading-none font-medium",
        option: "leading-snug font-normal",
        strong: "leading-snug font-semibold text-heading",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Label({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Root> & VariantProps<typeof labelVariants>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      data-variant={variant}
      className={cn(labelVariants({ variant, className }))}
      {...props}
    />
  )
}

export { Label }
