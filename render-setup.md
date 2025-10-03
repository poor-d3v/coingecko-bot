# 🚀 Render Deployment Setup Guide

Deploy your Gecko Discord Bot to Render.com in minutes!

## Prerequisites

- GitHub repository with your bot code
- Discord bot token and client ID
- Render.com account

## Step 1: Prepare Your Repository

Make sure your repository has the following structure:
```
gecko-bot/
├── gecko-bot.js          # Main bot file
├── config.js             # Bot configuration
├── mcp_config.json       # MCP configuration
├── package.json          # Dependencies
├── package-lock.json     # Dependency lock
├── .env                  # Environment variables (create this)
└── README.md
```

## Step 2: Create Environment Variables

Create a `.env` file locally with your Discord credentials:
```env
# Basic Discord Configuration
DISCORD_TOKEN=your_discord_bot_token_here
DISCORD_CHANNEL_ID=your_target_channel_id_here
DISCORD_CLIENT_ID=your_bot_client_id_here

# Scheduled Post Channels (Optional - for separate channels)
DISCORD_TRENDING_CHANNEL_ID=your_trending_channel_id_here
DISCORD_GAINERS_CHANNEL_ID=your_gainers_channel_id_here
DISCORD_FEAR_GREED_CHANNEL_ID=your_fear_greed_channel_id_here
DISCORD_DOMINANCE_CHANNEL_ID=your_dominance_channel_id_here
```

## 🆕 New Features Added

Your Gecko Bot now includes:

### 🤖 **30+ Commands:**
- Basic: `/price`, `/trending`, `/market`, `/search`
- Market Data: `/volume`, `/marketcap`, `/supply`, `/rank`
- Global Market: `/global`, `/fear-greed`, `/dominance`
- Categories: `/gainers`, `/losers`, `/category`
- Historical: `/chart`, `/ath`, `/atl`, `/performance`
- Advanced: `/nft`, `/defi`, `/derivatives`, `/exchange-rates`
- Utility: `/help`, `/status`, `/test-channels`

### ⏰ **Automatic Scheduled Posts:**
- **Trending**: Every 8 hours
- **Gainers**: Daily at 9:00 AM UTC
- **Fear & Greed**: Daily at 10:00 AM UTC
- **Dominance**: Daily at 11:00 AM UTC

### 📺 **Separate Channel Support:**
Configure different channels for each scheduled post type or use the same channel for all.

### 🛡️ **Advanced Rate Limiting:**
- 15-second delays between API calls
- Queue system for command processing
- User-friendly rate limit messages

## Step 3: Deploy on Render

### 3.1 Create New Web Service

1. Go to [Render Dashboard](https://dashboard.render.com/)
2. Click **"New +"** → **"Web Service"**
3. Connect your GitHub repository: `poor-d3v/gecko-bot`

### 3.2 Configure Service Settings

**Basic Settings:**
- **Name:** `gecko-discord-bot`
- **Runtime:** `Node`
- **Branch:** `master` (or your main branch)
- **Root Directory:** Leave empty (files are in root)

**Build & Deploy:**
- **Build Command:** `npm install`
- **Start Command:** `node gecko-bot.js`

### 3.3 Set Environment Variables

In the Render dashboard, go to **"Environment"** and add:

| Key | Value | Description |
|-----|-------|-------------|
| `DISCORD_TOKEN` | `your_bot_token` | Your Discord bot token |
| `DISCORD_CLIENT_ID` | `your_client_id` | Your Discord client ID |
| `DISCORD_CHANNEL_ID` | `your_channel_id` | Target Discord channel ID |
| `NODE_ENV` | `production` | Environment setting |

**Optional (for separate scheduled post channels):**
| Key | Value | Description |
|-----|-------|-------------|
| `DISCORD_TRENDING_CHANNEL_ID` | `your_trending_channel_id` | Channel for trending posts (8h) |
| `DISCORD_GAINERS_CHANNEL_ID` | `your_gainers_channel_id` | Channel for gainers posts (daily 9AM UTC) |
| `DISCORD_FEAR_GREED_CHANNEL_ID` | `your_fear_greed_channel_id` | Channel for fear & greed posts (daily 10AM UTC) |
| `DISCORD_DOMINANCE_CHANNEL_ID` | `your_dominance_channel_id` | Channel for dominance posts (daily 11AM UTC) |

### 3.4 Advanced Settings

**Plan:**
- **Free:** For testing (limited hours)
- **Starter:** $7/month for 24/7 uptime

**Region:**
- Choose closest to your Discord server location

## Step 4: Deploy

1. Click **"Create Web Service"**
2. Render will automatically:
   - Clone your repository
   - Install dependencies (`npm install`)
   - Start your bot (`node gecko-bot.js`)

## Step 5: Monitor Deployment

Watch the deployment logs for:
```
✅ Build successful
🦎 Gecko Bot#XXXX is online and ready!
✅ Gecko Bot slash commands registered successfully!
```

## Troubleshooting

### Bot Not Starting
- Check environment variables are set correctly
- Verify Discord token is valid
- Check build logs for errors
- **IMPORTANT:** Ensure Start Command is set to `node gecko-bot.js` (not `node bot.js`)

### Bot Offline
- Free tier has limited hours (750/month)
- Upgrade to Starter plan for 24/7 uptime
- Check service logs for crashes

### Commands Not Working
- Ensure bot has proper permissions in Discord
- Verify slash commands are registered
- Check Discord Developer Portal settings

### "Cannot find module" Error
If you see: `Error: Cannot find module '/opt/render/project/src/bot.js'`
- **Solution:** Update Start Command in Render dashboard to `node gecko-bot.js`
- This happens when Render is configured to run the wrong filename

## Environment Variables Reference

| Variable | Required | Description |
|----------|----------|-------------|
| `DISCORD_TOKEN` | ✅ | Bot token from Discord Developer Portal |
| `DISCORD_CLIENT_ID` | ✅ | Application ID from Discord Developer Portal |
| `DISCORD_CHANNEL_ID` | ✅ | Channel ID where bot will operate |
| `BOT_PREFIX` | ❌ | Command prefix (default: `/`) |
| `CHECK_INTERVAL_MINUTES` | ❌ | Price check interval (default: 5) |
| `ENABLE_LOGGING` | ❌ | Enable logging (default: true) |

## Cost Breakdown

**Free Tier:**
- 750 hours/month
- Good for testing
- Service sleeps after inactivity

**Starter Tier ($7/month):**
- 24/7 uptime
- Better for production
- Faster cold starts

## Security Notes

- Never commit `.env` files to Git
- Use Render's environment variables
- Keep Discord tokens secure
- Regularly rotate tokens

## Support

If you encounter issues:
1. Check Render service logs
2. Verify Discord bot permissions
3. Test locally first
4. Check GitHub repository for latest updates

---

**Happy deploying!** 🚀 Your Gecko Bot should be live and providing cryptocurrency data to your Discord server.
