/**
 * @cypher-gridpay/ui
 *
 * Barrel entry point re-exporting all shared React components, state views,
 * accessible primitives, and TypeScript prop types.
 */

export {
  LedgerCountdown,
  type LedgerCountdownProps,
  type LedgerCountdownSize,
} from "./components/LedgerCountdown";

export {
  MoneyDisplay,
  type MoneyDisplayProps,
  type MoneyAsset,
} from "./components/MoneyDisplay";

export {
  StellarAddress,
  type StellarAddressProps,
  type StellarAddressKind,
} from "./components/StellarAddress";

export {
  FocusTrapDialog,
  useFocusTrapDialog,
  type FocusTrapDialogProps,
} from "./primitives/FocusTrapDialog";

export {
  // Skeleton loaders
  SkeletonBase,
  KpiCardSkeleton,
  KpiCardGridSkeleton,
  PaymentTableSkeleton,
  EscrowTimelineSkeleton,
  DetailHeaderSkeleton,
  // Empty states
  EmptyState,
  NoEscrowsEmptyState,
  NoPaymentsEmptyState,
  FilteredEmptyState,
  SearchEmptyState,
  NoTransactionHistory,
  // Archived Soroban entry
  ArchivedEntryBanner,
  ArchivedInlineBadge,
  // Error recovery
  ErrorRecoveryCard,
  RawErrorRecoveryCard,
  parseGridPayError,
} from "./components/states";

export type {
  SkeletonBaseProps,
  KpiCardSkeletonProps,
  KpiCardGridSkeletonProps,
  PaymentTableSkeletonProps,
  EscrowTimelineSkeletonProps,
  DetailHeaderSkeletonProps,
  EmptyStateAction,
  EmptyStateProps,
  ArchivedEntryBannerProps,
  ArchivedInlineBadgeProps,
  GridPayError,
  DecodedGridPayError,
  ErrorRecoveryInput,
  ErrorSeverity,
  ErrorRetryability,
  RawError,
  ErrorRecoveryCardProps,
  RawErrorRecoveryCardProps,
} from "./components/states";
