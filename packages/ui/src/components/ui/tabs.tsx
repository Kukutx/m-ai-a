"use client"

import * as React from "react"
import { Tabs as TabsPrimitive } from "radix-ui"
import { cn } from "../../lib/utils"

// m-ai-a: shadcn's tabs drawn as the designer's segmented choice (toggle.tsx, outline): the tabs sit in a groove, the
// chosen one is a raised card with its text in the primary and a primary border (3:1 against the groove, WCAG
// 1.4.11). The list wraps onto a second line instead of scrolling sideways, and a tab
// wider than the page (large text on a phone) wraps its words. Arrow keys, Home and End move between
// the tabs (one tab stop for the list), as Radix does.
function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("flex flex-col gap-3", className)} {...props} />
}

function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn("inline-flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-xl bg-track p-1 text-foreground", className)}
      {...props}
    />
  )
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "inline-flex min-h-7.5 max-w-full items-center justify-center gap-1.5 rounded-lg border border-transparent px-3.5 py-1 text-sm font-medium transition-[color,box-shadow] outline-none pointer-coarse:min-h-(--target-touch) hover:text-heading focus-visible:z-10 focus-visible:border-ring focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:border-primary data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-primary data-[state=active]:shadow-md [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content data-slot="tabs-content" className={cn("flex flex-col gap-4 outline-none", className)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
