# Plan: booking / management tool for small service businesses in Bangalore

## Goal
Build something useful that makes money for one person, aimed at small businesses in Bangalore.
Not a marketplace. A tool the business owner pays a flat monthly fee for.

## Decisions so far
- Target: owners of small service businesses, not end customers.
- We do NOT compete with Urban Company. It sells new customers and takes a commission. We sell software for a professional's own existing clients, flat monthly fee.
- Delivery apps are out: three-sided marketplace, logistics, DoorDash/Uber Eats.
- Stack idea: web app (mobile-friendly), no native app, no app-store review.
- India specifics: UPI for payments (Razorpay later), WhatsApp for reminders (not SMS), English + Kannada labels, price in INR.

## Open decision: which profession (pick ONE before building)
| Option | For | Against |
|---|---|---|
| Beauticians / salons | Many fragmented small businesses, easy to walk into, missed slots cost money | Crowded: SalonBoost (about Rs 499-799/mo), Wellnito (Rs 999/mo), SalonBill, Wellnessta. Urban Company strongest here |
| PG (paying-guest) owners | Much more money moves per customer (Rs 5-15k/tenant/month), sticky, owners track rent on WhatsApp/Excel | RentOk (EazyPG) is established: Rs 30/tenant/mo autopay, plans reportedly from Rs 299/mo; also PG Manager, TrackMyPG |
| Small physio / dental clinics | Missed appointments cost real money, used to paying for software | Slower trust-building |
| Tutors / coaches | Recurring slots, fee collection pain | Low price tolerance |
| Turf / court owners | Clear double-booking problem | Playo and Hudle compete |

My lean (judgment, not verified data): PG management over beauticians, because of money per customer and stickiness. Not decided.

Competitor prices above come from review sites and vendor blogs and may be out of date. Confirm before relying on them.

## Validate BEFORE building (1-2 days)
Visit 8-10 owners in ONE Bangalore area (e.g. HSR, Koramangala, Whitefield). Ask:
1. How do you take bookings / collect rent today?
2. What goes wrong every month or week? How much does it cost you?
3. Have you tried an app (RentOk, SalonBoost, etc.)? Why did you stop?
4. Would you pay Rs 500/month to fix that? Would you pay today?
Go/no-go: at least 3 of 10 say yes to paying.

## Version 1 scope (keep tiny)
Common core (about 80% is the same for every profession):
- Owner sign-up with phone, own booking/dues link
- Calendar / availability, no double-booking
- Deposit or rent collection via UPI link, owner marks received
- One-tap WhatsApp reminders (wa.me link, manual)
- Client list with history and no-shows
Leave out: staff management, inventory, loyalty, customer app, automated WhatsApp, payment gateway.

Profession layer (thin): different field names and pre-filled services.
- Beautician: home-visit address, travel buffer between jobs
- PG: beds/rooms, tenant KYC, monthly dues, move-in/out and deposit refund, electricity split

## Pricing
Flat Rs 499-999/month per business. Goal: 30-50 paying businesses, roughly Rs 15-50k/month.
Free first month to get the first 10 owners.

## Plan
1. Pick the profession (discuss in chat).
2. Do owner interviews (above).
3. Build V1 in a separate session. Starter: Node 22 + Express + SQLite (node:sqlite), vanilla JS front end, UPI deep links.
4. Pilot with 3-5 owners for free, watch what they use.
5. Add Razorpay and automated WhatsApp only once owners ask for them.
6. Charge. Then iterate.

## Risks
- Free tools (WhatsApp, Google Calendar, Excel) are the real competitor.
- Established apps in both beautician and PG spaces. We need a sharper angle: Bangalore-first, Kannada support, in-person onboarding, one painful job done very well.
- Demand is unverified. No live Reddit/forum data was available in this session.

## Existing code
An MVP beautician booking app already exists at /home/user/beauty-booking (Node + Express + SQLite).
10 backend tests pass; the full booking flow was checked in a browser.
Not done: deployment, Razorpay, OTP login, automated WhatsApp.
It was built before the profession was chosen, so reuse it or start fresh.
