import { getSessionCookie } from "better-auth/cookies";
import { authorize } from "@/lib/authorization";
import { getParticipantPhoto } from "@/lib/event-repository";

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/participants/[id]/photo">,
) {
  const { id } = await params;
  const headers = { "Cache-Control": "private, no-store" };
  if (!/^p-[a-f0-9-]{36}$/.test(id))
    return new Response(null, { status: 404, headers });

  const access = getSessionCookie(request)
    ? await authorize(request.headers, ["admin", "host"])
    : null;
  const photo = await getParticipantPhoto(id, access?.ok);
  if (!photo) return new Response(null, { status: 404, headers });
  return new Response(Uint8Array.from(photo), {
    headers: {
      ...headers,
      "Content-Type": "image/webp",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
