import { View, div } from "gpui-kit";
import { exec, appHome, checking, props, nextCommand } from "herdr";
import { createLogger, failureKind, renderSteps } from "./logging.js";
import { WorkSync, boardShown, showBoard } from "./sync.js";
import { WorkBoard } from "./board.js";
import { nav } from "./nav.js";
import { BoardHelp } from "./help.js";

const SLOW_RENDER_MS = 30;

export default class Work extends View {
  init(_props, cx) {
    const layoutProps = props();
    this.role = layoutProps?.role;
    if (!checking()) {
      this.log = createLogger(exec, appHome());
      this.log.record(
        "init role=" +
          (["sync", "board", "nav"].includes(this.role)
            ? this.role
            : "unknown"),
      );
      cx.spawn(async () => {
        await this.log.flush();
      });
      // A render can enqueue a diagnostic, but must not start a task itself.
      cx.timer.every(3000, async () => {
        this.reportInterruptedRender();
        await this.log.flush();
      });
    }
    try {
      if (this.role === "sync") {
        this.inner = new WorkSync();
        this.inner.init(layoutProps, cx);
        if (!checking())
          cx.spawn(async () => {
            for (;;) {
              if ((await nextCommand()) !== "toggle-board") continue;
              // layout() is stale inside tasks; render keeps lastView current.
              this.lastView =
                this.lastView === "board" ? "workspaces" : "board";
              showBoard(this.lastView === "board");
            }
          });
      } else if (this.role === "help") {
        this.inner = new BoardHelp();
        this.inner.init(layoutProps, cx);
      } else if (this.role === "board") {
        this.inner = new WorkBoard();
        this.inner.init(layoutProps, cx);
      }
    } catch (e) {
      this.log?.record("init error=" + failureKind(e));
      console.error("hubboard init: " + failureKind(e));
      throw e;
    }
  }
  recordSlowRender(trail, end) {
    const now = Date.now(),
      ms = end - trail.started;
    if (ms < SLOW_RENDER_MS || now - (this.lastSlowLog ?? 0) < 60_000) return;
    this.lastSlowLog = now;
    this.log?.record(
      this.role +
        " render slow ms=" +
        ms +
        " steps=" +
        renderSteps(trail.started, trail.steps, end),
    );
  }
  // The host's interrupt skips catch blocks, so a render left unfinished is reported afterwards.
  reportInterruptedRender() {
    const trail = this.inner?.trail;
    if (!trail) return;
    this.inner.trail = null;
    const last = trail.steps.at(-1);
    this.log?.record(
      this.role +
        " render interrupted phase=" +
        (last?.phase ?? "start") +
        " reached_after_ms=" +
        ((last?.at ?? trail.started) - trail.started) +
        " steps=" +
        renderSteps(trail.started, trail.steps, last?.at ?? trail.started),
    );
  }
  render(cx) {
    try {
      if (this.role === "nav" || this.role === "sync") {
        const selected = boardShown() ? "board" : "workspaces";
        // Observe actual layout transitions once, through the always-mounted sync copy.
        if (this.role === "sync" && selected !== this.lastView) {
          this.lastView = selected;
          this.log?.record("view=" + selected);
        }
      }
      let result;
      if (this.role === "board" || this.role === "help") {
        this.reportInterruptedRender();
        const started = Date.now();
        const trail = { started, steps: [] };
        this.inner.trail = trail;
        result = this.inner.render(cx);
        this.inner.trail = null;
        this.recordSlowRender(trail, Date.now());
      } else if (this.role === "nav") result = nav();
      else result = div();
      this.lastRenderError = null;
      return result;
    } catch (e) {
      const reason = failureKind(e);
      if (reason !== this.lastRenderError) {
        this.lastRenderError = reason;
        this.log?.record("render error=" + reason);
        console.error("hubboard render: " + reason);
      }
      throw e;
    }
  }
  close(cx) {
    return this.inner?.close?.(cx);
  }
}
