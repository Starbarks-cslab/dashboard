export function moduleCapsules(module) {
  const { weightGrams, unitWeight, sensorTolerance } = module
  if (!Number.isFinite(weightGrams) || weightGrams < 0 ||
      !Number.isFinite(unitWeight) || unitWeight <= 0 ||
      !Number.isFinite(sensorTolerance) || sensorTolerance < 0) return null
  const count = Math.floor(Math.max(0, weightGrams - sensorTolerance) / unitWeight)
  return Number.isSafeInteger(count) ? count : null
}

export function deviceCapsules(modules) {
  let count = 0
  let unknownModules = 0
  for (const module of modules) {
    const remaining = moduleCapsules(module)
    if (remaining === null) unknownModules++
    else count += remaining
  }
  return {
    count: unknownModules && unknownModules === modules.length ? null : count,
    unknownModules
  }
}
