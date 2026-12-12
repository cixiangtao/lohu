import { useCallback, useMemo, useState } from 'react'
import {
  isModelId,
  modelReference,
  parseModelReference,
  type ModelCatalog,
  type Run,
  type RuntimeInfo,
  type Session,
} from '@lohu/protocol'
import { api } from './api'
import { updateStoredDraft, useStoredDraft } from './drafts'

interface Choice {
  model: string | null
  source?: 'preset' | 'remote' | 'manual'
  /** A pending change applies only until another turn starts. */
  run?: string
}

function readChoice(raw: string): Choice | undefined {
  if (!raw) return
  try {
    const item: unknown = JSON.parse(raw)
    if (!item || typeof item !== 'object' || !('model' in item)) return
    if (item.model !== null && !isModelId(item.model)) return
    const source = 'source' in item ? item.source : undefined
    const run = 'run' in item ? item.run : undefined
    return {
      model: item.model,
      source: source === 'preset' || source === 'remote' || source === 'manual' ? source : undefined,
      run: typeof run === 'string' ? run : undefined,
    }
  } catch {
    // A damaged browser preference must not hide the recorded model.
  }
}

function legacyDefault() {
  try {
    const saved = localStorage.getItem('hala.model')
    if (saved === '') return { model: null }
    if (isModelId(saved)) return { model: saved }
  } catch {
    // Browser storage may be disabled.
  }
}

function recordedModel(run?: Run) {
  if (!run) return
  if (run.profile === 'scripted') return null
  if (run.model) return run.model
  // Before model IDs were stored on runs, Work checkpoints and usage were the only structured sources.
  for (const event of run.events) {
    if ((event.kind === 'work-start' || event.kind === 'usage') && event.model) return event.model
  }
}

const sessionKey = (id: string) => 'lohu.sessionModel.' + id

export function useModelSelection(info: RuntimeInfo | undefined, id: string | null, session?: Session) {
  const [rawDefault, setDefault] = useStoredDraft('lohu.model.default')
  const [rawChoice, save] = useStoredDraft(sessionKey(id ?? ''))
  const [legacy] = useState(legacyDefault)
  const providers = useMemo(
    () => info?.modelProviders?.filter(({ hasApiKey, custom }) => hasApiKey || custom?.auth === 'none') ?? [],
    [info?.modelProviders],
  )
  const models = useMemo(
    () =>
      providers.flatMap((provider) =>
        provider.models.map((preset) => ({
          ...preset,
          id: modelReference(provider.id, preset.id),
          label: providers.length > 1 ? preset.label + ' · ' + provider.name : preset.label,
        })),
      ),
    [providers],
  )
  const [catalogs, setCatalogs] = useState(new Map<string, string[]>())
  const loadModels = useCallback(async (provider: string, signal: AbortSignal) => {
    const result = await api<ModelCatalog>(
      'models?provider=' + encodeURIComponent(provider),
      undefined,
      signal,
    )
    if (!signal.aborted && result.configured) setCatalogs((old) => new Map(old).set(provider, result.models))
    return result.models
  }, [])

  const fallback: Choice = readChoice(rawDefault) ?? legacy ?? { model: info?.model ?? null }
  const last = session?.runs.at(-1)
  const recorded = recordedModel(last)
  const pending = id ? readChoice(rawChoice) : undefined
  const choice: Choice =
    pending && (pending.run === last?.id || pending.model === recorded)
      ? pending
      : recorded !== undefined
        ? { model: recorded }
        : fallback
  const ref = parseModelReference(choice.model)
  const provider = providers.find((item) => item.id === ref?.provider)
  const canonical = ref ? modelReference(ref.provider, ref.model) : null
  const preset = models.find((item) => item.id === canonical)
  const missing =
    !!ref &&
    (!provider ||
      (choice.source !== 'manual' &&
        !preset &&
        (choice.source === 'preset' ||
          (provider.custom && !provider.remoteCatalog) ||
          (provider.remoteCatalog && catalogs.get(provider.id)?.includes(ref.model) === false))))
  // Embedded hosts can provide a model loop without exposing a configurable catalog.
  const unavailable = info?.modelProviders && missing ? ref?.model : undefined
  const model = provider && !unavailable ? canonical : null

  function select(next: string | null, manual = false) {
    const change: Choice = {
      model: next,
      source: !next
        ? undefined
        : manual
          ? 'manual'
          : models.some((item) => item.id === next)
            ? 'preset'
            : 'remote',
    }
    if (id) save(JSON.stringify({ ...change, run: last?.id }))
    else setDefault(JSON.stringify(change))
  }
  return {
    providers,
    models,
    model,
    preset,
    unavailable,
    select,
    loadModels,
    isDefault: fallback.model === choice.model,
    makeDefault: () => setDefault(JSON.stringify({ model: choice.model, source: choice.source })),
    rememberNewSession: (target: string) =>
      updateStoredDraft(sessionKey(target), JSON.stringify({ model: choice.model, source: choice.source })),
  }
}
