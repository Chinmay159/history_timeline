import type { TimelineResponse, HistoricalEvent } from './types'

export async function fetchTimeline(
  country1: string,
  country2: string,
): Promise<TimelineResponse> {
  const formData = new FormData()
  formData.append('country_1', country1)
  formData.append('country_2', country2)

  const response = await fetch('/generate_timeline', {
    method: 'POST',
    body: formData,
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(text || `Request failed (${response.status})`)
  }

  return response.json()
}

export async function blowupEvent(
  eventName: string,
): Promise<{ events: HistoricalEvent[] }> {
  const formData = new FormData()
  formData.append('event', eventName)

  const response = await fetch('/blowup_event', {
    method: 'POST',
    body: formData,
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(text || `Request failed (${response.status})`)
  }

  return response.json()
}
