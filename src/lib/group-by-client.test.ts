import { describe, expect, it } from "vitest";

import { groupByClient } from "./pad-rules";

describe("groupByClient", () => {
  it("puts bigger groups first, no-client last, keeps row order", () => {
    const rows = ["a1", "x1", "b1", "a2", "b2", "b3"];
    const client = (r: string) => (r.startsWith("x") ? null : r[0]!);
    expect(groupByClient(rows, client)).toEqual([
      { client: "b", rows: ["b1", "b2", "b3"] },
      { client: "a", rows: ["a1", "a2"] },
      { client: null, rows: ["x1"] },
    ]);
  });
});
