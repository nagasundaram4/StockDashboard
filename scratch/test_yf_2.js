const { YahooFinance } = require('yahoo-finance2'); // Attempt 2: Direct class import
try {
    const yahooFinance = new YahooFinance();
    async function test() {
      const quote = await yahooFinance.quote('AAPL');
      console.log('Quote:', quote.symbol);
    }
    test();
} catch (e) {
    console.log('Failed:', e.message);
}
