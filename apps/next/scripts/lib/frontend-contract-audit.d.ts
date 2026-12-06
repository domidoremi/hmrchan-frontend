interface FrontendContractIssue {
  code:
    | 'missing-auth-contract-field'
    | 'missing-route-public-id-guard'
    | 'stale-release-route-id-contract'
    | 'missing-cache-uuidv7-cutover-epoch'
    | 'missing-public-snapshot-cache-cutover-epoch'
    | 'stale-public-snapshot-id-contract'
    | 'stale-lighthouse-fallback-public-id-contract'
    | 'missing-home-deeplink-uuidv7-normalization'
    | 'missing-edge-post-link-uuidv7-normalization'
    | 'edge-runtime-alias-import'
    | 'missing-frontend-auth-surface-reference'
    | 'auth-contract-method-drift'
    | 'numeric-public-id-contract-drift'
    | 'missing-public-id-guard'
  message: string
  file: string
}

export function validateFrontendContractAudit(projectRoot?: string): FrontendContractIssue[]
