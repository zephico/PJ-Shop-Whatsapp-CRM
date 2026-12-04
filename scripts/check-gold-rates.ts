// Local check for the external gold/silver rates API.
// Usage: npm run check:rates
import { getLatestGoldRates } from '../src/lib/whatsapp/external-gold-rates.ts'

const rates = await getLatestGoldRates()
console.table(rates.all)
console.log('22K picked   :', rates.rate22k?.rate_per_gram ?? 'MISSING')
console.log('Silver picked:', rates.rateSilver?.rate_per_gram ?? 'MISSING')
