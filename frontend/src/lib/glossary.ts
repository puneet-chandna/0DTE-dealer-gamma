/** What every name on screen means, first for somebody new to options and then for somebody who is not. */
export interface Explanation {
  title: string;
  /** Simple words, no formula. */
  plain: string;
  /** How it is worked out, for people who trade this. */
  pro?: string;
}

export const GLOSSARY = {
  netGex: {
    title: 'Net GEX',
    plain: 'How much dealers have to trade when the price moves 1%, to stay protected. Above zero they trade against the move, which calms the market. Below zero they trade with it, which makes moves bigger.',
    pro: 'Open interest × gamma × 100 × price² × 1%, with calls counted as plus and puts as minus. Who really holds what is not public, so the signs are an assumption.',
  },
  callGex: {
    title: 'Calls',
    plain: 'The part of net GEX that comes from call options. Dealers are assumed to own these, so this part calms moves.',
  },
  putGex: {
    title: 'Puts',
    plain: 'The part of net GEX that comes from put options. Dealers are assumed to have sold these, so this part makes moves bigger.',
  },
  zeroGamma: {
    title: 'Zero gamma',
    plain: 'The price where dealers change sides. Usually their hedging calms moves above it and adds to them below it.',
    pro: 'Net GEX worked out again at other prices, with the implied volatility of each contract held fixed. This is where it crosses zero closest to the price.',
  },
  largestStrike: {
    title: 'Largest strike',
    plain: 'The option price level with the most hedging tied to it. Price can slow down or speed up around it. It is not a target.',
    pro: 'The strike with the largest net GEX, counting either sign.',
  },
  riskFreeRate: {
    title: 'Risk-free rate',
    plain: 'What the US government pays to borrow for a short time, as a yearly rate. Option prices depend on it a little. For options that end today it hardly matters.',
  },
  alert: {
    title: 'Alert',
    plain: 'Shows a notice when net GEX gets this large, above or below zero. Set it to 0 to turn it off.',
  },
  priceToday: {
    title: 'Price today',
    plain: 'Where the price has been since the market opened. It shares its scale with the bars beside it, so you can see which strikes it is close to.',
  },
  netGexToday: {
    title: 'Net GEX today',
    plain: 'How net GEX has changed since the market opened. When the line is blue, dealers have been calming moves. When it is orange, they have been adding to them.',
  },
  index: {
    title: 'SPX',
    plain: 'The S&P 500 index: 500 of the largest US companies in one number. Most same-day options are bets on where it ends the day.',
  },
  expiry: {
    title: 'Time left',
    plain: 'Options that end today stop at 4:00 PM New York time, or at 1:00 PM on a shortened day. The less time is left, the faster everything on this page can change.',
  },
  gammaByStrike: {
    title: 'Gamma by strike',
    plain: 'How much hedging is tied to each option price level. Blue bars to the right calm moves around that level. Orange bars to the left make them bigger.',
    pro: 'Net GEX of each strike in dollars per 1% move, at the current price and time to expiry.',
  },
  hawkes: {
    title: 'Hawkes activity',
    plain: 'How fast options are trading, minute by minute. Blue bars go up for calls and orange bars go down for puts. One burst of trades often sets off more, like an echo. The pale line is the pace you would expect from that echo, so a bar far past it is something new.',
    pro: 'A Hawkes process with an exponential kernel, fitted to contracts per minute between captures over the last two hours. Volume does not say who bought and who sold.',
  },
  paceNow: {
    title: 'Contracts a minute',
    plain: 'How many contracts traded each minute, on average over the last three minutes.',
  },
  againstUsual: {
    title: 'Against usual',
    plain: 'The pace now against the average of the last two hours. 2× means twice as fast as usual.',
  },
  echo: {
    title: 'Echo',
    plain: 'The share of trades set off by earlier trades instead of arriving on their own. A high share means bursts feed themselves for a while.',
    pro: 'The branching ratio of the fit. It reads 0% when the data does not clearly show any, and slow changes in volume can push it up.',
  },
  busiest: {
    title: 'Busiest strikes',
    plain: 'The options that traded the most contracts in the last ten minutes.',
  },
  standsStill: {
    title: 'If price stands still',
    plain: 'Options lose value as time passes, even when the price does not move. Dealers then need a different hedge and trade the difference. This is how much that adds up to between now and the close.',
    pro: 'Charm: the change in the delta of the whole book at a fixed price and fixed implied volatility, repriced in full. The band is the same with volatility one point higher and lower, which is vanna.',
  },
  timePasses: {
    title: '30 minutes pass',
    plain: 'What dealers would trade over the next half hour if the price did not move at all.',
    pro: 'Charm, in dollars. Plus is buying and minus is selling.',
  },
  volatilityFalls: {
    title: 'Volatility falls 1 point',
    plain: 'What dealers would trade if the market got a little calmer and options got cheaper, with the price unchanged.',
    pro: 'Vanna, for one point of implied volatility. Plus is buying and minus is selling.',
  },
  gammaMap: {
    title: 'Gamma map',
    plain: 'A map of the rest of the day. In blue areas dealers trade against moves and calm them. In orange areas they trade with moves and make them bigger. Dark areas have little hedging. Point anywhere to see what dealers would have to trade for the price to get there.',
    pro: 'Net GEX at every price and time, from today’s open interest, with time running down and the implied volatility of each contract held fixed. It assumes nobody opens or closes a position.',
  },
  expectedRange: {
    title: 'Expected range',
    plain: 'How far the options expect the price to go from here. It should stay between these two lines about two times out of three.',
    pro: 'One standard deviation, from the implied volatility of the contracts closest to the price.',
  },
  hedgeProfile: {
    title: 'What dealers would trade',
    plain: 'If the price went straight to a level, this is how much dealers would have to buy or sell on the way. Orange trades push the price further the same way. Blue trades push it back.',
    pro: 'The change in the delta of the whole book times the price, repriced in full and not gamma times the move.',
  },
  impliedVolatility: {
    title: 'Implied volatility',
    plain: 'How much movement option buyers are paying for. A higher number means the market expects bigger swings.',
    pro: 'Annualised, and read at the current price, between the nearest put below it and the nearest call above.',
  },
  impliedMove: {
    title: 'Implied move',
    plain: 'How far options expect the price to go, up or down, by the time they end. The nearest expiry is used, normally today’s.',
    pro: 'The cost of the call and the put at the strike closest to the price, as a share of the price.',
  },
  putMinusCall: {
    title: 'Put minus call',
    plain: 'Whether people pay more to protect against a fall than to bet on a rise. Above zero, falls cost more.',
    pro: 'Implied volatility of a put 1% below the price minus that of a call 1% above it, in points.',
  },
  realisedVolatility: {
    title: 'Realised volatility',
    plain: 'How much the price has really moved over the last 20 days. If it is far under implied volatility, options are asking for more movement than there has been.',
    pro: 'Standard deviation of daily closes over 20 sessions, today so far included, scaled to 252 sessions a year.',
  },
  change: {
    title: 'Change',
    plain: 'The last price against the first one in the period you chose.',
  },
  placeInBands: {
    title: 'Place in the bands',
    plain: 'Where the price is inside its usual range. 0% is the bottom of the range and 100% is the top.',
    pro: 'Bollinger bands: two standard deviations either side of a 20-bar average.',
  },
  rsi: {
    title: 'RSI',
    plain: 'Compares how big the recent rises and falls were, from 0 to 100. Over 70 means it went up unusually fast, and under 30 means it fell unusually fast.',
    pro: 'Relative strength index over 14 bars.',
  },
  atr: {
    title: 'ATR',
    plain: 'How far the price usually travels in one bar of the chart.',
    pro: 'Average true range over 14 bars, as a share of the price.',
  },
  bands: {
    title: 'Bollinger bands',
    plain: 'The usual range of the price, drawn around its average. Outside the ribbon is unusual.',
    pro: 'Two standard deviations either side of a 20-bar average.',
  },
  changes: {
    title: 'Changes',
    plain: 'How much each bar went up or down, as columns under the price.',
  },
  priceHistory: {
    title: 'Price history',
    plain: 'Where the price has been. Choose how far back to look and how much time each bar covers. The buttons on the right add or remove layers.',
  },
  smile: {
    title: 'Volatility smile',
    plain: 'What the market charges for movement at each option price level. It usually bends up at both ends, because far moves are rare but expensive to be wrong about.',
    pro: 'Implied volatility by moneyness for the nearest expiry. Out-of-the-money puts are on the left and calls on the right.',
  },
  skew: {
    title: 'Price of a fall against a rise',
    plain: 'Compares protection against a fall with a bet on an equal rise. When the line is above zero, people are paying more to be safe from a fall.',
    pro: 'Put minus call implied volatility at equal distances from the price, in points.',
  },
  accountValue: {
    title: 'Account value',
    plain: 'What the account would have been worth at every moment of the test. Under it is how far it had dropped from its best point.',
  },
  deepestFall: {
    title: 'Deepest fall',
    plain: 'The furthest the account dropped below its own highest value. It is what sitting through the test would have felt like at its worst.',
  },
  sharpe: {
    title: 'Sharpe',
    plain: 'How much was earned for how bumpy the ride was. Higher is better. Around 1 is decent for a real strategy.',
    pro: 'Mean return over its standard deviation, scaled to a year.',
  },
  sortino: {
    title: 'Sortino',
    plain: 'Like Sharpe, but only the falls count as bumps.',
    pro: 'Mean return over downside deviation, scaled to a year.',
  },
  calmar: {
    title: 'Calmar',
    plain: 'How much was earned for the deepest fall along the way.',
    pro: 'Yearly return over the maximum drawdown.',
  },
  tradesClosed: {
    title: 'Trades closed, open',
    plain: 'How many times it bought and sold again, and how many it was still holding at the end.',
  },
  wonLost: {
    title: 'Won, lost',
    plain: 'How many trades made money and how many lost money, after fees.',
  },
  winRate: {
    title: 'Win rate',
    plain: 'The share of trades that made money. A high win rate can still lose money if the losses are bigger than the wins.',
  },
  bestTrade: { title: 'Best trade', plain: 'What the single best trade made, as a share of the money in it.' },
  worstTrade: { title: 'Worst trade', plain: 'What the single worst trade lost, as a share of the money in it.' },
  averageHold: { title: 'Average hold', plain: 'How long it stayed in a trade, on average.' },
  profitFactor: {
    title: 'Profit factor',
    plain: 'How many dollars were won for each dollar lost. Above 1 made money and below 1 lost money.',
  },
  buyBelow: {
    title: 'Buy below',
    plain: 'It buys the index when net GEX drops under this level, in billions of dollars. Below zero is where dealers make moves bigger.',
  },
  sellAbove: {
    title: 'Sell above',
    plain: 'It sells again when net GEX climbs over this level, in billions of dollars.',
  },
  startingCash: { title: 'Starting cash', plain: 'How much pretend money the test begins with.' },
  cashPerTrade: { title: 'Cash per trade', plain: 'How much of the account goes into each trade. 100% puts everything in.' },
  fee: { title: 'Fee', plain: 'What a broker would take each time it buys and each time it sells.' },
  slippage: {
    title: 'Slippage',
    plain: 'You rarely get exactly the price you see. This is how much worse the test assumes each price is.',
  },
  fillDelay: {
    title: 'Bars before a fill',
    plain: 'How many readings pass between the signal and the trade. At least 1, so the test can’t trade on something it did not know yet.',
  },
  pageDashboard: {
    title: 'Dashboard',
    plain: 'The market right now: the price, how much hedging is tied to each level, and whether dealers calm moves or add to them.',
  },
  pageFlows: {
    title: 'Dealer flows',
    plain: 'What dealers would have to buy or sell for the rest of the day if the price moves, or if it only stands still. Also how fast options are trading.',
  },
  pageAnalytics: {
    title: 'Analytics',
    plain: 'How much movement options are priced for, what a fall costs against a rise, and the price history behind it.',
  },
  pageBacktest: {
    title: 'Backtest',
    plain: 'Try a simple buying and selling rule on days this app has recorded, and see what it would have made or lost.',
  },
  demoData: {
    title: 'Demo data',
    plain: 'Practise on saved or made-up numbers, also when the market is closed. Nothing shown is live.',
  },
  provider: {
    title: 'Data provider',
    plain: 'Where the option prices come from. Yahoo Finance is free and about 15 minutes late. The others need an account.',
  },
  updates: { title: 'Updates', plain: 'How often the app asks for new numbers by itself.' },
} satisfies Record<string, Explanation>;
