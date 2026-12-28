import { createRemoteJWKSet, errors, jwtVerify } from 'jose'
import * as oidc from 'openid-client'
import { emailAddress } from './auth.ts'

const BACKCHANNEL_EVENT = 'http://schemas.openid.net/event/backchannel-logout'

/** An OpenID Connect provider as StartEquity's environment names it, or undefined when it names none. */
export interface SsoSettings {
  issuer: string
  clientId: string
  clientSecret: string
  tokenEndpointAuthMethod: 'client_secret_basic' | 'client_secret_post'
  /** What the sign-in button calls the provider. */
  name: string
  scopes: string
  /** The claim that lists a person's groups. */
  groupsClaim: string
  adminGroups: string[]
  viewerGroups: string[]
}

const list = (value: string | undefined, fallback: string[]) =>
  value
    ? value
        .split(',')
        .map(item => item.trim())
        .filter(Boolean)
    : fallback

export function ssoSettings(env: NodeJS.ProcessEnv): SsoSettings | undefined {
  const issuer = env['OIDC_ISSUER']
  if (!issuer) return undefined
  const required = (key: string) => {
    const value = env[key]
    if (!value) throw new Error(`${key} is required with OIDC_ISSUER`)
    return value
  }
  const tokenEndpointAuthMethod =
    env['OIDC_TOKEN_ENDPOINT_AUTH_METHOD'] || 'client_secret_basic'
  if (
    tokenEndpointAuthMethod !== 'client_secret_basic' &&
    tokenEndpointAuthMethod !== 'client_secret_post'
  ) {
    throw new Error(
      'OIDC_TOKEN_ENDPOINT_AUTH_METHOD must be client_secret_basic or client_secret_post',
    )
  }
  return {
    issuer,
    clientId: required('OIDC_CLIENT_ID'),
    clientSecret: required('OIDC_CLIENT_SECRET'),
    tokenEndpointAuthMethod,
    name: env['OIDC_NAME'] || 'single sign-on',
    scopes: env['OIDC_SCOPES'] || 'openid email profile groups',
    groupsClaim: env['OIDC_GROUPS_CLAIM'] || 'groups',
    adminGroups: list(env['OIDC_ADMIN_GROUPS'], ['startequity-admin']),
    viewerGroups: list(env['OIDC_VIEWER_GROUPS'], ['startequity-viewer']),
  }
}

/** The staff role a person's groups grant, matched exactly; admin wins. */
export function roleForGroups(
  groups: readonly string[],
  {
    adminGroups,
    viewerGroups,
  }: Pick<SsoSettings, 'adminGroups' | 'viewerGroups'>,
): 'admin' | 'viewer' | null {
  if (adminGroups.some(group => groups.includes(group))) return 'admin'
  if (viewerGroups.some(group => groups.includes(group))) return 'viewer'
  return null
}

export type SsoPending = { state: string; verifier: string; nonce: string }

/** Who signed in, as the provider's ID token and UserInfo describe them. */
export type SsoSignIn = {
  sub: string
  sid: string | null
  email: { address: string; verified: boolean } | null
  username: string | null
  groups: string[]
}
export type SsoLogout = { jti: string } & (
  { sub: string; sid: string | null } | { sub: null; sid: string }
)

/** An OpenID Connect provider: who signed in there, and who signed out. */
export interface Sso {
  start(redirectUri: string): Promise<SsoPending & { url: string }>
  complete(callback: URL, pending: SsoPending): Promise<SsoSignIn>
  /** The scope of a verified back-channel logout token, or null for an invalid one. */
  loggedOut(logoutToken: string): Promise<SsoLogout | null>
}

const text = (value: unknown) =>
  typeof value === 'string' && value ? value : null

/** Prefers verified addresses, then the ID token. Verification stays with its claim set. */
export function emailFromClaims(
  idToken: Record<string, unknown>,
  userInfo: Record<string, unknown>,
): SsoSignIn['email'] {
  const emails = [idToken, userInfo].flatMap(claims => {
    const address = emailAddress(claims['email'])
    if (!address) return []
    return [{ address, verified: claims['email_verified'] === true }]
  })
  return emails.find(email => email.verified) ?? emails[0] ?? null
}

const groupsFrom = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((g): g is string => typeof g === 'string')
    : typeof value === 'string'
      ? value.split(/[,\s]+/).filter(Boolean)
      : []

/** A token that fails verification, as opposed to keys that could not be fetched. */
const invalidToken = (error: unknown) =>
  error instanceof errors.JWTClaimValidationFailed ||
  error instanceof errors.JWTExpired ||
  error instanceof errors.JWTInvalid ||
  error instanceof errors.JWSInvalid ||
  error instanceof errors.JWSSignatureVerificationFailed ||
  error instanceof errors.JOSEAlgNotAllowed ||
  error instanceof errors.JOSENotSupported ||
  error instanceof errors.JWKSNoMatchingKey ||
  error instanceof errors.JWKSMultipleMatchingKeys

export function ssoClient(settings: SsoSettings): Sso {
  const authenticateClient =
    settings.tokenEndpointAuthMethod === 'client_secret_basic'
      ? oidc.ClientSecretBasic(settings.clientSecret)
      : oidc.ClientSecretPost(settings.clientSecret)
  let discovered: Promise<oidc.Configuration> | null = null
  let keys: ReturnType<typeof createRemoteJWKSet> | undefined
  const configuration = () => {
    discovered ??= oidc
      .discovery(
        new URL(settings.issuer),
        settings.clientId,
        settings.clientSecret,
        authenticateClient,
      )
      .catch((error: unknown) => {
        discovered = null
        throw error
      })
    return discovered
  }

  return {
    async start(redirectUri) {
      const config = await configuration()
      const verifier = oidc.randomPKCECodeVerifier()
      const state = oidc.randomState()
      const nonce = oidc.randomNonce()
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri,
        scope: settings.scopes,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
        state,
        nonce,
      })
      return { url: url.href, state, verifier, nonce }
    },
    async complete(callback, pending) {
      const config = await configuration()
      const tokens = await oidc.authorizationCodeGrant(config, callback, {
        pkceCodeVerifier: pending.verifier,
        expectedState: pending.state,
        expectedNonce: pending.nonce,
        idTokenExpected: true,
      })
      const id = tokens.claims()
      if (!id?.sub) throw new Error('The provider named nobody for the sign-in')
      // Some providers put email or groups only in UserInfo.
      const info: Record<string, unknown> = config.serverMetadata()
        .userinfo_endpoint
        ? await oidc.fetchUserInfo(config, tokens.access_token, id.sub)
        : {}
      return {
        sub: id.sub,
        sid: text(id['sid']),
        email: emailFromClaims(id, info),
        username: text(id['preferred_username'] ?? info['preferred_username']),
        groups: groupsFrom(
          id[settings.groupsClaim] ?? info[settings.groupsClaim],
        ),
      }
    },
    async loggedOut(logoutToken) {
      const metadata = (await configuration()).serverMetadata()
      if (!metadata.jwks_uri) {
        throw new Error('The provider publishes no signing keys')
      }
      keys ??= createRemoteJWKSet(new URL(metadata.jwks_uri))
      try {
        const { payload, protectedHeader } = await jwtVerify(
          logoutToken,
          keys,
          {
            issuer: metadata.issuer,
            audience: settings.clientId,
            algorithms: metadata.id_token_signing_alg_values_supported ?? [
              'RS256',
            ],
            requiredClaims: ['iat', 'exp', 'jti'],
            maxTokenAge: '5m',
          },
        )
        const typ = protectedHeader.typ
        if (
          typ !== undefined &&
          !['jwt', 'logout+jwt'].includes(String(typ).toLowerCase())
        )
          return null
        const events = payload['events'] as Record<string, unknown> | undefined
        const event = events?.[BACKCHANNEL_EVENT]
        if (
          'nonce' in payload ||
          !event ||
          typeof event !== 'object' ||
          Array.isArray(event)
        )
          return null
        const jti = text(payload.jti)
        const sub = text(payload.sub)
        const sid = text(payload['sid'])
        if (!jti || ('sub' in payload && !sub) || ('sid' in payload && !sid))
          return null
        if (sub) return { jti, sub, sid }
        return sid ? { jti, sub: null, sid } : null
      } catch (error) {
        if (invalidToken(error)) return null
        throw error
      }
    },
  }
}
