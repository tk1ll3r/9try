import { ShieldCheck } from "lucide-react";
import { lazyRoute } from "../../kernel/lazyRoute";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import type { CryptoGatewayClient } from "./infrastructure/CryptoGatewayClient";

/**
 * Holds the console's gateway client for the signed-in session. Its code downloads the first time the
 * console asks for it (`load`), so an account that never opens the console never fetches it; the session
 * still disposes it (token and DPoP key) when the person signs out.
 */
export class CryptoClientSlot {
  private client: CryptoGatewayClient | null = null;
  private loading: Promise<CryptoGatewayClient> | null = null;

  /** The same promise every time, so React's `use` can wait on it. */
  load(): Promise<CryptoGatewayClient> {
    this.loading ??= import("./infrastructure/CryptoGatewayClient").then(({ CryptoGatewayClient }) => {
      this.client = new CryptoGatewayClient(requireSupabase());
      return this.client;
    });
    return this.loading;
  }

  dispose() {
    this.client?.dispose();
    this.client = null;
    this.loading = null;
  }
}

/**
 * A separate admin plane for Topic 09. The navigation entry carries the `crypto_admin` feature,
 * so a normal account never sees it; the route itself still asks the Worker and the database.
 */
export const cryptoModule: FeatureModule<CryptoClientSlot> = {
  id: "crypto",
  create: () => new CryptoClientSlot(),
  navigation: [{
    tab: "me",
    to: "/crypto",
    label: "Admin Crypto",
    icon: ShieldCheck,
    order: 70,
    feature: "crypto_admin",
  }],
  routes: [{
    path: "crypto/*",
    layout: "standalone",
    ...lazyRoute(() => import("./presentation/CryptoConsole").then(module => ({ default: module.CryptoConsole }))),
  }],
};
