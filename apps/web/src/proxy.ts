import { NextRequest, NextResponse } from "next/server";
import { COOKIE, isValidToken } from "@/lib/auth";

// Guards every page. /api/* is excluded (Route Handlers check the session themselves, and proxy
// would otherwise buffer upload bodies with a 10 MB cap).
export default function proxy(req: NextRequest) {
  if (req.nextUrl.pathname === "/login") return NextResponse.next();
  if (isValidToken(req.cookies.get(COOKIE)?.value)) return NextResponse.next();
  return NextResponse.redirect(new URL("/login", req.nextUrl));
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
