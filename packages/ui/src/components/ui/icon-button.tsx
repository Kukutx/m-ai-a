"use client"

import * as React from "react"
import { Button } from "./button"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/**
 * A button named by its tooltip, which would also describe it, and a screen reader say the same words twice: it is
 * described only by why it cannot be used now (`off`), with its tooltip open or not.
 */
function NamedButton({ off, ...props }: React.ComponentProps<typeof Button> & { off?: string | null | undefined }) {
  const why = React.useId()
  return (
    <>
      <Button type="button" data-off={off ? "" : undefined} {...props} aria-describedby={off ? why : undefined} />
      {off ? (
        <span id={why} hidden>
          {off}
        </span>
      ) : null}
    </>
  )
}

/** The press of a button that keeps its place and the focus but does nothing now: it does not send its form either. */
const still = (event: React.MouseEvent) => event.preventDefault()

/** Its tooltip: the name and, under it, why it cannot be used now. */
function NameTip({ name, off }: { name: string; off?: string | null | undefined }) {
  return (
    <TooltipContent>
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
        <NamedButton variant="ghost" size="icon" aria-label={name} off={off} aria-disabled={off ? true : undefined} onClick={off ? still : onClick} {...props} />
      </TooltipTrigger>
      <NameTip name={name} off={off} />
    </Tooltip>
  )
}

export { IconButton, NamedButton, NameTip, still }
