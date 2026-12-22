import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"

// m-ai-a: `code` is a field for a recovery code, `otp` for a one-time code (spaced digits); both large and monospaced.
// `inputSize="lg"`: the sign-in pages' fields (the designer's 50 px; a one-time code 64 px, in large heading digits).
const inputVariants = cva("", {
  variants: {
    variant: {
      default: "",
      code: "h-11 font-mono text-lg md:text-lg",
      otp: "h-11 font-mono text-lg tracking-code md:text-lg",
    },
    inputSize: {
      default: "",
      lg: "h-12.5 rounded-xl px-3.5 text-base md:text-base",
    },
  },
  compoundVariants: [
    { variant: "otp", inputSize: "lg", class: "h-16 text-center font-heading text-3xl font-semibold md:text-3xl" },
    { variant: "code", inputSize: "lg", class: "h-14 text-center md:text-lg" },
  ],
  defaultVariants: {
    variant: "default",
    inputSize: "default",
  },
})

function Input({
  className,
  type,
  variant = "default",
  inputSize = "default",
  ...props
}: React.ComponentProps<"input"> & VariantProps<typeof inputVariants>) {
  return (
    <input
      type={type}
      data-slot="input"
      data-variant={variant}
      data-size={inputSize}
      className={cn(
        // m-ai-a: the designer's field: the field surface, the theme's control border (at 3:1), a larger radius.
        "h-9 pointer-coarse:min-h-(--target-touch) w-full min-w-0 rounded-lg border-(length:--control-border) border-input bg-field px-3 py-1 text-base transition-[color,box-shadow] outline-none selection:bg-primary selection:text-primary-foreground placeholder:text-placeholder disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "focus-visible:border-ring focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50",
        // m-ai-a: a search field's clear button (Chromium, Safari) keeps its room while hidden, which cut the end of the
        // placeholder («Titolo o visitator»); while the placeholder shows there is nothing to clear, so it takes none.
        "[&:placeholder-shown::-webkit-search-cancel-button]:hidden",
        // m-ai-a: a file field's own button looks like the small outline button (the theme's primary on the card), so it
        // reads as something to press in every theme; its words stay the browser's.
        "file:me-3 file:inline-flex file:h-6.5 file:cursor-pointer file:items-center file:rounded-md file:border-(length:--control-border) file:border-solid file:border-primary file:bg-card file:px-3 file:text-xs file:font-semibold file:text-primary file:transition-colors file:hover:bg-accent",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
        inputVariants({ variant, inputSize }),
        className
      )}
      {...props}
    />
  )
}

export { Input }
