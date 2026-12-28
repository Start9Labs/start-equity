/** Why the identity provider's sign-in or a connection to it failed, by the server's reason. */
export const SSO_PROBLEMS: Record<string, string> = {
  unavailable: 'Single sign-on is not set up on this server.',
  unreachable:
    "StartEquity couldn't reach the identity provider. Try again shortly.",
  expired:
    'That sign-in took too long or started in another browser. Try again.',
  refused: 'The identity provider did not complete the sign-in.',
  'signed-out':
    'The identity provider signed you out. Sign in again to continue.',
  'no-access':
    'Your account at the identity provider has no access to StartEquity. Ask an admin.',
  unverified:
    'A StartEquity account already uses your email, but the identity provider hasn’t verified it. Verify it there, or ask an admin to, then sign in again.',
  conflict:
    'Another StartEquity account already uses your email. Ask an admin.',
  'other-account':
    'Your account at the identity provider already signs in to another StartEquity account. Ask an admin to turn off single sign-on for that account, then connect again.',
  'lower-role':
    'Your groups at the identity provider don’t make you an admin here, so connecting would cost you that role. Join an admin group there first.',
}
