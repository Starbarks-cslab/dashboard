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

In Administration, user, budget and device forms open in dialogs. Use a device's
**Modules** action or the **Modules** tab in its edit dialog to configure its
registered modules. Low-stock threshold and sensor tolerance offer sliders and
presets as well as exact numeric entry; verification interval is entered in
seconds. Module settings are saved separately from device details. Create a
device before configuring its modules. Sign-out clears the identifier and
dashboard data from memory.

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
