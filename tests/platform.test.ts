import { describe, expect, test } from "bun:test";
import { descendants, isCompilerServer, type Proc } from "../src/platform";
import { macos, parseLoadAvg, parseSwapIoMb } from "../src/platform/macos";

describe("isCompilerServer", () => {
  test.each([
    "/usr/local/share/dotnet/sdk/10.0.400/Roslyn/bincore/VBCSCompiler -pipename:abc",
    "/opt/homebrew/bin/dotnet /usr/local/share/dotnet/sdk/10.0.400/Roslyn/bincore/VBCSCompiler.dll -pipename:abc",
    "dotnet /sdk/MSBuild.dll /noautoresponse /nologo /nodemode:1 /nodeReuse:true",
    "dotnet /sdk/Sdks/Microsoft.NET.Sdk.Razor/tools/rzc.dll server -p abc",
  ])("matches %s", (cmd) => expect(isCompilerServer(cmd)).toBe(true));

  // The 2026-11-02 bug: these mention the name but are not the server. Killing them killed a shell.
  test.each([
    "/bin/zsh -c bash -c 'exec -a /fake/VBCSCompiler sleep 300'",
    "grep VBCSCompiler",
    "vim notes-about-VBCSCompiler.md",
    "dotnet build /nodemode:1",
    "dotnet /sdk/MSBuild.dll build.proj",
    "/Users/x/.local/bin/claude --resume",
  ])("does not match %s", (cmd) => expect(isCompilerServer(cmd)).toBe(false));
});

describe("descendants", () => {
  test("walks the whole tree", () => {
    const procs = [
      [2, 1, "a"],
      [3, 2, "b"],
      [4, 3, "c"],
      [5, 1, "other"],
    ].map(([pid, ppid, command]) => ({ pid, ppid, rssKb: 0, cpuSec: 0, elapsedSec: 0, command }) as Proc);
    expect(
      descendants(procs, 2)
        .map((p) => p.pid)
        .sort(),
    ).toEqual([3, 4]);
  });
});

import { homebrewStablePath } from "../src/install";

test("Homebrew installs link to the version-independent opt path", () => {
  // Real paths on this machine only exist if bouncer is brew-installed, so test the mapping shape.
  expect(homebrewStablePath("/Users/x/.bouncer/bouncer")).toBeNull();
  expect(homebrewStablePath("/usr/local/bin/bouncer")).toBeNull();
  const brewDotnet = "/opt/homebrew/Cellar/dotnet/10.0.400/bin/dotnet";
  const expected = "/opt/homebrew/opt/dotnet/bin/dotnet";
  const { existsSync } = require("node:fs");
  expect(homebrewStablePath(brewDotnet)).toBe(existsSync(expected) ? expected : null);
});

describe("load and swap readings", () => {
  test("parseLoadAvg takes the one-minute figure", () => {
    expect(parseLoadAvg("{ 44.12 51.99 45.10 }")).toBe(44.12);
    expect(parseLoadAvg("")).toBe(0);
    expect(parseLoadAvg("{ nonsense }")).toBe(0);
  });

  test("parseSwapIoMb adds swap-ins and swap-outs using the page size vm_stat states", () => {
    const vmStat = [
      "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
      "Pages free:                               12345.",
      "Pageins:                                43532727.",
      "Swapins:                                    1000.",
      "Swapouts:                                   3000.",
    ].join("\n");
    expect(parseSwapIoMb(vmStat)).toBe((4000 * 16384) / 1024 ** 2);
    expect(parseSwapIoMb("")).toBe(0);
  });

  test.skipIf(process.platform !== "darwin")("the real sampler reads a load average and a core count", () => {
    const s = macos.sampleLoad();
    expect(s.cores).toBeGreaterThan(0);
    expect(s.loadAvg1).toBeGreaterThan(0);
    expect(s.swapIoMb).toBeGreaterThanOrEqual(0);
    expect(s.freePercent).toBeGreaterThan(0);
  });
});
