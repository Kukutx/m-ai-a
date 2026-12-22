"use client"

import * as React from "react"
import { Button } from "./button"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/**
 * A button named by its tooltip. The tooltip would also describe it, and a screen reader say the same words twice: it
 * does only when it says more (`off`, why the button cannot be used now).
 */
function NamedButton({ "aria-describedby": tooltip, off, ...props }: React.ComponentProps<typeof Button> & { off?: string | null | undefined }) {
  return <Button type="button" data-off={off ? "" : undefined} aria-describedby={off ? tooltip : undefined} {...props} />
}

/** Its tooltip: the name and, under it, why it cannot be used now. */
function NameTip({ name, off }: { name: string; off?: string | null | undefined }) {
  return (
    <TooltipContent aria-label={off || undefined}>
      {name}
      {off ? <span className="block font-normal">{off}</span> : null}
    </TooltipContent>
  )
}

/**
 * m-ai-a: a button that is only an icon, outside a list's rows (there it is a RowAction). `name` shows on hover and on
 * the keyboard's focus, and is its accessible name. `off`: as RowAction's.
 */
function IconButton({
  name,
  off,
  onClick,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "name" | "title" | "wrap" | "asChild" | "disabled" | "aria-label" | "aria-describedby"> & { name: string; off?: string | null }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <NamedButton variant="ghost" size="icon" aria-label={name} off={off} aria-disabled={off ? true : undefined} onClick={off ? undefined : onClick} {...props} />
      </TooltipTrigger>
      <NameTip name={name} off={off} />
    </Tooltip>
  )
}

export { IconButton, NamedButton, NameTip }
