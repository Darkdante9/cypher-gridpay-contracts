import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { decodeGridPayError } from "@cypher-gridpay/contracts-sdk";
import {
  ErrorRecoveryCard,
  parseGridPayError,
} from "../src/components/states/ErrorRecoveryCard";

describe("ErrorRecoveryCard (#632)", () => {
  it("decodes Payment contract error strings via @cypher-gridpay/contracts-sdk", () => {
    const onPrimary = vi.fn();
    render(
      <ErrorRecoveryCard
        error="HostError: Error(Contract, #200)"
        targetContract="payment"
        onPrimaryAction={onPrimary}
      />
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText(/Payment Lifecycle/i)).toBeInTheDocument();
    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(buttons[0]);
    expect(onPrimary).toHaveBeenCalledTimes(1);
  });

  it("decodes Escrow, Refund, and Admin errors without a duplicate lookup table", () => {
    const escrowErr = decodeGridPayError("Error(Contract, #1)", "escrow");
    const refundErr = decodeGridPayError("Error(Contract, #1)", "refund");
    const adminErr = decodeGridPayError("Error(Contract, #1)", "admin");

    expect(escrowErr).not.toBeNull();
    expect(refundErr).not.toBeNull();
    expect(adminErr).not.toBeNull();

    const { rerender } = render(<ErrorRecoveryCard error={escrowErr!} />);
    expect(screen.getByText(escrowErr!.resolution)).toBeInTheDocument();

    rerender(<ErrorRecoveryCard error={refundErr!} />);
    expect(screen.getByText(refundErr!.resolution)).toBeInTheDocument();

    rerender(<ErrorRecoveryCard error={adminErr!} />);
    expect(screen.getByText(adminErr!.resolution)).toBeInTheDocument();
  });

  it("renders restore action for expired/archived contract errors", () => {
    const onRestore = vi.fn();
    const decoded = decodeGridPayError("Error(Contract, #203)", "payment");
    expect(decoded).not.toBeNull();

    render(
      <ErrorRecoveryCard
        error={decoded!}
        onPrimaryAction={onRestore}
      />
    );

    const actionBtn = screen.getByRole("button", {
      name: /Restore archived entry|Try again|Contact support|Approve token allowance|Retry/i,
    });
    fireEvent.click(actionBtn);
    expect(onRestore).toHaveBeenCalledTimes(1);
  });

  it("accepts an Error instance and never exposes raw stack traces", () => {
    const err = new Error("Internal RPC failure");
    err.stack = "Error: Internal RPC failure\n    at secretInternalFn (/srv/app/secret.ts:42:9)";

    render(<ErrorRecoveryCard error={err} />);

    // Open diagnostic details
    const toggle = screen.getByRole("button", { name: /Show diagnostic details/i });
    fireEvent.click(toggle);

    expect(screen.queryByText(/secretInternalFn/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\/srv\/app\/secret\.ts/)).not.toBeInTheDocument();
    expect(screen.getByText(/Share this code with GridPay support/i)).toBeInTheDocument();
  });

  it("handles unknown errors safely via parseGridPayError", () => {
    const parsed = parseGridPayError({ type: "unknown", raw: "UNEXPECTED_CODE_999" });
    expect(parsed.category).toBe("Unknown");
    expect(parsed.diagnosticCode).toBe("UNEXPECTED_CODE_999");
  });
});
