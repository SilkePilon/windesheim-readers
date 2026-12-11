// Getting a player identity inside Discord: Embedded App SDK ready → authorize (identify) →
// our server exchanges the code (it holds the client secret) → authenticate. Outside Discord
// (development only) the server hands out a guest token instead.
import { DiscordSDK } from "@discord/embedded-app-sdk";

export interface ActivityIdentity {
  token: string;
  instanceId: string;
  channelId: string | null;
  guildId: string | null;
  locale: "nl" | "en" | null;
  siteUrl: string;
  inDiscord: boolean;
}

interface ActivityConfig {
  clientId: string | null;
  siteUrl: string;
  dev: boolean;
}

const json = async <T,>(res: Response): Promise<T> => {
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
};

export const inDiscord = () => new URLSearchParams(location.search).has("frame_id");

export async function connectIdentity(): Promise<ActivityIdentity> {
  const cfg = await json<ActivityConfig>(await fetch("/api/discord/activity/config"));
  if (!inDiscord()) {
    if (!cfg.dev) throw new Error("NOT_IN_DISCORD");
    const params = new URLSearchParams(location.search);
    const name = params.get("name") || `Dev ${Math.floor(Math.random() * 90 + 10)}`;
    const { token } = await json<{ token: string }>(
      await fetch("/api/discord/activity/dev-token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) }),
    );
    return { token, instanceId: `dev-${params.get("instance") ?? "local"}`, channelId: params.get("channel"), guildId: params.get("guild"), locale: null, siteUrl: cfg.siteUrl, inDiscord: false };
  }
  if (!cfg.clientId) throw new Error("NOT_CONFIGURED");
  const sdk = new DiscordSDK(cfg.clientId);
  await sdk.ready();
  const { code } = await sdk.commands.authorize({ client_id: cfg.clientId, response_type: "code", state: "", prompt: "none", scope: ["identify"] });
  const { access_token, token } = await json<{ access_token: string; token: string }>(
    await fetch("/api/discord/activity/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) }),
  );
  await sdk.commands.authenticate({ access_token });
  let locale: "nl" | "en" | null = null;
  try {
    const l = await sdk.commands.userSettingsGetLocale();
    locale = l.locale?.toLowerCase().startsWith("nl") ? "nl" : "en";
  } catch {
    /* not granted: keep the browser language */
  }
  return { token, instanceId: sdk.instanceId, channelId: sdk.channelId, guildId: sdk.guildId, locale, siteUrl: cfg.siteUrl, inDiscord: true };
}

export interface ActivityReader {
  id: string;
  title: string;
  lessons: { id: string; code: string; title: string; week: number }[];
}

export async function fetchLessons(id: ActivityIdentity): Promise<ActivityReader[]> {
  const q = id.guildId ? `?guildId=${encodeURIComponent(id.guildId)}` : "";
  return json(await fetch(`/api/discord/activity/lessons${q}`, { headers: { authorization: `Bearer ${id.token}` } }));
}
