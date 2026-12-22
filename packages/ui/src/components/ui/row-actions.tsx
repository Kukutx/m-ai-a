"use client"

import * as React from "react"
import { cn } from "../../lib/utils"
import { Check, Ellipsis, type LucideIcon } from "lucide-react"
import { kitText } from "../../i18n"
import { Button } from "./button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./dropdown-menu"
import { Spinner } from "./spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/**
 * m-ai-a: what can be done with a row of a list, at every size of screen: an icon whose name shows on hover and on the
 * keyboard's focus, and is its accessible name (GitHub's, Linear's and Material's icon buttons). One action has one
 * icon in the whole console. What is rare, or has no icon people know, goes into «⋯» with its word (RowMenu), where a
 * touch screen, which has no hover, reads the icons' names too. A page's main action and a dialog's buttons keep their
 * words.
 */
function RowActions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="row-actions"
      // On a touch screen the buttons' own edges, and the bit of room that also answers round each, need the larger gap.
      className={cn("flex flex-wrap items-center gap-0.5 pointer-coarse:gap-1", className)}
      {...props}
    />
  )
}

type RowButtonProps = Omit<React.ComponentProps<typeof Button>, "variant" | "size" | "wrap" | "asChild" | "children" | "name" | "aria-describedby">

/** The tooltip would also describe its button, and a screen reader say the same words twice: they are its name. */
function NamedButton({ "aria-describedby": _tooltip, ...props }: React.ComponentProps<typeof Button>) {
  return <Button type="button" {...props} />
}

/**
 * One action. `name`: its tooltip, and its accessible name unless `aria-label` says more (which row it is about: it
 * starts with the same words). `danger`: a delete. `busy`: under way. `done`: once done, the same button, so the focus
 * stays on it, says so in words with a tick and does nothing more.
 */
function RowAction({
  icon: Icon,
  name,
  danger = false,
  busy = false,
  done,
  className,
  onClick,
  ...props
}: RowButtonProps & {
  icon: LucideIcon
  name: string
  danger?: boolean
  busy?: boolean
  done?: string | null
}) {
  const [open, setOpen] = React.useState(false)
  return (
    <Tooltip open={open && !done} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <NamedButton
          variant={done ? "ghost" : danger ? "action-danger" : "action"}
          size={done ? "sm" : "action"}
          wrap={Boolean(done)}
          aria-label={done || name}
          aria-busy={busy || undefined}
          aria-disabled={done ? true : undefined}
          onClick={done ? undefined : onClick}
          className={cn(done && "max-w-full", className)}
          {...props}
        >
          {done ? <Check aria-hidden="true" /> : busy ? <Spinner aria-hidden="true" /> : <Icon aria-hidden="true" />}
          {done}
        </NamedButton>
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  )
}

interface RowMenuAction {
  id: string
  icon: LucideIcon
  name: string
  /** A delete: in the danger colour, under a line of its own. */
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}

/** The row's other actions, each with its icon and its word. `label`: the «⋯»'s accessible name, which names the row. */
function RowMenu({
  label,
  actions,
  ...props
}: RowButtonProps & {
  label: string
  actions: readonly RowMenuAction[]
}) {
  if (!actions.length) return null
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <NamedButton variant="action" size="action" aria-label={label} {...props}>
              <Ellipsis aria-hidden="true" />
            </NamedButton>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{kitText("More actions")}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        {actions.map(({ id, icon: Icon, name, danger, disabled, onSelect }, i) => (
          <React.Fragment key={id}>
            {danger && i > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem variant={danger ? "destructive" : "default"} disabled={disabled} onSelect={onSelect}>
              <Icon aria-hidden="true" />
              {name}
            </DropdownMenuItem>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export { RowAction, RowActions, RowMenu, type RowMenuAction }
