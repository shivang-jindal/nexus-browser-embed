# VPN in Nexus

## The honest position, up front

**Nexus cannot raise a VPN tunnel.** A tunnel needs a privileged kernel-mode
driver — WireGuard's `wireguard.exe`, OpenVPN's TAP adapter, or the operating
system's own IKEv2 stack. A browser process runs as an unprivileged user
application and cannot load one. Any product claiming a one-click "Connect" in a
browser is either shelling out to something installed or drawing a picture of a
padlock.

So what Nexus does is the part that is real, and it does it honestly:

| Capability | Who provides it |
| --- | --- |
| A directory of providers that hand out manual configs | Nexus |
| Reading WireGuard / OpenVPN / IKEv2 profiles | Nexus |
| Detecting every VPN client and CLI installed | Nexus |
| Generating the exact command for that client | Nexus |
| **Raising the tunnel** | **Your VPN client** |
| **Routing sessions through it** | **Nexus** |
| **Enforcing the kill switch** | **Nexus** |

The routing and the kill switch are the part Nexus genuinely owns, and they are
the part that matters. Anyone can draw a "connected" badge; making sure traffic
does not silently fall back to your normal connection when a tunnel drops is the
actual security property.

## The page

`nexus://vpn` (`nexus://proton` is kept as an alias, so old links still land
somewhere sensible). Four tabs:

- **Providers** — 19 providers with what their free tier actually is, which
  protocols they support, and where in the account page the config lives.
- **Installed clients** — every client and CLI on the machine, with version and
  path, plus the OS's own VPN service which is always available.
- **Connect** — read a profile file, then get a numbered plan with the exact
  commands for what is installed.
- **Routing & kill switch** — proxy configuration, current tunnel state, and
  connect/disconnect.

## Supported formats

| Format | Extension | Parsed | Can Nexus connect it |
| --- | --- | --- | --- |
| WireGuard | `.conf` | Yes | No — WireGuard does it |
| OpenVPN | `.ovpn` | Yes | No — OpenVPN does it |
| IKEv2 / IPsec | `.mobileconfig` | Recognised | No — the OS does it |
| Cloudflare WARP | — | Catalogue entry | No — `warp-cli` does it |
| SOCKS proxy | — | Configuration only | Yes, by routing through it |

## Secrets

No parser ever returns a secret. Not the WireGuard private key, not the OpenVPN
`auth-user-pass` pair, not the embedded CA. Parsers report *that* a credential is
present and nothing more, so no key can reach a log line, an IPC payload or the
settings file. The E2E suite asserts this by writing a known key into a fixture
and failing if the string appears anywhere in what crossed IPC.

The one place a secret genuinely has to exist is inside the file on disk, handed
to the VPN client that needs it. Nexus never copies it.

## Commands are shown, not run

`vpn:plan` returns ready-to-paste commands. Nexus does not execute them.

Spawning `openvpn` or `wg-quick` from the browser process would let a file the
user downloaded — a profile from a provider, or something that arrived by
side-channel — reconfigure the machine's networking with no confirmation step
and no visible terminal. Showing the command keeps a human in the loop at
exactly the point where a human is supposed to be.

The exception is the SOCKS proxy path, which Nexus *can* own: setting
`session.setProxy` is an ordinary API call, and that is where the kill switch
lives.

## Refusals

- **PPTP is refused outright.** Not deprecated — broken by design. Its
  authentication does not protect anything, so a tunnel built on it should be
  treated as readable by anyone on the path. It appears in the catalogue struck
  through, because some providers still offer it.
- **A WireGuard profile with no `PrivateKey` is refused**, not accepted with a
  warning. It provably cannot connect, and accepting it would look like a
  working profile until the moment the user expected to be protected.

## Warnings worth reading

- WireGuard `AllowedIPs` without `0.0.0.0/0` means split tunnelling. That is
  sometimes what you want; it is never what you want by accident.
- OpenVPN `auth-user-pass` with no argument means the client will prompt.
  Providers list the username and password separately from the `.ovpn`.

## Code

| File | Role |
| --- | --- |
| `services/vpn/catalog.ts` | Provider directory, protocol labels, insecure set |
| `services/vpn/profiles.ts` | WireGuard / OpenVPN / IKEv2 parsing, format sniffing |
| `services/vpn/tools.ts` | Cross-platform client detection with timeouts |
| `services/vpn/plan.ts` | Turns a profile plus detected tools into steps |
| `services/proton.ts` | Proton-specific detection, proxy port scan, verdict |
| `services/tunnel.ts` | Routing, kill switch, split tunnelling |
| `handlers/vpn.ts` | `vpn:*` channel registration |

## Detection honesty

Tool detection reports what it found and what it did not, including tools that
do not apply to the current platform. The OS VPN entry always reports found
because it genuinely always is. `services/proton.ts` never returns a verdict
claiming a connected tunnel, and the E2E suite asserts that wording stays out of
the verdict string when no tunnel can be raised.