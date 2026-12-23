/**
 * The sign-in's icons, line for line those of the classic page (admin.css's `--field-icon`, ui.js's `key`): the two pages
 * are one design, and another set's envelope or key beside them shows. e2e/console-next-signin-parity.spec.js compares them.
 */
import type { ReactNode } from "react";

const Drawing = ({ line = 1.8, children }: { line?: number; children: ReactNode }) => (
  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={line} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const MailIcon = () => (
  <Drawing>
    <rect x="3" y="5" width="18" height="14" rx="2.5" />
    <path d="m4 7 8 6 8-6" />
  </Drawing>
);

export const LockIcon = () => (
  <Drawing>
    <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
    <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
  </Drawing>
);

export const OrganizationIcon = () => (
  <Drawing>
    <path d="M4 21V5.5A1.5 1.5 0 0 1 5.5 4h7A1.5 1.5 0 0 1 14 5.5V21M14 10h4.5A1.5 1.5 0 0 1 20 11.5V21M3 21h18M7.5 8h3M7.5 12h3M7.5 16h3" />
  </Drawing>
);

export const KeyIcon = () => (
  <Drawing>
    <circle cx="8" cy="15" r="4" />
    <path d="m10.8 12.2 8.7-8.7M16 7l2.5 2.5M18.5 4.5 21 7" />
  </Drawing>
);

/** The key before "Other ways to sign in". */
export const OtherWaysIcon = () => (
  <Drawing line={1.75}>
    <path d="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0 4.1-4.1m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4" />
  </Drawing>
);
