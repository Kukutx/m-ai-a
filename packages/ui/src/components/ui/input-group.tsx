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
  unit,
  unitId,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & { icon?: React.ReactNode; action?: React.ReactNode; unit?: React.ReactNode; unitId?: string }) {
  return (
    <div
      data-slot="input-group"
      className={cn(
        "relative w-full",
        icon && "[&>[data-slot=input]]:ps-11",
        action && "[&>[data-slot=input]]:pe-22",
        unit && "[&>[data-slot=input]]:pe-16",
        className
      )}
      {...props}
    >
      {/* m-ai-a (docs/console-form-pattern.md, rule 8): a unit (a currency, minutes) at the field's end, in its frame;
          the field names it in its description (unitId), so it is read with the value. */}
      {unit ? (
        <span
          id={unitId}
          data-slot="input-group-unit"
          className="pointer-events-none absolute end-3 top-1/2 max-w-12 -translate-y-1/2 truncate text-sm text-muted-foreground"
        >
          {unit}
        </span>
      ) : null}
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

/**
 * A small text button inside a field ("Show"), in the primary colour, tinted while pressed. It is lower than its field, so
 * the field's edge stays in sight; on a touch screen it answers over --target-touch all the same.
 */
function InputGroupButton({ className, type = "button", ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type={type}
      data-slot="input-group-button"
      className={cn(
        "relative touch-target touch-icon inline-flex h-9.5 min-w-(--target-min) items-center justify-center rounded-md px-2.5 text-sm font-semibold text-primary outline-none hover:bg-accent focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 aria-pressed:bg-accent",
        className
      )}
      {...props}
    />
  )
}

export { InputGroup, InputGroupButton }
