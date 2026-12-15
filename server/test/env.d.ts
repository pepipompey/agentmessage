// Types `exports.default` from 'cloudflare:workers' in the tests.
declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import('../src/index')
  }
}
declare namespace Cloudflare {
  interface Env {
    HUB: DurableObjectNamespace<import('../src/hub').Hub>
  }
}
