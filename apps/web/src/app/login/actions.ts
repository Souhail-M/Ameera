"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, loginAllowed, newSessionToken, verifyPassword } from "@/lib/auth";

export async function login(_: string | null, form: FormData): Promise<string | null> {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!loginAllowed(ip)) return "Trop d'essais. Réessaie dans une minute.";
  if (!verifyPassword(String(form.get("password") ?? ""))) return "Mot de passe incorrect.";

  const { token, maxAge } = newSessionToken();
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  });
  redirect("/inbox");
}

export async function logout() {
  (await cookies()).delete(COOKIE);
  redirect("/login");
}
