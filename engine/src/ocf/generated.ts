// Generated from the OCF 1.2.1 JSON Schemas by scripts/generate-ocf-types.mjs. Do not edit.
// Copyright © 2024 Open Cap Table Coalition. This software includes material derived from
// https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF/tree/v1.2.1/schema — see NOTICE.

/**
 * JSON file schema defining a list of documents. Each object includes either a relative file path (within a ZIP archive) or a URI, an MD5 hash for integrity, and optional references to related OCF objects. This schema links unstructured legal files to structured cap table data.
 */
export type DocumentsFile = File & {
  /**
   * List of OCF document objects
   */
  items: Document[]
  file_type: 'OCF_DOCUMENTS_FILE'
}
/**
 * Enumeration of different OCF file types which are used to load proper schemas for validation
 */
export type FileType =
  | 'OCF_MANIFEST_FILE'
  | 'OCF_STAKEHOLDERS_FILE'
  | 'OCF_STOCK_CLASSES_FILE'
  | 'OCF_STOCK_LEGEND_TEMPLATES_FILE'
  | 'OCF_STOCK_PLANS_FILE'
  | 'OCF_TRANSACTIONS_FILE'
  | 'OCF_VALUATIONS_FILE'
  | 'OCF_VESTING_TERMS_FILE'
  | 'OCF_FINANCINGS_FILE'
  | 'OCF_DOCUMENTS_FILE'
/**
 * Object describing a document
 */
export type Document = Object & {
  object_type?: 'DOCUMENT'
  /**
   * Relative path/filename for the document. Path is understood to be a relative location within an associated ZIP archive (packaged separately from the OCF archive) e.g. './acceptance_records/John_Wayne_2017_Grant_Agreement.pdf'
   */
  path?: string
  related_objects?: DocumentRelatedObjectsArray
  /**
   * Uniform resource identifier for the document if not using the `path` property and associated ZIP archive separate from the OCF package.
   */
  uri?: string
  md5: Md5
  id?: unknown
  comments?: unknown
} & {
  [k: string]: unknown | undefined
}
/**
 * Enumeration of object types
 */
export type ObjectType =
  | 'ISSUER'
  | 'STAKEHOLDER'
  | 'STOCK_CLASS'
  | 'STOCK_LEGEND_TEMPLATE'
  | 'STOCK_PLAN'
  | 'VALUATION'
  | 'VESTING_TERMS'
  | 'FINANCING'
  | 'DOCUMENT'
  | 'CE_STAKEHOLDER_RELATIONSHIP'
  | 'CE_STAKEHOLDER_STATUS'
  | 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT'
  | 'TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT'
  | 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT'
  | 'TX_STOCK_CLASS_SPLIT'
  | 'TX_STOCK_PLAN_POOL_ADJUSTMENT'
  | 'TX_STOCK_PLAN_RETURN_TO_POOL'
  | 'TX_CONVERTIBLE_ACCEPTANCE'
  | 'TX_CONVERTIBLE_CANCELLATION'
  | 'TX_CONVERTIBLE_CONVERSION'
  | 'TX_CONVERTIBLE_ISSUANCE'
  | 'TX_CONVERTIBLE_RETRACTION'
  | 'TX_CONVERTIBLE_TRANSFER'
  | 'TX_EQUITY_COMPENSATION_ACCEPTANCE'
  | 'TX_EQUITY_COMPENSATION_CANCELLATION'
  | 'TX_EQUITY_COMPENSATION_EXERCISE'
  | 'TX_EQUITY_COMPENSATION_ISSUANCE'
  | 'TX_EQUITY_COMPENSATION_RELEASE'
  | 'TX_EQUITY_COMPENSATION_RETRACTION'
  | 'TX_EQUITY_COMPENSATION_TRANSFER'
  | 'TX_EQUITY_COMPENSATION_REPRICING'
  | 'TX_PLAN_SECURITY_ACCEPTANCE'
  | 'TX_PLAN_SECURITY_CANCELLATION'
  | 'TX_PLAN_SECURITY_EXERCISE'
  | 'TX_PLAN_SECURITY_ISSUANCE'
  | 'TX_PLAN_SECURITY_RELEASE'
  | 'TX_PLAN_SECURITY_RETRACTION'
  | 'TX_PLAN_SECURITY_TRANSFER'
  | 'TX_STOCK_ACCEPTANCE'
  | 'TX_STOCK_CANCELLATION'
  | 'TX_STOCK_CONVERSION'
  | 'TX_STOCK_ISSUANCE'
  | 'TX_STOCK_REISSUANCE'
  | 'TX_STOCK_CONSOLIDATION'
  | 'TX_STOCK_REPURCHASE'
  | 'TX_STOCK_RETRACTION'
  | 'TX_STOCK_TRANSFER'
  | 'TX_WARRANT_ACCEPTANCE'
  | 'TX_WARRANT_CANCELLATION'
  | 'TX_WARRANT_EXERCISE'
  | 'TX_WARRANT_ISSUANCE'
  | 'TX_WARRANT_RETRACTION'
  | 'TX_WARRANT_TRANSFER'
  | 'TX_VESTING_ACCELERATION'
  | 'TX_VESTING_START'
  | 'TX_VESTING_EVENT'
/**
 * List of objects which this document is related to
 */
export type DocumentRelatedObjectsArray = ObjectReference[]
/**
 * String representation of MD5 hash with basic validation for a string of 32 characters composed of letters (uppercase or lowercase) and numbers
 */
export type Md5 = string
/**
 * JSON file schema defining a list of financings. Each object represents a financing round, identified by name, date, and associated issuance IDs. Used to group and reference multiple issuances under a single financing event.
 */
export type FinancingsFile = File & {
  /**
   * List of OCF financing objects
   */
  items: Financing[]
  file_type: 'OCF_FINANCINGS_FILE'
}
/**
 * Object describing a financing
 */
export type Financing = Object & {
  object_type?: 'FINANCING'
  /**
   * Name for the financing
   */
  name: string
  /**
   * Array of issuance IDs associated with the financing
   *
   * @minItems 1
   */
  issuance_ids: [string, ...string[]]
  date: Date
  id?: unknown
  comments?: unknown
}
/**
 * Type represention of an ISO-8601 date, e.g. 2022-01-28
 */
export type Date = string
/**
 * Top-level schema for an OCF package. Contains issuer metadata and references to all structured data files—stakeholders, stock classes, plans, valuations, vesting terms, transactions, documents, and financings. Also includes as_of and generated_at timestamps to ensure consistency and traceability across cap table snapshots.
 */
export type OCFManifestFile = File & {
  /**
   * OCF Version Identifier -- the current semantic version (https://semver.org/spec/v2.0.0.html)
   */
  ocf_version: '1.2.1'
  file_type: 'OCF_MANIFEST_FILE'
  issuer: Issuer
  as_of: Date
  /**
   * Timestamp of when the package was generated. Useful when determining which set of data is most up-to-date, if presented with two packages that have the same `as_of` date, but different cap table data.
   */
  generated_at: string
  comments?: CapTableCommentArray
  stock_plans_files: CapTableStockPlansFileSArray
  stock_legend_templates_files: CapTableStockLegendTemplatesFileSArray
  stock_classes_files: CapTableStockClassesFileSArray
  vesting_terms_files: CapTableVestingTermsFileSArray
  valuations_files: CapTableValuationFileSArray
  transactions_files: CapTableTransactionFileSArray
  stakeholders_files: CapTableStakeholderFileSArray
  financings_files?: CapTableFinancingFileSArray
  documents_files?: CapTableDocumentFileSArray
}
/**
 * Object describing the issuer of the cap table (the company whose cap table this is)
 */
export type Issuer = Object & {
  [k: string]: unknown | undefined
} & {
  object_type?: 'ISSUER'
  /**
   * Legal name of the issuer
   */
  legal_name: string
  /**
   * Doing Business As name
   */
  dba?: string
  formation_date: Date
  country_of_formation: CountryCode
  country_subdivision_of_formation?: CountrySubdivisionCode
  /**
   * The text name of state, province, or subdivision where the issuer company was legally formed if the code is not available
   */
  country_subdivision_name_of_formation?: string
  tax_ids?: IssuerTaxIDArray
  email?: Email
  phone?: Phone
  address?: Address
  /**
   * The initial number of shares authorized for this issuer
   */
  initial_shares_authorized?: AuthorizedShares | Numeric
  id?: unknown
  comments?: unknown
}
/**
 * Type representation of an ISO 3166-1 alpha 2 country code
 */
export type CountryCode = string
/**
 * State, province, or equivalent identifier required for an address in this country
 */
export type CountrySubdivisionCode = string
/**
 * The tax ids for this issuer company
 */
export type IssuerTaxIDArray = TaxID[]
/**
 * Enumeration of email types
 */
export type EmailType = 'PERSONAL' | 'BUSINESS' | 'OTHER'
/**
 * Enumeration of phone number types
 */
export type PhoneType = 'HOME' | 'MOBILE' | 'BUSINESS' | 'OTHER'
/**
 * Enumeration of address types
 */
export type AddressType = 'LEGAL' | 'CONTACT' | 'OTHER'
/**
 * Enumeration of authorized shares types
 */
export type AuthorizedShares = 'NOT APPLICABLE' | 'UNLIMITED'
/**
 * Fixed-point string representation of a number (up to 10 decimal places supported)
 */
export type Numeric = string
/**
 * Unstructured text comments related to and stored for the cap table
 */
export type CapTableCommentArray = string[]
/**
 * List of files containing lists of issuer stock plans, indexed from the file containing the first such object created to the file containing the last (See separate /schema/files/stock_plans_file schema to validate loaded files)
 */
export type CapTableStockPlansFileSArray = File1[]
/**
 * List of files containing lists of issuer stock legend templates, indexed from the file containing the first such object created to the file containing the last (See separate /schema/files/stock_legend_templates_file schema to validate loaded files)
 */
export type CapTableStockLegendTemplatesFileSArray = File1[]
/**
 * List of files containing lists of issuer stock classes, indexed from the file containing the first such object created to the file containing the last (See separate /schema/files/stock_classes_file schema to validate loaded files)
 */
export type CapTableStockClassesFileSArray = File1[]
/**
 * List of files containing lists of issuer vesting terms, indexed from the file containing the first such object created to the file containing the last (See separate /schema/files/vesting_terms_file schema to validate loaded files)
 */
export type CapTableVestingTermsFileSArray = File1[]
/**
 * List of files containing lists of issuer valuations, indexed from the file containing the first such object created to the file containing the last (See separate /schema/files/valuations_file schema to validate loaded files)
 */
export type CapTableValuationFileSArray = File1[]
/**
 * List of files containing lists of issuer transactions, indexed from the file containing the first such object created to the file containing the last (See separate /schema/files/transactions_file schema to validate loaded files)
 */
export type CapTableTransactionFileSArray = File1[]
/**
 * List of files containing lists of issuer stakeholders, indexed from the file containing the first such object created to the file containing the last (See separate /schema/files/stakeholders_file schema to validate loaded files)
 */
export type CapTableStakeholderFileSArray = File1[]
/**
 * List of files containing lists of financings, indexed from the file containing the first such object created to the file containing the last (See separate /schema/files/financings_file schema to validate loaded files)
 */
export type CapTableFinancingFileSArray = File1[]
/**
 * List of files containing lists of document paths, indexed from the file containing the first such object created to the file containing the last (See separate /schema/files/documents_file schema to validate loaded files)
 */
export type CapTableDocumentFileSArray = File1[]
/**
 * JSON file schema defining a list of stakeholders. Each object includes personal or institutional information, relationship to the issuer, contact info, tax IDs, addresses, and current status (e.g. ACTIVE, TERMINATED). Supports both individuals and institutions with rich, structured identity and role metadata.
 */
export type StakeholdersFile = File & {
  /**
   * List of OCF stakeholder objects
   */
  items: Stakeholder[]
  file_type: 'OCF_STAKEHOLDERS_FILE'
}
/**
 * Object describing a stakeholder
 */
export type Stakeholder = Object & {
  object_type?: 'STAKEHOLDER'
  name: Name
  stakeholder_type: StakeholderType
  /**
   * This might be any sort of id assigned to the stakeholder by the issuer, such as an internal company ID for an employee stakeholder
   */
  issuer_assigned_id?: string
  current_relationship?: StakeholderRelationshipType
  current_relationships?: StakeholderRelationshipsArray
  current_status?: StakeholderStatusType
  primary_contact?: ContactInfo
  contact_info?: ContactInfoWithoutName
  addresses?: StakeholderAddressArray
  tax_ids?: StakeholderTaxIDArray
  id?: unknown
  comments?: unknown
}
/**
 * Enumeration of stakeholder types - individual (human) or institution (entity)
 */
export type StakeholderType = 'INDIVIDUAL' | 'INSTITUTION'
/**
 * Enumeration of types of relationships between stakeholder and issuer
 */
export type StakeholderRelationshipType =
  | 'ADVISOR'
  | 'BOARD_MEMBER'
  | 'CONSULTANT'
  | 'EMPLOYEE'
  | 'EX_ADVISOR'
  | 'EX_CONSULTANT'
  | 'EX_EMPLOYEE'
  | 'EXECUTIVE'
  | 'FOUNDER'
  | 'INVESTOR'
  | 'NON_US_EMPLOYEE'
  | 'OFFICER'
  | 'OTHER'
/**
 * What is/are the current relationship(s) of the stakeholder to the issuer?
 */
export type StakeholderRelationshipsArray = StakeholderRelationshipType[]
/**
 * Enumeration of types of activity statuses for a stakeholder
 */
export type StakeholderStatusType =
  | 'ACTIVE'
  | 'LEAVE_OF_ABSENCE'
  | 'TERMINATION_VOLUNTARY_OTHER'
  | 'TERMINATION_VOLUNTARY_GOOD_CAUSE'
  | 'TERMINATION_VOLUNTARY_RETIREMENT'
  | 'TERMINATION_INVOLUNTARY_OTHER'
  | 'TERMINATION_INVOLUNTARY_DEATH'
  | 'TERMINATION_INVOLUNTARY_DISABILITY'
  | 'TERMINATION_INVOLUNTARY_WITH_CAUSE'
/**
 * Type representation of a primary contact person for a stakeholder (e.g. a fund)
 */
export type ContactInfo = {
  [k: string]: unknown | undefined
} & {
  name?: Name
  phone_numbers?: ContactInfoPhoneNumberArray
  emails?: ContactInfoEmailAddressArray
}
/**
 * Phone numbers to reach the contact at
 */
export type ContactInfoPhoneNumberArray = Phone[]
/**
 * Emails to reach the contact at
 */
export type ContactInfoEmailAddressArray = Email[]
/**
 * Type representation of the contact info for an individual stakeholder
 */
export type ContactInfoWithoutName = {
  [k: string]: unknown | undefined
} & {
  phone_numbers?: ContactInfoPhoneNumberArray1
  emails?: ContactInfoEmailAddressArray1
}
/**
 * Phone numbers to reach the contact at
 */
export type ContactInfoPhoneNumberArray1 = Phone[]
/**
 * Emails to reach the contact at
 */
export type ContactInfoEmailAddressArray1 = Email[]
/**
 * Addresses for the stakeholder
 */
export type StakeholderAddressArray = Address[]
/**
 * The tax ids for this stakeholder
 */
export type StakeholderTaxIDArray = TaxID[]
/**
 * JSON file schema defining a list of stock classes issued by the company. Each object includes metadata such as name, type (Common or Preferred), share authorization, par value, voting rights, and optional conversion rights into other stock classes.
 */
export type StockClassesFile = File & {
  /**
   * List of OCF stock class objects
   */
  items: StockClass[]
  file_type: 'OCF_STOCK_CLASSES_FILE'
}
/**
 * Object describing a class of stock issued by the issuer
 */
export type StockClass = Object & {
  object_type?: 'STOCK_CLASS'
  /**
   * Name for the stock type (e.g. Series A Preferred or Class A Common)
   */
  name: string
  class_type: StockClassType
  /**
   * Default prefix for certificate numbers in certificated shares (e.g. CS- in CS-1). If certificate IDs have a dash, the prefix should end in the dash like CS-
   */
  default_id_prefix: string
  /**
   * The initial number of shares authorized for this stock class
   */
  initial_shares_authorized: AuthorizedShares | Numeric
  board_approval_date?: Date
  stockholder_approval_date?: Date
  votes_per_share: Numeric
  par_value?: Monetary
  price_per_share?: Monetary
  seniority: Numeric
  conversion_rights?: StockClassStockClassConversionRightsArray
  liquidation_preference_multiple?: Numeric
  participation_cap_multiple?: Numeric
  id?: unknown
  comments?: unknown
}
/**
 * Enumeration of stock class types
 */
export type StockClassType = 'COMMON' | 'PREFERRED'
/**
 * Type representation of an ISO 4217 currency code
 */
export type CurrencyCode = string
/**
 * Type representation of a conversion right from one Stock Class into another Stock Class
 */
export type StockClassConversionRight = ConversionRight & {
  type?: 'STOCK_CLASS_CONVERSION_RIGHT'
  conversion_mechanism: RatioConversionMechanism
  converts_to_future_round?: unknown
  converts_to_stock_class_id?: unknown
}
/**
 * Enumeration of types of conversion rights.
 */
export type ConversionRightType =
  | 'CONVERTIBLE_CONVERSION_RIGHT'
  | 'WARRANT_CONVERSION_RIGHT'
  | 'STOCK_CLASS_CONVERSION_RIGHT'
/**
 * Sets forth inputs and conversion mechanism of a SAFE (mirrors the flavors and inputs of the Y Combinator SAFE)
 */
export type SAFEConversionMechanism = ConversionMechanism & {
  type: 'SAFE_CONVERSION'
  conversion_discount?: Percentage
  conversion_valuation_cap?: Monetary
  exit_multiple?: Ratio
  /**
   * Is this an MFN flavored SAFE?
   */
  conversion_mfn: boolean
  conversion_timing?: ConversionTimingType
  /**
   * How is company capitalization defined for purposes of conversion? If possible, include the legal language from the instrument.
   */
  capitalization_definition?: string
  capitalization_definition_rules?: CapitalizationDefinitionRules
}
/**
 * Enumeration of convertible conversion calculation types.
 */
export type ConversionMechanismType =
  | 'FIXED_AMOUNT_CONVERSION'
  | 'FIXED_PERCENT_OF_CAPITALIZATION_CONVERSION'
  | 'RATIO_CONVERSION'
  | 'SAFE_CONVERSION'
  | 'VALUATION_BASED_CONVERSION'
  | 'CONVERTIBLE_NOTE_CONVERSION'
  | 'CUSTOM_CONVERSION'
  | 'PPS_BASED_CONVERSION'
/**
 * Fixed-point string representation of a percentage as a decimal between 0.0 and 1.0 (up to 10 decimal places supported)
 */
export type Percentage = string
/**
 * Enumeration of convertible conversion timing for calculation purposes (e.g. does the instrument convert based on pre or post money).
 */
export type ConversionTimingType = 'PRE_MONEY' | 'POST_MONEY'
/**
 * Sets forth inputs and conversion mechanism of a convertible note
 */
export type NoteConversionMechanism = ConversionMechanism & {
  type: 'CONVERTIBLE_NOTE_CONVERSION'
  interest_rates: NoteConversionMechanismInterestRatesArray
  day_count_convention: DayCountType
  interest_payout: InterestPayoutType
  interest_accrual_period: AccrualPeriodType
  compounding_type: CompoundingType
  conversion_discount?: Percentage
  conversion_valuation_cap?: Monetary
  /**
   * How is company capitalization defined for purposes of conversion? If possible, include the legal language from the instrument.
   */
  capitalization_definition?: string
  capitalization_definition_rules?: CapitalizationDefinitionRules
  exit_multiple?: Ratio
  /**
   * Is this an MFN (Most Favored Nations) flavored Convertible Note?
   */
  conversion_mfn?: boolean
}
/**
 * Interest rate(s) of the convertible (if applicable)
 */
export type NoteConversionMechanismInterestRatesArray = InterestRate[]
/**
 * Enumeration of how the number of days are determined per period. `ACTUAL_360` counts the actual calendar days elapsed and divides by a 360-day year (Actual/360).
 */
export type DayCountType = 'ACTUAL_365' | '30_360' | 'ACTUAL_360'
/**
 * Enumeration of interest payout types (e.g. deferred or cash payment)
 */
export type InterestPayoutType = 'DEFERRED' | 'CASH'
/**
 * Enumeration of interest accrual period types
 */
export type AccrualPeriodType =
  'DAILY' | 'MONTHLY' | 'QUARTERLY' | 'SEMI_ANNUAL' | 'ANNUAL'
/**
 * Enumeration of interest compounding types
 */
export type CompoundingType = 'COMPOUNDING' | 'SIMPLE'
/**
 * Sets forth inputs and conversion mechanism of a custom conversion, a conversion type that cannot be accurately modelled with any other OCF conversion mechanism type
 */
export type CustomConversionMechanism = ConversionMechanism & {
  type: 'CUSTOM_CONVERSION'
  /**
   * Detailed description of how the number of resulting shares should be determined? Use legal language from an instrument where possible
   */
  custom_conversion_description: string
}
/**
 * Sets forth inputs and conversion mechanism of percent of capitalization conversion (where an instrument purports to grant a percent of company capitalization at some point in time)
 */
export type PercentCapitalizationConversionMechanism = ConversionMechanism & {
  type: 'FIXED_PERCENT_OF_CAPITALIZATION_CONVERSION'
  converts_to_percent: Percentage
  /**
   * How is company capitalization defined for purposes of conversion? If possible, include the legal language from the instrument.
   */
  capitalization_definition?: string
  capitalization_definition_rules?: CapitalizationDefinitionRules
}
/**
 * Describes how a security converts into a fixed amount of a stock class
 */
export type FixedAmountConversionMechanism = ConversionMechanism & {
  type: 'FIXED_AMOUNT_CONVERSION'
  converts_to_quantity: Numeric
}
/**
 * Sets forth inputs and conversion mechanism of a ratio conversion (primarily used to describe conversion from one stock class (e.g. Preferred) into another (e.g. Common)
 */
export type RatioConversionMechanism = ConversionMechanism & {
  type: 'RATIO_CONVERSION'
  conversion_price: Monetary
  ratio: Ratio
  rounding_type: RoundingType
}
/**
 * Enumeration of rounding types
 */
export type RoundingType = 'CEILING' | 'FLOOR' | 'NORMAL'
/**
 * Sets forth inputs and conversion mechanism based on valuations
 */
export type ValuationBasedConversionMechanism = ConversionMechanism & {
  type: 'VALUATION_BASED_CONVERSION'
  valuation_type: ValuationBasedFormulaType
  valuation_amount?: Monetary
  /**
   * How is company capitalization defined for purposes of exercise calculations? If possible, include the legal language from the instrument.
   */
  capitalization_definition?: string
  capitalization_definition_rules?: CapitalizationDefinitionRules
} & (
    | {
        valuation_type?: 'CAP'
      }
    | {
        valuation_type?: 'FIXED'
      }
    | {
        valuation_type?: 'ACTUAL'
      }
  )
/**
 * Enumeration types of valuation inputs that go into a formula - e.g. use a specified value (`FIXED`), a cap (`VALUATION_CAP`) or actual valuation (`ACTUAL`).
 */
export type ValuationBasedFormulaType = 'FIXED' | 'ACTUAL' | 'CAP'
/**
 * Sets forth inputs and conversion mechanism based on price per share of a future round (with potential discounts)
 */
export type SharePriceBasedConversionMechanism = ConversionMechanism & {
  type: 'PPS_BASED_CONVERSION'
  /**
   * A description of the specifics of the conversion - e.g. The Holder is entitled, during the Exercise Period, to purchase from the Company such number of Preferred Shares as are equal to $100,000 divided by the Exercise Price. 'Exercise Price' shall mean 80% of the price per share paid by the investors in the next Qualified Financing.
   */
  description: string
  /**
   * True if the conversion shares should be based on a discount off the price-per-share in the next elligible financing
   */
  discount?: boolean
  discount_percentage?: Percentage
  discount_amount?: Monetary
} & (
    | {
        discount?: true
      }
    | {
        discount?: false
      }
  )
/**
 * List of stock class conversion rights possible for this stock class
 */
export type StockClassStockClassConversionRightsArray =
  StockClassConversionRight[]
/**
 * JSON file schema defining a list of stock legend templates. Each object includes a name and full legend text, used to annotate stock certificates with regulatory or contractual restrictions.
 */
export type StockLegendTemplatesFile = File & {
  /**
   * List of OCF stock legend template objects
   */
  items: StockLegendTemplate[]
  file_type: 'OCF_STOCK_LEGEND_TEMPLATES_FILE'
}
/**
 * Object describing a stock legend template
 */
export type StockLegendTemplate = Object & {
  object_type?: 'STOCK_LEGEND_TEMPLATE'
  /**
   * Name for the stock legend template
   */
  name: string
  /**
   * The full text of the stock legend
   */
  text: string
  id?: unknown
  comments?: unknown
}
/**
 * JSON file schema defining a list of stock plans. Each plan includes metadata like name, approval dates, reserved shares, and associated stock class IDs. Supports both stock_class_id (deprecated) and stock_class_ids.
 */
export type StockPlansFile = File & {
  /**
   * List of OCF stock plan objects
   */
  items: StockPlan[]
  file_type: 'OCF_STOCK_PLANS_FILE'
}
/**
 * Object describing a plan which stock options are issued from
 */
export type StockPlan = Object & {
  object_type?: 'STOCK_PLAN'
  /**
   * Name for the stock plan
   */
  plan_name: string
  board_approval_date?: Date
  stockholder_approval_date?: Date
  initial_shares_reserved: Numeric
  default_cancellation_behavior?: StockPlanCancellationBehaviorType
  /**
   * @deprecated
   * [DEPRECATED in favor of stock_class_ids] Identifier of the StockClass object this plan is composed of.
   */
  stock_class_id?: string
  /**
   * Identifiers of StockClass objects this plan is composed of
   *
   * @minItems 1
   */
  stock_class_ids?: [string, ...string[]]
  id?: unknown
  comments?: unknown
} & {
  [k: string]: unknown | undefined
}
/**
 * For a given stock plan, what is the default rule for what happens to the shares reserved for a Plan Security after it's cancelled.
 */
export type StockPlanCancellationBehaviorType =
  | 'RETIRE'
  | 'RETURN_TO_POOL'
  | 'HOLD_AS_CAPITAL_STOCK'
  | 'DEFINED_PER_PLAN_SECURITY'
/**
 * JSON containing file type identifier and list transactions
 */
export type TransactionsFile = File & {
  /**
   * List of OCF transaction objects
   */
  items: (
    | ConvertibleAcceptance
    | EquityCompensationAcceptance
    | StockAcceptance
    | WarrantAcceptance
    | ConvertibleCancellation
    | EquityCompensationCancellation
    | StockCancellation
    | WarrantCancellation
    | ConvertibleConversion
    | StockConversion
    | EquityCompensationExercise
    | WarrantExercise
    | ConvertibleIssuance
    | EquityCompensationIssuance
    | StockIssuance
    | WarrantIssuance
    | StockReissuance
    | StockConsolidation
    | StockRepurchase
    | EquityCompensationRelease
    | ConvertibleRetraction
    | EquityCompensationRetraction
    | StockRetraction
    | WarrantRetraction
    | StockPlanReturnToPool
    | StockClassSplit
    | StockClassConversionRatioAdjustment
    | StockClassAuthorizedSharesAdjustment
    | ConvertibleTransfer
    | EquityCompensationTransfer
    | StockTransfer
    | WarrantTransfer
    | VestingAcceleration
    | VestingStart
    | VestingEvent
    | StockPlanPoolAdjustment
    | IssuerAuthorizedSharesAdjustment
    | EquityCompensationRepricing
    | StakeholderRelationshipChangeEvent
    | StakeholderStatusChangeEvent
  )[]
  file_type: 'OCF_TRANSACTIONS_FILE'
}
/**
 * Captures the formal acceptance of a convertible security by the stakeholder, recording the security ID, acceptance date, and optional comments.
 */
export type ConvertibleAcceptance = Object &
  Transaction &
  SecurityTransaction &
  Acceptance & {
    object_type?: 'TX_CONVERTIBLE_ACCEPTANCE'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
  }
/**
 * Object describing equity compensation acceptance transaction
 */
export type EquityCompensationAcceptance = Object &
  Transaction &
  SecurityTransaction &
  Acceptance & {
    /**
     * This is done to avoid a breaking change as we work towards a bigger restructure of the equity types in v2.0.0. `TX_PLAN_SECURITY_ACCEPTANCE` will be deprecated in v2.0.0
     */
    object_type?:
      'TX_PLAN_SECURITY_ACCEPTANCE' | 'TX_EQUITY_COMPENSATION_ACCEPTANCE'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
  }
/**
 * Records the acceptance of a stock security by a stakeholder, including the date and security ID, signaling the stakeholder’s acknowledgment or execution of rights under the stock instrument.
 */
export type StockAcceptance = Object &
  Transaction &
  SecurityTransaction &
  Acceptance & {
    object_type?: 'TX_STOCK_ACCEPTANCE'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
  }
/**
 * Object schema describing the acceptance of a warrant security by a stakeholder. Records the date and security ID, signaling the stakeholder’s acknowledgment or execution of rights under the warrant instrument.
 */
export type WarrantAcceptance = Object &
  Transaction &
  SecurityTransaction &
  Acceptance & {
    object_type?: 'TX_WARRANT_ACCEPTANCE'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
  }
/**
 * Describes the cancellation of a convertible security, including the amount voided, reason for cancellation, and optional reference to a remaining balance security.
 */
export type ConvertibleCancellation = Object &
  Transaction &
  SecurityTransaction &
  Cancellation & {
    object_type?: 'TX_CONVERTIBLE_CANCELLATION'
    amount: Monetary
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    balance_security_id?: unknown
    reason_text?: unknown
  }
/**
 * Object describing a cancellation of equity compensation
 */
export type EquityCompensationCancellation = Object &
  Transaction &
  SecurityTransaction &
  Cancellation & {
    /**
     * This is done to avoid a breaking change as we work towards a bigger restructure of the equity types in v2.0.0. `TX_PLAN_SECURITY_CANCELLATION` will be deprecated in v2.0.0
     */
    object_type?:
      'TX_PLAN_SECURITY_CANCELLATION' | 'TX_EQUITY_COMPENSATION_CANCELLATION'
    quantity: Numeric
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    balance_security_id?: unknown
    reason_text?: unknown
  }
/**
 * Records the cancellation of a stock security, including the quantity cancelled, effective date, reason for cancellation, and reference to the affected security. Used to reduce or nullify previously issued stock holdings.
 */
export type StockCancellation = Object &
  Transaction &
  SecurityTransaction &
  Cancellation & {
    object_type?: 'TX_STOCK_CANCELLATION'
    quantity: Numeric
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    balance_security_id?: unknown
    reason_text?: unknown
  }
/**
 * Object schema describing the cancellation of a warrant security. Specifies the quantity canceled, reason for cancellation, and optionally a balance_security_id for tracking remaining shares. Used to reduce or eliminate a previously issued warrant.
 */
export type WarrantCancellation = Object &
  Transaction &
  SecurityTransaction &
  Cancellation & {
    object_type?: 'TX_WARRANT_CANCELLATION'
    quantity: Numeric
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    balance_security_id?: unknown
    reason_text?: unknown
  }
/**
 * Records the conversion of an existing stock security into one or more new securities, specifying the quantity converted and resulting security identifiers.
 */
export type ConvertibleConversion = Object &
  Transaction &
  SecurityTransaction &
  Conversion & {
    object_type?: 'TX_CONVERTIBLE_CONVERSION'
    /**
     * Reason for the conversion
     */
    reason_text: string
    quantity_converted?: Numeric
    /**
     * Identifier for the convertible that holds the remainder balance (for partial conversions)
     */
    balance_security_id?: string
    /**
     * What is the id of the convertible's conversion trigger that resulted in this conversion
     */
    trigger_id: string
    capitalization_definition?: CapitalizationDefinition
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    resulting_security_ids?: unknown
  }
/**
 * Identifier for the security (or securities) that resulted from the conversion
 */
export type SecurityConversionResultingSecurityIDArray = string[]
/**
 * Records the conversion of an existing stock security into one or more new securities, specifying the quantity converted and resulting security identifiers.
 */
export type StockConversion = Object &
  Transaction &
  SecurityTransaction &
  Conversion & {
    object_type?: 'TX_STOCK_CONVERSION'
    /**
     * Identifier for the security that holds the remainder balance (for partial conversions)
     */
    balance_security_id?: string
    quantity_converted: Numeric
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    resulting_security_ids?: unknown
  }
/**
 * Object describing equity compensation exercise transaction
 */
export type EquityCompensationExercise = Object &
  Transaction &
  SecurityTransaction &
  Exercise & {
    /**
     * This is done to avoid a breaking change as we work towards a bigger restructure of the equity types in v2.0.0. `TX_PLAN_SECURITY_EXERCISE` will be deprecated in v2.0.0
     */
    object_type?:
      'TX_PLAN_SECURITY_EXERCISE' | 'TX_EQUITY_COMPENSATION_EXERCISE'
    quantity: Numeric
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    consideration_text?: unknown
    resulting_security_ids?: unknown
  }
/**
 * Identifier for the security (or securities) that resulted from the exercise
 */
export type SecurityExerciseResultingSecurityIDArray = string[]
/**
 * Object schema describing a warrant exercise transaction. Captures the trigger that caused the exercise, the resulting security IDs, and optional consideration text. Used to convert warrant rights into actual equity holdings.
 */
export type WarrantExercise = Object &
  Transaction &
  SecurityTransaction &
  Exercise & {
    object_type?: 'TX_WARRANT_EXERCISE'
    /**
     * What is the id of the warrant's exercise trigger that resulted in this exercise
     */
    trigger_id: string
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    consideration_text?: unknown
    resulting_security_ids?: unknown
  }
/**
 * Object describing convertible instrument issuance transaction by the issuer and held by a stakeholder
 */
export type ConvertibleIssuance = Object &
  Transaction &
  SecurityTransaction &
  Issuance & {
    object_type?: 'TX_CONVERTIBLE_ISSUANCE'
    investment_amount: Monetary
    convertible_type: ConvertibleType
    conversion_triggers: ConvertibleConversionTriggerArray
    pro_rata?: Numeric
    /**
     * If different convertible instruments have seniorty over one another, use this value to build a seniority stack, with 1 being highest seniority and equal seniority values assumed to be equal priority
     */
    seniority: number
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    custom_id?: unknown
    stakeholder_id?: unknown
    board_approval_date?: unknown
    stockholder_approval_date?: unknown
    consideration_text?: unknown
    security_law_exemptions?: unknown
  }
/**
 * List of security law exemptions (and applicable jurisdictions) for this security
 */
export type SecurityIssuanceSecurityExemptionArray = SecurityExemption[]
/**
 * Enumeration of convertible instrument types
 */
export type ConvertibleType = 'NOTE' | 'SAFE' | 'CONVERTIBLE_SECURITY'
/**
 * In event the convertible can convert due to trigger events (e.g. Maturity, Next Qualified Financing, Change of Control, at Election of Holder), what are the terms?
 *
 * @minItems 1
 */
export type ConvertibleConversionTriggerArray = [
  (
    | AutomaticConversionOnConditionTrigger
    | AutomaticConversionOnDateTrigger
    | ElectiveConversionAtWillTrigger
    | ElectiveConversionInDateRangeTrigger
    | ElectiveConversionOnConditionTrigger
    | UnspecifiedConversionTrigger
  ),
  ...(
    | AutomaticConversionOnConditionTrigger
    | AutomaticConversionOnDateTrigger
    | ElectiveConversionAtWillTrigger
    | ElectiveConversionInDateRangeTrigger
    | ElectiveConversionOnConditionTrigger
    | UnspecifiedConversionTrigger
  )[],
]
/**
 * Type representation of automatic trigger on a tive or condition.
 */
export type AutomaticConversionOnConditionTrigger = ConversionTrigger & {
  /**
   * Legal language describing what conditions must be satisfied for the conversion to take place (ideally, this should be excerpted from the instrument where possible)
   */
  trigger_condition: string
  trigger_id: unknown
  nickname?: unknown
  trigger_description?: unknown
  type: 'AUTOMATIC_ON_CONDITION'
  conversion_right: unknown
}
/**
 * Enumeration of types of triggers common to various legal rights - e.g. does the satisfaction of a condition trigger an automatic conversion or merely a right to convert? If `UNSPECIFIED`, the system of record cannot represent this data in a structured form.
 */
export type ConversionTriggerType =
  | 'AUTOMATIC_ON_CONDITION'
  | 'AUTOMATIC_ON_DATE'
  | 'ELECTIVE_IN_RANGE'
  | 'ELECTIVE_ON_CONDITION'
  | 'ELECTIVE_AT_WILL'
  | 'UNSPECIFIED'
/**
 * Type representation of a conversion right from a convertible into another non-plan security
 */
export type ConvertibleConversionRight = ConversionRight & {
  type?: 'CONVERTIBLE_CONVERSION_RIGHT'
  conversion_mechanism:
    | SAFEConversionMechanism
    | NoteConversionMechanism
    | CustomConversionMechanism
    | PercentCapitalizationConversionMechanism
    | FixedAmountConversionMechanism
  converts_to_future_round?: unknown
  converts_to_stock_class_id?: unknown
}
/**
 * Type representation of a conversion right from a convertible into another non-plan security
 */
export type WarrantConversionRight = ConversionRight & {
  type?: 'WARRANT_CONVERSION_RIGHT'
  /**
   * What conversion mechanism applies to calculate the number of resulting stock class shares?
   */
  conversion_mechanism:
    | CustomConversionMechanism
    | PercentCapitalizationConversionMechanism
    | FixedAmountConversionMechanism
    | ValuationBasedConversionMechanism
    | SharePriceBasedConversionMechanism
  converts_to_future_round?: unknown
  converts_to_stock_class_id?: unknown
}
/**
 * Type representation of an automatic trigger on a date.
 */
export type AutomaticConversionOnDateTrigger = ConversionTrigger & {
  trigger_date: Date
  trigger_id: unknown
  nickname?: unknown
  trigger_description?: unknown
  type: 'AUTOMATIC_ON_DATE'
  conversion_right: unknown
}
/**
 * Type representation of elective trigger valid at will (so long as instrument is valid and outstanding).
 */
export type ElectiveConversionAtWillTrigger = ConversionTrigger & {
  trigger_id: unknown
  nickname?: unknown
  trigger_description?: unknown
  type: 'ELECTIVE_AT_WILL'
  conversion_right: unknown
}
/**
 * Type representation of elective trigger valid on or after start_date and until or before end_date.
 */
export type ElectiveConversionInDateRangeTrigger = ConversionTrigger & {
  trigger_id: unknown
  type: 'ELECTIVE_IN_RANGE'
  start_date: Date
  end_date: Date
  nickname?: unknown
  trigger_description?: unknown
  conversion_right: unknown
}
/**
 * Type representation of elective trigger on fulfillment of a condition.
 */
export type ElectiveConversionOnConditionTrigger = ConversionTrigger & {
  /**
   * Legal language describing what conditions must be satisfied for the conversion to take place (ideally, this should be excerpted from the instrument where possible)
   */
  trigger_condition: string
  trigger_id: unknown
  nickname?: unknown
  trigger_description?: unknown
  type: 'ELECTIVE_ON_CONDITION'
  conversion_right: unknown
}
/**
 * Use this where no structured data is available regarding what triggers the conversion of a given security.
 */
export type UnspecifiedConversionTrigger = ConversionTrigger & {
  trigger_id: unknown
  nickname?: unknown
  trigger_description?: unknown
  type: 'UNSPECIFIED'
  conversion_right: unknown
}
/**
 * Version dispatcher for the equity-compensation issuance transaction. The stable public `$id` accepts either the current shape (v1, which references vesting via `vesting_terms_id`) or the forward-looking shape (v2, which references a v2 vesting template via `vesting_template_id` and carries the per-grant `vesting_start_date`) during the transition window.
 */
export type EquityCompensationIssuance =
  | ObjectEquityCompensationIssuanceTransactionV1
  | ObjectEquityCompensationIssuanceTransactionV2
/**
 * Object describing securities issuance transaction by the issuer and held by a stakeholder as a form of compensation (as noted elsewhere, RSAs are not included here intentionally and should be modelled using Stock Issuances).
 */
export type ObjectEquityCompensationIssuanceTransactionV1 = Object &
  Transaction &
  SecurityTransaction &
  Issuance &
  (
    | {
        compensation_type?: 'OPTION'
      }
    | {
        compensation_type?: 'OPTION_NSO'
      }
    | {
        compensation_type?: 'OPTION_ISO'
      }
    | {
        compensation_type?: 'RSU'
      }
    | {
        compensation_type?: 'CSAR'
      }
    | {
        compensation_type?: 'SSAR'
      }
  ) & {
    /**
     * This is done to avoid a breaking change as we work towards a bigger restructure of the equity types in v2.0.0. `TX_PLAN_SECURITY_ISSUANCE` will be deprecated in v2.0.0
     */
    object_type?:
      'TX_PLAN_SECURITY_ISSUANCE' | 'TX_EQUITY_COMPENSATION_ISSUANCE'
    /**
     * If the equity compensation was issued from a plan (don't forget, plan-less options are a thing), what is the plan id.
     */
    stock_plan_id?: string
    /**
     * The stock class options will exercise into. Especially important for plan-less options and any issuances from a plan that supports multiple share classes.
     */
    stock_class_id?: string
    compensation_type: CompensationType
    option_grant_type?: OptionType
    quantity: Numeric
    exercise_price?: Monetary
    base_price?: Monetary
    /**
     * Is this Equity Compensation exercisable prior to completion of vesting? If so, it's assumed the vesting schedule will remain in effect but, instead of vesting a right to exercise, it becomes the schedule determining when a right to repurchase the resulting stock lapses.
     */
    early_exercisable?: boolean
    /**
     * Identifier of the VestingTerms to which this security is subject. If neither `vesting_terms_id` or `vestings` are present then the security is fully vested on issuance.
     */
    vesting_terms_id?: string
    vestings?: EquityCompensationIssuanceVestingsArray
    /**
     * Expiration date of the plan security
     */
    expiration_date: null | Date
    termination_exercise_windows: PlanSecurityTerminationWindowArray
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    custom_id?: unknown
    stakeholder_id?: unknown
    board_approval_date?: unknown
    stockholder_approval_date?: unknown
    consideration_text?: unknown
    security_law_exemptions?: unknown
  }
/**
 * Enumeration of equity compensation types (there are some things around the margins like RSAs that don't currently fit under the EquityCompensation umbrella but might arguably fall under this. If you want to create an RSA, create a stock issuance with vesting - you can link it to a plan as well, if you want).
 *
 * **The enums stand for:**
 * 1. OPTION_ISO (qualified)
 * 2. OPTION_NSO (non-qualified)
 * 3. OPTION (not NSO or ISO)
 * 4. RSU (restricted share units)
 * 5. CSAR(cash-settled stock appreciation rights)
 * 6. SSAR(stock-settled stock appreciation rights)
 */
export type CompensationType =
  'OPTION_NSO' | 'OPTION_ISO' | 'OPTION' | 'RSU' | 'CSAR' | 'SSAR'
/**
 * Enumeration of option types
 */
export type OptionType = 'NSO' | 'ISO' | 'INTL'
/**
 * List of exact vesting dates and amounts for this security. When `vestings` array is present then `vesting_terms_id` may be ignored.
 *
 * @minItems 1
 */
export type EquityCompensationIssuanceVestingsArray = [Vesting, ...Vesting[]]
/**
 * Enumeration of termination window types
 */
export type TerminationWindowType =
  | 'VOLUNTARY_OTHER'
  | 'VOLUNTARY_GOOD_CAUSE'
  | 'VOLUNTARY_RETIREMENT'
  | 'INVOLUNTARY_OTHER'
  | 'INVOLUNTARY_DEATH'
  | 'INVOLUNTARY_DISABILITY'
  | 'INVOLUNTARY_WITH_CAUSE'
/**
 * Enumeration of time period types
 */
export type PeriodType = 'DAYS' | 'MONTHS' | 'YEARS'
/**
 * Exercise periods applicable to plan security after a termination for a given, enumerated reason
 */
export type PlanSecurityTerminationWindowArray = TerminationWindow[]
/**
 * Forward-looking equity-compensation issuance. Field-for-field equivalent to v1 except that the DAG-based `vesting_terms_id` is replaced with `vesting_template_id` (refs a v2 vesting template) and the per-grant vesting commencement date is carried here as `vesting_start_date` (absorbing the role of the now-planned-for-deprecation vesting-start transaction). Self-contained (no `allOf` inheritance) per the version-shape convention.
 */
export type ObjectEquityCompensationIssuanceTransactionV2 = (
  | {
      compensation_type?: 'OPTION'
    }
  | {
      compensation_type?: 'OPTION_NSO'
    }
  | {
      compensation_type?: 'OPTION_ISO'
    }
  | {
      compensation_type?: 'RSU'
    }
  | {
      compensation_type?: 'CSAR'
    }
  | {
      compensation_type?: 'SSAR'
    }
) & {
  /**
   * Identifier for this transaction.
   */
  id: string
  /**
   * Unstructured text comments related to and stored for the object.
   */
  comments?: string[]
  /**
   * This is done to avoid a breaking change as we work towards a bigger restructure of the equity types in v2.0.0. `TX_PLAN_SECURITY_ISSUANCE` will be deprecated in v2.0.0
   */
  object_type: 'TX_PLAN_SECURITY_ISSUANCE' | 'TX_EQUITY_COMPENSATION_ISSUANCE'
  date: Date
  /**
   * Identifier for the security created by this issuance. Other transactions (vesting event, exercise, cancellation, etc.) reference this id.
   */
  security_id: string
  /**
   * Human-readable identifier for the security (e.g. 'CN-1').
   */
  custom_id: string
  /**
   * Identifier of the stakeholder holding legal title to the security.
   */
  stakeholder_id: string
  board_approval_date?: Date
  stockholder_approval_date?: Date
  /**
   * Unstructured text description of consideration provided in exchange for the issuance.
   */
  consideration_text?: string
  /**
   * Security law exemptions (and applicable jurisdictions) for this security.
   */
  security_law_exemptions: SecurityExemption[]
  /**
   * If the security was issued from a stock plan, the plan's id. Plan-less options are valid and omit this field.
   */
  stock_plan_id?: string
  /**
   * The stock class the security exercises/settles into. Important for plan-less options and plans that support multiple share classes.
   */
  stock_class_id?: string
  compensation_type: CompensationType
  option_grant_type?: OptionType
  quantity: Numeric
  exercise_price?: Monetary
  base_price?: Monetary
  /**
   * If true, the security is exercisable prior to completion of vesting; the schedule then governs a right-of-repurchase lapse rather than the right-to-exercise.
   */
  early_exercisable?: boolean
  vesting_start_date?: Date
  /**
   * Identifier of the v2 vesting template the security is subject to. If neither `vesting_template_id` nor `vestings` is present, the security is fully vested at issuance. The template's statements anchor to `vesting_start_date` (carried on this same transaction); a statement may additionally carry an `event_condition` whose firing is recorded by a v2 vesting-event transaction.
   */
  vesting_template_id?: string
  vestings?: EquityCompensationIssuanceVestingsArray1
  /**
   * Expiration date of the security, or null if it does not expire.
   */
  expiration_date: null | Date
  termination_exercise_windows: PlanSecurityTerminationWindowArray1
}
/**
 * Optional materialized projection of exact vesting dates and amounts. A grant may be described by the declarative template (`vesting_template_id`), by this imperative event list, or by both; when both are present an external tool confirms they agree.
 *
 * @minItems 1
 */
export type EquityCompensationIssuanceVestingsArray1 = [Vesting, ...Vesting[]]
/**
 * Exercise periods applicable after a termination, by reason.
 */
export type PlanSecurityTerminationWindowArray1 = TerminationWindow[]
/**
 * Describes the issuance of stock, including the date, quantity, per-share issuance price, and related security.
 */
export type StockIssuance = Object &
  Transaction &
  SecurityTransaction &
  Issuance & {
    object_type?: 'TX_STOCK_ISSUANCE'
    /**
     * Identifier of the stock class for this stock issuance
     */
    stock_class_id: string
    /**
     * Identifier of StockPlan the Stock was issued from (in the case of RSAs or Stock issued from a plan).
     */
    stock_plan_id?: string
    /**
     * Range(s) of the specific share numbers included in this issuance. This is different from a certificate number you might include in the `custom_id` field or the `security_id` created in this issuance. This field should be used where, for whatever reason, shares are not fungible and you must track, with each issuance, *which* specific share numbers are included in the issuance - e.g. share numbers 1 - 100 and 250-300.
     */
    share_numbers_issued?: ShareNumberRange[]
    share_price: Monetary
    quantity: Numeric
    /**
     * Identifier of the VestingTerms to which this security is subject. If neither `vesting_terms_id` or `vestings` are present then the security is fully vested on issuance.
     */
    vesting_terms_id?: string
    vestings?: StockIssuanceVestingsArray
    cost_basis?: Monetary
    stock_legend_ids: StockIssuanceStockLegendIDArray
    issuance_type?: StockIssuanceType
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    custom_id?: unknown
    stakeholder_id?: unknown
    board_approval_date?: unknown
    stockholder_approval_date?: unknown
    consideration_text?: unknown
    security_law_exemptions?: unknown
  }
/**
 * List of exact vesting dates and amounts for this security. When `vestings` array is present then `vesting_terms_id` may be ignored.
 *
 * @minItems 1
 */
export type StockIssuanceVestingsArray = [Vesting, ...Vesting[]]
/**
 * List of stock legend ids that apply to this stock
 */
export type StockIssuanceStockLegendIDArray = string[]
/**
 * Enumeration of issuance types where we want to draw attention to some unique aspect of a stock issuance (e.g. is it an RSA)
 */
export type StockIssuanceType = 'RSA' | 'FOUNDERS_STOCK'
/**
 * Object describing warrant issuance transaction by the issuer and held by a stakeholder
 */
export type WarrantIssuance = Object &
  Transaction &
  SecurityTransaction &
  Issuance & {
    object_type?: 'TX_WARRANT_ISSUANCE'
    quantity?: Numeric
    exercise_price?: Monetary
    purchase_price: Monetary
    exercise_triggers: WarrantIssuanceExerciseTriggerArray
    warrant_expiration_date?: Date
    /**
     * Identifier of the VestingTerms to which this security is subject. If neither `vesting_terms_id` or `vestings` are present then the security is fully vested on issuance.
     */
    vesting_terms_id?: string
    vestings?: WarrantIssuanceVestingsArray
    quantity_source?: QuantitySourceType
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    custom_id?: unknown
    stakeholder_id?: unknown
    board_approval_date?: unknown
    stockholder_approval_date?: unknown
    consideration_text?: unknown
    security_law_exemptions?: unknown
  }
/**
 * In event the Warrant can convert due to trigger events (e.g. Maturity, Next Qualified Financing, Change of Control, at Election of Holder), what are the terms?
 */
export type WarrantIssuanceExerciseTriggerArray = (
  | AutomaticConversionOnConditionTrigger
  | AutomaticConversionOnDateTrigger
  | ElectiveConversionAtWillTrigger
  | ElectiveConversionInDateRangeTrigger
  | ElectiveConversionOnConditionTrigger
  | UnspecifiedConversionTrigger
)[]
/**
 * List of exact vesting dates and amounts for this security. When `vestings` array is present then `vesting_terms_id` may be ignored.
 *
 * @minItems 1
 */
export type WarrantIssuanceVestingsArray = [Vesting, ...Vesting[]]
/**
 * Enumeration of quantity source types describing where a quantity value came from
 */
export type QuantitySourceType =
  | 'HUMAN_ESTIMATED'
  | 'MACHINE_ESTIMATED'
  | 'UNSPECIFIED'
  | 'INSTRUMENT_FIXED'
  | 'INSTRUMENT_MAX'
  | 'INSTRUMENT_MIN'
/**
 * Describes a stock reissuance transaction, including date, quantity, per-share reissuance price, and related security.
 */
export type StockReissuance = Object &
  Transaction &
  SecurityTransaction &
  Reissuance & {
    object_type?: 'TX_STOCK_REISSUANCE'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    resulting_security_ids?: unknown
    split_transaction_id?: unknown
    reason_text?: unknown
  }
/**
 * Identifier of the new security (or securities) issuance resulting from a reissuance
 */
export type SecurityReissuanceResultingSecurityIDArray = string[]
/**
 * When stock is reissued as a result of a stock split, this field contains id of the respective stock class split transaction. It is not set otherwise.
 */
export type IdOfStockClassSplitTransaction = string
/**
 * Free-form human-readable reason for stock reissuance
 */
export type ReasonForStockReissuance = string
/**
 * Describes a stock consolidation, where multiple shares are combined into a single share, with an optional ratio of shares to be consolidated.
 */
export type StockConsolidation = Object &
  Transaction &
  Consolidation & {
    object_type?: 'TX_STOCK_CONSOLIDATION'
    id?: unknown
    comments?: unknown
    security_ids?: unknown
    date?: unknown
    resulting_security_id?: unknown
    reason_text?: unknown
  }
/**
 * Array of identifiers for the security (or securities) being consolidation as a result of the transaction
 *
 * @minItems 1
 */
export type ConsolidationSecurityIDsArray = [string, ...string[]]
/**
 * Free-form human-readable reason for stock consolidation
 */
export type ReasonForStockConsolidation = string
/**
 * Object describing the repurchase of a stock security, including date, quantity, per-share repurchase price, and related security.
 */
export type StockRepurchase = Object &
  Transaction &
  SecurityTransaction &
  Repurchase & {
    object_type?: 'TX_STOCK_REPURCHASE'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    price?: unknown
    quantity?: unknown
    consideration_text?: unknown
    balance_security_id?: unknown
  }
/**
 * Object describing equity compensation security release transaction
 */
export type EquityCompensationRelease = Object &
  Transaction &
  SecurityTransaction &
  Release & {
    /**
     * This is done to avoid a breaking change as we work towards a bigger restructure of the equity types in v2.0.0. `TX_PLAN_SECURITY_RELEASE` will be deprecated in v2.0.0
     */
    object_type?: 'TX_PLAN_SECURITY_RELEASE' | 'TX_EQUITY_COMPENSATION_RELEASE'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    settlement_date?: unknown
    release_price?: unknown
    quantity?: unknown
    consideration_text?: unknown
    resulting_security_ids?: unknown
  }
/**
 * Identifier of the new security (or securities) issuance resulting from a release transaction
 */
export type SecurityReleaseResultingSecurityIDArray = string[]
/**
 * Describes the retraction (i.e. cancellation or withdrawal) of a convertible security, including the date, the reason, and the security being retracted.
 */
export type ConvertibleRetraction = Object &
  Transaction &
  SecurityTransaction &
  Retraction & {
    object_type?: 'TX_CONVERTIBLE_RETRACTION'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    reason_text?: unknown
  }
/**
 * Object describing a retraction of equity compensation
 */
export type EquityCompensationRetraction = Object &
  Transaction &
  SecurityTransaction &
  Retraction & {
    /**
     * This is done to avoid a breaking change as we work towards a bigger restructure of the equity types in v2.0.0. `TX_PLAN_SECURITY_RETRACTION` will be deprecated in v2.0.0
     */
    object_type?:
      'TX_PLAN_SECURITY_RETRACTION' | 'TX_EQUITY_COMPENSATION_RETRACTION'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    reason_text?: unknown
  }
/**
 * Object schema describing the retraction (i.e., nullification or undoing) of a stock security, including date, reason, and reference to the affected security.
 */
export type StockRetraction = Object &
  Transaction &
  SecurityTransaction &
  Retraction & {
    object_type?: 'TX_STOCK_RETRACTION'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    reason_text?: unknown
  }
/**
 * Object schema describing the retraction of a warrant. Records the transaction date, associated security, and reason for the retraction. Used to remove or void warrant securities from the cap table.
 */
export type WarrantRetraction = Object &
  Transaction &
  SecurityTransaction &
  Retraction & {
    object_type?: 'TX_WARRANT_RETRACTION'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    reason_text?: unknown
  }
/**
 * Describes the return of cancelled shares to a specific stock plan pool, including the quantity returned, the stock plan and security involved, and the reason for the return.
 */
export type StockPlanReturnToPool = Object &
  Transaction &
  SecurityTransaction &
  StockPlanTransaction &
  ReturnToPool & {
    object_type?: 'TX_STOCK_PLAN_RETURN_TO_POOL'
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    quantity?: unknown
    reason_text?: unknown
    stock_plan_id?: unknown
  }
/**
 * Records a stock split event, specifying the split ratio and resulting security IDs.
 */
export type StockClassSplit = Object &
  Transaction &
  StockClassTransaction & {
    object_type?: 'TX_STOCK_CLASS_SPLIT'
    id?: unknown
    comments?: unknown
    date?: unknown
    stock_class_id?: unknown
    split_ratio: Ratio
  }
/**
 * Records a change in the conversion ratio adjustment of a stock class (typically due to anti-dilution protection / repricing due to a down-round) by specifying a new RATIO_CONVERSION mechanism, with updated price, ratio, and rounding method. The actual determination of the new conversion ratio / conversion price is calculated outside of OCF, so the specific mechanism - e.g. broad-based weighted-average anti-dilution protection vs. full ratchet anti-dilution protection.
 */
export type StockClassConversionRatioAdjustment = Object &
  Transaction &
  StockClassTransaction & {
    object_type?: 'TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT'
    id?: unknown
    comments?: unknown
    date?: unknown
    stock_class_id?: unknown
    new_ratio_conversion_mechanism: RatioConversionMechanism
  }
/**
 * Records a change in the authorized shares for a stock class, specifying the new authorized share amount and referencing the stock class affected.
 */
export type StockClassAuthorizedSharesAdjustment = Object &
  Transaction &
  StockClassTransaction & {
    object_type?: 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT'
    id?: unknown
    comments?: unknown
    date?: unknown
    stock_class_id?: unknown
    new_shares_authorized: Numeric
    board_approval_date?: Date
    stockholder_approval_date?: Date
  }
/**
 * Records the transfer or sale of a convertible security, specifying the amount exchanged, the resulting new securities, and the original security ID. Supports tracking partial transfers and associated monetary consideration.
 */
export type ConvertibleTransfer = Object &
  Transaction &
  SecurityTransaction &
  Transfer & {
    object_type?: 'TX_CONVERTIBLE_TRANSFER'
    amount: Monetary
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    consideration_text?: unknown
    balance_security_id?: unknown
    resulting_security_ids?: unknown
  }
/**
 * Array of identifiers for new security (or securities) created as a result of the transaction
 *
 * @minItems 1
 */
export type SecurityTransferResultingSecurityIDArray = [string, ...string[]]
/**
 * Object describing a transfer of equity compensation
 */
export type EquityCompensationTransfer = Object &
  Transaction &
  SecurityTransaction &
  Transfer & {
    /**
     * This is done to avoid a breaking change as we work towards a bigger restructure of the equity types in v2.0.0. `TX_PLAN_SECURITY_TRANSFER` will be deprecated in v2.0.0
     */
    object_type?:
      'TX_PLAN_SECURITY_TRANSFER' | 'TX_EQUITY_COMPENSATION_TRANSFER'
    quantity: Numeric
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    consideration_text?: unknown
    balance_security_id?: unknown
    resulting_security_ids?: unknown
  }
/**
 * Object schema describing a stock transfer or secondary sale transaction, resulting in one or more new securities.
 */
export type StockTransfer = Object &
  Transaction &
  SecurityTransaction &
  Transfer & {
    object_type?: 'TX_STOCK_TRANSFER'
    quantity: Numeric
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    consideration_text?: unknown
    balance_security_id?: unknown
    resulting_security_ids?: unknown
  }
/**
 * Object schema describing the transfer or secondary sale of a warrant. Captures quantity transferred, resulting security IDs, balance security (if partial), and optional consideration text. Used to track changes in ownership of warrant instruments.
 */
export type WarrantTransfer = Object &
  Transaction &
  SecurityTransaction &
  Transfer & {
    object_type?: 'TX_WARRANT_TRANSFER'
    quantity: Numeric
    id?: unknown
    comments?: unknown
    security_id?: unknown
    date?: unknown
    consideration_text?: unknown
    balance_security_id?: unknown
    resulting_security_ids?: unknown
  }
/**
 * Object schema describing a vesting acceleration transaction, where additional shares vest earlier than planned under the security’s vesting terms.
 */
export type VestingAcceleration = Object &
  Transaction &
  SecurityTransaction & {
    object_type?: 'TX_VESTING_ACCELERATION'
    quantity: Numeric
    /**
     * Reason for the acceleration; unstructured text
     */
    reason_text: string
    id?: unknown
    comments?: unknown
    date?: unknown
    security_id?: unknown
  }
/**
 * Version dispatcher for the vesting-start transaction. Its single shape (v1) is marked `planned_deprecation`: still fully supported in the current/stable surface, but the vesting commencement date it carried moves onto the issuance (`EquityCompensationIssuance.vesting_start_date`) in the shape OCF is moving toward, so this transaction is omitted from the `unstable` preview.
 */
export type VestingStart = ObjectVestingStartTransactionV1
/**
 * Object describing the transaction of vesting schedule start / commencement associated with a security
 */
export type ObjectVestingStartTransactionV1 = Object &
  Transaction &
  SecurityTransaction & {
    object_type?: 'TX_VESTING_START'
    /**
     * Reference to the `id` of a VestingCondition in this security's VestingTerms. This condition should have a trigger type of `VESTING_START_DATE`.
     */
    vesting_condition_id: string
    id?: unknown
    comments?: unknown
    date?: unknown
    security_id?: unknown
  }
/**
 * Version dispatcher for the vesting-event transaction. The stable public `$id` accepts either the current DAG-condition shape (v1) or the forward-looking named-event shape (v2) during the transition window.
 */
export type VestingEvent =
  ObjectVestingEventTransactionV1 | ObjectVestingEventTransactionV2
/**
 * Object describing the transaction of an non-schedule-driven vesting event associated with a security
 */
export type ObjectVestingEventTransactionV1 = Object &
  Transaction &
  SecurityTransaction & {
    object_type?: 'TX_VESTING_EVENT'
    /**
     * Reference to the `id` of a VestingCondition in this security's VestingTerms. This condition should have a trigger type of `VESTING_EVENT`.
     */
    vesting_condition_id: string
    id?: unknown
    comments?: unknown
    date?: unknown
    security_id?: unknown
  }
/**
 * Describes an adjustment to a stock plan pool, including the quantity added or removed, the stock plan and security involved, and the reason for the adjustment.
 */
export type StockPlanPoolAdjustment = Object &
  Transaction &
  StockPlanTransaction & {
    object_type?: 'TX_STOCK_PLAN_POOL_ADJUSTMENT'
    id?: unknown
    comments?: unknown
    date?: unknown
    stock_plan_id?: unknown
    board_approval_date?: Date
    stockholder_approval_date?: Date
    shares_reserved: Numeric
  }
/**
 * Object describing an event to change the number of authorized shares at the issuer level.
 */
export type IssuerAuthorizedSharesAdjustment = Object &
  Transaction &
  IssuerTransaction & {
    object_type?: 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT'
    id?: unknown
    comments?: unknown
    date?: unknown
    issuer_id?: unknown
    new_shares_authorized: Numeric
    board_approval_date?: Date
    stockholder_approval_date?: Date
  }
/**
 * Object describing an event that adjusts the exercise price of existing equity compensation, typically done when the current share price falls significantly below the set exercise price, rendering an option underwater.
 */
export type EquityCompensationRepricing = Object &
  Transaction &
  SecurityTransaction & {
    object_type?: 'TX_EQUITY_COMPENSATION_REPRICING'
    id?: unknown
    comments?: unknown
    date?: unknown
    security_id?: unknown
    new_exercise_price: Monetary
  }
/**
 * Object describing a change event for the relationship(s) between the stakeholder and the issuer
 */
export type StakeholderRelationshipChangeEvent = Object &
  Transaction &
  StakeholderChangeEvent & {
    [k: string]: unknown | undefined
  } & {
    object_type?: 'CE_STAKEHOLDER_RELATIONSHIP'
    relationship_started?: StakeholderRelationshipType
    relationship_ended?: StakeholderRelationshipType
    id?: unknown
    comments?: unknown
    date?: unknown
    stakeholder_id?: unknown
  }
/**
 * Object describing a change event for the activity status of this stakeholder
 */
export type StakeholderStatusChangeEvent = Object &
  Transaction &
  StakeholderChangeEvent & {
    object_type?: 'CE_STAKEHOLDER_STATUS'
    new_status: StakeholderStatusType
    id?: unknown
    comments?: unknown
    date?: unknown
    stakeholder_id?: unknown
  }
/**
 * JSON file schema defining a list of valuation objects used in cap tables. Each object includes effective date, stock class ID, valuation type, and price per share, among other fields.
 */
export type ValuationsFile = File & {
  /**
   * List of OCF valuation objects
   */
  items: Valuation[]
  file_type: 'OCF_VALUATIONS_FILE'
}
/**
 * Object describing a valuation used in the cap table
 */
export type Valuation = Object & {
  object_type?: 'VALUATION'
  /**
   * Entity which provided the valuation
   */
  provider?: string
  board_approval_date?: Date
  stockholder_approval_date?: Date
  price_per_share: Monetary
  effective_date: Date
  /**
   * Identifier of the stock class for this valuation
   */
  stock_class_id: string
  valuation_type: ValuationType
  id?: unknown
  comments?: unknown
}
/**
 * Enumeration of valuation types
 */
export type ValuationType = '409A'
/**
 * JSON file schema defining a list of vesting term objects. Each object includes a vesting schedule name, allocation type, and a graph of vesting conditions with fixed or proportional tranches triggered by dates, events, or relative timing. Enables detailed modeling of vesting logic, including cliffs, linear schedules, and custom triggers.
 */
export type VestingTermsFile = File & {
  /**
   * List of OCF vesting terms objects
   */
  items: VestingTerms[]
  file_type: 'OCF_VESTING_TERMS_FILE'
}
/**
 * Version dispatcher for vesting terms. The stable public `$id` accepts either the current condition-DAG shape (v1) or the forward-looking ordered-statement template shape (v2) during the transition window.
 */
export type VestingTerms = ObjectVestingTermsV1 | ObjectVestingTermsV2
/**
 * Object describing the terms under which a security vests
 */
export type ObjectVestingTermsV1 = Object & {
  object_type?: 'VESTING_TERMS'
  /**
   * Concise name for the vesting schedule
   */
  name: string
  /**
   * Detailed description of the vesting schedule
   */
  description: string
  allocation_type: AllocationType
  /**
   * Conditions and triggers that describe the graph of vesting schedules and events
   *
   * @minItems 1
   */
  vesting_conditions: [VestingCondition, ...VestingCondition[]]
  id?: unknown
  comments?: unknown
}
/**
 * Enumeration of allocation types for vesting terms. Using an example of 18 shares split across 4 tranches, each allocation type results in a different schedule as follows:
 *   1.  Cumulative Rounding (5 - 4 - 5 - 4)
 *   2.  Cumulative Round Down (4 - 5 - 4 - 5)
 *   3.  Front Loaded (5 - 5 - 4 - 4)
 *   4.  Back Loaded (4 - 4 - 5 - 5)
 *   5.  Front Loaded to Single Tranche (6 - 4 - 4 - 4)
 *   6.  Back Loaded to Single Tranche (4 - 4 - 4 - 6)
 *   7.  Fractional (4.5 - 4.5 - 4.5 - 4.5)
 */
export type AllocationType =
  | 'CUMULATIVE_ROUNDING'
  | 'CUMULATIVE_ROUND_DOWN'
  | 'FRONT_LOADED'
  | 'BACK_LOADED'
  | 'FRONT_LOADED_TO_SINGLE_TRANCHE'
  | 'BACK_LOADED_TO_SINGLE_TRANCHE'
  | 'FRACTIONAL'
/**
 * Describes condition / triggers to be satisfied for vesting to occur
 */
export type VestingCondition = {
  /**
   * Reference identifier for this condition
   */
  id: string
  /**
   * Detailed description of the condition
   */
  description?: string
  portion?: VestingConditionPortion
  quantity?: Numeric
  /**
   * Describes how this vesting condition is met, resulting in vesting the specified tranche of shares
   */
  trigger:
    | VestingStartTrigger
    | VestingScheduleAbsoluteTrigger
    | VestingScheduleRelativeTrigger
    | VestingEventTrigger
  /**
   * List of ALL VestingCondition IDs that can trigger after this one. If there are none, use an empty array.
   * Conditions should be in priority order in the array, ordered from the highest priority to the lowest.
   */
  next_condition_ids: string[]
} & (
  | {
      [k: string]: unknown | undefined
    }
  | {
      [k: string]: unknown | undefined
    }
) & {
    /**
     * Reference identifier for this condition
     */
    id: string
    /**
     * Detailed description of the condition
     */
    description?: string
    portion?: VestingConditionPortion
    quantity?: Numeric
    /**
     * Describes how this vesting condition is met, resulting in vesting the specified tranche of shares
     */
    trigger:
      | VestingStartTrigger
      | VestingScheduleAbsoluteTrigger
      | VestingScheduleRelativeTrigger
      | VestingEventTrigger
    /**
     * List of ALL VestingCondition IDs that can trigger after this one. If there are none, use an empty array.
     * Conditions should be in priority order in the array, ordered from the highest priority to the lowest.
     */
    next_condition_ids: string[]
  } & (
    | {
        [k: string]: unknown | undefined
      }
    | {
        [k: string]: unknown | undefined
      }
  )
/**
 * Describes a vesting condition satisfied at the security's vesting commencement date
 */
export type VestingStartTrigger = VestingConditionTrigger & {
  type?: 'VESTING_START_DATE'
}
/**
 * Enumeration of vesting trigger types
 */
export type VestingTriggerType =
  | 'VESTING_START_DATE'
  | 'VESTING_SCHEDULE_ABSOLUTE'
  | 'VESTING_SCHEDULE_RELATIVE'
  | 'VESTING_EVENT'
/**
 * Describes a vesting condition satisfied on an absolute date.
 */
export type VestingScheduleAbsoluteTrigger = VestingConditionTrigger & {
  type?: 'VESTING_SCHEDULE_ABSOLUTE'
  date: Date
}
/**
 * Describes a vesting condition satisfied when a period of time, relative to another vesting condition, has elapsed.
 */
export type VestingScheduleRelativeTrigger = VestingConditionTrigger & {
  type?: 'VESTING_SCHEDULE_RELATIVE'
  /**
   * The span of time that must have elapsed since the condition `relative_to_condition_id` occurred for this condition to trigger. For weeks or "ideal" years (365 days), use `VestingPeriodInDays`. For calendar years use `VestingPeriodInMonths`.
   */
  period: VestingPeriodInDays | VestingPeriodInMonths
  /**
   * Reference to the vesting condition ID to which the `period` is relative
   */
  relative_to_condition_id: string
}
/**
 * Describes a period of time expressed in days (e.g. 365 days) for use in Vesting Terms
 */
export type VestingPeriodInDays = VestingPeriod & {
  length?: unknown
  type?: 'DAYS'
  occurrences?: unknown
  cliff_installment?: unknown
}
/**
 * Describes a period of time expressed in months (e.g. 3 months) for use in Vesting Terms.
 */
export type VestingPeriodInMonths = VestingPeriod & {
  length?: unknown
  type?: 'MONTHS'
  occurrences?: unknown
  day_of_month: VestingDayOfMonth
  cliff_installment?: unknown
}
/**
 * Enumeration representing a vesting "day of month". Since not all months have 29, 30, or 31 days, this enum requires those values to also specify an overflow behavior.
 *  - `01` - `28` : Day 1, 2... 28 of the month; e.g. `03` means vesting occurs on the 3rd of the month.
 *  - `29_OR_LAST_DAY_OF_MONTH` - `31_OR_LAST_DAY_OF_MONTH` : Day 29, 30, or 31 of the month, defaulting to the last day of the month for shorter months; e.g. `31_OR_LAST_DAY_OF_MONTH` means monthly vesting occurs on Jan 31, Feb 28/29, Mar 31, Apr 30, etc.
 *  - `VESTING_START_DAY_OR_LAST_DAY_OF_MONTH` vests on the same day of month as the day of the `VESTING_START` condition; e.g. if vesting commences on Jan 15 then any vesting will accrue on the 15th of future vesting months. If vesting commencement occurs on days 29-31, this has the same behavior as the other `*_LAST_DAY_OF_MONTH` values.
 */
export type VestingDayOfMonth =
  | '01'
  | '02'
  | '03'
  | '04'
  | '05'
  | '06'
  | '07'
  | '08'
  | '09'
  | '10'
  | '11'
  | '12'
  | '13'
  | '14'
  | '15'
  | '16'
  | '17'
  | '18'
  | '19'
  | '20'
  | '21'
  | '22'
  | '23'
  | '24'
  | '25'
  | '26'
  | '27'
  | '28'
  | '29_OR_LAST_DAY_OF_MONTH'
  | '30_OR_LAST_DAY_OF_MONTH'
  | '31_OR_LAST_DAY_OF_MONTH'
  | 'VESTING_START_DAY_OR_LAST_DAY_OF_MONTH'
/**
 * Describes a vesting condition satisfied when a particular unscheduled event occurs
 */
export type VestingEventTrigger = VestingConditionTrigger & {
  type?: 'VESTING_EVENT'
}
/**
 * Enumeration representing a vesting "day of month". The v2 successor to the 32-value `VestingDayOfMonth` enum in v1.
 *  - `VESTING_START_DAY` vests on the same day of the month as the `vesting_start_date`, clamping down to the last day of the month in months that are too short; e.g. a Jan 31 start accrues on Feb 28/29, Mar 31, Apr 30, etc. (default).
 *  - `FIRST_DAY_OF_MONTH` always vests on the 1st of the month.
 *  - `LAST_DAY_OF_MONTH` always vests on the calendar last day of the month (28/29/30/31).
 *  - `VESTING_START_DAY_MINUS_ONE` vests one calendar day before `VESTING_START_DAY`. The start-day anchor is clamped first, then a single day is subtracted; e.g. a Jan 31 start accrues on Feb 27/28, Mar 30, Apr 29.
 */
export type VestingDayOfMonthPolicy =
  | 'VESTING_START_DAY'
  | 'FIRST_DAY_OF_MONTH'
  | 'LAST_DAY_OF_MONTH'
  | 'VESTING_START_DAY_MINUS_ONE'
/**
 * An object that represents a plan security acceptance transaction, which is just a compatibility wrapper for an Equity Compensation Acceptance.
 */
export type PlanSecurityAcceptance = EquityCompensationAcceptance & {
  /**
   * This is done to avoid a breaking change as we work towards a bigger restructure of the equity types in v2.0.0. `TX_PLAN_SECURITY_ACCEPTANCE` will be deprecated in v2.0.0
   */
  object_type?: 'TX_PLAN_SECURITY_ACCEPTANCE'
}
/**
 * Object describing a plan security cancellation (which is a compatibility wrapper for Equity Compensation Cancellation)
 */
export type PlanSecurityCancellation = EquityCompensationCancellation & {
  object_type?: 'TX_PLAN_SECURITY_CANCELLATION'
}
/**
 * Object for a plan security exercise (which is a compatibility wrapper for Equity Compensation Exercise)
 */
export type PlanSecurityExercise = EquityCompensationExercise & {
  object_type?: 'TX_PLAN_SECURITY_EXERCISE'
}
/**
 * A Plan Security Issuance is a transaction to issue plan securities (it's a compatibility wrapper for Equity Compensation Issuances)
 */
export type PlanSecurityIssuance = EquityCompensationIssuance & {
  object_type?: 'TX_PLAN_SECURITY_ISSUANCE'
}
/**
 * Object describing plan security release transaction (a compatibility wrapper for equity compensation release event
 */
export type PlanSecurityRelease = EquityCompensationRelease & {
  object_type?: 'TX_PLAN_SECURITY_RELEASE'
}
/**
 * Object describing plan security retraction transaction (a compatibility wrapper for equity compensation retraction event)
 */
export type PlanSecurityRetraction = EquityCompensationRetraction & {
  object_type?: 'TX_PLAN_SECURITY_RETRACTION'
}
/**
 * Object describing plan security transfer transaction (a compatibility wrapper for equity compensation transfer event)
 */
export type PlanSecurityTransfer = EquityCompensationTransfer & {
  object_type?: 'TX_PLAN_SECURITY_TRANSFER'
}

export interface All {
  files_DocumentsFile?: DocumentsFile
  files_FinancingsFile?: FinancingsFile
  files_OCFManifestFile?: OCFManifestFile
  files_StakeholdersFile?: StakeholdersFile
  files_StockClassesFile?: StockClassesFile
  files_StockLegendTemplatesFile?: StockLegendTemplatesFile
  files_StockPlansFile?: StockPlansFile
  files_TransactionsFile?: TransactionsFile
  files_ValuationsFile?: ValuationsFile
  files_VestingTermsFile?: VestingTermsFile
  objects_Document?: Document
  objects_Financing?: Financing
  objects_Issuer?: Issuer
  objects_Stakeholder?: Stakeholder
  objects_StockClass?: StockClass
  objects_StockLegendTemplate?: StockLegendTemplate
  objects_StockPlan?: StockPlan
  objects_Valuation?: Valuation
  objects_VestingTerms?: VestingTerms
  objects_transactions_acceptance_ConvertibleAcceptance?: ConvertibleAcceptance
  objects_transactions_acceptance_EquityCompensationAcceptance?: EquityCompensationAcceptance
  objects_transactions_acceptance_PlanSecurityAcceptance?: PlanSecurityAcceptance
  objects_transactions_acceptance_StockAcceptance?: StockAcceptance
  objects_transactions_acceptance_WarrantAcceptance?: WarrantAcceptance
  objects_transactions_adjustment_IssuerAuthorizedSharesAdjustment?: IssuerAuthorizedSharesAdjustment
  objects_transactions_adjustment_StockClassAuthorizedSharesAdjustment?: StockClassAuthorizedSharesAdjustment
  objects_transactions_adjustment_StockClassConversionRatioAdjustment?: StockClassConversionRatioAdjustment
  objects_transactions_adjustment_StockPlanPoolAdjustment?: StockPlanPoolAdjustment
  objects_transactions_cancellation_ConvertibleCancellation?: ConvertibleCancellation
  objects_transactions_cancellation_EquityCompensationCancellation?: EquityCompensationCancellation
  objects_transactions_cancellation_PlanSecurityCancellation?: PlanSecurityCancellation
  objects_transactions_cancellation_StockCancellation?: StockCancellation
  objects_transactions_cancellation_WarrantCancellation?: WarrantCancellation
  objects_transactions_change_event_StakeholderRelationshipChangeEvent?: StakeholderRelationshipChangeEvent
  objects_transactions_change_event_StakeholderStatusChangeEvent?: StakeholderStatusChangeEvent
  objects_transactions_consolidation_StockConsolidation?: StockConsolidation
  objects_transactions_conversion_ConvertibleConversion?: ConvertibleConversion
  objects_transactions_conversion_StockConversion?: StockConversion
  objects_transactions_exercise_EquityCompensationExercise?: EquityCompensationExercise
  objects_transactions_exercise_PlanSecurityExercise?: PlanSecurityExercise
  objects_transactions_exercise_WarrantExercise?: WarrantExercise
  objects_transactions_issuance_ConvertibleIssuance?: ConvertibleIssuance
  objects_transactions_issuance_EquityCompensationIssuance?: EquityCompensationIssuance
  objects_transactions_issuance_PlanSecurityIssuance?: PlanSecurityIssuance
  objects_transactions_issuance_StockIssuance?: StockIssuance
  objects_transactions_issuance_WarrantIssuance?: WarrantIssuance
  'objects_transactions_issuance_versions_EquityCompensationIssuance.v1'?: ObjectEquityCompensationIssuanceTransactionV1
  'objects_transactions_issuance_versions_EquityCompensationIssuance.v2'?: ObjectEquityCompensationIssuanceTransactionV2
  objects_transactions_reissuance_StockReissuance?: StockReissuance
  objects_transactions_release_EquityCompensationRelease?: EquityCompensationRelease
  objects_transactions_release_PlanSecurityRelease?: PlanSecurityRelease
  objects_transactions_repricing_EquityCompensationRepricing?: EquityCompensationRepricing
  objects_transactions_repurchase_StockRepurchase?: StockRepurchase
  objects_transactions_retraction_ConvertibleRetraction?: ConvertibleRetraction
  objects_transactions_retraction_EquityCompensationRetraction?: EquityCompensationRetraction
  objects_transactions_retraction_PlanSecurityRetraction?: PlanSecurityRetraction
  objects_transactions_retraction_StockRetraction?: StockRetraction
  objects_transactions_retraction_WarrantRetraction?: WarrantRetraction
  objects_transactions_return_to_pool_StockPlanReturnToPool?: StockPlanReturnToPool
  objects_transactions_split_StockClassSplit?: StockClassSplit
  objects_transactions_transfer_ConvertibleTransfer?: ConvertibleTransfer
  objects_transactions_transfer_EquityCompensationTransfer?: EquityCompensationTransfer
  objects_transactions_transfer_PlanSecurityTransfer?: PlanSecurityTransfer
  objects_transactions_transfer_StockTransfer?: StockTransfer
  objects_transactions_transfer_WarrantTransfer?: WarrantTransfer
  objects_transactions_vesting_VestingAcceleration?: VestingAcceleration
  objects_transactions_vesting_VestingEvent?: VestingEvent
  objects_transactions_vesting_VestingStart?: VestingStart
  'objects_transactions_vesting_versions_VestingEvent.v1'?: ObjectVestingEventTransactionV1
  'objects_transactions_vesting_versions_VestingEvent.v2'?: ObjectVestingEventTransactionV2
  'objects_transactions_vesting_versions_VestingStart.v1'?: ObjectVestingStartTransactionV1
  'objects_versions_VestingTerms.v1'?: ObjectVestingTermsV1
  'objects_versions_VestingTerms.v2'?: ObjectVestingTermsV2
}
/**
 * Abstract file to be extended by all other files
 */
export interface File {
  file_type: FileType
}
/**
 * Abstract object to be extended by all other objects
 */
export interface Object {
  /**
   * Identifier for the object
   */
  id: string
  /**
   * Unstructured text comments related to and stored for the object
   */
  comments?: string[]
  object_type: ObjectType
}
/**
 * A type representing a reference to any kind of OCF object
 */
export interface ObjectReference {
  object_type: ObjectType
  /**
   * The identifier for the referenced object
   */
  object_id: string
}
/**
 * Type representation of a government identifier for tax purposes (e.g. EIN) and corresponding country code (ISO-3166)
 */
export interface TaxID {
  /**
   * Tax identifier as string
   */
  tax_id: string
  country: CountryCode
}
/**
 * Type representation of an email address
 */
export interface Email {
  email_type: EmailType
  /**
   * A valid e-mail address
   */
  email_address: string
}
/**
 * Type representation of a phone number
 */
export interface Phone {
  phone_type: PhoneType
  /**
   * A valid phone number string in ITU E.123 international notation (e.g. +123 123 456 7890). An extension number, if applicable, should be separated by words ''extension'' or ''ext.'' after the phone number (e.g. +123 123 456 7890 ext. 100).
   */
  phone_number: string
}
/**
 * Type representation of an address
 */
export interface Address {
  address_type: AddressType
  /**
   * Street address (multi-line string)
   */
  street_suite?: string
  /**
   * City
   */
  city?: string
  country_subdivision?: CountrySubdivisionCode
  country: CountryCode
  /**
   * Address postal code
   */
  postal_code?: string
}
/**
 * Type representation of a file
 */
export interface File1 {
  /**
   * Path to the file within the OCF container
   */
  filepath: string
  md5: Md5
}
/**
 * Type comprising of multiple name components
 */
export interface Name {
  /**
   * Legal full name for the individual/institution
   */
  legal_name: string
  /**
   * First/given name for the individual
   */
  first_name?: string
  /**
   * Last/family name for the individual
   */
  last_name?: string
}
/**
 * Type representation of an amount of money in a specified currency
 */
export interface Monetary {
  amount: Numeric
  currency: CurrencyCode
}
/**
 * Abstract type representation of a conversion right from a non-plan security into another non-plan security
 */
export interface ConversionRight {
  type?: ConversionRightType
  /**
   * What conversion mechanism applies to calculate the number of resulting securities?
   */
  conversion_mechanism:
    | SAFEConversionMechanism
    | NoteConversionMechanism
    | CustomConversionMechanism
    | PercentCapitalizationConversionMechanism
    | FixedAmountConversionMechanism
    | RatioConversionMechanism
    | ValuationBasedConversionMechanism
    | SharePriceBasedConversionMechanism
  /**
   * Is this stock class potentially convertible into a future, as-yet undetermined stock class (e.g. Founder Preferred)
   */
  converts_to_future_round?: boolean
  /**
   * The identifier of the existing, known stock class this stock class can convert into
   */
  converts_to_stock_class_id?: string
}
/**
 * Abstract type setting forth required field(s) for ALL conversion mechanism types
 */
export interface ConversionMechanism {
  type: ConversionMechanismType
}
/**
 * Type representation of a ratio as two parts of a quotient, i.e. numerator and denominator numeric values
 */
export interface Ratio {
  numerator: Numeric
  denominator: Numeric
}
/**
 * Type represents the rules for determining the capitalization definition for a security
 */
export interface CapitalizationDefinitionRules {
  /**
   * Include all outstanding share issuances in the capitalization definition
   */
  include_outstanding_shares: boolean
  /**
   * Include all outstanding options in the capitalization definition
   */
  include_outstanding_options: boolean
  /**
   * Include all outstanding options that have been reserved but have not been issued yet in the capitalization definition
   */
  include_outstanding_unissued_options: boolean
  /**
   * Include the shares issued for converting this security in the capitalization definition
   */
  include_this_security: boolean
  /**
   * Include the shares issued for converting all other convertibles that are converted as part of the conversion event in the capitalization definition
   */
  include_other_converting_securities: boolean
  /**
   * Include the shares reserved for increasing option plans to cover all promised options in the capitalization definition
   */
  include_option_pool_topup_for_promised_options: boolean
  /**
   * Include the shares reserved for increasing option plans beyond the amount needed for any promised options in the capitalization definition
   */
  include_additional_option_pool_topup: boolean
  /**
   * Include the shares issued for any new share subscriptions that are part of the conversion event in the capitalization definition
   */
  include_new_money: boolean
}
/**
 * Type representation of an interest rate, including accrual start and end dates
 */
export interface InterestRate {
  rate: Percentage
  accrual_start_date: Date
  accrual_end_date?: Date
}
/**
 * Abstract transaction object to be extended by all other transaction objects
 */
export interface Transaction {
  date: Date
}
/**
 * Abstract transaction object to be extended by all transaction objects that deal with individual securities
 */
export interface SecurityTransaction {
  /**
   * Identifier for the security (stock, plan security, warrant, or convertible) by which it can be referenced by other transaction objects. Note that while this identifier is created with an issuance object, it should be different than the issuance object's `id` field which identifies the issuance transaction object itself. All future transactions on the security (e.g. acceptance, transfer, cancel, etc.) must reference this `security_id` to qualify which security the transaction applies to.
   */
  security_id: string
}
/**
 * Abstract object describing a security acceptance transaction
 */
export interface Acceptance {}
/**
 * Abstract object describing fields common to all cancellation transaction objects
 */
export interface Cancellation {
  /**
   * Identifier for the security that holds the remainder balance (for partial cancellations)
   */
  balance_security_id?: string
  /**
   * Reason for the cancellation
   */
  reason_text: string
}
/**
 * Abstract object describing fields common to all conversion transaction objects
 */
export interface Conversion {
  resulting_security_ids: SecurityConversionResultingSecurityIDArray
}
/**
 * Type represents a group of securities that constitutes some formally defined part of the company (e.g. post-money capitalization vs pre-money for a security)
 */
export interface CapitalizationDefinition {
  /**
   * All issuances of stock classes with these ids should be included (unless such an issuance is specifically included in `exclude_security_ids`
   */
  include_stock_class_ids: string[]
  /**
   * All issuances of plan securities from stock plans with these ids should be included (unless such an issuance is specifically excluded in `exclude_security_ids`
   */
  include_stock_plans_ids: string[]
  /**
   * Securities (whether Stock, Plan Securities, Convertibles or Warrants) with these security ids should be included from this definition of capitalization (overrides plan or class-level rules)
   */
  include_security_ids: string[]
  /**
   * Securities (whether Stock, Plan Securities, Convertibles or Warrants) with these security ids should be excluded from this definition of capitalization (overrides plan or class-level rules)
   */
  exclude_security_ids: string[]
}
/**
 * Abstract object describing fields common to all exercise transaction objects
 */
export interface Exercise {
  /**
   * Unstructured text description of consideration provided in exchange for security exercise
   */
  consideration_text?: string
  resulting_security_ids: SecurityExerciseResultingSecurityIDArray
}
/**
 * Abstract object describing fields common to all issuance objects
 */
export interface Issuance {
  /**
   * A custom ID for this security (e.g. CN-1.)
   */
  custom_id: string
  /**
   * Identifier for the stakeholder that holds legal title to this security
   */
  stakeholder_id: string
  board_approval_date?: Date
  stockholder_approval_date?: Date
  /**
   * Unstructured text description of consideration provided in exchange for security issuance
   */
  consideration_text?: string
  security_law_exemptions: SecurityIssuanceSecurityExemptionArray
}
/**
 * Type representation of a securities issuance exemption that includes an unstructured description and a country code for ease of processing and analysis
 */
export interface SecurityExemption {
  /**
   * Description of an applicable security law exemption governing the issuance
   */
  description: string
  /**
   * Jurisdiction of the applicable law. This is a free-text field as there is no known enumeration of all global legal jurisdictions, but please try to use ISO 3166-1 alpha-2, if appropriate. Otherwise, we rely on implementers to choose an appropriate value here.
   */
  jurisdiction: string
}
/**
 * Abstract type representation of required fields require for conversion rights types.
 */
export interface ConversionTrigger {
  type: ConversionTriggerType
  /**
   * Id for this conversion trigger, unique within list of ConversionTriggers in parent convertible issuance's `conversion_triggers` field.
   */
  trigger_id: string
  /**
   * Human-friendly nickname to describe the conversion right
   */
  nickname?: string
  /**
   * Long-form description of the trigger
   */
  trigger_description?: string
  /**
   * When the conditions of the trigger are met, how does the convertible convert?
   */
  conversion_right:
    | ConvertibleConversionRight
    | WarrantConversionRight
    | StockClassConversionRight
}
/**
 * Describes an exact vesting date and amount
 */
export interface Vesting {
  date: Date
  amount: Numeric
}
/**
 * Type representation of a termination window
 */
export interface TerminationWindow {
  reason: TerminationWindowType
  /**
   * The length of the period in this termination window (in number of periods of type period_type)
   */
  period: number
  period_type: PeriodType
}
/**
 * Type representation of a range of share numbers associated with an event (such as the share numbers associated with an issuance) - for use where shares are not fungible and need unique identifiers *per share*
 */
export interface ShareNumberRange {
  starting_share_number: Numeric
  ending_share_number: Numeric
}
/**
 * Abstract object describing common properties to a reissuance of a security
 */
export interface Reissuance {
  resulting_security_ids: SecurityReissuanceResultingSecurityIDArray
  split_transaction_id?: IdOfStockClassSplitTransaction
  reason_text?: ReasonForStockReissuance
}
/**
 * Abstract object describing a security transfer or secondary sale transaction
 */
export interface Consolidation {
  /**
   * Identifier for the security that holds the consolidated balance from this transaction
   */
  resulting_security_id: string
  security_ids: ConsolidationSecurityIDsArray
  reason_text?: ReasonForStockConsolidation
}
/**
 * Abstract object describing common properties to a repurchase transaction
 */
export interface Repurchase {
  price: Monetary
  quantity: Numeric
  /**
   * Unstructured text description of consideration provided in exchange for security repurchase
   */
  consideration_text?: string
  /**
   * Identifier for the security that holds the remainder balance (for partial repurchases)
   */
  balance_security_id?: string
}
/**
 * Abstract object describing fields common to all release transaction objects
 */
export interface Release {
  settlement_date: Date
  release_price: Monetary
  quantity: Numeric
  /**
   * Unstructured text description of consideration provided in exchange for security release
   */
  consideration_text?: string
  resulting_security_ids: SecurityReleaseResultingSecurityIDArray
}
/**
 * Abstract object describing a security retraction transaction
 */
export interface Retraction {
  /**
   * Reason for the retraction
   */
  reason_text: string
}
/**
 * Abstract transaction object to be extended by all transaction objects that affect a stock plan
 */
export interface StockPlanTransaction {
  /**
   * Identifier of the Stock Plan object, a subject of this transaction
   */
  stock_plan_id: string
}
/**
 * Abstract object describing a terminal transaction where securities return to a stock plan pool
 */
export interface ReturnToPool {
  /**
   * Reason for the return to the pool
   */
  reason_text: string
  quantity: Numeric
  /**
   * Id of the Stock Plan whose pool the reserved shares should return to. This does not have to be the same pool the securities were issued from as sometimes plan rollovers or other actions taken by the company can result in stock returning to a different pool.
   */
  stock_plan_id: string
}
/**
 * Abstract transaction object to be extended by all transaction objects that affect the stock class
 */
export interface StockClassTransaction {
  /**
   * Identifier of the StockClass object, a subject of this transaction
   */
  stock_class_id: string
}
/**
 * Abstract object describing a security transfer or secondary sale transaction
 */
export interface Transfer {
  /**
   * Unstructured text description of consideration provided in exchange for security transfer
   */
  consideration_text?: string
  /**
   * Identifier for the security that holds the remainder balance (for partial transfers)
   */
  balance_security_id?: string
  resulting_security_ids: SecurityTransferResultingSecurityIDArray
}
/**
 * Forward-looking vesting-event shape. Witnesses that a named vesting event has fired for a given security on a given date. Any VestingStatement on the security's template whose `event_condition.event_id` matches this transaction's `event_id` resolves its anchor at this firing. Self-contained (no `allOf` inheritance) per the version-shape convention.
 */
export interface ObjectVestingEventTransactionV2 {
  /**
   * Identifier for this transaction.
   */
  id: string
  /**
   * Unstructured text comments related to and stored for the object.
   */
  comments?: string[]
  object_type: 'TX_VESTING_EVENT'
  date: Date
  /**
   * Identifier of the security whose VestingStatement(s) reference this event. The firing is scoped to a single security; cross-grant fan-out of one underlying event is represented by emitting one transaction per affected security.
   */
  security_id: string
  /**
   * Identifier of the named event that fired. Matches `event_id` on the `event_condition` of some VestingStatement on this security's template.
   */
  event_id: string
}
/**
 * Abstract transaction object to be extended by all transaction objects that affect the issuer
 */
export interface IssuerTransaction {
  /**
   * Identifier of the Issuer object, a subject of this transaction
   */
  issuer_id: string
}
/**
 * Abstract change event "transaction" object to be extended by all change event "transaction" objects that affect a stakeholder
 */
export interface StakeholderChangeEvent {
  /**
   * Identifier of the Stakeholder object, a subject of this change event "transaction"
   */
  stakeholder_id: string
}
/**
 * Describes a fractional portion (ratio) of shares associated with a Vesting Condition
 */
export interface VestingConditionPortion {
  numerator: Numeric
  denominator: Numeric
  /**
   * If false, the ratio is applied to the entire quantity of the security's issuance. If true, it is applied to the amount that has yet to vest. For example:
   *  A stakeholder has been granted 1000 shares, and 400 are already vested.
   * If the portion is 1/5 and `remainder` is `false` for a VestingCondition, then that condition will vest 200 shares -- 1/5 of the 1000 granted.
   * If the portion is 1/5 and `remainder` is `true`, then that condition will vest 120 shares -- 1/5 of the 600 unvested.
   */
  remainder?: boolean
}
/**
 * Abstract type describing fields needed in all triggers types, with a 'trigger' being a condition that must be satisfied for a VestingCondition to be met
 */
export interface VestingConditionTrigger {
  type: VestingTriggerType
}
/**
 * Abstract type describing the fields common to all periods of time (e.g. 3 months, 365 days) for use in Vesting Terms
 */
export interface VestingPeriod {
  /**
   * The quantity of `type` units of time; e.g. for 3 months, this would be `3`; for 30 days, this would be `30`
   */
  length: number
  type: PeriodType
  /**
   * The number of times this vesting period triggers. If vesting occurs monthly for 36 months, for example, this would be `36`
   */
  occurrences: number
  /**
   * If specified, the 1-indexed vesting installment at which the cliff condition occurs. If this field is not provided or less than 2, it is treated as as if no cliff applies.
   */
  cliff_installment?: number
}
/**
 * Forward-looking vesting terms: a reusable schedule expressed as an ordered list of vesting statements that together describe how a grant vests over time, anchored at the issuance's `vesting_start_date`. Replaces the v1 condition-DAG with a flat, ordered template and assumes CUMULATIVE_ROUND_DOWN allocation throughout. Self-contained (no `allOf` inheritance) per the version-shape convention.
 */
export interface ObjectVestingTermsV2 {
  /**
   * Identifier the issuance's `vesting_template_id` references.
   */
  id: string
  /**
   * Unstructured text comments related to and stored for the object.
   */
  comments?: string[]
  object_type: 'VESTING_TERMS'
  /**
   * Ordered list of vesting statements. They chain implicitly by their `order` field rather than via explicit graph edges.
   *
   * @minItems 1
   */
  statements: [
    ScheduledVestingStatement | MilestoneVestingStatement,
    ...(ScheduledVestingStatement | MilestoneVestingStatement)[],
  ]
}
/**
 * A vesting statement that vests on a time grid: it always carries a `schedule`, and may also carry an `event_condition` (DATE when bare, HYBRID when gated). One of the two shapes a `VestingTerms` (v2) statement can take.
 */
export interface ScheduledVestingStatement {
  /**
   * 1-indexed position of this statement within the template. Scheduled Vesting Statements chain implicitly in this order.
   */
  order: number
  schedule: VestingScheduleSegment
  event_condition?: VestingEventCondition
  percentage: Numeric
}
/**
 * The time-schedule axis of a VestingStatement. Present ⟺ the statement vests on a time grid; absent ⟺ a pure milestone that vests only when its `event_condition` fires. Total segment duration is `occurrences * period` in `period_type` units.
 */
export interface VestingScheduleSegment {
  /**
   * Number of installments in this segment.
   */
  occurrences: number
  /**
   * Length of one installment, in `period_type` units. Total segment duration is `occurrences * period`.
   */
  period: number
  period_type: PeriodType
  vesting_day_of_month?: VestingDayOfMonthPolicy
  cliff?: VestingScheduleCliff
}
/**
 * A cliff on a v2 vesting schedule, expressed as a duration. `length`/`period_type` give the time until the cliff; `percentage` is the share that vests at the cliff. Expressing the cliff as a duration (rather than an installment index) lets it fall between installments.
 */
export interface VestingScheduleCliff {
  /**
   * Duration until the cliff, in `period_type` units.
   */
  length: number
  period_type: PeriodType
  percentage: Numeric
}
/**
 * The named-event axis of a VestingStatement: a gating event (referenced by `event_id`) that must fire before the statement releases. Its firing is recorded by a v2 vesting-event transaction. Present ⟺ the statement is gated.
 */
export interface VestingEventCondition {
  /**
   * Identifier of the gating event. Matches `event_id` on a v2 vesting-event transaction.
   */
  event_id: string
}
/**
 * A pure-milestone vesting statement: no time schedule, so it vests entirely when its `event_condition` fires. `additionalProperties: false` and the omission of `schedule` make a stray schedule unrepresentable on this shape. One of the two shapes a `VestingTerms` (v2) statement can take.
 */
export interface MilestoneVestingStatement {
  /**
   * 1-indexed position of this statement within the template. Despite having a position within the template, this Milestone Vesting Statement does not impact the timing of other vesting statements because it has no `schedule` (it carries no `VestingScheduleSegment`).
   */
  order: number
  event_condition: VestingEventCondition
  percentage: Numeric
}
