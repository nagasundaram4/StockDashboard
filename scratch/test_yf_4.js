const YahooFinance = require('yahoo-finance2').default;
const yahooFinance = new YahooFinance();
async function test() {
  try {
    const quote = await yahooFinance.quote('AAPL');
    console.log('Success:', quote.symbol);
  } catch (e) {
    console.error('Error:', e.message);
  }
}
test();
