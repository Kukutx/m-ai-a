import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"

// m-ai-a: `code` is a field for a recovery code, `otp` for a one-time code (spaced digits); both large and monospaced.
const inputVariants = cva("", {
  variants: {
    variant: {
      default: "",
      code: "h-11 font-mono text-lg md:text-lg",
      otp: "h-11 font-mono text-lg tracking-code md:text-lg",
    },
  },
  defaultVariants: {
    variant: "default",
  },
})

function Input({ className, type, variant = "default", ...props }: React.ComponentProps<"input"> & VariantProps<typeof inputVariants>) {
  return (
    <input
      type={type}
      data-slot="input"
      data-variant={variant}
      className={cn(
        // m-ai-a: the designer's field: the field surface, the theme's control border (at 3:1), a larger radius.
        "h-9 w-full min-w-0 rounded-lg border-(length:--control-border) border-input bg-field px-3 py-1 text-base transition-[color,box-shadow] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "focus-visible:border-ring focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
        inputVariants({ variant }),
        className
      )}
      {...props}
    />
  )
}

export { Input }
