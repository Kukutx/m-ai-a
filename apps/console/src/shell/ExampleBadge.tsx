/** The mark beside its name in a list of what the installation made by itself to try the product; nothing on the rest. */
import { Badge } from "@m-ai-a/ui/components/badge";
import { useI18n } from "@m-ai-a/ui/i18n";

export function ExampleBadge({ item }: { item: { example?: true } }) {
  const { t } = useI18n();
  if (!item.example) return null;
  return (
    <Badge variant="outline" title={t("Made by the installation to try the product. It becomes yours when you change it.")}>
      {t("Example")}
    </Badge>
  );
}
