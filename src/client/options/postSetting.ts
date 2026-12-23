import { sendJson } from "../http";

/**
 * One settings POST, shared by the contribution panels: post JSON, read `{ok, error}` back, turn a thrown fetch into an
 * error object.
 */
export async function postSetting(
  path: string,
  body: unknown,
  method = "POST",
): Promise<{ ok: boolean; error?: string }> {
  try {
    // No body with a DELETE: sendJson would write "null", which the server's JSON reader refuses.
    const r = await (method === "DELETE" ? fetch(path, { method }) : sendJson(path, body, { method }));
    return (await r.json()) as { ok: boolean; error?: string };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Request failed." };
  }
}

/** Sends a change made in a window outside Options; what goes wrong is told in a toast. */
export async function sendOrToast(
  path: string,
  body: unknown,
  toast: { error: (message: string) => void },
  fallback = "Could not update setting.",
): Promise<void> {
  try {
    const r = await sendJson(path, body);
    const j = (await r.json().catch(() => null)) as { error?: string } | null;
    if (!r.ok) throw new Error(j?.error || r.statusText);
  } catch (e) {
    toast.error(e instanceof Error ? e.message : fallback);
  }
}
