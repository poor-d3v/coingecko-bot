# 🚀 CoinGecko MCP Setup Guide

## ✅ **Standard MCP Client Setup Complete!**

### **📋 What We've Set Up:**

1. **✅ Node.js v24.9.0** - Installed and working
2. **✅ mcp-remote package** - Standard MCP client installed
3. **✅ CoinGecko MCP Server** - Public keyless server accessible
4. **✅ Configuration file** - `mcp_config.json` created

### **🔧 How to Use the Standard MCP Client:**

#### **Method 1: Direct Command Line**
```bash
# Connect to CoinGecko MCP server
npx mcp-remote https://mcp.api.coingecko.com/mcp

# This will:
# - Connect to the public keyless server
# - Establish HTTP streaming transport
# - Provide access to 70+ CoinGecko tools
# - Run until you press Ctrl+C
```

#### **Method 2: MCP-Compatible Clients**

**For Claude Desktop:**
1. Find your `claude_desktop_config.json` file
2. Add this configuration:
```json
{
  "mcpServers": {
    "coingecko_mcp": {
      "command": "npx",
      "args": [
        "mcp-remote",
        "https://mcp.api.coingecko.com/mcp"
      ]
    }
  }
}
```
3. Restart Claude Desktop

**For Other MCP Clients:**
- Use the same configuration in your client's MCP config file
- The server provides 70+ tools for crypto data access

### **📊 Available Tools (70+):**

- **Price Data**: `get_coin_price`, `get_coin_market_data`
- **Market Data**: `get_top_coins`, `get_trending_coins`
- **Historical Data**: `get_coin_history`, `get_coin_market_chart`
- **Categories**: `get_coin_categories`, `get_coins_by_category`
- **NFTs**: `get_nft_collections`, `get_nft_floor_price`
- **DeFi**: `get_defi_protocols`, `get_defi_tvl`
- **And many more...**

### **🎯 Integration with Our Trading Bot:**

**Current Status:**
- ✅ **MCP-First API Flow** – Every command and scheduler calls the MCP server first
- ✅ **REST Fallback** – Direct CoinGecko REST is used only when MCP returns no data
- ✅ **Shared Queue & Rate Guard** – Single worker enforces ~40 calls/hour with a 90s gap between executions
- ✅ **Live Telemetry** – `/status` reports queue depth, hourly usage, and remaining call budget
- ✅ **Scheduled Posts** – Trending, gainers, fear & greed, and dominance jobs share the same MCP queue
- ✅ **Session Handshake** – Bot establishes an MCP session (`session.create`) with `Mcp-Session-Id` and the mandated `Accept: application/json, text/event-stream` header before tooling calls

**Operational Notes:**
1. Ensure `coingecko.mcpUrl` points to `https://mcp.api.coingecko.com/mcp` in `config.js` or environment variables.
2. MCP requests require a persistent `Mcp-Session-Id` header; rotate the session if the server returns a session-related error.
3. Keep Render/production logs open; MCP failures will surface there before REST fallback triggers.
4. If you need stricter limits, raise `config.bot.apiDelay` or lower the hourly ceiling inside `queueApiCall`.

### **📝 Next Steps:**

**For Development:**
- Validate new commands locally with `npm run dev` while tailing the console for MCP vs REST usage
- Exercise `/status` after burst testing to confirm hourly counters and queue telemetry
- Use `node --trace-deprecation` if you want to track the Discord `clientReady` rename warning

**For Production:**
- Use `npx mcp-remote` for debugging MCP responses when issues arise (remember to set the `Accept` header and `Mcp-Session-Id` if testing manually)
- Monitor Render logs for repeated REST fallbacks; investigate MCP availability if they occur frequently
- Keep environment variables in Render aligned with the MCP endpoint and channel IDs

### **🎉 Summary:**

Your **MCP-integrated Discord bot is production-ready** with:
- ✅ **MCP-first data retrieval** and controlled REST fallback
- ✅ **Hourly rate limiting** (≈40 calls/hour with 90s pacing) shared across commands and schedulers
- ✅ **Comprehensive telemetry** via the `/status` command
- ✅ **Automated channel updates** that respect the same queue discipline
- ✅ **Robust error handling** with clear logging for MCP or REST issues
- ✅ **Session-aware MCP client** that satisfies CoinGecko’s protocol requirements

The system is **fully operational** and ready for live deployment! 🚀
