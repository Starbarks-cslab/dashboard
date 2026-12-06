export function eventPresentation(kind) {
  switch (kind) {
    case 'dispenseSucceeded': return { label: 'Dispense succeeded', severity: 'success', icon: 'pi pi-check-circle' }
    case 'dispenseFailed': return { label: 'Dispense failed', severity: 'error', icon: 'pi pi-times-circle' }
    case 'refillConfirmed': return { label: 'Refill confirmed', severity: 'success', icon: 'pi pi-check-circle' }
    case 'faultRaised': return { label: 'Fault raised', severity: 'error', icon: 'pi pi-times-circle' }
    case 'faultCleared': return { label: 'Fault cleared', severity: 'success', icon: 'pi pi-check-circle' }
    default: return { label: kind, severity: 'info', icon: 'pi pi-info-circle' }
  }
}

export function deviceActivity(events, warnings) {
  return [
    ...events.map(event => ({
      ...event, ...eventPresentation(event.kind), key: `event-${event.eventId}`, source: 'Operation'
    })),
    ...warnings.map(warning => {
      const active = warning.status.toUpperCase() === 'ACTIVE'
      const resolved = warning.status.toUpperCase() === 'RESOLVED'
      return {
        ...warning,
        key: `warning-${warning.id}`,
        source: 'Warning transition',
        label: `${warning.type} · ${warning.status.toLowerCase()}`,
        severity: active ? 'warn' : resolved ? 'success' : 'info',
        icon: active ? 'pi pi-exclamation-triangle' : resolved ? 'pi pi-check-circle' : 'pi pi-info-circle'
      }
    })
  ].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp) || b.key.localeCompare(a.key))
}
