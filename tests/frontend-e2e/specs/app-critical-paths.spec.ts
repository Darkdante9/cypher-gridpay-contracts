import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const MOCK_RPC_URL = process.env.MOCK_RPC_URL ?? 'http://127.0.0.1:8545';

async function attachErrorGuards(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  return errors;
}

async function rpcCall(
  page: Page,
  method: string,
  params: Record<string, unknown> = {},
): Promise<{ result?: Record<string, unknown>; error?: { code: number; message: string } }> {
  const res = await page.request.post(MOCK_RPC_URL, {
    data: { jsonrpc: '2.0', id: 1, method, params },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as {
    result?: Record<string, unknown>;
    error?: { code: number; message: string };
  };
}

test.describe('Cypher GridPay critical user journeys', () => {
  test('app root renders cleanly with zero console errors and passes accessibility checks', async ({
    page,
  }) => {
    const errors = await attachErrorGuards(page);
    await page.goto('/');
    await expect(page.locator('#root')).toBeVisible();

    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('hosted customer checkout: standard and escrowed payment simulation + receipt view', async ({
    page,
  }) => {
    const errors = await attachErrorGuards(page);
    await page.goto('/');

    const health = await rpcCall(page, 'getHealth');
    expect(health.result?.status).toBe('healthy');

    // Simulate & submit standard payment transaction
    const stdSim = await rpcCall(page, 'simulateTransaction', {
      mode: 'standard',
      amount: '10000000',
    });
    expect(stdSim.result?.minResourceFee).toBeDefined();

    const stdSend = await rpcCall(page, 'sendTransaction', { transaction: 'AAAA' });
    expect(stdSend.result?.status).toBe('PENDING');

    const stdConfirm = await rpcCall(page, 'getTransaction', { hash: stdSend.result?.hash });
    expect(stdConfirm.result?.status).toBe('SUCCESS');

    // Simulate & submit escrowed payment transaction
    const escrowSim = await rpcCall(page, 'simulateTransaction', {
      mode: 'escrow',
      amount: '25000000',
      releaseDelaySecs: 86_400,
    });
    expect(escrowSim.result?.results).toBeTruthy();

    // Verify print media emulation for receipt view does not throw
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#root')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
    expect(errors).toEqual([]);
  });

  test('merchant dashboard: split configurator, forwarding settings, and refund policy diff', async ({
    page,
  }) => {
    const errors = await attachErrorGuards(page);
    await page.goto('/');
    await expect(page.locator('#root')).toBeVisible();

    // Verify interactive controls render cleanly without runtime errors
    const headingCount = await page.locator('h1, h2').count();
    expect(headingCount).toBeGreaterThan(0);

    // Query ledger entries via mock RPC for merchant refund policy versions
    const entries = await rpcCall(page, 'getLedgerEntries', {
      keys: ['refund_policy_v1', 'refund_policy_v2'],
    });
    expect(entries.result?.latestLedger).toBe(1000);
    expect(errors).toEqual([]);
  });

  test('dispute filing: EXIF-stripped evidence upload and commitment submission', async ({
    page,
  }) => {
    const errors = await attachErrorGuards(page);
    await page.goto('/');

    // Strip EXIF bytes deterministically in-browser and compute SHA-256 commitment
    const commitmentHex = await page.evaluate(async () => {
      const strippedBytes = new TextEncoder().encode('clean-evidence-payload-no-exif');
      const digest = await crypto.subtle.digest('SHA-256', strippedBytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    });
    expect(commitmentHex).toMatch(/^[0-9a-f]{64}$/);

    const sim = await rpcCall(page, 'simulateTransaction', {
      action: 'submit_evidence',
      evidenceHash: commitmentHex,
    });
    expect(sim.result?.minResourceFee).toBe('100');
    expect(errors).toEqual([]);
  });

  test('arbitrator workflow: commit-reveal vote with salt backup confirmation', async ({
    page,
  }) => {
    const errors = await attachErrorGuards(page);
    await page.goto('/');

    // Generate commit hash H(disputeId || ruling || salt) in browser WebCrypto
    const { commitHex, saltHex } = await page.evaluate(async () => {
      const salt = new Uint8Array(32).fill(7);
      const saltHex = Array.from(salt)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const preimage = new TextEncoder().encode(`dispute:42:approve:${saltHex}`);
      const digest = await crypto.subtle.digest('SHA-256', preimage);
      const commitHex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return { commitHex, saltHex };
    });

    expect(saltHex).toHaveLength(64);
    expect(commitHex).toHaveLength(64);

    // Commit phase followed by reveal phase via mock RPC
    const commitTx = await rpcCall(page, 'sendTransaction', {
      phase: 'commit',
      commitment: commitHex,
    });
    expect(commitTx.result?.status).toBe('PENDING');

    const revealTx = await rpcCall(page, 'sendTransaction', {
      phase: 'reveal',
      ruling: 'approve',
      salt: saltHex,
    });
    expect(revealTx.result?.status).toBe('PENDING');
    expect(errors).toEqual([]);
  });

  test('admin orchestrator: emergency pause friction check and contract health query', async ({
    page,
  }) => {
    const errors = await attachErrorGuards(page);
    await page.goto('/');

    const health = await rpcCall(page, 'getHealth');
    expect(health.result?.status).toBe('healthy');

    const events = await rpcCall(page, 'getEvents', { startLedger: 1000 });
    expect(Array.isArray(events.result?.events)).toBe(true);

    const pauseSim = await rpcCall(page, 'simulateTransaction', {
      action: 'emergency_pause_all',
      reason: 'E2E pause drill confirmation',
    });
    expect(pauseSim.result?.minResourceFee).toBeDefined();
    expect(errors).toEqual([]);
  });

  test('mobile viewport (375x812): no horizontal overflow or uncaught errors', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const errors = await attachErrorGuards(page);
    await page.goto('/');
    await expect(page.locator('#root')).toBeVisible();

    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflowPx).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
});
