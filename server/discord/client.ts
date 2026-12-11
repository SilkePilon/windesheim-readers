// The running discord.js client (null while the bot is off), shared by the handlers.
import type { Client } from "discord.js";

let current: Client | null = null;
export const getClient = () => current;
export const setClient = (c: Client | null) => {
  current = c;
};
