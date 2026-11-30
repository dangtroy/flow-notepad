/**
 * Mints a one-time sign-in token for the Flow desktop app. Google refuses to
 * sign in inside embedded windows, so the user signs in with their browser and
 * this gives the desktop app its own independent session. Generating the link
 * sends no email; the hash is single-use and short-lived.
 */
export async function createDesktopSignInToken(userId: string): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const { data: found, error: lookupError } = await supabaseAdmin.auth.admin.getUserById(userId);
  if (lookupError) throw lookupError;
  const email = found.user?.email;
  if (!email) throw new Error("This account has no email address");

  const { data, error } = await supabaseAdmin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (error) throw error;

  const tokenHash = data.properties?.hashed_token;
  if (!tokenHash) throw new Error("Could not create a sign-in token");
  return tokenHash;
}
