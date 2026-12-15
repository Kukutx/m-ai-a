/** "Need help? …" from the brand's support contact: an e-mail or an https address becomes a link. */
import { useI18n } from "@m-ai-a/ui/i18n";

export function supportHref(contact: string): string | null {
  const c = contact.trim();
  if (/^https:\/\/\S+$/i.test(c)) return c;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) return `mailto:${c}`;
  return null;
}

export function SupportLine({ contact, className = "" }: { contact: string | null; className?: string }) {
  const { t } = useI18n();
  if (!contact) return null;
  const href = supportHref(contact);
  return (
    <p className={`text-sm text-muted-foreground ${className}`}>
      {t("Need help?")}{" "}
      {href ? (
        <a className="font-medium text-primary underline-offset-4 hover:underline" href={href} rel="noreferrer" target={href.startsWith("https:") ? "_blank" : undefined}>
          {contact}
        </a>
      ) : (
        <span className="font-medium text-foreground">{contact}</span>
      )}
    </p>
  );
}
