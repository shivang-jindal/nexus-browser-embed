/**
 * VPN provider catalogue.
 *
 * WHAT THIS IS, AND WHAT IT IS NOT
 *
 * This is a directory of providers that let a person generate their own
 * connection profile, with the protocols each one supports and where to get
 * the file. It contains no credentials, no affiliate links and no endorsement.
 *
 * Nexus does not connect to any of these directly. A tunnel needs a privileged
 * kernel driver that a browser cannot create, so what happens when you pick a
 * profile here is that Nexus parses it, hands it to whatever VPN client you
 * already have installed, and enforces the parts it genuinely owns: routing,
 * the kill switch, and split tunnelling.
 *
 * "Free" here means the provider offers a free tier or a free trial that
 * allows manual configuration. It is not a claim that any of them are free
 * forever, and tiers change - treat the notes as a starting point, not a
 * contract.
 */

export type Protocol =
  | "wireguard"
  | "openvpn"
  | "ikev2"
  | "l2tp"
  | "pptp"
  | "socks5"
  | "warp";

export type Provider = {
  id: string;
  name: string;
  /** Short note on the free tier and how generous it is. */
  freeTier: string;
  /** Protocols this provider can emit a hand-configured profile for. */
  protocols: Protocol[];
  /** Where in the account page the manual config lives, in plain terms. */
  whereToFind: string;
  /** Anything that trips people up, e.g. WireGuard on Windows needs the app. */
  note?: string;
  /** Official site, for the user to go and get their own config. */
  site: string;
};

/**
 * Ordered roughly by how likely someone is to reach for it.
 *
 * Every entry is a provider that publishes manual-configuration instructions
 * for the protocols listed. Entries are deliberately not sorted by "best";
 * people pick VPNs for reasons that are not in a table.
 */
export const PROVIDERS: Provider[] = [
  {
    id: "cloudflare-warp",
    name: "Cloudflare WARP",
    freeTier: "Free, no account, no data cap. Consumer VPN only — it is not a way to choose an exit country.",
    protocols: ["warp"],
    whereToFind: "Nothing to download. Install the 1.1.1.1 app and switch it on.",
    note: "The only genuinely unlimited free option here, and the only one that needs no account at all. It routes to the nearest Cloudflare edge, so it is for privacy and for unlocking local network restrictions, not for changing where you appear to be.",
    site: "https://one.one.one.one",
  },
  {
    id: "proton",
    name: "Proton VPN",
    freeTier: "Free tier with no data cap. Requires a Proton account.",
    protocols: ["wireguard", "openvpn", "ikev2", "l2tp"],
    whereToFind: "Account → Settings → Connection → Download configuration, as WireGuard (.conf) or OpenVPN (.ovpn).",
    note: "WireGuard profiles are the easiest to import. Their desktop app also exposes a local proxy, which Nexus can route through directly.",
    site: "https://protonvpn.com",
  },
  {
    id: "windscribe",
    name: "Windscribe",
    freeTier: "10 GB/month on the free tier, with a browser extension option that does not need the desktop app.",
    protocols: ["openvpn", "wireguard"],
    whereToFind: "Account → Manual Setup → OpenVPN / WireGuard, copy the generated config or QR code.",
    note: "Config includes credentials separately from the .ovpn file, so copy both.",
    site: "https://windscribe.com",
  },
  {
    id: "mullvad",
    name: "Mullvad",
    freeTier: "No free tier, but a flat monthly price with no long contract, and it accepts crypto including cash.",
    protocols: ["wireguard", "openvpn"],
    whereToFind: "Account → WireGuard keys → download a .conf, or OpenVPN → download a .ovpn.",
    note: "The reference implementation for WireGuard account management. One account, every server, no tier gating.",
    site: "https://mullvad.net",
  },
  {
    id: "ivpn",
    name: "IVPN",
    freeTier: "Paid only, with a short free trial. Strong privacy stance.",
    protocols: ["wireguard", "openvpn"],
    whereToFind: "Account → VPN setup, download the WireGuard or OpenVPN config.",
    site: "https://ivpn.net",
  },
  {
    id: "airvpn",
    name: "AirVPN",
    freeTier: "3-day free trial on request; heavily favours WireGuard and OpenVPN users.",
    protocols: ["wireguard", "openvpn"],
    whereToFind: "Account → Configurations → download a WireGuard or OpenVPN profile for a chosen server.",
    note: "Very configuration-heavy on purpose. Reads like an ISP rather than a consumer app.",
    site: "https://airvpn.net",
  },
  {
    id: "hide-me",
    name: "hide.me",
    freeTier: "Free tier with a monthly data cap.",
    protocols: ["openvpn", "wireguard", "ikev2"],
    whereToFind: "Account → Manual setup, choose a protocol and download the config.",
    site: "https://hide.me",
  },
  {
    id: "adguard",
    name: "AdGuard VPN",
    freeTier: "Free tier with a data cap.",
    protocols: ["openvpn", "wireguard"],
    whereToFind: "Account → Settings → Manual connection, download the OpenVPN or WireGuard config.",
    site: "https://adguard-vpn.com",
  },
  {
    id: "pia",
    name: "Private Internet Access",
    freeTier: "Paid only. Long-running, supports a great many servers.",
    protocols: ["openvpn", "wireguard"],
    whereToFind: "Account → Generate OpenVPN config, or install the app which can hand you a profile.",
    site: "https://privateinternetaccess.com",
  },
  {
    id: "surfshark",
    name: "Surfshark",
    freeTier: "Free trial; monthly and long-term paid tiers.",
    protocols: ["openvpn", "wireguard", "ikev2"],
    whereToFind: "Account → Manual connection → download OpenVPN / WireGuard / IKEv2.",
    site: "https://surfshark.com",
  },
  {
    id: "nordvpn",
    name: "NordVPN",
    freeTier: "Free trial only; heavy discounting on long terms.",
    protocols: ["openvpn", "wireguard", "ikev2"],
    whereToFind: "Account → Set up manual connection → OpenVPN / WireGuard / IKEv2 download.",
    note: "NordLayer is the separate business product and is a different thing; the consumer config will not work with it.",
    site: "https://nordvpn.com",
  },
  {
    id: "expressvpn",
    name: "ExpressVPN",
    freeTier: "Free trial only.",
    protocols: ["openvpn", "ikev2", "l2tp"],
    whereToFind: "Account → Manual setup, download OpenVPN / IKEv2 / L2TP config.",
    note: "OpenVPN configs from Express are password-protected; you will need the account password to use them.",
    site: "https://expressvpn.com",
  },
  {
    id: "cyberghost",
    name: "CyberGhost",
    freeTier: "Free trial only.",
    protocols: ["openvpn", "wireguard", "ikev2"],
    whereToFind: "Account → Connection details → Manual setup, download the config.",
    site: "https://cyberghost.com",
  },
  {
    id: "tunnelbear",
    name: "TunnelBear",
    freeTier: "Free tier with a data cap; deliberately simple.",
    protocols: ["openvpn", "ikev2", "wireguard"],
    whereToFind: "Account → VPN settings → download configs for a chosen server.",
    site: "https://tunnelbear.com",
  },
  {
    id: "hotspot",
    name: "Hotspot Shield",
    freeTier: "Free tier with ads and a data cap.",
    protocols: ["openvpn", "ikev2"],
    whereToFind: "Account → VPN settings → download OpenVPN or IKEv2.",
    note: "The free tier is funded by ads, which is the reason to think twice.",
    site: "https://hotspotshield.com",
  },
  {
    id: "namecheap",
    name: "Namecheap Fast VPN",
    freeTier: "Short trial, then paid.",
    protocols: ["openvpn", "ikev2", "l2tp"],
    whereToFind: "Account → VPN → Manual setup, download the OpenVPN or IKEv2 profile.",
    site: "https://namecheap.com",
  },
  {
    id: "vyprvpn",
    name: "VyprVPN",
    freeTier: "Trial only; strong on IKEv2.",
    protocols: ["openvpn", "ikev2", "pptp"],
    whereToFind: "Account → Manual setup, download the protocol profile you want.",
    note: "PPTP is listed by the provider but should not be used: it is broken by design, not merely old.",
    site: "https://vyprvpn.com",
  },
  {
    id: "torbrowser",
    name: "Mozilla VPN / Tor",
    freeTier: "Mozilla VPN is paid but included with a Tor subscription; Tor Browser is free and needs no account.",
    protocols: ["openvpn", "socks5"],
    whereToFind: "For Tor: download Tor Browser, which bundles its own connection and needs no config.",
    note: "Tor is censorship circumvention, not anonymity against a server operator, and it is far slower. Different tool for a different problem.",
    site: "https://www.torproject.org",
  },
];

/** Every protocol this build can parse a file for, with a plain label. */
export const PROTOCOL_LABELS: Record<Protocol, string> = {
  wireguard: "WireGuard (.conf)",
  openvpn: "OpenVPN (.ovpn)",
  ikev2: "IKEv2 / IPsec",
  l2tp: "L2TP / IPsec",
  pptp: "PPTP",
  socks5: "Local SOCKS proxy",
  warp: "Cloudflare WARP",
};

/**
 * Protocols that must not be used, whatever a provider offers.
 *
 * PPTP is not merely deprecated: its authentication is broken by design and
 * traffic is trivially interceptable. Saying so here means the user finds out
 * before they configure it, not after.
 */
export const INSECURE_PROTOCOLS = new Set<Protocol>(["pptp"]);