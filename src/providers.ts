import catalog from '../providers.json'

export const kinds = ['chat', 'listen', 'speak'] as const
export type Kind = (typeof kinds)[number]
export const kindNames = { chat: '对话与出题', listen: '语音识别', speak: '英文朗读' }
export type ProviderID = keyof typeof catalog
export type Endpoint = { provider: ProviderID; base: string }
export type Route = Endpoint & { model: string; voice: string }
export type KeyUpdate = Endpoint & { value: string; remember: boolean }
export type Routes = Record<Kind, Route>
export type Services = {
  version: string
  routes: Routes
  missing: Kind[]
  saved: Endpoint[]
  session: Endpoint[]
}
type Provider = Partial<Record<Kind, string>> & {
  name: string
  base: string
  voice?: string
  voices?: string[]
}
export const providers: Record<ProviderID, Provider> = catalog
export const providerNames = Object.keys(providers) as ProviderID[]

export function routeFor(kind: Kind, provider: ProviderID): Route {
  const preset = providers[provider]
  return {
    provider,
    base: preset.base,
    model: provider === 'local' ? '' : (preset[kind] ?? ''),
    voice: kind === 'speak' ? (preset.voice ?? '') : '',
  }
}
export function endpoint(route: Endpoint): Endpoint {
  return { provider: route.provider, base: route.base.trim().replace(/\/+$/, '') }
}
export const account = (route: Endpoint) => {
  const { provider, base } = endpoint(route)
  return provider + '@' + base
}
export function external(services: Services | undefined, kind: Kind) {
  return !!services && services.routes[kind].provider !== 'local'
}
export function anyExternal(services: Services | undefined) {
  return kinds.some((kind) => external(services, kind))
}
export function routeName(route: Route) {
  if (route.provider === 'custom') {
    try {
      return new URL(route.base).host
    } catch {
      return '自定义接口'
    }
  }
  return providers[route.provider].name
}
export function privacy(routes: Routes) {
  const info = []
  if (routes.chat.provider !== 'local')
    info.push('场景、当前回答和最近 12 轮文字发给 ' + routeName(routes.chat))
  if (routes.listen.provider !== 'local') info.push('录音发给 ' + routeName(routes.listen))
  if (routes.speak.provider !== 'local') info.push('待朗读文字发给 ' + routeName(routes.speak))
  return info.length ? info.join('，') + '。' : '语音、场景和对话均在这台 Mac 上处理。'
}
