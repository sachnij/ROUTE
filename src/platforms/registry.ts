// Every ticketing app ROUTE knows about, and exactly what ROUTE can and cannot do with it.
// Keep this honest: the app shows these labels to organisers.

export type PublishMode = 'api' | 'assisted';
export type SalesMode = 'api' | 'webhook' | 'csv' | 'none';

export interface ConnectField { key: string; label: string; help: string; secret?: boolean; optional?: boolean }

export interface Platform {
  id: string;
  name: string;
  kind: 'ticketing' | 'social' | 'payments';
  publish: PublishMode;
  sales: SalesMode[];
  connect: ConnectField[];        // empty = nothing to connect
  getAccess: string;              // how the organiser gets a key, in plain words
  dashboardUrl?: string;          // where the organiser posts by hand
  salesNote: string;              // shown next to sales figures
  canUpdate: boolean;             // edit once, update everywhere
  canCancel: boolean;
}

export const PLATFORMS: Platform[] = [
  {
    id: 'route', name: 'ROUTE', kind: 'ticketing', publish: 'api', sales: ['api'],
    connect: [],
    getAccess: 'Nothing to set up for free tickets. To sell paid tickets, connect your Stripe account in Connections.',
    salesNote: 'Sold on your ROUTE event page. Every sale goes straight onto the door list and into People, with nothing to download.',
    canUpdate: true, canCancel: true,
  },
  {
    id: 'stripe', name: 'Stripe', kind: 'payments', publish: 'api', sales: [],
    connect: [
      { key: 'secret_key', label: 'Stripe secret key', help: 'Use a test key for now. It starts sk_test_ or rk_test_. Live keys stay switched off until payments are approved.', secret: true },
      { key: 'webhook_secret', label: 'Stripe webhook signing secret', help: 'Optional. It starts whsec_. It lets Stripe confirm a payment even if the buyer closes the page.', secret: true, optional: true },
    ],
    getAccess: 'In your Stripe dashboard open Developers, then API keys, and copy the secret key. Each brand uses its own Stripe account, so money goes straight to that brand.',
    dashboardUrl: 'https://dashboard.stripe.com',
    salesNote: 'Payments for tickets sold on ROUTE.',
    canUpdate: false, canCancel: false,
  },
  {
    id: 'fixr', name: 'FIXR', kind: 'ticketing', publish: 'api', sales: ['api', 'webhook'],
    connect: [
      { key: 'api_key', label: 'FIXR API key', help: 'Your account key with events read and write access.', secret: true },
      { key: 'venue_id', label: 'FIXR venue ID', help: 'The venue your events use on FIXR. ROUTE fills this in from your past FIXR events when it can.', optional: true },
    ],
    getAccess: 'Email team@fixr.co and ask for an API key with the events:read and events:write scopes. For live sales and audience, add the ROUTE webhook in organiser.fixr.co after connecting.',
    dashboardUrl: 'https://organiser.fixr.co',
    salesNote: 'Ticket totals from the FIXR API. Gender and age arrive live through the FIXR webhook.',
    canUpdate: true, canCancel: false,
  },
  {
    id: 'eventbrite', name: 'Eventbrite', kind: 'ticketing', publish: 'api', sales: ['api'],
    connect: [{ key: 'token', label: 'Eventbrite private token', help: 'From Account settings, Developer links, API keys.', secret: true }],
    getAccess: 'In Eventbrite go to Account settings, Developer links, API keys, create a key and copy the private token.',
    dashboardUrl: 'https://www.eventbrite.co.uk/organizations/events',
    salesNote: 'Tickets, gender and age from Eventbrite. Gender and age only appear when buyers are asked at checkout.',
    canUpdate: true, canCancel: true,
  },
  {
    id: 'tickettailor', name: 'Ticket Tailor', kind: 'ticketing', publish: 'api', sales: ['api'],
    connect: [{ key: 'api_key', label: 'Ticket Tailor API key', help: 'From Box office settings, API.', secret: true }],
    getAccess: 'In Ticket Tailor go to Box office settings, API, and create a key.',
    dashboardUrl: 'https://app.tickettailor.com',
    salesNote: 'Ticket totals from Ticket Tailor.',
    canUpdate: false, canCancel: true,
  },
  {
    id: 'fatsoma', name: 'Fatsoma', kind: 'ticketing', publish: 'assisted', sales: ['csv'],
    connect: [], getAccess: 'Fatsoma has no public API yet. ROUTE prepares everything so you can post it in about two minutes.',
    dashboardUrl: 'https://www.fatsoma.com',
    salesNote: 'From your Fatsoma customer export (Dashboard, event, Customer Information, Export).',
    canUpdate: false, canCancel: false,
  },
  {
    id: 'skiddle', name: 'Skiddle', kind: 'ticketing', publish: 'assisted', sales: ['csv'],
    connect: [], getAccess: 'Skiddle only allows its API for non commercial use, so ROUTE prepares a copy and paste pack.',
    dashboardUrl: 'https://www.skiddle.com/promoters/',
    salesNote: 'From your Skiddle orders export.',
    canUpdate: false, canCancel: false,
  },
  {
    id: 'dice', name: 'DICE', kind: 'ticketing', publish: 'assisted', sales: ['csv'],
    connect: [], getAccess: 'DICE does not let other apps create events. ROUTE prepares a copy and paste pack.',
    salesNote: 'From your DICE export.',
    canUpdate: false, canCancel: false,
  },
  {
    id: 'tixr', name: 'TIXR', kind: 'ticketing', publish: 'assisted', sales: ['csv'],
    connect: [], getAccess: 'TIXR has no public event publishing. ROUTE prepares a copy and paste pack.',
    salesNote: 'From your TIXR export.',
    canUpdate: false, canCancel: false,
  },
  {
    id: 'seetickets', name: 'See Tickets', kind: 'ticketing', publish: 'assisted', sales: ['csv'],
    connect: [], getAccess: 'See Tickets has no public API. ROUTE prepares the details to send to your account manager.',
    salesNote: 'From the report your See Tickets account manager sends.',
    canUpdate: false, canCancel: false,
  },
  {
    id: 'ra', name: 'Resident Advisor', kind: 'ticketing', publish: 'assisted', sales: ['csv'],
    connect: [], getAccess: 'RA has no public API. ROUTE prepares a copy and paste pack.',
    salesNote: 'From your RA Pro audience export.',
    canUpdate: false, canCancel: false,
  },
  {
    id: 'facebook', name: 'Facebook event', kind: 'social', publish: 'assisted', sales: ['none'],
    connect: [], getAccess: 'Meta has paused new apps from creating Facebook events, so ROUTE prepares the event for you to paste.',
    dashboardUrl: 'https://www.facebook.com/events/create/',
    salesNote: 'Facebook events do not sell tickets. Link them to your main ticket page.',
    canUpdate: false, canCancel: false,
  },
];

export const byId = (id: string) => PLATFORMS.find((p) => p.id === id);
