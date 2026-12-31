import { inject, Service } from '@angular/core'
import type {
  Document,
  DraftValue,
  ExerciseRequest,
  FieldChange,
  HolderEquity,
  IsoView,
  IsoDate,
  ModificationReason,
  ObjectKind,
  Package,
  SecurityIssuance,
  SecurityKind,
  TerminationInput,
  Transaction,
} from '@start-equity/engine'
import type { AgreementChange } from '@start-equity/engine/agreement-fields'
import type { GrantTerms } from '@start-equity/engine/board-consent'
import type {
  ClosingInput,
  LaterClosingInput,
} from '@start-equity/engine/closing'
import type {
  RepurchaseTerms,
  RepurchaseTermsBook,
  RepurchaseTermsSubject,
} from '@start-equity/engine/repurchase'
import type {
  OptionTerms,
  OptionTermsBook,
} from '@start-equity/engine/option-terms'
import type { RoundModel } from '@start-equity/engine/round'

import { HolderPreview } from './holder-preview'

export type Role = 'admin' | 'viewer' | 'holder'

export interface SessionUser {
  username: string
  role: Role
  /** The stakeholder this account is in the current cap table; a holder keeps an earlier one. */
  stakeholderId: string | null
  /** Replacement version that owns the stakeholder ID. */
  stakeholderLineage: number | null
  /** An identity provider signs this account in and sets its role, email and password. */
  sso: boolean
  /** An admin has this holder's view open; the server refuses every change. */
  viewing?: boolean
}

/** What the sign-in page can offer. */
export interface SignInOptions {
  /** Whether the server can email sign-in and password links. */
  emailLinks: boolean
  /** The identity provider, by the name its button shows. */
  sso: { name: string } | null
}

/** The signed-in user's own settings. */
export interface Account extends SessionUser {
  /** An address waiting for its emailed confirmation. */
  pendingEmail: string | null
  emailPreferences: EmailPreferences
  /** Whether StartEquity can send email. */
  canEmail: boolean
  /** Signs in by emailed link alone. */
  passwordless: boolean
  /** The identity provider this account could connect to, by name. */
  provider: string | null
}

export interface EmailPreferences {
  /** Admins: a holder asks to exercise options. */
  exerciseRequests: boolean
}

export interface User extends Pick<SessionUser, 'username' | 'role' | 'sso'> {
  id: number
  /** The recorded stakeholder ID, including an earlier cap table's link. */
  stakeholderId: string | null
  /** False when the stakeholder link predates the last replacement of the cap table. */
  current: boolean
  createdAt: string
  /** Waiting to accept the invitation. */
  invited: boolean
  invitationExpiresAt: string | null
}

export type InvitationRequest = { email: string } & (
  | { role: Role; stakeholderId: string; packageSeq: number }
  | { role: 'admin' | 'viewer' }
)

/** Where a draft stands with the board. */
export interface DraftBoard {
  consentId: number
  state: 'sending' | 'pending' | 'approved' | 'declined'
  approvedOn: IsoDate | null
  /** What the board approved, or is asked to. */
  terms: GrantTerms
}

/** A board consent waiting for signatures, or refused by one. */
export interface BoardConsent {
  id: number
  state: 'sending' | 'pending' | 'declined'
  signers: { name: string; email: string }[]
  links: { name: string; url: string }[] | null
  signed: number
  problem: string | null
  /** How emailing the links went; null when the server sends no mail. */
  notice: string | null
  createdAt: string
  drafts: string[]
}

/** How the board approves drafts: by signing a template, or already, elsewhere. */
export type BoardRequest =
  | {
      template: string
      signers: { name: string; email: string; enteredEmail?: true }[]
    }
  | { approvedOn: IsoDate; document?: { name: string; md5: string } }

/** A saved draft and whether it can be issued on the current cap table. */
export interface Draft {
  id: string
  fields: DraftValue
  revision: number
  current: boolean
  problem: string | null
  board: DraftBoard | null
  updatedBy: string | null
  updatedAt: string
}

type ReviewedDraft = Pick<Draft, 'id' | 'revision' | 'board'>

export interface DraftEdit {
  id: string
  /** Sends the vesting start even when unset. */
  fields: DraftValue & { vesting_start: string }
  /** Null for an unsaved draft. */
  revision: number | null
}

/** What a template is for: agreements for one kind of security, or a board consent. */
export type TemplateUse = SecurityKind | 'board_consent'

/** A saved pro forma and whether its references belong to the current cap table. */
export interface Round {
  id: number
  name: string
  model: RoundModel
  revision: number
  current: boolean
  /** The version that recorded its closing, when it has closed. */
  closedSeq: number | null
  financingId: string | null
  updatedBy: string | null
  updatedAt: string
}

export interface RoundEdit {
  name: string
  model: RoundModel
}

export interface IssuedDraft {
  seq: number
  /** The issuance, then any vesting start recorded with it. */
  transactions: [SecurityIssuance, ...Transaction[]]
}

/** One recorded change: who made it, when, and to what. */
export interface ChangeEntry {
  id: number
  at: string
  username: string | null
  action: string
  subject: string | null
  label: string | null
  reason: ModificationReason | null
  /** When a modification took effect; none on entries saved before it was kept. */
  effectiveDate: string | null
  note: string | null
  changes: FieldChange[]
  packageSeq: number | null
}

export interface ActivityLog {
  /** First package version of the current cap table, or zero before import. */
  lineage: number
  entries: ChangeEntry[]
}

export interface ExerciseApproval {
  date: IsoDate
  customId: string
  consideration: string
}

export interface Invitation {
  inviteUrl: string
  expiresAt: string
  emailed: boolean
  emailError: string | null
}

export interface InvitationLink {
  username: string
  reset: boolean
  /** Whether the invitation can be accepted without a password. */
  passwordOptional: boolean
  /** The issuer an invitation is to; null for a reset or before the first cap table. */
  company: string | null
}

interface CapTableVersion {
  package: Package
  seq: number
}

/** No package or version before the first save. */
export type CapTable = {
  repurchaseTerms: RepurchaseTermsBook
  optionTerms: OptionTermsBook
} & (
  | (CapTableVersion & { lineage: number })
  | { package: null; seq: null; lineage: null }
)

/** A stakeholder's view at the ledger version that supplied it. */
export type MyEquity = HolderEquity & { seq: number }

export type OwnAgreement = {
  /** Null when there is no current request. */
  state: 'sending' | 'pending' | 'declined' | 'suspended' | null
  /** Whether the current request amends an agreement they signed. */
  amendment: boolean
  /** A signature is ready; a holder preview never receives its URL. */
  signing: { url: string | null } | null
  /** The security no longer matches its signed agreement. */
  mismatch?: true
}

export type SigningServiceKind = 'documenso' | 'docuseal'

/** A template in the signing service. Its ID also names the connection. */
export interface SigningTemplate {
  id: string
  name: string
}

/** What StartEquity makes of a template, or what to change in it. */
export type TemplateReading = { name: string } & (
  | { problem: string }
  | {
      /** The names of StartEquity's fields it fills in. */
      fills: string[]
      /** The template's text fields it leaves to each signer. */
      left: { id: string; signer: string; fields: string[] }[]
      /** Who signs besides the holder. A board consent's may have no email address yet. */
      others: { name: string; email: string | null }[]
    }
)

export interface SigningDocument {
  id: number
  securityId: string
  /** Whether it amends an agreement already signed. */
  amendment: boolean
  state:
    | 'sending'
    | 'pending'
    | 'cancelling'
    | 'declined'
    | 'cancelled'
    | 'suspended'
  links: { name: string; url: string; holder: boolean }[] | null
  problem: string | null
}

export interface Signing {
  service?: {
    id: string
    kind: SigningServiceKind
    /** Null for a host-managed or unknown address. */
    address: string | null
  }
  /** What the host configures. Without it, admins connect a service themselves. */
  host?: {
    /** Null when the host wants no service. */
    kind: SigningServiceKind | null
    available: boolean
    /** Whether open agreements keep another service connected for now. */
    superseded: boolean
    /** Whether the connected service is gone for now, so nothing is asked of it. */
    away: boolean
  }
  /** Keys of the open documents across all cap table lineages. */
  open: string[]
  /** Whether the last try at one of them failed. */
  stuck: boolean
  /** Each plan's default templates, by kind of security. */
  plans: Record<string, Partial<Record<SecurityKind, string>>>
  documents: SigningDocument[]
}

/** What an agreement last showed and what changed at the requested ledger version. */
export interface SignedTerms {
  agreed: Record<string, string>
  changes: AgreementChange[]
  /** Whether the ledger still permits sending an amendment. */
  sendable: boolean
}

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export abstract class ApiService {
  /** The signed-in user, or null without a session. */
  abstract session(): Promise<SessionUser | null>
  abstract signIn(username: string, password: string): Promise<SessionUser>
  abstract signOut(): Promise<void>
  abstract capTable(): Promise<CapTable>
  /** IDs of the caller’s own securities with a signing link, at the observed ledger version. */
  abstract myAmendments(basedOn: number, signal: AbortSignal): Promise<string[]>
  abstract myEquity(
    asOf: IsoDate,
    signal: AbortSignal,
  ): Promise<MyEquity | null>
  /** Imports at the observed version; null requires no saved cap table. */
  abstract savePackage(
    pkg: Package,
    note: string,
    basedOn: number | null,
  ): Promise<{ seq: number }>
  /** Saves transactions after the latest version; refuses a stale version. */
  abstract append(
    basedOn: number,
    transactions: Transaction[],
    note: string,
  ): Promise<{ seq: number }>
  /**
   * Adds or edits one object at version `basedOn`, or creates the company at none; refused when
   * another save came first.
   */
  abstract saveObject(
    kind: ObjectKind,
    id: string,
    basedOn: number | null,
    values: Record<string, string>,
  ): Promise<{ seq: number }>
  /** Takes a cancellation or repurchase off the ledger at version `basedOn`. */
  abstract reverse(
    basedOn: number,
    transactionId: string,
    reason: string,
  ): Promise<{ seq: number }>
  /** Modifies an issued security in place at version `basedOn`; refused when another save came first. */
  abstract modifySecurity(
    id: string,
    basedOn: number,
    changes: Record<string, string>,
    reason: ModificationReason,
    effectiveDate: string | undefined,
    note: string,
    amendment?: SigningTemplate,
  ): Promise<CapTableVersion>
  /** Modifications in the current lineage, newest first. */
  abstract securityChanges(
    id: string,
    basedOn?: number | null,
  ): Promise<ChangeEntry[]>
  /** The newest 500 recorded changes; admins only. */
  abstract activity(): Promise<ActivityLog>
  /** Stores a file by checksum, at the observed version when given. */
  abstract uploadFile(
    file: Blob,
    basedOn?: number,
  ): Promise<{ md5: string; size: number }>
  /** Missing companion-file document IDs in the observed package. */
  abstract missingDocuments(
    basedOn: number,
    signal?: AbortSignal,
  ): Promise<string[]>
  /** Attaches uploaded documents at `basedOn` and returns their saved paths. */
  abstract addDocuments(
    basedOn: number,
    documents: Document[],
  ): Promise<{ seq: number; documents: Document[] }>
  abstract removeDocument(id: string, basedOn: number): Promise<{ seq: number }>
  abstract removeVestingSchedule(
    id: string,
    basedOn: number,
  ): Promise<{ seq: number }>
  /** Where the browser downloads a document's file. */
  abstract documentUrl(id: string, basedOn?: number): string
  /** File bytes from the package version being exported. */
  abstract documentFile(id: string, basedOn: number): Promise<ArrayBuffer>
  /** Records the stakeholder's acceptance at the version they reviewed. */
  abstract acceptMine(
    securityId: string,
    basedOn: number,
  ): Promise<{ seq: number; transactions: Transaction[] }>
  /** Every request in the current cap table; admins and viewers. */
  abstract exercises(): Promise<ExerciseRequest[]>
  /** The signed-in account's own requests. */
  abstract myExercises(): Promise<ExerciseRequest[]>
  /** Requests an exercise in the cap table that supplied its terms. */
  abstract requestExercise(
    securityId: string,
    quantity: string,
    payment: string,
    termsKey: string,
    basedOn: number,
  ): Promise<{ id: number }>
  /** Records the exercise at version `basedOn`; refused when another save came first. */
  abstract approveExercise(
    id: number,
    basedOn: number,
    approval: ExerciseApproval,
  ): Promise<{ seq: number; transactions: Transaction[] }>
  abstract rejectExercise(id: number, reason: string): Promise<void>
  /** A stakeholder's ISO grants as of the equity view's date; a holder's own only. */
  abstract iso(
    stakeholderId: string,
    asOf: IsoDate,
    signal: AbortSignal,
    basedOn?: number,
  ): Promise<IsoView>
  /** Terminates a stakeholder at version `basedOn`; refused when another save came first. */
  abstract terminate(
    stakeholderId: string,
    basedOn: number,
    input: TerminationInput,
  ): Promise<CapTableVersion>
  /** Takes a termination, and the cancellations it recorded, off the ledger at `basedOn`. */
  abstract reverseTermination(
    stakeholderId: string,
    basedOn: number,
    transactionId: string,
    reason: string,
  ): Promise<CapTableVersion>
  abstract setRepurchaseTerms(
    subject: RepurchaseTermsSubject,
    id: string,
    terms: RepurchaseTerms | null,
    basedOn: number,
  ): Promise<RepurchaseTermsBook>
  abstract setOptionTerms(
    planId: string,
    terms: OptionTerms | null,
    basedOn: number,
  ): Promise<OptionTermsBook>
  /** Records only the plan windows reviewed at the given ledger version and date. */
  abstract applyOptionWindows(
    planId: string,
    basedOn: number,
    windowsKey: string,
  ): Promise<CapTableVersion>
  abstract drafts(): Promise<Draft[]>
  /** `endConsent` names the consent or approval the admin agreed to end. */
  abstract saveDraft(
    edit: DraftEdit,
    basedOn: number,
    endConsent?: number,
  ): Promise<void>
  abstract deleteDraft(
    id: string,
    revision: number,
    endConsent?: number,
  ): Promise<void>
  /** Refuses unless the board's approval has the date given, or null for none. */
  abstract issueDraft(
    edit: DraftEdit,
    basedOn: number,
    approvedOn: IsoDate | null,
  ): Promise<IssuedDraft>
  abstract boardConsents(): Promise<BoardConsent[]>
  /** The committed ledger version when an approval attaches a document. */
  abstract requestApproval(
    drafts: readonly ReviewedDraft[],
    request: BoardRequest,
    basedOn: number,
  ): Promise<CapTableVersion | undefined>
  /** Stops an open consent, or clears a refused one from its drafts. */
  abstract stopConsent(id: number): Promise<void>
  abstract signing(): Promise<Signing>
  abstract signedTerms(
    id: string,
    basedOn: number,
    signal: AbortSignal,
  ): Promise<SignedTerms | null>
  abstract ownAgreement(
    id: string,
    basedOn: number,
    signal: AbortSignal,
  ): Promise<OwnAgreement | null>
  /** For the service already connected, replaces its key. */
  abstract connectSigning(
    kind: SigningServiceKind,
    address: string,
    apiKey: string,
  ): Promise<void>
  /** Refuses to disconnect another service or abandon an unlisted agreement. */
  abstract disconnectSigning(
    connectionId: string,
    abandon: readonly string[],
  ): Promise<void>
  abstract signingTemplates(): Promise<SigningTemplate[]>
  abstract readTemplate(
    id: string,
    kind: TemplateUse,
    amendment: boolean,
    signal: AbortSignal,
  ): Promise<TemplateReading>
  abstract setPlanAgreement(
    planId: string,
    kind: 'stock' | 'equity_compensation',
    template: SigningTemplate | null,
    basedOn: number,
  ): Promise<void>
  /** Sends the security's agreement for signing, replacing an open one, or stops it with null. */
  abstract sendAgreement(
    securityId: string,
    template: SigningTemplate | null,
    basedOn: number,
  ): Promise<void>
  abstract rounds(basedOn: number, signal?: AbortSignal): Promise<Round[]>
  abstract createRound(
    edit: RoundEdit,
    basedOn: number,
  ): Promise<{ id: number; revision: number }>
  abstract saveRound(
    id: number,
    edit: RoundEdit,
    revision: number,
    basedOn: number,
  ): Promise<{ revision: number }>
  abstract deleteRound(id: number, revision: number): Promise<void>
  abstract closeRound(
    id: number,
    revision: number,
    basedOn: number,
    closing: ClosingInput,
  ): Promise<CapTableVersion>
  abstract addClosing(
    financingId: string,
    basedOn: number,
    closing: LaterClosingInput,
  ): Promise<CapTableVersion>
  abstract users(): Promise<User[]>
  /** A named stakeholder comes from the cap table version the admin selected from. */
  abstract invite(request: InvitationRequest): Promise<Invitation>
  /** Replaces the invitation of a user who has not set a password. */
  abstract reinvite(id: number): Promise<Invitation>
  abstract setRole(id: number, role: Role): Promise<User[]>
  abstract linkStakeholder(
    id: number,
    stakeholderId: string,
    packageSeq: number,
  ): Promise<User[]>
  abstract unlinkStakeholder(id: number): Promise<User[]>
  abstract removeUser(id: number): Promise<User[]>
  /** The email an unexpired link is for. */
  abstract invitation(token: string): Promise<InvitationLink>
  /** What the sign-in page can offer. */
  abstract signInOptions(): Promise<SignInOptions>
  /** Emails a single-use sign-in link, which then opens `next`, when the address has an account. */
  abstract requestSignInLink(email: string, next: string): Promise<void>
  /** The account a sign-in link is for. */
  abstract signInLink(token: string): Promise<{ username: string }>
  /** Signs in with the link and returns the path to open. */
  abstract useSignInLink(token: string): Promise<{ next: string }>
  /** Emails a link to choose a password when the address has an account. */
  abstract requestPasswordReset(email: string): Promise<void>
  /** A link that sets a new password for an active user. */
  abstract resetPassword(id: number): Promise<Invitation>
  /** Turns off single sign-on for an account and makes a link to set its password. */
  abstract unlinkSso(id: number): Promise<Invitation>
  /** Reminds the holder of a pending security on the observed version. */
  abstract remindToAccept(securityId: string, basedOn: number): Promise<void>
  abstract account(): Promise<Account>
  /** Where to sign in at the identity provider to connect this account to it. */
  abstract connectSso(password: string): Promise<{ url: string }>
  abstract changePassword(current: string, password: string): Promise<void>
  /** Changes the sign-in email, at once or once the new address confirms. */
  abstract changeEmail(
    password: string,
    email: string,
  ): Promise<{ username: string; pendingEmail: string | null }>
  abstract confirmEmail(token: string): Promise<{ username: string }>
  abstract signOutElsewhere(): Promise<{ signedOut: number }>
  abstract setEmailPreferences(
    preferences: EmailPreferences,
  ): Promise<EmailPreferences>
  /** Null accepts an invitation without a password, when the link offers that. */
  abstract acceptInvitation(
    token: string,
    password: string | null,
  ): Promise<SessionUser>
}

const versionQuery = (basedOn?: number) =>
  basedOn === undefined ? '' : `?basedOn=${basedOn}`

const documentPath = (id: string, basedOn?: number) =>
  `/_api/documents/${encodeURIComponent(id)}/file${versionQuery(basedOn)}`

@Service()
export class LiveApiService implements ApiService {
  private readonly preview = inject(HolderPreview)

  async session(): Promise<SessionUser | null> {
    try {
      return await this.call<SessionUser>('GET', '/_api/session')
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null
      throw error
    }
  }

  signIn(username: string, password: string): Promise<SessionUser> {
    return this.call('POST', '/_api/session', { username, password })
  }

  signOut(): Promise<void> {
    return this.call('DELETE', '/_api/session')
  }

  capTable(): Promise<CapTable> {
    return this.call('GET', '/_api/package')
  }

  myAmendments(basedOn: number, signal: AbortSignal): Promise<string[]> {
    return this.call(
      'GET',
      `/_api/my-equity/amendments?basedOn=${basedOn}`,
      undefined,
      signal,
    )
  }

  myEquity(asOf: IsoDate, signal: AbortSignal): Promise<MyEquity | null> {
    return this.call(
      'GET',
      `/_api/my-equity?${new URLSearchParams({ asOf })}`,
      undefined,
      signal,
    )
  }

  savePackage(
    pkg: Package,
    note: string,
    basedOn: number | null,
  ): Promise<{ seq: number }> {
    return this.call('PUT', '/_api/package', { package: pkg, note, basedOn })
  }

  append(
    basedOn: number,
    transactions: Transaction[],
    note: string,
  ): Promise<{ seq: number }> {
    return this.call('POST', '/_api/transactions', {
      basedOn,
      transactions,
      note,
    })
  }

  saveObject(
    kind: ObjectKind,
    id: string,
    basedOn: number | null,
    values: Record<string, string>,
  ): Promise<{ seq: number }> {
    return this.call('PUT', `/_api/objects/${kind}/${encodeURIComponent(id)}`, {
      basedOn,
      values,
    })
  }

  reverse(
    basedOn: number,
    transactionId: string,
    reason: string,
  ): Promise<{ seq: number }> {
    return this.call('POST', '/_api/reversals', {
      basedOn,
      transactionId,
      reason,
    })
  }

  modifySecurity(
    id: string,
    basedOn: number,
    changes: Record<string, string>,
    reason: ModificationReason,
    effectiveDate: string | undefined,
    note: string,
    amendment?: SigningTemplate,
  ): Promise<CapTableVersion> {
    return this.call('PUT', `/_api/securities/${encodeURIComponent(id)}`, {
      basedOn,
      changes,
      reason,
      effectiveDate,
      note,
      amendment: amendment && {
        template: amendment.id,
        name: amendment.name,
      },
    })
  }

  securityChanges(id: string, basedOn?: number | null): Promise<ChangeEntry[]> {
    const query = basedOn == null ? '' : `?basedOn=${basedOn}`
    return this.call(
      'GET',
      `/_api/securities/${encodeURIComponent(id)}/changes${query}`,
    )
  }

  activity(): Promise<ActivityLog> {
    return this.call('GET', '/_api/activity')
  }

  acceptMine(
    securityId: string,
    basedOn: number,
  ): Promise<{ seq: number; transactions: Transaction[] }> {
    return this.call('POST', '/_api/my-equity/acceptances', {
      securityId,
      basedOn,
    })
  }

  setRepurchaseTerms(
    subject: RepurchaseTermsSubject,
    id: string,
    terms: RepurchaseTerms | null,
    basedOn: number,
  ): Promise<RepurchaseTermsBook> {
    return this.call(
      'PUT',
      `/_api/repurchase-terms/${subject}/${encodeURIComponent(id)}`,
      { terms, basedOn },
    )
  }

  setOptionTerms(
    planId: string,
    terms: OptionTerms | null,
    basedOn: number,
  ): Promise<OptionTermsBook> {
    return this.call(
      'PUT',
      `/_api/option-terms/plan/${encodeURIComponent(planId)}`,
      { terms, basedOn },
    )
  }

  applyOptionWindows(
    planId: string,
    basedOn: number,
    windowsKey: string,
  ): Promise<CapTableVersion> {
    return this.call(
      'POST',
      `/_api/option-terms/plan/${encodeURIComponent(planId)}/apply`,
      { basedOn, windowsKey },
    )
  }

  drafts(): Promise<Draft[]> {
    return this.call('GET', '/_api/drafts')
  }

  saveDraft(
    { id, ...edit }: DraftEdit,
    basedOn: number,
    endConsent?: number,
  ): Promise<void> {
    return this.call('PUT', `/_api/drafts/${encodeURIComponent(id)}`, {
      ...edit,
      basedOn,
      endConsent,
    })
  }

  boardConsents(): Promise<BoardConsent[]> {
    return this.call('GET', '/_api/board-consents')
  }

  requestApproval(
    drafts: readonly ReviewedDraft[],
    request: BoardRequest,
    basedOn: number,
  ): Promise<CapTableVersion | undefined> {
    return this.call('POST', '/_api/board-consents', {
      ...request,
      drafts: drafts.map(({ id, revision, board }) => ({
        id,
        revision,
        approvedConsent: board?.state === 'approved' ? board.consentId : null,
      })),
      basedOn,
    })
  }

  stopConsent(id: number): Promise<void> {
    return this.call('DELETE', `/_api/board-consents/${id}`)
  }

  exercises(): Promise<ExerciseRequest[]> {
    return this.call('GET', '/_api/exercises')
  }

  myExercises(): Promise<ExerciseRequest[]> {
    return this.call('GET', '/_api/my-equity/exercises')
  }

  requestExercise(
    securityId: string,
    quantity: string,
    payment: string,
    termsKey: string,
    basedOn: number,
  ): Promise<{ id: number }> {
    return this.call('POST', '/_api/my-equity/exercises', {
      securityId,
      quantity,
      payment,
      termsKey,
      basedOn,
    })
  }

  approveExercise(
    id: number,
    basedOn: number,
    approval: ExerciseApproval,
  ): Promise<{ seq: number; transactions: Transaction[] }> {
    return this.call('POST', `/_api/exercises/${id}/approve`, {
      basedOn,
      ...approval,
    })
  }

  terminate(
    stakeholderId: string,
    basedOn: number,
    input: TerminationInput,
  ): Promise<CapTableVersion> {
    return this.call(
      'POST',
      `/_api/stakeholders/${encodeURIComponent(stakeholderId)}/termination`,
      { basedOn, ...input },
    )
  }

  reverseTermination(
    stakeholderId: string,
    basedOn: number,
    transactionId: string,
    reason: string,
  ): Promise<CapTableVersion> {
    return this.call(
      'POST',
      `/_api/stakeholders/${encodeURIComponent(stakeholderId)}/termination/reversal`,
      { basedOn, transactionId, reason },
    )
  }

  iso(
    stakeholderId: string,
    asOf: IsoDate,
    signal: AbortSignal,
    basedOn?: number,
  ): Promise<IsoView> {
    const query = new URLSearchParams({ asOf })
    if (basedOn !== undefined) query.set('basedOn', String(basedOn))
    return this.call(
      'GET',
      `/_api/stakeholders/${encodeURIComponent(stakeholderId)}/iso?${query}`,
      undefined,
      signal,
    )
  }

  rejectExercise(id: number, reason: string): Promise<void> {
    return this.call('POST', `/_api/exercises/${id}/reject`, { reason })
  }

  deleteDraft(
    id: string,
    revision: number,
    endConsent?: number,
  ): Promise<void> {
    return this.call('DELETE', `/_api/drafts/${encodeURIComponent(id)}`, {
      revision,
      endConsent,
    })
  }

  issueDraft(
    { id, ...edit }: DraftEdit,
    basedOn: number,
    approvedOn: IsoDate | null,
  ): Promise<IssuedDraft> {
    return this.call('POST', `/_api/drafts/${encodeURIComponent(id)}/issue`, {
      ...edit,
      basedOn,
      approvedOn,
    })
  }

  signing(): Promise<Signing> {
    return this.call('GET', '/_api/signing')
  }

  signedTerms(
    id: string,
    basedOn: number,
    signal: AbortSignal,
  ): Promise<SignedTerms | null> {
    return this.call(
      'GET',
      `/_api/securities/${encodeURIComponent(id)}/amendment?basedOn=${basedOn}`,
      undefined,
      signal,
    )
  }

  ownAgreement(
    id: string,
    basedOn: number,
    signal: AbortSignal,
  ): Promise<OwnAgreement | null> {
    return this.call(
      'GET',
      `/_api/securities/${encodeURIComponent(id)}/agreement?basedOn=${basedOn}`,
      undefined,
      signal,
    )
  }

  connectSigning(
    kind: SigningServiceKind,
    address: string,
    apiKey: string,
  ): Promise<void> {
    return this.call('PUT', '/_api/signing/service', { kind, address, apiKey })
  }

  disconnectSigning(
    connectionId: string,
    abandon: readonly string[],
  ): Promise<void> {
    return this.call('DELETE', '/_api/signing/service', {
      connectionId,
      abandon: abandon.length ? abandon : undefined,
    })
  }

  signingTemplates(): Promise<SigningTemplate[]> {
    return this.call('GET', '/_api/signing/templates')
  }

  readTemplate(
    id: string,
    kind: TemplateUse,
    amendment: boolean,
    signal: AbortSignal,
  ): Promise<TemplateReading> {
    return this.call(
      'GET',
      `/_api/signing/templates/${encodeURIComponent(id)}/${kind}${amendment ? '?amendment' : ''}`,
      undefined,
      signal,
    )
  }

  setPlanAgreement(
    planId: string,
    kind: 'stock' | 'equity_compensation',
    template: SigningTemplate | null,
    basedOn: number,
  ): Promise<void> {
    return this.call(
      'PUT',
      `/_api/plans/${encodeURIComponent(planId)}/agreement/${kind}`,
      { template: template?.id ?? null, name: template?.name, basedOn },
    )
  }

  sendAgreement(
    securityId: string,
    template: SigningTemplate | null,
    basedOn: number,
  ): Promise<void> {
    return this.call(
      'PUT',
      `/_api/securities/${encodeURIComponent(securityId)}/agreement`,
      { template: template?.id ?? null, name: template?.name, basedOn },
    )
  }

  rounds(basedOn: number, signal?: AbortSignal): Promise<Round[]> {
    return this.call(
      'GET',
      `/_api/rounds?basedOn=${basedOn}`,
      undefined,
      signal,
    )
  }

  createRound(
    edit: RoundEdit,
    basedOn: number,
  ): Promise<{ id: number; revision: number }> {
    return this.call('POST', '/_api/rounds', { ...edit, basedOn })
  }

  saveRound(
    id: number,
    edit: RoundEdit,
    revision: number,
    basedOn: number,
  ): Promise<{ revision: number }> {
    return this.call('PUT', `/_api/rounds/${id}`, {
      ...edit,
      revision,
      basedOn,
    })
  }

  closeRound(
    id: number,
    revision: number,
    basedOn: number,
    closing: ClosingInput,
  ): Promise<CapTableVersion> {
    return this.call('POST', `/_api/rounds/${id}/close`, {
      revision,
      basedOn,
      closing,
    })
  }

  addClosing(
    financingId: string,
    basedOn: number,
    closing: LaterClosingInput,
  ): Promise<CapTableVersion> {
    return this.call(
      'POST',
      `/_api/financings/${encodeURIComponent(financingId)}/closings`,
      { basedOn, closing },
    )
  }

  deleteRound(id: number, revision: number): Promise<void> {
    return this.call('DELETE', `/_api/rounds/${id}`, { revision })
  }

  users(): Promise<User[]> {
    return this.call('GET', '/_api/users')
  }

  invite(request: InvitationRequest): Promise<Invitation> {
    return this.call('POST', '/_api/users', request)
  }

  reinvite(id: number): Promise<Invitation> {
    return this.call('POST', `/_api/users/${id}/invitation`)
  }

  linkStakeholder(
    id: number,
    stakeholderId: string,
    packageSeq: number,
  ): Promise<User[]> {
    return this.call('PUT', `/_api/users/${id}/stakeholder`, {
      stakeholderId,
      packageSeq,
    })
  }

  unlinkStakeholder(id: number): Promise<User[]> {
    return this.call('DELETE', `/_api/users/${id}/stakeholder`)
  }

  setRole(id: number, role: Role): Promise<User[]> {
    return this.call('PATCH', `/_api/users/${id}`, { role })
  }

  removeUser(id: number): Promise<User[]> {
    return this.call('DELETE', `/_api/users/${id}`)
  }

  account(): Promise<Account> {
    return this.call('GET', '/_api/account')
  }

  connectSso(password: string): Promise<{ url: string }> {
    return this.call('POST', '/_api/account/sso', { password })
  }

  changePassword(current: string, password: string): Promise<void> {
    return this.call('POST', '/_api/account/password', { current, password })
  }

  changeEmail(
    password: string,
    email: string,
  ): Promise<{ username: string; pendingEmail: string | null }> {
    return this.call('POST', '/_api/account/email', { password, email })
  }

  confirmEmail(token: string): Promise<{ username: string }> {
    return this.call('POST', `/_api/email-changes/${encodeURIComponent(token)}`)
  }

  signOutElsewhere(): Promise<{ signedOut: number }> {
    return this.call('DELETE', '/_api/account/sessions')
  }

  setEmailPreferences(
    preferences: EmailPreferences,
  ): Promise<EmailPreferences> {
    return this.call('PUT', '/_api/account/preferences', preferences)
  }

  signInOptions(): Promise<SignInOptions> {
    return this.call('GET', '/_api/sign-in-options')
  }

  requestSignInLink(email: string, next: string): Promise<void> {
    return this.call('POST', '/_api/sign-in-links', { email, next })
  }

  signInLink(token: string): Promise<{ username: string }> {
    return this.call('GET', `/_api/sign-in-links/${encodeURIComponent(token)}`)
  }

  useSignInLink(token: string): Promise<{ next: string }> {
    return this.call('POST', `/_api/sign-in-links/${encodeURIComponent(token)}`)
  }

  requestPasswordReset(email: string): Promise<void> {
    return this.call('POST', '/_api/password-resets', { email })
  }

  resetPassword(id: number): Promise<Invitation> {
    return this.call('POST', `/_api/users/${id}/password-reset`)
  }

  unlinkSso(id: number): Promise<Invitation> {
    return this.call('DELETE', `/_api/users/${id}/sso`)
  }

  remindToAccept(securityId: string, basedOn: number): Promise<void> {
    return this.call(
      'POST',
      `/_api/securities/${encodeURIComponent(securityId)}/acceptance-reminder`,
      { basedOn },
    )
  }

  invitation(token: string): Promise<InvitationLink> {
    return this.call('GET', `/_api/invitations/${encodeURIComponent(token)}`)
  }

  acceptInvitation(
    token: string,
    password: string | null,
  ): Promise<SessionUser> {
    return this.call('POST', `/_api/invitations/${encodeURIComponent(token)}`, {
      password,
    })
  }

  async uploadFile(
    file: Blob,
    basedOn?: number,
  ): Promise<{ md5: string; size: number }> {
    const res = await this.request(`/_api/files${versionQuery(basedOn)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream' },
      body: file,
    })
    return res.json()
  }

  missingDocuments(basedOn: number, signal?: AbortSignal): Promise<string[]> {
    return this.call(
      'GET',
      `/_api/documents/missing${versionQuery(basedOn)}`,
      undefined,
      signal,
    )
  }

  addDocuments(
    basedOn: number,
    documents: Document[],
  ): Promise<{ seq: number; documents: Document[] }> {
    return this.call('POST', '/_api/documents', { basedOn, documents })
  }

  removeDocument(id: string, basedOn: number): Promise<{ seq: number }> {
    return this.call('DELETE', `/_api/documents/${encodeURIComponent(id)}`, {
      basedOn,
    })
  }

  removeVestingSchedule(id: string, basedOn: number): Promise<{ seq: number }> {
    return this.call(
      'DELETE',
      `/_api/vesting-terms/${encodeURIComponent(id)}`,
      { basedOn },
    )
  }

  documentUrl(id: string, basedOn?: number): string {
    return this.viewUrl(documentPath(id, basedOn))
  }

  async documentFile(id: string, basedOn: number): Promise<ArrayBuffer> {
    const res = await this.request(documentPath(id, basedOn))
    return res.arrayBuffer()
  }

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await this.request(path, {
      method,
      signal,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return (res.status === 204 ? undefined : await res.json()) as T
  }

  private viewUrl(path: string): string {
    const viewAs = this.preview.scope()
    return viewAs === null
      ? path
      : `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams({ viewAs })}`
  }

  private async request(
    path: string,
    options?: RequestInit,
  ): Promise<Response> {
    const res = await fetch(this.viewUrl(path), options)
    if (!res.ok) {
      const reply = await res.json().catch(() => ({}))
      throw new ApiError(res.status, reply.error ?? res.statusText)
    }
    return res
  }
}
