import { appOrigin, authUrl, googleConfigured } from "@/lib/server/google";
import { errorResponse, requireUser } from "@/lib/server/supabase";

/** Returns the Google sign-in URL for this user. The browser then navigates to it. */
export async function POST(req: Request) {
  try {
    const { user } = await requireUser(req);
    if (!googleConfigured()) {
      return Response.json(
        { error: "Google isn't set up yet: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel." },
        { status: 400 },
      );
    }
    return Response.json({ url: authUrl(appOrigin(req), user.id) });
  } catch (err) {
    return errorResponse(err);
  }
}
