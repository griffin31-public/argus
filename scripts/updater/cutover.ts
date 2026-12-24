const steps = [
  "preflight",
  "prepare",
  "approve",
  "image",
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
export async function cutover(run: (step: Step) => Promise<void>, failed: (step: Step, e: unknown) => void = () => {}) {
  let current: Step = "preflight";
  let going: Step = "preflight";
  const back = (step: Step) => {
    going = step;
    return run(step);
  };
  try {
    for (const step of steps) {
      current = step;
      await run(step);
    }
    return "succeeded";
  } catch (e) {
    failed(current, e);
    try {
      switch (current) {
        case "start":
        case "verify":
          await back("stopCandidate");
          await back("restore");
          break;
        case "switch":
        case "snapshot":
          break;
        case "drain":
          await back("release");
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
      await back("revert");
      await back("verifyOld");
      await back("release");
      await back("heartbeat");
      await back("finish");
      return "rolled-back";
    } catch (e) {
      failed(going, e);
      return "manual";
    }
  }
}
