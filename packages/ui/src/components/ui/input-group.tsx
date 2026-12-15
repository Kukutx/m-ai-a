import * as React from "react"
import { cn } from "../../lib/utils"

/**
 * m-ai-a: a field with an icon at its start and an action at its end (the designer's sign-in fields: an envelope
 * before the e-mail, "Show" in the password). The icon is decoration (hidden from screen readers: the label says
 * what the field is); the field leaves room for both.
 */
function InputGroup({
  icon,
  action,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & { icon?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div
      data-slot="input-group"
      className={cn(
        "relative w-full",
        icon && "[&>[data-slot=input]]:ps-11",
        action && "[&>[data-slot=input]]:pe-22",
        className
      )}
      {...props}
    >
      {icon ? (
        <span
          data-slot="input-group-icon"
          aria-hidden="true"
          className="pointer-events-none absolute start-3.5 top-1/2 flex -translate-y-1/2 text-muted-foreground [&>svg]:size-4.5"
        >
          {icon}
        </span>
      ) : null}
      {children}
      {action ? <div className="absolute end-1.5 top-1/2 flex -translate-y-1/2">{action}</div> : null}
    </div>
  )
}

/** A small text button inside a field ("Show"), in the primary colour, as tall as the target needs; tinted while pressed. */
function InputGroupButton({ className, type = "button", ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type={type}
      data-slot="input-group-button"
      className={cn(
        "inline-flex h-9.5 min-w-(--target-min) items-center justify-center rounded-md px-2.5 text-sm font-semibold text-primary outline-none hover:bg-accent focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 aria-pressed:bg-accent",
        className
      )}
      {...props}
    />
  )
}

export { InputGroup, InputGroupButton }
