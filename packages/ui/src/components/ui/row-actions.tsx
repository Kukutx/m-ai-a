"use client"

import * as React from "react"
import { cn } from "../../lib/utils"
import { Check } from "lucide-react"
import { kitText } from "../../i18n"
import { ACTION_ICONS, CLEAR_ALONE, type ActionName } from "./action-icons"
import type { Button } from "./button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./dropdown-menu"
import { NamedButton, NameTip, still } from "./icon-button"
import { Spinner } from "./spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/**
 * m-ai-a: what can be done with a row of a list, at every size of screen: an icon whose name shows on hover and on the
 * keyboard's focus, and is its accessible name (GitHub's, Linear's and Material's icon buttons). One action has one
 * icon in the whole console (action-icons.ts). What is rare goes into «⋯» with its word (RowMenu), which names every
 * action of the row: where nothing hovers (a touch screen, a phone's width), only the first action whose icon is clear
 * alone stays outside it, so a row with another gives a menu for there (`touchOnly`). A page's main action and a
 * dialog's buttons keep their words.
 */
function RowActions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="row-actions"
      // On a touch screen the buttons' own edges, and the bit of room that also answers round each, need the larger gap.
      // In a table's cell, as narrow as it can be, they stay side by side.
      className={cn("row-actions flex flex-wrap items-center gap-0.5 in-[td]:w-max pointer-coarse:gap-1", className)}
      {...props}
    />
  )
}

/**
 * Where a row of a list is opened (a phone's: DataTable.tsx): there its actions have room, so what is outside «⋯» is a
 * button with its word, and both have an edge, as nothing there hovers to say that they can be pressed.
 */
const Opened = React.createContext(false)
const OpenedRowActions = ({ children }: { children: React.ReactNode }) => <Opened.Provider value>{children}</Opened.Provider>

type RowButtonProps = Omit<React.ComponentProps<typeof Button>, "variant" | "size" | "wrap" | "asChild" | "children" | "name" | "title" | "disabled" | "aria-describedby">

/**
 * One action. `action`: what it does, which gives its icon. `name`: its tooltip, and its accessible name unless
 * `aria-label` says more (which row it is about: it starts with the same words). `danger`: a delete. `busy`: under way.
 * `done`: once done, the same button, so the focus stays on it, says so in words with a tick and does nothing more.
 * `off`: why it cannot be used now: it keeps its place and the focus, does nothing, and its tooltip says why.
 */
function RowAction({
  action,
  name,
  danger = false,
  busy = false,
  done,
  off: why,
  className,
  onClick,
  ...props
}: RowButtonProps & {
  action: ActionName
  name: string
  danger?: boolean
  busy?: boolean
  done?: string | null
  off?: string | null
}) {
  const [open, setOpen] = React.useState(false)
  const Icon = ACTION_ICONS[action]
  const off = done ? null : why
  const worded = React.useContext(Opened) && !done
  return (
    <Tooltip open={open && !done && (!worded || Boolean(off))} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <NamedButton
          // Done, it is words like others of the row, with no box: two of them in a row look alike. At once: a weight
          // and a size on their way would change the line's width under the eye.
          variant={done ? null : worded ? "outline" : danger ? "action-danger" : "action"}
          size={done ? null : worded ? "default" : "action"}
          data-row-action={done ? undefined : worded || CLEAR_ALONE.has(action) ? "clear" : ""}
          data-done={done ? "" : undefined}
          aria-label={done || name}
          aria-busy={busy || undefined}
          off={off}
          aria-disabled={done || off ? true : undefined}
          onClick={done || off ? still : onClick}
          className={cn(done && "max-w-full min-w-0 shrink items-start justify-start gap-1.5 py-1 text-left text-xs font-normal whitespace-normal text-muted-foreground transition-none", className)}
          {...props}
        >
          {done ? <Check aria-hidden="true" className="h-lh w-4" /> : busy ? <Spinner aria-hidden="true" /> : <Icon aria-hidden="true" />}
          {done ? <span className="min-w-0 wrap-break-word">{done}</span> : worded ? name : null}
        </NamedButton>
      </TooltipTrigger>
      <NameTip name={name} off={off} />
    </Tooltip>
  )
}

interface RowMenuAction {
  id: string
  action: ActionName
  name: string
  /** A delete: in the danger colour, under a line of its own. */
  danger?: boolean
  /** Why it cannot be used now: said under its word, for a finger too. */
  off?: string | null
  onSelect: () => void
}

/**
 * The row's actions, those outside too, each with its icon and its word. `label`: the «⋯»'s accessible name, which says
 * the row it is about. `touchOnly`: where a pointer hovers they are all icons outside, and need no menu; where none does,
 * it is there unless the row has one action, clear alone. What is done is not among them: the row says it, and the «⋯»
 * goes with the last thing to do (the focus then goes to what the row says is done, lib/return-focus.ts).
 */
function RowMenu({
  label,
  actions,
  touchOnly = false,
  className,
  ...props
}: RowButtonProps & {
  label?: string | undefined
  actions: readonly RowMenuAction[]
  touchOnly?: boolean
}) {
  const opened = React.useContext(Opened)
  const [only, ...others] = actions
  if (!only || (touchOnly && !others.length && CLEAR_ALONE.has(only.action))) return null
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <NamedButton variant={opened ? "outline" : "action"} size="action" data-row-menu="" aria-label={label ?? kitText("More actions")} className={cn(touchOnly && "hovers:hidden", opened && "size-8.5", className)} {...props}>
              <ACTION_ICONS.more aria-hidden="true" />
            </NamedButton>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{kitText("More actions")}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        {actions.map(({ id, action, name, danger, off, onSelect }, i) => {
          const Icon = ACTION_ICONS[action]
          return (
            <React.Fragment key={id}>
              {danger && i > 0 ? <DropdownMenuSeparator /> : null}
              {/* Off, its name is faded and the reason is not. */}
              <DropdownMenuItem variant={danger ? "destructive" : "default"} disabled={Boolean(off)} className={off ? "data-[disabled]:opacity-100" : undefined} onSelect={onSelect}>
                <Icon aria-hidden="true" className={off ? "opacity-50" : undefined} />
                {off ? (
                  <span className="min-w-0">
                    <span className="block opacity-50">{name}</span>
                    <span className="block text-xs text-muted-foreground">{off}</span>
                  </span>
                ) : (
                  name
                )}
              </DropdownMenuItem>
            </React.Fragment>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export { ACTION_ICONS, OpenedRowActions, RowAction, RowActions, RowMenu, type ActionName, type RowMenuAction }
