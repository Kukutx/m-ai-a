"use client"

import * as React from "react"
import { Button } from "./button"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/** The tooltip would also describe its button, and a screen reader say the same words twice: they are its name. */
function NamedButton({ "aria-describedby": _tooltip, ...props }: React.ComponentProps<typeof Button>) {
  return <Button type="button" {...props} />
}

/**
 * m-ai-a: a button that is only an icon, outside a list's rows (there it is a RowAction). `name` shows on hover and on
 * the keyboard's focus, and is its accessible name.
 */
function IconButton({ name, ...props }: Omit<React.ComponentProps<typeof Button>, "name" | "title" | "wrap" | "asChild" | "aria-label" | "aria-describedby"> & { name: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <NamedButton variant="ghost" size="icon" aria-label={name} {...props} />
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  )
}

export { IconButton, NamedButton }
