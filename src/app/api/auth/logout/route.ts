import { NextResponse } from "next/server";
import { fail } from "@/lib/api";
import { SESSION_COOKIE, readCookie, readSession } from "@/lib/auth/access";
import { getEnv } from "@/config/env";
import { endedSessionsDao } from "@/db/dao/ended-sessions";
import { auditDao } from "@/db/dao/audit";

export const dynamic = "force-dynamic";

/** POST /api/auth/logout — end this session on the server too, and clear the cookie. */
export async function POST(req: Request) {
  try {
    const master = getEnv().ARGUS_MASTER_KEY;
    const session = master ? await readSession(master, readCookie(req.headers.get("cookie"), SESSION_COOKIE)) : null;
    if (session) {
      endedSessionsDao.end(session.username, session.issuedAt);
      auditDao.record({ action: "auth.logout", outcome: "success", detail: { username: session.username } });
    }
    const res = NextResponse.json({ success: true, data: { authenticated: false } });
    res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
    return res;
  } catch (err) {
    return fail(err);
  }
}
