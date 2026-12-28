import { getEnv } from "@/config/env";

/**
 * Commands Argus shows someone who needs the first admin's password or lost theirs. They
 * run on the host, in the Argus folder. Compose names the container itself (for example
 * `argus-argus-1`), so there they go through the service; a container started with
 * `docker run` uses its own name, and from source there is no Docker at all.
 */
function dockerCommand(action: "exec" | "logs"): string | undefined {
  const { ARGUS_CONTAINER_NAME: container, ARGUS_COMPOSE_SERVICE: service } = getEnv();
  if (container) return `docker ${action} ${container}`;
  return service ? `docker compose ${action} ${service}` : undefined;
}

/** Set a new password for this account. */
export function resetPasswordCommand(username: string): string {
  const docker = dockerCommand("exec");
  const command = `bun run auth:reset-password ${username}`;
  return docker ? `${docker} ${command}` : command;
}

/** Find the generated admin password in the container's log; undefined outside a container. */
export function adminPasswordLogCommand(): string | undefined {
  const docker = dockerCommand("logs");
  return docker && `${docker} 2>&1 | grep Admin | tail -1`;
}
