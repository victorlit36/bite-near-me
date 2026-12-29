# Bite Near Me

A mobile-first food discovery site for San Diego County that can be installed as
a phone app (PWA) and wrapped for the app stores. It shows real places from
`data/places.json`, deals (price first), a Surprise Me picker, an interactive map,
English / Español, a `/join` form that saves business sign-ups, a `/deal` form
where a business sends a real deal for review, a `/share` page where anyone
can write an experience or suggest a business, a `/privacy` policy page, a
`/contact` page, and Report buttons that send problems to Big Vic for review.

Right now the data file has **5,555 real places in 25 areas**:

- **5,511 places from OpenStreetMap** across San Diego County.
- **50 National City guide places** with real photos and price levels. 7 of these
  matched an OpenStreetMap place by name and address, so their fields were merged
  instead of listed twice.

The app never shows a place that is not in the data file.

> **Deals notice:** The app ships with **no deals** (`deals` is empty in
> `data/places.json`). The 16 sample deals were removed so the app has no
> placeholder offers for app store review. A copy of the old file with those
> sample deals is in `data/places.backup.json` (the importer's backup; it is
> replaced on the next import). Real deals come from `/deal` and Big Vic checks
> them first. If a sample deal is ever added back (`"source": "sample"`), the app
> labels it "Sample deal" and uses sample wording.

> **Map data credit:** Place data © OpenStreetMap contributors, available under
> the Open Database License (ODbL). The credit and a link to
> <https://www.openstreetmap.org/copyright> are in the footer of every page and
> on the map.

No framework and no build step. The whole app is plain Node.js + HTML/CSS/JS.

---

## Run it

You need Node.js 18 or newer. There are **no packages to install**.

```bash
npm start
```

Open <http://localhost:3000>.

- `npm run dev` restarts the server when you edit files.
- The port can be changed with `PORT=8080 npm start`.
- Pages: `/` (Explore), `/surprise`, `/deals`, `/map`, `/join`, `/deal`, `/share`,
  `/privacy`, `/contact`.
- `npm run review-deals` lists deals sent from `/deal` so you can approve or
  reject them.
- `npm run review-community` lists experiences and business suggestions sent from
  `/share` so you can approve or reject them.
- `npm run review-reports` lists problem reports and `/contact` messages, and
  marks them as handled.

---

## Areas (cities and neighborhoods)

The area picker sits in the header. It starts on National City. Each option shows
its real count, for example `San Diego (2000)` or `Coronado (45)`. After National
City, the list is sorted by count.

When you switch area:

- Explore, Deals, Surprise Me, and Map show only places in that area.
- Distances are measured from **that area's center**.
- Each place belongs to exactly **one** area.

### The 25 areas and their real counts

| Area | Places | Area | Places |
| --- | ---: | --- | ---: |
| San Diego | 2,000 | Pacific Beach | 124 |
| Downtown San Diego | 347 | National City | 120 |
| Chula Vista | 277 | La Mesa | 116 |
| El Cajon | 237 | Santee | 112 |
| Carlsbad | 234 | North Park | 70 |
| Oceanside | 211 | Del Mar | 69 |
| Escondido | 209 | Spring Valley | 66 |
| Convoy District | 207 | Hillcrest | 63 |
| La Jolla | 189 | Lemon Grove | 56 |
| Poway | 173 | Coronado | 45 |
| Vista | 163 | Imperial Beach | 43 |
| Encinitas | 143 | | |
| Mira Mesa | 141 | | |
| San Marcos | 140 | | |

Total: 5,555 places.

- **San Diego** is the rest of San Diego city that is not in one of the listed
  neighborhoods (for example Ocean Beach, Clairemont, Mission Valley, City
  Heights). It is the biggest area, with 2,000 places.
- **Downtown San Diego** includes Downtown, Gaslamp Quarter, East Village,
  Little Italy, Marina, Core-Columbia, Cortez Hill, and the Embarcadero.
- **Convoy District** includes Convoy, Kearny Mesa, and the Convoy District.
- **La Jolla** includes La Jolla, La Jolla Shores, and Bird Rock.
- **Pacific Beach** includes Pacific Beach, Sail Bay, Crown Point, and North
  Pacific Beach.
- Other cities (Chula Vista, El Cajon, Oceanside, and so on) are one area each.
  Places in unincorporated communities (for example Ramona, Lakeside, Fallbrook)
  go to the nearest area center.

### How a place gets one area

The importer (`scripts/import-places.js`) runs these rules in order and stops at
the first match:

1. **Neighborhood word** from the place's `neighborhood`, but only against areas
   that list its `city`. The longest matching keyword wins.
2. **City name that is an area name** (San Diego, Chula Vista, La Mesa, Vista...).
3. **City value that is a neighborhood name** (for example La Jolla or Pacific
   Beach).
4. **City listed by exactly one area** (National City, Oceanside, Carlsbad...).
5. **Other San Diego city places**: the general San Diego area.
6. **Unknown or missing city**: the nearest area center.

Because each place gets one `area` value from this ordered list, a place never
shows in two areas. The counts on the picker are counted from the data file, so
they are always real.

To add or rename an area, edit `data/areas.json` (`id`, `name`, `name_es`, `lat`,
`lng`, `cities`, `neighborhoods`) and reload the page in the browser.

---

## Data and gaps

The OpenStreetMap list only has what OpenStreetMap has. The app shows those gaps
plainly instead of guessing:

- **61% have no opening hours** (3,414 of 5,555). They show `Hours not listed`
  and are **never** marked open. "Open now" and "Open late" use only the
  `opening_hours` text (both OpenStreetMap style like `Mo-Fr 08:00-17:00` and
  plain style like `Daily 10 AM–9 PM`). Hours the app cannot read count as not
  open.
- **23% have no cuisine** (1,299 of 5,555). They show a simple category label instead
  (Restaurant, Fast food, Cafe, Bakery, Ice cream, Food court, Bar, Pub, Deli,
  Dessert).
- **32% have no street address** (1,765 of 5,555). The detail sheet shows the
  neighborhood and city instead (for example "Ocean Beach, San Diego"). The
  directions button uses the place's coordinates when they exist and are inside
  San Diego County. Without coordinates, it sends the place name, address, and
  city. The person then chooses Google Maps or Apple Maps.
- **No price or deal is made up.** Only the 50 National City guide places have a
  price level. OpenStreetMap places show no `$`, no price filter matches them
  except "Any", and no place has a deal until Big Vic approves one from `/deal`.
- **No photo is made up.** OpenStreetMap places show a placeholder icon in the
  brand colors.
- **No rating or review is made up.** No star ratings are shown. "What people
  say" on a place page shows only experiences that a neighbor wrote and Big Vic
  checked before they went up.

---

## Rebuild or refresh the OpenStreetMap list

The list was built with a free Overpass API query (no key). To rebuild it:

```bash
npm run fetch-osm

# or choose the output file
npm run fetch-osm -- --out data/osm-places.csv

# reuse downloaded Overpass JSON in a folder (faster, no network)
npm run fetch-osm -- --raw-dir /tmp --out data/osm-places.csv
```

`scripts/fetch-osm-places.js` does this:

1. Queries the free Overpass API for food and drink places inside the San Diego
   County boundary: `amenity` restaurant, cafe, fast_food, bakery, bar, pub,
   ice_cream, food_court, food truck, street vendor; and food shops (`shop`):
   bakery, pastry, deli, confectionery, ice_cream, frozen_yogurt, coffee, tea,
   smoothie, food.
2. Drops places with a blank name.
3. Drops bars and pubs that have no food tag (`cuisine` or `food`).
4. Takes the city from `addr:city`; when missing, fills it from the free OSM city
   boundary polygon that contains the place (18 cities in the county).
5. Takes the neighborhood from `addr:neighbourhood` / `addr:suburb` / etc.; when
   missing, uses the nearest OSM suburb or quarter name within 2.5 km.
6. Drops exact duplicates: same name with the same address in the same city, the
   same phone, or the same name within 75 m when the addresses agree or one is
   blank (for example two OpenStreetMap nodes for one McDonald's).
7. Writes the CSV with the 12 columns the importer expects. `source` is the
   OpenStreetMap element link (`https://www.openstreetmap.org/node/…`).

Last run result: 6,176 raw elements → 113 blank names and 506 bars/pubs with no
food removed → 26 exact duplicates removed → **5,531 places**. After that run,
one duplicate (two OpenStreetMap nodes for one McDonald's in Otay) was removed,
one closed place (Choi's in East Village, closed September 2026) was removed,
and one duplicate (85°C Bakery Cafe in National City, which matched the guide
place) was removed. A later duplicate check removed 16 more rows: five
same-place pairs were merged (Hanaoka into Hanamichi, Lofty into Lofty Coffee &
co., Broken Yolk Cafe into Broken Yolk, Prado into The Prado, and Los Panchos
Taco Shop into Los Panchos), eight old duplicate chain nodes were removed
(McDonald's, Arby's, Peet's Coffee, The Kebab Shop, Haggo's Organic Taco,
Panera Bread, Jack in the Box, and Subway in Coronado), and three closed places
were removed (Loving Hut and Saigon Vegan Bistro on El Cajon Blvd, and the old
Sombrero at 12346 Woodside Ave in Lakeside). `data/osm-places.csv` now has
**5,512 places** (San Diego 3,140, Chula Vista 273, Carlsbad 234, El Cajon 201,
Oceanside 195, Escondido 190, and 95 with no city from the boundary). Missing
hours 61%, missing cuisine 23%, missing street 32%.

To put the fresh CSV into the app, merge it with the current data:

```bash
npm run import -- data/osm-places.csv --merge
```

Then reload the page in the browser. `--merge` keeps the 50 National City guide
places and any approved deals. Without `--merge`, the guide places are replaced
and the old deals are dropped.

### Importer (`scripts/import-places.js`)

The importer reads a CSV with these columns:

```
name, category, cuisine, neighborhood, address, city, latitude, longitude,
opening_hours, website, phone, source
```

Options: `--merge` (keep current places and deals), `--out <file>`,
`--areas <file>`, `--dry-run`, `--help`.

What it does: skips blank names; cleans spaces and websites; removes duplicates
(same name + street address, same name + close coordinates, or same name +
phone) and fills blank fields from the later row; assigns each place to one area
(see rules above); keeps only coordinates inside San Diego County; keeps missing
hours blank; never invents prices, photos, ratings, or deals. It backs up the old
file to `data/places.backup.json` and prints counts per area.

`data/example-places.csv` shows the column shape with two real National City
rows that already exist in the app.

---

## Deals: price first, then what you get

Every deal card shows the price first, then the item, for example **`$8`** then
**`lumpia plate`**. This is the same on Explore, the Deals page, Surprise Me, and
the place detail sheet. Sample deals are labeled "Sample deal". Real deals that
Big Vic approves from `/deal` are labeled "Local deal". There are no deals in
the app right now (see the deals notice at the top).

Deals live in `data/places.json` under `deals`. A real deal looks like this:

```json
{
  "id": "deal-villa-manila-8th-lumpia",
  "listing_id": "villa-manila-8th",
  "title": "lumpia plate $8",
  "title_es": "Plato de lumpia $8",
  "price": "$8",
  "item": "lumpia plate",
  "item_es": "Plato de lumpia",
  "details": "…",
  "details_es": "…",
  "starts": "2026-12-28",
  "ends": "2027-03-31",
  "active": true,
  "source": "business",
  "craving_ids": ["filipino"]
}
```

`price` and `item` drive the big price-first display. Deals with no end date or
that are set to `"active": false` are hidden. `data/places.json` has
`"deals": []` right now, so the Deals page and the home page say that no deals
are live yet. The Deals page shows only places in the selected area. Approving a
deal from `/deal` makes it appear right away.

### Real deals: the `/deal` page and review

`/deal` is a simple form for a business. It asks for the **price first** (`8` or
`8.50`, saved as `$8` or `$8.50`) and then **what you get** (`lumpia plate`), plus
optional details, a start date (default today), an end date (required, up to one
year), the business (pick an area, then pick the place from the list), a contact
name, an email, and a checkbox that confirms the offer is real.

- The form posts to `POST /api/deals`. The server checks every field.
- Each address can send 3 deal posts in 10 minutes, so one person cannot flood
  the phone alerts. `/join` allows 5 posts, `/share` allows 10, and `/api/report`
  allows 10 in the same time. A post over the limit gets a `429` answer with a
  `Retry-After` header.
- Each deal is saved as one record with `status: "pending"` in
  **`data/deal-submissions.json`**. It is **not public** and does not show in the
  app until it is approved.
- To review deals, run:

```bash
npm run review-deals                # list deals waiting for review
npm run review-deals -- approve 1   # approve pending deal #1 (goes live)
npm run review-deals -- reject 1    # reject pending deal #1 (never shows)
```

- Approving adds the deal to `data/places.json` with `source: "business"` and
  `active: true`. If any sample deals exist (`source: "sample"`), approval
  removes them; add `--keep-samples` to keep them.
- Wording follows the data: when there are no sample deals (as now), the banner,
  Deals page, map note, and labels say "Local deal" / "deal" instead of
  "Sample deal". No server restart is needed; the server reads the new
  `places.json` on the next request.
- The approved deal ends on its end date and is hidden after that. The record
  stays in `data/deal-submissions.json` with `status: "approved"` or `"rejected"`.
- Only existing places in `data/places.json` can get a deal. If a business is not
  listed, the form links to `/join` to add it first.

### Phone alert when a deal arrives (free)

When a business sends a deal from `/deal`, the server also sends a free push
alert to Big Vic's phone. It shows the business, price, item, details, dates,
and contact. It uses [ntfy.sh](https://ntfy.sh), a free open-source push service.
No account and no API key are needed.

1. Install the free **ntfy** app (Google Play, F-Droid, or the App Store), or
   open <https://ntfy.sh/app> on a computer.
2. Subscribe to this app's topic. On first start the server makes a random topic,
   saves it in `data/notify-topic.txt`, and prints the link at startup:

   ```
   Deal phone alerts ON. Subscribe in the free ntfy app: https://ntfy.sh/bnm-bigvic-…
   ```

   Open that link on the phone (or type the topic in the app) and tap
   **Subscribe**.
3. Send a test alert:

   ```bash
   npm run test-alert
   ```

The topic name works like a password: anyone who has it can read the alerts or
send fake ones. Keep it private. Do not post it in public.

- The alert goes out right after the deal is saved as `pending`. If the alert
  fails (for example, no internet), the deal is still saved and the server log
  shows a warning. Nothing is lost.
- Free ntfy.sh limits: 250 messages a day and 4,096 bytes per message. That is
  far more than a small site needs.
- Optional settings (environment variables):
  - `NTFY_TOPIC` — use your own topic (8 to 64 letters, digits, `_`, `-`)
    instead of the saved one. For a reserved topic on ntfy.sh, add an account.
  - `NTFY_TOKEN` — access token for a protected topic.
  - `NTFY_SERVER` — another ntfy server (your own or a self-hosted one).
  - `DEAL_ALERTS=off` — turn deal alerts off.
- Only the `/deal` form sends an alert. `/join` sign-ups still go to
  `data/submissions.json`, `/share` posts go to
  `data/community-submissions.json`, and reports and contact messages go to
  `data/reports.json`. They do not send a phone alert.

---

## Experiences and suggested businesses (`/share`)

Anyone can use `/share` (no account needed). It has two tabs:

1. **Write an experience.** Pick an area and a place that is already listed, write
   what you tried and how it was (10 to 600 characters), add your first name if
   you want, and check the box that says the experience is your own and you were
   not paid for it. The name is optional; an approved post with no name shows as
   "A neighbor".
2. **Add a business.** Suggest a real place that is not in the guide: business
   name, category, area, address or cross streets, and what you like about it (10
   to 400 characters). Customers and owners can both use this. The `/join` form
   is still the place for an owner to send full business details and a first deal.

Where posts go:

- Each post is saved with `status: "pending"` in
  **`data/community-submissions.json`**. It is **not public** until it is approved.
- To review posts, run:

```bash
npm run review-community                # list posts waiting for review
npm run review-community -- approve 1   # approve pending post #1
npm run review-community -- reject 1    # reject pending post #1
```

- **Approve an experience:** it is added to **`data/experiences.json`** and shows
  on that place's page under "What people say" with the first name and date. The
  server picks up the change on the next request, so no restart is needed.
- **Approve a business suggestion:** a new listing is added to
  `data/places.json` with `source: "community"`, the category, area, address, and
  the note as the description. It has no photo, no hours, and no map coordinates,
  so it shows no distance and no map pin until you add `lat` and `lng` to the
  listing by hand. If a place with the same name is already in that area,
  approval is refused so the same business is not listed twice.
- Rejected posts stay in `data/community-submissions.json` with
  `status: "rejected"` and never show in the app.
- On a place page, the **Share your experience** button opens `/share` with that
  place already picked. The footer and the Explore and Deals pages link to
  `/share`.

---

## Reports and contact (`/contact`, Report button)

- Every place page has a **Report a problem** button (closed, wrong info,
  duplicate, or something else). When an experience is shown on a place page,
  each post has a **Report** link. Both open a small form in the place sheet.
- `/contact` has a short message form (message required, email optional) and
  links to `/join`, `/deal`, and `/share`.
- Both post to `POST /api/report`. The server checks the fields, the place id,
  and the experience id, emails the item to the team, and saves it with
  `status: "new"` in **`data/reports.json`**. Each address can send 10 reports
  or messages in 10 minutes. Nothing in `reports.json` is public. On Render, the
  saved copy resets when the service restarts; the email is the lasting copy.
- To review them, run:

```bash
npm run review-reports                # list new reports and messages
npm run review-reports -- done 1      # mark new report #1 as handled
```

- After a report about a place: fix `data/places.json`. For a bad experience,
  remove that entry from `data/experiences.json`. For a contact message that asks
  to remove data, find the post and delete it. No restart is needed.
- If `brand.contactEmail` is set in `site.config.js`, `/contact` and `/privacy`
  show that email address. If it is empty, the contact form is the only contact
  path. **Set a real email before you submit to the app stores.**

---

## Big lists and speed

- **Paging.** Explore shows 48 cards at first. "Show more" adds 48 more. The
  same paging applies to filter and search results ("Showing 48 of 134", etc.).
- **Data load.** The whole catalog is one gzip file of about 416 KB
  (3 MB before gzip). The server builds the gzip once and reuses it. In the
  cloud browser at phone size, the page loaded in about 0.37 s, and switching
  from National City to San Diego (2,000 places) rendered in about 20 ms.
- **Map pins.** The Map view draws at most 400 pins for one area, nearest
  first, and says so ("Showing the 400 closest pins of 2002 places"). San Diego
  drew its 400 pins in about 0.44 s.
- **Ask Bite** is a simple keyword matcher over the places in the selected area
  (cravings, budget, vibe, open now, open late). It is not AI, and the screen
  says so.
- **No framework, no web fonts, no build step.** Photos are local
  (lazy-loaded), Leaflet loads only on `/map`, and text responses are gzipped.

---

## Change the brand (colors, logo, header image)

Everything is in one file at the top of the project: **`site.config.js`**.

| What | Where | Notes |
| --- | --- | --- |
| Colors | `theme` in `site.config.js` | Teal/green accent, cream background, dark brown deal text by default. Any hex color works. |
| Logo | `images.logo` → `public/assets/brand/logo.png` | Square image, 512×512 or larger. Shown 44×44 in the header. |
| Header photo | `images.header` → `public/assets/brand/header.jpg` | Wide photo, about 1400×600. It sits behind "What are you craving?". |
| App icon / favicon | `images.appIcon192`, `images.appIcon512`, `images.appIconMaskable`, `images.favicon` | Square PNGs. `logo.png` is 512×512; `icon-maskable-512.png` adds a safe margin for round icons. Icons for the stores are in `store/`. |
| Contact email | `brand.contactEmail` | Shown on `/contact` and `/privacy` when set. Leave empty to show only the contact form. |
| Name and location | `brand.name`, `brand.location` | Shown in the header and page titles. Strings with `{app}` use `brand.name`. |

1. Put your file in `public/assets/brand/` (keep the name, or update the path in `site.config.js`).
2. Restart the server after changing colors (`Ctrl+C`, then `npm start`).
3. Reload the page. Images also update on reload without a restart.

Other wording is in **`public/i18n.js`** (English and Spanish side by side).

---

## The `/join` form and where sign-ups go

The form on `/join` is for business owners. It posts to `POST /api/join`. The
server checks the fields, emails the sign-up to the team (FormSubmit.co), and
saves each sign-up as one record in **`data/submissions.json`**. Deal form
submissions from `/deal` go to `data/deal-submissions.json`, experiences and
business suggestions from `/share` go to `data/community-submissions.json`, and
reports and contact messages go to `data/reports.json` (see above). Every post
is also emailed, so it survives a host with no disk.

- Each record has an id, a `submittedAt` time, `status: "pending"`, the business
  details, and the optional first deal.
- Sign-ups are **not public** until someone adds the business to
  `data/places.json` (or runs a CSV import).
- To read sign-ups, open `data/submissions.json`. Back up that file.

---

## Put it online for free

What the app uses: Node.js, local files, and free OpenStreetMap map tiles. No
paid API keys, no paid databases, no paid services.

### Render (free web service, no disk) — the repo is ready

This project has a **`render.yaml`** blueprint for Render's free plan:

- Runtime Node, build `npm install`, start `npm start` (the server uses
  `process.env.PORT` and listens on `0.0.0.0`).
- Plan `free`. No disks and no paid extras.
- Health check path `/api/health` (answers `200` with `{"ok":true}`).
- No secrets in the repo. Render gives free HTTPS on `onrender.com`, so the
  Install button and offline files work.

**How form posts work without a disk.** Render's free plan has **no lasting
disk**: `data/` resets on every restart or sleep, and the service sleeps after
15 minutes without traffic (the next visit takes about a minute to wake). To
keep every post, the server emails each one through
[FormSubmit.co](https://formsubmit.co) (free, no account) to
`victorlit36@gmail.com` (change it with the `FORM_EMAIL` setting):

- `/join` → subject "New business sign-up (/join)"
- `/deal` → "New deal for review (/deal)" (plus the ntfy phone alert when it works)
- `/share` → "New experience post" or "New business suggestion"
- Report buttons → "New place report" or "New experience report"
- `/contact` → "New contact message (/contact)"

It also writes a copy to `data/` for local runs and the review tools. On Render
those copies are cleared when the service restarts; **the email is the lasting
copy**. The browser shows "sent to the team" only after FormSubmit accepts the
post. If FormSubmit cannot be reached, the form shows an error and asks the
person to try again. Nothing becomes public automatically: Big Vic adds real
deals, experiences, places, and fixes by hand.

**First-time FormSubmit activation.** The first post to a new address makes
FormSubmit email an activation link to that address (check spam too). Until the
link is clicked, FormSubmit **holds** each post and sends another activation
email. After one click it delivers all held posts from the last 30 days. So
after the first deploy, send one test message from `/contact` and click
**Activate** in the email from FormSubmit.

**Render settings** (the blueprint fills these in):

| Setting | Value |
| --- | --- |
| Type | Web Service |
| Runtime | Node |
| Build Command | `npm install` |
| Start Command | `npm start` |
| Instance Type / Plan | Free |
| Health Check Path | `/api/health` |

Optional environment variables (Render dashboard → Environment):

| Key | Value | Why |
| --- | --- | --- |
| `FORM_EMAIL` | `victorlit36@gmail.com` (default) | Address that gets form emails. You can switch to the FormSubmit alias after activation. |
| `FORM_DELIVERY` | `on` (default); `off` stops emails | For local tests, set `off` so posts are only saved in `data/`. |
| `PUBLIC_URL` | `https://<your-service>.onrender.com` | Shown in the email as the page URL. Only needed if your URL is not `https://bite-near-me.onrender.com`. |
| `NTFY_TOPIC` | your saved topic | Keeps deal phone alerts on one topic. Without a disk, a new random topic is made on each restart. Set it only in the dashboard, never in the repo. |

Free plan limits to expect: the service sleeps after 15 minutes with no visits
(the first visit after sleep is slow), there is no shell or lasting disk, and
heavy traffic is not covered. For a busy launch, move to the VM option below.

### Oracle Cloud Always Free (when you want a lasting disk)

The forms and the review tools can also keep their saved copies on a server with
a **writable disk that survives restarts**, because they write
`data/submissions.json`, `data/deal-submissions.json`,
`data/community-submissions.json`, `data/reports.json`, and
`data/experiences.json`. Static hosting cannot do that. The site also needs
**HTTPS** for the offline files, the Install button, and app store wrappers
(service workers do not run on plain HTTP).

One free option that works: an **Oracle Cloud "Always Free" virtual machine**
(free forever, with a real disk; Oracle asks for a card to verify identity).

1. Create an Always Free VM with Ubuntu. Note its public IP.
2. Open ports 80 and 443 in the VM's firewall.
3. Install Node.js 18+ and copy this project folder to the VM.
4. Run the app on port 3000 with a small process manager (for example `systemd`
   or `pm2`), so it restarts if the VM reboots.
5. Put free HTTPS in front with Caddy (one line: `yourdomain.com { reverse_proxy localhost:3000 }`),
   or with Cloudflare in front of the VM.

Other free options that work the same way: a free-tier VM from another provider
with a persistent disk, or an old PC at home with the free Cloudflare Tunnel.
Check each provider's current free-tier terms; some "free" app hosts sleep or
wipe the disk.

### What the forms need

1. A long-running Node process (start command `npm start`, no build step).
2. A connection to `formsubmit.co` (for the email copy) **or** a writable
   `data/` folder on a persistent disk (for the saved copy and review tools).
3. HTTPS (free from Render, Caddy, Let's Encrypt, or Cloudflare).

### Free static hosting (Cloudflare Pages, GitHub Pages, Netlify)

You can host the page files free, but **`/join`, `/deal`, `/share`, `/contact`,
and reports need the Node server** that sends the emails and saves the copies.
Static hosts have no server. If you only need the site and map, static hosting
is fine. If you need the forms, use Render or the VM option above.

### Map tiles and OpenStreetMap

The map loads free tiles from OpenStreetMap. That is fine for a local site with
light traffic. For heavy traffic, follow the OpenStreetMap tile usage policy and
switch the tile URL in `setupMap()` in `public/app.js`.

Place data from OpenStreetMap must keep the credit **© OpenStreetMap
contributors** with a link to <https://www.openstreetmap.org/copyright>. It is
in the footer of every page and in the map attribution. Keep it if you edit the
app.

---

## Make it a phone app (PWA and app stores)

What is already in the project:

- **Web manifest** (`/manifest.webmanifest`, built from `site.config.js`): name,
  colors, standalone display, start URL, and three icons (192, 512, and a 512
  maskable icon with a safe margin for round icons).
- **Service worker** (`public/sw.js`): saves the app shell, visited photos, and
  the last place list, so the app opens without a signal. Map tiles and other
  sites are not saved. Forms still need a network connection.
- **Install button**: the footer shows **Install app** when the browser offers
  install (Android Chrome and Edge). It is hidden when the app is already open
  as an installed app. On iPhone, use Safari's Share menu → **Add to Home Screen**.
- **Store pages**: `/privacy` (privacy policy) and `/contact` (contact form plus
  links). Report buttons are on every place page and post.
- **Store files** in `store/`: `icon-512.png`, `icon-1024.png`, and four phone
  screenshots in `store/screenshots/` (Explore, place details, Map, Surprise Me,
  390×844). `icon-1024.png` is upscaled from `logo.png`; replace it with a
  high-resolution original if you have one.

### Install it on a phone now (free, no store)

1. Put the site online with HTTPS (see above).
2. Open the site on the phone.
3. Android Chrome: tap **Install app** in the footer, or the browser menu →
   **Install app**. iPhone Safari: Share → **Add to Home Screen**.

The app then opens full screen with its own icon and works offline for places you
have loaded.

### Google Play and the Apple App Store (free tools, paid store accounts)

Use [PWABuilder](https://www.pwabuilder.com) (free) on the hosted HTTPS URL:

1. Enter your site URL and let it read the manifest and service worker.
2. **Android:** package for Google Play. Use the package id `com.bitenearme.app`
   (or your own), your app name, and the icons from `store/`. Upload the package
   in Google Play Console. Google Play charges **$25 once**.
3. **iOS:** package for the App Store, then open the project in Xcode on a Mac
   (or a cloud Mac) to build and upload it. The Apple Developer Program costs
   **$99 per year**.

Capacitor is another free wrapper for both stores. It adds npm packages, which
this project does not use, so install it when you need it:

```bash
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios
npx cap init "Bite Near Me" com.bitenearme.app --web-dir=public
npx cap add android
npx cap add ios
```

Keep the forms working by pointing the wrapper at your hosted site (set
`server.url` in `capacitor.config.json` to your HTTPS URL), or replace the form
endpoints with a service of your choice. A wrapper that only loads local files
cannot save `/join`, `/deal`, `/share`, or report posts.

### Before you submit (checklist)

- [ ] Host the site at a permanent HTTPS address (not the chat preview address).
- [ ] Set `brand.contactEmail` in `site.config.js` to a real address you check.
- [ ] Use `https://your-domain/privacy` as the privacy policy URL in both stores.
- [ ] Replace `store/icon-1024.png` with a high-resolution icon if you have one.
- [ ] Look at `store/screenshots/` and retake them if you change the design.
- [ ] Test on the live site: Install button, offline open, `/join`, `/deal`,
      `/share`, `/contact`, and a Report from a place page.
- [ ] Store listing text (suggested): short description — "Find real food spots
      and local deals in San Diego County." Full description — "Bite Near Me helps
      you find real restaurants, food trucks, and cafes in San Diego County.
      Browse by area, filter by craving and budget, use Surprise Me, or open the
      map. Businesses can post deals for free; Big Vic checks every post before it
      goes live."
- [ ] Google Play Data safety: the app has no accounts, ads, analytics, or
      location tracking. It collects the information people type into forms
      (business details, name, email, phone, posts, messages) for app functions,
      does not sell it, and sends deal alerts through ntfy.sh. Data is encrypted in
      transit. Users can ask for removal through `/contact`.
- [ ] Apple App Privacy: Contact Info and User Content, linked to the user, used
      for App Functionality, not used for tracking.
- [ ] Content rating: no ads, no in-app purchases, no unrestricted user content
      (posts are checked before they are public, and users can report posts).

When you edit `app.js`, `i18n.js`, `styles.css`, or `index.html`, change the
`?v=` value in `public/index.html` and bump `VERSION` in `public/sw.js` so phones
pick up the new files.

---

## What's inside

```
render.yaml                Render Blueprint: free web service, npm start, health check /api/health
site.config.js             Brand settings: colors, logo, header image, name, location
server.js                  Node server: pages, catalog API (gzip cached), /api/join, /api/deals, /api/share, /api/report, /api/health, FormSubmit email, manifest, service worker headers, JSON store
notify.js                  Free phone alerts for new deals (ntfy.sh); no packages
package.json               Scripts only; no dependencies
scripts/fetch-osm-places.js  Overpass query → 12-column CSV from OpenStreetMap
scripts/import-places.js   CSV importer → data/places.json
scripts/review-deals.js    List, approve, or reject deals sent from /deal
scripts/review-community.js List, approve, or reject experiences and business suggestions from /share
scripts/review-reports.js  List problem reports and /contact messages; mark them handled
scripts/test-alert.js      Send a test phone alert for new deals
data/areas.json            25 San Diego County areas with centers and name hints
data/osm-places.csv        5,512 OpenStreetMap places (the big list, 12 columns)
data/places.json           5,555 real places, no deals yet ("deals": [])
data/places.backup.json    Backup of the 50-place file from before the big import
data/submissions.json      Saved /join sign-ups (starts as [])
data/deal-submissions.json Saved /deal offers for review (starts as [])
data/community-submissions.json Saved /share experiences and business suggestions for review (starts as [])
data/experiences.json      Approved experiences shown on place pages (starts as [])
data/reports.json          Problem reports and /contact messages for review (starts as [])
data/notify-topic.txt      Random ntfy topic for deal alerts (made on first start; kept out of Git by .gitignore)
data/example-places.csv    Example CSV showing the exact column shape
public/
  index.html               Page shell
  styles.css               All styling (mobile-first)
  app.js                   Areas, Explore, Ask Bite, Surprise, Deals, Map, Join, Post a deal, Share, Privacy, Contact, detail sheet, Report form, Install button
  i18n.js                  English + Spanish text and opening-hours translation
  sw.js                    Service worker: offline app shell and last place list
  photos/                  50 real place photos with source credits
  assets/brand/            logo.png, header.jpg, logo-192.png, apple-touch-icon.png, icon-maskable-512.png
  vendor/leaflet/          Local copy of Leaflet 1.9.4 (map library)
store/
  icon-512.png, icon-1024.png  App icons for the stores
  screenshots/             4 phone screenshots (390×844) for the store listings
```

### How it works (and stays honest)

- **No repeated places on Explore.** Each place in the selected area appears in
  exactly one section: Featured (only when a live deal exists, newest first) →
  Trending (up to 6) → New deals (says "No deals…" when none are live) → Open now
  (up to 6) → Food trucks → Nearby spots (the rest, nearest first, in pages of
  48). On the Deals page each place has one card.
- **Offline and install.** `public/sw.js` saves the app shell, visited photos,
  and the last place list (not map tiles). The footer shows **Install app** when
  the browser offers it. Forms need a network connection.
- **Distances per area.** Every distance is calculated from the selected area's
  center to the place's coordinates.
- **Open status and today's times come only from hours.** "Open now" and "Open
  late" come from the place's hours text in Pacific time. Every card shows
  today's hours (for example "Today: 11 AM–9 PM", "Closed today", or "Hours not
  listed"). The detail sheet shows "Today: Opens 11 AM · Closes 9 PM" plus the
  full hours text. Missing hours mean "Hours not listed", not "open". Hours the
  app cannot read show "See hours in details" and count as not open.
- **Photos** for the 50 National City places came from the demo's own photo URLs
  with credits. Confirm photo usage rights before a public launch. Imported
  places have no photo, so they show a placeholder icon that follows the brand
  colors.

### Adding or editing a place by hand

Edit `data/places.json` and add an object to `listings` with the same fields as
the others (`id`, `name`, `category`, `cuisine`, `neighborhood`, `city`,
`address`, `lat`, `lng`, `area`, `hours`, `website`, `phone`, `instagram`,
`description`, `description_es`, `price_level`, `photo`, `photo_credit`,
`photo_source`, `source`, `tags`, `craving_ids`, `vibe_tags`). Put any photo in
`public/photos/`. Keep `area` equal to an `id` from `data/areas.json`, and keep
`hours` in the style `Mon–Fri 11 AM–9 PM; Sat 12–9 PM` or `Mo-Fr 11:00-21:00`.
Then reload the page. The server reads `data/places.json` again when the file
changes. Restart the server only after editing `site.config.js` or
`public/index.html`.
