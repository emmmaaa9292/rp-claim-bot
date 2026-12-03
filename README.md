# RP Claim Bot

This bot tracks game / roleplay lineup claims. It does **not** create, assign, remove, or change Discord server roles.

## Features
- First-come, first-served claim buttons.
- One claim per Discord account, including backups.
- Main and backup positions are separate.
- A position becomes unavailable after the first successful claim.
- The panel closes when all positions are claimed or when the timer ends.
- Posts a final lineup announcement.
- Saves claims in `data/claims.json`; use hosting with persistent storage.

## Commands
- `/claimpanel members:Daniela, Lara, Sophia, Yoonchae, Megan backups:Backup 1, Backup 2 minutes:60`
- `/claimstatus`
- `/claimreset` — locks the open panel and keeps existing claims.

The total number of main and backup positions must be 25 or fewer.

## Setup
1. Create an application at https://discord.com/developers/applications.
2. In **Bot**, create the bot and copy its token. Keep it private.
3. In **OAuth2 > URL Generator**, select `bot` and `applications.commands`.
4. Give it **View Channels**, **Send Messages**, **Embed Links**, and **Read Message History**. It does not need Manage Roles.
5. Invite it to your server.
6. Deploy this project on a Node.js host that stays online and provides persistent disk storage.
7. Set private environment variables on the host:
   - `DISCORD_TOKEN` — bot token
   - `CLIENT_ID` — Application ID
   - `GUILD_ID` — optional server ID for test slash commands
8. Run `npm install`, then `npm start`.

Never upload `.env` or your real bot token to GitHub. GitHub stores the code; the bot must run on a separate always-on Node.js host. If the host does not preserve the `data` folder, saved claims may be lost after a restart.