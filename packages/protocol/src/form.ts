/**
 * A question put to a person as a list of fields: what an action will send, a form to fill in, what a connected system
 * asks for, a colleague's request. The server makes it from the tool's JSON Schema (docs/api.md, "Forms").
 */
import { z } from "zod";

/** The version of forms described here, for `accepts.form` and `Form.v`. */
export const FORM_VERSION = 1;

/** How much a form holds. A tool whose schema needs more has no form. */
export const FORM_LIMITS = {
  fields: 30,
  options: 100,
  alternatives: 4,
  /** Characters of a label, a group's name, a unit, an option. `help`: a field's, or an option's. */
  label: 80,
  help: 300,
  quote: 200,
  /** Characters of a value on one line, and of a long one. */
  text: 2_000,
  long: 10_000,
  /** Bytes of the whole form, and of the values sent back, as JSON. */
  questionBytes: 32 * 1024,
  answerBytes: 64 * 1024,
} as const;

/** `choices` without `options` is a list of texts to read, never one to choose from. */
export const FieldType = z.enum(["text", "long", "number", "date", "datetime", "yesno", "choice", "choices", "email", "phone", "url"]);
export type FieldType = z.infer<typeof FieldType>;

export const FieldValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);
export type FieldValue = z.infer<typeof FieldValue>;

/** Where a value was read. */
export const FieldSource = z.object({
  kind: z.enum(["conversation", "document", "record", "system"]),
  label: z.string(),
  /** The page, the line: shown after the label. */
  detail: z.string().optional(),
  /** The words it was read in. */
  quote: z.string().max(FORM_LIMITS.quote).optional(),
});
export type FieldSource = z.infer<typeof FieldSource>;

/**
 * What the server's programs know of a value. `checked`: it is in the person's own words, equal to a record its author
 * cannot write, or fixed in the tool's definition. `read`: any other value, also one found again in a document or a page:
 * the person verifies it. `conflict`: two sources differ, the person chooses. `missing`: the person writes it.
 */
export const FieldState = z.enum(["checked", "read", "conflict", "missing"]);
export type FieldState = z.infer<typeof FieldState>;

const label = z.string().min(1).max(FORM_LIMITS.label);

export const Field = z
  .object({
    /** Where the value goes in the tool's arguments, as a JSON pointer: `/address/city`. */
    name: z.string(),
    type: FieldType,
    label,
    help: z.string().max(FORM_LIMITS.help).optional(),
    group: label.optional(),
    /** After a number: `€`, `kg`. */
    unit: label.optional(),
    decimals: z.number().int().min(0).optional(),
    /** The time zone of an hour (IANA name); say it when the browser's differs. */
    zone: z.string().optional(),
    required: z.boolean(),
    /** Shown, never changed: a value for it is refused. */
    readOnly: z.literal(true).optional(),
    /** May be folded away when it is also `checked` and unchanged. */
    minor: z.literal(true).optional(),
    options: z.array(z.object({ value: z.string(), label, help: z.string().max(FORM_LIMITS.help).optional() })).max(FORM_LIMITS.options).optional(),
    check: z
      .object({
        min: z.number().optional(),
        max: z.number().optional(),
        minLength: z.number().optional(),
        maxLength: z.number().optional(),
        minItems: z.number().optional(),
        maxItems: z.number().optional(),
      })
      .optional(),
    value: FieldValue.optional(),
    /** What the system holds now. */
    previous: FieldValue.optional(),
    source: FieldSource.optional(),
    /** A value without a state is one to verify, as `read`. */
    state: FieldState.optional(),
    /** A doubt of the server's program, in the chat's language. */
    note: z.string().optional(),
    /** For a `conflict`: the values found. */
    alternatives: z.array(z.object({ value: FieldValue, source: FieldSource })).max(FORM_LIMITS.alternatives).optional(),
    /** Not for the assistant's eyes: such a field never has `value`, `previous`, `alternatives`, `source` or `note`. */
    sensitive: z.literal(true).optional(),
    /** A sensitive field: the system already holds a value, which this one replaces. */
    replaces: z.literal(true).optional(),
    /** Values given before in this conversation, by code. */
    kept: z.array(z.object({ code: z.string(), hint: z.string().optional(), from: z.string() })).optional(),
  })
  .refine((f) => !f.sensitive || ([f.value, f.previous, f.alternatives, f.source, f.note] as unknown[]).every((x) => x === undefined), {
    message: "a sensitive field carries no value, previous value, alternative, source or note",
  });
export type Field = z.infer<typeof Field>;

/** Everything the person sees before something leaves: what is not here is not sent. */
export const Form = z.object({
  v: z.literal(FORM_VERSION),
  /** Confirm one's own action, fill in a form, answer a system that asks, approve another person's request. */
  purpose: z.enum(["confirm", "fill", "request", "approve"]),
  /** Raised when the form changes while it waits: the answer names the one that was seen. */
  revision: z.number().int().min(1),
  /** ISO 8601. */
  expiresAt: z.string(),
  title: z.string(),
  message: z.string().optional(),
  warning: z.string().optional(),
  /** The button's words: the action's own verb. */
  submit: z.string().optional(),
  /** Where the data go or, for `request`, who asks for them. */
  party: z.object({ name: z.string(), host: z.string().optional() }),
  /** For `approve`: who asks, and when. */
  asker: z.object({ name: z.string(), at: z.string() }).optional(),
  /** The person's own connection used, when there is one. */
  account: z.string().optional(),
  /** How many hours a sensitive value stays here; 0: until the call ends. */
  keepHours: z.number().min(0).optional(),
  fields: z.array(Field).max(FORM_LIMITS.fields),
});
export type Form = z.infer<typeof Form>;

/** What a client can draw, said with the question. The server never sends a form of a later version. */
export const Accepts = z.object({ form: z.number().int().min(1).optional() });
export type Accepts = z.infer<typeof Accepts>;
