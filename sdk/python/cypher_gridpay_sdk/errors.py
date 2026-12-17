from __future__ import annotations

import re
from dataclasses import dataclass
from enum import Enum
from types import MappingProxyType
from typing import Any, Literal, Mapping

GridPayContractType = Literal["payment", "escrow", "refund", "admin"]
GridPayErrorAction = Literal[
    "restore-archived-entry",
    "approve-token-allowance",
    "retry-higher-fee",
    "wait-rate-limit",
    "contact-support",
]

_VALID_DOMAINS: tuple[GridPayContractType, ...] = ("payment", "escrow", "refund", "admin")


class ErrorCategory(str, Enum):
    """Canonical error categories synchronized with sdk/typescript/src/errors.ts."""

    PROTOCOL_AUTH = "Protocol / Auth"
    PAYMENT_LIFECYCLE = "Payment Lifecycle"
    SUBSCRIPTION_RECURRING = "Subscription / Recurring"
    ADVANCED_ESCROW_BRIDGE = "Advanced Features / Escrow Bridge"
    ESCROW_LIFECYCLE = "Escrow Lifecycle"
    ESCROW_ACTIONS_SWAPS = "Escrow Actions & Swaps"
    MULTISIG_GOVERNANCE = "MultiSig & Governance"
    REFUND_CORE = "Refund Core"
    REFUND_EXTENDED_FRAUD = "Refund Extended & Fraud"
    ADMIN_EMERGENCY = "Admin & Emergency"
    PREFLIGHT_BALANCE = "Pre-flight / Balance"
    PREFLIGHT_TRUSTLINE = "Pre-flight / Trustline"
    PREFLIGHT_TOKEN = "Pre-flight / Token"
    PREFLIGHT_ALLOWANCE = "Pre-flight / Allowance"
    OPERATIONAL_RATE_LIMIT = "Operational / Rate Limit"
    CHECKOUT_SESSION = "Checkout / Session"
    UNMAPPED = "Unmapped"


@dataclass(frozen=True, slots=True)
class GridPayErrorDescriptor:
    """Immutable metadata describing a canonical Soroban contract error."""

    code: int
    name: str
    contract: GridPayContractType
    enum_name: str
    category: str
    message: str
    resolution: str
    retryable: bool
    action: GridPayErrorAction


class GridPayContractError(Exception):
    """Decoded Soroban contract or pre-flight error with diagnostic metadata."""

    def __init__(
        self,
        *,
        contract: str,
        code: int | None,
        name: str,
        enum_name: str,
        category: str,
        message: str,
        resolution: str,
        retryable: bool,
        action: str = "contact-support",
        raw_error: Any = None,
    ) -> None:
        self.contract = contract
        self.code = code
        self.name = name
        self.enum_name = enum_name
        self.category = category
        self.message = message
        self.resolution = resolution
        self.retryable = retryable
        self.action = action
        self.raw_error = raw_error
        code_part = f"#{code}" if code is not None else "unknown"
        super().__init__(
            f"[{contract.upper()}::{name} ({code_part})] {message}\nRemediation: {resolution}"
        )


class UnknownContractError(GridPayContractError):
    """Structured fallback for unmapped or newly added contract error codes."""


_RESTORE_NAMES = frozenset({
    "NotFound",
    "Expired",
    "EscrowNotExpired",
    "EscrowAlreadyExpired",
    "RefundWindowExpired",
    "PolicyNotFound",
    "PolicyInactive",
    "TemplateNotFound",
    "TemplateInactive",
    "VoucherExpired",
    "PointsExpired",
    "ChannelExpired",
    "GracePeriodExpired",
    "TrialExpired",
    "ProposalExpired",
    "AppealWindowExpired",
    "EvidenceDeadlinePassed",
})

_ALLOWANCE_NAMES = frozenset({
    "Unauthorized",
    "NotAnAdmin",
    "InsufficientFees",
    "InsufficientPoints",
    "InsufficientCollateral",
    "InsufficientTreasuryFees",
    "InsufficientArbitratorStake",
    "InsufficientAdmins",
    "InsufficientApprovals",
    "TransferFailed",
    "TokenNotAllowed",
    "UnsupportedRefundToken",
    "InvalidSignature",
    "InvalidMerkleProof",
    "InvalidNonce",
})

_RATE_LIMIT_NAMES = frozenset({
    "RateLimitExceeded",
    "MerchantRateLimitExceeded",
    "AmountRateLimitExceeded",
    "RefundRateLimitExceeded",
    "CircuitBreakerTripped",
    "ContractPaused",
    "FunctionPaused",
    "MerchantPaused",
    "OracleFeedStale",
    "OracleCallFailed",
    "RefundCooldownActive",
    "RotationTimelockActive",
})


def derive_error_action(
    name: str,
    retryable: bool,
    explicit_action: GridPayErrorAction | None = None,
) -> GridPayErrorAction:
    if explicit_action is not None:
        return explicit_action
    if name in _RESTORE_NAMES:
        return "restore-archived-entry"
    if name in _ALLOWANCE_NAMES:
        return "approve-token-allowance"
    if retryable or name in _RATE_LIMIT_NAMES:
        return "wait-rate-limit"
    return "contact-support"


def _d(
    code: int,
    name: str,
    contract: GridPayContractType,
    enum_name: str,
    category: str,
    message: str,
    resolution: str,
    retryable: bool,
    action: GridPayErrorAction | None = None,
) -> GridPayErrorDescriptor:
    return GridPayErrorDescriptor(
        code=code,
        name=name,
        contract=contract,
        enum_name=enum_name,
        category=category,
        message=message,
        resolution=resolution,
        retryable=retryable,
        action=derive_error_action(name, retryable, action),
    )


def _build_map(entries: list[GridPayErrorDescriptor]) -> Mapping[int, GridPayErrorDescriptor]:
    return MappingProxyType({entry.code: entry for entry in entries})

PAYMENT_ERRORS: Mapping[int, GridPayErrorDescriptor] = _build_map([    _d(100, 'Unauthorized', 'payment', 'BasicError', 'Protocol / Auth', 'Unauthorized: Unauthorized error in payment contract.', 'Verify the caller has the required authorization or admin keys.', False),    _d(101, 'MetadataTooLarge', 'payment', 'BasicError', 'Protocol / Auth', 'Metadata Too Large: MetadataTooLarge error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for MetadataTooLarge.', False),    _d(102, 'NotesTooLarge', 'payment', 'BasicError', 'Protocol / Auth', 'Notes Too Large: NotesTooLarge error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for NotesTooLarge.', False),    _d(103, 'InvalidCurrency', 'payment', 'BasicError', 'Protocol / Auth', 'Invalid Currency: InvalidCurrency error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidCurrency.', False),    _d(104, 'InvalidBatchSize', 'payment', 'BasicError', 'Protocol / Auth', 'Invalid Batch Size: InvalidBatchSize error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidBatchSize.', False),    _d(105, 'BatchPartialFailure', 'payment', 'BasicError', 'Protocol / Auth', 'Batch Partial Failure: BatchPartialFailure error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for BatchPartialFailure.', False),    _d(106, 'RateLimitExceeded', 'payment', 'BasicError', 'Protocol / Auth', 'Rate Limit Exceeded: RateLimitExceeded error in payment contract.', 'Wait for the rate limit window to reset before retrying.', True),    _d(107, 'DailyVolumeExceeded', 'payment', 'BasicError', 'Protocol / Auth', 'Daily Volume Exceeded: DailyVolumeExceeded error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for DailyVolumeExceeded.', False),    _d(108, 'AddressFlagged', 'payment', 'BasicError', 'Protocol / Auth', 'Address Flagged: AddressFlagged error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for AddressFlagged.', False),    _d(109, 'AddressAlreadyFlagged', 'payment', 'BasicError', 'Protocol / Auth', 'Address Already Flagged: AddressAlreadyFlagged error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(110, 'AmountExceedsLimit', 'payment', 'BasicError', 'Protocol / Auth', 'Amount Exceeds Limit: AmountExceedsLimit error in payment contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(111, 'MultiSigNotInitialized', 'payment', 'BasicError', 'Protocol / Auth', 'Multi Sig Not Initialized: MultiSigNotInitialized error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for MultiSigNotInitialized.', False),    _d(112, 'InsufficientAdmins', 'payment', 'BasicError', 'Protocol / Auth', 'Insufficient Admins: InsufficientAdmins error in payment contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(113, 'NotAnAdmin', 'payment', 'BasicError', 'Protocol / Auth', 'Not An Admin: NotAnAdmin error in payment contract.', 'Verify the caller has the required authorization or admin keys.', False),    _d(114, 'AlreadyApproved', 'payment', 'BasicError', 'Protocol / Auth', 'Already Approved: AlreadyApproved error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(115, 'OracleCallFailed', 'payment', 'BasicError', 'Protocol / Auth', 'Oracle Call Failed: OracleCallFailed error in payment contract.', 'Wait for oracle price feeds to update or check oracle network configuration.', False),    _d(116, 'ContractPaused', 'payment', 'BasicError', 'Protocol / Auth', 'Contract Paused: ContractPaused error in payment contract.', 'The contract or entry point is currently paused; wait for admin reactivation.', True),    _d(117, 'FunctionPaused', 'payment', 'BasicError', 'Protocol / Auth', 'Function Paused: FunctionPaused error in payment contract.', 'The contract or entry point is currently paused; wait for admin reactivation.', True),    _d(118, 'InvalidTierThresholds', 'payment', 'BasicError', 'Protocol / Auth', 'Invalid Tier Thresholds: InvalidTierThresholds error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidTierThresholds.', False),    _d(119, 'OracleFeedStale', 'payment', 'BasicError', 'Protocol / Auth', 'Oracle Feed Stale: OracleFeedStale error in payment contract.', 'Wait for oracle price feeds to update or check oracle network configuration.', True),    _d(120, 'OracleNotConfigured', 'payment', 'BasicError', 'Protocol / Auth', 'Oracle Not Configured: OracleNotConfigured error in payment contract.', 'Wait for oracle price feeds to update or check oracle network configuration.', False),    _d(121, 'InvalidAmount', 'payment', 'BasicError', 'Protocol / Auth', 'Invalid Amount: InvalidAmount error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidAmount.', False),    _d(122, 'VerificationLevelNotFound', 'payment', 'BasicError', 'Protocol / Auth', 'Verification Level Not Found: VerificationLevelNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(123, 'TierLimitsNotConfigured', 'payment', 'BasicError', 'Protocol / Auth', 'Tier Limits Not Configured: TierLimitsNotConfigured error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for TierLimitsNotConfigured.', False),    _d(124, 'InvalidInterval', 'payment', 'BasicError', 'Protocol / Auth', 'Invalid Interval: InvalidInterval error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidInterval.', False),    _d(125, 'InvalidBps', 'payment', 'BasicError', 'Protocol / Auth', 'Invalid Bps: InvalidBps error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidBps.', False),    _d(126, 'SchemaAlreadyAtTarget', 'payment', 'BasicError', 'Protocol / Auth', 'Schema Already At Target: SchemaAlreadyAtTarget error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(200, 'NotFound', 'payment', 'PaymentError', 'Payment Lifecycle', 'Not Found: NotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(201, 'InvalidStatus', 'payment', 'PaymentError', 'Payment Lifecycle', 'Invalid Status: InvalidStatus error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidStatus.', False),    _d(202, 'AlreadyProcessed', 'payment', 'PaymentError', 'Payment Lifecycle', 'Already Processed: AlreadyProcessed error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(203, 'Expired', 'payment', 'PaymentError', 'Payment Lifecycle', 'Expired: Expired error in payment contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(204, 'NotExpired', 'payment', 'PaymentError', 'Payment Lifecycle', 'Not Expired: NotExpired error in payment contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', True),    _d(205, 'NoExpiration', 'payment', 'PaymentError', 'Payment Lifecycle', 'No Expiration: NoExpiration error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for NoExpiration.', False),    _d(206, 'TransferFailed', 'payment', 'PaymentError', 'Payment Lifecycle', 'Transfer Failed: TransferFailed error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for TransferFailed.', False),    _d(207, 'RefundExceedsPayment', 'payment', 'PaymentError', 'Payment Lifecycle', 'Refund Exceeds Payment: RefundExceedsPayment error in payment contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(208, 'NotYetDue', 'payment', 'PaymentError', 'Payment Lifecycle', 'Not Yet Due: NotYetDue error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for NotYetDue.', True),    _d(209, 'ScheduledPaymentCancelled', 'payment', 'PaymentError', 'Payment Lifecycle', 'Scheduled Payment Cancelled: ScheduledPaymentCancelled error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for ScheduledPaymentCancelled.', False),    _d(210, 'MetadataAlreadySet', 'payment', 'PaymentError', 'Payment Lifecycle', 'Metadata Already Set: MetadataAlreadySet error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(211, 'MetadataNotFound', 'payment', 'PaymentError', 'Payment Lifecycle', 'Metadata Not Found: MetadataNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(212, 'HashMismatch', 'payment', 'PaymentError', 'Payment Lifecycle', 'Hash Mismatch: HashMismatch error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for HashMismatch.', False),    _d(213, 'AlreadyFullyPaid', 'payment', 'PaymentError', 'Payment Lifecycle', 'Already Fully Paid: AlreadyFullyPaid error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(214, 'InstallmentExceedsRemaining', 'payment', 'PaymentError', 'Payment Lifecycle', 'Installment Exceeds Remaining: InstallmentExceedsRemaining error in payment contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(215, 'PartialPaymentNotFound', 'payment', 'PaymentError', 'Payment Lifecycle', 'Partial Payment Not Found: PartialPaymentNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(216, 'MerchantRateLimitExceeded', 'payment', 'PaymentError', 'Payment Lifecycle', 'Merchant Rate Limit Exceeded: MerchantRateLimitExceeded error in payment contract.', 'Wait for the rate limit window to reset before retrying.', True),    _d(217, 'AmountRateLimitExceeded', 'payment', 'PaymentError', 'Payment Lifecycle', 'Amount Rate Limit Exceeded: AmountRateLimitExceeded error in payment contract.', 'Wait for the rate limit window to reset before retrying.', True),    _d(218, 'PayoutScheduleNotFound', 'payment', 'PaymentError', 'Payment Lifecycle', 'Payout Schedule Not Found: PayoutScheduleNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(219, 'PayoutNotYetDue', 'payment', 'PaymentError', 'Payment Lifecycle', 'Payout Not Yet Due: PayoutNotYetDue error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for PayoutNotYetDue.', True),    _d(220, 'NothingToSettle', 'payment', 'PaymentError', 'Payment Lifecycle', 'Nothing To Settle: NothingToSettle error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for NothingToSettle.', False),    _d(221, 'BillingOverflow', 'payment', 'PaymentError', 'Payment Lifecycle', 'Billing Overflow: BillingOverflow error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for BillingOverflow.', False),    _d(222, 'InvalidLineItem', 'payment', 'PaymentError', 'Payment Lifecycle', 'Invalid Line Item: InvalidLineItem error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidLineItem.', False),    _d(223, 'InvalidScheduleTime', 'payment', 'PaymentError', 'Payment Lifecycle', 'Invalid Schedule Time: InvalidScheduleTime error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidScheduleTime.', False),    _d(224, 'TokenNotAllowed', 'payment', 'PaymentError', 'Payment Lifecycle', 'Token Not Allowed: TokenNotAllowed error in payment contract.', 'The selected token is not whitelisted for this merchant. Choose a supported SEP-41 asset or ask the merchant to whitelist it.', False),    _d(300, 'NotFound', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Not Found: NotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(301, 'NotActive', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Not Active: NotActive error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for NotActive.', False),    _d(302, 'PaymentNotDue', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Payment Not Due: PaymentNotDue error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for PaymentNotDue.', False),    _d(303, 'MaxRetriesExceeded', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Max Retries Exceeded: MaxRetriesExceeded error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for MaxRetriesExceeded.', False),    _d(304, 'Ended', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Ended: Ended error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for Ended.', False),    _d(305, 'DunningNotFound', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Dunning Not Found: DunningNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(306, 'NotInDunning', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Not In Dunning: NotInDunning error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for NotInDunning.', False),    _d(307, 'RetryNotDue', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Retry Not Due: RetryNotDue error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for RetryNotDue.', False),    _d(308, 'GracePeriodExpired', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Grace Period Expired: GracePeriodExpired error in payment contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(309, 'RetryTooEarly', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Retry Too Early: RetryTooEarly error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for RetryTooEarly.', False),    _d(310, 'MeteredNotFound', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Metered Not Found: MeteredNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(311, 'BillingCapExceeded', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Billing Cap Exceeded: BillingCapExceeded error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for BillingCapExceeded.', False),    _d(312, 'GroupNotFound', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Group Not Found: GroupNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(313, 'AlreadyInGroup', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Already In Group: AlreadyInGroup error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(314, 'GroupSizeLimitExceeded', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Group Size Limit Exceeded: GroupSizeLimitExceeded error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for GroupSizeLimitExceeded.', False),    _d(315, 'TrialExpired', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Trial Expired: TrialExpired error in payment contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(316, 'MaxTrialDurationExceeded', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Max Trial Duration Exceeded: MaxTrialDurationExceeded error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for MaxTrialDurationExceeded.', False),    _d(317, 'MerchantPaused', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Merchant Paused: MerchantPaused error in payment contract.', 'The contract or entry point is currently paused; wait for admin reactivation.', True),    _d(318, 'UsageCapExceeded', 'payment', 'SubscriptionError', 'Subscription / Recurring', 'Usage Cap Exceeded: UsageCapExceeded error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for UsageCapExceeded.', False),    _d(400, 'NotFound', 'payment', 'ProposalError', 'MultiSig & Governance', 'Not Found: NotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(401, 'Expired', 'payment', 'ProposalError', 'MultiSig & Governance', 'Expired: Expired error in payment contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(402, 'AlreadyExecuted', 'payment', 'ProposalError', 'MultiSig & Governance', 'Already Executed: AlreadyExecuted error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(403, 'ThresholdNotMet', 'payment', 'ProposalError', 'MultiSig & Governance', 'Threshold Not Met: ThresholdNotMet error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for ThresholdNotMet.', False),    _d(404, 'RequiresMultiSig', 'payment', 'ProposalError', 'MultiSig & Governance', 'Requires Multi Sig: RequiresMultiSig error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for RequiresMultiSig.', False),    _d(405, 'InsufficientApprovals', 'payment', 'ProposalError', 'MultiSig & Governance', 'Insufficient Approvals: InsufficientApprovals error in payment contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(406, 'ProposalExpired', 'payment', 'ProposalError', 'MultiSig & Governance', 'Proposal Expired: ProposalExpired error in payment contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(500, 'EscrowMappingNotFound', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Escrow Mapping Not Found: EscrowMappingNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(501, 'EscrowBridgeFailed', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Escrow Bridge Failed: EscrowBridgeFailed error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for EscrowBridgeFailed.', False),    _d(502, 'FeeConfigNotFound', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Fee Config Not Found: FeeConfigNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(503, 'InsufficientFees', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Insufficient Fees: InsufficientFees error in payment contract.', 'The customer balance does not cover the amount plus protocol/merchant fees. Top up the token balance or reduce the amount.', False),    _d(504, 'ConditionNotMet', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Condition Not Met: ConditionNotMet error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for ConditionNotMet.', False),    _d(505, 'ConditionAlreadyEvaluated', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Condition Already Evaluated: ConditionAlreadyEvaluated error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(506, 'AutoEscrowRuleNotFound', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Auto Escrow Rule Not Found: AutoEscrowRuleNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(507, 'AutoEscrowBelowMinimum', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Auto Escrow Below Minimum: AutoEscrowBelowMinimum error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for AutoEscrowBelowMinimum.', False),    _d(508, 'AutoEscrowAlreadyTriggered', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Auto Escrow Already Triggered: AutoEscrowAlreadyTriggered error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(509, 'ConditionEvaluationFailed', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Condition Evaluation Failed: ConditionEvaluationFailed error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for ConditionEvaluationFailed.', False),    _d(510, 'ConditionRuntimeNotMet', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Condition Runtime Not Met: ConditionRuntimeNotMet error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for ConditionRuntimeNotMet.', False),    _d(511, 'InvalidFeeConfig', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Invalid Fee Config: InvalidFeeConfig error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidFeeConfig.', False),    _d(512, 'ChannelNotFound', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Channel Not Found: ChannelNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(513, 'InvalidSignature', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Invalid Signature: InvalidSignature error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidSignature.', False),    _d(514, 'InvalidNonce', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Invalid Nonce: InvalidNonce error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidNonce.', False),    _d(515, 'ChannelClosed', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Channel Closed: ChannelClosed error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for ChannelClosed.', False),    _d(516, 'ChannelExpired', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Channel Expired: ChannelExpired error in payment contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(517, 'ChannelNotExpired', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Channel Not Expired: ChannelNotExpired error in payment contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', True),    _d(518, 'InvalidSplitShares', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Invalid Split Shares: InvalidSplitShares error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidSplitShares.', False),    _d(519, 'TooManyRecipients', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Too Many Recipients: TooManyRecipients error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for TooManyRecipients.', False),    _d(540, 'InvalidCounterparty', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Invalid Counterparty: InvalidCounterparty error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidCounterparty.', False),    _d(520, 'SplitConfigNotFound', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Split Config Not Found: SplitConfigNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(521, 'SplitAlreadyExecuted', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Split Already Executed: SplitAlreadyExecuted error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(522, 'LoyaltyNotConfigured', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Loyalty Not Configured: LoyaltyNotConfigured error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for LoyaltyNotConfigured.', False),    _d(523, 'InsufficientPoints', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Insufficient Points: InsufficientPoints error in payment contract.', 'The loyalty point balance is too low for the requested redemption. Reduce the points applied or earn more points.', False),    _d(524, 'PointsExpired', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Points Expired: PointsExpired error in payment contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(525, 'NothingToSweep', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Nothing To Sweep: NothingToSweep error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for NothingToSweep.', False),    _d(526, 'SweepRecipientNotSet', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Sweep Recipient Not Set: SweepRecipientNotSet error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for SweepRecipientNotSet.', False),    _d(527, 'SpendLimitExceeded', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Spend Limit Exceeded: SpendLimitExceeded error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for SpendLimitExceeded.', False),    _d(528, 'SpendLimitNotConfigured', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Spend Limit Not Configured: SpendLimitNotConfigured error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for SpendLimitNotConfigured.', False),    _d(529, 'SettlementNotReady', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Settlement Not Ready: SettlementNotReady error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for SettlementNotReady.', False),    _d(530, 'FinalityConfigNotFound', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Finality Config Not Found: FinalityConfigNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(531, 'SettlementAlreadyFinalized', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Settlement Already Finalized: SettlementAlreadyFinalized error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(532, 'RebateThresholdNotMet', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Rebate Threshold Not Met: RebateThresholdNotMet error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for RebateThresholdNotMet.', False),    _d(533, 'RebateAlreadyClaimed', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Rebate Already Claimed: RebateAlreadyClaimed error in payment contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(534, 'RebateConfigNotFound', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Rebate Config Not Found: RebateConfigNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(535, 'ForwardConfigNotFound', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Forward Config Not Found: ForwardConfigNotFound error in payment contract.', 'Verify the provided payment ID or configuration exists.', False),    _d(536, 'ForwardLoop', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Forward Loop: ForwardLoop error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for ForwardLoop.', False),    _d(537, 'InvalidForwardBps', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Invalid Forward Bps: InvalidForwardBps error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidForwardBps.', False),    _d(538, 'SenderIsRecipient', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Sender Is Recipient: SenderIsRecipient error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for SenderIsRecipient.', False),    _d(539, 'BelowMinSplitAmount', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Below Min Split Amount: BelowMinSplitAmount error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for BelowMinSplitAmount.', False),    _d(541, 'BalanceSumMismatch', 'payment', 'FeatureError', 'Advanced Features / Escrow Bridge', 'Balance Sum Mismatch: BalanceSumMismatch error in payment contract.', 'Check parameters and ensure contract prerequisites are satisfied for BalanceSumMismatch.', False),])

ESCROW_ERRORS: Mapping[int, GridPayErrorDescriptor] = _build_map([    _d(100, 'Unauthorized', 'escrow', 'BasicError', 'Protocol / Auth', 'Unauthorized: Unauthorized error in escrow contract.', 'Verify the caller has the required authorization or admin keys.', False),    _d(101, 'NotAnAdmin', 'escrow', 'BasicError', 'Protocol / Auth', 'Not An Admin: NotAnAdmin error in escrow contract.', 'Verify the caller has the required authorization or admin keys.', False),    _d(102, 'AlreadyApproved', 'escrow', 'BasicError', 'Protocol / Auth', 'Already Approved: AlreadyApproved error in escrow contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(103, 'ContractPaused', 'escrow', 'BasicError', 'Protocol / Auth', 'Contract Paused: ContractPaused error in escrow contract.', 'The contract or entry point is currently paused; wait for admin reactivation.', True),    _d(104, 'DuplicateApproval', 'escrow', 'BasicError', 'Protocol / Auth', 'Duplicate Approval: DuplicateApproval error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for DuplicateApproval.', False),    _d(105, 'MultiSigNotInitialized', 'escrow', 'BasicError', 'Protocol / Auth', 'Multi Sig Not Initialized: MultiSigNotInitialized error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for MultiSigNotInitialized.', False),    _d(106, 'MigrationNotStarted', 'escrow', 'BasicError', 'Protocol / Auth', 'Migration Not Started: MigrationNotStarted error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for MigrationNotStarted.', False),    _d(107, 'AlreadyMigrated', 'escrow', 'BasicError', 'Protocol / Auth', 'Already Migrated: AlreadyMigrated error in escrow contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(108, 'ParticipantNotFound', 'escrow', 'BasicError', 'Protocol / Auth', 'Participant Not Found: ParticipantNotFound error in escrow contract.', 'Verify the provided escrow ID or configuration exists.', False),    _d(109, 'InvalidMerkleProof', 'escrow', 'BasicError', 'Protocol / Auth', 'Invalid Merkle Proof: InvalidMerkleProof error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidMerkleProof.', False),    _d(110, 'RootAlreadyCommitted', 'escrow', 'BasicError', 'Protocol / Auth', 'Root Already Committed: RootAlreadyCommitted error in escrow contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(111, 'InvalidBps', 'escrow', 'BasicError', 'Protocol / Auth', 'Invalid Bps: InvalidBps error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidBps.', False),    _d(112, 'InsufficientAdmins', 'escrow', 'BasicError', 'Protocol / Auth', 'Insufficient Admins: InsufficientAdmins error in escrow contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(113, 'InvalidAddress', 'escrow', 'BasicError', 'Protocol / Auth', 'Invalid Address: InvalidAddress error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidAddress.', False),    _d(114, 'SchemaAlreadyAtTarget', 'escrow', 'BasicError', 'Protocol / Auth', 'Schema Already At Target: SchemaAlreadyAtTarget error in escrow contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(200, 'NotFound', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Not Found: NotFound error in escrow contract.', 'Verify the provided escrow ID or configuration exists.', False),    _d(201, 'InvalidStatus', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Invalid Status: InvalidStatus error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidStatus.', False),    _d(202, 'AlreadyProcessed', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Already Processed: AlreadyProcessed error in escrow contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(203, 'ReleaseNotYetAvailable', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Release Not Yet Available: ReleaseNotYetAvailable error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for ReleaseNotYetAvailable.', False),    _d(204, 'TimeoutNotReached', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Timeout Not Reached: TimeoutNotReached error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for TimeoutNotReached.', True),    _d(205, 'ReleaseOnHoldPeriod', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Release On Hold Period: ReleaseOnHoldPeriod error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for ReleaseOnHoldPeriod.', False),    _d(206, 'InvalidVestingSchedule', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Invalid Vesting Schedule: InvalidVestingSchedule error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidVestingSchedule.', False),    _d(207, 'CliffPeriodNotPassed', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Cliff Period Not Passed: CliffPeriodNotPassed error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for CliffPeriodNotPassed.', True),    _d(208, 'MilestoneAlreadyReleased', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Milestone Already Released: MilestoneAlreadyReleased error in escrow contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(209, 'EscrowNotExpired', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Escrow Not Expired: EscrowNotExpired error in escrow contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', True),    _d(210, 'EscrowAlreadyExpired', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Escrow Already Expired: EscrowAlreadyExpired error in escrow contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(211, 'ExpiryBeforeRelease', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Expiry Before Release: ExpiryBeforeRelease error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for ExpiryBeforeRelease.', False),    _d(212, 'TemplateNotFound', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Template Not Found: TemplateNotFound error in escrow contract.', 'Verify the provided escrow ID or configuration exists.', False),    _d(213, 'TemplateInactive', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Template Inactive: TemplateInactive error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for TemplateInactive.', False),    _d(214, 'SubAccountNotFound', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Sub Account Not Found: SubAccountNotFound error in escrow contract.', 'Verify the provided escrow ID or configuration exists.', False),    _d(215, 'SubAccountAlreadyReleased', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Sub Account Already Released: SubAccountAlreadyReleased error in escrow contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(216, 'SubAccountFundingExceedsEscrow', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Sub Account Funding Exceeds Escrow: SubAccountFundingExceedsEscrow error in escrow contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(217, 'ConditionalEscrowNotFound', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Conditional Escrow Not Found: ConditionalEscrowNotFound error in escrow contract.', 'Verify the provided escrow ID or configuration exists.', False),    _d(218, 'ParentEscrowNotFound', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Parent Escrow Not Found: ParentEscrowNotFound error in escrow contract.', 'Verify the provided escrow ID or configuration exists.', False),    _d(219, 'ChildrenNotResolved', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Children Not Resolved: ChildrenNotResolved error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for ChildrenNotResolved.', False),    _d(220, 'MaxHierarchyDepth', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Max Hierarchy Depth: MaxHierarchyDepth error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for MaxHierarchyDepth.', False),    _d(221, 'BatchTooLarge', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Batch Too Large: BatchTooLarge error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for BatchTooLarge.', False),    _d(222, 'RenewalDisabled', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Renewal Disabled: RenewalDisabled error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for RenewalDisabled.', False),    _d(223, 'MaxRenewalsReached', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Max Renewals Reached: MaxRenewalsReached error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for MaxRenewalsReached.', False),    _d(224, 'NewExpiryNotAfterCurrent', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'New Expiry Not After Current: NewExpiryNotAfterCurrent error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for NewExpiryNotAfterCurrent.', False),    _d(225, 'RenewalPeriodTooShort', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Renewal Period Too Short: RenewalPeriodTooShort error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for RenewalPeriodTooShort.', False),    _d(226, 'RenewalPeriodTooLong', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Renewal Period Too Long: RenewalPeriodTooLong error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for RenewalPeriodTooLong.', False),    _d(227, 'InvalidThreshold', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Invalid Threshold: InvalidThreshold error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidThreshold.', False),    _d(228, 'SuccessionPlanExists', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Succession Plan Exists: SuccessionPlanExists error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for SuccessionPlanExists.', False),    _d(229, 'ClawbackDelayTooShort', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Clawback Delay Too Short: ClawbackDelayTooShort error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for ClawbackDelayTooShort.', False),    _d(230, 'EvidenceLimitExceeded', 'escrow', 'EscrowError', 'Escrow Lifecycle', 'Evidence Limit Exceeded: EvidenceLimitExceeded error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for EvidenceLimitExceeded.', False),    _d(300, 'NotReady', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Not Ready: NotReady error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for NotReady.', False),    _d(301, 'NotDisputed', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Not Disputed: NotDisputed error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for NotDisputed.', False),    _d(302, 'ObserverAlreadyAdded', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Observer Already Added: ObserverAlreadyAdded error in escrow contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(303, 'ObserverNotFound', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Observer Not Found: ObserverNotFound error in escrow contract.', 'Verify the provided escrow ID or configuration exists.', False),    _d(304, 'AccelerationLimitExceeded', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Acceleration Limit Exceeded: AccelerationLimitExceeded error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for AccelerationLimitExceeded.', False),    _d(305, 'TransferNotAllowed', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Transfer Not Allowed: TransferNotAllowed error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for TransferNotAllowed.', False),    _d(306, 'SameBeneficiary', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Same Beneficiary: SameBeneficiary error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for SameBeneficiary.', False),    _d(307, 'ConditionAlreadyEvaluated', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Condition Already Evaluated: ConditionAlreadyEvaluated error in escrow contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(308, 'StaleThresholdNotConfigured', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Stale Threshold Not Configured: StaleThresholdNotConfigured error in escrow contract.', 'Wait for oracle price feeds to update or check oracle network configuration.', True),    _d(309, 'SwapConfigNotFound', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Swap Config Not Found: SwapConfigNotFound error in escrow contract.', 'Verify the provided escrow ID or configuration exists.', False),    _d(310, 'SwapOutputBelowMinimum', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Swap Output Below Minimum: SwapOutputBelowMinimum error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for SwapOutputBelowMinimum.', False),    _d(311, 'SwapAlreadyExecuted', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Swap Already Executed: SwapAlreadyExecuted error in escrow contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(312, 'BatchReleaseSizeLimitExceeded', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Batch Release Size Limit Exceeded: BatchReleaseSizeLimitExceeded error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for BatchReleaseSizeLimitExceeded.', False),    _d(313, 'EvidenceDeadlinePassed', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Evidence Deadline Passed: EvidenceDeadlinePassed error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for EvidenceDeadlinePassed.', False),    _d(314, 'ApprovalsThresholdNotMet', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Approvals Threshold Not Met: ApprovalsThresholdNotMet error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for ApprovalsThresholdNotMet.', False),    _d(315, 'InsufficientCollateral', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Insufficient Collateral: InsufficientCollateral error in escrow contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(316, 'ArbitrationRequired', 'escrow', 'ActionError', 'Escrow Actions & Swaps', 'Arbitration Required: ArbitrationRequired error in escrow contract.', 'Check parameters and ensure contract prerequisites are satisfied for ArbitrationRequired.', False),])

REFUND_ERRORS: Mapping[int, GridPayErrorDescriptor] = _build_map([    _d(1, 'InvalidAmount', 'refund', 'CoreError', 'Refund Core', 'Invalid Amount: InvalidAmount error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidAmount.', False),    _d(2, 'RefundNotFound', 'refund', 'CoreError', 'Refund Core', 'Refund Not Found: RefundNotFound error in refund contract.', 'Verify the provided refund ID or configuration exists.', False),    _d(3, 'Unauthorized', 'refund', 'CoreError', 'Refund Core', 'Unauthorized: Unauthorized error in refund contract.', 'Verify the caller has the required authorization or admin keys.', False),    _d(4, 'InvalidPaymentId', 'refund', 'CoreError', 'Refund Core', 'Invalid Payment Id: InvalidPaymentId error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidPaymentId.', False),    _d(7, 'InvalidStatus', 'refund', 'CoreError', 'Refund Core', 'Invalid Status: InvalidStatus error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidStatus.', False),    _d(8, 'AlreadyProcessed', 'refund', 'CoreError', 'Refund Core', 'Already Processed: AlreadyProcessed error in refund contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(9, 'RefundExceedsPayment', 'refund', 'CoreError', 'Refund Core', 'Refund Exceeds Payment: RefundExceedsPayment error in refund contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(10, 'TotalRefundsExceedPayment', 'refund', 'CoreError', 'Refund Core', 'Total Refunds Exceed Payment: TotalRefundsExceedPayment error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for TotalRefundsExceedPayment.', False),    _d(11, 'RefundWindowExpired', 'refund', 'CoreError', 'Refund Core', 'Refund Window Expired: RefundWindowExpired error in refund contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(12, 'RefundExceedsPolicy', 'refund', 'CoreError', 'Refund Core', 'Refund Exceeds Policy: RefundExceedsPolicy error in refund contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(13, 'PolicyNotFound', 'refund', 'CoreError', 'Refund Core', 'Policy Not Found: PolicyNotFound error in refund contract.', 'Verify the provided refund ID or configuration exists.', False),    _d(14, 'PolicyInactive', 'refund', 'CoreError', 'Refund Core', 'Policy Inactive: PolicyInactive error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for PolicyInactive.', False),    _d(15, 'QuorumNotReached', 'refund', 'CoreError', 'Refund Core', 'Quorum Not Reached: QuorumNotReached error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for QuorumNotReached.', False),    _d(16, 'NotArbitrator', 'refund', 'CoreError', 'Refund Core', 'Not Arbitrator: NotArbitrator error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for NotArbitrator.', False),    _d(17, 'ContractPaused', 'refund', 'CoreError', 'Refund Core', 'Contract Paused: ContractPaused error in refund contract.', 'The contract or entry point is currently paused; wait for admin reactivation.', True),    _d(18, 'FunctionPaused', 'refund', 'CoreError', 'Refund Core', 'Function Paused: FunctionPaused error in refund contract.', 'The contract or entry point is currently paused; wait for admin reactivation.', True),    _d(19, 'CaseNotTimedOut', 'refund', 'CoreError', 'Refund Core', 'Case Not Timed Out: CaseNotTimedOut error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for CaseNotTimedOut.', False),    _d(20, 'BatchRefundTooLarge', 'refund', 'CoreError', 'Refund Core', 'Batch Refund Too Large: BatchRefundTooLarge error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for BatchRefundTooLarge.', False),    _d(21, 'CircularInheritance', 'refund', 'CoreError', 'Refund Core', 'Circular Inheritance: CircularInheritance error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for CircularInheritance.', False),    _d(22, 'MaxInheritanceDepth', 'refund', 'CoreError', 'Refund Core', 'Max Inheritance Depth: MaxInheritanceDepth error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for MaxInheritanceDepth.', False),    _d(23, 'RefundNotRejected', 'refund', 'CoreError', 'Refund Core', 'Refund Not Rejected: RefundNotRejected error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for RefundNotRejected.', False),    _d(24, 'AppealWindowExpired', 'refund', 'CoreError', 'Refund Core', 'Appeal Window Expired: AppealWindowExpired error in refund contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(25, 'AppealAlreadyFiled', 'refund', 'CoreError', 'Refund Core', 'Appeal Already Filed: AppealAlreadyFiled error in refund contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(26, 'RefundRateLimitExceeded', 'refund', 'CoreError', 'Refund Core', 'Refund Rate Limit Exceeded: RefundRateLimitExceeded error in refund contract.', 'Wait for the rate limit window to reset before retrying.', True),    _d(27, 'PaymentContractNotSet', 'refund', 'CoreError', 'Refund Core', 'Payment Contract Not Set: PaymentContractNotSet error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for PaymentContractNotSet.', False),    _d(28, 'PaymentOwnershipMismatch', 'refund', 'CoreError', 'Refund Core', 'Payment Ownership Mismatch: PaymentOwnershipMismatch error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for PaymentOwnershipMismatch.', False),    _d(29, 'CircuitBreakerTripped', 'refund', 'CoreError', 'Refund Core', 'Circuit Breaker Tripped: CircuitBreakerTripped error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for CircuitBreakerTripped.', True),    _d(30, 'InvalidFeeConfig', 'refund', 'CoreError', 'Refund Core', 'Invalid Fee Config: InvalidFeeConfig error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidFeeConfig.', False),    _d(31, 'InsufficientTreasuryFees', 'refund', 'CoreError', 'Refund Core', 'Insufficient Treasury Fees: InsufficientTreasuryFees error in refund contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(32, 'AutoApproveThresholdExceedsCeiling', 'refund', 'CoreError', 'Refund Core', 'Auto Approve Threshold Exceeds Ceiling: AutoApproveThresholdExceedsCeiling error in refund contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),    _d(33, 'RefundCooldownActive', 'refund', 'CoreError', 'Refund Core', 'Refund Cooldown Active: RefundCooldownActive error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for RefundCooldownActive.', True),    _d(34, 'ArbitratorNotFound', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Arbitrator Not Found: ArbitratorNotFound error in refund contract.', 'Verify the provided refund ID or configuration exists.', False),    _d(35, 'InvalidScoreThreshold', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Invalid Score Threshold: InvalidScoreThreshold error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidScoreThreshold.', False),    _d(36, 'AutoRefundTriggerNotFound', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Auto Refund Trigger Not Found: AutoRefundTriggerNotFound error in refund contract.', 'Verify the provided refund ID or configuration exists.', False),    _d(37, 'DuplicateAutoRefundTrigger', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Duplicate Auto Refund Trigger: DuplicateAutoRefundTrigger error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for DuplicateAutoRefundTrigger.', False),    _d(38, 'AddressFlaggedForFraud', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Address Flagged For Fraud: AddressFlaggedForFraud error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for AddressFlaggedForFraud.', False),    _d(40, 'FraudSignalNotFound', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Fraud Signal Not Found: FraudSignalNotFound error in refund contract.', 'Verify the provided refund ID or configuration exists.', False),    _d(41, 'HookNotFound', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Hook Not Found: HookNotFound error in refund contract.', 'Verify the provided refund ID or configuration exists.', False),    _d(42, 'MaxHooksPerEventReached', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Max Hooks Per Event Reached: MaxHooksPerEventReached error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for MaxHooksPerEventReached.', False),    _d(43, 'HookNotOwnedBySubscriber', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Hook Not Owned By Subscriber: HookNotOwnedBySubscriber error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for HookNotOwnedBySubscriber.', False),    _d(51, 'InvalidHookAddress', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Invalid Hook Address: InvalidHookAddress error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidHookAddress.', False),    _d(44, 'CustomerBlockedFromRefund', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Customer Blocked From Refund: CustomerBlockedFromRefund error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for CustomerBlockedFromRefund.', False),    _d(45, 'EligibilityEntryNotFound', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Eligibility Entry Not Found: EligibilityEntryNotFound error in refund contract.', 'Verify the provided refund ID or configuration exists.', False),    _d(46, 'TemplateNotFound', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Template Not Found: TemplateNotFound error in refund contract.', 'Verify the provided refund ID or configuration exists.', False),    _d(47, 'TemplateInactive', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Template Inactive: TemplateInactive error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for TemplateInactive.', False),    _d(48, 'RefundCountCapExceeded', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Refund Count Cap Exceeded: RefundCountCapExceeded error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for RefundCountCapExceeded.', False),    _d(49, 'RefundAmountCapExceeded', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Refund Amount Cap Exceeded: RefundAmountCapExceeded error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for RefundAmountCapExceeded.', False),    _d(50, 'UnsupportedRefundToken', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Unsupported Refund Token: UnsupportedRefundToken error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for UnsupportedRefundToken.', False),    _d(52, 'VoucherNotFound', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Voucher Not Found: VoucherNotFound error in refund contract.', 'Verify the provided refund ID or configuration exists.', False),    _d(53, 'VoucherExpired', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Voucher Expired: VoucherExpired error in refund contract.', 'The operation deadline has expired. Create a new request or check expiration parameters.', False),    _d(54, 'VoucherAlreadyRedeemed', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Voucher Already Redeemed: VoucherAlreadyRedeemed error in refund contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(55, 'EvidenceAlreadySubmitted', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Evidence Already Submitted: EvidenceAlreadySubmitted error in refund contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(56, 'CaseAlreadyEscalated', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Case Already Escalated: CaseAlreadyEscalated error in refund contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(57, 'TierPolicyNotFound', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Tier Policy Not Found: TierPolicyNotFound error in refund contract.', 'Verify the provided refund ID or configuration exists.', False),    _d(58, 'SchemaAlreadyAtTarget', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Schema Already At Target: SchemaAlreadyAtTarget error in refund contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(59, 'NoPendingAdmin', 'refund', 'ExtError', 'Refund Extended & Fraud', 'No Pending Admin: NoPendingAdmin error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for NoPendingAdmin.', False),    _d(60, 'NotPendingAdmin', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Not Pending Admin: NotPendingAdmin error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for NotPendingAdmin.', False),    _d(61, 'SchemaMigrationFailed', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Schema Migration Failed: SchemaMigrationFailed error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for SchemaMigrationFailed.', False),    _d(62, 'PaymentContractCallFailed', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Payment Contract Call Failed: PaymentContractCallFailed error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for PaymentContractCallFailed.', False),    _d(63, 'PaymentNotCompleted', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Payment Not Completed: PaymentNotCompleted error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for PaymentNotCompleted.', False),    _d(64, 'PaymentContractUnavailable', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Payment Contract Unavailable: PaymentContractUnavailable error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for PaymentContractUnavailable.', False),    _d(65, 'MerchantNotEligible', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Merchant Not Eligible: MerchantNotEligible error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for MerchantNotEligible.', False),    _d(66, 'ActiveRefundExists', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Active Refund Exists: ActiveRefundExists error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for ActiveRefundExists.', False),    _d(67, 'InvalidReputationDecayConfig', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Invalid Reputation Decay Config: InvalidReputationDecayConfig error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for InvalidReputationDecayConfig.', False),    _d(68, 'RefundCapExceeded', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Refund Cap Exceeded: RefundCapExceeded error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for RefundCapExceeded.', False),    _d(69, 'MerchantQuotaExceeded', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Merchant Quota Exceeded: MerchantQuotaExceeded error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for MerchantQuotaExceeded.', False),    _d(70, 'TooManyTriggerConditions', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Too Many Trigger Conditions: TooManyTriggerConditions error in refund contract.', 'Check parameters and ensure contract prerequisites are satisfied for TooManyTriggerConditions.', False),    _d(71, 'InsufficientArbitratorStake', 'refund', 'ExtError', 'Refund Extended & Fraud', 'Insufficient Arbitrator Stake: InsufficientArbitratorStake error in refund contract.', 'Adjust the amount or balance parameters to comply with configured caps.', False),])

ADMIN_ERRORS: Mapping[int, GridPayErrorDescriptor] = _build_map([    _d(1, 'AlreadyInitialized', 'admin', 'Error', 'Admin & Emergency', 'Already Initialized: AlreadyInitialized error in admin contract.', 'The operation has already been executed or applied; no further action required.', False),    _d(2, 'NotInitialized', 'admin', 'Error', 'Admin & Emergency', 'Not Initialized: NotInitialized error in admin contract.', 'Check parameters and ensure contract prerequisites are satisfied for NotInitialized.', False),    _d(3, 'Unauthorized', 'admin', 'Error', 'Admin & Emergency', 'Unauthorized: Unauthorized error in admin contract.', 'Verify the caller has the required authorization or admin keys.', False),    _d(4, 'RotationNotPending', 'admin', 'Error', 'Admin & Emergency', 'Rotation Not Pending: RotationNotPending error in admin contract.', 'Check parameters and ensure contract prerequisites are satisfied for RotationNotPending.', False),    _d(5, 'RotationTimelockActive', 'admin', 'Error', 'Admin & Emergency', 'Rotation Timelock Active: RotationTimelockActive error in admin contract.', 'Check parameters and ensure contract prerequisites are satisfied for RotationTimelockActive.', True),    _d(6, 'RotationAlreadyPending', 'admin', 'Error', 'Admin & Emergency', 'Rotation Already Pending: RotationAlreadyPending error in admin contract.', 'The operation has already been executed or applied; no further action required.', False),])

ALL_CONTRACT_ERRORS: Mapping[GridPayContractType, Mapping[int, GridPayErrorDescriptor]] = MappingProxyType({
    "payment": PAYMENT_ERRORS,
    "escrow": ESCROW_ERRORS,
    "refund": REFUND_ERRORS,
    "admin": ADMIN_ERRORS,
})

_CONTRACT_ERR_RE = re.compile(r"Error\(Contract,\s*#?(\d+)\)", re.IGNORECASE)
_CODE_FIELD_RE = re.compile(r"""\bcode["'\s]*:\s*(\d+)""", re.IGNORECASE)
_ERR_CODE_RE = re.compile(r"(?:contract\s+error|error\s+code)\s*[:#]?\s*(\d+)", re.IGNORECASE)
_DIGITS_RE = re.compile(r"^\d+$")


@dataclass(frozen=True, slots=True)
class _KnownFailureSignature:
    name: str
    category: str
    message: str
    resolution: str
    retryable: bool
    pattern: re.Pattern[str]


_KNOWN_FAILURE_SIGNATURES: tuple[_KnownFailureSignature, ...] = (
    _KnownFailureSignature(
        name="InsufficientBalance",
        category=ErrorCategory.PREFLIGHT_BALANCE.value,
        message="Insufficient token balance to cover the payment amount and fees.",
        resolution="Top up the customer token balance or reduce the payment amount before retrying.",
        retryable=False,
        pattern=re.compile(r"insufficient\s+(token\s+)?balance|balance\s+(is\s+)?too\s+low|underfunded", re.IGNORECASE),
    ),
    _KnownFailureSignature(
        name="TrustlineMissing",
        category=ErrorCategory.PREFLIGHT_TRUSTLINE.value,
        message="The customer account has no SEP-41 trustline for the selected token.",
        resolution="Establish a trustline for the token in the customer wallet before retrying the payment.",
        retryable=False,
        pattern=re.compile(r"trustline|not\s+trusted|missing\s+trust|no\s+trust\s*line", re.IGNORECASE),
    ),
    _KnownFailureSignature(
        name="TokenNotWhitelisted",
        category=ErrorCategory.PREFLIGHT_TOKEN.value,
        message="The selected token is not whitelisted for this merchant.",
        resolution="Choose a supported SEP-41 asset or ask the merchant to whitelist the token.",
        retryable=False,
        pattern=re.compile(r"not\s+whitelisted|unwhitelisted|token\s+not\s+allowed|unsupported\s+token", re.IGNORECASE),
    ),
    _KnownFailureSignature(
        name="AllowanceExceeded",
        category=ErrorCategory.PREFLIGHT_ALLOWANCE.value,
        message="The SEP-41 allowance is insufficient for the requested transfer.",
        resolution="Approve a larger allowance for the GridPay payment contract and retry.",
        retryable=False,
        pattern=re.compile(r"allowance|approve\s+amount|insufficient\s+allowance", re.IGNORECASE),
    ),
    _KnownFailureSignature(
        name="RateLimitReached",
        category=ErrorCategory.OPERATIONAL_RATE_LIMIT.value,
        message="A rate limit was reached while processing the payment.",
        resolution="Wait for the rate limit window to reset before retrying the payment.",
        retryable=True,
        pattern=re.compile(r"rate\s*limit|too\s+many\s+requests|429", re.IGNORECASE),
    ),
    _KnownFailureSignature(
        name="SessionExpired",
        category=ErrorCategory.CHECKOUT_SESSION.value,
        message="The checkout session has expired.",
        resolution="Ask the merchant to create a new checkout session and retry.",
        retryable=False,
        pattern=re.compile(r"session\s+expired|checkout\s+expired|payment\s+expired", re.IGNORECASE),
    ),
)


def extract_error_code(raw: Any) -> int | None:
    """Extract a numeric Soroban contract error code from any error representation."""
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int) and raw >= 0:
        return raw

    if isinstance(raw, str):
        for pattern in (_CONTRACT_ERR_RE, _CODE_FIELD_RE, _ERR_CODE_RE):
            match = pattern.search(raw)
            if match:
                return int(match.group(1), 10)
        stripped = raw.strip()
        if _DIGITS_RE.match(stripped):
            return int(stripped, 10)
        return None

    if isinstance(raw, BaseException):
        for candidate in (getattr(raw, "message", None), str(raw), *raw.args):
            if candidate is not None and candidate is not raw:
                code = extract_error_code(candidate)
                if code is not None:
                    return code
        return None

    if isinstance(raw, Mapping):
        raw_code = raw.get("code")
        if isinstance(raw_code, int) and not isinstance(raw_code, bool) and raw_code >= 0:
            return raw_code
        for key in ("error", "message", "result"):
            if key in raw and raw[key] is not None:
                code = extract_error_code(raw[key])
                if code is not None:
                    return code
        return None

    for attr in ("error", "message", "result"):
        val = getattr(raw, attr, None)
        if val is not None:
            code = extract_error_code(val)
            if code is not None:
                return code
    return None


def _match_known_failure(raw_error: Any) -> _KnownFailureSignature | None:
    parts: list[str] = []
    if isinstance(raw_error, str):
        parts.append(raw_error)
    elif isinstance(raw_error, BaseException):
        parts.append(str(raw_error))
    elif isinstance(raw_error, Mapping):
        for key in ("message", "error"):
            val = raw_error.get(key)
            if isinstance(val, str):
                parts.append(val)
        status = raw_error.get("status")
        if isinstance(status, int):
            parts.append(str(status))
    text = " ".join(parts)
    if not text:
        return None
    for signature in _KNOWN_FAILURE_SIGNATURES:
        if signature.pattern.search(text):
            return signature
    return None


def _normalize_domain(domain: str | None) -> GridPayContractType | None:
    if domain is None:
        return None
    lowered = domain.strip().lower()
    if lowered in _VALID_DOMAINS:
        return lowered  # type: ignore[return-value]
    return None


def decode_gridpay_error(
    domain_or_error: Any,
    code_or_message: Any = None,
) -> GridPayContractError:
    """Decode a Soroban RPC error, exception, or numeric code into GridPayContractError.

    Accepts either ``decode_gridpay_error(domain, code_or_message)`` or
    ``decode_gridpay_error(code_or_message)``. Never raises ``KeyError`` on
    unknown codes; returns ``UnknownContractError`` preserving the raw code.
    """
    if code_or_message is None and not (
        isinstance(domain_or_error, str) and domain_or_error.strip().lower() in _VALID_DOMAINS
    ):
        target_domain: GridPayContractType | None = None
        raw_error = domain_or_error
    else:
        target_domain = _normalize_domain(domain_or_error) if isinstance(domain_or_error, str) else None
        raw_error = code_or_message

    code = extract_error_code(raw_error)
    if code is not None:
        if target_domain is not None:
            descriptor = ALL_CONTRACT_ERRORS[target_domain].get(code)
            if descriptor is not None:
                return _from_descriptor(descriptor, raw_error)

        for candidate_domain in _VALID_DOMAINS:
            descriptor = ALL_CONTRACT_ERRORS[candidate_domain].get(code)
            if descriptor is not None:
                return _from_descriptor(descriptor, raw_error)

        return UnknownContractError(
            contract=target_domain or "unknown",
            code=code,
            name=f"UnknownContractError_{code}",
            enum_name="Unknown",
            category=ErrorCategory.UNMAPPED.value,
            message=f"Soroban contract reverted with unmapped error code {code}.",
            resolution="Consult contract source code or docs/ERROR_CODES.md for error resolution.",
            retryable=False,
            action="contact-support",
            raw_error=raw_error,
        )

    signature = _match_known_failure(raw_error)
    if signature is not None:
        return GridPayContractError(
            contract=target_domain or "unknown",
            code=-1,
            name=signature.name,
            enum_name="ClientError",
            category=signature.category,
            message=signature.message,
            resolution=signature.resolution,
            retryable=signature.retryable,
            action="wait-rate-limit" if signature.retryable else "contact-support",
            raw_error=raw_error,
        )

    return UnknownContractError(
        contract=target_domain or "unknown",
        code=None,
        name="UnknownContractError",
        enum_name="Unknown",
        category=ErrorCategory.UNMAPPED.value,
        message=f"Unrecognized Soroban error: {raw_error}",
        resolution="Consult contract source code or docs/ERROR_CODES.md for error resolution.",
        retryable=False,
        action="contact-support",
        raw_error=raw_error,
    )


def _from_descriptor(descriptor: GridPayErrorDescriptor, raw_error: Any) -> GridPayContractError:
    return GridPayContractError(
        contract=descriptor.contract,
        code=descriptor.code,
        name=descriptor.name,
        enum_name=descriptor.enum_name,
        category=descriptor.category,
        message=descriptor.message,
        resolution=descriptor.resolution,
        retryable=descriptor.retryable,
        action=descriptor.action,
        raw_error=raw_error,
    )


def is_contract_error(error: Any) -> bool:
    """Return True if *error* contains a numeric Soroban contract error code."""
    return extract_error_code(error) is not None


def is_retryable_error(error: Any, domain: GridPayContractType | None = None) -> bool:
    """Return True if *error* decodes to a transient/retryable condition."""
    return decode_gridpay_error(domain, error).retryable


def format_diagnostic_error(error: Any, domain: GridPayContractType | None = None) -> str:
    """Format an error into a human-friendly diagnostic string with remediation."""
    return str(decode_gridpay_error(domain, error))
