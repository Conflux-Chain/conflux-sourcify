import { parentPort } from "node:worker_threads";
import { Severity } from "../alert/formatter/types";
import { defaultManager } from "../alert/manager";
import logger from "../log/logger";

const windowMs = 10 * 60 * 1000;
const maxVersions = 20;
type Reason = "unlisted" | "missing" | "digest" | "unsafe" | "manifest";
type Issue = { type: "compiler-issue"; reason: Reason; compiler: string };

// Workers have separate module state. Only the main thread aggregates and sends.
export function reportCompilerIssue(reason: Reason, compiler: string) {
  const issue: Issue = { type: "compiler-issue", reason, compiler };
  if (parentPort) parentPort.postMessage(issue);
  else compilerAlerts.handle(issue);
}

function notify(title: string, content: string, severity: Severity) {
  const level =
    severity === Severity.Low
      ? "info"
      : severity === Severity.Medium
        ? "warn"
        : "error";
  logger.log(level, title, { content });
  const names = (process.env.COMPILER_ALERT_CHANNELS || "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  for (const name of new Set(names)) {
    const channel = defaultManager().channel(name);
    if (!channel) {
      logger.warn("Compiler alert channel unavailable", { channel: name });
      continue;
    }
    // Never propagate delivery failures or log credentials from transport errors.
    void channel.send({ title, content, severity }).catch(() => {
      logger.warn("Compiler alert delivery failed", { channel: name });
    });
  }
}

export class CompilerAlerts {
  private readonly recent = new Set<string>();
  private readonly demand = new Map<string, number>();
  private overflow = 0;

  handle = (issue: Issue) => {
    if (issue?.type !== "compiler-issue") return;
    const { reason, compiler } = issue;
    const label = `${process.platform}-${process.arch} ${compiler}`;
    if (reason === "unlisted") {
      // Request-controlled cardinality: one bounded report per window.
      if (!this.demand.size) {
        setTimeout(() => this.flushDemand(), windowMs).unref();
      }
      if (this.demand.size >= maxVersions && !this.demand.has(label)) {
        this.overflow++;
      } else {
        this.demand.set(label, (this.demand.get(label) || 0) + 1);
      }
      return;
    }

    const key = `${reason} ${label}`;
    if (this.recent.has(key)) return;
    this.recent.add(key);
    setTimeout(() => this.recent.delete(key), windowMs).unref();
    notify(
      `Compiler check failed: ${reason}`,
      label,
      reason === "missing" ? Severity.Medium : Severity.High,
    );
  };

  private flushDemand() {
    const lines = Array.from(
      this.demand,
      ([label, count]) => `${label} x${count}`,
    );
    if (this.overflow) lines.push(`Other requests: ${this.overflow}`);
    this.demand.clear();
    this.overflow = 0;
    notify("Unlisted compiler requests", lines.join("\n"), Severity.Low);
  }
}

export const compilerAlerts = new CompilerAlerts();
