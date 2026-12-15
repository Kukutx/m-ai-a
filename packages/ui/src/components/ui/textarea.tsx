import * as React from "react"
import { cn } from "../../lib/utils"

// m-ai-a: shadcn's textarea with the designer's field (as input.tsx): the field surface, the theme's control border
// (at 3:1), a larger radius, the placeholder colour; it grows with its text (a page caps it with a max-h class).
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border-(length:--control-border) border-input bg-field px-3 py-2 text-base transition-[color,box-shadow] outline-none placeholder:text-placeholder disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "focus-visible:border-ring focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
