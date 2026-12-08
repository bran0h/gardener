import env from '#start/env'

const ENDPOINT = 'https://my-api.plantnet.org/v2/identify/all'
const TIMEOUT_MS = 15_000

export type PlantNetCandidate = {
  /** Botanical name without the author, e.g. "Monstera deliciosa". */
  species: string
  genus: string | null
  family: string | null
  commonNames: string[]
  /** 0..1 */
  score: number
}

/**
 * Pl@ntNet (https://my.plantnet.org), a model trained only on plants: far
 * better at naming the species than a general language model. Free up to 500
 * identifications a day. Optional: without PLANTNET_API_KEY it is skipped.
 */
export class PlantNetService {
  static get enabled() {
    return !!env.get('PLANTNET_API_KEY')?.release()
  }

  /**
   * The likeliest species for a photo (a data: URL), best first. An empty list
   * means Pl@ntNet saw no plant. Throws when the service could not answer.
   */
  async identify(dataUrl: string, max = 5): Promise<PlantNetCandidate[]> {
    const key = env.get('PLANTNET_API_KEY')?.release()
    if (!key) throw new Error('PLANTNET_API_KEY is not set')

    const match = /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(dataUrl)
    if (!match) throw new Error('Pl@ntNet takes only JPEG or PNG')
    const form = new FormData()
    form.append(
      'images',
      new Blob([Buffer.from(match[2]!, 'base64')], { type: match[1] }),
      match[1] === 'image/png' ? 'photo.png' : 'photo.jpg'
    )
    form.append('organs', 'auto')

    const url = new URL(ENDPOINT)
    url.searchParams.set('api-key', key)
    url.searchParams.set('nb-results', String(max))
    url.searchParams.set('lang', 'en')

    const res = await fetch(url, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    // "Species not found": not a plant, or nothing it recognises.
    if (res.status === 404) return []
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`Pl@ntNet ${res.status}: ${detail.slice(0, 300)}`)
    }

    const data = (await res.json()) as {
      results?: {
        score?: number
        species?: {
          scientificNameWithoutAuthor?: string
          genus?: { scientificNameWithoutAuthor?: string }
          family?: { scientificNameWithoutAuthor?: string }
          commonNames?: string[]
        }
      }[]
    }
    return (data.results ?? [])
      .filter((r) => r.species?.scientificNameWithoutAuthor)
      .slice(0, max)
      .map((r) => ({
        species: r.species!.scientificNameWithoutAuthor!,
        genus: r.species!.genus?.scientificNameWithoutAuthor ?? null,
        family: r.species!.family?.scientificNameWithoutAuthor ?? null,
        commonNames: (r.species!.commonNames ?? []).slice(0, 3),
        score: Math.min(1, Math.max(0, Number(r.score) || 0)),
      }))
  }
}
