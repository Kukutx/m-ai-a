/** Single sign-on checks that need no provider: what the ID token says of the e-mail address, the answer's issuer, the switch's owner rule. */
import { describe, expect, it } from "vitest";
import { ssoChanges, type SsoRow } from "../src/auth/console.js";
import { checkResponseIssuer, emailVerifiedClaim, expectedIssuer, OidcError, type ProviderMetadata } from "../src/auth/oidc.js";

describe("what the provider says of the e-mail address", () => {
  const [yes, no] = [[true, "true", "True", " TRUE ", 1, "1", " 1 "], [false, "false", "False", "FALSE", " false ", 0, "0"]];
  // Nobody knows what these say: not that the address is verified.
  const unknown = ["yes", "no", "", " ", "null", "11", 2, -1, {}, [], [true], ["true"]];

  it.each(["email_verified", "xms_edov"])("reads %s as a boolean, 1 or 0, or either as text; any other value is «not verified», and only an absent one says nothing", (claim) => {
    for (const v of yes) expect(emailVerifiedClaim({ [claim]: v }), JSON.stringify(v)).toBe(true);
    for (const v of [...no, ...unknown]) expect(emailVerifiedClaim({ [claim]: v }), JSON.stringify(v)).toBe(false);
    for (const v of [undefined, null]) expect(emailVerifiedClaim({ [claim]: v }), String(v)).toBeNull();
    expect(emailVerifiedClaim({})).toBeNull();
  });

  it("reads Microsoft Entra ID's xms_edov, and a «false» from either claim wins", () => {
    expect(emailVerifiedClaim({ xms_edov: true })).toBe(true);
    expect(emailVerifiedClaim({ xms_edov: "true" })).toBe(true);
    expect(emailVerifiedClaim({ xms_edov: false })).toBe(false);
    expect(emailVerifiedClaim({ email_verified: true, xms_edov: false })).toBe(false);
    expect(emailVerifiedClaim({ email_verified: "false", xms_edov: true })).toBe(false);
    expect(emailVerifiedClaim({ email_verified: true, xms_edov: true })).toBe(true);
    // A claim nobody can read counts as a «false» too; one that is not there leaves the word to the other.
    expect(emailVerifiedClaim({ email_verified: true, xms_edov: "no" })).toBe(false);
    expect(emailVerifiedClaim({ email_verified: null, xms_edov: "1" })).toBe(true);
  });
});

describe("the issuer of the answer to the authorization request (RFC 9207)", () => {
  const meta = (supported?: boolean): ProviderMetadata => ({
    issuer: "https://login.example.com/tenant/v2.0",
    authorization_endpoint: "https://login.example.com/authorize",
    token_endpoint: "https://login.example.com/token",
    jwks_uri: "https://login.example.com/keys",
    ...(supported === undefined ? {} : { authorization_response_iss_parameter_supported: supported }),
  });
  const check = (m: ProviderMetadata, iss: string[] | undefined) => () => checkResponseIssuer(expectedIssuer(m), iss);

  it("takes the provider's own issuer, also from a provider that does not say it sends one", () => {
    for (const m of [meta(), meta(false), meta(true)]) expect(check(m, ["https://login.example.com/tenant/v2.0"])).not.toThrow();
  });

  it("refuses another issuer, compared as a plain string, and one sent twice", () => {
    for (const iss of ["https://evil.example/tenant/v2.0", "https://login.example.com/tenant/v2.0/", "HTTPS://login.example.com/tenant/v2.0", ""]) {
      expect(check(meta(), [iss]), iss).toThrow(/another identity provider/);
    }
    expect(check(meta(), ["https://login.example.com/tenant/v2.0", "https://evil.example"])).toThrow(OidcError);
    expect(check(meta(), ["https://login.example.com/tenant/v2.0", "https://login.example.com/tenant/v2.0"])).toThrow(OidcError);
  });

  it("needs one from a provider that says it always sends it, and not from the others", () => {
    expect(check(meta(true), undefined)).toThrow(/did not say who it is/);
    expect(check(meta(true), [])).toThrow(/did not say who it is/);
    expect(check(meta(), undefined)).not.toThrow();
    expect(check(meta(false), undefined)).not.toThrow();
  });
});

describe("the switch for a provider that never says an address is verified", () => {
  const saved: SsoRow = {
    tenant_id: "t1",
    enabled: true,
    issuer: "https://login.example.com",
    client_id: "console",
    client_secret_enc: null,
    allowed_domains: ["example.com"],
    auto_provision_role: null,
    updated_at: new Date(),
    passwords_off_at: null,
    omits_email_verified_issuer: null,
  };
  const same = { enabled: true, issuer: "https://login.example.com", clientId: "console", allowedDomains: ["example.com"], autoProvisionRole: null };

  it("is an owner's change (sso.settings) both ways; sent unchanged or not sent, no change", () => {
    expect(ssoChanges(saved, { ...same, providerOmitsEmailVerified: true })).toEqual(["sso.settings"]);
    const on = { ...saved, omits_email_verified_issuer: saved.issuer };
    expect(ssoChanges(on, { ...same, providerOmitsEmailVerified: false })).toEqual(["sso.settings"]);
    expect(ssoChanges(saved, { ...same, providerOmitsEmailVerified: false })).toEqual([]);
    expect(ssoChanges(on, same)).toEqual([]);
    expect(ssoChanges(on, { ...same, providerOmitsEmailVerified: true })).toEqual([]);
    // Said of another provider than the saved one: off, so turning it on is a change.
    expect(ssoChanges({ ...on, omits_email_verified_issuer: "https://before.example.com" }, { ...same, providerOmitsEmailVerified: true })).toEqual(["sso.settings"]);
  });
});
