# Decisions log

| Date | Decision | Why |
| --- | --- | --- |
| 8 Dec 2026 | Build for every organiser, not FANPARK only | Sach's instruction |
| 8 Dec 2026 | Automatic publishing only to FIXR, Eventbrite and Ticket Tailor in version one | They are the apps whose official APIs allow it. Fatsoma, Skiddle, DICE, TIXR, See Tickets and RA do not |
| 8 Dec 2026 | Copy and paste pack instead of bots for blocked apps | Reseller tools that automate posting have had user accounts suspended. A promoter's ticketing account holds their money, so the risk is too high |
| 8 Dec 2026 | FIXR sales and audience through its webhook | FIXR's API has no orders endpoint, but its ticket sold webhook includes gender and date of birth |
| 8 Dec 2026 | Store counts only, never buyer names or emails | UK GDPR data minimisation, and app terms (Fatsoma asks organisers not to share customer data) |
| 8 Dec 2026 | Sales files are read in the browser | Personal data never reaches ROUTE's servers |
| 8 Dec 2026 | Eventbrite connects with a private token for now | Eventbrite's OAuth app approval takes time. Switch to "Log in with Eventbrite" before public launch |
| 8 Dec 2026 | Public event page per event, switched off until the organiser turns it on | One link for bios that sends buyers to whichever app they already use, and it carries Google's event data so the night can show in Google search |
| 8 Dec 2026 | Clicks counted per day as plain numbers, no cookies and no IP addresses | Gives promoters useful numbers without tracking people, so no cookie banner is needed |
| 8 Dec 2026 | Rep codes double as FIXR promo codes | FIXR's sale message includes the promo code, so ROUTE can credit the rep's real ticket sales without any buyer details |
| 8 Dec 2026 | No deploy yet | Needs Sach's written yes, a final name and an email provider |

# What changed today (8 December 2026)

- Research: 30+ ticketing apps checked for real API access, competitors reverse engineered, 50 names screened.
- Built the first working version of ROUTE: sign in, brands, new event flow, publishing to FIXR, Eventbrite and Ticket Tailor, copy and paste packs, sales file upload, FIXR live sales, dashboard, event page, content pack, connections.
- Tested: 8 automatic checks pass; full click through tested on phone, iPad, laptop and desktop sizes with no errors; light and dark mode.
- Added later today: a public event page for each event (one link listing every app selling it, with Google event data), and reps with their own links. ROUTE counts page views, clicks to each app per rep, and FIXR tickets sold with the rep's code. 9 automatic checks pass.
- Design ideas from the Design DNA folder in Google Drive applied: quick action buttons on the home screen, a "Sales by app" section styled like bank balances, and a month calendar of events with tickets sold on each date. On phones the calendar shows dots plus a list of that month's events.
- FIXR API key request drafted in Gmail for Sach to check and send.
- Not yet tested against the real FIXR, Eventbrite and Ticket Tailor accounts, because that needs real API keys.
