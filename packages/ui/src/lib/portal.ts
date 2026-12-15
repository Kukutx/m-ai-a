/**
 * Where menus, dialogs, drawers and tooltips open. By default the page's body; inside a <PortalContainer> its own
 * element, so they take that area's theme (the gallery shows light and dark side by side).
 */
import * as React from "react"

const Ctx = React.createContext<HTMLElement | null>(null)

export function PortalContainer({ container, children }: { container: HTMLElement | null; children: React.ReactNode }) {
  return React.createElement(Ctx.Provider, { value: container }, children)
}

/** The element to open in; undefined means the body. */
export const usePortalContainer = (): HTMLElement | undefined => React.useContext(Ctx) ?? undefined
