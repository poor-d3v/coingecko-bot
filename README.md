# 🦎 Gecko Discord Bot

A powerful Discord bot for cryptocurrency data using CoinGecko API with improved rate limiting and error handling.

## Features

- Real-time cryptocurrency prices
- Market data and trends
- Slash commands for easy interaction
- Automatic price monitoring with rate limit protection
- Support for multiple cryptocurrencies
- Graceful error handling and recovery

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Set up environment variables:**
   ```bash
   cp env.example .env
   # Edit .env with your Discord bot credentials
   ```

3. **Run the bot:**
   ```bash
   npm start
   # or directly:
   node gecko-bot.js
   ```

## Environment Variables

Create a `.env` file with the following variables:

```env
DISCORD_TOKEN=your_discord_bot_token_here
DISCORD_CHANNEL_ID=your_target_channel_id_here
DISCORD_CLIENT_ID=your_bot_client_id_here
```

## Commands

- `/price <cryptocurrency>` - Get current price
- `/trending` - Show trending cryptocurrencies
- `/market` - Top cryptocurrencies by market cap
- `/search <term>` - Search for cryptocurrencies
- `/help` - Show all available commands

## Deployment

This bot is optimized for deployment on Render.com with proper error handling and rate limiting protection.

See `render-setup.md` for detailed deployment instructions.

## Rate Limiting Protection

The bot includes built-in protection against CoinGecko API rate limits:
- Graceful handling of 429 errors
- Configurable update intervals (default: 10 minutes)
- Smart retry logic
- User-friendly error messages

## License

MIT License - see LICENSE file for details.
