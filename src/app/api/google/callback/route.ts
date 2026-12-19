import { appOrigin, exchangeCode, readState } from "@/lib/server/google";
import { adminClient } from "@/lib/server/supabase";

/** Google redirects here after the user approves access. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = appOrigin(req);
  const back = (status: string) => Response.redirect(`${origin}/?tab=me&google=${status}`, 302);

  if (url.searchParams.get("error")) return back("cancelled");
  const userId = readState(url.searchParams.get("state") ?? "");
  const code = url.searchParams.get("code");
  if (!userId || !code) return back("error");

  try {
    const { refreshToken, scopes, email } = await exchangeCode(origin, code);
    if (!refreshToken) return back("error");
    const { error } = await adminClient()
      .from("google_connections")
      .upsert({ user_id: userId, refresh_token: refreshToken, scopes, email });
    if (error) throw error;
    return back("connected");
  } catch (err) {
    console.error("[jarvis] google callback failed", err);
    return back("error");
  }
}
