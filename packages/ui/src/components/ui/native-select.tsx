import * as React from "react"
import { ChevronDownIcon } from "lucide-react"
import { cn } from "../../lib/utils"
import { Spinner } from "./spinner"

// m-ai-a: shadcn's native select with the designer's field (as input.tsx). The browser's own list opens, which on a
// phone is the system's picker: comfortable with a thumb and read by every screen reader. `busy`: what was chosen is being
// read; a ring turns where the arrow stands, so nothing moves (who uses it says so to screen readers).
function NativeSelect({ className, busy = false, ...props }: React.ComponentProps<"select"> & { busy?: boolean }) {
  const end = "pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground select-none"
  return (
    <div className={cn("group/native-select relative w-fit has-[select:disabled]:opacity-50", className)} data-slot="native-select-wrapper">
      <select
        data-slot="native-select"
        className={cn(
          "h-9 pointer-coarse:min-h-(--target-touch) w-full min-w-0 appearance-none truncate rounded-lg border-(length:--control-border) border-input bg-field py-1 ps-3 pe-9 text-base transition-[color,box-shadow] outline-none disabled:pointer-events-none disabled:cursor-not-allowed md:text-sm",
          "focus-visible:border-ring focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50",
          "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40"
        )}
        {...props}
      />
      {busy ? <Spinner aria-hidden="true" className={cn(end, "motion-reduce:animate-none")} /> : <ChevronDownIcon aria-hidden="true" className={end} />}
    </div>
  )
}

function NativeSelectOption({ ...props }: React.ComponentProps<"option">) {
  return <option data-slot="native-select-option" {...props} />
}

export { NativeSelect, NativeSelectOption }
