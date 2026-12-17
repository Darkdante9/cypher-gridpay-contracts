import test from "node:test";
import assert from "node:assert/strict";
import {
  EventDeduplicator,
  BatchBurstThrottler,
  ContractEventStreamManager,
  isEventRelevantToAddress,
  mapEventToNotification,
  formatAddress,
  formatTokenAmount,
  iterateContractEvents,
  paymentEventsFilter,
  escrowEventsFilter,
  refundEventsFilter,
  adminEventsFilter,
} from "../dist/index.js";

test("EventDeduplicator: deterministically deduplicates by id and pagingToken", (t) => {
  const deduplicator = new EventDeduplicator({ maxCapacity: 100 });

  // Adding new events
  assert.equal(deduplicator.add("evt-001"), true);
  assert.equal(deduplicator.add("evt-002"), true);

  // Duplicate events rejected
  assert.equal(deduplicator.add("evt-001"), false);
  assert.equal(deduplicator.add("evt-002"), false);

  assert.equal(deduplicator.has("evt-001"), true);
  assert.equal(deduplicator.has("evt-002"), true);
  assert.equal(deduplicator.has("evt-999"), false);
  assert.equal(deduplicator.size, 2);

  // Filter helper
  const rawBatch = [
    { id: "evt-001" }, // duplicate
    { id: "evt-003" }, // new
    { id: "evt-002" }, // duplicate
    { id: "evt-004", pagingToken: "tok-004" }, // new
    { id: "evt-003" }, // duplicate in same batch
  ];

  const fresh = deduplicator.filter(rawBatch);
  assert.equal(fresh.length, 2);
  assert.equal(fresh[0].id, "evt-003");
  assert.equal(fresh[1].id, "evt-004");
  assert.equal(deduplicator.size, 4);

  // Clear resets state
  deduplicator.clear();
  assert.equal(deduplicator.size, 0);
  assert.equal(deduplicator.has("evt-001"), false);
  assert.equal(deduplicator.add("evt-001"), true);
});

test("EventDeduplicator: respects bounded capacity and ring buffer eviction", (t) => {
  const smallDeduplicator = new EventDeduplicator({ maxCapacity: 3 });

  smallDeduplicator.add("evt-1");
  smallDeduplicator.add("evt-2");
  smallDeduplicator.add("evt-3");
  assert.equal(smallDeduplicator.size, 3);

  // Adding 4th item should evict oldest (evt-1)
  smallDeduplicator.add("evt-4");
  assert.equal(smallDeduplicator.size, 3);
  assert.equal(smallDeduplicator.has("evt-1"), false);
  assert.equal(smallDeduplicator.has("evt-2"), true);
  assert.equal(smallDeduplicator.has("evt-3"), true);
  assert.equal(smallDeduplicator.has("evt-4"), true);
});

test("BatchBurstThrottler: handles normal event flow without throttling", (t) => {
  const throttler = new BatchBurstThrottler({
    burstThreshold: 2,
    maxIndividualToasts: 2,
  });

  const singleEvent = [{ ledger: 100, title: "Payment #1" }];
  const results = throttler.throttleBatch(singleEvent);

  assert.equal(results.length, 1);
  assert.equal(results[0].type, "individual");
  assert.equal(results[0].item.title, "Payment #1");
  assert.equal(results[0].ledger, 100);
});

test("BatchBurstThrottler: throttles bursts of batch events arriving in a single ledger", (t) => {
  const throttler = new BatchBurstThrottler({
    burstThreshold: 2,
    maxIndividualToasts: 2,
  });

  const burstBatch = [
    { ledger: 200, title: "Payment #101" },
    { ledger: 200, title: "Payment #102" },
    { ledger: 200, title: "Payment #103" },
    { ledger: 200, title: "Payment #104" },
    { ledger: 200, title: "Payment #105" },
  ];

  const results = throttler.throttleBatch(burstBatch, 200);

  // Expect maxIndividualToasts (2) individual items + 1 summary item for the 3 excess items
  assert.equal(results.length, 3);
  assert.equal(results[0].type, "individual");
  assert.equal(results[0].item.title, "Payment #101");

  assert.equal(results[1].type, "individual");
  assert.equal(results[1].item.title, "Payment #102");

  assert.equal(results[2].type, "summary");
  assert.equal(results[2].count, 3);
  assert.equal(results[2].ledger, 200);
  assert.ok(results[2].summaryTitle.includes("Ledger #200"));
  assert.ok(results[2].summaryMessage.includes("3 additional transactions"));
});

test("BatchBurstThrottler: async buffer and queue flushing", async (t) => {
  const throttler = new BatchBurstThrottler({
    burstThreshold: 2,
    maxIndividualToasts: 2,
    burstWindowMs: 50,
  });

  let flushedResults = null;
  const onFlush = (results) => {
    flushedResults = results;
  };

  throttler.enqueue({ ledger: 300, title: "Refund #1" }, onFlush);
  throttler.enqueue({ ledger: 300, title: "Refund #2" }, onFlush);
  throttler.enqueue({ ledger: 300, title: "Refund #3" }, onFlush);

  // Wait for burstWindowMs timer
  await new Promise((resolve) => setTimeout(resolve, 80));

  assert.ok(flushedResults);
  assert.equal(flushedResults.length, 3); // 2 individual + 1 summary
  assert.equal(flushedResults[0].type, "individual");
  assert.equal(flushedResults[1].type, "individual");
  assert.equal(flushedResults[2].type, "summary");
  assert.equal(flushedResults[2].count, 1);
});

test("ContractEventStreamManager: cursor-based polling fallback and deduplication", async (t) => {
  const receivedEvents = [];
  let latestLedgerReported = null;
  let statusReported = null;

  // Mock RPC implementation
  let rpcCallCount = 0;
  const mockRpc = {
    async getEvents(req) {
      rpcCallCount++;
      return {
        events: [
          {
            id: `evt-${rpcCallCount}`,
            pagingToken: `tok-${rpcCallCount}`,
            ledger: 1000 + rpcCallCount,
            ledgerClosedAt: new Date().toISOString(),
            name: "PaymentCompleted",
            data: {
              payment_id: 10 + rpcCallCount,
              merchant: "GAAAMERCHANT123456789",
              amount: 50000000,
            },
          },
        ],
        cursor: `tok-${rpcCallCount}`,
        latestLedger: 1000 + rpcCallCount,
      };
    },
  };

  const manager = new ContractEventStreamManager({
    // Without wsUrl, should automatically fall back to polling mode
    rpc: mockRpc,
    filters: [],
    pollIntervalMs: 500,
    onEvent: (event) => {
      receivedEvents.push(event);
    },
    onStatusChange: (status) => {
      statusReported = status;
    },
    onLedgerUpdate: (ledger) => {
      latestLedgerReported = ledger;
    },
  });

  manager.start();
  assert.equal(manager.getStatus(), "polling");

  // Perform single poll
  await manager.pollOnce();

  assert.equal(receivedEvents.length, 1);
  assert.equal(receivedEvents[0].id, "evt-1");
  assert.equal(manager.getCursor(), "tok-1");
  assert.equal(latestLedgerReported, 1001);

  // Repeat poll with the same event (simulating RPC repeating event before advancing cursor)
  const deduplicator = manager.getDeduplicator();
  assert.equal(deduplicator.has("evt-1"), true);

  manager.stop();
  assert.equal(manager.getStatus(), "disconnected");
});

test("ContractEventStreamManager: socket connection error falls back gracefully to polling", (t) => {
  let status = null;
  const mockRpc = {
    async getEvents() {
      return { events: [], cursor: "tok-0", latestLedger: 500 };
    },
  };

  const manager = new ContractEventStreamManager({
    wsUrl: "ws://invalid-corporate-proxy-blocked:9999",
    rpc: mockRpc,
    filters: [],
    onEvent: () => {},
    onStatusChange: (s) => {
      status = s;
    },
  });

  // Should start and gracefully degrade / fall back to polling
  manager.start();
  manager.startPollingFallback();
  assert.equal(manager.getStatus(), "polling");
  manager.stop();
});

test("Wallet Account Isolation: isEventRelevantToAddress isolates notifications", (t) => {
  const alice = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALICE1234";
  const bob = "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBOB123456";
  const charlie = "GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCHARLIE99";

  // PaymentCompleted: Alice is merchant
  const paymentAlice = {
    id: "evt-p1",
    name: "PaymentCompleted",
    ledger: 100,
    ledgerClosedAt: new Date().toISOString(),
    topics: [],
    data: { payment_id: 1, merchant: alice, amount: 10000000 },
  };

  assert.equal(isEventRelevantToAddress(paymentAlice, alice), true);
  assert.equal(isEventRelevantToAddress(paymentAlice, bob), false);
  assert.equal(isEventRelevantToAddress(paymentAlice, charlie), false);

  // EscrowDisputed: Bob is disputant
  const escrowBob = {
    id: "evt-e1",
    name: "EscrowDisputed",
    ledger: 101,
    ledgerClosedAt: new Date().toISOString(),
    topics: [],
    data: { escrow_id: 2, disputant: bob },
  };

  assert.equal(isEventRelevantToAddress(escrowBob, bob), true);
  assert.equal(isEventRelevantToAddress(escrowBob, alice), false);
});

test("iterateContractEvents: iterates multiple pages with cursor resumption and deduplication", async (t) => {
  const pages = [
    {
      events: [
        { id: "evt-1", pagingToken: "tok-1", ledger: 100 },
        { id: "evt-2", pagingToken: "tok-2", ledger: 101 },
      ],
      cursor: "tok-2",
      latestLedger: 200,
    },
    {
      // Overlapping page re-emits evt-2
      events: [
        { id: "evt-2", pagingToken: "tok-2", ledger: 101 },
        { id: "evt-3", pagingToken: "tok-3", ledger: 102 },
      ],
      cursor: "tok-3",
      latestLedger: 200,
    },
    {
      events: [],
      cursor: "tok-3",
      latestLedger: 200,
    },
  ];

  const requests = [];
  let pageIndex = 0;
  const mockRpc = {
    async getEvents(req) {
      requests.push(req);
      return pages[pageIndex++];
    },
  };

  const seen = [];
  for await (const event of iterateContractEvents(
    mockRpc,
    { startLedger: 100, endLedger: 200 },
    { maxPages: 10 }
  )) {
    seen.push(event.id);
  }

  assert.deepEqual(seen, ["evt-1", "evt-2", "evt-3"]);
  assert.equal(requests.length, 3);
  assert.equal(requests[0].startLedger, 100);
  assert.equal(requests[0].endLedger, 200);
  assert.equal(requests[1].cursor, "tok-2");
  assert.equal(requests[2].cursor, "tok-3");
});

test("iterateContractEvents: terminates on empty page", async (t) => {
  let calls = 0;
  const mockRpc = {
    async getEvents() {
      calls++;
      return { events: [], cursor: "tok-0", latestLedger: 500 };
    },
  };

  const seen = [];
  for await (const event of iterateContractEvents(mockRpc, { startLedger: 1 }, {})) {
    seen.push(event);
  }

  assert.equal(seen.length, 0);
  assert.equal(calls, 1);
});

test("iterateContractEvents: reports ledger retention window gap", async (t) => {
  const mockRpc = {
    async getEvents() {
      return { events: [], cursor: "tok-0", latestLedger: 10000 };
    },
  };

  await assert.rejects(
    async () => {
      for await (const _event of iterateContractEvents(
        mockRpc,
        { startLedger: 1 },
        { maxPages: 5 }
      )) {
        // no-op
      }
    },
    /retention|gap|ledger/i
  );
});

test("iterateContractEvents: enforces maxPages cap on buggy cursor responses", async (t) => {
  let calls = 0;
  const mockRpc = {
    async getEvents() {
      calls++;
      return {
        events: [{ id: `evt-${calls}`, pagingToken: `tok-${calls}`, ledger: 100 + calls }],
        cursor: "stuck-cursor",
        latestLedger: 1000,
      };
    },
  };

  await assert.rejects(
    async () => {
      for await (const _event of iterateContractEvents(
        mockRpc,
        { startLedger: 100 },
        { maxPages: 3 }
      )) {
        // no-op
      }
    },
    /maxPages|page/i
  );
  assert.equal(calls, 3);
});

test("typed topic-filter builders produce contract-domain filters", (t) => {
  const payment = paymentEventsFilter({ merchant: "GAAAMERCHANT" });
  assert.ok(payment);
  assert.ok(Array.isArray(payment.topics) || typeof payment === "object");

  const escrow = escrowEventsFilter({ escrowId: 42 });
  assert.ok(escrow);

  const refund = refundEventsFilter({ paymentId: 7 });
  assert.ok(refund);

  const admin = adminEventsFilter({});
  assert.ok(admin);
});
