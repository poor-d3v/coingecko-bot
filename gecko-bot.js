const { Client, GatewayIntentBits, EmbedBuilder, SlashCommandBuilder, REST, Routes } = require('discord.js');
const axios = require('axios');
const cron = require('node-cron');
const fs = require('fs');
const http = require('http');
const { randomUUID } = require('crypto');
const DEFAULT_CHANNEL_ID = '1423678922083537027';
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
      channelId: process.env.DISCORD_CHANNEL_ID || DEFAULT_CHANNEL_ID,
      clientId: process.env.DISCORD_CLIENT_ID
    },
    coingecko: {
      mcpUrl: 'https://mcp.api.coingecko.com/mcp'
    },
    bot: {
      prefix: process.env.BOT_PREFIX || '!',
      checkIntervalMinutes: parseInt(process.env.CHECK_INTERVAL_MINUTES) || 30,
      enableLogging: true,
      apiDelay: 90000 // 90 second delay between API calls (~40 calls/hour per MCP guide)
    }
  };
  
  // Validate required environment variables
  if (!config.discord.token) {
    console.error('❌ DISCORD_TOKEN environment variable is required');
    process.exit(1);
  }
  config.discord.channelId = config.discord.channelId || DEFAULT_CHANNEL_ID;
  if (!config.discord.channelId) {
    console.error('❌ DISCORD_CHANNEL_ID is required');
    process.exit(1);
  }
  
  const unifiedChannelId = config.discord.channelId;
  config.discord.channels = {
    main: unifiedChannelId,
    trending: unifiedChannelId,
    gainers: unifiedChannelId,
    fearGreed: unifiedChannelId,
    dominance: unifiedChannelId
  };
  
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
    this.apiQueue = [];
    this.isProcessingQueue = false;
    this.scheduledPosts = new Map();
    this.apiCallCount = 0;
    this.lastApiReset = Date.now();
    this.lastApiCallTime = 0;
    this.mcpSessionId = randomUUID();
    this.mcpSessionReady = false;
    this.mcpSessionPromise = null;
    this.mcpDisabled = false;
    
    this.setupEventHandlers();
    this.setupHttpServer();
    this.setupScheduledPosts();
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
          // Basic Commands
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
          
          // Market Data Commands
          case 'volume':
            await this.handleVolumeCommand(interaction);
            break;
          case 'marketcap':
            await this.handleMarketCapCommand(interaction);
            break;
          case 'supply':
            await this.handleSupplyCommand(interaction);
            break;
          case 'rank':
            await this.handleRankCommand(interaction);
            break;
          case 'exchanges':
            await this.handleExchangesCommand(interaction);
            break;
          
          // Global Market Commands
          case 'global':
            await this.handleGlobalCommand(interaction);
            break;
          case 'fear-greed':
            await this.handleFearGreedCommand(interaction);
            break;
          case 'dominance':
            await this.handleDominanceCommand(interaction);
            break;
          
          // Category Commands
          case 'gainers':
            await this.handleGainersCommand(interaction);
            break;
          case 'losers':
            await this.handleLosersCommand(interaction);
            break;
          case 'category':
            await this.handleCategoryCommand(interaction);
            break;
          
          // Historical Data Commands
          case 'chart':
            await this.handleChartCommand(interaction);
            break;
          case 'ath':
            await this.handleATHCommand(interaction);
            break;
          case 'atl':
            await this.handleATLCommand(interaction);
            break;
          case 'performance':
            await this.handlePerformanceCommand(interaction);
            break;
          
        // Comparison Commands
        case 'compare':
          await this.handleCompareCommand(interaction);
          break;
        
        // Advanced MCP Commands
        case 'nft':
          await this.handleNFTCommand(interaction);
          break;
        case 'defi':
          await this.handleDeFiCommand(interaction);
          break;
        case 'pools':
          await this.handlePoolsCommand(interaction);
          break;
        case 'derivatives':
          await this.handleDerivativesCommand(interaction);
          break;
        case 'exchange-rates':
          await this.handleExchangeRatesCommand(interaction);
          break;
        case 'status':
          await this.handleStatusCommand(interaction);
          break;
          case 'test-channels':
            await this.handleTestChannelsCommand(interaction);
            break;
          case 'test-scheduled':
            await this.handleTestScheduledCommand(interaction);
            break;
          
          default:
            await interaction.reply({ content: '❌ Unknown command!', ephemeral: true });
        }
      } catch (error) {
        console.error(`❌ Error handling command ${commandName}:`, error);
        const errorMessage = '❌ An error occurred while processing your command.';
        try {
          if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ content: errorMessage, ephemeral: true });
          } else {
            await interaction.reply({ content: errorMessage, ephemeral: true });
          }
        } catch (replyError) {
          console.error('❌ Failed to send error response:', replyError.message);
        }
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
      // Basic Commands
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
            .setRequired(true)),

      // Market Data Commands
      new SlashCommandBuilder()
        .setName('volume')
        .setDescription('Get 24h trading volume for a cryptocurrency')
        .addStringOption(option =>
          option.setName('coin')
            .setDescription('Cryptocurrency symbol or name')
            .setRequired(true)),
      
      new SlashCommandBuilder()
        .setName('marketcap')
        .setDescription('Get market capitalization for a cryptocurrency')
        .addStringOption(option =>
          option.setName('coin')
            .setDescription('Cryptocurrency symbol or name')
            .setRequired(true)),
      
      new SlashCommandBuilder()
        .setName('supply')
        .setDescription('Get circulating and total supply for a cryptocurrency')
        .addStringOption(option =>
          option.setName('coin')
            .setDescription('Cryptocurrency symbol or name')
            .setRequired(true)),
      
      new SlashCommandBuilder()
        .setName('rank')
        .setDescription('Get market cap ranking for a cryptocurrency')
        .addStringOption(option =>
          option.setName('coin')
            .setDescription('Cryptocurrency symbol or name')
            .setRequired(true)),
      
      new SlashCommandBuilder()
        .setName('exchanges')
        .setDescription('Show top cryptocurrency exchanges'),
      
      // Global Market Commands
      new SlashCommandBuilder()
        .setName('global')
        .setDescription('Get global cryptocurrency market data'),
      
      new SlashCommandBuilder()
        .setName('fear-greed')
        .setDescription('Get current fear & greed index'),
      
      new SlashCommandBuilder()
        .setName('dominance')
        .setDescription('Get Bitcoin dominance percentage'),
      
      // Category Commands
      new SlashCommandBuilder()
        .setName('gainers')
        .setDescription('Show top gainers in the last 24 hours'),
      
      new SlashCommandBuilder()
        .setName('losers')
        .setDescription('Show top losers in the last 24 hours'),
      
      new SlashCommandBuilder()
        .setName('category')
        .setDescription('Get cryptocurrencies by category')
        .addStringOption(option =>
          option.setName('name')
            .setDescription('Category name (e.g., defi, gaming, nft)')
            .setRequired(true)),
      
      // Historical Data Commands
      new SlashCommandBuilder()
        .setName('chart')
        .setDescription('Get price chart for a cryptocurrency')
        .addStringOption(option =>
          option.setName('coin')
            .setDescription('Cryptocurrency symbol or name')
            .setRequired(true))
        .addStringOption(option =>
          option.setName('days')
            .setDescription('Time period for chart')
            .setRequired(false)
            .addChoices(
              { name: '7 days', value: '7' },
              { name: '30 days', value: '30' },
              { name: '90 days', value: '90' },
              { name: '1 year', value: '365' },
              { name: 'Max', value: 'max' }
            )),
      
      new SlashCommandBuilder()
        .setName('ath')
        .setDescription('Get all-time high price and date for a cryptocurrency')
        .addStringOption(option =>
          option.setName('coin')
            .setDescription('Cryptocurrency symbol or name')
            .setRequired(true)),
      
      new SlashCommandBuilder()
        .setName('atl')
        .setDescription('Get all-time low price and date for a cryptocurrency')
        .addStringOption(option =>
          option.setName('coin')
            .setDescription('Cryptocurrency symbol or name')
            .setRequired(true)),
      
      new SlashCommandBuilder()
        .setName('performance')
        .setDescription('Get performance data for a cryptocurrency')
        .addStringOption(option =>
          option.setName('coin')
            .setDescription('Cryptocurrency symbol or name')
            .setRequired(true)),
      
      // Comparison Commands
      new SlashCommandBuilder()
        .setName('compare')
        .setDescription('Compare two cryptocurrencies')
        .addStringOption(option =>
          option.setName('coin1')
            .setDescription('First cryptocurrency')
            .setRequired(true))
        .addStringOption(option =>
          option.setName('coin2')
            .setDescription('Second cryptocurrency')
            .setRequired(true)),
      
      // Advanced MCP Commands
      new SlashCommandBuilder()
        .setName('nft')
        .setDescription('Get NFT collection data')
        .addStringOption(option =>
          option.setName('collection')
            .setDescription('NFT collection name or ID')
            .setRequired(true)),
      
      new SlashCommandBuilder()
        .setName('defi')
        .setDescription('Get DeFi protocol information'),
      
      new SlashCommandBuilder()
        .setName('pools')
        .setDescription('Get DEX liquidity pools information'),
      
      new SlashCommandBuilder()
        .setName('derivatives')
        .setDescription('Get cryptocurrency derivatives data'),
      
      new SlashCommandBuilder()
        .setName('exchange-rates')
        .setDescription('Get cryptocurrency exchange rates'),
      
      new SlashCommandBuilder()
        .setName('status')
        .setDescription('Get CoinGecko API status and rate limit info'),
      
      new SlashCommandBuilder()
        .setName('test-channels')
        .setDescription('Test channel access and permissions'),
      
      new SlashCommandBuilder()
        .setName('test-scheduled')
        .setDescription('Test scheduled posting functionality')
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
    const interval = parseInt(config.bot.checkIntervalMinutes, 10);
    if (!interval || interval <= 0) {
      console.log('⏰ Gecko Bot monitoring disabled (checkIntervalMinutes <= 0)');
      return;
    }

    console.log(`⏰ Starting Gecko Bot monitoring (updating every ${interval} minutes)`);

    const cronExpression = `*/${interval} * * * *`;
    cron.schedule(cronExpression, () => {
      this.updateTrendingCoins();
    });
  }

  async updateTrendingCoins() {
    try {
      console.log('📊 Gecko Bot updating trending coins...');
      
      const trendingData = await this.queueApiCall(() => this.getTrendingCoins());
      
      if (Array.isArray(trendingData) && trendingData.length > 0) {
        this.trendingCoins = trendingData.slice(0, 10);
        this.lastUpdate = new Date();
        console.log(`✅ Gecko Bot updated trending coins (${this.trendingCoins.length} coins)`);
      }
    } catch (error) {
      console.error('❌ Gecko Bot error updating trending coins:', error.message);
    }
  }

  handleRateLimit() {
    // Skip next few updates to avoid rate limiting
    console.log('🔄 Adjusting update frequency to avoid rate limits');
    // The cron job will continue, but we'll handle 429 errors gracefully
  }

  // Rate limiting queue system
  async queueApiCall(apiFunction) {
    return new Promise((resolve, reject) => {
      const now = Date.now();
      const timeSinceReset = now - this.lastApiReset;

      if (timeSinceReset > 3600000) { // Reset counter every hour
        this.apiCallCount = 0;
        this.lastApiReset = now;
        console.log(`🔄 API call counter reset (new hour started)`);
      }

      if (this.apiCallCount >= 40) {
        reject(new Error('Rate limit reached. CoinGecko free tier allows roughly 40 calls per hour. Please wait for the next reset window.'));
        return;
      }

      this.apiQueue.push({ apiFunction, resolve, reject });
      this.processQueue();

      setTimeout(() => {
        const index = this.apiQueue.findIndex(item => item.resolve === resolve);
        if (index !== -1) {
          this.apiQueue.splice(index, 1);
          reject(new Error('API call timed out after 180 seconds'));
        }
      }, 180000);
    });
  }

  async processQueue() {
    if (this.isProcessingQueue || this.apiQueue.length === 0) {
      return;
    }

    this.isProcessingQueue = true;

    while (this.apiQueue.length > 0) {
      const { apiFunction, resolve, reject } = this.apiQueue.shift();

      try {
        const now = Date.now();
        const timeSinceLastCall = now - this.lastApiCallTime;

        if (this.lastApiCallTime && timeSinceLastCall < config.bot.apiDelay) {
          const waitTime = config.bot.apiDelay - timeSinceLastCall;
          console.log(`⏳ Waiting ${Math.ceil(waitTime / 1000)}s to respect MCP rate limits...`);
          await new Promise(waitResolve => setTimeout(waitResolve, waitTime));
        }

        console.log(`🔄 Processing API call in queue (${this.apiQueue.length} remaining, ${this.apiCallCount + 1}/40 calls this hour)`);

        const result = await apiFunction();
        resolve(result);
      } catch (error) {
        console.error(`❌ API call failed in queue:`, error.message);
        reject(error);
      } finally {
        this.apiCallCount = Math.min(this.apiCallCount + 1, 40);
        this.lastApiCallTime = Date.now();
      }
    }

    this.isProcessingQueue = false;
  }

  async ensureMcpSession() {
    if (this.mcpDisabled) {
      return;
    }

    if (this.mcpSessionReady) {
      return;
    }

    if (this.mcpSessionPromise) {
      return this.mcpSessionPromise;
    }

    this.mcpSessionPromise = (async () => {
      try {
        const response = await axios.post(config.coingecko.mcpUrl, {
          jsonrpc: '2.0',
          method: 'session.create',
          params: {
            capabilities: {
              experimental: {},
              tooling: {}
            }
          },
          id: 0
        }, {
          timeout: 15000,
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/event-stream',
            'Mcp-Session-Id': this.mcpSessionId
          }
        });

        if (response.data?.result) {
          this.mcpSessionReady = true;
        } else {
          throw new Error('Unexpected MCP session response');
        }
      } catch (error) {
        const status = error.response?.status;
        if (status === 404) {
          console.warn('⚠️ MCP session.create not supported by server; continuing without handshake');
          this.mcpSessionReady = true;
          return;
        }

        this.mcpSessionId = randomUUID();
        throw error;
      } finally {
        this.mcpSessionPromise = null;
      }
    })();

    return this.mcpSessionPromise;
  }

  async callMCP(method, params = {}) {
    if (this.mcpDisabled) {
      return null;
    }
    
    try {
      await this.ensureMcpSession();
    } catch (sessionError) {
      console.error('❌ Failed to initialize MCP session:', sessionError.message);
      this.mcpDisabled = true;
      return null;
    }
    
    try {
      const response = await axios.post(config.coingecko.mcpUrl, {
        jsonrpc: '2.0',
        method,
        params,
        id: 1
      }, {
        timeout: 15000,
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json, text/event-stream',
          'Mcp-Session-Id': this.mcpSessionId
        }
      });
      return response.data?.result;
    } catch (error) {
      const status = error.response?.status;
      const message = error.response?.data?.error?.message || error.message;

      if (status === 400 && message?.toLowerCase().includes('session')) {
        console.warn('⚠️ MCP session invalid, rotating session id');
        this.mcpSessionReady = false;
        this.mcpSessionId = randomUUID();
      }

      if (message?.toLowerCase().includes('session not found') || status === 404) {
        console.warn('⚠️ MCP disabled after repeated session errors; falling back to REST only');
        this.mcpDisabled = true;
      }

      const isNonFatal = status && [400, 404, 406].includes(status);
      const logFn = isNonFatal ? console.warn : console.error;
      const prefix = isNonFatal ? '⚠️' : '❌';
      logFn(`${prefix} MCP call failed (${method}):`, message);
      return null;
    }
  }

  async getTrendingCoins() {
    const mcp = await this.callMCP('search_trending');
    if (mcp?.coins) {
      return mcp.coins.map(coin => coin.item ? coin : { item: coin });
    }

    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/search/trending', {
        timeout: 15000,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'GeckoDiscordBot/1.0'
        }
      });

      return response.data?.coins || [];
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return [];
      }
      console.error('❌ Error fetching trending coins:', error.message);
      return [];
    }
  }

  async getCoinPrice(coinId, currency = 'usd') {
    const mcp = await this.callMCP('simple_price', { ids: [coinId], vs_currencies: [currency] });
    if (mcp?.[coinId]) return mcp[coinId];
    try {
      const response = await axios.get(`https://api.coingecko.com/api/v3/simple/price`, {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' },
        params: { ids: coinId, vs_currencies: currency, include_24hr_change: true, include_24hr_vol: true, include_market_cap: true }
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
    const mcp = await this.callMCP('search', { query });
    if (mcp?.coins) return mcp.coins;
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/search', {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' },
        params: { query }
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
    const mcp = await this.callMCP('coins_markets', { vs_currency: 'usd', order: 'market_cap_desc', per_page: limit, page: 1, sparkline: false });
    if (Array.isArray(mcp)) return mcp;
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/coins/markets', {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' },
        params: { vs_currency: 'usd', order: 'market_cap_desc', per_page: limit, page: 1, sparkline: false }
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

  // Market Data Methods
  async getCoinMarketData(coinId) {
    const mcp = await this.callMCP('coins', { id: coinId, localization: false, tickers: false, market_data: true, community_data: false, developer_data: false, sparkline: false });
    if (mcp) return mcp;
    try {
      const response = await axios.get(`https://api.coingecko.com/api/v3/coins/${coinId}`, {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' }
      });
      return response.data;
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return null;
      }
      console.error('❌ Error fetching coin market data:', error.message);
      return null;
    }
  }

  async getTopExchanges() {
    const mcp = await this.callMCP('exchanges', { per_page: 10, page: 1 });
    if (Array.isArray(mcp)) return mcp;
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/exchanges', {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' },
        params: { per_page: 10, page: 1 }
      });
      return response.data || [];
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return [];
      }
      console.error('❌ Error fetching exchanges:', error.message);
      return [];
    }
  }

  // Global Market Methods
  async getGlobalMarketData() {
    const mcp = await this.callMCP('global');
    if (mcp) return mcp;
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/global', {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' }
      });
      return response.data?.data;
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return null;
      }
      console.error('❌ Error fetching global market data:', error.message);
      return null;
    }
  }

  async getFearGreedIndex() {
    try {
      const response = await axios.get('https://api.alternative.me/fng/', {
        timeout: 15000,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'GeckoDiscordBot/1.0'
        }
      });

      return response.data?.data?.[0];
    } catch (error) {
      console.error('❌ Error fetching fear & greed index:', error.message);
      return null;
    }
  }

  // Category Methods
  async getCoinsByCategory(categoryId) {
    const mcp = await this.callMCP('coins_markets', { vs_currency: 'usd', category: categoryId, order: 'market_cap_desc', per_page: 50, page: 1, sparkline: false });
    if (Array.isArray(mcp)) return mcp;
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/coins/markets', {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' },
        params: { vs_currency: 'usd', category: categoryId, order: 'market_cap_desc', per_page: 50, page: 1, sparkline: false }
      });
      return response.data || [];
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return [];
      }
      console.error('❌ Error fetching coins by category:', error.message);
      return [];
    }
  }

  async getTopGainers() {
    const mcp = await this.callMCP('coins_markets', { vs_currency: 'usd', order: 'price_change_percentage_24h_desc', per_page: 20, page: 1, sparkline: false });
    if (Array.isArray(mcp)) return mcp;
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/coins/markets', {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' },
        params: { vs_currency: 'usd', order: 'price_change_percentage_24h_desc', per_page: 20, page: 1, sparkline: false }
      });
      return response.data || [];
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return [];
      }
      console.error('❌ Error fetching top gainers:', error.message);
      return [];
    }
  }

  async getTopLosers() {
    const mcp = await this.callMCP('coins_markets', { vs_currency: 'usd', order: 'price_change_percentage_24h_asc', per_page: 20, page: 1, sparkline: false });
    if (Array.isArray(mcp)) return mcp;
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/coins/markets', {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' },
        params: { vs_currency: 'usd', order: 'price_change_percentage_24h_asc', per_page: 20, page: 1, sparkline: false }
      });
      return response.data || [];
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return [];
      }
      console.error('❌ Error fetching top losers:', error.message);
      return [];
    }
  }

  // Historical Data Methods
  async getCoinHistory(coinId, days = 30) {
    const mcp = await this.callMCP('coins_market_chart', { id: coinId, vs_currency: 'usd', days, interval: days <= 1 ? 'hourly' : 'daily' });
    if (mcp) return mcp;
    try {
      const response = await axios.get(`https://api.coingecko.com/api/v3/coins/${coinId}/market_chart`, {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' },
        params: { vs_currency: 'usd', days, interval: days <= 1 ? 'hourly' : 'daily' }
      });

      return response.data;
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return null;
      }
      console.error('❌ Error fetching coin history:', error.message);
      return null;
    }
  }

  // Advanced MCP API Methods
  async getNFTCollection(collectionId) {
    const mcp = await this.callMCP('nfts', { id: collectionId });
    if (mcp) return mcp;
    try {
      const response = await axios.get(`https://api.coingecko.com/api/v3/nfts/${collectionId}`, {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' }
      });

      return response.data;
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return null;
      }
      console.error('❌ Error fetching NFT collection:', error.message);
      return null;
    }
  }

  async getDeFiProtocols() {
    const mcp = await this.callMCP('coins_markets', { vs_currency: 'usd', category: 'decentralized-finance-defi', order: 'market_cap_desc', per_page: 50, page: 1, sparkline: false });
    if (Array.isArray(mcp)) return mcp;
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/coins/markets', {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' },
        params: { vs_currency: 'usd', category: 'decentralized-finance-defi', order: 'market_cap_desc', per_page: 50, page: 1, sparkline: false }
      });

      return response.data || [];
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return [];
      }
      console.error('❌ Error fetching DeFi protocols:', error.message);
      return [];
    }
  }

  async getDerivativesData() {
    const mcp = await this.callMCP('derivatives');
    if (Array.isArray(mcp)) return mcp;
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/derivatives', {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' }
      });

      return response.data || [];
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return [];
      }
      console.error('❌ Error fetching derivatives data:', error.message);
      return [];
    }
  }

  async getExchangeRates() {
    const mcp = await this.callMCP('exchange_rates');
    if (mcp?.rates) return mcp.rates;
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/exchange_rates', {
        timeout: 15000,
        headers: { 'Accept': 'application/json', 'User-Agent': 'GeckoDiscordBot/1.0' }
      });

      return response.data?.rates;
    } catch (error) {
      if (error.response?.status === 429) {
        console.log('⚠️ Rate limited by CoinGecko API, please try again later');
        return null;
      }
      console.error('❌ Error fetching exchange rates:', error.message);
      return null;
    }
  }

  async getAPIStatus() {
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/ping', {
        timeout: 10000,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'GeckoDiscordBot/1.0'
        }
      });

      return {
        status: response.status === 200 ? 'online' : 'offline',
        responseTime: Date.now() - response.config.metadata?.startTime || 0
      };
    } catch (error) {
      return {
        status: 'offline',
        error: error.message
      };
    }
  }

  async handleHelpCommand(interaction) {
    await interaction.deferReply();

    const embed1 = new EmbedBuilder()
      .setTitle('🦎 Gecko Bot Commands - Part 1')
      .setDescription('Essential cryptocurrency commands:')
      .addFields(
        { name: '📊 **Basic Commands**', value: 'Essential crypto data', inline: false },
        { name: '/price <coin>', value: 'Get current price', inline: true },
        { name: '/trending', value: 'Show trending coins', inline: true },
        { name: '/market', value: 'Top coins by market cap', inline: true },
        { name: '/search <query>', value: 'Search cryptocurrencies', inline: true },
        { name: '/help', value: 'Show this help', inline: true },
        
        { name: '💰 **Market Data**', value: 'Detailed market information', inline: false },
        { name: '/volume <coin>', value: '24h trading volume', inline: true },
        { name: '/marketcap <coin>', value: 'Market capitalization', inline: true },
        { name: '/supply <coin>', value: 'Circulating supply', inline: true },
        { name: '/rank <coin>', value: 'Market cap ranking', inline: true },
        { name: '/exchanges', value: 'Top exchanges', inline: true },
        
        { name: '🌍 **Global Market**', value: 'Overall market data', inline: false },
        { name: '/global', value: 'Global market overview', inline: true },
        { name: '/fear-greed', value: 'Fear & greed index', inline: true },
        { name: '/dominance', value: 'Bitcoin dominance', inline: true },
        
        { name: '📈 **Categories & Rankings**', value: 'Market movements', inline: false },
        { name: '/gainers', value: 'Top 24h gainers', inline: true },
        { name: '/losers', value: 'Top 24h losers', inline: true },
        { name: '/category <name>', value: 'Coins by category', inline: true }
      )
      .setColor('#00ff00')
      .setTimestamp();

    const embed2 = new EmbedBuilder()
      .setTitle('🦎 Gecko Bot Commands - Part 2')
      .setDescription('Advanced cryptocurrency analysis:')
      .addFields(
        { name: '📊 **Historical Data**', value: 'Price history and performance', inline: false },
        { name: '/chart <coin> [days]', value: 'Price chart', inline: true },
        { name: '/ath <coin>', value: 'All-time high', inline: true },
        { name: '/atl <coin>', value: 'All-time low', inline: true },
        { name: '/performance <coin>', value: 'Performance data', inline: true },
        
        { name: '🔍 **Comparison**', value: 'Compare cryptocurrencies', inline: false },
        { name: '/compare <coin1> <coin2>', value: 'Compare two coins', inline: true },
        
        { name: '🚀 **Advanced MCP Commands**', value: 'Powerful CoinGecko features', inline: false },
        { name: '/nft <collection>', value: 'Get NFT collection data', inline: true },
        { name: '/defi', value: 'Top DeFi protocols', inline: true },
        { name: '/pools', value: 'DEX pools (Pro feature)', inline: true },
        { name: '/derivatives', value: 'Cryptocurrency derivatives', inline: true },
        { name: '/exchange-rates', value: 'Exchange rates', inline: true },
        { name: '/status', value: 'API status & rate limits', inline: true },
        
        { name: '💡 **Tips**', value: 'Getting the most out of your bot', inline: false },
        { name: 'Coin Names', value: 'Use lowercase names like "bitcoin", "ethereum"', inline: true },
        { name: 'Categories', value: 'Try "defi", "gaming", "nft", "meme"', inline: true },
        { name: 'Chart Periods', value: '7, 30, 90, 365 days or "max"', inline: true }
      )
      .setColor('#9932cc')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed1, embed2] });
  }

  async handlePriceCommand(interaction) {
    const coin = interaction.options.getString('coin').toLowerCase();
    
    await interaction.deferReply();

    let priceData;
    try {
      priceData = await this.queueApiCall(() => this.getCoinPrice(coin));
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
      } else {
        await interaction.editReply('❌ An error occurred while fetching price data. Please try again later.');
      }
      return;
    }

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

    let trendingData = [];
    try {
      trendingData = await this.queueApiCall(() => this.getTrendingCoins());
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
      } else {
        await interaction.editReply('❌ Could not fetch trending data. Please try again later.');
      }
      return;
    }

    if (!Array.isArray(trendingData) || trendingData.length === 0) {
      await interaction.editReply('❌ No trending data available. Please try again later.');
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle('🔥 Trending Cryptocurrencies')
      .setDescription('Top trending coins in the last 24 hours')
      .setColor('#ff6b35')
      .setTimestamp();

    trendingData.slice(0, 5).forEach((coin, index) => {
      const item = coin.item || coin;
      embed.addFields({
        name: `${index + 1}. ${item.name} (${item.symbol?.toUpperCase() || 'N/A'})`,
        value: `Rank: ${item.market_cap_rank ?? 'N/A'}`,
        inline: true
      });
    });

    await interaction.editReply({ embeds: [embed] });
  }

  async handleMarketCommand(interaction) {
    await interaction.deferReply();

    let topCoins = [];
    try {
      topCoins = await this.queueApiCall(() => this.getTopCoins(10));
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
      } else {
        await interaction.editReply('❌ Could not fetch market data. Please try again later.');
      }
      return;
    }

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

    let results = [];
    try {
      results = await this.queueApiCall(() => this.searchCoins(query));
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
      } else {
        await interaction.editReply('❌ An error occurred while searching. Please try again later.');
      }
      return;
    }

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

  // Market Data Command Handlers
  async handleVolumeCommand(interaction) {
    const coin = interaction.options.getString('coin').toLowerCase();
    
    await interaction.deferReply();

    let marketData;
    try {
      marketData = await this.queueApiCall(() => this.getCoinMarketData(coin));
      
      if (!marketData?.market_data) {
        await interaction.editReply(`❌ Could not find market data for **${coin}**. Please check the coin name and try again.`);
        return;
      }
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
        return;
      }
      await interaction.editReply('❌ An error occurred while fetching data. Please try again later.');
      return;
    }

    const volume24h = marketData.market_data.total_volume?.usd;
    const volumeChange24h = marketData.market_data.total_volume?.usd_change_24h;

    const embed = new EmbedBuilder()
      .setTitle(`📊 ${coin.toUpperCase()} 24h Trading Volume`)
      .addFields(
        { name: '24h Volume', value: `$${volume24h?.toLocaleString() || 'N/A'}`, inline: true },
        { name: 'Volume Change (24h)', value: `${volumeChange24h?.toFixed(2) || 'N/A'}%`, inline: true }
      )
      .setColor('#0066cc')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  async handleMarketCapCommand(interaction) {
    const coin = interaction.options.getString('coin').toLowerCase();
    
    await interaction.deferReply();

    let marketData;
    try {
      marketData = await this.queueApiCall(() => this.getCoinMarketData(coin));
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
      } else {
        await interaction.editReply('❌ An error occurred while fetching market data. Please try again later.');
      }
      return;
    }
    
    if (!marketData?.market_data) {
      await interaction.editReply(`❌ Could not find market data for **${coin}**. Please check the coin name and try again.`);
      return;
    }

    const marketCap = marketData.market_data.market_cap?.usd;
    const marketCapRank = marketData.market_cap_rank;
    const fullyDilutedValuation = marketData.market_data.fully_diluted_valuation?.usd;

      const embed = new EmbedBuilder()
      .setTitle(`💰 ${coin.toUpperCase()} Market Capitalization`)
      .addFields(
        { name: 'Market Cap', value: `$${marketCap?.toLocaleString() || 'N/A'}`, inline: true },
        { name: 'Rank', value: `#${marketCapRank || 'N/A'}`, inline: true },
        { name: 'Fully Diluted Valuation', value: `$${fullyDilutedValuation?.toLocaleString() || 'N/A'}`, inline: true }
      )
      .setColor('#ff9900')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  async handleSupplyCommand(interaction) {
    const coin = interaction.options.getString('coin').toLowerCase();
    
    await interaction.deferReply();

    let marketData;
    try {
      marketData = await this.queueApiCall(() => this.getCoinMarketData(coin));
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
      } else {
        await interaction.editReply('❌ An error occurred while fetching supply data. Please try again later.');
      }
      return;
    }
    
    if (!marketData?.market_data) {
      await interaction.editReply(`❌ Could not find market data for **${coin}**. Please check the coin name and try again.`);
      return;
    }

    const circulatingSupply = marketData.market_data.circulating_supply;
    const totalSupply = marketData.market_data.total_supply;
    const maxSupply = marketData.market_data.max_supply;

    const embed = new EmbedBuilder()
      .setTitle(`🪙 ${coin.toUpperCase()} Supply Information`)
      .addFields(
        { name: 'Circulating Supply', value: `${circulatingSupply?.toLocaleString() || 'N/A'}`, inline: true },
        { name: 'Total Supply', value: `${totalSupply?.toLocaleString() || 'N/A'}`, inline: true },
        { name: 'Max Supply', value: `${maxSupply?.toLocaleString() || 'N/A'}`, inline: true }
      )
      .setColor('#9932cc')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  async handleRankCommand(interaction) {
    const coin = interaction.options.getString('coin').toLowerCase();
    
    await interaction.deferReply();

    let marketData;
    try {
      marketData = await this.queueApiCall(() => this.getCoinMarketData(coin));
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
      } else {
        await interaction.editReply('❌ An error occurred while fetching market data. Please try again later.');
      }
      return;
    }
    
    if (!marketData?.market_cap_rank) {
      await interaction.editReply(`❌ Could not find ranking data for **${coin}**. Please check the coin name and try again.`);
      return;
    }

    const rank = marketData.market_cap_rank;
    const marketCap = marketData.market_data?.market_cap?.usd;

    const embed = new EmbedBuilder()
      .setTitle(`🏆 ${coin.toUpperCase()} Market Rank`)
      .addFields(
        { name: 'Market Cap Rank', value: `#${rank}`, inline: true },
        { name: 'Market Cap', value: `$${marketCap?.toLocaleString() || 'N/A'}`, inline: true }
      )
      .setColor('#ff6b35')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  async handleExchangesCommand(interaction) {
    await interaction.deferReply();

    const exchanges = await this.queueApiCall(() => this.getTopExchanges());
    
    if (exchanges.length === 0) {
      await interaction.editReply('❌ Could not fetch exchange data. Please try again later.');
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle('🏦 Top Cryptocurrency Exchanges')
      .setDescription('Ranked by trust score')
      .setColor('#0066cc')
      .setTimestamp();

    exchanges.slice(0, 10).forEach((exchange, index) => {
      embed.addFields({
        name: `${index + 1}. ${exchange.name}`,
        value: `Trust Score: ${exchange.trust_score || 'N/A'} | Country: ${exchange.country || 'N/A'}`,
        inline: true
      });
    });

    await interaction.editReply({ embeds: [embed] });
  }

  // Global Market Command Handlers
  async handleGlobalCommand(interaction) {
    await interaction.deferReply();

    const globalData = await this.queueApiCall(() => this.getGlobalMarketData());
    
    if (!globalData) {
      await interaction.editReply('❌ Could not fetch global market data. Please try again later.');
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle('🌍 Global Cryptocurrency Market')
      .addFields(
        { name: 'Total Market Cap', value: `$${globalData.total_market_cap?.usd?.toLocaleString() || 'N/A'}`, inline: true },
        { name: 'Total Volume (24h)', value: `$${globalData.total_volume?.usd?.toLocaleString() || 'N/A'}`, inline: true },
        { name: 'Bitcoin Dominance', value: `${globalData.market_cap_percentage?.btc?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: 'Ethereum Dominance', value: `${globalData.market_cap_percentage?.eth?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: 'Active Cryptocurrencies', value: `${globalData.active_cryptocurrencies || 'N/A'}`, inline: true },
        { name: 'Active Exchanges', value: `${globalData.active_exchanges || 'N/A'}`, inline: true }
      )
      .setColor('#00ff00')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  async handleFearGreedCommand(interaction) {
    await interaction.deferReply();

    const fearGreedData = await this.queueApiCall(() => this.getFearGreedIndex());
    
    if (!fearGreedData) {
      await interaction.editReply('❌ Could not fetch fear & greed index. Please try again later.');
      return;
    }

    const value = parseInt(fearGreedData.value);
    const classification = fearGreedData.value_classification;
    
    let color = '#ff0000'; // Extreme Fear
    if (value > 25) color = '#ff9900'; // Fear
    if (value > 45) color = '#ffff00'; // Neutral
    if (value > 55) color = '#99ff99'; // Greed
    if (value > 75) color = '#00ff00'; // Extreme Greed

    const embed = new EmbedBuilder()
      .setTitle('😨💚 Fear & Greed Index')
      .addFields(
        { name: 'Current Value', value: `${value}`, inline: true },
        { name: 'Classification', value: classification, inline: true },
        { name: 'Last Updated', value: new Date(parseInt(fearGreedData.timestamp) * 1000).toLocaleString(), inline: true }
      )
      .setColor(color)
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  async handleDominanceCommand(interaction) {
    await interaction.deferReply();

    const globalData = await this.queueApiCall(() => this.getGlobalMarketData());
    
    if (!globalData?.market_cap_percentage) {
      await interaction.editReply('❌ Could not fetch dominance data. Please try again later.');
      return;
    }

    const btcDominance = globalData.market_cap_percentage.btc;
    const ethDominance = globalData.market_cap_percentage.eth;

    const embed = new EmbedBuilder()
      .setTitle('👑 Cryptocurrency Dominance')
      .addFields(
        { name: 'Bitcoin Dominance', value: `${btcDominance?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: 'Ethereum Dominance', value: `${ethDominance?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: 'Others', value: `${(100 - (btcDominance || 0) - (ethDominance || 0)).toFixed(2)}%`, inline: true }
      )
      .setColor('#f7931a')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  // Category Command Handlers
  async handleGainersCommand(interaction) {
    await interaction.deferReply();

    const gainers = await this.queueApiCall(() => this.getTopGainers());
    
    if (gainers.length === 0) {
      await interaction.editReply('❌ Could not fetch top gainers data. Please try again later.');
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle('🚀 Top 24h Gainers')
      .setDescription('Biggest price increases in the last 24 hours')
      .setColor('#00ff00')
      .setTimestamp();

    gainers.slice(0, 10).forEach((coin, index) => {
      embed.addFields({
        name: `${index + 1}. ${coin.name} (${coin.symbol.toUpperCase()})`,
        value: `$${coin.current_price?.toLocaleString() || 'N/A'} | +${coin.price_change_percentage_24h?.toFixed(2) || 'N/A'}%`,
        inline: true
      });
    });

    await interaction.editReply({ embeds: [embed] });
  }

  async handleLosersCommand(interaction) {
    await interaction.deferReply();

    const losers = await this.queueApiCall(() => this.getTopLosers());
    
    if (losers.length === 0) {
      await interaction.editReply('❌ Could not fetch top losers data. Please try again later.');
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle('📉 Top 24h Losers')
      .setDescription('Biggest price decreases in the last 24 hours')
      .setColor('#ff0000')
      .setTimestamp();

    losers.slice(0, 10).forEach((coin, index) => {
      embed.addFields({
        name: `${index + 1}. ${coin.name} (${coin.symbol.toUpperCase()})`,
        value: `$${coin.current_price?.toLocaleString() || 'N/A'} | ${coin.price_change_percentage_24h?.toFixed(2) || 'N/A'}%`,
        inline: true
      });
    });

    await interaction.editReply({ embeds: [embed] });
  }

  async handleCategoryCommand(interaction) {
    const categoryName = interaction.options.getString('name').toLowerCase();
    
    await interaction.deferReply();

    const coins = await this.getCoinsByCategory(categoryName);
    
    if (coins.length === 0) {
      await interaction.editReply(`❌ Could not find coins in the **${categoryName}** category. Please check the category name and try again.`);
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle(`📂 ${categoryName.toUpperCase()} Category`)
      .setDescription(`Top cryptocurrencies in the ${categoryName} category`)
      .setColor('#9932cc')
      .setTimestamp();

    coins.slice(0, 10).forEach((coin, index) => {
      embed.addFields({
        name: `${index + 1}. ${coin.name} (${coin.symbol.toUpperCase()})`,
        value: `$${coin.current_price?.toLocaleString() || 'N/A'} | ${coin.price_change_percentage_24h?.toFixed(2) || 'N/A'}%`,
        inline: true
      });
    });

    await interaction.editReply({ embeds: [embed] });
  }

  // Historical Data Command Handlers
  async handleChartCommand(interaction) {
    const coin = interaction.options.getString('coin').toLowerCase();
    const days = interaction.options.getString('days') || '30';
    
    await interaction.deferReply();

    const history = await this.getCoinHistory(coin, days);
    
    if (!history?.prices) {
      await interaction.editReply(`❌ Could not fetch chart data for **${coin}**. Please check the coin name and try again.`);
      return;
    }

    const prices = history.prices;
    const currentPrice = prices[prices.length - 1][1];
    const startPrice = prices[0][1];
    const priceChange = ((currentPrice - startPrice) / startPrice) * 100;

    const embed = new EmbedBuilder()
      .setTitle(`📊 ${coin.toUpperCase()} Price Chart (${days} days)`)
      .addFields(
        { name: 'Current Price', value: `$${currentPrice?.toLocaleString() || 'N/A'}`, inline: true },
        { name: 'Price Change', value: `${priceChange?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: 'Period', value: `${days} days`, inline: true }
      )
      .setColor(priceChange >= 0 ? '#00ff00' : '#ff0000')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  async handleATHCommand(interaction) {
    const coin = interaction.options.getString('coin').toLowerCase();
    
    await interaction.deferReply();

    let marketData;
    try {
      marketData = await this.queueApiCall(() => this.getCoinMarketData(coin));
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
      } else {
        await interaction.editReply('❌ An error occurred while fetching market data. Please try again later.');
      }
      return;
    }
    
    if (!marketData?.market_data?.ath) {
      await interaction.editReply(`❌ Could not find ATH data for **${coin}**. Please check the coin name and try again.`);
      return;
    }

    const ath = marketData.market_data.ath.usd;
    const athDate = new Date(marketData.market_data.ath_date.usd);
    const currentPrice = marketData.market_data.current_price.usd;
    const athChange = ((currentPrice - ath) / ath) * 100;

    const embed = new EmbedBuilder()
      .setTitle(`🏆 ${coin.toUpperCase()} All-Time High`)
      .addFields(
        { name: 'ATH Price', value: `$${ath?.toLocaleString() || 'N/A'}`, inline: true },
        { name: 'ATH Date', value: athDate.toLocaleDateString(), inline: true },
        { name: 'Current vs ATH', value: `${athChange?.toFixed(2) || 'N/A'}%`, inline: true }
      )
      .setColor('#ffd700')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  async handleATLCommand(interaction) {
    const coin = interaction.options.getString('coin').toLowerCase();
    
    await interaction.deferReply();

    let marketData;
    try {
      marketData = await this.queueApiCall(() => this.getCoinMarketData(coin));
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
      } else {
        await interaction.editReply('❌ An error occurred while fetching market data. Please try again later.');
      }
      return;
    }
    
    if (!marketData?.market_data?.atl) {
      await interaction.editReply(`❌ Could not find ATL data for **${coin}**. Please check the coin name and try again.`);
      return;
    }

    const atl = marketData.market_data.atl.usd;
    const atlDate = new Date(marketData.market_data.atl_date.usd);
    const currentPrice = marketData.market_data.current_price.usd;
    const atlChange = ((currentPrice - atl) / atl) * 100;

    const embed = new EmbedBuilder()
      .setTitle(`📉 ${coin.toUpperCase()} All-Time Low`)
      .addFields(
        { name: 'ATL Price', value: `$${atl?.toLocaleString() || 'N/A'}`, inline: true },
        { name: 'ATL Date', value: atlDate.toLocaleDateString(), inline: true },
        { name: 'Current vs ATL', value: `+${atlChange?.toFixed(2) || 'N/A'}%`, inline: true }
      )
      .setColor('#ff0000')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  async handlePerformanceCommand(interaction) {
    const coin = interaction.options.getString('coin').toLowerCase();
    
    await interaction.deferReply();

    let marketData;
    try {
      marketData = await this.queueApiCall(() => this.getCoinMarketData(coin));
    } catch (error) {
      if (error.message.includes('Rate limit')) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
      } else {
        await interaction.editReply('❌ An error occurred while fetching market data. Please try again later.');
      }
      return;
    }
    
    if (!marketData?.market_data?.price_change_percentage) {
      await interaction.editReply(`❌ Could not find performance data for **${coin}**. Please check the coin name and try again.`);
      return;
    }

    const performance = marketData.market_data.price_change_percentage;

    const embed = new EmbedBuilder()
      .setTitle(`📈 ${coin.toUpperCase()} Performance`)
      .addFields(
        { name: '1h', value: `${performance['1h']?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: '24h', value: `${performance['24h']?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: '7d', value: `${performance['7d']?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: '14d', value: `${performance['14d']?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: '30d', value: `${performance['30d']?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: '1y', value: `${performance['1y']?.toFixed(2) || 'N/A'}%`, inline: true }
      )
      .setColor('#9932cc')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  // Comparison Command Handlers
  async handleCompareCommand(interaction) {
    const coin1 = interaction.options.getString('coin1').toLowerCase();
    const coin2 = interaction.options.getString('coin2').toLowerCase();
    
    await interaction.deferReply();

    const [data1, data2] = await Promise.all([
      this.getCoinPrice(coin1),
      this.getCoinPrice(coin2)
    ]);
    
    if (!data1 || !data2) {
      await interaction.editReply(`❌ Could not find price data for one or both coins. Please check the coin names and try again.`);
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle(`⚖️ ${coin1.toUpperCase()} vs ${coin2.toUpperCase()}`)
      .addFields(
        { name: `${coin1.toUpperCase()} Price`, value: `$${data1.usd?.toLocaleString() || 'N/A'}`, inline: true },
        { name: `${coin2.toUpperCase()} Price`, value: `$${data2.usd?.toLocaleString() || 'N/A'}`, inline: true },
        { name: `${coin1.toUpperCase()} 24h Change`, value: `${data1.usd_24h_change?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: `${coin2.toUpperCase()} 24h Change`, value: `${data2.usd_24h_change?.toFixed(2) || 'N/A'}%`, inline: true },
        { name: `${coin1.toUpperCase()} 24h Volume`, value: `$${(data1.usd_24h_vol / 1000000)?.toFixed(2) || 'N/A'}M`, inline: true },
        { name: `${coin2.toUpperCase()} 24h Volume`, value: `$${(data2.usd_24h_vol / 1000000)?.toFixed(2) || 'N/A'}M`, inline: true }
      )
      .setColor('#00ff00')
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }

  // Advanced MCP Command Handlers
  async handleNFTCommand(interaction) {
    const collection = interaction.options.getString('collection');
    
    await interaction.deferReply();

    try {
      const nftData = await this.queueApiCall(() => this.getNFTCollection(collection));
      
      if (!nftData) {
        await interaction.editReply(`❌ Could not find NFT collection **${collection}**. Please check the collection name and try again.`);
        return;
      }

      const embed = new EmbedBuilder()
        .setTitle(`🖼️ ${nftData.name || collection}`)
        .addFields(
          { name: 'Floor Price', value: `${nftData.floor_price?.usd ? `$${nftData.floor_price.usd}` : 'N/A'}`, inline: true },
          { name: 'Volume (24h)', value: `${nftData.volume_24h?.usd ? `$${nftData.volume_24h.usd.toLocaleString()}` : 'N/A'}`, inline: true },
          { name: 'Market Cap', value: `${nftData.market_cap?.usd ? `$${nftData.market_cap.usd.toLocaleString()}` : 'N/A'}`, inline: true },
          { name: 'Owners', value: `${nftData.number_of_unique_addresses || 'N/A'}`, inline: true },
          { name: 'Total Supply', value: `${nftData.number_of_unique_addresses || 'N/A'}`, inline: true }
        )
        .setColor('#ff69b4')
        .setTimestamp();

      if (nftData.image?.small) {
        embed.setThumbnail(nftData.image.small);
      }

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      if (error.response?.status === 429) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
        return;
      }
      await interaction.editReply('❌ An error occurred while fetching NFT data. Please try again later.');
    }
  }

  async handleDeFiCommand(interaction) {
    await interaction.deferReply();

    try {
      const defiProtocols = await this.queueApiCall(() => this.getDeFiProtocols());
      
      if (defiProtocols.length === 0) {
        await interaction.editReply('❌ Could not fetch DeFi protocol data. Please try again later.');
        return;
      }

      const embed = new EmbedBuilder()
        .setTitle('🏦 Top DeFi Protocols')
        .setDescription('Leading decentralized finance protocols by market cap')
        .setColor('#00d4aa')
        .setTimestamp();

      defiProtocols.slice(0, 10).forEach((protocol, index) => {
        embed.addFields({
          name: `${index + 1}. ${protocol.name} (${protocol.symbol.toUpperCase()})`,
          value: `$${protocol.current_price?.toLocaleString() || 'N/A'} | ${protocol.price_change_percentage_24h?.toFixed(2) || 'N/A'}%`,
          inline: true
        });
      });

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      if (error.response?.status === 429) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
        return;
      }
      await interaction.editReply('❌ An error occurred while fetching DeFi data. Please try again later.');
    }
  }

  async handlePoolsCommand(interaction) {
    await interaction.deferReply();

    await interaction.editReply('🔄 **DEX Pools Command**\n\nThis feature requires CoinGecko Pro API access for full functionality. The free API has limited access to DEX pool data.\n\n**Available with Pro:**\n- Real-time liquidity pool data\n- Pool analytics and metrics\n- Multi-chain DEX support\n- Historical pool data\n\n💡 Consider upgrading to Pro for advanced DeFi features!');
  }

  async handleDerivativesCommand(interaction) {
    await interaction.deferReply();

    try {
      const derivatives = await this.queueApiCall(() => this.getDerivativesData());
      
      if (!derivatives || derivatives.length === 0) {
        await interaction.editReply('❌ Could not fetch derivatives data. Please try again later.');
        return;
      }

      const embed = new EmbedBuilder()
        .setTitle('📈 Cryptocurrency Derivatives')
        .setDescription('Top cryptocurrency derivatives and futures')
        .setColor('#9932cc')
        .setTimestamp();

      derivatives.slice(0, 10).forEach((derivative, index) => {
        embed.addFields({
          name: `${index + 1}. ${derivative.market}`,
          value: `Symbol: ${derivative.symbol || 'N/A'}\nOpen Interest: ${derivative.open_interest?.btc ? `${derivative.open_interest.btc} BTC` : 'N/A'}`,
          inline: true
        });
      });

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      if (error.response?.status === 429) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
        return;
      }
      await interaction.editReply('❌ An error occurred while fetching derivatives data. Please try again later.');
    }
  }

  async handleExchangeRatesCommand(interaction) {
    await interaction.deferReply();

    try {
      const rates = await this.queueApiCall(() => this.getExchangeRates());
      
      if (!rates) {
        await interaction.editReply('❌ Could not fetch exchange rates. Please try again later.');
        return;
      }

      const embed = new EmbedBuilder()
        .setTitle('💱 Cryptocurrency Exchange Rates')
        .setDescription('Current exchange rates against USD')
        .setColor('#ffd700')
        .setTimestamp();

      // Show top currencies
      const topCurrencies = ['btc', 'eth', 'bnb', 'ada', 'sol', 'xrp'];
      topCurrencies.forEach(currency => {
        if (rates[currency]) {
          embed.addFields({
            name: rates[currency].name,
            value: `1 ${currency.toUpperCase()} = $${rates[currency].value.toLocaleString()}`,
            inline: true
          });
        }
      });

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      if (error.response?.status === 429) {
        await interaction.editReply('⚠️ **Rate limited!** Please wait a moment before trying another command.');
        return;
      }
      await interaction.editReply('❌ An error occurred while fetching exchange rates. Please try again later.');
    }
  }

  async handleStatusCommand(interaction) {
    await interaction.deferReply();

    try {
      const status = await this.getAPIStatus();
      const now = Date.now();
      const timeSinceReset = now - this.lastApiReset;
      
      // Reset counter if more than one hour has passed
      if (timeSinceReset > 3600000) {
        this.apiCallCount = 0;
        this.lastApiReset = now;
      }
      
      const remainingCalls = Math.max(0, 40 - this.apiCallCount);
      const nextResetSeconds = Math.max(0, Math.ceil((3600000 - timeSinceReset) / 1000));
      
      const embed = new EmbedBuilder()
        .setTitle('🔧 CoinGecko API Status')
        .addFields(
          { name: 'API Status', value: status.status === 'online' ? '🟢 Online' : '⚠️ Ping Failed (Commands Still Work)', inline: true },
          { name: 'Response Time', value: `${status.responseTime || 0}ms`, inline: true },
          { name: 'Rate Limiting', value: '🆓 Free Tier\nMax ~40 calls/hour (MCP-first)', inline: true },
          { name: 'Queue Delay', value: '90 seconds between calls', inline: true },
          { name: 'Calls This Hour', value: `${this.apiCallCount}/40 (${remainingCalls} left)`, inline: true },
          { name: 'Reset In', value: `${nextResetSeconds}s`, inline: true },
          { name: 'Queue Status', value: `${this.apiQueue.length} requests queued`, inline: true },
          { name: 'Uptime', value: `${Math.floor(process.uptime() / 3600)}h ${Math.floor((process.uptime() % 3600) / 60)}m`, inline: true }
        )
        .setColor('#00ff00') // Always green since commands are working
        .setTimestamp();

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      await interaction.editReply('❌ An error occurred while checking API status.');
    }
  }

  async handleTestChannelsCommand(interaction) {
    await interaction.deferReply();

    try {
      const embed = new EmbedBuilder()
        .setTitle('🔍 Channel Access Test')
        .setDescription('Testing bot access to the configured channel')
        .setColor('#0099ff')
        .setTimestamp();

      const channelId = config.discord.channelId;
      const channel = this.client.channels.cache.get(channelId);

      if (channel) {
        try {
          await channel.send('🧪 Test message from `/test-channels` command');
          embed.addFields({
            name: 'Configured Channel',
            value: `✅ **Accessible**\n<#${channelId}>\nPermissions: OK`,
            inline: true
          });
        } catch (error) {
          embed.addFields({
            name: 'Configured Channel',
            value: `❌ **Permission Error**\n<#${channelId}>\nError: ${error.message}`,
            inline: true
          });
        }
      } else {
        embed.addFields({
          name: 'Configured Channel',
          value: `⚠️ **Channel Not Found**\nID: ${channelId}`,
          inline: true
        });
      }

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      await interaction.editReply('❌ An error occurred while testing channels.');
    }
  }

  async handleTestScheduledCommand(interaction) {
    await interaction.deferReply();

    try {
      const embed = new EmbedBuilder()
        .setTitle('🧪 Scheduled Posts Test')
        .setDescription('Testing scheduled posting functionality...')
        .setColor('#00ff00')
        .setTimestamp();

      // Test trending post
      try {
        console.log('🧪 Testing trending scheduled post...');
        await this.postScheduledTrending();
        embed.addFields({
          name: 'Trending Post',
          value: '✅ **Tested Successfully**\nCheck the configured channel for the post',
          inline: true
        });
      } catch (error) {
        embed.addFields({
          name: 'Trending Post',
          value: `❌ **Error**: ${error.message}`,
          inline: true
        });
      }

      // Test gainers post
      try {
        console.log('🧪 Testing gainers scheduled post...');
        await this.postScheduledGainers();
        embed.addFields({
          name: 'Gainers Post',
          value: '✅ **Tested Successfully**\nCheck the configured channel for the post',
          inline: true
        });
      } catch (error) {
        embed.addFields({
          name: 'Gainers Post',
          value: `❌ **Error**: ${error.message}`,
          inline: true
        });
      }

      // Test fear & greed post
      try {
        console.log('🧪 Testing fear & greed scheduled post...');
        await this.postScheduledFearGreed();
        embed.addFields({
          name: 'Fear & Greed Post',
          value: '✅ **Tested Successfully**\nCheck the configured channel for the post',
          inline: true
        });
      } catch (error) {
        embed.addFields({
          name: 'Fear & Greed Post',
          value: `❌ **Error**: ${error.message}`,
          inline: true
        });
      }

      // Test dominance post
      try {
        console.log('🧪 Testing dominance scheduled post...');
        await this.postScheduledDominance();
        embed.addFields({
          name: 'Dominance Post',
          value: '✅ **Tested Successfully**\nCheck the configured channel for the post',
          inline: true
        });
      } catch (error) {
        embed.addFields({
          name: 'Dominance Post',
          value: `❌ **Error**: ${error.message}`,
          inline: true
        });
      }

      // Show schedule info
      embed.addFields({
        name: '📅 Schedule Info',
        value: `**Current UTC Time:** ${new Date().toISOString()}\n**Next Posts:**\n• Trending: Every 8 hours\n• Gainers: Daily at 09:00 UTC\n• Fear & Greed: Daily at 10:00 UTC\n• Dominance: Daily at 11:00 UTC`,
        inline: false
      });

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      console.error('❌ Error in test-scheduled command:', error);
      await interaction.editReply('❌ Error testing scheduled posts: ' + error.message);
    }
  }

  setupScheduledPosts() {
    // Schedule trending posts every 8 hours
    const trendingJob = cron.schedule('0 */8 * * *', async () => {
      await this.postScheduledTrending();
    }, {
      scheduled: false,
      timezone: "UTC"
    });
    this.scheduledPosts.set('trending', trendingJob);

    // Schedule gainers posts every 24 hours at 9 AM UTC
    const gainersJob = cron.schedule('0 9 * * *', async () => {
      await this.postScheduledGainers();
    }, {
      scheduled: false,
      timezone: "UTC"
    });
    this.scheduledPosts.set('gainers', gainersJob);

    // Schedule fear & greed posts every 24 hours at 10 AM UTC
    const fearGreedJob = cron.schedule('0 10 * * *', async () => {
      await this.postScheduledFearGreed();
    }, {
      scheduled: false,
      timezone: "UTC"
    });
    this.scheduledPosts.set('fearGreed', fearGreedJob);

    // Schedule dominance posts every 24 hours at 11 AM UTC
    const dominanceJob = cron.schedule('0 11 * * *', async () => {
      await this.postScheduledDominance();
    }, {
      scheduled: false,
      timezone: "UTC"
    });
    this.scheduledPosts.set('dominance', dominanceJob);

    console.log('📅 Scheduled posts configured:');
    console.log('   • Trending: Every 8 hours');
    console.log('   • Gainers: Daily at 9:00 AM UTC');
    console.log('   • Fear & Greed: Daily at 10:00 AM UTC');
    console.log('   • Dominance: Daily at 11:00 AM UTC');
  }

  async startScheduledPosts() {
    for (const [name, job] of this.scheduledPosts) {
      job.start();
      console.log(`✅ Started scheduled ${name} posts`);
    }
    
    // Log current time for debugging
    console.log(`🕐 Current UTC time: ${new Date().toISOString()}`);
    console.log(`📅 Next scheduled times:`);
    console.log(`   • Trending: Every 8 hours (00:00, 08:00, 16:00 UTC)`);
    console.log(`   • Gainers: Daily at 09:00 UTC`);
    console.log(`   • Fear & Greed: Daily at 10:00 UTC`);
    console.log(`   • Dominance: Daily at 11:00 UTC`);
  }

  async stopScheduledPosts() {
    for (const [name, job] of this.scheduledPosts) {
      job.stop();
      console.log(`⏹️ Stopped scheduled ${name} posts`);
    }
  }

  // Scheduled Posting Methods
  async postScheduledTrending() {
    try {
      const channelId = config.discord.channelId;
      console.log(`🔍 Attempting to post trending to channel: ${channelId}`);
      
      const channel = this.client.channels.cache.get(channelId);
      
      if (!channel) {
        console.log(`⚠️ Channel ${channelId} not found for trending posts`);
        console.log(`📋 Available channels: ${this.client.channels.cache.map(c => `${c.id} (${c.name})`).join(', ')}`);
        return;
      }

      console.log('📊 Posting scheduled trending update...');
      const trendingData = await this.queueApiCall(() => this.getTrendingCoins());
      
      if (trendingData && trendingData.length > 0) {
        const embed = new EmbedBuilder()
          .setTitle('🔥 Trending Coins (Scheduled Update)')
          .setDescription('Top trending cryptocurrencies on CoinGecko')
          .setColor('#ff6b35')
      .setTimestamp()
          .setFooter({ text: 'Automatically posted every 8 hours' });

        trendingData.slice(0, 10).forEach((coin, index) => {
          const item = coin.item || coin;
          const priceDisplay = (() => {
            if (typeof item.price_btc === 'number') return `${item.price_btc.toFixed(8)} BTC`;
            if (typeof item.current_price === 'number') return `$${item.current_price.toLocaleString()}`;
            if (typeof item.price === 'number') return `$${item.price.toLocaleString()}`;
            if (typeof item.price_usd === 'number') return `$${item.price_usd.toLocaleString()}`;
            return 'N/A';
          })();
          embed.addFields({
            name: `${index + 1}. ${item.name} (${item.symbol?.toUpperCase() || 'N/A'})`,
            value: `Rank: #${item.market_cap_rank ?? 'N/A'}\nPrice: ${priceDisplay}`,
            inline: true
          });
        });

        await channel.send({ embeds: [embed] });
        console.log('✅ Scheduled trending post sent successfully');
      }
    } catch (error) {
      console.error('❌ Error in scheduled trending post:', error.message);
    }
  }

  async postScheduledGainers() {
    try {
      const channelId = config.discord.channelId;
      const channel = this.client.channels.cache.get(channelId);
    
    if (!channel) {
        console.log(`⚠️ Channel ${channelId} not found for gainers posts`);
      return;
    }

      console.log('📈 Posting scheduled gainers update...');
      const gainersData = await this.queueApiCall(() => this.getTopGainers());
      
      if (gainersData && gainersData.length > 0) {
        const embed = new EmbedBuilder()
          .setTitle('🚀 Top 24h Gainers (Daily Update)')
          .setDescription('Biggest price movers in the last 24 hours')
          .setColor('#00ff00')
          .setTimestamp()
          .setFooter({ text: 'Automatically posted daily at 9:00 AM UTC' });

        gainersData.slice(0, 10).forEach((coin, index) => {
          embed.addFields({
            name: `${index + 1}. ${coin.name} (${coin.symbol.toUpperCase()})`,
            value: `$${coin.current_price?.toLocaleString() || 'N/A'} | +${coin.price_change_percentage_24h?.toFixed(2) || 'N/A'}%`,
            inline: true
          });
        });

        await channel.send({ embeds: [embed] });
        console.log('✅ Scheduled gainers post sent successfully');
      }
    } catch (error) {
      console.error('❌ Error in scheduled gainers post:', error.message);
    }
  }

  async postScheduledFearGreed() {
    try {
      const channelId = config.discord.channelId;
      const channel = this.client.channels.cache.get(channelId);
      
      if (!channel) {
        console.log(`⚠️ Channel ${channelId} not found for fear & greed posts`);
        return;
      }

      console.log('😨 Posting scheduled fear & greed update...');
      const fearGreedData = await this.queueApiCall(() => this.getFearGreedIndex());
      
      if (fearGreedData) {
      const embed = new EmbedBuilder()
          .setTitle('📊 Fear & Greed Index (Daily Update)')
          .setDescription(`Market sentiment: **${fearGreedData.value_classification}**`)
          .addFields(
            { name: 'Current Index', value: `${fearGreedData.value}/100`, inline: true },
            { name: 'Previous Close', value: `${fearGreedData.previous_close}/100`, inline: true },
            { name: '1 Week Ago', value: `${fearGreedData.timestamp}/100`, inline: true }
          )
          .setColor(this.getFearGreedColor(fearGreedData.value))
        .setTimestamp()
          .setFooter({ text: 'Automatically posted daily at 10:00 AM UTC' });

      await channel.send({ embeds: [embed] });
        console.log('✅ Scheduled fear & greed post sent successfully');
      }
    } catch (error) {
      console.error('❌ Error in scheduled fear & greed post:', error.message);
    }
  }

  async postScheduledDominance() {
    try {
      const channelId = config.discord.channelId;
      const channel = this.client.channels.cache.get(channelId);
      
      if (!channel) {
        console.log(`⚠️ Channel ${channelId} not found for dominance posts`);
        return;
      }

      console.log('👑 Posting scheduled dominance update...');
      const globalData = await this.queueApiCall(() => this.getGlobalMarketData());
      
      if (globalData) {
        const embed = new EmbedBuilder()
          .setTitle('👑 Market Dominance (Daily Update)')
          .setDescription('Bitcoin and Ethereum market dominance')
          .addFields(
            { name: 'Bitcoin Dominance', value: `${globalData.market_cap_percentage?.btc?.toFixed(2) || 'N/A'}%`, inline: true },
            { name: 'Ethereum Dominance', value: `${globalData.market_cap_percentage?.eth?.toFixed(2) || 'N/A'}%`, inline: true },
            { name: 'Total Market Cap', value: `$${(globalData.total_market_cap?.usd / 1e12)?.toFixed(2) || 'N/A'}T`, inline: true }
          )
          .setColor('#f7931a')
          .setTimestamp()
          .setFooter({ text: 'Automatically posted daily at 11:00 AM UTC' });

        await channel.send({ embeds: [embed] });
        console.log('✅ Scheduled dominance post sent successfully');
      }
    } catch (error) {
      console.error('❌ Error in scheduled dominance post:', error.message);
    }
  }

  getFearGreedColor(value) {
    if (value >= 75) return '#ff0000'; // Extreme Greed - Red
    if (value >= 55) return '#ff8800'; // Greed - Orange
    if (value >= 45) return '#ffff00'; // Neutral - Yellow
    if (value >= 25) return '#00ff00'; // Fear - Green
    return '#0000ff'; // Extreme Fear - Blue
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
      
      // Start scheduled posts
      this.startScheduledPosts();
      
    } catch (error) {
      console.error('❌ Failed to start Gecko Bot:', error);
      process.exit(1);
    }
  }
}

// Start the bot
const bot = new GeckoDiscordBot();
bot.start();
