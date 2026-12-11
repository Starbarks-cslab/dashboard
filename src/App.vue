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
import { ApiError, authenticateAdmin, devicePath, flavorPath, modulePath, moduleThresholdPath, request } from './api'
import { eventCounts, eventTraffic } from './statistics'
import { topics } from './topics'
import { deviceActivity, eventPresentation } from './activity'
import { deviceCapsules, moduleCapsules } from './stock'

const cardInput = ref('')
const card = ref('')
const loginError = ref('')
const loggingIn = ref(false)
const tab = ref('administrative')
const users = ref([])
const devices = ref([])
const flavors = ref([])
const snapshots = ref([])
const stockSnapshots = computed(() => snapshots.value.map(snapshot => ({
  ...snapshot, stock: deviceCapsules(snapshot.modules)
})))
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
const deviceForm = reactive({ id: '', deviceId: '', name: '', deviceKey: '' })
const showUserForm = ref(false)
const showDeviceForm = ref(false)
const showFlavorForm = ref(false)
const flavorForm = reactive({ id: '', flavorId: '', name: '', isActive: true })
const moduleForm = reactive({ moduleId: '', flavorId: '', unitWeight: 10, lowStockThreshold: 5,
  sensorTolerance: 0.5, verificationIntervalSeconds: 60, retryLimit: 2 })
const moduleEditor = ref('')
const assignmentModule = ref('')
const assignmentFlavor = ref('')
const deviceTab = ref('details')
const budgetUser = ref('')
const budget = ref(0)
const thresholdDevice = ref('')
const thresholdModule = ref('')
const thresholdLoading = ref(false)
const thresholdForm = reactive({ lowStockThreshold: 0, sensorTolerance: 0, verificationIntervalSeconds: 1 })
const selectedSnapshot = computed(() => snapshots.value.find(snapshot => snapshot.device.deviceId === thresholdDevice.value))
const detailDevice = ref('')
const detailTab = ref('overview')
const detailEvents = ref([])
const warningHistory = ref([])
const detailLoading = ref(false)
const detailLoaded = ref(false)
const detailError = ref('')
const detailSnapshot = computed(() => stockSnapshots.value.find(snapshot => snapshot.device.deviceId === detailDevice.value))
const eventFilter = ref('all')
const activity = computed(() => deviceActivity(detailEvents.value, warningHistory.value))
const eventFilters = computed(() => [
  { value: 'all', label: 'All', count: activity.value.length },
  { value: 'success', label: 'Success', count: activity.value.filter(entry => entry.severity === 'success').length },
  { value: 'error', label: 'Errors', count: activity.value.filter(entry => entry.severity === 'error').length },
  { value: 'warn', label: 'Warnings', count: activity.value.filter(entry => entry.severity === 'warn').length }
])
const filteredActivity = computed(() => activity.value.filter(entry => eventFilter.value === 'all' || entry.severity === eventFilter.value))
const sortedWarningHistory = computed(() => [...warningHistory.value].sort((a, b) =>
  Date.parse(b.timestamp) - Date.parse(a.timestamp) || b.id - a.id))
const detailEventCounts = computed(() => eventCounts(detailEvents.value))
const trafficInterval = ref('minute')
const trafficIntervals = [
  { value: 'minute', label: 'Minute' }, { value: 'hour', label: 'Hour' }, { value: 'day', label: 'Day' }
]
const traffic = computed(() => eventTraffic(detailEvents.value, new Date(now.value), trafficInterval.value))
const trafficPeak = computed(() => Math.max(...traffic.value.map(day => day.count)))
let client
let clock
let refreshing = false
let refreshAgain = false
let generation = 0
let thresholdRequest = 0
let userFormVersion = 0
let budgetVersion = 0
let detailRequest = 0
let flavorFormVersion = 0

function warningCount(snapshot, status = 'ACTIVE') {
  return snapshot.warnings.filter(warning => warning.status === status).length
}

function closeDetails() {
  detailRequest++
  detailDevice.value = ''
  detailEvents.value = []
  warningHistory.value = []
  detailLoading.value = false
  detailLoaded.value = false
  detailError.value = ''
  eventFilter.value = 'all'
  trafficInterval.value = 'minute'
}

function trafficLabel(timestamp) {
  return trafficInterval.value === 'day' ? timestamp.slice(0, 10) : timestamp.slice(0, 16).replace('T', ' ')
}

function displayTime(timestamp) {
  if (!timestamp) return 'Never observed'
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime()) ? timestamp || 'Never observed' : date.toLocaleString()
}

function moduleSeverity(module) {
  if (module.fault && module.fault !== 'none') return 'danger'
  if (module.stockState === 'unknown' || module.state === 'unknown') return 'secondary'
  return module.stockState === 'confirmed' ? 'success' : 'warn'
}

function openDetails(deviceId, initialTab = 'overview') {
  closeDetails()
  detailDevice.value = deviceId
  detailTab.value = initialTab
  void loadDeviceHistory(deviceId)
}

async function loadDeviceHistory(deviceId) {
  const activeGeneration = generation
  const currentRequest = ++detailRequest
  detailLoading.value = true
  detailError.value = ''
  try {
    const [events, warnings] = await Promise.all([
      request(card.value, `${devicePath(deviceId)}/events`),
      request(card.value, `${devicePath(deviceId)}/warning-history`)
    ])
    if (activeGeneration !== generation || currentRequest !== detailRequest) return
    detailEvents.value = events.items
    warningHistory.value = warnings.items
    detailLoaded.value = true
  } catch (reason) {
    if (activeGeneration !== generation || currentRequest !== detailRequest) return
    if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
      handleError(reason, activeGeneration)
    } else {
      detailError.value = `History could not be loaded: ${reason.message}`
    }
  } finally {
    if (currentRequest === detailRequest) detailLoading.value = false
  }
}

function handleError(reason, activeGeneration) {
  if (activeGeneration !== generation) return
  if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
    logout('Your administrator access is no longer valid. Sign in again.')
  } else {
    const message = reason.message
    if (message.includes('flavor_has_stock_or_uncertain_inventory')) {
      error.value = 'A flavor cannot be deactivated while a module has stock or uncertain inventory.'
    } else if (message.includes('flavor_not_active')) {
      error.value = 'Select an existing active flavor.'
    } else {
      error.value = message
    }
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
    const [userData, deviceData, flavorData] = await Promise.all([
      request(credential, '/users'), request(credential, '/devices'), request(credential, '/flavors')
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
    flavors.value = flavorData.items
    snapshots.value = nextSnapshots
    loaded.value = true
    error.value = ''
    if (detailDevice.value) void loadDeviceHistory(detailDevice.value)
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
  flavors.value = []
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
  resetFlavor()
  closeBudget()
  closeDetails()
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
  Object.assign(deviceForm, { id: '', deviceId: '', name: '', deviceKey: '' })
  showDeviceForm.value = false
  deviceTab.value = 'details'
  thresholdRequest++
  thresholdDevice.value = ''
  thresholdModule.value = ''
  thresholdLoading.value = false
  moduleEditor.value = ''
}
function resetFlavor() {
  flavorFormVersion++
  Object.assign(flavorForm, { id: '', flavorId: '', name: '', isActive: true })
  showFlavorForm.value = false
}
function editFlavor(flavor) {
  resetFlavor()
  error.value = ''
  Object.assign(flavorForm, { id: flavor.flavorId, ...flavor })
  showFlavorForm.value = true
}
async function saveFlavor() {
  const version = flavorFormVersion
  const body = flavorForm.id
    ? { name: flavorForm.name, isActive: flavorForm.isActive }
    : { flavorId: flavorForm.flavorId, name: flavorForm.name }
  const saved = await action(() => request(card.value, flavorForm.id ? flavorPath(flavorForm.id) : '/flavors',
    { method: flavorForm.id ? 'PUT' : 'POST', body }))
  if (saved && version === flavorFormVersion) resetFlavor()
}
function addModule() {
  thresholdRequest++
  thresholdModule.value = ''
  thresholdLoading.value = false
  Object.assign(moduleForm, { moduleId: '', flavorId: '', unitWeight: 10, lowStockThreshold: 5,
    sensorTolerance: 0.5, verificationIntervalSeconds: 60, retryLimit: 2 })
  moduleEditor.value = 'create'
  error.value = ''
}
function assignFlavor(module) {
  thresholdRequest++
  thresholdModule.value = ''
  thresholdLoading.value = false
  moduleEditor.value = 'assign'
  assignmentModule.value = module.moduleId
  assignmentFlavor.value = module.flavorId
  error.value = ''
}
async function saveModule() {
  const deviceId = thresholdDevice.value
  const version = thresholdRequest
  const body = { ...moduleForm }
  const saved = await action(() => request(card.value, `${devicePath(deviceId)}/modules`, { method: 'POST', body }))
  if (saved && version === thresholdRequest) moduleEditor.value = ''
}
async function saveAssignment() {
  const deviceId = thresholdDevice.value
  const moduleId = assignmentModule.value
  const version = thresholdRequest
  const saved = await action(() => request(card.value, `${modulePath(deviceId, moduleId)}/flavor`,
    { method: 'PUT', body: { flavorId: assignmentFlavor.value } }))
  if (saved && version === thresholdRequest) moduleEditor.value = ''
}
function editDevice(device, initialTab = 'details') {
  resetDevice()
  error.value = ''
  Object.assign(deviceForm, { id: device.deviceId, deviceId: device.deviceId, name: device.name, deviceKey: '' })
  thresholdDevice.value = device.deviceId
  deviceTab.value = initialTab
  showDeviceForm.value = true
}
async function saveDevice() {
  const activeVersion = thresholdRequest
  const body = deviceForm.id
    ? { name: deviceForm.name, ...(deviceForm.deviceKey ? { deviceKey: deviceForm.deviceKey } : {}) }
    : { deviceId: deviceForm.deviceId, name: deviceForm.name, deviceKey: deviceForm.deviceKey }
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
  moduleEditor.value = ''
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
            <div class="metric-top"><span>Devices</span><span class="metric-icon" aria-hidden="true"><i class="pi pi-server"></i></span></div>
            <strong>{{ loaded ? devices.length : '—' }}</strong>
          </template>
        </Card>
        <Card class="metric-card">
          <template #content>
            <div class="metric-top"><span>Active warnings</span><span class="metric-icon" aria-hidden="true"><i class="pi pi-exclamation-triangle"></i></span></div>
            <strong>{{ loaded ? activeWarnings : '—' }}</strong>
          </template>
        </Card>
        <Card class="metric-card">
          <template #content>
            <div class="metric-top"><span>Users</span><span class="metric-icon" aria-hidden="true"><i class="pi pi-users"></i></span></div>
            <strong>{{ loaded ? users.length : '—' }}</strong>
          </template>
        </Card>
        <Card class="metric-card">
          <template #content>
            <div class="metric-top"><span>Database</span><span class="metric-icon" aria-hidden="true"><i class="pi pi-database"></i></span></div>
            <strong class="metric-word">{{ heartbeatStale ? 'Unknown' : heartbeat?.database === 'up' ? 'Healthy' : 'Down' }}</strong>
          </template>
        </Card>
      </div>

      <Message v-if="error && !showUserForm && !showDeviceForm && !showFlavorForm && !budgetUser" severity="error" :closable="false" class="feedback" role="alert">{{ error }}</Message>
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
              <Card class="content-card">
                <template #content>
                  <div class="card-heading"><h3>Flavors</h3><Button label="Add flavor" icon="pi pi-plus" size="small" outlined @click="resetFlavor(); error = ''; showFlavorForm = true" /></div>
                  <p v-if="!flavors.length" class="empty-text">No flavors found.</p>
                  <div v-for="flavor in flavors" :key="flavor.flavorId" class="list-item">
                    <div class="item-copy"><strong>{{ flavor.name }}</strong><p>{{ flavor.flavorId }}</p><div class="item-tags"><Tag :value="flavor.isActive ? 'Active' : 'Disabled'" :severity="flavor.isActive ? 'success' : 'warn'" /></div></div>
                    <div class="item-actions"><Button label="Edit" text size="small" severity="secondary" :aria-label="`Edit flavor ${flavor.name}`" @click="editFlavor(flavor)" /></div>
                  </div>
                </template>
              </Card>
            </div>
          </TabPanel>

          <TabPanel value="realtime">
            <div class="section-heading">
              <div><h2>Device activity</h2><p>Current status and device details.</p></div>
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
              <Card v-for="snapshot in stockSnapshots" :key="snapshot.device.deviceId" class="content-card device-card">
                <template #content>
                  <div class="card-heading">
                    <div class="device-heading"><span class="avatar device-avatar"><i class="pi pi-server"></i></span><div><h3><button class="device-link" type="button" @click="openDetails(snapshot.device.deviceId)">{{ snapshot.device.name }}</button></h3><p>{{ snapshot.device.deviceId }}</p></div></div>
                    <Tag :value="snapshot.device.connection" :severity="!deviceStale(snapshot.device) && snapshot.device.connection === 'primary' ? 'success' : 'warn'" rounded />
                  </div>
                  <Message v-if="deviceStale(snapshot.device)" severity="warn" :closable="false">Device status is unknown or stale.</Message>
                  <div class="device-stock">
                    <i class="pi pi-box" aria-hidden="true"></i>
                    <div><span><strong>{{ snapshot.stock.count ?? 'Unknown' }}</strong> capsules remaining</span>
                      <small v-if="snapshot.stock.unknownModules">{{ snapshot.stock.unknownModules }}/{{ snapshot.modules.length }} modules unknown<template v-if="snapshot.stock.count != null"> · Partial total</template></small>
                    </div>
                  </div>
                  <div class="device-meta"><span>Service <strong>{{ snapshot.device.serviceState }}</strong></span><span>Fault <strong>{{ snapshot.device.fault || 'none' }}</strong></span><span>Last status <strong>{{ snapshot.device.lastStatus || 'never' }}</strong></span></div>
                  <div class="device-actions">
                    <span>{{ snapshot.modules.length }} modules</span>
                    <Button type="button" text size="small" :severity="warningCount(snapshot) ? 'warn' : 'secondary'"
                      :label="`${warningCount(snapshot)} active warnings`" :aria-label="`View warnings for ${snapshot.device.name}`"
                      @click="openDetails(snapshot.device.deviceId, 'warnings')" />
                    <Button type="button" text size="small" label="Details" :aria-label="`View details for ${snapshot.device.name}`"
                      @click="openDetails(snapshot.device.deviceId)" />
                  </div>
                </template>
              </Card>
            </div>
          </TabPanel>
        </TabPanels>
      </Tabs>
    </main>

    <Dialog :visible="!!detailDevice" modal :draggable="false" class="detail-dialog"
      :header="detailSnapshot ? detailSnapshot.device.name : 'Device details'"
      @update:visible="visible => { if (!visible) closeDetails() }">
      <Message v-if="detailError" severity="error" :closable="false" role="alert" class="feedback">{{ detailError }}</Message>
      <p v-if="detailLoading" class="dialog-note" role="status">Loading device history...</p>
      <p v-if="!detailSnapshot" class="dialog-note">Device data is unavailable. Refresh and try again.</p>
      <Tabs v-else v-model:value="detailTab">
        <TabList aria-label="Device details">
          <Tab value="overview">Overview</Tab>
          <Tab value="warnings">Warnings ({{ warningCount(detailSnapshot) }})</Tab>
          <Tab value="events">Events</Tab>
          <Tab value="statistics">Statistics</Tab>
        </TabList>
        <TabPanels>
          <TabPanel value="overview">
            <div class="device-summary">
              <span class="section-icon" aria-hidden="true"><i class="pi pi-server"></i></span>
              <div class="item-copy"><strong>{{ detailSnapshot.device.deviceId }}</strong><p :title="detailSnapshot.device.lastStatus">Last report: {{ displayTime(detailSnapshot.device.lastStatus) }}</p></div>
              <Tag :value="detailSnapshot.device.serviceState" severity="secondary" />
              <Tag :value="deviceStale(detailSnapshot.device) ? 'Stale data' : detailSnapshot.device.connection" :severity="!deviceStale(detailSnapshot.device) && detailSnapshot.device.connection === 'primary' ? 'success' : 'warn'" />
            </div>
            <p v-if="deviceStale(detailSnapshot.device)" class="status-notice"><i class="pi pi-exclamation-triangle" aria-hidden="true"></i> Status is unknown or stale. Readings below are last-known values, not live measurements.</p>
            <p v-if="detailSnapshot.device.fault && detailSnapshot.device.fault !== 'none'" class="status-notice fault-notice"><i class="pi pi-times-circle" aria-hidden="true"></i> Device fault: {{ detailSnapshot.device.fault }}</p>
            <h4 class="detail-heading">Modules ({{ detailSnapshot.modules.length }})</h4>
            <p v-if="!detailSnapshot.modules.length" class="empty-text">No modules registered.</p>
            <div class="module-deck">
              <article v-for="(module, index) in detailSnapshot.modules" :key="module.moduleId" class="module-visual">
                <div class="module-bay" aria-hidden="true"><span>{{ String(index + 1).padStart(2, '0') }}</span><i class="pi pi-box"></i></div>
                <div class="module-copy">
                  <div class="module-title"><h3>{{ module.flavorId || 'Unassigned flavor' }}</h3><Tag :value="`Stock ${module.stockState}`" :severity="moduleSeverity(module)" /></div>
                  <p class="module-id">{{ module.moduleId }}</p>
                  <div class="module-reading">
                    <strong>{{ Number.isFinite(module.weightGrams) ? module.weightGrams.toFixed(1) : 'Unknown' }}<small v-if="Number.isFinite(module.weightGrams)">g</small></strong>
                    <span>{{ moduleCapsules(module) ?? 'Unknown' }} capsules</span>
                  </div>

                  <div class="module-state"><span>State <strong>{{ module.state }}</strong></span><span>Fault <strong>{{ module.fault || 'none' }}</strong></span></div>
                  <p class="module-observed" :title="module.weightObservedAt">Weight observed: {{ displayTime(module.weightObservedAt) }}</p>
                </div>
                <div class="module-configuration">
                  <h4>Settings &amp; observations</h4>
                  <div class="detail-grid">
                    <div><span>Last status</span><strong>{{ displayTime(module.lastStatus) }}</strong></div>
                    <div><span>Unit weight</span><strong>{{ module.unitWeight }} g</strong></div>
                    <div><span>Low-stock threshold</span><strong>{{ module.lowStockThreshold }} capsules</strong></div>
                    <div><span>Sensor tolerance</span><strong>{{ module.sensorTolerance }} g</strong></div>
                    <div><span>Verification interval</span><strong>{{ module.verificationIntervalSeconds }} s</strong></div>
                    <div><span>Retry limit</span><strong>{{ module.retryLimit }}</strong></div>
                  </div>
                </div>
              </article>
            </div>
          </TabPanel>
          <TabPanel value="warnings">
            <h4 class="detail-heading">Current warning records <span class="heading-count">{{ detailSnapshot.warnings.length }}</span></h4>
            <p v-if="!detailSnapshot.warnings.length" class="empty-text">No warning records.</p>
            <div v-for="(warning, index) in detailSnapshot.warnings" :key="index" class="warning-record">
              <i :class="warning.status === 'ACTIVE' ? 'pi pi-exclamation-triangle' : 'pi pi-check-circle'" aria-hidden="true"></i>
              <div class="item-copy"><strong>{{ warning.type }}</strong><p>{{ warning.message }}</p><p>{{ warning.moduleId || 'Device' }}</p></div>
              <Tag :value="warning.status" :severity="warning.status === 'ACTIVE' ? 'warn' : 'secondary'" />
            </div>
            <h4 class="detail-heading">Warning history</h4>
            <p class="dialog-note">Only transitions recorded since this feature was installed are available; earlier transitions cannot be reconstructed.</p>
            <p v-if="detailLoaded && !warningHistory.length" class="empty-text">No recorded transitions.</p>
            <div v-for="entry in sortedWarningHistory" :key="entry.id" class="warning-record">
              <i :class="entry.status.toUpperCase() === 'ACTIVE' ? 'pi pi-exclamation-triangle' : 'pi pi-check-circle'" aria-hidden="true"></i>
              <div class="item-copy"><strong>{{ entry.type }}</strong><p>{{ entry.message }}</p>
                <p>{{ entry.moduleId || 'Device' }} · <time :datetime="entry.timestamp" :title="entry.timestamp">{{ displayTime(entry.timestamp) }}</time></p></div>
              <Tag :value="entry.status.toUpperCase()" :severity="entry.status.toUpperCase() === 'ACTIVE' ? 'warn' : 'secondary'" />
            </div>
          </TabPanel>
          <TabPanel value="events" class="events-panel">
            <div class="activity-toolbar">
              <div><h4>Event history</h4><p class="dialog-note">Operations and recorded warning transitions · newest first</p></div>
              <div class="event-filters" role="group" aria-label="Filter events">
                <Button v-for="filter in eventFilters" :key="filter.value" :label="`${filter.label} (${filter.count})`"
                  size="small" :outlined="eventFilter !== filter.value" severity="secondary"
                  :aria-pressed="eventFilter === filter.value" @click="eventFilter = filter.value" />
              </div>
            </div>
            <div class="activity-list" tabindex="0" role="region" aria-label="Event history">
              <p v-if="detailLoaded && !filteredActivity.length" class="empty-text">{{ activity.length ? 'No events match this filter.' : 'No recorded events or warning transitions.' }}</p>
              <article v-for="event in filteredActivity" :key="event.key" class="activity-entry" :class="`activity-${event.severity}`">
                <span class="activity-icon" aria-hidden="true"><i :class="event.icon"></i></span>
                <div class="activity-copy">
                  <div class="activity-heading"><strong>{{ event.label }}</strong><Tag :value="event.severity === 'warn' ? 'Warning' : event.severity === 'error' ? 'Error' : event.severity === 'success' ? 'Success' : 'Info'" :severity="event.severity === 'error' ? 'danger' : event.severity" /></div>
                  <p class="activity-meta"><span>{{ event.source }}</span><time :datetime="event.timestamp" :title="event.timestamp">{{ displayTime(event.timestamp) }}</time><span>{{ event.moduleId || 'Device' }}</span><span v-if="event.flavorId">{{ event.flavorId }}</span></p>
                  <p v-if="event.message">{{ event.message }}</p>
                  <p v-if="event.fault && event.fault !== 'none'" class="event-fault">Fault: {{ event.fault }}</p>
                  <details v-if="event.eventId" class="event-metadata"><summary>Event details</summary>
                    <p>Quantity: {{ event.quantity }}<template v-if="event.userId"> · User: {{ event.userId }}</template></p>
                    <p>Event ID: {{ event.eventId }}</p>
                  </details>
                </div>
              </article>
            </div>
          </TabPanel>
          <TabPanel value="statistics">
            <div class="detail-grid">
              <div><span>Active warnings</span><strong>{{ warningCount(detailSnapshot) }}</strong></div>
              <div><span>Resolved warning records</span><strong>{{ warningCount(detailSnapshot, 'RESOLVED') }}</strong></div>
              <div v-if="detailLoaded"><span>Recorded events</span><strong>{{ detailEvents.length }}</strong></div>
            </div>
            <template v-if="detailLoaded">
              <h4 class="detail-heading">Events by type · all time</h4>
              <p v-if="!detailEventCounts.length" class="empty-text">No recorded events.</p>
              <div v-for="[kind, count] in detailEventCounts" :key="kind" class="stat-row"><span><i :class="eventPresentation(kind).icon" aria-hidden="true"></i> {{ eventPresentation(kind).label }}</span><strong>{{ count }}</strong></div>
              <div class="traffic-heading">
                <h4>Event traffic</h4>
                <div class="event-filters" role="group" aria-label="Traffic interval">
                  <Button v-for="interval in trafficIntervals" :key="interval.value" :label="interval.label" size="small"
                    severity="secondary" :outlined="trafficInterval !== interval.value" :aria-pressed="trafficInterval === interval.value"
                    @click="trafficInterval = interval.value" />
                </div>
              </div>
              <p class="dialog-note">Last 30 UTC {{ trafficInterval }}s · one {{ trafficInterval }} per bar · peak: {{ trafficPeak }} events.</p>
              <div class="traffic-chart" role="img" :aria-label="`Event counts per ${trafficInterval} from ${trafficLabel(traffic[0].timestamp)} to ${trafficLabel(traffic[traffic.length - 1].timestamp)} (UTC); peak: ${trafficPeak} events`">
                <div v-for="bucket in traffic" :key="bucket.timestamp" class="traffic-column" :title="`${trafficLabel(bucket.timestamp)} UTC: ${bucket.count} events per ${trafficInterval}`">
                  <div class="traffic-bar" :style="{ height: `${bucket.count / Math.max(1, trafficPeak) * 100}%` }"></div>
                </div>
              </div>
              <div class="traffic-labels"><span>{{ trafficLabel(traffic[0].timestamp) }}</span><span>{{ trafficLabel(traffic[traffic.length - 1].timestamp) }}</span></div>
            </template>
          </TabPanel>
        </TabPanels>
      </Tabs>
    </Dialog>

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

    <Dialog v-model:visible="showFlavorForm" modal :draggable="false" class="edit-dialog"
      :header="flavorForm.id ? 'Edit flavor' : 'Add flavor'" @hide="resetFlavor">
      <Message v-if="error" severity="error" :closable="false" class="feedback" role="alert">{{ error }}</Message>
      <form @submit.prevent="saveFlavor">
        <div class="form-grid">
          <div class="field"><label for="flavor-id">Flavor ID</label><InputText id="flavor-id" v-model="flavorForm.flavorId" :disabled="!!flavorForm.id" required /></div>
          <div class="field"><label for="flavor-name">Name</label><InputText id="flavor-name" v-model="flavorForm.name" required /></div>
        </div>
        <div v-if="flavorForm.id" class="checkboxes"><div class="check"><Checkbox v-model="flavorForm.isActive" input-id="flavor-active" binary /><label for="flavor-active">Active</label></div></div>
        <div class="actions"><Button type="submit" label="Save" size="small" /><Button type="button" label="Cancel" severity="secondary" text size="small" @click="resetFlavor" /></div>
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
                <div class="field"><label for="device-key">{{ deviceForm.id ? 'Rotate machine key (optional)' : 'Machine key' }}</label><InputText id="device-key" v-model="deviceForm.deviceKey" type="password" minlength="32" maxlength="256" :required="!deviceForm.id" autocomplete="new-password" /></div>
              </div>
              <p class="dialog-note">Use a 32-256 character key. Save it in the machine configuration; it is not shown again.</p>
              <p v-if="!deviceForm.id" class="dialog-note">Create the device before configuring its registered modules.</p>
              <div class="actions"><Button type="submit" label="Save" size="small" /><Button type="button" label="Cancel" severity="secondary" text size="small" @click="resetDevice" /></div>
            </form>
          </TabPanel>
          <TabPanel value="modules">
            <div class="module-settings">
              <Button label="Add module" icon="pi pi-plus" size="small" outlined :disabled="!selectedSnapshot" @click="addModule" />
              <p v-if="!selectedSnapshot">Device data is unavailable. Refresh and try again.</p>
              <p v-else-if="!selectedSnapshot.modules.length">No modules registered for this device.</p>
              <div v-for="module in selectedSnapshot?.modules || []" :key="module.moduleId" class="module-setting-row">
                <span>{{ module.moduleId }} <small>({{ module.flavorId }})</small></span>
                <div class="item-actions">
                  <Button label="Assign flavor" text size="small" :aria-label="`Assign flavor to ${module.moduleId}`" @click="assignFlavor(module)" />
                  <Button label="Configure" text size="small" :aria-label="`Configure ${module.moduleId}`" :disabled="thresholdLoading" @click="editThresholds(module.moduleId)" />
                </div>
              </div>
              <form v-if="moduleEditor === 'create'" class="editor" @submit.prevent="saveModule">
                <h4>Add module</h4>
                <div class="form-grid">
                  <div class="field"><label for="module-id">Module ID</label><InputText id="module-id" v-model="moduleForm.moduleId" required /></div>
                  <div class="field"><label for="module-flavor">Flavor</label><select id="module-flavor" v-model="moduleForm.flavorId" required><option value="" disabled>Select a flavor</option><option v-for="flavor in flavors.filter(f => f.isActive)" :key="flavor.flavorId" :value="flavor.flavorId">{{ flavor.name }} ({{ flavor.flavorId }})</option></select></div>
                  <div class="field"><label for="module-weight">Unit weight (g, greater than 0)</label><InputText id="module-weight" v-model.number="moduleForm.unitWeight" type="number" min="0" step="any" required /></div>
                  <div class="field"><label for="module-low">Low-stock threshold (capsules)</label><InputText id="module-low" v-model.number="moduleForm.lowStockThreshold" type="number" min="0" step="1" required /></div>
                  <div class="field"><label for="module-tolerance">Sensor tolerance (g)</label><InputText id="module-tolerance" v-model.number="moduleForm.sensorTolerance" type="number" min="0" step="any" required /></div>
                  <div class="field"><label for="module-interval">Verification interval (seconds)</label><InputText id="module-interval" v-model.number="moduleForm.verificationIntervalSeconds" type="number" min="1" step="1" required /></div>
                  <div class="field"><label for="module-retries">Retry limit</label><InputText id="module-retries" v-model.number="moduleForm.retryLimit" type="number" min="0" step="1" required /></div>
                </div>
                <p v-if="!flavors.some(f => f.isActive)" class="dialog-note">Create an active flavor first.</p>
                <div class="actions"><Button type="submit" label="Create module" size="small" /><Button type="button" label="Cancel" severity="secondary" text size="small" @click="moduleEditor = ''" /></div>
              </form>
              <form v-if="moduleEditor === 'assign'" class="editor" @submit.prevent="saveAssignment">
                <h4>Assign flavor to {{ assignmentModule }}</h4>
                <div class="field"><label for="assignment-flavor">Flavor</label><select id="assignment-flavor" v-model="assignmentFlavor" required><option value="" disabled>Select a flavor</option><option v-for="flavor in flavors.filter(f => f.isActive)" :key="flavor.flavorId" :value="flavor.flavorId">{{ flavor.name }} ({{ flavor.flavorId }})</option></select></div>
                <p class="dialog-note">Stock becomes uncertain until a new reading arrives.</p>
                <div class="actions"><Button type="submit" label="Save assignment" size="small" /><Button type="button" label="Cancel" severity="secondary" text size="small" @click="moduleEditor = ''" /></div>
              </form>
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
