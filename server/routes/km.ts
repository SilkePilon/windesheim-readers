import { Hono } from "hono";
import { kmView } from "../lib/km";
import { requireUser, type AppEnv } from "../middleware";

export const km = new Hono<AppEnv>()
  .use(requireUser)
  .get("/km", async (c) => c.json(await kmView(c.get("user"))));
