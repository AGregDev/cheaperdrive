import { ErrorBody, Me } from "@cheaperdrive/api";

/** The URL of the signed-in user endpoint. */
export const ME_URL = "/api/me";

/** Signing out goes through Cloudflare Access, which clears its own cookie. */
export const SIGN_OUT_URL = "/cdn-cgi/access/logout";

/** Why loading the signed-in user failed in a way the app cannot explain. */
export type MeErrorReason =
  /** The request never got a response: offline, DNS, or an Access redirect the browser blocked. */
  | "network"
  /** A status or error code outside the documented `GET /api/me` contract. */
  | "unexpected-status"
  /** The body was not JSON, or did not match the schema for its status. */
  | "invalid-body";

/** The outcome of {@link loadMe}. Every branch maps to one screen. */
export type MeResult =
  /** 200: the signed-in user and their home folder. */
  | { kind: "signed-in"; me: Me }
  /** 401 `unauthenticated`: no Access token, or one that failed validation. */
  | { kind: "unauthenticated" }
  /** 403 `account_disabled`: the owner turned this account off. */
  | { kind: "disabled" }
  /** 403 `forbidden`: a valid identity that may not use the app. */
  | { kind: "forbidden" }
  /** 503 `access_not_configured`: the owner has not finished the Access setup. */
  | { kind: "not-configured" }
  /** Anything else. */
  | { kind: "error"; reason: MeErrorReason };

/** The part of `fetch` that {@link loadMe} needs, so tests can pass a fake. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Reads a JSON body, or returns `undefined` when it is not JSON. */
async function readJson(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    return body;
  } catch {
    return undefined;
  }
}

/**
 * Fetches `GET /api/me` and sorts the response into a {@link MeResult}.
 *
 * It never throws: network failures, unknown statuses and bodies that fail
 * the `@cheaperdrive/api` schemas all become `{ kind: "error" }`. A known
 * status counts only when its body carries the matching error code.
 *
 * @param fetchFn - The fetch implementation; the browser's `fetch` by default.
 * @param signal - Aborts the request, for example when a component unmounts.
 */
export async function loadMe(
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<MeResult> {
  const init: RequestInit = {
    credentials: "same-origin",
    headers: { Accept: "application/json" },
  };
  if (signal !== undefined) {
    init.signal = signal;
  }

  let response: Response;
  try {
    response = await fetchFn(ME_URL, init);
  } catch {
    return { kind: "error", reason: "network" };
  }

  if (response.status === 200) {
    const me = Me.safeParse(await readJson(response));
    return me.success
      ? { kind: "signed-in", me: me.data }
      : { kind: "error", reason: "invalid-body" };
  }

  if (![401, 403, 503].includes(response.status)) {
    return { kind: "error", reason: "unexpected-status" };
  }

  const body = ErrorBody.safeParse(await readJson(response));
  if (!body.success) {
    return { kind: "error", reason: "invalid-body" };
  }

  const code = body.data.error.code;
  if (response.status === 401 && code === "unauthenticated") {
    return { kind: "unauthenticated" };
  }
  if (response.status === 403 && code === "account_disabled") {
    return { kind: "disabled" };
  }
  if (response.status === 403 && code === "forbidden") {
    return { kind: "forbidden" };
  }
  if (response.status === 503 && code === "access_not_configured") {
    return { kind: "not-configured" };
  }
  return { kind: "error", reason: "unexpected-status" };
}
