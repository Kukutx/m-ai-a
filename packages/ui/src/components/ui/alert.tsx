import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"

const alertVariants = cva(
  // m-ai-a: from sm up its words start where those of a table and of a small card do (4.5).
  "relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-lg border px-4 py-3 sm:px-4.5 text-sm has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] has-[>svg]:gap-x-3 [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-current",
  {
    variants: {
      variant: {
        default: "bg-card text-card-foreground",
        // m-ai-a: the designer's error message: her error colour on its soft surface, no frame.
        destructive:
          "border-transparent bg-destructive-soft text-destructive *:data-[slot=alert-description]:text-destructive [&>svg]:text-current",
        // m-ai-a: a warning (the session ended): her warning colour on its soft surface, with a line at the start.
        warning:
          "border-transparent border-s-4 border-s-warning-line bg-warning-soft text-warning *:data-[slot=alert-description]:text-warning [&>svg]:text-current",
        // m-ai-a: a hint that helps (where a mail may have gone): the primary on the quiet tinted surface.
        info: "border-transparent bg-accent text-primary *:data-[slot=alert-description]:text-primary [&>svg]:text-current",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      data-variant={variant}
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  )
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn(
        // m-ai-a: the title wraps (shadcn cuts it to one line), so an error is read whole at any text size.
        "col-start-2 min-h-4 font-medium tracking-tight",
        className
      )}
      {...props}
    />
  )
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "col-start-2 grid justify-items-start gap-1 text-sm text-muted-foreground [&_p]:leading-relaxed",
        className
      )}
      {...props}
    />
  )
}

export { Alert, AlertTitle, AlertDescription }
