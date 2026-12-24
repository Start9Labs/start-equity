import { Service } from '@angular/core'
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
import type { DocumentsSource } from '@start-equity/engine/document-fields'
import type { RoundModel } from '@start-equity/engine/round'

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

/** A saved draft and whether it can be issued on the current cap table. */
export interface Draft {
  id: string
  fields: DraftValue
  revision: number
  current: boolean
  problem: string | null
  updatedBy: string | null
  updatedAt: string
}

export interface DraftEdit {
  id: string
  fields: DraftValue
  /** Null for an unsaved draft. */
  revision: number | null
}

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
  issuance: SecurityIssuance
  /** The documents generated and attached with it. */
  documents: Document[]
}

/** PDFs issued together, for one kind of security. */
export interface DocumentSet {
  id: string
  kind: SecurityKind
  name: string
  files: {
    name: string
    md5: string
    /** The fields it names. */
    fields: string[]
    /** Some of its text can't be read, so a field there would go unnoticed. */
    unreadable: boolean
  }[]
  revision: number
}

export interface DocumentSetEdit extends Pick<
  DocumentSet,
  'id' | 'kind' | 'name'
> {
  files: { name: string; md5: string }[]
  /** Null for a new set. */
  revision: number | null
}

export interface GeneratedDocuments extends DocumentsSource {
  /** Null once the set is deleted. */
  setId: string | null
}

export interface DocumentSets {
  /** Cap-table version used for plan defaults and generated documents. */
  basedOn: number | null
  sets: DocumentSet[]
  /** Each plan's default sets, by kind of security. */
  plans: Record<string, Partial<Record<SecurityKind, string>>>
  /** By security ID. */
  generated: Record<string, GeneratedDocuments>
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
export type MyEquity = HolderEquity & {
  seq: number
  /** Securities whose holder can't accept until the company remakes their documents. */
  outdatedDocuments: string[]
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
  abstract myEquity(
    asOf: IsoDate,
    signal: AbortSignal,
  ): Promise<MyEquity | null>
  /** Saves the package as the cap table's next version. */
  abstract savePackage(pkg: Package, note: string): Promise<{ seq: number }>
  /** Saves transactions after the latest version; refuses a stale version. */
  abstract append(
    basedOn: number,
    transactions: Transaction[],
    note: string,
  ): Promise<{ seq: number }>
  /** Adds or edits one object at version `basedOn`; refused when another save came first. */
  abstract saveObject(
    kind: ObjectKind,
    id: string,
    basedOn: number,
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
  ): Promise<CapTableVersion>
  /** Modifications in the current lineage, newest first. */
  abstract securityChanges(
    id: string,
    basedOn?: number | null,
  ): Promise<ChangeEntry[]>
  /** The newest 500 recorded changes; admins only. */
  abstract activity(): Promise<ActivityLog>
  /** Stores a file on the server once, by its MD5. */
  abstract uploadFile(file: Blob): Promise<{ md5: string; size: number }>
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
  abstract documentUrl(id: string): string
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
  abstract saveDraft(edit: DraftEdit, basedOn: number): Promise<void>
  abstract deleteDraft(id: string, revision: number): Promise<void>
  abstract issueDraft(edit: DraftEdit, basedOn: number): Promise<IssuedDraft>
  abstract documentSets(): Promise<DocumentSets>
  abstract saveDocumentSet(edit: DocumentSetEdit): Promise<DocumentSet>
  abstract deleteDocumentSet(id: string, revision: number): Promise<void>
  /** An uploaded template filled with sample values. */
  abstract previewTemplate(
    kind: SecurityKind,
    file: { name: string; md5: string },
  ): Promise<Blob>
  abstract setPlanDocumentSet(
    planId: string,
    kind: 'stock' | 'equity_compensation',
    setId: string | null,
    basedOn: number,
  ): Promise<DocumentSets['plans']>
  /** Makes an unaccepted security's documents at version `basedOn`, replacing earlier ones. */
  abstract generateDocuments(
    securityId: string,
    setId: string,
    customFields: Record<string, string>,
    basedOn: number,
  ): Promise<CapTableVersion>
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

@Service()
export class LiveApiService implements ApiService {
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

  myEquity(asOf: IsoDate, signal: AbortSignal): Promise<MyEquity | null> {
    return this.call(
      'GET',
      `/_api/my-equity?${new URLSearchParams({ asOf })}`,
      undefined,
      signal,
    )
  }

  savePackage(pkg: Package, note: string): Promise<{ seq: number }> {
    return this.call('PUT', '/_api/package', { package: pkg, note })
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
    basedOn: number,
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
  ): Promise<CapTableVersion> {
    return this.call('PUT', `/_api/securities/${encodeURIComponent(id)}`, {
      basedOn,
      changes,
      reason,
      effectiveDate,
      note,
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

  saveDraft({ id, ...edit }: DraftEdit, basedOn: number): Promise<void> {
    return this.call('PUT', `/_api/drafts/${encodeURIComponent(id)}`, {
      ...edit,
      basedOn,
    })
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

  deleteDraft(id: string, revision: number): Promise<void> {
    return this.call('DELETE', `/_api/drafts/${encodeURIComponent(id)}`, {
      revision,
    })
  }

  issueDraft(
    { id, ...edit }: DraftEdit,
    basedOn: number,
  ): Promise<IssuedDraft> {
    return this.call('POST', `/_api/drafts/${encodeURIComponent(id)}/issue`, {
      ...edit,
      basedOn,
    })
  }

  documentSets(): Promise<DocumentSets> {
    return this.call('GET', '/_api/document-sets')
  }

  saveDocumentSet({ id, ...edit }: DocumentSetEdit): Promise<DocumentSet> {
    return this.call(
      'PUT',
      `/_api/document-sets/${encodeURIComponent(id)}`,
      edit,
    )
  }

  deleteDocumentSet(id: string, revision: number): Promise<void> {
    return this.call(
      'DELETE',
      `/_api/document-sets/${encodeURIComponent(id)}`,
      { revision },
    )
  }

  async previewTemplate(
    kind: SecurityKind,
    { name, md5 }: { name: string; md5: string },
  ): Promise<Blob> {
    const res = await this.request('/_api/document-sets/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, name, md5 }),
    })
    return res.blob()
  }

  setPlanDocumentSet(
    planId: string,
    kind: 'stock' | 'equity_compensation',
    setId: string | null,
    basedOn: number,
  ): Promise<DocumentSets['plans']> {
    return this.call(
      'PUT',
      `/_api/document-sets/plan/${encodeURIComponent(planId)}/${kind}`,
      { setId, basedOn },
    )
  }

  generateDocuments(
    securityId: string,
    setId: string,
    customFields: Record<string, string>,
    basedOn: number,
  ): Promise<CapTableVersion> {
    return this.call(
      'POST',
      `/_api/securities/${encodeURIComponent(securityId)}/documents`,
      { setId, customFields, basedOn },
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

  async uploadFile(file: Blob): Promise<{ md5: string; size: number }> {
    const res = await this.request('/_api/files', {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream' },
      body: file,
    })
    return res.json()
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

  documentUrl(id: string): string {
    return `/_api/documents/${encodeURIComponent(id)}/file`
  }

  async documentFile(id: string, basedOn: number): Promise<ArrayBuffer> {
    const res = await this.request(`${this.documentUrl(id)}?basedOn=${basedOn}`)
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

  private async request(
    path: string,
    options?: RequestInit,
  ): Promise<Response> {
    const res = await fetch(path, options)
    if (!res.ok) {
      const reply = await res.json().catch(() => ({}))
      throw new ApiError(res.status, reply.error ?? res.statusText)
    }
    return res
  }
}
