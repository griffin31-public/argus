const steps = [
  "preflight",
  "prepare",
  "approve",
  "build",
  "revalidate",
  "hold",
  "drain",
  "stop",
  "snapshot",
  "switch",
  "start",
  "verify",
  "release",
  "heartbeat",
  "finish",
] as const;
export type Step = (typeof steps)[number] | "stopCandidate" | "restore" | "revert" | "verifyOld";

/** A thrown step may have partially executed. Never infer that stop or release was atomic. */
export async function cutover(run: (step: Step) => Promise<void>) {
  let current: Step = "preflight";
  try {
    for (const step of steps) {
      current = step;
      await run(step);
    }
    return "succeeded";
  } catch {
    try {
      switch (current) {
        case "start":
        case "verify":
          await run("stopCandidate");
          await run("restore");
          break;
        case "switch":
        case "snapshot":
          break;
        case "drain":
          await run("release");
          return "failed";
        case "hold":
        case "stop":
        case "release":
        case "heartbeat":
        case "finish":
          return "manual";
        default:
          return "failed";
      }
      await run("revert");
      await run("verifyOld");
      await run("release");
      await run("heartbeat");
      await run("finish");
      return "rolled-back";
    } catch {
      return "manual";
    }
  }
}
