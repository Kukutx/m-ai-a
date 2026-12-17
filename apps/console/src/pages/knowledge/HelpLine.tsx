/**
 * One line of text with «?» right after its last word, and what «?» opens under it (docs/console-texts.md rules 3 and
 * 5): a dialog's one-line description, or the line of a section, while how it works waits behind «?» (GOV.UK's
 * details, GitHub's "Learn more"). The «?» is the form pattern's (FieldHelp), so the line reads like a field's head.
 * `line` renders the line: a dialog passes DialogDescription, so the dialog is still described by that line alone.
 */
import * as React from "react";
import { FieldDescription, FieldHelp } from "@m-ai-a/ui/components/field";
import { useI18n } from "@m-ai-a/ui/i18n";

type Line = React.ComponentType<{ id?: string; className?: string; children?: React.ReactNode }>;

export function HelpLine({ id, more, helpName, line: Text = FieldDescription, children }: { id: string; more?: React.ReactNode; helpName?: string; line?: Line; children: React.ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const detailsId = `${id}-more`;
  return (
    <>
      <Text id={id}>
        <span className={more ? "pe-6.5" : undefined}>{children}</span>
        {more ? (
          <FieldHelp
            label={helpName ? t("More about {0}", helpName) : t("More about this")}
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen((o) => !o)}
            // Its room is the end padding of the text's last line: it never goes to a line alone.
            className="-ms-5"
          />
        ) : null}
      </Text>
      {more ? (
        <FieldDescription id={detailsId} hidden={!open}>
          {more}
        </FieldDescription>
      ) : null}
    </>
  );
}
