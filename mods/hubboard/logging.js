// Shared mod log: no request arguments, payloads, identifiers, or raw stderr.
const WRITE_LOG =
  'umask 077\ndir=$1\nshift\nmkdir -p "$dir" || exit 1\nlog="$dir/mods.log"\nif [ -f "$log" ] && [ "$(wc -c < "$log")" -ge 1048576 ]; then\n  mv -f "$log" "$log.1" || exit 1\nfi\nprintf \'%s\\n\' "$@" >> "$log"';

// Milliseconds spent in each render step, with every column folded into "columns".
export function renderSteps(started, steps, end) {
  const spent = new Map();
  steps.forEach(({ phase, at }, i) => {
    const name = phase.startsWith("column:") ? "columns" : phase;
    const next = steps[i + 1]?.at ?? end;
    spent.set(name, (spent.get(name) ?? 0) + next - at);
  });
  const first = steps[0]?.at ?? end;
  return [["start", first - started], ...spent]
    .map(([name, ms]) => name + ":" + ms)
    .join(" ");
}

export function failureKind(error) {
  const s = String(error?.message ?? error ?? "");
  if (s === "interrupted") return "interrupted";
  if (/needs fields/i.test(s)) return "needs-fields";
  if (/rate limit|HTTP\s+429/i.test(s)) return "rate-limited";
  if (/unexpected github work identity|work identity unavailable/i.test(s))
    return "identity-mismatch";
  if (
    /HTTP\s+401|unauthorized|authentication|credentials|not logged in/i.test(s)
  )
    return "authentication";
  if (/HTTP\s+403|forbidden|permission denied/i.test(s)) return "permission";
  if (/timed?\s*out|deadline exceeded/i.test(s)) return "timeout";
  if (
    /could not resolve|connection refused|network|connection reset|TLS|SSL/i.test(
      s,
    )
  )
    return "network";
  if (/not found|HTTP\s+404/i.test(s)) return "not-found";
  if (/pagination|page limit|cursor/i.test(s)) return "pagination";
  if (/JSON|unexpected token|parse/i.test(s)) return "invalid-json";
  if (/incomplete|partial|unexpected .*response|not returned/i.test(s))
    return "incomplete-response";
  if (/not a function|not defined|cannot read propert/i.test(s)) {
    const symbol = s.match(
      /\b([A-Za-z_$][\w$]{0,60}) is (?:not defined|not a function)/,
    )?.[1];
    return symbol ? "runtime:" + symbol : "runtime-error";
  }
  return "failed";
}

export function operationFor(command, args) {
  if (/(^|\/)twg$/.test(command))
    return (
      "jira." +
      ({
        query: "search",
        "bulk-get": "bulk",
        get: "detail",
        transition: args.includes("--transition-id") ? "move" : "transitions",
      }[args[2]] ?? "request")
    );
  if (args.includes("graphql")) {
    const query = args.find((a) => a.startsWith("query=")) ?? "";
    if (query.includes("authored:search") || query.includes("reviewing:search"))
      return "github.search";
    if (query.includes("missing:nodes")) return "github.reconcile";
    if (query.includes("p0:node")) return "github.checks";
    if (query.includes("r0:repository")) return "github.worktrees";
    if (query.includes("pr:node")) return "github.detail";
    return "github.identity";
  }
  return "github.workspace";
}

function requestResult(result, op) {
  const code = result?.code;
  const stderr = String(result?.stderr ?? "");
  const status = stderr.match(/\bHTTP\s+(\d{3})\b/i)?.[1];
  let reason = "";
  if (
    op === "github.workspace" &&
    /no pull requests found for branch/i.test(stderr)
  )
    reason = "no-pr";
  else if (code === 3 && op === "jira.bulk") reason = "partial";
  else if (code !== 0) reason = failureKind(stderr);
  // GraphQL can report application-level errors with HTTP 200 / CLI exit 0.
  if (op.startsWith("github.") && op !== "github.workspace") {
    try {
      const body = JSON.parse(result.stdout);
      if (Array.isArray(body.errors) && body.errors.length) {
        const errors = body.errors;
        const field = errors
          .map(
            (e) =>
              String(e?.message ?? "").match(
                /Field ['"`]([A-Za-z_][A-Za-z0-9_]{0,60})['"`] doesn't exist/,
              )?.[1],
          )
          .find(Boolean);
        reason = field
          ? "graphql-unknown-field:" + field
          : errors.some((e) => e?.type === "RATE_LIMITED")
            ? "rate-limited"
            : "graphql-error";
      }
    } catch {
      if (code === 0) reason = "invalid-json";
    }
  }
  return (
    "exit=" +
    (Number.isInteger(code) ? code : "unknown") +
    (status ? " http=" + status : "") +
    (reason ? " reason=" + reason : "")
  );
}

export function createLogger(exec, appHome) {
  const queue = [];
  let flushing = false;
  return {
    record(message) {
      // Only call with controlled metadata, never with a command or API response.
      if (queue.length >= 256) queue.shift();
      queue.push(new Date().toISOString() + " hubboard " + message);
    },
    instrument(remoteExec) {
      return async (command, args, options) => {
        const op = operationFor(command, args),
          start = Date.now();
        try {
          const result = await remoteExec(command, args, options);
          this.record(
            op +
              " duration_ms=" +
              (Date.now() - start) +
              " " +
              requestResult(result, op),
          );
          return result;
        } catch (error) {
          this.record(
            op +
              " duration_ms=" +
              (Date.now() - start) +
              " error=" +
              failureKind(error),
          );
          throw error;
        }
      };
    },
    async flush() {
      if (flushing || !queue.length) return;
      flushing = true;
      const lines = queue.splice(0);
      try {
        const result = await exec(
          "/bin/sh",
          ["-c", WRITE_LOG, "work-log", appHome + "/logs", ...lines],
          { timeout: 5000 },
        );
        if (result.code !== 0) throw Error("log write failed");
      } catch {
        // Logging is best effort; never interrupt sync or retry an unbounded queue.
        queue.unshift(...lines);
        if (queue.length > 256) queue.splice(0, queue.length - 256);
      } finally {
        flushing = false;
      }
    },
  };
}
