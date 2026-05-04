import type { ToolFn, ToolResult } from './index.js'

// WMO Weather Interpretation Codes → human-readable description
const WMO_CODES: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Foggy', 48: 'Icy fog',
  51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Heavy drizzle',
  56: 'Light freezing drizzle', 57: 'Heavy freezing drizzle',
  61: 'Light rain', 63: 'Moderate rain', 65: 'Heavy rain',
  66: 'Light freezing rain', 67: 'Heavy freezing rain',
  71: 'Light snow', 73: 'Moderate snow', 75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Light showers', 81: 'Moderate showers', 82: 'Heavy showers',
  85: 'Light snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail', 99: 'Thunderstorm with heavy hail',
}

interface GeoResult {
  lat: number
  lon: number
  name: string
}

const geocodeCache = new Map<string, GeoResult>()

async function geocode(location: string): Promise<GeoResult | null> {
  const cached = geocodeCache.get(location)
  if (cached) return cached

  const url = new URL('https://geocoding-api.open-meteo.com/v1/search')
  url.searchParams.set('name', location)
  url.searchParams.set('count', '1')
  url.searchParams.set('language', 'en')
  url.searchParams.set('format', 'json')

  const res = await fetch(url)
  if (!res.ok) throw new Error(`Geocoding request failed: ${res.status}`)

  const data = await res.json() as { results?: Array<{ latitude: number; longitude: number; name: string }> }
  const first = data.results?.[0]
  if (!first) return null

  const result: GeoResult = { lat: first.latitude, lon: first.longitude, name: first.name }
  geocodeCache.set(location, result)
  return result
}

const weatherTool: ToolFn = async (ctx) => {
  const location = (ctx.config.location as string | undefined) ?? ctx.show.location
  if (!location) {
    console.warn('[weather tool] No location configured. Set show.location or pass location in tool config.')
    return {} as ToolResult
  }

  const geo = await geocode(location)
  if (!geo) {
    console.warn(`[weather tool] Could not geocode location: "${location}"`)
    return {} as ToolResult
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.searchParams.set('latitude', String(geo.lat))
  url.searchParams.set('longitude', String(geo.lon))
  url.searchParams.set('current', 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m')
  url.searchParams.set('wind_speed_unit', 'kmh')

  const res = await fetch(url)
  if (!res.ok) throw new Error(`Weather request failed: ${res.status}`)

  const data = await res.json() as {
    current: {
      temperature_2m: number
      relative_humidity_2m: number
      apparent_temperature: number
      weather_code: number
      wind_speed_10m: number
    }
  }

  const c = data.current
  const tempF = Math.round(c.temperature_2m * 9 / 5 + 32)
  const description = WMO_CODES[c.weather_code] ?? 'Unknown'

  return {
    'weather.location': geo.name,
    'weather.temperature': Math.round(c.temperature_2m),
    'weather.temperature_f': tempF,
    'weather.feels_like': Math.round(c.apparent_temperature),
    'weather.humidity': Math.round(c.relative_humidity_2m),
    'weather.wind_speed': Math.round(c.wind_speed_10m),
    'weather.description': description,
  }
}

export default weatherTool
