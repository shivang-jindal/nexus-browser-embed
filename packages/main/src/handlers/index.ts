import { registerTabHandlers } from "./tabs";
import {
  registerBookmarkHandlers,
  registerHistoryHandlers,
  registerDownloadHandlers,
} from "./data";
import {
  registerOsHandlers,
  registerShellHandlers,
  registerDialogHandlers,
  registerSettingsHandlers,
  registerSearchHandlers,
  registerWorkspaceHandlers,
  registerWindowHandlers,
} from "./system";
import { registerProfileHandlers, registerProtonHandlers } from "./profiles";
import {
  registerAddonHandlers,
  registerAiHandlers,
  registerThemeHandlers,
  registerGoogleHandlers,
} from "./features";
import { registerVpnHandlers } from "./vpn";
import { registerPageActionHandlers } from "./page-actions";
import { registerGoogleSignInHandlers } from "./google-signin";
import { registerAuthHandlers } from "./auth";
import { registerZenHandlers } from "./zen";
import { registerSiteDisplayHandlers } from "./site-display";
import { registerFeatureHandlers } from "./features2";
import {
  registerStoreHandlers,
  registerPinnedHandlers,
  registerCookieHandlers,
  registerMemoryHandlers,
  registerDeveloperPageHandlers,
} from "./hub";
import {
  registerSecurityHandlers,
  registerSecurityConfigHandlers,
  registerPermissionHandlers,
  registerContextMenuHandlers,
  registerAutofillHandlers,
} from "./security";
import { registerDashboardHandlers } from "./dashboard";
import { registerFirewallHandlers } from "./firewall";
import { registerTorHandlers } from "./tor";
import { registerFingerprintingHandlers } from "./fingerprinting";
import { registerBackendHandlers } from "./backend";
import { registerDevToolsHandlers } from "./devtools";
import { registerBloodHandlers } from "./blood";

export function registerAllHandlers(ctx: { profileId: string; workspaceId: string }): void {
  registerTabHandlers();
  registerWorkspaceHandlers();
  registerWindowHandlers();
  registerFeatureHandlers();

  registerBookmarkHandlers();
  registerHistoryHandlers({ profileId: ctx.profileId });
  registerDownloadHandlers();

  registerOsHandlers();
  registerShellHandlers();
  registerDialogHandlers();
  registerSettingsHandlers();
  registerSearchHandlers({ profileId: ctx.profileId });
  registerProfileHandlers();
  registerProtonHandlers();

  registerAddonHandlers();
  registerAiHandlers();
  registerThemeHandlers();
  registerVpnHandlers({ profileId: ctx.profileId });
  registerGoogleHandlers();

  registerStoreHandlers();
  registerPinnedHandlers();
  registerCookieHandlers({ profileId: ctx.profileId });
  registerMemoryHandlers();
  registerDeveloperPageHandlers();
  registerSecurityHandlers();
  registerSecurityConfigHandlers();
  registerPermissionHandlers();
  registerContextMenuHandlers();
  registerPageActionHandlers();
  registerGoogleSignInHandlers();
  registerAuthHandlers();
  registerZenHandlers();
  registerSiteDisplayHandlers();
  registerAutofillHandlers();
  registerDashboardHandlers();
  registerFirewallHandlers();
  registerTorHandlers();
  registerFingerprintingHandlers();
  registerBackendHandlers();
  registerDevToolsHandlers();
  registerBloodHandlers();
}

export { registerTabHandlers };
