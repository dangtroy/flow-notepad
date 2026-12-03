import { describe, expect, it, vi } from "vitest";

import { withRetry } from "./ai.server";

describe("withRetry", () => {
  it("retries a busy model, then returns its answer", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error("AI gateway error 503 gemini: overloaded"))
      .mockResolvedValueOnce("ok");
    await expect(withRetry(run, [0, 0])).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does not retry a bad request", async () => {
    const run = vi.fn().mockRejectedValue(new Error("AI gateway error 400 gemini: bad"));
    await expect(withRetry(run, [0, 0])).rejects.toThrow("400");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("gives up after the last wait", async () => {
    const run = vi.fn().mockRejectedValue(new Error("AI gateway error 429 gemini: quota"));
    await expect(withRetry(run, [0, 0])).rejects.toThrow("429");
    expect(run).toHaveBeenCalledTimes(3);
  });
});
