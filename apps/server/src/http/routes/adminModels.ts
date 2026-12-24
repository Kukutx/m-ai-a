import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  ErrorCode,
  ModelAliasName,
  ModelConnection,
  ModelConnectionInput,
  ModelConnectionPatch,
  ModelConnectionProbe,
  ModelConnectionTestResult,
  ModelList,
  ModelLocation,
  ModelConnectionListQuery,
  ModelLocationQuery,
  ModelOrder,
  ModelOrderInput,
  OUTPUT_MARKINGS,
  OutputMarkingList,
} from "@m-ai-a/protocol";
import { ApiError, badRequest, conflictBecause, notFound } from "../../lib/errors.js";
import {
  assertDestinationAsRead,
  assertKeyAsRead,
  givesApproval,
  createConnection,
  deleteConnection,
  connectionError,
  connectionLocation,
  getConnection,
  heldToRead,
  listConnections,
  listProviderModels,
  outsidePrivate,
  privateProblem,
  probeTarget,
  regionOutsideEu,
  targetError,
  keyFormatError,
  targetProblem,
  testConnection,
  toModelConnection,
  trustAfter,
  updateConnection,
  type ConnectionDeps,
  type ModelConnectionRow,
} from "../../models/connections.js";
import { deleteModelOrder, listModelOrders, saveModelOrder } from "../../models/order.js";
import { defaultRegion, euSettingUntrue } from "../../models/region.js";
import { hostingCountry } from "../../lib/vendor.js";
import { param, route } from "../define.js";
import { seesWholeAddress, WHOLE_ADDRESS_NOTE } from "../../auth/permissions.js";
import type { AppEnv, Services } from "../env.js";

const tid = (c: Context<AppEnv>) => c.get("tenantId");
const isUniqueViolation = (err: unknown) => (err as { code?: string })?.code === "23505";

/** AI models a tenant's admins connect in the console (cloud API keys or their own model servers). */
export function adminModelRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin";
  const deps: ConnectionDeps = { sql, key: s.secretsKey, allowPrivate: s.cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS };
  const shown = (r: ModelConnectionRow, tz: string | undefined, country: string | null, whole = true): ModelConnection => ({
    ...toModelConnection(r, deps.allowPrivate, deps.key, s.cfg.MODEL_EXPIRY_WARNING_DAYS, tz, country, whole),
    ...(s.connections.loadFailed(r) ? { loadFailed: true } : {}),
  });
  const conflict = (name: string) => conflictBecause(`a model named "${name}" already exists`, "name_taken");
  route(app, {
      method: "get", path: "/v1/admin/model-connections", tag: A, summary: "List the AI models connected in the console",
      description:
        "`tz`: the viewer's time zone (IANA), in which `daysLeft` and `availability` count the days to `availableUntil`; absent or unknown: UTC. " +
        "`region`: where each processes the data, as an admin set it or else the default for its address (`regionAuto`); a model on your network " +
        `is where the installation runs (the vendor's hosting country). ${WHOLE_ADDRESS_NOTE}`,
      auth: "admin", query: ModelConnectionListQuery, response: { status: 200, schema: z.array(ModelConnection) },
    },
    async (c, { query }) => {
      const [rows, country] = await Promise.all([listConnections(sql, tid(c)), hostingCountry(sql)]);
      const whole = seesWholeAddress(c.get("actor"));
      return c.json(rows.map((r) => shown(r, query.tz, country, whole)));
    });

  route(app, {
      method: "get", path: "/v1/admin/model-connections/output-markings", tag: A, summary: "Ways a model's answers can be marked as AI-generated",
      description:
        "The values `outputMarking` accepts (AI Act art. 50(2)), in the order to offer them; `marks: false` means not marked. " +
        "A connection without a value has not stated it. It is the admin's statement: the server checks nothing about the provider.",
      auth: "admin", response: { status: 200, schema: OutputMarkingList },
    },
    (c) => c.json({ items: OUTPUT_MARKINGS.map((m) => ({ id: m.id, marks: m.marks })) }));

  route(app, {
      method: "get", path: "/v1/admin/model-connections/location", tag: A, summary: "Where a connection would send the data",
      description:
        "By the server's own rule, for a form before saving: `network` or `external` (Claude, an address outside your network, or any address while this server may not call private ones), " +
        "and the default `region` for these details (`eu`, `non_eu` or `unknown`; `model` matters for AWS Bedrock inference profiles).",
      auth: "admin", query: ModelLocationQuery, response: { status: 200, schema: ModelLocation },
    },
    async (c, { query }) => {
      const target = { provider: query.provider, baseUrl: query.baseUrl?.trim() || null };
      return c.json({ location: connectionLocation(target, deps.allowPrivate), region: defaultRegion({ ...target, model: query.model?.trim() || undefined }, await hostingCountry(sql)) });
    });

  route(app, {
      method: "post", path: "/v1/admin/model-connections", tag: A, summary: "Connect an AI model",
      description:
        "A Claude model (`anthropic`, with an API key) or any server that speaks the OpenAI Chat Completions protocol " +
        "(`openai-compatible`: OpenAI, Ollama, vLLM, LM Studio, gateways). It serves the listed model aliases for this tenant " +
        "before the server's own models, which stay as failover. The key is stored encrypted and never returned. " +
        "Addresses on a private network need OUTBOUND_ALLOW_PRIVATE_NETWORKS=true on the server (without it every connection counts as outside). A model outside your network, and Claude always, can serve " +
        "the `private` alias only with `trustedPrivate: true` (a provider that may receive private data); otherwise 400 with " +
        "`reason: \"private_external\"`. `region` (`eu`, `non_eu`, `unknown`) corrects where it processes the data when the default for its address is wrong; null keeps the default. " +
        "`eu` is refused (400, `reason: \"region_outside_eu\"` at `region`) where AWS Bedrock's address and model are outside the EU by default: an AWS Region outside the EU, " +
        "or an inference profile that may route outside it (`global.`, `us.`…, or `eu.` from London or Zurich). " +
        "Claude with no `baseUrl` is Anthropic's API: an AWS Bedrock model id (`eu.anthropic.…`, `anthropic.…`) or Bedrock API key without its address is a 400 with `reason: \"bedrock_address_required\"` at `baseUrl`, " +
        "and an AWS Bedrock address not ending in `/anthropic` one with `reason: \"bedrock_address_path\"`. " +
        "A Bedrock API key (`ABSK…`, `bedrock-api-key-…`) goes only to AWS Bedrock's own address (`bedrock-runtime.<region>.amazonaws.com`, its VPC endpoints, `bedrock-mantle`), " +
        "whatever the provider: another address is also `bedrock_address_required`; AWS Bedrock's address over `http://` is `bedrock_address_https`. " +
        "An `apiKey` with more than the key (a space or line break, a quote, a character outside printable ASCII, `=` before its end: `Bearer …`, `NAME=…`) is a 400 with `reason: \"key_format\"` at `apiKey`, here, on `PATCH`, `/test` and `/models` (1.0.55). " +
        "A connection saved before these address rules that they refuse answers no calls (logged once) and reads `addressRefused` with the reason; a stored `region: \"eu\"` the `region_outside_eu` rule refuses reads as the default. " +
        "One the server could not load answers no calls either and reads `loadFailed: true`; every other connection still works (1.0.59). " +
        "Other replicas load the change within 15 seconds.",
      auth: "admin", body: ModelConnectionInput, response: { status: 201, schema: ModelConnection },
    },
    async (c, { body }) => {
      const keyFormat = keyFormatError(body.apiKey);
      if (keyFormat) throw keyFormat;
      const problem = targetProblem(body);
      if (problem) throw targetError(problem);
      if (privateProblem(body, deps.allowPrivate)) throw outsidePrivate();
      if (body.region === "eu" && euSettingUntrue(body)) throw regionOutsideEu();
      try {
        const row = await createConnection(deps, tid(c), body);
        await s.connections.refresh();
        return c.json(shown(row, "UTC", await hostingCountry(sql)), 201);
      } catch (err) {
        if (isUniqueViolation(err)) throw conflict(body.name);
        throw err;
      }
    });

  route(app, {
      method: "patch", path: "/v1/admin/model-connections/{id}", tag: A, summary: "Update a connected AI model",
      description:
        "Leave out `apiKey` to keep the stored key; `null` removes it. The stored key is kept only with its provider and origin: a change of `provider`, or of `baseUrl` to another origin, " +
        "without `apiKey` is a 400 with `details[].reason: \"secret_origin_changed\"` at `apiKey` (1.0.45). Such a change also drops `trustedPrivate`, approved for the provider and origin it was given for, unless it sets `trustedPrivate: true` again (1.0.55); so does a change that sends another `apiKey` (a new key or `null`), as the approval was given for the key saved then; the key stored sent again changes nothing (1.0.55). The same `private_external` rule as on create applies to the result when the change sets `provider`, `baseUrl`, another `apiKey`, `aliases` or `trustedPrivate`. " +
        "A `region` set holds for its address and model: a change of `baseUrl` or `model` goes back to the default for the new address, unless it sets another `region` too; `region: null` goes back to the default. " +
        "`expectedProvider` and `expectedBaseUrl`, as read, make the change hold only while the connection still calls them, checked under the lock the save takes: " +
        "otherwise a 409 with `details.reason: \"destination_changed\"` and the current `provider` and `baseUrl`, and nothing is saved (1.0.55). Send them with a new `apiKey`: it then goes only where it was given for. " +
        "A change of `apiKey` without them, that sets no provider or address itself, is held to the ones the connection had when the request arrived (the same 409 when another save moves it before this one is written); a move saved before the request is seen only with them (1.0.56). " +
        "`expectedApiKeyVersion` (`apiKeyVersion` as read) holds it to the key it was read with: 409 `key_changed` once another key, or none, is stored. " +
        "`expectedTrustedPrivate` (`trustedPrivate` as read), with `trustedPrivate: true`: 409 `approval_changed` when the approval stored is another (1.0.55). " +
        "A change that gives the approval (`trustedPrivate: true` where the connection would not keep it otherwise) must send `expectedApiKeyVersion` and `expectedTrustedPrivate`, as read: without them, a 400 with `details[].reason: \"key_version_required\"` or `\"approval_read_required\"` at the missing field; until 1.0.54 such a change saved (1.0.55). " +
        "The `region_outside_eu` rule of create applies to the result (with the stored region when the change does not set one) when the change sets `provider`, `baseUrl`, `model` or `region`; " +
        "the address rules of create (`bedrock_address_required`, `bedrock_address_path`, `bedrock_address_https`) apply to the result always. Both are checked again on the row as the save locks it.",
      auth: "admin", body: ModelConnectionPatch, response: { status: 200, schema: ModelConnection },
    },
    async (c, { body }) => {
      const current = await getConnection(sql, tid(c), param(c, "id"));
      if (!current) throw notFound("model connection");
      // Before the checks of the change itself, which are for the destination it was made for (and again under the lock).
      assertDestinationAsRead(current, body);
      // A key sent is compared with the stored one under the lock (the same key sent again changes nothing): checked there.
      assertKeyAsRead(current, body, givesApproval(current, { ...body, apiKey: undefined }));
      const keyFormat = keyFormatError(body.apiKey);
      if (keyFormat) throw keyFormat;
      const problem = targetProblem({
        provider: body.provider ?? current.provider,
        baseUrl: body.baseUrl !== undefined ? body.baseUrl : current.base_url,
        model: body.model ?? current.model,
        apiKey: body.apiKey !== undefined ? body.apiKey : current.api_key_enc ? "stored" : null,
      });
      if (problem) throw targetError(problem);
      const next = {
        provider: body.provider ?? current.provider,
        baseUrl: body.baseUrl !== undefined ? body.baseUrl : current.base_url,
        aliases: body.aliases ?? current.aliases,
        // A key sent is checked under the lock, against the key stored then (the same key sent again changes nothing).
        trustedPrivate: trustAfter(current, { ...body, apiKey: undefined }),
      };
      // Checked when the change is about where it runs or what it serves; a row saved before this rule
      // can still be renamed or turned off (it never gets private data meanwhile: the registry drops it).
      const placement = body.provider !== undefined || body.baseUrl !== undefined || body.aliases !== undefined || body.trustedPrivate !== undefined;
      if (placement && privateProblem(next, deps.allowPrivate)) throw outsidePrivate();
      try {
        const row = await updateConnection(deps, tid(c), current.id, heldToRead(current, body));
        if (!row) throw notFound("model connection");
        await s.connections.refresh();
        return c.json(shown(row, "UTC", await hostingCountry(sql)));
      } catch (err) {
        if (isUniqueViolation(err)) throw conflict(body.name ?? current.name);
        throw err;
      }
    });

  route(app, { method: "delete", path: "/v1/admin/model-connections/{id}", tag: A, summary: "Disconnect an AI model", description: "Assistants keep their alias; the server's own models (or another connection) serve it from now on.", auth: "admin", response: { status: 204 } },
    async (c) => {
      if (!(await deleteConnection(sql, tid(c), param(c, "id")))) throw notFound("model connection");
      await s.connections.refresh();
      return c.body(null, 204);
    });

  route(app, {
      method: "post", path: "/v1/admin/model-connections/test", tag: A, summary: "Try connection details",
      description:
        "Sends a one-line prompt with the given details (saved or not) and reports the reply or the error. Leave out `apiKey` and pass `connectionId` to use a saved connection's key: " +
        "only with its saved provider and origin, otherwise a 400 with `details[].reason: \"secret_origin_changed\"` (1.0.45). " +
        "Details that AWS Bedrock's address rules of create refuse (`bedrock_address_required`, `bedrock_address_path`, `bedrock_address_https`) are the same 400, and nothing is sent (1.0.55).",
      auth: "admin", body: ModelConnectionProbe, response: { status: 200, schema: ModelConnectionTestResult },
    },
    async (c, { body }) => {
      if (!body.model) throw badRequest("model is required");
      const keyFormat = keyFormatError(body.apiKey);
      if (keyFormat) throw keyFormat;
      const target = await probeTarget(deps, tid(c), body, s.log);
      return c.json(await testConnection(target, deps.allowPrivate, s.log));
    });

  route(app, {
      method: "post", path: "/v1/admin/model-connections/models", tag: A, summary: "List the models a server offers",
      description:
        "Calls the server's model list (`GET {baseUrl}/models`; for Anthropic `GET /v1/models`) so the console can offer the names to pick from. " +
        "Claude on AWS Bedrock has none: a 400 with `details.reason: \"no_model_list\"` (type the inference profile id). " +
        "Details that AWS Bedrock's address rules of create refuse are the same 400 as there, and nothing is sent (1.0.55). " +
        "A saved connection's key (`connectionId` without `apiKey`) is used only with its saved provider and origin, otherwise a 400 with `details[].reason: \"secret_origin_changed\"` (1.0.45).",
      auth: "admin", body: ModelConnectionProbe, response: { status: 200, schema: ModelList },
    },
    async (c, { body }) => {
      const keyFormat = keyFormatError(body.apiKey);
      if (keyFormat) throw keyFormat;
      const target = await probeTarget(deps, tid(c), body, s.log);
      try {
        return c.json({ models: await listProviderModels(target, deps.allowPrivate) });
      } catch (err) {
        throw connectionError(err, deps.allowPrivate, s.log);
      }
    });

  // Which model answers each alias first; GET /v1/admin/models shows the result.
  const aliasParam = (c: Context<AppEnv>) => {
    const alias = ModelAliasName.safeParse(param(c, "alias"));
    if (!alias.success) throw notFound("model alias");
    return alias.data;
  };

  route(app, { method: "get", path: "/v1/admin/model-orders", tag: A, summary: "List the saved model orders", auth: "admin", response: { status: 200, schema: z.array(ModelOrder) } },
    async (c) => c.json(await listModelOrders(sql, tid(c))));

  route(app, {
      method: "put", path: "/v1/admin/model-orders/{alias}", tag: A, summary: "Save which model answers an alias first",
      description:
        "`order`: deployment ids to try first, in this order (models connected in the console and the server's own); the others follow in " +
        "their usual order and the quotes-only mode always stays last. `unused`: server deployments this tenant leaves out of the alias. " +
        "Unknown ids are ignored, so a removed model needs no clean-up. An order that leaves no model able to answer now (one with " +
        "its key, at an address this server may call; the quotes-only mode counts only when the alias has nothing else) is a 400 with `reason: \"no_model_left\"`. " +
        "Other replicas load the change within 15 seconds.",
      auth: "admin", body: ModelOrderInput, response: { status: 200, schema: ModelOrder },
    },
    async (c, { body }) => {
      const alias = aliasParam(c);
      const problem = s.models.forTenant(tid(c)).orderProblem(alias, body);
      if (problem === "unknown_alias") throw notFound("model alias");
      if (problem) throw badRequest("the alias would be left with no model", [{ path: "unused", message: "keep at least one model for this alias", code: "custom", reason: problem }]);
      const saved = await saveModelOrder(sql, tid(c), alias, body);
      await s.connections.refresh();
      return c.json(saved);
    });

  route(app, { method: "delete", path: "/v1/admin/model-orders/{alias}", tag: A, summary: "Go back to the usual model order", description: "Models connected in the console first, oldest first, then the server's own (for `private`, models on your network first).", auth: "admin", response: { status: 204 } },
    async (c) => {
      if (!(await deleteModelOrder(sql, tid(c), aliasParam(c)))) throw notFound("model order");
      await s.connections.refresh();
      return c.body(null, 204);
    });
}
