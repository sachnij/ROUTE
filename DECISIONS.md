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
| 8 Dec 2026 | No deploy yet | Needs Sach's written yes, a final name and an email provider |

# What changed today (8 December 2026)

- Research: 30+ ticketing apps checked for real API access, competitors reverse engineered, 50 names screened.
- Built the first working version of ROUTE: sign in, brands, new event flow, publishing to FIXR, Eventbrite and Ticket Tailor, copy and paste packs, sales file upload, FIXR live sales, dashboard, event page, content pack, connections.
- Tested: 8 automatic checks pass; full click through tested on phone, iPad, laptop and desktop sizes with no errors; light and dark mode.
- Not yet tested against the real FIXR, Eventbrite and Ticket Tailor accounts, because that needs real API keys.
