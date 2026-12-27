import { createApp } from '../lib/app'
import type { Bindings } from '../lib/env'

const app = createApp()

interface PagesContext {
  request: Request
  env: Bindings
  waitUntil: (promise: Promise<unknown>) => void
}

export const onRequest = (context: PagesContext) =>
  app.fetch(context.request, context.env, {
    waitUntil: (promise) => context.waitUntil(promise),
    passThroughOnException: () => undefined,
    props: {},
  })
