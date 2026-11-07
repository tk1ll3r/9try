import { ShieldCheck } from "lucide-react";
import { lazyRoute } from "../../kernel/lazyRoute";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import { CryptoGatewayClient } from "./infrastructure/CryptoGatewayClient";

/**
 * A separate admin plane for Topic 09. The navigation entry carries the `crypto_admin` feature,
 * so a normal account never sees it; the route itself still asks the Worker and the database.
 */
export const cryptoModule: FeatureModule<CryptoGatewayClient> = {
  id: "crypto",
  create: () => new CryptoGatewayClient(requireSupabase()),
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
