import type { LoadSample } from "./platform";
import type { Policy } from "./policy";
import type { Load } from "./protocol";

/**
 * The gate: turns what the machine reports into green / yellow / red.
 *
 * Memory decides all three states. CPU load and swap activity can only raise green to yellow
 * ("one heavy job at a time"), never to red: red stops running work, and a busy CPU or a burst of
 * swapping is no reason to throw a half-finished build away.
 *
 * Why memory alone was not enough (2026-12-08): free memory read 36-59% and the kernel's pressure
 * level read normal, so the gate stayed green while the load average sat at 44 on 18 cores and
 * every build crawled.
 */

// Integration tests pin the load so they don't depend on how busy the test machine is.
const LOAD_OVERRIDE = process.env.BOUNCER_LOAD_OVERRIDE as Load | undefined;

/** Once CPU load has tripped the gate it must fall this far below the limit to clear it again. */
const CPU_RELEASE = 0.9;

export interface Assessment {
  load: Load;
  /** Why the gate is not green, in words a waiting job can show. Empty when green. */
  cause: string;
}

export function assessLoad(sample: LoadSample, policy: Policy, swapMbPerSec = 0, previous: Load = "green"): Assessment {
  if (LOAD_OVERRIDE === "green" || LOAD_OVERRIDE === "yellow" || LOAD_OVERRIDE === "red") {
    return { load: LOAD_OVERRIDE, cause: LOAD_OVERRIDE === "green" ? "" : "memory pressure elevated" };
  }
  const g = policy.gate;
  if (sample.pressureLevel >= 4 || sample.freePercent < g.redFreePercent) {
    return { load: "red", cause: "memory critical" };
  }
  if (sample.pressureLevel >= 2 || sample.freePercent < g.yellowFreePercent) {
    return { load: "yellow", cause: "memory pressure elevated" };
  }
  if (g.yellowSwapMbPerSec > 0 && swapMbPerSec >= g.yellowSwapMbPerSec) {
    return { load: "yellow", cause: `swapping ${Math.round(swapMbPerSec)} MB/s` };
  }
  if (g.yellowLoadPerCore > 0 && sample.cores > 0) {
    const limit = g.yellowLoadPerCore * sample.cores * (previous === "green" ? 1 : CPU_RELEASE);
    if (sample.loadAvg1 >= limit) {
      return { load: "yellow", cause: `CPU load ${sample.loadAvg1.toFixed(1)} on ${sample.cores} cores` };
    }
  }
  return { load: "green", cause: "" };
}

export function classifyLoad(sample: LoadSample, policy: Policy, swapMbPerSec = 0, previous: Load = "green"): Load {
  return assessLoad(sample, policy, swapMbPerSec, previous).load;
}

/**
 * Swap traffic in MB/s, averaged over a window.
 *
 * How much swap is *used* says nothing: macOS keeps swap full long after the pressure is gone.
 * How fast pages move in and out of it does: that is the machine working from disk instead of
 * memory. The window keeps one short burst from tripping the gate.
 */
export class SwapMeter {
  private samples: { at: number; mb: number }[] = [];

  constructor(private readonly windowMs = 20_000) {}

  /** `cumulativeMb`: swap-ins plus swap-outs since boot. Returns 0 until half a window is seen. */
  push(at: number, cumulativeMb: number): number {
    const last = this.samples[this.samples.length - 1];
    // A counter that went backwards (a failed read reports 0) says nothing about traffic.
    if (last && cumulativeMb < last.mb) this.samples = [];
    this.samples.push({ at, mb: cumulativeMb });
    while (this.samples.length > 2 && at - (this.samples[1] as { at: number }).at >= this.windowMs) {
      this.samples.shift();
    }
    const first = this.samples[0] as { at: number; mb: number };
    const spanMs = at - first.at;
    if (spanMs < this.windowMs / 2) return 0;
    return (cumulativeMb - first.mb) / (spanMs / 1000);
  }
}
