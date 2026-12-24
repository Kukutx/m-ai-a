/**
 * The component gallery: every component of the kit in every variant, light and dark side by side, with the tokens
 * they are drawn from. One place for the designer to review the look; the organisation's colour, the density and
 * the radius can be tried here without saving anything. For owners and admins; not in the menu.
 */
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { brandVars, consoleLight, THEME_NAMES, THEMES, type ThemeName } from "@m-ai-a/tokens";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Avatar, AvatarFallback } from "@m-ai-a/ui/components/avatar";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@m-ai-a/ui/components/breadcrumb";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@m-ai-a/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { RowAction, RowActions, RowMenu } from "@m-ai-a/ui/components/row-actions";
import { Separator } from "@m-ai-a/ui/components/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@m-ai-a/ui/components/sheet";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@m-ai-a/ui/components/sidebar";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Switch } from "@m-ai-a/ui/components/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@m-ai-a/ui/components/table";
import { Toggle } from "@m-ai-a/ui/components/toggle";
import { ToggleGroup, ToggleGroupItem } from "@m-ai-a/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@m-ai-a/ui/components/tooltip";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { PortalContainer } from "@m-ai-a/ui/lib/portal";
import { currentThemeName, setThemeName } from "@m-ai-a/ui/lib/theme";
import { AlertCircle, ArrowLeft, Bold, Bot, Inbox, LayoutGrid, Plus, Settings, SquareMousePointer } from "lucide-react";
import { useSession } from "../session/session";
import { AppShell } from "../shell/AppShell";
import { PrefsMenu } from "../shell/PrefsMenu";
import { NotFoundPage } from "../pages/ClassicPage";
import { Group, Row } from "./parts";
import { SharedPieces } from "./SharedPieces";

type Scheme = "light" | "dark";

// Normal is the theme's own density; the others are tried against it.
const DENSITY = { compact: "0.225rem", normal: null, roomy: "0.275rem" } as const;
const DENSITY_LABEL = { compact: msg("Compact"), normal: msg("Normal"), roomy: msg("Roomy") } as const;
// Square, each theme's own and round.
const RADII = [...new Set(["0rem", ...THEME_NAMES.map((n) => THEMES[n].radius), "1rem"])].sort((a, b) => parseFloat(a) - parseFloat(b));

// Written out so Tailwind finds the class names.
const TEXT = ["text-2xs", "text-xs", "text-sm", "text-base", "text-lg", "text-xl", "text-2xl", "text-3xl", "text-4xl"];
const ROUNDED = ["rounded-xs", "rounded-sm", "rounded-md", "rounded-lg", "rounded-xl", "rounded-2xl", "rounded-pill"];
const SHADOW = ["shadow-2xs", "shadow-xs", "shadow-sm", "shadow-md", "shadow-lg", "shadow-xl"];
// The theme's fills: the buttons' (text on it at 4.5:1 everywhere) and the decorations' (never under text).
const FILLS = [
  ["button-fill", "bg-primary bg-(image:--button-fill)"],
  ["button-fill-hover", "bg-primary-hover bg-(image:--button-fill-hover)"],
  ["decor-fill", "bg-primary bg-(image:--decor-fill)"],
  ["tint-fill", "bg-accent bg-(image:--tint-fill)"],
] as const;

export function Gallery() {
  const { state } = useSession();
  const role = state.status === "signed-in" ? state.me.role : null;
  if (role !== "owner" && role !== "admin")
    return (
      <AppShell>
        <NotFoundPage />
      </AppShell>
    );
  return <GalleryPage />;
}

function GalleryPage() {
  const { t } = useI18n();
  const [primary, setPrimary] = React.useState("");
  const [density, setDensity] = React.useState<keyof typeof DENSITY>("normal");
  const [theme, setTheme] = React.useState<ThemeName>(currentThemeName);
  const [radius, setRadius] = React.useState<string>(() => THEMES[currentThemeName()].radius);
  React.useEffect(() => {
    document.title = t("Components");
  }, [t]);
  // The installation's theme is tried on the whole page, and given back when the gallery closes.
  React.useEffect(() => {
    const served = currentThemeName();
    return () => setThemeName(served);
  }, []);
  const chooseTheme = (name: ThemeName) => {
    setTheme(name);
    setThemeName(name);
    setRadius(THEMES[name].radius);
  };

  // Only what an organisation can save (#rrggbb, ConsoleBrand.accentColor), so the tryout shows what it would get.
  const brand = /^#[0-9a-fA-F]{6}$/.test(primary.trim()) ? primary.trim() : null;
  const vars = (scheme: Scheme) =>
    ({
      ...(DENSITY[density] ? { "--spacing": DENSITY[density] } : {}),
      "--radius": radius,
      // The organisation's colour as the console would paint it, by the theme's rules; the theme's own when none is tried.
      ...brandVars(brand, scheme, theme),
    }) as React.CSSProperties;

  return (
    <div className="min-h-svh bg-muted/40">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-screen-2xl flex-col gap-4 px-4 py-6 md:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" size="sm" asChild>
              <Link to="/">
                <ArrowLeft aria-hidden="true" />
                {t("Back to the console")}
              </Link>
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" size="sm" asChild>
                <Link to="/gallery/sign-in">{t("Sign-in steps")}</Link>
              </Button>
              <PrefsMenu />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <h1 className="font-heading text-2xl font-bold text-heading">{t("Components")}</h1>
            <p className="max-w-prose text-muted-foreground">
              {t("Every component in every variant, light and dark. The values come from packages/tokens/src/themes.ts; what you try here is not saved.")}
            </p>
          </div>
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field>
                <FieldLabel id="gallery-theme">{t("Console theme")}</FieldLabel>
                <RadioGroup aria-labelledby="gallery-theme" value={theme} onValueChange={(v) => chooseTheme(v as ThemeName)}>
                  {THEME_NAMES.map((n) => (
                    <div key={n} className="touch-option flex items-center gap-2">
                      <RadioGroupItem id={`gallery-theme-${n}`} value={n} />
                      <Label htmlFor={`gallery-theme-${n}`} variant="option">
                        {n}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              </Field>
              <Field>
                <FieldLabel htmlFor="gallery-primary">{t("Organization's color")}</FieldLabel>
                <Input
                  id="gallery-primary"
                  value={primary}
                  placeholder={THEMES[theme].accent}
                  onChange={(e) => setPrimary(e.target.value)}
                  spellCheck={false}
                  autoComplete="off"
                  aria-describedby="gallery-primary-hint"
                  aria-invalid={primary.trim() !== "" && !brand}
                />
                <FieldDescription id="gallery-primary-hint">{t("A color in hex, six digits after the hash. Empty: the theme's own.")}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel id="gallery-density">{t("Density")}</FieldLabel>
                <RadioGroup aria-labelledby="gallery-density" value={density} onValueChange={(v) => setDensity(v as keyof typeof DENSITY)}>
                  {(["compact", "normal", "roomy"] as const).map((d) => (
                    <div key={d} className="touch-option flex items-center gap-2">
                      <RadioGroupItem id={`gallery-density-${d}`} value={d} />
                      <Label htmlFor={`gallery-density-${d}`} variant="option">
                        {t(DENSITY_LABEL[d])} ({DENSITY[d] ?? THEMES[theme].spacing})
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              </Field>
              <Field>
                <FieldLabel id="gallery-radius">{t("Corner radius")}</FieldLabel>
                <RadioGroup aria-labelledby="gallery-radius" value={radius} onValueChange={setRadius}>
                  {RADII.map((r) => (
                    <div key={r} className="touch-option flex items-center gap-2">
                      <RadioGroupItem id={`gallery-radius-${r}`} value={r} />
                      <Label htmlFor={`gallery-radius-${r}`} variant="option">
                        {r}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              </Field>
            </div>
          </FieldGroup>
        </div>
      </header>
      <main className="mx-auto grid max-w-screen-2xl gap-6 px-4 py-6 md:px-8 xl:grid-cols-2">
        <Panel scheme="light" style={vars("light")} />
        <Panel scheme="dark" style={vars("dark")} />
      </main>
    </div>
  );
}

function Panel({ scheme, style }: { scheme: Scheme; style: React.CSSProperties }) {
  const { t } = useI18n();
  const [el, setEl] = React.useState<HTMLElement | null>(null);
  return (
    <section
      ref={setEl}
      aria-labelledby={`gallery-${scheme}`}
      className={`${scheme} ${scheme === "dark" ? "scheme-dark" : "scheme-light"} flex min-w-0 flex-col gap-10 rounded-xl border bg-background p-4 text-foreground sm:p-6`}
      style={style}
    >
      <h2 id={`gallery-${scheme}`} className="text-xl font-semibold">
        {t(scheme === "light" ? "Light" : "Dark")}
      </h2>
      <PortalContainer container={el}>
        <Tokens />
        <Components scheme={scheme} />
      </PortalContainer>
    </section>
  );
}



function Tokens() {
  const { t } = useI18n();
  return (
    <>
      <Group title={t("Colors")}>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {Object.keys(consoleLight).map((n) => (
            <li key={n} className="flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className="size-6 shrink-0 rounded-sm border bg-(--swatch)" style={{ "--swatch": `var(--${n})` } as React.CSSProperties} />
              <code className="truncate font-mono text-xs">{n}</code>
            </li>
          ))}
        </ul>
      </Group>
      <Group title={t("Fills")}>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {FILLS.map(([n, c]) => (
            <li key={n} className="flex min-w-0 flex-col gap-1">
              <span aria-hidden="true" className={`h-8 rounded-md border ${c}`} />
              <code className="truncate font-mono text-xs">{n}</code>
            </li>
          ))}
        </ul>
      </Group>
      <Group title={t("Text sizes")}>
        <div className="flex flex-col gap-1">
          {TEXT.map((c) => (
            <p key={c} className={c}>
              {c} · {t("Assistant for the citizens")}
            </p>
          ))}
        </div>
      </Group>
      <Group title={t("Corners and depth")}>
        <Row>
          {ROUNDED.map((c) => (
            <div key={c} className={`flex size-16 items-center justify-center border bg-card text-xs ${c}`}>
              {c.slice(8)}
            </div>
          ))}
        </Row>
        <Row>
          {SHADOW.map((c) => (
            <div key={c} className={`flex size-16 items-center justify-center rounded-md bg-card text-xs ${c}`}>
              {c.slice(7)}
            </div>
          ))}
        </Row>
      </Group>
    </>
  );
}

function Components({ scheme }: { scheme: Scheme }) {
  const { t } = useI18n();
  const [checked, setChecked] = React.useState(true);
  const id = (s: string) => `gallery-${scheme}-${s}`;
  return (
    <>
      <Group title="Button · variant">
        <Row>
          <Button>default</Button>
          <Button variant="secondary">secondary</Button>
          <Button variant="outline">outline</Button>
          <Button variant="ghost">ghost</Button>
          <Button variant="destructive">destructive</Button>
          <Button variant="link">link</Button>
          <Button variant="quiet">quiet</Button>
        </Row>
      </Group>
      <Group title="Button · size, icon, disabled, wrap">
        <Row>
          <Button size="xs">xs</Button>
          <Button size="sm">sm</Button>
          <Button>default</Button>
          <Button size="lg">lg</Button>
          {/* The room each keeps for a finger on a touch screen (touch-icon). */}
          <span className="flex items-center gap-5">
            <Button size="icon-xs" aria-label={t("Add")}>
              <Plus aria-hidden="true" />
            </Button>
            <Button size="icon-sm" aria-label={t("Add")}>
              <Plus aria-hidden="true" />
            </Button>
            <Button size="icon" aria-label={t("Add")}>
              <Plus aria-hidden="true" />
            </Button>
            <Button size="icon-lg" aria-label={t("Add")}>
              <Plus aria-hidden="true" />
            </Button>
          </span>
          <Button>
            <Plus aria-hidden="true" />
            {t("Add")}
          </Button>
          <Button disabled>disabled</Button>
          <Button disabled>
            <Spinner />
            {t("Saving")}
          </Button>
        </Row>
        <div className="grid max-w-56 gap-2">
          <Button wrap>{t("Set up the authenticator app on your phone")}</Button>
          <Button wrap variant="outline">
            {t("Set up the authenticator app on your phone")}
          </Button>
        </div>
        <p className="text-sm">
          {t("A link inside a sentence:")}{" "}
          <Button wrap variant="link" size="inline">
            {t("Forgot password?")}
          </Button>
        </p>
        <div>
          <Button variant="link" size="line">
            {t("Back to sign-in")}
          </Button>
        </div>
      </Group>
      <Group title="Badge">
        <Row>
          <Badge>default</Badge>
          <Badge variant="secondary">secondary</Badge>
          <Badge variant="outline">outline</Badge>
          <Badge variant="destructive">destructive</Badge>
          <Badge variant="ghost">ghost</Badge>
          <Badge variant="link">link</Badge>
        </Row>
        <Row>
          {(["success", "warning", "attention", "neutral"] as const).map((v) => (
            <Badge key={v} variant={v}>
              <BadgeDot />
              {v}
            </Badge>
          ))}
          <Badge variant="count">3</Badge>
          <Badge variant="count">128</Badge>
          <Badge variant="tally">2</Badge>
        </Row>
      </Group>
      <Group title="Field · Input · Label">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={id("email")}>{t("E-mail")}</FieldLabel>
            <Input id={id("email")} type="email" placeholder="nome@comune.it" />
            <FieldDescription>{t("We write only to this address.")}</FieldDescription>
          </Field>
          <Field data-invalid>
            <FieldLabel htmlFor={id("invalid")}>{t("Password")}</FieldLabel>
            <Input id={id("invalid")} type="password" defaultValue="secret" aria-invalid aria-describedby={id("invalid-error")} />
            <FieldError id={id("invalid-error")}>{t("The password is wrong.")}</FieldError>
          </Field>
          <Field data-disabled>
            <FieldLabel htmlFor={id("disabled")}>disabled</FieldLabel>
            <Input id={id("disabled")} disabled defaultValue="—" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={id("otp")}>variant otp</FieldLabel>
              <Input id={id("otp")} variant="otp" defaultValue="123456" inputMode="numeric" />
            </Field>
            <Field>
              <FieldLabel htmlFor={id("code")}>variant code</FieldLabel>
              <Input id={id("code")} variant="code" defaultValue="abcd-efgh-ijkl" />
            </Field>
          </div>
        </FieldGroup>
      </Group>
      <Group title="Checkbox · Switch · RadioGroup · Label option">
        <Row>
          <div className="touch-option flex items-center gap-2">
            <Checkbox id={id("check")} checked={checked} onCheckedChange={(v) => setChecked(v === true)} />
            <Label htmlFor={id("check")} variant="option">
              {t("Show password")}
            </Label>
          </div>
          <div className="touch-option flex items-center gap-2">
            <Checkbox id={id("check-off")} />
            <Label htmlFor={id("check-off")} variant="option">
              unchecked
            </Label>
          </div>
          <div className="touch-option flex items-center gap-2">
            <Checkbox id={id("check-disabled")} disabled />
            <Label htmlFor={id("check-disabled")} variant="option">
              disabled
            </Label>
          </div>
        </Row>
        <Row>
          {([
            ["switch-on", true, false],
            ["switch-off", false, false],
            ["switch-disabled", true, true],
          ] as const).map(([s, on, disabled]) => (
            <div key={s} className="touch-option flex items-center gap-2">
              <Switch id={id(s)} defaultChecked={on} disabled={disabled} />
              <Label htmlFor={id(s)} variant="option">
                {s.slice(7)}
              </Label>
            </div>
          ))}
        </Row>
        <RadioGroup defaultValue="a" aria-label="RadioGroup">
          {(["a", "b"] as const).map((v) => (
            <div key={v} className="touch-option flex items-center gap-2">
              <RadioGroupItem id={id(`radio-${v}`)} value={v} />
              <Label htmlFor={id(`radio-${v}`)} variant="option">
                {v === "a" ? t("Every visitor") : t("Signed-in visitors only")}
              </Label>
            </div>
          ))}
        </RadioGroup>
        <RadioGroup inline defaultValue="day" aria-label="RadioGroup inline">
          {(["hour", "day", "month"] as const).map((v) => (
            <div key={v} className="touch-option flex items-center gap-2">
              <RadioGroupItem id={id(`radio-${v}`)} value={v} />
              <Label htmlFor={id(`radio-${v}`)} variant="option">
                {v}
              </Label>
            </div>
          ))}
        </RadioGroup>
      </Group>
      <Group title="Alert">
        <Alert>
          <Bot />
          <AlertTitle>default</AlertTitle>
          <AlertDescription>{t("Check the connection and try again.")}</AlertDescription>
        </Alert>
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>destructive</AlertTitle>
          <AlertDescription>
            <p>{t("Check the connection and try again.")}</p>
            <Button variant="outline" size="sm">
              {t("Try again")}
            </Button>
          </AlertDescription>
        </Alert>
      </Group>
      <Group title="Toggle · ToggleGroup">
        <Row>
          <ToggleGroup type="single" variant="outline" defaultValue="30" aria-label={t("Period")}>
            {[7, 30, 90].map((d) => (
              <ToggleGroupItem key={d} value={String(d)}>
                {t("{0} days", d)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <ToggleGroup type="single" defaultValue="7" aria-label="ToggleGroup default">
            {[7, 30, 90].map((d) => (
              <ToggleGroupItem key={d} value={String(d)}>
                {t("{0} days", d)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <ToggleGroup type="single" variant="outline" size="sm" defaultValue="7" aria-label="ToggleGroup sm">
            {[7, 30].map((d) => (
              <ToggleGroupItem key={d} value={String(d)}>
                {t("{0} days", d)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Toggle aria-label="Toggle" defaultPressed>
            <Bold aria-hidden="true" />
          </Toggle>
          <Toggle variant="outline" aria-label="Toggle outline">
            <Bold aria-hidden="true" />
          </Toggle>
          <Toggle disabled aria-label="Toggle disabled">
            <Bold aria-hidden="true" />
          </Toggle>
        </Row>
      </Group>
      <Group title="Card">
        <div className="grid gap-4 sm:grid-cols-2">
          <Card size="sm">
            <CardHeader>
              <CardDescription>{t("Answers (deleted ones too)")}</CardDescription>
              <CardTitle variant="figure">1.284</CardTitle>
            </CardHeader>
            <CardFooter>
              <p className="text-sm text-muted-foreground">{t("Failed: {0} ({1})", 12, "1%")}</p>
            </CardFooter>
          </Card>
          <div className="@container/figure">
            <Card size="sm" className="h-full">
              <CardHeader>
                <CardDescription>{t("Tokens in / out")}</CardDescription>
                <CardTitle variant="figure-fit">98.765.432 / 12.345.678</CardTitle>
              </CardHeader>
            </Card>
          </div>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>{t("Widgets")}</CardTitle>
            <CardDescription>{t("A widget puts an assistant on your sites. Here you see where each one is published and whether it is running.")}</CardDescription>
            <CardAction>
              <Badge variant="outline">{t("Running")}</Badge>
            </CardAction>
          </CardHeader>
          <CardContent>
            <p className="text-sm">CardContent</p>
          </CardContent>
          <CardFooter>
            <Button variant="outline" size="sm">
              CardFooter
            </Button>
          </CardFooter>
        </Card>
      </Group>
      <Group title="Table">
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("Name")}</TableHead>
                <TableHead>{t("Status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {["Sportello anagrafe", "Tributi"].map((n, i) => (
                <TableRow key={n}>
                  <TableCell>{n}</TableCell>
                  <TableCell>{i ? <Badge variant="secondary">{t("Paused")}</Badge> : <Badge variant="outline">{t("Running")}</Badge>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Group>
      <Group title="Empty · default, outline">
        {(["default", "outline"] as const).map((v) => (
          <Empty key={v} variant={v}>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SquareMousePointer aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{v}</EmptyTitle>
              <EmptyDescription>{t("Nothing here yet.")}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size="sm">{t("Add")}</Button>
            </EmptyContent>
          </Empty>
        ))}
      </Group>
      <Group title="Avatar · Skeleton · Spinner · Separator · Breadcrumb">
        <Row>
          <Avatar size="sm">
            <AvatarFallback>A</AvatarFallback>
          </Avatar>
          <Avatar>
            <AvatarFallback>AR</AvatarFallback>
          </Avatar>
          <Avatar size="lg">
            <AvatarFallback>AR</AvatarFallback>
          </Avatar>
          <Avatar>
            <AvatarFallback variant="brand">AR</AvatarFallback>
          </Avatar>
          <Avatar>
            <AvatarFallback variant="soft">MB</AvatarFallback>
          </Avatar>
          <Spinner />
          <Skeleton className="h-4 w-32" />
        </Row>
        <Separator />
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink href="#">{t("Assistants")}</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{t("Widgets")}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      </Group>
      <Group title="Tooltip · DropdownMenu · Dialog · Sheet">
        <Row>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline">Tooltip</Button>
            </TooltipTrigger>
            <TooltipContent>{t("A new code appears every 30 seconds.")}</TooltipContent>
          </Tooltip>
          <GalleryMenu />
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Dialog</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("Pause the widget?")}</DialogTitle>
                <DialogDescription>{t("Visitors will not see it until you start it again.")}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline">{t("Cancel")}</Button>
                </DialogClose>
                <DialogClose asChild>
                  <Button variant="destructive">{t("Pause")}</Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline">Sheet</Button>
            </SheetTrigger>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>Sheet</SheetTitle>
                <SheetDescription>{t("The menu on a phone opens like this.")}</SheetDescription>
              </SheetHeader>
            </SheetContent>
          </Sheet>
        </Row>
      </Group>
      <Group title="RowActions · RowAction · RowMenu">
        <GalleryRowActions />
      </Group>
      <SharedPieces />
      <Group title="Sidebar">
        <div className="overflow-hidden rounded-lg border">
          <SidebarProvider className="min-h-0">
            <Sidebar collapsible="none" aria-label="Sidebar">
              <SidebarContent>
                <SidebarGroup>
                  <SidebarGroupLabel>{t("Assistants")}</SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      <SidebarMenuItem>
                        <SidebarMenuButton isActive>
                          <SquareMousePointer aria-hidden="true" />
                          <span>{t("Widgets")} (isActive)</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarMenuButton>
                          <Inbox aria-hidden="true" />
                          <span>default</span>
                        </SidebarMenuButton>
                        <SidebarMenuBadge>3</SidebarMenuBadge>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarMenuButton variant="outline">
                          <LayoutGrid aria-hidden="true" />
                          <span>outline</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarMenuButton size="sm">
                          <Settings aria-hidden="true" />
                          <span>size sm</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              </SidebarContent>
            </Sidebar>
          </SidebarProvider>
        </div>
      </Group>
    </>
  );
}

/** What a row of a list has at its end: its actions, one done just now, and the others behind «⋯». */
function GalleryRowActions() {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  return (
    <RowActions>
      <RowAction action="sync" name={t("Sync")} busy={busy} onClick={() => setBusy(!busy)} />
      <RowAction action="documents" name={t("Documents")} />
      <RowAction action="edit" name={t("Edit")} done={done ? t("Done") : null} onClick={() => setDone(true)} />
      <RowAction action="delete" name={t("Delete")} danger />
      <RowMenu
        label={t("More actions for {0}", "RowMenu")}
        actions={[
          { id: "sync", action: "sync", name: t("Sync"), off: busy ? t("A sync is already under way") : null, onSelect: () => setBusy(true) },
          { id: "documents", action: "documents", name: t("Documents"), onSelect: () => undefined },
          { id: "edit", action: "edit", name: t("Edit"), onSelect: () => undefined },
          { id: "delete", action: "delete", name: t("Delete"), danger: true, onSelect: () => undefined },
        ]}
      />
    </RowActions>
  );
}

function GalleryMenu() {
  const { t } = useI18n();
  const [notify, setNotify] = React.useState(true);
  const [view, setView] = React.useState("cards");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">DropdownMenu</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>DropdownMenuLabel</DropdownMenuLabel>
        <DropdownMenuItem>
          <Settings aria-hidden="true" />
          DropdownMenuItem
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive">variant destructive</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={notify} onCheckedChange={(v) => setNotify(v === true)}>
          {t("Notifications")}
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={view} onValueChange={setView}>
          <DropdownMenuRadioItem value="cards">{t("Light")}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="table">{t("Dark")}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>DropdownMenuSub</DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent>
              <DropdownMenuItem>DropdownMenuItem</DropdownMenuItem>
              <DropdownMenuItem>DropdownMenuItem</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
