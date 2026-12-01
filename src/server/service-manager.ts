/**
 * Cross-Platform Auto-Startup Service Manager for Plan-TaskOS Observatory.
 * Supports Windows (ONLOGON Scheduled Task / HKCU Run + silent VBS launcher),
 * Linux (`systemd` user unit `~/.config/systemd/user/plan-taskos.service`),
 * and macOS (`launchd` LaunchAgent).
 *
 * Public API barrel — implementation lives in service-manager-types /
 * service-manager-render / service-manager-actions.
 */

export {
  WINDOWS_RUN_KEY,
  WINDOWS_RUN_VALUE,
  WINDOWS_TASK_NAME,
  LAUNCHD_LABEL,
  SYSTEMD_UNIT_NAME,
} from "./service-manager-types.js";
export type { ServiceMechanism, ServiceActionResult, ServiceSpec, ServiceStatus } from "./service-manager-types.js";

export {
  defaultTaskosHomeDir,
} from "./service-manager-types.js";

export {
  renderLaunchdPlist,
  renderSystemdUnit,
  renderWindowsLauncherVbs,
} from "./service-manager-render.js";

export {
  defaultPidFilePath,
  getServiceStatus,
  installAutostartService,
  isCompiledBinary,
  readPidFile,
  resolveServiceSpec,
  stopObservatoryDaemon,
  uninstallAutostartService,
} from "./service-manager-api.js";
