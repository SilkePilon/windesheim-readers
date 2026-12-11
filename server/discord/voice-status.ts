// Voice channel status ("⚔️ Quiz battle · question 3/10"), shown under the channel name.
// Needs the Set Voice Channel Status permission; without it this quietly does nothing.
import { getClient } from "./client";

const last = new Map<string, string | null>();

export async function setVoiceStatus(channelId: string | null, status: string | null) {
  const client = getClient();
  if (!client || !channelId) return;
  const value = status ? status.slice(0, 500) : null;
  if (last.get(channelId) === value) return;
  last.set(channelId, value);
  try {
    await client.rest.put(`/channels/${channelId}/voice-status`, { body: { status: value ?? "" } });
  } catch {
    /* no permission or not a voice channel */
  }
}
