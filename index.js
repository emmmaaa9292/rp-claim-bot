require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, EmbedBuilder,
  Events, GatewayIntentBits, PermissionFlagsBits, REST, Routes,
  SlashCommandBuilder
} = require("discord.js");

for (const key of ["DISCORD_TOKEN", "CLIENT_ID"]) {
  if (!process.env[key]) {
    console.error(`Missing ${key}. Set it in your host's environment variables.`);
    process.exit(1);
  }
}

const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "claims.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

function loadData() {
  try {
    return fs.existsSync(DATA_FILE)
      ? JSON.parse(fs.readFileSync(DATA_FILE, "utf8"))
      : {};
  } catch (error) {
    console.error("Could not load saved claims:", error);
    return {};
  }
}
const rounds = loadData();

function saveData() {
  const temp = DATA_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(rounds, null, 2));
  fs.renameSync(temp, DATA_FILE);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const commands = [
  new SlashCommandBuilder()
    .setName("claimpanel")
    .setDescription("Create a game lineup claim panel")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o => o.setName("members").setDescription("Main names, separated by commas").setRequired(true).setMaxLength(1000))
    .addStringOption(o => o.setName("backups").setDescription("Backup names, separated by commas").setRequired(false).setMaxLength(1000))
    .addIntegerOption(o => o.setName("minutes").setDescription("Claim timer in minutes (5–10080)").setRequired(true).setMinValue(5).setMaxValue(10080)),
  new SlashCommandBuilder()
    .setName("claimstatus").setDescription("Show the current lineup")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  new SlashCommandBuilder()
    .setName("claimreset").setDescription("Lock the current lineup without deleting claims")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
];

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const body = commands.map(c => c.toJSON());
  const route = process.env.GUILD_ID
    ? Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID)
    : Routes.applicationCommands(process.env.CLIENT_ID);
  await rest.put(route, { body });
  console.log("Slash commands registered.");
}

function namesFrom(text) {
  return (text || "").split(",").map(x => x.trim().replace(/\s+/g, " ")).filter(Boolean);
}
function slotsFilled(round) {
  return [...round.members, ...round.backups].every(s => Boolean(s.userId));
}
function makeEmbed(round) {
  const main = round.members.map((s, i) =>
    `**${i + 1}. ${s.name}** — ${s.userId ? `<@${s.userId}>` : "Available"}`
  );
  const backups = round.backups.length
    ? round.backups.map((s, i) => `**Backup ${i + 1}: ${s.name}** — ${s.userId ? `<@${s.userId}>` : "Available"}`)
    : ["No backup positions."];
  const embed = new EmbedBuilder()
    .setColor(round.closed ? 0x777777 : 0xB56BDB)
    .setTitle(round.closed ? "FINAL LINEUP" : "CLAIM YOUR MEMBER BELOW")
    .setDescription(round.closed
      ? "Claiming is closed. This lineup is finalized."
      : "Click an available button to claim a position. First come, first served. Each person may claim only one position.")
    .addFields(
      { name: "MAIN MEMBERS", value: main.join("\n") || "None" },
      { name: "BACKUPS", value: backups.join("\n") },
      { name: "STATUS", value: round.closed ? "LOCKED" : "OPEN", inline: true }
    );
  if (!round.closed) {
    embed.addFields({ name: "TIME LEFT", value: `<t:${Math.floor(round.closeAt / 1000)}:R>`, inline: true });
  }
  return embed;
}
function makeRows(round) {
  if (round.closed) return [];
  const buttons = [];
  for (const [type, list] of [["M", round.members], ["B", round.backups]]) {
    list.forEach((slot, i) => {
      const label = type === "B" ? `Backup: ${slot.name}` : slot.name;
      buttons.push(new ButtonBuilder()
        .setCustomId(`pick:${type}:${round.id}:${i}`)
        .setLabel((slot.userId ? `${label} — TAKEN` : label).slice(0, 80))
        .setStyle(slot.userId ? ButtonStyle.Secondary : (type === "B" ? ButtonStyle.Success : ButtonStyle.Primary))
        .setDisabled(Boolean(slot.userId)));
    });
  }
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + 5)));
  }
  return rows;
}
async function editPanel(round) {
  const channel = await client.channels.fetch(round.channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return;
  const message = await channel.messages.fetch(round.messageId).catch(() => null);
  if (message) await message.edit({ embeds: [makeEmbed(round)], components: makeRows(round) });
}
async function closeRound(round, reason) {
  if (round.closed) return;
  round.closed = true;
  round.closeReason = reason;
  round.closedAt = Date.now();
  saveData();
  await editPanel(round);
  const channel = await client.channels.fetch(round.channelId).catch(() => null);
  if (channel && channel.isTextBased()) {
    await channel.send({
      content: "**The lineup is finalized and claiming is now locked!**",
      embeds: [makeEmbed(round)]
    });
  }
}
function scheduleClose(round) {
  if (round.closed) return;
  const delay = Math.max(0, round.closeAt - Date.now());
  setTimeout(() => {
    const current = rounds[round.id];
    if (current && !current.closed) closeRound(current, "timer").catch(console.error);
  }, Math.min(delay, 2147483647));
}

async function handleButton(interaction) {
  const [, type, id, rawIndex] = interaction.customId.split(":");
  const round = rounds[id];
  if (!round || round.closed) {
    return interaction.reply({ content: "This claim round is closed.", ephemeral: true });
  }
  const list = type === "M" ? round.members : round.backups;
  const slot = list[Number(rawIndex)];
  if (!slot) return interaction.reply({ content: "That position was not found.", ephemeral: true });

  if ([...round.members, ...round.backups].some(s => s.userId === interaction.user.id)) {
    return interaction.reply({ content: "You already claimed a position. Each person can claim only one.", ephemeral: true });
  }
  if (slot.userId) {
    return interaction.reply({ content: "Someone just claimed that position. Please choose another available one.", ephemeral: true });
  }

  slot.userId = interaction.user.id;
  slot.username = interaction.user.username;
  slot.claimedAt = Date.now();
  saveData();

  if (slotsFilled(round)) {
    round.closed = true;
    round.closedAt = Date.now();
    round.closeReason = "all-filled";
    saveData();
    await interaction.update({ embeds: [makeEmbed(round)], components: [] });
    await interaction.channel.send({
      content: "**Every main and backup position has been claimed. The lineup is now locked!**",
      embeds: [makeEmbed(round)]
    });
  } else {
    await interaction.update({ embeds: [makeEmbed(round)], components: makeRows(round) });
    await interaction.followUp({ content: `You claimed **${slot.name}**${type === "B" ? " as a backup" : ""}!`, ephemeral: true });
  }
}

client.once(Events.ClientReady, async ready => {
  console.log(`Logged in as ${ready.user.tag}`);
  try { await registerCommands(); }
  catch (e) { console.error("Slash command registration failed:", e); }
  for (const round of Object.values(rounds)) {
    if (!round.closed) {
      scheduleClose(round);
      editPanel(round).catch(console.error);
    }
  }
});

client.on(Events.InteractionCreate, async interaction => {
  try {
    if (interaction.isButton() && interaction.customId.startsWith("pick:")) {
      return await handleButton(interaction);
    }
    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === "claimpanel") {
      const members = namesFrom(interaction.options.getString("members"));
      const backups = namesFrom(interaction.options.getString("backups"));
      const minutes = interaction.options.getInteger("minutes");
      if (!members.length) return interaction.reply({ content: "Enter at least one main member.", ephemeral: true });
      if (members.length + backups.length > 25) {
        return interaction.reply({ content: "A Discord message can have up to 25 buttons. Use 25 or fewer total positions.", ephemeral: true });
      }
      const lower = [...members, ...backups].map(x => x.toLowerCase());
      if (new Set(lower).size !== lower.length) {
        return interaction.reply({ content: "Every main and backup name must be unique.", ephemeral: true });
      }
      if (Object.values(rounds).some(r => r.guildId === interaction.guildId && !r.closed)) {
        return interaction.reply({ content: "There is already an open panel. Use /claimreset to lock it first.", ephemeral: true });
      }
      const id = String(Date.now());
      const round = {
        id, guildId: interaction.guildId, channelId: interaction.channelId,
        messageId: null, createdBy: interaction.user.id,
        closeAt: Date.now() + minutes * 60000, closed: false,
        members: members.map(name => ({ name, userId: null })),
        backups: backups.map(name => ({ name, userId: null }))
      };
      const message = await interaction.channel.send({ embeds: [makeEmbed(round)], components: makeRows(round) });
      round.messageId = message.id;
      rounds[id] = round;
      saveData();
      scheduleClose(round);
      return interaction.reply({ content: "Your claim panel is live!", ephemeral: true });
    }

    if (interaction.commandName === "claimstatus") {
      const round = Object.values(rounds)
        .filter(r => r.guildId === interaction.guildId)
        .sort((a, b) => Number(a.closed) - Number(b.closed) || b.closeAt - a.closeAt)[0];
      if (!round) return interaction.reply({ content: "No claim panel exists yet. Use /claimpanel.", ephemeral: true });
      return interaction.reply({ embeds: [makeEmbed(round)], ephemeral: true });
    }

    if (interaction.commandName === "claimreset") {
      const round = Object.values(rounds).find(r => r.guildId === interaction.guildId && !r.closed);
      if (!round) return interaction.reply({ content: "There is no open panel to lock.", ephemeral: true });
      round.closed = true;
      round.closedAt = Date.now();
      round.closeReason = "admin-reset";
      saveData();
      await editPanel(round);
      return interaction.reply({ content: "The panel is locked. Existing claims were kept.", ephemeral: true });
    }
  } catch (error) {
    console.error(error);
    const response = { content: "Something went wrong. Ask an admin to check the bot logs.", ephemeral: true };
    if (interaction.deferred || interaction.replied) await interaction.followUp(response).catch(() => {});
    else await interaction.reply(response).catch(() => {});
  }
});

process.on("unhandledRejection", console.error);
client.login(process.env.DISCORD_TOKEN);