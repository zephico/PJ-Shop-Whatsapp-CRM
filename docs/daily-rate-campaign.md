# Daily gold rate campaign: setup, release and launch

What customers get:

- **Rates on request.** Typing "gold rate", "aaj ka bhav", "सोने का भाव", "આજનો ભાવ" (or tapping *Today's Rate* in the menu) gets today's board rates at once, then an offer of daily / weekly / big-move alerts.
- **Daily rates message.** Every morning: today's rates, one of the shop's newest designs as the photo, and a **View catalog** button. One message per customer per day at most.

Who receives the daily message is set in *Settings › Marketing & alerts › Who gets the daily rates*:

| Option | Goes to |
| --- | --- |
| Only customers who asked for rate alerts (default) | customers who tapped Daily / Weekly / Big moves |
| Every customer who agreed to offers | also every contact with marketing consent; they are added as daily subscribers |

Anyone who taps **Stop alerts** or replies **STOP** is never sent again. Contacts with no marketing consent never receive it.

## 1. Before release (one time)

1. **Submit the template to Meta now.** Approval can take a few days. In *Settings › Templates*, create:
   - Name `gold_rate_daily`, category **Marketing**, language English.
   - Header: **Image**. Upload any jewellery photo as the approval sample.
   - Body: copy the text from *Settings › Marketing & alerts › Suggested template to submit to Meta*.
   - Buttons: **URL** "View catalog" with the dynamic address `https://pradeepjewellers.in/{{1}}` (sample `https://pradeepjewellers.in/jewellery`); **Quick reply** "Chat now"; **Quick reply** "Stop alerts".
   - Optional: the same in Hindi (`hi`) and Gujarati (`gu`).
2. **Production environment variables** (Amplify, `prod` branch): check that `GOLD_RATES_SUPABASE_URL`, `GOLD_RATES_SUPABASE_ANON_KEY`, `GOLD_RATES_TENANT_ID` and `CRON_SECRET` are set.
3. **Schedule the job** if not done yet: run `scripts/schedule-cron.sql` once in the production Supabase SQL editor, with the live app URL and `CRON_SECRET` filled in. It calls the alert job at 10:30 AM IST (05:00 UTC) and again at 11:00 AM IST (05:30 UTC); a customer gets at most one message a day. The 11:00 run is the retry: it only sends to customers who did not get today's rates at 10:30 (a failed send, or a run that ran out of time: about 40 seconds, 8 sends at a time), and to anyone who subscribed in between. If 10:30 reached everyone, 11:00 sends nothing. A customer who subscribes after 11:00 gets their first rates the next day. There is no third try; to resend by hand, call `/api/gold-rates/alerts/cron` with the `x-cron-secret` header.

## 2. Release

Follows [sdlc.md](sdlc.md):

1. Pull request `feat/daily-rate-campaign` → `dev`; CI must pass. Merging deploys staging.
2. On staging, with the Meta test number: type "gold rate" from a phone, add a design, send a test alert from Settings.
3. Pull request `dev` → `prod`. Merging applies migration `039_daily_rate_campaign.sql` and deploys production.
4. After deploy, from a staff phone on the live number: type "aaj ka bhav", and send a test alert to that phone from Settings.

## 3. Turn it on (after the template is approved)

In *Settings › Marketing & alerts*:

1. *Templates › Sync* so the approved `gold_rate_daily` appears.
2. Alert template: `gold_rate_daily`. Send time: e.g. 10:00. Catalog link: the page for new arrivals (must start with `https://pradeepjewellers.in/`).
3. *New designs in the daily rates*: add 5–10 photos (JPEG/PNG, square, under 5 MB). One is shown per day, taking turns; add new arrivals whenever they come in, and pause ones that sold out.
4. Choose who gets it, switch **Alerts are on**, **Save**, then **Test** to your own number.

## 4. Launch kit

Get the shareable link from *Settings › Marketing & alerts › Share the "get today's rate" link*. It opens WhatsApp with "Hi, please send today's gold rate" typed in; sending it gets the rates straight back. Make a QR code from it with any QR generator.

**Counter / window poster (A4)**

> **Today's gold rate on your WhatsApp**
> Scan, tap send, and get Pradeep Jewellers' live 24K / 22K / 18K and silver rates, plus our newest designs every morning.
> [QR code]
> Free. Reply STOP anytime.

**Instagram / Facebook post**

> Check today's gold rate in 2 seconds ✨
> Message us "gold rate" on WhatsApp or tap the link in bio, and we'll send live 24K, 22K, 18K and silver rates instantly. Want them every morning with our latest designs? Just tap *Daily*.
> 🔗 [link]
> #PradeepJewellers #GoldRateToday #[city]Jewellers

**Hindi**

> आज का सोने का भाव अब WhatsApp पर! 📲
> हमें "भाव" लिखकर भेजिए और तुरंत पाइए 24K, 22K, 18K और चांदी के ताज़ा rates. रोज़ सुबह rates और नए designs के लिए *Daily* चुनें.

**Gujarati**

> આજનો સોનાનો ભાવ હવે WhatsApp પર! 📲
> અમને "ભાવ" લખીને મોકલો અને તરત મેળવો 24K, 22K, 18K અને ચાંદીના તાજા rates. દરરોજ સવારે rates અને નવી designs માટે *Daily* પસંદ કરો.

**Google Business Profile**: add the link as the *WhatsApp* button and post the Instagram text as an update.

**At billing**: staff ask, "Shall we send you the gold rate every morning on WhatsApp?" On a yes, they scan the QR on the customer's phone and send, or open the contact in the CRM and switch marketing consent on.

**Bill / receipt footer**: "Daily gold rate on WhatsApp: [short link]".

**To existing customers**: send one broadcast to the *opted in* segment announcing the daily rates ("Reply *gold rate* to get today's rates and sign up") rather than switching every opted-in customer to the daily message without telling them.

## Limits to keep in mind

- Meta charges every marketing template message (India marketing rate), so a daily message to 1,000 customers is about 30,000 paid messages a month. Start with "Only customers who asked", and widen it once you see the response.
- Meta limits how many marketing messages one person receives from all businesses; some daily sends will fail with error 131049; the job retries them on its later runs that day.
- A quality rating that drops (many blocks / reports) lowers the number's sending limit. Watch *Settings › Templates* quality after the first week, and keep "Stop alerts" on the template.
