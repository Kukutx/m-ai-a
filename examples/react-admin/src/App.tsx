import { MAiA, useMAiA } from "@m-ai-a/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { TICKETS, findTicket, type Status, type Ticket } from "./data";
import { navigate, useRoute } from "./router";

// The assistant server and the widget, from .env.local (see README.md).
const SERVER: string | undefined = import.meta.env.VITE_MAIA_SERVER;
const WIDGET: string | undefined = import.meta.env.VITE_MAIA_WIDGET;

/** A phone or a narrow window (the width follows the text size, as in styles.css): the assistant is a sheet over the page. */
const narrowQuery = matchMedia("(max-width: 48em)");
const useNarrow = () =>
  useSyncExternalStore(
    (changed) => {
      narrowQuery.addEventListener("change", changed);
      return () => narrowQuery.removeEventListener("change", changed);
    },
    () => narrowQuery.matches,
  );

/** The signed-in user's token for the assistant, from the panel's own backend (here dev-token.mjs); null: not signed in. */
async function assistantToken(): Promise<string | null> {
  const res = await fetch("/api/assistant-token", { credentials: "same-origin" });
  return res.ok ? res.text() : null;
}

export function App() {
  const route = useRoute();
  const maia = useMAiA();
  const narrow = useNarrow();
  // The column's last state on a wide screen; on a narrow one the sheet starts closed (it would cover the page).
  const [panel, setPanel] = useState(() => !narrowQuery.matches && localStorage.getItem("example:assistant") !== "closed");
  const sheet = narrow && panel;
  const toggleButton = useRef<HTMLButtonElement>(null);
  // The sheet covers what had the focus ("Ask the assistant about it"): the focus goes to the button that closes it.
  useEffect(() => {
    const had = document.activeElement;
    if (sheet && (!had || had === document.body || had.closest("[inert]"))) toggleButton.current?.focus();
  }, [sheet]);
  const ticketId = /^\/tickets\/([\w-]+)$/.exec(route)?.[1];
  const page = ticketId ? "ticket" : route.startsWith("/tickets") ? "tickets" : "overview";

  // Who is signed in: the chat asks for a token when it needs one.
  useEffect(() => maia.identify(assistantToken), [maia]);

  // Where the user is, sent with each question as labels (never personal data).
  useEffect(() => maia.setContext({ attributes: ticketId ? { page, ticket: ticketId } : { page } }), [maia, page, ticketId]);

  // Something the assistant can do in this panel: open a ticket on screen.
  useEffect(
    () =>
      maia.registerTool<{ id: string }>({
        name: "open_ticket",
        // The first sentence is what the user sees while it runs (up to 60 characters): kept short.
        description: "Opens a ticket on screen. Use it when the user asks to see or open a ticket, by its id (for example T-1042).",
        parameters: {
          type: "object",
          properties: { id: { type: "string", description: "The ticket id, for example T-1042." } },
          required: ["id"],
          additionalProperties: false,
        },
        // The arguments come from the model: checked here like any other input.
        handler: ({ id }) => {
          const ticket = typeof id === "string" ? findTicket(id) : undefined;
          if (!ticket) return { opened: false, reason: `There is no ticket ${String(id)}.` };
          navigate(`/tickets/${ticket.id}`);
          return { opened: true, id: ticket.id, subject: ticket.subject, status: ticket.status };
        },
      }),
    [maia],
  );

  const togglePanel = () => {
    if (!narrow) localStorage.setItem("example:assistant", panel ? "closed" : "open");
    setPanel(!panel);
  };
  const askAbout = (ticket: Ticket) => {
    setPanel(true);
    maia.ask(`What should I check first for a ticket about "${ticket.subject}"?`);
  };

  return (
    <div className={panel ? "shell with-panel" : "shell"}>
      <header className="topbar">
        <a className="brand" href="#/">
          <span className="brand-mark" aria-hidden="true">B</span>
          Back office
        </a>
        <span className="env">Example</span>
        <div className="topbar-end">
          {/* On a narrow screen, with the sheet open, the same button closes it (where it was opened). */}
          <button
            ref={toggleButton}
            type="button"
            className="toggle"
            aria-expanded={panel}
            aria-controls={panel ? "assistant-panel" : undefined}
            aria-label={sheet ? "Close the assistant" : undefined}
            onClick={togglePanel}
          >
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
              {sheet ? (
                <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
              ) : (
                <path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h11A1.5 1.5 0 0 1 17 4.5v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 15.5zM12 4.5v11" fill="none" stroke="currentColor" strokeWidth="1.5" />
              )}
            </svg>
            {sheet ? "Close" : "Assistant"}
          </button>
          <span className="user">
            <span className="avatar" aria-hidden="true">AE</span>
            <span className="user-name">Ada Example</span>
          </span>
        </div>
      </header>

      {/* Under the sheet: out of reach of the keyboard and screen readers while it covers them. */}
      <nav className="sidebar" aria-label="Main" inert={sheet}>
        <a href="#/" aria-current={page === "overview" ? "page" : undefined}>
          Overview
        </a>
        <a href="#/tickets" aria-current={page === "overview" ? undefined : "page"}>
          Tickets
        </a>
      </nav>

      <main className="content" inert={sheet}>
        {page === "overview" && <Overview />}
        {page === "tickets" && <Tickets />}
        {page === "ticket" && <TicketPage id={ticketId!} onAsk={askAbout} />}
      </main>

      {panel && (
        <aside id="assistant-panel" className="assistant" aria-label="Assistant">
          {SERVER && WIDGET ? <MAiA server={SERVER} widget={WIDGET} inline className="assistant-box" /> : <SetupNote />}
        </aside>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: Status }) {
  return <span className={`badge badge-${status.toLowerCase()}`}>{status}</span>;
}

function TicketTable({ tickets }: { tickets: Ticket[] }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th scope="col">ID</th>
          <th scope="col">Subject</th>
          <th scope="col">Status</th>
          <th scope="col">Priority</th>
          <th scope="col">Updated</th>
        </tr>
      </thead>
      <tbody>
        {tickets.map((t) => (
          <tr key={t.id}>
            <td className="mono nowrap">{t.id}</td>
            <td>
              <a href={`#/tickets/${t.id}`}>{t.subject}</a>
            </td>
            <td>
              <StatusBadge status={t.status} />
            </td>
            <td>{t.priority}</td>
            <td className="nowrap">{t.updated}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Overview() {
  const count = (s: Status) => TICKETS.filter((t) => t.status === s).length;
  return (
    <>
      <div className="page-head">
        <h1>Overview</h1>
      </div>
      <div className="stats">
        <div className="stat">
          <span>Open</span>
          <strong>{count("Open")}</strong>
        </div>
        <div className="stat">
          <span>Waiting for the customer</span>
          <strong>{count("Pending")}</strong>
        </div>
        <div className="stat">
          <span>Resolved this month</span>
          <strong>{count("Resolved")}</strong>
        </div>
      </div>
      <section className="card">
        <h2>Recently updated</h2>
        <TicketTable tickets={[...TICKETS].sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 5)} />
      </section>
    </>
  );
}

function Tickets() {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"" | Status>("");
  const q = query.trim().toLowerCase();
  const shown = TICKETS.filter((t) => (!status || t.status === status) && (!q || t.id.toLowerCase().includes(q) || t.subject.toLowerCase().includes(q)));
  return (
    <>
      <div className="page-head">
        <h1>Tickets</h1>
        <span className="muted">{shown.length === 1 ? "1 ticket" : `${shown.length} tickets`}</span>
      </div>
      <div className="toolbar">
        <label className="field grow">
          <span>Search</span>
          <input type="search" placeholder="Subject or ID" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <label className="field">
          <span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as "" | Status)}>
            <option value="">All</option>
            <option>Open</option>
            <option>Pending</option>
            <option>Resolved</option>
          </select>
        </label>
      </div>
      <section className="card flush">{shown.length ? <TicketTable tickets={shown} /> : <p className="empty">No ticket matches.</p>}</section>
    </>
  );
}

function TicketPage({ id, onAsk }: { id: string; onAsk: (t: Ticket) => void }) {
  const ticket = findTicket(id);
  if (!ticket)
    return (
      <>
        <Crumbs id={id} />
        <h1>No ticket {id}</h1>
      </>
    );
  return (
    <>
      <Crumbs id={ticket.id} />
      <div className="page-head">
        <h1>{ticket.subject}</h1>
        <StatusBadge status={ticket.status} />
      </div>
      <div className="detail">
        <section className="card">
          <h2>Description</h2>
          <p>{ticket.description}</p>
          <button type="button" className="secondary" onClick={() => onAsk(ticket)}>
            Ask the assistant about it
          </button>
        </section>
        <section className="card">
          <h2>Details</h2>
          <dl className="facts">
            <dt>ID</dt>
            <dd className="mono">{ticket.id}</dd>
            <dt>Priority</dt>
            <dd>{ticket.priority}</dd>
            <dt>Channel</dt>
            <dd>{ticket.channel}</dd>
            <dt>Created</dt>
            <dd>{ticket.created}</dd>
            <dt>Updated</dt>
            <dd>{ticket.updated}</dd>
          </dl>
        </section>
      </div>
    </>
  );
}

function Crumbs({ id }: { id: string }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <a href="#/tickets">Tickets</a>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{id}</span>
    </nav>
  );
}

function SetupNote() {
  return (
    <div className="setup">
      <h2>Connect the assistant</h2>
      <p>
        Set <code>VITE_MAIA_SERVER</code> and <code>VITE_MAIA_WIDGET</code> in <code>.env.local</code> (see README.md), then start{" "}
        <code>pnpm dev</code> again.
      </p>
    </div>
  );
}
