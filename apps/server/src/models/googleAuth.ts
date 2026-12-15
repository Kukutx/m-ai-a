/**
 * Google credentials for Vertex AI: Application Default Credentials (GOOGLE_APPLICATION_CREDENTIALS, the gcloud
 * user's, workload identity federation, or the service account attached on Google Cloud), or the key file a deployment
 * names. google-auth-library fetches the access token when a call needs one and a new one before it expires; the
 * token stays in memory and is never logged.
 */
import { GoogleAuth, type GoogleAuthOptions } from "google-auth-library";

export const CLOUD_PLATFORM_SCOPE = "https://www.googleapis.com/auth/cloud-platform";

export interface GoogleCredentials {
  /** Headers that authorize one call: `authorization`, and `x-goog-user-project` for a user's credentials with a quota project. */
  headers(): Promise<Record<string, string>>;
  /** Forget the token and the credentials read so far: the next call reads them again and fetches a new token. */
  reset(): void;
}

/**
 * `credentialsFile`: a key file (a service account's, or any other credentials file Google's libraries read); without
 * it, Application Default Credentials. `projectId`: the project the calls go to, so the library does not look for one
 * (it would run gcloud and ask the metadata server, seconds outside Google Cloud, inside the first call's time limit).
 * `options` replaces parts of the library's setup (tests: where tokens come from).
 */
export function googleCredentials(
  o: { projectId?: string | undefined; credentialsFile?: string | undefined; options?: GoogleAuthOptions } = {},
): GoogleCredentials {
  let auth: GoogleAuth | null = null;
  return {
    async headers() {
      auth ??= new GoogleAuth({
        scopes: [CLOUD_PLATFORM_SCOPE],
        ...(o.projectId ? { projectId: o.projectId } : {}),
        ...(o.credentialsFile ? { keyFilename: o.credentialsFile } : {}),
        ...o.options,
      });
      return Object.fromEntries((await auth.getRequestHeaders()).entries());
    },
    reset() {
      auth = null;
    },
  };
}
