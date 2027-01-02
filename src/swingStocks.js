// The stocks the Desk Swing Trader may trade, chosen by the owner for their busy options. The trading rules
// (api/_paperLogic.js), the app's instrument pickers and the voice desk all read this one list.
export const SWING_STOCKS = Object.freeze([
  ["AAPL", "Apple"], ["MSFT", "Microsoft"], ["GOOGL", "Alphabet"], ["AMZN", "Amazon"], ["META", "Meta Platforms"],
  ["NVDA", "Nvidia"], ["TSLA", "Tesla"], ["ANT", "Anthropic"], ["AMD", "Advanced Micro Devices"], ["AVGO", "Broadcom"],
  ["PLTR", "Palantir"], ["MU", "Micron"], ["NFLX", "Netflix"], ["ORCL", "Oracle"], ["INTC", "Intel"],
  ["SPCX", "SpaceX"], ["SMCI", "Super Micro Computer"], ["MSTR", "Strategy (formerly MicroStrategy)"], ["HOOD", "Robinhood"], ["SOFI", "SoFi"],
].map(([symbol, name]) => Object.freeze({ symbol, name })));
export const SWING_SYMBOLS = Object.freeze(SWING_STOCKS.map((s) => s.symbol));
