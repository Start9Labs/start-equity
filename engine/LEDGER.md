# StartEquity ledger rules

Normative definition of what the engine computes from a company's ledger of
Open Cap Format transactions, what it refuses, and what an append or a
modification may not change. This file is the single source for those rules:
other documents point here rather than restating them.

`ARCHITECTURE.md` § The engine remains the reference for _mechanism_: which
module does what, how the fold is built, how the app turns forms into
transactions. Every rule below is numbered so code, tests and reviews can cite
it. Numbers are stable: a rule that retires keeps its number, retired, and a new
rule takes the next free number in its section.

Where code enforces a rule, the rule names the function and file in
parentheses. **Refuses** means the engine throws `EngineError`; nothing is
computed. A rule that says the engine _computes_ or _reports_ something does not
refuse.

## 1. Definitions

| Term                    | Meaning                                                                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ledger**              | A package's `transactions`, in stored order.                                                                                                              |
| **Fold**                | Replaying the ledger through a date into per-security state and totals (`replayDays`, `snapshot`).                                                        |
| **Snapshot**            | The fold's result as of one date. Nothing stores a balance; every figure comes from a fold.                                                               |
| **Approved**            | A stock class or plan with no board approval date, or one dated on or before the date in question.                                                        |
| **Security**            | What one issuance creates, identified by its `security_id`. Its **kind** is stock, equity compensation (an award), convertible or warrant.                |
| **Outstanding**         | What of a security has not been transferred, removed, exercised, converted, reissued or retracted. For a convertible, an amount of money in its currency. |
| **Removal**             | A cancellation or a repurchase.                                                                                                                           |
| **Spent**               | A security's transferred, exercised (including released) and converted shares.                                                                            |
| **Output**              | A security a transaction names as resulting or balance.                                                                                                   |
| **Balance certificate** | An output holding what remains of the source after a partial transaction.                                                                                 |
| **Continuation**        | An output that carries on the source position: a balance certificate, or stock resulting from an equity compensation exercise.                            |
| **Retired**             | Plan shares removed from a security and not yet returned to the pool (`returnable`).                                                                      |
| **Vesting stop**        | The last date on which a security can vest (`vestingStopped`).                                                                                            |
| **Early grant**         | An option whose issuance, as it now reads, is `early_exercisable`.                                                                                        |
| **Linked stock**        | Stock resulting from an early grant's exercise; it vests with the grant (`vestsWith`).                                                                    |
| **Restriction**         | The unvested shares allocated to linked stock before its own removals.                                                                                    |
| **Shortfall**           | Spent shares in excess of shares vested by the same date.                                                                                                 |
| **Units**               | Split units. A snapshot reports balances in its own date's units; a recorded amount is in the units in force where it sits in the ledger.                 |
| **Append**              | New transactions added after the existing ledger.                                                                                                         |
| **Modification**        | An issuance's terms changed in place.                                                                                                                     |

## 2. The fold (FOLD)

**R-FOLD-1.** A snapshot as of a date folds every transaction dated on or
before it and nothing later. (`snapshot`, `transactionsThrough`, ledger.ts)

**R-FOLD-2.** Within a day, every issuance folds before any other transaction;
otherwise transactions fold in stored order. A same-day transaction may
therefore name a certificate stored after it. (`transactionsThrough`, ledger.ts)

**R-FOLD-3.** A split scales the class's numeric authorization, the reserve of
every plan that is approved on the split date and names the class, and every
balance of each non-convertible security in the class and of each award with no
class issued from such a plan. (`replayDays`, ledger.ts)

**R-FOLD-4.** A certificate issued on a split's date is scaled by that split
only when its issuance, or the first same-day transaction naming it other than a
vesting start or event, is stored before the split. (`replayDays`, ledger.ts)

**R-FOLD-5.** Explicit vesting amounts and accelerations are scaled by every
split after their position in the ledger before they enter the schedule.
(`scheduleFor`, ledger.ts)

**R-FOLD-6.** The fold does not refuse a split that leaves a fractional balance,
authorization or reserve; it records the fraction against the split and
continues. Edits that introduce one are refused by R-CAP-4.
(`replayDays`, ledger.ts)

**R-FOLD-7.** A stock class or plan that is not approved on the snapshot date
does not exist in that snapshot. The fold refuses any transaction dated before
the approval of a class or plan it names, regardless of the snapshot date.
(`requireStockApproval`, `replayDays`, ledger.ts)

**R-FOLD-8.** Fully diluted is as-converted stock plus outstanding awards plus
outstanding warrants plus every plan's available shares. Outstanding
convertible amounts are reported by currency beside it, never added to it or
to one another. (`snapshot`, ledger.ts)

**R-FOLD-9.** A holder's fully diluted is the same sum without the pool, and
their ownership is its share of the company total, zero when that total is
zero. (`snapshot`, ledger.ts)

**R-FOLD-10.** As-converted stock uses each class's ratio on the snapshot date:
1:1, or its single ratio conversion right as last adjusted. Votes are
outstanding shares times the class's votes per share. (`classRatio`,
`snapshot`, ledger.ts)

**R-FOLD-11.** A ledger is valid when it folds as of the given date and, if
later, as of its last transaction's date. Intermediate dates are not folded.
(`validateLedger`, ledger.ts)

## 3. References (REF)

**R-REF-1.** Stakeholder, stock class, plan, vesting terms and transaction IDs
are each unique, and each security ID is issued by exactly one issuance. The
fold refuses a duplicate. (`replayDays`, ledger.ts)

**R-REF-2.** Every reference must resolve when its transaction folds: the
stakeholder, class, plan, issuer, vesting terms or vesting condition it names,
and every security it names as subject or output. The fold refuses a missing
one. A plan's classes and the target of a class's conversion right must exist
in the package. (`replayDays`, `issue`, `securityById`, ledger.ts;
`issuanceVesting`, `fromTerms`, vesting.ts)

**R-REF-3.** A transaction's type must match its subject's kind: `TX_STOCK_*`
(except `TX_STOCK_PLAN_*`) names stock, `TX_EQUITY_COMPENSATION_*` and
`TX_PLAN_SECURITY_*` an award, `TX_CONVERTIBLE_*` a convertible and
`TX_WARRANT_*` a warrant. A return to pool may name stock or an award. The fold
refuses a mismatch. (`expectedKind`, `apply`, ledger.ts)

**R-REF-4.** A vesting start, event or acceleration may be dated before its
security's issuance, provided the ledger issues that security.
(`apply`, `replayDays`, ledger.ts)

**R-REF-5.** No transaction may name a retracted security, in any role. The fold
refuses it. (`securityById`, ledger.ts)

**R-REF-6.** A new certificate's or modified issuance's custom ID must not
already appear on any transaction in the ledger. (`newCertificateId`,
record.ts; `modifyIssuance`, modify.ts)

## 4. Security lifecycle (SEC)

**R-SEC-1.** An issuance makes its security outstanding for its issued
quantity, which must be positive; a warrant must state one, and a
convertible's is its investment amount. The fold refuses otherwise.
(`issuedQuantity`, ledger.ts)

**R-SEC-2.** A transfer, removal, exercise, release or stock conversion takes
its stated quantity, which must be positive and no more than what is
outstanding. A warrant exercise and a stock reissuance take everything
outstanding; a convertible conversion takes its stated quantity, else
everything. The fold refuses a quantity outside these bounds. (`consume`,
ledger.ts)

**R-SEC-3.** A security's status changes only when its outstanding reaches
zero, to the status of the transaction that emptied it; a partly consumed
security stays `outstanding`. (`consume`, ledger.ts)

**R-SEC-4.** When a transaction names a balance certificate, the source's
outstanding goes to zero and the balance must be outstanding for exactly the
rest, for the same stakeholder. A balance on a transaction that takes
everything is refused. (`consume`, ledger.ts)

**R-SEC-5.** A transfer's resulting securities must together be outstanding
for exactly the transferred quantity. (`validateTransfer`, ledger.ts)

**R-SEC-6.** Transfer outputs and balance certificates keep the source's kind,
plan, class and currency. Exercise, release, stock conversion and reissuance
outputs keep its plan, since their shares were issued from that plan's reserve:
where both name one they must match, and where the output names none it
inherits the source's. Convertible conversion and warrant exercise outputs need
only be stock. The fold refuses a mismatch. A conversion or reissuance of plan
stock must produce one output share per source share, in classes the plan names.
Each output must be a different certificate issued on the transaction date with
its full issued balance. The fold refuses otherwise. (`inheritSecurity`,
`inheritOutputPlans`, `carryPlanStock`, `resultingOfKind`, ledger.ts)

**R-SEC-7.** A transaction may not name the same resulting security twice, or
name its balance certificate as a resulting security. (`apply`, ledger.ts)

**R-SEC-8.** A continuation results from exactly one transaction: the fold
refuses a second transaction naming a continuation as output, and a
continuation of a security that is already an output. A plan security cannot
share an output, and no plan certificate can be a shared output. Other outputs
may be shared, so several conversions can result in one certificate;
`outputOf` records the first. (`recordOutput`, ledger.ts)

**R-SEC-9.** Transfers, exercises, releases and stock conversions spend vested
shares; removals take unvested shares first. A security's vested shares are its
shares vested through the date less those spent, at least zero and at most
what is outstanding; the rest of what is outstanding is unvested.
(`snapshot`, ledger.ts)

## 5. Vesting (VEST)

**R-VEST-1.** Explicit `vestings` on an issuance override its vesting terms. A
security with neither vests in full on its issue date.
(`effectiveVestingTermsId`, ocf/index.ts; `vestingSchedule`, vesting.ts)

**R-VEST-2.** Explicit vestings must total exactly the issued quantity. A
schedule from terms may total less, for conditions not yet met, but never
more. A negative tranche is refused. (`vestingSchedule`, vesting.ts)

**R-VEST-3.** A start condition occurs on its recorded `TX_VESTING_START`, else
on the issue date; an event condition only on its recorded `TX_VESTING_EVENT`;
an absolute condition on its date; a relative condition at each period after
the condition it follows, and not at all while that has no date.
(`fromTerms`, vesting.ts)

**R-VEST-4.** Vesting terms with a condition cycle, a missing condition, or a
relative period with a `cliff_installment` of 2 or more are refused.
(`fromTerms`, vesting.ts)

**R-VEST-5.** A `remainder` portion is a fraction of what is still unvested
when it occurs; on one date it applies after the other conditions. The terms'
allocation type then rounds the whole schedule. (`exactAmount`, `allocate`,
vesting.ts)

**R-VEST-6.** An acceleration adds its positive quantity as a tranche on its
date; the schedule is capped at the issued quantity, later tranches giving up
the excess. A non-positive acceleration is refused. (`vestingSchedule`,
`capAt`, vesting.ts)

**R-VEST-7.** Vested shares count tranches dated on or before the earlier of
the date and the vesting stop. A removal stops the security it removes from on
its date; a termination stops every security its stakeholder holds when it
folds. The earliest stop wins. (`vestedThrough`, `stopVesting`, `applyStatus`,
ledger.ts)

**R-VEST-8.** Every output vests on its own issuance's terms (R-EARLY-2 aside).
A balance certificate named after its source's vesting stopped stops at the
later of that stop and its own issue date; the removal that names it does not
stop it. (`consume`, `scheduleFor`, ledger.ts)

**R-VEST-9.** Convertibles and retracted securities have no vesting.
(`snapshot`, ledger.ts)

**R-VEST-10.** A schedule built from parts vests each part's portion of the
grant in equal installments over its length, the last at its end, counted from
the end of the part before it, or the vesting start. Lengths are whole days or
months, divided evenly by whole installments. Days and months share one
100-year budget (36,525 days or 1,200 months). Only the first part may vest at
once, at the vesting start. Editable portions are positive exact fractions or
percentages of the grant that add up to it, the last part optionally taking the
rest. The terms round down cumulatively.
(`buildVestingSchedule`, terms.ts)

**R-VEST-11.** A schedule's description is generated from its conditions. Only
a chain of parts is described in sequence; other schedules name each relative
condition's anchor. A written fraction includes its exact percentage if it
terminates, or its percentage rounded to two places and marked with `~`.
(`describeVestingTerms`, terms.ts; `saveObject`, objects.ts)

**R-VEST-12.** A schedule that a security names, or that the parts editor
cannot represent, keeps its conditions and allocation type. Only its name can
change. A security moves to another schedule by modification. A schedule can
be deleted only if no issuance names it and no document is attached to it.
The edit lock and the reference list count a named schedule even when explicit
vestings override it.
(`vestingScheduleReferences`, `vestingScheduleEdit`, `removeVestingSchedule`,
`saveObject`, objects.ts)

**R-VEST-13.** A draft with start conditions may set a vesting start no later
than its issue date. An earlier date is recorded on each start condition with
the issuance. A blank or equal date records nothing (R-VEST-3).
(`draftFieldProblems`, `draftTransactions`, draft.ts)

## 6. Early exercise (EARLY)

**R-EARLY-1.** Each exercise of an early grant links its resulting stock to the
grant. That stock must be dated the exercise date, held by the grant's holder,
in the option's class, and must together equal the exercised quantity; the
fold refuses otherwise. (`linkExerciseStock`, ledger.ts)

**R-EARLY-2.** Linked stock has no schedule of its own: vesting terms or
explicit vestings on it, and vesting transactions naming it, are refused; an
acceleration goes on the grant. (`scheduleFor`, `requireOwnVesting`,
ledger.ts)

**R-EARLY-3.** A grant's unvested exercised shares are its spent shares less
its shares vested through the date, at least zero. They are allocated to its
linked stock latest exercised first, each certificate up to its issued
quantity. (`earlyExercisedVesting`, ledger.ts)

**R-EARLY-4.** Linked stock's unvested shares are its allocation less its own
cancelled and repurchased shares, at least zero and at most what is
outstanding; the rest is vested. (`earlyExercisedVesting`, ledger.ts)

**R-EARLY-5.** A snapshot refuses a ledger that leaves unvested exercised
shares without a certificate: linked stock whose allocation, net of its
removals, exceeds what it has outstanding, or a grant whose unvested exercised
shares exceed its linked stock. (`snapshot`, `earlyExercisedVesting`,
ledger.ts)

**R-EARLY-6.** What can be accelerated through an early grant is its own
unvested options plus its linked stock's unvested shares; through linked stock,
or after a vesting stop, nothing. (`accelerable`, ledger.ts)

**R-EARLY-7.** An append may not leave linked stock with a larger restriction,
as a fraction of its quantity, than both the prior ledger gave it on that date
and it carried at its exercise; nor create or enlarge unvested shares without a
certificate. (`validateEarlyExerciseAppends`, ledger.ts)

**R-EARLY-8.** A modification of a grant may not enlarge any linked stock's
restriction, as a fraction of its quantity, on any date from the grant's first
exercise. (`validateGrantRestrictions`, ledger.ts)

**R-EARLY-9.** A grant whose exercise left its stock with unvested shares on the
exercise date cannot stop being early exercisable. (`modifyIssuance`,
modify.ts)

## 7. Exercise (EXER)

**R-EXER-1.** An option is exercisable on a date from its grant date through
its last day to exercise on that date (R-TERM-4), while something is
outstanding: its vested options, or every outstanding option of an early
grant. (`exercisableAt`, `exerciseQuote`, `pastExpiration`, exercise.ts)

**R-EXER-2.** Exercise issues stock in the option's class, else its plan's only
class, which must be approved on the date; with neither, nothing is
exercisable. (`exercisableAt`, exercise.ts; `optionStockClass`, ledger.ts)

**R-EXER-3.** The price is the strike in the date's split units, preserving the
total cost of the equivalent grant. A missing or negative strike, or an
adjusted price not exact in OCF's decimal places, makes nothing exercisable.
(`exercisableAt`, exercise.ts)

**R-EXER-4.** An exercise issues one certificate to the holder on the exercise
date, in that class and the option's plan, at that price, for a quantity within
what is exercisable and exact in OCF's decimal places. (`exercise`,
`exerciseQuantity`, exercise.ts)

**R-EXER-5.** Approving a holder's request requires the terms the holder saw and
no more unvested shares than they requested. (`matchesExerciseRequest`,
exercise.ts)

## 8. Plans and the pool (PLAN)

**R-PLAN-1.** A removal from a plan security retires the removed shares: they
stay out of the pool until a `TX_STOCK_PLAN_RETURN_TO_POOL` returns them. The
fold ignores the plan's `default_cancellation_behavior`. (`retire`, ledger.ts)

**R-PLAN-2.** A return must name the security's own plan (subject to R-FOLD-7)
and a positive quantity no greater than the security's retired shares. The fold
refuses otherwise. (`apply`, ledger.ts)

**R-PLAN-3.** A plan's used shares are its outstanding awards, its outstanding
stock and its retired shares, in the snapshot's units; available is the reserve
less used. The fold reports a negative available without refusing.
(`shareUsage`, `snapshot`, ledger.ts)

**R-PLAN-4.** A pool adjustment sets the reserve from its date (R-FOLD-7 refuses
one dated before the plan's approval). (`apply`, ledger.ts)

**R-PLAN-5.** For each plan whose default is `RETURN_TO_POOL`, `returnToPool`
adds a full return beside each removal of a security that has no return on
record, from the plan the fold assigns; it never replaces a recorded return.
(`returnToPool`, ledger.ts)

**R-PLAN-6.** A return recorded with a removal has the ID
`start-equity:pool-return:<removal ID>`. An unlinked return belongs to a
removal only when no other unreturned removal of that security competes for it
at that point in the fold; otherwise attributing it is refused.
(`poolReturnFor`, `returnsFromRemoval`, ledger.ts)

**R-PLAN-7.** A new plan for a class with splits needs a board approval date and
a whole reserve after every split that applies to it. (`validateNewPlanSplits`,
ledger.ts)

**R-PLAN-8.** A plan's option terms travel beside the package. Each termination
type has at most one window, a whole non-negative period. The option term is a
positive whole period or none. Both are capped at 100 years.
(`optionTermsProblem`, option-terms.ts)

**R-PLAN-9.** Option terms reach a grant only by being written on it. A new
option drafted in the plan starts with its windows and, given a term, the
expiration the day before the term ends from the grant date. A date outside
the OCF calendar is not proposed. The draft may change both defaults. Draft
exercise windows take whole non-negative periods without the plan's cap.
(`optionExpiration`, option-terms.ts; `draftFieldProblems`, draft.ts)

**R-PLAN-10.** Applying a plan's windows writes a non-empty set of windows as
clerical modifications on its outstanding options that record none, of holders
with no termination since the grant. The write requires the reviewed ledger
version, UTC date, and windows. An option with any window keeps its own, and no
last day to exercise changes. (`applyPlanWindows`,
option-terms.ts; `POST /_api/option-terms/plan/:id/apply`, server/src/app.ts)

## 9. Authorization and capacity (CAP)

**R-CAP-1.** A class's authorized shares are its initial figure, then its
latest authorized shares adjustment (R-FOLD-7 refuses one dated before the
class's approval). `UNLIMITED` and `NOT APPLICABLE` set no limit. (`apply`,
ledger.ts)

**R-CAP-2.** The issuer's authorized shares are its initial figure, then its
latest adjustment, which must name the package's issuer. The fold only reports
them. (`apply`, ledger.ts)

**R-CAP-3.** The fold never refuses outstanding shares above authorization or
plan use above reserve; R-CAP-4 to R-CAP-6 refuse edits that create them.

**R-CAP-4.** From the first date an edit changes, an edit is refused when it
leaves a split with a fractional balance, authorization or reserve that is new
or different. (`validateShareChange`, ledger.ts)

**R-CAP-5.** While a class authorization or plan pool adjustment is in effect,
an edit is refused when it puts the class's outstanding shares or the plan's
used shares above it, unless the adjustment predates the edit and the
shortfall, in the adjustment's own units, does not grow. Initial figures alone
are not enforced. (`validateShareChange`, `capacityOf`, ledger.ts)

**R-CAP-6.** A new issuer adjustment must cover all outstanding shares on its
own date and constrains nothing after it. (`validateShareChange`, ledger.ts)

**R-CAP-7.** A closing issues only into classes approved on its date and must
keep each class's outstanding shares within its authorization, initial or
adjusted, on every day from the closing through the ledger's end.
(`validateFinancingShares`, ledger.ts)

**R-CAP-8.** A split must change the number of shares, and is refused while its
class, a plan it would rescale, or a security of either has a transaction dated
after it.
(`classSplit`, events.ts)

## 10. Acceptance and retraction (ACCEPT)

**R-ACCEPT-1.** A security is accepted from the date of its acceptance
transaction. A second acceptance is refused. (`apply`, ledger.ts)

**R-ACCEPT-2.** An accepted security cannot be retracted, only cancelled; the
fold refuses the retraction. (`apply`, ledger.ts)

**R-ACCEPT-3.** The fold refuses a retraction after any transaction has taken
shares or amount from the security (R-SEC-2). A retraction leaves nothing
outstanding and the security `retracted`; nothing may follow it (R-REF-5).
The app does not offer Retract if the ledger records an acceptance, retraction,
or consumption at any date, even in a view before that transaction.
(`retractionBlocker`, `canOfferRetraction`, ledger.ts)

**R-ACCEPT-4.** A security awaits acceptance while its status is `outstanding`
and the ledger records no acceptance or retraction of it at any date.
(`awaitingAcceptanceIds`, issue.ts)

**R-ACCEPT-5.** `acceptAtIssuance` records every security with neither an
acceptance nor a retraction as accepted on its issue date. (`acceptAtIssuance`,
issue.ts)

**R-ACCEPT-6.** An accepted issuance's holder cannot be changed.
(`modifyIssuance`, modify.ts)

**R-ACCEPT-7.** While a security has an agreement to sign, its holder accepts by
signing the current attempt, on terms that still match the security. If the
holder or a value it shows changes, the attempt is replaced from the same
template, never accepted. A removal suspends signing while the security is not outstanding;
reversing it restores the agreement requirement unless an admin stopped it or
disconnected the signing service.
The acceptance is dated the day the last signer signed, or the issue date if
later. An acceptance an admin records is unaffected, and ends the agreement.
(`signingSync`, server/src/signing/sync.ts;
`acceptSigned`, server/src/app.ts)

**R-AMEND-1.** Once an agreement is signed through the service, the terms it
showed are what the parties agreed. A security matches it while each of those
terms still reads the same; the parties' names and addresses don't count. A
modification takes effect without waiting for a signature. The mismatch is
independent of whether an amendment has been requested.
(`agreementChanges`, agreement-fields.ts; `compareSignedTerms`, server/src/app.ts)

**R-AMEND-2.** An amendment is sent only for an accepted, outstanding security
that no longer matches. Its Changes field gives each changed term's signed
value, new value, and effective date: the one its edit names, else the day the
edit was saved. It goes to the holder and, if anyone else signed the agreement,
at least one other signer. An unsigned amendment is replaced when the terms change again and stopped when they match once more. An amendment signed
before it could be stopped is attached before a replacement is sent. The latest
signature establishes the values it agreed to, even if the ledger changed again
before it was attached. The acceptance keeps its date.
(`signingSync`, `readTemplate`, `agreementContents`, server/src/signing/sync.ts)

## 11. Terminations (TERM)

**R-TERM-1.** A stakeholder status change to a `TERMINATION_*` status is a
termination, of the type the rest of the status names; it stops vesting
(R-VEST-7). Other statuses, except a leave of absence (R-REFUSE-4), change
nothing in the fold. (`applyStatus`, ledger.ts; `terminationReason`,
ocf/index.ts)

**R-TERM-2.** A termination cannot be dated in the future, or repeat one of the
same stakeholder on the same date. (`terminate`, termination.ts)

**R-TERM-3.** A termination cancels the unvested shares of each of the
stakeholder's awards on its date,
with a pool return when the award's plan defaults to `RETURN_TO_POOL`. It
records nothing against unvested stock, which it reports for repurchase.
(`terminate`, termination.ts)

**R-TERM-4.** An option's last day to exercise is the earliest of its
`expiration_date` and, for each of its holder's terminations from its issue
date, the end of the window its grant gives that termination's type; a type
without a window leaves the expiration. A termination writes nothing on the
grant, so its expiration stays as granted or last modified. A snapshot counts
the terminations through its date. An upgrade restores a shortened expiration
only when the recorded windows reproduce the stored deadline. (`lastDayToExercise`,
`terminationWindowEnd`, windows.ts; `021-unshorten-expirations`, server/src/db.ts)

**R-TERM-5.** Distinct window ends for one termination type, or a window that
is not a whole non-negative period, leave the last day unknown: a termination
is refused, and the option is not exercisable or listed as expired. A
termination is also refused when it puts a recorded exercise after the last day
(R-APPEND-16). (`windowEffect`, termination.ts; `windowEnd`, `knownLastDay`,
windows.ts)

**R-TERM-6.** A termination passes the vested-shortfall check (R-APPEND-2), so a
backdated one cannot make recorded transfers, conversions or exercises exceed
vested shares. (`terminate`, termination.ts)

**R-TERM-7.** An expired option is cancelled in full the day after its last day
to exercise, with a pool return when its plan defaults to `RETURN_TO_POOL`. A
cancellation that leaves the ledger invalid becomes a problem for that grant
alone. A recorded expiry stands until it is reversed (R-APPEND-9, R-APPEND-16).
(`expireOptions`, termination.ts)

**R-TERM-8.** Reversing a termination takes off its status change and the
cancellations it recorded (R-TERM-3) with their pool returns (R-PLAN-6). The
status and its cancellations carry the status transaction ID in their OCF
comments. A reversal never infers ownership from a cancellation's reason. A
reversed cancellation's link is not restored on upgrade, even if another
cancellation reuses its ID. A reversal refuses an unlinked status with same-date
award cancellations for that holder. Vesting and the last day to exercise follow
the remaining ledger. A prior relationship is restored only if the termination
still sets it; an independent edit supersedes it, even if it records the same
value again. A reversal is refused while a termination of the same stakeholder
recorded later stands, or
a cancellation or repurchase of their stock or awards recorded after it and
dated on or after it: each is reversed first (R-APPEND-9). It is refused, too,
when the termination or anything it recorded has a document attached.
(`reverseTermination`, termination.ts; `029-link-termination-batches`, server/src/db.ts)

## 12. Repurchase rights (REPO)

**R-REPO-1.** Repurchase terms travel beside the package, by plan and by
certificate. Unvested shares take cost, the lower of cost and fair market
value, or forfeiture; vested shares take fair market value, cost, or the lower
of the two; each right has a whole period of at most 100 years, and `null`
means no right. Terms may replace both rights for particular termination types,
once per type. (`repurchaseTermsProblem`, repurchase.ts)

**R-REPO-2.** A certificate's effective terms are its own, else the first
recorded on the sources its continuations lead back to, nearest first, else its
plan's. The effective terms apply whole: a certificate's own terms replace its
plan's for every termination type. (`certificateRepurchaseTerms`, repurchase.ts)

**R-REPO-3.** A certificate falls under its holder's first termination on or
after the issue date of the original its continuations lead back to. Its period
runs from the later of that termination and the nearest exercise on that path.
(`repurchaseRights`, `certificateOrigin`, repurchase.ts)

**R-REPO-4.** A right is open while its last day is on or after the snapshot
date, over the certificate's unvested or vested shares in that snapshot, under
the current terms: those the terms give the type of the termination the
certificate falls under (R-REPO-3), else their general ones.
(`repurchaseRights`, `rightsFor`, repurchase.ts)

**R-REPO-5.** Cost is the certificate's own issue price; fair market value is
the class's latest valuation on or before the termination. Both are quoted per
share in the snapshot's units. (`priceFor`, `costPerShare`, `fairMarketValue`,
repurchase.ts)

**R-REPO-6.** A price is a problem, never a guess, when the valuation is missing,
competes with another of the same date at a different price or currency, shares
its date with a split, or is negative; when the cost is negative; when cost and
valuation differ in currency; or when the per-share price is not exact in OCF's
decimal places. (`priceFor`, repurchase.ts; `valuationAt`,
`splitsSinceValuation`, valuation.ts)

**R-REPO-7.** A vested right on a certificate that still has unvested shares is
recorded as a repurchase of vested shares alone (R-APPEND-13). The right says
why Record is unavailable when that balance cannot be built.
(`repurchaseRights`, repurchase.ts; `vestedRepurchaseBalance`, stock-balance.ts)

## 13. ISOs (ISO)

**R-ISO-1.** The $100,000 limit counts a stakeholder's non-retracted ISO
options in the selected snapshot, in issue order, under their current terms. A
grant that was transferred, has a balance certificate, or is one, is refused. (`isoLimit`,
iso.ts)

**R-ISO-2.** A grant's first-exercisable shares count by calendar year in its
original units: an early grant's whole quantity in its grant year; otherwise
its schedule, tranches before the grant date counting on it. An acceleration
not exact in grant units is refused. (`firstExercisableShares`, iso.ts)

**R-ISO-3.** Shares in years after the year vesting stopped do not count, nor
do shares after the grant's expiration. For a legacy termination with no
status event, the shortening recorded at the vesting stop does not truncate
that year's allocation. (`firstExercisableShares`, `isoLimit`, iso.ts)

**R-ISO-4.** Shares count at the option class's latest valuation on or before
the grant, in USD, positive, in grant units. Without one the grant is skipped,
and each year it would have counted in is indeterminate for later grants.
(`fairMarketValue`, `allocateGrants`, iso.ts)

**R-ISO-5.** Each year's ISO shares are the whole shares whose value fits that
year's remaining limit; the rest are NSO. (`allocateYear`, iso.ts)

**R-ISO-6.** A year with an exercise on or before an acceleration or vesting
event of a non-early grant in that year is indeterminate. Only grants that
might qualify as ISOs (R-ISO-12) can make a year indeterminate.
(`exercisesBeforeAcceleration`, iso.ts)

**R-ISO-7.** A grant's employment deadline is three months after the first
termination on or after its grant, twelve after a disability, and none after a
death. A change to the grant's exercise windows does not move it; the report
gives the grant's last day to exercise beside it. (`isoLimit`, iso.ts)

**R-ISO-8.** The ISO disqualification date is the last day an otherwise
qualifying grant is an ISO: its exercises after that date are NSO exercises.
Its status ends the day after, so shares first exercisable after that day's
year fall outside the limit as NSO (26 CFR § 1.422-4(b)(5)(i)); earlier years
stay counted on the original terms
(§ 1.422-4(b)(5)(ii)), and a status that ends by the grant date leaves every
share outside. OCF has no field for it, so the issuance keeps it as the comment
`ISO disqualification date: YYYY-MM-DD`, which OCF export and import carry.
(`isoDisqualification`, `firstExercisableShares`, iso.ts)

**R-ISO-9.** An option meets the ISO grant conditions on a grant date when its
exercise price is at least the fair market value that day (IRC § 422(b)(4),
26 CFR § 1.422-2(a)(2)(iv)) and, if its holder owns more than 10% of the voting
power (R-ISO-10), at least 110% of it, with an expiration no later than five
years from that day (IRC § 422(b)(6), (c)(5)). The fair market value is the
option class's latest valuation on or before the day, in that day's units; a
valuation that is missing, conflicting, negative, in another currency or on a
split's date leaves the price conditions untested. Both comparisons are exact. An
option that fails them is not an ISO (§ 1.422-2(f)(3)).
(`isoGrantFailures`, iso-grant.ts; `priceAgainstValue`, valuation.ts)

**R-ISO-10.** A holder owns more than 10% of the voting power on a grant date
when their outstanding stock's votes (R-FOLD-10) are more than a tenth of all
outstanding stock's votes; options, warrants and convertibles count on neither
side (§ 1.422-2(f)(2)). The test is immediately before the grant, and a date
has no time of day, so the grant date's transactions may fall on either side
of it, in any order. Each stock certificate's votes during that day lie between
its holdings at the close of the day before and of the grant date, or between
none and its issued quantity if issued that day. The holder is a 10% owner when
they hold more than a tenth at every combination of those, and is not when
they hold no more than a tenth at any; otherwise, or when a voting class splits
that day, whether they are is uncertain, and the grant must meet the 10% owner
terms to be an ISO. A stakeholder recorded as owning more than 10%
through family or entities (IRC § 424(d)) since a date qualifies for every
grant dated on or after it; OCF has no field for it, so the stakeholder keeps
it as the comment `Owns more than 10% of voting power through family or
entities (§424(d)) since: YYYY-MM-DD`, which OCF export and import carry.
(`tenPercentOwner`, `attributedTenPercentOwnerSince`, iso-grant.ts)

**R-ISO-11.** A draft issues as an ISO only when it meets the grant conditions
on its issue date; one whose conditions can't be tested is refused too. The
refusal names the exercise price or Expires. (`draftFieldProblems`, draft.ts)

**R-ISO-12.** An ISO on the ledger that fails a grant condition on its issue
date, under its current terms, is reported as not an ISO even when another
condition or its annual limit value can't be computed. All originally granted
shares are NSO, outside the $100,000 calculation. A grant with no known failure
whose conditions can't all be tested is skipped, as under R-ISO-4. Neither is
refused by an import or a save. When an amendment changed the inputs to the
grant-date test, the grant's eligibility is undetermined rather than tested
against amended terms. An amendment that leaves those inputs unchanged does
not change the result. The server identifies changed terms from the current
cap table's change log. (`isoLimit`, `allocateGrants`, iso.ts;
`amendedIsoGrantTerms`, server/src/db.ts)

## 14. Appends and modifications (APPEND)

**R-APPEND-1.** An append is saved only when the resulting ledger satisfies
R-FOLD-11, R-CAP-4 to R-CAP-6 and R-APPEND-2. (`prepareAppend`,
server/src/ocf.ts)

**R-APPEND-2.** An append may not create or enlarge a shortfall on a security it
affects, checked at its earliest date and at each later transfer, conversion,
exercise, vesting start or vesting event of that security. It affects the
subject of a stock transfer or stock conversion, with or without a balance, an
exercise, a vesting start or event, and every security a termination's
stakeholder was issued by then. Early grants and linked stock are exempt.
(`validateAppendedVesting`, `vestingAffectedBy`, `vestedShortfall`, ledger.ts)

**R-APPEND-3.** Only vested stock can be transferred, to another stakeholder,
who holds it in a new certificate of the same class and plan. A sale, even one
the board approved, moves vested shares only. Unvested shares move lawfully only
as a permitted transfer under the holder's restriction agreement (to a trust or
family member, who takes them still subject to vesting and the company's
repurchase right), which the ledger does not model. An append cannot replace a
stock certificate that has unvested shares on its own schedule with a balance
certificate through a transfer. A transfer without a balance leaves the
unvested shares on the source certificate. Linked stock remains subject to
R-EARLY-5. (`transferStock`, record.ts; `validateStockTransferBalances`,
ledger.ts)

**R-APPEND-4.** A removal without a balance must take every unvested share,
from a security outstanding on its date; only stock can be repurchased.
(`removalQuantity`, `cancellation`, `repurchase`, record.ts)

**R-APPEND-5.** A vesting start or event can be recorded once per condition of
the security's terms. An event must fall while the security is outstanding and
not after its vesting stop; a start may precede the issue date.
(`vestingTrigger`, record.ts)

**R-APPEND-6.** An acceleration must be dated on or after issue and not after the
vesting stop, and stay within what is accelerable (R-EARLY-6).
(`vestingAcceleration`, record.ts)

**R-APPEND-7.** Stock converts only its vested shares, into the class its
class's single ratio right names, approved on the date, at that date's ratio,
to a whole number of shares. (`stockConversion`, `conversionTarget`, record.ts)

**R-APPEND-8.** A convertible converts in full, under one of its triggers, into
the class the trigger names or, if it names none, any class, approved on the
date, for a whole number of shares. (`convertibleConversion`,
`convertibleClasses`, record.ts)

**R-APPEND-9.** A reversal takes off only a removal, its own pool returns
(R-PLAN-6) and its balance certificate. It is refused when that certificate is
accepted, has transactions of its own or belongs to a financing, or when any of
them has a document attached. (`reverseRemoval`, `removableBalance`, record.ts)

**R-APPEND-10.** A modification changes only the fields its kind lists, keeps
each amount's currency, and must change something. Snapshots then show the new
terms on every date. (`modifyIssuance`, modify.ts)

**R-APPEND-11.** A modification is saved only when the ledger still satisfies
R-FOLD-11 and R-CAP-4 to R-CAP-6, along with R-ACCEPT-6 and R-EARLY-8 and
R-EARLY-9. (`previewModification`, `modifyIssuance`, modify.ts)

**R-APPEND-12.** A modification of a retracted security whose issue date
precedes the retraction must leave valid vesting on the day before it.
(`modifyIssuance`, modify.ts; `validateSecurityVesting`, ledger.ts)

**R-APPEND-13.** A repurchase of vested shares alone, from stock that still has
unvested shares, takes no more than its vested shares and names a new balance
certificate for the rest: the remaining vested shares vest on its issue date,
and the unvested ones on the source schedule's latest tranches, none earlier
than the next day. It keeps the source's class, plan, issuance type, exemptions
and legends, at the source's price in the date's units, and is accepted when
the source was. The builder refuses linked stock, an incomplete or inexact
balance schedule, an inexact price or quantity, and later entries on the
source certificate other than returns of retired shares to the pool. The
balance's issuance ID is `start-equity:vested-balance:<repurchase ID>`.
(`repurchase`, record.ts; `vestedRepurchaseBalance`, stock-balance.ts)

**R-APPEND-14.** An edit cannot change which shares a repurchase of vested
shares alone took: each such balance must match its source immediately before
the repurchase in ledger order, unless it already differed before the edit.
Events that follow the repurchase do not change the check, even on the same
date. A reversal still has to satisfy R-APPEND-9.
(`validateVestedRepurchases`, ledger.ts)

**R-APPEND-15.** A modification can change an option's exercise windows, each a
whole non-negative period, one per termination type, and an ISO's
disqualification date (R-ISO-8). The last day to exercise follows from them
(R-TERM-4). An amendment takes effect on its effective date, which must be after
both the current and proposed issue dates and no later than the day it is
saved (UTC); a clerical correction fixes the record from the issue date and
takes none. Either way the ledger shows the new terms on every date
(R-APPEND-10), and the change log keeps the day it was saved beside the day it
took effect. (`modifyIssuance`,
`effectiveDateProblem`, `windowProblems`, modify.ts)

**R-APPEND-16.** A modification may not move an option's last day to exercise
before a recorded exercise that fell within it, or on or after a cancellation
dated after it. An expired option's window reopens past its expiry only once that
cancellation is reversed (R-APPEND-9). (`checkLastDay`, modify.ts)

**R-APPEND-17.** An amendment extends an option's exercise period when it makes
its expiration later or removes it, or lets some termination type's window end
later from some termination date, a removed window included; a clerical
correction never does. Extending an ISO's period counts as granting a new option
on the amendment's effective date (26 CFR § 1.424-1(e)(2), (e)(4)(i)), which is
not an ISO when the proposed holder's latest status by then is a termination
since the grant (§ 1.421-1(h)(1)) or its proposed terms fail the grant
conditions that day (R-ISO-9), with 110% of the fair market value and five
years counted from it for a 10% owner then. Either way the ISO's
disqualification date becomes the day before the effective date, unless one
is already earlier. Otherwise the change is reported as a new ISO grant for
counsel to review, or as undetermined when the conditions can't be tested. The
$100,000 split stays on the original terms (§ 1.422-4(b)(5)(ii)).
(`reviewIsoExtension`, modify.ts; `isoGrantFailures`, iso-grant.ts;
`extendedWindows`, windows.ts)

**R-APPEND-18.** An amendment may not take an option's last day to exercise
past both its previous one and the earlier of its expiration before the
amendment and ten years from its grant if the original option is in the money
on the effective date (26 CFR § 1.409A-1(b)(5)(v)(C)(1)). Without a usable
valuation of the original option that day the extension is refused too. An
option at or above the money may go past, and the change is reported as a new
grant. The refusal names the field: Expires when the expiration moved later,
else the window of the holder's termination type. (`reviewExtensionLimit`,
`previewModification`, modify.ts)

**R-APPEND-19.** A modification that leaves an option an ISO and changes its
type, exercise price, issue date, expiration, holder, class or plan may not
make it fail a grant condition (R-ISO-9) it met, or leave untested one it met.
The fair market value floor and the 110% floor are separate conditions.
A clerical correction, including one of the type, tests the corrected grant on
its issue date. An amendment may not make an option an ISO: the option is
cancelled and a new ISO granted instead. An amendment that lowers an ISO's
exercise price is a new grant on its effective date (IRC § 424(h)) and must
meet all grant conditions that day. Any other amendment is tested on the issue
date. An amendment that extends an ISO's exercise period is tested by
R-APPEND-17 instead. The refusal names the type, exercise price or Expires. (`checkIsoGrant`, modify.ts)

## 15. Unsupported OCF (REFUSE)

The fold refuses, rather than guesses at:

**R-REFUSE-1.** OCF 1.2.1 stakeholder state the app cannot maintain:
`current_relationships` and `current_status`. (`requireSupportedOcf`, ledger.ts)

**R-REFUSE-2.** OCF's experimental v2 vesting: vesting terms with `statements`,
and any transaction with `event_id`, `vesting_template_id` or
`vesting_start_date`. (`requireSupportedOcf`, ledger.ts)

**R-REFUSE-3.** Any transaction type the fold does not apply, among them
consolidations, repricings and stakeholder relationship change events.
(`apply`, ledger.ts)

**R-REFUSE-4.** A stakeholder status change to a leave of absence.
(`applyStatus`, ledger.ts)

**R-REFUSE-5.** A class with more than one conversion right, or a conversion
right into a class that has conversion rights of its own. (`classRatio`,
`replayDays`, ledger.ts)

**R-REFUSE-6.** A non-positive ratio, and negative authorized shares, reserve
or votes per share. (`checkedRatio`, `nonNegative`, ledger.ts)

## 16. Stock class terms (CLASS)

**R-CLASS-1.** An absent or zero participation cap denotes non-participation;
the editor and report show no cap. A positive cap is the participation multiple.
Edits and closings do not write zero. An imported negative cap remains visible
as recorded in the report, not as a valid participation term on the class page.
(`participationCap`, ledger.ts; `saveObject`, objects.ts; `closeRound`, closing.ts)

## 17. Board approval of drafts (BOARD)

**R-BOARD-1.** A draft's board approval covers its listed terms: the holder, the
kind and type of security, the plan and stock class, the quantity or amount, the
price, a SAFE's or note's cap, discount and most favored nation, a note's
interest and maturity date, a warrant's purchase price, what vests and from
when, an option's early exercise, the issue date and the expiration. A note
without interest has no approved day-count convention. Holders, plans and
classes count by identity, not name, and
numbers by value. An award covers the stock class the ledger derives from its
plan when none is set on the draft. (`grantTerms`, board-consent.ts)

**R-BOARD-2.** An approval stands while the draft's listed terms are the ones
approved. A draft approved after its listed issue date takes the approval date as
its issue date, and only that change of date keeps the approval.
(`approvalCovers`, board-consent.ts)

**R-BOARD-3.** A draft with an approval that stands issues with that board
approval date, never earlier than it. Without one it issues with none.
(`draftIssuance`, draft.ts)

**R-BOARD-4.** A consent requires a signature from everyone its template names, on terms
none can edit. The approval is dated the day the last of them signed. A draft
can't be issued while its consent is out. Saving a change to its listed terms,
deleting it, or stopping the consent ends it for every draft in it; so does one
refusal. Once approved, a change to one draft's listed terms ends that draft's
approval alone. A new request can replace only the approval the admin reviewed. (`consentJobs`, server/src/signing/consents.ts; server/src/app.ts)

**R-BOARD-5.** A signed consent is a company document. It isn't attached to the
securities it approves, whose holders would see one another's grants.
(`approveConsent`, server/src/app.ts)

## 18. Convertible notes (NOTE)

**R-NOTE-1.** Only a note interprets the issuance comment `Maturity date:
YYYY-MM-DD` as maturity. It travels with OCF and does not trigger a conversion.
An entered maturity must be after the issue date. An imported date that
already conflicts does not block corrections to other terms.
(`maturityDate`, `maturityDateProblem`, note.ts)

**R-NOTE-2.** Drafts issue with no interest or one deferred simple daily rate
starting on the issue date. Only an unambiguous deferred simple daily rate
without an end date, or no interest of that shape, is editable. An issue date
correction moves an editable rate's start when it matched the old issue date.
Recorded note schedules remain visible even when they cannot be edited.
(`noteConversionTriggers`, `hasPlainInterest`, `noteView`, note.ts;
`modifyIssuance`, modify.ts)

**R-NOTE-3.** An older saved convertible draft without a type reopens as a
SAFE. A request to save or issue a convertible draft must name its type
explicitly, and a note request must include interest and maturity fields,
even when unset. (`isNoteDraft`, draft.ts; `draftEdit`, server/src/app.ts)
