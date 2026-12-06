<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { connect } from 'mqtt'
import Button from 'primevue/button'
import Card from 'primevue/card'
import Checkbox from 'primevue/checkbox'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import Slider from 'primevue/slider'
import Tab from 'primevue/tab'
import TabList from 'primevue/tablist'
import TabPanel from 'primevue/tabpanel'
import TabPanels from 'primevue/tabpanels'
import Tabs from 'primevue/tabs'
import Tag from 'primevue/tag'
import { ApiError, authenticateAdmin, devicePath, moduleThresholdPath, request } from './api'
import { topics } from './topics'

const cardInput = ref('')
const card = ref('')
const loginError = ref('')
const loggingIn = ref(false)
const tab = ref('administrative')
const users = ref([])
const devices = ref([])
const snapshots = ref([])
const loaded = ref(false)
const error = ref('')
const mqttError = ref('')
const mqttState = ref('disconnected')
const mqttSubscribed = ref(false)
const serverState = ref('unknown')
const heartbeat = ref(null)
const heartbeatAt = ref(0)
const now = ref(Date.now())
const configuredStale = Number(import.meta.env.VITE_HEARTBEAT_STALE_SECONDS || 30)
const staleMs = (Number.isFinite(configuredStale) && configuredStale > 0 ? configuredStale : 30) * 1000
const configuredDeviceStale = Number(import.meta.env.VITE_DEVICE_STALE_SECONDS || 120)
const deviceStaleMs = (Number.isFinite(configuredDeviceStale) && configuredDeviceStale > 0 ? configuredDeviceStale : 120) * 1000
const heartbeatStale = computed(() => mqttState.value !== 'connected' || !mqttSubscribed.value || serverState.value !== 'online' ||
  !heartbeatAt.value || now.value - heartbeatAt.value > staleMs)
const activeWarnings = computed(() => snapshots.value.reduce(
  (count, snapshot) => count + snapshot.warnings.filter(warning => warning.status === 'ACTIVE').length, 0))
function deviceStale(device) {
  const timestamp = Date.parse(device.lastStatus)
  return !Number.isFinite(timestamp) || now.value - timestamp > deviceStaleMs
}
const userForm = reactive({ id: '', name: '', cardIdentifier: '', isAdmin: false, isActive: true })
const deviceForm = reactive({ id: '', deviceId: '', name: '' })
const showUserForm = ref(false)
const showDeviceForm = ref(false)
const deviceTab = ref('details')
const budgetUser = ref('')
const budget = ref(0)
const thresholdDevice = ref('')
const thresholdModule = ref('')
const thresholdLoading = ref(false)
const thresholdForm = reactive({ lowStockThreshold: 0, sensorTolerance: 0, verificationIntervalSeconds: 1 })
const selectedSnapshot = computed(() => snapshots.value.find(snapshot => snapshot.device.deviceId === thresholdDevice.value))
let client
let clock
let refreshing = false
let refreshAgain = false
let generation = 0
let thresholdRequest = 0
let userFormVersion = 0
let budgetVersion = 0

function handleError(reason, activeGeneration) {
  if (activeGeneration !== generation) return
  if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
    logout('Your administrator access is no longer valid. Sign in again.')
  } else {
    error.value = reason.message
  }
}

async function refresh() {
  if (!card.value) return
  if (refreshing) {
    refreshAgain = true
    return
  }
  refreshing = true
  const activeGeneration = generation
  const credential = card.value
  try {
    const [userData, deviceData] = await Promise.all([
      request(credential, '/users'), request(credential, '/devices')
    ])
    const nextSnapshots = await Promise.all(deviceData.items.map(async device => {
      const id = encodeURIComponent(device.deviceId)
      const [snapshot, warnings] = await Promise.all([
        request(credential, `/realtime/devices/${id}/status`),
        request(credential, `${devicePath(device.deviceId)}/warnings`)
      ])
      return { ...snapshot, warnings: warnings.items }
    }))
    if (activeGeneration !== generation) return
    users.value = userData.items
    devices.value = deviceData.items
    snapshots.value = nextSnapshots
    loaded.value = true
    error.value = ''
  } catch (reason) {
    if (activeGeneration === generation) {
      handleError(reason, activeGeneration)
      if (card.value) error.value = `Refresh failed: ${reason.message}`
    }
  } finally {
    refreshing = false
    if (refreshAgain) {
      refreshAgain = false
      void refresh()
    }
  }
}

async function useCard() {
  const credential = cardInput.value.trim()
  if (!credential || loggingIn.value) return
  const activeGeneration = generation
  loggingIn.value = true
  loginError.value = ''
  try {
    await authenticateAdmin(credential)
    if (activeGeneration !== generation) return
    card.value = credential
    cardInput.value = ''
    try {
      startMqtt()
    } catch (reason) {
      mqttState.value = 'disconnected'
      mqttError.value = `MQTT: ${reason.message}`
    }
    void refresh()
  } catch (reason) {
    if (activeGeneration === generation) loginError.value = `Sign-in failed: ${reason.message}`
  } finally {
    loggingIn.value = false
  }
}

function logout(message = '') {
  generation++
  thresholdRequest++
  const previous = client
  client = undefined
  previous?.end(true)
  card.value = ''
  cardInput.value = ''
  users.value = []
  devices.value = []
  snapshots.value = []
  loaded.value = false
  error.value = ''
  loginError.value = message
  mqttError.value = ''
  mqttState.value = 'disconnected'
  mqttSubscribed.value = false
  serverState.value = 'unknown'
  heartbeat.value = null
  heartbeatAt.value = 0
  tab.value = 'administrative'
  resetUser()
  resetDevice()
  closeBudget()
  thresholdDevice.value = ''
  thresholdModule.value = ''
  thresholdLoading.value = false
  refreshAgain = false
}

async function action(operation) {
  const activeGeneration = generation
  try {
    if (!card.value) throw new Error('Enter an administrator card identifier first.')
    await operation()
    if (activeGeneration !== generation) return false
    error.value = ''
    await refresh()
    return activeGeneration === generation
  } catch (reason) {
    handleError(reason, activeGeneration)
    return false
  }
}

function resetUser() {
  userFormVersion++
  Object.assign(userForm, { id: '', name: '', cardIdentifier: '', isAdmin: false, isActive: true })
  showUserForm.value = false
}
function editUser(user) {
  resetUser()
  error.value = ''
  Object.assign(userForm, { id: user.userId, name: user.name, cardIdentifier: user.cardIdentifier,
    isAdmin: user.isAdmin, isActive: user.isActive })
  showUserForm.value = true
}
async function saveUser() {
  const activeVersion = userFormVersion
  const body = { name: userForm.name, cardIdentifier: userForm.cardIdentifier, isAdmin: userForm.isAdmin }
  if (userForm.id) body.isActive = userForm.isActive
  const saved = await action(() => request(card.value, userForm.id ? `/users/${encodeURIComponent(userForm.id)}` : '/users',
    { method: userForm.id ? 'PUT' : 'POST', body }))
  if (saved && activeVersion === userFormVersion) resetUser()
}
async function deleteUser(user) {
  if (window.confirm(`Delete user ${user.name}?`)) {
    await action(() => request(card.value, `/users/${encodeURIComponent(user.userId)}`, { method: 'DELETE' }))
  }
}
function openBudget(user) {
  budgetVersion++
  error.value = ''
  budgetUser.value = user.userId
  budget.value = user.capsuleBudget
}
function closeBudget() {
  budgetVersion++
  budgetUser.value = ''
}
async function saveBudget() {
  if (!budgetUser.value) {
    error.value = 'Select a user for the budget.'
    return
  }
  const activeVersion = budgetVersion
  const saved = await action(() => request(card.value, `/users/${encodeURIComponent(budgetUser.value)}/budget`,
    { method: 'PUT', body: { capsuleBudget: Number(budget.value) } }))
  if (saved && activeVersion === budgetVersion) closeBudget()
}
function resetDevice() {
  Object.assign(deviceForm, { id: '', deviceId: '', name: '' })
  showDeviceForm.value = false
  deviceTab.value = 'details'
  thresholdRequest++
  thresholdDevice.value = ''
  thresholdModule.value = ''
  thresholdLoading.value = false
}
function editDevice(device, initialTab = 'details') {
  resetDevice()
  error.value = ''
  Object.assign(deviceForm, { id: device.deviceId, deviceId: device.deviceId, name: device.name })
  thresholdDevice.value = device.deviceId
  deviceTab.value = initialTab
  showDeviceForm.value = true
}
async function saveDevice() {
  const activeVersion = thresholdRequest
  const body = deviceForm.id ? { name: deviceForm.name } : { deviceId: deviceForm.deviceId, name: deviceForm.name }
  const saved = await action(() => request(card.value, deviceForm.id ? devicePath(deviceForm.id) : '/devices',
    { method: deviceForm.id ? 'PUT' : 'POST', body }))
  if (saved && activeVersion === thresholdRequest) resetDevice()
}
async function deleteDevice(device) {
  if (window.confirm(`Delete device ${device.name}?`)) {
    await action(() => request(card.value, devicePath(device.deviceId), { method: 'DELETE' }))
  }
}

async function editThresholds(moduleId) {
  const activeGeneration = generation
  const deviceId = thresholdDevice.value
  const currentRequest = ++thresholdRequest
  thresholdModule.value = ''
  thresholdLoading.value = true
  try {
    const result = await request(card.value, moduleThresholdPath(deviceId, moduleId))
    if (activeGeneration !== generation || currentRequest !== thresholdRequest) return
    Object.assign(thresholdForm, result)
    thresholdModule.value = moduleId
    error.value = ''
  } catch (reason) {
    if (currentRequest === thresholdRequest) handleError(reason, activeGeneration)
  } finally {
    if (currentRequest === thresholdRequest) thresholdLoading.value = false
  }
}

async function saveThresholds() {
  const deviceId = thresholdDevice.value
  const moduleId = thresholdModule.value
  const activeRequest = thresholdRequest
  const saved = await action(() => request(card.value, moduleThresholdPath(deviceId, moduleId), {
    method: 'PUT',
    body: {
      lowStockThreshold: Number(thresholdForm.lowStockThreshold),
      sensorTolerance: Number(thresholdForm.sensorTolerance),
      verificationIntervalSeconds: Number(thresholdForm.verificationIntervalSeconds)
    }
  }))
  if (saved && activeRequest === thresholdRequest && thresholdDevice.value === deviceId && thresholdModule.value === moduleId) {
    thresholdModule.value = ''
  }
}

function startMqtt() {
  mqttState.value = 'connecting'
  const activeClient = connect(import.meta.env.VITE_MQTT_URL || 'ws://127.0.0.1:9001', { reconnectPeriod: 3000 })
  client = activeClient
  activeClient.on('connect', () => {
    if (client !== activeClient) return
    mqttState.value = 'connected'
    mqttSubscribed.value = false
    mqttError.value = ''
    activeClient.subscribe(Object.values(topics), { qos: 1 }, (err, grants) => {
      if (client !== activeClient) return
      if (err || !grants || grants.some(grant => grant.qos === 128)) {
        mqttError.value = `MQTT subscription failed: ${err?.message || 'permission denied'}`
        return
      }
      mqttSubscribed.value = true
      void refresh()
    })
  })
  activeClient.on('close', () => {
    if (client !== activeClient) return
    mqttState.value = 'disconnected'
    mqttSubscribed.value = false
    serverState.value = 'unknown'
    heartbeatAt.value = 0
  })
  activeClient.on('error', reason => {
    if (client === activeClient) mqttError.value = `MQTT: ${reason.message}`
  })
  activeClient.on('message', (topic, message) => {
    if (client !== activeClient) return
    try {
      const payload = JSON.parse(message.toString())
      if (topic === topics.status) {
        if (!['online', 'offline'].includes(payload.status)) throw new Error('invalid server status')
        serverState.value = payload.status
        if (payload.status === 'online') void refresh()
        else heartbeatAt.value = 0
      } else if (topic === topics.heartbeat) {
        if (!Number.isFinite(payload.uptimeSeconds) || !['up', 'down'].includes(payload.database)) {
          throw new Error('invalid heartbeat')
        }
        heartbeat.value = payload
        heartbeatAt.value = Date.now()
      } else if (topic === topics.changed) {
        if (typeof payload.deviceId !== 'string' || !payload.deviceId) throw new Error('invalid device notification')
        void refresh()
      }
    } catch (reason) {
      mqttError.value = `Invalid MQTT message on ${topic}: ${reason.message}`
    }
  })
}
onMounted(() => {
  clock = window.setInterval(() => { now.value = Date.now() }, 1000)
})
onUnmounted(() => {
  window.clearInterval(clock)
  logout()
})
</script>

<template>
  <main v-if="!card" class="login-page">
    <Card class="login-card">
      <template #content>
        <p class="login-brand">Capsule dispenser</p>
        <h1>Administrator sign in</h1>
        <p class="login-description">Enter your administrator card identifier to continue.</p>
        <Message v-if="loginError" severity="error" :closable="false" class="feedback" role="alert">{{ loginError }}</Message>
        <form class="login-form" @submit.prevent="useCard">
          <label for="admin-card">Card identifier</label>
          <InputText id="admin-card" v-model="cardInput" type="password" autocomplete="off" required autofocus />
          <Button type="submit" :label="loggingIn ? 'Signing in...' : 'Sign in'" :disabled="loggingIn" />
        </form>
      </template>
    </Card>
  </main>
  <div v-else class="app-shell">
    <header class="topbar">
      <strong class="brand">Capsule dispenser</strong>
      <div class="connection">
        <Tag :severity="mqttState === 'connected' ? 'success' : 'warn'" :value="`MQTT ${mqttState}`" rounded />
        <Tag :severity="serverState === 'online' ? 'success' : 'secondary'" :value="`Server ${serverState}`" rounded />
        <Button type="button" label="Sign out" severity="secondary" text size="small" @click="logout()" />
      </div>
    </header>

    <main>
      <div class="page-heading">
        <div><h1>Dashboard</h1><p class="subtitle">Manage users and devices, and monitor their status.</p></div>
        <Button type="button" label="Refresh" icon="pi pi-refresh" severity="secondary" outlined size="small" @click="refresh" />
      </div>

      <div class="overview-grid" aria-label="Overview">
        <Card class="metric-card">
          <template #content>
            <div class="metric-top">Devices</div>
            <strong>{{ loaded ? devices.length : '—' }}</strong>
          </template>
        </Card>
        <Card class="metric-card">
          <template #content>
            <div class="metric-top">Active warnings</div>
            <strong>{{ loaded ? activeWarnings : '—' }}</strong>
          </template>
        </Card>
        <Card class="metric-card">
          <template #content>
            <div class="metric-top">Users</div>
            <strong>{{ loaded ? users.length : '—' }}</strong>
          </template>
        </Card>
        <Card class="metric-card">
          <template #content>
            <div class="metric-top">Database</div>
            <strong class="metric-word">{{ heartbeatStale ? 'Unknown' : heartbeat?.database === 'up' ? 'Healthy' : 'Down' }}</strong>
          </template>
        </Card>
      </div>

      <Message v-if="error && !showUserForm && !showDeviceForm && !budgetUser" severity="error" :closable="false" class="feedback" role="alert">{{ error }}</Message>
      <Message v-if="mqttError" severity="error" :closable="false" class="feedback" role="alert">{{ mqttError }}</Message>

      <Tabs v-model:value="tab">
        <TabList aria-label="Dashboard sections">
          <Tab value="administrative">Administration</Tab>
          <Tab value="realtime">Real time</Tab>
        </TabList>
        <TabPanels>
          <TabPanel value="administrative">
            <div class="section-heading">
              <div><h2>Administration</h2><p>Manage users and devices.</p></div>
            </div>
            <div class="admin-grid">
              <Card class="content-card">
                <template #content>
                  <div class="card-heading"><h3>Users</h3><Button label="Add user" icon="pi pi-plus" size="small" outlined @click="resetUser(); error = ''; showUserForm = true" /></div>
                  <p v-if="!users.length" class="empty-text">No users found.</p>
                  <div v-for="user in users" :key="user.userId" class="list-item">
                    <div class="item-copy"><strong>{{ user.name }}</strong><p>{{ user.userId }}</p><div class="item-tags"><Tag :value="user.isAdmin ? 'Admin' : 'User'" severity="secondary" /><Tag :value="user.isActive ? 'Active' : 'Disabled'" :severity="user.isActive ? 'success' : 'warn'" /><span>{{ user.capsuleBudget }} capsules</span></div></div>
                    <div class="item-actions">
                      <Button label="Budget" text size="small" severity="secondary" :aria-label="`Set budget for ${user.name}`" @click="openBudget(user)" />
                      <Button label="Edit" text size="small" severity="secondary" :aria-label="`Edit ${user.name}`" @click="editUser(user)" />
                      <Button label="Delete" text size="small" severity="danger" :aria-label="`Delete ${user.name}`" @click="deleteUser(user)" />
                    </div>
                  </div>
                </template>
              </Card>

              <Card class="content-card">
                <template #content>
                  <div class="card-heading"><h3>Devices</h3><Button label="Add device" icon="pi pi-plus" size="small" outlined @click="resetDevice(); error = ''; showDeviceForm = true" /></div>
                  <p v-if="!devices.length" class="empty-text">No devices found.</p>
                  <div v-for="device in devices" :key="device.deviceId" class="device-entry">
                    <div class="list-item">
                      <div class="item-copy"><strong>{{ device.name }}</strong><p>{{ device.deviceId }}</p></div>
                      <div class="item-actions">
                        <Button label="Modules" text size="small" severity="secondary" :aria-label="`Configure modules for ${device.name}`" @click="editDevice(device, 'modules')" />
                        <Button label="Edit" text size="small" severity="secondary" :aria-label="`Edit ${device.name}`" @click="editDevice(device)" />
                        <Button label="Delete" text size="small" severity="danger" :aria-label="`Delete ${device.name}`" @click="deleteDevice(device)" />
                      </div>
                    </div>
                  </div>
                </template>
              </Card>
            </div>
          </TabPanel>

          <TabPanel value="realtime">
            <div class="section-heading">
              <div><h2>Device activity</h2><p>Current status, inventory and warnings.</p></div>
              <Tag :severity="heartbeatStale ? 'warn' : 'success'" :value="heartbeatStale ? 'Data may be stale' : 'Live updates on'" :icon="heartbeatStale ? 'pi pi-exclamation-triangle' : 'pi pi-circle-fill'" rounded />
            </div>
            <Card class="health-card">
              <template #content>
                <div class="health-title"><span class="section-icon"><i class="pi pi-heart"></i></span><div><h3>Server health</h3><p>Latest heartbeat from your server</p></div></div>
                <div v-if="heartbeat" class="health-stats">
                  <div><span>UPTIME</span><strong>{{ heartbeat.uptimeSeconds }}s</strong></div>
                  <div><span>REST PORT</span><strong>{{ heartbeat.restPort }}</strong></div>
                  <div><span>DATABASE</span><strong>{{ heartbeat.database }}</strong></div>
                  <div><span>DEVICES</span><strong>{{ heartbeat.deviceCount ?? 'unavailable' }}</strong></div>
                </div>
                <Message v-if="heartbeatStale" severity="warn" :closable="false">Heartbeat unavailable or stale. Device data may be out of date.</Message>
              </template>
            </Card>
            <Message v-if="loaded && !snapshots.length" severity="info" :closable="false">No device snapshots available.</Message>
            <div class="device-grid">
              <Card v-for="snapshot in snapshots" :key="snapshot.device.deviceId" class="content-card device-card">
                <template #content>
                  <div class="card-heading">
                    <div class="device-heading"><span class="avatar device-avatar"><i class="pi pi-server"></i></span><div><h3>{{ snapshot.device.name }}</h3><p>{{ snapshot.device.deviceId }}</p></div></div>
                    <Tag :value="snapshot.device.connection" :severity="!deviceStale(snapshot.device) && snapshot.device.connection === 'primary' ? 'success' : 'warn'" rounded />
                  </div>
                  <Message v-if="deviceStale(snapshot.device)" severity="warn" :closable="false">Device status is unknown or stale.</Message>
                  <div class="device-meta"><span>Service <strong>{{ snapshot.device.serviceState }}</strong></span><span>Fault <strong>{{ snapshot.device.fault || 'none' }}</strong></span><span>Last status <strong>{{ snapshot.device.lastStatus || 'never' }}</strong></span></div>
                  <div class="list-heading">MODULES <span>{{ snapshot.modules.length }}</span></div>
                  <p v-if="!snapshot.modules.length" class="empty-text">No modules registered.</p>
                  <div v-for="module in snapshot.modules" :key="module.moduleId" class="module-row">
                    <div><strong>{{ module.moduleId }}</strong><p>{{ module.flavorId }} · {{ module.state }} · Stock: {{ module.stockState }}</p><p>Observed: {{ module.weightObservedAt || 'never' }} · Fault: {{ module.fault || 'none' }}</p></div>
                    <span class="weight">{{ module.weightGrams ?? '—' }} <small>g</small></span>
                  </div>
                  <div class="list-heading">WARNINGS <span>{{ snapshot.warnings.length }}</span></div>
                  <p v-if="!snapshot.warnings.length" class="empty-text"><i class="pi pi-check-circle"></i> No warnings.</p>
                  <Message v-for="(warning, index) in snapshot.warnings" :key="index" :severity="warning.status === 'ACTIVE' ? 'warn' : 'secondary'" :closable="false" class="device-warning">
                    <strong>{{ warning.status }} · {{ warning.type }}</strong><br>{{ warning.message }}
                  </Message>
                </template>
              </Card>
            </div>
          </TabPanel>
        </TabPanels>
      </Tabs>
    </main>

    <Dialog v-model:visible="showUserForm" modal :draggable="false" class="edit-dialog"
      :header="userForm.id ? 'Edit user' : 'Add user'" @hide="resetUser">
      <Message v-if="error" severity="error" :closable="false" class="feedback" role="alert">{{ error }}</Message>
      <form @submit.prevent="saveUser">
        <div class="form-grid">
          <div class="field"><label for="user-name">Name</label><InputText id="user-name" v-model="userForm.name" placeholder="Full name" required /></div>
          <div class="field"><label for="user-card">Card identifier</label><InputText id="user-card" v-model="userForm.cardIdentifier" placeholder="Card identifier" required /></div>
        </div>
        <div class="checkboxes">
          <div class="check"><Checkbox v-model="userForm.isAdmin" input-id="user-admin" binary /><label for="user-admin">Administrator</label></div>
          <div v-if="userForm.id" class="check"><Checkbox v-model="userForm.isActive" input-id="user-active" binary /><label for="user-active">Active</label></div>
        </div>
        <div class="actions"><Button type="submit" label="Save" size="small" /><Button type="button" label="Cancel" severity="secondary" text size="small" @click="resetUser" /></div>
      </form>
    </Dialog>

    <Dialog :visible="!!budgetUser" modal :draggable="false" class="edit-dialog"
      :header="`Set budget for ${users.find(user => user.userId === budgetUser)?.name || budgetUser}`"
      @update:visible="visible => { if (!visible) closeBudget() }">
      <Message v-if="error" severity="error" :closable="false" class="feedback" role="alert">{{ error }}</Message>
      <form @submit.prevent="saveBudget">
        <div class="field"><label for="budget-value">Budget</label><InputText id="budget-value" v-model.number="budget" type="number" min="0" step="1" required /></div>
        <div class="actions"><Button type="submit" label="Save" size="small" /><Button type="button" label="Cancel" severity="secondary" text size="small" @click="closeBudget" /></div>
      </form>
    </Dialog>

    <Dialog v-model:visible="showDeviceForm" modal :draggable="false" class="edit-dialog"
      :header="deviceForm.id ? 'Edit device' : 'Add device'" @hide="resetDevice">
      <Message v-if="error" severity="error" :closable="false" class="feedback" role="alert">{{ error }}</Message>
      <Tabs v-model:value="deviceTab">
        <TabList aria-label="Device settings">
          <Tab value="details">Details</Tab>
          <Tab value="modules" :disabled="!deviceForm.id">Modules</Tab>
        </TabList>
        <TabPanels>
          <TabPanel value="details">
            <form @submit.prevent="saveDevice">
              <div class="form-grid">
                <div class="field"><label for="device-id">Device ID</label><InputText id="device-id" v-model="deviceForm.deviceId" placeholder="e.g. dispenser-01" :disabled="!!deviceForm.id" required /></div>
                <div class="field"><label for="device-name">Name</label><InputText id="device-name" v-model="deviceForm.name" placeholder="Device name" required /></div>
              </div>
              <p v-if="!deviceForm.id" class="dialog-note">Create the device before configuring its registered modules.</p>
              <div class="actions"><Button type="submit" label="Save" size="small" /><Button type="button" label="Cancel" severity="secondary" text size="small" @click="resetDevice" /></div>
            </form>
          </TabPanel>
          <TabPanel value="modules">
            <div class="module-settings">
              <p v-if="!selectedSnapshot">Device data is unavailable. Refresh and try again.</p>
              <p v-else-if="!selectedSnapshot.modules.length">No modules registered for this device.</p>
              <div v-for="module in selectedSnapshot?.modules || []" :key="module.moduleId" class="module-setting-row">
                <span>{{ module.moduleId }} <small>({{ module.flavorId }})</small></span>
                <Button label="Configure" text size="small" :aria-label="`Configure ${module.moduleId}`" :disabled="thresholdLoading" @click="editThresholds(module.moduleId)" />
              </div>
              <p v-if="thresholdLoading">Loading settings...</p>
              <form v-if="thresholdModule" class="editor" @submit.prevent="saveThresholds">
                <h4>Configure {{ thresholdModule }}</h4>
                <div class="slider-field">
                  <div class="field"><label for="low-stock">Low-stock threshold (capsules)</label><InputText id="low-stock" v-model.number="thresholdForm.lowStockThreshold" type="number" min="0" step="1" required /></div>
                  <Slider :model-value="Math.min(50, Math.max(1, Number(thresholdForm.lowStockThreshold) || 1))" :max="50"
                    aria-label="Low-stock threshold slider" @update:model-value="thresholdForm.lowStockThreshold = $event" />
                  <div class="preset-row" aria-label="Low-stock presets">
                    <span>Presets</span>
                    <Button v-for="value in [1, 3, 5]" :key="value" type="button" :label="String(value)" size="small" outlined
                      :aria-pressed="thresholdForm.lowStockThreshold === value" @click="thresholdForm.lowStockThreshold = value" />
                  </div>
                  <small>Slider range: 1 to 50 capsules. Enter a larger value above if needed.</small>
                </div>
                <div class="slider-field">
                  <div class="field"><label for="sensor-tolerance">Sensor tolerance (g)</label><InputText id="sensor-tolerance" v-model.number="thresholdForm.sensorTolerance" type="number" min="0" step="any" required /></div>
                  <Slider :model-value="Math.min(5, Math.max(0, Number(thresholdForm.sensorTolerance) || 0))" :max="5" :step="0.01"
                    aria-label="Sensor tolerance slider" @update:model-value="thresholdForm.sensorTolerance = $event" />
                  <div class="preset-row" aria-label="Sensor tolerance presets">
                    <span>Presets</span>
                    <Button v-for="value in [0, 0.5, 1, 2]" :key="value" type="button" :label="String(value)" size="small" outlined
                      :aria-pressed="thresholdForm.sensorTolerance === value" @click="thresholdForm.sensorTolerance = value" />
                  </div>
                  <small>Slider range: 0 to 5 g. Enter a larger or more precise value above if needed.</small>
                </div>
                <div class="field"><label for="verification-interval">Verification interval (seconds)</label><InputText id="verification-interval" v-model.number="thresholdForm.verificationIntervalSeconds" type="number" min="1" step="1" required /></div>
                <div class="actions"><Button type="submit" label="Save settings" size="small" /><Button type="button" label="Cancel" severity="secondary" text size="small" @click="thresholdModule = ''" /></div>
              </form>
            </div>
          </TabPanel>
        </TabPanels>
      </Tabs>
    </Dialog>
  </div>
</template>
