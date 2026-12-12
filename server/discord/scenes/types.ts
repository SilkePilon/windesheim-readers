// Shared types for the bot's pictures ("scenes").

/** Someone drawn in a picture. `avatar` is a PNG data URI; null draws a coloured initial. */
export interface Person {
  id: string;
  name: string;
  avatar: string | null;
}

/** A rendered picture, ready to attach: `alt` becomes the media-gallery description. */
export interface Scene {
  png: Buffer;
  name: string;
  alt: string;
}

export type SceneTheme = "battle" | "quiz" | "checkpoint" | "daily";
