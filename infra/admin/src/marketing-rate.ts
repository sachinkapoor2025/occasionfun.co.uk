/**
 * Test-send limits. Adjust these constants; callers should not hard-code the numbers.
 * A rolling window keeps only timestamps still inside windowMs.
 * Defaults: 5 messages per administrator and 3 per recipient in 15 minutes.
 * Connection tests do not call reserveTestSend.
 */
export const TEST_SEND_LIMITS = {
  windowMs: 15 * 60 * 1000,
  perAdmin: 5,
  perRecipient: 3,
};

export type TestSendLimits = typeof TEST_SEND_LIMITS;

export type RateRecord = {
  stamps: number[];
  version: number;
};

export type RateWrite = {
  key: string;
  expectedVersion: number | null;
  stamps: number[];
  expiresAt: number;
};

export type RateStore = {
  get(key: string): Promise<RateRecord | null>;
  commit(writes: readonly RateWrite[]): Promise<void>;
};

function fresh(record: RateRecord | null, nowMs: number, windowMs: number): number[] {
  if (!record) return [];
  return record.stamps.filter((stamp) => nowMs - stamp < windowMs);
}

export function isRateConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error && typeof error.name === "string" ? error.name : "";
  if (name === "ConditionalCheckFailedException") return true;
  if (name !== "TransactionCanceledException") return false;
  const reasons = "CancellationReasons" in error ? error.CancellationReasons : undefined;
  if (!Array.isArray(reasons)) return true;
  return reasons.some((reason) => {
    if (!reason || typeof reason !== "object" || !("Code" in reason)) return false;
    return reason.Code === "ConditionalCheckFailed";
  });
}

/**
 * Reserves one test send for the administrator and the recipient together.
 * The commit is atomic: either both counters move or neither does.
 * Conflicts retry. After the retry budget the attempt is refused, so a race cannot send.
 */
export async function reserveTestSend(
  store: RateStore,
  input: { actor: string; recipient: string; nowMs: number },
  limits: TestSendLimits = TEST_SEND_LIMITS,
): Promise<"reserved" | "limited"> {
  const adminKey = `admin#${input.actor}`;
  const recipientKey = `recipient#${input.recipient}`;
  const expiresAt = Math.floor(input.nowMs / 1000) + Math.ceil(limits.windowMs / 1000) + 60;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const [admin, recipient] = await Promise.all([store.get(adminKey), store.get(recipientKey)]);
    const adminStamps = fresh(admin, input.nowMs, limits.windowMs);
    const recipientStamps = fresh(recipient, input.nowMs, limits.windowMs);
    if (adminStamps.length >= limits.perAdmin || recipientStamps.length >= limits.perRecipient) {
      return "limited";
    }
    try {
      await store.commit([
        {
          key: adminKey,
          expectedVersion: admin?.version ?? null,
          stamps: [...adminStamps, input.nowMs],
          expiresAt,
        },
        {
          key: recipientKey,
          expectedVersion: recipient?.version ?? null,
          stamps: [...recipientStamps, input.nowMs],
          expiresAt,
        },
      ]);
      return "reserved";
    } catch (error) {
      if (!isRateConflict(error)) throw error;
    }
  }
  return "limited";
}

/** Serialises commits so tests can prove the conditional write under concurrent calls. */
export function createMemoryRateStore(): RateStore {
  const items = new Map<string, RateRecord>();
  let tail = Promise.resolve();
  function exclusive<T>(work: () => T): Promise<T> {
    const run = tail.then(() => work());
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
  return {
    get(key) {
      return exclusive(() => {
        const found = items.get(key);
        return found ? { stamps: [...found.stamps], version: found.version } : null;
      });
    },
    commit(writes) {
      return exclusive(() => {
        for (const write of writes) {
          const current = items.get(write.key) ?? null;
          if ((current?.version ?? null) !== write.expectedVersion) {
            const error = new Error("conflict");
            error.name = "ConditionalCheckFailedException";
            throw error;
          }
        }
        for (const write of writes) {
          items.set(write.key, {
            stamps: [...write.stamps],
            version: (write.expectedVersion ?? 0) + 1,
          });
        }
      });
    },
  };
}
