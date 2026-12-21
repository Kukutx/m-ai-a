"use client"

import * as React from "react"
import { Switch as SwitchPrimitive } from "radix-ui"
import { cn } from "../../lib/utils"

/**
 * shadcn's switch (new-york) in the designer's shape: 34 × 20 with a 16 knob; on, it takes the main buttons' fill
 * (the theme's gradient, or the flat primary). Off, its groove is the border colour of controls (3:1 against the
 * surface, WCAG 1.4.11). Label it with a <label htmlFor> or aria-label, as any control. On a touch screen it also
 * answers a finger just outside it (touch-target), as the kit's buttons do.
 */
function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer touch-target relative inline-flex h-5 w-8.5 shrink-0 items-center rounded-pill border border-transparent transition-all outline-none focus-visible:border-ring focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
        "data-[state=checked]:bg-primary data-[state=checked]:bg-(image:--button-fill) data-[state=unchecked]:bg-input",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-4 rounded-full shadow-xs ring-0 transition-transform data-[state=checked]:translate-x-4 data-[state=checked]:bg-button-foreground data-[state=unchecked]:translate-x-0.5 data-[state=unchecked]:bg-card"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
