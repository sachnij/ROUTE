# Decisions log

| Date | Decision | Why |
| --- | --- | --- |
| 8 Dec 2026 | Build for every organiser, not FANPARK only | Sach's instruction |
| 8 Dec 2026 | Automatic publishing only to FIXR, Eventbrite and Ticket Tailor in version one | They are the apps whose official APIs allow it. Fatsoma, Skiddle, DICE, TIXR, See Tickets and RA do not |
| 8 Dec 2026 | Copy and paste pack instead of bots for blocked apps | Reseller tools that automate posting have had user accounts suspended. A promoter's ticketing account holds their money, so the risk is too high |
| 8 Dec 2026 | FIXR sales and audience through its webhook | FIXR's API has no orders endpoint, but its ticket sold webhook includes gender and date of birth |
| 8 Dec 2026 | ~~Store counts only, never buyer names or emails~~ Replaced the same day, see below | |
| 8 Dec 2026 | Sales files are read in the browser | Personal data never reaches ROUTE's servers |
| 8 Dec 2026 | Eventbrite connects with a private token for now | Eventbrite's OAuth app approval takes time. Switch to "Log in with Eventbrite" before public launch |
| 8 Dec 2026 | Public event page per event, switched off until the organiser turns it on | One link for bios that sends buyers to whichever app they already use, and it carries Google's event data so the night can show in Google search |
| 8 Dec 2026 | Clicks counted per day as plain numbers, no cookies and no IP addresses | Gives promoters useful numbers without tracking people, so no cookie banner is needed |
| 8 Dec 2026 | Rep codes double as FIXR promo codes | FIXR's sale message includes the promo code, so ROUTE can credit the rep's real ticket sales without any buyer details |
| 8 Dec 2026 | Keep buyers' names, emails, phone numbers and ticket codes, per brand | Sach's decision. Needed for one door list and, later, newsletters and texts. Each brand's people are its own and never mixed with another brand's |
| 8 Dec 2026 | Personal details encrypted, removed 3 years after a person's last event (brand can choose 1 to 6), delete button for anyone who asks | UK GDPR storage limitation and right to erasure. "Forever" is not allowed |
| 8 Dec 2026 | Marketing only to people who said yes | PECR. ROUTE records each person's answer from FIXR or the guest list file, and only those who said yes go in the marketing list |
| 8 Dec 2026 | Door staff get a link for one event, no login, no money or emails shown | Fast to hand out on the night, and limits what a lost phone can reveal |
| 8 Dec 2026 | Camera scanning: the phone's own reader where it has one, otherwise ROUTE's own copy of the open source ZXing reader (barcode-detector 3.2.5 and zxing-wasm 3.1.8, MIT), served from /vendor/barcode | Sach approved it so iPhones can scan. Nothing loads from another website, and the file matches the official checksum |
| 8 Dec 2026 | No deploy yet | Needs Sach's written yes, a final name and an email provider |

# What changed today (8 December 2026)

- Research: 30+ ticketing apps checked for real API access, competitors reverse engineered, 50 names screened.
- Built the first working version of ROUTE: sign in, brands, new event flow, publishing to FIXR, Eventbrite and Ticket Tailor, copy and paste packs, sales file upload, FIXR live sales, dashboard, event page, content pack, connections.
- Tested: 8 automatic checks pass; full click through tested on phone, iPad, laptop and desktop sizes with no errors; light and dark mode.
- Added later today: a public event page for each event (one link listing every app selling it, with Google event data), and reps with their own links. ROUTE counts page views, clicks to each app per rep, and FIXR tickets sold with the rep's code. 9 automatic checks pass.
- Design ideas from the Design DNA folder in Google Drive applied: quick action buttons on the home screen, a "Sales by app" section styled like bank balances, and a month calendar of events with tickets sold on each date. On phones the calendar shows dots plus a list of that month's events.
- One door list built: FIXR tickets added automatically as they sell (with buyer details from FIXR's sale message), guest list files from any app, a guest list with plus ones, a phone scanner that works offline and syncs between doors, door staff links, and turnout by app. FIXR's own scanner also counts towards turnout.
- iPhone camera scanning added with an open source reader kept inside ROUTE. Tested with a fake camera showing a QR code and the phone's own reader switched off.
- People page: everyone who bought from the brand across every app, marketing answers, events attended, delete button, time limit setting, and a download of the people who said yes to marketing.
- FIXR API key request drafted in Gmail for Sach to check and send.
- Not yet tested against the real FIXR, Eventbrite and Ticket Tailor accounts, because that needs real API keys.
