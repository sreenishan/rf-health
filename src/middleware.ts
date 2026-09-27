import { NextResponse, type NextRequest } from "next/server";

/**
 * Passes the request path to server components as `x-pathname`. Layouts do not
 * receive the URL, and the app shell needs it to decide whether the signed-in
 * role may open the page. No database access here; the check itself runs in
 * the shell.
 */
export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-pathname", request.nextUrl.pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|brand/|consultants/|logo.png).*)"],
};
