/**
 * Noticing that a site wants the person to sign in. cq never types a password:
 * they sign in in the browser, however the site asks, and cq carries on after.
 */

const PATH_PART = /^(log[-_]?in|sign[-_]?in|sso|oauth2?|auth|authorize|session)(\.\w+)?$/i;
const HOST_PART = /^(accounts?|login|signin|auth|sso)$/i;

/**
 * Judged from whole parts of the host and path only. A query string often just
 * says where to return to, and an article can have "login" in its title.
 */
export function isSignInPage(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url);
    return hostname.split(".").some((part) => HOST_PART.test(part)) || pathname.split("/").some((part) => PATH_PART.test(part));
  } catch {
    return false;
  }
}
