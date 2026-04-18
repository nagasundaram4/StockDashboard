const yf = require('yahoo-finance2');
console.log('Keys:', Object.keys(yf));
if (yf.default) console.log('Default Keys:', Object.keys(yf.default));
