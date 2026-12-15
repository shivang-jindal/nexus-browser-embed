import type { ParsedProfile } from "./profiles";
import type { VpnTool } from "./tools";

/**
 * Import plans.
 *
 * A plan is the honest handoff: "you have OpenVPN 2.6 installed and this is a
 * WireGuard file, so here is the exact command" - or, when nothing suitable is
 * installed, what to install and why.
 *
 * Nexus generates the command but does not run it. Spawning `openvpn` or
 * `wg-quick` from a browser process would hand a downloaded file the ability to
 * reconfigure the machine's networking with no confirmation step. The command is
 * shown for the user to run themselves.
 */

export type PlanStep = {
  /** 1-based, shown in order. */
  n: number;
  title: string;
  /** Ready-to-paste shell command, or prose when no command applies. */
  command: string | null;
  /** Why this step is needed. */
  why: string;
  /** Set when the step is optional. */
  optional?: boolean;
};

export type ImportPlan = {
  profile: ParsedProfile;
  /** The tool the plan targets, if one was found. */
  target: { id: string; name: string } | null;
  steps: PlanStep[];
  /** Blocking problems - the connection will not work without sorting these. */
  blockers: string[];
  /** Non-blocking cautions. */
  notes: string[];
};

function quote(s: string): string {
  return `"${s.replace(/"/g, '\\"')}"`;
}

/**
 * `sudo` only where it exists.
 *
 * Windows has no sudo on a normal shell, and pasting `sudo openvpn` into
 * cmd.exe produces "sudo is not recognised" — a worse first impression than
 * telling them the command belongs to a different OS.
 */
function sudo(platform: NodeJS.Platform): string {
  return platform === "linux" ? "sudo " : "";
}

export function buildPlan(
  profile: ParsedProfile,
  tools: VpnTool[],
  platform: NodeJS.Platform = process.platform,
): ImportPlan {
  const blockers: string[] = [];
  const notes: string[] = [];
  const steps: PlanStep[] = [];

  // PPTP is refused outright. It is not merely outdated: its authentication is
  // broken by design, so traffic sent over it should be treated as readable by
  // anyone on the path.
  if (profile.protocol === "pptp") {
    blockers.push(
      "PPTP is not offered. Its authentication is broken by design, so a tunnel built on it protects nothing. Use WireGuard or OpenVPN instead.",
    );
  }

  if (!profile.hasCredential) {
    notes.push(
      "No credential is embedded in this file, so you will be prompted for one, or need to supply it alongside.",
    );
  }

  let target: ImportPlan["target"] = null;
  let n = 1;

  const add = (title: string, command: string | null, why: string, optional = false): void => {
    steps.push({ n: n++, title, command, why, optional });
  };

  if (profile.protocol === "wireguard") {
    const wgGui =
      platform === "win32"
        ? tools.find((t) => t.id === "wireguard-windows")
        : undefined;
    const wgCli =
      platform === "linux"
        ? tools.find((t) => t.id === "wireguard-cli")
        : undefined;

    if (wgGui?.found) {
      target = { id: wgGui.id, name: wgGui.name };
      if (wgGui.path) {
        add(
          "Import the tunnel",
          `${quote(wgGui.path)} /installtunnel ${quote(profile.file)}`,
          `Tells WireGuard for Windows to add this profile. Then run the same binary with /installtunnelservice to keep it running after a reboot.`,
        );
      }
      add(
        "Activate it",
        `${quote(wgGui.path!)} /installtunnelservice ${quote(profile.name)}`,
        "Starts the tunnel and keeps it up across reboots.",
      );
    } else if (wgCli?.found) {
      target = { id: wgCli.id, name: wgCli.name };
      add(
        "Bring the interface up",
        `sudo cp ${quote(profile.file)} /etc/wireguard/${quote(`${profile.name}.conf`)} && sudo wg-quick up ${quote(profile.name)}`,
        "wg-quick reads the standard .conf and configures the interface, routes and DNS.",
      );
      add("Bring it down", `sudo wg-quick down ${quote(profile.name)}`, "Tears the tunnel down.", true);
    } else {
      // Nothing installed. The instruction has to be for the platform the user
      // is actually on: wg-quick is a Linux tool and telling a Windows user to
      // run it would send them somewhere that does not exist.
      if (platform === "win32") {
        blockers.push(
          "WireGuard for Windows is not installed. Install it from wireguard.com, then import the profile.",
        );
        add(
          "Install WireGuard for Windows",
          null,
          "Download the installer from wireguard.com and run it. It is the only client on Windows that can raise a tunnel from a .conf file.",
        );
        add(
          "Then activate it",
          null,
          `Open WireGuard, choose ${profile.name} and turn it on. Once installed, run "C:\\Program Files\\WireGuard\\wireguard.exe" /installtunnelservice ${profile.name} from an elevated prompt to keep it up across reboots.`,
        );
      } else {
        blockers.push(
          "WireGuard is not installed. Install wireguard-tools (Debian/Ubuntu: `apt install wireguard-tools`).",
        );
        add(
          "Install wireguard-tools",
          platform === "darwin" ? "brew install wireguard-tools" : "sudo apt install wireguard-tools",
          "wg-quick is what configures the interface, routes and DNS from the .conf.",
        );
        add(
          "Then bring it up",
          `sudo wg-quick up ${quote(profile.name)}`,
          "The same command works after installation.",
        );
      }
    }
  } else if (profile.protocol === "openvpn") {
    const ovpn =
      tools.find((t) => t.id === "openvpn") ??
      tools.find((t) => t.id === "openvpn3");
    const gui =
      platform === "darwin"
        ? tools.find((t) => t.id === "tunnelblick")
        : tools.find((t) => t.id === "openvpn-connect");

    if (gui?.found) {
      target = { id: gui.id, name: gui.name };
      add(
        "Import the profile",
        platform === "win32"
          ? `start "" ${quote(profile.file)}`
          : `open ${quote(profile.file)}`,
        "Opening the file hands it to the client, which is what you want for a GUI client.",
      );
    } else if (ovpn?.found) {
      target = { id: ovpn.id, name: ovpn.name };
      add(
        "Connect",
        `${sudo(platform)}${ovpn.path ?? "openvpn"} --config ${quote(profile.file)}${platform === "linux" ? " --auth-user-pass" : ""}`,
        "Runs the tunnel in the foreground so you can see errors directly.",
        false,
      );
      // systemctl is systemd-only, so this must not appear to a Windows user.
      if (platform === "linux") {
        add(
          "Run it as a service (optional)",
          `sudo systemctl enable --now openvpn-client@${quote(profile.name)}`,
          "Keeps the tunnel up across reboots. Needs the profile installed under /etc/openvpn first.",
          true,
        );
      }
    } else {
      blockers.push(
        "No OpenVPN client was found. Install OpenVPN, or OpenVPN Connect on Windows and macOS.",
      );
      if (platform === "win32") {
        add(
          "Install OpenVPN Connect",
          null,
          "Download it from openvpn.net/community/downloads/. It imports .ovpn files directly, which is simpler than the reference CLI.",
        );
        add(
          "Or use the reference client",
          `openvpn --config ${quote(profile.file)}`,
          "The same command works after installing OpenVPN. Run it from an elevated prompt.",
        );
      } else {
        add(
          "Install OpenVPN",
          platform === "darwin" ? "brew install openvpn" : "sudo apt install openvpn",
          "The reference client reads every provider's .ovpn file.",
        );
        add(
          "Then connect",
          `sudo openvpn --config ${quote(profile.file)}`,
          "The same command works after installation.",
        );
      }
    }
  } else if (profile.protocol === "ikev2") {
    // The OS owns this one. There is no useful command, so say where to put it.
    target = { id: "os-vpn", name: "Operating system VPN" };
    if (platform === "win32") {
      add(
        "Import the profile",
        null,
        "Double-click the .mobileconfig. Windows offers to add it under Settings → Network & internet → VPN.",
      );
      add("Or extract the fields by hand", null, profile.remote
        ? "Add the gateway and credentials manually if the installer refuses."
        : "Add the gateway and credentials manually under Settings → Network & internet → VPN → Add VPN.",
      );
    } else if (platform === "darwin") {
      add(
        "Import the profile",
        `open ${quote(profile.file)}`,
        "macOS installs the configuration profile into System Settings → VPN.",
      );
    } else {
      add(
        "Use the IKEv2 daemon",
        `sudo ipsec restart`,
        "Add the connection to /etc/ipsec.secrets and /etc/ipsec.conf, then `ipsec up <conn>`.",
      );
    }
    notes.push(
      "Nexus does not run IKEv2 itself. The operating system owns that tunnel, and Nexus applies its kill switch around it.",
    );
  } else if (profile.protocol === "socks5") {
    add(
      "Point Nexus at the proxy",
      null,
      "Enter the SOCKS address on the VPN page. Nexus will route every profile session through it.",
    );
  }

  // The kill switch is Nexus's own job and applies whichever client is used.
  add(
    "Keep the kill switch on",
    null,
    "In Privacy settings, leave Kill switch enabled. If the tunnel drops, Nexus blocks traffic rather than letting it leak onto the normal connection. This is the part Nexus enforces itself, and it is worth more than the choice of provider.",
  );

  return { profile, target, steps, blockers, notes };
}
