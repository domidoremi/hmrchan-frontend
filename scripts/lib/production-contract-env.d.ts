type ProductionStrippedClientEnvKey =
  | 'VITE_API_BASE_URL'
  | 'VITE_API_ENDPOINT'
  | 'VITE_API_URL'
  | 'VITE_IDENTITY_API_BASE_URL'
  | 'VITE_COMMUNITY_API_BASE_URL'
  | 'VITE_CONTENT_API_BASE_URL'
  | 'VITE_LOCAL_AUDIT_PERSIST_AUTH_SESSION'
  | 'VITE_DISABLE_PREVIEW_PROXY'

interface ProductionForcedClientEnv {
  VITE_ENABLE_DEBUG: 'false'
  VITE_ENABLE_DEVTOOLS: 'false'
}

interface ProductionClientEnv extends NodeJS.ProcessEnv, ProductionForcedClientEnv {
  VITE_CLIENT_CONTRACT_VERSION?: string | undefined
  VITE_API_BASE_URL?: undefined
  VITE_API_ENDPOINT?: undefined
  VITE_API_URL?: undefined
  VITE_IDENTITY_API_BASE_URL?: undefined
  VITE_COMMUNITY_API_BASE_URL?: undefined
  VITE_CONTENT_API_BASE_URL?: undefined
  VITE_LOCAL_AUDIT_PERSIST_AUTH_SESSION?: undefined
  VITE_DISABLE_PREVIEW_PROXY?: 'true' | undefined
}

interface SanitizedProductionClientEnv {
  env: ProductionClientEnv
  strippedKeys: ProductionStrippedClientEnvKey[]
  forcedKeys: (keyof ProductionForcedClientEnv)[]
}

type ProductionContractEnvResult = { sanitized: SanitizedProductionClientEnv } & (
  | {
      env: ProductionClientEnv & { VITE_CLIENT_CONTRACT_VERSION: string }
      injected: false
      source: 'explicit'
      value: string
    }
  | {
      env: ProductionClientEnv
      injected: false
      source: 'missing' | 'cloudflare-pages-missing-commit'
      value: ''
    }
  | {
      env: ProductionClientEnv & { VITE_CLIENT_CONTRACT_VERSION: string }
      injected: true
      source: 'cloudflare-pages-commit-sha'
      value: string
    }
)

type ProductionContractEnvPolicyIssueCode =
  | 'missing-strip-client-env-keys'
  | 'missing-force-client-env'
  | 'unsafe-debug-flag'
  | 'unsafe-devtools-flag'
  | 'overlapping-production-env-policy'

export function getProductionContractEnvPolicy(): {
  stripClientEnvKeys: ProductionStrippedClientEnvKey[]
  forceClientEnv: ProductionForcedClientEnv
}
export function validateProductionContractEnvPolicy(): {
  code: ProductionContractEnvPolicyIssueCode
  message: string
}[]
export function resolveProductionContractEnv(
  baseEnv?: NodeJS.ProcessEnv
): ProductionContractEnvResult
