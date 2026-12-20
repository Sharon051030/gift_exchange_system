import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { BROWSER_DATA_MODE } from "./lib/data-mode";

export function proxy(request: NextRequest) {
  if (BROWSER_DATA_MODE)
    return request.nextUrl.pathname.startsWith("/api/")
      ? NextResponse.json(
          { message: "資料僅在瀏覽器本機處理。" },
          { status: 404 },
        )
      : NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.next();
  if (getSessionCookie(request)) return NextResponse.next();
  const login = new URL("/login", request.url);
  login.searchParams.set("next", request.nextUrl.pathname);
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/admin/:path*", "/api/:path*"] };
