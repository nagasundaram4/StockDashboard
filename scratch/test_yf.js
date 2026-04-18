const yahooFinance = require('yahoo-finance2').default;
async function test() {
  try {
    const quote = await yahooFinance.quote('AAPL');
    console.log('Quote:', quote.symbol);
  } catch (e) {
    console.error('Error:', e.message);
  }
}
test();
