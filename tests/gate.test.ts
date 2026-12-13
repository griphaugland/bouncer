import { describe, expect, test } from "bun:test";
import { assessLoad, classifyLoad, SwapMeter } from "../src/gate";
import type { LoadSample } from "../src/platform";
import { DEFAULT_POLICY, type Policy } from "../src/policy";

const calm: LoadSample = {
  pressureLevel: 1,
  freePercent: 60,
  swapUsedMb: 0,
  swapTotalMb: 0,
  swapIoMb: 0,
  loadAvg1: 4,
  cores: 18,
};
const policy: Policy = DEFAULT_POLICY;
const withGate = (gate: Partial<Policy["gate"]>): Policy => ({ ...policy, gate: { ...policy.gate, ...gate } });

describe("assessLoad", () => {
  test("a calm machine is green", () => {
    expect(assessLoad(calm, policy)).toEqual({ load: "green", cause: "" });
  });

  test("memory still decides red and yellow as before", () => {
    expect(classifyLoad({ ...calm, pressureLevel: 4 }, policy)).toBe("red");
    expect(classifyLoad({ ...calm, freePercent: 11 }, policy)).toBe("red");
    expect(classifyLoad({ ...calm, pressureLevel: 2 }, policy)).toBe("yellow");
    expect(assessLoad({ ...calm, freePercent: 24 }, policy)).toEqual({
      load: "yellow",
      cause: "memory pressure elevated",
    });
  });

  // 2026-12-08: free memory 36-59%, pressure normal, load average 44 on 18 cores. The gate said green.
  test("the day the Mac fried reads yellow, and says why", () => {
    const fried: LoadSample = { ...calm, freePercent: 36, loadAvg1: 44.12, swapUsedMb: 17_983, swapTotalMb: 18_432 };
    expect(assessLoad(fried, policy)).toEqual({ load: "yellow", cause: "CPU load 44.1 on 18 cores" });
  });

  test("the CPU limit scales with the core count", () => {
    expect(classifyLoad({ ...calm, loadAvg1: 26.9 }, policy)).toBe("green");
    expect(classifyLoad({ ...calm, loadAvg1: 27 }, policy)).toBe("yellow");
    expect(classifyLoad({ ...calm, loadAvg1: 12, cores: 8 }, policy)).toBe("yellow");
  });

  test("CPU load never gives red, however high: red stops running work", () => {
    expect(classifyLoad({ ...calm, loadAvg1: 900 }, policy)).toBe("yellow");
  });

  test("once CPU load tripped the gate it has to fall 10% below the limit to clear it", () => {
    const hovering = { ...calm, loadAvg1: 25 }; // limit 27, release 24.3
    expect(classifyLoad(hovering, policy, 0, "green")).toBe("green");
    expect(classifyLoad(hovering, policy, 0, "yellow")).toBe("yellow");
    expect(classifyLoad({ ...calm, loadAvg1: 24 }, policy, 0, "yellow")).toBe("green");
  });

  test("sustained swap traffic gives yellow; a full but quiet swap does not", () => {
    const fullSwap = { ...calm, swapUsedMb: 17_983, swapTotalMb: 18_432 };
    expect(classifyLoad(fullSwap, policy, 0)).toBe("green");
    expect(classifyLoad(fullSwap, policy, 19.9)).toBe("green");
    expect(assessLoad(fullSwap, policy, 63.4)).toEqual({ load: "yellow", cause: "swapping 63 MB/s" });
    expect(classifyLoad(fullSwap, policy, 5000)).toBe("yellow");
  });

  test("0 turns a signal off", () => {
    expect(classifyLoad({ ...calm, loadAvg1: 900 }, withGate({ yellowLoadPerCore: 0 }))).toBe("green");
    expect(classifyLoad(calm, withGate({ yellowSwapMbPerSec: 0 }), 5000)).toBe("green");
  });

  test("a sample without a core count (a failed read) never trips the CPU limit", () => {
    expect(classifyLoad({ ...calm, loadAvg1: 50, cores: 0 }, policy)).toBe("green");
  });

  test("memory is named before CPU when both are bad: it is the one that can crash the Mac", () => {
    expect(assessLoad({ ...calm, pressureLevel: 2, loadAvg1: 60 }, policy).cause).toBe("memory pressure elevated");
  });
});

describe("SwapMeter", () => {
  test("reports nothing until half a window has been seen, so one burst cannot trip the gate", () => {
    const m = new SwapMeter(20_000);
    expect(m.push(0, 1000)).toBe(0);
    expect(m.push(2000, 3000)).toBe(0); // 1000 MB/s, but only 2 s of evidence
    expect(m.push(10_000, 3000)).toBe(200); // averaged over the 10 s seen
  });

  test("averages over the window and forgets what fell out of it", () => {
    const m = new SwapMeter(20_000);
    let rate = 0;
    for (let t = 0; t <= 20_000; t += 2000) rate = m.push(t, t / 100); // 10 MB/s
    expect(rate).toBeCloseTo(10, 5);
    for (let t = 22_000; t <= 60_000; t += 2000) rate = m.push(t, 200); // traffic stops
    expect(rate).toBe(0);
  });

  test("a counter that goes backwards (a failed read) starts over instead of reporting a negative rate", () => {
    const m = new SwapMeter(20_000);
    m.push(0, 5000);
    m.push(10_000, 6000);
    expect(m.push(12_000, 0)).toBe(0);
    expect(m.push(14_000, 6100)).toBe(0);
    expect(m.push(30_000, 6100)).toBeGreaterThanOrEqual(0);
  });
});
