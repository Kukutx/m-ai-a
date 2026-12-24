import { cn } from "../../lib/utils"
import { kitText } from "../../i18n" // m-ai-a: the kit's few texts in the console's language
import { Loader2Icon } from "lucide-react"

// m-ai-a: `quiet` for one beside what it reads again, where nothing is pressed: in the quiet colour, and still where the
// person asks for less movement (words say it too).
function Spinner({ className, quiet = false, ...props }: React.ComponentProps<"svg"> & { quiet?: boolean }) {
  return (
    <Loader2Icon
      role="status"
      aria-label={kitText("Loading")}
      className={cn("size-4 animate-spin", quiet && "text-muted-foreground motion-reduce:animate-none", className)}
      {...props}
    />
  )
}

export { Spinner }
