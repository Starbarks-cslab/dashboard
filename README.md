# Capsule dispenser dashboard

This local-development Vue dashboard uses PrimeVue components. It manages users,
budgets and devices over REST, and subscribes to server updates over MQTT
WebSockets. The real-time tab loads device snapshots and warnings from REST;
MQTT messages trigger a refresh.

## Run

1. Start the broker in `../mqtt` and the server in `../server`.
2. Copy `.env.example` to `.env` and adjust the endpoints and stale thresholds
   if necessary. Restart Vite after changing `.env`.
3. Run `npm install` and `npm run dev`, then open the URL printed by Vite.
4. Sign in with an administrator card identifier. With the server's demo
   bootstrap enabled, its example credential is `DEMO-ADMIN-CARD`.

In Administration, user, budget, flavor and device forms open in dialogs. Create
and edit flavors independently, including their active status. Use a device's
**Modules** action or the **Modules** tab in its edit dialog to configure its
registered modules, create a module with an active flavor, or assign another
active flavor. Changing a module's flavor marks its stock uncertain until a
new reading arrives.
Flavors cannot be disabled while assigned modules have stock or uncertain
inventory. Module IDs must be unique across devices. Low-stock threshold and sensor tolerance offer sliders and
presets as well as exact numeric entry; verification interval is entered in
seconds. Module settings are saved separately from device details. Create a
device before configuring its modules. Sign-out clears the identifier and
dashboard data from memory.

In Real time, select a device or its active-warning count to open its details.
The fixed-size, viewport-responsive dialog uses scrollable panels. Its overview
shows modules with cube icons, measured weights and stock states, with settings
and observation details always visible. Stale readings are marked as last-known
values. Module readings show weight to one decimal place alongside the estimated
capsules remaining. Device cards show compact inline totals. Device cards and
module details estimate capsules using
the server's conservative low-stock calculation:
`floor(max(0, weightGrams - sensorTolerance) / unitWeight)`.
Device totals sum module estimates; missing or invalid readings are shown as
unknown, and incomplete device totals are explicitly marked as partial.
Compact warning rows separate current records from recorded transitions.
Event history combines operations and warning transitions, with success, error
and warning filters; successful operations and resolved warnings are green,
failed operations and raised faults are red, and active warnings are amber.
Unknown event kinds remain informational. Event counts cover stored operations.
The traffic chart defaults to minute buckets, with Minute, Hour and Day controls.
Each view shows 30 UTC-aligned buckets ending in the current minute, hour or day.
Warning counts describe current warning records,
not the number of past transitions. Transition recording starts when the updated
server initializes the database; earlier transitions cannot be reconstructed.
Device status observations themselves are not stored as event history.

`VITE_API_TARGET` controls Vite's `/api` development proxy. `VITE_MQTT_URL` is
the browser-accessible WebSocket URL. The heartbeat stale threshold should be
greater than the server's MQTT heartbeat interval. Device status is marked
stale based on its observation timestamp and `VITE_DEVICE_STALE_SECONDS`.

For a production build, `npm run build` writes `dist/`; the hosting server must
also reverse-proxy `/api` to the REST server. Vite's development proxy is not
included in the build. The current card-header authentication and anonymous,
unencrypted MQTT configuration are **not suitable for network deployment**.
The identifier is kept in memory, not browser storage. Configure authentication,
authorization, TLS and appropriate broker topic permissions before deployment.

The server currently accepts device reports through its REST endpoints; the
documented device-to-server MQTT topics are not yet consumed by the server.
