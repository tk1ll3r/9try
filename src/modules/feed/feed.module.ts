import { lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import type { FeedRepository } from "./domain/Feed";
import type { FreeCatalog, MusicLookup } from "./domain/music";

export interface FeedServices {
  repository: FeedRepository;
  music: MusicLookup;
  catalog: FreeCatalog;
}

/**
 * The feed, where friends share words, photos and a song. It has no screen of its own: the home screen
 * shows it under the Mode part, through this module's index. `feed/:postId` is one post with its
 * comments, where a notification about it leads.
 */
export const feedModule: FeatureModule<FeedServices> = {
  id: "feed",
  create: ({ userId }) => ({
    repository: lazyService(() => import("./infrastructure/SupabaseFeedRepository").then(m => new m.SupabaseFeedRepository(requireSupabase(), userId))),
    music: lazyService(() => import("./infrastructure/SpotifyLookup").then(m => new m.SpotifyLookup())),
    catalog: lazyService(() => import("./infrastructure/DeezerCatalog").then(m => new m.DeezerCatalog())),
  }),
  routes: [
    { path: "feed/:postId", ...lazyRoute(() => import("./presentation/PostPage").then(m => ({ default: m.PostPage }))) },
  ],
};
