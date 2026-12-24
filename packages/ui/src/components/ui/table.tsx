"use client"

import * as React from "react"
import { cn } from "../../lib/utils"

function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

// m-ai-a: a row of two lines, two <tr> that read as one: no rule between them, lit together (`first`, then `rest`),
// under a pointer that hovers only: after a tap the half that was not touched stayed lit.
const rowPart = {
  first: "border-0 [@media(hover:hover)]:has-[+tr:hover]:bg-muted/50",
  rest: "[&>td]:pt-0 [@media(hover:hover)]:[tr:hover+&]:bg-muted/50 [tr:has([aria-expanded=true])+&]:bg-muted/50",
}

function TableRow({ className, part, ...props }: React.ComponentProps<"tr"> & { part?: keyof typeof rowPart }) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        // m-ai-a: rows parted by the quiet inner line; the header's own line is the card's border colour.
        "border-b border-divider transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted [thead_&]:border-border [thead_&]:hover:bg-transparent",
        part && rowPart[part],
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        // m-ai-a: cells wrap (no sideways scrolling at large text) and the outer ones keep off the frame.
        // m-ai-a: headings as small upper-case labels (the designer's 10.5 px, here the theme's smallest text).
        "h-10 px-3 text-left align-middle text-2xs font-semibold tracking-label text-muted-foreground uppercase first:pl-4.5 last:pr-4.5 [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-0.5",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "px-3 py-2.75 align-middle first:pl-4.5 last:pr-4.5 [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-0.5",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
