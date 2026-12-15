// Made-up records for the example: no real people, organizations or addresses.
export type Status = "Open" | "Pending" | "Resolved";
export type Priority = "Low" | "Normal" | "High" | "Urgent";

export interface Ticket {
  id: string;
  subject: string;
  status: Status;
  priority: Priority;
  channel: "E-mail" | "Web form" | "Phone";
  created: string;
  updated: string;
  description: string;
}

export const TICKETS: Ticket[] = [
  { id: "T-1042", subject: "Cannot reset the password", status: "Open", priority: "High", channel: "Web form", created: "2026-12-14", updated: "2026-12-14", description: "The reset e-mail arrives, but the link says it has expired as soon as it is opened." },
  { id: "T-1041", subject: "Export to CSV stops halfway", status: "Open", priority: "Normal", channel: "E-mail", created: "2026-12-13", updated: "2026-12-14", description: "Exports of more than 5,000 rows end with an empty file. Smaller exports work." },
  { id: "T-1040", subject: "Add a second administrator to the account", status: "Pending", priority: "Low", channel: "E-mail", created: "2026-12-12", updated: "2026-12-13", description: "The account owner asks how to give a colleague the administrator role." },
  { id: "T-1039", subject: "Two-step verification code not received", status: "Open", priority: "Urgent", channel: "Phone", created: "2026-12-12", updated: "2026-12-12", description: "No text message with the code since the phone number was changed." },
  { id: "T-1038", subject: "Invoice shows the old billing address", status: "Pending", priority: "Normal", channel: "Web form", created: "2026-12-11", updated: "2026-12-12", description: "The address was changed in the settings, but the December invoice still shows the old one." },
  { id: "T-1037", subject: "Refund for a payment made twice", status: "Resolved", priority: "High", channel: "E-mail", created: "2026-12-10", updated: "2026-12-11", description: "The same order was charged twice on 9 December. One payment has been refunded." },
  { id: "T-1036", subject: "API key stopped working", status: "Resolved", priority: "High", channel: "E-mail", created: "2026-12-09", updated: "2026-12-10", description: "Requests answer 401 since the key was rotated. The integration now uses the new key." },
  { id: "T-1035", subject: "Report shows last month's figures", status: "Open", priority: "Normal", channel: "Web form", created: "2026-12-09", updated: "2026-12-11", description: "The monthly report opened on 1 December still shows the figures of October." },
  { id: "T-1034", subject: "Upload fails for large PDF files", status: "Pending", priority: "Normal", channel: "Web form", created: "2026-12-08", updated: "2026-12-09", description: "PDF files over 20 MB stop at 99% and show a generic error." },
  { id: "T-1033", subject: "Notification e-mails in the wrong language", status: "Resolved", priority: "Low", channel: "E-mail", created: "2026-12-07", updated: "2026-12-08", description: "The notifications came in English although the account language is Italian." },
  { id: "T-1032", subject: "Request to close the account", status: "Open", priority: "Normal", channel: "E-mail", created: "2026-12-05", updated: "2026-12-10", description: "The customer asks to close the account at the end of the billing period and to receive the data first." },
  { id: "T-1031", subject: "Change the plan from monthly to yearly", status: "Resolved", priority: "Low", channel: "Phone", created: "2026-12-03", updated: "2026-12-04", description: "The customer asked to move to yearly billing from January." },
];

export const findTicket = (id: string): Ticket | undefined => TICKETS.find((t) => t.id === id.trim().toUpperCase());
