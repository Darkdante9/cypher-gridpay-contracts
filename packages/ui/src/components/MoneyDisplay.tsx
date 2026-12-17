import React from 'react';

export type MoneyAsset = 'USDC' | 'XLM';

export interface MoneyDisplayProps {
  /** Amount in stroops when `bigint`, or display units when `string | number`. */
  amount: string | number | bigint;
  asset: MoneyAsset;
  /** Decimal places per unit when formatting `bigint` stroops (default: 7 for XLM/USDC). */
  decimals?: number;
  /** Optional BCP-47 locale for integer grouping and decimal separator. */
  locale?: string;
  /** Optional fiat/USD equivalent shown in a tooltip. */
  fiatEquivalent?: string;
  /** Signed indicator: positive net settlement, negative fee deduction. */
  sign?: 'positive' | 'negative' | 'none';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const sizeClasses: Record<NonNullable<MoneyDisplayProps['size']>, string> = {
  sm: 'text-sm',
  md: 'text-base',
  lg: 'text-xl',
};

function formatStroopsToDecimal(stroops: bigint, decimals: number): { isNegative: boolean; unsigned: string } {
  const isNegative = stroops < 0n;
  const abs = isNegative ? -stroops : stroops;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(decimals, '0');
  return {
    isNegative,
    unsigned: decimals > 0 ? `${whole.toString()}.${frac}` : whole.toString(),
  };
}

function splitAmount(amount: string): { isNegative: boolean; integer: string; fraction: string } {
  const trimmed = amount.trim();
  const isNegative = trimmed.startsWith('-');
  const unsigned = isNegative ? trimmed.slice(1) : trimmed;
  const [integer = '0', fraction = ''] = unsigned.split('.');
  return { isNegative, integer, fraction };
}

function formatIntegerWithLocale(integer: string, locale?: string): string {
  if (!locale) return integer;
  try {
    return BigInt(integer || '0').toLocaleString(locale);
  } catch {
    return integer;
  }
}

function getDecimalSeparator(locale?: string): string {
  if (!locale) return '.';
  try {
    const parts = new Intl.NumberFormat(locale).formatToParts(1.1);
    return parts.find((p) => p.type === 'decimal')?.value ?? '.';
  } catch {
    return '.';
  }
}

function trimTrailingZeros(fraction: string): { significant: string; trailing: string } {
  const match = fraction.match(/^(.*?)(0*)$/);
  if (!match) return { significant: fraction, trailing: '' };
  return { significant: match[1], trailing: match[2] };
}

export function MoneyDisplay({
  amount,
  asset,
  decimals = 7,
  locale,
  fiatEquivalent,
  sign = 'none',
  size = 'md',
  className = '',
}: MoneyDisplayProps) {
  const { isNegative, unsigned } =
    typeof amount === 'bigint'
      ? formatStroopsToDecimal(amount, decimals)
      : (() => {
          const s = String(amount);
          return { isNegative: s.trim().startsWith('-'), unsigned: s };
        })();

  const parsed = splitAmount(unsigned);
  const effectiveNegative = sign === 'negative' || (sign === 'none' && (isNegative || parsed.isNegative));
  const formattedInteger = formatIntegerWithLocale(parsed.integer, locale);
  const decimalSep = getDecimalSeparator(locale);
  const { significant, trailing } = trimTrailingZeros(parsed.fraction);

  const prefix = sign === 'positive' ? '+' : effectiveNegative ? '-' : '';
  const signColor =
    sign === 'positive'
      ? 'text-emerald-600 dark:text-emerald-400'
      : effectiveNegative
        ? 'text-red-600 dark:text-red-400'
        : 'text-slate-900 dark:text-slate-100';

  const ariaDecimal = significant ? `${decimalSep}${parsed.fraction}` : '';

  return (
    <span
      className={`inline-flex items-baseline gap-1 font-mono tabular-nums ${sizeClasses[size]} ${signColor} ${className}`}
      aria-label={`${prefix}${formattedInteger}${ariaDecimal} ${asset}${fiatEquivalent ? `, approximately ${fiatEquivalent}` : ''}`}
    >
      {prefix && <span aria-hidden="true">{prefix}</span>}
      <span>
        {formattedInteger}
        {significant && (
          <span>
            {decimalSep}
            {significant}
            {trailing && <span className="text-slate-400 dark:text-slate-500">{trailing}</span>}
          </span>
        )}
      </span>
      <span
        className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-300"
        title={fiatEquivalent ? `≈ ${fiatEquivalent}` : undefined}
      >
        {asset}
      </span>
    </span>
  );
}

export default MoneyDisplay;
