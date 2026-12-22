import type { Hono } from "hono";
import {
  ACCESS_PUBLIC,
  ACCESS_USERS,
  BRAND_ICON_FALLBACK,
  CreateSessionRequest,
  EndIdentityRequest,
  ErrorCode,
  KEEP_DAYS_DEFAULT,
  PROTOCOL_VERSION,
  PublicWidgetConfig,
  Session,
  WidgetPreset,
} from "@m-ai-a/protocol";
import { z } from "zod";
import { UserTokenError, verifyUserToken } from "../../auth/userToken.js";
import { answerLanguagesOf, getAssistant, getOwnedConversation, handoffOf, identityClosure, linkVisitor, moveIdentity, operatorOnline, pauseOf, revokeIdentity, styleOf, tenantOperatorHours, themeOf, widgetLocaleOf, type WidgetRow } from "../../db/store.js";
import { anyDestination, availabilityText, hoursStatus, withPresence, type HoursState } from "../../runs/hours.js";
import { teamNow } from "../../runs/handoff.js";
import { hoursForTeam, offeredTeams, teamSettings, teamsNow } from "../../inbox/teams.js";
import { LANGUAGES, messages } from "../../i18n/messages.js";
import { contactNamesIn, currentWording, productNotices, publicTextsOf, shownNotice } from "../../i18n/versions.js";
import { cachedLogo, logoHeaders, widgetLogoUrl } from "../../lib/brand.js";
import { cachedSector } from "../../lib/sector.js";
import { launcherLookOf } from "../../lib/launcherLook.js";
import { mascotLook, mascotPictures } from "../../lib/mascotLook.js";
import { withoutFontDefaults } from "../../lib/themeFont.js";
import { privacyAckOf } from "../../lib/privacyAck.js";
import { ApiError, conflictBecause, notFound, requestWaiting, signInRequired } from "../../lib/errors.js";
import { metrics } from "../../lib/metrics.js";
import { anonymousWithoutOrigin } from "../../config.js";
import { randomToken } from "../../lib/ids.js";
import { budgetUsedUp } from "../../lib/rateLimit.js";
import { tokenCeilingReached } from "../../platform/tokenCeiling.js";
import { readSecret, SECRET_UNREADABLE } from "../../lib/storedSecrets.js";
import { chosenLists, loadChecks, loadItems } from "../../suggestions/lists.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import { assertOrigin, matchesEtag, type WidgetCache } from "../middleware.js";

const USER_SESSION_MAX_SECONDS = 3600;
/** How long the public config reuses a widget's budget check: enough for a notice, and one query a widget at most. */
export const BUDGET_CHECK_MS = 30_000;

/**
 * The acknowledgement as the public config sends it: the address per language travels in `texts[L].privacyUrl`; the
 * version of each language shown another notice than the main one in `versions` (1.0.50), and until 1.1 the languages
 * for which 1.0.49's version still counts in `earlier`.
 */
const publicAck = (a: ReturnType<typeof privacyAckOf>): PublicWidgetConfig["privacyAck"] =>
  a && {
    version: a.version,
    url: a.url,
    texts: a.texts,
    reaskDays: a.reaskDays,
    ...(Object.keys(a.versions).length ? { versions: a.versions } : {}),
    ...(a.earlier ? { earlier: a.earlier } : {}),
  };

/**
 * The widget's stored features for the public config; the leave-a-contact form and files to a person (1.0.50) are set
 * apart (only when on, so other configs stay as they were). Larger text and answers read aloud (1.0.55) go as saved:
 * absent while not saved, when the widget offers them with the institutional style it shows (its embed may choose one).
 */
const featuresShown = ({ contactForm: _form, attachmentsToPerson: _person, ...rest }: WidgetRow["features"]) => rest;

export function publicRoutes(app: Hono<AppEnv>, s: Services, widgets: WidgetCache): void {
  /** Whether each widget's daily token budget, or its organization's daily token ceiling, was used up, as last checked (per process). */
  const budgetChecks = new Map<string, { at: number; usedUp: boolean }>();
  async function budgetGone(widget: WidgetRow): Promise<boolean> {
    const now = Date.now();
    const seen = budgetChecks.get(widget.id);
    if (seen && now - seen.at < BUDGET_CHECK_MS) return seen.usedUp;
    const usedUp =
      (await budgetUsedUp(s.sql, s.cfg.DEFAULT_DAILY_TOKEN_BUDGET, { tenantId: widget.tenant_id, widgetId: widget.id, budget: widget.daily_token_budget })) !== null ||
      (await tokenCeilingReached(s.sql, widget.tenant_id)) !== null;
    if (budgetChecks.size >= 10_000) for (const [id, c] of budgetChecks) if (now - c.at >= BUDGET_CHECK_MS) budgetChecks.delete(id);
    budgetChecks.set(widget.id, { at: now, usedUp });
    return usedUp;
  }

  /** The saved theme for visitors: `brand` becomes the address of the organization's logo, or the fallback icon without one. */
  /** The installation's mascot pictures, for the mascot design (1.0.55). */
  const mascot = mascotPictures(s.cfg);

  /**
   * The saved theme for visitors: `brand` becomes the address of the organization's logo, or the fallback icon without
   * one. The mascot design (saved, or `asked` by the page, 1.0.55) gets its parts (mascotLook).
   */
  async function publicTheme(widget: WidgetRow, asked?: z.infer<typeof WidgetPreset>): Promise<PublicWidgetConfig["theme"]> {
    const t = await savedTheme(widget);
    return (asked ?? t.preset) === "mascot" ? mascotLook(t, mascot, widget.theme.welcomeStyle, asked === "mascot") : t;
  }

  async function savedTheme(widget: WidgetRow): Promise<PublicWidgetConfig["theme"]> {
    // How an empty chat starts (themeOf): `bubble`, what the widget does without it, is left out, so a widget that does
    // not set it serves the config it served before. So is the AI notice under the input box (`always`, 1.0.56).
    const { welcomeStyle, aiNotice, ...saved } = themeOf(widget);
    const shown = withoutFontDefaults({ ...saved, ...(welcomeStyle === "hero" ? { welcomeStyle } : {}), ...(aiNotice === "always" ? {} : { aiNotice }) });
    const t = shown.teaser ? { ...shown, teaser: currentWording(shown.teaser) } : shown;
    if (t.icon !== "brand") return { ...t, icon: t.icon };
    const logo = await cachedLogo(s.sql, widget.tenant_id);
    return { ...t, icon: BRAND_ICON_FALLBACK, iconUrl: logo ? widgetLogoUrl(s.cfg.PUBLIC_BASE_URL, widget.id, logo) : null };
  }

  route(
    app,
    {
      method: "get",
      path: "/v1/widgets/{widgetId}/config",
      tag: "Widget",
      summary: "Public widget configuration",
      description: "Everything the widget needs to render before the first message. Cacheable for a minute (so a pause or a resume reaches pages loaded afterwards within a minute; questions are refused at once).",
      auth: "none",
      // The design the page asks for (data-preset, 1.0.55), whose parts the server resolves (the mascot's pictures); a
      // name it does not know is the widget's own.
      query: z.object({ preset: z.string().max(40).optional() }),
      response: { status: 200, schema: PublicWidgetConfig },
    },
    async (c, { query }) => {
      const widget = await widgets.get(param(c, "widgetId"));
      if (!widget) throw notFound("widget");
      assertOrigin(c, widget);
      const asked = WidgetPreset.safeParse(query.preset);
      const assistant = await getAssistant(s.sql, widget.tenant_id, widget.assistant_id);
      if (!assistant) throw notFound("widget");
      const models = s.models.forTenant(widget.tenant_id);
      // The main texts in the widget's language, and the versions of the other languages it can offer.
      const local = publicTextsOf(assistant, widget);
      const pause = pauseOf(widget);
      // No language model answers now (none, all failing, the budget or the organization's ceiling used up): answers are only quotes.
      const quotes = !models.answersNow(assistant.model_alias) || (await budgetGone(widget));
      // The suggested questions for that mode, by what the last check of the sources found.
      const items = await loadItems(s.sql, assistant);
      const anyListed = items.length > 0 || local.assistant.suggestions.length > 0 || Object.values(local.texts).some((v) => v.suggestions?.length);
      const checks = anyListed ? await loadChecks(s.sql, assistant.tenant_id, assistant.id) : { get: () => undefined };
      const lists = chosenLists(local.mainLocale, local.assistant.suggestions, local.texts, checks, quotes ? "quotes" : "model", items);
      const address = styleOf(assistant).address;
      const answerLanguages = answerLanguagesOf(widget);
      // The button settings of 1.0.47 that change something, and the loader's one flag to fetch their file. A rotating
      // hint has questions to show when a visitor may ask (not signed-in only) and a language lists one now (the lists
      // hold only those of the answer mode).
      const asks = widget.access !== "signed-in" && [lists.main, ...Object.values(lists.texts)].some((v) => !!v.suggestions?.some((q) => q.trim()));
      const look = launcherLookOf(await publicTheme(widget, asked.success ? asked.data : undefined), lists.texts, asks, pause?.mode ?? null);
      // With handoff on (1.0.47): asking first, the limit on a wait and what follows it, and the card's texts per language.
      const handoff = handoffOf(assistant.handoff);
      // Whom the organization serves (1.0.55): the wording of the built-in texts (the card's line, the links title).
      const sector = await cachedSector(s.sql, widget.tenant_id);
      // Operator hours (1.0.49): whether the team answers now, shown before the visitor asks; pressing still asks the server.
      // Within the hours, someone must also have the Inbox open (signed in to the console and active within minutes):
      // a team that is out shows as not available, while a request is still taken and waits as usual. Only whether.
      const now = new Date();
      // Only people who may answer on this site count (eligible.ts), as for the alerts.
      const team = handoff.enabled ? await teamNow(s.sql, widget.tenant_id, now, null, widget.id) : null;
      const hours = team?.hours ?? null;
      // The groups a request may go to: by the visitor's choice when asking first, by itself (1.0.56) also without it.
      const alone = handoff.enabled && (await teamSettings(s.sql, widget.tenant_id)).choice === "auto";
      const places = handoff.enabled ? await offeredTeams(s.sql, assistant, alone) : [];
      const groupsNow = places.length ? await teamsNow(s.sql, widget.tenant_id, places, now, widget.id) : null;
      // Groups (1.0.55), asking first only: the card offers them, each with whether someone of it can answer now.
      const groups = handoff.confirm ? places : [];
      // A request finds its group by itself (1.0.56): the person button asks the server first.
      const auto = groups.length > 0 && alone;
      // With groups, someone can answer when the general queue or a group offered can: the start screen and the person
      // button never say the team is away while the card offers a group that is there. When none is, a return time only
      // when every one is closed by its hours (anyDestination): within the hours of one, nobody is there now.
      const groupOpen = groups.some((g) => groupsNow?.get(g.id)?.open);
      const status: HoursState | null = team
        ? anyDestination(
            team,
            groups.map((g) => {
              const shown = groupsNow?.get(g.id);
              return { status: { open: shown?.open ?? true, opensAt: shown?.opensAt ? new Date(shown.opensAt) : null, closesAt: null }, scheduled: hoursStatus(hoursForTeam(g, team.hours)!, now) };
            }),
          )
        : null;
      const recorded = !!team?.recorded || groupOpen;
      // When someone is back, for each destination nobody can answer for now (1.0.56): an open request reads its own only,
      // in the visitor's language, which may be none of the site's. Those with the same return (the same hours) are one entry.
      const returns = new Map<string, { teams: (string | null)[]; at: string | null; texts: Record<string, string> }>();
      for (const [name, state, own] of [
        [null, team?.status, hours] as const,
        ...places.map((g) => [g.name, groupsNow?.get(g.id), hoursForTeam(g, hours)] as const),
      ]) {
        if (!state || !own || state.open) continue;
        const at = state.opensAt ? new Date(state.opensAt) : null;
        const key = at ? `${at.getTime()} ${own.timeZone}` : "";
        const same = returns.get(key);
        if (same) same.teams.push(name);
        else {
          const line = (l: string) => availabilityText({ open: false, opensAt: at, closesAt: null }, own.timeZone, l, now, address);
          returns.set(key, { teams: [name], at: at?.toISOString() ?? null, texts: Object.fromEntries(LANGUAGES.map((l) => [l, line(l)])) });
        }
      }
      const languages = handoff.enabled
        ? Object.fromEntries(
            Object.entries(local.languages).map(([l, v]) => [
              l,
              {
                ...v,
                // The office's contacts named in that language too (1.0.54), so a card from these texts is in one language.
                handoff: { ...messages(l, address, sector).handoffCard, contacts: contactNamesIn(assistant, widget.default_locale, l), ...(groups.length ? { teams: messages(l, address).teamCard } : {}) },
                ...(status ? { availability: availabilityText(status, hours!.timeZone, l, now, address) } : {}),
              },
            ]),
          )
        : local.languages;
      const { keep, keepDays, keepAsk, ...features } = widget.features;
      const disclaimer = shownNotice(local.assistant.disclaimer, local.mainLocale);
      // Only when there are some (1.0.56), so the other configs are as before.
      const stockNotices = productNotices([disclaimer, ...Object.values(lists.texts).map((v) => v.disclaimer)]);
      const body: PublicWidgetConfig = {
        widgetId: widget.id,
        assistant: {
          name: local.assistant.name,
          greeting: local.assistant.greeting,
          suggestions: lists.main.suggestions,
          suggestionsQuotesReady: lists.main.suggestionsQuotesReady,
          placeholder: local.assistant.placeholder,
          disclaimer,
          ...(address && address !== "default" ? { address } : {}),
        },
        theme: look.theme,
        ...(look.look ? { launcherLook: true as const } : {}),
        defaultLocale: widgetLocaleOf(widget),
        mainLocale: local.mainLocale,
        texts: lists.texts,
        languages,
        ...(Object.keys(stockNotices).length ? { stockNotices } : {}),
        ...(answerLanguages.mode === "list" ? { answerLanguages: answerLanguages.list } : {}),
        // Absent for every other organization, so their config is as before.
        ...(sector === "public" ? { sector } : {}),
        ...(quotes ? { answerMode: "quotes" as const } : {}),
        features: {
          ...featuresShown(features),
          voice: widget.features.voice ?? false,
          attachments: widget.features.attachments === true && models.supportsVision(assistant.model_alias),
          files: widget.features.attachments === true && models.hasLanguageModel(assistant.model_alias),
          // To a person of the team (1.0.50): absent while off (the default), so those configs are as before.
          ...(widget.features.attachmentsToPerson === true ? { attachmentsToPerson: true } : {}),
          helpCenter: widget.features.helpCenter === true,
          // Visitors may keep a conversation on their device (1.0.49), for this many days; absent while off, and with
          // local storage (where it is stored but not offered, as the console shows it); with it, the question at the
          // first close (keepAsk, 1.0.55), absent while off.
          ...(keep && widget.features.storage === "session" ? { keep, keepDays: keepDays ?? KEEP_DAYS_DEFAULT, ...(keepAsk === true ? { keepAsk } : {}) } : {}),
          // The leave-a-contact form (1.0.49): only when on, with handoff on (else the config is as before, byte for byte).
          ...(widget.features.contactForm === true && handoff.enabled ? { contactForm: true } : {}),
        },
        access: widget.access,
        signInUrl: widget.sign_in_url,
        signInMessage: widget.sign_in_message || null,
        memory: assistant.memory && models.hasLanguageModel(assistant.model_alias),
        handoff: {
          enabled: handoff.enabled,
          url: handoff.url,
          label: local.assistant.handoffLabel,
          // The contact link's own name (1.0.54): only when set, so the other configs are as before.
          ...(local.assistant.handoffUrlLabel ? { urlLabel: local.assistant.handoffUrlLabel } : {}),
          ...(handoff.enabled
            ? { confirm: handoff.confirm!, waitMinutes: handoff.waitMinutes!, afterWait: handoff.afterWait!, phone: handoff.phone ?? null, email: handoff.email ?? null }
            : {}),
          // `recorded` (1.0.54): whether a request made now reaches the team (not outside the hours in contact mode).
          ...(status ? { availability: { open: status.open, opensAt: status.opensAt?.toISOString() ?? null, closesAt: status.closesAt?.toISOString() ?? null, recorded } } : {}),
          // Only with groups (1.0.55), so the other configs are as before.
          ...(groups.length ? { teams: groups.map((g) => ({ id: g.id, name: g.name, open: groupsNow?.get(g.id)?.open ?? true })) } : {}),
          ...(auto ? { auto: true as const } : {}),
          ...(returns.size ? { returns: [...returns.values()] } : {}),
        },
        privacyAck: publicAck(privacyAckOf(widget)),
        // What visitors see while paused; never when or by whom.
        paused: pause && { mode: pause.mode },
        protocolVersion: PROTOCOL_VERSION,
      };
      c.header("Cache-Control", "public, max-age=60");
      return c.json(body);
    },
  );

  route(
    app,
    {
      method: "get",
      path: "/v1/widgets/{widgetId}/logo",
      tag: "Widget",
      summary: "Organization logo of a widget",
      description:
        "The organization's logo (console look) for the widget's button and header, only while the widget is set to show it " +
        "(theme `icon: brand`; the public config links it as `theme.iconUrl`). 404 otherwise. Cacheable for 5 minutes; answers If-None-Match with 304.",
      auth: "none",
      response: { status: 200, description: "The logo (PNG, JPEG or WebP)", contentType: "image/*" },
    },
    async (c) => {
      const widget = await widgets.get(param(c, "widgetId"));
      if (!widget) throw notFound("widget");
      assertOrigin(c, widget);
      // Only for widgets that show it: the endpoint must not serve images for anything else.
      const logo = widget.theme.icon === "brand" ? await cachedLogo(s.sql, widget.tenant_id) : null;
      if (!logo) throw notFound("logo");
      // Loadable from the sites that embed the widget.
      const headers = logoHeaders(logo, true);
      // c.body keeps the CORS headers set before the handler.
      if (matchesEtag(c.req.header("if-none-match"), headers.etag!)) return c.body(null, 304, headers);
      return c.body(new Uint8Array(logo.bytes), 200, { ...headers, "content-length": String(logo.bytes.byteLength) });
    },
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/sessions",
      tag: "Widget",
      summary: "Start a chat session",
      description:
        "Exchanges an optional host-signed user token (HS256 JWT signed with the widget identity secret) for a " +
        "short-lived session token. Without a user token the visitor is anonymous and can only read `public` knowledge; " +
        "a widget for signed-in users only (`access: signed-in`) refuses that with 403 `sign_in_required`. An anonymous " +
        "visitor id closed to one conversation (POST /v1/conversations/{id}/close-identity, 1.0.55) says so in `closedTo`; " +
        "its sessions end with its days (`expiresAt`); past them, or once the visitor ended it (POST " +
        "/v1/conversations/{id}/revoke-identity), it gets no session (409 `conflict`, `details.reason` `identity_ended`): " +
        "start with a new id.",
      auth: "none",
      body: CreateSessionRequest,
      response: { status: 201, schema: Session },
    },
    async (c, { body }) => {
      await s.limiter.hit(`sess:ip:${c.get("clientIp")}`, s.cfg.RATE_LIMIT_SESSIONS_PER_HOUR_IP, 3600);
      const widget = await widgets.get(body.widgetId);
      if (!widget) throw notFound("widget");
      assertOrigin(c, widget);
      if (!body.userToken && widget.access === "signed-in") throw signInRequired();
      // Each anonymous session is a new visitor with its own limits: scripts must not mint them freely.
      if (!body.userToken && !c.req.header("origin") && !anonymousWithoutOrigin(s.cfg)) {
        metrics.rejected.inc({ reason: "anonymous_without_origin" });
        throw new ApiError(ErrorCode.OriginNotAllowed, "anonymous sessions are only started from a web page (Origin header); sign the user in with a user token instead");
      }

      let subjectId: string;
      let subjectKind: "anonymous" | "user";
      let subjectName: string | null = null;
      let subjectEmail: string | null = null;
      let access: string[];
      let maxExp: number | undefined;
      if (body.userToken) {
        // A widget for signed-in users only: the visitor must sign in again; otherwise a plain 401. Both say why.
        const refused = (reason: string, message: string) =>
          widget.access === "signed-in"
            ? new ApiError(ErrorCode.SignInRequired, `sign in again: ${message}`, { reason })
            : new ApiError(ErrorCode.Unauthorized, message, { reason });
        // A secret saved under another SECRET_KEY verifies no token: every token is refused, as without one.
        const secret = readSecret(s.secretsKey, widget.identity_secret, { kind: "widget", id: widget.id, tenantId: widget.tenant_id }, s.log);
        if (secret === null) {
          throw refused(SECRET_UNREADABLE, "the widget's identity secret cannot be read on the server (it was saved under another SECRET_KEY): an administrator must rotate it");
        }
        const claims = await verifyUserToken(body.userToken, secret).catch((err: unknown) => {
          if (!(err instanceof UserTokenError)) throw err;
          throw refused(err.reason, err.message);
        });
        subjectId = `user:${claims.sub}`;
        subjectKind = "user";
        subjectName = claims.name ?? null;
        subjectEmail = claims.email ?? null;
        access = [...new Set([ACCESS_PUBLIC, ACCESS_USERS, ...(claims.groups ?? [])])];
        // Group changes on the host side take effect within an hour at most.
        maxExp = Math.floor(Date.now() / 1000) + USER_SESSION_MAX_SECONDS;
      } else {
        // Each conversation may start under a new anonymous id (features.keep), with fresh limits per visitor.
        await s.limiter.hit(`sess:anon:${widget.id}:${c.get("clientIp")}`, s.cfg.RATE_LIMIT_ANONYMOUS_SESSIONS_PER_HOUR_IP_WIDGET, 3600);
        subjectId = `anon:${body.anonymousId ?? randomToken(18)}`;
        subjectKind = "anonymous";
        access = [ACCESS_PUBLIC];
      }
      // An id closed to one conversation: only within its days, and never once the visitor deleted it from the device.
      const closure = subjectKind === "anonymous" && body.anonymousId ? await identityClosure(s.sql, { tenantId: widget.tenant_id, widgetId: widget.id, subjectId }) : null;
      if (closure?.ended) throw conflictBecause("this visitor id has ended: start with a new one", "identity_ended");
      // Its sessions end with its days too.
      if (closure) maxExp = Math.min(maxExp ?? Number.MAX_SAFE_INTEGER, Math.floor(closure.until.getTime() / 1000));
      // The id the tab held before, by its session: one visitor counted once (visitor_links). Anything else is ignored,
      // and an id the visitor ended (Delete, or No to keeping) is never linked (linkVisitor, revokeIdentity).
      if (subjectKind === "anonymous" && body.previousSession) {
        const before = await s.sessions.verify(body.previousSession).catch(() => null);
        if (before?.subjectKind === "anonymous" && before.tenantId === widget.tenant_id && before.widgetId === widget.id) {
          await linkVisitor(s.sql, { tenantId: widget.tenant_id, widgetId: widget.id, subjectId }, before.subjectId);
        }
      }

      const { token, expiresAt } = await s.sessions.sign(
        {
          tenantId: widget.tenant_id,
          widgetId: widget.id,
          assistantId: widget.assistant_id,
          subjectId,
          subjectKind,
          subjectName,
          subjectEmail,
          access,
          locale: body.locale ?? null,
        },
        maxExp,
      );
      const res: Session = {
        token,
        expiresAt: expiresAt.toISOString(),
        subject: { id: subjectId, kind: subjectKind, name: subjectName },
        ...(subjectKind === "anonymous" ? { closedTo: closure?.conversationId || null } : {}),
      };
      c.header("Cache-Control", "no-store");
      return c.json(res, 201);
    },
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/sessions/end",
      tag: "Chat",
      summary: "End an anonymous visitor id, as a page is left",
      description:
        "1.0.55: what POST /v1/conversations/{id}/revoke-identity does, for anonymous id `anonymousId` of the widget and " +
        "its conversation `conversationId`, without a session: the id is the visitor's own secret. Takes a plain-text " +
        "JSON body, so a page being left still sends it (`keepalive`, no preflight). The widget's origin is checked as " +
        "for a session. 204 when ended, now or before; 404 when the id does not own the conversation. With " +
        "`nextAnonymousId` (1.0.56) the conversation goes on under that new id, in the tab that still shows it: the id " +
        "kept on the device ends, and nothing is lost for the visitor. Where the id was closed to the conversation, the " +
        "new one is too, until the same end. Only while the id owns that conversation and no other, and the new one was " +
        "never used: otherwise 409 `conflict` and nothing changes. With or without it, 409 with `details.reason` " +
        "`request_waiting` (1.0.56) while a request for a person waits, or a person answers, in the conversation, or one was " +
        "asked for in another conversation of the id: the reply is read with that id, so it ends later, after the widget's " +
        "days kept on the device (`features.keepDays`) or when its closure says. Until then it starts no other " +
        "conversation, and an id that has this one only is closed to it, as by close-identity.",
      auth: "none",
      body: EndIdentityRequest,
      response: { status: 204, description: "Ended" },
    },
    async (c, { body }) => {
      await s.limiter.hit(`sess:ip:${c.get("clientIp")}`, s.cfg.RATE_LIMIT_SESSIONS_PER_HOUR_IP, 3600);
      const widget = await widgets.get(body.widgetId);
      if (!widget) throw notFound("widget");
      assertOrigin(c, widget);
      if (!c.req.header("origin") && !anonymousWithoutOrigin(s.cfg)) throw new ApiError(ErrorCode.OriginNotAllowed, "an anonymous id is ended only from a web page (Origin header)");
      const owner = { tenantId: widget.tenant_id, widgetId: widget.id, subjectId: `anon:${body.anonymousId}` };
      if (!(await getOwnedConversation(s.sql, owner, body.conversationId))) throw notFound("conversation");
      const days = widget.features.keepDays ?? KEEP_DAYS_DEFAULT;
      const why = body.nextAnonymousId
        ? await moveIdentity(s.sql, owner, body.conversationId, `anon:${body.nextAnonymousId}`, days)
        : (await revokeIdentity(s.sql, owner, body.conversationId, days))
          ? null
          : "request_waiting";
      if (why) throw why === "request_waiting" ? requestWaiting() : conflictBecause("this visitor id has other conversations, or the new one was used before", why);
      return c.body(null, 204);
    },
  );
}
