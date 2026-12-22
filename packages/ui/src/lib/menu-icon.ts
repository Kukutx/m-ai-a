import { ICON_LINE, MENU_ICONS } from "@m-ai-a/tokens"
import { createLucideIcon, type LucideIcon } from "lucide-react"

/** An icon of the side menu, drawn once for both consoles (packages/tokens/src/icons.ts). */
export const menuIcon = (name: keyof typeof MENU_ICONS): LucideIcon =>
  createLucideIcon(name, [["path", { d: MENU_ICONS[name], strokeWidth: ICON_LINE, key: name }]])
