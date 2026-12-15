// Firewall IPC handlers.
//
// Network connection monitoring and blocking. Rules live in SQLite and are
// checked against every outbound request before it leaves the machine.

import { registerIpc } from "../ipc-registry";
import {
  listFirewallRules,
  addFirewallRule,
  removeFirewallRule,
  checkFirewall,
  seedFirewallRules,
} from "../services/firewall";

export function registerFirewallHandlers(): void {
  // Seed built-in rules on first registration.
  seedFirewallRules();

  registerIpc("firewall:list", () => listFirewallRules());

  registerIpc("firewall:add", (_e, input) => addFirewallRule(input));

  registerIpc("firewall:remove", (_e, input) => ({
    ok: removeFirewallRule(input.id),
  }));

  registerIpc("firewall:check", (_e, input) => ({
    action: checkFirewall(input.url),
  }));
}
