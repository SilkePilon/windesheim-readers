// Slash command definitions: English names, Dutch + English descriptions, and where each may
// be used. Practice commands are user-installable (DMs and any server); the group features
// (battle, listen, daily, leaderboard, play) need the bot in the server.
import {
  ApplicationIntegrationType,
  ChannelType,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type RESTPostAPIApplicationCommandsJSONBody,
} from "discord.js";

const EVERYWHERE = {
  types: [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall],
  contexts: [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel],
};
const SERVER = { types: [ApplicationIntegrationType.GuildInstall], contexts: [InteractionContextType.Guild] };

function cmd(name: string, en: string, nl: string, where: typeof EVERYWHERE) {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(en)
    .setDescriptionLocalizations({ nl })
    .setIntegrationTypes(where.types)
    .setContexts(where.contexts);
}

export function commandDefinitions(): RESTPostAPIApplicationCommandsJSONBody[] {
  const lessonOpt = (required: boolean) => (o: import("discord.js").SlashCommandStringOption) =>
    o.setName("lesson").setDescription("Lesson").setDescriptionLocalizations({ nl: "Les" }).setAutocomplete(true).setRequired(required);
  return [
    cmd("link", "Link your Discord account to Windesheim Readers", "Koppel je Discord-account aan Windesheim Readers", EVERYWHERE),
    cmd("unlink", "Unlink your Discord account", "Ontkoppel je Discord-account", EVERYWHERE),
    cmd("quiz", "A quick quiz on a lesson", "Een snelle quiz over een les", EVERYWHERE).addStringOption(lessonOpt(false)),
    cmd("flashcards", "Review your flashcards", "Herhaal je flashcards", EVERYWHERE).addStringOption(lessonOpt(false)),
    cmd("lesson", "Key points of a lesson", "Kernpunten van een les", EVERYWHERE).addStringOption(lessonOpt(true)),
    cmd("profile", "Level, XP and streak", "Level, XP en streak", EVERYWHERE).addUserOption((o) =>
      o.setName("user").setDescription("Whose profile").setDescriptionLocalizations({ nl: "Wiens profiel" }),
    ),
    cmd("kennismeting", "When is the next knowledge test and what to practise", "Wanneer is de volgende kennismeting en wat oefen je nog", EVERYWHERE),
    cmd("help", "What this bot can do", "Wat deze bot kan", EVERYWHERE),
    cmd("battle", "Start a live quiz battle (I read aloud in your voice channel)", "Start een live quiz battle (ik lees voor in je spraakkanaal)", SERVER)
      .addStringOption(lessonOpt(false))
      .addStringOption((o) => o.setName("reader").setDescription("A whole reader").setDescriptionLocalizations({ nl: "Een hele reader" }).setAutocomplete(true))
      .addIntegerOption((o) =>
        o.setName("questions").setDescription("Number of questions (5-20)").setDescriptionLocalizations({ nl: "Aantal vragen (5-20)" }).setMinValue(5).setMaxValue(20),
      )
      .addIntegerOption((o) =>
        o
          .setName("seconds")
          .setDescription("Seconds to answer, after the question is read aloud (default 30)")
          .setDescriptionLocalizations({ nl: "Seconden om te antwoorden, na het voorlezen (standaard 30)" })
          .addChoices({ name: "10", value: 10 }, { name: "20", value: 20 }, { name: "30", value: 30 }, { name: "60", value: 60 }),
      ),
    cmd("listen", "Listen to an audio lesson or episode together in voice", "Samen een luisterles of aflevering luisteren in voice", SERVER).addStringOption((o) =>
      o.setName("source").setDescription("What to play").setDescriptionLocalizations({ nl: "Wat ik afspeel" }).setAutocomplete(true).setRequired(true),
    ),
    cmd("play", "Open the battle game in this call", "Open het battle-spel in dit gesprek", SERVER),
    cmd("leaderboard", "This week's leaderboard of this server", "De ranglijst van deze week in deze server", SERVER),
    cmd("daily", "Set up the question of the day", "Stel de vraag van de dag in", SERVER)
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addChannelOption((o) =>
        o
          .setName("channel")
          .setDescription("Channel for the question")
          .setDescriptionLocalizations({ nl: "Kanaal voor de vraag" })
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addIntegerOption((o) => o.setName("hour").setDescription("Hour (0-23, Amsterdam time)").setDescriptionLocalizations({ nl: "Uur (0-23)" }).setMinValue(0).setMaxValue(23))
      .addBooleanOption((o) => o.setName("off").setDescription("Turn it off").setDescriptionLocalizations({ nl: "Zet uit" })),
  ].map((b) => b.toJSON());
}
