import React, { useRef, useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import axe from "axe-core";
import {
  MoneyDisplay,
  StellarAddress,
  LedgerCountdown,
  FocusTrapDialog,
  ArchivedEntryBanner,
  EmptyState,
  ErrorRecoveryCard,
  PaymentTableSkeleton,
} from "../src";

async function expectNoA11yViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: {
      // jsdom does not compute color-contrast accurately for inline/tailwind styles
      "color-contrast": { enabled: false },
    },
  });
  expect(results.violations).toEqual([]);
}

describe("packages/ui 8 shared components + a11y (#631)", () => {
  describe("1. MoneyDisplay", () => {
    it("formats zero, 1-stroop, and max i128-range bigint inputs with 7 decimals", async () => {
      const { container, rerender } = render(<MoneyDisplay amount={0n} asset="XLM" />);
      expect(screen.getByLabelText("0 XLM")).toBeInTheDocument();
      expect(container.firstChild).toHaveClass("tabular-nums");
      await expectNoA11yViolations(container);

      rerender(<MoneyDisplay amount={1n} asset="XLM" />);
      expect(screen.getByLabelText("0.0000001 XLM")).toBeInTheDocument();

      // Max i128: 2^127 - 1 = 170141183460469231731687303715884105727n
      const maxI128 = (1n << 127n) - 1n;
      rerender(<MoneyDisplay amount={maxI128} asset="USDC" />);
      expect(
        screen.getByLabelText("17014118346046923173168730371588.4105727 USDC")
      ).toBeInTheDocument();
    });

    it("handles negative sign placement and locale grouping", async () => {
      const { container, rerender } = render(
        <MoneyDisplay amount={-1n} asset="XLM" />
      );
      expect(screen.getByLabelText("-0.0000001 XLM")).toBeInTheDocument();
      await expectNoA11yViolations(container);

      rerender(
        <MoneyDisplay amount={12_345_678_901n} asset="USDC" locale="en-US" sign="negative" />
      );
      expect(screen.getByLabelText("-1,234.5678901 USDC")).toBeInTheDocument();
    });
  });

  describe("2. StellarAddress", () => {
    const accountAddr = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

    it("truncates address, provides full aria-label, copies to clipboard, and has safe explorer link", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText } });

      const { container } = render(
        <StellarAddress address={accountAddr} alias="Treasury" network="testnet" />
      );

      expect(screen.getByText("GBRPYH...C7OX2H")).toBeInTheDocument();
      expect(screen.getByLabelText(new RegExp(accountAddr))).toBeInTheDocument();

      const copyBtn = screen.getByRole("button", { name: /copy/i });
      await act(async () => {
        fireEvent.click(copyBtn);
      });
      expect(writeText).toHaveBeenCalledWith(accountAddr);

      const link = screen.getByRole("link");
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
      expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
      expect(link.getAttribute("href")).toMatch(/^https:\/\/stellar\.expert\//);

      await expectNoA11yViolations(container);
    });
  });

  describe("3. LedgerCountdown", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("estimates time at ~5s/ledger, renders expired state, and cleans up interval on unmount", async () => {
      vi.useFakeTimers();
      const clearSpy = vi.spyOn(globalThis, "clearInterval");
      const { rerender, unmount } = render(
        <LedgerCountdown targetLedger={1012} currentLedger={1000} />
      );
      // 12 ledgers * 5s = 60s = 1m 0s remaining
      expect(screen.getByText(/1m 0s remaining/i)).toBeInTheDocument();

      unmount();
      expect(clearSpy).toHaveBeenCalled();
      clearSpy.mockRestore();

      vi.useRealTimers();
      const { container: expiredContainer } = render(
        <LedgerCountdown targetLedger={1000} currentLedger={1005} />
      );
      expect(screen.getByText(/Expired/i)).toBeInTheDocument();

      const { container: a11yContainer } = render(
        <LedgerCountdown targetLedger={1012} currentLedger={1000} />
      );
      await expectNoA11yViolations(a11yContainer);
      await expectNoA11yViolations(expiredContainer);
    });
  });

  describe("4. FocusTrapDialog", () => {
    function DialogHarness() {
      const [open, setOpen] = useState(false);
      const triggerRef = useRef<HTMLButtonElement>(null);
      return (
        <div>
          <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
            Open dialog
          </button>
          <FocusTrapDialog
            open={open}
            onClose={() => setOpen(false)}
            title="Confirm payment"
            returnFocusTo={triggerRef.current}
          >
            <button type="button">First action</button>
            <button type="button">Last action</button>
          </FocusTrapDialog>
        </div>
      );
    }

    it("wraps Tab / Shift+Tab, closes on Escape, restores focus, and passes axe", async () => {
      const { container } = render(<DialogHarness />);
      const trigger = screen.getByRole("button", { name: "Open dialog" });
      trigger.focus();
      fireEvent.click(trigger);

      const dialog = screen.getByRole("dialog");
      expect(dialog).toBeInTheDocument();

      const first = screen.getByRole("button", { name: "First action" });
      const last = screen.getByRole("button", { name: "Last action" });

      // Simulate jsdom visibility for offsetParent check in FocusTrapDialog
      Object.defineProperty(first, "offsetParent", { value: dialog, configurable: true });
      Object.defineProperty(last, "offsetParent", { value: dialog, configurable: true });

      last.focus();
      fireEvent.keyDown(last, { key: "Tab" });
      expect(document.activeElement).toBe(first);

      fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(last);

      await expectNoA11yViolations(container);

      fireEvent.keyDown(dialog, { key: "Escape" });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });
  });

  describe("5. ArchivedEntryBanner", () => {
    it("renders accessible status/alert role and triggers restore callback", async () => {
      const onRestore = vi.fn();
      const { container } = render(
        <ArchivedEntryBanner
          entryType="escrow"
          estimatedRestoreFeeXlm={0.05}
          onRestore={onRestore}
        />
      );
      expect(screen.getByRole("status")).toBeInTheDocument();
      const restoreBtn = screen.getByRole("button", { name: /restore/i });
      fireEvent.click(restoreBtn);
      expect(onRestore).toHaveBeenCalledTimes(1);
      await expectNoA11yViolations(container);
    });
  });

  describe("6. EmptyState", () => {
    it("renders heading, body, action callback, and passes axe", async () => {
      const onCreate = vi.fn();
      const { container } = render(
        <EmptyState
          heading="No payments yet"
          body="Create your first payment link to start accepting USDC."
          actions={[{ label: "Create payment", onClick: onCreate }]}
        />
      );
      expect(screen.getByRole("heading", { name: "No payments yet" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Create payment" }));
      expect(onCreate).toHaveBeenCalledTimes(1);
      await expectNoA11yViolations(container);
    });
  });

  describe("7. ErrorRecoveryCard", () => {
    it("renders alert role, retry callback, and passes axe", async () => {
      const onRetry = vi.fn();
      const { container } = render(
        <ErrorRecoveryCard
          error="HostError: Error(Contract, #206)"
          targetContract="payment"
          onPrimaryAction={onRetry}
        />
      );
      expect(screen.getByRole("alert")).toBeInTheDocument();
      const buttons = screen.getAllByRole("button");
      fireEvent.click(buttons[0]);
      expect(onRetry).toHaveBeenCalledTimes(1);
      await expectNoA11yViolations(container);
    });
  });

  describe("8. PaymentTableSkeleton", () => {
    it("renders status role with aria-busy and passes axe", async () => {
      const { container } = render(<PaymentTableSkeleton rows={3} cols={4} />);
      const status = screen.getByRole("status");
      expect(status).toHaveAttribute("aria-busy", "true");
      await expectNoA11yViolations(container);
    });
  });
});
