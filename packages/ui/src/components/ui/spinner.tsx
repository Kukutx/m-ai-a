import { cn } from "../../lib/utils"
import { kitText } from "../../i18n" // m-ai-a: the kit's few texts in the console's language
import { Loader2Icon } from "lucide-react"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <Loader2Icon
      role="status"
      aria-label={kitText("Loading")}
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  )
}

export { Spinner }
