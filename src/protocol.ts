// Wire protocol v1: newline-delimited JSON over a unix socket.
// A client connection that admitted a job IS the lease: if it closes, the job is released.

export const PROTOCOL_VERSION = 1;

export type Priority = "normal" | "high";
export type JobState = "queued" | "running" | "done" | "preempted" | "reaped" | "cancelled";
export type Load = "green" | "yellow" | "red";

export type ClientMsg =
  | {
      op: "admit";
      slot: string;
      cmd: string;
      cwd: string;
      session: string;
      pid: number;
      /** False for commands that must not be killed and rerun (migrations, publish, installs). */
      preemptible?: boolean;
    }
  | { op: "started"; job: number; childPid: number }
  | { op: "done"; job: number; exitCode: number }
  | { op: "requeue"; job: number }
  | { op: "probe"; slots: string[]; session: string }
  | { op: "prioritize"; session?: string; job?: number; cwd?: string; clear?: boolean }
  | { op: "cancel"; job: number }
  | { op: "status" }
  | { op: "history"; limit: number }
  | {
      op: "schedule";
      argv: string[];
      cwd: string;
      env: Record<string, string>;
      session: string;
      at: number | null;
      whenIdle: boolean;
    }
  | { op: "scheduled"; all?: boolean }
  | { op: "unschedule"; id: number };

export interface ScheduledRecord {
  id: number;
  argv: string[];
  cwd: string;
  env: Record<string, string>;
  session: string;
  at: number | null;
  whenIdle: boolean;
  createdAt: number;
  state: "pending" | "running" | "done" | "failed" | "cancelled";
  startedAt: number | null;
  endedAt: number | null;
  exitCode: number | null;
  logPath: string;
}

export interface JobView {
  id: number;
  slot: string;
  session: string;
  cmd: string;
  cwd: string;
  priority: Priority;
  state: JobState;
  waitReason?: string;
  position?: number;
  elapsedMs: number;
  rssMb: number;
  preemptCount: number;
}

export interface StatusSnapshot {
  /** Daemon build version; the CLI warns when it differs from its own. */
  version: string;
  pid: number;
  startedAt: number;
  load: Load;
  pressureLevel: number;
  freePercent: number;
  swapUsedMb: number;
  swapTotalMb: number;
  /** Optional: a daemon older than the CLI does not send these. */
  loadAvg1?: number;
  cores?: number;
  swapMbPerSec?: number;
  /** Why the load is not green, e.g. "CPU load 44.1 on 18 cores". */
  loadCause?: string;
  maxConcurrent: number;
  slots: { name: string; capacity: number; used: number }[];
  running: JobView[];
  queued: JobView[];
  prioritized: { session: string; until: number }[];
  jetsamSinceStart: number;
  topProcesses: { name: string; count: number; rssMb: number }[];
  /** Heavy builds running without Bouncer's say-so; they occupy slots. */
  external: { pid: number; slot: string; command: string; rssMb: number; elapsedSec: number }[];
  sessions: {
    pid: number;
    kind: "claude" | "codex";
    sessionId?: string;
    cwd?: string;
    rssMb: number;
    elapsedSec: number;
    idleSec: number;
  }[];
  advice: string[];
  /** -1 when unknown. */
  diskFreeGb: number;
}

export interface JobRecord {
  id: number;
  slot: string;
  session: string;
  cwd: string;
  cmd: string;
  priority: Priority;
  state: JobState;
  queuedAt: number;
  startedAt: number | null;
  endedAt: number | null;
  peakRssMb: number;
  exitCode: number | null;
  preemptCount: number;
}

export type ServerMsg =
  | { type: "queued"; job: number; position: number; reason: string }
  | { type: "run"; job: number }
  | { type: "preempt"; job: number; by: number }
  | { type: "reap"; job: number; reason: string }
  | { type: "probe"; wouldRun: boolean; reason: string }
  | { type: "ok"; message?: string }
  | { type: "error"; message: string }
  | { type: "status"; status: StatusSnapshot }
  | { type: "history"; jobs: JobRecord[] }
  | { type: "scheduled"; items: Omit<ScheduledRecord, "env">[] };

export type Envelope<T> = T & { v: typeof PROTOCOL_VERSION };
