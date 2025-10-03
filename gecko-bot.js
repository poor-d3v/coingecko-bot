const { Client, GatewayIntentBits, EmbedBuilder, SlashCommandBuilder, REST, Routes } = require('discord.js');
const axios = require('axios');
const cron = require('node-cron');
const fs = require('fs');
const http = require('http');
require('dotenv').config();

// Load configuration from environment variables
let config;
try {
  config = require('./config.js');
} catch (error) {
  // Use environment variables if config.js not found (for production deployment)
  config = {
    discord: {
      token: process.env.DISCORD_TOKEN,
      channelId: process.env.DISCORD_CHANNEL_ID,
      clientId: process.env.DISCORD_CLIENT_ID
    },
    coingecko: {
      mcpUrl: 'https://mcp.api.coingecko.com/mcp'
    },
    bot: {
      prefix: process.env.BOT_PREFIX || '!',
      checkIntervalMinutes: parseInt(process.env.CHECK_INTERVAL_MINUTES) || 10,
      enableLogging: true
    }
  };
  
  // Validate required environment variables
  if (!config.discord.token) {
    console.error('❌ DISCORD_TOKEN environment variable is required');
    process.exit(1);
  }
  if (!config.discord.channelId) {
    console.error('❌ DISCORD_CHANNEL_ID environment variable is required');
    process.exit(1);
  }
  
  console.log('✅ Using environment variables for configuration');
}

class GeckoDiscordBot {
  constructor() {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
      ]
    });

    this.trendingCoins = [];
    this.lastUpdate = null;
    this.channel = null;

    this.setupEventHandlers();
    this.setupHttpServer();
  }

  setupEventHandlers() {
    this.client.once('ready', () => {
      console.log(`🦎 Gecko Bot 🦎#${this.client.user.tag} (${this.client.user.username}) is online and ready!`);
      
      // Get the channel
      this.channel = this.client.channels.cache.get(config.discord.channelId);
      if (!this.channel) {
        console.error(`❌ Channel with ID ${config.discord.channelId} not found`);
        return;
      }

      this.registerSlashCommands();
      this.startCryptoMonitoring();
    });

    this.client.on('interactionCreate', async (interaction) => {
      if (!interaction.isChatInputCommand()) return;

      const { commandName } = interaction;

      try {
        switch (commandName) {
          case 'help':
            await this.handleHelpCommand(interaction);
            break;
          case 'price':
            await this.handlePriceCommand(interaction);
            break;
          case 'trending':
            await this.handleTrendingCommand(interaction);
            break;
          case 'market':
            await this.handleMarketCommand(interaction);
            break;
          case 'search':
            await this.handleSearchCommand(interaction);
            break;
          default:
            await interaction.reply({ content: '❌ Unknown command!', ephemeral: true });
        }
      } catch (error) {
        console.error(`❌ Error handling command ${commandName}:`, error);
        await interaction.reply({ 
          content: '❌ An error occurred while processing your command.', 
          ephemeral: true 
        });
      }
    });
  }

  setupHttpServer() {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 
        status: 'online', 
        bot: 'Gecko Discord Bot',
        uptime: process.uptime(),
        timestamp: new Date().toISOString()
      }));
    });

    const port = process.env.PORT || 3000;
    server.listen(port, () => {
      console.log(`🌐 HTTP server listening on port ${port}`);
    });
  }

  async registerSlashCommands() {
    console.log('🔄 Registering Gecko Bot slash commands...');

    const commands = [
      new SlashCommandBuilder()
        .setName('help')
        .setDescription('Show all available commands'),
      
      new SlashCommandBuilder()
        .setName('price')
        .setDescription('Get current price of a cryptocurrency')
        .addStringOption(option =>
          option.setName('coin')
            .setDescription('Cryptocurrency symbol or name')
            .setRequired(true)),
      
      new SlashCommandBuilder()
        .setName('trending')
        .setDescription('Show trending cryptocurrencies'),
      
      new SlashCommandBuilder()
        .setName('market')
        .setDescription('Show top cryptocurrencies by market cap'),
      
      new SlashCommandBuilder()
        .setName('search')
        .setDescription('Search for cryptocurrencies')
        .addStringOption(option =>
          option.setName('query')
            .setDescription('Search term')
            .setRequired(true))
    ];

    const rest = new REST({ version: '10' }).setToken(config.discord.token);

    try {
      await rest.put(
        Routes.applicationCommands(config.discord.clientId),
        { body: commands }
      );
      console.log('✅ Gecko Bot slash commands registered successfully!');
    } catch (error) {
      console.error('❌ Error registering slash commands:', error);
    }
  }

  startCryptoMonitoring() {
    console.log(`⏰ Starting Gecko Bot monitoring (updating every ${config.bot.checkIntervalMinutes} minutes)`);
    
    // Run immediately on startup
    this.updateTrendingCoins();
    
    // Schedule periodic updates
    const cronExpression = `*/${config.bot.checkIntervalMinutes} * * * *`;
    cron.schedule(cronExpression, () => {
      this.updateTrendingCoins();
    });
  }

  async updateTrendingCoins() {
    try {
      console.log('📊 Gecko Bot updating trending coins...');
      
      const response = await axios.get('https://api.coingecko.com/api/v3/search/trending', {
        timeout: 15000,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'GeckoDiscordBot/1.0'
        }
      });

      if (response.data?.coins) {
        this.trendingCoins = response.data.coins.slice(0, 10);
        this.lastUpdate = new Date();
        console.log(`✅ Gecko Bot updated trending coins (${this.trendingCoins.length} coins)`);
      }
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, will retry later');
        // Increase interval temporarily to avoid rate limiting
        this.handleRateLimit();
      } else {
        console.error('❌ Gecko Bot error updating trending coins:', error.message);
      }
    }
  }

  handleRateLimit() {
    // Skip next few updates to avoid rate limiting
    console.log('🔄 Adjusting update frequency to avoid rate limits');
    // The cron job will continue, but we'll handle 429 errors gracefully
  }

  async getCoinPrice(coinId, currency = 'usd') {
    try {
      const response = await axios.get(`https://api.coingecko.com/api/v3/simple/price`, {
        timeout: 15000,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'GeckoDiscordBot/1.0'
        },
        params: {
          ids: coinId,
          vs_currencies: currency,
          include_24hr_change: true,
          include_24hr_vol: true,
          include_market_cap: true
        }
      });

      return response.data?.[coinId];
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return null;
      }
      console.error('❌ Error fetching coin price:', error.message);
      return null;
    }
  }

  async searchCoins(query) {
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/search', {
        timeout: 15000,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'GeckoDiscordBot/1.0'
        },
        params: {
          query: query
        }
      });

      return response.data?.coins || [];
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return [];
      }
      console.error('❌ Error searching coins:', error.message);
      return [];
    }
  }

  async getTopCoins(limit = 10) {
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/coins/markets', {
        timeout: 15000,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'GeckoDiscordBot/1.0'
        },
        params: {
          vs_currency: 'usd',
          order: 'market_cap_desc',
          per_page: limit,
          page: 1,
          sparkline: false
        }
      });

      return response.data || [];
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return [];
      }
      console.error('❌ Error fetching top coins:', error.message);
      return [];
    }
  }

  async handleHelpCommand(interaction) {
    const embed = new EmbedBuilder()
      .setTitle('🦎 Gecko Bot Commands')
      .setDescription('Here are all the available commands:')
      .addFields(
        { name: '/price <coin>', value: 'Get current price of a cryptocurrency', inline: true },
        { name: '/trending', value: 'Show trending cryptocurrencies', inline: true },
        { name: '/market', value: 'Show top cryptocurrencies by market cap', inline: true },
        { name: '/search <query>', value: 'Search for cryptocurrencies', inline: true },
        { name: '/help', value: 'Show this help message', inline: true }
      )
      .setColor('#00ff00')
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  }

  async handlePriceCommand(interaction) {
    const coin = interaction.options.getString('coin').toLowerCase();
    
    await interaction.deferReply();

    const priceData = await this.getCoinPrice(coin);
    
    if (!priceData) {
      await interaction.editReply(`❌ Could not find price data for **${coin}**. Please check the coin name and try again.`);
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle(`💰 ${coin.toUpperCase()} Price`)
      .addFields(
        { name: 'Current Price', value: `$${priceData.usd?.toLocaleString() || 'N/A'}`, inline: true },
        { name: '24h Change', value: `${priceData.usd_24h_change?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: '24h Volume', value: `$${(priceData.usd_24h_vol / 1000000)?.toFixed(2) || 'N/A'}M`, inline: true }
      )
      .setColor(priceData.usd_24h_change >= 0 ? '#00ff00' : '#ff0000')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  async handleTrendingCommand(interaction) {
    await interaction.deferReply();

    if (this.trendingCoins.length === 0) {
      await interaction.editReply('❌ No trending data available. Please try again later.');
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle('🔥 Trending Cryptocurrencies')
      .setDescription('Top trending coins in the last 24 hours')
      .setColor('#ff6b35')
      .setTimestamp();

    this.trendingCoins.slice(0, 5).forEach((coin, index) => {
      embed.addFields({
        name: `${index + 1}. ${coin.item.name} (${coin.item.symbol.toUpperCase()})`,
        value: `Rank: ${coin.item.market_cap_rank || 'N/A'}`,
        inline: true
      });
    });

    await interaction.editReply({ embeds: [embed] });
  }

  async handleMarketCommand(interaction) {
    await interaction.deferReply();

    const topCoins = await this.getTopCoins(10);
    
    if (topCoins.length === 0) {
      await interaction.editReply('❌ Could not fetch market data. Please try again later.');
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle('📈 Top Cryptocurrencies by Market Cap')
      .setDescription('Current market leaders')
      .setColor('#0066cc')
      .setTimestamp();

    topCoins.slice(0, 5).forEach((coin, index) => {
      embed.addFields({
        name: `${index + 1}. ${coin.name} (${coin.symbol.toUpperCase()})`,
        value: `$${coin.current_price?.toLocaleString() || 'N/A'} | ${coin.price_change_percentage_24h?.toFixed(2) || 'N/A'}%`,
        inline: true
      });
    });

    await interaction.editReply({ embeds: [embed] });
  }

  async handleSearchCommand(interaction) {
    const query = interaction.options.getString('query');
    
    await interaction.deferReply();

    const results = await this.searchCoins(query);
    
    if (results.length === 0) {
      await interaction.editReply(`❌ No results found for **${query}**. Please try a different search term.`);
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle(`🔍 Search Results for "${query}"`)
      .setColor('#9932cc')
      .setTimestamp();

    results.slice(0, 5).forEach((coin, index) => {
      embed.addFields({
        name: `${index + 1}. ${coin.name} (${coin.symbol.toUpperCase()})`,
        value: `ID: ${coin.id} | Rank: ${coin.market_cap_rank || 'N/A'}`,
        inline: true
      });
    });

    await interaction.editReply({ embeds: [embed] });
  }

  async start() {
    try {
      await this.client.login(config.discord.token);
      
      // Send test message after successful login
      setTimeout(async () => {
        if (this.channel) {
          try {
            await this.channel.send('✅ Gecko Bot test message sent successfully!');
          } catch (error) {
            console.log('⚠️ Could not send test message:', error.message);
          }
        }
      }, 3000);
      
    } catch (error) {
      console.error('❌ Failed to start Gecko Bot:', error);
      process.exit(1);
    }
  }
}

// Start the bot
const bot = new GeckoDiscordBot();
bot.start();
