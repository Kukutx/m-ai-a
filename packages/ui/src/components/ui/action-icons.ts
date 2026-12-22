import {
  ArrowRight,
  Code,
  Ellipsis,
  ExternalLink,
  Eye,
  FileText,
  History,
  Info,
  List,
  ListPlus,
  MessageSquarePlus,
  MessageSquareText,
  MessagesSquare,
  Pause,
  Pencil,
  Play,
  Power,
  RefreshCw,
  ScrollText,
  Send,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Unlink,
  Upload,
  Wrench,
  type LucideIcon,
} from "lucide-react"

/**
 * m-ai-a: the icon of each action, one for the whole console: a page says what its button does (RowAction's and
 * RowMenu's `action`), not which picture it has. Two actions never share a picture (test/row-actions.test.tsx). A new
 * action is a line here. The classic console has drawings of its own (static/admin/lib/ui.js) until it takes this table.
 */
export const ACTION_ICONS = {
  // Changes
  /** Edit, write, correct, change, rename. */
  edit: Pencil,
  /** Read a source again now. */
  sync: RefreshCw,
  upload: Upload,
  /** Delete, remove, revoke. */
  delete: Trash2,
  /** Undo a step already taken: a deletion called off. */
  restore: Undo2,
  pause: Pause,
  /** Resume, reactivate, enable, disable, switch off. */
  power: Power,
  setUp: SlidersHorizontal,
  disconnect: Unlink,
  /** Add a question to those the chat suggests. */
  suggest: MessageSquarePlus,
  /** Add to a set of tests: a plus on a list. Not a tick, which says «done». */
  addToTestSet: ListPlus,

  // Tries
  /** «Test»: runs it here (an action, a set of tests, a source's address) and shows the result on this page. */
  test: Play,
  /** «Try» («Apri la prova»): opens the widget's test page, in a tab of its own. Nothing is run or sent from this page. */
  tryIt: ExternalLink,
  /** «Send a test»: a message leaves for a webhook or a channel. */
  sendTest: Send,

  // What opens
  /** The page of what the row is about. */
  open: ArrowRight,
  conversation: MessagesSquare,
  /** Read an answer someone wrote. */
  see: Eye,
  details: Info,
  documents: FileText,
  answers: MessageSquareText,
  tools: Wrench,
  embed: Code,
  deliveries: List,
  /** Earlier versions of one thing. */
  history: History,
  /** The activity log: who did what. */
  activity: ScrollText,
  more: Ellipsis,
} as const satisfies Record<string, LucideIcon>

export type ActionName = keyof typeof ACTION_ICONS

/** Clear without its name: a phone has no hover to say it, and shows only one of these outside a row's menu. */
export const CLEAR_ALONE: ReadonlySet<ActionName> = new Set<ActionName>(["edit", "sync", "upload"])
